/* Tries to cheat in an election, using the real rules file from the guides repo.
   Run: node tests/rules-test.js [path to database.rules.json] */
const fs = require("fs"), path = require("path");
require("./rules-engine.js");
const E = globalThis.RulesEngine;
const file = process.argv[2] || path.join(__dirname, "../../guides/database.rules.json");
const rules = JSON.parse(fs.readFileSync(file, "utf8")).rules;
const ownerEmail = rules.minecraft[".read"].match(/email === '([^']+)'/)[1]; // read from the rules, so it isn't written here too

const HELPER = "HelperHelperHelperHelper0001", OWNER = "OwnerOwnerOwnerOwnerOwner001", OTHER = "OtherOtherOtherOtherOther001";
const owner = { uid: OWNER, token: { email: ownerEmail, email_verified: true } };
const helper = { uid: HELPER, token: { email: "helper@example.com", email_verified: false } };
const other = { uid: OTHER, token: { email: "other@example.com", email_verified: true } };
const pretender = { uid: OTHER, token: { email: ownerEmail, email_verified: false } };
const nobody = null; // voters are not signed in

const A = "GOLD-AAAAA2", B = "IRON-BBBBB3";
const cand = (name, order) => ({ name, order, block: "grass", pitch: "Free cake" });
const setup = {
  users: { [OWNER]: { oot: { items: { a: { v: 1, t: 1 } } } } },
  minecraft: {
    managers: { [HELPER]: true },
    election: {
      stage: "setup", round: "r1", title: "Server election",
      jobs: { jpres: { name: "President", order: 1 }, jbuild: { name: "Head builder", order: 2 } },
      candidates: { jpres: { cone: cand("One", 1), ctwo: cand("Two", 2) }, jbuild: { cthree: cand("Three", 1), cfour: cand("Four", 2), cfive: cand("Five", 3) } }
    },
    voters: { [A]: { name: "Ann" }, [B]: { name: "Ben" } }
  }
};
const change = (db, changes) => Object.entries(changes).reduce((d, [p, v]) => {
  const copy = structuredClone(d), parts = p.split("/"), last = parts.pop();
  const spot = parts.reduce((n, k) => (n[k] ??= {}), copy);
  if (v === null) delete spot[last]; else spot[last] = v;
  return copy;
}, db);
const at = (stage, more) => change(setup, { "minecraft/election/stage": stage, ...more });
const voting = at("voting"), counting = at("counting"), results = at("results");
const vote = (code, picks, round = "r1") => ({ [`minecraft/ballots/${round}/${code}`]: picks, [`minecraft/voted/${round}/${code}`]: true });
const picks = { jpres: "cone", jbuild: "cthree" };
const voted = E.write(rules, voting, nobody, vote(A, picks));

let count = 0, failed = 0;
function is(what, got, want) { count++; if (!!got !== want) { failed++; console.log("FAIL: " + what + " (was " + (got ? "allowed" : "refused") + ")"); } }
const can = (what, who, db, changes) => is(what, E.write(rules, db, who, changes), true);
const cannot = (what, who, db, changes) => is(what, E.write(rules, db, who, changes), false);
const reads = (what, who, db, p, want) => is(what, E.read(rules, db, who, p), want);
const m = (p, v) => ({ ["minecraft/" + p]: v });

