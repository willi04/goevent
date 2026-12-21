"""
api/organizer.py
Routeur organisateur : demande de retrait (payout), historique des retraits,
statistiques de ventes, demande d'annulation d'événement, gestion des agents.
"""
import re
from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from core.database import get_db
from core.limiter import limiter, user_key
from core.permissions import get_current_organizer
from core.security import log_security_event, hash_pin, verify_pin
from core.auth_sessions import revoke_all
from models.event import Event
from models.ticket import Ticket
from models.user import User
from models.payment import Payment, PayoutRequest
from core.payouts import cagnottes_retirables, controle_retrait, finances
from core import event_report
from core.advances import AVANCE, controle_avance, etat_avances
from core.founders import evenements_fondateurs
from core.email import envoyer_alerte_annulation_admin, envoyer_alerte_numero_retrait, envoyer_alerte_retrait_admin
from models.partner import CancellationRequest
from schemas.partner import CancelRequestCreate
from schemas.auth import AgentCreate, AgentPinReset
from pydantic import BaseModel
from core.scan_events import refus_cible_agent
from utils.serializers import _event_dict

router = APIRouter()


# ── DEMANDE DE RETRAIT ──────────────────────────────────────────
@router.post("/organizer/payout-request")
@limiter.limit("10/hour")
async def create_payout_request(request: Request, data: dict, background_tasks: BackgroundTasks,
                                db: Session = Depends(get_db), user: User = Depends(get_current_organizer)):
    """Demande de retrait de TOUTE la cagnotte disponible d'un événement.
    Le montant est calculé ici (core/payouts.py), jamais lu du navigateur : avant, un « amount »
    fourni (NaN compris) était seulement borné, et un NaN enregistré débloquait tout montant ensuite."""
    return _demande_versement(request, data, background_tasks, db, user, "solde")


def _demande_versement(request: Request, data: dict, background_tasks: BackgroundTasks, db: Session,
                       user: User, kind: str):
    """Retrait du solde (48 h après l'événement) ou avance sur recettes (lot L, avant l'événement) :
    même circuit, montant toujours calculé par le serveur, numéro figé à la demande."""
    try:
        event_id = int(data.get("event_id"))
    except (TypeError, ValueError):
        raise HTTPException(400, "Données invalides")

    # Lot V : l'alerte « numéro de retrait changé » et les avis de versement partent à l'adresse
    # CONFIRMÉE : sans elle, un compte détourné viderait la cagnotte sans que le titulaire le sache.
    if not user.email:
        raise HTTPException(400, "Confirmez d'abord votre adresse e-mail (Paramètres) : les alertes de "
                                 "sécurité de vos retraits y sont envoyées.")
    phone_number = str(data.get("phone_number") or "").strip() or user.orange_money
    if not phone_number or not re.match(r"^\+236\d{8}$", phone_number):
        raise HTTPException(400, "Numéro Orange Money invalide (format +236XXXXXXXX)")

    # Verrou sur l'événement : deux demandes simultanées ne passent pas toutes les deux
    event = db.query(Event).filter(
        Event.id == event_id, Event.organizer_id == user.id
    ).with_for_update().first()
    if not event:
        raise HTTPException(404, "Événement introuvable")

    montant, refus = controle_avance(db, event) if kind == AVANCE else controle_retrait(db, event)
    if refus:
        raise HTTPException(400, refus)

    ancien = user.orange_money
    if phone_number != ancien:
        user.orange_money = phone_number
    new_request = PayoutRequest(event_id=event.id, organizer_id=user.id, amount=montant,
                                phone_number=phone_number, status="en_attente", kind=kind)
    db.add(new_request)
    db.commit()

    if phone_number != ancien:
        # Numéro de destination des fonds : action sensible, tracée ET signalée au titulaire du compte
        # (un compte volé qui change le numéro détournerait la cagnotte).
        log_security_event(db, "payout_phone_changed", request, user.id,
                           f"orange_money {ancien} -> {phone_number} (retrait {new_request.id})")
        if user.email:
            background_tasks.add_task(envoyer_alerte_numero_retrait, user.email, user.org_name or user.full_name,
                                      ancien, phone_number, int(montant))
    # Lot J : l'équipe est prévenue (une avance se traite avant le début de l'événement)
    admins = [e for (e,) in db.query(User.email).filter(User.role == "admin", User.is_active == True,  # noqa: E712
                                                         User.email.isnot(None)).all() if e]
    if admins:
        background_tasks.add_task(envoyer_alerte_retrait_admin, admins, user.org_name or user.full_name,
                                  event.title, int(montant), kind == AVANCE, event.event_date)
    log_security_event(db, "advance_requested" if kind == AVANCE else "payout_requested", request, user.id,
                       f"{'Avance' if kind == AVANCE else 'Retrait'} {new_request.id} : {int(montant)} FCFA, "
                       f"événement {event.id} -> {phone_number}")
    return {"status": "success", "amount": int(montant), "kind": kind,
            "message": "%s de %s FCFA envoyée ! L'admin la validera sous 48h." % (
                "Demande d'avance" if kind == AVANCE else "Demande", f"{int(montant):,}".replace(",", " "))}


