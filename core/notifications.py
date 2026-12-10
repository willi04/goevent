"""
core/notifications.py
Notifications automatiques aux organisateurs (lot J), tournées par la réconciliation (toutes les
5 min, sous son bail) :
- versement effectué (retrait ou avance passé « paye », par l'admin ou par NGSER) ;
- résumé des ventes de la veille, à partir de 8 h (Bangui), seulement s'il y a eu des ventes ;
- rappel la veille d'un événement (entre 4 h et 40 h avant, de 8 h à 20 h à Bangui).
Chaque envoi est réservé dans notifications_sent (kind + ref uniques) AVANT de partir : jamais deux
fois. Seule l'adresse CONFIRMÉE de l'organisateur est utilisée (lot V). Les envois immédiats
(retrait refusé, annulation acceptée, alerte équipe) partent depuis leurs routes.
"""
from datetime import datetime, timedelta

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core import email as mails
from models.event import Event
from models.notification_sent import NotificationSent
from models.partner import CancellationRequest
from models.payment import Payment, PayoutRequest
from models.ticket import Ticket
from models.user import User

BANGUI = timedelta(hours=1)          # UTC+1 toute l'année
VERSEMENTS_DEPUIS = timedelta(days=3)
HEURE_RESUME = 8
VEILLE_MIN, VEILLE_MAX = timedelta(hours=4), timedelta(hours=40)
HEURES_VEILLE = range(8, 20)
LOT = 50                             # envois au plus par type et par passage
PURGE_APRES = timedelta(days=120)


def reserver(db: Session, kind: str, ref: str, user_id: int | None = None) -> bool:
    """True si la notification n'a jamais été réservée (et la réserve) ; False sinon."""
    try:
        db.add(NotificationSent(kind=kind, ref=ref[:80], user_id=user_id))
        db.commit()
        return True
    except IntegrityError:
        db.rollback()
        return False


def deja(db: Session, kind: str, ref: str) -> bool:
    return db.query(NotificationSent.id).filter_by(kind=kind, ref=ref).first() is not None


def _nom(u: User) -> str:
    return u.org_name or u.full_name or ""


def versements(db: Session, now: datetime) -> int:
    rows = (db.query(PayoutRequest, User, Event)
            .join(User, User.id == PayoutRequest.organizer_id)
            .outerjoin(Event, Event.id == PayoutRequest.event_id)
            .filter(PayoutRequest.status == "paye",
                    PayoutRequest.processed_at >= now - VERSEMENTS_DEPUIS,
                    User.email.isnot(None))
            .order_by(PayoutRequest.id).limit(LOT * 4).all())
    n = 0
    for p, u, e in rows:
        if n >= LOT or deja(db, "versement", str(p.id)) or not reserver(db, "versement", str(p.id), u.id):
            continue
        mails.envoyer_versement_effectue(u.email, _nom(u), e.title if e else "votre événement", p.amount,
                                         p.phone_number or u.orange_money, avance=(p.kind == "avance"))
        n += 1
    return n


def resumes(db: Session, now: datetime) -> int:
    local = now + BANGUI
    if local.hour < HEURE_RESUME:
        return 0
    jour = (local - timedelta(days=1)).date()
    marque = jour.isoformat()
    if deja(db, "resume_jour", marque):
        return 0
    debut = datetime.combine(jour, datetime.min.time()) - BANGUI     # minuit Bangui → UTC
    fin = debut + timedelta(days=1)
    vendus = (db.query(Event.organizer_id, Event.id, Event.title, Event.total_seats, Event.seats_sold,
                       func.count(Ticket.id).filter(or_(Ticket.payment_method.is_(None),
                                                        Ticket.payment_method.notin_(("gratuit", "courtoisie")))),
                       func.count(Ticket.id).filter(Ticket.payment_method == "gratuit"))
              .join(Ticket, Ticket.event_id == Event.id)
              .filter(Ticket.purchased_at >= debut, Ticket.purchased_at < fin,
                      Ticket.payment_status.in_(("paye", "paye_cash")),
                      Event.is_demo.isnot(True))
              .group_by(Event.organizer_id, Event.id, Event.title, Event.total_seats, Event.seats_sold).all())
    if not vendus:
        reserver(db, "resume_jour", marque)
        return 0
    parts = dict(db.query(Ticket.event_id, func.coalesce(func.sum(Payment.organizer_amount), 0))
                 .join(Payment, Payment.ticket_id == Ticket.id)
                 .filter(Ticket.purchased_at >= debut, Ticket.purchased_at < fin,
                         Ticket.event_id.in_({r[1] for r in vendus}), Payment.status == "completed")
                 .group_by(Ticket.event_id).all())
    par_orga = {}
    for org_id, eid, title, total, sold, payes, gratuits in vendus:
        par_orga.setdefault(org_id, []).append({
            "title": title, "payes": payes, "gratuits": gratuits, "part": float(parts.get(eid, 0) or 0),
            "restantes": max(0, int(total) - int(sold or 0)) if total else None})
    orgas = {u.id: u for u in db.query(User).filter(User.id.in_(par_orga.keys()), User.email.isnot(None),
                                                    User.is_active == True).all()}  # noqa: E712
    n, complet = 0, True
    for org_id, lignes in par_orga.items():
        u = orgas.get(org_id)
        if not u:
            continue
        ref = "%d:%s" % (org_id, marque)
        if deja(db, "resume", ref):
            continue
        if n >= LOT:
            complet = False
            break
        if reserver(db, "resume", ref, org_id):
            mails.envoyer_resume_ventes(u.email, _nom(u), jour.strftime("%d/%m/%Y"), lignes)
            n += 1
    if complet:
        reserver(db, "resume_jour", marque)
    return n


def veilles(db: Session, now: datetime) -> int:
    if (now + BANGUI).hour not in HEURES_VEILLE:
        return 0
    annules = db.query(CancellationRequest.event_id).filter(CancellationRequest.status == "traite")
    events = (db.query(Event, User).join(User, User.id == Event.organizer_id)
              .filter(Event.event_date > now + VEILLE_MIN, Event.event_date <= now + VEILLE_MAX,
                      Event.is_active == True, Event.is_demo.isnot(True),  # noqa: E712
                      Event.visibility != "private", Event.id.notin_(annules),
                      User.email.isnot(None), User.is_active == True)  # noqa: E712
              .order_by(Event.event_date).limit(LOT * 4).all())
    n = 0
    for e, u in events:
        if n >= LOT or deja(db, "veille", str(e.id)):
            continue
        agents = db.query(func.count(User.id)).filter(User.role == "agent", User.agent_event_id == e.id,
                                                      User.is_active == True).scalar() or 0  # noqa: E712
        if reserver(db, "veille", str(e.id), u.id):
            mails.envoyer_rappel_veille(u.email, _nom(u), e.title, e.event_date, e.seats_sold or 0, agents, e.id)
            n += 1
    return n


def tourner() -> dict:
    """Passage complet (thread de la réconciliation, session propre)."""
    from core.database import SessionLocal
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        res = {"versements": versements(db, now), "resumes": resumes(db, now), "veilles": veilles(db, now)}
        res["purge"] = db.query(NotificationSent).filter(
            NotificationSent.created_at < now - PURGE_APRES).delete(synchronize_session=False)
        db.commit()
        return res
    finally:
        db.close()
