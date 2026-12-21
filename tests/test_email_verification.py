"""Lot V — vérification des adresses e-mail : adresse en attente jusqu'au code, PIN pour changer,
ancienne adresse prévenue, « PIN oublié » sur adresse confirmée seulement, adresses existantes
conservées telles quelles, retrait conditionné à une adresse confirmée."""
import uuid
from datetime import datetime, timedelta
from unittest import mock

from core.database import SessionLocal
from core.email_verification import adresse_billets
from models.email_verification import EmailVerification
from models.user import User
from helpers import mkuser, login, bearer, phone, PIN, H_COOKIE
from test_flux_argent import c, get


def adr():
    return "v-%s@goevent-test.cf" % uuid.uuid4().hex[:10]


def inscrire(cl, email):
    codes = []
    with mock.patch("api.auth.envoyer_code_verification", side_effect=lambda a, n, code: codes.append((a, code))):
        r = cl.post("/auth/register", json={"phone_number": phone(), "full_name": "Test Fan", "pin_code": PIN,
                                            "role": "fan", "email": email}, headers=H_COOKIE)
    assert r.status_code == 200, r.text
    return r.json(), codes


def jeton(r):
    return bearer(r["access_token"])


def test_inscription_adresse_en_attente_puis_confirmee():
    cl = c(); a = adr()
    r, codes = inscrire(cl, a.upper())
    assert r["user"]["email"] is None and r["user"]["email_pending"] == a and r["user"]["email_confirmed"] is False
    assert codes and codes[0][0] == a and len(codes[0][1]) == 6
    h = jeton(r)
    me = cl.get("/auth/me", headers=h).json()
    assert me["email"] is None and me["email_pending"] == a
    faux = "000000" if codes[0][1] != "000000" else "111111"
    x = cl.post("/auth/email/verify", json={"code": faux}, headers=h)
    assert x.status_code == 400 and "4 essai" in x.json()["detail"]
    x = cl.post("/auth/email/verify", json={"code": codes[0][1]}, headers=h)
    assert x.status_code == 200 and x.json()["email"] == a and x.json()["email_pending"] is None
    u = get(User, id=r["user"]["id"])[0]
    assert u.email == a and u.email_verified_at and not get(EmailVerification, user_id=u.id)


def test_adresse_en_attente_ne_reserve_rien_et_pin_oublie_seulement_si_confirmee():
    cl = c(); a = adr()
    r1, codes1 = inscrire(cl, a)
    r2, codes2 = inscrire(cl, a)                     # avant : « Cet email existe déjà »
    # PIN oublié : l'adresse n'est confirmée nulle part → aucun code envoyé
    with mock.patch("api.auth.envoyer_mail_code") as m:
        assert cl.post("/auth/forgot-password", json={"email": a}).status_code == 200
    assert not m.called
    assert cl.post("/auth/email/verify", json={"code": codes2[0][1]}, headers=jeton(r2)).status_code == 200
    x = cl.post("/auth/email/verify", json={"code": codes1[0][1]}, headers=jeton(r1))
    assert x.status_code == 409
    # Adresse confirmée : inscription refusée, PIN oublié envoyé
    r3 = cl.post("/auth/register", json={"phone_number": phone(), "full_name": "Test Fan", "pin_code": PIN,
                                         "role": "fan", "email": a}, headers=H_COOKIE)
    assert r3.status_code == 400 and "email" in r3.text.lower()
    with mock.patch("api.auth.envoyer_mail_code") as m:
        cl.post("/auth/forgot-password", json={"email": a})
    assert m.called


def test_adresses_existantes_conservees_telles_quelles():
    cl = c(); a = adr()
    u = mkuser("fan", email=a)                       # adresse antérieure au lot V, jamais vérifiée
    with mock.patch("api.auth.envoyer_mail_code") as m:
        cl.post("/auth/forgot-password", json={"email": a})
    assert m.called
    me = cl.get("/auth/me", headers=bearer(login(cl, u).json()["access_token"])).json()
    assert me["email"] == a and me["email_confirmed"] is True and me["email_pending"] is None


