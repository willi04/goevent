"""Lot M1 : tableaux de bord fan et organisateur (montants réellement payés, remboursements, totaux)."""
import uuid
from datetime import datetime, timedelta

import main  # noqa: F401
from core.database import SessionLocal
from models.event import Event
from models.payment import Payment
from models.refund import RefundRequest
from models.ticket import Ticket
from tests.helpers import bearer, client, login, mkuser


def mkevent(orga, days=5, seats=100, price=10000, **kw):
    db = SessionLocal()
    kw.setdefault("is_active", True)
    e = Event(title="Ev %s" % uuid.uuid4().hex[:6], organizer_id=orga.id, event_date=datetime.utcnow() + timedelta(days=days),
              location="Bangui", price=price, total_seats=seats, category="Concert", **kw)
    db.add(e); db.commit(); db.refresh(e); db.close()
    return e


def billet(ev, user, status="paye", method="orange_money", cash=None, minutes=0, payment=None):
    db = SessionLocal()
    t = Ticket(user_id=user.id, event_id=ev.id, payment_status=status, payment_method=method, cash_amount=cash,
               payment_ref="R-%s" % uuid.uuid4().hex[:10], purchased_at=datetime.utcnow() - timedelta(minutes=minutes))
    db.add(t); db.flush()
    if payment:
        db.add(Payment(user_id=user.id, ticket_id=t.id, transaction_id=t.payment_ref, **payment))
    db.commit(); tid = t.id; db.close()
    return tid


def test_fan_depenses_au_prix_paye_et_billets_recents_tries():
    cl = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, price=10000)
    ancien = billet(ev, fan, cash=8000, minutes=60)            # promo : 8 000 payés
    gratuit = billet(ev, fan, method="gratuit", cash=0, minutes=30)
    recent = billet(ev, fan, cash=10000, minutes=1)
    billet(ev, fan, status="echec_paiement", cash=10000)          # ni compté ni listé
    billet(ev, fan, method="courtoisie", cash=0)                  # invitation : hors tableau fan
    h = bearer(login(cl, fan).json()["access_token"])
    d = cl.get("/dashboard/stats", headers=h).json()
    assert d["total_spend"] == 18000                             # avant : 30 000 (gratuit au prix catalogue)
    assert d["total_tickets"] == 3 and d["upcoming_events"] == 1
    assert [t["ticket_id"] for t in d["tickets"]] == [recent, gratuit, ancien]
    assert next(t for t in d["tickets"] if t["ticket_id"] == gratuit)["price"] == 0
    assert d["tickets"][0]["event_date"].endswith("+00:00")


def test_fan_voit_le_remboursement_d_un_billet_annule():
    cl = client(); orga = mkuser("organizer"); fan = mkuser("fan", orange_money="+23672123456")
    ev = mkevent(orga)
    tid = billet(ev, fan, status="annule_rembourse_en_attente", cash=10000)
    libre = billet(ev, fan, status="annule", method="gratuit", cash=0)
    db = SessionLocal()
    db.add(RefundRequest(ticket_id=tid, user_id=fan.id, event_id=ev.id, event_title=ev.title, amount=10400,
                         phone_number="+23672123456", status="a_rembourser"))
    db.commit(); db.close()
    h = bearer(login(cl, fan).json()["access_token"])
    mes = {t["ticket_id"]: t for t in cl.get("/tickets/my", headers=h).json()}
    assert mes[tid]["refund"] == {"status": "a_rembourser", "amount": 10400, "paid_at": None, "phone_end": "56"}
    assert mes[libre]["refund"] is None


def test_organisateur_totaux_billets_payes_et_part_nette():
    cl = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, price=10000)
    for _ in range(2):
        billet(ev, fan, cash=10000, payment={"amount": 10400, "base_price": 10000, "platform_fee": 1100,
                                              "organizer_amount": 9300, "status": "completed"})
    billet(ev, fan, method="gratuit", cash=0)
    billet(ev, fan, status="en_attente_om", cash=10000)
    db = SessionLocal(); e = db.get(Event, ev.id); e.seats_sold = 4; db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    st = cl.get("/organizer/stats", headers=h).json()
    t = st["totals"]
    assert st["total_sold"] == 4                                 # inchangé (places occupées)
    assert t["tickets_paid"] == 2 and t["tickets_free"] == 1 and t["tickets_pending"] == 1
    f = next(x for x in st["events"] if x["id"] == ev.id)["finances"]
    assert t["gross_fcfa"] == f["gross_fcfa"] and t["net_fcfa"] == f["net_fcfa"] and t["net_fcfa"] > 0


