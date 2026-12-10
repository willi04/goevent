"""
api/admin.py
Routeur administration transverse : stats globales, gestion users/events/partners,
validation des retraits (appel NGSER B2C), demandes d'annulation, logs de sécurité.
Toutes les routes exigent role == "admin".
"""
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import func
from sqlalchemy.orm import Session
from pydantic import BaseModel, Field

from datetime import datetime
from core.database import get_db
from core.security import log_security_event
from core.auth_sessions import revoke_all
from core.ngser import create_withdrawal_session
from core.limiter import limiter, user_key
from models.event import Event
from models.ticket import Ticket
from models.user import User, SecurityLog
from models.payment import Payment, PayoutRequest
from models.partner import PartnerRequest, CancellationRequest

from core.permissions import (
    get_current_admin,
    normalize_role,
    require_staff_function,
)

router = APIRouter()


# ── STATS GLOBALES (filtrées selon le profil) ───────────────────
@router.get("/admin/diagnostics/client-ip")
@limiter.limit("10/minute")
def diag_client_ip(request: Request, admin: User = Depends(get_current_admin)):
    """Choix de CLIENT_IP_STRATEGY (docs/07) : en-têtes IP vus par l'API pour CETTE requête.
    Admin uniquement ; rien n'est stocké."""
    from core.client_ip import diagnostics
    return diagnostics(request)


@router.get("/admin/global-stats")
def admin_global_stats(db: Session = Depends(get_db),
                       current_user: User = Depends(require_staff_function("commercial", "cm", "designer"))):
    """
    Stats dashboard. Filtre selon profil (admin / commercial / cm / designer).
    Refuse fan/organizer/agent.
    Renvoie uniquement les champs autorisés pour le profil.
    Le frontend affiche dynamiquement les cartes correspondantes.
    """
    role = normalize_role(current_user.role)
    fn = current_user.staff_function

    # Imports locaux pour éviter les cycles
    from models.cms import HomepageContent
    from models.social import Feedback

    stats = {}

    # Champ commun à tous : events actifs
    stats["total_events"] = db.query(Event).filter(Event.is_active == True).count()

    # Champs admin & commercial (vision business globale)
    if role == "admin" or fn == "commercial":
        stats["total_users"] = db.query(User).filter(User.role.in_(["fan", "organizer"])).count()
        stats["total_orgas"] = db.query(User).filter(User.role == "organizer").count()
        stats["total_tickets"] = db.query(Ticket).filter(Ticket.payment_status == "paye").count()

    # Champs admin uniquement (financier sensible)
    if role == "admin":
        stats["revenue_net"] = round(
            db.query(func.sum(Payment.platform_fee))
              .filter(Payment.status == "completed").scalar() or 0, 2
        )
        stats["ca_total"] = round(
            db.query(func.sum(Payment.amount))
              .filter(Payment.status == "completed").scalar() or 0, 2
        )
        stats["pending_payouts"] = db.query(PayoutRequest).filter(
            PayoutRequest.status == "en_attente"
        ).count()

    # Champs CM & designer (visuels)
    if role == "admin" or fn in ("cm", "designer"):
        stats["slides_active"] = db.query(HomepageContent).filter(
            HomepageContent.is_active == True
        ).count()

    # Champ CM (modération communautaire)
    if role == "admin" or fn == "cm":
        stats["feedbacks_new"] = db.query(Feedback).filter(
            Feedback.status == "nouveau"
        ).count()

    return stats


# ── USERS ───────────────────────────────────────────────────────
@router.get("/admin/users")
def admin_list_users(db: Session = Depends(get_db),
                     current_user: User = Depends(get_current_admin)):
    # Admin uniquement (lot 4.5) : liste complète des comptes (téléphones, e-mails).
    users = db.query(User).order_by(User.created_at.desc()).all()
    from models.advance import AdvanceAgreement
    avances = {a.organizer_id: a for a in db.query(AdvanceAgreement).all()}   # lot L, une requête
    return [{
        "id": u.id, "name": u.full_name, "phone": u.phone_number,
        "email": u.email, "role": u.role, "is_active": u.is_active,
        "org_name": u.org_name, "org_type": u.org_type,
        "created_at": u.created_at,
        "advance": ({"rate_pct": avances[u.id].rate_pct, "cap_fcfa": avances[u.id].cap_fcfa}
                    if u.id in avances else None),
    } for u in users]


