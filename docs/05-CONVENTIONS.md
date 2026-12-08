# Conventions de code

Ce document définit les règles de style, structure et sécurité que tout
contributeur au code de GoEvent doit respecter. Il est court par
construction : les conventions ne servent que si elles peuvent être
mémorisées.

Une convention n'est pas une préférence esthétique. C'est une contrainte
qui, si elle est violée, alourdit la maintenance, augmente la surface
de bugs, ou expose la plateforme à un risque. Le respect des conventions
est vérifié en revue de code, pas automatiquement — il n'y a pas de
linter obligatoire au moment de la rédaction de ce document.

## Style Python

Le code Python suit une variante allégée de PEP 8 avec les particularités
suivantes.

### Imports

Trois groupes séparés par une ligne vide : bibliothèque standard,
bibliothèques tierces, code du projet. À l'intérieur d'un groupe, ordre
alphabétique par module.

```python
import json
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import get_current_user
from models.user import User
```

Imports depuis `core.*` avant `models.*`, `schemas.*`, puis `utils.*`
— reflète le sens des dépendances documenté dans `02-ARCHITECTURE.md`.

### Nommage

- Fonctions et variables : `snake_case`.
- Classes : `PascalCase`.
- Constantes : `SCREAMING_SNAKE_CASE`.
- Fonctions privées d'un module : préfixe `_` (`_process_ticket`,
  `_capabilities_for`).
- Routes de dépendance FastAPI (`get_current_user`,
  `get_current_admin`) : préfixe `get_`.
- Fonctions de verrou : préfixe `lock_` (`lock_event_for_booking`,
  `lock_promo_for_use`).

### Longueur de ligne

100 caractères souple. Pas de configuration formatage automatique
imposée. La lisibilité prime sur la conformité stricte à une limite.

### Docstrings

Docstring obligatoire sur les fonctions publiques de `core/*` et
`utils/*`. Optionnel sur les routes FastAPI dont la signature et le
schéma Pydantic parlent d'eux-mêmes.

Format libre en français, préférer les explications de « pourquoi » à
la paraphrase du « quoi » :

```python
def lock_event_for_booking(db, event_id):
    """
    Verrouille pessimistiquement l'événement (SELECT ... FOR UPDATE) et
    retourne l'objet chargé. À utiliser AVANT toute vérification de
    disponibilité et incrément de seats_sold. Le verrou est libéré à la
    fin de la transaction (commit ou rollback).
    """
```

### Commentaires

Les commentaires expliquent les décisions non-évidentes, pas ce que le
code fait littéralement. Un bon commentaire répond à « pourquoi » ou à
« attention », jamais à « quoi ».

Bon commentaire :

```python
# On incrémente seats_sold à l'intention, PAS à la confirmation, pour
# éliminer la survente en cas de simultanéité. Voir 04-PAYMENT_FLOW.md.
event.seats_sold += 1
```

Mauvais commentaire :

```python
# Incrémente seats_sold de 1
event.seats_sold += 1
```

## Structure des routes FastAPI

Une route suit toujours cette anatomie :

```python
@router.post("/route/path", response_model=SomeOut)
def route_name(
    data: SomeCreate,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    # 1. Vérifications d'accès (si non couvertes par la dépendance)
    # 2. Vérifications métier (existence des ressources référencées)
    # 3. Verrous éventuels sur les ressources partagées
    # 4. Mutation via les fonctions utilitaires appropriées
    # 5. Journalisation sécurité si action sensible
    # 6. Retour Pydantic
```

### Propriété des ressources (scoping)

Le rôle ne suffit pas : **tout le monde peut s'inscrire `organizer`**.
Chaque route qui touche une ressource d'un événement vérifie la
propriété via une clé non éditable par l'utilisateur :

- Billet / scan / lecture QR : `_can_operate_event(user, ticket.event)`
  (`api/tickets.py`) — orga propriétaire (`event.organizer_id`) ou agent
  assigné (`agent_event_id`).
- Agents d'un orga : `_my_agents_query` (`api/organizer.py`) — agents
  dont `agent_event_id` ∈ events de l'orga.
- **Jamais `org_name`** comme critère d'autorisation : modifiable
  librement via `PUT /auth/me`.
- Ressource d'un autre propriétaire → 404 (pas 403) quand l'id est
  énumérable, pour ne pas servir d'oracle d'existence.
