# Modèle de données

Ce document décrit le schéma PostgreSQL de GoEvent, les relations entre
tables, et les invariants que le système maintient à tout prix. Un
invariant est une règle que le code garantit implicitement par ses
mécanismes (verrous, séquence d'opérations, contraintes de base). Le
violer par méconnaissance conduit à des incohérences difficiles à
détecter et à corriger.

## Organisation des modèles

Les modèles SQLAlchemy vivent dans `models/`, un fichier par domaine
métier. La table `users` centralise l'identité de tous les rôles (fan,
organizer, staff, agent, admin) — il n'y a pas de tables séparées par
rôle, la distinction se fait via la colonne `role`.

Le mécanisme de migration idempotent (voir `02-ARCHITECTURE.md`) permet
d'ajouter des colonnes à des tables existantes sans intervention manuelle
sur la base : les instructions `ALTER TABLE ... IF NOT EXISTS` sont
définies dans `core/migrations.py` et exécutées au démarrage du backend.

## Vue d'ensemble des tables

| Table | Fichier modèle | Rôle |
|---|---|---|
| `users` | `user.py` | Identité unique de tous les rôles |
| `security_logs` | `user.py` | Journalisation des actions sensibles |
| `password_resets` | `user.py` | Codes temporaires de réinitialisation PIN |
| `auth_sessions` | `auth_session.py` | Sessions de connexion (une par appareil), claim `sid` des jetons d'accès |
| `auth_refresh_tokens` | `auth_session.py` | Jetons de renouvellement (sha256 uniquement), rotation |
| `auth_revocations` | `auth_session.py` | Date avant laquelle tout ancien JWT sans session est refusé |
| `events` | `event.py` | Événements publiés par les organisateurs |
| `tickets` | `ticket.py` | Billets réservés ou payés |
| `payments` | `payment.py` | Traces des paiements NGSER (audit) |
| `payout_requests` | `payment.py` | Demandes de retrait organisateur (solde et avance) |
| `advance_agreements` | `advance.py` | Avance sur recettes ouverte à un organisateur (lot L) |
| `email_verifications` | `email_verification.py` | Codes de confirmation d'adresse e-mail (lot V) |
| `notifications_sent` | `notification_sent.py` | Notifications organisateur déjà envoyées (lot J) |
| `job_leases` | `payment.py` | Bail des tâches planifiées (réconciliation) |
| `refund_requests` | `refund.py` | Demandes de remboursement fan |
| `promo_codes` | `promo.py` | Codes promotionnels créés par les organisateurs |
| `promo_usages` | `promo.py` | Traces d'utilisation des codes promo |
| `commissions` | `commission.py` | Commissions des commerciaux (packs invitations, lot 4.5) |
| `invitation_quotes` | `invitation_quote.py` | Devis numérotés des commerciaux (lot 4.5) |
| `invitation_quote_counters` | `invitation_quote.py` | Compteur annuel des numéros de devis |
| `inv_modele_cadres` | `invitation.py` | Cadres de design des invitations (b1–b10 familial, c1–c10 corporate, lot 6) |
| `inv_modeles` | `invitation.py` | Gabarits = skin (couleurs, polices) d'un cadre (lot 6) |
| `invitation_design` | `invitation.py` | Design d'une invitation : gabarit choisi, fiche, photo, logo (lot 6) |
| `inv_design_media` | `invitation.py` | Photos des intervenants d'un design corporate (lot 6) |
| `boost_orders` | `promotion.py` | Boosts d'événements achetés par les organisateurs |
| `fb_ad_packages` | `promotion.py` | Packs Facebook Ads gérés pour les organisateurs |
| `homepage_content` | `cms.py` | Slides publicitaires et éditoriaux de la page d'accueil |
| `ad_contracts` | `cms.py` | Contrats publicitaires annonceurs |
| `fundraising_campaigns` | `cms.py` | Campagnes de collecte (réservé futur) |
| `favorites` | `social.py` | Événements mis en favori par les fans |
| `followers` | `social.py` | Fans suivant un organisateur |
| `feedbacks` | `social.py` | Retours utilisateurs libres |
| `partner_requests` | `partner.py` | Formulaires de contact partenaires |
| `cancellation_requests` | `partner.py` | Demandes d'annulation d'événement (`en_attente` → `traite` ou `rejete` ; `admin_note` = motif du refus, `decided_at`, `decided_by`, lot H1) |
| `audience_export_logs` | `audience_log.py` | Traçabilité légale des exports CSV audience |
| `premium_interests` | `premium_interest.py` | Manifestations d'intérêt pour l'offre premium |

## Tables centrales

Les six tables suivantes concentrent la logique métier critique de la
plateforme. Elles sont documentées ici en détail — les autres tables
sont autoportantes et se lisent directement dans les fichiers modèles.

### `users`

Identité unique de tous les rôles. Le numéro de téléphone est
l'identifiant de connexion primaire.

Colonnes essentielles :

- `phone_number` (unique, indexé) : identifiant de connexion, format
  `+236XXXXXXXX` pour la RCA.
- `email` (nullable, index unique en `LOWER()`) : optionnel, utilisé
  pour la récupération de PIN. L'index unique sur la version en
  minuscules interdit les inscriptions avec la même adresse en casses
  différentes.
