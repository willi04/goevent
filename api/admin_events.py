"""
api/admin_events.py — Back-office « Événements » (lot 5).

Événements PUBLICS uniquement (les privés se gèrent dans Invitations).
Liste paginée avec statut calculé, compteurs et indicateurs ; désactivation
motivée et journalisée (admin), réactivation ; e-mail facultatif à l'organisateur.
"""
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from sqlalchemy import and_, case, func
from sqlalchemy.orm import Session, joinedload

from core.database import get_db
from core.event_query import STATUSES, like, status_filter, status_of, watch_filter, window
from core.limiter import limiter, user_key
from core.permissions import get_current_admin
from core.security import log_security_event
from models.event import Event
from models.payment import Payment
from models.promotion import BoostOrder
from models.ticket import Ticket
from models.user import User
from models.partner import CancellationRequest
from schemas.event import EventDeactivateIn, EventRescheduleIn
from core.founders import evenements_fondateurs
from models.founder import FounderOffer
from pydantic import BaseModel, Field
from utils.slugs import event_id_to_slug

router = APIRouter()

PAID = ("paye", "paye_cash")


def _public(db: Session):
    return db.query(Event).filter(Event.visibility == "public")


def _revenue(db: Session, event_ids, since: datetime = None) -> dict:
    """Recettes brutes billets (prix des billets, hors frais acheteur), par événement."""
    if not event_ids and since is None:
        return {}
    online = (db.query(Ticket.event_id, func.coalesce(func.sum(Payment.base_price), 0))
              .join(Payment, and_(Payment.ticket_id == Ticket.id, Payment.status == "completed"))
              .filter(Ticket.payment_status.in_(PAID)))
    cash = (db.query(Ticket.event_id, func.coalesce(func.sum(Ticket.cash_amount), 0))
            .filter(Ticket.payment_status == "paye_cash"))
    if event_ids is not None:
        online = online.filter(Ticket.event_id.in_(event_ids))
        cash = cash.filter(Ticket.event_id.in_(event_ids))
    if since is not None:
        online = online.filter(Ticket.purchased_at >= since)
        cash = cash.filter(Ticket.purchased_at >= since)
    out = {}
    for rows in (online.group_by(Ticket.event_id).all(), cash.group_by(Ticket.event_id).all()):
        for eid, amount in rows:
            out[eid] = out.get(eid, 0) + int(round(float(amount or 0)))
    return out


def _item(e: Event, now: datetime, revenue: dict, boosted: set, founders: set = frozenset()) -> dict:
    total = e.total_seats or 0
    sold = e.seats_sold or 0
    org = e.organizer_user
    return {
        "id": e.id,
        "slug": event_id_to_slug(e.id),
        "title": e.title,
        "category": e.category,
        "organizer": (org.org_name or org.full_name) if org else "Organisateur supprimé",
        "organizer_id": e.organizer_id,
        "event_date": e.event_date,
        "location": e.location,
        "price": e.price,
        "seats_sold": sold,
        "total_seats": total,
        "fill_pct": round(sold * 100 / total) if total > 0 else 0,
        "status": status_of(e, now),
        "is_active": bool(e.is_active),
        "is_boosted": e.id in boosted,
        "is_demo": bool(e.is_demo),
        "founder_offer": e.id in founders,   # offre fondateurs : commission organisateur 0 %
        "revenue_fcfa": revenue.get(e.id, 0),
        "deactivated_reason": e.deactivated_reason,
        "deactivated_at": e.deactivated_at,
    }


