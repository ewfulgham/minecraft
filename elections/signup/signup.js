// The sign-up form for people who want to run. The person who runs the election decides who gets on the ballot.
//   The link carries a key after the #. Without a working key the database refuses the form.
//   Each browser gets a random id, and the database takes one form per id. A website can't recognize a device
//   better than that: another browser or a private window counts as a new one.
(function () {
  const note = document.getElementById("note");
  const view = document.getElementById("view");
  const key = location.hash.slice(1);
  let db, id = "", election = null, open = false, mine = null;
  let waiting = 3; // the first answers still to come: the election, the link, and this browser's own sign-up
  let sending = false;
  let shownJobs = ""; // the jobs in the form on screen
  let jobs = {}, block = "grass"; // picked so far

  function say(text, isProblem) {
    note.textContent = text;
    note.classList.toggle("problem", !!isProblem);
  }

  // This browser's id, made once. Returns "" when the browser can't remember anything.
  function browserId() {
    try {
      let saved = localStorage.getItem("signup-id");
      if (!saved) {
        saved = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
        localStorage.setItem("signup-id", saved);
      }
      return saved;
    } catch (e) {
      console.warn("Sign-up: storage is blocked", e);
      return "";
    }
  }

  function send(form) {
    const name = form.elements.name.value.trim(), pitch = form.elements.pitch.value.trim();
    const wanted = inOrder(election.jobs).filter(function (j) { return jobs[j.id]; });
    if (!name) return say("Type your Minecraft name first.", true);
    if (!wanted.length) return say("Pick at least one job.", true);
    const signup = { name: name, jobs: Object.fromEntries(wanted.map(function (j) { return [j.id, true]; })), block: block, link: key, order: Date.now() };
    if (pitch) signup.pitch = pitch;
    const button = document.getElementById("send");
    sending = button.disabled = true;
    say("Sending");
    const slow = setTimeout(function () { say("Still sending. Check your connection and keep this page open."); }, 8000);
    db.ref(DB).update({ ["signups/" + id]: signup }).then(function () {
      sending = false;
      draw();
    }, function (err) {
      console.warn("Sign-up: refused", err);
      sending = button.disabled = false;
      draw();
      // When the connection drops before the answer arrives, Firebase sends the form again and the second one is refused.
      if (!mine) say("Not sent (" + reason(err) + "). Sign-ups may have just closed.", true);
    }).finally(function () { clearTimeout(slow); });
  }

  function signupForm() {
    const blocks = el("select", { id: "block", onchange: function () { block = blocks.value; } },
      ...Object.keys(BLOCKS).map(function (b) { return el("option", { value: b, selected: b === block }, b); }));
    return el("form", { onsubmit: function (ev) { ev.preventDefault(); if (!sending) send(ev.target); } },
      el("section", { className: "panel" },
        el("label", {}, "Your Minecraft name (not your real name)", el("input", { id: "name", name: "name", maxLength: 40, autocomplete: "off", autocapitalize: "off", spellcheck: false })),
        el("label", {}, "What you promise (you can leave this empty)", el("textarea", { id: "pitch", name: "pitch", maxLength: 200, rows: 3 })),
        el("label", {}, "Your block", blocks)),
      el("fieldset", { className: "panel" }, el("legend", {}, "Jobs you want"),
        ...inOrder(election.jobs).map(function (job) {
          const box = el("input", { type: "checkbox", id: "job-" + job.id, checked: !!jobs[job.id], onchange: function () { jobs[job.id] = box.checked; } });
          return el("label", { className: "choice" }, box, el("span", { className: "grow" }, job.name));
        })),
      el("button", { type: "submit", id: "send", className: "big" }, "Send"));
  }

  function draw() {
    if (waiting || sending) return;
    if (mine) {
      say(mine.added ? "You are on the ballot." : "Your sign-up is sent.");
      const wanted = inOrder(election && election.jobs).filter(function (j) { return mine.jobs[j.id]; }).map(function (j) { return j.name; });
      return redraw(view, el("section", { className: "panel" }, el("h2", {}, "Thanks, " + mine.name),
        wanted.length ? el("p", {}, "You signed up for " + wanted.join(" and ") + ".") : null,
        mine.added || !election || election.stage !== "setup" ? null : el("p", {}, "The person who runs the election checks it first. Then you show up with the other candidates."),
        el("p", { className: "muted" }, "Each device can sign up once. Made a mistake? Ask the person who sent you the link.")));
    }
    if (!open || !election || election.stage !== "setup") { say("Sign-ups are closed."); return redraw(view); }
    if (!inOrder(election.jobs).length) { say("There are no jobs to run for yet. Try again later."); return redraw(view); }
    // Keep the form that is on screen while the jobs are the same. A redraw closes the keyboard on a phone.
    const nowJobs = JSON.stringify(inOrder(election.jobs).map(function (j) { return [j.id, j.name]; }));
    if (document.getElementById("send") && nowJobs === shownJobs) return;
    shownJobs = nowJobs;
    say("Fill this in to run. You can send it once, so check it first.");
    redraw(view, signupForm());
  }

  // Follow one path and redraw when it changes.
  function watch(path, take) {
    let first = true;
    db.ref(DB + "/" + path).on("value", function (snap) {
      if (first) { first = false; waiting -= 1; }
      if (!waiting) clearTimeout(slow);
      take(snap.val());
      draw();
    }, function (err) {
      clearTimeout(slow);
      console.warn("Sign-up: can't read " + path, err);
      say("Could not load the form (" + reason(err) + ").", true);
    });
  }

  // A newer link opened in this tab changes only the part after the #, and the browser doesn't reload for that. So reload here.
  window.addEventListener("hashchange", function () { location.reload(); });
  if (!/^[A-Z]{3,8}-[A-Z0-9]{6}$/.test(key)) return say("This link is not complete. Ask for the link again.", true);
  id = browserId();
  if (!id) return say("This browser can't remember that you signed up, so the form is off. Open the link in Safari or Chrome.", true);
  try {
    db = startFirebase().db;
  } catch (e) {
    console.error("Sign-up: Firebase did not start", e);
    return say("Could not load. Check your connection and reload the page.", true);
  }
  const slow = setTimeout(function () { say(SLOW, true); }, 10000);
  watch("election", function (v) { election = v; });
  watch("signupLink/" + key, function (v) { open = v === true; });
  watch("signups/" + id, function (v) { mine = v; });
})();