- `pin_hash` : code PIN à 4 chiffres haché via bcrypt.
- `role` : `"fan"`, `"organizer"`, `"agent"`, `"admin"`, ou une valeur
  correspondant à une fonction staff.
- `staff_function` : `"commercial"`, `"cm"`, `"designer"`, `"envoi"` (envoie les
  pass d'invitation depuis le WhatsApp GoEvent, rien d'autre) — définit les
  capacités pour les comptes staff internes (voir
  `api/staff.py::_capabilities_for`).
- `email` : adresse **confirmée** (lot V) ou antérieure au lot V (conservée
  telle quelle, décision CTO 10/12) ; seule adresse du « PIN oublié » et des
  alertes ; index unique `LOWER(email)`.
- `pending_email` (lot V) : nouvelle adresse en attente de son code ; ne
  réserve rien (pas d'index unique) ; les billets y partent si `email` est vide.
- `email_verified_at` (lot V) : date de confirmation (nul pour les adresses
  antérieures au lot V).
- `orange_money` : numéro de réception des retraits pour les
  organisateurs, distinct du `phone_number` de connexion.
- `agent_event_id` : pour les comptes agent, événement auquel ils sont
  rattachés (accès scanner limité à cet event). Posé par l'organisateur
  propriétaire à la création, modifiable ensuite (`PATCH /organizer/agents/{id}`,
  lot I) vers un autre de ses événements à venir ; jamais vers un événement
  privé (agents d'invitations posés par GoEvent), annulé, exemple ou terminé
  depuis plus de 12 h (`core/scan_events.refus_cible_agent`).
- `sales_code` (lot 4.5) : code de référence d'un commercial (`COM-PRENOM`),
  unique sans casse (`uq_users_sales_code`), figé dès qu'il est porté par un
  devis, un dossier, un pack ou une commission.
- `must_change_pin` (lot 4.5) : PIN provisoire généré par le serveur ; tant
  qu'il est vrai, le back-office répond 403 `PIN_CHANGE_REQUIRED`.
- `failed_login_attempts` et `locked_until` : verrouillage temporaire
  après 5 tentatives échouées.
- `two_factor_secret` et `is_2fa_enabled` : colonnes historiques d'une
  fonctionnalité 2FA retirée. Non utilisées. Suppression prévue.

⚠️ **Invariant** : le trio `role` + `staff_function` + `is_active`
détermine à lui seul l'accès aux routes du back-office. Toute
vérification de permission passe par `core/permissions.py`, jamais par
un test inline `if user.role == "admin"`.

### `events`

Événements publiés par les organisateurs.

Colonnes essentielles :

- `title`, `description`, `location`, `category`, `event_date` :
  attributs éditoriaux. `category` : liste fermée
  (`core/event_categories.CATEGORIES`, lot 5) ; les variantes sans accent
  sont ramenées au libellé canonique, « Privé » est réservée aux
  événements privés.
- `price` : prix de base d'un billet standard, en FCFA. Zéro pour un
  événement gratuit.
- `total_seats` : capacité totale.
- `seats_sold` : compteur des places réservées **ou** payées. Voir
  l'invariant critique ci-dessous.
- `ticket_tiers` : colonne JSONB contenant la liste des catégories de
  billets. Format unique (lot F, `schemas/event.py` + `core/tiers.py`) :
  `[{"name": "Standard", "price": 5000, "seats": 100}, {"name": "Table",
  "price": 60000, "seats": 10, "per_ticket": 6}]`. `seats` = billets de la
  catégorie, appliqué à l'achat sous verrou (`assert_places_categorie` :
  billets `en_attente_om`, `paye`, `paye_cash`, `reservation_cash` de la
  catégorie) ; `per_ticket` = personnes par billet (un QR, N entrées).
  Noms uniques, clés en liste blanche ; si toutes les catégories ont `seats`,
  `total_seats` = leur somme et `price` = la moins chère. Ancien format
  (`quantity`, `sold`) lu sans erreur. Événement à catégories : catégorie
  obligatoire à l'achat. Vide : catégorie unique au prix `event.price`.
- `is_active` : contrôle la visibilité publique. Un événement inactif
  n'apparaît plus dans les listes mais ses billets restent valables.
- `deactivated_reason`, `deactivated_at`, `deactivated_by` (lot 5) :
  motif de la désactivation (équipe : obligatoire, journalisé
  `event_deactivated` ; organisateur : « Retiré par l'organisateur »),
  remis à NULL à la réactivation.
- `is_demo` (lot C, 09/12/2026) : événement d'exemple (vitrine avant les
  vrais événements). Jamais vendu ni réservé (`lock_event_for_booking` →
  409), ni code promo, ni boost ; badge « Exemple » sur les cartes et la
  fiche ; trié après les vrais événements ; masqué des listes dès
  `EXEMPLES_MASQUES_A` (défaut 6, variable Render) vrais événements publics
  à venir (`core/event_query.exemples_masques`, cache 60 s). Jamais posé par
  l'API : script `scripts/2026-12-09_lot_c_exemples.sql`.
- `sales_end_offset_min` (lot K) : fin des ventes en minutes par rapport au
  début (NULL ou 0 = à l'heure de début ; de -10080, 7 jours avant, à +720,
  12 h après). `core/orders.fermeture_ventes` ; exposé `sales_close_at`.
- `sales_paused` (lot H2) : ventes suspendues par l'organisateur
  (`PATCH /events/{id}/sales`). Événement toujours visible et listé,
  billets vendus valables, paiements déjà en cours menés à terme ; aucune
  nouvelle vente (`lock_event_for_booking` → 409). Ventes déjà closes après
  le début : refus.
- `cover_image_url` : URL https externe, ou image envoyée par l'organisateur
  stockée en data URL **JPEG ré-encodé** (lot E : `core/event_covers.normaliser`
  → Pillow, JPEG/PNG/WebP, 4 Mo et 30 Mpx max, plus grand côté 1600 px,
  métadonnées retirées). Jamais renvoyée telle quelle par l'API : les
  réponses portent `…/events/{id}/cover.jpg?v=<empreinte>` (immuable, cache
  navigateur et Cloudflare). Migration vers un stockage objet (R2) quand le
  volume le justifiera.

⚠️ **Invariant critique** : `seats_sold` représente les places
**réservées OU payées**. Le compteur est incrémenté dès l'intention
d'achat (initiation NGSER, réservation cash, réservation gratuite) et
n'est décrémenté qu'en cas d'échec explicite (webhook négatif, cron de
purge des réservations expirées). Il n'existe pas de distinction en
base entre places « bloquées temporairement » et places « effectivement
vendues » — la sémantique est unifiée pour éliminer les incohérences.

