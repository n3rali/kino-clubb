// State + persistence layer. One JSON blob per member in localStorage; the
// shape is deliberately flat so it can become rows in a real database later.
const PREFIX = "reel.state.v1.";
const SHARED_KEY = "reel.shared.v1";
// member-only data stays per account; community data is visible to everyone
// in this browser until a real backend replaces localStorage.
const SHARED_FIELDS = new Set([
  "reviews", "pitches", "threads", "replies", "announcements", "events", "eventOverrides",
]);
let userId = null;
let state = null;
let listeners = [];

const DEFAULTS = () => ({
  rsvps: [],
  watchlist: [],
  watched: [],
  ratings: {},
  reviews: [],
  pollVotes: {},
  pitches: [],
  lists: [],
  threads: [],
  replies: {},
  threadVotes: {},
  replyVotes: {},
  announcements: [],
  events: [],
  eventOverrides: {},
});

function read(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function init(id) {
  userId = id;
  state = DEFAULTS();
  Object.assign(state, read(SHARED_KEY), read(PREFIX + id));
}

export function getState() { return state; }
export function getUserId() { return userId; }

export function save() {
  const personal = {};
  const shared = {};
  for (const [key, value] of Object.entries(state)) {
    (SHARED_FIELDS.has(key) ? shared : personal)[key] = value;
  }
  try {
    localStorage.setItem(PREFIX + userId, JSON.stringify(personal));
    localStorage.setItem(SHARED_KEY, JSON.stringify(shared));
  } catch { /* ignore quota */ }
  listeners.forEach((fn) => fn(state));
}

export function onChange(fn) { listeners.push(fn); }

export function reset() {
  state = DEFAULTS();
  save();
}

const uid = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const bool = (v) => v === true;

export const actions = {
  isRsvped: (eventId) => state.rsvps.includes(eventId),
  toggleRsvp(eventId) {
    const i = state.rsvps.indexOf(eventId);
    if (i >= 0) { state.rsvps.splice(i, 1); save(); return false; }
    state.rsvps.push(eventId);
    save();
    return true;
  },
  isWatched: (filmId) => state.watched.includes(filmId),
  toggleWatched(filmId) {
    const i = state.watched.indexOf(filmId);
    if (i >= 0) { state.watched.splice(i, 1); save(); return false; }
    state.watched.push(filmId);
    save();
    return true;
  },
  inWatchlist: (filmId) => state.watchlist.includes(filmId),
  toggleWatchlist(filmId) {
    const i = state.watchlist.indexOf(filmId);
    if (i >= 0) { state.watchlist.splice(i, 1); save(); return false; }
    state.watchlist.push(filmId);
    save();
    return true;
  },
  rating: (filmId) => state.ratings[filmId] || 0,
  setRating(filmId, value) {
    if (!value) delete state.ratings[filmId];
    else state.ratings[filmId] = Number(value);
    save();
  },
  isMyReview(review) {
    if (!review || userId === null || userId === "guest") return false;
    if (review.authorId !== undefined && review.authorId !== null) {
      return String(review.authorId) === String(userId);
    }
    return !!review.mine;
  },
  addReview({ filmId, rating, text, spoiler, author }) {
    const score = rating !== undefined ? (Number(rating) || 0) : (state.ratings[filmId] || 0);
    const review = {
      id: uid("rv"), filmId, author: author || "You", authorId: userId, rating: score,
      text, spoiler: bool(spoiler), at: new Date().toISOString(),
    };
    state.reviews.unshift(review);
    save();
    return review;
  },
  deleteReview(reviewId) {
    const target = state.reviews.find((r) => r.id === reviewId);
    if (!actions.isMyReview(target)) return false;
    state.reviews = state.reviews.filter((r) => r.id !== reviewId);
    save();
    return true;
  },
  pollVote: (pollId) => state.pollVotes[pollId] || null,
  votePoll(pollId, optionId) {
    state.pollVotes[pollId] = optionId;
    save();
  },
  addPitch(pitch) {
    const entry = {
      id: uid("pitch"), status: "Pending Review", note: "", at: new Date().toISOString(),
      ...pitch,
    };
    state.pitches.unshift(entry);
    save();
    return entry;
  },
  setPitchStatus(pitchId, status, note) {
    const pitch = state.pitches.find((p) => p.id === pitchId);
    if (!pitch) return;
    pitch.status = status;
    if (note !== undefined) pitch.note = note;
    save();
  },
  deletePitch(pitchId) {
    state.pitches = state.pitches.filter((p) => p.id !== pitchId);
    save();
  },
  addList(name) {
    const list = { id: uid("list"), name, films: [], at: new Date().toISOString() };
    state.lists.unshift(list);
    save();
    return list;
  },
  deleteList(listId) {
    state.lists = state.lists.filter((l) => l.id !== listId);
    save();
  },
  addToList(listId, filmId) {
    const list = state.lists.find((l) => l.id === listId);
    if (!list || list.films.includes(filmId)) return false;
    list.films.push(filmId);
    save();
    return true;
  },
  removeFromList(listId, filmId) {
    const list = state.lists.find((l) => l.id === listId);
    if (!list) return;
    list.films = list.films.filter((id) => id !== filmId);
    save();
  },
  moveInList(listId, filmId, dir) {
    const list = state.lists.find((l) => l.id === listId);
    if (!list) return;
    const i = list.films.indexOf(filmId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.films.length) return;
    [list.films[i], list.films[j]] = [list.films[j], list.films[i]];
    save();
  },
  addThread({ title, body, filmId, spoiler, author }) {
    const thread = {
      id: uid("t"), title, body, filmId: filmId || null, author,
      at: new Date().toISOString(), pinned: false, upvotes: 0,
      spoiler: bool(spoiler), replies: [],
    };
    state.threads.unshift(thread);
    save();
    return thread;
  },
  addReply(threadId, { body, spoiler, author, parentId }) {
    const reply = {
      id: uid("r"), author, at: new Date().toISOString(),
      body, spoiler: bool(spoiler), upvotes: 0, parentId: parentId || null,
    };
    (state.replies[threadId] = state.replies[threadId] || []).push(reply);
    save();
    return reply;
  },
  toggleThreadVote(threadId) {
    const on = !state.threadVotes[threadId];
    if (on) state.threadVotes[threadId] = true;
    else delete state.threadVotes[threadId];
    save();
    return on;
  },
  toggleReplyVote(replyId) {
    const on = !state.replyVotes[replyId];
    if (on) state.replyVotes[replyId] = true;
    else delete state.replyVotes[replyId];
    save();
    return on;
  },
  replyVoted: (replyId) => !!state.replyVotes[replyId],
  threadVoted: (threadId) => !!state.threadVotes[threadId],
  addAnnouncement(text, author) {
    const entry = { id: uid("a"), text, author, at: new Date().toISOString(), pinned: false };
    state.announcements.unshift(entry);
    save();
    return entry;
  },
  togglePin(announcementId) {
    const a = state.announcements.find((x) => x.id === announcementId);
    if (a) { a.pinned = !a.pinned; save(); }
  },
  deleteAnnouncement(announcementId) {
    state.announcements = state.announcements.filter((a) => a.id !== announcementId);
    save();
  },
  addEvent(event) {
    state.events.push({ custom: true, taken: 0, published: false, ...event, id: uid("e") });
    save();
  },
  updateEvent(eventId, patch) {
    const custom = state.events.find((e) => e.id === eventId);
    if (custom) { Object.assign(custom, patch); save(); return; }
    state.eventOverrides[eventId] = { ...state.eventOverrides[eventId], ...patch };
    save();
  },
};
