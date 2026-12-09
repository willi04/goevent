# Flux de paiement

Ce document décrit les flux financiers de la plateforme : achat de billet
par Orange Money, achat de billet cash, événement gratuit, achat de
régie publicitaire, retrait organisateur. Il détaille le rôle du
fournisseur de paiement NGSER, le mécanisme de webhook, le cron de
réconciliation, et les invariants de sécurité qui empêchent la fraude et
la perte d'argent.

C'est le document le plus critique de la documentation. Modifier du code
qui touche à ces flux sans avoir compris ce document expose la
plateforme à des pertes financières réelles.

## Le fournisseur NGSER

NGSER est l'agrégateur mobile money utilisé par GoEvent pour toutes les
opérations Orange Money entrantes (paiements de fans) et sortantes
(retraits d'organisateurs). Il expose une API HTTP documentée qui gère
l'authentification par token, la création de sessions de paiement, la
vérification de statut et l'envoi de notifications post-paiement.

Le client NGSER est isolé dans `core/ngser.py` et expose quatre fonctions
asynchrones :

- `authenticate(order_id)` : obtient un token de session à partir des
  identifiants de l'application (variables d'environnement `NGSER_AUTH_TOKEN`
  et `NGSER_PAYMENT_TOKEN`).
- `create_payment_session(order_id, amount)` : crée une session de
  paiement entrant et retourne l'URL sur laquelle rediriger le fan pour
  qu'il complète le paiement.
- `create_withdrawal_session(order_id, amount, customer_phone)` : crée
  une session de retrait sortant vers le numéro Orange Money d'un
  organisateur.
- `check_payment_status(order_id)` : interroge NGSER pour obtenir le
  statut réel d'une transaction. C'est la seule source de vérité
  autorisée sur le statut d'un paiement.

## Codes de statut NGSER

Toute réponse NGSER contient un champ `code` dont l'interprétation est
uniforme sur toutes les opérations :

| Code | Signification |
|---|---|
| `"1"` | Transaction réussie |
| `"3"` | Transaction en attente (paiement pas encore complété par le fan) |
| `"0"`, `"2"`, `"4"`, `"5"`, `"6"` | Transaction échouée (rejet, timeout, montant insuffisant, annulation, autre erreur) |

Le champ `data.transaction_amount` accompagne les transactions réussies
et permet une vérification anti-fraude côté GoEvent (voir ci-dessous).

## Format des order_id

Les identifiants de transaction envoyés à NGSER suivent un préfixe qui
détermine leur type et permet le routage backend. Chaque type de flux
utilise son propre préfixe :

| Préfixe | Signification | Généré par |
|---|---|---|
| `EVT...` | Achat de billet | `api/payments.py::initiate_ngser_payment` |
| `WD{id}-{uuid}` | Retrait organisateur | `api/admin.py::validate_payout` |
| `BST-...` | Boost d'événement | `api/promotion.py::initiate_boost` |
| `FBP-...` | Pack Facebook Ads | `api/promotion.py::request_fb_package` |

Le routage vers le bon traitement se fait dans
`core/payment_processing.process_ngser_response` qui inspecte le préfixe
et dispatche vers `_process_ticket`, `_process_payout`, `_process_boost`
ou `_process_fbpack`.

## Le principe de la source unique de vérité

**Aucune notification de paiement reçue de NGSER n'est considérée
comme une source de vérité.** Cette règle est absolue et sans exception.

Le webhook `POST /payment/ngser-webhook` est une route publique, non
authentifiée. N'importe qui sur Internet peut envoyer une requête POST
à cette URL avec un payload forgé prétendant qu'un paiement a réussi.
Sans protection, un attaquant qui devine ou observe un `order_id`
pourrait déclencher la validation d'un billet non payé, ou la mise en
statut `paye` d'un retrait avant que NGSER n'ait effectivement viré
l'argent.

