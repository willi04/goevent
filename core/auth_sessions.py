"""
core/auth_sessions.py — Sessions d'authentification côté serveur.

Une session = une connexion (un appareil), table auth_sessions. Elle porte :
  - l'identifiant `sid`, inscrit dans chaque jeton d'accès (JWT 15 min) : get_current_user
    refuse un jeton dont la session est révoquée ou expirée → révocation immédiate ;
  - des jetons de renouvellement OPAQUES (secrets.token_urlsafe(32)) dont seul le sha256
    est stocké (auth_refresh_tokens).

Transport du jeton de renouvellement : cookie HttpOnly; Secure; SameSite=Strict; Path=/auth
posé par l'API. Rotation à chaque renouvellement. Un jeton déjà tourné présenté dans les GRACE
secondes (réponse perdue sur réseau faible, deux onglets) donne un nouvel enfant et invalide les
frères jamais utilisés ; au-delà = réutilisation → session révoquée + refresh_reuse_detected.

Lot 3b (20/12/2026) : fin de la transition. Plus de jeton dans le corps (mode « body »), plus
d'anciens JWT de renouvellement ni de jetons d'accès sans `sid` : tout cela renvoie 401.

Durées (décision CTO 29/11) : admin/staff 12 h ; agent 7 j ; autres 7 j d'inactivité,
30 j au plus.
"""
import hashlib
import secrets
from datetime import datetime, timedelta
from typing import Optional, Tuple

from fastapi import HTTPException, Request
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from core.config import settings
from models.auth_session import AuthRefreshToken, AuthRevocation, AuthSession
from models.user import User

COOKIE_NAME = "__Secure-ge_rt"
COOKIE_PATH = "/auth"
# Indicateur lisible par le JS des pages (PAS HttpOnly) : « une session cookie existe, rôle X ».
# Aucun secret ni donnée personnelle : il sert seulement à afficher le menu et à décider s'il
# faut renouveler au chargement. Domaine goevent.africa en prod (lisible par goevent.africa et
# www), hôte seul ailleurs (localhost en test).
HINT_COOKIE = "ge_auth"
AUTH_HEADER = "X-GoEvent-Auth"      # « cookie » : le client veut le cookie (+ force le préflight CORS)
GRACE_SECONDS = 60
PURGE_AFTER = timedelta(days=30)

_H12, _D7, _D30 = timedelta(hours=12), timedelta(days=7), timedelta(days=30)
POLICY = {"admin": (_H12, _H12), "staff": (_H12, _H12), "agent": (_D7, _D7)}
DEFAULT_POLICY = (_D7, _D30)            # (inactivité, durée absolue)

SESSION_EXPIRED = "Session expirée, reconnectez-vous."


def token_hash(token: str) -> str:
    return hashlib.sha256((token or "").encode()).hexdigest()


def _policy(role: str) -> Tuple[timedelta, timedelta]:
    return POLICY.get(role or "", DEFAULT_POLICY)


def _absolute(role: str, created_at: datetime) -> datetime:
    return created_at + _policy(role)[1]


def _touch(s: AuthSession, now: datetime) -> None:
    idle, _ = _policy(s.role)
    s.last_used_at = now
    s.idle_expires_at = min(now + idle, s.absolute_expires_at)


def _client(request: Optional[Request]) -> Tuple[Optional[str], Optional[str]]:
    if request is None:
        return None, None
    from core.client_ip import client_ip
    return client_ip(request), (request.headers.get("user-agent") or "")[:300]


def _new_token(db: Session, s: AuthSession, now: datetime) -> Tuple[str, str]:
    token = secrets.token_urlsafe(32)
    h = token_hash(token)
    db.add(AuthRefreshToken(token_hash=h, session_id=s.id, created_at=now))
    return token, h


def mfa_ok(s: Optional[AuthSession], user: User, now: datetime) -> bool:
    """Compte à double authentification OBLIGATOIRE (admin ; staff après la date limite) : seule
    une session ouverte avec le code (amr « pin+otp ») est valable. Les sessions au PIN seul
    d'avant le déploiement, les anciens jetons convertis ou tout contournement sont refusés."""
    from core import two_factor
    if not two_factor.is_mandatory(user, now):
        return True
    return s is not None and s.amr == two_factor.AMR_OTP


