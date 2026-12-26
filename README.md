# minecraft.niteckihq.com

A small site for our Minecraft server. For now it runs elections. Plain HTML, CSS and JavaScript, no build step.

## Pages
- `/`: front page
- `/elections/`: candidates, voting with a code, results
- `/elections/manage/`: set up and run an election (sign-in needed)

## How an election works
1. **setup**: a helper adds jobs, candidates and voters. Each voter gets a code.
2. **voting**: the helper locks the election. He can't change anything after that. Each code votes once.
3. **counting**: the admin ends voting. No more votes are accepted while they are counted.
4. **results**: only the totals are published. A tie can go to a runoff with the same codes.

Only the admin can end voting, start a runoff, add a late voter, replace a code, or unlock. Unlocking erases every vote.

## Where the protection is
The Firebase database rules enforce all of this, not the page. They are in `database.rules.json` in the
[guides repo](https://github.com/ewfulgham/guides), under `minecraft`, because one database has one rules file.
Changes to that file do nothing until they are published in the Firebase console.

Test the rules after every change (needs both repos side by side):

    node tests/rules-test.js

The tests use a small stand-in for the Firebase rules engine (`tests/rules-engine.js`).

## Data, under `minecraft/`
- `managers/<account id>`: `true` for each helper
- `election`: stage, round, title, jobs, candidates, results (everyone can read this)
- `voters/<code>`: the voter's name
- `voted/<round>/<code>`: `true` once the code is used
- `ballots/<round>/<code>`: the picks (only the admin can read these)
