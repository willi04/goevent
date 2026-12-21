# Opérations — déploiement, bascule prod, monitoring, incidents

Ce document est le runbook de production. Il doit pouvoir être suivi à
froid, par quelqu'un qui n'a pas écrit le code, un soir d'événement.

## Topologie

| Brique | Hébergement | Rôle |
|---|---|---|
| Frontend `web/` | Vercel → `goevent.africa` | Pages statiques, PWA. Rewrite `/e/:slug` (`web/vercel.json`). `www.goevent.africa` redirige vers `goevent.africa` (réglage de domaine Vercel) ; `goevent-core.vercel.app` (domaine Vercel par défaut du projet) redirige vers `goevent.africa` (`web/vercel.json`) et n'est plus dans le CORS. |
| API FastAPI | Render → `api.goevent.africa` | Toute la logique métier. Ne sert **pas** le front (pas de montage `web/` : il serait sur la même origine que l'API). |
| PostgreSQL | Neon | Base unique. Migrations DDL jouées au boot (`core/migrations.py`). |
| Cron reconcile | cron-job.org (principal) + GitHub Actions (`.github/workflows/reconcile.yml`, secours) | `POST /admin/reconcile` toutes les 5 min ; GitHub seul passait toutes les 4 à 8 h. |
| Paiement | NGSER (Orange Money) | Sessions d'achat, retraits, `check_payment_status`. |
| Erreurs | Sentry (back + front) | DSN back en variable d'env, DSN front dans `web/bt-api.js` (public par nature). |
| Email | Gmail SMTP (mot de passe d'application) | Billets, codes de reset, annulations. |

## Configuration Render

### Start command

Render → service API → **Settings** → **Build & Deploy** → **Start Command** :

```bash
uvicorn main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'
```

⚠️ `--proxy-headers --forwarded-allow-ips='*'` est **obligatoire**.
Sans eux, uvicorn voit l'IP du load balancer Render pour toutes les
requêtes : le rate limiter (`core/limiter.py`) compte alors tous les
utilisateurs ensemble (login 5/min, inscription 3/min **pour toute la
plateforme**) et `security_logs.ip_address` ne contient que des IP
internes.

⚠️ **Correction (lot 2.1)** : avec `--forwarded-allow-ips='*'`, uvicorn 0.30
retient la **première** entrée (la plus à gauche) de `X-Forwarded-For`
(`get_trusted_client_host` → `x_forwarded_for_hosts[0]`), c'est-à-dire la
valeur envoyée par le **client** : falsifiable. Le code ne s'appuie donc plus
sur `request.client.host` mais sur `core/client_ip.py`, réglé par la variable
**`CLIENT_IP_STRATEGY`** (rate limiter + `security_logs` + session) :

| Valeur | Source |
|---|---|
| `peer` (défaut) | `request.client.host` — comportement historique |
| `header:<nom>` | en-tête posé par le proxy (ex. `header:true-client-ip`) |
| `xff:<n>` | n-ième entrée de `X-Forwarded-For` en partant de la droite |

**Choisir la valeur (une fois)** : depuis un PC, récupérer le jeton admin
(console du back-office : `copy(btAuth.getToken())`), puis :

```bash
curl -s https://api.goevent.africa/admin/diagnostics/client-ip -H "Authorization: Bearer $TOKEN"
curl -s https://api.goevent.africa/admin/diagnostics/client-ip -H "Authorization: Bearer $TOKEN" \
     -H "X-Forwarded-For: 1.2.3.4" -H "True-Client-IP: 1.2.3.4" -H "CF-Connecting-IP: 1.2.3.4"
```

Le bon candidat (`candidates`) vaut votre IP publique dans **les deux**
réponses et jamais `1.2.3.4`. Le mettre dans `CLIENT_IP_STRATEGY` sur
Render, redéployer, revérifier (`client_ip` = votre IP). Comparer aussi au
`clientIP` des journaux HTTP Render. À refaire si Render change de proxy ou
si uvicorn est mis à jour.

Vérification après deploy : se connecter, puis
`GET /admin/security-logs` (compte admin) → la ligne `login_success`
doit porter **votre** IP publique, pas une 10.x.x.x.

### Rate limiting : clés

`core/limiter.py` : `ip_key` (défaut), `user_key` (id du JWT, signature
vérifiée — scanner, synchro, liste hors ligne, recherche, entrées
manuelles), `path_token_key` / `qr_hash_key` (pages publiques à jeton,
30/min par pass ou billet) + plafond IP commun `600/minute`
(`shared_limit`, scope `public_token_pages`). Rappel : slowapi compte par
**chemin d'URL** ; une limite simple sur `/x/{id}` est donc par id.
Authentification : par numéro (login, inscription), par compte (refresh),
par email (oubli / reset), plafonds IP larges — détail docs/05. Compteurs
en mémoire d'instance : si Render passe à plusieurs instances, stockage
partagé (Redis) obligatoire.

### Variables d'environnement

Liste complète et commentée : `.env.example`. Points critiques :

- `ENV=production` en prod (active la vérification SSL NGSER).
- `RECONCILE_SECRET` : identique au secret GitHub `RECONCILE_SECRET`.
  Vide ⇒ `/admin/reconcile` refuse tout (403).
- `HASHIDS_SALT` : doit être défini (la valeur par défaut est publique).
  ⚠️ Le **changer** invalide tous les slugs existants (`/e/<slug>`, liens
  de partage et liens promo déjà diffusés). Le fixer une fois, avant le
  lancement public, puis ne plus y toucher.
- `SECRET_KEY` : la changer invalide les jetons d'accès (15 min) et les
  anciens JWT de renouvellement, mais **pas** les sessions (jetons de
  renouvellement opaques) : elles renouvellent avec la nouvelle clé. Pour
  déconnecter tout le monde, révoquer les sessions (§ Fuite de secret).
  Rotation immédiate en cas de fuite. ⚠️ Elle chiffre aussi les secrets de
  double authentification : après rotation, chaque compte à 2FA doit la
  réactiver (procédure « 2FA perdue » ci-dessous, pour tous les comptes).
- E-mails (lot E, `core/mailer.py`) : `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_SECURITY` (`starttls` | `ssl`), `SMTP_USER`, `SMTP_PASSWORD`,
  `MAIL_FROM`, `MAIL_FROM_NAME`, `MAIL_REPLY_TO`, `MAIL_CONTACT`. Vides :
  Gmail avec `SENDER_EMAIL` / `SENDER_PASSWORD` (comportement d'avant).
  Ne jamais afficher `SMTP_PASSWORD` ni `SENDER_PASSWORD`.
- `TWO_FACTOR_STAFF_DEADLINE` (AAAA-MM-JJ, UTC, défaut `2026-12-07`) : date à
  partir de laquelle la double authentification est obligatoire pour le staff
  (l'admin : toujours). Modifiable sans déploiement de code. À la date, les
  sessions staff au PIN seul cessent d'être valables : reconnexion + activation.

## Déploiement

1. Scripts de **données** éventuels (`scripts/*.sql`) : exécutés à la
   main sur Neon **avant** le deploy du code qui en dépend. Chaque script
   commence par une requête d'aperçu en lecture seule.
2. Merge sur `main` → deploy Render.
3. Au boot, lire les logs Render :
   - `[Migration] Terminé : {'ok': N, 'failed': 0}` — `failed > 0` n'est
     pas bloquant (retenté au boot suivant) mais doit être compris : le
     plus souvent un `lock_timeout` (5 s) parce que l'ancienne instance
     tenait une transaction. Redéployer suffit en général.
   - `[Sentry] Activé — environment=production`.
4. Smoke test : `GET https://api.goevent.africa/` → `"status": "En ligne"`.

**Rollback** : Render → *Deploys* → *Rollback* sur le deploy précédent.
Les migrations sont additives (`ADD COLUMN/INDEX IF NOT EXISTS`) : l'ancien
code tourne sur le nouveau schéma.

## Cron de réconciliation

`POST /admin/reconcile` (header `X-Reconcile-Secret`) :

1. Réinterroge NGSER pour les billets, boosts, packs FB en `en_attente_om`
   entre 15 min et 24 h, et les retraits `en_cours` validés il y a 15 min
   à 24 h.
2. Expire les checkouts OM abandonnés depuis plus de 24 h
   (`expire_old_orphans`), après un dernier `check_payment_status`.
3. Orphelins sans réponse NGSER lisible : reportés 7 jours, puis
   `expire_sans_preuve` (trace conservée). Boosts / packs FB : dernier
   contrôle NGSER avant expiration (payé → activé).

Déclencheurs : **cron-job.org** toutes les 5 min (POST, en-tête
`X-Reconcile-Secret`, alerte e-mail en cas d'échecs répétés) et GitHub
Actions en secours. Un bail en base (`job_leases`, nom `reconcile`, 10 min)
n'autorise qu'un passage à la fois : un appel concurrent répond
`{"status": "skipped"}` (normal). Le résumé JSON est dans l'historique
cron-job.org, les logs GitHub Actions et les logs Render
(`Réconciliation terminée`).

⚠️ Deux façons connues de le voir s'arrêter **sans alerte** :

- **Abonnement Render suspendu** : l'API ne répond plus, le job échoue.
- **GitHub désactive les workflows `schedule`** d'un repo public après
  60 jours sans commit. Réactivation manuelle : onglet *Actions* →
  *NGSER Reconcile* → *Enable workflow*. Un commit ne suffit pas à le
  réactiver.

Contrôle hebdomadaire : historique cron-job.org (un appel toutes les 5 min,
réponses 200) ; GitHub Actions n'est qu'un secours (relevé du 29/11/2026 :
passages espacés de 4 à 8 h). Déclenchement manuel : *Run workflow*
(`workflow_dispatch`) ou *Test run* sur cron-job.org.

## Procédure de bascule sandbox → production NGSER

À dérouler dans l'ordre, sans sauter d'étape. Cocher au fur et à mesure.

**Avant les clés**
- [ ] Sur sandbox : achat OM de bout en bout, webhook reçu, billet `paye`,
      email reçu, scan **avec un compte agent** sur téléphone.
- [ ] Sur sandbox : retrait test validé par l'admin, statut `paye`.
- [ ] Start command Render avec `--proxy-headers` (section ci-dessus).
- [ ] `HASHIDS_SALT` définitif posé.
- [ ] Comptes staff créés : ≥ 1 commercial, ≥ 1 CM.

**Le jour J**
- [ ] ⚠️ **Masquer le contenu de démo AVANT d'activer les clés prod** : avec
      de vraies clés, un fan pourrait payer réellement un billet pour un
      event fictif. Events de démo = ids 44 à 59 (orga `+23670000002`) :
      ```sql
      -- Aperçu : aucun billet ne doit exister sur ces events
      SELECT e.id, e.title, COUNT(t.id) AS billets
      FROM events e LEFT JOIN tickets t ON t.event_id = e.id
      WHERE e.id BETWEEN 44 AND 59 GROUP BY e.id ORDER BY e.id;
      -- Masquage (réversible)
      UPDATE events SET is_active = false WHERE id BETWEEN 44 AND 59;
      ```
      Les comptes de démo (ids 16, 17, 23, 25–28) ont un PIN aléatoire
      inconnu depuis le 17/10/2026 : connexion impossible. Suppression
      définitive (comptes + events) après l'arrivée des vrais events, par
      script dédié (clés étrangères : billets de test, promos, boosts).
- [ ] Render : `NGSER_AUTH_TOKEN`, `NGSER_PAYMENT_TOKEN`,
      `NGSER_WITHDRAWAL_TOKEN`, `NGSER_SERVICE_NAME`, `NGSER_BASE_URL`
      (URL prod NGSER), `ENV=production`.
- [ ] `RECONCILE_SECRET` identique Render ↔ GitHub.
- [ ] URL de notification déclarée chez NGSER :
      `https://api.goevent.africa/payment/ngser-webhook`.
- [ ] Deploy, logs de boot OK (`failed: 0`, Sentry actif).
- [ ] Premier achat réel, petit montant, sur un event test non publié :
      billet `paye`, email reçu, `Payment.amount` = montant débité.
- [ ] Premier retrait réel, petit montant (≤ 1 000 FCFA) : statut `paye`,
      argent reçu sur le téléphone. **Si l'écran admin affiche « réponse
      ambiguë / ne pas relancer » : ne PAS recliquer** (cf. incident
      « Retrait bloqué en cours »).
- [ ] Requêtes de cohérence (section Monitoring) : toutes à 0.
- [ ] Retirer l'annonce « Le paiement Orange Money arrive très bientôt » du tableau
      de bord organisateur (`web/js/organisation_dashboard-1.js`, bloc « TEMP »),
      puis monter le `?v=` du script et `APP_VERSION` (web/sw.js).

**Les 24 h suivantes**
- [ ] Sentry ouvert en permanence, logs Render filtrés sur `🚨` et `❌`.
- [ ] Requêtes de cohérence matin et soir.

Critère d'ouverture publique (soft launch) : 0 P0, 5 billets payants de
bout en bout sans intervention, 1 retrait réussi, analyse des
`failure_reason`.

## Contenu du site (back-office)

- Délai de mise en ligne d'une modification : immédiat pour l'éditeur
  (cache invalidé dans son navigateur), ≤ 1 minute pour les visiteurs
  (`Cache-Control: max-age=60`), jusqu'à 5 minutes pour un visiteur déjà sur
  le site (cache de session de `cms.js`).
- Pages légales (Mentions légales, CGU, Confidentialité, Remboursements) :
  toujours renseigner « Ce qui change » à la publication. Une page jamais
  publiée affiche le texte du fichier HTML (ex. `mentions.html`) : la publier
  une première fois depuis le back-office pour la rendre modifiable et datée.
  Restaurer une ancienne version = la charger dans l'éditeur puis la publier
  (nouvelle version datée, l'historique n'est jamais réécrit).
- Ajout ou suppression de texte dans une page : relancer
  `python scripts/cms_tag.py`, commiter, déployer (API + front). Le registre
  est relu au démarrage de l'API.
- Traçabilité : `security_logs` → `cms_update`, `cms_page_published`,
  `cms_faq_created|updated|deleted|imported`.
- Emplacements : un bloc programmé (début futur) ou terminé reste dans
  l'admin avec son statut ; supprimer un bloc efface ses statistiques
  (relever affichages/clics avant pour le bilan du partenaire).
- Tarifs (admin) : changement effectif pour les paiements suivants en
  ≈ 30 s (cache API), affichage ≤ 1 min. Une commande déjà payée garde son
  montant. Journal : `pricing_update` (ancien → nouveau).
- Prospection : back-office → Emplacements → « Voir les emplacements sur le
  site » montre aux commerciaux où chaque format apparaît (aperçu interne,
  invisible du public).
- Traçabilité emplacements : `zone_block_created|updated|deleted`,
  `zone_settings_updated`.

## Invitations digitales (événements privés)

- **Avant le premier déploiement** : créer la colonne `events.visibility`
  (instantané, sans verrou long) — toute requête sur `events` la lit :
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS visibility VARCHAR(10) NOT NULL DEFAULT 'public';`
  (la migration de démarrage le fait aussi, mais un échec de verrou au boot
  rendrait toutes les pages événement en erreur jusqu'au boot suivant).
- **Lot 2.1 (avant le déploiement, même raison)** : `event_guests` est lue
  par toutes les routes invitations :
  `ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS paper BOOLEAN NOT NULL DEFAULT false;`
  `ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS phone4_salt VARCHAR(32);`
  `ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS phone4_hash VARCHAR(64);`
  Les empreintes « 4 derniers chiffres » des invités déjà importés sont
  calculées au premier téléchargement de la liste hors ligne.
- **Pass papier** : invités sans numéro = papier par défaut (colonne
  « Papier » de l'import pour forcer oui/non). Fiche → « Imprimer les N
  nouveaux » : PDF A4, 8 pass découpables par page, QR générés par l'API ;
  les pass inclus passent à « Imprimé ». Imprimer en taille réelle.
- **Entrée manuelle au scanner** : « Rechercher un invité » (nom ou table),
  vérification par les 4 derniers chiffres du téléphone (comparés hors ligne
  à une empreinte PBKDF2 salée, jamais au numéro) ou « identité vérifiée »,
  motif obligatoire. Hors ligne : en file, synchronisée en `source=manual`.
- **Lot 2.2 (avant le déploiement)** : `invitation_packs` est lue par toutes
  les routes invitations (quota) → passer CE seul ALTER sur Neon avant le push
  (copie exacte dans `core/migrations.py`, entrée « invitation_packs (commande
  figée) ») ; les tables du catalogue sont créées au démarrage et la reprise
  (Autonome / Accompagné, 7 tailles, prix en vigueur) est automatique.
- **Page publique Invitations** (`goevent.africa/invitations`) : textes dans
  Contenu du site → « Invitations (page publique) » ; numéro WhatsApp des
  devis : champ `invitations.contact.whatsapp` (vide = numéro support).
  FAQ : remplacer une question par « - » la masque. Lien commercial :
  `goevent.africa/invitations?ref=CODE` (le code apparaît en fin de message
  WhatsApp). Prix : uniquement le catalogue.
- **Bandeau d'annonce** : Contenu du site → Emplacements → « Toutes les
  pages ». Une annonce = une ligne ; trop longue pour l'écran, elle défile
  (titre, texte et bouton, y compris sur mobile) ; dates et
  statistiques comme les autres emplacements ; modifier le texte la refait
  apparaître chez ceux qui l'avaient fermée.
- **Catalogue** : Invitations → « Catalogue des packs » (admin : modifier ;
  commercial : lire + devis). Prix, options, codes de remise et TVA changent
  sans redéploiement ; une commande activée ne change jamais. Pack offert :
  admin, motif, compté à part (« Encaissé » = packs payés uniquement).
  Traçabilité : `invitation_catalog_create|update|archive|restore|delete`,
  `invitation_catalog_settings`, `invitation_pack_offered`.
- **Moyens de paiement des packs** : `INVITATION_CHANNELS_ACTIVE` sur Render
  (codes séparés par des virgules ; défaut `especes_recu,orange_money_goevent`).
  Ajouter `virement_ecobank` à l'ouverture du compte. N'activer un pack
  qu'après paiement reçu au nom de GoEvent SARLU ; la référence saisie
  (n° de reçu, ID de transaction) ne peut servir qu'une fois.
- **Jour J** : faire « Actualiser la liste » sur chaque téléphone agent avec
  du réseau avant l'ouverture des portes ; un téléphone par entrée si le
  réseau est mauvais (deux téléphones hors ligne peuvent accepter le même
  pass : conflit signalé après synchro, compteur « Conflits » de la fiche).
- **Agents** : « Quitter » sur le scanner efface la liste du téléphone ; elle
  est aussi effacée automatiquement 48 h après l'événement.
- **Purge** : noms, numéros et jetons anonymisés 30 j après l'événement
  (cron `/admin/reconcile`, résumé `invitations_anonymized`) ; anticipée
  possible depuis la fiche (admin).
- **Inscription libre (avant le déploiement)** : `private_event_settings` et
  `event_guests` sont lues par les routes chaudes → passer le SQL de la
  livraison (`ALTER … signup_*`, `ALTER event_guests … source`, puis l'index
  unique `CREATE UNIQUE INDEX CONCURRENTLY … uq_private_event_settings_signup_slug`
  seul, vérifier `indisvalid = true`) sur Neon AVANT le push ; copie exacte
  dans `core/migrations.py`.
- **Séances (avant le déploiement)** : `guest_checkins` est écrite à chaque
  scan → passer sur Neon AVANT le push :
  `ALTER TABLE guest_checkins ADD COLUMN IF NOT EXISTS session_id INTEGER, ADD COLUMN IF NOT EXISTS reentry BOOLEAN NOT NULL DEFAULT false;`
  (`event_sessions` est créée au démarrage). Service worker v1.2.4 (v1.2.5 depuis le lot 2 sessions) : chaque
  téléphone agent doit ouvrir le scanner AVEC du réseau après le déploiement
  (nouvelle version mise en cache), puis « Actualiser la liste ».
- **Événement sur plusieurs jours** : fiche → bloc « Séances » → « + Ajouter
  une séance » (une par jour, heures de Bangui ; fin avant le début = séance
  qui passe minuit), ouverture des portes (minutes avant), « Enregistrer ».
  À faire AVANT l'envoi des pass (dates sur le pass, l'agenda et la page
  d'inscription). Jour J : l'heure des téléphones agents doit être juste (la
  séance hors ligne en dépend). « Déjà entré » au scanner : l'agent choisit
  « Laisser entrer (retour) » ou « Refuser » ; les retours apparaissent à part
  dans le suivi.
- **Bilan d'un événement** (admin) : fiche → « Suivi en direct » →
  « Télécharger le bilan (CSV) » : synthèse par catégorie et par séance
  (attendus, inscrits en ligne, entrées, retours, pass utilisés) + liste
  nominative des invités présents hors inscription en ligne. S'ouvre dans
  Excel (« ; »). À télécharger AVANT la purge (date affichée sous le bouton) :
  après, les noms sont anonymisés.
- **Page d'inscription** : fiche → « Page d'inscription : affiche et
  description » : affiche (JPEG/PNG/WebP, portrait ou carré) et description
  publique (un paragraphe par ligne). La note interne (« Modifier ») n'est
  jamais publiée. Aperçu du lien dans WhatsApp : la première fois que le
  lien est partagé, WhatsApp met l'aperçu en cache plusieurs jours → mettre
  l'affiche AVANT de diffuser le lien. Variable Render `PUBLIC_API_URL`
  (défaut `https://api.goevent.africa`) : liens absolus de l'affiche.
- **Ouvrir une inscription libre** : fiche de l'événement privé → pack actif
  → bloc « Inscription libre » : lien (`goevent.africa/r/<lien>`), catégorie
  affichée en tête du pass (vide = Participant), limite facultative, fermeture
  automatique facultative → « Enregistrer et ouvrir ». Le plafond est
  toujours le pack (liste entière, officiels importés compris) : activer un
  pack complémentaire relance les inscriptions. Changer le lien casse
  l'ancien. Les inscrits n'entrent pas dans la file WhatsApp. Un inscrit qui
  a perdu son pass : entrée manuelle au scanner (nom + 4 derniers chiffres).
  Alias court : une ligne dans `web/vercel.json` (ex. `/fonej`).
- **Design des invitations (lot 6)** : fiche de l'événement → onglet
  « Invitation » → bloc Design en 3 étapes (Modèle, Contenu, Photos) et une
  seule barre « Enregistrer » / « Publier ». « Publier » rend le design
  visible sur les pass, y compris ceux déjà envoyés (le lien ne change pas) ;
  « Brouillon » reste invisible pour les invités. Les tables sont créées au démarrage ;
  `private_event_settings.event_type` et `invitation_design.photo_data|logo_data`
  sont dans `core/migrations.py` (à passer sur Neon AVANT le push si une
  nouvelle colonne touche `private_event_settings`, lue par les routes
  chaudes). Catalogue : `scripts/seed_inv_cadres.py` puis
  `scripts/seed_inv_modeles.py` (idempotents) ; un changement de données
  sur une base déjà seedée = script `scripts/AAAA-MM_*.sql` passé à la main
  AVANT le déploiement (ex. `2026-11_lot6_cadres_c2_c5.sql`,
  `2026-11_lot6_ouverture_corporate.sql`).
- **Envoi par l'équipe (avant le déploiement)** : `private_event_settings` est
  lue par les routes chaudes → passer sur Neon AVANT le push :
  `ALTER TABLE private_event_settings ADD COLUMN IF NOT EXISTS send_requested_at TIMESTAMP, ADD COLUMN IF NOT EXISTS send_requested_by INTEGER REFERENCES users(id);`
  (copie exacte dans `core/migrations.py`). Le commercial prépare et clique
  « Demander l'envoi à l'équipe » ; l'envoi se fait par l'admin ou par un
  compte staff « Envoi WhatsApp » (Équipe → Nouvel employé → Fonction), qui ne
  voit que Invitations → « Envois WhatsApp ». La demande se clôt d'elle-même
  quand il ne reste rien à envoyer ; des invités ajoutés après = nouveau clic
  « Demander l'envoi ». Le staff « envoi » peut « Renvoyer » pendant 24 h ce
  qu'il a envoyé (message non parti, numéro corrigé). Le commercial garde les
  liens et le PDF des pass (secours du jour J) : il ne doit pas les envoyer
  depuis son numéro. Traçabilité : `invitation_send_requested`,
  `invitation_send_request_cancelled`, `invitation_send_completed`,
  `invitation_pass_resent` (chaque envoi : `event_guests.sent_by|sent_at`).
- **Envoi des pass sur WhatsApp** : le message part du compte WhatsApp ouvert
  sur l'appareil qui envoie (le site ne peut pas choisir le numéro). Envoyer
  depuis le compte WhatsApp Business GoEvent (numéro du CMS
  `invitations.contact.whatsapp`, affiché au-dessus de la liste des invités),
  jamais depuis un numéro personnel : sur un téléphone Android, choisir
  « Envoyer avec WhatsApp Business » (mémorisé sur l'appareil) ; sur
  ordinateur, connecter WhatsApp Web / Desktop au compte GoEvent (appareil
  lié). Envoyer par vagues ; demander au client de prévenir ses invités que le
  lien viendra de ce numéro. Message par défaut selon le type (familial ou
  pro, protocolaire, sans émoji), lien seul sur sa ligne, « Envoyé par
  GoEvent pour … ». Aperçu du lien : carte « Vous êtes invité(e) » /
  « Invitation » ; vérifier avec
  `curl -s -A "WhatsApp/2.23" https://goevent.africa/i/<jeton> | grep og:`.
- **Catégories (événements pro)** : la colonne « Catégorie » de la liste
  règle la couleur du badge (c2) et l'accueil : VIP, officiel, protocole,
  ministre, ambassadeur, honneur… reçoivent l'enveloppe officielle, les
  autres le badge. Le bloc Design (« Catégories de votre liste ») montre qui
  reçoit quoi avant l'envoi ; corriger une catégorie : liste → « Modifier ».
- Traçabilité : `invitation_page_updated`, `invitation_cover_updated|removed`, `invitation_report_csv`, `invitation_sessions_updated`, `invitation_signup_settings`, `invitation_self_signup`,
  `invitation_event_created|updated`, `invitation_guests_imported`,
  `invitation_pack_activated|cancelled`, `invitation_pass_revoked|restored|regenerated`,
  `invitation_manual_checkin`, `invitation_offline_list`, `invitation_offline_sync`,
  `invitation_paper_pdf`,
  `invitation_design_updated|photo|logo|import|media|media_deleted|image_deleted`,
  `invitation_track_link_created|revoked`, `invitation_agent_assigned|removed`,
  `invitation_purge`.

## Aperçu de partage des événements (lot 5)

- Les robots d'aperçu (WhatsApp, Facebook, Telegram, X, LinkedIn, Discord,
  Google…) qui ouvrent `goevent.africa/e/<slug>` sont envoyés par
  `web/vercel.json` (condition sur l'en-tête `user-agent`) vers la fonction
  Vercel `web/api/og-event.js` : titre, date, lieu, prix et image de
  l'événement. Les visiteurs gardent la page statique.
- Image : couverture `https://` de l'événement, sinon `web/og/evenement.png`
  (les couvertures base64 ne sont pas lisibles par les robots). Cache Vercel
  10 min. API lue : `GOEVENT_API_URL` (défaut `https://api.goevent.africa`).
- Vérifier : `curl -s -A "WhatsApp/2.23" https://goevent.africa/e/<slug> | grep og:`
  et le débogueur de partage Facebook (« Scrape Again » après une
  modification, WhatsApp garde son propre cache quelques jours).

## Onglets Follow et Partenaires (lot 6)

- **Follow** mis en pause : retiré du menu (haut, tiroir, pied de page) car
  « suivre » ne déclenche encore aucune notification. Le bouton « Suivre »
  reste sur la fiche événement (les abonnements continuent de s'enregistrer) ;
  l'onglet reviendra quand un fil ou des notifications existeront. `follow.html`
  reste accessible par URL mais hors menu.
- **Partenaires** : le formulaire de contact (`POST /partner-request`) était
  appelé par la page mais la route n'existait pas (404). Route créée
  (`api/social.py`, 5 req/h) → les demandes arrivent dans Finance/Partenaires
  (`GET /admin/partners`). Pense à relever `bt-api.js?v=` à chaque changement
  de menu (sinon l'ancien menu reste en cache).

## Achat de plusieurs billets (lot 5.5)

- **Avant le déploiement** : `tickets` est lue par le scan et le paiement →
  exécuter à la main sur Neon l'ALTER `tier_name / holder_label / shared_at`
  (entrée « tickets : tarif, bénéficiaire, envoi » de `core/migrations.py`)
  AVANT le push.
- Plafonds : 5 billets payants par commande, 10 par compte et par événement,
  3 billets gratuits par compte (`core/orders.py`).
- Support : un fan a envoyé un billet à la mauvaise personne → « Nouveau
  lien » dans « Mes billets » (journal `ticket_reissued`).

## Événements : désactivation et catégories (lot 5)

- **Avant le déploiement** : `events` est lue par toutes les routes →
  exécuter à la main sur Neon, AVANT le push, l'ALTER `deactivated_*` et
  l'index `ix_events_public_date` (copie des entrées « Lot 5 » de
  `core/migrations.py`, index en `CONCURRENTLY`).
- **Désactiver** (admin) : motif obligatoire, journalisé
  (`event_deactivated` : billets payés, montant, motif). Les billets payés
  restent valables ; annuler et rembourser = circuit Annulations.
  Réactivation : `event_reactivated` (ancien motif dans le journal) ;
  impossible après une annulation acceptée.
- **Reporter** (admin, bouton « Reporter… ») : seul moyen de changer la date
  ou le lieu d'un événement qui a des billets vendus (l'organisateur ne le
  peut plus). Motif envoyé aux acheteurs ; demandes de remboursement des 7
  jours suivants : à traiter à la main (onglet Remboursements).
  Journaux : `event_rescheduled`, et côté organisateur `event_updated`,
  `event_unpublished`.
- **Catégories** : liste fermée dans `core/event_categories.py` ; ajouter une
  catégorie = l'ajouter à `CATEGORIES` (et au formulaire organisateur).

## CGU et confidentialité du 10/12/2026

- Pages légales servies par le CMS (`site_page_revisions`, version courante = id max du
  slug) ; le HTML statique de `web/cgu.html` / `web/confidentialite.html` n'est qu'un repli
  si l'API ne répond pas.
- Publication : `scripts/2026-12-10_cgu_confidentialite.sql` sur Neon (production) : une
  nouvelle version par page, construite sur les versions 7 (CGU) et 8 (confidentialité) ;
  garde-fou : refus si l'une d'elles a changé depuis. Contrôle en fin de script.
- Retour arrière : back-office → Contenu → Pages légales → Versions → republier la version 7
  ou 8.
- Politique de remboursements : `scripts/2026-12-10_remboursements.sql` (base : version 10,
  même garde-fou) : prix payé après promo, numéro de remboursement, avance sur recettes,
  2.5 paiement reçu sans place disponible (remboursement frais compris), billets gratuits et
  de courtoisie, QR perdu, fin des ventes, report hors frais de service.
- **HTML de repli** : après chaque publication d'une page légale,
  `python scripts/sync_legal_fallback.py` (lit `GET /pages/{slug}` en production, réécrit le
  contenu de `data-cms-page` et la date dans `web/{slug}.html`), relire `git diff web/`, committer.
- Contenu : 4.1/4.2 adresse confirmée ; 5.2 ; 6.1 fondateurs (5, premier événement payant) ;
  6.3 versements (48 h après le début, validation 48 h ouvrables, refus motivé) et avance sur
  recettes ; 6.5 fin des ventes ; 6.6 billets de courtoisie ; 8.1/8.2. Confidentialité : Zoho
  (ZeptoMail) et Google, journal des e-mails 90 j, codes 30 min, billets de courtoisie,
  achats non terminés visibles par l'Organisateur.

## Fin des ventes et invitations (lot K)

- **Avant le push** (console Neon, production) :
  `SET lock_timeout = '5s'; ALTER TABLE events ADD COLUMN IF NOT EXISTS sales_end_offset_min INTEGER;`
- **Plafond des invitations** (variables Render) : `COURTOISIE_PCT` (10),
  `COURTOISIE_MIN` (10). Contrôle :
  `SELECT event_id, count(*) FROM tickets WHERE payment_method = 'courtoisie' AND payment_status = 'paye' GROUP BY 1 ORDER BY 2 DESC;`
- **Journaux** : `comp_tickets_issued`, `comp_ticket_revoked`.
- Texte légal (CTO) : CGU sur les billets de courtoisie.

## Notifications organisateur (lot J)

- Aucune action au déploiement (table `notifications_sent` créée au démarrage).
- **Refuser un retrait ou une avance** : back-office → Finances → « Refuser »
  (motif envoyé à l'organisateur ; statut `annule`, montant de nouveau
  disponible). Journal : `payout_refused`.
- **Contrôle** : résumé de réconciliation (`notifications`), puis
  `SELECT kind, ref, created_at FROM notifications_sent ORDER BY id DESC LIMIT 20;`
  et `SELECT kind, status, count(*) FROM email_outbox WHERE created_at > now() - interval '1 day' GROUP BY 1, 2;`
- **Équipe** : l'alerte « retrait / avance à valider » part aux comptes admin
  qui ont une adresse confirmée.

## Vérification des adresses e-mail (lot V)

- **Avant le push** (console Neon, production) :
  `SET lock_timeout = '5s'; ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(254), ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMP;`
  (la table `email_verifications` est créée au démarrage).
- **Adresses existantes** : conservées telles quelles (décision CTO 10/12),
  `email_verified_at` nul ; aucune action.
- **Support** (« je ne reçois pas le code ») : vérifier l'adresse en attente
  `SELECT id, pending_email FROM users WHERE id = …;` et le journal
  `SELECT status, last_error FROM email_outbox WHERE kind = 'verification' AND recipient = '…' ORDER BY id DESC LIMIT 5;`
  Le code n'est jamais relancé automatiquement : « Renvoyer le code » (5/h).
- **Journaux** : `email_change_requested`, `email_change_bad_pin`, `email_verified`.
- **Organisateur sans adresse confirmée** : retrait et avance refusés
  (« Confirmez d'abord votre adresse e-mail »).

## E-mails (lot E)

- **Bascule vers ZeptoMail** (domaine `goevent.africa` vérifié dans
  ZeptoMail, adresse d'envoi `billets@goevent.africa` déclarée) : sur Render,
  `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD`
  tels qu'affichés dans ZeptoMail → « SMTP & API Info » ;
  `MAIL_FROM=billets@goevent.africa` ; `MAIL_REPLY_TO=contact@goevent.africa`.
  Puis : achat test (billet reçu), « PIN oublié » test (code reçu),
  `SELECT kind, status, last_error FROM email_outbox ORDER BY id DESC LIMIT 10;`
  Si tout est `sent` : retirer `SENDER_PASSWORD` (mot de passe d'application
  Gmail) de Render et le révoquer côté Google.
- **Retour arrière** : vider les variables `SMTP_*` et `MAIL_FROM` (Gmail).
- **Surveillance** :
  `SELECT kind, status, count(*) FROM email_outbox WHERE created_at > now() - interval '1 day' GROUP BY 1, 2;`
  Échecs : `SELECT id, kind, recipient, attempts, last_error, created_at FROM email_outbox WHERE status <> 'sent' ORDER BY id DESC LIMIT 20;`
  Un billet `abandoned` : renvoyer le billet depuis le back-office (nouveau QR)
  ou transmettre le lien `/ticket/view`.
- **Relances** : par la réconciliation (résumé `emails`), 10 par passage,
  arrêt après 2 échecs de suite (service en panne).
- **Adresse de contact** citée dans les e-mails : `MAIL_CONTACT` (défaut
  `goevent.africa@gmail.com` ; avant, l'e-mail d'annulation citait
  `support@goevent.africa`, adresse qui n'existe pas).

## Avance sur recettes (lot L)

- **Avant le push** (console Neon, production) :
  `SET lock_timeout = '5s'; ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'solde';`
  (la table `advance_agreements` est créée au démarrage).
- **Ouvrir** : back-office → Utilisateurs → « Avance… » sur l'organisateur,
  après vérification et signature de l'engagement (la référence est
  obligatoire). Taux 0 = fermer. Progression : 40-50 % après 2 ou 3
  événements sans incident.
- **Valider** : file des retraits, badge « Avance » ; le serveur recontrôle
  tout (ouverture, annulation, billets, montant).
- **Annulation après une avance versée** : refusée tant que l'avance n'est pas
  récupérée auprès de l'organisateur ; ensuite, traitement manuel (docs/04).
- **Réglages** (variables Render) : `AVANCE_TAUX_DEFAUT`, `AVANCE_PLAFOND_DEFAUT`,
  `AVANCE_TAUX_MAX`, `AVANCE_PLAFOND_MAX`, `AVANCE_MIN_BILLETS`,
  `AVANCE_JOURS_AVANT`.
- **Contrôle** : `SELECT organizer_id, rate_pct, cap_fcfa, note, granted_at FROM advance_agreements;`
  et `SELECT id, event_id, amount, status FROM payout_requests WHERE kind = 'avance' ORDER BY id DESC;`

## Ventes suspendues (lot H2)

- **Avant le push** (console Neon, production) :
  `SET lock_timeout = '5s'; ALTER TABLE events ADD COLUMN IF NOT EXISTS sales_paused BOOLEAN NOT NULL DEFAULT false;`
- Contrôle : `SELECT id, title FROM events WHERE sales_paused;`

## Refus d'une demande d'annulation (lot H1)

- **Avant le push** : `GET /organizer/stats` lit les nouvelles colonnes →
  exécuter à la main sur Neon :
  `SET lock_timeout = '5s'; ALTER TABLE cancellation_requests ADD COLUMN IF NOT EXISTS admin_note TEXT, ADD COLUMN IF NOT EXISTS decided_at TIMESTAMP, ADD COLUMN IF NOT EXISTS decided_by INTEGER;`
- Back-office → Annulations : « Refuser » (motif envoyé à l'organisateur)
  ou « Accepter : annuler et rembourser ».

## Contrôle des billets hors ligne (lot G)

- **Avant les portes** : chaque agent ouvre le scanner EN LIGNE (la liste
  des billets se télécharge, « Liste hors ligne : N billets · HH:MM »), puis
  « Actualiser la liste » juste avant l'ouverture.
- **Sans réseau** : le scanner bascule seul (pastille rouge). Les entrées
  partent dès le retour du réseau (toutes les 30 s). Ne pas se déconnecter
  tant que « N entrée(s) à synchroniser » est affiché.
- **Conflits** (même billet sur deux téléphones hors ligne) :
  `SELECT * FROM ticket_scans WHERE conflict ORDER BY synced_at DESC;`
- Journaux : `ticket_offline_list`, `ticket_offline_sync`.
- **Organisateur sans agent** (lot I) : tableau de bord → gestion de
  l'événement → « Ouvrir le scanner » (ou bandeau « Jour J » sur l'accueil),
  la veille avec du réseau pour le test et le téléchargement de la liste.
  Plusieurs événements : sélecteur « Événement contrôlé » en haut du scanner.
- **Agent pour un autre événement** : Équipe → icône événement sur la ligne
  de l'agent (même numéro, même PIN). Journal : `agent_reassigned`.
- **Agent bloqué ou PIN oublié** : l'organisateur fait Équipe → icône
  cadenas → nouveau PIN (badge « Bloqué » après 5 PIN faux). Le compte est
  débloqué, le scanner de l'agent se déconnecte ; ses entrées non
  synchronisées restent sur le téléphone et partent à la reconnexion.
  Journal : `agent_pin_reset`. Agent d'invitations GoEvent : refusé (409),
  géré par GoEvent.
- **Billet d'un autre événement présenté** : refus « Billet d'un autre
  événement : … » (journal `scan_wrong_event`), le billet reste valable.

## Offre fondateurs (lot D)

- **Accorder** : back-office → Événements → carte de l'événement →
  « Offre fondateur… » (admin). Avant la première vente de préférence :
  les billets déjà vendus restent à 7 %. Badge « Fondateur 0 % » sur la
  carte ; l'organisateur voit « Offre fondateur » dans la gestion de
  l'événement.
- **Plafond** : `FONDATEURS_MAX` (variable Render, défaut 5). Le texte de la
  CGU (§ 6.1) doit dire la même chose.
- **Contrôle** : `SELECT o.organizer_id, o.event_id, o.granted_at FROM
  founder_offers o ORDER BY o.granted_at;`

## Événements d'exemple (lot C)

- **Avant le push** (console Neon, production) : étape 1 de
  `scripts/2026-12-09_lot_c_exemples.sql` (ALTER `is_demo`, seul), puis
  étape 2 (exemples, vitrine de 13 événements, comptes de démonstration
  renommés et désactivés). Contrôles en fin de script.
- **Masquage** : automatique dès `EXEMPLES_MASQUES_A` vrais événements
  publics à venir (variable Render, défaut 6, effet sous 60 s). Les pages
  restent lisibles par lien direct, toujours sans vente.
- **Suppression définitive** des exemples : quand ils sont masqués depuis
  quelques semaines, par script (billets de test, codes promo, boosts
  attachés).

## Équipe commerciale (lot 4.5)

- **Avant le déploiement** : `users`, `private_event_settings`,
  `invitation_packs` et `commissions` sont lues par des routes chaudes →
  exécuter à la main sur Neon, AVANT le push, les ALTER / index du lot 4.5
  (copie exacte des entrées « Lot 4.5 » de `core/migrations.py`, index en
  `CONCURRENTLY`). Les tables `invitation_quotes` et
  `invitation_quote_counters` sont créées au démarrage.
- **Créer un commercial** : Équipe → Nouvel employé, fonction Commercial,
  taux de commission. Le code `COM-PRENOM` est proposé (modifiable avant
  la première vente). Le PIN provisoire s'affiche UNE fois : « Fiche de
  bienvenue (PDF) » ou « Copier le texte WhatsApp », à remettre en main
  propre / message privé. À la première connexion, le commercial choisit
  son PIN (obligatoire). PIN perdu : « Reset PIN » (nouvelle
  fiche).
- **Circuit d'une vente** : le commercial crée le devis (numéro
  automatique, prix figé 15 j), l'envoie (PDF ou WhatsApp), le marque
  accepté. Sur mesure ou remise manuelle : l'admin valide d'abord (filtre
  « À valider »). Le client paie GoEvent SARLU ; l'admin fait « Créer
  l'événement depuis ce devis » puis active le pack (montant du devis,
  référence de paiement unique). Le dossier reste dans le portefeuille du
  commercial.
- **Conflit** : un même téléphone client chez deux commerciaux est refusé
  au second (message générique) tant que le premier devis est protégé
  (validité + 30 j) ou que l'événement est à venir. L'admin peut forcer
  avec un motif (`invitation_quote_conflict_forced`). Nom / entreprise
  proche à ± 30 j : alerte « Conflits / doublons » côté admin, à trancher
  (réaffecter si besoin).
- **Clôture mensuelle** : Invitations → Ventes & commissions, mois M (mois
  des événements) → « Clôturer AAAA-MM » (`pending` → `approved`) après la
  fin du mois ; verser au plus tard le 5 de M+1, puis « Marquer comme versée »
  par commercial (date + référence). Relevé CSV par commercial ou global.
  Un pack annulé après versement affiche un avertissement : régulariser à
  la main sur le versement suivant.
- **Départ / fin d'essai d'un commercial** : Équipe → « Transférer » (devis
  non convertis et événements vers un autre commercial ou l'admin), puis
  désactiver le compte. Les commissions déjà acquises restent dues.
- **Purge prospects** : devis non convertis anonymisés 12 mois après la fin
  de validité (cron `/admin/reconcile`, résumé `quotes_anonymized`).
- Traçabilité : `staff_created`, `staff_pin_reset`, `staff_pin_changed`,
  `staff_welcome_pdf`, `invitation_quote_created|updated|sent|accepted|refused|validated|converted|pdf`,
  `invitation_quote_owner_changed`, `invitation_quote_conflict`,
  `invitation_quote_conflict_forced`, `invitation_event_owner_changed`,
  `sales_portfolio_transferred`, `commission_month_closed`,
  `commission_paid`.

## Monitoring

### Content-Security-Policy du front

Livrée en `Content-Security-Policy-Report-Only` (29/11/2026), **en mode bloquant
depuis le 18/12/2026** (clé `Content-Security-Policy`, commit 4a9d2b0) : une ressource
hors politique est refusée par le navigateur et la violation part dans Sentry
(projet front, onglet Issues, titre « Blocked … »). Retour arrière : renommer la clé
en `Content-Security-Policy-Report-Only`. Depuis le lot 7 (29/11/2026), `script-src 'self'` sans
`'unsafe-inline'` : une violation `script-src-elem` / `script-src-attr` signale
un script ou un `on*=` en ligne oublié (la CI `actions.py` doit l'empêcher). Une
violation venant d'une extension de navigateur (`chrome-extension://…`,
`moz-extension://…`) est à ignorer.

### Logs à surveiller (Render)

| Motif | Sens | Action |
|---|---|---|
| `🚨 process_ngser` … `montant incohérent` | NGSER confirme un montant ≠ attendu | Incident « Montant incohérent » |
| `🚨 process_ngser` … `SANS montant lisible` (+ `security_logs.ngser_amount_missing`) | Statut payé sans montant : rien n'est validé (fail-closed) | Vérifier la transaction chez NGSER ; valider à la main si le montant est exact |
| `⏰ process_ngser : paiement tardif` (`late_payment_reinstated` / `late_payment_refund`) | Fan débité après libération de sa place | Réactivé : rien à faire. Remboursement : traiter dans l'onglet Remboursements |
| `🧹 Orphelin` … `expire_sans_preuve` | Commande sans réponse NGSER lisible depuis 7 jours | Contrôle ponctuel chez NGSER si le volume augmente |
| `🚨 process_ngser PAYOUT : statut ambigu` | Retrait en code 4/5/6 | Incident « Retrait bloqué en cours » |
| `❌ Webhook : erreur check_payment_status` | NGSER injoignable | Le cron rattrapera ; si persistant → incident « NGSER indisponible » |
| `[Migration] ⚠️` | Migration non appliquée | Lire l'erreur, redéployer |
| `🚨 process_ngser BOOST` / `FBPACK` … `paiement tardif` (+ `security_logs.promo_late_payment`) | Organisateur débité pour un boost / pack déjà clos (échec, abandon) | Vérifier chez NGSER ; activer à la main ou rembourser l'organisateur |

### Journal de sécurité (`security_logs`)

Promotion (lot M3) : `fbpack_cancelled_paid` (pack Facebook payé annulé par l'admin :
remboursement à verser, montant dans le détail), `promo_late_payment` (voir ci-dessus).
Un boost acheté alors qu'un autre est actif sur l'événement commence à la fin du premier.

Événements utiles : `payout_paid`, `payout_rejected`, `payout_ambiguous`,
`payout_phone_changed` (numéro de destination des fonds modifié),
`scan_forbidden` (tentative de scan hors de son event), `account_locked`,
`login_failed`, `free_ticket`, `agent_removed`.
Annulations : `event_cancel_requested` (demande de l'organisateur, e-mail
aux admins), `event_cancelled_with_refunds` (décision admin),
`cancelled_event_payment_refund` (paiement abouti après l'annulation :
remboursement intégral à verser, onglet Remboursements).
Double authentification : `login_pin_ok_mfa_pending` (PIN juste, code
attendu), `mfa_failed` (code faux), `2fa_enabled`, `2fa_disabled`,
`2fa_recovery_regenerated`, `staff_2fa_reset` ; `login_success` précise
« PIN + code » ou « PIN + code de secours (N restants) ». Un `mfa_failed`
répété sur un compte d'équipe = PIN connu d'un tiers : changer le PIN.
Sessions : `logout`, `sessions_revoked` (changement / réinitialisation de
PIN, « autres appareils »), `refresh_reuse_detected` (jeton de
renouvellement réutilisé hors fenêtre de grâce : vol probable ou bug
client — la session est déjà révoquée), `session_revoked_by_admin`,
`sessions_revoked_by_admin`.

**Fermer les sessions d'un compte** (téléphone perdu, départ d'un employé) :
`POST /admin/users/{id}/sessions/revoke-all` (admin), ou désactiver le compte.
Liste : `GET /admin/users/{id}/sessions`. Écran au back-office : lot 4.

```sql
-- Sessions actives par rôle
SELECT s.role, s.mode, count(*) FROM auth_sessions s
WHERE s.revoked_at IS NULL AND s.absolute_expires_at > now() AND s.idle_expires_at > now()
GROUP BY 1, 2 ORDER BY 1, 2;
```

```sql
SELECT created_at, event_type, user_id, ip_address, details
FROM security_logs
WHERE event_type IN ('payout_ambiguous','payout_phone_changed','scan_forbidden','account_locked','refresh_reuse_detected')
  AND created_at > now() - interval '7 days'
ORDER BY created_at DESC;
```

### Requêtes de cohérence (doivent toutes renvoyer 0 ligne)

```sql
-- 1. Billets OM bloqués en attente depuis > 25 h (cron en panne ?)
SELECT id, payment_ref, purchased_at FROM tickets
WHERE payment_status = 'en_attente_om' AND purchased_at < now() - interval '25 hours';

-- 2. Retraits en cours depuis > 1 h (issue NGSER à trancher à la main)
SELECT id, organizer_id, amount, payment_ref, processed_at FROM payout_requests
WHERE status = 'en_cours' AND processed_at < now() - interval '1 hour';

-- 3. Paiement complété sans billet valide (ou l'inverse)
SELECT p.id, p.transaction_id, t.payment_status FROM payments p
JOIN tickets t ON t.id = p.ticket_id
WHERE (p.status = 'completed' AND t.payment_status NOT IN ('paye','paye_cash'))
   OR (p.status <> 'completed' AND t.payment_status = 'paye' AND t.payment_method = 'orange_money');

-- 4. seats_sold désynchronisé des billets actifs
SELECT e.id, e.title, e.seats_sold,
       COUNT(t.id) FILTER (WHERE t.payment_status IN ('paye','paye_cash','en_attente_om')) AS actifs
FROM events e LEFT JOIN tickets t ON t.event_id = e.id
GROUP BY e.id
HAVING e.seats_sold <> COUNT(t.id) FILTER (WHERE t.payment_status IN ('paye','paye_cash','en_attente_om'));

-- 5. Retraits dépassant la cagnotte électronique de l'event
SELECT pr.event_id, SUM(pr.amount) AS retire, MAX(c.cagnotte) AS cagnotte
FROM payout_requests pr
JOIN (
  SELECT t.event_id, SUM(p.organizer_amount) AS cagnotte
  FROM payments p JOIN tickets t ON t.id = p.ticket_id
  WHERE p.status = 'completed' AND COALESCE(t.payment_method,'') NOT IN ('cash','gratuit')
  GROUP BY t.event_id
) c ON c.event_id = pr.event_id
WHERE pr.status IN ('en_attente','en_cours','paye')
GROUP BY pr.event_id
HAVING SUM(pr.amount) > MAX(c.cagnotte) + 1;
```

## Runbook incidents

Règle générale pour l'argent : **dans le doute, ne rien relancer**. Un
statut figé se corrige à la main ; un double virement ne se rattrape pas.

### Fan débité mais pas de billet

1. Retrouver le ticket : `SELECT * FROM tickets WHERE user_id = … ORDER BY purchased_at DESC;`
2. Statut `en_attente_om` depuis < 24 h : le cron le validera. Pour
   forcer : *Run workflow* sur le job reconcile.
3. Statut `echec_paiement` / `expire_abandonne` alors que le fan montre
   un SMS de débit Orange : vérifier l'`order_id` (`payment_ref`) chez
   NGSER. Si NGSER confirme le succès → ouvrir un incident, valider le
   billet à la main (`payment_status='paye'`, `payments.status='completed'`)
   **dans une transaction**, en vérifiant d'abord qu'il reste une place
   (sinon `seats_sold + 1` peut dépasser `total_seats` : prévenir l'orga).

### Retrait bloqué « en cours »

Un retrait reste `en_cours` quand l'issue côté NGSER est inconnue
(timeout, 5xx, code 4/5/6). C'est voulu : remettre `en_attente`
permettait un second virement.

1. Attendre un passage du cron (≤ 30 min) : il tranche si NGSER répond.
2. Toujours `en_cours` après 1 h : vérifier chez NGSER avec le
   `payment_ref` (`WD<id>-…`), et/ou demander à l'orga s'il a reçu l'argent.
3. Argent **reçu** → `UPDATE payout_requests SET status='paye' WHERE id=…;`
4. Argent **non reçu et NGSER confirme l'échec** →
   `UPDATE payout_requests SET status='en_attente' WHERE id=…;` puis
   l'admin peut revalider (nouveau `payment_ref`).
5. Tracer la décision : `INSERT INTO security_logs (event_type, user_id, details, created_at) VALUES ('payout_manual_fix', <admin_id>, '…', now());`

### Montant incohérent (`🚨`)

NGSER confirme un paiement avec un montant différent de l'attendu. Billet :
passé en `echec_paiement` et place libérée automatiquement. Retrait :
statut inchangé. Dans les deux cas : comparer avec le relevé NGSER, ne
rien rembourser ni valider avant d'avoir compris l'écart.

### NGSER indisponible

- Les achats échouent proprement (place libérée, message « service
  temporairement indisponible »).
- Les webhooks qui ne peuvent pas être vérifiés sont rattrapés par le
  cron. `expire_old_orphans` ne libère **rien** tant que NGSER ne répond pas.
- Communiquer aux orgas en cas d'événement le jour même.

### Cron reconcile en échec

- HTTP 403 : `RECONCILE_SECRET` différent entre Render et cron-job.org / GitHub.
- `skipped` à chaque appel pendant plus de 10 min : impossible (le bail expire
  seul) ; sinon vérifier la table `job_leases`.
- HTTP 5xx / timeout : API down (Render suspendu ? deploy en cours ?).
- Aucun run visible : workflow désactivé (cf. section Cron).

### Boot bloqué / migration en échec

`[Migration] ⚠️ … lock timeout` : une autre connexion tenait la table.
Redéployer. Si l'erreur est autre (SQL invalide), corriger la migration
dans `core/migrations.py` : ne jamais modifier une entrée déjà déployée,
ajouter une nouvelle entrée corrective en fin de liste.

### Compte compromis (PIN divulgué, téléphone volé, connexion inconnue)

1. Back-office → Utilisateurs (ou Équipe) → *Appareils* sur la ligne du compte →
   *Tout déconnecter* (journal : `sessions_revoked_by_admin`).
2. Staff : *Reset PIN* (PIN provisoire remis en personne) et, si le téléphone
   est en cause, *Réinit. 2FA*. Fan / organisateur : l'inviter à changer son PIN
   (« PIN oublié ») et à activer la double authentification (Sécurité du compte).
3. Organisateur : vérifier `payout_phone_changed` et les retraits `en_attente`
   avant toute validation.
L'utilisateur peut lui-même fermer un appareil ou tous les autres depuis
« Sécurité du compte » (`session_revoked`, `sessions_revoked`).

### Double authentification perdue (téléphone perdu, codes de secours épuisés)

- **Staff** : back-office → onglet Équipe → *Réinit. 2FA* sur la ligne de
  l'employé (sessions fermées ; il réactive la 2FA à sa prochaine connexion).
  Vérifier son identité AVANT (appel, en personne) : c'est le scénario
  classique de prise de compte par usurpation.
- **Admin** : se connecter avec un **code de secours** puis regénérer des codes.
  Sans code de secours, à la main sur Neon (console de production), après
  vérification hors ligne :
  `UPDATE users SET is_2fa_enabled = false, two_factor_secret = NULL,
  two_factor_recovery = NULL, two_factor_last_step = NULL,
  two_factor_enabled_at = NULL WHERE id = <id admin>;` puis
  `INSERT INTO security_logs (event_type, user_id, details, created_at) VALUES
  ('2fa_reset_manual', <id admin>, 'Réinitialisation manuelle Neon', now() AT TIME ZONE 'utc');`
  → la connexion suivante relance l'activation guidée.

### Fuite de secret

1. Révoquer / changer immédiatement la valeur (Render, Google, NGSER).
2. `SECRET_KEY` changée ⇒ jetons d'accès invalidés. Si les sessions elles-mêmes
   sont en cause (fuite de base, vol de jetons), les révoquer toutes, à la main
   sur Neon : `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'incident'
   WHERE revoked_at IS NULL;` ⇒ tout le monde se reconnecte.
3. Le repo est public : un secret commité doit être considéré comme
   compromis même après suppression du fichier ; réécrire l'historique
   n'annule pas l'exposition (forks, caches), la rotation si.