// Setup: the helper can edit, nobody else can
can("helper adds a job", helper, setup, m("election/jobs/jcook", { name: "Cook", order: 3 }));
const FLAG = "data:image/jpeg;base64,/9j/4AAQ+w==", flagAt = "election/jobs/jpres/flag";
can("helper adds a flag", helper, setup, m(flagAt, FLAG));
can("helper removes a flag", helper, change(setup, m(flagAt, FLAG)), m(flagAt, null));
can("owner adds a flag while people vote", owner, voting, m(flagAt, FLAG));
for (const [stage, db] of [["voting", voting], ["counting", counting], ["results", results]]) cannot("helper adds a flag in " + stage, helper, db, m(flagAt, FLAG));
for (const [name, who] of [["stranger", other], ["voter", nobody], ["fake owner", pretender]]) cannot(name + " adds a flag", who, setup, m(flagAt, FLAG));
for (const [name, text] of [["a web address", "https://example.com/a.jpg"], ["an SVG", "data:image/svg+xml;base64,PHN2Zz4="], ["a web page", "data:text/html;base64,PGI+"], ["code after the picture", FLAG + '" onerror="x'], ["a second line", FLAG + "\nx"], ["an empty picture", "data:image/jpeg;base64,"], ["a number", 5], ["a huge picture", "data:image/jpeg;base64," + "A".repeat(80000)]]) {
  cannot("flag is " + name, owner, setup, m(flagAt, text));
}
cannot("flag for a job that is gone", helper, setup, m("election/jobs/jgone/flag", FLAG));
can("helper adds a candidate", helper, setup, m("election/candidates/jpres/csix", cand("Six", 3)));
can("helper removes a job with its candidates", helper, setup, { ...m("election/jobs/jbuild", null), ...m("election/candidates/jbuild", null) });
can("helper adds a voter", helper, setup, m("voters/WOOD-CCCCC4", { name: "Cat" }));
can("helper removes a voter", helper, setup, m("voters/" + A, null));
can("helper changes the title", helper, setup, m("election/title", "Big vote"));
can("helper locks", helper, setup, m("election/stage", "voting"));
for (const [name, who] of [["stranger", other], ["voter", nobody], ["fake owner", pretender]]) {
  cannot(name + " adds a candidate", who, setup, m("election/candidates/jpres/csix", cand("Six", 3)));
  cannot(name + " adds a voter", who, setup, m("voters/WOOD-CCCCC4", { name: "Cat" }));
  cannot(name + " locks", who, setup, m("election/stage", "voting"));
  cannot(name + " makes himself a helper", who, setup, m("managers/" + OTHER, true));
}
cannot("helper adds another helper", helper, setup, m("managers/" + OTHER, true));
cannot("helper skips to results", helper, setup, m("election/stage", "results"));
cannot("helper replaces the whole election", helper, setup, m("election", setup.minecraft.election));
cannot("helper writes results", helper, setup, m("election/results/r1/jpres/cone", 99));

// Who is in office: everyone reads it, only the owner fills it, the helper writes only the profile text
const leader = (more) => ({ job: "President", name: "One", order: 1, since: 1, promise: "Free cake", block: "grass", ...more });
const office = change(setup, m("leaders/jpres", leader()));
reads("everyone sees who is in office", nobody, office, "minecraft/leaders", true);
for (const [stage, db] of [["setup", setup], ["results", results]]) can("owner puts a winner in office in " + stage, owner, db, m("leaders/jpres", leader({ flag: FLAG, about: "Hi" })));
can("owner removes a leader", owner, office, m("leaders/jpres", null));
for (const [stage, value] of [["setup", "setup"], ["voting", "voting"], ["results", "results"]]) can("helper writes a profile in " + stage, helper, change(office, m("election/stage", value)), m("leaders/jpres/about", "Built the town"));
can("helper empties a profile", helper, change(office, m("leaders/jpres/about", "x")), m("leaders/jpres/about", null));
cannot("helper puts someone in office", helper, office, m("leaders/jcook", leader({ name: "Me" })));
cannot("helper replaces a leader", helper, office, m("leaders/jpres", leader({ name: "Me" })));
cannot("helper removes a leader", helper, office, m("leaders/jpres", null));
for (const part of ["name", "job", "promise", "since", "flag", "block", "order"]) cannot("helper changes the " + part + " of a leader", helper, office, m("leaders/jpres/" + part, part === "flag" ? FLAG : part === "since" || part === "order" ? 2 : "stone"));
cannot("helper writes a profile for nobody", helper, office, m("leaders/jgone/about", "Hi"));
for (const [name, who] of [["stranger", other], ["voter", nobody], ["fake owner", pretender]]) {
  cannot(name + " writes a profile", who, office, m("leaders/jpres/about", "Evil"));
  cannot(name + " puts someone in office", who, office, m("leaders/jcook", leader()));
  cannot(name + " removes a leader", who, office, m("leaders", null));
}
for (const [name, bad] of [["a name that is too long", { name: "x".repeat(41) }], ["no name", { name: null }], ["a profile that is too long", { about: "x".repeat(501) }], ["an extra field", { email: "a@b.c" }], ["a flag from the web", { flag: "https://example.com/a.jpg" }]]) cannot("leader with " + name, owner, setup, m("leaders/jpres", leader(bad)));