Le mécanisme de protection est simple et systématique : lorsqu'une
notification arrive, le backend extrait uniquement le champ `order_id`
du payload entrant, puis interroge activement NGSER via
`check_payment_status(order_id)` pour obtenir le statut réel. Le
`code` et le `transaction_amount` utilisés pour statuer viennent
exclusivement de cette réponse sortante, jamais du payload entrant.

```
                    ┌─────────────────────────────────┐
                    │  Attaquant ou NGSER légitime    │
                    │  POST /payment/ngser-webhook    │
                    │  { order_id, code, amount, ... }│
                    └───────────────┬─────────────────┘
                                    │
                                    ▼
                    ┌─────────────────────────────────┐
                    │  api/payments.py                │
                    │  Extrait UNIQUEMENT order_id    │
                    │  Ignore code et amount entrants │
                    └───────────────┬─────────────────┘
                                    │
                                    ▼
                    ┌─────────────────────────────────┐
                    │  check_payment_status(order_id) │
                    │  → appel HTTPS sortant vers NGSER│
                    └───────────────┬─────────────────┘
                                    │
                                    ▼
                    ┌─────────────────────────────────┐
                    │  Réponse authentifiée NGSER     │
                    │  { code, data.transaction_amount}│
                    │  → SOURCE DE VÉRITÉ             │
                    └───────────────┬─────────────────┘
                                    │
                                    ▼
                    ┌─────────────────────────────────┐
                    │  process_ngser_response(...)    │
                    │  Applique le statut réel        │
                    └─────────────────────────────────┘
```

Cette architecture élimine le risque de fraude par payload forgé, au
prix d'un appel HTTP supplémentaire par notification. La latence
additionnelle (quelques centaines de ms typiques) est acceptable car
le fan ne dépend pas de cette réponse — il attend déjà chez NGSER.

Le corollaire de cette règle : `process_ngser_response` accepte en
paramètre le `code` et le `transaction_amount` déjà vérifiés. Cette
fonction n'appelle jamais NGSER elle-même — c'est la responsabilité de
son appelant (webhook ou cron) de les obtenir. Cela permet à la même
fonction de servir les deux entrées sans dépendance circulaire.

## Flux 1 : Achat d'un billet Orange Money

Le fan a choisi un événement, une catégorie de billet, et cliqué sur
« Payer par Orange Money ».

### Phase 1 : initiation

Le frontend appelle `POST /payment/initiate-ngser` avec le corps :

```json
{
  "event_id": 42,
  "tier_name": "Standard",
  "email": "fan@example.com",
  "promo_code": "NOEL2026"
}
```

Le backend (`api/payments.py::initiate_ngser_payment`) :

1. Charge et verrouille l'événement via `lock_event_for_booking`
   (`SELECT ... FOR UPDATE`). Rejette avec 409 si aucune place
   disponible.
2. Détermine le prix : soit `event.price` (tier par défaut), soit le
   prix du tier sélectionné dans `event.ticket_tiers`.
2.bis Catégorie (lot F) : obligatoire si l'événement en a
   (`core/tiers.exiger_categorie`), places de la catégorie contrôlées sous le
   verrou de l'événement (`assert_places_categorie`, 409 sinon). Même règle
   pour `POST /tickets/reserve-free`.
3. Si un code promo est fourni : verrouille le code via
   `lock_promo_for_use`, applique la réduction via `compute_discount`.
   Rejette avec 409 si le code est épuisé, invalide, ou si la
   réduction rend le montant nul (voir cas particulier ci-dessous).
4. Calcule la commission (4% pour l'acheteur, 7% pour l'organisateur),
   décompose le montant total. Taux organisateur lu par
   `core/founders.taux_organisateur` : 0 % si l'événement porte l'offre
   fondateurs (table `founder_offers`, lot D), figé dans
   `payments.organizer_amount` (la cagnotte suit sans autre calcul).
5. Génère un `order_id` `EVT-<uuid>`.
6. Crée l'enregistrement `Payment` (statut `pending`) et le `Ticket`
   (statut `en_attente_om`, `payment_ref = order_id`).
