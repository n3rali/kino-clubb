// Thin service layer: the only file that talks to the server or the browser
// storage APIs. Swap fetchSession() and store.js persistence for real endpoints
// when a backend for screenings, reviews and pitches exists.

const INTENT_KEY = "reel.intent";

export async function fetchSession() {
  try {
    const res = await fetch("/api/me", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return data.authenticated ? data : null;
  } catch {
    return null;
  }
}

export function loginUrl(returnTo, section) {
  const path = returnTo.startsWith("/film.html") ? returnTo : "/film.html";
  return "/?next=" + encodeURIComponent(path) + (section ? "#" + section : "");
}

export function rememberIntent(intent) {
  try { sessionStorage.setItem(INTENT_KEY, JSON.stringify(intent)); } catch { /* private mode */ }
}

export function takeIntent() {
  try {
    const raw = sessionStorage.getItem(INTENT_KEY);
    sessionStorage.removeItem(INTENT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function icsDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
    "T" + p(d.getHours()) + p(d.getMinutes()) + "00";
}

function icsUtc(d) {
  const p = (n) => String(n).padStart(2, "0");
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) +
    "T" + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + "Z";
}

function icsText(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/;/g, "\\;")
    .replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

export function downloadICS(event) {
  const start = new Date(event.start);
  const end = new Date(start.getTime() + (event.type === "Double Feature" ? 4 : 2) * 3600 * 1000);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Reel Society//Screenings//EN",
    "BEGIN:VEVENT",
    "UID:" + event.id + "@reel-society.local",
    "DTSTAMP:" + icsUtc(new Date()),
    "DTSTART:" + icsDate(start),
    "DTEND:" + icsDate(end),
    "SUMMARY:" + icsText(event.title + " (" + event.format + ")"),
    "LOCATION:" + icsText(event.venue + ", " + event.room),
    "DESCRIPTION:" + icsText((event.note || "") + " Reel Society, Cinema One."),
    "END:VEVENT", "END:VCALENDAR",
  ];
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = event.id + "-reel-society.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
