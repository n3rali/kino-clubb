#!/usr/bin/env python3
"""Tiny login server for the retro homepage.

Run:  python3 server.py
Open: http://127.0.0.1:8000/

Users live in users.db (SQLite). Passwords are hashed with scrypt, never stored
in plain text. The database file is not served over HTTP.
"""

import hashlib
import hmac
import html
import json
import math
import os
import secrets
import sqlite3
import time
import traceback
import urllib.request
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE, "users.db")
PORT = 8000
ALLOWED_FILES = {
    "/index.html", "/styles.css", "/counter.js",
    "/film.html", "/film/data.js", "/film/api.js", "/film/store.js",
    "/film/ui.js", "/film/app.js",
    "/film/posters/f1.jpg", "/film/posters/f2.png", "/film/posters/f3.png",
    "/film/posters/f4.jpg", "/film/posters/f5.png", "/film/posters/f6.jpg",
    "/film/posters/f7.jpg", "/film/posters/f8.jpg", "/film/posters/f9.png",
    "/film/posters/f10.png", "/film/posters/f11.jpg", "/film/posters/f12.jpg",
    "/film/posters/f13.jpg", "/film/posters/f14.png", "/film/posters/f15.jpg",
    "/film/posters/f16.jpg", "/film/posters/f17.jpg", "/film/posters/f18.jpg",
}
SESSION_COOKIE = "reel_sid"
SESSION_DAYS = 30

RATES_TTL = 60
RATES = {"at": 0.0, "data": None}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT NOT NULL,
    price       REAL NOT NULL,
    seller      TEXT NOT NULL,
    currency    TEXT NOT NULL DEFAULT 'BTC',
    status      TEXT NOT NULL DEFAULT 'on sale',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
)
"""

ERROR_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>*** {title} ***</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
<div class="page">
  <h1>{title}</h1>
  <p class="welcome">{subtitle}</p>
  <div class="box" style="text-align:center">
    <p>{message}</p>
    <p><a href="/index.html">&larr; Back to my homepage</a></p>
  </div>
</div>
</body>
</html>
"""

MARKET_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>*** SECRET MARKET ***</title>
  <link rel="stylesheet" href="/styles.css">
  <script src="/counter.js" defer></script>
</head>
<body>
<div class="page">
  <h1>SECRET MARKET</h1>
  <p class="welcome">Buy and sell anything, anon!!! No questions asked...</p>

  <div class="marquee">
    <span>
      ★ TOTALLY LEGITIMATE MARKETPLACE ★ Pay in BTC or ETH ★ No refunds ★
      Escrow coming soon ★ The seller is always anonymous ★ Do not tell the feds ★
    </span>
  </div>

  <div class="rates">{rates}</div>

  <h2 class="section">★ ON SALE ★</h2>
  <div class="market">
{items}
  </div>

  <h2 class="section">★ SELL SOMETHING ★</h2>
  <form class="box" action="/sell" method="post">
    <div class="row">
      <label for="sell-title">What are you selling?</label>
      <input type="text" id="sell-title" name="title" maxlength="100" required>
    </div>
    <div class="row">
      <label for="sell-price">Price:</label>
      <input type="number" id="sell-price" name="price" min="0.00000001" max="1000000" step="0.00000001" required>
    </div>
    <div class="row">
      <label for="sell-currency">Currency:</label>
      <select id="sell-currency" name="currency">
        <option value="BTC">BTC (Bitcoin)</option>
        <option value="ETH">ETH (Ethereum)</option>
      </select>
    </div>
    <div class="row">
      <label for="sell-seller">Your name:</label>
      <input type="text" id="sell-seller" name="seller" maxlength="50" data-count required>
    </div>
    <div class="row">
      <label for="sell-desc">Description:</label>
      <textarea id="sell-desc" name="description" rows="4" maxlength="500" required></textarea>
    </div>
    <button type="submit" class="btn">Put on sale</button>
  </form>

  <hr class="rainbow">

  <div class="footer">
    <p><a href="/index.html">&larr; Back to my homepage</a></p>
    <p>© 1996 John Doe, all rights reserved!!! · Best viewed in Netscape Navigator 3.0 at 800×600</p>
  </div>