// Sign-ups: anyone with the link can send one form per browser, and only the helper and the owner see them
const LINK = "GOLD-LLLLL5", ID = "abcdefghij0123456789abcd", ID2 = "zyxwvutsrq9876543210zyxw";
const open = change(setup, m("signupLink/" + LINK, true));
const form = (more) => ({ name: "Sam", jobs: { jpres: true }, pitch: "More cake", block: "gold", link: LINK, order: 1, ...more });
const sent = E.write(rules, open, nobody, m("signups/" + ID, form()));
is("someone with the link signs up", sent, true);
can("sign up for two jobs, without a promise", nobody, open, m("signups/" + ID, { name: "Sam", jobs: { jpres: true, jbuild: true }, link: LINK, order: 1 }));
can("another browser signs up", nobody, sent, m("signups/" + ID2, form()));
cannot("same browser signs up twice", nobody, sent, m("signups/" + ID, form({ name: "Sam 2" })));
cannot("change a sign-up later", nobody, sent, m(`signups/${ID}/name`, "Evil"));
cannot("delete a sign-up", nobody, sent, m("signups/" + ID, null));
cannot("mark yourself as added", nobody, sent, m(`signups/${ID}/added`, true));
cannot("sign up as already added", nobody, open, m("signups/" + ID, form({ added: true })));
cannot("sign up and become a candidate in one save", nobody, open, { ...m("signups/" + ID, form()), ...m("election/candidates/jpres/csix", cand("Sam", 3)) });
cannot("sign up with a wrong link", nobody, open, m("signups/" + ID, form({ link: "GOLD-ZZZZZ9" })));
cannot("sign up without a link", nobody, open, m("signups/" + ID, form({ link: null })));
cannot("a number as the link", nobody, open, m("signups/" + ID, form({ link: 5 })));
cannot("sign up while sign-ups are closed", nobody, setup, m("signups/" + ID, form()));
for (const stage of ["voting", "counting", "results"]) cannot("sign up during " + stage, nobody, change(open, m("election/stage", stage)), m("signups/" + ID, form()));
cannot("sign up for a made-up job", nobody, open, m("signups/" + ID, form({ jobs: { jking: true } })));
cannot("sign up for no job", nobody, open, m("signups/" + ID, form({ jobs: null })));
cannot("text instead of jobs", nobody, open, m("signups/" + ID, form({ jobs: "jpres" })));
cannot("sign-up without a name", nobody, open, m("signups/" + ID, form({ name: "" })));
cannot("sign-up with a very long name", nobody, open, m("signups/" + ID, form({ name: "x".repeat(41) })));
cannot("sign-up with a very long promise", nobody, open, m("signups/" + ID, form({ pitch: "x".repeat(201) })));
cannot("sign-up with an extra field", nobody, open, m("signups/" + ID, form({ votes: 5 })));
cannot("sign-up with a short id", nobody, open, m("signups/abc", form()));
for (const [name, who] of [["visitor", nobody], ["stranger", other], ["fake owner", pretender]]) {
  reads(name + " lists the sign-ups", who, sent, "minecraft/signups", false);
  reads(name + " lists the link", who, sent, "minecraft/signupLink", false);
  cannot(name + " opens sign-ups", who, setup, m("signupLink/" + LINK, true));
  cannot(name + " closes sign-ups", who, open, m("signupLink", null));
}
reads("a browser sees its own sign-up", nobody, sent, "minecraft/signups/" + ID, true);
reads("someone with the link sees that it works", nobody, sent, "minecraft/signupLink/" + LINK, true);
reads("helper lists the sign-ups", helper, sent, "minecraft/signups", true);
reads("helper sees the link", helper, sent, "minecraft/signupLink", true);
can("helper opens sign-ups", helper, setup, m("signupLink", { [LINK]: true }));
can("helper closes sign-ups", helper, open, m("signupLink", null));
cannot("helper sets a link that is easy to guess", helper, setup, m("signupLink", { A: true }));
const added = E.write(rules, sent, helper, { ...m("election/candidates/jpres/csix", cand("Sam", 3)), ...m(`signups/${ID}/added`, true) });
is("helper adds a sign-up as a candidate", added, true);
cannot("same browser signs up again after being added", nobody, added, m("signups/" + ID, form()));
const deleted = E.write(rules, sent, helper, m("signups/" + ID, null));
is("helper deletes a sign-up", deleted, true);
can("sign up again after the helper deleted it", nobody, deleted, m("signups/" + ID, form()));
can("helper adds a sign-up after its other job was removed", helper, change(sent, m("election/jobs/jpres", null)), m(`signups/${ID}/added`, true));
for (const stage of ["voting", "counting", "results"]) {
  const db = change(sent, m("election/stage", stage));
  cannot("helper adds a sign-up during " + stage, helper, db, { ...m("election/candidates/jpres/csix", cand("Sam", 3)), ...m(`signups/${ID}/added`, true) });
  cannot("helper deletes a sign-up during " + stage, helper, db, m("signups/" + ID, null));
  cannot("helper opens sign-ups during " + stage, helper, db, m("signupLink", { [LINK]: true }));
}
can("owner starts a new election and clears the sign-ups", owner, sent, { ...m("election", { stage: "setup", round: "r1", title: "Server election" }), ...m("signups", null), ...m("signupLink", null) });

