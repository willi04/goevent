"""
core/payment_processing.py
Traitement unifié des réponses NGSER.
Source unique de vérité pour : webhook (validation directe) et cron (rattrapage).

Dispatch par préfixe order_id :
  EVT... ou legacy → ticket (achat billet)
  BST-...          → boost organisateur (Chantier 17)
  FBP-...          → pack Facebook Ads (Chantier 17)
"""
import math
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from utils.locks import lock_event_for_release
from utils.promo import confirm_promo_usage, release_promo_usage
from models.ticket import Ticket
from models.payment import Payment, PayoutRequest
from models.promotion import BoostOrder, FbAdPackage
from models.user import User
from models.event import Event


# Billets libérés (abandon, échec, délai) : un succès NGSER qui arrive APRÈS = paiement tardif
RELEASED_TICKET_STATUSES = ("echec_paiement", "expire_abandonne", "expire_sans_preuve", "echec_init_ngser")


def montant_lisible(value) -> Optional[float]:
    """Montant NGSER exploitable : nombre FINI, sinon None (absent, illisible, NaN, infini).
    Contrôle fail-closed : un statut 1 sans montant lisible n'est JAMAIS validé."""
    if value is None or isinstance(value, bool):
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _alerte_montant_absent(db, kind: str, order_id: str, value) -> dict:
    """Statut 1 sans montant lisible : ni validé ni libéré, nouvel essai à la prochaine réconciliation."""
    print(f"🚨 process_ngser {kind} : statut 1 SANS montant lisible {order_id} (reçu={value!r}) → laissé en attente.")
    try:
        from core.security import log_security_event
        log_security_event(db, "ngser_amount_missing", None, None, f"{kind} {order_id} montant={value!r}"[:500])
    except Exception:
        pass
    return {"action": "amount_missing", "order_id": order_id}


def process_ngser_response(
    db: Session,
    order_id: str,
    code: str,
    transaction_amount: Optional[int] = None,
) -> dict:
    """
    Logique unifiée. Idempotent. Dispatch par préfixe order_id.
    Codes NGSER : "1"=SUCCESS, "0"/"2"/"4"/"5"/"6"=FAIL, "3"=PENDING.
    """
    if not order_id:
        return {"action": "no_order_id"}

    try:
        if order_id.startswith("WD"):
            return _process_payout(db, order_id, code, transaction_amount)
        if order_id.startswith("BST-"):
            return _process_boost(db, order_id, code, transaction_amount)
        if order_id.startswith("FBP-"):
            return _process_fbpack(db, order_id, code, transaction_amount)
        return _process_ticket(db, order_id, code, transaction_amount)
    finally:
        # Les branches pending/skipped/ambiguous retournent SANS commit alors
        # qu'elles ont pris un SELECT ... FOR UPDATE. Dans la boucle reconcile
        # (async, plusieurs appels NGSER de 15s), ces verrous restaient tenus
        # jusqu'à la fin du cron → webhook du même billet bloqué. Toute mutation
        # légitime a déjà été commitée par la branche : rollback = libération seule.
        if db.in_transaction():
            db.rollback()


