"""
core/auth_sessions.py — Sessions d'authentification côté serveur.

Une session = une connexion (un appareil), table auth_sessions. Elle porte :
  - l'identifiant `sid`, inscrit dans chaque jeton d'accès (JWT 15 min) : get_current_user
    refuse un jeton dont la session est révoquée ou expirée → révocation immédiate ;
  - des jetons de renouvellement OPAQUES (secrets.token_urlsafe(32)) dont seul le sha256
    est stocké (auth_refresh_tokens).

Transport du jeton de renouvellement :
  body   front actuel (localStorage). Jeton NON tourné : bt-api.js réutilise toujours le même
         (une rotation déconnecterait tout le monde). Plafond absolu 7 jours, comme avant.
  cookie cookie HttpOnly; Secure; SameSite=Strict; Path=/auth posé par l'API (front lot 2+).
         Rotation à chaque renouvellement. Un jeton déjà tourné présenté dans les GRACE secondes
         (réponse perdue sur réseau faible, deux onglets) donne un nouvel enfant et invalide les
         frères jamais utilisés ; au-delà = réutilisation → session révoquée + refresh_reuse_detected.
  Un jeton « body » présenté avec l'en-tête X-GoEvent-Auth: cookie passe la session en cookie
  (mise à niveau sans reconnexion).

Anciens JWT de renouvellement (avant ce lot) : acceptés jusqu'à leur expiration si iat ≥
auth_revocations.not_before, puis rattachés à une session (leur sha256 devient un jeton de
cette session) → révocables dès leur premier usage.

Durées (décision CTO 29/11) : admin/staff 12 h ; agent 7 j ; autres 7 j d'inactivité,
30 j au plus (7 j en mode body).
"""
import hashlib
import secrets
from datetime import datetime, timedelta
from typing import Optional, Tuple

from fastapi import HTTPException, Request
from jose import JWTError, jwt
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
BODY_MAX_ABSOLUTE = timedelta(days=7)
PURGE_AFTER = timedelta(days=30)

_H12, _D7, _D30 = timedelta(hours=12), timedelta(days=7), timedelta(days=30)
POLICY = {"admin": (_H12, _H12), "staff": (_H12, _H12), "agent": (_D7, _D7)}
DEFAULT_POLICY = (_D7, _D30)            # (inactivité, durée absolue)

SESSION_EXPIRED = "Session expirée, reconnectez-vous."


def token_hash(token: str) -> str:
    return hashlib.sha256((token or "").encode()).hexdigest()


def _policy(role: str) -> Tuple[timedelta, timedelta]:
    return POLICY.get(role or "", DEFAULT_POLICY)


def _absolute(role: str, mode: str, created_at: datetime) -> datetime:
    idle, absolute = _policy(role)
    if mode == "body":
        absolute = min(absolute, BODY_MAX_ABSOLUTE)
    return created_at + absolute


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
def open_session(db: Session, user: User, request: Optional[Request], mode: str,
                 amr: str = "pin") -> Tuple[AuthSession, str]:
    """Nouvelle session + premier jeton de renouvellement (commit). Purge au passage les
    sessions de ce compte expirées depuis plus de 30 jours (volume borné, pas de cron)."""
    now = datetime.utcnow()
    db.query(AuthSession).filter(AuthSession.user_id == user.id,
                                 AuthSession.absolute_expires_at < now - PURGE_AFTER
                                 ).delete(synchronize_session=False)
    ip, ua = _client(request)
    s = AuthSession(id=secrets.token_urlsafe(16)[:32], user_id=user.id, role=user.role, mode=mode, amr=amr,
                    created_at=now, absolute_expires_at=_absolute(user.role, mode, now), ip=ip, user_agent=ua)
    _touch(s, now)
    db.add(s)
    db.flush()
    token, _ = _new_token(db, s, now)
    db.commit()
    return s, token