# ── AVANCE SUR RECETTES (lot L) ─────────────────────────────────
@router.post("/organizer/advance-request")
@limiter.limit("10/hour", key_func=user_key)
async def create_advance_request(request: Request, data: dict, background_tasks: BackgroundTasks,
                                 db: Session = Depends(get_db), user: User = Depends(get_current_organizer)):
    """Avance avant l'événement (core/advances.py) : montant calculé par le serveur, une par événement,
    déduite du solde ; validée par l'admin comme un retrait (recontrôle complet au virement)."""
    return _demande_versement(request, data, background_tasks, db, user, AVANCE)


# ── HISTORIQUE DES RETRAITS ─────────────────────────────────────
@router.get("/organizer/payouts")
def get_my_payouts(db: Session = Depends(get_db), current_user: User = Depends(get_current_organizer)):
    payouts = (
        db.query(PayoutRequest)
        .filter(PayoutRequest.organizer_id == current_user.id)
        .order_by(PayoutRequest.created_at.desc())
        .all()
    )

    # Résolution des titres d'événements en UNE requête (anti N+1)
    event_ids = {p.event_id for p in payouts}
    events_map = {}
    if event_ids:
        events = db.query(Event).filter(Event.id.in_(event_ids)).all()
        events_map = {e.id: e for e in events}

    return [{
        "id": p.id,
        "event_id": p.event_id,
        "event_title": events_map[p.event_id].title if p.event_id in events_map else "Événement inconnu",
        "amount": p.amount,
        "status": p.status,
        "kind": p.kind or "solde",
        "created_at": p.created_at.isoformat(),
    } for p in payouts]