@router.get("/admin/events")
@limiter.limit("120/minute", key_func=user_key)
def admin_list_events(
    request: Request,
    page: Optional[int] = Query(None, ge=1, le=1000),
    limit: int = Query(20, ge=1, le=50),
    status: str = Query("tous", pattern="^(tous|avenir|encours|complet|passe|desactive|surveiller)$"),
    q: Optional[str] = Query(None, max_length=80),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin),
):
    """Sans `page` : ancien format (tableau léger) pour l'interface actuelle.
    Avec `page` : {total, page, limit, counts, kpis, items}."""
    now = datetime.utcnow()
    base = _public(db).options(joinedload(Event.organizer_user))

    if page is None:   # compatibilité admin.html avant l'étape 2 (aucune image base64 renvoyée)
        rows = base.order_by(Event.event_date.desc()).limit(500).all()
        return [{"id": e.id, "title": e.title, "category": e.category,
                 "organizer": (e.organizer_user.org_name or e.organizer_user.full_name) if e.organizer_user else None,
                 "event_date": e.event_date, "seats_sold": e.seats_sold or 0, "total_seats": e.total_seats or 0,
                 "is_active": bool(e.is_active), "status": status_of(e, now)} for e in rows]

    def searched(qry):
        if q and q.strip():
            pat = like(q.strip())
            qry = qry.outerjoin(User, User.id == Event.organizer_id).filter(
                Event.title.ilike(pat, escape="\\") | Event.location.ilike(pat, escape="\\")
                | User.org_name.ilike(pat, escape="\\") | User.full_name.ilike(pat, escape="\\"))
        return qry

    # Compteurs par statut (même recherche) : une seule requête
    sums = [func.sum(case((status_filter(s, now), 1), else_=0)) for s in STATUSES]
    sums.append(func.sum(case((watch_filter(now), 1), else_=0)))
    row = searched(_public(db)).with_entities(*sums).one()
    counts = {s: int(row[i] or 0) for i, s in enumerate(STATUSES)}
    counts["surveiller"] = int(row[-1] or 0)
    counts["tous"] = sum(counts[s] for s in STATUSES)

    query = searched(base)
    if status == "surveiller":
        query = query.filter(watch_filter(now)).order_by(Event.event_date.asc())
    elif status in ("avenir", "complet", "encours"):
        query = query.filter(status_filter(status, now)).order_by(Event.event_date.asc())
    elif status in ("passe", "desactive"):
        query = query.filter(status_filter(status, now)).order_by(Event.event_date.desc())
    else:
        query = query.order_by(Event.event_date.desc())

    total = counts["surveiller"] if status == "surveiller" else counts[status]
    events = query.offset((page - 1) * limit).limit(limit).all()
    ids = [e.id for e in events]
    revenue = _revenue(db, ids) if ids else {}
    boosted = {r[0] for r in db.query(BoostOrder.event_id).filter(
        BoostOrder.event_id.in_(ids), BoostOrder.status == "actif", BoostOrder.ends_at > now).all()} if ids else set()

    # Indicateurs (indépendants de la recherche)
    since = now - timedelta(days=30)
    upcoming = _public(db).filter(Event.is_active.is_(True), Event.event_date > now)
    we = window("weekend", now)
    kpis = {
        "upcoming": upcoming.count(),
        "upcoming_weekend": upcoming.filter(Event.event_date >= we[0], Event.event_date < we[1]).count(),
        "upcoming_seats": int(upcoming.with_entities(func.coalesce(func.sum(Event.total_seats), 0)).scalar() or 0),
        "tickets_30d": (db.query(func.count(Ticket.id)).join(Event, Event.id == Ticket.event_id)
                        .filter(Event.visibility == "public", Ticket.payment_status.in_(PAID),
                                Ticket.purchased_at >= since).scalar() or 0),
        "revenue_30d": sum(_revenue(db, None, since).values()),
        "watch": _public(db).filter(watch_filter(now)).count(),
    }
    return {"total": total, "page": page, "limit": limit, "counts": counts, "kpis": kpis,
            "items": [_item(e, now, revenue, boosted, evenements_fondateurs(db, ids)) for e in events]}


