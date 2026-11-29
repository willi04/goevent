// Compile les 4 feuilles Tailwind dans web/css/. `--check` : échoue si une feuille commitée
// n'est plus à jour (utilisé par la CI : une classe ajoutée sans `npm run build` est refusée).
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const check = process.argv.includes("--check");
const cli = require.resolve("tailwindcss/lib/cli.js");
const OUT = path.resolve(__dirname, "../../web/css");
let stale = [];
for (const g of ["site", "site-r", "app", "ticket"]) {
  const out = path.join(OUT, "tw-" + g + ".css");
  const tmp = check ? out + ".check" : out;
  execFileSync(process.execPath, [cli, "-c", path.join(__dirname, "tailwind", g + ".config.js"),
    "-i", path.join(__dirname, "tailwind", "input.css"), "-o", tmp, "--minify"], { stdio: "pipe" });
  if (check) {
    const same = fs.existsSync(out) && fs.readFileSync(out, "utf8") === fs.readFileSync(tmp, "utf8");
    fs.unlinkSync(tmp);
    if (!same) stale.push("web/css/tw-" + g + ".css");
  } else {
    console.log("web/css/tw-" + g + ".css  " + Math.round(fs.statSync(out).size / 1024) + " Ko");
  }
}
if (stale.length) {
  console.error("CSS Tailwind pas à jour : " + stale.join(", ") + "\n→ cd tools/front && npm ci && npm run build, puis commiter web/css/.");
  process.exit(1);
}
if (check) console.log("CSS Tailwind à jour.");
