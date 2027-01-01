// Shared by the public election page and the manage page.

const DB = "minecraft"; // everything for this site lives under this name in the database
const BLOCKS = {
  grass: "#6fbf4a", diamond: "#5fd0d3", gold: "#f2c744", redstone: "#d9534a",
  lapis: "#5b7fe0", amethyst: "#a884e8", pumpkin: "#e58a34", stone: "#a3a3a3"
};

// Firebase never says "no connection", it only keeps trying. So say it ourselves after 10 seconds.
const SLOW = "Still loading. Check your connection. Some networks, like a school's, may block this page.";

function startFirebase() {
  const app = firebase.initializeApp(window.FIREBASE_CONFIG);
  return { auth: firebase.auth(app), db: firebase.database(app) };
}
function reason(err) { return (err && (err.code || err.message)) || "unknown"; }

// Make an element. Text goes in as text, never as HTML, so a name like "<b>" is only a name.
function el(tag, props, ...children) {
  const node = document.createElement(tag);
  Object.entries(props || {}).forEach(function ([key, value]) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  });
  node.append(...children.filter(function (c) { return c !== null && c !== undefined && c !== false; }));
  return node;
}

// Redraw a part of the page, but keep half-typed text, the focus and the cursor. Needs an id on each text field.
function redraw(box, ...children) {
  const typed = Array.from(box.querySelectorAll("input:not([type=radio]):not([type=checkbox]), textarea"))
    .filter(function (f) { return f.id && f.value !== f.defaultValue; })
    .map(function (f) { return [f.id, f.value]; });
  const active = box.contains(document.activeElement) ? document.activeElement : null;
  const key = active && nameOf(active);
  const cursor = active && /^(text|textarea)$/.test(active.type) ? [active.selectionStart, active.selectionEnd] : null;
  box.replaceChildren(...children.filter(Boolean));
  typed.forEach(function ([fieldId, value]) {
    const f = document.getElementById(fieldId);
    if (f) f.value = value;
  });
  const next = key && Array.from(box.querySelectorAll("a, button, input, select, textarea")).find(function (n) { return nameOf(n) === key; });
  if (!next) return;
  next.focus({ preventScroll: true });
  if (cursor) next.setSelectionRange(cursor[0], cursor[1]);
}

function nameOf(node) { return node.id || node.getAttribute("aria-label") || node.textContent; }

// { id: { name, order } } as a list, in order, with the id inside.
function inOrder(things) {
  return Object.entries(things || {})
    .map(function ([id, thing]) { return { ...thing, id: id }; })
    .sort(function (a, b) { return a.order - b.order; });
}

// The jobs people vote on this round, each with its candidates. A runoff has only the tied ones.
// A job nobody runs for is left out, or it would block every vote.
function ballotJobs(election) {
  const first = election.round === "r1";
  return inOrder(election.jobs).filter(function (job) { return first || (election.runoff || {})[job.id]; }).map(function (job) {
    const candidates = inOrder((election.candidates || {})[job.id]).filter(function (c) { return first || election.runoff[job.id][c.id]; });
    return { ...job, candidates: candidates };
  }).filter(function (job) { return job.candidates.length; });
}

// Who won a job: the most votes in the last round that had this job. null when it has no results yet.
function outcome(election, jobId) {
  const results = election.results || {};
  const round = Object.keys(results).sort().filter(function (r) { return results[r][jobId]; }).pop();
  if (!round) return null;
  const votes = results[round][jobId];
  const rows = inOrder((election.candidates || {})[jobId])
    .filter(function (c) { return c.id in votes; })
    .map(function (c) { return { ...c, votes: votes[c.id] }; })
    .sort(function (a, b) { return b.votes - a.votes; });
  if (!rows.length) return null;
  const picked = (election.decided || {})[jobId]; // the admin broke a second tie
  const top = rows.filter(function (r) { return r.votes === rows[0].votes; });
  const winner = rows.find(function (r) { return r.id === picked; }) || (top.length === 1 ? top[0] : null);
  return { round: round, rows: rows, winner: winner, tied: winner ? [] : top, picked: !!picked };
}

function face(block) {
  const f = el("span", { className: "face" });
  f.style.backgroundColor = BLOCKS[block] || BLOCKS.stone;
  return f;
}

// The flag of a job, or null. It is saved as a small picture, next to the job's name.
function flag(job) { return job.flag ? el("img", { className: "flag", src: job.flag, alt: "" }) : null; }

// One job's result: the winner or the tie, and a bar for each candidate.
function resultCard(election, job) {
  const o = outcome(election, job.id);
  if (!o) return null;
  const total = Math.max(1, o.rows.reduce(function (sum, r) { return sum + r.votes; }, 0));
  const headline = o.winner ? o.winner.name + " wins" + (o.picked ? " (tie broken by the admin)" : "") : "Tie: " + o.tied.map(function (t) { return t.name; }).join(" and ");
  return el("section", { className: "panel" },
    el("h2", {}, flag(job), job.name),
    el("p", { className: "headline" }, headline),
    o.round === "r1" ? null : el("p", { className: "muted" }, "Runoff result"),
    el("ul", { className: "rows" }, ...o.rows.map(function (r) {
      const bar = el("span", { className: "bar" });
      bar.style.width = Math.round((r.votes / total) * 100) + "%";
      bar.style.backgroundColor = BLOCKS[r.block] || BLOCKS.stone;
      return el("li", {}, face(r.block), el("span", { className: "grow" }, r.name, el("span", { className: "track" }, bar)),
        el("span", {}, r.votes + (r.votes === 1 ? " vote" : " votes")));
    })));
}
