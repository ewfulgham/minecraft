// The public election page: meet the candidates, vote with a code, see the results.
(function () {
  const note = document.getElementById("note");
  const view = document.getElementById("view");
  let db, election = null;
  let code = "", voter = "", step = "code"; // step: "code", then "ballot", then "done"
  let picks = {}; // { job id: candidate id }
  let seen = ""; // the stage and round on screen, to notice when a new vote starts
  let mark = null; // the "this code has voted" mark we follow

  function say(text, isProblem) {
    note.textContent = text;
    note.classList.toggle("problem", !!isProblem);
  }

  // "gold 7k2p9x" and "GOLD-7K2P9X" are the same code. Returns "" when it can't be a code.
  function cleanCode(text) {
    const m = text.toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^([A-Z]{3,8})([A-Z0-9]{6})$/);
    return m ? m[1] + "-" + m[2] : "";
  }

  // Look up one code. The rules let anyone check a code they know, but not list them.
  function checkCode(text) {
    const wanted = cleanCode(text);
    if (!wanted) return say("That is not a full code. It looks like GOLD-7K2P9X.", true);
    const round = election.round;
    say("Checking your code");
    const slow = setTimeout(function () { say(SLOW, true); }, 10000);
    Promise.all([db.ref(DB + "/voters/" + wanted).once("value"), db.ref(DB + "/voted/" + round + "/" + wanted).once("value")]).then(function ([who, used]) {
      if (!election || election.stage !== "voting" || election.round !== round) return; // it changed while we waited
      if (!who.val()) return say("That code is not on the list. Check it, or ask for a new one.", true);
      if (used.val()) return say("This code has already voted. If that wasn't you, tell the person who runs the election.", true);
      code = wanted;
      voter = who.val().name;
      step = "ballot";
      followMark();
      draw();
    }, function (err) {
      console.warn("Election: code not checked", err);
      say("Could not check the code (" + reason(err) + "). Try again.", true);
    }).finally(function () { clearTimeout(slow); });
  }

  // If the admin erases the votes, this voter has to vote again. A phone that slept through it sees only that the mark is gone.
  function followMark() {
    unfollowMark();
    mark = db.ref(DB + "/voted/" + election.round + "/" + code);
    mark.on("value", function (snap) {
      if (step !== "done" || snap.val()) return;
      step = "code";
      picks = {};
      draw();
      say("The votes were erased, so your vote is gone too. Please vote again.", true);
    }, function (err) { console.warn("Election: can't follow the vote", err); });
  }
  function unfollowMark() {
    if (mark) mark.off();
    mark = null;
  }

  function castVote() {
    // Only jobs and candidates that still exist count as picked.
    const chosen = ballotJobs(election).map(function (j) { return { job: j, pick: j.candidates.find(function (c) { return c.id === picks[j.id]; }) }; });
    const missing = chosen.filter(function (x) { return !x.pick; });
    if (missing.length) return say("Pick someone for " + missing.map(function (x) { return x.job.name; }).join(" and ") + " first.", true);
    if (!confirm("Your vote:\n\n" + chosen.map(function (x) { return x.job.name + ": " + x.pick.name; }).join("\n") + "\n\nYou can't change it later. Send it?")) return;
    const ballot = Object.fromEntries(chosen.map(function (x) { return [x.job.id, x.pick.id]; })), votedPath = "voted/" + election.round + "/" + code, sentIn = seen;
    const button = document.getElementById("cast");
    button.disabled = true;
    say("Sending your vote");
    const slow = setTimeout(function () { say("Still sending. Check your connection and keep this page open."); }, 8000);
    // Both are saved together or not at all. The rules refuse one without the other.
    db.ref(DB).update({ ["ballots/" + election.round + "/" + code]: ballot, [votedPath]: true }).then(function () {
      step = "done";
      draw();
    }, function (err) {
      console.warn("Election: vote refused", err);
      // When the connection drops before the answer arrives, Firebase sends the vote again and the second one is refused. So look first.
      return db.ref(DB + "/" + votedPath).once("value").then(function (snap) { return snap.val() === true; }, function () { return false; }).then(function (saved) {
        if (saved) {
          if (seen === sentIn) step = "done"; // not when a runoff opened in the meantime
          draw();
          return say("This code's vote is saved. If you didn't send it, tell the person who runs the election.");
        }
        button.disabled = false;
        say("Your vote was not saved (" + reason(err) + "). The code may be used already, or voting just ended.", true);
      });
    }).finally(function () { clearTimeout(slow); });
  }

  function codeForm() {
    return el("form", { className: "panel", onsubmit: function (ev) { ev.preventDefault(); checkCode(ev.target.elements.code.value); } },
      el("h2", {}, "Vote"),
      el("label", {}, "Your voting code", el("input", { id: "code", name: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: false, placeholder: "GOLD-7K2P9X", defaultValue: code })),
      el("button", { type: "submit" }, "Next"));
  }

  function ballot() {
    return el("form", { onsubmit: function (ev) { ev.preventDefault(); castVote(); } },
      ...ballotJobs(election).map(function (job) {
        return el("fieldset", { className: "panel" }, el("legend", {}, flag(job), job.name),
          ...job.candidates.map(function (c) {
            const radio = el("input", { type: "radio", name: job.id, id: "pick-" + c.id, checked: picks[job.id] === c.id, onchange: function () { picks[job.id] = c.id; say("Hi " + voter + ". Pick one for each job."); } });
            return el("label", { className: "choice" }, radio, face(c.block), el("span", { className: "grow" }, el("strong", {}, c.name), c.pitch ? el("span", { className: "muted" }, c.pitch) : null));
          }));
      }),
      el("button", { type: "submit", id: "cast", className: "big" }, "Cast my vote"));
  }

  function candidateCards() {
    return inOrder(election.jobs).map(function (job) {
      const people = inOrder((election.candidates || {})[job.id]);
      return el("section", { className: "panel" }, el("h2", {}, flag(job), job.name),
        people.length ? el("ul", { className: "rows" }, ...people.map(function (c) {
          return el("li", {}, face(c.block), el("span", { className: "grow" }, el("strong", {}, c.name), c.pitch ? el("span", { className: "muted" }, c.pitch) : null));
        })) : el("p", { className: "muted" }, "No candidates yet."));
    });
  }

  function resultCards() { return inOrder(election.jobs).map(function (job) { return resultCard(election, job); }); }

  function draw() {
    const stage = election && election.stage;
    document.getElementById("title").textContent = (election && election.title) || "Elections";
    if (!stage) { say("There is no election right now."); return redraw(view); }
    if (stage === "setup") { say("Voting opens soon. Meet the candidates while you wait."); return redraw(view, ...candidateCards()); }
    if (stage === "counting") { say("Voting is over. The votes are being counted."); return redraw(view); }
    if (stage === "results") {
      const tie = inOrder(election.jobs).some(function (job) { const o = outcome(election, job.id); return o && !o.winner; });
      say(tie ? "Voting is over, but there is a tie. Keep your code in case there is a runoff." : "Voting is over. Here are the results.");
      return redraw(view, ...resultCards());
    }
    const runoff = election.round !== "r1";
    if (step === "done") {
      say("Your vote is counted. Results show here when voting ends.");
      return redraw(view, el("section", { className: "panel" }, el("h2", {}, "Thanks, " + voter), el("p", {}, "This code is used up for this round. Keep it in case there is a runoff.")));
    }
    if (step === "ballot") { say("Hi " + voter + ". Pick one for each job."); return redraw(view, ballot()); }
    say(runoff ? "Runoff: there was a tie, so please vote again with the same code." : "Voting is open.");
    // In a runoff, also show the jobs that are already settled.
    const settled = runoff ? inOrder(election.jobs).filter(function (job) { return !(election.runoff || {})[job.id]; }).map(function (job) { return resultCard(election, job); }) : candidateCards();
    redraw(view, codeForm(), ...settled);
  }

  // A newer link opened in this tab changes only the part after the #, and the browser doesn't reload for that. So reload here.
  window.addEventListener("hashchange", function () { location.reload(); });
  try {
    db = startFirebase().db;
  } catch (e) {
    console.error("Election: Firebase did not start", e);
    return say("Could not load. Check your connection and reload the page.", true);
  }
  // A link can carry the code after the #. That part of an address is never sent to the web server.
  code = cleanCode(location.hash);
  if (code) history.replaceState(null, "", location.pathname);

  const slow = setTimeout(function () { say(SLOW, true); }, 10000);
  db.ref(DB + "/election").on("value", function (snap) {
    clearTimeout(slow);
    election = snap.val();
    const now = election ? election.stage + " " + election.round : "";
    if (now !== seen) { // a new stage or round: everyone starts at the code again
      seen = now;
      unfollowMark();
      step = "code";
      picks = {};
    }
    draw();
  }, function (err) {
    clearTimeout(slow);
    console.warn("Election: not readable", err);
    say("Could not load the election (" + reason(err) + ").", true);
  });
})();
