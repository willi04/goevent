# tools/front — ressources statiques du front (CSS, Sentry, icônes)

Le site (Vercel, dossier `web/`) n'a **pas d'étape de build** : les ressources générées
sont commitées. Ce dossier sert à les régénérer ; la CI (`.github/workflows/front-assets.yml`)
refuse un commit où elles ne sont plus à jour.

## CSS Tailwind (`web/css/tw-*.css`)

```bash
cd tools/front
npm ci            # une fois (Node 20)
npm run build     # recompile les 4 feuilles + le script Sentry
npm run check     # ce que fait la CI
```

- `tailwind/pages.js` : quelle page utilise quelle feuille (`site-r`, `site`, `app`, `ticket`).
- `tailwind/theme.js` : couleurs et polices communes.
- `tailwind/make-config.js` : contenu scanné (pages du groupe + `bt-api.js`, `cms.js`, `pwa.js`,
  + `admin-*.js` pour `app`) et classes présentes seulement en base (`DB_CLASSES`).

## Sentry (`web/vendor/sentry-browser-<version>.min.js`)

Généré par `npm run build` (esbuild) depuis `@sentry/browser` (version figée dans `package.json`),
limité aux fonctions exportées par `sentry/entry.js` ; même API que l'ancien script CDN
(`window.Sentry`). Monter de version : changer la version dans `package.json`, `npm install`,
`npm run build`, puis mettre à jour le nom du fichier dans `web/bt-api.js` (`loadSentryFE`).

## Police d'icônes (`web/fonts/material-symbols/material-symbols-outlined.woff2`)

Sous-ensemble de Material Symbols Outlined (paquet npm `material-symbols`, version figée)
limité aux noms de `icons.txt`.

```bash
pip install fonttools brotli
cd tools/front && npm ci && cd ../..
python tools/front/icons.py check   # icônes du code absentes de icons.txt ou de la police
python tools/front/icons.py build   # régénère la police depuis icons.txt
```

Après toute régénération : changer le `?v=` de `/css/fonts.css` ou des feuilles dans les pages
et dans `web/sw.js` (`APP_SHELL`, `APP_VERSION`).

## Actions data-on-* (`actions.py`)

```bash
python tools/front/actions.py check   # ce que fait la CI
```

Pour toutes les pages de `web/` : aucun script ni gestionnaire `on*=` en ligne (HTML, gabarits JS,
`setAttribute("on…")`), grammaire des `data-on-*` respectée, toute action appelée enregistrée,
pas de `data-on-*` sur une page sans `bt-api.js`, scripts des pages de l'App Shell présents dans
`web/sw.js`. Règles : docs/05
(« Actions déclaratives »). Les scripts extraits des pages (`web/js/<page>-<n>.js`) sont scannés
par Tailwind avec leur page.
