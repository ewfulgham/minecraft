// Who holds which job. Press a name to open the profile. The admin puts the winners here from the manage page.
(function () {
  const note = document.getElementById("note");
  const view = document.getElementById("view");
  const opened = new Set(); // the open profiles, so an update doesn't close them

  function say(text, isProblem) {
    note.textContent = text;
    note.classList.toggle("problem", !!isProblem);
  }
  function part(label, text) { return text ? el("p", {}, el("span", { className: "muted" }, label), text) : null; }

  function profile(l) {
    const box = el("details", { className: "leader", open: opened.has(l.id), ontoggle: function () { if (box.open) opened.add(l.id); else opened.delete(l.id); } },
      el("summary", {}, flag(l) || face(l.block), el("span", { className: "grow" }, el("span", { className: "muted" }, l.job), el("strong", {}, l.name))),
      part("About", l.about),
      part("Promised", l.promise),
      part("In office since", new Date(l.since).toLocaleDateString("en-US", { month: "long", year: "numeric" })));
    return box;
  }

  let db;
  try {
    db = startFirebase().db;
  } catch (e) {
    console.error("Leaders: Firebase did not start", e);
    return say("Could not load. Check your connection and reload the page.", true);
  }
  const slow = setTimeout(function () { say(SLOW, true); }, 10000);
  db.ref(DB + "/leaders").on("value", function (snap) {
    clearTimeout(slow);
    const list = inOrder(snap.val());
    say(list.length ? "Press a name to see the profile." : "Nobody is in office yet. The winners show up here after the election.");
    redraw(view, ...list.map(profile));
  }, function (err) {
    clearTimeout(slow);
    console.warn("Leaders: not readable", err);
    say("Could not load the list (" + reason(err) + ").", true);
  });
})();