# ── AVANCE SUR RECETTES (lot L) ─────────────────────────────────
class AdvanceAgreementIn(BaseModel):
    rate_pct: int = Field(..., ge=1, le=100)
    cap_fcfa: int = Field(..., ge=1000, le=100_000_000)
    note: str = Field(..., min_length=5, max_length=300)


def _organisateur(db: Session, user_id: int, lock: bool = False) -> User:
    q = db.query(User).filter(User.id == user_id)
    u = (q.with_for_update() if lock else q).first()
    if not u or normalize_role(u.role) != "organizer":
        raise HTTPException(404, "Organisateur introuvable")
    return u


@router.get("/admin/organizers/{user_id}/advance")
def get_advance_agreement(user_id: int, db: Session = Depends(get_db),
                          admin: User = Depends(get_current_admin)):
    from core.config import settings
    from models.advance import AdvanceAgreement
    from core.advances import evenements_reussis
    u = _organisateur(db, user_id)
    a = db.query(AdvanceAgreement).filter(AdvanceAgreement.organizer_id == u.id).first()
    return {
        "organizer_id": u.id,
        "agreement": {"rate_pct": a.rate_pct, "cap_fcfa": a.cap_fcfa, "note": a.note,
                      "granted_at": a.granted_at} if a else None,
        "past_events_ok": len(evenements_reussis(db, u.id, datetime.utcnow())),
        "defaults": {"rate_pct": settings.AVANCE_TAUX_DEFAUT, "cap_fcfa": settings.AVANCE_PLAFOND_DEFAUT,
                     "rate_max": settings.AVANCE_TAUX_MAX, "cap_max": settings.AVANCE_PLAFOND_MAX,
                     "min_tickets": settings.AVANCE_MIN_BILLETS, "days_before": settings.AVANCE_JOURS_AVANT},
    }


