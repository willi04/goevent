"""
GoEvent — Backend API v2 (architecture modulaire)
Point d'entrée : app, middlewares, montage des routeurs, création des tables.
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from core.config import settings
from core.database import Base, engine
from core.limiter import limiter
from middleware.security_headers import SecurityHeadersMiddleware

# Import de TOUS les modèles avant create_all
import models  # noqa: F401
from api import ads as ads_router
from api import (
    auth, events, tickets, agent, social,
    organizer, dashboard, admin, payments, promotion,
    promo_codes, audience, cms, zones, invitations, invitation_catalog, quotes, admin_events,
)
from api import staff as staff_router
from api import sessions as sessions_router

import os
import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration
from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration

# ──────────────────────────────────────────────────────────────
# SENTRY — Monitoring erreurs + performance
# Active uniquement si SENTRY_DSN_BACKEND est défini en env
# ──────────────────────────────────────────────────────────────
SENTRY_DSN = os.getenv("SENTRY_DSN_BACKEND", "").strip()

def _sentry_before_send(event, hint):
    """Filtre les données sensibles AVANT envoi à Sentry (RGPD + sécurité)."""
    # Retire le body des requêtes auth (PIN, password, refresh token)
    if event.get("request"):
        url = event["request"].get("url", "")
        if any(s in url for s in ["/auth/login", "/auth/register", "/auth/pin", "/auth/reset", "/auth/refresh",
                                   "/auth/logout"]):
            event["request"]["data"] = "[FILTERED — auth endpoint]"
        # Retire les cookies et headers Authorization si présents
        if "headers" in event["request"]:
            headers = event["request"]["headers"]
            if isinstance(headers, dict):
                for k in list(headers):
                    if k.lower() in ("authorization", "cookie"):
                        headers.pop(k, None)
    return event

if SENTRY_DSN:
    sentry_sdk.init(
        dsn=SENTRY_DSN,
        environment=os.getenv("SENTRY_ENVIRONMENT", "development"),
        release=os.getenv("SENTRY_RELEASE", "goevent-api@unknown"),
        traces_sample_rate=0.1,
        sample_rate=1.0,
        integrations=[
            FastApiIntegration(transaction_style="endpoint"),
            SqlalchemyIntegration(),
        ],
        send_default_pii=False,
        before_send=_sentry_before_send,
    )
    print(f"[Sentry] Activé — environment={os.getenv('SENTRY_ENVIRONMENT')}")
else:
    print("[Sentry] Désactivé (pas de SENTRY_DSN_BACKEND)")


Base.metadata.create_all(bind=engine)
from core.migrations import run_migrations
run_migrations()


def _seed_invitation_catalog():
    """Catalogue Invitations vide → reprise des formules / tailles / prix en vigueur (idempotent)."""
    from core.database import SessionLocal
    from core.invitation_catalog import seed_catalog
    db = SessionLocal()
    try:
        n = seed_catalog(db)
        if n:
            print(f"[Catalogue invitations] Reprise : {n} packs créés")
    except Exception as e:  # deux instances au boot : la contrainte d'unicité arbitre
        db.rollback()
        print(f"[Catalogue invitations] ⚠️  Reprise non effectuée (sera retentée au boot suivant) : {e}")
    finally:
        db.close()


_seed_invitation_catalog()

ROLES_VALIDES = ("fan", "organizer", "agent")

app = FastAPI(title="GoEvent API", version="2.0.0")

# Sécurité / rate limit
app.add_middleware(SecurityHeadersMiddleware)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["Authorization", "Content-Type", "Accept", "X-GoEvent-Auth"],
    expose_headers=["Content-Length", "Content-Disposition"],   # nom des fichiers exportés (CSV)
    max_age=600,
)

# Pas de montage statique de web/ : le front est servi par Vercel uniquement. Le servir
# aussi ici le placerait sur la même origine que l'API (XSS = lecture des réponses API).

# Routeurs
app.include_router(auth.router)
app.include_router(sessions_router.router)
app.include_router(events.router)
app.include_router(tickets.router)
app.include_router(agent.router)
app.include_router(social.router)
app.include_router(organizer.router)
app.include_router(dashboard.router)
app.include_router(admin.router)
app.include_router(admin_events.router)
app.include_router(payments.router)
app.include_router(ads_router.router)
app.include_router(staff_router.router)
app.include_router(promotion.router)
app.include_router(promo_codes.router)
app.include_router(audience.router)
app.include_router(cms.router)
app.include_router(zones.router)
app.include_router(invitations.router)
app.include_router(invitation_catalog.router)
app.include_router(quotes.router)

@app.get("/")
def root():
    return {
        "app": "GoEvent API",
        "version": "2.0.0",
        "status": "En ligne",
        "roles": list(ROLES_VALIDES),
        "docs": "/docs",
    }