</div>
</body>
</html>
"""


def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA busy_timeout = 5000")
    # keep the schema in place even if users.db was deleted or replaced
    conn.executescript(SCHEMA)
    # migrate marketplaces created before currencies existed
    cols = {r[1] for r in conn.execute("PRAGMA table_info(items)")}
    if "currency" not in cols:
        conn.execute("ALTER TABLE items ADD COLUMN currency TEXT NOT NULL DEFAULT 'BTC'")
    user_cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    if "role" not in user_cols:
        conn.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'Member'")
        # the oldest account belongs to the club owner
        conn.execute("UPDATE users SET role = 'Curator' WHERE id = (SELECT MIN(id) FROM users)")
    conn.commit()
    return conn


def init_db():
    connect().close()


def hash_password(password):
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${salt.hex()}${digest.hex()}"


def verify_password(password, stored):
    try:
        algo, n, r, p, salt, expected = stored.split("$")
        if algo != "scrypt":
            return False
        digest = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt),
            n=int(n), r=int(r), p=int(p),
            dklen=len(bytes.fromhex(expected)),
        )
        return hmac.compare_digest(digest, bytes.fromhex(expected))
    except (ValueError, TypeError):
        return False


# verify against a throwaway hash when the e-mail is unknown: same scrypt cost,
# so response time does not reveal which e-mails have accounts
DUMMY_HASH = hash_password(os.urandom(16).hex())


def fmt_amount(value):
    return f"{value:,.8f}".rstrip("0").rstrip(".")


def get_rates():
    now = time.time()
    if RATES["data"] and now - RATES["at"] < RATES_TTL:
        return RATES["data"], RATES["at"]
    req = urllib.request.Request(
        "https://api.coingecko.com/api/v3/simple/price"
        "?ids=bitcoin,ethereum&vs_currencies=usd",
        headers={"User-Agent": "retro-market/1.0 (local demo)", "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        payload = json.loads(resp.read(200_000))
    data = {
        "BTC": float(payload["bitcoin"]["usd"]),
        "ETH": float(payload["ethereum"]["usd"]),
    }
    RATES["data"] = data
    RATES["at"] = now
    return data, now


def market_page(items, rates=None, rates_at=None):
    if rates:
        rates_html = (
            "★ LIVE RATES: "
            f"<b>BTC ${rates['BTC']:,.2f}</b> · "
            f"<b>ETH ${rates['ETH']:,.2f}</b> ★ as of "
            f"{datetime.fromtimestamp(rates_at).strftime('%H:%M:%S')} ★"
        )
    else:
        rates_html = "★ LIVE RATES UNAVAILABLE!!! Refresh the page, anon ★"

    if not items:
        body = '<p class="listing-empty">No items on sale yet. Be the first to sell something!!!</p>'
    else:
        parts = []
        for it in items:
            sold = it["status"] != "on sale"
            buy = (
                '<div class="sold">SOLD!!!</div>' if sold else
                '<form action="/buy" method="post">'
                f'<input type="hidden" name="id" value="{int(it["id"])}">'
                '<button type="submit" class="btn">Buy now!</button></form>'
            )
            action = (
                f'<div class="actions">{buy}'
                '<form action="/delete" method="post" '
                'onsubmit="return confirm(\'Delete this listing forever?\')">'
                f'<input type="hidden" name="id" value="{int(it["id"])}">'
                '<button type="submit" class="btn">Delete</button></form></div>'
            )
            currency = it["currency"]
            amount = fmt_amount(float(it["price"]))
            usd = ""
            if rates and currency in rates:
                usd = f' <span class="usd">(~${float(it["price"]) * rates[currency]:,.2f})</span>'
            parts.append(f"""<div class="listing">
  <h3>{html.escape(it["title"])}</h3>
  <div class="meta">Seller: {html.escape(it["seller"])} &middot; Price:
    <span class="price">{amount} {html.escape(currency)}</span>{usd}</div>
  <div class="desc">{html.escape(it["description"])}</div>
  {action}