@router.put("/admin/organizers/{user_id}/advance")
@limiter.limit("30/minute", key_func=user_key)
def set_advance_agreement(request: Request, user_id: int, data: AdvanceAgreementIn,
                          db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    """Ouvre (ou règle) l'avance d'un organisateur vérifié, engagement signé (note obligatoire :
    référence de l'engagement). Taux et plafond bornés par AVANCE_TAUX_MAX / AVANCE_PLAFOND_MAX.
    Une avance déjà demandée garde son montant ; elle est recontrôlée à la validation."""
    from core.config import settings
    from models.advance import AdvanceAgreement
    if data.rate_pct > settings.AVANCE_TAUX_MAX:
        raise HTTPException(400, "Taux maximal : %d %%." % settings.AVANCE_TAUX_MAX)
    if data.cap_fcfa > settings.AVANCE_PLAFOND_MAX:
        raise HTTPException(400, "Plafond maximal : %s FCFA." % f"{settings.AVANCE_PLAFOND_MAX:,}".replace(",", " "))
    u = _organisateur(db, user_id, lock=True)
    if not u.is_active:
        raise HTTPException(409, "Compte désactivé : avance impossible.")
    note = data.note.strip()
    if len(note) < 5:
        raise HTTPException(400, "Indiquez la référence de l'engagement signé.")
    a = db.query(AdvanceAgreement).filter(AdvanceAgreement.organizer_id == u.id).with_for_update().first()
    avant = "%d %% / %d FCFA" % (a.rate_pct, a.cap_fcfa) if a else "aucune"
    if a:
        a.rate_pct, a.cap_fcfa, a.note, a.granted_by, a.granted_at = (
            data.rate_pct, data.cap_fcfa, note, admin.id, datetime.utcnow())
    else:
        db.add(AdvanceAgreement(organizer_id=u.id, rate_pct=data.rate_pct, cap_fcfa=data.cap_fcfa,
                                note=note, granted_by=admin.id))
    db.commit()
    log_security_event(db, "advance_agreement_set", request, admin.id,
                       "Organisateur %d : %s -> %d %% / %d FCFA · %s" % (
                           u.id, avant, data.rate_pct, data.cap_fcfa, note[:150]))
    return {"ok": True, "rate_pct": data.rate_pct, "cap_fcfa": data.cap_fcfa}


@router.delete("/admin/organizers/{user_id}/advance")
@limiter.limit("30/minute", key_func=user_key)
def remove_advance_agreement(request: Request, user_id: int, db: Session = Depends(get_db),
                             admin: User = Depends(get_current_admin)):
    """Ferme l'avance : plus de nouvelle demande, et une avance en attente sera refusée à la
    validation (recontrôle). Une avance déjà versée reste due sur le solde."""
    from models.advance import AdvanceAgreement
    u = _organisateur(db, user_id)
    a = db.query(AdvanceAgreement).filter(AdvanceAgreement.organizer_id == u.id).with_for_update().first()
    if not a:
        raise HTTPException(404, "Aucune avance ouverte pour cet organisateur.")
    avant = "%d %% / %d FCFA" % (a.rate_pct, a.cap_fcfa)
    db.delete(a)
    db.commit()
    log_security_event(db, "advance_agreement_removed", request, admin.id,
                       "Organisateur %d : %s -> aucune" % (u.id, avant))
    return {"ok": True}


@router.put("/admin/users/{user_id}")
@limiter.limit("30/minute")
def admin_update_user(request: Request, user_id: int, data: dict, db: Session = Depends(get_db),
                      current_user: User = Depends(get_current_admin)):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(404, "Utilisateur introuvable")

    if "is_active" in data:
        nouveau_statut = data["is_active"]
        user.is_active = nouveau_statut
        if user.role in ["organizer", "organisation"]:
            db.query(Event).filter(Event.organizer_id == user.id).update(
                {"is_active": nouveau_statut}
            )

    db.commit()
    if "is_active" in data and not user.is_active:
        revoke_all(db, user.id, "deactivated")    # sinon une réactivation rendrait vie aux anciennes sessions
    return {"message": "Utilisateur et ses événements mis à jour"}


# ── EVENTS : api/admin_events.py (lot 5 : liste paginée, désactivation motivée) ──

# ── PARTENAIRES ─────────────────────────────────────────────────
@router.get("/admin/partners")
def admin_list_partners(db: Session = Depends(get_db),
                        current_user: User = Depends(require_staff_function("commercial"))):
    partners = db.query(PartnerRequest).order_by(PartnerRequest.created_at.desc()).all()
    return [{
        "id": p.id, "company_name": p.company_name, "email": p.email,
        "phone": p.phone, "partnership_type": p.partnership_type,
        "message": p.message, "status": p.status, "created_at": p.created_at,
    } for p in partners]

@router.put("/admin/partners/{partner_id}")
@limiter.limit("30/minute")
def admin_update_partner(request: Request, partner_id: int, data: dict, db: Session = Depends(get_db),
                         current_user: User = Depends(require_staff_function("commercial"))):
    partner = db.query(PartnerRequest).filter(PartnerRequest.id == partner_id).first()
    if not partner:
        raise HTTPException(404, "Demande introuvable")
    if "status" in data:
        partner.status = data["status"]
    db.commit()
    return {"message": "Demande mise à jour"}

# ── RETRAITS (PAYOUTS) ──────────────────────────────────────────
@router.get("/admin/payouts")
async def get_all_payouts(db: Session = Depends(get_db),
                          current_user: User = Depends(get_current_admin)):
    payouts = db.query(PayoutRequest).order_by(PayoutRequest.created_at.desc()).all()

    # Résolution des organisateurs en UNE requête (anti N+1)
    org_ids = {p.organizer_id for p in payouts}
    orgs_map = {}
    if org_ids:
        orgs = db.query(User).filter(User.id.in_(org_ids)).all()
        orgs_map = {u.id: u for u in orgs}

    result = []
    for p in payouts:
        orga = orgs_map.get(p.organizer_id)
        result.append({
            "id": p.id,
            "event_id": p.event_id,
            "amount": p.amount,
            "status": p.status,
            "kind": p.kind or "solde",       # solde | avance (lot L)
            "org_name": (orga.org_name or orga.full_name) if orga else "Inconnu",
            # Numéro qui recevra réellement le virement (figé à la demande)
            "phone_number": p.phone_number or ((orga.orange_money or orga.phone_number) if orga else "Non renseigné"),
            "created_at": p.created_at,
        })
    return result

@router.post("/admin/payouts/{payout_id}/validate")
@limiter.limit("10/minute")
async def validate_payout(request: Request, payout_id: int, db: Session = Depends(get_db),
                          current_user: User = Depends(get_current_admin)):
    # 🔒 SORTIE D'ARGENT : RÉSERVÉ ADMIN STRICT.
    # Même un commercial ne valide PAS les payouts. Politique : un seul humain
    # peut déclencher un virement, et il a un compte admin dédié.

    payout = (
        db.query(PayoutRequest)
        .filter(PayoutRequest.id == payout_id)
        .with_for_update()
        .first()
    )
    if not payout:
        raise HTTPException(status_code=404, detail="Demande de retrait introuvable")
    if payout.status == "paye":
        return {"message": "Ce versement a déjà été effectué"}
    if payout.status == "en_cours":
        raise HTTPException(status_code=409, detail="Un virement est déjà en cours pour cette demande.")
    if payout.status != "en_attente":
        raise HTTPException(status_code=400, detail=f"Statut non traitable : {payout.status}")

    # Recontrôle complet AU MOMENT du virement (la demande peut dater : remboursements, annulation,
    # autre demande entre-temps). Montant fini, couvert par le disponible actuel, règle des 48 h.
    # Avance (lot L) : toutes ses règles sauf la fenêtre de dates (core/advances.controle_avance).
    from core.payouts import controle_retrait, montant_fini
    from core.advances import AVANCE, controle_avance
    event = db.query(Event).filter(Event.id == payout.event_id).first()
    montant = montant_fini(payout.amount)
    if montant is None or montant <= 0:
        raise HTTPException(status_code=400, detail="Montant de la demande illisible : traitement manuel.")
    if payout.kind == AVANCE:
        dispo, refus = controle_avance(db, event, exclude_id=payout.id, validation=True)
    else:
        dispo, refus = controle_retrait(db, event, exclude_id=payout.id)
    if refus:
        raise HTTPException(status_code=409, detail=f"Retrait bloqué : {refus}")
    if montant > dispo + 1:
        raise HTTPException(status_code=409,
            detail=f"Retrait bloqué : {int(montant)} FCFA demandés, {int(dispo)} FCFA disponibles aujourd'hui.")

    # Génération de l'order_id AVANT la transition de statut pour persister les
    # deux atomiquement (invariant : status=en_cours ⇒ payment_ref non-null,
    # indispensable au filet cron reconcile).
    withdrawal_id = f"WD{payout.id}-{uuid.uuid4().hex[:10].upper()}"
    payout.status = "en_cours"
    payout.payment_ref = withdrawal_id
    payout.processed_at = datetime.utcnow()
    db.commit()

    orga = db.query(User).filter(User.id == payout.organizer_id).first()
    # Numéro figé à la demande (alerte e-mail envoyée à ce moment-là) ; anciennes demandes : profil
    phone_number = payout.phone_number or (
        orga.orange_money if (orga and orga.orange_money) else (orga.phone_number if orga else None))
    if not phone_number:
        payout.status = "en_attente"
        db.commit()
        raise HTTPException(status_code=400, detail="Numéro de réception introuvable pour cet organisateur.")

    try:
        status_code, response_data, raw_text = await create_withdrawal_session(
            order_id=withdrawal_id,
            amount=int(montant),
            customer_phone=phone_number,
        )

        print(f"📡 [NGSER RETRAIT RÉPONSE BRUTE] Code HTTP: {status_code} | Contenu: {raw_text}")

        if status_code == 200 and "payment_url" in response_data:
            print(f"🔗 Session de retrait créée : {response_data['payment_url']}")
            return {
                "status": "success",
                "message": "Session de retrait générée.",
                "payment_url": response_data["payment_url"],
            }
        elif status_code == 200 and response_data.get("status_id") == 1:
            payout.status = "paye"
            db.commit()
            log_security_event(db, "payout_paid", request, current_user.id,
                               f"Payout {payout.id} [{payout.kind}] {payout.amount} FCFA -> {phone_number} ({withdrawal_id})")
            return {"status": "success", "message": f"Retrait de {payout.amount} FCFA effectué"}
        elif 400 <= status_code < 500:
            # Refus EXPLICITE de NGSER (requête rejetée) : aucun argent n'est parti,
            # on peut remettre en file pour une nouvelle tentative admin.
            payout.status = "en_attente"
            db.commit()
            log_security_event(db, "payout_rejected", request, current_user.id,
                               f"Payout {payout.id} rejeté NGSER HTTP {status_code} ({withdrawal_id})")
            error_msg = response_data.get("description", f"Erreur NGSER (Code HTTP {status_code})")
            raise HTTPException(status_code=400, detail=f"Échec : {error_msg}")
        else:
            # 5xx / 200 sans statut lisible : issue INCONNUE. On reste en_cours
            # (payment_ref persisté) → le cron reconcile tranchera via check_payment_status.
            log_security_event(db, "payout_ambiguous", request, current_user.id,
                               f"Payout {payout.id} réponse ambiguë HTTP {status_code} ({withdrawal_id})")
            raise HTTPException(status_code=502,
                detail="Réponse NGSER ambiguë : retrait laissé EN COURS, vérification automatique sous quelques minutes. Ne pas relancer.")

    except HTTPException:
        raise
    except Exception as e:
        # Timeout / coupure réseau APRÈS envoi possible de la requête : NGSER a
        # peut-être exécuté le virement. Remettre en_attente permettait un 2e clic
        # admin = nouveau WD order_id = DOUBLE VIREMENT. On reste en_cours.
        print(f"❌ Erreur Interne Retrait : {str(e)}")
        log_security_event(db, "payout_ambiguous", request, current_user.id,
                           f"Payout {payout.id} exception réseau ({withdrawal_id}) : {e}"[:500])
        raise HTTPException(status_code=503,
            detail="Service de transfert injoignable : retrait laissé EN COURS, vérification automatique. Ne pas relancer.")


class PayoutRejectIn(BaseModel):
    reason: str = Field(..., min_length=5, max_length=500)


@router.post("/admin/payouts/{payout_id}/reject")
@limiter.limit("20/minute")
def reject_payout(payout_id: int, data: PayoutRejectIn, request: Request, background_tasks: BackgroundTasks,
                  db: Session = Depends(get_db), current_user: User = Depends(get_current_admin)):
    """Lot J : refus motivé d'une demande de retrait ou d'avance EN ATTENTE (aucun virement lancé).
    Statut « annule » : le montant redevient disponible ; l'organisateur reçoit le motif. Avant :
    une demande à ne pas payer restait « en attente » sans issue."""
    payout = db.query(PayoutRequest).filter(PayoutRequest.id == payout_id).with_for_update().first()
    if not payout:
        raise HTTPException(404, "Demande de retrait introuvable")
    if payout.status != "en_attente":
        raise HTTPException(409, "Seule une demande en attente peut être refusée (statut : %s)." % payout.status)
    motif = " ".join("".join(ch for ch in data.reason if ord(ch) >= 32).split())
    if len(motif) < 5:
        raise HTTPException(422, "Motif trop court")
    payout.status = "annule"
    payout.processed_at = datetime.utcnow()
    db.commit()
    log_security_event(db, "payout_refused", request, current_user.id,
                       f"Payout {payout.id} [{payout.kind}] {payout.amount} FCFA refusé : {motif}"[:500])
    from core.email import envoyer_retrait_refuse
    orga = db.query(User).filter(User.id == payout.organizer_id).first()
    event = db.query(Event).filter(Event.id == payout.event_id).first()
    if orga and orga.email:
        background_tasks.add_task(envoyer_retrait_refuse, orga.email, orga.org_name or orga.full_name,
                                  event.title if event else "votre événement", payout.amount, motif,
                                  payout.kind == "avance")
    return {"ok": True, "status": "annule"}


# ── ANNULATIONS ─────────────────────────────────────────────────
@router.get("/admin/cancellations")
def get_admin_cancellations(db: Session = Depends(get_db), current_user: User = Depends(get_current_admin)):
    requests = db.query(CancellationRequest).order_by(CancellationRequest.created_at.desc()).all()
    return [{
        "id": r.id,
        "event_title": r.event.title if r.event else "Événement supprimé",
        "organizer_name": r.organizer.org_name or r.organizer.full_name,
        "reason": r.reason,
        "status": r.status,
        "admin_note": r.admin_note,
        "created_at": r.created_at,
        "decided_at": r.decided_at,
    } for r in requests]


class CancelRejectIn(BaseModel):
    reason: str = Field(..., min_length=5, max_length=500)


@router.post("/admin/cancellations/{request_id}/reject")
@limiter.limit("20/minute")
def reject_cancellation(request_id: int, data: CancelRejectIn, request: Request, background_tasks: BackgroundTasks,
                        db: Session = Depends(get_db), current_user: User = Depends(get_current_admin)):
    """Refus motivé (lot H1) : l'événement reste en vente, l'organisateur voit le motif dans son
    tableau de bord et le reçoit par e-mail ; il peut refaire une demande. Avant : seule
    l'acceptation existait, une demande refusée restait « en cours d'examen » à vie."""
    from core.email import envoyer_refus_annulation

    motif = " ".join("".join(ch for ch in data.reason if ord(ch) >= 32).split())
    if len(motif) < 5:
        raise HTTPException(422, "Motif trop court")
    cr = db.query(CancellationRequest).filter(CancellationRequest.id == request_id).with_for_update().first()
    if not cr:
        raise HTTPException(404, "Demande introuvable")
    if cr.status != "en_attente":
        raise HTTPException(409, "Demande déjà traitée")
    cr.status, cr.admin_note, cr.decided_at, cr.decided_by = "rejete", motif, datetime.utcnow(), current_user.id
    db.commit()
    org = cr.organizer
    if org and org.email:
        background_tasks.add_task(envoyer_refus_annulation, org.email, org.full_name,
                                  cr.event.title if cr.event else "Événement", motif)
    log_security_event(db, "event_cancel_rejected", request, current_user.id,
                       "Demande %d (événement %s) : %s" % (cr.id, cr.event_id, motif[:150]))
    return {"message": "Demande refusée", "status": "rejete"}


@router.post("/admin/cancellations/{request_id}/approve")
@limiter.limit("20/minute")
def approve_cancellation(request_id: int, request: Request, background_tasks: BackgroundTasks,
                         db: Session = Depends(get_db), current_user: User = Depends(get_current_admin)):
    """
    Annulation propre avec création des demandes de remboursement.
    - Refuse si un payout 'paye' existe (l'orga a déjà touché → cas litigieux à traiter manuellement)
    - 1 RefundRequest par billet PAYÉ (Orange Money : prix du billet payé, frais de service exclus ;
      cash historique : montant encaissé). Billet gratuit : annulé, rien à rembourser.
    - Montant introuvable sur un billet payé → 409, rien n'est modifié (fail-closed, jamais event.price)
    - Commande en cours de paiement (en_attente_om) : laissée au webhook / à la réconciliation, qui
      la rembourse intégralement si elle aboutit (core/payment_processing._evenement_annule)
    - E-mails « événement annulé » envoyés après la réponse (BackgroundTasks)
    - Ne supprime RIEN : event passe is_active=False, demande 'traite'
    """
    from models.refund import RefundRequest
    from core.email import envoyer_mail_annulation
    from core.payouts import montant_fini

    cancel_req = db.query(CancellationRequest).filter(CancellationRequest.id == request_id).with_for_update().first()
    if not cancel_req:
        raise HTTPException(404, "Demande introuvable")
    if cancel_req.status == "traite":
        raise HTTPException(400, "Cette demande a déjà été traitée")

    event = db.query(Event).filter(Event.id == cancel_req.event_id).with_for_update().first()
    if not event:
        raise HTTPException(404, "Événement introuvable")

    # 🔒 GARDE : si un payout a été versé, on bloque
    payout_paye = db.query(PayoutRequest).filter(
        PayoutRequest.event_id == event.id,
        PayoutRequest.status == "paye",
    ).first()
    if payout_paye:
        raise HTTPException(
            409,
            f"Impossible d'annuler : {'une avance' if payout_paye.kind == 'avance' else 'un retrait'} "
            f"de {int(payout_paye.amount)} FCFA "
            f"a déjà été versé à l'organisateur. Récupérez d'abord les fonds, "
            f"puis traitez manuellement."
        )
    # Virement EN VOL (en_cours) : issue inconnue tant que NGSER n'a pas tranché → on attend
    if db.query(PayoutRequest.id).filter(PayoutRequest.event_id == event.id,
                                         PayoutRequest.status == "en_cours").first():
        raise HTTPException(409, "Impossible d'annuler maintenant : un retrait est en cours de virement. "
                                 "Réessayez après sa confirmation (quelques minutes).")

    # Verrou sur les billets : un webhook qui valide une commande au même instant attend la décision
    # (puis voit l'annulation et rembourse), ou l'a déjà commitée et le billet est relu « paye ».
    tickets = db.query(Ticket).filter(
        Ticket.event_id == event.id,
        Ticket.payment_status.in_(("paye", "paye_cash", "reservation_cash", "en_attente_om")),
    ).order_by(Ticket.id).with_for_update().all()
    # Gratuits et invitations de courtoisie (lot K) : rien n'a été payé, rien à rembourser
    gratuits = [t for t in tickets if t.payment_status == "paye" and t.payment_method in ("gratuit", "courtoisie")]
    payes_om = [t for t in tickets if t.payment_status == "paye" and t.payment_method not in ("gratuit", "courtoisie")]
    payes_cash = [t for t in tickets if t.payment_status == "paye_cash"]
    reservations_cash = [t for t in tickets if t.payment_status == "reservation_cash"]
    en_cours = sum(1 for t in tickets if t.payment_status == "en_attente_om")

    # Paiements des billets en UNE requête
    om_ids = [t.id for t in payes_om]
    payments_map = {p.ticket_id: p for p in db.query(Payment).filter(Payment.ticket_id.in_(om_ids)).all()} \
        if om_ids else {}

    # Montants AVANT toute écriture : prix du billet payé (promo déduite), jamais le prix catalogue.
    # Avant : `cash_amount or event.price` → un billet gratuit (0) était remboursé au prix plein.
    montants, illisibles = {}, []
    for t in payes_om:
        p = payments_map.get(t.id)
        v = montant_fini(p.base_price) if p else montant_fini(t.cash_amount)
        if v is None or v < 0:
            illisibles.append(t.id)
        else:
            montants[t.id] = v
    for t in payes_cash:
        v = montant_fini(t.cash_amount)
        if v is None or v < 0:
            illisibles.append(t.id)
        else:
            montants[t.id] = v
    if illisibles:
        raise HTTPException(409, "Montant payé introuvable pour les billets %s : vérification manuelle "
                                 "avant annulation (rien n'a été modifié)." % ", ".join("#%d" % i for i in illisibles[:20]))

    # 🔒 GARDE : annuler les payouts en_attente sur cet event
    db.query(PayoutRequest).filter(
        PayoutRequest.event_id == event.id,
        PayoutRequest.status == "en_attente",
    ).update({"status": "annule"})

    user_ids = {t.user_id for t in tickets}
    users_map = {u.id: u for u in db.query(User).filter(User.id.in_(user_ids)).all()} if user_ids else {}

    refunds_created = 0
    emails_queued = []
    for t in payes_om + payes_cash:
        user = users_map.get(t.user_id)
        if not user:
            continue
        cash = t.payment_status == "paye_cash"
        db.add(RefundRequest(
            ticket_id=t.id,
            user_id=user.id,
            event_id=event.id,
            event_title=event.title,
            amount=montants[t.id],
            phone_number=user.orange_money or user.phone_number,
            status="a_rembourser",
            admin_note="Payé cash à l'agent — remboursement à effectuer par l'organisateur ou GoEvent" if cash else None,
        ))
        t.payment_status = "annule_rembourse_en_attente"
        p = payments_map.get(t.id)
        if p:
            p.status = "refund_pending"
        refunds_created += 1
        emails_queued.append((user.email, user.full_name, event.title, montants[t.id], True))

    # Billets gratuits et anciennes réservations cash : rien n'a été payé, rien à rembourser
    for t in gratuits + reservations_cash:
        t.payment_status = "annule"
        user = users_map.get(t.user_id)
        if user:
            emails_queued.append((user.email, user.full_name, event.title, 0, False))

    event.is_active = False
    cancel_req.status = "traite"
    cancel_req.decided_at, cancel_req.decided_by = datetime.utcnow(), current_user.id
    db.commit()

    for email, name, title, amount, is_refund in emails_queued:
        if email:
            background_tasks.add_task(envoyer_mail_annulation, email, name, title, amount, is_refund)
    # Lot J : l'organisateur est prévenu (adresse confirmée)
    from core.email import envoyer_annulation_acceptee
    orga = db.query(User).filter(User.id == event.organizer_id).first()
    if orga and orga.email:
        background_tasks.add_task(envoyer_annulation_acceptee, orga.email, orga.org_name or orga.full_name,
                                  event.title, refunds_created)

    log_security_event(db, "event_cancelled_with_refunds", request, current_user.id,
                       f"Event #{event.id} annulé : {refunds_created} remboursement(s), "
                       f"{len(gratuits)} billet(s) gratuit(s) annulé(s), {en_cours} paiement(s) en cours")

    return {
        "message": "Annulation traitée.",
        "refunds_created": refunds_created,
        "free_tickets_cancelled": len(gratuits),
        "pending_payments": en_cours,
        "emails_sent": sum(1 for e in emails_queued if e[0]),
    }

# ── LOGS DE SÉCURITÉ ────────────────────────────────────────────
@router.get("/admin/security-logs")
def get_security_logs(
    limit: int = 100,
    event_type: str = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin),
):
    query = db.query(SecurityLog).order_by(SecurityLog.created_at.desc())
    if event_type:
        query = query.filter(SecurityLog.event_type == event_type)
    logs = query.limit(min(limit, 500)).all()

    return [{
        "id": l.id,
        "event_type": l.event_type,
        "user_id": l.user_id,
        "ip_address": l.ip_address,
        "user_agent": l.user_agent[:100] if l.user_agent else None,
        "details": l.details,
        "created_at": l.created_at,
    } for l in logs]