# ── Lot M2 : ventes par catégorie, entrées, relevé ──────────────
def test_organisateur_ventes_par_categorie_et_entrees():
    cl = client(); orga = mkuser("organizer"); fan = mkuser("fan")
    ev = mkevent(orga, price=3000, ticket_tiers=[{"name": "VIP", "price": 10000, "seats": 20},
                                                 {"name": "Standard", "price": 3000}])
    pay = lambda prix: {"amount": prix * 1.04, "base_price": prix, "platform_fee": prix * .11,
                        "organizer_amount": prix * .93, "status": "completed"}
    db = SessionLocal()
    def t(tier, status="paye", method="orange_money", used=False, p=None):
        x = Ticket(user_id=fan.id, event_id=ev.id, tier_name=tier, payment_status=status, payment_method=method,
                   payment_ref="R-%s" % uuid.uuid4().hex[:10], is_used=used, used_at=datetime.utcnow() if used else None)
        db.add(x); db.flush()
        if p:
            db.add(Payment(user_id=fan.id, ticket_id=x.id, transaction_id=x.payment_ref, **pay(p)))
    t("VIP", used=True, p=10000); t("VIP", p=10000); t("VIP", method="courtoisie", used=True)
    t("Standard", p=3000); t("Standard", status="en_attente_om"); t("Standard", status="echec_paiement")
    db.commit(); db.close()
    h = bearer(login(cl, orga).json()["access_token"])
    e = next(x for x in cl.get("/organizer/stats", headers=h).json()["events"] if x["id"] == ev.id)
    vip, std = e["tiers_sales"]
    assert vip == {"name": "VIP", "price": 10000, "seats": 20, "per_ticket": 1, "paid": 2, "free": 0, "comp": 1,
                   "pending": 0, "gross_fcfa": 20000}
    assert std["paid"] == 1 and std["pending"] == 1 and std["seats"] is None and std["gross_fcfa"] == 3000
    assert e["checkin"]["scanned"] == 2 and e["checkin"]["valid"] == 4 and e["checkin"]["last_scan_at"]


def test_releve_csv_sans_donnee_personnelle_et_reserve_a_l_organisateur():
    cl = client(); orga = mkuser("organizer", org_name="Bangui Live"); autre = mkuser("organizer")
    fan = mkuser("fan")                                                     # « Test fan »
    ev = mkevent(orga, price=10000)
    db = SessionLocal(); e = db.get(Event, ev.id); e.title = "=HYPERLINK(\"x\")"; db.commit(); db.close()
    billet(ev, fan, cash=10000, payment={"amount": 10400, "base_price": 10000, "platform_fee": 1100,
                                          "organizer_amount": 9300, "status": "completed"})
    billet(ev, fan, method="courtoisie", cash=0)
    billet(ev, fan, status="en_attente_om", cash=10000)                     # absent du relevé
    h = bearer(login(cl, orga).json()["access_token"])
    r = cl.get("/organizer/events/%d/statement.csv" % ev.id, headers=h)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    txt = r.content.decode("utf-8")
    assert txt.startswith("\ufeff") and "Test fan" not in txt and fan.phone_number not in txt
    assert "'=HYPERLINK" in txt                                             # pas de formule
    lignes = [l for l in txt.splitlines() if l.split(";")[0].isdigit()]
    assert len(lignes) == 2
    assert lignes[0].split(";")[4:8] == ["Payé en ligne", "10000", "700", "9300"]
    assert "Votre part (FCFA);9300" in txt
    h2 = bearer(login(cl, autre).json()["access_token"])
    assert cl.get("/organizer/events/%d/statement.csv" % ev.id, headers=h2).status_code == 404
