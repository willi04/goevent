"""
core/migrations.py
Migrations runtime idempotentes (Neon, pas d'Alembic — cf TECH_Core).

POURQUOI CE FICHIER
─────────────────────────────────────────────────────────────
SQLAlchemy `Base.metadata.create_all()` crée les tables MANQUANTES mais ne
propage JAMAIS les changements de colonnes sur tables existantes. Toute
nouvelle Column sur un modèle déjà déployé doit avoir son ALTER TABLE ici,
sinon le code prod va tenter de lire/écrire une colonne inexistante → 500.

RÈGLES
─────────────────────────────────────────────────────────────
1. CHAQUE instruction DOIT être idempotente : `IF NOT EXISTS` obligatoire
   pour ADD COLUMN / CREATE INDEX, `IF EXISTS` pour DROP. Une migration
   doit pouvoir être rejouée 100 fois sans effet ni erreur.
2. Pas de DELETE/UPDATE de données ici. Ce fichier ne fait QUE des DDL
   (structure). Les backfills de données vont dans des scripts ad-hoc
   exécutés manuellement, jamais au boot.
3. JAMAIS retirer une entrée passée. On AJOUTE à la fin de la liste, on
   ne ré-organise pas. L'ordre de la liste est l'historique chronologique
   du schéma.
4. Échec non bloquant : si une migration plante (typiquement réseau),
   on log et on continue — le backend doit pouvoir démarrer même si une
   migration optionnelle échoue. Re-tentée au prochain boot.

USAGE
─────────────────────────────────────────────────────────────
Appelé une fois depuis main.py après Base.metadata.create_all() :

    from core.migrations import run_migrations
    run_migrations()

Pour ajouter une migration : append à la liste MIGRATIONS, déployer.
Pour la rejouer manuellement : aussi exécutable en console Neon (les
instructions sont du SQL standard portable).
"""
from sqlalchemy import text

from core.database import engine