# ── REMBOURSEMENTS ──────────────────────────────────────────────
@router.get("/admin/refunds")
def list_refunds(
    status: str = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin),
):
    """Liste des remboursements à effectuer / effectués. Admin strict (sortie d'argent)."""
    from models.refund import RefundRequest
    
    q = db.query(RefundRequest).order_by(RefundRequest.created_at.desc())
    if status:
        q = q.filter(RefundRequest.status == status)
    refunds = q.all()
    
    # Anti N+1 sur les users
    user_ids = {r.user_id for r in refunds}
    users_map = {}
    if user_ids:
        users = db.query(User).filter(User.id.in_(user_ids)).all()
        users_map = {u.id: u for u in users}
    
    stats = {
        "total": db.query(RefundRequest).count(),
        "a_rembourser": db.query(RefundRequest).filter(RefundRequest.status == "a_rembourser").count(),
        "paye": db.query(RefundRequest).filter(RefundRequest.status == "paye").count(),
    }
    montant_a_payer = db.query(func.sum(RefundRequest.amount)).filter(
        RefundRequest.status == "a_rembourser"
    ).scalar() or 0
    stats["amount_pending"] = float(montant_a_payer)
    
    items = []
    for r in refunds:
        u = users_map.get(r.user_id)
        items.append({
            "id": r.id,
            "ticket_id": r.ticket_id,
            "user_name": u.full_name if u else "Utilisateur supprimé",
            "user_email": u.email if u else None,
            "event_id": r.event_id,
            "event_title": r.event_title,
            "amount": r.amount,
            "phone_number": r.phone_number,
            "status": r.status,
            "payment_proof": r.payment_proof,
            "admin_note": r.admin_note,
            "created_at": r.created_at.isoformat(),
            "paid_at": r.paid_at.isoformat() if r.paid_at else None,
        })
    
    return {"items": items, "stats": stats}


