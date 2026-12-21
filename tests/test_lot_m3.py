"""Lot M3 : sections Promotion, Équipe et Audience du tableau de bord organisateur, relevé PDF."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

import main  # noqa: F401
from core.database import SessionLocal
from core.payment_processing import process_ngser_response
from models.event import Event
from models.promo import PromoCode
from models.promotion import BoostOrder, FbAdPackage
from models.ticket import Ticket
from models.user import SecurityLog, User
from tests.helpers import bearer, client, login, mkuser


def mkevent(orga, days=5, **kw):
    db = SessionLocal()
    kw.setdefault("is_active", True)
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, event_date=datetime.utcnow() + timedelta(days=days),
              location="Bangui", price=5000, total_seats=100, category="Concert", **kw)
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


async def _session_ok(order_id, amount):
    return 200, {"payment_url": "https://pay.example/" + order_id}


def _boost(ev, orga, status="actif", days=7, starts=None, ends=None, ref=None):
    db = SessionLocal()
    b = BoostOrder(organizer_id=orga.id, event_id=ev.id, package_code="%dd" % days, duration_days=days, amount_fcfa=10000,
                   status=status, payment_ref=ref or "BST-%s" % uuid.uuid4().hex[:16].upper(), starts_at=starts, ends_at=ends)
    db.add(b); db.commit(); db.refresh(b); db.close()
    return b


def test_boost_duree_limitee_et_un_seul_paiement_en_cours():
    cl = client(); orga = mkuser("organizer"); ev = mkevent(orga, days=5)
    h = bearer(login(cl, orga).json()["access_token"])
    with mock.patch("api.promotion.create_payment_session", _session_ok):
        r = cl.post("/organizer/boost/initiate", json={"event_id": ev.id, "package_code": "90d"}, headers=h)
        assert r.status_code == 400 and "5 jours" in r.json()["detail"]
        r = cl.post("/organizer/boost/initiate", json={"event_id": ev.id, "package_code": "7d"}, headers=h)
        assert r.status_code == 200 and r.json()["payment_url"]          # numéro plus demandé
        r = cl.post("/organizer/boost/initiate", json={"event_id": ev.id, "package_code": "7d"}, headers=h)
        assert r.status_code == 409


def test_boost_enchaine_apres_le_boost_actif_et_affiche_termine():
    orga = mkuser("organizer"); ev = mkevent(orga, days=40)
    fin = datetime.utcnow() + timedelta(days=3)
    _boost(ev, orga, starts=datetime.utcnow() - timedelta(days=4), ends=fin)
    nouveau = _boost(ev, orga, status="en_attente_om", starts=None, ends=None)
    db = SessionLocal()
    assert process_ngser_response(db, nouveau.payment_ref, "1", 10000)["action"] == "validated"
    db.close()
    db = SessionLocal(); b = db.get(BoostOrder, nouveau.id); db.close()
    assert abs((b.starts_at - fin).total_seconds()) < 2 and abs((b.ends_at - fin - timedelta(days=7)).total_seconds()) < 2
    # Boost « actif » dont la fin est passée : « expire » dans la liste de l'organisateur
    vieux = _boost(ev, orga, starts=datetime.utcnow() - timedelta(days=10), ends=datetime.utcnow() - timedelta(days=3))
    cl = client(); h = bearer(login(cl, orga).json()["access_token"])
    lst = {x["id"]: x for x in cl.get("/organizer/boost/my", headers=h).json()}
    assert lst[vieux.id]["status"] == "expire" and lst[nouveau.id]["status"] == "actif"


def test_paiement_tardif_d_un_boost_clos_trace_une_fois():
    orga = mkuser("organizer"); ev = mkevent(orga)
    b = _boost(ev, orga, status="expire_abandonne")
    db = SessionLocal()
    assert process_ngser_response(db, b.payment_ref, "1", 10000)["action"] == "late_payment_manual"
    assert process_ngser_response(db, b.payment_ref, "1", 10000)["action"] == "late_payment_manual"
    n = db.query(SecurityLog).filter(SecurityLog.event_type == "promo_late_payment",
                                     SecurityLog.details.like("%" + b.payment_ref + "%")).count()
    db.close()
    assert n == 1


def test_pack_fb_paye_annule_par_l_admin_seulement_avec_motif():
    orga = mkuser("organizer"); ev = mkevent(orga)
    db = SessionLocal()
    p = FbAdPackage(organizer_id=orga.id, event_id=ev.id, budget_fb_fcfa=35000, margin_fcfa=10500, total_paid_fcfa=45500,
                    utm_campaign="t-%s" % uuid.uuid4().hex[:10], status="paye_attente_cm", payment_ref="FBP-%s" % uuid.uuid4().hex[:10])
    db.add(p); db.commit(); pid = p.id; db.close()
    cl = client()
    cm = mkuser("staff", staff_function="cm")
    hc = bearer(login(cl, cm).json()["access_token"])
    assert cl.patch("/admin/fb-packages/%d" % pid, json={"action": "cancel"}, headers=hc).status_code == 403
    admin = mkuser("admin")
    ha = bearer(login(cl, admin).json()["access_token"])
    assert cl.patch("/admin/fb-packages/%d" % pid, json={"action": "cancel"}, headers=ha).status_code == 400
    r = cl.patch("/admin/fb-packages/%d" % pid, json={"action": "cancel", "cm_notes": "Événement reporté, remboursé"}, headers=ha)
    assert r.status_code == 200 and r.json()["status"] == "annule"
    db = SessionLocal()
    assert db.query(SecurityLog).filter(SecurityLog.event_type == "fbpack_cancelled_paid",
                                        SecurityLog.details.like("%#" + str(pid) + " %")).count() == 1
    db.close()


def test_codes_promo_controles():
    cl = client(); orga = mkuser("organizer"); ev = mkevent(orga); passe = mkevent(orga, days=-2)
    h = bearer(login(cl, orga).json()["access_token"])
    base = {"discount_type": "percent", "discount_value": 10}
    assert cl.post("/organizer/promo-codes", json={**base, "code": "SANSEV", "tier_name": "VIP"}, headers=h).status_code == 400
    assert cl.post("/organizer/promo-codes", json={**base, "code": "PASSE1", "event_id": passe.id}, headers=h).status_code == 400
    r = cl.post("/organizer/promo-codes", json={**base, "code": "OK%s" % uuid.uuid4().hex[:4].upper(), "event_id": ev.id}, headers=h)
    assert r.status_code == 200
    pid = r.json()["id"]
    assert cl.patch("/organizer/promo-codes/%d" % pid, json={"discount_value": 500}, headers=h).status_code == 400
    assert cl.patch("/organizer/promo-codes/%d" % pid, json={"discount_value": 50}, headers=h).status_code == 200


def test_agent_numero_normalise_pin_simple_refuse_agent_goevent_protege():
    cl = client(); orga = mkuser("organizer"); ev = mkevent(orga, days=2)
    h = bearer(login(cl, orga).json()["access_token"])
    num = "7%07d" % (uuid.uuid4().int % 10_000_000)
    body = {"full_name": "  Agent   Porte ", "phone_number": "%s %s" % (num[:2], num[2:]), "pin_code": "482915", "event_id": ev.id}
    r = cl.post("/organizer/create-agent", json={**body, "pin_code": "123456"}, headers=h)
    assert r.status_code == 422
    r = cl.post("/organizer/create-agent", json=body, headers=h)
    assert r.status_code == 200
    db = SessionLocal(); ag = db.query(User).filter(User.phone_number == "+236" + num).first(); db.close()
    assert ag and ag.full_name == "Agent Porte"
    prive = mkevent(orga, days=2, visibility="private")
    ag_go = mkuser("agent", agent_event_id=prive.id, org_name="GoEvent")
    assert cl.delete("/organizer/agents/%d" % ag_go.id, headers=h).status_code == 409
    assert cl.delete("/organizer/agents/%d" % ag.id, headers=h).status_code == 200


def test_agent_nouveau_pin_par_organisateur():
    """PIN oublié / agent bloqué : nouveau PIN choisi par l'organisateur, compte débloqué, sessions fermées."""
    from core.security import hash_pin, verify_pin
    from models.auth_session import AuthSession
    cl = client(); orga = mkuser("organizer"); ev = mkevent(orga, days=2)
    h = bearer(login(cl, orga).json()["access_token"])
    ag = mkuser("agent", agent_event_id=ev.id, org_name=orga.org_name or orga.full_name)
    tok = login(client(), ag).json()["access_token"]
    db = SessionLocal(); u = db.get(User, ag.id)
    u.failed_login_attempts, u.locked_until = 5, datetime.utcnow() + timedelta(minutes=15); db.commit(); db.close()
    lst = cl.get("/organizer/agents", headers=h).json()
    assert [a for a in lst if a["id"] == ag.id][0]["locked"] is True
    url = "/organizer/agents/%d/reset-pin" % ag.id
    assert cl.post(url, json={"pin_code": "123456"}, headers=h).status_code == 422          # trivial
    assert cl.post(url, json={"pin_code": "12a456"}, headers=h).status_code == 422
    db = SessionLocal(); u = db.get(User, ag.id); u.pin_hash = hash_pin("594817"); db.commit(); db.close()
    assert cl.post(url, json={"pin_code": "594817"}, headers=h).status_code == 400          # identique
    r = cl.post(url, json={"pin_code": "730264"}, headers=h)
    assert r.status_code == 200, r.text
    db = SessionLocal(); u = db.get(User, ag.id)
    assert verify_pin("730264", u.pin_hash) and not u.failed_login_attempts and u.locked_until is None
    assert db.query(AuthSession).filter(AuthSession.user_id == ag.id, AuthSession.revoked_at.is_(None)).count() == 0
    assert db.query(SecurityLog).filter(SecurityLog.user_id == orga.id, SecurityLog.event_type == "agent_pin_reset").count() == 1
    db.close()
    assert cl.get("/auth/me", headers=bearer(tok)).status_code == 401                     # scanner déconnecté
    assert [a for a in cl.get("/organizer/agents", headers=h).json() if a["id"] == ag.id][0]["locked"] is False
    r = client().post("/auth/login", json={"phone_number": ag.phone_number, "pin_code": "730264"},
                      headers={"Origin": "https://goevent.africa", "X-GoEvent-Auth": "cookie"})
    assert r.status_code == 200, r.text
    # Agent d'un autre organisateur, agent GoEvent : refus
    autre = mkuser("organizer"); ev2 = mkevent(autre, days=2)
    ag2 = mkuser("agent", agent_event_id=ev2.id)
    assert cl.post("/organizer/agents/%d/reset-pin" % ag2.id, json={"pin_code": "730264"}, headers=h).status_code == 404
    prive = mkevent(orga, days=2, visibility="private")
    ag_go = mkuser("agent", agent_event_id=prive.id, org_name="GoEvent")
    assert cl.post("/organizer/agents/%d/reset-pin" % ag_go.id, json={"pin_code": "730264"}, headers=h).status_code == 409
    assert client().post(url, json={"pin_code": "730264"}).status_code in (401, 403)       # sans compte


