// Set up and run the election.
//   A helper can edit everything during setup, then lock it. After that he can only look.
//   The owner can do that too, and can also end voting, start a runoff, unlock, and choose helpers.
// Hiding a button is only for looks. The database rules are what refuse a change after the lock.
(function () {
  const note = document.getElementById("note");
  const view = document.getElementById("view");
  const account = document.getElementById("account");
  const WORDS = ["GOLD", "IRON", "WOOD", "STONE", "COAL", "CLAY", "SAND", "LAPIS", "EMERALD", "DIAMOND"];
  const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0 or 1: they are easy to mix up
  const LOGIN_ERRORS = {
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "Wrong email or password.",
    "auth/invalid-email": "That is not a full email address.",
    "auth/too-many-requests": "Too many tries. Wait a few minutes.",
    "auth/network-request-failed": "No connection. Try again."
  };
  let auth, db, user = null, role = ""; // role: "", "helper" or "owner"
  let election = null, loaded = false, voters = {}, voted = {}, helpers = {}, people = null, signups = {}, signupLink = {}, leaders = {};
  let watching = [], votedRef = null, votedRound = "";
  let pressing = false, drawLater = false, release = 0, soon = 0, slow = 0;
  let drawn = ""; // the stage on screen

  function say(text, isProblem) {
    note.textContent = text;
    note.classList.toggle("problem", !!isProblem);
  }
  function newId(letter) { return letter + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); }

  // A code nobody can guess: a word, then 6 random letters and numbers.
  function newCode() {
    const bytes = [];
    while (bytes.length < 7) { // skip bytes that would make some letters more likely than others
      const b = crypto.getRandomValues(new Uint8Array(1))[0];
      if (b < (bytes.length ? 248 : 250)) bytes.push(b);
    }
    return WORDS[bytes[0] % WORDS.length] + "-" + bytes.slice(1).map(function (b) { return LETTERS[b % LETTERS.length]; }).join("");
  }

  // Save changes together: all of them or none. The page redraws from the database, so a refused change goes back.
  function save(changes, done) {
    say("Saving");
    return db.ref(DB).update(changes).then(function () { say(done); return true; }, function (err) {
      console.warn("Election: not saved", err);
      drawSoon();
      say("Not saved (" + reason(err) + ").", true);
      return false;
    });
  }

  // ---------- Setup ----------

  // A field that saves when you leave it.
  function field(label, id, value, max, path, what, long) {
    const input = el(long ? "textarea" : "input", { id: id, defaultValue: value, maxLength: max, autocomplete: "off", onchange: function () {
      const text = input.value.trim();
      if (!text && !long) { input.value = input.defaultValue; return say(what + " can't be empty.", true); }
      save({ [path]: text || null }, what + " saved.");
    } });
    return el("label", {}, label, input);
  }

  function addForm(id, label, button, max, onAdd) {
    return el("form", { className: "add", onsubmit: function (ev) {
      ev.preventDefault();
      const input = ev.target.elements[id], text = input.value.trim();
      if (!text) return say("Type a name first.", true);
      input.value = "";
      onAdd(text).then(function (ok) { if (!ok) document.getElementById(id).value = text; }); // refused: give the text back
    } }, el("label", {}, label, el("input", { id: id, name: id, maxLength: max, autocomplete: "off" })), el("button", { type: "submit" }, button));
  }

  function nextOrder(list) { return list.reduce(function (max, x) { return Math.max(max, x.order); }, 0) + 1; }

  function candidateEditor(job, c) {
    const path = "election/candidates/" + job.id + "/" + c.id;
    const block = el("select", { id: "block-" + c.id, onchange: function () { save({ [path + "/block"]: block.value }, "Block saved."); } },
      ...Object.keys(BLOCKS).map(function (b) { return el("option", { value: b, selected: b === c.block }, b); }));
    return el("li", { className: "edit" },
      el("div", { className: "line" }, face(c.block), el("strong", { className: "grow" }, c.name),
        el("button", { type: "button", className: "quiet", ariaLabel: "Remove " + c.name, onclick: function () {
          if (confirm("Remove " + c.name + " from " + job.name + "?")) save({ [path]: null, ...backToWaiting([c]) }, c.name + " removed.");
        } }, "Remove")),
      field("Name", "name-" + c.id, c.name, 40, path + "/name", "Name"),
      field("What they promise", "pitch-" + c.id, c.pitch || "", 200, path + "/pitch", "Promise", true),
      el("label", {}, "Block", block));
  }

  // Make a picture small enough for the database: at most 240 by 160. Only this new copy is saved,
  // so what a photo file hides inside, like the place it was taken, is gone.
  function shrink(file) {
    const img = new Image(), url = URL.createObjectURL(file);
    img.src = url;
    return img.decode().then(function () {
      if (!img.naturalWidth || !img.naturalHeight) throw new Error("the picture has no size");
      const scale = Math.min(240 / img.naturalWidth, 160 / img.naturalHeight);
      const canvas = el("canvas", { width: Math.max(1, Math.round(img.naturalWidth * scale)), height: Math.max(1, Math.round(img.naturalHeight * scale)) });
      const pen = canvas.getContext("2d");
      pen.fillStyle = "#fff"; // a JPEG can't be see-through
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingEnabled = scale < 1; // tiny pixel art keeps its sharp edges when it grows
      pen.imageSmoothingQuality = "high";
      pen.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.85);
    }).finally(function () { URL.revokeObjectURL(url); });
  }

  // One file picker for every job. It stays outside the part that is redrawn, or a redraw could remove it while the picker is open.
  const flagFile = el("input", { type: "file", id: "flag-file", accept: "image/*", hidden: true });
  document.body.append(flagFile);
  let flagJob = null;
  flagFile.addEventListener("change", function () {
    const file = flagFile.files[0], job = flagJob;
    if (!file || !job) return;
    say("Saving");
    shrink(file).then(function (picture) { save({ ["election/jobs/" + job.id + "/flag"]: picture }, "Flag saved for " + job.name + "."); }, function (err) {
      console.warn("Election: flag not usable", err);
      say("That file can't be used. Pick a picture, like a PNG or a JPEG.", true);
    });
  });

  function flagRow(job) {
    return el("div", { className: "line voter" }, el("span", { className: "grow" }, flag(job) || el("span", { className: "muted" }, "No flag yet")),
      el("button", { type: "button", className: "quiet", ariaLabel: "Upload flag for " + job.name, onclick: function () {
        flagJob = job;
        flagFile.value = ""; // or picking the same file again does nothing
        flagFile.click();
      } }, "Upload flag"),
      job.flag ? el("button", { type: "button", className: "quiet", ariaLabel: "Remove flag for " + job.name, onclick: function () {
        if (confirm("Remove the flag for " + job.name + "?")) save({ ["election/jobs/" + job.id + "/flag"]: null }, "Flag removed.");
      } }, "Remove flag") : null);
  }

  function jobEditor(job) {
    const list = inOrder((election.candidates || {})[job.id]);
    return el("section", { className: "panel" },
      el("div", { className: "line" }, el("h2", { className: "grow" }, job.name),
        el("button", { type: "button", className: "quiet", ariaLabel: "Remove the job " + job.name, onclick: function () {
          if (confirm("Remove the job " + job.name + " and its candidates?")) save({ ["election/jobs/" + job.id]: null, ["election/candidates/" + job.id]: null, ...backToWaiting(list) }, job.name + " removed.");
        } }, "Remove job")),
      flagRow(job),
      el("ul", { className: "rows" }, ...list.map(function (c) { return candidateEditor(job, c); })),
      addForm("add-" + job.id, "New candidate for " + job.name, "Add", 40, function (name) {
        const blocks = Object.keys(BLOCKS);
        return save({ ["election/candidates/" + job.id + "/" + newId("c")]: { name: name, order: nextOrder(list), block: blocks[list.length % blocks.length] } }, name + " added.");
      }));
  }

  function setupView() {
    const jobs = inOrder(election.jobs);
    return [
      el("section", { className: "panel" }, field("Name of the election", "election-title", election.title || "", 60, "election/title", "Name")),
      ...jobs.map(jobEditor),
      el("section", { className: "panel" }, addForm("add-job", "New job, like President", "Add job", 40, function (name) {
        return save({ ["election/jobs/" + newId("j")]: { name: name, order: nextOrder(jobs) } }, name + " added. Now add its candidates.");
      })),
      signupsPanel(),
      votersPanel(true, true),
      el("section", { className: "panel" }, el("h2", {}, "Lock and start voting"),
        el("p", { className: "muted" }, role === "owner" ? "Voting starts right away. The helper can't change anything after this." : "Voting starts right away. After this you can't change anything. Only the admin can."),
        el("button", { type: "button", className: "big", onclick: lock }, "Lock and start voting"))
    ];
  }

  // What still has to be done before voting can start.
  function missing() {
    const jobs = inOrder(election.jobs), out = [];
    if (!jobs.length) out.push("add a job");
    jobs.forEach(function (j) { if (!Object.keys((election.candidates || {})[j.id] || {}).length) out.push("add a candidate for " + j.name); });
    if (!Object.keys(voters).length) out.push("add the voters");
    return out;
  }
  function lock() {
    const todo = missing();
    if (todo.length) return say("Before you lock: " + todo.join(", ") + ".", true);
    const count = Object.keys(voters).length, waiting = waitingSignups().length;
    if (!confirm("Lock the election with " + count + (count === 1 ? " voter" : " voters") + " and start voting?" + (waiting ? "\n\nSign-ups you have not added: " + waiting + ". They will not be on the ballot." : "") + (role === "owner" ? "" : "\n\nYou can't undo this. Only the admin can."))) return;
    save({ "election/stage": "voting" }, "Locked. Voting is open.");
  }

  // ---------- Sign-ups ----------

  // Anyone with the link can ask to run, once per browser. Nobody is a candidate until someone presses Add here.
  function openSignups() {
    if (!inOrder(election.jobs).length) return say("Add a job first, so people have something to sign up for.", true);
    save({ signupLink: { [newCode()]: true } }, "Sign-ups are open. Copy the link and send it.");
  }
  function closeSignups() {
    if (confirm("Close sign-ups? The link stops working. If you open sign-ups again, you get a new link.")) save({ signupLink: null }, "Sign-ups are closed.");
  }
  function copySignupLink() {
    const link = location.origin + "/elections/signup/#" + Object.keys(signupLink)[0];
    navigator.clipboard.writeText(link).then(function () { say("Sign-up link copied."); }, function () { say("Could not copy. The link is " + link, true); });
  }

  function sameName(a, b) { return a.name.toLowerCase() === b.name.toLowerCase(); }

  // The jobs this sign-up can still be added to: not removed since, and nobody with the same name is in it already.
  function openJobs(s) {
    return inOrder(election.jobs).filter(function (j) {
      return s.jobs[j.id] && !inOrder((election.candidates || {})[j.id]).some(function (c) { return sameName(c, s); });
    });
  }

  // When these candidates are removed, a sign-up with no candidate left goes back to waiting. Otherwise that person still reads "You are on the ballot".
  function backToWaiting(gone) {
    const all = inOrder(election.jobs).flatMap(function (j) { return inOrder((election.candidates || {})[j.id]); }), changes = {};
    inOrder(signups).filter(function (s) { return s.added; }).forEach(function (s) {
      const theirs = all.filter(function (c) { return sameName(c, s); });
      if (theirs.length && theirs.every(function (c) { return gone.some(function (g) { return g.id === c.id; }); })) changes["signups/" + s.id + "/added"] = null;
    });
    return changes;
  }
  function addSignup(s) {
    const changes = { ["signups/" + s.id + "/added"]: true }, jobs = openJobs(s);
    jobs.forEach(function (j, i) {
      const c = { name: s.name, order: nextOrder(inOrder((election.candidates || {})[j.id])), block: s.block in BLOCKS ? s.block : "stone" };
      if (s.pitch) c.pitch = s.pitch;
      changes["election/candidates/" + j.id + "/" + newId("c") + i] = c;
    });
    save(changes, s.name + " is now a candidate for " + jobs.map(function (j) { return j.name; }).join(" and ") + ".");
  }

  function signupRow(s) {
    const wants = inOrder(election.jobs).filter(function (j) { return s.jobs[j.id]; }).map(function (j) { return j.name; });
    const canAdd = !s.added && openJobs(s).length > 0;
    return el("li", { className: "voter" }, face(s.block), el("span", { className: "grow" }, el("strong", {}, s.name),
      el("span", { className: "muted" }, wants.length ? "Wants: " + wants.join(", ") : "The job was removed."),
      s.pitch ? el("span", { className: "muted" }, "Promise: " + s.pitch) : null,
      !s.added && !canAdd && wants.length ? el("span", { className: "muted" }, "Someone with this name is already a candidate there.") : null),
      s.added ? el("span", { className: "yes" }, "Added") : null,
      canAdd ? el("button", { type: "button", ariaLabel: "Add " + s.name + " as a candidate", onclick: function () { addSignup(s); } }, "Add") : null,
      el("button", { type: "button", className: "quiet", ariaLabel: "Delete the sign-up from " + s.name, onclick: function () {
        if (confirm("Delete the sign-up from " + s.name + "? That person can then send the form again." + (s.added ? " The candidate stays." : ""))) save({ ["signups/" + s.id]: null }, "Sign-up deleted.");
      } }, "Delete"));
  }

  function waitingSignups() { return inOrder(signups).filter(function (s) { return !s.added; }); }

  function signupsPanel() {
    const open = Object.keys(signupLink).length > 0, waiting = waitingSignups();
    return el("section", { className: "panel" }, el("h2", {}, "Sign-ups" + (waiting.length ? ": " + waiting.length + " waiting" : "")),
      el("p", { className: "muted" }, open ? "Sign-ups are open. Send the link to anyone who wants to run. Each device can send the form once." : "Open sign-ups to get a link. People fill in a form, and you decide who becomes a candidate."),
      open ? el("div", { className: "line" }, el("button", { type: "button", className: "grow", ariaLabel: "Copy the sign-up link", onclick: copySignupLink }, "Copy link"), el("button", { type: "button", className: "quiet", onclick: closeSignups }, "Close sign-ups"))
        : el("button", { type: "button", onclick: openSignups }, "Open sign-ups"),
      el("ul", { className: "rows" }, ...waiting.concat(inOrder(signups).filter(function (s) { return s.added; })).map(signupRow)));
  }

  // ---------- Voters ----------

  function addVoters(text) {
    const have = Object.values(voters).map(function (v) { return v.name.toLowerCase(); });
    const changes = {}, skipped = [];
    text.split(/[\n,]/).map(function (n) { return n.trim().slice(0, 40); }).filter(Boolean).forEach(function (name) {
      if (have.includes(name.toLowerCase())) return skipped.push(name);
      have.push(name.toLowerCase());
      changes["voters/" + newCode()] = { name: name };
    });
    const count = Object.keys(changes).length;
    const already = skipped.length ? " Already on the list: " + skipped.join(", ") + "." : "";
    if (!count) {
      say(already.trim() || "Type at least one name.", true);
      return Promise.resolve(false);
    }
    return save(changes, count + (count === 1 ? " voter" : " voters") + " added." + already);
  }

  function copyLink(name, code) {
    const link = location.origin + "/elections/#" + code;
    navigator.clipboard.writeText(link).then(function () { say("Link for " + name + " copied. Send it only to " + name + "."); }, function () {
      say("Could not copy. The code for " + name + " is " + code + ".", true);
    });
  }

  // The old code stops working. If it was used already, that vote is erased, so the person can vote again.
  function replaceCode(name, code) {
    if (!confirm("Give " + name + " a new code? The old one stops working" + (voted[code] ? ", and the vote made with it is erased." : "."))) return;
    save({ ["voters/" + code]: null, ["voters/" + newCode()]: { name: name }, ["ballots/" + election.round + "/" + code]: null, ["voted/" + election.round + "/" + code]: null }, name + " has a new code.");
  }

  function votersPanel(canAdd, canRemove) {
    const list = Object.entries(voters).sort(function (a, b) { return a[1].name.localeCompare(b[1].name); });
    const open = election.stage === "voting";
    return el("section", { className: "panel" }, el("h2", {}, open ? Object.keys(voters).filter(function (c) { return voted[c]; }).length + " of " + list.length + " voted" : "Voters"),
      el("p", { className: "muted" }, "Each code votes once. Give it only to that person."),
      el("ul", { className: "rows" }, ...list.map(function ([code, v]) {
        return el("li", { className: "voter" }, el("span", { className: "grow" }, el("strong", {}, v.name), el("code", {}, code)),
          open ? el("span", { className: voted[code] ? "yes" : "muted" }, voted[code] ? "Voted" : "Not yet") : null,
          el("button", { type: "button", className: "quiet", ariaLabel: "Copy the link for " + v.name, onclick: function () { copyLink(v.name, code); } }, "Copy link"),
          open && role === "owner" ? el("button", { type: "button", className: "quiet", ariaLabel: "New code for " + v.name, onclick: function () { replaceCode(v.name, code); } }, "New code") : null,
          canRemove ? el("button", { type: "button", className: "quiet", ariaLabel: "Remove " + v.name, onclick: function () {
            if (confirm("Remove " + v.name + " from the voters?")) save({ ["voters/" + code]: null }, v.name + " removed.");
          } }, "Remove") : null);
      })),
      canAdd ? el("form", { className: "add", onsubmit: function (ev) {
        ev.preventDefault();
        const box = ev.target.elements["add-voters"], text = box.value;
        box.value = "";
        addVoters(text).then(function (ok) { if (!ok) document.getElementById("add-voters").value = text; });
      } }, el("label", {}, open ? "Add a late voter" : "Add voters, one name per line", el("textarea", { id: "add-voters", name: "add-voters", rows: open ? 1 : 4 })), el("button", { type: "submit" }, "Add")) : null);
  }

  // ---------- The owner's controls ----------

  // Two steps, so no vote can slip in while counting: first close voting, then count, then publish only the totals.
  function endVoting() {
    const done = Object.keys(voters).filter(function (c) { return voted[c]; }).length;
    if (!confirm(done + " of " + Object.keys(voters).length + " have voted. End voting and show the results to everyone?")) return;
    save({ "election/stage": "counting" }, "Voting is closed.").then(function (ok) { if (ok) count(); });
  }
  function count() {
    const round = election.round;
    say("Counting");
    db.ref(DB + "/ballots/" + round).once("value").then(function (snap) {
      const totals = {};
      ballotJobs(election).forEach(function (job) {
        totals[job.id] = {};
        job.candidates.forEach(function (c) { totals[job.id][c.id] = 0; });
      });
      Object.entries(snap.val() || {}).forEach(function ([code, picks]) {
        if (!voters[code]) return; // the code was replaced
        Object.entries(picks).forEach(function ([job, cand]) { if (totals[job] && cand in totals[job]) totals[job][cand] += 1; });
      });
      return save({ ["election/results/" + round]: totals, "election/stage": "results" }, "Results are published.");
    }).catch(function (err) {
      console.warn("Election: not counted", err);
      say("Could not count the votes (" + reason(err) + "). Nothing is lost. Press Count the votes to try again.", true);
    });
  }

  function ties() { return inOrder(election.jobs).map(function (j) { return { job: j, o: outcome(election, j.id) }; }).filter(function (x) { return x.o && !x.o.winner; }); }
  function startRunoff() {
    const list = ties(), next = "r" + (Number(election.round.slice(1)) + 1);
    if (!confirm("Start a runoff for " + list.map(function (x) { return x.job.name; }).join(" and ") + "? Everyone votes again with the same code.")) return;
    const runoff = {};
    list.forEach(function (x) {
      runoff[x.job.id] = {};
      x.o.tied.forEach(function (c) { runoff[x.job.id][c.id] = true; });
    });
    save({ "election/runoff": runoff, "election/round": next, "election/stage": "voting" }, "The runoff is open.");
  }

  const NO_VOTES = { ballots: null, voted: null, "election/results": null, "election/runoff": null, "election/decided": null, "election/round": "r1", "election/stage": "setup" };
  function unlock() {
    if (!confirm("Unlock the election? This erases every vote and result. The jobs, candidates, voters and codes stay.")) return;
    save(NO_VOTES, "Unlocked. All votes are erased.");
  }
  function startNew() {
    const waiting = election && election.stage === "results" && notInOffice().length > 0;
    if (election && !confirm("Start a new election? This erases the old one: jobs, candidates, sign-ups, voters, votes and results." + (waiting ? "\n\nThe winners are not in office yet. Once the results are gone, you can't put them there." : ""))) return;
    save({ election: { stage: "setup", round: "r1", title: "Server election" }, signups: null, signupLink: null, voters: null, voted: null, ballots: null }, "New election ready to set up.");
  }

  // ---------- Who runs The Realm ----------

  function winners() { return inOrder(election.jobs).map(function (j) { return { job: j, o: outcome(election, j.id) }; }).filter(function (x) { return x.o && x.o.winner; }); }
  function holders(job) { return inOrder(leaders).filter(function (l) { return l.job.toLowerCase() === job.name.toLowerCase(); }); }
  // The winners who are not on the leaders page yet, or whose flag changed since.
  function notInOffice() {
    return winners().filter(function (x) { return !holders(x.job).some(function (l) { return sameName(l, x.o.winner) && l.flag === x.job.flag; }); });
  }

  // Copies the winners out of the election, so they stay when a new one starts. A job with the same name gets the new person, other jobs stay.
  // Someone who wins the same job again keeps the profile text and the date.
  function putInOffice() {
    const list = winners(), tied = ties();
    if (!confirm("Put the winners in office?\n\n" + list.map(function (x) { return x.job.name + ": " + x.o.winner.name; }).join("\n")
      + (tied.length ? "\n\nStill tied, so left out: " + tied.map(function (x) { return x.job.name; }).join(", ") : "") + "\n\nThey replace whoever has those jobs now.")) return;
    const changes = {};
    list.forEach(function (x) { holders(x.job).forEach(function (l) { changes["leaders/" + l.id] = null; }); });
    list.forEach(function (x) {
      const w = x.o.winner, again = holders(x.job).find(function (l) { return sameName(l, w); });
      const l = { job: x.job.name, name: w.name, order: x.job.order, since: again ? again.since : Date.now() };
      if (w.block) l.block = w.block;
      if (w.pitch) l.promise = w.pitch;
      if (x.job.flag) l.flag = x.job.flag;
      if (again && again.about) l.about = again.about;
      changes["leaders/" + x.job.id] = l;
    });
    save(changes, "The winners are in office.");
  }

  function leadersPanel() {
    const list = inOrder(leaders);
    if (!list.length) return null;
    return el("section", { className: "panel" }, el("h2", {}, "Who runs The Realm"),
      el("p", { className: "muted" }, "Everyone can read this on the ", el("a", { href: "/leaders/" }, "leaders page"), ". Use Minecraft names, not real names."),
      el("ul", { className: "rows" }, ...list.map(function (l) {
        return el("li", { className: "edit" },
          el("div", { className: "line" }, flag(l) || face(l.block), el("span", { className: "grow" }, el("strong", {}, l.name), el("span", { className: "muted" }, l.job)),
            role === "owner" ? el("button", { type: "button", className: "quiet", ariaLabel: "Remove " + l.name + " as " + l.job, onclick: function () {
              if (confirm("Remove " + l.name + " as " + l.job + "? The profile is erased too.")) save({ ["leaders/" + l.id]: null }, l.name + " is out of office.");
            } }, "Remove") : null),
          field("About " + l.name, "about-" + l.id, l.about || "", 500, "leaders/" + l.id + "/about", "Profile", true));
      })));
  }

  function resultsPanel() {
    const list = ties(), canPick = list.filter(function (x) { return x.o.round !== "r1"; });
    return el("section", { className: "panel" }, el("h2", {}, list.length ? "There is a tie" : "Every job has a winner"),
      list.length && election.round !== "r9" ? el("button", { type: "button", className: "big", onclick: startRunoff }, "Start a runoff for " + list.map(function (x) { return x.job.name; }).join(" and ")) : null,
      ...canPick.map(function (x) {
        return el("div", { className: "line" }, el("span", { className: "grow" }, "Or pick the winner for " + x.job.name),
          ...x.o.tied.map(function (c) { return el("button", { type: "button", className: "quiet", onclick: function () {
            if (confirm("Make " + c.name + " the winner for " + x.job.name + "?")) save({ ["election/decided/" + x.job.id]: c.id }, c.name + " wins " + x.job.name + ".");
          } }, c.name); }));
      }),
      !winners().length ? null : notInOffice().length ? el("button", { type: "button", className: "big", onclick: putInOffice }, "Put the winners in office")
        : el("p", { className: "muted" }, "The winners are in office."));
  }

  function helpersPanel() {
    const known = Object.entries(people || {});
    // Someone taken off Guide access can still be a helper. Show them too, or there is no box to untick.
    const gone = people ? Object.keys(helpers).filter(function (uid) { return !people[uid]; }).map(function (uid) { return [uid, { name: "Not on Guide access anymore (" + uid.slice(0, 6) + ")" }]; }) : [];
    return el("section", { className: "panel" }, el("h2", {}, "Helpers"),
      el("p", { className: "muted" }, "A helper can set up the election and lock it."),
      ...known.concat(gone).map(function ([uid, p]) {
        const box = el("input", { type: "checkbox", id: "helper-" + uid, checked: helpers[uid] === true, onchange: function () {
          save({ ["managers/" + uid]: box.checked || null }, p.name + (box.checked ? " can now set up elections." : " is no longer a helper."));
        } });
        return el("label", { className: "choice" }, box, p.name);
      }),
      known.length ? null : el("p", {}, "Add the person on the ", el("a", { href: "https://guides.niteckihq.com/admin/" }, "Guide access"), " page first."));
  }

  function ownerPanels() {
    const stage = election.stage;
    return [
      stage === "voting" ? el("section", { className: "panel" }, el("h2", {}, "Voting is open"), el("button", { type: "button", className: "big", onclick: endVoting }, "End voting")) : null,
      stage === "counting" ? el("section", { className: "panel" }, el("h2", {}, "Voting is closed"), el("button", { type: "button", className: "big", onclick: count }, "Count the votes")) : null,
      stage === "results" ? resultsPanel() : null
    ];
  }
  // After the lock the admin can still fix a flag. It doesn't touch the votes.
  function flagsPanel() {
    return el("section", { className: "panel" }, el("h2", {}, "Flags"), ...inOrder(election.jobs).flatMap(function (j) { return [el("strong", {}, j.name), flagRow(j)]; }));
  }
  function dangerPanel() {
    return el("section", { className: "panel" }, el("h2", {}, "Start over"),
      election.stage === "setup" ? null : el("button", { type: "button", className: "quiet", onclick: unlock }, "Unlock and erase the votes"),
      el("button", { type: "button", className: "quiet", onclick: startNew }, "Start a new election"));
  }

  // ---------- Drawing and signing in ----------

  // Leaving a field saves it, which redraws the page. Wait until a click is finished, or the button would be gone before it counts.
  ["pointerdown", "mousedown"].forEach(function (type) { document.addEventListener(type, function () { clearTimeout(release); pressing = true; }, true); });
  ["pointerup", "pointercancel", "mouseup"].forEach(function (type) {
    document.addEventListener(type, function () {
      clearTimeout(release);
      release = setTimeout(function () {
        pressing = false;
        if (drawLater) draw();
      }, 0);
    }, true);
  });

  // Someone is in a text field. A redraw would replace the field: Safari then never saves the text, other browsers save half of it.
  // An empty "add" field doesn't count, so a new name shows up right after you press Enter.
  function typing() {
    const f = document.activeElement;
    return view.contains(f) && /^(text|textarea)$/.test(f.type) && (f.value !== "" || !f.id.startsWith("add-"));
  }
  view.addEventListener("focusout", function () { if (drawLater) drawSoon(); });
  // Draw after the browser has moved to the next field, not in between.
  function drawSoon() { clearTimeout(soon); soon = setTimeout(draw, 0); }

  function draw() {
    const stage = role && loaded && election ? election.stage : "";
    drawLater = pressing || (stage === drawn && typing());
    if (drawLater) return;
    drawn = stage;
    drawAccount();
    if (!role) return redraw(view, user ? null : form);
    if (!loaded) return redraw(view);
    if (!election) {
      return redraw(view, role === "owner" ? el("section", { className: "panel" }, el("h2", {}, "No election yet"), el("button", { type: "button", className: "big", onclick: startNew }, "Start an election")) : el("p", {}, "There is no election yet. Ask the admin to start one."),
        leadersPanel(),
        role === "owner" ? helpersPanel() : null);
    }
    const setup = election.stage === "setup", owner = role === "owner";
    redraw(view,
      setup ? null : el("section", { className: "panel locked" }, el("h2", {}, "Locked"), el("p", {}, owner ? "Helpers can't change anything now." : "Only the admin can make changes now.")),
      ...(owner ? ownerPanels() : []),
      ...(setup ? setupView() : []),
      ...(election.stage === "results" ? inOrder(election.jobs).map(function (j) { return resultCard(election, j); }) : []),
      election.stage === "voting" ? votersPanel(owner, false) : null,
      owner && !setup ? flagsPanel() : null,
      leadersPanel(),
      owner ? helpersPanel() : null,
      owner ? dangerPanel() : null);
  }

  function drawAccount() {
    if (!user) return account.replaceChildren();
    account.replaceChildren(el("span", {}, user.email || user.displayName || "Signed in"),
      el("button", { type: "button", className: "quiet", onclick: function () { auth.signOut().catch(function (err) { say("Could not sign out (" + reason(err) + ").", true); }); } }, "Sign out"));
  }

  function signInFailed(err) {
    console.warn("Election: sign-in", err);
    say(LOGIN_ERRORS[err && err.code] || "Sign-in error (" + reason(err) + ").", true);
  }
  function googleSignIn() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    auth.signInWithPopup(provider).catch(function (err) {
      const code = err && err.code;
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
      if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") return auth.signInWithRedirect(provider).catch(signInFailed);
      signInFailed(err);
    });
  }
  const form = el("form", { className: "panel", onsubmit: function (ev) {
    ev.preventDefault();
    const f = ev.target;
    auth.signInWithEmailAndPassword(f.elements.email.value.trim(), f.elements.password.value).then(function () { f.reset(); }, signInFailed);
  } },
    el("h2", {}, "Sign in"),
    el("label", {}, "Email", el("input", { name: "email", type: "email", autocomplete: "username", required: true })),
    el("label", {}, "Password", el("input", { name: "password", type: "password", autocomplete: "current-password", required: true })),
    el("button", { type: "submit" }, "Sign in"),
    el("button", { type: "button", className: "quiet", onclick: googleSignIn }, "Sign in with Google"));

  // Follow one path and redraw when it changes.
  function watch(path, take) {
    const ref = db.ref(DB + "/" + path);
    ref.on("value", function (snap) { take(snap.val()); drawSoon(); }, function (err) {
      console.warn("Election: can't read " + path, err);
      say("Could not read the election (" + reason(err) + ").", true);
    });
    watching.push(ref);
    return ref;
  }
  function stopWatching() {
    watching.forEach(function (ref) { ref.off(); });
    watching = [];
    votedRef = null;
    votedRound = "";
    election = null;
    loaded = false;
    voters = {}; voted = {}; helpers = {}; people = null; signups = {}; signupLink = {}; leaders = {};
  }

  function start(newRole) {
    role = newRole;
    say(role === "owner" ? "You are the admin." : "You can set up the election.");
    watch("election", function (v) {
      election = v;
      loaded = true;
      const round = (v && v.round) || "r1";
      if (round === votedRound) return;
      if (votedRef) votedRef.off();
      votedRound = round;
      voted = {};
      votedRef = watch("voted/" + round, function (list) { voted = list || {}; });
    });
    watch("voters", function (v) { voters = v || {}; });
    watch("signupLink", function (v) { signupLink = v || {}; });
    watch("signups", function (v) { signups = v || {}; });
    watch("leaders", function (v) { leaders = v || {}; });
    if (role !== "owner") return;
    watch("managers", function (v) { helpers = v || {}; });
    db.ref("access").once("value").then(function (snap) { people = snap.val() || {}; drawSoon(); }, function (err) { console.warn("Election: people list", err); });
  }

  try {
    const app = startFirebase();
    auth = app.auth;
    db = app.db;
  } catch (e) {
    console.error("Election: Firebase did not start", e);
    return say("Could not load. Check your connection and reload the page.", true);
  }
  auth.onAuthStateChanged(function (u) {
    stopWatching();
    user = u && !u.isAnonymous ? u : null;
    role = "";
    clearTimeout(slow);
    draw();
    if (!user) return say("Sign in to set up or run the election.");
    const uid = user.uid;
    say("Checking your account");
    slow = setTimeout(function () { say(SLOW, true); }, 10000);
    // Only the owner may list the helpers. A helper can only see that he is one.
    db.ref(DB + "/managers").once("value").then(function () { return "owner"; }, function () {
      return db.ref(DB + "/managers/" + uid).once("value").then(function (snap) { return snap.val() === true ? "helper" : ""; });
    }).then(function (found) {
      if (!user || user.uid !== uid) return; // signed out while we checked
      clearTimeout(slow);
      if (found) start(found);
      else say("This account can't manage elections. Ask the admin to add you.", true);
    }).catch(function (err) {
      clearTimeout(slow);
      console.warn("Election: account not checked", err);
      say("Could not check your account (" + reason(err) + ").", true);
    });
  });
})();
