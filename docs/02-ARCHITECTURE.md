# Architecture

Ce document décrit la structure du code, les choix techniques fondateurs,
et les principes qui guident l'organisation du projet. Il est destiné à
toute personne qui va modifier le code ou évaluer sa qualité structurelle.

## Stack technique

### Backend

| Composant | Technologie | Version |
|---|---|---|
| Runtime | Python | 3.11 |
| Framework HTTP | FastAPI | 0.115 |
| ORM | SQLAlchemy | 2.0 |
| Validation données | Pydantic | 2.9 |
| Base de données | PostgreSQL (Neon, scale-to-zero) | géré |
| Authentification | JWT (python-jose) + bcrypt | — |
| Rate limiting | SlowAPI | 0.1.9 |
| HTTP client sortant | httpx (async) | 0.27 |
| Monitoring | Sentry SDK | 2.18 |
| Hébergement | Render (auto-deploy via GitHub) | — |

### Frontend

| Composant | Technologie | Notes |
|---|---|---|
| Markup | HTML5 statique | Pages indépendantes, pas de SPA |
| Styles | Tailwind CSS 3.4 compilé (`tools/front`) | 4 feuilles commitées dans `web/css/` (`tw-site`, `tw-site-r`, `tw-app`, `tw-ticket`), contrôle CI ; plus de CDN |
| Comportement | JavaScript vanilla | Pas de framework, pas de transpilation |
| Polices | Hébergées dans `web/fonts/` (`web/css/fonts.css`) | Manrope, Plus Jakarta Sans (variables), Material Symbols réduite aux icônes de `tools/front/icons.txt` ; plus de Google Fonts |
| Session | Cookie HttpOnly (API) + mémoire | Aucun jeton ni profil en localStorage (flux 1) |
| Monitoring | Sentry browser hébergé (`web/vendor/sentry-browser-8.40.0.min.js`, généré par `tools/front`) | Chargé à la demande par `bt-api.js` ; plus aucun script tiers |
| Hébergement | Render (statique) | Même service que le backend |

### Intégrations externes

| Service | Usage | Critique |
|---|---|---|
| NGSER | Agrégateur Orange Money (paiement entrant et retrait sortant) | Oui |
| Sentry | Capture des erreurs backend et frontend | Non |
| GitHub Actions | Tests API à chaque push (`tests.yml`), contrôle des assets front (`front-assets.yml`), secours du cron de réconciliation | Oui |
| Neon | Hébergement PostgreSQL managé | Oui |

## Pourquoi cette stack

Trois choix techniques structurants méritent une justification car un
lecteur extérieur pourrait les remettre en cause par habitude.

**FastAPI plutôt que Django ou Flask.** FastAPI offre la validation Pydantic
native, la génération automatique de l'OpenAPI consultable sur `/docs`, et
le support asynchrone qui est utilisé pour les appels sortants vers NGSER
(`async def initiate_ngser_payment`, voir `api/payments.py`). Le code reste
néanmoins majoritairement synchrone — l'asynchronisme est utilisé uniquement
là où il apporte une valeur réelle, pas systématiquement.

**Pas de framework frontend (React, Vue, Svelte).** Ce choix réduit la
complexité du déploiement (pas de build), permet à un développeur de lire
n'importe quelle page sans connaître un framework spécifique, et garde le
projet maintenable par une équipe restreinte. La contrepartie est connue :
les pages riches en interaction comme `organisation_dashboard.html`
deviennent volumineuses (plusieurs milliers de lignes). Ce compromis est
acceptable tant que l'équipe technique reste petite.

**Pas d'ORM migrations type Alembic.** Les migrations de schéma sont
gérées par un mécanisme idempotent simple dans `core/migrations.py` qui
exécute des `ALTER TABLE ... IF NOT EXISTS` au démarrage du backend. Ce
choix évite la complexité d'Alembic pour un projet à équipe restreinte et
à fréquence de changement de schéma modérée. Voir `03-DATA_MODEL.md`
pour le détail du mécanisme.

## Structure du code

Le projet suit une séparation par couche fonctionnelle. Chaque dossier a
une responsabilité unique.

```
goevent/
├── main.py                  # Point d'entrée FastAPI, montage routeurs
├── requirements.txt         # Dépendances Python
├── requirements-dev.txt     # Outils de test (pytest)
├── pytest.ini               # Configuration pytest (dossier tests/)
├── seed.py                  # Script de peuplement de données de test (obsolète)
│
├── api/                     # Routeurs HTTP, un fichier par domaine
├── core/                    # Logique transverse partagée
├── models/                  # Définitions SQLAlchemy des tables
├── schemas/                 # Schémas Pydantic d'entrée et sortie
├── utils/                   # Fonctions pures utilitaires
├── middleware/              # Middlewares FastAPI
│
├── web/                     # Frontend statique
│   ├── *.html               # Pages
│   ├── bt-api.js            # Client API et fonctions partagées
│   ├── auth-guard.js        # Garde d'authentification client
│   ├── pwa.js, sw.js        # Service worker PWA
│   └── manifest.json        # Manifeste PWA
│
├── tests/                   # Tests API pytest (PostgreSQL local), matrice d'accès figée
├── docs/                    # Cette documentation
└── .github/workflows/       # GitHub Actions (tests, assets front, secours réconciliation)
```

### Le dossier `api/`

Chaque fichier de ce dossier est un routeur FastAPI dédié à un domaine
métier. Aucune logique métier complexe ne doit y vivre — les routes valident
les entrées, appellent des fonctions de `core/` ou `utils/`, et retournent.

| Fichier | Responsabilité |
|---|---|
| `auth.py` | Inscription, connexion, refresh token, gestion du profil et du PIN |
| `events.py` | CRUD événements, recherche, catégories |
| `tickets.py` | Billet gratuit, scan, statistiques d'affluence |
| `payments.py` | Initiation paiement NGSER, webhook, déclenchement réconciliation |
| `organizer.py` | Demandes de retrait, statistiques, gestion des agents |
| `admin.py` | Validation retraits, gestion utilisateurs/events, logs sécurité |
| `staff.py` | Création et gestion des comptes staff internes |
| `agent.py` | Routes spécifiques aux agents de scan |
| `dashboard.py` | Agrégation de statistiques utilisateur |
| `social.py` | Favoris, follow d'organisateurs, feedbacks communautaires |
| `promo_codes.py` | CRUD codes promo (organisateur) et route publique de validation |
| `promotion.py` | Boost organisateur, packs Facebook Ads, marqueurs d'intérêt premium |
| `ads.py` | Régie publicitaire (contrats annonceurs, slides homepage) |
| `audience.py` | Audience de l'organisateur : liste par billet (`/organizer/audience`) ou par contact (`/organizer/audience/contacts`, un acheteur = une ligne, billets regroupés), segments, export CSV (`vue=billets\|contacts`) |

### Le dossier `core/`

