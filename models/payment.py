"""models/payment.py — Payment, PayoutRequest, JobLease"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey
from core.database import Base


class Payment(Base):
    __tablename__ = "payments"
    id               = Column(Integer, primary_key=True, index=True)
    user_id          = Column(Integer)
    ticket_id        = Column(Integer)
    amount           = Column(Float)
    base_price       = Column(Float, default=0)
    platform_fee     = Column(Float, default=0)
    organizer_amount = Column(Float, default=0)
    status           = Column(String, default="pending")
    transaction_id   = Column(String)


class PayoutRequest(Base):
    __tablename__ = "payout_requests"
    id           = Column(Integer, primary_key=True, index=True)
    event_id     = Column(Integer, ForeignKey("events.id"))
    organizer_id = Column(Integer, ForeignKey("users.id"))
    amount       = Column(Float)
    status       = Column(String, default="en_attente")
    created_at   = Column(DateTime, default=datetime.utcnow)
    payment_ref  = Column(String, nullable=True, index=True)
    processed_at = Column(DateTime, nullable=True, index=True)
    # Numéro Orange Money figé à la DEMANDE (avant : relu au moment du virement, modifiable entre-temps)
    phone_number = Column(String(20), nullable=True)
    # « solde » : retrait 48 h après l'événement ; « avance » : avance sur recettes avant l'événement
    # (lot L, core/advances.py), déduite du solde. ALTER à la main sur Neon AVANT le push (docs/07).
    kind         = Column(String(10), nullable=False, default="solde", server_default="solde")


class JobLease(Base):
    """Bail d'exécution d'une tâche planifiée (une seule instance à la fois, expire seul si l'instance
    meurt). Remplace un verrou consultatif Postgres, peu fiable derrière un pool de connexions."""
    __tablename__ = "job_leases"
    name         = Column(String(40), primary_key=True)
    locked_until = Column(DateTime, nullable=True)
