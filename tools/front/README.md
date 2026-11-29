# tools/front — ressources statiques du front

Le site (Vercel, dossier `web/`) n'a **pas d'étape de build** : les ressources générées
sont commitées. Ce dossier sert à les régénérer ; la CI (`.github/workflows/front-assets.yml`)
refuse un commit où elles ne sont plus à jour.

## CSS Tailwind (`web/css/tw-*.css`)

```bash
cd tools/front
npm ci            # une fois (Node 20)
npm run build     # recompile les 4 feuilles
npm run check     # ce que fait la CI
```

- `tailwind/pages.js` : quelle page utilise quelle feuille (`site-r`, `site`, `app`, `ticket`).
- `tailwind/theme.js` : couleurs et polices communes.
- `tailwind/make-config.js` : contenu scanné (pages du groupe + `bt-api.js`, `cms.js`, `pwa.js`,
  + `admin-*.js` pour `app`) et classes présentes seulement en base (`DB_CLASSES`).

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