Logique partagée entre plusieurs routeurs. Les fichiers ici ne dépendent
d'aucun fichier de `api/` (sens du flux d'import strict).

| Fichier | Responsabilité |
|---|---|
| `config.py` | Variables d'environnement, paramètres applicatifs (Pydantic Settings) |
| `database.py` | Engine SQLAlchemy, session factory, base déclarative |
| `security.py` | Hash PIN, création/vérification JWT, dépendance `get_current_user`, `log_security_event` |
| `permissions.py` | RBAC centralisé : `get_current_admin`, `_or_staff`, `require_staff_function` |
| `limiter.py` | Configuration SlowAPI |
| `ngser.py` | Client NGSER : création session paiement, retrait, vérification statut |
| `payment_processing.py` | Traitement unifié des réponses NGSER (source unique webhook + cron) |
| `reconcile.py` | Cron de réconciliation des paiements en attente |
| `migrations.py` | Migrations de schéma idempotentes exécutées au démarrage |
| `email.py` | Contenu des e-mails transactionnels (billet, code, annulation, report, alertes) |
| `mailer.py` | Point d'envoi unique (lot E) : transport SMTP réglable, journal `email_outbox`, relances |

### Le dossier `models/`

Définitions SQLAlchemy des tables. Un fichier par domaine. Aucune logique
métier ici — uniquement les colonnes, contraintes, relations et index. La
liste des tables et leurs invariants est documentée dans `03-DATA_MODEL.md`.

### Le dossier `schemas/`

Schémas Pydantic v2 utilisés par les routeurs pour la validation des
entrées (`*Create`, `*Update`, `*In`) et la sérialisation des sorties
(`*Out`). Chaque fichier correspond généralement au routeur de même nom.

### Le dossier `utils/`

Fonctions pures utilitaires, sans état, sans dépendance à FastAPI.

| Fichier | Responsabilité |
|---|---|
| `locks.py` | `lock_event_for_booking`, `lock_event_for_release` — verrous pessimistes sur événement (anti-survente) |
| `promo.py` | `lock_promo_for_use`, `compute_discount`, `confirm_promo_usage`, `release_promo_usage` |
| `slugs.py` | Encodage réversible ID événement vers slug court via Hashids |
| `audience.py` | Helpers pour les segments d'audience exportables |
| `serializers.py` | Helpers de sérialisation transverses |

### Le dossier `middleware/`

Un seul middleware actuellement : `security_headers.py` qui ajoute les
en-têtes HTTP de sécurité standard sur toutes les réponses de l'API : CSP
`default-src 'none'` (l'API ne sert ni page ni script ; seule exception
`/docs` et `/redoc`, Swagger UI), X-Frame-Options, HSTS, etc.