7. Incrémente `event.seats_sold` de 1, commit atomique.
8. Appelle NGSER `create_payment_session(order_id, amount_total)` pour
   obtenir l'URL de paiement.
9. Si `PromoUsage` a été créé, il est en statut `reserved`.
10. Retourne l'URL au frontend, qui redirige le fan.

⚠️ **Invariant** : l'incrémentation de `seats_sold` se fait à
l'initiation, PAS à la confirmation du paiement. Ce choix élimine la
survente en cas de simultanéité — si dix fans tentent d'acheter le
dernier billet en même temps, seul le premier passe le verrou et
incrémente `seats_sold`, les neuf autres reçoivent 409.

### Phase 2 : le fan paie chez NGSER

Le fan complète le paiement sur l'interface hébergée par NGSER. Cette
étape est complètement en dehors du contrôle de GoEvent. Elle peut :

- Aboutir immédiatement (paiement validé côté opérateur).
- Aboutir avec délai (validation asynchrone opérateur, jusqu'à plusieurs
  minutes).
- Échouer (annulation utilisateur, solde insuffisant, timeout).
- Être abandonnée (fan ferme la fenêtre).

### Phase 3 : notification par webhook

Une fois le paiement traité, NGSER envoie une notification POST à
`/payment/ngser-webhook`. Le backend applique la logique de source
unique de vérité décrite plus haut :

1. Extrait `order_id` du payload entrant, ignore tout le reste (et ne
   journalise que lui : le payload peut contenir le numéro du payeur).
2. Appelle `check_payment_status(order_id)` pour obtenir le vrai statut.
3. **Ne tranche que les issues certaines** : `1` (payé), `0`/`2` (refus
   explicite). `3`/`4`/`5`/`6`/illisible → `deferred`, laissé au cron après
   le délai de grâce (un « inexistant » dans la première minute ne libère
   plus une commande que le fan est encore en train de payer).
4. Passe le résultat à `process_ngser_response`, qui dispatche selon le
   préfixe. Pour `EVT-...`, appelle `_process_ticket`.
5. `_process_ticket` vérifie l'idempotence (skip si statut n'est plus
   `en_attente_om`), vérifie le montant reçu vs le montant attendu
   (rejet si écart > 1 FCFA) — **fail-closed** : statut `1` sans montant
   lisible et fini (absent, NaN, texte) → ni validé ni libéré
   (`amount_missing`, alerte 🚨 + `ngser_amount_missing`), nouvel essai au
   passage suivant — et applique le statut final :
   - `code == "1"` → `Ticket.payment_status = "paye"`, `Payment.status =
     "completed"`, `PromoUsage.status = "confirmed"` (si applicable).
   - `code ∈ {"0","2","4","5","6"}` → `Ticket.payment_status =
     "echec_paiement"`, `PromoUsage.status = "released"`, `seats_sold`
     décrémenté via `lock_event_for_release`.
   - `code == "3"` → aucun changement, on attend le cron.
   - **Paiement tardif** : statut `1` sur une commande déjà libérée
     (`echec_paiement`, `expire_abandonne`, `expire_sans_preuve`,
     `echec_init_ngser`). Décision CTO (29/11/2026) : billets **réactivés**
     s'il reste les places et que l'événement n'a pas commencé
     (`late_payment_reinstated`), sinon **remboursement intégral** (montant
     débité) créé `a_rembourser` (`late_payment_refund`). Avant : ignoré, le
     fan était débité sans billet.

### Phase 4 : filet de sécurité par cron

Le webhook peut se perdre : panne réseau côté NGSER, erreur backend,
timeout Render. Sans filet, un ticket resterait figé en `en_attente_om`
même si le paiement a réussi. Le cron de réconciliation
(`core/reconcile.py`) est déclenché toutes les 5 minutes par
**cron-job.org** (`POST /admin/reconcile`, en-tête `X-Reconcile-Secret`) ;
GitHub Actions reste en secours (GitHub espaçait ses passages de 4 à 8 h).
Un bail en base (`job_leases`, 10 min) garantit un seul passage à la fois ;
un appel concurrent répond `skipped`.