def session_valid(s: Optional[AuthSession], user: Optional[User], now: datetime) -> bool:
    return bool(s and user and user.is_active and s.user_id == user.id and s.revoked_at is None
                and now < s.absolute_expires_at and now < s.idle_expires_at and s.role == user.role
                and mfa_ok(s, user, now))


# ── ouverture ───────────────────────────────────────────────────────────
def open_session(db: Session, user: User, request: Optional[Request], mode: str = "cookie",
                 amr: str = "pin") -> Tuple[AuthSession, str]:
    """Nouvelle session + premier jeton de renouvellement (commit). Purge au passage les
    sessions de ce compte expirées depuis plus de 30 jours (volume borné, pas de cron)."""
    now = datetime.utcnow()
    db.query(AuthSession).filter(AuthSession.user_id == user.id,
                                 AuthSession.absolute_expires_at < now - PURGE_AFTER
                                 ).delete(synchronize_session=False)
    ip, ua = _client(request)
    s = AuthSession(id=secrets.token_urlsafe(16)[:32], user_id=user.id, role=user.role, mode=mode, amr=amr,
                    created_at=now, absolute_expires_at=_absolute(user.role, now), ip=ip, user_agent=ua)
    _touch(s, now)
    db.add(s)
    db.flush()
    token, _ = _new_token(db, s, now)
    db.commit()
    return s, token


# ── renouvellement ──────────────────────────────────────────────────────
def refresh(db: Session, token: str, request: Optional[Request] = None) -> Tuple[User, AuthSession, str]:
    """Jeton du cookie → (user, session, nouveau_jeton à poser en cookie).
    Lève 401 si le jeton ne mène à aucune session cookie valide."""
    from core.security import log_security_event
    now = datetime.utcnow()
    row = db.query(AuthRefreshToken).filter(AuthRefreshToken.token_hash == token_hash(token)
                                            ).with_for_update().first()
    s = db.query(AuthSession).filter(AuthSession.id == row.session_id).with_for_update().first() if row else None
    user = db.query(User).filter(User.id == s.user_id).first() if s else None
    if not session_valid(s, user, now) or s.mode != "cookie":
        db.rollback()
        raise HTTPException(401, SESSION_EXPIRED)

    if row.used_at is not None:
        if (now - row.used_at).total_seconds() > GRACE_SECONDS:
            s.revoked_at, s.revoked_reason = now, "refresh_reuse"
            db.commit()
            log_security_event(db, "refresh_reuse_detected", request, user.id,
                               "Session %s… révoquée (jeton déjà utilisé il y a %ds)"
                               % (s.id[:6], int((now - row.used_at).total_seconds())))
            raise HTTPException(401, SESSION_EXPIRED)
        # Fenêtre de grâce : les successeurs jamais utilisés sont invalidés, un seul reste vivant.
        db.query(AuthRefreshToken).filter(AuthRefreshToken.session_id == s.id,
                                          AuthRefreshToken.used_at.is_(None)
                                          ).update({"used_at": now}, synchronize_session=False)
    new_token, new_h = _new_token(db, s, now)
    row.used_at = row.used_at or now
    row.replaced_by = new_h
    _touch(s, now)
    if request is not None and not s.ip:
        s.ip, s.user_agent = _client(request)
    db.commit()
    return user, s, new_token


# ── révocation ──────────────────────────────────────────────────────────
def session_for_token(db: Session, token: str) -> Optional[AuthSession]:
    row = db.get(AuthRefreshToken, token_hash(token)) if token else None
    return db.get(AuthSession, row.session_id) if row else None


def revoke_session(db: Session, s: AuthSession, reason: str) -> bool:
    if s is None or s.revoked_at is not None:
        return False
    s.revoked_at, s.revoked_reason = datetime.utcnow(), reason[:40]
    db.commit()
    return True