# ── STATS ORGANISATEUR ──────────────────────────────────────────
@router.get("/organizer/stats")
def organizer_stats(db: Session = Depends(get_db), current_user: User = Depends(get_current_organizer)):
    events = db.query(Event).filter(Event.organizer_id == current_user.id).all()

    total_sold = sum(e.seats_sold for e in events)
    active_events = [e for e in events if e.is_active and e.event_date >= datetime.utcnow()]

    cagnottes = cagnottes_retirables(db, [e.id for e in events])   # une requête (avant : une par événement)
    total_cagnotte_globale = sum(cagnottes.values())

    fondateurs = evenements_fondateurs(db, [e.id for e in events])   # offre fondateurs (lot D)

    # Statut de la demande d'annulation par événement (une requête) : « traite » prime sur
    # « en_attente », qui prime sur le dernier refus (« rejete », motif de l'équipe joint).
    annulations, motifs_refus = {}, {}
    rang = {"traite": 3, "en_attente": 2, "rejete": 1}
    if events:
        for eid, st, note in db.query(CancellationRequest.event_id, CancellationRequest.status,
                                      CancellationRequest.admin_note).filter(
                CancellationRequest.event_id.in_([e.id for e in events]),
                CancellationRequest.status.in_(tuple(rang))).order_by(CancellationRequest.id).all():
            if rang[st] >= rang.get(annulations.get(eid), 0):
                annulations[eid] = st
                if st == "rejete":
                    motifs_refus[eid] = note
    montants = finances(db, events, {eid for eid, st in annulations.items() if st == "traite"})
    avances = etat_avances(db, current_user.id, events, montants, annulations)   # lot L
    detail = event_report.details(db, events)                                     # lot M2

    # Tri par event_date DESC (plus proche/futur d'abord, passés à la fin).
    # Cohérent avec le tri appliqué côté front dans organisation_dashboard.html
    # section "Mes événements" — évite un tri côté client sur données partielles.
    # Pas de limite : l'orga doit voir tous ses events (liste complète + select
    # de la modal code promo qui utilise stats.events).
    sorted_events = sorted(
        events,
        key=lambda ev: ev.event_date or datetime.min,
        reverse=True,
    )
    events_data = []
    for e in sorted_events:
        cagnotte_event = cagnottes[e.id]

        f = montants[e.id]
        events_data.append({
            **_event_dict(e),
            "revenue": f["gross_fcfa"],      # avant : seats_sold × prix (faux : en attente, gratuits, promos)
            "cagnotte": cagnotte_event,
            "finances": f,                   # lot H1 : montants calculés par le serveur
            "has_sales": bool(f["tickets_paid"] or f["tickets_free"] or f["tickets_pending"]),
            "cancellation_status": annulations.get(e.id),   # None | en_attente | traite | rejete
            "cancellation_note": motifs_refus.get(e.id) if annulations.get(e.id) == "rejete" else None,
            "founder_offer": e.id in fondateurs,             # commission organisateur 0 % (lot D)
            "advance": avances[e.id],                        # avance sur recettes (lot L)
            "tiers_sales": detail[e.id]["tiers"],            # ventes par catégorie (lot M2)
            "checkin": detail[e.id]["checkin"],              # entrées : scannés / valides (lot M2)
            "fill_rate": round(e.seats_sold / e.total_seats * 100, 1) if e.total_seats else 0,
        })

    # Lot M1 : totaux du tableau de bord, mêmes montants que « Gérer l'événement » (core/payouts.finances).
    # total_sold (places occupées : paiements en cours, gratuits et invitations compris) gardé pour compatibilité.
    somme = lambda k: sum((montants[e.id].get(k) or 0) for e in events)
    totaux = {k: somme(k) for k in ("tickets_paid", "tickets_free", "tickets_comp", "tickets_pending",
                                    "gross_fcfa", "net_fcfa", "available_fcfa", "paid_out_fcfa", "in_progress_fcfa")}
    return {
        "total_events": len(events),
        "active_events": len(active_events),
        "total_sold": total_sold,
        "totals": totaux,
        "total_revenue": total_cagnotte_globale,
        "org_name": current_user.org_name or current_user.full_name,
        "org_type": current_user.org_type or current_user.role,
        "events": events_data,
    }


# ── RELEVÉ DE VENTES (lots M2 CSV, M3 PDF) ──────────────────────
def _releve(db: Session, event_id: int, user: User):
    event = db.query(Event).filter(Event.id == event_id, Event.organizer_id == user.id).first()
    if not event:
        raise HTTPException(404, "Événement introuvable")
    annule = db.query(CancellationRequest.id).filter(CancellationRequest.event_id == event.id,
                                                     CancellationRequest.status == "traite").first() is not None
    f = finances(db, [event], {event.id} if annule else set())[event.id]
    nom = re.sub(r"[^A-Za-z0-9]+", "_", event.title or "evenement").strip("_")[:40] or "evenement"
    return event, f, "releve_%s_%s" % (nom, datetime.utcnow().strftime("%Y%m%d"))


@router.get("/organizer/events/{event_id}/statement.csv")
@limiter.limit("30/hour", key_func=user_key)
def event_statement(request: Request, event_id: int, db: Session = Depends(get_db),
                    current_user: User = Depends(get_current_organizer)):
    """Relevé CSV d'un de ses événements : récapitulatif (mêmes montants que « Gérer l'événement »)
    et une ligne par billet délivré, sans nom ni numéro d'acheteur."""
    from fastapi.responses import Response
    event, f, fichier = _releve(db, event_id, current_user)
    contenu = event_report.releve_csv(db, event, f, current_user.org_name or current_user.full_name or "")
    return Response(contenu.encode("utf-8"), media_type="text/csv; charset=utf-8", headers={
        "Content-Disposition": 'attachment; filename="%s.csv"' % fichier, "Cache-Control": "no-store"})