# Liste chronologique des migrations DDL. Append-only.
# Format : (description_courte, sql_idempotent)
MIGRATIONS = [
    # ──────────────────────────────────────────────────────────
    # Sécurisation webhook NGSER : persister l'order_id WD{id}-{uuid}
    # des retraits B2C pour que le cron reconcile puisse interroger
    # NGSER sans avoir à le reforger (UUID aléatoire, impossible sinon).
    # Déjà exécutée manuellement en sandbox via console Neon — laissée
    # ici pour synchroniser tout nouvel environnement (prod, dev local).
    # IF NOT EXISTS garantit l'idempotence si déjà appliquée.
    # ──────────────────────────────────────────────────────────
    (
        "payout_requests.payment_ref",
        "ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS payment_ref VARCHAR",
    ),
    (
        "payout_requests.payment_ref (index)",
        "CREATE INDEX IF NOT EXISTS ix_payout_requests_payment_ref "
        "ON payout_requests (payment_ref)",
    ),
    (
        "payout_requests.processed_at",
        "ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS processed_at TIMESTAMP",
    ),
    (
        "payout_requests.processed_at (index)",
        "CREATE INDEX IF NOT EXISTS ix_payout_requests_processed_at "
        "ON payout_requests (processed_at)",
    ),
   (
        "tickets.failure_reason",
        "ALTER TABLE tickets ADD COLUMN IF NOT EXISTS failure_reason VARCHAR(50)",
    ),
    # ──────────────────────────────────────────────────────────
    # Audit oct. 2026 — index chemins chauds (aucun n'existait) :
    # - tickets.payment_ref : lookup FOR UPDATE webhook + reconcile
    # - tickets(event_id, payment_status) : stats scan, cagnotte, listes orga
    # - tickets.user_id : /tickets/my, limite 3 réservations
    # - payments.transaction_id / ticket_id : _process_ticket, cagnotte
    # - security_logs(user_id, created_at) : lu à CHAQUE requête authentifiée
    #   (SessionManager.verify_session) → seq scan croissant sans cet index.
    # ──────────────────────────────────────────────────────────
    (
        "tickets.payment_ref (index)",
        "CREATE INDEX IF NOT EXISTS ix_tickets_payment_ref ON tickets (payment_ref)",
    ),
    (
        "tickets(event_id, payment_status) (index)",
        "CREATE INDEX IF NOT EXISTS ix_tickets_event_status ON tickets (event_id, payment_status)",
    ),
    (
        "tickets.user_id (index)",
        "CREATE INDEX IF NOT EXISTS ix_tickets_user_id ON tickets (user_id)",
    ),
    (
        "payments.transaction_id (index)",
        "CREATE INDEX IF NOT EXISTS ix_payments_transaction_id ON payments (transaction_id)",
    ),
    (
        "payments.ticket_id (index)",
        "CREATE INDEX IF NOT EXISTS ix_payments_ticket_id ON payments (ticket_id)",
    ),
    (
        "security_logs(user_id, created_at) (index)",
        "CREATE INDEX IF NOT EXISTS ix_security_logs_user_created "
        "ON security_logs (user_id, created_at DESC)",
    ),
    # ──────────────────────────────────────────────────────────
    # Invitations digitales (oct. 2026) : événements privés jamais listés ni
    # vendus. DEFAULT constant → ajout instantané (métadonnée, PG ≥ 11), les
    # événements existants restent "public". Toute requête Event lit cette
    # colonne : à exécuter AVANT le déploiement si possible (cf. docs/07).
    # ──────────────────────────────────────────────────────────
    (
        "events.visibility",
        "ALTER TABLE events ADD COLUMN IF NOT EXISTS visibility VARCHAR(10) NOT NULL DEFAULT 'public'",
    ),
    # Invitations 2.1 : pass papier + vérification manuelle hors ligne (4 derniers chiffres)
    (
        "event_guests.paper",
        "ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS paper BOOLEAN NOT NULL DEFAULT false",
    ),
    (
        "event_guests.phone4_salt",
        "ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS phone4_salt VARCHAR(32)",
    ),
    (
        "event_guests.phone4_hash",
        "ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS phone4_hash VARCHAR(64)",
    ),
    # Invitations 2.2 : commande figée (instantané du catalogue). Un seul ALTER = un seul verrou.
    # invitation_packs est lue par toutes les routes invitations (quota) : à exécuter AVANT le push.
    (
        "invitation_packs (commande figée)",
        "ALTER TABLE invitation_packs "
        "ADD COLUMN IF NOT EXISTS formula_id INTEGER, "
        "ADD COLUMN IF NOT EXISTS formula_name VARCHAR(80), "
        "ADD COLUMN IF NOT EXISTS catalog_pack_id INTEGER, "
        "ADD COLUMN IF NOT EXISTS custom BOOLEAN NOT NULL DEFAULT false, "
        "ADD COLUMN IF NOT EXISTS offered BOOLEAN NOT NULL DEFAULT false, "
        "ADD COLUMN IF NOT EXISTS unit_price INTEGER, "
        "ADD COLUMN IF NOT EXISTS options_total INTEGER, "
        "ADD COLUMN IF NOT EXISTS discount_kind VARCHAR(10), "
        "ADD COLUMN IF NOT EXISTS discount_code_id INTEGER, "
        "ADD COLUMN IF NOT EXISTS discount_amount INTEGER, "
        "ADD COLUMN IF NOT EXISTS agents_included INTEGER, "
        "ADD COLUMN IF NOT EXISTS features JSONB, "
        "ADD COLUMN IF NOT EXISTS amount_ht INTEGER, "
        "ADD COLUMN IF NOT EXISTS amount_vat INTEGER, "
        "ADD COLUMN IF NOT EXISTS vat_rate_bp INTEGER, "
        "ADD COLUMN IF NOT EXISTS snapshot JSONB",
    ),
    # ── Lot 4.5 — équipe commerciale. users / private_event_settings / invitation_packs
    # sont lues par des routes chaudes : ces ALTER sont exécutés À LA MAIN sur Neon AVANT
    # le push (docs/07) ; ici ils ne servent qu'aux bases neuves (no-op en prod).
    (
        "users.sales_code + must_change_pin",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS sales_code VARCHAR(20), "
        "ADD COLUMN IF NOT EXISTS must_change_pin BOOLEAN NOT NULL DEFAULT false",
    ),
    (
        "uq_users_sales_code",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_sales_code ON users (upper(sales_code)) WHERE sales_code IS NOT NULL",
    ),
    (
        "private_event_settings.owner_id (portefeuille)",
        "ALTER TABLE private_event_settings ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id), "
        "ADD COLUMN IF NOT EXISTS source_quote_id INTEGER",
    ),
    (
        "ix_private_event_settings_owner_id",
        "CREATE INDEX IF NOT EXISTS ix_private_event_settings_owner_id ON private_event_settings (owner_id)",
    ),
    (
        "invitation_packs (devis + commission figés)",
        "ALTER TABLE invitation_packs ADD COLUMN IF NOT EXISTS quote_id INTEGER, "
        "ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id), "
        "ADD COLUMN IF NOT EXISTS commission_base_fcfa INTEGER, "
        "ADD COLUMN IF NOT EXISTS commission_rate_bp INTEGER",
    ),
    (
        "uq_invitation_packs_quote",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_invitation_packs_quote ON invitation_packs (quote_id) WHERE quote_id IS NOT NULL",
    ),
    (
        "commissions : montants en entiers FCFA",
        "DO $$ BEGIN "
        "IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'commissions' "
        "AND column_name = 'amount_fcfa' AND data_type <> 'integer') THEN "
        "ALTER TABLE commissions ALTER COLUMN base_amount_fcfa TYPE INTEGER USING round(base_amount_fcfa)::int, "
        "ALTER COLUMN amount_fcfa TYPE INTEGER USING round(amount_fcfa)::int; "
        "END IF; END $$",
    ),
    (
        "commissions.period + paid_ref",
        "ALTER TABLE commissions ADD COLUMN IF NOT EXISTS period VARCHAR(7), "
        "ADD COLUMN IF NOT EXISTS paid_ref VARCHAR(80)",
    ),
    (
        "uq_commissions_source",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_commissions_source ON commissions (source_type, source_id)",
    ),
    # ── Lot 5 — événements : désactivation motivée + index de la liste publique.
    # events est lue partout : ALTER exécuté À LA MAIN sur Neon AVANT le push (docs/07).
    (
        "events.deactivated_* (désactivation motivée)",
        "ALTER TABLE events ADD COLUMN IF NOT EXISTS deactivated_reason VARCHAR(300), "
        "ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMP, "
        "ADD COLUMN IF NOT EXISTS deactivated_by INTEGER",
    ),
    (
        "tickets : tarif, bénéficiaire, envoi (achat multiple, lot 5.5)",
        "ALTER TABLE tickets ADD COLUMN IF NOT EXISTS tier_name VARCHAR(80), "
        "ADD COLUMN IF NOT EXISTS holder_label VARCHAR(40), "
        "ADD COLUMN IF NOT EXISTS shared_at TIMESTAMP",
    ),
    (
        "ix_events_public_date",
        "CREATE INDEX IF NOT EXISTS ix_events_public_date ON events (event_date) WHERE visibility = 'public'",
    ),
    # ── Inscription libre (FONEJ, livraison 1). private_event_settings (pass public, scanner)
    # et event_guests (scan) sont lues par des routes chaudes : ALTER exécuté À LA MAIN sur
    # Neon AVANT le push (docs/07). Ici pour les bases de test / nouvelles installations.
    (
        "private_event_settings.signup_* (inscription libre)",
        "ALTER TABLE private_event_settings ADD COLUMN IF NOT EXISTS signup_slug VARCHAR(40), "
        "ADD COLUMN IF NOT EXISTS signup_open BOOLEAN NOT NULL DEFAULT false, "
        "ADD COLUMN IF NOT EXISTS signup_category VARCHAR(40), "
        "ADD COLUMN IF NOT EXISTS signup_max INTEGER, "
        "ADD COLUMN IF NOT EXISTS signup_until TIMESTAMP",
    ),
    (
        "uq_private_event_settings_signup_slug",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_private_event_settings_signup_slug "
        "ON private_event_settings (signup_slug) WHERE signup_slug IS NOT NULL",
    ),
    (
        "event_guests.source (inscription libre)",
        "ALTER TABLE event_guests ADD COLUMN IF NOT EXISTS source VARCHAR(10)",
    ),
    # ── Séances multi-jours (FONEJ, livraison 2). guest_checkins est écrite à chaque scan :
    # ALTER exécuté À LA MAIN sur Neon AVANT le push (docs/07). event_sessions : create_all.
    (
        "guest_checkins.session_id + reentry (séances)",
        "ALTER TABLE guest_checkins ADD COLUMN IF NOT EXISTS session_id INTEGER, "
        "ADD COLUMN IF NOT EXISTS reentry BOOLEAN NOT NULL DEFAULT false",
    ),
    # ── Lot 6 étape 4 : stockage photo client / logo sur invitation_design.
    # Table créée par create_all (lot 6.1) ; ces colonnes s'ajoutent après coup
    # → ALTER idempotent ici (règle du fichier). Octets binaires (BYTEA).
    (
        "invitation_design.photo_data (lot 6)",
        "ALTER TABLE invitation_design ADD COLUMN IF NOT EXISTS photo_data BYTEA, "
        "ADD COLUMN IF NOT EXISTS photo_mime VARCHAR(40), "
        "ADD COLUMN IF NOT EXISTS photo_sha VARCHAR(64)",
    ),
    (
        "invitation_design.logo_data (lot 6)",
        "ALTER TABLE invitation_design ADD COLUMN IF NOT EXISTS logo_data BYTEA, "
        "ADD COLUMN IF NOT EXISTS logo_mime VARCHAR(40), "
        "ADD COLUMN IF NOT EXISTS logo_sha VARCHAR(64)",
    ),
    # ── Lot 6 : type d'événement (mariage, conférence…) : pilote l'écran du back-office.
    # Table lue par le pass invité (route chaude) → ALTER exécuté à la main sur Neon AVANT le push.
    (
        "private_event_settings.event_type (lot 6)",
        "ALTER TABLE private_event_settings ADD COLUMN IF NOT EXISTS event_type VARCHAR(30)",
    ),
    # ── Envoi par l'équipe (staff « envoi ») : même table, même règle → ALTER à la main AVANT le push.
    (
        "private_event_settings.send_requested_at (envoi équipe)",
        "ALTER TABLE private_event_settings ADD COLUMN IF NOT EXISTS send_requested_at TIMESTAMP, "
        "ADD COLUMN IF NOT EXISTS send_requested_by INTEGER REFERENCES users(id)",
    ),
    # ── Flux d'argent (29/11) : numéro de réception figé sur la demande de retrait.
    # Table lue par le tableau de bord orga et le back-office → ALTER à la main sur Neon AVANT le push.
    (
        "payout_requests.phone_number (flux d'argent)",
        "ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS phone_number VARCHAR(20)",
    ),
    # ── Double authentification (29/11) : anti-rejeu, codes de secours, date d'activation.
    # Table users = route chaude (chaque requête authentifiée) → ALTER à la main sur Neon AVANT le push.
    (
        "users.two_factor_* (double authentification)",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_last_step INTEGER, "
        "ADD COLUMN IF NOT EXISTS two_factor_recovery TEXT, "
        "ADD COLUMN IF NOT EXISTS two_factor_enabled_at TIMESTAMP",
    ),
    # Lot C (exemples) : colonne lue par toutes les routes events → exécutée à la main sur Neon
    # AVANT le push (docs/07). Ici : filet idempotent.
    (
        "events.is_demo (événements d'exemple)",
        "ALTER TABLE events ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false",
    ),
    # Lot H2 : ventes suspendues (colonne lue par toutes les routes events → ALTER à la main
    # sur Neon AVANT le push ; ici : filet idempotent)
    (
        "events.sales_paused (ventes suspendues)",
        "ALTER TABLE events ADD COLUMN IF NOT EXISTS sales_paused BOOLEAN NOT NULL DEFAULT false",
    ),
    # Lot K : fin des ventes réglable (events lue partout → ALTER à la main sur Neon AVANT le push)
    (
        "events.sales_end_offset_min (fin des ventes)",
        "ALTER TABLE events ADD COLUMN IF NOT EXISTS sales_end_offset_min INTEGER",
    ),
    # Lot V : vérification des adresses e-mail (table users lue partout → ALTER à la main sur Neon
    # AVANT le push ; ici : filet idempotent)
    (
        "users.pending_email + email_verified_at (vérification e-mail)",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(254), "
        "ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMP",
    ),
    # Lot L : avance sur recettes (colonne lue par les routes de retrait → ALTER à la main sur
    # Neon AVANT le push ; ici : filet idempotent)
    (
        "payout_requests.kind (solde / avance)",
        "ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'solde'",
    ),
    # Lot H1 : refus d'une demande d'annulation (table peu lue : migration au démarrage)
    (
        "cancellation_requests.admin_note + decided_* (refus motivé)",
        "ALTER TABLE cancellation_requests ADD COLUMN IF NOT EXISTS admin_note TEXT, "
        "ADD COLUMN IF NOT EXISTS decided_at TIMESTAMP, ADD COLUMN IF NOT EXISTS decided_by INTEGER",
    ),
]