def _load_public(db: Session, event_id: int, lock: bool = False) -> Event:
    q = db.query(Event).filter(Event.id == event_id)
    if lock:
        q = q.with_for_update()
    e = q.first()
    if not e:
        raise HTTPException(404, "Événement introuvable")
    if e.visibility != "public":
        raise HTTPException(400, "Événement privé : à gérer depuis Invitations.")
    return e


def _notify_organizer(email: str, name: str, title: str, reason: str) -> None:
    from core.email import envoyer_mail_desactivation
    envoyer_mail_desactivation(email, name, title, reason)


@router.post("/admin/events/{event_id}/deactivate")
@limiter.limit("30/minute", key_func=user_key)
def deactivate_event(request: Request, event_id: int, data: EventDeactivateIn, background: BackgroundTasks,
                     db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    e = _load_public(db, event_id, lock=True)
    if not e.is_active:
        raise HTTPException(409, "Événement déjà désactivé.")
    sold = db.query(func.count(Ticket.id)).filter(Ticket.event_id == e.id, Ticket.payment_status.in_(PAID)).scalar() or 0
    amount = _revenue(db, [e.id]).get(e.id, 0)
    e.is_active = False
    e.deactivated_reason = data.reason
    e.deactivated_at = datetime.utcnow()
    e.deactivated_by = admin.id
    db.commit()
    org = db.get(User, e.organizer_id) if e.organizer_id else None
    notified = bool(data.notify_organizer and org and org.email)
    log_security_event(db, "event_deactivated", request, admin.id,
                       "#%d %s · %d billet(s) payé(s), %d FCFA · motif : %s%s" % (
                           e.id, (e.title or "")[:80], sold, amount, data.reason,
                           " · organisateur prévenu" if notified else ""))
    if notified:
        background.add_task(_notify_organizer, org.email, org.full_name, e.title, data.reason)
    return {"ok": True, "status": "desactive", "tickets_paid": sold, "revenue_fcfa": amount,
            "organizer_notified": notified,
            "message": ("%d billet(s) payé(s) restent valables. Pour annuler et rembourser, passer par Annulations." % sold)
            if sold else "Événement retiré du site."}


def _annule(db: Session, event_id: int) -> bool:
    return db.query(CancellationRequest.id).filter(CancellationRequest.event_id == event_id,
                                                   CancellationRequest.status == "traite").first() is not None


@router.post("/admin/events/{event_id}/reactivate")
@limiter.limit("30/minute", key_func=user_key)
def reactivate_event(request: Request, event_id: int, db: Session = Depends(get_db),
                     admin: User = Depends(get_current_admin)):
    e = _load_public(db, event_id, lock=True)
    if e.is_active:
        raise HTTPException(409, "Événement déjà actif.")
    # Annulation acceptée : billets remboursés ; le remettre en vente revendrait un événement annulé
    if _annule(db, e.id):
        raise HTTPException(409, "Événement annulé (acheteurs remboursés) : réactivation impossible. "
                                 "Créer un nouvel événement si besoin.")
    old = e.deactivated_reason
    e.is_active = True
    e.deactivated_reason = e.deactivated_at = e.deactivated_by = None
    db.commit()
    log_security_event(db, "event_reactivated", request, admin.id,
                       "#%d %s · ancien motif : %s" % (e.id, (e.title or "")[:80], old or "—"))
    return {"ok": True, "status": status_of(e, datetime.utcnow())}


@router.post("/admin/events/{event_id}/reschedule")
@limiter.limit("30/minute", key_func=user_key)
def reschedule_event(request: Request, event_id: int, data: EventRescheduleIn, background: BackgroundTasks,
                     db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    """Report ou changement de lieu. Seul chemin quand des billets sont vendus (l'organisateur ne
    peut plus changer date, lieu ni prix : PUT /events). Billets valables pour la nouvelle date ;
    acheteurs prévenus (politique de remboursement § 2.2 : remboursement possible sous 7 jours).
    Le délai de retrait (48 h après l'événement) suit la nouvelle date."""
    from core.email import envoyer_mail_report

    e = _load_public(db, event_id, lock=True)
    if _annule(db, e.id):
        raise HTTPException(409, "Événement annulé : report impossible.")
    new_date = data.event_date.astimezone(timezone.utc).replace(tzinfo=None)
    new_loc = data.location or e.location
    if new_date == e.event_date and new_loc == e.location:
        raise HTTPException(400, "Ni la date ni le lieu ne changent.")
    old_date, old_loc = e.event_date, e.location
    e.event_date, e.location = new_date, new_loc
    db.commit()

    buyers = (db.query(User.email, User.full_name)
              .join(Ticket, Ticket.user_id == User.id)
              .filter(Ticket.event_id == e.id, Ticket.payment_status.in_(PAID), User.email.isnot(None))
              .distinct().all())
    org = db.get(User, e.organizer_id) if e.organizer_id else None
    dest = [(m, n) for m, n in buyers if m]
    if data.notify_buyers:
        for m, n in dest:
            background.add_task(envoyer_mail_report, m, n, e.title, old_date, new_date, old_loc, new_loc,
                                data.reason, True)
    if org and org.email:
        background.add_task(envoyer_mail_report, org.email, org.full_name, e.title, old_date, new_date,
                            old_loc, new_loc, data.reason, False)
    log_security_event(db, "event_rescheduled", request, admin.id,
                       "#%d %s · %s → %s%s · motif : %s · %d acheteur(s) %s" % (
                           e.id, (e.title or "")[:80], old_date, new_date,
                           (" · lieu : %s → %s" % (old_loc, new_loc)) if new_loc != old_loc else "",
                           data.reason, len(dest), "prévenu(s)" if data.notify_buyers else "NON prévenu(s)"))
    return {"ok": True, "status": status_of(e, datetime.utcnow()), "event_date": e.event_date,
            "location": e.location, "buyers_notified": len(dest) if data.notify_buyers else 0}


class FounderOfferIn(BaseModel):
    note: Optional[str] = Field(None, max_length=300)


@router.post("/admin/events/{event_id}/founder")
@limiter.limit("30/minute", key_func=user_key)
def grant_founder_offer(request: Request, event_id: int, data: FounderOfferIn,
                        db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    """Offre fondateurs (lot D, décision CTO 08/12/2026) : commission organisateur 0 % sur cet
    événement, pour FONDATEURS_MAX organisateurs au plus, sur leur PREMIER événement payant.
    S'applique aux ventes à venir (taux figé dans chaque paiement à l'initiation)."""
    from core.config import settings

    e = _load_public(db, event_id, lock=True)
    if not e.is_active or e.is_demo or (e.event_date and e.event_date <= datetime.utcnow()):
        raise HTTPException(409, "Événement retiré, d'exemple ou déjà commencé : offre impossible.")
    org = db.get(User, e.organizer_id) if e.organizer_id else None
    if not org or not org.is_active:
        raise HTTPException(409, "Organisateur introuvable ou désactivé.")
    # Verrou sur l'organisateur : deux attributions simultanées ne dépassent ni 1 par compte ni le plafond
    db.query(User.id).filter(User.id == org.id).with_for_update().first()

    offre = db.query(FounderOffer).filter(FounderOffer.organizer_id == org.id).with_for_update().first()
    if offre and offre.event_id == e.id:
        raise HTTPException(409, "Cet événement porte déjà l'offre fondateur.")
    if offre:
        # Déplacement possible seulement si l'ancien événement n'a rien vendu à 0 % ou a été annulé
        ancien_vendu = db.query(Ticket.id).filter(Ticket.event_id == offre.event_id,
                                                  Ticket.payment_status.in_(PAID)).first()
        if ancien_vendu and not _annule(db, offre.event_id):
            raise HTTPException(409, "L'offre est déjà utilisée sur l'événement n° %d (billets vendus)." % offre.event_id)
    elif db.query(func.count(FounderOffer.id)).scalar() >= settings.FONDATEURS_MAX:
        raise HTTPException(409, "Plafond atteint : %d organisateurs fondateurs." % settings.FONDATEURS_MAX)
    # « Premier événement » : aucun AUTRE événement de l'organisateur avec des billets payés
    autre = (db.query(Event.id).join(Ticket, Ticket.event_id == Event.id)
             .filter(Event.organizer_id == org.id, Event.id != e.id, Ticket.payment_status.in_(PAID)).first())
    if autre:
        raise HTTPException(409, "Ce n'est pas son premier événement : l'événement n° %d a déjà des billets payés." % autre[0])

    deja = db.query(func.count(Ticket.id)).filter(Ticket.event_id == e.id, Ticket.payment_status.in_(PAID)).scalar() or 0
    ancien = offre.event_id if offre else None
    if offre:
        offre.event_id, offre.granted_by, offre.granted_at, offre.note = e.id, admin.id, datetime.utcnow(), data.note
    else:
        db.add(FounderOffer(organizer_id=org.id, event_id=e.id, granted_by=admin.id, note=data.note))
    db.commit()
    restantes = settings.FONDATEURS_MAX - (db.query(func.count(FounderOffer.id)).scalar() or 0)
    log_security_event(db, "founder_offer_granted", request, admin.id,
                       "#%d %s · organisateur %d%s · %d billet(s) déjà vendu(s) à 7 %%%s" % (
                           e.id, (e.title or "")[:80], org.id,
                           (" · déplacée depuis #%d" % ancien) if ancien else "", deja,
                           (" · note : " + data.note) if data.note else ""))
    return {"ok": True, "event_id": e.id, "organizer_id": org.id, "tickets_sold_before": deja,
            "places_restantes": max(0, restantes),
            "message": "Offre fondateur activée : 0 % de commission organisateur sur les prochaines ventes."
                       + (" %d billet(s) déjà vendu(s) restent à 7 %%." % deja if deja else "")}


@router.delete("/admin/events/{event_id}/founder")
@limiter.limit("30/minute", key_func=user_key)
def remove_founder_offer(request: Request, event_id: int, db: Session = Depends(get_db),
                         admin: User = Depends(get_current_admin)):
    """Retrait : les ventes déjà faites gardent leur taux (figé dans chaque paiement)."""
    offre = db.query(FounderOffer).filter(FounderOffer.event_id == event_id).with_for_update().first()
    if not offre:
        raise HTTPException(404, "Pas d'offre fondateur sur cet événement.")
    org_id = offre.organizer_id
    db.delete(offre)
    db.commit()
    log_security_event(db, "founder_offer_removed", request, admin.id, "#%d · organisateur %d" % (event_id, org_id))
    return {"ok": True}


@router.put("/admin/events/{event_id}")
@limiter.limit("30/minute")
def admin_update_event(request: Request, event_id: int, data: dict, db: Session = Depends(get_db),
                       current_user: User = Depends(get_current_admin)):
    """Ancienne interface (avant l'étape 2) : bascule is_active, désormais journalisée."""
    e = _load_public(db, event_id, lock=True)
    if data.get("is_active") and not e.is_active and _annule(db, e.id):
        raise HTTPException(409, "Événement annulé (acheteurs remboursés) : réactivation impossible.")
    if "is_active" in data and bool(data["is_active"]) != bool(e.is_active):
        e.is_active = bool(data["is_active"])
        if e.is_active:
            e.deactivated_reason = e.deactivated_at = e.deactivated_by = None
        else:
            e.deactivated_reason = "Sans motif (ancienne interface)"
            e.deactivated_at, e.deactivated_by = datetime.utcnow(), current_user.id
        db.commit()
        log_security_event(db, "event_reactivated" if e.is_active else "event_deactivated", request, current_user.id,
                           "#%d %s · ancienne interface" % (e.id, (e.title or "")[:80]))
    return {"message": "Événement mis à jour"}
