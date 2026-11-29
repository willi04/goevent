const path = require("path");
const pages = require("./pages");
const theme = require("./theme");

const WEB = path.resolve(__dirname, "../../../web");
const html = (names) => names.map((n) => path.join(WEB, n + ".html"));
// Scripts extraits des pages (lot 7, CSP sans script en ligne) : web/js/<page>-<n>.js
const pageJs = (names) => names.map((n) => path.join(WEB, "js", n + "-[0-9]*.js"));
// Composants partagés générés en JS : leurs classes doivent être compilées pour toutes les pages.
const SHARED = ["bt-api.js", "cms.js", "pwa.js"].map((f) => path.join(WEB, f));

// Classes présentes uniquement en base (pages légales : site_page_revisions.body_html, relevé du
// 29/11/2026). Le contenu saisi au back-office n'est pas scanné : une classe nouvelle s'ajoute ici.
const DB_CLASSES = ("bg-emerald-50 bg-neutral-50 border border-collapse border-emerald-200 border-neutral-200 " +
  "border-t font-bold font-semibold hover:opacity-70 italic list-decimal mb-4 mt-12 mt-2 my-4 p-3 pl-6 pt-8 " +
  "space-y-1 space-y-2 text-center text-left text-neutral-400 text-neutral-500 text-neutral-600 text-primary " +
  "text-sm text-xs underline w-full").split(" ");

module.exports = function makeConfig(group) {
  const site = group === "site" || group === "site-r";
  const cfg = {
    content: html(pages[group]).concat(pageJs(pages[group]), SHARED),
    safelist: site ? DB_CLASSES : [],
    theme: { extend: {} },
    plugins: [],
  };
  if (site) {
    cfg.darkMode = "class";
    cfg.theme.extend = { colors: theme.colors, fontFamily: theme.fontFamily };
    if (group === "site-r") cfg.theme.extend.borderRadius = { lg: "1rem", xl: "1.5rem" };
    cfg.plugins = [require("@tailwindcss/forms"), require("@tailwindcss/container-queries")];
  }
  if (group === "app") {
    cfg.content = cfg.content.concat(["admin-cms.js", "admin-events.js", "admin-invitations.js"].map((f) => path.join(WEB, f)));
  }
  if (group === "ticket") cfg.theme.extend = { colors: { primary: "#00502c" } };
  return cfg;
};