@router.get("/organizer/events/{event_id}/statement.pdf")
@limiter.limit("30/hour", key_func=user_key)
def event_statement_pdf(request: Request, event_id: int, db: Session = Depends(get_db),
                        current_user: User = Depends(get_current_organizer)):
    """Même relevé en PDF A4 paysage."""
    from fastapi.responses import Response
    event, f, fichier = _releve(db, event_id, current_user)
    contenu = event_report.releve_pdf(db, event, f, current_user.org_name or current_user.full_name or "")
    return Response(contenu, media_type="application/pdf", headers={
        "Content-Disposition": 'attachment; filename="%s.pdf"' % fichier, "Cache-Control": "no-store"})


# ── DEMANDE D'ANNULATION ────────────────────────────────────────
@router.post("/organizer/events/{event_id}/cancel-request")
@limiter.limit("10/hour", key_func=user_key)
def request_cancellation(request: Request, event_id: int, data: CancelRequestCreate,
                         background_tasks: BackgroundTasks, db: Session = Depends(get_db),
                         current_user: User = Depends(get_current_organizer)):
    reason = (data.reason or "").strip()
    if len(reason) < 100:
        raise HTTPException(400, "La raison doit faire au moins 100 caractères.")
    if len(reason) > 3000:
        raise HTTPException(400, "La raison ne doit pas dépasser 3 000 caractères.")

    event = db.query(Event).filter(Event.id == event_id, Event.organizer_id == current_user.id) \
        .with_for_update().first()
    if not event:
        raise HTTPException(404, "Événement introuvable")
    # Après l'événement, rembourser n'est plus une annulation mais un litige : support.
    if event.event_date and event.event_date <= datetime.utcnow():
        raise HTTPException(400, "Événement commencé ou terminé : l'annulation n'est plus possible. "
                                 "Contactez le support pour tout litige.")
    deja = db.query(CancellationRequest.status).filter(
        CancellationRequest.event_id == event.id,
        CancellationRequest.status.in_(("en_attente", "traite")),
    ).first()
    if deja:
        raise HTTPException(409, "Événement déjà annulé." if deja[0] == "traite"
                            else "Une demande d'annulation est déjà en cours d'examen pour cet événement.")

    cancel_req = CancellationRequest(
        event_id=event.id,
        organizer_id=current_user.id,
        reason=reason,
    )
    db.add(cancel_req)
    db.commit()

    payes = db.query(Ticket.id).filter(Ticket.event_id == event.id, Ticket.payment_status == "paye",
                                       Ticket.payment_method.notin_(("gratuit", "courtoisie"))).count()
    log_security_event(db, "event_cancel_requested", request, current_user.id,
                       f"Demande {cancel_req.id} : événement {event.id}, {payes} billet(s) payé(s)")
    # Avant : un print() dans les logs Render, personne n'était prévenu.
    admins = [e for (e,) in db.query(User.email).filter(User.role == "admin", User.is_active == True,
                                                         User.email.isnot(None)).all() if e]
    if admins:
        background_tasks.add_task(envoyer_alerte_annulation_admin, admins,
                                  current_user.org_name or current_user.full_name, event.title, event.id,
                                  event.event_date, payes)

    return {"message": "Demande d'annulation soumise.", "status": "en_attente"}


