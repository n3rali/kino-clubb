// Reel Society app: hash router, views and DOM events. All persistence goes
// through store.js; all network calls go through api.js.
import { FILMS, UPCOMING, PAST, POLLS, THREADS, LISTS, REVIEWS, ANNOUNCEMENTS } from "./data.js";
import * as store from "./store.js";
import * as api from "./api.js";
import { esc, stars, cover, dateBadge, fmtDate, fmtTime, fmtDateTime, emptyState, toast } from "./ui.js";

const S = () => store.getState();
const filmById = (id) => FILMS.find((f) => f.id === id);
const PAGE_TITLES = {
  screenings: "Screenings", archive: "Archive & Catalog", film: "Film",
  watchlists: "Watchlists & Discussions", submissions: "Submissions",
  profile: "Member Profile", about: "About", thread: "Discussion",
};

let session = null;
let countdownTimer = null;
let focusSearch = false;
let eventFilter = { type: "all", format: "all" };
let threadSort = "newest";
let replyParent = null;

/* ---------- session + gating ---------- */

function isMember() { return !!session; }
function isCurator() { return !!session && (session.role === "Curator" || session.role === "Admin"); }
function returnPath() { return "/film.html" + (location.hash || "#/screenings"); }

function protect(intent) {
  if (isMember()) return true;
  api.rememberIntent(intent);
  location.href = api.loginUrl(returnPath());
  return false;
}

function authArea() {
  if (session) {
    return `<a class="auth-chip" href="#/profile">★ ${esc(session.name)} <span class="role-tag">${esc(session.role)}</span></a>`;
  }
  return `<a class="btn btn--small" href="${esc(api.loginUrl(returnPath(), "login"))}">Log In</a>
    <a class="btn btn--small btn--quiet" href="${esc(api.loginUrl(returnPath(), "signup"))}">Join</a>`;
}

/* ---------- shared pieces ---------- */

function header(page) {
  const link = (id, label) =>
    `<a href="#/${id}" ${page === id || (page === "film" && id === "archive") ? 'aria-current="page"' : ""}>${label}</a>`;
  return `<header class="reel-head">
  <a class="brand" href="#/screenings">REEL SOCIETY</a>
  <nav class="reel-nav" aria-label="Main">
    ${link("screenings", "Screenings")}
    ${link("archive", "Archive")}
    ${link("watchlists", "Watchlists")}
    ${link("submissions", "Submissions")}
    ${link("about", "About")}
  </nav>
  <div class="auth-area">${authArea()}</div>
</header>`;
}

function footer() {
  return `<footer class="reel-foot">
    <p>Reel Society · a members' film club · Thursdays and selected weekends at Cinema One</p>
    <p><a href="${esc(api.loginUrl(returnPath(), "login"))}">Member log in</a> · <a href="${esc(api.loginUrl(returnPath(), "signup"))}">Join the club</a> · <a href="/market">The secret market</a> · <a href="/index.html">My homepage</a></p>
    <p class="hint">Best viewed in Netscape Navigator 3.0 at 800×600. This is a local demo; payments never happen here.</p>
  </footer>`;
}

function allUpcoming() {
  const st = S();
  const base = UPCOMING.map((e) => ({ ...e, ...(st.eventOverrides[e.id] || {}) }));
  return base.concat(st.events).sort((a, b) => new Date(a.start) - new Date(b.start));
}

function visibleUpcoming() {
  return allUpcoming().filter((e) => e.published !== false);
}

function seatInfo(event) {
  const taken = event.taken + (store.actions.isRsvped(event.id) ? 1 : 0);
  const left = Math.max(0, event.capacity - taken);
  const pct = Math.min(100, Math.round((taken / event.capacity) * 100));
  return { taken, left, pct };
}

function rsvpButton(event, small = false) {
  const { left } = seatInfo(event);
  const going = store.actions.isRsvped(event.id);
  const cls = "btn " + (small ? "btn--small " : "") + (going ? "btn--going" : left <= 0 ? "" : "btn--primary");
  if (left <= 0 && !going) {
    return `<button class="${cls}" type="button" disabled>Sold out</button>`;
  }
  return `<button class="${cls}" type="button" data-action="rsvp" data-id="${esc(event.id)}">${going ? "★ Going — cancel RSVP" : "RSVP / Reserve Seat"}</button>`;
}

function seatLine(event) {
  const { taken, left, pct } = seatInfo(event);
  return `<div class="seats" title="${taken} of ${event.capacity} seats taken">
    <div class="seats-bar"><span style="width:${pct}%"></span></div>
    <span class="meta">${left} of ${event.capacity} seats left</span>
  </div>`;
}

function chips(items) {
  return `<div class="chip-row">${items.filter(Boolean).map((i) => `<span class="chip">${esc(i)}</span>`).join("")}</div>`;
}

function filmLinks(event) {
  return event.filmIds.map((id) => {
    const f = filmById(id);
    if (!f) return "";
    return `<a href="#/film/${f.id}">${esc(f.title)} (${f.year})</a>`;
  }).join(" · ");
}

function eventCard(event) {
  const { left } = seatInfo(event);
  return `<article class="event-card">
    ${dateBadge(event.start)}
    <div class="event-main">
      <h3>${esc(event.title)}</h3>
      <p class="meta-line">${fmtDateTime(event.start)} · ${esc(event.venue)}, ${esc(event.room)}</p>
      <p class="film-links">${filmLinks(event)}</p>
      ${chips([event.type, event.format, left > 0 ? left + " seats left" : "Sold out"])}
      <p class="event-note">${esc(event.note)}</p>
      ${seatLine(event)}
      <div class="btn-row">${rsvpButton(event, true)}
        <button class="btn btn--small" type="button" data-action="ics" data-id="${esc(event.id)}">+ Calendar (.ics)</button>
      </div>
    </div>
  </article>`;
}

function pinnedAnnouncements() {
  return ANNOUNCEMENTS.concat(S().announcements).filter((a) => a.pinned);
}

/* ---------- screenings ---------- */