- **Portefeuille commercial (lot 4.5)** : devis, événements privés, packs
  et commissions portent `owner_id`. Toute route qui les lit ou les modifie
  charge la ressource via un helper qui filtre sur le propriétaire
  (`core/quotes.get_quote`, `api/invitations._load` / `_guest` / `_scope`)
  sauf si `core.permissions.sees_all_sales(user)` ; jamais de requête
  directe `db.get(...)` suivie d'un test. Ressource d'un autre commercial →
  404. Les champs réservés à l'admin (`possible_duplicate_of`, conflits,
  commissions des autres) ne sont jamais sérialisés pour un commercial.
- **Montants commerciaux** : un devis, une activation et une commission
  partent du même calcul (`core/invitation_catalog.price()` / `replay()`),
  en entiers FCFA. Jamais de recalcul côté front.

### Vérifications d'accès

Les vérifications de rôle sont **exclusivement** portées par les
dépendances de `core/permissions.py`. Aucun `if current.role == "admin"`
n'est autorisé dans une fonction de route. Pour restreindre à un rôle
précis, importer et utiliser la dépendance correspondante :

```python
# ✅ Correct
from core.permissions import get_current_admin

@router.get("/admin/global-stats")
def admin_stats(current: User = Depends(get_current_admin)):
    ...

# ❌ Incorrect
@router.get("/admin/global-stats")
def admin_stats(current: User = Depends(get_current_user)):
    if current.role != "admin":
        raise HTTPException(403)
    ...
```

Cette règle centralise les changements de politique de permission dans
un seul fichier, permet l'audit sécurité, et évite les incohérences
entre routes.

Routes organisateur (`/organizer/*`, `POST/PUT/DELETE /events`,
`/my-events`) : `get_current_organizer` (rôle normalisé, alias legacy
« artiste » / « organisation » compris). Le rôle ne suffit jamais :
l'inscription organisateur est publique, la route vérifie la propriété
(`Event.organizer_id == current.id`, sinon 404).

**Contrôle automatique** (`tests/test_acces_routes.py`, CI) :

- `tests/acces_routes.txt` fige la garde de chaque route (`public`,
  `optionnel`, `connecte`, `organisateur`, `admin`, `equipe:<fonctions>`). Route ajoutée ou
  garde modifiée → la CI échoue tant que le fichier n'est pas régénéré
  (`UPDATE_ACCES=1 python -m pytest tests/test_acces_routes.py`) ; le diff
  du fichier se relit comme un changement de sécurité.
- Toute route `/admin` porte `get_current_admin` ou
  `require_staff_function(...)`. Exceptions listées et justifiées dans
  `ADMIN_HORS_GARDE`.
- Chaque route gardée est réellement appelée sans jeton, par un fan
  (back-office), par un fan et un agent (routes `organisateur`) et par
  chaque fonction staff non autorisée : seuls 401 et 403 passent.

### Tests

Tout patch backend ajoute ou adapte ses tests dans `tests/` (pytest,
`tests/helpers.py` pour les comptes, la connexion 2FA comprise, et les
lectures en base). Un correctif de sécurité arrive avec le test qui
échouait avant lui. Valeurs factices uniquement : jamais de vraie clé, de
vrai numéro ni de donnée de production dans `tests/`.

### Codes de statut HTTP

Le choix du code d'erreur porte du sens et est vérifié en revue :

| Code | Sens | Exemples |
|---|---|---|
| `400` | Requête malformée (au-delà de Pydantic) | PIN pas 4 chiffres, numéro déjà utilisé |
| `401` | Authentification manquante ou invalide | JWT expiré, token absent |
| `403` | Authentifié mais pas autorisé | Fan qui tente une route admin |
| `404` | Ressource introuvable | `event_id` inexistant |
| `409` | Conflit ou ressource épuisée | Places épuisées, code promo épuisé |
| `422` | Validation Pydantic en échec | Automatique, ne pas gérer manuellement |
| `500` | Erreur inattendue backend | Automatique, capturé par Sentry |

⚠️ **Erreurs à éviter** : renvoyer `400` pour tout, renvoyer `500` pour
une erreur métier prévisible, mélanger `403` et `404` (peut créer une
énumération des ressources).

### Message d'erreur