def revoke_all(db: Session, user_id: int, reason: str, except_sid: Optional[str] = None) -> int:
    """Révoque les sessions du compte (sauf except_sid) et refuse tout ancien JWT antérieur.
    À appeler à CHAQUE changement d'identifiant (PIN, reset, désactivation, réattribution)."""
    now = datetime.utcnow()
    q = db.query(AuthSession).filter(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    if except_sid:
        q = q.filter(AuthSession.id != except_sid)
    n = q.update({"revoked_at": now, "revoked_reason": reason[:40]}, synchronize_session=False)
    db.execute(pg_insert(AuthRevocation).values(user_id=user_id, not_before=now)
               .on_conflict_do_update(index_elements=["user_id"], set_={"not_before": now}))
    db.commit()
    return n


def active_sessions(db: Session, user_id: int):
    now = datetime.utcnow()
    return (db.query(AuthSession)
            .filter(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None),
                    AuthSession.absolute_expires_at > now, AuthSession.idle_expires_at > now)
            .order_by(AuthSession.last_used_at.desc()).all())


def session_out(s: AuthSession, current_sid: Optional[str] = None) -> dict:
    iso = lambda d: d.isoformat() + "Z" if d else None  # noqa: E731
    return {"id": s.id, "created_at": iso(s.created_at), "last_used_at": iso(s.last_used_at),
            "expires_at": iso(min(s.idle_expires_at, s.absolute_expires_at)), "ip": s.ip,
            "user_agent": s.user_agent, "mode": s.mode, "current": s.id == current_sid,
            "two_factor": s.amr == "pin+otp"}


# ── jeton d'accès ───────────────────────────────────────────────────────
def check_access(db: Session, payload: dict, user: User) -> Optional[str]:
    """Contrôle de session d'un jeton d'accès déjà décodé. Retourne le sid.
    Lot 3b : un jeton sans sid (émis avant les sessions serveur) est refusé."""
    sid = payload.get("sid")
    now = datetime.utcnow()
    s = db.get(AuthSession, sid) if sid else None
    if not (s and s.user_id == user.id and s.revoked_at is None and now < s.absolute_expires_at
            and s.role == user.role and mfa_ok(s, user, now)):
        raise HTTPException(401, SESSION_EXPIRED)
    return sid


# ── cookie & CSRF ───────────────────────────────────────────────────────
def _hint_domain(request: Optional[Request]) -> Optional[str]:
    host = (request.url.hostname or "") if request is not None else ""
    return "goevent.africa" if host == "goevent.africa" or host.endswith(".goevent.africa") else None


def set_refresh_cookie(response, token: str, s: AuthSession, request: Optional[Request] = None) -> None:
    max_age = max(0, int((s.absolute_expires_at - datetime.utcnow()).total_seconds()))
    response.set_cookie(COOKIE_NAME, token, max_age=max_age, path=COOKIE_PATH,
                        secure=True, httponly=True, samesite="strict")
    response.set_cookie(HINT_COOKIE, s.role, max_age=max_age, path="/", domain=_hint_domain(request),
                        secure=True, httponly=False, samesite="lax")


def clear_refresh_cookie(response, request: Optional[Request] = None) -> None:
    response.delete_cookie(COOKIE_NAME, path=COOKIE_PATH, secure=True, httponly=True, samesite="strict")
    response.delete_cookie(HINT_COOKIE, path="/", domain=_hint_domain(request), secure=True,
                           httponly=False, samesite="lax")


def wants_cookie(request: Request) -> bool:
    return (request.headers.get(AUTH_HEADER) or "").lower() == "cookie"


def require_trusted_origin(request: Request, need_header: bool = True) -> None:
    """Routes qui lisent ou posent le cookie : Origin dans la liste CORS + en-tête maison
    (impossible à poser sans préflight CORS). SameSite=Strict couvre les sites tiers ;
    ceci couvre aussi les autres sous-domaines de goevent.africa.
    need_header=False : /auth/logout seulement (requête simple + keepalive pour partir même si
    la page navigue aussitôt ; un logout forcé n'apporte rien à un attaquant)."""
    origin = request.headers.get("origin")
    if not origin or origin not in settings.cors_origins or (need_header and not request.headers.get(AUTH_HEADER)):
        raise HTTPException(403, "Origine non autorisée.")