Les places restantes sont toujours calculées par `total_seats - seats_sold`,
sans distinction du statut des tickets sous-jacents.

⚠️ **Invariant critique** : toute mutation de `seats_sold` passe
**obligatoirement** par `utils.locks.lock_event_for_booking` (verrouille
et vérifie la disponibilité avant l'incrément) ou
`utils.locks.lock_event_for_release` (verrouille avant la
décrémentation). Aucun `event.seats_sold += 1` direct n'est autorisé
dans le code, sans exception.

### `tickets`

Billets réservés ou payés par les fans.

Colonnes essentielles :

- `qr_hash` (unique) : UUID généré à la création, sert de contenu du QR
  code scanné à l'entrée. Peut être régénéré par l'acheteur (« Nouveau
  lien ») tant que le billet n'est pas scanné.
- `payment_ref` : order_id NGSER, **partagé par les N billets d'une même
  commande** (lot 5.5) ; `FREE-…` pour les billets gratuits.
- `tier_name` (tarif acheté), `holder_label` (« Pour : … », facultatif,
  jamais contrôlé), `shared_at` (envoyé depuis « Mes billets ») — lot 5.5.
- `payment_status` : voir cycle de vie ci-dessous.
- `payment_ref` : référence de la transaction (`EVT-...` pour un paiement
  NGSER, `FREE-XXXXXXXX` pour un événement gratuit, vide pour du cash).
- `payment_method` : `"om"` (Orange Money), `"cash"`, `"gratuit"`,
  `"courtoisie"` (lot K : invitation émise par l'organisateur, qui en est
  propriétaire ; `holder_label` = nom de l'invité ; ni paiement, ni commission,
  ni remboursement ; `core/orders.SANS_PAIEMENT`).
- `is_used` et `used_at` : marqués lors du scan à l'entrée.
- `reservation_expires_at` : **legacy** (flux cash supprimé oct. 2026, plus écrit). Pour les réservations cash, deadline de
  confirmation par l'organisateur avant purge automatique.
- `cash_collected_by`, `cash_collected_at`, `cash_amount` : traçabilité
  du paiement cash à l'entrée par un agent ou l'organisateur. **Legacy** :
  plus alimentés depuis la suppression du flux cash (oct. 2026) ;
  `reservation_cash` → `annule_cash_supprime` via `scripts/`.

**Cycle de vie de `payment_status`** :

```
                    ┌─────────────────┐
                    │   Achat NGSER   │
                    └────────┬────────┘
                             │
                    ┌────────▼────────┐         ┌──────────────┐
                    │ en_attente_om   │────────▶│  paye        │
                    └────────┬────────┘  succès └──────────────┘
                             │
                             │ échec
                             ▼
                    ┌────────────────────────┐
                    │ echec_paiement         │
                    │ expire_abandonne       │
                    │ expire_sans_preuve (7j)│
                    └───────────┬────────────┘
                                │ succès NGSER tardif
                                ▼
                    paye (place encore libre, événement à venir)
                    ou annule_rembourse_en_attente (remboursement intégral)

  Annulation d'événement acceptée (docs/04 § Flux 6) :
    paye (Orange Money) ──▶ annule_rembourse_en_attente (prix du billet payé)
    paye (gratuit)      ──▶ annule (rien à rembourser)
    en_attente_om payé ensuite ──▶ annule_rembourse_en_attente (intégral)

                    ┌─────────────────┐
                    │ Réservation cash│
                    └────────┬────────┘
                             │
                    ┌────────▼─────────┐        ┌──────────────┐
                    │ reservation_cash │───────▶│  paye_cash   │
                    └────────┬─────────┘confirm └──────────────┘
                             │
                             │ expire (>24h)
                             ▼
                    ┌──────────────────┐
                    │  expire_cash     │
                    └──────────────────┘

                    ┌─────────────────┐
                    │  Événement      │
                    │  gratuit        │
                    └────────┬────────┘
                             │
                    ┌────────▼────────┐
                    │      paye       │  (méthode="gratuit", ref="FREE-...")
                    └─────────────────┘
```

⚠️ **Invariant** : seuls les tickets en statut `paye` ou `paye_cash`
sont valables pour l'entrée à un événement. Le scanner à l'entrée
vérifie ce statut avant marquage `is_used = True`.

### `payments`

Table d'audit des transactions NGSER. Un enregistrement est créé à
chaque initiation de paiement, distinct du ticket qu'il finance. Sert
principalement à la réconciliation comptable et à la répartition des
montants (frais plateforme, part organisateur).

Colonnes essentielles :

- `transaction_id` : order_id NGSER (`EVT...`), lien avec la
  notification webhook.
- `amount` : montant total payé par le fan (prix de base + 4% frais
  acheteur).
- `base_price`, `platform_fee`, `organizer_amount` : décomposition des
  11% de commission (voir `01-OVERVIEW.md`).
- `status` : `pending`, `completed`, `failed`.

### `payout_requests`

Demandes de retrait des organisateurs vers leur compte Orange Money.

Colonnes essentielles :

- `event_id`, `organizer_id`, `amount` : contexte du retrait. `amount` est
  calculé par le serveur (tout le disponible, `core/payouts.py`), jamais lu
  du navigateur ; toujours un nombre fini.
- `phone_number` : numéro Orange Money figé à la demande (29/11/2026) ; le
  virement part vers lui. Nul sur les demandes plus anciennes (profil).
- `kind` (lot L) : `solde` (retrait 48 h après l'événement, défaut) ou
  `avance` (avance sur recettes avant l'événement, `core/advances.py`).
  Une avance consomme la cagnotte comme un retrait : le solde en est réduit.
- `status` : `en_attente` (créé par l'orga, à valider par admin),
  `en_cours` (validation admin faite, session NGSER B2C initiée),
  `paye` (webhook NGSER confirmé), retour à `en_attente` en cas
  d'échec pour permettre la relance.
- `payment_ref` : order_id NGSER (`WD{id}-{uuid}`) persisté au moment
  du déclenchement admin. Nécessaire au cron de réconciliation pour
  interroger NGSER en cas de perte du webhook.

⚠️ **Invariant** : `status = "en_cours"` implique `payment_ref` non-nul.
Les deux transitions sont commit dans la même transaction, garantissant
que le cron peut toujours retrouver l'order_id d'un retrait en cours.

### `job_leases`

Bail d'exécution des tâches planifiées (`name` clé primaire,
`locked_until`). `reconcile` : un seul passage de la réconciliation à la
fois, quel que soit le déclencheur ou l'instance ; le bail expire seul
(10 min) si l'instance meurt.

### `promo_codes` et `promo_usages`

Codes promotionnels créés par les organisateurs et traces
d'utilisation.

`promo_codes` colonnes essentielles :

- `code` : chaîne alphanumérique jusqu'à 20 caractères. Un même code
  peut exister pour plusieurs organisateurs (pas de contrainte
  d'unicité globale) mais est unique par organisateur.
- `event_id` : nullable. Si nul, le code s'applique à tous les événements
  de l'organisateur. Sinon, restreint à un événement précis.
- `tier_name` : nullable. Si renseigné, le code ne s'applique qu'à une
  catégorie de billet précise de l'événement.
- `discount_type` : `"percent"` ou `"fixed"`.
- `discount_value` : valeur numérique interprétée selon `discount_type`.
- `max_uses_global` : plafond total d'utilisations, nullable pour
  illimité.
- `max_uses_per_user` : plafond par utilisateur, défaut 1.
- `used_count` : compteur d'utilisations effectives.
- `starts_at`, `ends_at` : fenêtre de validité, nullable pour permanent.
- `is_active` : désactivation manuelle par l'orga.

`promo_usages` colonnes essentielles :

- `promo_id`, `user_id`, `ticket_id` : liaison.
- `discount_fcfa` : montant effectif de la réduction appliquée.
- `status` : `"reserved"` (intention pendant l'attente de paiement
  NGSER), `"confirmed"` (paiement validé, décrémente définitivement),
  `"released"` (paiement échoué, place libérée sans consommer).
- Contrainte unique `(promo_id, ticket_id)` : un même code ne peut être
  utilisé qu'une fois par ticket.

⚠️ **Invariant** : toute intention d'utilisation d'un code promo passe
par `utils.promo.lock_promo_for_use` qui verrouille pessimistiquement la
ligne `promo_codes` correspondante, vérifie les quotas et crée le
`PromoUsage` en statut `"reserved"`. Les fonctions
`confirm_promo_usage` et `release_promo_usage` gèrent respectivement
la transition finale succès ou échec.

⚠️ **Invariant** : un `PromoUsage` en statut `"reserved"` qui reste
figé plus de 24h est un signal d'anomalie — soit un webhook perdu, soit
un cron qui n'a pas tourné. À surveiller en production.

## Tables secondaires notables

Les tables suivantes ne portent pas d'invariants critiques mais méritent
une note.

### `boost_orders` et `fb_ad_packages`

Achats de régie publicitaire par les organisateurs. Mêmes flux de
paiement que les tickets, avec préfixes d'order_id distincts (`BST-`
pour les boosts, `FBP-` pour les packs Facebook). Le statut suit un
cycle proche de celui des tickets : `en_attente_om` → `actif` (boost)
ou `en_attente_lancement` (pack FB).

### `founder_offers` (offre fondateurs, lot D)

Une ligne par organisateur fondateur (`organizer_id` unique) : l'événement
qui porte la commission organisateur à 0 % (`event_id` unique),
`granted_by`, `granted_at`, `note`. Posée et retirée par l'admin seulement
(`POST | DELETE /admin/events/{id}/founder`, journaux
`founder_offer_granted` / `founder_offer_removed`). Règles : au plus
`FONDATEURS_MAX` lignes (défaut 5, variable Render) ; refus si un AUTRE
événement de l'organisateur a des billets payés (premier événement
payant) ; déplacement vers un autre événement seulement si l'ancien n'a
rien vendu ou a été annulé. Le taux est figé dans chaque paiement :
retirer l'offre ne change pas les ventes faites.

### `advance_agreements` (avance sur recettes, lot L)

Une ligne par organisateur (`organizer_id` unique) : `rate_pct`, `cap_fcfa`,
`note` (référence de l'engagement signé, obligatoire), `granted_by`,
`granted_at`. Posée, réglée et retirée par l'admin seulement
(`GET | PUT | DELETE /admin/organizers/{id}/advance`, journaux
`advance_agreement_set` / `advance_agreement_removed`). Bornes :
`AVANCE_TAUX_MAX` (50 %) et `AVANCE_PLAFOND_MAX` (1 000 000 FCFA) ;
valeurs proposées `AVANCE_TAUX_DEFAUT` (30 %) et `AVANCE_PLAFOND_DEFAUT`
(250 000 FCFA). Table neuve : `create_all` au démarrage.

### `notifications_sent` (lot J)

Une ligne par notification automatique, clé unique (`kind`, `ref`) réservée
AVANT l'envoi : `versement` (ref = id du retrait), `resume` (organisateur:date),
`resume_jour` (date : passage du matin terminé), `veille` (id de l'événement).
`user_id`, `created_at`. Purgée après 120 jours. Table neuve : `create_all`.

### `email_verifications` (lot V)

Un code actif par compte (`user_id`, cascade) : `email` visée, `code_hash`
(HMAC-SHA256 avec `SECRET_KEY`, jamais le code), `attempts` (5 au plus),
`expires_at` (30 min). Supprimé à la confirmation ou à l'annulation.

### `email_outbox` (journal des e-mails, lot E)

Une ligne par e-mail envoyé par le serveur : `kind` (billet, code,
annulation, report, desactivation, alerte_retrait, alerte_annulation_admin,
refus_annulation), `recipient`, `subject`, `status` (`sent` | `failed` |
`abandoned`), `attempts`, `last_error`, `next_try_at`, `created_at`,
`sent_at`. `raw` (message complet, QR compris) n'existe que tant qu'un
envoi en échec reste à relancer, puis est effacé. Lignes supprimées après
`EMAIL_JOURNAL_JOURS` (90 j). Table neuve : `create_all`.

### `ticket_scans` (entrées billetterie, lot G)

Une ligne par entrée validée ou en conflit : `ticket_id`, `event_id`,
`client_uuid` (unique : idempotence du scan renvoyé et de la synchro hors
ligne), `scanned_at` (heure du téléphone hors ligne), `synced_at`,
`by_user_id`, `device_id`, `source` (`online` | `offline`), `conflict`,
`reason`. `tickets.is_used` / `used_at` restent la vérité de l'entrée ;
cette table est le journal (et la trace des conflits entre téléphones).

### `commissions`

Commissions dues à l'équipe interne. Alimentée depuis le lot 4.5 par
l'activation des packs invitations (`source_type = 'invitation_pack'`,
`source_id` = id du pack ; **unique (`source_type`, `source_id`)**).
`base_amount_fcfa` et `amount_fcfa` en **entiers FCFA** (arrondi à l'unité,
`core/sales.commission_amount`), `rate_applied` = taux figé à l'activation.
Statuts : `pending` → `approved` (clôture du mois, `period` = `AAAA-MM` du
mois de l'événement) → `paid` (`paid_at`, `paid_ref`) ; `cancelled` si le
pack est annulé.

### `security_logs`

Journalisation des actions sensibles alimentée par la fonction
`core.security.log_security_event`. Consultable par les administrateurs
via `GET /admin/security-logs`. Événements typés par `event_type` :
`login_success`, `login_failed`, `password_reset_requested`,
`payout_validated`, etc.

### `auth_sessions`, `auth_refresh_tokens`, `auth_revocations` (sessions)

Créées par `create_all` (aucune colonne ajoutée à `users`). Ne pas confondre
avec `event_sessions` (séances d'un événement privé).

- `auth_sessions` : `id` (chaîne aléatoire = claim `sid`), `user_id` (FK
  `ON DELETE CASCADE` : un agent supprimé emporte ses sessions), `role` (rôle à
  l'ouverture ; s'il change, la session est refusée), `mode` (`body` | `cookie`),
  `amr` (`pin`, réservé 2FA), `created_at`, `last_used_at`, `idle_expires_at`,
  `absolute_expires_at`, `revoked_at` + `revoked_reason` (`logout`,
  `pin_changed`, `pin_reset`, `admin_pin_reset`, `deactivated`, `agent_*`,
  `refresh_reuse`, `admin_revoke*`, `user_revoke_others`), `ip`, `user_agent`.
  Index `user_id`. Purge : sessions d'un compte expirées depuis plus de 30 j,
  supprimées à sa connexion suivante.
- `auth_refresh_tokens` : `token_hash` (sha256, PK), `session_id` (FK CASCADE,
  index), `used_at` (déjà tourné), `replaced_by`.
- `auth_revocations` : `user_id` (PK, FK CASCADE), `not_before` — posée par
  `revoke_all` ; tout jeton sans session émis avant est refusé.

Invariant : tout changement d'identifiant (PIN, reset, désactivation,
réattribution d'un agent) appelle `core.auth_sessions.revoke_all`.

### `audience_export_logs`

Traçabilité légale des exports CSV d'audience par les organisateurs
(RGPD, protection des données personnelles). Chaque export est
enregistré avec l'organisateur, l'événement source, le nombre de lignes,
l'IP, l'user-agent et les filtres appliqués. Ne pas modifier
rétroactivement.

### `site_contents`, `site_page_revisions`, `faq_items` (back-office CMS)

- `site_contents` : `key` (PK, ex. `index.004`, `global.contact.email`),
  `value`, `updated_at`, `updated_by`. Uniquement les **surcharges** : la
  valeur par défaut est le texte du HTML (registre : `core/cms_registry.py`).
  Images : data URL PNG/JPEG/WebP ≤ 1,5 Mo, servies par
  `GET /content/media/{key}?v=<timestamp>` (cache long). Une clé dont
  l'élément a disparu du HTML est ignorée (orpheline, sans effet).
- `site_page_revisions` : `slug` (`cgu`, `confidentialite`,
  `remboursements`), `title`, `body_html` (nettoyé), `note`, `created_at`,
  `created_by`. **Append-only** : la version en ligne est l'`id` max du slug,
  l'historique sert de preuve des versions successives des documents légaux.
- `faq_items` : `category` (`compte`, `achat`, `billet`, `orga`, `autre`),
  `question`, `answer_html` (nettoyé), `position`, `is_active`.

### `zone_blocks`, `site_settings` (emplacements et tarifs)

- `zone_blocks` : `zone` (clé de `core/zones.py`, indexée), `kind`
  (`image|banner|announcement|cards`), `title`, `body`, `image` (data URL
  ≤ 1,5 Mo, servie par `GET /zones/media/{id}?v=…`), `link_url`,
  `link_label`, `sponsor`, `theme` (`green|dark|light|gold`), `items` (JSON
  des cartes, 8 max), `position`, `is_active`, `starts_at`, `ends_at` (UTC
  naïf), `impressions`, `clicks`, `created_at`, `updated_at`, `updated_by`.
- `site_settings` : `key` (PK) → `value` (JSON). `zones` : réglages par zone
  (`empty`, `every`) ; `pricing` : tarifs surchargés (seules les clés connues
  de `core/pricing.DEFAULT_PRICING` sont lues).

### Invitations digitales : `events.visibility`, `private_event_settings`, `event_guests`, `guest_checkins`, `invitation_packs`

- `events.visibility` : `public` (défaut) | `private`. **Tout accès public à
  un événement filtre `visibility = 'public'`.**
- `private_event_settings` (PK `event_id`) : `client_name`, `client_phone`,
  `host_label`, `message_template` (NULL = message par défaut),
  `service_level` (`autonome|accompagne`), `track_token` (lien de suivi,
  révocable), `purge_after` (date + 30 j), `purged_at`, `event_type`
  (lot 6 : liste fermée `core/invitations.EVENT_TYPES` — mariage, dot,
  conférence, salon… ; NULL = non précisé ; donne la famille de cadres
  suggérée et l'ordre des onglets de la fiche), `send_requested_at|by`
  (envoi des pass demandé à l'équipe GoEvent par le commercial ; NULL = non
  demandé).
- `event_guests` : `token` (unique, aléatoire) + `token_hash` (SHA-256, liste
  hors ligne), `full_name`, `phone` (E.164), `category`, `table_label`,
  `seats` (1-20), `seats_used`, `revoked_at`, `sent_at`, `first/last_checkin_at`,
  `purged`, `paper` (pass imprimé ; `sent_at` = imprimé), `phone4_salt` +
  `phone4_hash` (PBKDF2-SHA256 5 000 it. des 4 derniers chiffres, liste hors
  ligne ; effacés à la purge). Invariant : `seats_used <= seats` (verrou ligne au scan).
- `guest_checkins` : journal des entrées (`source` online|offline|manual,
  `client_uuid` unique → idempotence, `conflict`, `reason` pour l'entrée
  manuelle).
- `invitation_packs` (= commandes) : `size`, `service` (code de formule),
  `amount_fcfa` (TOTAL TTC à payer, figé), `status` (`actif|annule`),
  `payment_channel` (`offert` pour un pack offert), `payment_ref`,
  `amount_received`, `confirmed_goevent_account`, activation/annulation
  tracées. **Unique (`payment_channel`, `payment_ref`)**. Quota = somme des
  packs actifs, en personnes. Instantané (lot 2.2, NULL = ancien pack) :
  `formula_id`, `formula_name`, `catalog_pack_id`, `custom`, `offered`,
  `unit_price`, `options_total`, `discount_kind` (code|manual),
  `discount_code_id`, `discount_amount`, `agents_included`, `features`
  (JSONB), `amount_ht`, `amount_vat`, `vat_rate_bp`, `snapshot` (JSONB :
  lignes d'options, motifs, TVA). Pas de FK vers le catalogue (ajoutées par
  ALTER avant création des tables).
- Lot 4.5 : `private_event_settings.owner_id` (FK users, NULL = maison /
  admin ; clé du cloisonnement commercial) + `source_quote_id` ;
  `invitation_packs.quote_id` (**unique partiel**, un devis = au plus un
  pack), `owner_id`, `commission_base_fcfa`, `commission_rate_bp` (figés à
  l'activation).
- `invitation_quotes` : `number` (`DEV-AAAA-NNNN`, unique), `year`, `seq`,
  `owner_id`, `sales_code`, `status` (`brouillon|envoye|accepte|refuse|converti` ;
  `expire` est calculé, jamais stocké), client (`client_name`,
  `client_company`, `client_phone` E.164) et clés de comparaison
  (`phone_norm`, `name_norm`, `company_norm`), événement prévu
  (`event_type`, `event_date`, `location`, `guests_count`), `formula_id`,
  `snapshot` (JSONB : résultat complet de `price()`), `total_fcfa`,
  `pack_amount_fcfa`, `needs_admin` / `validated_by|at`, `valid_until`,
  horodatages de statut, `event_id` / `pack_id` / `converted_at`,
  `conflict_with_quote_id` (passage forcé admin), `possible_duplicate_of`
  (alerte nom proche), `purge_after` (validité + 12 mois) / `purged_at`.
  Index : (`owner_id`, `status`), `phone_norm`, `event_date`.
- Inscription libre (FONEJ) : `private_event_settings.signup_slug` (**unique
  partiel** `WHERE signup_slug IS NOT NULL`, minuscules / chiffres / tirets),
  `signup_open`, `signup_category` (NULL = « Participant »), `signup_max`
  (inscriptions en ligne, NULL = pack), `signup_until` (UTC, NULL = fermeture
  manuelle) ; `event_guests.source` (NULL = back-office, `signup` = inscrit
  en ligne : 1 place, `sent_at` posé à l'inscription, `created_by` NULL).
- Séances (FONEJ, événement sur plusieurs jours) : `event_sessions`
  (`event_id`, `label`, `starts_at` / `ends_at` UTC, `doors_before_min`) ;
  `guest_checkins.session_id` (NULL = événement sans séance) et `reentry`
  (retour accepté par l'agent : journalisé, jamais compté). Avec séances, les
  places d'un pass valent à chaque séance : entrées d'une séance =
  `SUM(count)` des checkins de la séance hors `reentry` et hors `conflict`
  (synchro hors ligne en conflit : part admise et part en trop sur deux
  lignes). `event_guests.seats_used` = total toutes séances (indicatif).
- `invitation_pages` (PK `event_id`) : `description` (publique), `cover_data`
  (JPEG ré-encodé, bytea), `cover_sha`, `cover_width`, `cover_height`,
  `updated_by|at`. Ne jamais charger `cover_data` hors des routes d'image.
- `invitation_quote_counters` (`year` PK, `last`) : incrémenté par
  `INSERT … ON CONFLICT DO UPDATE … RETURNING` dans la transaction du devis
  → numéros sans trou ni doublon, même en concurrence.
- Catalogue : `inv_formulas` (code unique immuable, comportements,
  `agents_step`), `inv_packs` (**index unique partiel (formula_id, size)
  WHERE status = 'active'**), `inv_options` + `inv_option_formulas`,
  `inv_discount_codes` (utilisations = commandes actives portant le code,
  comptées sous verrou), `inv_catalog_log` (changes JSONB {champ: [ancien,
  nouveau]}). Toutes portent `status` (active|archived), `used`,
  `sort_order`. Réglages : `site_settings["invitations_catalog"]`.
- Design (lot 6) :
  - `inv_modele_cadres` : `code` unique immuable (`b1`…`b10` familial,
    `c1`…`c10` corporate), `famille`, `scenes` (JSONB : enveloppe, page,
    programme, pass|badge), `champs` (JSONB : schéma de la fiche, types
    `text`, `textarea`, `list[…]`, `colors`, `phone`), `suggest_for`
    (types d'événement), `status` (actif|archive). Seedé par
    `scripts/seed_inv_cadres.py` (idempotent, met à jour nom/scènes/champs).
  - `inv_modeles` (gabarits) : `cadre_id` (RESTRICT), `skin` JSONB
    (couleurs fond/accent/clair/texte, polices de la liste blanche
    `core/inv_design.FONTS`), `enveloppe`, `public`, `status`. Seedé par
    `scripts/seed_inv_modeles.py` (crée seulement les absents).
  - `invitation_design` (PK `event_id`) : `modele_id` (SET NULL),
    `theme_override` (palette retouchée), `fiche` JSONB (validée contre
    `cadre.champs` + champs communs `core/inv_design.COMMON_FIELDS`, champs
    retirés `RETIRED_FIELDS` ignorés), `photo_crop` ({x, y : 0-100, zoom :
    1-3}), `vip`, `photo_data|logo_data` (bytea **deferred**, ré-encodés
    Pillow) + `_mime`, `_sha` (version de cache), `photo_url|logo_url`
    (chemins internes, jamais saisis), `status` (brouillon|pret : seul
    `pret` est servi sur le pass), `owner_id` (cloisonnement commercial).
  - `inv_design_media` : `event_id` (CASCADE), `kind` (`intervenant`),
    `data` bytea **deferred** (≤ 500 px), `mime`, `sha`, `width|height`.
    Référencée dans la fiche par `m<id>` (`intervenants[].photo`), jamais par
    une URL ; 30 au plus par événement.
  - Purge J+30 : `fiche` vidée, photo/logo/recadrage/palette effacés,
    `inv_design_media` supprimée, design repassé en brouillon.

## Relations principales

Les relations foreign key du système, visualisées :

```
users ──┬── events (organizer_id)
        ├── tickets (user_id)
        ├── promo_codes (organizer_id)
        ├── payout_requests (organizer_id)
        ├── favorites, followers, feedbacks
        └── ... (la plupart des tables ont un lien vers users)

events ─┬── tickets (event_id)
        ├── promo_codes (event_id, nullable)
        ├── payout_requests (event_id)
        ├── boost_orders (event_id)
        ├── fb_ad_packages (event_id)
        └── refund_requests (event_id, nullable)

tickets ─┬── promo_usages (ticket_id)
         └── refund_requests (ticket_id)

promo_codes ─── promo_usages (promo_id)
```

## Contraintes d'intégrité en base

Les contraintes SQL PostgreSQL suivantes sont maintenues au niveau de la
base et constituent la dernière ligne de défense contre les
incohérences :

- `users.phone_number` : unique, index.
- `users.email` : index unique sur `LOWER(email)` créé via migration
  idempotente (voir `core/migrations.py`). Empêche les collisions même
  en cas de saisie en casses différentes.
- `tickets.qr_hash` : unique.
- `promo_usages (promo_id, ticket_id)` : unique.
- `fb_ad_packages.utm_campaign` : unique.

## Choix de conception à connaître

Trois choix de modélisation méritent une justification explicite car ils
diffèrent des pratiques courantes.

**Pas de tables séparées par rôle utilisateur.** Fan, organisateur,
agent, staff et admin partagent la même table `users` avec un champ
`role`. Ce choix simplifie l'authentification (une seule requête) et
permet la migration facile d'un rôle à un autre (un fan qui devient
organisateur ne perd pas son historique). La contrepartie est que
certaines colonnes ne sont pertinentes que pour un rôle donné (par
exemple `agent_event_id` uniquement pour les agents).

**Images stockées en base64 dans la base.** Solution transitoire pour
éviter la dépendance à un CDN au démarrage. Compression côté frontend
imposée à moins de 1 Mo par image. Migration vers Cloudinary prévue
quand le volume d'images stockées le justifiera.

**`ticket_tiers` en JSONB au lieu d'une table dédiée.** Chaque événement
peut définir plusieurs catégories de billets (`name`, `price`,
`quantity`). Stocker cela dans une colonne JSONB de la table `events`
plutôt que dans une table `event_tiers` séparée réduit le nombre de
JOINs sur le chemin critique de l'affichage des événements. La
contrepartie est que la mise à jour d'un tier nécessite une lecture,
modification et écriture de tout le JSON — acceptable car les tiers
sont rarement modifiés après création d'un événement.

## Conventions de nommage

- Tables : snake_case pluriel (`payout_requests`, `promo_usages`).
- Colonnes : snake_case singulier.
- Foreign keys : `<table_référencée_singulier>_id` (`user_id`,
  `event_id`), sauf cas ambigus où le rôle est précisé
  (`organizer_id`, `cash_collected_by`).
- Statuts : chaînes en français, snake_case (`en_attente`, `paye`,
  `expire_abandonne`). Ce choix reflète la langue de travail de
  l'équipe et est cohérent sur toutes les tables.
- Timestamps : `created_at`, `updated_at`, `<verbe>_at`
  (`purchased_at`, `used_at`, `paid_at`).
- Booléens : préfixe `is_` (`is_active`, `is_used`).