def _process_payout(db, order_id, code, transaction_amount=None):
    """
    Retrait organisateur (B2C). Idempotent (skip si déjà 'paye').
    Sur montant incohérent : ne touche PAS au statut (ni paye ni en_attente) —
    c'est de l'argent sortant, un écart suspect doit être investigué par un humain,
    pas tranché automatiquement dans un sens ou l'autre.
    """
    try:
        payout_id = int(str(order_id).split("-")[0].replace("WD", ""))
    except (TypeError, ValueError):
        return {"action": "invalid_order_id", "order_id": order_id}

    payout = (
        db.query(PayoutRequest)
        .filter(PayoutRequest.id == payout_id)
        .with_for_update()
        .first()
    )
    if not payout:
        return {"action": "no_payout", "payout_id": payout_id}

    if payout.status == "paye":
        return {"action": "skipped", "payout_id": payout.id, "current_status": payout.status}

    if code == "1":
        recu, attendu = montant_lisible(transaction_amount), montant_lisible(payout.amount)
        if recu is None or attendu is None:
            return _alerte_montant_absent(db, "PAYOUT", order_id, transaction_amount)
        if abs(recu - attendu) > 1:
            print(f"🚨 process_ngser PAYOUT : montant incohérent {order_id} reçu={recu} attendu={attendu}.")
            return {"action": "rejected_amount", "payout_id": payout.id,
                    "received": recu, "expected": attendu}

        payout.status = "paye"
        db.commit()
        print(f"✅💸 process_ngser PAYOUT : retrait {payout.id} validé.")
        return {"action": "validated", "payout_id": payout.id}

    if code in ("0", "2"):
        # Échec EXPLICITE (rejeté / solde insuffisant) : aucun argent sorti.
        payout.status = "en_attente"
        db.commit()
        print(f"❌ process_ngser PAYOUT : échec retrait {payout.id} (code={code}) → remis en attente.")
        return {"action": "failed", "payout_id": payout.id, "code": code}

    if code in ("4", "5", "6"):
        # NOT EXIST / TIMEOUT / INCONNU : issue indéterminée côté argent SORTANT.
        # Remettre en_attente ouvrait la porte à un 2e virement (nouveau WD order_id).
        # On laisse en_cours : investigation humaine (cf. docstring).
        print(f"🚨 process_ngser PAYOUT : statut ambigu retrait {payout.id} (code={code}) → reste en_cours, vérif manuelle.")
        return {"action": "ambiguous", "payout_id": payout.id, "code": code}

    return {"action": "pending", "payout_id": payout.id, "code": code}

def _process_ticket(db, order_id, code, transaction_amount=None):
    """Commande de 1 à N billets (lot 5.5) : tous les billets du même order_id
    sont validés ou libérés ENSEMBLE, contre UN montant NGSER (somme des Payment)."""
    tickets = (
        db.query(Ticket)
        .filter(Ticket.payment_ref == order_id)
        .order_by(Ticket.id)
        .with_for_update()
        .all()
    )
    if not tickets:
        return {"action": "no_ticket"}

    pending = [t for t in tickets if t.payment_status == "en_attente_om"]
    if not pending:
        released = [t for t in tickets if t.payment_status in RELEASED_TICKET_STATUSES]
        if code == "1" and released:
            return _process_late_ticket(db, order_id, released, transaction_amount)
        return {"action": "skipped", "current_status": tickets[0].payment_status}

    ids = [t.id for t in pending]
    payments = db.query(Payment).filter(Payment.transaction_id == order_id).all()
    by_ticket = {p.ticket_id: p for p in payments}

    def release(status, failure_reason=None):
        for t in pending:
            t.payment_status = status
            if failure_reason:
                t.failure_reason = failure_reason
            p = by_ticket.get(t.id)
            if p:
                p.status = "failed"
            release_promo_usage(db, t.id)
        ev = lock_event_for_release(db, pending[0].event_id)
        if ev:
            ev.seats_sold = max(0, ev.seats_sold - len(pending))

    if code == "1":
        # Fail-closed : montant NGSER lisible ET montant attendu (somme des Payment) obligatoires
        recu = montant_lisible(transaction_amount)
        attendu = montant_lisible(sum(float(p.amount or 0) for p in payments)) if payments else None
        if recu is None or attendu is None:
            return _alerte_montant_absent(db, "TICKET", order_id, transaction_amount)
        if abs(recu - attendu) > 1:
            release("echec_paiement")
            db.commit()
            print(f"🚨 process_ngser : montant incohérent {order_id} reçu={recu} attendu={attendu}.")
            return {"action": "rejected_amount", "received": recu, "expected": attendu}

        if _evenement_annule(db, pending[0].event_id):
            # Paiement abouti PENDANT ou APRÈS l'annulation (demande traitée) : aucun billet n'est
            # délivré pour un événement annulé → remboursement intégral, place et promo libérées.
            if not all(t.id in by_ticket for t in pending):
                return _alerte_montant_absent(db, "TICKET ANNULÉ", order_id, transaction_amount)
            for t in pending:
                release_promo_usage(db, t.id)
            ev = lock_event_for_release(db, pending[0].event_id)
            if ev:
                ev.seats_sold = max(0, (ev.seats_sold or 0) - len(pending))
            _rembourser_commande(db, order_id, pending, by_ticket, ev, recu, "cancelled_event_payment_refund",
                                 "Paiement reçu après l'annulation de l'événement")
            print(f"💸 process_ngser : {order_id} payé sur un événement annulé → {len(pending)} remboursement(s).")
            return {"action": "cancelled_event_refund", "ticket_ids": ids}

        for t in pending:
            t.payment_status = "paye"
            p = by_ticket.get(t.id)
            if p:
                p.status = "completed"
            confirm_promo_usage(db, t.id)
        db.commit()
        print(f"✅ process_ngser : {len(pending)} billet(s) validé(s) ({order_id}).")

        _envoyer_billets(db, pending, payments)
        return {"action": "validated", "ticket_id": ids[0], "ticket_ids": ids}

    if code in ("0", "2", "4", "5", "6"):
        reason = "insufficient_balance" if code == "2" else "cancelled" if code == "0" else "rejected"
        release("echec_paiement", reason)
        db.commit()
        print(f"❌ process_ngser : paiement échoué {order_id} (code={code}, {len(pending)} billet(s)).")
        return {"action": "failed", "code": code}

    return {"action": "pending", "code": code}