# ── GESTION DES AGENTS (côté organisateur) ──────────────────────
@router.post("/organizer/create-agent")
@limiter.limit("20/hour", key_func=user_key)     # lot M3 : les réponses disent si un numéro a un compte
def create_agent(request: Request, agent: AgentCreate, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_organizer)):
    if len(agent.pin_code) != 6 or not agent.pin_code.isdigit():
        raise HTTPException(400, "Le PIN doit être 6 chiffres")

    event = db.query(Event).filter(
        Event.id == agent.event_id, Event.organizer_id == current_user.id
    ).first()
    if not event:
        raise HTTPException(404, "Événement introuvable")
    refus = refus_cible_agent(db, event)   # lot I : pas d'agent sur un événement terminé, annulé, exemple
    if refus:
        raise HTTPException(409, refus)

    org_name_actuel = current_user.org_name or current_user.full_name

    existing_user = db.query(User).filter(User.phone_number == agent.phone_number).first()

    if existing_user:
        # CAS A : compte actif d'un autre type
        if existing_user.is_active and existing_user.role != "agent":
            raise HTTPException(400,
                "Ce numéro est déjà utilisé par un autre type de compte (fan, organisateur, etc.).")

        # CAS B : agent actif
        if existing_user.is_active and existing_user.role == "agent":
            if existing_user.org_name == org_name_actuel:
                raise HTTPException(400, f"{existing_user.full_name} est déjà un agent dans votre équipe.")
            else:
                raise HTTPException(400, "Ce numéro appartient à un agent d'une autre organisation.")

        # CAS C : agent désactivé → réactivation
        if not existing_user.is_active and existing_user.role == "agent":
            existing_user.is_active = True
            existing_user.full_name = agent.full_name
            existing_user.pin_hash = hash_pin(agent.pin_code)
            existing_user.org_name = org_name_actuel
            existing_user.agent_event_id = agent.event_id
            existing_user.failed_login_attempts = 0
            existing_user.locked_until = None
            db.commit()
            revoke_all(db, existing_user.id, "agent_reactivated")   # nouveau PIN : anciennes sessions closes

            log_security_event(db, "agent_reactivated", None, current_user.id,
                               f"Agent {existing_user.full_name} ({existing_user.phone_number}) réactivé pour event {event.id}")

            return {
                "message": f"Agent {existing_user.full_name} réactivé avec succès pour cet événement.",
                "reactivated": True,
            }

        # CAS D : compte désactivé d'un autre type
        if not existing_user.is_active:
            raise HTTPException(400,
                "Ce numéro appartient à un compte désactivé d'un autre type. Contactez le support.")

    # CAS E : numéro nouveau
    new_agent = User(
        phone_number=agent.phone_number,
        full_name=agent.full_name,
        pin_hash=hash_pin(agent.pin_code),
        role="agent",
        org_name=org_name_actuel,
        agent_event_id=agent.event_id,
    )
    db.add(new_agent)
    db.commit()

    log_security_event(db, "agent_created", None, current_user.id,
                       f"Nouvel agent {new_agent.full_name} créé pour event {event.id}")

    return {"message": "Agent créé avec succès", "reactivated": False}


def _my_agents_query(db: Session, organizer: User):
    """
    Agents de l'orga = agents assignés à un event DONT IL EST PROPRIÉTAIRE.
    Ancien critère org_name : éditable via PUT /auth/me → n'importe qui
    pouvait lister (téléphones) ou supprimer les agents d'un concurrent.
    """
    my_event_ids = db.query(Event.id).filter(Event.organizer_id == organizer.id)
    return db.query(User).filter(
        User.role == "agent",
        User.agent_event_id.in_(my_event_ids),
    )


@router.get("/organizer/agents")
def get_agents(db: Session = Depends(get_db), current_user: User = Depends(get_current_organizer)):
    agents = (
        _my_agents_query(db, current_user)
        .filter(User.is_active == True)
        .order_by(User.created_at.desc())
        .all()
    )

    # Résolution des événements en UNE requête (anti N+1)
    event_ids = {a.agent_event_id for a in agents if a.agent_event_id}
    events_map = {}
    if event_ids:
        events = db.query(Event).filter(Event.id.in_(event_ids)).all()
        events_map = {e.id: e for e in events}

    maintenant = datetime.utcnow()

    def _gere_par_goevent(a):
        ev = events_map.get(a.agent_event_id)
        return a.org_name == "GoEvent" or (ev is not None and ev.visibility == "private")

    return [{
        "id": a.id,
        "full_name": a.full_name,
        "phone_number": a.phone_number,
        "event_id": a.agent_event_id,
        "event_name": events_map[a.agent_event_id].title if a.agent_event_id in events_map else "Événement supprimé",
        "event_date": (events_map[a.agent_event_id].event_date.isoformat() + "Z"
                       if a.agent_event_id in events_map and events_map[a.agent_event_id].event_date else None),
        "managed_by_goevent": _gere_par_goevent(a),   # invitations : réaffectation par GoEvent seulement
        "locked": bool(a.locked_until and a.locked_until > maintenant),   # 5 PIN faux : bloqué 15 min
    } for a in agents]


# ── BILLETS DE COURTOISIE (lot K) ───────────────────────────────
class CompsIn(BaseModel):
    names: list[str]
    tier_name: str | None = None