// Bad data is refused, even from the helper or the owner
cannot("empty name", helper, setup, m("election/jobs/jcook", { name: "", order: 3 }));
cannot("very long name", helper, setup, m("election/candidates/jpres/csix", cand("x".repeat(41), 3)));
cannot("very long promise", helper, setup, m("election/candidates/jpres/csix", { ...cand("Six", 3), pitch: "x".repeat(201) }));
cannot("extra field", helper, setup, m("election/candidates/jpres/csix", { ...cand("Six", 3), votes: 5 }));
cannot("short code", helper, setup, m("voters/GOLD-1", { name: "Cat" }));
cannot("unknown stage", owner, setup, m("election/stage", "party"));

// The lock: after it, the helper can change nothing
for (const [stage, db] of [["voting", voting], ["counting", counting], ["results", results]]) {
  cannot("helper adds a job in " + stage, helper, db, m("election/jobs/jcook", { name: "Cook", order: 3 }));
  cannot("helper edits a candidate in " + stage, helper, db, m("election/candidates/jpres/cone/name", "Evil"));
  cannot("helper removes a candidate in " + stage, helper, db, m("election/candidates/jpres/ctwo", null));
  cannot("helper adds a voter in " + stage, helper, db, m("voters/WOOD-CCCCC4", { name: "Cat" }));
  cannot("helper removes a voter in " + stage, helper, db, m("voters/" + A, null));
  cannot("helper changes the title in " + stage, helper, db, m("election/title", "Ha"));
  cannot("helper unlocks in " + stage, helper, db, m("election/stage", "setup"));
  cannot("helper unlocks and edits in one save in " + stage, helper, db, { ...m("election/stage", "setup"), ...m("election/candidates/jpres/ctwo", null) });
  cannot("helper ends voting in " + stage, helper, db, m("election/stage", "results"));
}

// Voting: one vote per code, only while voting is open
can("voter votes", nobody, voting, vote(A, picks));
can("second voter votes", nobody, voted, vote(B, picks));
can("helper votes with a code, like anyone", helper, voting, vote(A, picks));
cannot("same code twice", nobody, voted, vote(A, { jpres: "ctwo", jbuild: "cfour" }));
cannot("change one pick later", nobody, voted, m(`ballots/r1/${A}/jpres`, "ctwo"));
cannot("delete a vote", nobody, voted, m(`ballots/r1/${A}`, null));
cannot("clear the used mark", nobody, voted, m(`voted/r1/${A}`, null));
cannot("clear the used mark and vote again", nobody, voted, { [`minecraft/voted/r1/${A}`]: null, [`minecraft/ballots/r1/${A}`]: { jpres: "ctwo" } });
cannot("vote without the used mark", nobody, voting, m(`ballots/r1/${A}`, picks));
cannot("used mark without a vote", nobody, voting, m(`voted/r1/${A}`, true));
cannot("made-up code", nobody, voting, vote("FAKE-ZZZZZ9", picks));
cannot("made-up candidate", nobody, voting, vote(A, { jpres: "cnobody" }));
cannot("candidate from another job", nobody, voting, vote(A, { jpres: "cthree" }));
cannot("made-up job", nobody, voting, vote(A, { jking: "cone" }));
cannot("sneaky path as a candidate", nobody, voting, vote(A, { jpres: "cone/name" }));
cannot("text instead of picks", nobody, voting, vote(A, "cone"));
cannot("vote in the next round early", nobody, voting, vote(A, picks, "r2"));
cannot("one good and one bad vote in one save", nobody, voting, { ...vote(A, picks), ...vote("FAKE-ZZZZZ9", picks) });
for (const [stage, db] of [["setup", setup], ["counting", counting], ["results", results]]) cannot("vote during " + stage, nobody, db, vote(A, picks));