Le champ `detail` d'une `HTTPException` est affiché à l'utilisateur par
`bt-api.js`. Il doit donc être en français, précis, sans jargon
technique, et sans détails internes qui aideraient un attaquant.

```python
# ✅ Correct
raise HTTPException(409, "Ce code promo est épuisé")

# ❌ Incorrect (détails internes exposés)
raise HTTPException(500, "PromoUsage lock_promo_for_use returned None")

# ❌ Incorrect (jargon frontend)
raise HTTPException(400, "Missing tier_name field")
```

## Sécurité

Les règles suivantes portent sur la sécurité de la plateforme. Leur
violation crée une vulnérabilité exploitable, même en cas d'apparence
mineure.

### Journalisation des actions sensibles

Toute action qui touche à l'argent, à l'identité ou à la modération doit
être tracée via `log_security_event`. Cette fonction accepte le type
d'événement, l'utilisateur, la requête et un détail libre :

```python
from core.security import log_security_event

log_security_event(
    db=db,
    event_type="payout_validated",
    user_id=current.id,
    request=request,
    details=f"Payout {payout.id} validé pour {payout.amount} FCFA",
)
```

Types d'événements à journaliser systématiquement :

- Toute connexion (succès et échec).
- Toute modification de PIN ou d'email.
- Toute création, validation, modification de retrait.
- Toute création ou suppression de compte staff ou agent.
- Toute action de modération (bannissement, activation/désactivation).

### Sessions et identifiants

