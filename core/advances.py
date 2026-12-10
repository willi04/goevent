"""
core/advances.py
Avance sur recettes (lot L, décision CTO du 08/12/2026), partagée par la demande de l'organisateur
(api/organizer.py), la validation admin (api/admin.py) et le tableau de bord (/organizer/stats).

⚠️ ZONE FINANCIÈRE — argent sortant AVANT l'événement. Le risque : un événement annulé après le
versement (GoEvent rembourse les acheteurs et récupère l'avance auprès de l'organisateur, au titre
de l'engagement signé). D'où les bornes, toutes recontrôlées à la validation :
- avance ouverte par l'admin pour CET organisateur (vérifié, engagement signé), taux et plafond à lui ;
- jamais sur un premier événement : il faut un événement passé, non annulé, avec des billets payés ;
- au moins AVANCE_MIN_BILLETS billets payés EN LIGNE sur l'événement (le cash n'est pas chez GoEvent) ;
- à partir de J-AVANCE_JOURS_AVANT et avant le début ; une seule par événement ;
- aucune demande d'annulation en cours ou traitée ;
- montant = taux × part organisateur encaissée en ligne, plafonné, jamais plus que le disponible.

Une avance est une PayoutRequest kind="avance" : elle consomme la cagnotte comme un retrait
(core/payouts.deja_engage) ; le solde retiré 48 h après l'événement en est réduit d'autant.
"""
import math
from datetime import datetime, timedelta

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from core.config import settings
from core.payouts import ACTIVE_PAYOUT_STATUSES, PAYOUT_DELAY_HOURS, cagnotte_retirable, deja_engage, montant_fini
from models.advance import AdvanceAgreement
from models.event import Event
from models.partner import CancellationRequest
from models.payment import Payment, PayoutRequest
from models.ticket import Ticket

AVANCE = "avance"
MONTANT_MIN = 1000   # FCFA : en dessous, un virement ne vaut pas ses frais


def avance_ouverte_le(event) -> datetime | None:
    if not event or not event.event_date:
        return None
    return event.event_date - timedelta(days=settings.AVANCE_JOURS_AVANT)


def regles(event, now: datetime, accord, historique_ok: bool, annulation: str | None, avance_active: bool,
           billets_en_ligne: int, net: float, engage: float, validation: bool = False) -> tuple[int, str | None]:
    """(montant, motif de refus ou None). Fonction pure : mêmes règles pour la demande, la validation
    et l'affichage. À la validation, la fenêtre de dates n'est pas recontrôlée (l'admin peut valider
    après le début) ; tout le reste l'est, montant compris."""
    if event is None:
        return 0, "Événement introuvable"
    if accord is None:
        return 0, ("Avance non ouverte sur votre compte : GoEvent l'ouvre après vérification de "
                   "l'organisateur et signature de l'engagement.")
    if annulation == "traite":
        return 0, "Événement annulé : pas d'avance."
    if annulation == "en_attente":
        return 0, "Demande d'annulation en cours : pas d'avance."
    if getattr(event, "is_demo", False) or not event.is_active:
        return 0, "Événement d'exemple ou retiré du site : pas d'avance."
    if not event.event_date:
        return 0, "Date de l'événement inconnue : pas d'avance."
    if avance_active:
        return 0, "Avance déjà demandée pour cet événement (une seule par événement)."
    if not historique_ok:
        return 0, ("Pas d'avance sur un premier événement : il faut un événement passé, "
                   "non annulé, avec des billets vendus.")
    if not validation:
        ouvre = avance_ouverte_le(event)
        if now < ouvre:
            return 0, "Avance possible à partir du %s (UTC), %d jours avant l'événement." % (
                ouvre.strftime("%d/%m/%Y %H:%M"), settings.AVANCE_JOURS_AVANT)
        if now >= event.event_date:
            return 0, "Événement commencé : le solde se retire %d h après l'événement." % PAYOUT_DELAY_HOURS
    if billets_en_ligne < settings.AVANCE_MIN_BILLETS:
        return 0, "Avance possible à partir de %d billets payés en ligne (%d aujourd'hui)." % (
            settings.AVANCE_MIN_BILLETS, billets_en_ligne)
    montant = math.floor(min(net * accord.rate_pct / 100.0, float(accord.cap_fcfa), net - engage))
    if montant < MONTANT_MIN:
        return 0, "Montant d'avance trop faible (moins de %d FCFA)." % MONTANT_MIN
    return int(montant), None


