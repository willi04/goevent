"""Configuration pytest de GoEvent.

Les tests écrivent en base (comptes, événements, paiements) : ils ne tournent QUE sur un
PostgreSQL local et jetable. Toute autre DATABASE_URL est refusée avant l'import de l'API.
Lancement : docs/06-SETUP_LOCAL.md § Tests.
"""
import os
import sys
from urllib.parse import urlparse

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Valeurs factices, publiques, propres aux tests (le dépôt est public : jamais de vrai secret ici).
# Imposées (pas setdefault) : elles priment sur un éventuel .env local, qui pourrait contenir de
# vraies clés NGSER ou SMTP. Aucun appel sortant : NGSER pointe vers un port fermé, e-mails coupés.
os.environ.update({
    "ENV": "development",
    "SECRET_KEY": "tests-uniquement-pas-un-secret-0123456789abcdef",
    "NGSER_BASE_URL": "http://127.0.0.1:9",
    "NGSER_AUTH_TOKEN": "tests",
    "NGSER_PAYMENT_TOKEN": "tests",
    "NGSER_WITHDRAWAL_TOKEN": "",
    "RECONCILE_SECRET": "tests-reconcile",
    "SENDER_EMAIL": "",
    "SENDER_PASSWORD": "",
    "SENTRY_DSN_BACKEND": "",
})

_url = os.environ.get("DATABASE_URL", "")
_host = urlparse(_url).hostname or ""
if not _url.startswith("postgresql") or _host not in ("localhost", "127.0.0.1", "postgres"):
    raise pytest.UsageError(
        "Tests refusés : DATABASE_URL doit viser un PostgreSQL local et jetable "
        "(localhost, 127.0.0.1 ou le service « postgres » de la CI), jamais Neon ni la production."
    )

sys.path.insert(0, ROOT)
os.chdir(ROOT)


@pytest.fixture(autouse=True)
def no_limits():
    """Rate limiting coupé par défaut ; un test qui le vérifie le réactive lui-même."""
    from core.limiter import limiter
    limiter.enabled = False
    yield
    limiter.enabled = True