def _envoyer_billets(db, tickets, payments):
    """E-mail des billets payés (validation normale ou paiement tardif réactivé). Jamais bloquant :
    un échec SMTP est journalisé et relancé par core/mailer ; le billet reste dans « Mes billets »."""
    try:
        from core.email import envoyer_billet_email
        from core.email_verification import adresse_billets
        user = db.query(User).filter(User.id == tickets[0].user_id).first()
        event = db.query(Event).filter(Event.id == tickets[0].event_id).first()
        dest = adresse_billets(user)     # lot V : confirmée, sinon en attente (achat jamais bloqué)
        if dest and event:
            ids = {t.id for t in tickets}
            amount = sum(float(p.amount or 0) for p in payments if p.ticket_id in ids)
            envoyer_billet_email(
                email_client=dest,
                nom_client=user.full_name or "",
                ticket=tickets[0],
                event=event,
                amount=int(amount),
                tickets=tickets,
            )
    except Exception as e:
        print(f"⚠️ Envoi email billet échoué (non bloquant) : {type(e).__name__}: {e}")


def _process_late_ticket(db, order_id, released, transaction_amount):
    """Succès NGSER sur une commande DÉJÀ libérée (abandon, échec, délai) : le fan est débité.
    Décision CTO (29/11) : billets réactivés s'il reste les places et que l'événement n'a pas
    commencé ; sinon remboursement intégral (montant débité) créé pour l'admin. Idempotent :
    les billets quittent les statuts « libérés » dans les deux cas."""
    from core.security import log_security_event

    payments = db.query(Payment).filter(Payment.transaction_id == order_id).all()
    by_ticket = {p.ticket_id: p for p in payments}
    recu = montant_lisible(transaction_amount)
    attendu = montant_lisible(sum(float(by_ticket[t.id].amount or 0) for t in released if t.id in by_ticket)) \
        if all(t.id in by_ticket for t in released) else None
    if recu is None or attendu is None:
        return _alerte_montant_absent(db, "TICKET TARDIF", order_id, transaction_amount)
    if abs(recu - attendu) > 1:
        print(f"🚨 process_ngser TARDIF : montant incohérent {order_id} reçu={recu} attendu={attendu} → vérification manuelle.")
        log_security_event(db, "late_payment_amount_mismatch", None, released[0].user_id,
                           f"{order_id} reçu={recu} attendu={attendu}")
        return {"action": "rejected_amount", "late": True, "received": recu, "expected": attendu}

    n = len(released)
    event = db.query(Event).filter(Event.id == released[0].event_id).with_for_update().first()
    peut_reactiver = (
        event is not None and event.is_active
        and (event.event_date is None or event.event_date > datetime.utcnow())
        and (event.total_seats is None or (event.seats_sold or 0) + n <= event.total_seats)
    )
    ids = [t.id for t in released]
    if peut_reactiver:
        for t in released:
            t.payment_status = "paye"
            t.failure_reason = None
            by_ticket[t.id].status = "completed"
        event.seats_sold = (event.seats_sold or 0) + n
        db.commit()
        log_security_event(db, "late_payment_reinstated", None, released[0].user_id,
                           f"{order_id} : {n} billet(s) réactivé(s), {int(recu)} FCFA")
        print(f"✅⏰ process_ngser : paiement tardif {order_id} → {n} billet(s) réactivé(s).")
        _envoyer_billets(db, released, payments)     # le fan n'avait reçu aucun billet
        return {"action": "late_reinstated", "ticket_ids": ids}

    _rembourser_commande(db, order_id, released, by_ticket, event, recu, "late_payment_refund",
                         "Paiement reçu après libération de la place")
    print(f"💸⏰ process_ngser : paiement tardif {order_id} → {n} remboursement(s) à effectuer.")
    return {"action": "late_refund", "ticket_ids": ids}