def test_audience_sans_invitations_acheteurs_uniques_et_export_excel():
    cl = client(); orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga)
    db = SessionLocal()
    for st, meth, u, cash in (("paye", "orange_money", fan.id, 5000), ("paye", "courtoisie", orga.id, 0)):
        db.add(Ticket(user_id=u, event_id=ev.id, payment_status=st, payment_method=meth, cash_amount=cash, tier_name="VIP",
                      payment_ref="R-%s" % uuid.uuid4().hex[:8]))
    db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    st = cl.get("/organizer/audience/stats", headers=h).json()
    assert st["total_contacts"] == 1 and st["segments"]["total_unique_buyers"] == 1     # l'organisateur n'est pas un client
    lst = cl.get("/organizer/audience", headers=h).json()["contacts"]
    assert len(lst) == 1 and lst[0]["categorie"] == "VIP"
    r = cl.get("/organizer/audience/export", headers=h)
    txt = r.content.decode("utf-8")
    lignes = txt.lstrip("\ufeff").splitlines()
    assert lignes[0].startswith("Export GoEvent du") and lignes[1].split(";")[0] == "nom"
    assert "Test fan" in lignes[2] and "(+236) " in lignes[2]


def test_audience_regroupee_par_contact():
    """Un fan à 4 billets sur 2 événements = une ligne ; filtres, segments, recherche, export « contacts »."""
    cl = client(); orga = mkuser("organizer"); ev1 = mkevent(orga); ev2 = mkevent(orga, days=9)
    fan = mkuser("fan"); fan2 = mkuser("fan")
    base = datetime.utcnow() - timedelta(days=3)
    db = SessionLocal()
    db.get(User, fan2.id).full_name = "Awa Zanga"
    for i, (u, ev, st, cash, tier) in enumerate((
            (fan.id, ev1.id, "paye", 5000, "VIP"), (fan.id, ev1.id, "paye", 5000, "VIP"),
            (fan.id, ev2.id, "paye", 3000, "Standard"), (fan.id, ev2.id, "en_attente_om", 3000, "Standard"),
            (fan2.id, ev1.id, "paye", 5000, "VIP"),
            (orga.id, ev1.id, "paye", 0, None))):                      # invitation : hors audience
        db.add(Ticket(user_id=u, event_id=ev, payment_status=st, cash_amount=cash, tier_name=tier,
                      payment_method="courtoisie" if u == orga.id else "orange_money",
                      purchased_at=base + timedelta(hours=i), payment_ref="R-%s" % uuid.uuid4().hex[:8]))
    db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.get("/organizer/audience/contacts", headers=h).json()
    assert r["total"] == 2 and len(r["contacts"]) == 2
    a, b = r["contacts"]
    assert a["user_id"] == fan2.id                                           # achat le plus récent d'abord
    assert b["user_id"] == fan.id and b["nb_billets"] == 4 and b["nb_payes"] == 3 and b["nb_evenements"] == 2
    assert b["total_paye_fcfa"] == 13000 and b["statuts"] == {"paye": 3, "en_attente_om": 1}
    assert {e["event_id"]: e["nb_billets"] for e in b["evenements"]} == {ev1.id: 2, ev2.id: 2}
    assert b["evenements"][0]["event_id"] == ev2.id and set(b["categories"]) == {"VIP", "Standard"}
    assert len(cl.get("/organizer/audience", headers=h).json()["contacts"]) == 5          # vue par billet inchangée
    r = cl.get("/organizer/audience/contacts?event_id=%d" % ev2.id, headers=h).json()
    assert r["total"] == 1 and r["contacts"][0]["nb_billets"] == 2
    r = cl.get("/organizer/audience/contacts?status=paye&limit=1", headers=h).json()
    assert r["total"] == 2 and len(r["contacts"]) == 1 and r["has_more"] is True
    r = cl.get("/organizer/audience/contacts?q=zanga", headers=h).json()
    assert [c["user_id"] for c in r["contacts"]] == [fan2.id]
    autre = mkuser("organizer")
    assert cl.get("/organizer/audience/contacts", headers=bearer(login(cl, autre).json()["access_token"])).json()["total"] == 0
    r = cl.get("/organizer/audience/export?vue=contacts", headers=h)
    lignes = r.content.decode("utf-8").lstrip("\ufeff").splitlines()
    assert lignes[1].startswith("nom;telephone;email;billets;") and len(lignes) == 4
    ligne_fan = [l for l in lignes if l.startswith("Test fan")][0].split(";")
    assert ligne_fan[3:7] == ["4", "3", "2", "13000"] and ligne_fan[1].startswith("(+236) ")
    db = SessionLocal()
    assert db.query(SecurityLog).filter(SecurityLog.user_id == orga.id, SecurityLog.event_type == "audience_exported",
                                        SecurityLog.details.like("%vue=contacts%")).count() == 1
    db.close()


def test_releve_pdf():
    cl = client(); orga = mkuser("organizer"); fan = mkuser("fan"); ev = mkevent(orga)
    db = SessionLocal(); e = db.get(Event, ev.id); e.title = "Rock & Roll <live> 🎸"; db.commit(); db.close()
    db = SessionLocal()
    db.add(Ticket(user_id=fan.id, event_id=ev.id, payment_status="paye", payment_method="gratuit", cash_amount=0,
                  payment_ref="FREE-%s" % uuid.uuid4().hex[:6]))
    db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.get("/organizer/events/%d/statement.pdf" % ev.id, headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content[:4] == b"%PDF"
    autre = mkuser("organizer")
    assert cl.get("/organizer/events/%d/statement.pdf" % ev.id,
                  headers=bearer(login(cl, autre).json()["access_token"])).status_code == 404