function screeningsView() {
  const upcoming = visibleUpcoming();
  const featured = upcoming.find((e) => e.featured) || upcoming[0];
  const pinned = pinnedAnnouncements();
  const types = [...new Set(upcoming.map((e) => e.type))];
  const formats = [...new Set(upcoming.map((e) => e.format))];
  const filtered = upcoming.filter((e) =>
    (eventFilter.type === "all" || e.type === eventFilter.type) &&
    (eventFilter.format === "all" || e.format === eventFilter.format));

  const hero = featured ? `<section class="hero" aria-labelledby="hero-title">
    <div class="hero-cover">${cover(filmById(featured.filmIds[0]) || FILMS[0], "cover--hero")}</div>
    <div class="hero-copy">
      <p class="kicker">★ Next at the society · ${esc(fmtDate(featured.start))} · ${esc(fmtTime(featured.start))}</p>
      <h2 id="hero-title">${esc(featured.title)}</h2>
      <p class="meta-line">${esc(featured.venue)} · ${esc(featured.room)} · ${esc(featured.format)}</p>
      ${chips(featured.filmIds.map((id) => filmById(id)?.director).filter(Boolean))}
      <p class="countdown" data-countdown="${esc(featured.start)}" aria-live="off">Counting down…</p>
      <p>${esc(featured.note)}</p>
      ${seatLine(featured)}
      <div class="btn-row">${rsvpButton(featured)}
        <button class="btn" type="button" data-action="ics" data-id="${esc(featured.id)}">+ Calendar (.ics)</button>
        <a class="btn btn--quiet" href="#/film/${featured.filmIds[0]}">About the film</a>
      </div>
      <p class="hint">Members reserve free seats. Log in is required for RSVP; browsing is always open.</p>
    </div>
  </section>` : `<div class="empty">No published screenings right now. Check back soon.</div>`;

  return `${pinned.map((a) => `<div class="announce" role="note"><b>📌 Pinned:</b> ${esc(a.text)}</div>`).join("")}
  ${hero}
  <h2 class="section">★ Upcoming Screenings ★</h2>
  <div class="filter-bar">
    <label>Type <select id="ev-type" aria-label="Filter by type">
      <option value="all">All types</option>
      ${types.map((t) => `<option value="${esc(t)}" ${eventFilter.type === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
    </select></label>
    <label>Format <select id="ev-format" aria-label="Filter by format">
      <option value="all">All formats</option>
      ${formats.map((f) => `<option value="${esc(f)}" ${eventFilter.format === f ? "selected" : ""}>${esc(f)}</option>`).join("")}
    </select></label>
  </div>
  <div class="event-list">${filtered.length ? filtered.map(eventCard).join("") : emptyState("No screenings match that filter.")}</div>
  <h2 class="section">★ Past Screenings ★</h2>
  <div class="event-list past-list">${PAST.map(pastCard).join("")}</div>`;
}

function pastCard(event) {
  return `<article class="event-card event-card--past">
    ${dateBadge(event.start)}
    <div class="event-main">
      <h3>${esc(event.title)}</h3>
      <p class="meta-line">${esc(fmtDate(event.start))} · ${esc(event.format)}</p>
      <p class="film-links">${filmLinks(event)}</p>
      ${chips([event.attendance + " attended", "Community " + stars(event.rating) + " " + event.rating.toFixed(1)])}
      <div class="btn-row">
        <a class="btn btn--small" href="#/thread/${event.threadId}">Read the discussion</a>
      </div>
    </div>
  </article>`;
}

function startCountdown() {
  const el = document.querySelector("[data-countdown]");
  if (!el) return;
  const target = new Date(el.dataset.countdown).getTime();
  const tick = () => {
    const diff = target - Date.now();
    if (diff <= 0) {
      el.textContent = "Doors are open!";
      return;
    }
    const d = Math.floor(diff / 86400000);
    const h = Math.floor(diff / 3600000) % 24;
    const m = Math.floor(diff / 60000) % 60;
    const s = Math.floor(diff / 1000) % 60;
    el.textContent = "Opens in " + (d ? d + "d " : "") + String(h).padStart(2, "0") + ":" +
      String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

/* ---------- archive ---------- */

function decades() { return [...new Set(FILMS.map((f) => Math.floor(f.year / 10) * 10))].sort((a, b) => b - a); }
function uniquePlaces() {
  return [...new Set(FILMS.flatMap((f) => f.country.split(", ")))].sort();
}
function genres() { return [...new Set(FILMS.flatMap((f) => f.genres))].sort(); }
function languages() { return [...new Set(FILMS.flatMap((f) => f.language.split(", ")))].sort(); }
function formats() { return [...new Set(FILMS.flatMap((f) => f.format.split(", ")))].sort(); }
function tags() { return [...new Set(FILMS.flatMap((f) => f.tags))].sort(); }
function availability() { return [...new Set(FILMS.map((f) => f.availability))].sort(); }

function archiveShell() {
  return `<h2 class="section">★ Archive & Catalog ★</h2>
  <p class="welcome">Everything the society has shown, wants to show, or keeps on the shelf.</p>
  <div class="filter-grid" id="archive-filters" role="search">
    <label class="filter-search">Search
      <input id="q" type="search" placeholder="Title, director, tag… (press /)" autocomplete="off" maxlength="120">
    </label>
    <label>Genre <select id="f-genre"><option value="">All</option>${genres().map((g) => `<option>${esc(g)}</option>`).join("")}</select></label>
    <label>Decade <select id="f-decade"><option value="">All</option>${decades().map((d) => `<option value="${d}">${d}s</option>`).join("")}</select></label>
    <label>Country <select id="f-country"><option value="">All</option>${uniquePlaces().map((c) => `<option>${esc(c)}</option>`).join("")}</select></label>
    <label>Language <select id="f-language"><option value="">All</option>${languages().map((l) => `<option>${esc(l)}</option>`).join("")}</select></label>
    <label>Format <select id="f-format"><option value="">All</option>${formats().map((f) => `<option>${esc(f)}</option>`).join("")}</select></label>
    <label>Tag <select id="f-tag"><option value="">All</option>${tags().map((t) => `<option>${esc(t)}</option>`).join("")}</select></label>
    <label>Availability <select id="f-avail"><option value="">All</option>${availability().map((a) => `<option>${esc(a)}</option>`).join("")}</select></label>
    <label>Sort <select id="f-sort">
      <option value="added">Recently added</option>
      <option value="rating">Community rating</option>
      <option value="year">Release year</option>
      <option value="title">Title</option>
    </select></label>
  </div>
  <p class="result-count" id="archive-count" aria-live="polite"></p>
  <div class="film-grid" id="archive-results"></div>`;
}

function filmCard(film) {
  return `<a class="film-card" href="#/film/${film.id}">
    ${cover(film)}
    <div class="film-card-body">
      <h3>${esc(film.title)}</h3>
      <p class="meta">${film.year} · ${esc(film.director)}</p>
      <p class="meta">${film.runtime} min · ${esc(film.availability)}</p>
      ${chips(film.genres.slice(0, 2))}
      <p class="score">${stars(film.rating)} <span>${film.rating.toFixed(1)}</span></p>
    </div>
  </a>`;
}

function updateArchiveResults() {
  const results = document.getElementById("archive-results");
  if (!results) return;
  const q = (document.getElementById("q").value || "").trim().toLowerCase();
  const genre = document.getElementById("f-genre").value;
  const decade = document.getElementById("f-decade").value;
  const country = document.getElementById("f-country").value;
  const language = document.getElementById("f-language").value;
  const format = document.getElementById("f-format").value;
  const tag = document.getElementById("f-tag").value;
  const avail = document.getElementById("f-avail").value;
  const sort = document.getElementById("f-sort").value;

  let list = FILMS.filter((f) => {
    const hay = [f.title, f.director, f.synopsis, f.country, f.tags.join(" "), f.genres.join(" ")].join(" ").toLowerCase();
    if (q && !hay.includes(q)) return false;
    if (genre && !f.genres.includes(genre)) return false;
    if (decade && Math.floor(f.year / 10) * 10 !== Number(decade)) return false;
    if (country && !f.country.split(", ").includes(country)) return false;
    if (language && !f.language.split(", ").includes(language)) return false;
    if (format && !f.format.split(", ").includes(format)) return false;
    if (tag && !f.tags.includes(tag)) return false;
    if (avail && f.availability !== avail) return false;
    return true;
  });
  list = list.sort((a, b) => {
    if (sort === "rating") return b.rating - a.rating;
    if (sort === "year") return b.year - a.year;
    if (sort === "title") return a.title.localeCompare(b.title);
    return new Date(b.added) - new Date(a.added);
  });
  document.getElementById("archive-count").textContent = list.length + " film" + (list.length === 1 ? "" : "s") + " found";
  results.innerHTML = list.length ? list.map(filmCard).join("") : emptyState("No films match those filters. Try clearing the search.");
}

function archiveView() { return archiveShell(); }

/* ---------- film modal ---------- */

function filmView(id) {
  const film = filmById(id);
  if (!film) return archiveShell() + notFoundBlock();
  const st = S();
  const myReviews = st.reviews.filter((r) => r.filmId === film.id);
  const reviews = myReviews.concat(REVIEWS.filter((r) => r.filmId === film.id));
  const related = FILMS.filter((f) => f.id !== film.id && (
    f.director === film.director || f.tags.some((t) => film.tags.includes(t)) ||
    f.genres.some((g) => film.genres.includes(g))
  )).slice(0, 4);

  return archiveShell() + `<div class="modal-backdrop" data-action="close-film" data-film-id="${esc(film.id)}">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="film-title">
      <button class="modal-x" type="button" data-action="close-film" aria-label="Close film details">×</button>
      <div class="film-detail">
        <aside class="film-side">
          ${cover(film)}
          <div class="btn-row btn-col">
            <button class="btn ${store.actions.inWatchlist(film.id) ? "btn--going" : "btn--primary"}" type="button" data-action="watchlist" data-id="${film.id}">
              ${store.actions.inWatchlist(film.id) ? "★ In watchlist" : "Add to watchlist"}
            </button>
            <button class="btn ${store.actions.isWatched(film.id) ? "btn--going" : ""}" type="button" data-action="watched" data-id="${film.id}">
              ${store.actions.isWatched(film.id) ? "✓ Watched" : "Mark as watched"}
            </button>
            ${customListPicker(film.id)}
          </div>
          <p class="hint">Watchlist and ratings sync to your member profile in this browser.</p>
        </aside>
        <div class="film-body">
          <h2 id="film-title">${esc(film.title)}</h2>
          <p class="meta-line">${film.year} · ${esc(film.director)} · ${esc(film.country)} · ${esc(film.language)}</p>
          ${chips([film.runtime + " min", film.aspect, film.color, film.format, film.availability])}
          <p class="synopsis">${esc(film.synopsis)}</p>
          <dl class="credits">
            <dt>Cast</dt><dd>${esc(film.cast.join(", "))}</dd>
            <dt>Credits</dt><dd>${esc(film.crew)}</dd>
            <dt>Genres</dt><dd>${esc(film.genres.join(", "))}</dd>
            <dt>Community</dt><dd>${stars(film.rating)} ${film.rating.toFixed(1)} / 5</dd>
          </dl>
          <h3>Screening history at the society</h3>
          <ul class="history">${film.history.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>

          <h3>Your notes</h3>
          <form id="review-form" class="inline-form" data-film="${film.id}">
            <div class="row">
              <label for="review-rating">Your rating (half stars allowed)</label>
              <select id="review-rating" data-rating-film="${film.id}">
                <option value="0">No rating</option>
                ${[0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((v) =>
                  `<option value="${v}" ${Number(st.ratings[film.id]) === v ? "selected" : ""}>${stars(v)} (${v})</option>`).join("")}
              </select>
            </div>
            <div class="row">
              <label for="review-text">Review or notes (max 800 characters)</label>
              <textarea id="review-text" maxlength="800" rows="3" placeholder="What stayed with you?" required></textarea>
            </div>
            <label class="check"><input type="checkbox" id="review-spoiler"> Contains spoilers</label>
            <div class="btn-row"><button class="btn btn--primary" type="submit">Post review</button>
              ${!isMember() ? `<span class="hint">You will be asked to log in first.</span>` : ""}</div>
          </form>

          <h3>Reviews (${reviews.length})</h3>
          <div class="reviews">${reviews.length ? reviews.map(reviewCard).join("") : emptyState("No reviews yet. Be the first.")}</div>

          <h3>Related films</h3>
          <div class="related">${related.map((f) => `<a class="related-chip" href="#/film/${f.id}">${esc(f.title)} <span>${f.year}</span></a>`).join("")}</div>
        </div>
      </div>
    </div>
  </div>`;
}

function customListPicker(filmId) {
  const lists = S().lists;
  if (!lists.length) return `<p class="hint">Create a custom list in Watchlists to collect films.</p>`;
  return `<div class="add-list">
    <label for="add-list-select">Add to list</label>
    <select id="add-list-select">${lists.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("")}</select>
    <button class="btn btn--small" type="button" data-action="add-to-list" data-id="${filmId}">Add</button>
  </div>`;
}

function reviewCard(review) {
  const body = `<p>${esc(review.text)}</p>`;
  return `<article class="review">
    <p class="review-head"><b>${esc(review.author || "You")}</b> · ${stars(review.rating)} · ${esc(fmtDate(review.at))}
      ${store.actions.isMyReview(review) ? `<button class="link-btn" type="button" data-action="delete-review" data-id="${esc(review.id)}">delete</button>` : ""}</p>
    ${review.spoiler ? `<details class="spoiler"><summary>Spoiler — click to read</summary>${body}</details>` : body}
  </article>`;
}

/* ---------- watchlists, polls, discussions ---------- */

function watchlistsView() {
  const st = S();
  const custom = !isMember() ? "" : st.lists.length ? st.lists.map(myListCard).join("") :
    emptyState("No custom lists yet. Make one above.");

  return `<h2 class="section">★ Watchlists ★</h2>
  <p class="welcome">Curated shelves from the committee, plus your own lists.</p>
  <div class="list-grid">${LISTS.map(listCard).join("")}</div>

  <h3 class="subhead">My custom lists</h3>
  ${isMember() ? `<form id="list-form" class="inline-form box box--wide">
    <div class="row"><label for="list-name">New list name (max 60)</label>
      <input id="list-name" maxlength="60" required placeholder="e.g. Films for a rainy Sunday">
    </div>
    <button class="btn btn--primary" type="submit">Create list</button>
  </form>` : `<div class="lockbox"><p>Custom lists, polls and discussions are for members.</p>
    <a class="btn btn--primary" href="${esc(api.loginUrl(returnPath(), "login"))}">Log in</a>
    <a class="btn" href="${esc(api.loginUrl(returnPath(), "signup"))}">Sign up</a></div>`}
  <div class="my-lists">${custom}</div>

  <h2 class="section">★ Screening Polls ★</h2>
  <div class="poll-grid">${POLLS.map(pollCard).join("")}</div>

  <h2 class="section">★ Discussions ★</h2>
  <div class="thread-toolbar">
    <label>Sort <select id="thread-sort">
      <option value="newest" ${threadSort === "newest" ? "selected" : ""}>Newest</option>
      <option value="top" ${threadSort === "top" ? "selected" : ""}>Most upvoted</option>
    </select></label>
  </div>
  <form id="thread-form" class="inline-form box box--wide">
    <h3 class="form-title">Start a thread</h3>
    <div class="row"><label for="thread-title">Title (max 120)</label><input id="thread-title" maxlength="120" required></div>
    <div class="row"><label for="thread-film">About a film (optional)</label>
      <select id="thread-film"><option value="">General cinema talk</option>
        ${FILMS.map((f) => `<option value="${f.id}">${esc(f.title)} (${f.year})</option>`).join("")}</select>
    </div>
    <div class="row"><label for="thread-body">Post (max 1000)</label><textarea id="thread-body" rows="3" maxlength="1000" required></textarea></div>
    <label class="check"><input type="checkbox" id="thread-spoiler"> Contains spoilers</label>
    <button class="btn btn--primary" type="submit">Post thread</button>
  </form>
  <div class="thread-list" id="thread-list">${threadListHtml()}</div>`;
}

function listCard(list) {
  return `<article class="list-card">
    <h3>${esc(list.title)}</h3>
    <p class="meta">Curated by ${esc(list.curator)} · ${list.films.length} films</p>
    <p>${esc(list.description)}</p>
    <ol class="list-films">${list.films.map((id) => {
      const f = filmById(id);
      return f ? `<li><a href="#/film/${f.id}">${esc(f.title)}</a> <span class="meta">${f.year}</span></li>` : "";
    }).join("")}</ol>
  </article>`;
}

function myListCard(list) {
  return `<article class="list-card list-card--mine">
    <div class="list-head"><h3>${esc(list.name)}</h3>
      <button class="link-btn" type="button" data-action="delete-list" data-list="${esc(list.id)}">delete list</button></div>
    <p class="meta">${list.films.length} film${list.films.length === 1 ? "" : "s"}</p>
    ${list.films.length ? `<ul class="list-edit">${list.films.map((id, i) => {
      const f = filmById(id);
      if (!f) return "";
      return `<li>
        <a href="#/film/${f.id}">${esc(f.title)}</a>
        <span class="list-controls">
          <button class="mini" type="button" data-action="list-up" data-list="${esc(list.id)}" data-id="${f.id}" aria-label="Move ${esc(f.title)} up" ${i === 0 ? "disabled" : ""}>↑</button>
          <button class="mini" type="button" data-action="list-down" data-list="${esc(list.id)}" data-id="${f.id}" aria-label="Move ${esc(f.title)} down" ${i === list.films.length - 1 ? "disabled" : ""}>↓</button>
          <button class="mini" type="button" data-action="list-remove" data-list="${esc(list.id)}" data-id="${f.id}" aria-label="Remove ${esc(f.title)}">×</button>
        </span>
      </li>`;
    }).join("")}</ul>` : `<p class="hint">Empty. Add films from any film page.</p>`}
  </article>`;
}

function pollCard(poll) {
  const st = S();
  const myVote = st.pollVotes[poll.id];
  const closed = Date.now() > new Date(poll.closes).getTime();
  const tally = poll.options.map((o) => o.votes + (myVote === o.id ? 1 : 0));
  const total = tally.reduce((a, b) => a + b, 0);
  return `<article class="poll-card">
    <h3>${esc(poll.title)}</h3>
    <p class="meta">Closes ${esc(fmtDateTime(poll.closes))} · ${total} votes</p>
    <p>${esc(poll.description)}</p>
    <div class="poll-options">${poll.options.map((o, i) => {
      const pct = total ? Math.round((tally[i] / total) * 100) : 0;
      const mine = myVote === o.id;
      return `<button class="poll-option ${mine ? "is-voted" : ""}" type="button" data-action="vote" data-poll="${poll.id}" data-option="${o.id}" ${closed ? "disabled" : ""} aria-pressed="${mine}">
        <span class="poll-label">${esc(o.label)}${mine ? " ✓" : ""}</span>
        <span class="poll-bar"><span style="width:${pct}%"></span></span>
        <span class="poll-count">${pct}% (${tally[i]})</span>
      </button>`;
    }).join("")}</div>
    <p class="hint">${closed ? "Voting closed." : myVote ? "You voted. Votes can be changed until the deadline." : isMember() ? "One vote per member." : "Log in to vote."}</p>
  </article>`;
}

function mergedThreads() {
  const st = S();
  return THREADS.concat(st.threads);
}

function replyCount(thread) {
  const extra = (S().replies[thread.id] || []).length;
  return (thread.replies ? thread.replies.length : 0) + extra;
}

function threadListHtml() {
  const list = mergedThreads().slice().sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (threadSort === "top") return (b.upvotes + (store.actions.threadVoted(b.id) ? 1 : 0)) - (a.upvotes + (store.actions.threadVoted(a.id) ? 1 : 0));
    return new Date(b.at) - new Date(a.at);
  });
  return list.length ? list.map((t) => `<article class="thread-card">
    <div class="vote-box">
      <button class="vote-btn" type="button" data-action="thread-vote" data-id="${t.id}" aria-label="Upvote ${esc(t.title)}">▲</button>
      <span>${t.upvotes + (store.actions.threadVoted(t.id) ? 1 : 0)}</span>
    </div>
    <div class="thread-main">
      <h3>${t.pinned ? '<span class="pin">PINNED</span> ' : ""}<a href="#/thread/${t.id}">${esc(t.title)}</a></h3>
      <p class="meta">${esc(t.author)} · ${esc(fmtDate(t.at))} · ${replyCount(t)} replies
        ${t.filmId && filmById(t.filmId) ? ` · on <a href="#/film/${t.filmId}">${esc(filmById(t.filmId).title)}</a>` : ""}</p>
      <p class="thread-snippet">${esc(t.body.slice(0, 160))}${t.body.length > 160 ? "…" : ""}</p>
      ${t.spoiler ? `<span class="badge badge--spoiler">SPOILERS</span>` : ""}
    </div>
  </article>`).join("") : emptyState("No threads yet. Start one above.");
}

function threadView(id) {
  const thread = mergedThreads().find((t) => t.id === id);
  if (!thread) return `<h2 class="section">★ Discussion ★</h2>${notFoundBlock()}`;
  const extra = S().replies[thread.id] || [];
  const all = (thread.replies || []).concat(extra);
  const roots = all.filter((r) => !r.parentId).sort((a, b) => new Date(a.at) - new Date(b.at));
  const children = (parentId) => all.filter((r) => r.parentId === parentId).sort((a, b) => new Date(a.at) - new Date(b.at));

  return `<p><a href="#/watchlists">&larr; All discussions</a></p>
  <article class="thread-full">
    <div class="vote-box">
      <button class="vote-btn" type="button" data-action="thread-vote" data-id="${thread.id}" aria-label="Upvote thread">▲</button>
      <span>${thread.upvotes + (store.actions.threadVoted(thread.id) ? 1 : 0)}</span>
    </div>
    <div class="thread-main">
      <h2>${esc(thread.title)}</h2>
      <p class="meta">${esc(thread.author)} · ${esc(fmtDateTime(thread.at))}
        ${thread.filmId && filmById(thread.filmId) ? ` · on <a href="#/film/${thread.filmId}">${esc(filmById(thread.filmId).title)}</a>` : ""}</p>
      ${thread.spoiler ? `<span class="badge badge--spoiler">SPOILERS</span>` : ""}
      <p class="thread-body">${esc(thread.body)}</p>
    </div>
  </article>

  <h3 class="subhead">${all.length} replies</h3>
  <div class="replies">${roots.length ? roots.map((r) => replyCard(r, children(r.id), thread)).join("") : emptyState("No replies yet. Say something.")}</div>

  <form id="reply-form" class="inline-form box box--wide" data-thread="${thread.id}">
    <h3 class="form-title">Reply</h3>
    <p class="hint" id="reply-target">Replying to the thread</p>
    <input type="hidden" id="reply-parent" value="">
    <div class="row"><label for="reply-body">Your reply (max 800)</label><textarea id="reply-body" rows="3" maxlength="800" required></textarea></div>
    <label class="check"><input type="checkbox" id="reply-spoiler"> Contains spoilers</label>
    <button class="btn btn--primary" type="submit">Post reply</button>
  </form>`;
}

function replyCard(reply, kids, thread) {
  const votes = reply.upvotes + (store.actions.replyVoted(reply.id) ? 1 : 0);
  return `<article class="reply">
    <div class="reply-head"><b>${esc(reply.author)}</b> · ${esc(fmtDateTime(reply.at))}
      <button class="link-btn" type="button" data-action="reply-to" data-id="${reply.id}" data-author="${esc(reply.author)}">reply</button></div>
    ${reply.spoiler ? `<details class="spoiler"><summary>Spoiler — click to read</summary><p>${esc(reply.body)}</p></details>` : `<p>${esc(reply.body)}</p>`}
    <button class="vote-btn vote-btn--inline" type="button" data-action="reply-vote" data-id="${reply.id}" aria-label="Upvote reply">▲ ${votes}</button>
    ${kids.length ? `<div class="reply-children">${kids.map((k) => replyCard(k, [], thread)).join("")}</div>` : ""}
  </article>`;
}

/* ---------- submissions ---------- */

function submissionsView() {
  const pitches = S().pitches;
  const statuses = ["Pending Review", "Shortlisted", "Scheduled", "Archived"];
  return `<h2 class="section">★ Pitch a Screening ★</h2>
  <p class="welcome">Members can propose a film or event for the programme. Officers review every pitch.</p>
  <form id="pitch-form" class="inline-form box box--wide">
    <div class="row"><label for="pitch-title">Film title (max 120)</label><input id="pitch-title" maxlength="120" required></div>
    <div class="grid-2">
      <div class="row"><label for="pitch-year">Year</label><input id="pitch-year" type="number" min="1890" max="2035" required></div>
      <div class="row"><label for="pitch-director">Director (max 100)</label><input id="pitch-director" maxlength="100" required></div>
    </div>
    <div class="row"><label for="pitch-format">Preferred format</label>
      <select id="pitch-format"><option>35mm</option><option>16mm</option><option>70mm</option><option>DCP</option><option>4K restoration</option><option>Not sure</option></select>
    </div>
    <div class="row"><label for="pitch-rationale">Why should we screen it? (max 800)</label>
      <textarea id="pitch-rationale" rows="4" maxlength="800" required></textarea></div>
    <div class="row"><label for="pitch-link">Reference link (optional, http/https)</label>
      <input id="pitch-link" type="url" maxlength="300" placeholder="https://letterboxd.com/film/..."></div>
    <button class="btn btn--primary" type="submit">Submit pitch</button>
    ${!isMember() ? `<p class="hint">You will be asked to log in when you submit.</p>` : ""}
  </form>

  <h2 class="section">★ Your Pitch Tracker ★</h2>
  ${pitches.length ? `<div class="pitch-list">${pitches.map((p) => `<article class="pitch-card">
    <div class="pitch-head"><h3>${esc(p.title)} <span class="meta">(${esc(p.year)})</span></h3>
      <span class="status status--${esc(p.status.toLowerCase().replace(/\s+/g, "-"))}">${esc(p.status)}</span></div>
    <p class="meta">${esc(p.director)} · ${esc(p.format)} · submitted ${esc(fmtDate(p.at))}</p>
    <p>${esc(p.rationale)}</p>
    ${p.note ? `<p class="officer-note"><b>Officer note:</b> ${esc(p.note)}</p>` : ""}
    ${p.link ? `<p><a href="${esc(p.link)}" rel="noopener noreferrer" target="_blank">Reference link</a></p>` : ""}
  </article>`).join("")}</div>` : emptyState("No pitches yet. Your first one could be next month's screening.")}
  <p class="hint">Statuses: ${statuses.join(" → ")}.</p>`;
}

/* ---------- profile ---------- */

function profileView() {
  if (!session) {
    return `<h2 class="section">★ Member Profile ★</h2>
    <div class="lockbox">
      <p>This is the members' area: your watchlist, reviews, RSVPs and pitches live here.</p>
      <a class="btn btn--primary" href="${esc(api.loginUrl(returnPath(), "login"))}">Log in</a>
      <a class="btn" href="${esc(api.loginUrl(returnPath(), "signup"))}">Sign up</a>
    </div>`;
  }
  const st = S();
  const initials = session.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const rsvps = allUpcoming().filter((e) => store.actions.isRsvped(e.id));
  const myReviews = st.reviews.filter((r) => store.actions.isMyReview(r));
  const watched = st.watched.map(filmById).filter(Boolean);

  return `<h2 class="section">★ Member Profile ★</h2>
  <div class="profile-head">
    <div class="avatar" aria-hidden="true">${esc(initials)}</div>
    <div>
      <h3>${esc(session.name)} <span class="role-tag">${esc(session.role)}</span></h3>
      <p class="meta">Member #${esc(session.id)} · signed in on this browser</p>
      <p class="meta">${st.watchlist.length} watchlist · ${watched.length} watched · ${myReviews.length} reviews · ${rsvps.length} RSVPs · ${st.pitches.length} pitches</p>
    </div>
    <form action="/logout" method="post"><button class="btn" type="submit">Log out</button></form>
  </div>

  <div class="profile-grid">
    <section class="panel"><h3>Watchlist</h3>
      ${st.watchlist.length ? `<ul class="plain-list">${st.watchlist.map((id) => filmById(id)).filter(Boolean).map((f) => `<li><a href="#/film/${f.id}">${esc(f.title)}</a> <span class="meta">${f.year}</span></li>`).join("")}</ul>` : emptyState("Nothing on your watchlist yet.")}
    </section>
    <section class="panel"><h3>Watched</h3>
      ${watched.length ? `<ul class="plain-list">${watched.map((f) => `<li><a href="#/film/${f.id}">${esc(f.title)}</a> ${st.ratings[f.id] ? `<span class="meta">${stars(st.ratings[f.id])}</span>` : ""}</li>`).join("")}</ul>` : emptyState("No watched films yet.")}
    </section>
    <section class="panel"><h3>Upcoming RSVPs</h3>
      ${rsvps.length ? `<ul class="plain-list">${rsvps.map((e) => `<li>${esc(e.title)} <span class="meta">${esc(fmtDate(e.start))}</span>
        <button class="link-btn" type="button" data-action="rsvp" data-id="${esc(e.id)}">cancel</button></li>`).join("")}</ul>` : emptyState("No seats reserved. Browse the screenings.")}
    </section>
    <section class="panel"><h3>Your reviews</h3>
      ${myReviews.length ? myReviews.map((r) => {
        const body = `<p>${esc(r.text)}</p>`;
        return `<div class="mini-review">
          <b><a href="#/film/${esc(r.filmId)}">${esc(filmById(r.filmId)?.title || "Film")}</a></b> · ${stars(r.rating)}
          <button class="link-btn" type="button" data-action="delete-review" data-id="${esc(r.id)}">delete</button>
          ${r.spoiler ? `<details class="spoiler"><summary>Spoiler — click to read</summary>${body}</details>` : body}
        </div>`;
      }).join("") : emptyState("No reviews yet.")}
    </section>
  </div>

  ${isCurator() ? curatorPanel() : ""}`;
}

function curatorPanel() {
  const upcoming = allUpcoming();
  const pitches = S().pitches;
  const announcements = ANNOUNCEMENTS.concat(S().announcements);
  return `<h2 class="section">★ Curator / Officer Panel ★</h2>
  <div class="panel">
    <h3>Publish a screening</h3>
    <form id="curator-event-form" class="inline-form">
      <div class="grid-2">
        <div class="row"><label for="ce-title">Title</label><input id="ce-title" maxlength="120" required></div>
        <div class="row"><label for="ce-film">Film (optional)</label><select id="ce-film"><option value="">No linked film</option>
          ${FILMS.map((f) => `<option value="${f.id}">${esc(f.title)}</option>`).join("")}</select></div>
        <div class="row"><label for="ce-date">Date and time</label><input id="ce-date" type="datetime-local" required></div>
        <div class="row"><label for="ce-type">Type</label><select id="ce-type"><option>Screening</option><option>Q&amp;A</option><option>Double Feature</option><option>Workshop</option></select></div>
        <div class="row"><label for="ce-format">Format</label><select id="ce-format"><option>35mm</option><option>16mm</option><option>70mm</option><option>DCP</option><option>4K</option></select></div>
        <div class="row"><label for="ce-capacity">Seats</label><input id="ce-capacity" type="number" min="1" max="500" value="80" required></div>
        <div class="row"><label for="ce-venue">Venue</label><input id="ce-venue" maxlength="80" value="Cinema One" required></div>
        <div class="row"><label for="ce-room">Room</label><input id="ce-room" maxlength="80" value="Main Hall" required></div>
      </div>
      <div class="row"><label for="ce-note">Note</label><input id="ce-note" maxlength="200" placeholder="Doors at 19:00"></div>
      <label class="check"><input type="checkbox" id="ce-published" checked> Publish immediately</label>
      <button class="btn btn--primary" type="submit">Add screening</button>
    </form>
  </div>

  <div class="panel">
    <h3>Manage screenings</h3>
    ${upcoming.length ? `<form id="curator-edit-form" class="inline-form">
      <div class="row"><label for="edit-event">Screening</label><select id="edit-event">
        ${upcoming.map((e) => `<option value="${esc(e.id)}">${esc(e.title)}${e.published === false ? " (draft)" : ""}</option>`).join("")}
      </select></div>
      <div class="grid-2">
        <div class="row"><label for="edit-date">Date and time</label><input id="edit-date" type="datetime-local" required></div>
        <div class="row"><label for="edit-capacity">Seats</label><input id="edit-capacity" type="number" min="1" max="500" value="80" required></div>
        <div class="row"><label for="edit-published">Status</label><select id="edit-published"><option value="yes">Published</option><option value="no">Draft</option></select></div>
      </div>
      <button class="btn" type="submit">Save changes</button>
    </form>` : `<p class="hint">No screenings yet.</p>`}
  </div>

  <div class="panel">
    <h3>Member pitches</h3>
    ${pitches.length ? pitches.map((p) => `<form class="pitch-manage" data-pitch-form data-id="${esc(p.id)}">
      <p><b>${esc(p.title)}</b> (${esc(p.year)}) · ${esc(p.director)} <span class="status status--${esc(p.status.toLowerCase().replace(/\s+/g, "-"))}">${esc(p.status)}</span></p>
      <div class="grid-2">
        <div class="row"><label>Status<select data-role="status">${["Pending Review", "Shortlisted", "Scheduled", "Archived"].map((s) => `<option ${p.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>
        <div class="row"><label>Officer note<input data-role="note" maxlength="200" value="${esc(p.note || "")}"></label></div>
      </div>
      <button class="btn btn--small" type="submit">Save pitch</button>
    </form>`).join("") : emptyState("No pitches to review.")}
  </div>

  <div class="panel">
    <h3>Announcements</h3>
    <form id="announce-form" class="inline-form">
      <div class="row"><label for="announce-text">New announcement (max 300)</label>
        <input id="announce-text" maxlength="300" required></div>
      <label class="check"><input type="checkbox" id="announce-pin"> Pin to the top of the home page</label>
      <button class="btn btn--soft" type="submit">Post announcement</button>
    </form>
    <ul class="plain-list">${announcements.map((a) => `<li>
      ${a.pinned ? '<span class="pin">PINNED</span> ' : ""}${esc(a.text)}
      ${S().announcements.some((x) => x.id === a.id) ? `
        <button class="link-btn" type="button" data-action="pin-announcement" data-id="${esc(a.id)}">${a.pinned ? "unpin" : "pin"}</button>
        <button class="link-btn" type="button" data-action="delete-announcement" data-id="${esc(a.id)}">delete</button>` : ""}
    </li>`).join("")}</ul>
  </div>`;
}

/* ---------- about + misc ---------- */

function aboutView() {
  return `<h2 class="section">★ About Reel Society ★</h2>
  <div class="box box--wide about">
    <p>Reel Society is a members' film club. We screen prints, restorations and digital copies in a room
      with a real projector and seats that are older than most of the films.</p>
    <p>Screenings are open to members; browsing the archive is open to everyone. RSVPs are free but seats are limited,
      so cancel if you cannot make it.</p>
    <p>Pitches, polls and discussions are how the programme gets made. Officers review every pitch and post notes
      in your tracker.</p>
    <p>This build runs entirely on the local machine. Accounts live in the same place as the login page;
      member actions are stored in your browser so the demo works without a cinema database.</p>
    <p><a href="#/screenings">See what is on</a> · <a href="#/archive">Browse the archive</a> · <a href="#/submissions">Pitch a film</a></p>
  </div>`;
}

function notFoundBlock() {
  return `<div class="empty"><p>That page does not exist.</p><a class="btn" href="#/screenings">Back to screenings</a></div>`;
}

/* ---------- events ---------- */

function closeFilm() {
  if (location.hash.startsWith("#/film/")) location.hash = "#/archive";
  else render();
}

function applyRating(filmId, value) {
  store.actions.setRating(filmId, Number(value));
  toast(value === "0" ? "Rating cleared" : "Rated " + stars(Number(value)));
}

function onDocumentClick(e) {
  const el = e.target.closest("[data-action]");
  if (el) {
    e.preventDefault();
    const id = el.dataset.id;
    const action = el.dataset.action;

    if (action === "close-film" && e.target !== el && !e.target.classList.contains("modal-x")) return;
    if (action === "close-film") { closeFilm(); return; }

    if (action === "rsvp") {
      const event = allUpcoming().find((x) => x.id === id);
      if (!event) return;
      if (!protect({ type: "rsvp", id })) return;
      const { left } = seatInfo(event);
      if (!store.actions.isRsvped(id) && left <= 0) { toast("That screening is full.", "warn"); return; }
      const going = store.actions.toggleRsvp(id);
      toast(going ? "Seat reserved. See you there!" : "Seat released.");
      render();
      return;
    }
    if (action === "ics") {
      const event = allUpcoming().find((x) => x.id === id);
      if (event) { api.downloadICS(event); toast("Calendar file downloaded."); }
      return;
    }
    if (action === "watchlist") {
      if (!protect({ type: "watch", id })) return;
      const on = store.actions.toggleWatchlist(id);
      toast(on ? "Added to your watchlist." : "Removed from watchlist.");
      render();
      return;
    }
    if (action === "watched") {
      if (!protect({ type: "watched", id })) return;
      const on = store.actions.toggleWatched(id);
      toast(on ? "Marked as watched." : "Removed from watched.");
      render();
      return;
    }
    if (action === "delete-review") {
      if (!protect({ type: "delete-review", id })) return;
      if (!confirm("Delete this review?")) return;
      if (store.actions.deleteReview(id)) {
        toast("Review deleted.");
        render();
      }
      return;
    }
    if (action === "add-to-list") {
      if (!protect({ type: "list", id })) return;
      const listId = document.getElementById("add-list-select")?.value;
      if (!listId) return;
      toast(store.actions.addToList(listId, id) ? "Added to list." : "Already in that list.");
      render();
      return;
    }
    if (action === "delete-list") {
      if (!confirm("Delete this list? The films stay in the catalogue.")) return;
      store.actions.deleteList(el.dataset.list);
      toast("List deleted.");
      render();
      return;
    }
    if (action === "list-up" || action === "list-down") {
      store.actions.moveInList(el.dataset.list, id, action === "list-up" ? -1 : 1);
      render();
      return;
    }
    if (action === "list-remove") {
      store.actions.removeFromList(el.dataset.list, id);
      toast("Film removed from list.");
      render();
      return;
    }
    if (action === "vote") {
      const pollId = el.dataset.poll;
      const optionId = el.dataset.option;
      if (!protect({ type: "vote", pollId, optionId })) return;
      const poll = POLLS.find((p) => p.id === pollId);
      if (poll && Date.now() > new Date(poll.closes).getTime()) { toast("Voting has closed.", "warn"); return; }
      store.actions.votePoll(pollId, optionId);
      toast("Vote recorded.");
      render();
      return;
    }
    if (action === "thread-vote") {
      if (!protect({ type: "thread-vote", id })) return;
      toast(store.actions.toggleThreadVote(id) ? "Upvoted." : "Upvote removed.");
      render();
      return;
    }
    if (action === "reply-vote") {
      if (!protect({ type: "reply-vote", id })) return;
      store.actions.toggleReplyVote(id);
      render();
      return;
    }
    if (action === "reply-to") {
      if (!protect({ type: "reply-open", id })) return;
      replyParent = id;
      const input = document.getElementById("reply-parent");
      const target = document.getElementById("reply-target");
      if (input) input.value = id;
      if (target) target.innerHTML = `Replying to <b>${esc(el.dataset.author)}</b> · <button type="button" class="link-btn" data-action="reply-cancel">cancel</button>`;
      document.getElementById("reply-body")?.focus();
      return;
    }
    if (action === "reply-cancel") {
      replyParent = null;
      const input = document.getElementById("reply-parent");
      const target = document.getElementById("reply-target");
      if (input) input.value = "";
      if (target) target.textContent = "Replying to the thread";
      return;
    }
    if (action === "pin-announcement") {
      if (!isCurator()) return;
      store.actions.togglePin(id);
      render();
      return;
    }
    if (action === "delete-announcement") {
      if (!isCurator()) return;
      if (!confirm("Delete this announcement?")) return;
      store.actions.deleteAnnouncement(id);
      render();
      return;
    }
  }

  if (e.target.classList.contains("modal-backdrop")) closeFilm();
}

function onDocumentSubmit(e) {
  const form = e.target;
  const val = (id) => document.getElementById(id)?.value || "";

  if (form.id === "review-form") {
    e.preventDefault();
    const filmId = form.dataset.film;
    const text = val("review-text").trim();
    const rating = Number(val("review-rating")) || 0;
    const spoiler = document.getElementById("review-spoiler")?.checked || false;
    if (text.length < 3) { toast("Write a little more first.", "warn"); return; }
    if (!protect({ type: "review", filmId, rating, text, spoiler })) return;
    if (rating > 0 || store.actions.rating(filmId)) {
      store.actions.setRating(filmId, rating);
    }
    store.actions.addReview({ filmId, rating, text, spoiler, author: session.name });
    toast("Review posted.");
    render();
    return;
  }
  if (form.id === "list-form") {
    e.preventDefault();
    if (!protect({ type: "list-new" })) return;
    const name = val("list-name").trim();
    if (!name) return;
    store.actions.addList(name);
    toast("List created.");
    render();
    return;
  }
  if (form.id === "thread-form") {
    e.preventDefault();
    if (!protect({ type: "thread-new" })) return;
    const title = val("thread-title").trim();
    const body = val("thread-body").trim();
    if (title.length < 3 || body.length < 3) { toast("Give the thread a title and a post.", "warn"); return; }
    const thread = store.actions.addThread({ title, body, filmId: val("thread-film"), spoiler: document.getElementById("thread-spoiler").checked, author: session.name });
    toast("Thread posted.");
    location.hash = "#/thread/" + thread.id;
    return;
  }
  if (form.id === "reply-form") {
    e.preventDefault();
    if (!protect({ type: "reply", threadId: form.dataset.thread })) return;
    const body = val("reply-body").trim();
    if (body.length < 2) { toast("Write a reply first.", "warn"); return; }
    store.actions.addReply(form.dataset.thread, { body, spoiler: document.getElementById("reply-spoiler").checked, author: session.name, parentId: replyParent });
    replyParent = null;
    toast("Reply posted.");
    render();
    return;
  }
  if (form.id === "pitch-form") {
    e.preventDefault();
    if (!protect({ type: "pitch" })) return;
    const title = val("pitch-title").trim();
    const year = Number(val("pitch-year"));
    const director = val("pitch-director").trim();
    const rationale = val("pitch-rationale").trim();
    const link = val("pitch-link").trim();
    if (!title || !director || !rationale) { toast("Fill in title, director and rationale.", "warn"); return; }
    if (!Number.isInteger(year) || year < 1890 || year > 2035) { toast("Year must be between 1890 and 2035.", "warn"); return; }
    if (link && !/^https?:\/\//i.test(link)) { toast("Reference link must start with http:// or https://", "warn"); return; }
    store.actions.addPitch({ title, year, director, rationale, format: val("pitch-format"), link });
    toast("Pitch submitted. Track its status below.");
    form.reset();
    render();
    return;
  }
  if (form.id === "curator-event-form") {
    e.preventDefault();
    if (!isCurator()) return;
    const title = val("ce-title").trim();
    const start = val("ce-date");
    const capacity = Number(val("ce-capacity"));
    const venue = val("ce-venue").trim();
    const room = val("ce-room").trim();
    if (!title || !start || !venue || !room) { toast("Title, date, venue and room are required.", "warn"); return; }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) { toast("Seats must be between 1 and 500.", "warn"); return; }
    const filmId = val("ce-film");
    store.actions.addEvent({
      title, start, type: val("ce-type"), format: val("ce-format"), capacity,
      venue, room, note: val("ce-note").trim(), filmIds: filmId ? [filmId] : [],
      published: document.getElementById("ce-published").checked, featured: false,
    });
    toast("Screening added.");
    render();
    return;
  }
  if (form.id === "curator-edit-form") {
    e.preventDefault();
    if (!isCurator()) return;
    const eventId = val("edit-event");
    const start = val("edit-date");
    const capacity = Number(val("edit-capacity"));
    if (!start) { toast("Pick a date and time.", "warn"); return; }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) { toast("Seats must be between 1 and 500.", "warn"); return; }
    store.actions.updateEvent(eventId, { start, capacity, published: val("edit-published") === "yes" });
    toast("Screening updated.");
    render();
    return;
  }
  if (form.id === "announce-form") {
    e.preventDefault();
    if (!isCurator()) return;
    const text = val("announce-text").trim();
    if (!text) return;
    const entry = store.actions.addAnnouncement(text, session.name);
    if (document.getElementById("announce-pin").checked) store.actions.togglePin(entry.id);
    toast("Announcement posted.");
    render();
    return;
  }
  if (form.matches("[data-pitch-form]")) {
    e.preventDefault();
    if (!isCurator()) return;
    const status = form.querySelector('[data-role="status"]').value;
    const note = form.querySelector('[data-role="note"]').value.trim();
    store.actions.setPitchStatus(form.dataset.id, status, note);
    toast("Pitch updated.");
    render();
  }
}

function onDocumentInput(e) {
  if (e.target.id === "q") updateArchiveResults();
}

function onDocumentChange(e) {
  const el = e.target;
  if (el.matches("[data-rating-film]")) {
    if (!isMember()) return;
    applyRating(el.dataset.ratingFilm, el.value);
    return;
  }
  if (el.id === "ev-type" || el.id === "ev-format") {
    eventFilter.type = document.getElementById("ev-type").value;
    eventFilter.format = document.getElementById("ev-format").value;
    render();
    return;
  }
  if (el.id === "thread-sort") {
    threadSort = el.value;
    document.getElementById("thread-list").innerHTML = threadListHtml();
    return;
  }
  if (el.id === "edit-event") {
    const event = allUpcoming().find((e) => e.id === el.value);
    if (event) {
      document.getElementById("edit-date").value = String(event.start).slice(0, 16);
      document.getElementById("edit-capacity").value = event.capacity;
      document.getElementById("edit-published").value = event.published === false ? "no" : "yes";
    }
    return;
  }
  if (el.closest("#archive-filters")) {
    updateArchiveResults();
  }
}

function onDocumentKey(e) {
  if (e.key === "Escape" && document.querySelector(".modal-backdrop")) {
    closeFilm();
    return;
  }
  const tag = document.activeElement?.tagName;
  if (e.key === "/" && !document.querySelector(".modal-backdrop") && !["INPUT", "TEXTAREA", "SELECT"].includes(tag)) {
    e.preventDefault();
    if (document.getElementById("q")) {
      document.getElementById("q").focus();
    } else {
      focusSearch = true;
      location.hash = "#/archive";
      if (location.hash === "#/archive") render();
    }
  }
}

/* ---------- router ---------- */

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [page, id] = raw.split("/");
  return { page: page || "screenings", id };
}

function render() {
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  const { page, id } = parseHash();
  if (page !== "thread") replyParent = null;
  let content = "";
  if (page === "screenings") content = screeningsView();
  else if (page === "archive") content = archiveView();
  else if (page === "film") content = filmView(id);
  else if (page === "watchlists") content = watchlistsView();
  else if (page === "submissions") content = submissionsView();
  else if (page === "profile") content = profileView();
  else if (page === "thread") content = threadView(id);
  else if (page === "about") content = aboutView();
  else content = `<h2 class="section">★ Lost? ★</h2>${notFoundBlock()}`;

  const prevBackdrop = document.querySelector(".modal-backdrop");
  const prevModalScroll = prevBackdrop ? prevBackdrop.scrollTop : 0;
  const sameFilmModal = prevBackdrop && page === "film" && prevBackdrop.dataset.filmId === id;

  document.title = "Reel Society · " + (PAGE_TITLES[page] || "Film club");
  const scrollY = window.scrollY;
  document.getElementById("app").innerHTML = header(page) + `<main id="main">${content}</main>` + footer();

  if (page === "screenings") startCountdown();
  if (page === "archive" || page === "film") {
    updateArchiveResults();
    if (focusSearch) {
      focusSearch = false;
      document.getElementById("q")?.focus();
    }
  }
  if (page === "film") {
    document.getElementById("main")?.setAttribute("aria-hidden", "false");
    const nextBackdrop = document.querySelector(".modal-backdrop");
    if (sameFilmModal && nextBackdrop) {
      nextBackdrop.scrollTop = prevModalScroll;
    } else {
      document.querySelector(".modal-x")?.focus();
      window.scrollTo(0, 0);
    }
  } else {
    window.scrollTo(0, scrollY);
  }
}

function applyPending(pending) {
  if (!pending || !isMember()) return;
  if (pending.type === "rsvp" && !store.actions.isRsvped(pending.id)) {
    const event = allUpcoming().find((e) => e.id === pending.id);
    if (event && seatInfo(event).left > 0) {
      store.actions.toggleRsvp(pending.id);
      toast("Seat reserved. See you there!");
    }
  } else if (pending.type === "watch" && !store.actions.inWatchlist(pending.id)) {
    store.actions.toggleWatchlist(pending.id);
    toast("Added to your watchlist.");
  } else if (pending.type === "vote" && !store.actions.pollVote(pending.pollId)) {
    store.actions.votePoll(pending.pollId, pending.optionId);
    toast("Vote recorded.");
  } else if (pending.type === "review" && pending.filmId && typeof pending.text === "string" && pending.text.trim().length >= 3) {
    const rating = Number(pending.rating) || 0;
    if (rating > 0) store.actions.setRating(pending.filmId, rating);
    store.actions.addReview({
      filmId: pending.filmId,
      rating,
      text: pending.text.trim().slice(0, 800),
      spoiler: !!pending.spoiler,
      author: session.name,
    });
    toast("Review posted.");
  } else {
    return;
  }
  render();
}

async function boot() {
  session = await api.fetchSession();
  store.init(session ? session.id : "guest");
  const pending = api.takeIntent();
  window.addEventListener("hashchange", render);
  document.addEventListener("click", onDocumentClick);
  document.addEventListener("submit", onDocumentSubmit);
  document.addEventListener("change", onDocumentChange);
  document.addEventListener("input", onDocumentInput);
  document.addEventListener("keydown", onDocumentKey);
  render();
  applyPending(pending);
}

boot();
