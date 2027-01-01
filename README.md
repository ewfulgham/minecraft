# minecraft.niteckihq.com

A small site for our Minecraft server. For now it runs elections. Plain HTML, CSS and JavaScript, no build step.

## Pages
- `/`: front page
- `/elections/`: candidates, voting with a code, results
- `/leaders/`: who runs The Realm, with a profile for each person
- `/elections/signup/#KEY`: form for people who want to run (only works with the link a helper sends)
- `/elections/manage/`: set up and run an election (sign-in needed)

## How an election works
1. **setup**: a helper adds jobs, candidates and voters. Each voter gets a code.
2. **voting**: the helper locks the election. He can't change anything after that. Each code votes once.
3. **counting**: the admin ends voting. No more votes are accepted while they are counted.
4. **results**: only the totals are published. A tie can go to a runoff with the same codes.

During setup a helper can open sign-ups and send the link. Each browser can send the form once, and nobody is a
candidate until the helper presses Add. Deleting a sign-up lets that browser send the form again. A website can't
recognize a device for certain: a private window or another browser counts as a new one.

Each job can have a flag. The manage page shrinks the picture to at most 240 by 160 and saves it with the job, as text in
the database, so no paid file storage is needed. After the lock only the admin can change a flag. It doesn't touch the votes.

After the results the admin presses "Put the winners in office". That copies each winner (name, job, flag, block, promise) to the
leaders page, where they stay when a new election starts. A later winner replaces whoever has a job with the same name, other jobs
stay. A helper can write the profile texts, but only the admin decides who is listed.

Only the admin can end voting, start a runoff, add a late voter, replace a code, or unlock. Unlocking erases every vote.

## Where the protection is
The Firebase database rules enforce all of this, not the page. They are in `database.rules.json` in the
[guides repo](https://github.com/ewfulgham/guides), under `minecraft`, because one database has one rules file.
Changes to that file do nothing until they are published in the Firebase console.

Test the rules after every change (needs both repos side by side):

    node tests/rules-test.js

The tests use a small stand-in for the Firebase rules engine (`tests/rules-engine.js`).

## After changing a script or style
Run this before you commit, then commit the changed pages too:

    node tests/stamp.js

It puts a version on every script and style address, like `election.js?v=1a2b3c4d`. Browsers keep files for up to 10 minutes,
and without the version a new page can run with an old script and come up empty.

## Data, under `minecraft/`
- `managers/<account id>`: `true` for each helper
- `election`: stage, round, title, jobs (with their flags), candidates, results (everyone can read this)
- `leaders/<job id>`: who is in office, since when, and the profile text (everyone can read this)
- `signupLink/<key>`: `true` while sign-ups are open
- `signups/<browser id>`: name, jobs, promise and block, and `added` once it is on the ballot (only helpers and the admin can list these)
- `voters/<code>`: the voter's name
- `voted/<round>/<code>`: `true` once the code is used
- `ballots/<round>/<code>`: the picks (only the admin can read these)
