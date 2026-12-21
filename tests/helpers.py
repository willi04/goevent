"""Outils communs aux tests : comptes, connexion (2FA comprise), jetons, lectures en base.

La fixture no_limits (rate limiting coupé) est dans conftest.py.
"""
import random
from datetime import datetime, timedelta

from fastapi.testclient import TestClient
from jose import jwt

import main
from core.config import settings
from core.database import SessionLocal
from core.security import hash_pin
from models.user import User, SecurityLog
from models.auth_session import AuthSession

ORIGIN = "https://goevent.africa"
CK = "__Secure-ge_rt"
PIN = "482915"


def client():
    return TestClient(main.app, base_url="https://testserver")


def phone():
    """Numéro libre : la base de test est conservée d'un passage à l'autre ; un tirage au hasard
    parmi 1 million finissait par retomber sur un numéro existant (échecs aléatoires)."""
    db = SessionLocal()
    try:
        while True:
            n = "+2367%d%06d" % (random.choice((0, 2, 3, 4, 5, 6, 7)), random.randint(0, 999999))
            if not db.query(User.id).filter(User.phone_number == n).first():
                return n
    finally:
        db.close()


def mkuser(role="fan", **kw):
    # Lot V : un organisateur sans adresse confirmée ne peut pas demander de retrait
    if role == "organizer":
        kw.setdefault("email", "orga-%06d-%d@test.cf" % (random.randint(0, 999999), random.randint(0, 999999)))
    db = SessionLocal()
    u = User(phone_number=phone(), full_name="Test " + role, pin_hash=hash_pin(PIN), role=role,
             is_active=True, **kw)
    db.add(u); db.commit(); db.refresh(u); db.close()
    return u


_TOTP = {}   # user_id -> secret (double authentification des comptes admin/staff de test)


def login(c, u, cookie=True, origin=ORIGIN):
    """Connexion complète. Admin (et staff après la date limite) : 2e étape TOTP faite ici
    (enrôlement au premier passage), réponse finale = celle qui ouvre la session."""
    import pyotp
    import time
    h = {"Origin": origin} if origin else {}
    if cookie:
        h["X-GoEvent-Auth"] = "cookie"
    r = c.post("/auth/login", json={"phone_number": u.phone_number, "pin_code": PIN}, headers=h)
    if r.status_code != 200:
        return r
    d = r.json()
    if d.get("mfa_setup_required"):
        st = c.post("/auth/2fa/setup", json={"mfa_token": d["mfa_token"]}, headers=h).json()
        _TOTP[u.id] = st["secret"]
        return c.post("/auth/2fa/activate", json={"mfa_token": d["mfa_token"],
                                                  "code": pyotp.TOTP(st["secret"]).now()}, headers=h)
    if d.get("mfa_required"):
        t = pyotp.TOTP(_TOTP[u.id])
        for off in (0, 30, 60, 90):   # anti-rejeu : un pas de 30 s ne sert qu'une fois
            v = c.post("/auth/2fa/verify", json={"mfa_token": d["mfa_token"],
                                                 "code": t.at(time.time() + off)}, headers=h)
            if v.status_code == 200:
                return v
        return v
    return r


H_COOKIE = {"Origin": ORIGIN, "X-GoEvent-Auth": "cookie"}


def connect(c, u, **kw):
    """login() → corps de la réponse + "rt" : jeton de renouvellement lu dans le cookie posé
    (permet de garder plusieurs sessions dans un même client de test)."""
    r = login(c, u, **kw)
    assert r.status_code == 200, r.text
    d = r.json()
    d["rt"] = r.cookies.get(CK)
    return d


def refresh(c, rt):
    """Renouvellement par le cookie (lot 3b : seul transport accepté) avec un jeton donné."""
    return c.post("/auth/refresh", headers={**H_COOKIE, "Cookie": "%s=%s" % (CK, rt)})


def bearer(t):
    return {"Authorization": "Bearer " + t}


def claims(t):
    return jwt.get_unverified_claims(t)


def legacy_refresh(u, iat=None, days=7):
    iat = iat or datetime.utcnow()
    return jwt.encode({"sub": str(u.id), "role": u.role, "type": "refresh", "iat": iat,
                       "exp": iat + timedelta(days=days)}, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def legacy_access(u, iat=None):
    iat = iat or datetime.utcnow()
    return jwt.encode({"sub": str(u.id), "role": u.role, "type": "access", "iat": iat,
                       "exp": iat + timedelta(minutes=15)}, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def q(model, **f):
    db = SessionLocal()
    try:
        return db.query(model).filter_by(**f).all()
    finally:
        db.close()


def sess(sid):
    db = SessionLocal()
    try:
        return db.get(AuthSession, sid)
    finally:
        db.close()


def logs(user_id, et):
    return [l for l in q(SecurityLog, user_id=user_id) if l.event_type == et]