def evenements_reussis(db: Session, organizer_id: int, now: datetime) -> set:
    """Événements passés de l'organisateur, non annulés, avec au moins un billet payé (hors gratuits)."""
    annules = db.query(CancellationRequest.event_id).filter(CancellationRequest.status == "traite")
    rows = db.query(Event.id).join(Ticket, Ticket.event_id == Event.id).filter(
        Event.organizer_id == organizer_id,
        Event.event_date < now,
        Event.is_demo.isnot(True),
        Ticket.payment_status.in_(("paye", "paye_cash")),
        or_(Ticket.payment_method.is_(None), Ticket.payment_method.notin_(("gratuit", "courtoisie"))),
        Event.id.notin_(annules),
    ).distinct().all()
    return {r[0] for r in rows}


def _billets_en_ligne(db: Session, event_id: int) -> int:
    return db.query(func.count(Payment.id)).join(Ticket, Payment.ticket_id == Ticket.id).filter(
        Ticket.event_id == event_id,
        Payment.status == "completed",
        or_(Ticket.payment_method.is_(None), Ticket.payment_method.notin_(("cash", "gratuit", "courtoisie"))),
    ).scalar() or 0


def _statut_annulation(db: Session, event_id: int) -> str | None:
    statuts = {s for (s,) in db.query(CancellationRequest.status).filter(
        CancellationRequest.event_id == event_id,
        CancellationRequest.status.in_(("traite", "en_attente"))).all()}
    return "traite" if "traite" in statuts else ("en_attente" if statuts else None)


def controle_avance(db: Session, event, exclude_id: int | None = None,
                    validation: bool = False) -> tuple[int, str | None]:
    """(montant autorisé, motif de refus ou None), recalculé en base. À la demande ET à la validation."""
    if event is None:
        return 0, "Événement introuvable"
    now = datetime.utcnow()
    accord = db.query(AdvanceAgreement).filter(AdvanceAgreement.organizer_id == event.organizer_id).first()
    q = db.query(PayoutRequest.id).filter(PayoutRequest.event_id == event.id, PayoutRequest.kind == AVANCE,
                                          PayoutRequest.status.in_(ACTIVE_PAYOUT_STATUSES))
    if exclude_id is not None:
        q = q.filter(PayoutRequest.id != exclude_id)
    engage = deja_engage(db, event.id, exclude_id)
    net = montant_fini(cagnotte_retirable(db, event.id))
    if engage is None or net is None:
        return 0, "Montant incalculable (demande antérieure illisible) : contactez le support."
    reussis = evenements_reussis(db, event.organizer_id, now) if accord else set()
    return regles(event, now, accord, bool(reussis - {event.id}), _statut_annulation(db, event.id),
                  q.first() is not None, _billets_en_ligne(db, event.id), net, engage, validation)


def etat_avances(db: Session, organizer_id: int, events, fin: dict, annulations: dict) -> dict:
    """Bloc « avance » de chaque événement pour le tableau de bord, en 3 requêtes. Informe seulement :
    controle_avance tranche à la demande et à la validation."""
    accord = db.query(AdvanceAgreement).filter(AdvanceAgreement.organizer_id == organizer_id).first()
    if accord is None:
        return {e.id: {"offered": False} for e in events}
    now = datetime.utcnow()
    reussis = evenements_reussis(db, organizer_id, now)
    derniere = {}
    ids = [e.id for e in events]
    if ids:
        for eid, st, amount in db.query(PayoutRequest.event_id, PayoutRequest.status, PayoutRequest.amount).filter(
                PayoutRequest.event_id.in_(ids), PayoutRequest.kind == AVANCE).order_by(PayoutRequest.id).all():
            derniere[eid] = (st, amount)
    out = {}
    for e in events:
        f = fin.get(e.id) or {}
        st, amount = derniere.get(e.id, (None, None))
        montant, motif = regles(
            e, now, accord, bool(reussis - {e.id}), annulations.get(e.id), st in ACTIVE_PAYOUT_STATUSES,
            int(f.get("tickets_paid_online", 0)), float(f.get("net_fcfa", 0)),
            float(f.get("paid_out_fcfa", 0)) + float(f.get("in_progress_fcfa", 0)))
        ouvre = avance_ouverte_le(e)
        out[e.id] = {
            "offered": True,
            "rate_pct": accord.rate_pct,
            "cap_fcfa": accord.cap_fcfa,
            "amount_fcfa": montant,                       # 0 si refus
            "blocked_reason": motif,                      # None = demande possible
            "opens_at": ouvre.isoformat() + "Z" if ouvre else None,
            "min_tickets": settings.AVANCE_MIN_BILLETS,
            "status": st,                                 # dernière avance : en_attente | en_cours | paye | annule
            "requested_fcfa": int(montant_fini(amount) or 0) if st else 0,
        }
    return out
