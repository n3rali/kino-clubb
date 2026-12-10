// Presentation helpers shared by the views. Everything user-supplied goes
// through esc() before it is placed in a template string.

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function stars(value) {
  if (!value) return "Not rated";
  const halves = Math.round(value * 2);
  const full = Math.floor(halves / 2);
  const half = halves % 2 ? "½" : "";
  return "★".repeat(full) + half;
}

export function cover(film, cls = "") {
  let hue = 0;
  for (const ch of film.title) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  const eager = cls.includes("cover--hero");
  const img = film.poster
    ? `<img class="cover-img" src="${esc(film.poster)}" alt="Poster for ${esc(film.title)}"${eager ? "" : ' loading="lazy"'} onerror="this.remove()">`
    : "";
  const containerA11y = film.poster ? "" : ` role="img" aria-label="Poster for ${esc(film.title)}"`;
  const textHidden = film.poster ? ' aria-hidden="true"' : "";
  return `<div class="cover ${cls}" style="--h:${hue}"${containerA11y}>
    ${img}
    <span class="cover-title"${textHidden}>${esc(film.title)}</span>
    <span class="cover-year"${textHidden}>${film.year}</span>
  </div>`;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function dateBadge(iso) {
  const d = new Date(iso);
  return `<div class="date-badge"><span>${MONTHS[d.getMonth()]}</span><b>${d.getDate()}</b></div>`;
}

export function fmtDate(iso) {
  return new Date(iso).toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
  });
}

export function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function fmtDateTime(iso) {
  return fmtDate(iso) + ", " + fmtTime(iso);
}

export function emptyState(message, cta = "") {
  return `<div class="empty"><p>${esc(message)}</p>${cta}</div>`;
}

export function toast(message, kind = "ok") {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.className = "toast is-visible toast--" + kind;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { el.className = "toast"; }, 3600);
}