Le cron sélectionne les tickets encore en `en_attente_om` dans une
fenêtre temporelle précise :

- **Plus vieux que 15 minutes** (`GRACE_MINUTES`) : laisse le temps au
  webhook de faire son travail dans le cas normal. Interroger NGSER
  immédiatement serait à la fois inutile (le paiement est peut-être
  encore en attente côté opérateur) et coûteux en volume d'appels.
- **Plus jeune que 24 heures** (`MAX_AGE_HOURS`) : au-delà, le paiement
  est considéré comme abandonné et sera traité par la fonction
  `expire_old_orphans`, appelée en fin de `POST /admin/reconcile`
  (avant oct. 2026 elle n'était appelée nulle part : places perdues à vie).
  Elle fait un **dernier `check_payment_status`** avant de libérer :
  code `1` → billet validé (paiement tardif), erreur réseau → report,
  code `""` (réponse illisible) → report pendant 7 jours puis
  `expire_sans_preuve` (avant : bloqué à vie), autres codes (y compris
  `3`) → `expire_abandonne` + place libérée. Lots de 100. Boosts et packs FB
  orphelins : même dernier contrôle (payé → activé ; avant : expirés sans
  vérifier).

Pour chaque ticket dans la fenêtre, le cron appelle
`check_payment_status(payment_ref)` puis `process_ngser_response`. Le
résultat est le même que celui du webhook, la logique de mise à jour
étant partagée. C'est la mise en application du principe de source unique
décrit dans `02-ARCHITECTURE.md`.

### Cas particulier : promo qui ramène le prix à zéro

NGSER ne peut pas traiter une transaction de montant nul. `checkout.html`
valide le code promo avant l'achat : si le prix final est nul, il appelle
directement `POST /tickets/reserve-free` (flux 3). Si un client appelle
quand même `initiate-ngser` avec ce code, la route répond 400.

### Qui peut acheter (lot 5.7)

- **Comptes fan uniquement** (+ admin pour le support) : `core/orders.BUYER_ROLES`.
  Organisateurs (même pour leur propre événement), agents du scanner et staff
  reçoivent 403 sur `initiate-ngser` et `reserve-free`. La fiche et la page de
  paiement l'expliquent (« Compte fan requis »).
- **Billetterie fermée à l'heure de début** (`assert_not_started`) : l'API
  acceptait le paiement d'un événement terminé, seule la page le bloquait.
- Tests d'achat du staff : environnement de test dédié (plan à venir), jamais
  en production avec de l'argent réel.

### Commande de plusieurs billets (lot 5.5)

- `initiate-ngser` accepte `quantity` (1-5, `core/orders.MAX_PER_ORDER`).
  Sous le verrou de l'événement : `seats_sold + N <= total_seats`, et au plus
  10 billets payés ou en attente par compte et par événement
  (`MAX_PER_ACCOUNT`). N tickets + N `payments`, **même `payment_ref` =
  order_id**, UN seul appel NGSER.
- Montant : chaque billet = `int(prix + prix × frais)`, total = N × ce
  montant = somme des `Payment.amount` = montant affiché dans `checkout.html`.
- Code promo : une utilisation par billet (quota global et par personne
  vérifiés pour N, message « ne couvre plus que X billet(s) »).
- `process_ngser_response` verrouille **tous** les billets de l'order_id :
  validés ou libérés ensemble (seats_sold −N, promos libérées), montant NGSER
  comparé à la somme des paiements. Réconciliation et orphelins : un seul
  appel NGSER par order_id.
- Billets gratuits : `reserve-free` accepte `quantity` (1-3), plafond 3 par
  compte et par événement (`MAX_FREE_PER_ACCOUNT`).
- E-mail : un message par commande (QR du 1er billet + un lien par billet).
- « Mes billets » : prénom facultatif (`PATCH /tickets/{id}/holder`), envoi
  WhatsApp (`POST /tickets/{id}/shared`), « Nouveau lien »
  (`POST /tickets/{id}/reissue` : nouveau `qr_hash`, l'ancien lien ne permet
  plus d'entrer ; refusé si scanné ou événement terminé ; journalisé
  `ticket_reissued`).

## Flux 2 : Réservation cash — SUPPRIMÉ (oct. 2026)

Le paiement en espèces à l'entrée n'existe plus : tout billet payant
passe par Orange Money. Supprimés : `POST /tickets/{id}/confirm-cash-payment`,
`DELETE /tickets/{id}/cancel-reservation`, `GET /organizer/cash-reservations`,
`GET /tickets/{id}/info`, `POST /tickets/buy` (legacy USSD manuel), la
branche « à encaisser » de `/scan`, la section « Réservations Cash » du
dashboard orga et l'écran d'encaissement du scanner.

Pourquoi : le cash ne rapportait aucune commission (`platform_fee = 0`),
bloquait des places sans engagement (aucune expiration implémentée,
accaparement possible à 3 réservations par compte) et gonflait la
cagnotte retirable.

Les données historiques restent lisibles : les statuts `paye_cash`
(encaissés) sont toujours valides au scan et comptés dans les stats ;
les `reservation_cash` en cours sont annulés par
`scripts/2026-10_suppression_reservations_cash.sql` (statut
`annule_cash_supprime`, places et usages promo libérés).

## Flux 3 : Billet gratuit

Événement à `price = 0`, ou billet payant ramené à 0 par un code promo.
Aucun appel à NGSER.

Le frontend appelle `POST /tickets/reserve-free` (`/tickets/reserve-cash`
reste un alias, pour les PWA encore en cache). Le backend :

1. Verrouille l'événement, vérifie disponibilité et date.
2. Limite à 3 billets par compte et par événement (anti-accaparement).
3. Applique le code promo éventuel ; si le prix final est > 0 → 400
   « réglez-le par Orange Money ». Aucun billet payant ne sort de cette route.
4. Crée le `Ticket` en `payment_status = "paye"`, `payment_method = "gratuit"`,
   `payment_ref = "FREE-XXXXXXXX"`, usage promo directement `confirmed`.
5. Incrémente `seats_sold` de 1 sous verrou.

Pas de phase de confirmation, pas de cron, pas de deadline : le ticket
est valable immédiatement pour l'entrée.

## Flux 4 : Retrait organisateur

L'organisateur veut récupérer les fonds accumulés sur ses ventes.

### Phase 1 : demande par l'organisateur

`POST /organizer/payout-request` crée un `PayoutRequest` avec
`status = "en_attente"` pour **tout le disponible**, calculé par le serveur
(`core/payouts.py`) : **cagnotte retirable** (somme des
`Payment.organizer_amount` complétés **hors cash et gratuit** — le cash est
déjà dans la poche de l'orga) moins les demandes `en_attente` / `en_cours`
/ `paye`. Le montant envoyé par le navigateur est ignoré (avant : seulement
borné, et un `NaN` enregistré débloquait ensuite n'importe quel montant).
Une valeur non finie en base rend le calcul impossible → refus.
Règles : **48 h après la date de l'événement** (décision CTO 29/11/2026),
événement non annulé (demande d'annulation traitée ; un événement seulement
retiré du site reste payable). Le numéro de réception (`+236XXXXXXXX`) est
**figé sur la demande** (`payout_requests.phone_number`) ; un changement est
tracé (`payout_phone_changed`) et signalé par e-mail au titulaire. À ce
stade, aucun appel NGSER.

### Avance sur recettes (lot L, décision CTO 08/12/2026)

`POST /organizer/advance-request` (`{event_id, phone_number}`, 10/h) crée un
`PayoutRequest` `kind = "avance"`, montant calculé par le serveur
(`core/advances.py`) : `taux × part organisateur encaissée en ligne`,
plafonné, jamais plus que le disponible. Conditions, toutes recontrôlées à
la validation (sauf la fenêtre de dates) :

- avance ouverte par l'admin pour l'organisateur (`advance_agreements` :
  organisateur vérifié, engagement signé) ;
- jamais sur un premier événement : un autre événement passé, non annulé,
  avec des billets payés ;
- au moins `AVANCE_MIN_BILLETS` (50) billets payés en ligne sur l'événement ;
- à partir de J-`AVANCE_JOURS_AVANT` (3) et avant le début ;
- une avance par événement ; aucune demande d'annulation en cours ou traitée ;
- événement en ligne, pas un exemple.

L'avance est déduite du solde retiré 48 h après l'événement. Avance versée
puis annulation : `approve_cancellation` refuse (409) tant que GoEvent n'a
pas récupéré l'avance (engagement signé), comme pour un retrait versé.

### Phase 2 : validation par un administrateur

Un administrateur consulte la liste via `GET /admin/payouts` et
valide manuellement chaque demande via `POST /admin/payouts/{payout_id}/validate`.
Ce point de contrôle humain est intentionnel — un retrait est une
sortie d'argent qui doit rester sous supervision.

Le backend (`api/admin.py::validate_payout`) recontrôle d'abord tout au
moment du virement (montant fini, couvert par le disponible actuel hors
cette demande, 48 h, événement non annulé → sinon 409, rien n'est envoyé),
vire vers le numéro **figé à la demande** (profil pour les anciennes
demandes), puis :

1. Génère `withdrawal_id = "WD{payout.id}-{uuid_court}"`.
2. Persiste dans la même transaction : `payout.status = "en_cours"`
   ET `payout.payment_ref = withdrawal_id`. Cette atomicité garantit
   l'invariant : un retrait en cours a toujours un `payment_ref`
   exploitable par le cron.
3. Récupère le numéro Orange Money de destination (soit
   `user.orange_money`, soit `user.phone_number` en fallback).
4. Appelle NGSER `create_withdrawal_session(withdrawal_id, amount,
   phone)` qui déclenche le transfert sortant.
5. Issue de l'appel :
   - HTTP 4xx (refus explicite, aucun argent sorti) → `en_attente`,
     relance admin possible (`payout_rejected`).
   - Timeout / erreur réseau / 5xx / réponse illisible → **reste
     `en_cours`** (`payout_ambiguous`). Le cron tranchera via
     `check_payment_status`. Remettre `en_attente` permettait un 2e clic
     admin = nouveau `WD…` = **double virement**.
   - Succès → `paye` (`payout_paid`).

### Phase 3 : confirmation par webhook ou cron

Même mécanisme que pour un achat, mais le préfixe `WD` du order_id
route vers `_process_payout` au lieu de `_process_ticket`. La logique
est similaire :

- `code == "1"` avec montant cohérent → `payout.status = "paye"`.
- `code == "1"` avec montant incohérent → statut inchangé, log
  d'alerte pour investigation admin. Aucune mise à jour automatique
  du statut n'est faite dans ce cas — un écart de montant sur un
  retrait est un signal suspect qui doit rester tracé plutôt qu'être
  résolu automatiquement dans un sens ou l'autre.
- `code ∈ {"0","2"}` (rejet / solde insuffisant) → `payout.status = "en_attente"`.
- `code ∈ {"4","5","6"}` (inexistant / timeout / inconnu) → **reste
  `en_cours`**, action `ambiguous`, investigation humaine. Au-delà de
  24 h après `processed_at` le cron ne le réinterroge plus : un
  `en_cours` ancien est une alerte admin, pas un état normal.
- `code == "3"` → aucun changement.

## Flux 5 : Achat de régie publicitaire

Les organisateurs peuvent acheter deux types de régie via NGSER :

- **Boost d'événement** (`api/promotion.py::initiate_boost`) : met en
  avant leur événement dans les listes pendant N jours. Order_id
  préfixé `BST-`.
- **Pack Facebook Ads** (`api/promotion.py::request_fb_package`) :
  campagne Facebook déléguée à GoEvent. Order_id préfixé `FBP-`.

Le flux d'achat est structurellement identique à celui d'un billet :
initiation avec création de session NGSER, redirection du fan chez
NGSER, notification par webhook, réconciliation par cron. La logique
métier de mise à jour (activation du boost, lancement de la campagne
FB) est portée par `_process_boost` et `_process_fbpack` dans
`core/payment_processing.py`.

## Flux 6 : Annulation d'un événement

1. **Demande** (`POST /organizer/events/{id}/cancel-request`, organisateur
   propriétaire) : motif de 100 à 3 000 caractères, événement pas encore
   commencé (après le début, c'est un litige : support), une seule demande
   `en_attente` ou `traite` par événement (sinon 409), 10/h par compte.
   Tracée (`event_cancel_requested`) ; e-mail d'alerte à chaque admin actif
   ayant une adresse. Le statut (`cancellation_status` : `en_attente` |
   `traite`) est renvoyé par `GET /organizer/stats` et affiché dans la
   gestion de l'événement.
2. **Décision** (`POST /admin/cancellations/{id}/approve`, admin) : refus
   si un retrait est `paye` ou `en_cours` ; retraits `en_attente` → `annule`.
   - Billet payé Orange Money : 1 `refund_request` au **prix du billet payé**
     (`payments.base_price`, promo déduite ; à défaut `tickets.cash_amount`),
     frais de service exclus (politique de remboursement § 2.1). Billet →
     `annule_rembourse_en_attente`, paiement → `refund_pending`.
   - Billet gratuit (`payment_method = "gratuit"`) : `annule`, **aucun
     remboursement**. Avant le 08/12/2026, `cash_amount or event.price`
     remboursait un billet gratuit au prix catalogue.
   - Montant payé introuvable sur un billet payé → **409, rien n'est
     modifié** (jamais de repli sur `event.price`).
   - Commande `en_attente_om` : laissée au webhook / à la réconciliation.
     Si elle aboutit, `_process_ticket` voit l'annulation (`_evenement_annule` :
     demande `traite`) et crée un remboursement **intégral** (montant débité),
     place et promo libérées (`cancelled_event_payment_refund`). Sinon,
     libération habituelle.
   - Événement `is_active = False`, demande `traite`, e-mails aux acheteurs
     envoyés après la réponse (`BackgroundTasks`).
   **Refus** (`POST /admin/cancellations/{id}/reject`, admin, motif 5-500,
   lot H1) : demande `rejete`, motif dans `admin_note`, e-mail à
   l'organisateur, journal `event_cancel_rejected` ; l'événement reste en
   vente, l'organisateur voit le motif et peut refaire une demande.
3. **Versement** des remboursements : onglet Remboursements (admin).

Un événement seulement **retiré du site** par l'équipe (lot 5) n'est pas
annulé : ses billets restent valables et sa cagnotte reste payable.

## Table synoptique des mécanismes anti-perte

Le tableau ci-dessous résume, pour chaque risque identifié, le mécanisme
qui le protège.

| Risque | Mécanisme de protection | Localisation |
|---|---|---|
| Survente sur les derniers billets | Verrou pessimiste `SELECT ... FOR UPDATE` sur l'événement | `utils/locks.py` |
| Double-utilisation d'un code promo | Verrou pessimiste sur `promo_codes` + contrainte unique `(promo_id, ticket_id)` | `utils/promo.py`, `models/promo.py` |
| Payload webhook forgé (fraude billet) | Ignore payload, vérifie via `check_payment_status` | `api/payments.py::ngser_webhook` |
| Payload webhook forgé (fraude retrait) | Même mécanisme, dispatch par préfixe | `core/payment_processing.py::_process_payout` |
| Webhook perdu (billet) | Cron 5min sur tickets en `en_attente_om` | `core/reconcile.py` |
| Webhook perdu (retrait) | Cron 5min sur payouts en `en_cours` avec `payment_ref` non-nul | `core/reconcile.py` |
| Cron non exécuté | cron-job.org toutes les 5 min + GitHub Actions en secours, secret `RECONCILE_SECRET` comparé en temps constant, bail `job_leases` (un passage à la fois) | `api/payments.py::trigger_reconcile`, `core/reconcile.py` |
| Montant NGSER absent / illisible | Fail-closed : ni validé ni libéré, alerte `ngser_amount_missing` | `core/payment_processing.py` |
| Paiement après libération de la place | Réactivation si possible, sinon remboursement intégral | `core/payment_processing.py::_process_late_ticket` |
| Paiement abouti sur un événement annulé | Remboursement intégral, aucun billet délivré | `core/payment_processing.py::_process_ticket` |
| Billet gratuit remboursé à l'annulation | Remboursement = prix payé (`base_price`), gratuit exclu, montant introuvable → 409 | `api/admin.py::approve_cancellation` |
| Retrait gonflé / NaN / avant l'événement | Montant calculé serveur, valeurs finies, 48 h, recontrôle à la validation, numéro figé | `core/payouts.py`, `api/admin.py::validate_payout` |
| Checkout OM abandonné >24h | `expire_old_orphans` (check final NGSER puis libération), appelé par `/admin/reconcile` | `core/reconcile.py` |
| Incohérence entre montant demandé et payé | Vérification `abs(recu - attendu) > 1` FCFA, rejet | `core/payment_processing.py` |
| Contournement deadline via promo gratuite | Contrôle sur `event.price` brut, pas sur prix après promo | `api/payments.py` |
| Décrémentation multiple d'une même place | Idempotence par statut : skip si déjà traité | `core/payment_processing.py` |

## Ce qu'il ne faut jamais faire

Les erreurs suivantes, si elles étaient introduites dans le code par un
développeur qui n'aurait pas lu ce document, exposeraient la plateforme
à des pertes financières. Elles sont listées ici pour rendre les
interdictions explicites plutôt qu'implicites.

- Ne jamais faire confiance au `status_id` ou `transaction_amount`
  d'un payload webhook entrant. Toujours passer par
  `check_payment_status`.
- Ne jamais modifier `event.seats_sold` en dehors de
  `lock_event_for_booking` et `lock_event_for_release`.
- Ne jamais valider un ticket en statut `en_attente_om` sans avoir
  vérifié son statut auprès de NGSER.
- Ne jamais initier un paiement NGSER de montant nul, même sur un
  chemin non nominal.
- Ne jamais court-circuiter le point de contrôle humain sur les
  retraits organisateur en automatisant la transition
  `en_attente → en_cours` sur `POST /organizer/payout-request`.
- Ne jamais dupliquer la logique de `_process_ticket`, `_process_payout`,
  `_process_boost`, `_process_fbpack` ailleurs dans le code. Si un
  nouveau chemin d'appel apparaît, il doit passer par
  `process_ngser_response` pour rester cohérent.

## Environnements et clés

Deux environnements sont configurés :

- **Sandbox** : `NGSER_BASE_URL` pointe vers l'environnement de test de
  NGSER, `ENV=sandbox`. Tous les paiements sont fictifs. C'est
  l'environnement de développement et de recette.
- **Production** : `NGSER_BASE_URL` pointe vers l'environnement réel,
  `ENV=production`. Tout paiement est un vrai transfert d'argent.

Le passage en production nécessite la réception des clés de production
NGSER (`NGSER_AUTH_TOKEN`, `NGSER_PAYMENT_TOKEN`,
`NGSER_WITHDRAWAL_TOKEN`, `NGSER_SERVICE_NAME`) et leur configuration
dans les variables d'environnement Render. La procédure complète de
bascule est documentée dans `07-OPERATIONS.md`.