- Toute route qui change un identifiant (PIN, reset, désactivation,
  réattribution d'un compte agent) appelle `core.auth_sessions.revoke_all(db,
  user_id, motif[, except_sid])` après son commit. Sans cela, une
  réactivation rendrait vie aux anciennes sessions.
- Jamais de nouveau JWT de renouvellement : `open_session` (jeton opaque).
  Jeton d'accès : toujours `create_access_token(user.id, user.role, s.id)`.
- Le sid courant est dans `request.state.sid` (posé par `get_current_user`).
- Ouvrir une session : uniquement via `api/auth.py::_issue` (jamais
  `open_session` directement dans une route) — c'est là que la double
  authentification est garantie (`amr`). Toute nouvelle route de connexion
  passe par `two_factor.requires_code(user)` avant `_issue`.
- Afficher la réponse de `/auth/login` côté front : toujours
  `await btCompleteLogin(res, { headers })` avant `btAuth.setSession`.
- Route qui lit ou pose le cookie `__Secure-ge_rt` :
  `require_trusted_origin(request)` (Origin dans la liste CORS + en-tête
  `X-GoEvent-Auth`).

### Ne jamais logger de secret

Les tokens JWT, refresh tokens, codes PIN (en clair), tokens NGSER, et
mots de passe hashés ne doivent jamais apparaître dans les logs
applicatifs, Sentry, ou `print()`. Le filtre `before_send` de Sentry
masque les payloads des routes `/auth/*` et retire les en-têtes
`Authorization` et `Cookie`, mais cette protection est passive — la
discipline reste sur le développeur.

### Exports CSV

Toute cellule issue d'une saisie tierce (noms d'invités — dont l'inscription
libre —, organisations, titres) passe par une neutralisation : préfixe `'`
si elle commence par `=`, `+`, `-`, `@`, tabulation ou retour chariot
(injection de formule à l'ouverture dans Excel). Exemple :
`api/invitations._csv_cell`. Exports pour Excel en français : séparateur
`;`, UTF-8 avec BOM.

### Validation côté serveur

Aucune validation exclusivement côté client n'est acceptable. Toute
règle métier (âge minimum, format de numéro, longueur de PIN, montant
positif) doit être vérifiée côté serveur, même si le frontend
l'implémente déjà pour l'UX. Le frontend peut être contourné trivialement,
le backend est la ligne de défense.

### Requêtes SQL

Toujours passer par l'ORM SQLAlchemy avec des paramètres. Jamais de
concaténation de chaînes pour construire une requête.

```python
# ✅ Correct
db.query(User).filter(User.email == user_email).first()

# ❌ Incorrect — injection SQL
db.execute(f"SELECT * FROM users WHERE email = '{user_email}'")
```

Les seules requêtes SQL en texte brut acceptées sont les migrations
idempotentes dans `core/migrations.py`, qui ne prennent aucun paramètre
externe.

### Rate limiting

Les routes sensibles doivent porter un décorateur de rate limit
SlowAPI. Les valeurs typiques déjà utilisées dans le code :

- `/auth/login` : `5/minute` par numéro (+ verrou 15 min après 5 PIN faux) ; plafond `60/minute` par IP.
- `/auth/refresh` : `30/minute` par session (empreinte du jeton) ; plafond `600/minute` par IP.
- `/auth/logout` : `60/minute` par IP ; `/auth/sessions*` et `/admin/users/{id}/sessions*` : par compte (`user_key`).
- `/auth/register` : `10/hour` par numéro ; plafond `30/minute` par IP.
- `/auth/forgot-password` : `3/hour` par email ; plafond `30/hour` par IP.
- `/auth/reset-password` : `10/hour` par email ; plafond `60/hour` par IP.
- `/scan`, scanner invitations : par agent (`user_key`).
- `/payment/initiate-ngser` : `15/minute` par IP.
- `POST /invitations/signup/{slug}` (inscription libre) : `10/hour` par numéro
  (`hit_or_429`) ; `60/minute` par IP + plafond commun `600/minute`. Le
  `GET` de la page n'a que le plafond commun : tout le public d'un événement
  ouvre le même lien.
- Design des invitations (lot 6) : `PUT …/design` `60/minute`, envois
  d'images / palette / import de texte `20/minute`, photos d'intervenants
  `30/minute` ; images publiques du pass `90-120/minute` par jeton, aperçu
  du lien (`/preview`) `30/minute` par jeton
  (`path_token_key`) + plafond commun `PUBLIC_IP_CEILING`.

Clé lue dans le corps de la requête (numéro, email, jeton) : slowapi ne sait
pas la lire → `hit_or_429(limite, scope, identité, message)` dans la route
(`core/limiter.py`, même stockage). Côté front, un 429 ou un 5xx au refresh
ne déconnecte pas (`bt-api.js`) : seuls 401/403 déconnectent.

Une nouvelle route sensible doit s'inspirer du rate limit d'une route
comparable existante, pas être laissée sans limite.

Choix de la clé (`core/limiter.py`) : en RCA, une IP = souvent des
centaines de personnes (CGNAT mobile, Wi-Fi d'une salle). Route
authentifiée à fort trafic → `key_func=user_key` ; page publique à jeton →
limite par jeton + `shared_limit(PUBLIC_IP_CEILING, scope="public_token_pages")`.
Jamais `request.client.host` directement : `core.client_ip.client_ip(request)`.

## Verrous et intégrité

Les règles suivantes portent sur les mutations de ressources partagées.
Les violer crée des incohérences visibles uniquement en cas de
simultanéité — donc rares en développement, systématiques en production.

### Compteurs `seats_sold`

Toute mutation passe par `utils.locks` :

- `lock_event_for_booking(db, event_id)` : à utiliser AVANT l'incrément
  de `seats_sold`. Verrouille et retourne l'événement, ou `None` si
  aucune place disponible.
- `lock_event_for_release(db, event_id)` : à utiliser AVANT le
  décrément. Verrouille et retourne l'événement, jamais `None`.

Ces fonctions acquièrent un verrou pessimiste PostgreSQL qui sera libéré
à la fin de la transaction en cours. Toute autre transaction qui tente
d'accéder au même événement pour un booking attendra la libération —
ce qui sérialise les accès concurrents sur le même événement sans
bloquer les événements différents.

### Compteurs `used_count` des codes promo

Même principe pour les codes promo :

- `lock_promo_for_use(db, code, event_id, user_id, ticket_id, ...)` :
  crée un `PromoUsage` en statut `reserved` après vérification des
  quotas sous verrou.
- `confirm_promo_usage(db, ticket_id)` : passe le `PromoUsage` en
  `confirmed` et incrémente `used_count` définitivement.
- `release_promo_usage(db, ticket_id)` : passe en `released`, aucun
  effet sur `used_count`.

### Transactions atomiques

Une mutation qui touche à plusieurs tables interdépendantes doit être
commit en une seule transaction. Ne jamais commit à la moitié d'une
opération métier, sinon un crash entre deux commits laisse le système
dans un état incohérent.

Cas typique : création d'un ticket + création du paiement + incrément
`seats_sold` doivent commit ensemble. Si NGSER échoue après ce commit,
le rollback n'est plus possible, mais l'état reste cohérent en attendant
le cron ou l'action manuelle.

## Style JavaScript et HTML

Les règles suivantes s'appliquent au frontend (`web/`).

### Modules JavaScript

Le fichier `web/bt-api.js` centralise les utilitaires partagés (client
API, toasts, formulaires, composants mobiles). Toute logique commune à
plusieurs pages doit y vivre plutôt qu'être dupliquée. Une fonction
utilisée par une seule page peut rester inline dans la page.

Les fonctions publiques exposées par `bt-api.js` sont en `camelCase`
préfixées `bt` (`btApi.post`, `btToast`, `btMobileBottomNav`) — le
préfixe signale l'origine et évite les collisions avec le code inline.

**Navigation** : les liens du menu du haut (`btNavbar`) et du tiroir mobile
(`btMobileDrawerLinks`) viennent du seul tableau `BT_NAV_LINKS` de `bt-api.js`.
Une page publique ne contient plus de liens de menu en dur : elle déclare
`<nav id="mobile-drawer-links">` dans son tiroir et appelle au chargement
`btMobileDrawerLinks("<clé>")`, `btMobileBottomNav("<clé>")` et
`btNavbar("<clé>")` (clés : `accueil`, `evenements`, `invitations`, `follow`,
`partenaire`, `apropos`, ou `""`). Barre du bas : 5 onglets fixes (Accueil,
Events, Invitations, Partenaires, Connexion / Espace).

**Version des scripts partagés** : les pages chargent `bt-api.js?v=AAAAMMJJ`
et `cms.js?v=AAAAMMJJ`. Toute modification de l'un d'eux change ce paramètre
dans **toutes** les pages (simulateur compris) et dans `APP_SHELL` de `web/sw.js` (+ `APP_VERSION`). Sans cela, le
service worker (stale-while-revalidate) sert l'ancien `bt-api.js` à une page
neuve au premier chargement après déploiement.

### Actions déclaratives (pas de JavaScript en ligne)

CSP `script-src 'self'` sans `'unsafe-inline'` (`web/vercel.json`) : **toutes**
les pages (lot 7) suivent ces règles, une page nouvelle aussi :

- **Aucun `<script>` sans `src`** (sauf blocs de données `application/json`,
  `application/ld+json`). Le code d'une page vit dans `web/js/<page>-<n>.js`,
  chargé à la même place que l'ancien bloc, avec le `?v=` des scripts de la page.
- **Aucun `onclick=`, `onchange=`, `onerror=`…**, ni dans le HTML ni dans un
  gabarit écrit en chaîne JS, ni par `setAttribute("onclick", …)`, ni d'URL
  `javascript:`. À la place :
  `<button data-on-click="showTab('finance')">`. Événements : `click`,
  `change`, `input`, `submit`, `error`, `load`.
- Valeur = appels séparés par `;` vers des fonctions **enregistrées**, avec des
  arguments **littéraux** seulement : `'chaîne'`, `"chaîne"`, nombre, `true`,
  `false`, `null`, `this`, `event`, `this.value`, `this.checked` ; plus
  `return false`. Rien n'est évalué : pas d'expression, pas d'objet, pas de
  `window.location=` (utiliser `go('page.html?id=3')`, chemin du site seulement),
  pas de `event.stopPropagation()` (utiliser `stop(event)`), pas de
  `history.back()` / `location.reload()` (`back()`, `reload()`), pas de
  `this.parentElement.remove()` / `this.closest('.x').remove()`
  (`removeParent(this)`, `closeClosest(this, '.x')`). Un objet ou un texte à
  transmettre se passe par son id ou par un contexte en mémoire
  (`previewSlideById(${Number(s.id)})`, `ouvrirModalPaiementCtx()`), jamais par
  une chaîne recollée dans l'attribut.
- Enregistrement, en fin de script de page (résolu au clic, ordre de chargement
  indifférent) :
  `window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, { showTab: () => showTab });`
  Dans `bt-api.js` : `btActions({...})` / `btActionsLazy({...})`. Un objet
  enregistré n'expose que ses propriétés propres (`btAuth` : `logout` seulement).
- `data-on-error` / `data-on-load` (automatiques, sans geste de l'utilisateur) :
  actions de repli d'affichage seulement (`imgHide`, `imgSrc`, `imgOmLogo`,
  `digitsOnly` ; nouvelles : `window.BT_AUTO_ACTIONS_LAZY`), jamais une action métier.
- Les arguments interpolés dans un gabarit restent échappés (`_btEscapeHtml`,
  `Number()`) : l'interpréteur limite ce qu'un HTML injecté peut appeler, il
  n'excuse pas l'injection.
- Page de l'App Shell (`APP_SHELL` de `web/sw.js`) : ses scripts `web/js/`
  y figurent avec le même `?v=`, sinon elle s'ouvre hors ligne sans son code.
- Page sans `bt-api.js` (simulateur, pages autonomes) : pas de `data-on-*`
  (aucun interpréteur) ; `addEventListener` dans son script.
- Contrôle : `python tools/front/actions.py check` (CI, toutes les pages de `web/`).

### Garde d'authentification

Les fonctions `requireAuth([roles])` et `requireGuest()` doivent
**toujours** être appelées après le chargement du DOM, jamais dans un
`<script>` inline en `<head>`. En `<head>`, le script s'exécute avant
que `bt-api.js` soit chargé (race condition réseau), et
`requireAuth` peut être `undefined`.

Pattern correct (page convertie : même code dans `web/js/<page>-1.js`) :

```html
<script>
document.addEventListener("DOMContentLoaded", () => {
    if (typeof requireAuth === "function") requireAuth(["organizer"]);
});
</script>
```

### Jetons et stockage navigateur

- **Jamais** de jeton ni de profil dans `localStorage` / `sessionStorage` :
  tout passe par `btAuth` (`web/bt-api.js`). Lire le profil : `btAuth.getUser()`
  (en mode cookie, `{ role }` seulement tant que `await btAuth.ready()` n'a pas
  résolu) ; le mettre à jour : `btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user)`.
- Appel API : `btApi.*` (JSON). Téléchargement (PDF, CSV, image) ou envoi
  `FormData` : `btFetchRaw(path, opts)` — jamais `fetch(BT_API + …)` avec un
  en-tête `Authorization` fait main (pas de renouvellement sur 401).
- Une page qui affiche le profil à l'ouverture fait `const user = await btAuth.ready()` ;
  écran de compte (email, Orange Money, photo) : `await btAuth.loadProfile(true)`.
- Seules données d'authentification hors mémoire : le cookie HttpOnly (illisible
  par le JS) et l'indicateur `ge_auth` (rôle). L'email du « PIN oublié » vit en
  `sessionStorage` (onglet) le temps de saisir le code.
- Toute modification de `bt-api.js`, `auth-guard.js` ou `cms.js` change leur
  `?v=` dans toutes les pages **et** dans `APP_SHELL` de `sw.js` (+ `APP_VERSION`) :
  le service worker sert les scripts en stale-while-revalidate.

### Modification de la vue

Pas de framework réactif — les mutations DOM se font manuellement.
Convention : chaque section de vue a une fonction `renderX()` qui la
peuple à partir d'un état (variable JS), et cette fonction est appelée
à chaque changement d'état pertinent. Ne pas mélanger la mutation directe
du DOM et le re-render — choisir un pattern par page.

### Sécurité XSS

`btToast(message)` affiche le message en **texte** (jamais de HTML dedans).

L'injection HTML via `innerHTML` est autorisée mais uniquement pour du
contenu contrôlé par le développeur (template) mêlé à des variables
échappées. Pour toute donnée provenant de l'API ou de l'utilisateur,
utiliser `textContent` ou une fonction d'échappement explicite. Un titre
d'événement mal échappé peut casser toute la page ou introduire du JS
malveillant si l'organisateur est hostile.

### Contenu éditable (CMS)

- Tout texte éditorial ajouté dans une page publique doit être balisé :
  relancer `python scripts/cms_tag.py` (idempotent, ne renumérote jamais une
  clé existante). Ne jamais réutiliser ni renommer une clé `data-cms` déjà en
  production : la surcharge correspondante serait perdue ou appliquée au
  mauvais endroit.
- Un élément dont le texte est écrit par le JS (id référencé dans un script)
  ne doit pas porter `data-cms` : le script de balisage les ignore.
- Valeurs CMS appliquées en `textContent` / `setAttribute` uniquement. Seuls
  `body_html` des pages légales et `answer_html` de la FAQ passent en
  `innerHTML`, après nettoyage bleach côté serveur (`api/cms.py`).
- Un montant ou un pourcentage commercial affiché (`… FCFA`) doit rester
  aligné sur le tarif réellement facturé (`core/config.py`) : ces champs sont
  réservés à l'admin.
- **Prix** : jamais écrit en dur dans une page. Mettre la valeur par défaut
  dans l'élément et `data-price="groupe.cle"` (format :
  `data-price-format="number|pct|month"`), la clé étant déclarée dans
  `core/pricing.py`. Côté API, tout montant facturé se lit via
  `get_pricing(db, fresh=True)`, jamais via une constante.
- **Prix des invitations** : catalogue en base uniquement
  (`core/invitation_catalog.py`). Tout montant d'invitation affiché (devis,
  page publique, tableau de bord orga) vient de `quote()` ou de
  `public_catalog()`, jamais recalculé côté front. Une commande activée ne
  se relit que dans son instantané.
- **Emplacements** : une nouvelle zone = une entrée dans `core/zones.py` +
  un `<div data-zone="…" class="hidden">` dans la page. Ne jamais renommer
  une clé de zone en production (ses blocs deviendraient invisibles).
  Bandeau `global.top` : une nouvelle page publique qui doit l'afficher est
  ajoutée à `TOPBAR_PAGES` (`web/cms.js`) ; ne jamais y mettre une page de
  paiement, de scan, de pass ou un tableau de bord.
- **Styles compilés (plus de CDN Tailwind ni de Google Fonts)** : une page
  charge `/css/fonts.css` et sa feuille `/css/tw-<groupe>.css` (fin de
  `<head>`) ; groupe déclaré dans `tools/front/tailwind/pages.js`. Classe
  Tailwind nouvelle (HTML ou JS), couleur nouvelle (`tailwind/theme.js`) ou
  page nouvelle → `cd tools/front && npm ci && npm run build` et commiter
  `web/css/` (la CI refuse un CSS pas à jour). Ne jamais construire un nom de
  classe par concaténation (`"bg-" + couleur`) : il ne serait pas compilé.
  Classe utilisée seulement dans un contenu saisi au back-office → `DB_CLASSES`
  (`tailwind/make-config.js`). Icône nouvelle : repérée par la CI ; si elle est
  choisie dans une variable, l'ajouter à `tools/front/icons.txt` ; puis
  `python tools/front/icons.py build` et commiter la police. Feuilles et
  polices : changer leur `?v=` dans les pages et `sw.js` à chaque modification.
- **Pages autonomes** (`invitation.html`, `suivi.html`) : pas de Tailwind
  ni de police externe (polices du design : `web/fonts/`, woff2 + licence
  OFL ; ajouter une police = fichiers + `@font-face` + liste blanche
  `core/inv_design.FONTS`). Tout texte de la fiche passe par `esc()`, toute
  couleur par le filtre hex, toute image par `mediaUrl()` (chemins internes
  seulement). `invitations.html` (page de vente) suit au contraire
  la charte commune (menu, tiroir, pied de page, barre mobile de `bt-api.js`).
- **Événements privés** : toute nouvelle requête publique sur `Event`
  (liste, recherche, fiche, achat, promo, partage, recommandations) filtre
  `Event.visibility == "public"`. Les invités ne vont jamais dans `tickets`.
  Une donnée d'invité n'apparaît ni sur le pass (pas de téléphone), ni au
  scan (pas de téléphone), ni sur le lien de suivi (chiffres seulement).

### QR codes et bibliothèques tierces

- Un QR de billet (`qr_hash`) ou d'invitation **vaut droit d'entrée** : il
  est généré localement, jamais par un service tiers. Navigateur :
  `<img data-bt-qr="…">` (rendu automatique) ou `btQrDataUrl(texte, px)`
  pour un téléchargement (bt-api.js, bibliothèque `web/vendor/`). Email :
  `core.email.qr_png()` + image intégrée (`cid:`).
- Toute bibliothèque JS tierce exécutée sur une page sensible (scanner,
  billet, paiement) est **hébergée dans `web/vendor/`, version figée dans
  le nom du fichier** (ex. `html5-qrcode-2.3.8.min.js`), jamais chargée
  depuis un CDN sans version. Mise à jour = nouveau fichier + tests.

### Service worker (`web/sw.js`)

- Il n'intercepte **que des GET** : lectures publiques de l'API en liste
  blanche (`CACHEABLE_API`, sans en-tête `Authorization`), pages HTML
  (réseau d'abord, cache hors ligne), fichiers statiques. Une requête
  POST/PUT/DELETE (paiement, scan…) ne doit jamais passer par un délai ou
  un cache du service worker : un faux « hors ligne » pendant que le
  serveur traite entraîne un second clic, donc un double paiement.
- Incrémenter `APP_VERSION` à chaque modification du fichier ou de
  l'App Shell.
- Il ne met en cache que les images **du site** : une image d'un autre
  domaine est chargée directement par le navigateur (ses `fetch` relèvent de
  `connect-src`, limité au site, à l'API et à Sentry).

### Content-Security-Policy (`web/vercel.json`)

- Aucun script, style, police ou appel réseau vers un nouveau domaine sans
  mettre à jour la CSP dans le même patch (et de préférence : héberger le
  fichier dans `web/vendor/` ou le générer dans `tools/front`).
- Pas d'`eval`, pas de `new Function`, pas d'`<iframe>`, pas de formulaire
  posté vers un autre domaine.
- Test avant livraison : servir `web/` avec la CSP **bloquante** et rejouer
  les parcours ; zéro violation hors environnement de test.

### Localisation

Toute chaîne visible à l'utilisateur est en français. Toute chaîne
technique (nom de variable, log console, commentaire) peut être en
français ou en anglais, avec préférence pour la langue de l'équipe
(français).

## Nommage des ressources externes

Certaines ressources externes ont un nom fixé par convention
transversale à respecter :

- Les URLs de partage d'événement suivent le format
  `https://goevent.africa/e/{hashid}?promo={code}` où `hashid` est
  généré par `utils.slugs.event_id_to_slug`.
- Les tokens NGSER dans les variables d'environnement suivent le
  format `NGSER_<PURPOSE>_TOKEN` (`NGSER_AUTH_TOKEN`,
  `NGSER_PAYMENT_TOKEN`, `NGSER_WITHDRAWAL_TOKEN`).
- Liens WhatsApp **avec texte prérempli** : `https://api.whatsapp.com/send?phone=<n°>&text=<texte>`
  (`?text=` seul pour un partage sans destinataire), texte encodé en UTF-8
  (`encodeURIComponent` / `urllib.parse.quote(safe="")`). Jamais `wa.me/…?text=` :
  sa redirection abîme les émojis sur Android (« � »). `https://wa.me/<n°>` reste
  pour une simple ouverture de conversation (pied de page, support, flyers imprimés).
- Les préfixes d'order_id NGSER sont documentés dans
  `04-PAYMENT_FLOW.md` et ne doivent pas être renommés sans mise à
  jour coordonnée du dispatcher dans `core/payment_processing.py`.

## Anti-patterns à éviter

Les patterns suivants ont été identifiés dans le code au cours de son
histoire et sont explicitement à éviter dans les nouvelles
contributions.

### Vérification de rôle inline

Traité au-dessus dans « Vérifications d'accès ». Toute vérification de
rôle inline est une régression.

### Incrément direct de `seats_sold`

Traité au-dessus dans « Compteurs `seats_sold` ». Chercher un
`event.seats_sold +=` en dehors de `utils/locks.py` doit ne rien
retourner.

### Duplication de la logique de traitement NGSER

`core/payment_processing.py` est la source unique. Toute logique de
mise à jour de ticket, boost, pack FB ou payout suite à une réponse
NGSER doit y vivre. Copier-coller la logique dans une route est un
anti-pattern qui a déjà causé des bugs (voir historique du webhook
sécurisé).

### Retour de valeurs différentes selon les paramètres

Une fonction qui retourne parfois un dict et parfois une exception
selon un paramètre optionnel est difficile à raisonner. Préférer deux
fonctions distinctes ou un retour cohérent.

### Print pour du debug persistant

`print()` reste en production sur Render et pollue les logs. Utiliser
`print` avec parcimonie et uniquement pour des messages significatifs
(démarrage migration, traitement webhook, réconciliation cron). Pour
du debug ponctuel, retirer avant merge.

### Modification silencieuse de comportement

Un changement de comportement d'une fonction utilisée ailleurs doit
être documenté dans le commit et validé en revue. Si `_process_ticket`
change son critère d'idempotence, tous les appelants (webhook, cron,
tests) doivent être vérifiés.