# ── renouvellement ──────────────────────────────────────────────────────
def _legacy_jwt(db: Session, token: str, h: str, now: datetime) -> Tuple[User, AuthSession, AuthRefreshToken]:
    """Ancien JWT de renouvellement (émis avant les sessions) → rattaché à une session."""
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        raise HTTPException(401, SESSION_EXPIRED)
    if payload.get("type") != "refresh":
        raise HTTPException(401, SESSION_EXPIRED)
    try:
        user_id, iat = int(payload["sub"]), datetime.utcfromtimestamp(int(payload["iat"]))
    except (KeyError, TypeError, ValueError):
        raise HTTPException(401, SESSION_EXPIRED)
    user = db.query(User).filter(User.id == user_id).first()
    if not user or not user.is_active or payload.get("role") != user.role:
        raise HTTPException(401, SESSION_EXPIRED)
    rev = db.get(AuthRevocation, user.id)
    if rev and iat < rev.not_before:
        raise HTTPException(401, SESSION_EXPIRED)
    absolute = min(datetime.utcfromtimestamp(int(payload.get("exp") or 0)), _absolute(user.role, "body", iat))
    if now >= absolute:
        raise HTTPException(401, SESSION_EXPIRED)
    s = AuthSession(id=secrets.token_urlsafe(16)[:32], user_id=user.id, role=user.role, mode="body", amr="pin",
                    created_at=iat, absolute_expires_at=absolute)
    _touch(s, now)
    db.add(s)
    db.flush()
    row = AuthRefreshToken(token_hash=h, session_id=s.id, created_at=now)
    db.add(row)
    db.flush()
    return user, s, row


def refresh(db: Session, token: str, *, from_cookie: bool, want_cookie: bool,
            request: Optional[Request] = None) -> Tuple[User, AuthSession, Optional[str]]:
    """Retourne (user, session, nouveau_jeton|None). Nouveau jeton = à poser en cookie.
    Lève 401 si le jeton ne mène à aucune session valide."""
    from core.security import log_security_event
    now = datetime.utcnow()
    h = token_hash(token)
    row = db.query(AuthRefreshToken).filter(AuthRefreshToken.token_hash == h).with_for_update().first()
    if row is None:
        if from_cookie or token.count(".") != 2:
            raise HTTPException(401, SESSION_EXPIRED)
        user, s, row = _legacy_jwt(db, token, h, now)
        if not mfa_ok(s, user, now):      # ancien jeton d'un compte à 2FA obligatoire : reconnexion
            s.revoked_at, s.revoked_reason = now, "mfa_required"
            db.commit()
            raise HTTPException(401, SESSION_EXPIRED)
    else:
        s = db.query(AuthSession).filter(AuthSession.id == row.session_id).with_for_update().first()
        user = db.query(User).filter(User.id == s.user_id).first() if s else None
        if not session_valid(s, user, now):
            db.rollback()
            raise HTTPException(401, SESSION_EXPIRED)
        # Un jeton de session cookie n'est jamais lisible par le front : présenté dans le corps = anomalie.
        if s.mode == "cookie" and not from_cookie:
            db.rollback()
            raise HTTPException(401, SESSION_EXPIRED)

    if s.mode == "body" and not want_cookie:
        _touch(s, now)
        db.commit()
        return user, s, None

    # Rotation (session cookie, ou mise à niveau body → cookie)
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
    if s.mode == "body":                      # mise à niveau : la session passe en cookie
        s.mode = "cookie"
        s.absolute_expires_at = _absolute(s.role, "cookie", s.created_at)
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
    """Contrôle de session d'un jeton d'accès déjà décodé. Retourne le sid (None = ancien jeton)."""
    sid = payload.get("sid")
    now = datetime.utcnow()
    if sid:
        s = db.get(AuthSession, sid)
        if not (s and s.user_id == user.id and s.revoked_at is None and now < s.absolute_expires_at
                and s.role == user.role and mfa_ok(s, user, now)):
            raise HTTPException(401, SESSION_EXPIRED)
        return sid
    if not mfa_ok(None, user, now):       # ancien jeton sans session : jamais pour un compte à 2FA obligatoire
        raise HTTPException(401, SESSION_EXPIRED)
    rev = db.get(AuthRevocation, user.id)
    iat = payload.get("iat")
    if rev and (iat is None or datetime.utcfromtimestamp(int(iat)) < rev.not_before):
        raise HTTPException(401, SESSION_EXPIRED)
    return None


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