def _evenement_annule(db, event_id) -> bool:
    """Annulation ACCEPTÉE par l'admin (demande « traite »). Un événement seulement retiré du site
    (is_active = False, lot 5) n'est pas annulé : ses billets restent valables."""
    from models.partner import CancellationRequest
    return db.query(CancellationRequest.id).filter(
        CancellationRequest.event_id == event_id, CancellationRequest.status == "traite",
    ).first() is not None


def _rembourser_commande(db, order_id, tickets, by_ticket, event, recu, log_type, note):
    """Fan débité sans billet délivrable : une demande de remboursement INTÉGRAL (montant débité,
    frais compris) par billet, à verser par l'admin. Commit ici (process_ngser_response finit par rollback)."""
    from models.refund import RefundRequest
    from core.security import log_security_event

    user = db.query(User).filter(User.id == tickets[0].user_id).first()
    for t in tickets:
        p = by_ticket[t.id]
        db.add(RefundRequest(
            ticket_id=t.id, user_id=t.user_id, event_id=t.event_id,
            event_title=(event.title if event else "Événement")[:500],
            amount=float(p.amount or 0),
            phone_number=((user.orange_money or user.phone_number) if user else "")[:20] or "inconnu",
            status="a_rembourser",
            admin_note=f"{note} ({order_id}) : remboursement intégral.",
        ))
        t.payment_status = "annule_rembourse_en_attente"
        p.status = "refund_pending"
    db.commit()
    log_security_event(db, log_type, None, tickets[0].user_id,
                       f"{order_id} : {len(tickets)} remboursement(s) créé(s), {int(recu)} FCFA")


def _paiement_tardif_promo(db, nature, order_id, organizer_id, attendu, transaction_amount):
    """Lot M3 : NGSER confirme un boost / pack déjà clos (échec, abandon) : l'organisateur est débité
    sans rien recevoir. Avant : « skipped » sans trace. Activation ou remboursement à la main ;
    une seule trace par commande (les webhooks répétés ne la dupliquent pas)."""
    from core.security import log_security_event
    from models.user import SecurityLog
    deja = db.query(SecurityLog.id).filter(SecurityLog.event_type == "promo_late_payment",
                                           SecurityLog.details.like("%" + order_id + "%")).first()
    if not deja:
        print(f"🚨 process_ngser {nature} : paiement tardif {order_id} sur une commande close → traitement manuel.")
        log_security_event(db, "promo_late_payment", None, organizer_id,
                           f"{nature} {order_id} : payé après clôture (reçu {transaction_amount}, attendu {attendu}) : "
                           f"activer ou rembourser")
    return {"action": "late_payment_manual", "order_id": order_id}


