"""models/user.py — User, SecurityLog, PasswordReset"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text, Float
from sqlalchemy.orm import relationship
from core.database import Base


class User(Base):
    __tablename__ = "users"
    id           = Column(Integer, primary_key=True, index=True)
    phone_number = Column(String, unique=True, index=True)
    full_name    = Column(String)
    email        = Column(String, nullable=True)
    # Lot V : `email` = adresse CONFIRMÉE (ou antérieure au lot V, conservée telle quelle) : seule
    # adresse du « PIN oublié » et des alertes. Une nouvelle adresse attend dans pending_email
    # jusqu'au code (core/email_verification.py) ; elle ne réserve rien (pas d'index unique).
    pending_email     = Column(String(254), nullable=True)
    email_verified_at = Column(DateTime, nullable=True)
    pin_hash     = Column(String)
    profile_picture = Column(Text, nullable=True)
    role         = Column(String, default="fan")
    org_name     = Column(String, nullable=True)
    org_type     = Column(String, nullable=True)
    is_active    = Column(Boolean, default=True)
    agent_event_id = Column(Integer, ForeignKey("events.id"), nullable=True)
    created_at   = Column(DateTime, default=datetime.utcnow)
    failed_login_attempts = Column(Integer, default=0)
    locked_until          = Column(DateTime, nullable=True)
    two_factor_secret = Column(String, nullable=True)    # secret TOTP CHIFFRÉ (core/two_factor.py)
    is_2fa_enabled = Column(Boolean, default=False)
    two_factor_last_step  = Column(Integer, nullable=True)  # dernier pas de 30 s accepté (anti-rejeu)
    two_factor_recovery   = Column(Text, nullable=True)     # empreintes JSON des codes de secours restants
    two_factor_enabled_at = Column(DateTime, nullable=True)
    orange_money = Column(String(20), nullable=True)
    # ─── CHANTIER RH (Commit 8.1) ───
    referred_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    commission_rate     = Column(Float, nullable=True)       # ex: 0.25 = 25%
    staff_function      = Column(String(50), nullable=True)  # commercial | cm | designer
    # ─── Équipe commerciale (lot 4.5) ───
    sales_code          = Column(String(20), nullable=True)  # COM-ALINE : lien ?ref=, devis, commissions (unique, cf. migrations)
    must_change_pin     = Column(Boolean, nullable=False, default=False, server_default="false")  # PIN provisoire
    
    events    = relationship("Event", back_populates="organizer_user", foreign_keys="[Event.organizer_id]")
    tickets   = relationship("Ticket", back_populates="owner", foreign_keys="Ticket.user_id")
    favorites = relationship("Favorite", back_populates="user")
    referrer = relationship("User", remote_side="User.id", foreign_keys=[referred_by_user_id])


class SecurityLog(Base):
    __tablename__ = "security_logs"
    id          = Column(Integer, primary_key=True, index=True)
    event_type  = Column(String, index=True)
    user_id     = Column(Integer, nullable=True)
    ip_address  = Column(String, nullable=True)
    user_agent  = Column(String, nullable=True)
    details     = Column(Text, nullable=True)
    created_at  = Column(DateTime, default=datetime.utcnow, index=True)


class PasswordReset(Base):
    __tablename__ = "password_resets"
    id         = Column(Integer, primary_key=True, index=True)
    email      = Column(String)
    code       = Column(String)
    created_at = Column(DateTime, default=datetime.utcnow)
