// Génère les ressources commitées du front :
//  - les 4 feuilles Tailwind de web/css/ ;
//  - le script Sentry auto-hébergé web/vendor/sentry-browser-<version>.min.js (esbuild, version
//    figée dans package.json) : plus de chargement depuis browser.sentry-cdn.com.
// `--check` : échoue si un fichier commité n'est plus à jour (CI : une classe ajoutée sans
// `npm run build` est refusée).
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
// Sentry : même API que le script CDN (window.Sentry), uniquement les fonctions exportées par sentry/entry.js
const SENTRY_VERSION = require("@sentry/browser/package.json").version;
const sentryOut = path.resolve(__dirname, "../../web/vendor/sentry-browser-" + SENTRY_VERSION + ".min.js");
const sentryJs = "/*! @sentry/browser " + SENTRY_VERSION + " — MIT (web/vendor/LICENSE-sentry.txt) — tools/front/sentry/entry.js */\n" +
  require("esbuild").buildSync({
    entryPoints: [path.join(__dirname, "sentry", "entry.js")], bundle: true, minify: true, format: "iife",
    globalName: "Sentry", target: ["es2017"], legalComments: "none", write: false,
  }).outputFiles[0].text;
if (check) {
  if (!fs.existsSync(sentryOut) || fs.readFileSync(sentryOut, "utf8") !== sentryJs) stale.push(path.relative(path.resolve(__dirname, "../.."), sentryOut));
} else {
  fs.writeFileSync(sentryOut, sentryJs);
  console.log(path.relative(path.resolve(__dirname, "../.."), sentryOut) + "  " + Math.round(sentryJs.length / 1024) + " Ko");
}

if (stale.length) {
  console.error("Pas à jour : " + stale.join(", ") + "\n→ cd tools/front && npm ci && npm run build, puis commiter web/css/ et web/vendor/.");
  process.exit(1);
}
if (check) console.log("CSS Tailwind et Sentry à jour.");
