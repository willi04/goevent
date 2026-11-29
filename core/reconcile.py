"""
core/reconcile.py
Réconciliation des paiements restés "en attente" (doc NGSER p.18).
Rattrape les webhooks perdus : interroge NGSER via check_payment_status
et traite le ticket / boost / pack FB comme l'aurait fait le webhook.
"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from core.ngser import check_payment_status
from utils.locks import lock_event_for_release
from utils.promo import release_promo_usage
from models.ticket import Ticket
from models.event import Event
from models.payment import Payment, JobLease

# Fenêtre de réconciliation : on ne touche pas un ticket trop récent
# (webhook peut être en route) ni trop vieux (abandonné).
GRACE_MINUTES = 15
MAX_AGE_HOURS = 24


NO_PROOF_DAYS = 7   # réponse NGSER illisible depuis 7 jours : libéré « sans preuve » (trace conservée)


def acquire_lease(db: Session, name: str, seconds: int) -> bool:
    """Prend le bail `name` s'il est libre ou expiré (atomique). False = une autre exécution tourne."""
    from sqlalchemy import text
    now = datetime.utcnow()
    db.execute(text("INSERT INTO job_leases (name, locked_until) VALUES (:n, NULL) ON CONFLICT (name) DO NOTHING"),
               {"n": name})
    got = db.execute(text(
        "UPDATE job_leases SET locked_until = :until WHERE name = :n "
        "AND (locked_until IS NULL OR locked_until < :now) RETURNING name"),
        {"n": name, "until": now + timedelta(seconds=seconds), "now": now}).first()
    db.commit()
    return got is not None


def release_lease(db: Session, name: str) -> None:
    try:
        db.rollback()
        db.query(JobLease).filter(JobLease.name == name).update({"locked_until": None})
        db.commit()
    except Exception as e:
        db.rollback()
        print(f"⚠️ Bail {name} : libération impossible ({e}), expiration automatique.")


async def reconcile_pending_payments(db: Session) -> dict:
    """
    Parcourt les tickets / boosts / packs FB 'en_attente_om' dans la fenêtre
    [15min .. 24h], vérifie leur statut réel chez NGSER, et les traite via
    la logique unifiée process_ngser_response (même code que le webhook).
    
    Retourne un résumé { checked, validated, failed, still_pending, errors,
                         boosts_processed, fbpacks_processed }.
    """
    from core.payment_processing import process_ngser_response
    from models.promotion import BoostOrder, FbAdPackage

    now = datetime.utcnow()
    floor_recent = now - timedelta(minutes=GRACE_MINUTES)
    floor_old = now - timedelta(hours=MAX_AGE_HOURS)

    summary = {
        "checked": 0, "validated": 0, "failed": 0,
        "still_pending": 0, "errors": 0,
        "boosts_processed": 0, "fbpacks_processed": 0,
    }

    # ─── 1. Tickets en attente ──────────────────────────────────────
    pending_tickets = (
        db.query(Ticket)
        .filter(
            Ticket.payment_status == "en_attente_om",
            Ticket.purchased_at <= floor_recent,
            Ticket.purchased_at >= floor_old,
        )
        .order_by(Ticket.purchased_at.asc())
        .limit(200)
        .all()
    )

    seen_orders = set()   # commande de N billets (lot 5.5) : un seul appel NGSER
    for ticket in pending_tickets:
        order_id = ticket.payment_ref
        if not order_id or order_id in seen_orders:
            continue
        seen_orders.add(order_id)

        summary["checked"] += 1

        try:
            http_code, data = await check_payment_status(order_id)
            code = str(data.get("code", ""))
            inner = data.get("data") or {}
            transaction_amount = inner.get("transaction_amount")

            result = process_ngser_response(
                db=db,
                order_id=order_id,
                code=code,
                transaction_amount=transaction_amount,
            )
        except Exception as e:
            # Une erreur DB sur 1 billet ne doit pas avorter tout le cron.
            db.rollback()
            print(f"❌ Réconciliation ticket : erreur {order_id} : {e}")
            summary["errors"] += 1
            continue

        action = result.get("action")
        if action == "validated":
            summary["validated"] += 1
        elif action in ("failed", "rejected_amount"):
            summary["failed"] += 1
        elif action == "pending":
            summary["still_pending"] += 1
        # "skipped" / "no_ticket" → idempotence, on ne compte pas

    # ─── 2. Boosts en attente (Chantier 17) ─────────────────────────
    pending_boosts = (
        db.query(BoostOrder)
        .filter(
            BoostOrder.status == "en_attente_om",
            BoostOrder.payment_ref.isnot(None),
            BoostOrder.created_at <= floor_recent,
            BoostOrder.created_at >= floor_old,
        )
        .limit(100)
        .all()
    )

    for boost in pending_boosts:
        try:
            http_code, data = await check_payment_status(boost.payment_ref)
            code = str(data.get("code", ""))
            inner = data.get("data") or {}
            transaction_amount = inner.get("transaction_amount")
            
            process_ngser_response(
                db=db,
                order_id=boost.payment_ref,
                code=code,
                transaction_amount=transaction_amount,
            )
            summary["boosts_processed"] += 1
        except Exception as e:
            print(f"❌ Réconciliation boost #{boost.id} : {e}")
            summary["errors"] += 1

    # ─── 3. Packs FB en attente (Chantier 17) ───────────────────────
    pending_packs = (
        db.query(FbAdPackage)
        .filter(
            FbAdPackage.status == "en_attente_om",
            FbAdPackage.payment_ref.isnot(None),
            FbAdPackage.created_at <= floor_recent,
            FbAdPackage.created_at >= floor_old,
        )
        .limit(100)
        .all()
    )

    for pack in pending_packs:
        try:
            http_code, data = await check_payment_status(pack.payment_ref)
            code = str(data.get("code", ""))
            inner = data.get("data") or {}
            transaction_amount = inner.get("transaction_amount")
            
            process_ngser_response(
                db=db,
                order_id=pack.payment_ref,
                code=code,
                transaction_amount=transaction_amount,
            )
            summary["fbpacks_processed"] += 1
        except Exception as e:
            print(f"❌ Réconciliation FB pack #{pack.id} : {e}")
            summary["errors"] += 1

    # ─── 4. Retraits B2C en cours (Chantier sécu webhook NGSER) ─────
    # Filtre payment_ref IS NOT NULL : les payouts historiques (avant la
    # migration ajoutant payment_ref) sont volontairement ignorés — admin
    # manuel uniquement pour cette population résiduelle.
    from models.payment import PayoutRequest
    summary["payouts_processed"] = 0
    # Filtre temporel sur processed_at (date validation admin) et NON created_at
    # (date demande orga). Cf commentaire migrations.py : sinon un retrait
    # validé >24h après création n'est jamais rattrapé.
    pending_payouts = (
        db.query(PayoutRequest)
        .filter(
            PayoutRequest.status == "en_cours",
            PayoutRequest.payment_ref.isnot(None),
            PayoutRequest.processed_at.isnot(None),
            PayoutRequest.processed_at <= floor_recent,
            PayoutRequest.processed_at >= floor_old,
        )
        .limit(100)
        .all()
    )

    for payout in pending_payouts:
        try:
            http_code, data = await check_payment_status(payout.payment_ref)
            code = str(data.get("code", ""))
            inner = data.get("data") or {}
            transaction_amount = inner.get("transaction_amount")

            process_ngser_response(
                db=db,
                order_id=payout.payment_ref,
                code=code,
                transaction_amount=transaction_amount,
            )
            summary["payouts_processed"] += 1
        except Exception as e:
            print(f"❌ Réconciliation payout #{payout.id} : {e}")
            summary["errors"] += 1
            
    print(f"🔄 Réconciliation terminée : {summary}")
    return summary


