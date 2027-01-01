/* Puts a version on every script and style the pages load, like /styles.css?v=1a2b3c4d.
   The version comes from the file's content. A changed file gets a new address, so a browser can't use an old copy of it.
   Run this after every change to a script or style: node tests/stamp.js */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const root = path.join(__dirname, "..");
const version = (file) => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex").slice(0, 8);

for (const page of ["index.html", "elections/index.html", "elections/signup/index.html", "elections/manage/index.html"]) {
  const file = path.join(root, page), before = fs.readFileSync(file, "utf8");
  const after = before.replace(/((?:src|href)="(\/[^"?]+\.(?:js|css)))(?:\?v=[0-9a-f]+)?"/g, (all, start, asset) => start + "?v=" + version(asset) + '"');
  if (after !== before) fs.writeFileSync(file, after);
  console.log((after !== before ? "updated " : "same    ") + page);
}