Le front (Vercel) a ses propres en-têtes dans `web/vercel.json`, règle `/(.*)` :
`Content-Security-Policy-Report-Only` (rapports vers Sentry, rubrique
Security), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Permissions-Policy` (caméra réservée au site pour le scanner). HSTS est posé
par Vercel. Politique : scripts, styles, polices et appels réseau uniquement
depuis le site, l'API et l'ingestion Sentry ; images `https:` (images externes
des annonces et événements) ; aucun cadre, ni dans un sens ni dans l'autre.
Scripts : `script-src 'self'`, sans `'unsafe-inline'` ni `'unsafe-eval'` (lot 7) :
aucune page n'a de script ni de gestionnaire `on*=` en ligne ; les clics passent
par les actions `data-on-*` interprétées par `bt-api.js` (docs/05 « Actions
déclaratives »), contrôlées par la CI. Styles : `'unsafe-inline'` conservé
(attributs `style=` et styles posés par le JS).

## Flux de données principaux

Quatre flux structurent l'essentiel des interactions de la plateforme. Ils
sont décrits ici en synthèse et détaillés dans leurs documents spécifiques.

### Flux 1 : Inscription et authentification

L'utilisateur s'inscrit avec son numéro de téléphone et un code PIN à 6
chiffres. Le numéro de téléphone est l'identifiant unique de connexion.
L'email est optionnel mais conseillé pour la récupération de PIN. Lot V
(`core/email_verification.py`) : l'adresse saisie attend un code à 6 chiffres
(`pending_email`, 30 min, 5 essais) avant de devenir l'adresse du « PIN
oublié » et des alertes (`email`). Changement : `POST /auth/email/change`
(PIN exigé, ancienne adresse prévenue et active jusqu'au code), puis
`POST /auth/email/verify` ; `/auth/email/resend`, `DELETE /auth/email/pending`.
`PUT /auth/me` ne change plus l'adresse (409 si une autre est envoyée). Les
billets partent à l'adresse confirmée, sinon à celle en attente (achat
jamais bloqué). Retrait et avance : adresse confirmée exigée. Adresses
antérieures au lot V : conservées telles quelles. Front : `btShowEmail`,
`btEmailField`, `btEmailBanner` (`bt-api.js`). Après
inscription, une **session serveur** est ouverte (`auth_sessions`,
`core/auth_sessions.py`) et le client reçoit un JWT d'accès de 15 min
portant l'identifiant de session (`sid`) + un jeton de renouvellement
**opaque** (seul son sha256 est stocké en base). Toutes les requêtes
authentifiées envoient le JWT dans l'en-tête `Authorization: Bearer <token>` ;
`get_current_user` refuse un jeton dont la session est révoquée ou expirée
(révocation immédiate). En cas de réponse 401, le client tente un refresh
transparent via `POST /auth/refresh` et rejoue la requête.

Transport du jeton de renouvellement : **cookie** `__Secure-ge_rt`
(`HttpOnly; Secure; SameSite=Strict; Path=/auth`, posé par l'API) uniquement.
Rotation à chaque renouvellement, fenêtre de grâce de 60 s (réponse perdue,
deux onglets), réutilisation au-delà = session révoquée
(`refresh_reuse_detected`). `Origin` doit être dans la liste CORS et l'en-tête
`X-GoEvent-Auth: cookie` présent (anti-CSRF) sur toute route qui lit ou pose le
cookie. Lot 3b (20/12/2026) : `/auth/login` et `/auth/register` sans cet
en-tête → 400 « Version du site périmée » (avant contrôle du PIN, aucun compte
créé) ; jeton envoyé dans le corps de `/auth/refresh`, ancien JWT de
renouvellement, jeton d'accès sans `sid` → 401 ; `/auth/logout` ne lit plus le
corps.

Côté front (`web/bt-api.js`, `btAuth`) : en mode cookie, **rien n'est
stocké dans le navigateur** — jeton d'accès et profil vivent en mémoire de la
page ; à chaque chargement, `btAuth.ready()` renouvelle par le cookie (un seul
aller-retour : `/auth/refresh` renvoie aussi le profil). Le cookie indicateur
`ge_auth` (non HttpOnly, valeur = rôle seul, domaine `goevent.africa` en prod)
dit qu'une session existe : garde de page et menus le lisent sans appel réseau.
Renouvellement unique par onglet et verrou inter-onglets (`navigator.locks`).
Tous les écrans de connexion (`login.html`, `signup.html`, `admin-login.html`)
ouvrent une session cookie ; les restes de l'ancien mode `localStorage`
(`bt_token`, `bt_refresh_token`, `bt_user`) sont effacés au chargement de
`bt-api.js`. Profil complet des écrans de compte (email, Orange Money,
photo) : `btAuth.loadProfile()` → `GET /auth/me` (+ `GET /auth/me/picture`),
jamais mis en cache dans le navigateur. Scanner : l'identifiant du dernier
événement contrôlé (`goevent_offline_last`) rejoint les listes hors ligne
(purgées à la déconnexion et 48 h après l'événement) pour démarrer hors ligne.
`btAuth.logout` efface aussi ces listes, sauf les files d'entrées non
synchronisées (lot I : l'organisateur scanne avec son propre compte).

Durées : admin/staff 12 h ; agent 7 jours ; fans et organisateurs 7 jours
d'inactivité, 30 jours au plus. `POST /auth/logout`
ferme la session. Changement de PIN : les autres sessions sont fermées ;
réinitialisation du PIN, reset du PIN staff, désactivation, réattribution
d'un agent : toutes. Les anciens JWT de renouvellement (avant les sessions)
restent acceptés jusqu'à leur expiration et sont rattachés à une session au
premier usage.

**Double authentification** (`core/two_factor.py`, 29/11/2026) : code d'une
application (TOTP : Google / Microsoft Authenticator, Authy) à **chaque**
connexion, obligatoire pour l'admin et, après `TWO_FACTOR_STAFF_DEADLINE`, pour
le staff ; facultative pour les organisateurs (et les fans). PIN juste →
`/auth/login` répond `mfa_required` ou `mfa_setup_required` + un jeton MFA
(5 min, lié au PIN) **sans session** ; `/auth/2fa/verify` (code ou code de
secours) ou `/auth/2fa/activate` (activation guidée, QR dessiné dans le
navigateur) ouvre la session avec `amr = "pin+otp"`. Pour un compte à 2FA
obligatoire, `check_access` et le renouvellement refusent toute session au PIN
seul (sessions d'avant, anciens JWT convertis). Code faux : même compteur et
même verrou que le PIN (5 → 15 min) ; anti-rejeu ; secret chiffré (Fernet,
clé dérivée de `SECRET_KEY`) ; 10 codes de secours à usage unique (empreintes
seules). L'admin réinitialise la 2FA d'un staff (`/admin/staff/{id}/reset-2fa`).

**Sécurité du compte** (lot 4, `btShowSecurity()` dans `bt-api.js`) : pour tous
les rôles — menu du compte, tiroir mobile, paramètres des tableaux de bord,
en-tête du back-office. Double authentification (activer, nouveaux codes de
secours, désactiver hors équipe) et appareils connectés (`GET /auth/sessions`,
`DELETE /auth/sessions/{id}`, `POST /auth/sessions/revoke-others` ; chaque
session indique si elle a été ouverte avec le code). Back-office :
bouton « Appareils » sur chaque utilisateur et membre de l'équipe
(`/admin/users/{id}/sessions*`).

### Flux 2 : Achat d'un billet

Le fan sélectionne un événement, choisit une catégorie de billet (tier)
et le mode de paiement.

- **Paiement Orange Money** : `POST /payment/initiate-ngser` crée le
  ticket en statut `en_attente_om`, pré-réserve la place, appelle NGSER
  pour générer une URL de paiement, et retourne cette URL au client.
  Le fan complète le paiement sur l'interface NGSER. NGSER notifie
  ensuite GoEvent via le webhook `POST /payment/ngser-webhook` qui
  vérifie activement le statut auprès de NGSER avant de valider le
  ticket. Voir `04-PAYMENT_FLOW.md`.

- **Billet gratuit** (event gratuit ou promo -100 %) : `POST /tickets/reserve-free`
  crée directement le ticket en `paye` (méthode `gratuit`, référence
  `FREE-XXXXXXXX`). Aucun appel NGSER. Refuse tout billet dont le prix
  final est > 0. Le paiement cash à l'entrée est supprimé (oct. 2026).

### Flux 3 : Retrait organisateur

L'organisateur demande un retrait via `POST /organizer/payout-request`.
Le retrait reste en statut `en_attente` jusqu'à validation manuelle par un
administrateur via `POST /admin/payouts/{payout_id}/validate`, qui passe le
statut à `en_cours` et déclenche un appel NGSER B2C sortant. La
confirmation finale (statut `paye`) arrive via le même webhook que les
paiements entrants, qui route vers le bon traitement selon le préfixe de
l'order_id (`WD...`). Voir `04-PAYMENT_FLOW.md`.

### Flux 4 : Scan à l'entrée

L'agent ouvre la page `scanner.html` avec son compte agent, qui est associé
à un événement précis. La caméra du téléphone scanne le QR code du billet
et déclenche `POST /scan` qui vérifie l'authenticité, marque le ticket
comme entré, et retourne un feedback visuel et sonore. La route
`GET /tickets/scan/stats/{event_id}` est interrogée toutes les 30 secondes
pour afficher l'affluence temps réel.

**Billets hors ligne (lot G, `core/ticket_scan.py`)** : la réponse du scan
donne la catégorie (`tier_name`), les personnes par billet (`per_ticket`),
« Pour : … » (`holder`) et l'acheteur. Le scanner tente le réseau 5 s ; sans
réponse, il contrôle sur la liste du téléphone :
- `GET /tickets/offline/{event_id}` (agent de l'événement ou organisateur
  propriétaire, 10/min, `no-store`) : billets `paye`/`paye_cash` avec id,
  **empreinte SHA-256 du QR** (jamais le QR), catégorie, personnes, nom
  affiché, déjà entré. Rafraîchie toutes les 5 min en ligne, effacée du
  téléphone 48 h après l'événement et à la déconnexion.
- `POST /tickets/scan/sync` : entrées en file (`uuid`, `i`, `h`, `at`),
  idempotentes par `client_uuid` (table `ticket_scans`, aussi remplie par
  le scan en ligne : une tentative dont la réponse s'est perdue n'est
  jamais un conflit). Billet déjà entré ailleurs ou non valable → ligne
  `conflict`, jamais une 2e entrée. Journal `ticket_offline_sync`.
- Limite connue : un billet acheté ou renvoyé (nouveau QR) après le dernier
  téléchargement de la liste est refusé hors ligne ; l'ancien QR d'un
  billet renvoyé reste accepté hors ligne jusqu'à l'actualisation.

### Flux 5 : Contenu éditable du site (back-office CMS)

Les textes, images et liens des pages publiques sont modifiables depuis
`admin.html` → « Contenu du site », sans toucher au HTML.

- **Le HTML reste la valeur par défaut.** Chaque texte éditorial porte un
  attribut `data-cms="page.NNN"` (images : `data-cms-img`, liens :
  `data-cms-href`), posé par `scripts/cms_tag.py`. `core/cms_registry.py`
  lit ces attributs au démarrage de l'API pour construire la liste des champs
  (page, section, texte d'origine). Les composants générés en JS (footer,
  drawer, encarts simulateur) et les coordonnées sont déclarés dans
  `GLOBAL_FIELDS`.
- **La base ne stocke que les surcharges** (`site_contents`). Supprimer une
  surcharge = revenir au texte du HTML.
- **`web/cms.js`** (inclus sur chaque page publique) appelle
  `GET /content?pages=…` et applique les surcharges en `textContent`
  (jamais `innerHTML`). API indisponible = la page garde son texte statique.
- **Pages légales** (`mentions`, `cgu`, `confidentialite`, `remboursements` ;
  liste dans `LEGAL_TITLES`, `api/cms.py`) : corps HTML versionné
  (`site_page_revisions`, append-only), nettoyé par bleach, rendu dans
  `[data-cms-page]` ; sans version publiée, le texte du fichier HTML reste
  affiché. Nouvelle page légale = `LEGAL_TITLES` + `LEGAL_PAGES`
  (`core/cms_registry.py`) + `LEGAL` / `PAGE_URLS` (`web/admin-cms.js`) +
  `PAGES` (`scripts/cms_tag.py`) + `TOPBAR_PAGES` + lien du pied de page.
- **FAQ** : `faq_items`, rendue dans `[data-cms-faq]` (FAQ statique conservée
  tant que la table est vide).
- **Droits** : textes, images, FAQ = admin + CM ; pages légales et montants
  affichés (FCFA, % du partenariat) = admin.

### Flux 6 : Emplacements (annonces, pubs partenaires) et tarifs

- **Zones fixes** déclarées dans `core/zones.py` et posées dans le HTML
  (`<div data-zone="home.after_featured">`, grille : `data-zone-infeed`).
  Accueil (4), Événements (colonne + carte dans la liste), fiche événement,
  espace fan (2), et `global.top` : bandeau d'annonce d'une ligne injecté par
  `cms.js` en haut des pages publiques d'une LISTE BLANCHE (`TOPBAR_PAGES` :
  accueil, événements, fiches, follow, partenaire, à propos, aide, légal,
  feedback, connexion, inscription, simulateur, invitations ; jamais admin,
  scanner, paiement, tableaux de bord, billet, `/i/`, `/suivi/`).
  Une ligne : texte court centré et fixe, texte long en défilement continu
  (~60 px/s, pause au survol / appui maintenu, fixe si « réduire les
  animations »). Première annonce non fermée, fermeture mémorisée 7 jours par
  version de contenu (`rev`), en-têtes fixes décalés. Non vendable. Le design
  reste maîtrisé : on n'ajoute pas de zone depuis l'admin, on la déclare dans
  le code.
- **Blocs** (`zone_blocks`) : affiche (image), bannière partenaire, annonce,
  groupe de cartes. Dates de diffusion, ordre, statistiques d'affichages et
  de clics. Mode `rotate` (un bloc au hasard), `stack` (tous) ou `infeed`
  (toutes les N cartes).
- **Zone vide = rien au public** (`hide`), sauf `static` : la section HTML
  d'origine reste (« Comment ça marche », bloc organisateur). Pas d'encart
  « emplacement disponible » côté public : les emplacements libres sont
  connus en interne (back-office → Emplacements, et aperçu
  `page.html?emplacements=1` réservé aux comptes admin/staff, encadrés orange,
  sans compteur ; `?emplacements=0` pour quitter).
- `web/cms.js` : `GET /zones?keys=…` puis rendu DOM (`textContent`,
  liens `rel="sponsored noopener"`) ; compteurs via
  `POST /zones/events` en `text/plain` (pas de preflight CORS).
- **Tarifs** : source unique `core/pricing.py` (défauts `core/config.py`,
  surcharges admin dans `site_settings["pricing"]`). Affichage :
  `GET /pricing` → `[data-price="boost.7d"]` (page Partenaires, dashboard
  orga, simulateur, checkout, admin). Facturation : `api/promotion.py` relit
  `get_pricing(db, fresh=True)` → **prix affiché = prix facturé**. La
  commission billetterie est exposée en lecture seule (elle engage les CGU).

### Flux 7 : Invitations digitales à QR code (événements privés)

- **Page publique** `invitations.html` (`/invitations`, lot 3) : même charte
  que les autres pages (Tailwind, menu partagé `btNavbar("invitations")`,
  tiroir, pied de page, barre mobile), textes `data-cms` (page « invitations »),
  tarifs lus sur `GET /invitations/catalog`, devis = lien `api.whatsapp.com/send` vers
  `invitations.contact.whatsapp` (à défaut `global.contact.whatsapp`) avec
  message prérempli ; `?ref=<CODE>` (commercial, `[A-Za-z0-9-]{1,20}`) ajouté
  en fin de message, sans cookie ni stockage. Image de partage statique
  `web/og/invitations.png`.

- **Événement privé** = `Event` avec `visibility = "private"` : jamais listé,
  ni recherchable, ni lisible par `GET /events/{id}`, ni vendable
  (`lock_event_for_booking`), ni promo / Boost / Pack FB. Propriétaire
  technique des événements accompagnés : compte orga interne **inactif**
  « GoEvent Invitations » (`INVITATION_HOUSE_PHONE`).
- **Invités hors `tickets`** (`event_guests`) : aucune interaction possible
  avec paiements, commissions, remboursements, `seats_sold`, cagnotte ou
  export d'audience. Logique métier : `core/invitations.py` (partagée avec le
  futur tableau de bord orga « autonome ») ; routes : `api/invitations.py`.
- **Pass** : jeton aléatoire 32 caractères ; QR = URL
  `goevent.africa/i/<jeton>` (rewrite Vercel → `invitation.html`, page
  autonome sans script tiers, `no-referrer`). Envoi : lien `api.whatsapp.com/send?phone=…&text=…` ouvert par
  l'équipe (un clic par invité), message modifiable par événement.
- **Catalogue** (lot 2.2, `core/invitation_catalog.py`, `api/invitation_catalog.py`) :
  formules (comportements : agents GoEvent sur place + 1 agent / N invités,
  lien de suivi, envoi par l'équipe), packs taille × formule (prix ou « sur
  devis », dates de validité), options (forfait / unité / page), codes de
  remise, réglages (plafond de remise manuelle, TVA désactivée par défaut),
  historique. Admin modifie, commercial lit. Élément vendu = archivable,
  jamais supprimable. `GET /invitations/catalog` public (lot 3), sans codes.
- **Commande** : devis et activation passent par le MÊME calcul
  (`quote()`) → affiché = facturé. Une seule remise (code OU manuelle admin
  plafonnée), sur le pack uniquement. Sur mesure et « Pack offert » (canal
  `offert`, total 0, motif) : admin. Activation par l'admin après paiement
  reçu **au nom de GoEvent SARLU** (montant reçu ≥ total, référence unique
  par canal) ; instantané figé dans `invitation_packs`. Sans pack actif :
  import possible, envoi / scan / lien de suivi bloqués.
- **Scan** : `POST /scan` reconnaît l'URL d'un pass → branche invitations
  (verrou ligne, pass groupe : l'agent choisit combien entrent, `client_uuid`
  idempotent). **Hors ligne** : le scanner télécharge la liste (empreintes
  SHA-256 des jetons, jamais les jetons), valide localement, synchronise
  ensuite (`/invitations/checkins/sync`, idempotent) ; deux téléphones hors
  ligne qui acceptent le même pass → entrée marquée en conflit.
- **Entrée manuelle (scanner)** : recherche par nom/table
  (`GET /invitations/events/{id}/search`, jamais le numéro), vérification
  4 derniers chiffres ou « identité vérifiée », motif obligatoire
  (`POST /invitations/manual-checkin`, idempotent) ; hors ligne : recherche
  sur la liste du téléphone, chiffres comparés à une empreinte PBKDF2
  (sel par invité) via WebCrypto, synchro `source=manual`.
- **Pass papier** : `event_guests.paper` (défaut si pas de numéro), exclus
  de la file WhatsApp ; `GET /admin/invitations/events/{id}/paper.pdf`
  (reportlab, A4, 8 pass/page, QR locaux).
- **Suivi client** : `goevent.africa/suivi/<jeton>` → titre, date et
  chiffres uniquement (pas de lieu, aucun nom ni numéro), jeton révocable.
  Avec séances : chiffres de la séance en cours + détail par jour (entrées,
  retours) ; par catégorie (libellés du back-office) pour la séance en cours.
- **Bilan** : `GET /admin/invitations/events/{id}/report.csv` (admin seul,
  journalisé `invitation_report_csv`) : synthèse par catégorie × séance
  (`core/invitations.breakdown`) puis invités présents HORS inscription en
  ligne (officiels importés). « ; », UTF-8 BOM, cellules neutralisées
  contre l'injection de formule. Aucun numéro de téléphone.
- **Purge J+30** : `purge_due()` (cron reconcile + bouton admin) anonymise
  noms, numéros et jetons ; seuls les chiffres restent (et ferme
  l'inscription libre).
- **Séances** (`core/sessions.py`, `PUT /admin/invitations/events/{id}/sessions`) :
  un événement sur plusieurs jours / soirées déclare ses séances (fenêtre =
  début − ouverture des portes → fin, heures de Bangui ; une soirée qui passe
  minuit reste une séance). Les places d'un pass valent à CHAQUE séance ; hors
  séance → refus avec la prochaine. Déjà entré dans la séance → `needs_reentry`
  : l'agent laisse entrer (retour, `reentry = true`, non compté) ou refuse.
  Hors ligne : la liste embarque les séances et les entrées par séance, la
  séance est celle de l'horloge du téléphone ; à la synchro, celle de l'heure
  du téléphone (à défaut, de la réception). Séance avec entrées : ni
  supprimée ni déplacée. Sans séance : une entrée au total (inchangé). La date
  de l'événement suit la 1re séance ; purge et fermeture de l'inscription
  libre suivent la fin de la dernière.
- **Page d'inscription — affiche et description publique** : table
  `invitation_pages` (à part : jamais lue par le scan / le pass / la synchro).
  Affiche envoyée par le back-office, contrôlée par Pillow (JPEG/PNG/WebP,
  taille et pixels bornés) puis ré-encodée en JPEG sans métadonnées
  (`core/invitation_media.py`) ; servie par `GET /invitations/signup/{slug}/cover.jpg`
  et `/og.jpg` (aperçu 1200×630, affiche sur fond flou), liens versionnés
  `?v=<sha>` (cache immuable). Description publique distincte de
  `events.description` (note interne, jamais publiée). Aperçu WhatsApp /
  Facebook : fonction Vercel `web/api/og-signup.js` pour les robots sur
  `/r/:slug` et les alias. Lien d'un pass (`/i/:token`) : `web/api/og-pass.js`
  lit `GET /invitations/pass/{token}/preview` (événement seulement, jamais le
  nom, le numéro ni la catégorie de l'invité ; 404 si pass ou événement
  annulé) ; image fixe par famille `web/og/invitation-famille|pro.png`. Page au gabarit du checkout, police Plus Jakarta
  Sans hébergée (`web/fonts`, OFL), aucun script tiers. Jusqu'à 3 pass par
  numéro (noms différents ; même nom + même numéro = déjà inscrit).
- **Inscription libre** : page générique `inscription.html`
  (`goevent.africa/r/<lien>`, rewrite Vercel ; alias court `/fonej`), sans
  compte, contenu lu sur `GET /invitations/signup/{slug}`.
  `POST /invitations/signup/{slug}` (nom, numéro, consentement, champ piège)
  crée un pass d'1 place (`source=signup`, catégorie de l'événement) et le
  renvoie aussitôt (+ lien WhatsApp vers son propre numéro). Inscriptions
  sérialisées par `FOR UPDATE` sur la ligne de l'événement : pack actif
  (total de la liste) et `signup_max` jamais dépassés ; numéro déjà inscrit
  → 409, jamais le pass d'autrui. Réglages : `PUT
  /admin/invitations/events/{id}/signup` (admin + commercial propriétaire ;
  ouverture = lien choisi + pack actif).
- **Design des invitations** (lot 6, `core/inv_design.py`, routes dans
  `api/invitations.py`) : l'admin ou le commercial propriétaire choisit un
  cadre et un gabarit (`GET /admin/invitations/cadres?event_type=…`,
  cadres suggérés en tête), remplit la fiche, envoie photo / logo / photos
  des intervenants, puis enregistre (`PUT …/events/{id}/design`, statut
  `pret` exigé pour la publication). Toutes les écritures passent par
  `_load_writable` (cloisonnement + refus après purge). Images : JPEG / PNG /
  WebP, 8 Mo et 30 Mpx au plus, ré-encodées (métadonnées perdues) ; palette
  extraite d'une affiche (`…/design/palette`) ; texte importé d'un
  .txt / .docx / .xlsx (`…/design/import-text`, garde anti « zip bomb »).
  Public : le pass (`GET /invitations/pass/{jeton}`) embarque le design
  `pret` ; images servies par `…/pass/{jeton}/photo|logo|media/{id}`
  (`private, immutable`, version par `sha`). Rendu 100 % côté
  `invitation.html` (un gabarit HTML par cadre, texte échappé, couleurs
  et polices filtrées, polices auto-hébergées `web/fonts/`) ; repli sur le
  pass classique si le rendu échoue. L'enveloppe animée s'ouvre une seule
  fois par pass (stockage local) et jamais en « moins d'animations ».
  Ouverture : enveloppe (familial), badge qui descend (corporate c1 c2 c3 c7
  c9), enveloppe officielle (c4 c5 et, dans tous ces cadres, les invités
  « officiels »). La catégorie de l'invité (texte libre de la liste) est
  interprétée par `core/inv_design.category_style` (source unique : couleur
  d'accréditation + officiel) ; le pass reçoit `design.cat`, le design admin
  `categories` (comptes par catégorie, sans nom).

- **Envoi des pass par l'équipe** : règle d'organisation, pas cloisonnement
  de données. Le commercial (maître de cérémonie du dossier) n'a pas le lien
  WhatsApp prêt (`wa_url` vide, `POST …/guests/{id}/sent` refusé) mais garde
  les liens des pass, le message et le PDF des pass (secours du jour J) ; il
  demande l'envoi (`POST|DELETE /admin/invitations/events/{id}/send-request`).
  La demande est **soldée** (effacée, journal `invitation_send_completed`) dès
  que la file est vide (dernier envoi, pass annulé, supprimé, passé en papier) :
  des invités ajoutés ensuite attendent une nouvelle demande.
  L'admin et le staff « envoi » (`core/permissions.can_send_invitations`,
  dépendance `sender`) envoient depuis le WhatsApp GoEvent :
  `GET /admin/invitations/sends` (file, sans chiffre business) et
  `GET /admin/invitations/sends/{id}` (pass à envoyer + pass envoyés depuis
  moins de 24 h, renvoyables : `invitation_pass_resent`). Le numéro est
  masqué à l'écran mais présent dans le lien WhatsApp (sans API d'envoi,
  WhatsApp en a besoin). Le staff « envoi » n'atteint que ces routes, et
  seulement pour un événement à envoi demandé ou où il a envoyé depuis moins
  de 24 h (sinon 404).

### Flux 7 bis : Listes d'événements (lot 5)

- **Public** `GET /events` : `page` 1-500, `limit` 1-24, recherche `q` /
  `location` en « contient » (jokers échappés, `core/event_query.like`),
  `categories` (libellés canoniques + variantes sans accent),
  `when` = today | weekend | month à l'heure de Bangui
  (`core/event_query.window`), `free_only`. `GET /categories` : événements
  publics à venir seulement, variantes fusionnées ; `GET /categories/all` :
  liste fermée.
- **Admin** `GET /admin/events` (`api/admin_events.py`) : événements publics
  seulement. Sans `page` : tableau léger (ancienne interface). Avec `page` :
  statut calculé (à venir / en cours = début + 6 h / complet / passé /
  désactivé), compteurs par statut en une requête, indicateurs (à venir,
  billets et recettes brutes 30 j, « à surveiller » = complets ou < 10 % à
  J-7), recettes par événement (prix des billets, hors frais acheteur).
  `POST /admin/events/{id}/deactivate` (motif 5-300, e-mail facultatif à
  l'organisateur) et `/reactivate` : admin seul, journalisés. Un événement
  dont l'annulation est acceptée ne se réactive pas (409).
  `POST /admin/events/{id}/reschedule` (lot B) : report et/ou changement de
  lieu (date future ≤ 2 ans, motif 5-300), e-mail aux détenteurs de billets
  payés (billet valable, remboursement possible sous 7 jours, politique
  § 2.2) et à l'organisateur, journal `event_rescheduled`. Le délai de
  retrait (48 h après l'événement) suit la nouvelle date.
- **Organisateur** (lot B) : `PUT /events/{id}` = mêmes bornes qu'à la
  création (date future ≤ 2 ans) ; refus si l'événement est retiré, annulé
  ou commencé. Dès qu'un billet est `paye`, `paye_cash` ou `en_attente_om`,
  **date, lieu et prix sont figés** (409 : report par GoEvent) ; titre,
  description, catégorie, affiche et places (≥ vendues) restent modifiables.
  Journal `event_updated`. `DELETE /events/{id}` refusé s'il y a des
  billets vendus (409 : passer par l'annulation), sinon `event_unpublished`.
- **Affiches** (lot E, `core/event_covers.py`) : image envoyée → contrôlée et
  ré-encodée en JPEG par le serveur (POST/PUT `/events`), compressée avant
  dans le navigateur (`btCompressImage`, ≤ 1600 px). Les réponses JSON ne
  contiennent jamais l'image : `cover_image_url` vaut
  `PUBLIC_API_URL/events/{id}/cover.jpg?v=<empreinte>` (route publique,
  événements publics seulement, `Cache-Control: immutable` si la version
  correspond, sinon 10 min ; 64 images décodées gardées en mémoire). Une URL
  https externe est renvoyée telle quelle. L'aperçu de partage
  (`web/api/og-event.js`) utilise désormais cette adresse.
- **Tableau de bord organisateur** (lot H1) : `GET /organizer/stats` donne
  pour chaque événement `finances` (`core/payouts.finances`, 3 requêtes
  groupées) : brut = prix des billets payés (promo déduite, hors frais
  acheteur), commission réellement retenue, part de l'organisateur, déjà
  versé, retrait en cours, disponible, motif si le retrait est impossible,
  billets payés / gratuits / en paiement ; `revenue` = ce brut (avant :
  `seats_sold × price`). `has_sales` commande l'écran « Modifier
  l'événement » (date et lieu grisés dès la 1re vente ; `PUT /events`
  tranche). Liste des catégories d'événement lue sur `/categories/all`.
- **Suspendre / reprendre les ventes** (lot H2) : `PATCH /events/{id}/sales`
  `{"paused": bool}` (organisateur propriétaire, événement en ligne et non
  commencé, 30/h, journaux `event_sales_paused` / `event_sales_resumed`) ;
  bouton dans la gestion de l'événement ; fiche : « Ventes suspendues ».
  Pas de validation des événements avant mise en ligne (décision CTO
  09/12) : la protection reste le versement 48 h après l'événement et la
  validation de chaque retrait.
- **Lot K** :
  - fin des ventes réglable (`events.sales_end_offset_min`, de 7 jours avant
    à 12 h après le début ; `core/orders.fermeture_ventes`, `sales_close_at`) ;
    formulaire de création et « Modifier l'événement » ; fiche « Ventes closes » ;
  - invitations de courtoisie (`core/comps.py`) : `GET | POST
    /organizer/events/{id}/comps`, `DELETE /organizer/comps/{id}` ; un billet
    nominatif par invité, place décomptée, plafond
    max(`COURTOISIE_MIN`, `COURTOISIE_PCT` % des places) ; « Invitation » au
    scan ; exclues des finances et de l'audience ;
  - `/promo-codes/validate` renvoie le prix exact par catégorie (`tiers`) ;
  - « Mes billets » : prix réellement payé (`cash_amount`), 0 pour gratuit et
    invitation ;
  - adresse saisie au paiement : posée en attente avec code (avant : écrite
    directement dans `users.email`, contournant le lot V).
- **Notifications organisateur** (lot J, `core/notifications.py`, tournées
  par la réconciliation) : versement effectué (retrait ou avance passé
  `paye`, 3 derniers jours), résumé des ventes de la veille (dès 8 h à Bangui,
  seulement s'il y a eu des ventes), rappel la veille d'un événement (4 h à
  40 h avant, de 8 h à 20 h à Bangui ; scanner, agents). Envois immédiats :
  retrait refusé (`POST /admin/payouts/{id}/reject`, motif, statut `annule`),
  annulation acceptée, alerte équipe à chaque demande de retrait ou d'avance.
  Adresse confirmée seulement (lot V) ; bandeau « Ajoutez votre adresse
  e-mail » pour l'organisateur qui n'en a pas.
- **Scanner de l'organisateur** (lot I, `core/scan_events.py`) :
  `scanner.html` accepte agents ET organisateurs. Entrées : « Ouvrir le
  scanner » dans la gestion d'un événement et bandeau « Jour J » de l'accueil
  (événement dans les 24 h ou en cours) → `scanner.html?event=ID`.
  `GET /agent/current-event[?event_id=]` : agent → son événement, sans choix ;
  organisateur → l'événement demandé (un des siens, 404 sinon), sinon le
  premier « contrôlable » (non annulé, pas un exemple, jusqu'à 12 h après le
  début, du plus proche au plus lointain), plus `events` pour le sélecteur.
  Avant : son dernier événement CRÉÉ (liste hors ligne fausse le soir d'un
  événement créé avant un autre). `/scan` reçoit `event_id` : billet d'un
  autre événement du même organisateur → 409, jamais brûlé (journal
  `scan_wrong_event`). « Quitter » d'un organisateur = retour au tableau de
  bord (pour un agent : suppression du compte, inchangé).
- **Réaffectation d'un agent** (lot I) : `PATCH /organizer/agents/{id}`
  `{event_id}` (30/h, journal `agent_reassigned`) ; même compte, même PIN ;
  droits de scan basculés aussitôt ; bouton « événement » dans Équipe.
- **Nouveau PIN d'un agent** : `POST /organizer/agents/{id}/reset-pin`
  `{pin_code}` (20/h, journal `agent_pin_reset`) ; PIN de 6 chiffres non
  trivial et différent de l'actuel ; compte débloqué, sessions de l'agent
  fermées (`revoke_all`). Agent d'invitations GoEvent → 409. `GET
  /organizer/agents` renvoie `locked` (badge « Bloqué » dans Équipe).
  `/organizer/create-agent` refuse aussi un événement terminé, annulé ou exemple.
- **Avance sur recettes** (lot L, `core/advances.py`, docs/04) :
  `POST /organizer/advance-request` ; ouverte organisateur par organisateur
  par l'admin (`/admin/organizers/{id}/advance`, bouton « Avance… » dans
  Utilisateurs) ; validée dans la file des retraits (badge « Avance ») ;
  bloc « Avance sur recettes » dans la gestion de l'événement (montant et
  motif de refus donnés par `/organizer/stats`, champ `advance`).
- **Organisateur désactivé** (`core/event_query.organisateur_actif`) : ses
  événements ne sont plus listés (`/events`, `/categories`, `/related`,
  `/events/by-slug`), ni vendus (`lock_event_for_booking`) ;
  `GET /events/{id}` reste lisible avec `is_active = false` (fiche :
  « Billetterie fermée »). `GET /organizers` et `/card` l'excluent.
- **Pages** (lot 5) : `event.html` (liste à vignette sur téléphone, grille sur
  ordinateur, « À la une » via `/events?boosted_only=true`, liste en
  `boost_first=false`, pub latérale à gauche ≥ 1280 px si un bloc est en
  ligne) ; `event_detail.html` (barre « Réserver » + panneau sur téléphone,
  agenda .ics, itinéraire, `GET /organizers/{id}/card` + Suivre,
  `GET /events/{id}/related` : même organisateur → boost → même catégorie →
  plus proches). Dates : l'API envoie `event_date` avec « +00:00 »
  (`utils/serializers.utc_iso`), affichage à l'heure de Bangui.

### Flux 8 : Équipe commerciale — devis numérotés, portefeuilles, commissions (lot 4.5)

- **Comptes** (`api/staff.py`, `core/sales.py`) : l'admin crée l'employé sans
  saisir de PIN ; le serveur génère un PIN provisoire (`secrets`), pose
  `must_change_pin` et, pour un commercial, un code de référence
  `COM-PRENOM` (modifiable tant qu'aucun devis / dossier / pack / commission
  ne le porte). Fiche de bienvenue PDF (`core/sales_docs.welcome_pdf`) ou
  texte WhatsApp, à partir du PIN affiché une seule fois (le serveur vérifie
  le PIN contre le hash avant de produire la fiche). Tant que
  `must_change_pin` est vrai, toutes les dépendances du back-office
  répondent 403 `PIN_CHANGE_REQUIRED` ; `admin.html` impose le
  changement (PIN trivial refusé).
- **Portefeuille** : `owner_id` sur `invitation_quotes` et
  `private_event_settings` (NULL = maison / admin). Un commercial ne voit que
  ses devis, ses événements et ses ventes (404 sinon, scanner compris) ;
  `core.permissions.sees_all_sales` (admin) voit tout et peut réaffecter
  (`/owner`, transfert de portefeuille dans Équipe).
- **Devis** (`api/quotes.py`, `core/quotes.py`) : numéro `DEV-AAAA-NNNN`
  sans trou, attribué dans la même transaction que l'insertion
  (`invitation_quote_counters`, `INSERT … ON CONFLICT DO UPDATE … RETURNING`,
  année Africa/Bangui). Prix calculé par `core/invitation_catalog.price()`
  et figé dans `snapshot` ; validité 15 j. Sur mesure / remise manuelle
  préparés par un commercial → `needs_admin` (validation admin avant envoi).
  Statuts `brouillon → envoye → accepte → converti` (+ `refuse`, `expire`
  calculé). PDF (`/pdf`), texte WhatsApp (`/whatsapp`), duplication
  (nouveau numéro, prix du jour).
- **Conflits** (`core/quotes.find_conflicts`) : même téléphone client chez
  un autre commercial avec un devis protégé (validité + 30 j) ou un
  événement à venir → bloquant (409 générique pour le commercial ; l'admin
  passe avec un motif, journalisé). Nom / entreprise proche à ± 30 j de la
  date → alerte admin seulement (`possible_duplicate_of`).
- **Conversion** (admin) : crée l'événement privé (propriétaire = celui du
  devis), puis l'activation rejoue l'instantané du devis
  (`core/invitation_catalog.replay`) → montant facturé = montant du devis
  même si le catalogue a changé ; seul le plafond d'utilisations du code de
  remise est revérifié sous verrou. Le client paie GoEvent SARLU, jamais le
  commercial.
- **Commissions** (`commissions`, `source_type = 'invitation_pack'`) : à
  l'activation d'un pack payé vendu par un commercial, ligne `pending`
  (base = prix du pack après remise, hors options, HT si TVA ; taux du
  commercial figé). Dues pour les événements du mois M ; clôture admin →
  `approved` (`period`), versement au plus tard le 5 de M+1 → `paid`
  (`paid_ref`). Pack annulé → `cancelled` (avertissement si déjà versée).
- **Purge prospects** : devis non convertis anonymisés 12 mois après leur
  fin de validité (`purge_due`, cron reconcile, `quotes_anonymized`).

## Principes transverses

Cinq principes guident l'évolution du code et doivent être respectés par
tout contributeur.

### Principe 1 : Source unique de vérité pour les opérations financières

Toute notification de paiement reçue d'un tiers (NGSER) est considérée
comme non fiable. Le statut réel d'une transaction est obtenu par appel
sortant authentifié vers NGSER (`check_payment_status`). Le payload du
webhook entrant ne sert qu'à déclencher la vérification, pas à statuer.

Cette règle est appliquée par `core/payment_processing.process_ngser_response`
qui est l'unique fonction autorisée à modifier le statut d'un ticket, d'un
boost ou d'un retrait suite à un événement de paiement. Elle est invoquée
à la fois par le webhook (`api/payments.py`) et par le cron de
réconciliation (`core/reconcile.py`).

### Principe 2 : Verrous pessimistes pour les ressources comptées

Toute mutation du compteur `seats_sold` d'un événement passe par
`utils.locks.lock_event_for_booking` ou `lock_event_for_release`, qui
acquièrent un verrou `SELECT ... FOR UPDATE` PostgreSQL. Aucun
incrément direct (`event.seats_sold += 1`) n'est autorisé en dehors de
ces fonctions. Le même principe s'applique aux compteurs d'usage des
codes promo via `utils.promo.lock_promo_for_use`.

Cette règle élimine les conditions de course entre acheteurs simultanés
sur les derniers billets disponibles ou les dernières utilisations d'un
code promo.

### Principe 3 : RBAC centralisé

Aucune vérification de rôle inline (`if user.role == "admin"`) n'est
autorisée dans les routes. Toute restriction d'accès passe par les
dépendances FastAPI définies dans `core/permissions.py`. Le matrice des
capacités par fonction staff (commercial, community manager, designer, envoi)
est définie dans `api/staff.py::_capabilities_for` et constitue la
référence unique des permissions internes. Le cloisonnement par
portefeuille commercial (lot 4.5) s'ajoute au rôle : voir
05-CONVENTIONS.md, « Propriété des ressources ».

### Principe 4 : Journalisation des actions sensibles

Toute action ayant un impact sur l'argent, l'identité, ou la modération
doit appeler `core.security.log_security_event` qui persiste l'action
dans une table dédiée. Cette journalisation est consultable par les
administrateurs via `GET /admin/security-logs` et alimente les audits
internes.

### Principe 5 : Erreurs HTTP sémantiques

Les codes d'erreur HTTP utilisés portent du sens et ne sont pas
interchangeables. Une ressource épuisée (places, code promo) retourne
`409 Conflict` avec un message explicite. Un accès non autorisé retourne
`403 Forbidden`. Une ressource introuvable retourne `404 Not Found`. Une
validation Pydantic en échec retourne `422 Unprocessable Entity` (géré
automatiquement par FastAPI). Le client (`bt-api.js`) propage ces codes
et messages dans son système de toasts.

## Cycle de vie d'une requête

Pour comprendre comment une requête HTTP traverse le système, prenons
l'exemple de `POST /payment/initiate-ngser`.

1. Le client envoie la requête avec un JWT dans l'en-tête Authorization
   et un body JSON correspondant au schéma `schemas.payment.PaymentConfirm`.
2. Le middleware `SecurityHeadersMiddleware` enrichit la réponse avec les
   en-têtes de sécurité (cette étape est passive sur les requêtes entrantes).
3. SlowAPI vérifie le rate limit applicable sur cette route.
4. FastAPI valide le body contre `PaymentConfirm`, retournant 422 si la
   validation échoue.
5. La dépendance `get_current_user` (de `core/security.py`) décode le JWT,
   charge l'utilisateur depuis la base, vérifie sa session (`sid`,
   `core/auth_sessions.check_access`), retourne 401 si invalide.
6. La fonction de route s'exécute : verrouille l'événement, vérifie les
   places disponibles, applique le code promo éventuel, crée le ticket et
   le payment record, incrémente `seats_sold`, commit. Puis appelle NGSER
   en sortie pour obtenir l'URL de paiement.
7. La réponse JSON est sérialisée et renvoyée au client.

Si une exception non gérée survient à toute étape, Sentry la capture
automatiquement (via `FastApiIntegration`), avec filtrage des données
sensibles (payload des routes `/auth/*` masqué, en-têtes Authorization
et Cookie retirés).

## Conventions d'imports

Le sens des dépendances est strictement descendant :

```
api/  →  core/  →  models/, schemas/, utils/
   ↘     ↘
    schemas/    models/
```

`core/` n'importe jamais depuis `api/`. `models/` n'importe jamais depuis
`schemas/` ni `core/`. Cette discipline garantit l'absence de cycles
d'imports et permet de tester les couches basses indépendamment.

## Ce qui est délibérément absent

Pour calibrer les attentes d'un lecteur extérieur, voici les éléments
courants dans une stack web moderne qui ne font pas (encore) partie de
GoEvent, par choix conscient :

- **Pas de cache Redis ou Memcached.** PostgreSQL Neon répond à la demande,
  le volume actuel ne le justifie pas. À reconsidérer au-delà de quelques
  centaines de requêtes par seconde.
- **Pas de queue de tâches (Celery, RQ).** Les e-mails partent en
  `BackgroundTasks` ; un envoi en échec est gardé dans `email_outbox` et
  relancé par la réconciliation (5 min, 15 min, 1 h, 3 h ; abandon après
  5 tentatives ou 24 h ; codes de sécurité jamais relancés), lot E.
- **Pas de tests automatisés exhaustifs.** Quelques tests pytest critiques
  sur les flux paiement sont identifiés comme priorité immédiate
  post-lancement. La discipline actuelle repose sur la revue manuelle et la
  recette end-to-end.
- **Pas de CI/CD avancée.** Le déploiement repose sur l'auto-deploy Render
  au push sur la branche principale. Pas de pipeline de validation avant
  merge — la discipline de commit propre est assumée.

Ces absences sont des choix de stade, pas des oublis. Elles seront
rectifiées au fur et à mesure que la maturité opérationnelle et le volume
de l'équipe le justifieront.
