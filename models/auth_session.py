"""models/auth_session.py — Sessions d'authentification côté serveur (cf. core/auth_sessions.py).

Tables créées par create_all au boot (aucun ALTER : `users` n'est pas modifiée).
Ne pas confondre avec `event_sessions` (séances d'un événement privé, core/sessions.py).
"""
from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from core.database import Base


class AuthSession(Base):
    """Une connexion (un appareil). `id` = claim `sid` des jetons d'accès."""
    __tablename__ = "auth_sessions"
    id                  = Column(String(32), primary_key=True)
    user_id             = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role                = Column(String(20), nullable=False)        # rôle à l'ouverture : changé → session refusée
    mode                = Column(String(10), nullable=False)        # body (front localStorage) | cookie
    amr                 = Column(String(20), nullable=False, default="pin")  # pin ; plus tard pin+otp (2FA)
    created_at          = Column(DateTime, nullable=False, default=datetime.utcnow)
    last_used_at        = Column(DateTime, nullable=False, default=datetime.utcnow)
    idle_expires_at     = Column(DateTime, nullable=False)
    absolute_expires_at = Column(DateTime, nullable=False)
    revoked_at          = Column(DateTime, nullable=True)
    revoked_reason      = Column(String(40), nullable=True)
    ip                  = Column(String(64), nullable=True)
    user_agent          = Column(String(300), nullable=True)


class AuthRefreshToken(Base):
    """Jeton de renouvellement : seul son sha256 est stocké. used_at = déjà tourné (mode cookie)."""
    __tablename__ = "auth_refresh_tokens"
    token_hash  = Column(String(64), primary_key=True)
    session_id  = Column(String(32), ForeignKey("auth_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at  = Column(DateTime, nullable=False, default=datetime.utcnow)
    used_at     = Column(DateTime, nullable=True)
    replaced_by = Column(String(64), nullable=True)


class AuthRevocation(Base):
    """Tout jeton SANS session (anciens JWT émis avant les sessions) dont iat < not_before est refusé."""
    __tablename__ = "auth_revocations"
    user_id    = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    not_before = Column(DateTime, nullable=False)