def _noms(names) -> list:
    out = []
    for n in names or []:
        n = " ".join("".join(ch for ch in str(n) if ord(ch) >= 32).split())
        if n:
            if len(n) < 2 or len(n) > 80:
                raise HTTPException(400, "Nom d'invité : 2 à 80 caractères (« %s »)." % n[:30])
            out.append(n)
    if not out or len(out) > 20:
        raise HTTPException(400, "Indiquez de 1 à 20 invités (un nom par ligne).")
    return out


@router.get("/organizer/events/{event_id}/comps")
def list_comps(event_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_organizer)):
    from core import comps
    ev = comps.evenement(db, event_id, current_user.id)
    billets = (db.query(Ticket).filter(Ticket.event_id == ev.id, Ticket.payment_method == "courtoisie",
                                       Ticket.user_id == current_user.id).order_by(Ticket.id.desc()).all())
    return {"max": comps.plafond(ev), "issued": comps.emises(db, ev.id), "tickets": [comps.vue(t) for t in billets]}


@router.post("/organizer/events/{event_id}/comps")
@limiter.limit("30/hour", key_func=user_key)
def create_comps(request: Request, event_id: int, data: CompsIn, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_organizer)):
    """Invitations de courtoisie : un billet par nom, place décomptée, plafond par événement."""
    from core import comps
    noms = _noms(data.names)
    ev = comps.evenement(db, event_id, current_user.id, lock=True)
    billets = comps.emettre(db, ev, current_user.id, noms, data.tier_name)
    db.commit()
    log_security_event(db, "comp_tickets_issued", request, current_user.id,
                       "%d invitation(s) événement %d" % (len(billets), ev.id))
    return {"tickets": [comps.vue(t) for t in billets], "issued": comps.emises(db, ev.id), "max": comps.plafond(ev)}


@router.delete("/organizer/comps/{ticket_id}")
@limiter.limit("60/hour", key_func=user_key)
def revoke_comp(request: Request, ticket_id: int, db: Session = Depends(get_db),
                current_user: User = Depends(get_current_organizer)):
    """Retire une invitation non utilisée : billet annulé (QR refusé au scanner), place libérée."""
    from utils.locks import lock_event_for_release
    t = (db.query(Ticket).filter(Ticket.id == ticket_id, Ticket.user_id == current_user.id,
                                 Ticket.payment_method == "courtoisie").with_for_update().first())
    if not t:
        raise HTTPException(404, "Invitation introuvable")
    if t.payment_status != "paye":
        raise HTTPException(409, "Invitation déjà retirée.")
    if t.is_used:
        raise HTTPException(409, "Invitation déjà utilisée à l'entrée : impossible de la retirer.")
    ev = lock_event_for_release(db, t.event_id)
    t.payment_status = "annule"
    if ev and (ev.seats_sold or 0) > 0:
        ev.seats_sold -= 1
    db.commit()
    log_security_event(db, "comp_ticket_revoked", request, current_user.id, "Invitation %d retirée" % t.id)
    return {"ok": True}


class AgentReassign(BaseModel):
    event_id: int


@router.patch("/organizer/agents/{agent_id}")
@limiter.limit("30/hour", key_func=user_key)
def reassign_agent(request: Request, agent_id: int, data: AgentReassign, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_organizer)):
    """Lot I : rattacher un agent de l'équipe à un autre événement de l'organisateur (même compte,
    même PIN). Son scanner suit au prochain chargement (/agent/current-event lu en base) ; ses
    droits de scan passent immédiatement au nouvel événement (_can_operate_event)."""
    agent = _my_agents_query(db, current_user).filter(User.id == agent_id, User.is_active == True).first()  # noqa: E712
    if not agent:
        raise HTTPException(404, "Agent introuvable")
    actuel = db.query(Event).filter(Event.id == agent.agent_event_id).first()
    if agent.org_name == "GoEvent" or (actuel is not None and actuel.visibility == "private"):
        raise HTTPException(409, "Agent d'invitations géré par GoEvent : réaffectation par GoEvent.")
    cible = db.query(Event).filter(Event.id == data.event_id, Event.organizer_id == current_user.id).first()
    if not cible:
        raise HTTPException(404, "Événement introuvable")
    if cible.id == agent.agent_event_id:
        raise HTTPException(400, "L'agent est déjà affecté à cet événement.")
    refus = refus_cible_agent(db, cible)
    if refus:
        raise HTTPException(409, refus)
    ancien = agent.agent_event_id
    agent.agent_event_id = cible.id
    db.commit()
    log_security_event(db, "agent_reassigned", request, current_user.id,
                       "Agent %d : événement %s -> %d" % (agent.id, ancien, cible.id))
    return {"id": agent.id, "event_id": cible.id, "event_name": cible.title,
            "message": "%s est affecté à « %s »." % (agent.full_name, cible.title)}