// Secrets: who can read what
for (const [name, who] of [["voter", nobody], ["stranger", other], ["fake owner", pretender]]) {
  reads(name + " reads the election", who, voted, "minecraft/election", true);
  reads(name + " checks one code", who, voted, "minecraft/voters/" + A, true);
  reads(name + " checks if a code is used", who, voted, "minecraft/voted/r1/" + A, true);
  reads(name + " lists all codes", who, voted, "minecraft/voters", false);
  reads(name + " lists who voted", who, voted, "minecraft/voted/r1", false);
  reads(name + " lists helpers", who, voted, "minecraft/managers", false);
  reads(name + " reads everything", who, voted, "minecraft", false);
}
reads("helper lists the codes", helper, voted, "minecraft/voters", true);
reads("helper sees who voted", helper, voted, "minecraft/voted/r1", true);
reads("helper checks that he is a helper", helper, voted, "minecraft/managers/" + HELPER, true);
for (const [name, who] of [["voter", nobody], ["helper", helper], ["stranger", other]]) {
  reads(name + " reads a vote", who, voted, "minecraft/ballots/r1/" + A, false);
  reads(name + " reads one pick", who, voted, `minecraft/ballots/r1/${A}/jpres`, false);
  reads(name + " reads all votes", who, voted, "minecraft/ballots", false);
}
reads("owner reads the votes", owner, voted, "minecraft/ballots/r1", true);

// The owner's buttons
can("owner starts an election", owner, { users: setup.users }, m("election", { stage: "setup", round: "r1", title: "Server election" }));
can("owner adds a helper", owner, setup, m("managers/" + OTHER, true));
can("owner adds a late voter", owner, voting, m("voters/WOOD-CCCCC4", { name: "Cat" }));
can("owner gives a new code", owner, voted, { ...m("voters/" + A, null), ...m("ballots/r1/" + A, null), ...m("voted/r1/" + A, null), ...m("voters/WOOD-CCCCC4", { name: "Ann" }) });
can("owner closes voting", owner, voted, m("election/stage", "counting"));
can("owner publishes results", owner, at("counting"), { ...m("election/results/r1", { jpres: { cone: 1, ctwo: 0 } }), ...m("election/stage", "results") });
can("owner unlocks and erases votes", owner, voted, { ...m("ballots", null), ...m("voted", null), ...m("election/stage", "setup") });
can("owner picks a winner", owner, results, m("election/decided/jbuild", "cthree"));

// Runoff: the same codes, only the tied candidates
const tied = E.write(rules, change(voted, { "minecraft/election/stage": "results" }), owner,
  { ...m("election/runoff", { jbuild: { cthree: true, cfour: true } }), ...m("election/round", "r2"), ...m("election/stage", "voting") });
is("owner starts a runoff", tied, true);
can("same code votes in the runoff", nobody, tied, vote(A, { jbuild: "cfour" }, "r2"));
cannot("runoff vote for someone who is out", nobody, tied, vote(A, { jbuild: "cfive" }, "r2"));
cannot("runoff vote for a job that is settled", nobody, tied, vote(A, { jpres: "cone" }, "r2"));
cannot("late vote in round one", nobody, tied, vote(B, picks, "r1"));
const again = E.write(rules, tied, nobody, vote(A, { jbuild: "cfour" }, "r2"));
cannot("same code twice in the runoff", nobody, again, vote(A, { jbuild: "cthree" }, "r2"));

// The rest of the database stays private
for (const [name, who] of [["voter", nobody], ["helper", helper]]) {
  reads(name + " reads the owner's ticks", who, voted, `users/${OWNER}/oot/items`, false);
  reads(name + " reads the guide access list", who, voted, "access", false);
}

console.log(count + " checks, " + failed + " failed");
process.exit(failed ? 1 : 0);