def _process_boost(db, order_id, code, transaction_amount=None):
    boost = (
        db.query(BoostOrder)
        .filter(BoostOrder.payment_ref == order_id)
        .with_for_update()
        .first()
    )
    if not boost:
        return {"action": "no_boost", "order_id": order_id}

    if boost.status != "en_attente_om":
        if code == "1" and boost.status in ("echec_paiement", "expire_abandonne", "expire_sans_preuve"):
            return _paiement_tardif_promo(db, "BOOST", order_id, boost.organizer_id, boost.amount_fcfa, transaction_amount)
        return {"action": "skipped", "boost_id": boost.id, "current_status": boost.status}

    if code == "3":
        return {"action": "pending", "boost_id": boost.id}

    if code in ("0", "2", "4", "5", "6"):
        boost.status = "echec_paiement"
        db.commit()
        print(f"❌ process_ngser BOOST : échec {order_id} (code={code}).")
        return {"action": "failed", "boost_id": boost.id, "code": code}

    if code == "1":
        recu, attendu = montant_lisible(transaction_amount), montant_lisible(boost.amount_fcfa)
        if recu is None or attendu is None:
            return _alerte_montant_absent(db, "BOOST", order_id, transaction_amount)
        if abs(recu - attendu) > 1:
            boost.status = "echec_paiement"
            db.commit()
            print(f"🚨 BOOST : montant incohérent {order_id} reçu={recu} attendu={attendu}.")
            return {"action": "rejected_amount", "boost_id": boost.id,
                    "received": recu, "expected": attendu}

        now = datetime.utcnow()
        # Lot M3 : un boost déjà actif sur l'événement → le nouveau commence à sa fin (avant : deux
        # boosts superposés, la durée du second était perdue)
        fin_actuelle = db.query(func.max(BoostOrder.ends_at)).filter(
            BoostOrder.event_id == boost.event_id, BoostOrder.status == "actif",
            BoostOrder.id != boost.id, BoostOrder.ends_at > now).scalar()
        debut = max(now, fin_actuelle) if fin_actuelle else now
        boost.status = "actif"
        boost.starts_at = debut
        boost.ends_at = debut + timedelta(days=boost.duration_days)
        db.commit()
        print(f"✅ process_ngser BOOST : boost {boost.id} activé jusqu'au {boost.ends_at}.")
        return {"action": "validated", "boost_id": boost.id}

    return {"action": "pending", "boost_id": boost.id, "code": code}


def _process_fbpack(db, order_id, code, transaction_amount=None):
    pack = (
        db.query(FbAdPackage)
        .filter(FbAdPackage.payment_ref == order_id)
        .with_for_update()
        .first()
    )
    if not pack:
        return {"action": "no_fbpack", "order_id": order_id}

    if pack.status != "en_attente_om":
        if code == "1" and pack.status in ("echec_paiement", "expire_abandonne", "expire_sans_preuve"):
            return _paiement_tardif_promo(db, "FBPACK", order_id, pack.organizer_id, pack.total_paid_fcfa, transaction_amount)
        return {"action": "skipped", "fbpack_id": pack.id, "current_status": pack.status}

    if code == "3":
        return {"action": "pending", "fbpack_id": pack.id}

    if code in ("0", "2", "4", "5", "6"):
        pack.status = "echec_paiement"
        db.commit()
        print(f"❌ process_ngser FBPACK : échec {order_id} (code={code}).")
        return {"action": "failed", "fbpack_id": pack.id, "code": code}

    if code == "1":
        recu, attendu = montant_lisible(transaction_amount), montant_lisible(pack.total_paid_fcfa)
        if recu is None or attendu is None:
            return _alerte_montant_absent(db, "FBPACK", order_id, transaction_amount)
        if abs(recu - attendu) > 1:
            pack.status = "echec_paiement"
            db.commit()
            print(f"🚨 FBPACK : montant incohérent {order_id} reçu={recu} attendu={attendu}.")
            return {"action": "rejected_amount", "fbpack_id": pack.id,
                    "received": recu, "expected": attendu}

        pack.status = "paye_attente_cm"
        db.commit()
        print(f"✅ process_ngser FBPACK : pack {pack.id} payé, en attente du CM.")
        return {"action": "validated", "fbpack_id": pack.id}

    return {"action": "pending", "fbpack_id": pack.id, "code": code}