@router.post("/organizer/agents/{agent_id}/reset-pin")
@limiter.limit("20/hour", key_func=user_key)
def reset_agent_pin(request: Request, agent_id: int, data: AgentPinReset, db: Session = Depends(get_db),
                    current_user: User = Depends(get_current_organizer)):
    """Nouveau PIN choisi par l'organisateur pour un agent de son équipe (PIN oublié, agent bloqué
    après 5 essais, téléphone perdu ou prêté). Avant : supprimer puis recréer l'agent.
    Débloque le compte et ferme toutes ses sessions : le scanner de l'agent se déconnecte, ses
    entrées non synchronisées restent sur le téléphone et partent à la reconnexion."""
    agent = _my_agents_query(db, current_user).filter(User.id == agent_id, User.is_active == True  # noqa: E712
                                                      ).with_for_update().first()
    if not agent:
        raise HTTPException(404, "Agent introuvable")
    ev_agent = db.query(Event).filter(Event.id == agent.agent_event_id).first()
    if agent.org_name == "GoEvent" or (ev_agent is not None and ev_agent.visibility == "private"):
        raise HTTPException(409, "Agent d'invitations géré par GoEvent : contactez GoEvent.")
    if agent.pin_hash and verify_pin(data.pin_code, agent.pin_hash):
        raise HTTPException(400, "Choisissez un PIN différent de l'actuel.")
    etait_bloque = bool(agent.locked_until and agent.locked_until > datetime.utcnow())
    agent.pin_hash = hash_pin(data.pin_code)
    agent.failed_login_attempts = 0
    agent.locked_until = None
    db.commit()
    revoke_all(db, agent.id, "agent_pin_reset")
    log_security_event(db, "agent_pin_reset", request, current_user.id,
                       "Agent %d : PIN réinitialisé par l'organisateur%s" % (agent.id, " (était bloqué)" if etait_bloque else ""))
    return {"id": agent.id, "message": "Nouveau PIN enregistré pour %s : communiquez-le-lui de vive voix." % agent.full_name}


@router.delete("/organizer/agents/{agent_id}")
@limiter.limit("30/hour", key_func=user_key)
def delete_agent(request: Request, agent_id: int, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_organizer)):
    agent = _my_agents_query(db, current_user).filter(User.id == agent_id).first()
    if not agent:
        raise HTTPException(404, "Agent introuvable")
    # Lot M3 : même règle que la réaffectation (avant : l'organisateur pouvait supprimer l'agent
    # d'invitations placé par GoEvent sur son événement privé)
    ev_agent = db.query(Event).filter(Event.id == agent.agent_event_id).first()
    if agent.org_name == "GoEvent" or (ev_agent is not None and ev_agent.visibility == "private"):
        raise HTTPException(409, "Agent d'invitations géré par GoEvent : contactez GoEvent pour le retirer.")

    # Historique cash → désactivation (FK tickets.cash_collected_by sans ondelete :
    # le DELETE levait une IntegrityError 500). Même règle que /agent/delete-account.
    has_cash_history = db.query(Ticket.id).filter(
        Ticket.cash_collected_by == agent.id
    ).first() is not None
    if has_cash_history:
        agent.is_active = False
        agent.agent_event_id = None
    else:
        db.delete(agent)          # sessions supprimées en cascade (FK ondelete CASCADE)
    db.commit()
    if has_cash_history:
        revoke_all(db, agent_id, "agent_removed")
    log_security_event(db, "agent_removed", None, current_user.id,
                       f"Agent {agent_id} retiré ({'désactivé' if has_cash_history else 'supprimé'})")
    return {"message": "Agent supprimé avec succès"}