</div>""")
        body = "\n".join(parts)
    return MARKET_TEMPLATE.format(items=body, rates=rates_html)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE, **kwargs)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/":
            path = "/index.html"
        if path == "/market":
            self.serve_market()
            return
        if path == "/api/me":
            self.serve_me()
            return
        if path == "/film":
            path = "/film.html"
        if path not in ALLOWED_FILES:
            self.send_error(404)
            return
        self.path = path
        super().do_GET()

    def serve_market(self):
        try:
            # shortcut: /market is open without logging in — there are no sessions yet
            with connect() as conn:
                conn.row_factory = sqlite3.Row
                items = conn.execute(
                    "SELECT id, title, description, price, seller, currency, status FROM items "
                    "ORDER BY (status = 'on sale') DESC, id DESC"
                ).fetchall()
        except Exception:
            self.log_error("market failed:\n%s", traceback.format_exc())
            self.error_page(500, "OOPS!!!", "The market is closed!!!",
                            "Could not load the listings. Please try again.")
            return

        try:
            rates, rates_at = get_rates()
        except Exception:
            self.log_error("rates fetch failed:\n%s", traceback.format_exc())
            rates, rates_at = None, None

        data = market_page(items, rates, rates_at).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            self.handle_post()
        except Exception:
            self.log_error("unhandled error:\n%s", traceback.format_exc())
            try:
                self.error_page(500, "OOPS!!!", "Something broke on my end!!!",
                                "The server hit a snag while saving your data. Please go back and try again.")
            except Exception:
                pass

    def handle_post(self):
        path = urlparse(self.path).path
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length > 64 * 1024:
            self.send_error(413)
            return
        raw = self.rfile.read(length).decode("utf-8", "replace")
        form = {k: v[0] for k, v in parse_qs(raw, keep_blank_values=True).items()}

        if path == "/register":
            self.handle_register(form)
        elif path == "/login":
            self.handle_login(form)
        elif path == "/sell":
            self.handle_sell(form)
        elif path == "/buy":
            self.handle_buy(form)
        elif path == "/delete":
            self.handle_delete(form)
        elif path == "/logout":
            self.handle_logout()
        else:
            self.send_error(404)

    def handle_register(self, form):
        name = form.get("name", "").strip()
        email = form.get("email", "").strip().lower()
        password = form.get("password", "")
        confirm = form.get("password_confirm", "")

        if not name or not email or not password:
            self.error_page(400, "INVALID INPUT!!!", "Even a 1996 surfer knows better!!!",
                            "Please fill in every field before signing up.")
            return
        if len(name) > 100 or len(email) > 64:
            self.error_page(400, "INVALID INPUT!!!", "That is way too long for 1996!!!",
                            "Your name or e-mail is too long. Please shorten it and try again.")
            return
        parts = email.split("@")
        if (len(parts) != 2 or not parts[0] or len(parts[1].split(".")[-1]) < 2
                or " " in email):
            self.error_page(400, "INVALID INPUT!!!", "That is not an e-mail address!!!",
                            "Please enter a real e-mail address, like surfer@example.com.")
            return
        if len(password) < 8:
            self.error_page(400, "INVALID INPUT!!!", "Too short!!!",
                            "Your password must be at least 8 characters long, no way around it!!!")
            return
        if len(password) > 64:
            self.error_page(400, "INVALID INPUT!!!", "That is way too long!!!",
                            "Your password must be at most 64 characters long.")
            return
        if password != confirm:
            self.error_page(400, "INVALID INPUT!!!", "The passwords do not match!!!",
                            "Please type the same password twice and try again.")
            return

        try:
            with connect() as conn:
                role = "Curator" if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0 else "Member"
                cur = conn.execute(
                    "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
                    (name, email, hash_password(password), role),
                )
                user_id = cur.lastrowid
        except sqlite3.IntegrityError:
            self.error_page(409, "ACCESS DENIED!!!", "This e-mail already has an account!!!",
                            "Looks like you already signed up. Go back and log in instead!")
            return
        self.redirect(self.next_target(form), self.session_cookie(self.create_session(user_id)))

    def handle_login(self, form):
        email = form.get("email", "").strip().lower()
        password = form.get("password", "")

        if not email or not password:
            self.error_page(400, "INVALID INPUT!!!", "You forgot something!!!",
                            "Please type your e-mail and password before logging in.")
            return
        if len(email) > 64 or len(password) > 64:
            self.error_page(400, "INVALID INPUT!!!", "That is way too long!!!",
                            "E-mail is at most 64 characters and password at most 64.")
            return

        with connect() as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(
                "SELECT id, password_hash, role FROM users WHERE email = ?", (email,)
            ).fetchone()

        stored = row["password_hash"] if row else DUMMY_HASH
        if not verify_password(password, stored) or not row:
            self.error_page(401, "ACCESS DENIED!!!", "Nice try, hacker!!!",
                            "Wrong e-mail or password, stranger. Go back and try again!")
            return
        self.redirect(self.next_target(form), self.session_cookie(self.create_session(row["id"])))

    def handle_sell(self, form):
        title = form.get("title", "").strip()
        seller = form.get("seller", "").strip()
        description = form.get("description", "").strip()
        price_raw = form.get("price", "").strip()
        currency = form.get("currency", "BTC").strip().upper()

        # shortcut: sellers type their own name, not tied to accounts (no sessions yet)
        if not title or not seller or not description or not price_raw:
            self.error_page(400, "INVALID INPUT!!!", "You forgot something!!!",
                            "Please fill in every field before listing your item.")
            return
        if len(title) > 100 or len(seller) > 50 or len(description) > 500:
            self.error_page(400, "INVALID INPUT!!!", "That is way too long!!!",
                            "Shorten your title, name or description and try again.")
            return
        if currency not in ("BTC", "ETH"):
            self.error_page(400, "INVALID INPUT!!!", "That is not a real coin!!!",
                            "Pick BTC or ETH, anon.")
            return
        try:
            price = float(price_raw)
        except ValueError:
            price = 0.0
        if not math.isfinite(price) or price <= 0 or price > 1_000_000:
            self.error_page(400, "INVALID INPUT!!!", "That is not a real price!!!",
                            "Price must be a number between 0 and 1,000,000 coins.")
            return

        with connect() as conn:
            conn.execute(
                "INSERT INTO items (title, description, price, seller, currency) VALUES (?, ?, ?, ?, ?)",
                (title, description, price, seller, currency),
            )
        self.redirect("/market")

    def handle_delete(self, form):
        # shortcut: anyone can delete any listing — no sessions or ownership yet
        try:
            item_id = int(form.get("id", ""))
        except ValueError:
            item_id = 0
        with connect() as conn:
            cur = conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        if cur.rowcount == 0:
            self.error_page(404, "NOT FOUND!!!", "Nothing to delete!!!",
                            "That item is already gone. Go back to the market!")
            return
        self.redirect("/market")

    def handle_buy(self, form):
        # shortcut: buying only marks the item SOLD — no checkout, payment or escrow
        try:
            item_id = int(form.get("id", ""))
        except ValueError:
            item_id = 0
        with connect() as conn:
            cur = conn.execute(
                "UPDATE items SET status = 'SOLD' WHERE id = ? AND status = 'on sale'",
                (item_id,),
            )
        if cur.rowcount == 0:
            self.error_page(404, "TOO LATE!!!", "This item is gone!!!",
                            "Somebody else bought it, or it never existed. Go back to the market!")
            return
        self.redirect("/market")

    def session_cookie(self, token, expire=False):
        age = 0 if expire else SESSION_DAYS * 24 * 3600
        return (f"{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={age}")

    def create_session(self, user_id):
        token = secrets.token_urlsafe(32)
        with connect() as conn:
            conn.execute(
                "INSERT INTO sessions (token, user_id) VALUES (?, ?)",
                (hashlib.sha256(token.encode()).hexdigest(), user_id),
            )
            conn.execute(
                "DELETE FROM sessions WHERE created_at < datetime('now', ?)",
                (f"-{SESSION_DAYS} days",),
            )
        return token

    def current_user(self):
        raw = self.headers.get("Cookie", "")
        for part in raw.split(";"):
            key, _, value = part.strip().partition("=")
            if key == SESSION_COOKIE and value:
                with connect() as conn:
                    conn.row_factory = sqlite3.Row
                    return conn.execute(
                        "SELECT u.id, u.name, u.role FROM sessions s "
                        "JOIN users u ON u.id = s.user_id WHERE s.token = ?",
                        (hashlib.sha256(value.encode()).hexdigest(),),
                    ).fetchone()
        return None

    def next_target(self, form, default="/market"):
        nxt = form.get("next", "").strip()
        if (nxt.startswith("/") and not nxt.startswith("//") and "\\" not in nxt
                and "\r" not in nxt and "\n" not in nxt and len(nxt) <= 300):
            return nxt
        return default

    def serve_me(self):
        user = self.current_user()
        if not user:
            self.send_json(200, {"authenticated": False})
            return
        self.send_json(200, {"authenticated": True, "id": user["id"],
                             "name": user["name"], "role": user["role"]})

    def send_json(self, code, payload):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_logout(self):
        raw = self.headers.get("Cookie", "")
        for part in raw.split(";"):
            key, _, value = part.strip().partition("=")
            if key == SESSION_COOKIE and value:
                with connect() as conn:
                    conn.execute("DELETE FROM sessions WHERE token = ?",
                                 (hashlib.sha256(value.encode()).hexdigest(),))
        self.redirect("/film.html", self.session_cookie("", expire=True))

    def redirect(self, location, cookie=None):
        self.send_response(303)
        self.send_header("Location", location)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def error_page(self, code, title, subtitle, message):
        body = ERROR_TEMPLATE.format(title=title, subtitle=subtitle, message=message)
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    init_db()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Serving http://127.0.0.1:{PORT}/  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBye!")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
