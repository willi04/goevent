"""
core/security.py
Hash PIN, JWT d'accès (claim sid), dépendances d'authentification. Sessions : core/auth_sessions.py.
"""
from datetime import datetime, timedelta

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, JWTError
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from core.config import settings
from core.database import get_db
from models.user import User, SecurityLog

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer(auto_error=False)


# ── HASH PIN ────────────────────────────────────────────────────
def hash_pin(pin: str) -> str:
    return pwd_context.hash(pin[:72])


def verify_pin(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain[:72], hashed)


# ── LOG SÉCURITÉ ────────────────────────────────────────────────
def log_security_event(
    db: Session,
    event_type: str,
    request: Request = None,
    user_id: int = None,
    details: str = None,
):
    """Enregistre un événement de sécurité dans la base."""
    try:
        ip = None
        user_agent = None
        if request:
            from core.client_ip import client_ip
            ip = client_ip(request)
            user_agent = request.headers.get("user-agent", "")[:500]

        log = SecurityLog(
            event_type=event_type,
            user_id=user_id,
            ip_address=ip,
            user_agent=user_agent,
            details=details,
        )
        db.add(log)
        db.commit()
    except Exception as e:
        print(f"⚠️ Erreur log sécurité : {e}")
        db.rollback()


# ── JWT ─────────────────────────────────────────────────────────
def create_access_token(user_id: int, role: str, sid: str = None) -> str:
    """Jeton d'accès 15 min. `sid` = session serveur (core/auth_sessions.py) : la révoquer
    coupe ce jeton immédiatement. Le renouvellement n'est plus un JWT (jeton opaque)."""
    claims = {
        "sub": str(user_id),
        "role": role,
        "type": "access",
        "iat": datetime.utcnow(),
        "exp": datetime.utcnow() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    }
    if sid:
        claims["sid"] = sid
    return jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


# ── DÉPENDANCES AUTH ────────────────────────────────────────────
# Plus d'heuristique d'IP (ancien SessionManager : 1 lecture security_logs + écritures
# ip_change à chaque requête, faux 401 sur alternance IPv4/IPv6, aucune protection contre
# un jeton volé) : la session serveur (claim sid) fait foi.
def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    from core.auth_sessions import check_access
    if not credentials:
        raise HTTPException(status_code=401, detail="Token manquant")
    try:
        payload = jwt.decode(credentials.credentials, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        raise HTTPException(status_code=401, detail="Token expiré ou invalide")
    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Type de token invalide.")
    try:
        user_id = int(payload.get("sub"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Token expiré ou invalide")
    user = db.query(User).filter(User.id == user_id).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Utilisateur introuvable ou inactif")
    request.state.sid = check_access(db, payload, user)
    return user


def get_optional_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db),
    request: Request = None,
) -> User | None:
    if not credentials:
        return None
    from core.auth_sessions import check_access
    try:
        payload = jwt.decode(credentials.credentials, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        # Refuse les jetons non « access », les comptes désactivés et les sessions révoquées.
        if payload.get("type") != "access":
            return None
        user = db.query(User).filter(User.id == int(payload["sub"])).first()
        if not (user and user.is_active):
            return None
        sid = check_access(db, payload, user)
        if request is not None:
            request.state.sid = sid   # session courante (activation volontaire de la 2FA)
        return user
    except (JWTError, KeyError, ValueError, TypeError, HTTPException):
        return None