@router.post("/admin/refunds/{refund_id}/mark-paid")
@limiter.limit("20/minute")
def mark_refund_paid(
    refund_id: int,
    data: dict,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin),
):
    """Marque un remboursement comme effectué manuellement. Admin strict."""
    from models.refund import RefundRequest
    
    payment_proof = (data.get("payment_proof") or "").strip()
    if not payment_proof or len(payment_proof) < 4:
        raise HTTPException(400, "Le numéro de transaction Orange Money est requis (min 4 caractères)")
    
    refund = db.query(RefundRequest).filter(RefundRequest.id == refund_id).with_for_update().first()
    if not refund:
        raise HTTPException(404, "Remboursement introuvable")
    if refund.status == "paye":
        raise HTTPException(400, "Ce remboursement a déjà été marqué payé")
    if refund.status == "annule":
        raise HTTPException(400, "Ce remboursement a été annulé")
    
    refund.status = "paye"
    refund.payment_proof = payment_proof
    refund.admin_note = (data.get("admin_note") or "").strip() or refund.admin_note
    refund.paid_at = datetime.utcnow()
    refund.paid_by = current_user.id
    
    # Marquer le ticket comme définitivement remboursé
    ticket = db.query(Ticket).filter(Ticket.id == refund.ticket_id).first()
    if ticket:
        ticket.payment_status = "annule_rembourse"
    
    payment = db.query(Payment).filter(Payment.ticket_id == refund.ticket_id).first()
    if payment:
        payment.status = "refunded"
    
    db.commit()
    
    log_security_event(db, "refund_paid", request, current_user.id,
                       f"Refund #{refund.id} payé ({refund.amount} FCFA, ref={payment_proof})")
    
    return {"status": "success", "message": "Remboursement marqué comme effectué"}