async def expire_old_orphans(db: Session, hours: int = 24) -> dict:
    """
    Purge les tickets / boosts / packs FB 'en_attente_om' trop vieux.
    On NE LES INTERROGE PLUS chez NGSER (économie d'appels), on libère direct.

    Ces orphelins existent typiquement parce que :
      - L'utilisateur a abandonné après l'initiate sans payer
      - Le webhook ET les retries de réconciliation ont tous échoué pendant 24h+

    Retourne { expired, boosts_expired, fbpacks_expired, errors }.
    """
    from models.promotion import BoostOrder, FbAdPackage

    floor = datetime.utcnow() - timedelta(hours=hours)

    summary = {"expired": 0, "boosts_expired": 0, "fbpacks_expired": 0, "errors": 0}

    # ─── 1. Tickets orphelins ───────────────────────────────────────
    from core.payment_processing import process_ngser_response

    orphan_tickets = (
        db.query(Ticket)
        .filter(
            Ticket.payment_status == "en_attente_om",
            Ticket.purchased_at < floor,
        )
        .order_by(Ticket.purchased_at.asc())
        .limit(100)
        .all()
    )

    checked = {}   # commande de N billets (lot 5.5) : un seul appel NGSER par order_id
    for ticket in orphan_tickets:
        # Dernier check NGSER AVANT libération : un fan débité dont le webhook
        # ET les 24h de reconcile ont raté ne doit pas perdre son billet.
        if ticket.payment_ref in checked:
            data = checked[ticket.payment_ref]
            if data is None:
                continue
        else:
            try:
                _, data = await check_payment_status(ticket.payment_ref)
            except Exception as e:
                print(f"⚠️ Orphelin #{ticket.id} : NGSER injoignable, report ({e})")
                checked[ticket.payment_ref] = None
                continue
            checked[ticket.payment_ref] = data
        last_code = str(data.get("code", ""))
        if last_code == "1":
            inner = data.get("data") or {}
            process_ngser_response(db, ticket.payment_ref, "1", inner.get("transaction_amount"))
            summary["late_validated"] = summary.get("late_validated", 0) + 1
            continue
        new_status = "expire_abandonne"
        if last_code == "":
            # Auth NGSER KO / réponse illisible : on ne tranche pas sans preuve… pendant 7 jours.
            # Avant : bloqué À VIE (19 billets de mai-juin encore « en attente » le 29/11).
            # Un paiement réel arrivé ensuite reste rattrapé (paiement tardif : réactivé ou remboursé).
            if ticket.purchased_at >= datetime.utcnow() - timedelta(days=NO_PROOF_DAYS):
                print(f"⚠️ Orphelin #{ticket.id} ({ticket.payment_ref}) : réponse NGSER illisible "
                      f"(clés={sorted(data.keys())[:6]}), nouvel essai au prochain passage.")
                continue
            new_status = "expire_sans_preuve"
        try:
            ticket = (
                db.query(Ticket)
                .filter(Ticket.id == ticket.id, Ticket.payment_status == "en_attente_om")
                .with_for_update()
                .first()
            )
            if not ticket:
                db.rollback()
                continue
            payment_record = (
                db.query(Payment)
                .filter(Payment.transaction_id == ticket.payment_ref, Payment.ticket_id == ticket.id)
                .first()
            ) or db.query(Payment).filter(Payment.transaction_id == ticket.payment_ref).first()
            ticket.payment_status = new_status
            if payment_record:
                payment_record.status = "expired"
            ev = lock_event_for_release(db, ticket.event_id)
            if ev:
                ev.seats_sold = max(0, ev.seats_sold - 1)
            release_promo_usage(db, ticket.id)  # Chantier 19.A
            db.commit()
            summary["expired"] += 1
            print(f"🧹 Orphelin ticket libéré : #{ticket.id} (créé {ticket.purchased_at}).")
        except Exception as e:
            db.rollback()
            print(f"❌ Erreur purge ticket #{ticket.id} : {e}")
            summary["errors"] += 1

    # ─── 2. Boosts orphelins (Chantier 17) ──────────────────────────
    orphan_boosts = (
        db.query(BoostOrder)
        .filter(
            BoostOrder.status == "en_attente_om",
            BoostOrder.created_at < floor,
        )
        .all()
    )

    for boost in orphan_boosts:
        verdict = await _orphan_verdict(boost.payment_ref, boost.created_at)
        if verdict == "wait":
            continue
        if verdict.startswith("paid:"):
            # Payé mais webhook et 24 h de réconciliation ratés : on active au lieu de perdre le boost
            process_ngser_response(db, boost.payment_ref, "1", verdict[5:] or None)
            summary["late_validated"] = summary.get("late_validated", 0) + 1
            continue
        try:
            boost.status = verdict
            db.commit()
            summary["boosts_expired"] += 1
            print(f"🧹 Orphelin boost expiré : #{boost.id} ({verdict})")
        except Exception as e:
            db.rollback()
            print(f"❌ Erreur purge boost #{boost.id} : {e}")
            summary["errors"] += 1

    # ─── 3. Packs FB orphelins (Chantier 17) ────────────────────────
    orphan_packs = (
        db.query(FbAdPackage)
        .filter(
            FbAdPackage.status == "en_attente_om",
            FbAdPackage.created_at < floor,
        )
        .all()
    )

    for pack in orphan_packs:
        verdict = await _orphan_verdict(pack.payment_ref, pack.created_at)
        if verdict == "wait":
            continue
        if verdict.startswith("paid:"):
            process_ngser_response(db, pack.payment_ref, "1", verdict[5:] or None)
            summary["late_validated"] = summary.get("late_validated", 0) + 1
            continue
        try:
            pack.status = verdict
            db.commit()
            summary["fbpacks_expired"] += 1
            print(f"🧹 Orphelin FB pack expiré : #{pack.id} ({verdict})")
        except Exception as e:
            db.rollback()
            print(f"❌ Erreur purge FB pack #{pack.id} : {e}")
            summary["errors"] += 1

    return summary


async def _orphan_verdict(order_id, created_at) -> str:
    """Dernier contrôle NGSER avant d'expirer un boost / pack FB (avant : expiré sans vérifier,
    un boost payé était perdu). « paid:<montant> », « wait » (sans preuve, < 7 j) ou le statut final."""
    try:
        _, data = await check_payment_status(order_id)
    except Exception as e:
        print(f"⚠️ Orphelin {order_id} : NGSER injoignable, report ({e})")
        return "wait"
    code = str(data.get("code", ""))
    if code == "1":
        amount = (data.get("data") or {}).get("transaction_amount")
        return "paid:" + ("" if amount is None else str(amount))
    if code == "":
        if created_at and created_at >= datetime.utcnow() - timedelta(days=NO_PROOF_DAYS):
            return "wait"
        return "expire_sans_preuve"
    return "expire_abandonne"