def test_changement_d_adresse_pin_alerte_et_ancienne_active_jusqu_au_code():
    cl = c(); ancienne = adr(); nouvelle = adr()
    u = mkuser("fan", email=ancienne)
    h = bearer(login(cl, u).json()["access_token"])
    assert cl.post("/auth/email/change", json={"email": nouvelle, "pin": "000000"}, headers=h).status_code == 400
    codes, alertes = [], []
    with mock.patch("api.auth.envoyer_code_verification", side_effect=lambda a, n, code: codes.append(code)), \
         mock.patch("api.auth.envoyer_alerte_changement_email", side_effect=lambda *a: alertes.append(a)):
        r = cl.post("/auth/email/change", json={"email": nouvelle, "pin": PIN}, headers=h)
    assert r.status_code == 200 and r.json()["email"] == ancienne and r.json()["email_pending"] == nouvelle
    assert alertes and alertes[0][0] == ancienne and alertes[0][3] is False
    # Pendant l'attente : PIN oublié toujours sur l'ancienne, rien sur la nouvelle
    with mock.patch("api.auth.envoyer_mail_code") as m:
        cl.post("/auth/forgot-password", json={"email": nouvelle})
    assert not m.called
    # Écrans qui renvoient l'adresse affichée : ignorée ; autre adresse via le profil : refusée
    assert cl.put("/auth/me", json={"full_name": "Test Fan", "email": ancienne}, headers=h).status_code == 200
    assert cl.put("/auth/me", json={"full_name": "Test Fan", "email": nouvelle}, headers=h).status_code == 200
    assert cl.put("/auth/me", json={"email": adr()}, headers=h).status_code == 409
    alertes.clear()
    with mock.patch("api.auth.envoyer_alerte_changement_email", side_effect=lambda *a: alertes.append(a)):
        r = cl.post("/auth/email/verify", json={"code": codes[0]}, headers=h)
    assert r.status_code == 200 and r.json()["email"] == nouvelle
    assert alertes and alertes[0][0] == ancienne and alertes[0][3] is True


def test_essais_et_expiration():
    cl = c(); r, codes = inscrire(cl, adr()); h = jeton(r)
    faux = "000000" if codes[0][1] != "000000" else "111111"
    for _ in range(5):
        cl.post("/auth/email/verify", json={"code": faux}, headers=h)
    x = cl.post("/auth/email/verify", json={"code": codes[0][1]}, headers=h)
    assert x.status_code == 429
    with mock.patch("api.auth.envoyer_code_verification", side_effect=lambda a, n, code: codes.append((a, code))):
        assert cl.post("/auth/email/resend", headers=h).status_code == 200
    db = SessionLocal()
    db.query(EmailVerification).filter_by(user_id=r["user"]["id"]).update(
        {"expires_at": datetime.utcnow() - timedelta(minutes=1)})
    db.commit(); db.close()
    x = cl.post("/auth/email/verify", json={"code": codes[-1][1]}, headers=h)
    assert x.status_code == 400 and "expiré" in x.json()["detail"]
    assert cl.delete("/auth/email/pending", headers=h).json()["email_pending"] is None


def test_billets_vers_adresse_en_attente_et_retrait_sans_adresse_confirmee():
    from types import SimpleNamespace
    assert adresse_billets(SimpleNamespace(email=None, pending_email="p@x.cf")) == "p@x.cf"
    assert adresse_billets(SimpleNamespace(email="e@x.cf", pending_email="p@x.cf")) == "e@x.cf"
    cl = c(); orga = mkuser("organizer", email=None, orange_money="+23672999999")
    h = bearer(login(cl, orga).json()["access_token"])
    from test_flux_argent import mkevent
    r = cl.post("/organizer/payout-request", json={"event_id": mkevent(orga).id}, headers=h)
    assert r.status_code == 400 and "adresse e-mail" in r.json()["detail"]