def run_migrations() -> dict:
    """
    Exécute toutes les migrations dans l'ordre.
    Échec non bloquant : log + continue, retentée au boot suivant.
    Retourne un résumé { ok, skipped, failed } pour visibilité au démarrage.
    """
    summary = {"ok": 0, "failed": 0}

    # 1 transaction PAR migration. Avant : une seule transaction pour toute la
    # liste → en PostgreSQL, un échec met la transaction en état "aborted",
    # toutes les suivantes échouent et le COMMIT final devient un ROLLBACK
    # silencieux (y compris des migrations loguées "OK"). Règle 4 violée.
    #
    # lock_timeout : ADD COLUMN IF NOT EXISTS prend un ACCESS EXCLUSIVE lock
    # MÊME si la colonne existe. Au deploy Render, l'ancienne instance peut
    # tenir une transaction ouverte (cron reconcile) → l'ALTER attend sans fin,
    # et toutes les requêtes sur la table s'empilent derrière = outage + boot
    # bloqué. 5s max puis échec non bloquant, retenté au boot suivant.
    for label, stmt in MIGRATIONS:
        try:
            with engine.begin() as conn:
                conn.execute(text("SET LOCAL lock_timeout = '5s'"))
                conn.execute(text(stmt))
            summary["ok"] += 1
            print(f"[Migration] OK — {label}")
        except Exception as e:
            summary["failed"] += 1
            print(f"[Migration] ⚠️  Échec non bloquant — {label} : {e}")

    print(f"[Migration] Terminé : {summary}")
    return summary
