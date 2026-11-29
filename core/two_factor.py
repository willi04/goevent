"""
core/two_factor.py
Double authentification par application (TOTP, RFC 6238) : Google Authenticator,
Microsoft Authenticator, Authy… Décisions CTO (29/11/2026) : code à CHAQUE connexion,
obligatoire pour l'admin dès le déploiement et pour le staff après
`TWO_FACTOR_STAFF_DEADLINE` ; facultative pour les organisateurs.

- Secret chiffré en base (Fernet, clé dérivée de SECRET_KEY : changer SECRET_KEY
  oblige chaque compte à réactiver sa 2FA — comme il ferme déjà toutes les sessions).
- Anti-rejeu : un pas de 30 s déjà utilisé est refusé (`two_factor_last_step`).
- Fenêtre ±30 s : horloges de téléphone souvent décalées.
- 10 codes de secours à usage unique, seules leurs empreintes sont gardées.
- Connexion en deux temps : PIN correct → « jeton MFA » signé, 5 min, PAS de session ;
  la session (amr « pin+otp ») n'est ouverte qu'après le code.
"""
import base64
import hashlib
import json
import secrets
import time
from datetime import datetime, timedelta

import pyotp
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from jose import JWTError, jwt

from core.config import settings

ISSUER = "GoEvent"
MANDATORY_ROLES = ("admin", "staff")
AMR_OTP = "pin+otp"
MFA_TOKEN_MINUTES = 5
RECOVERY_COUNT = 10
_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # sans 0/O ni 1/I


# ── Politique ───────────────────────────────────────────────────
def staff_deadline() -> datetime:
    try:
        return datetime.strptime(settings.TWO_FACTOR_STAFF_DEADLINE.strip(), "%Y-%m-%d")
    except (ValueError, AttributeError):
        return datetime(2026, 12, 7)   # valeur illisible : jamais « jamais obligatoire »


def is_mandatory(user, now: datetime | None = None) -> bool:
    """La 2FA est-elle EXIGÉE pour ouvrir une session avec ce compte ?"""
    if user.role == "admin":
        return True
    if user.role == "staff":
        return (now or datetime.utcnow()) >= staff_deadline()
    return False


def requires_code(user) -> bool:
    """Un code est demandé à la connexion (activée, ou obligatoire → enrôlement)."""
    return bool(user.is_2fa_enabled) or is_mandatory(user)


def status(user) -> dict:
    """Résumé pour le profil (bandeau d'activation, écran Sécurité)."""
    out = {"enabled": bool(user.is_2fa_enabled), "required": is_mandatory(user)}
    if user.role == "staff" and not user.is_2fa_enabled and not out["required"]:
        out["deadline"] = staff_deadline().strftime("%Y-%m-%d")
    if user.is_2fa_enabled:
        out["recovery_left"] = len(_recovery_hashes(user))
    return out


# ── Secret chiffré ──────────────────────────────────────────────
def _fernet() -> Fernet:
    key = hashlib.sha256(("goevent-2fa:" + settings.SECRET_KEY).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _secret(user) -> str | None:
    if not user.two_factor_secret:
        return None
    try:
        return _fernet().decrypt(user.two_factor_secret.encode()).decode()
    except (InvalidToken, ValueError):
        return None


def start_enrollment(user) -> dict:
    """Nouveau secret EN ATTENTE (is_2fa_enabled reste faux jusqu'au premier code juste).
    L'appelant commit. Le QR est dessiné dans le navigateur (aucun service tiers)."""
    if user.is_2fa_enabled:
        raise HTTPException(409, "La double authentification est déjà active sur ce compte.")
    raw = pyotp.random_base32()
    user.two_factor_secret = _fernet().encrypt(raw.encode()).decode()
    user.two_factor_last_step = None
    label = user.phone_number or ("compte-%d" % user.id)
    uri = pyotp.TOTP(raw).provisioning_uri(name=label, issuer_name=ISSUER)
    return {"otpauth_uri": uri, "secret": raw}


# ── Vérification ────────────────────────────────────────────────
def _clean(code) -> str:
    return "".join(ch for ch in str(code or "") if ch.isalnum()).upper()


def verify_totp(user, code) -> bool:
    """Code à 6 chiffres, fenêtre ±1 pas, refusé s'il a déjà servi. Met à jour l'anti-rejeu."""
    raw = _secret(user)
    code = _clean(code)
    if not raw or len(code) != 6 or not code.isdigit():
        return False
    totp = pyotp.TOTP(raw)
    step_now = int(time.time()) // totp.interval   # temps Unix réel (utcnow().timestamp() dépend du fuseau)
    for delta in (0, -1, 1):
        step = step_now + delta
        if secrets.compare_digest(totp.at(step * totp.interval), code):
            if user.two_factor_last_step is not None and step <= user.two_factor_last_step:
                return False   # rejeu (ou code plus ancien qu'un code déjà accepté)
            user.two_factor_last_step = step
            return True
    return False


def _hash_recovery(code: str) -> str:
    return hashlib.sha256(("goevent-recovery:" + _clean(code)).encode()).hexdigest()


def _recovery_hashes(user) -> list:
    try:
        v = json.loads(user.two_factor_recovery or "[]")
        return v if isinstance(v, list) else []
    except ValueError:
        return []


def new_recovery_codes(user) -> list:
    """10 codes XXXX-XXXX ; remplace les précédents. Affichés UNE fois. L'appelant commit."""
    codes = ["".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(8)) for _ in range(RECOVERY_COUNT)]
    user.two_factor_recovery = json.dumps([_hash_recovery(c) for c in codes])
    return [c[:4] + "-" + c[4:] for c in codes]


def use_recovery_code(user, code) -> bool:
    c = _clean(code)
    if len(c) != 8:
        return False
    h = _hash_recovery(c)
    hashes = _recovery_hashes(user)
    if h not in hashes:
        return False
    hashes.remove(h)
    user.two_factor_recovery = json.dumps(hashes)
    return True


def verify_any(user, code) -> str | None:
    """« totp », « recovery » ou None."""
    if verify_totp(user, code):
        return "totp"
    if user.is_2fa_enabled and use_recovery_code(user, code):
        return "recovery"
    return None


def activate(user) -> list:
    user.is_2fa_enabled = True
    user.two_factor_enabled_at = datetime.utcnow()
    return new_recovery_codes(user)


def disable(user) -> None:
    user.is_2fa_enabled = False
    user.two_factor_secret = None
    user.two_factor_last_step = None
    user.two_factor_recovery = None
    user.two_factor_enabled_at = None


# ── Jeton MFA (entre le PIN et le code) ─────────────────────────
def mfa_token(user, purpose: str) -> str:
    """purpose : « verify » (2FA active) ou « setup » (enrôlement obligatoire). Lié à l'empreinte
    du PIN : changer le PIN invalide les jetons en circulation."""
    now = datetime.utcnow()
    return jwt.encode({
        "sub": str(user.id), "type": "mfa", "purpose": purpose,
        "ph": hashlib.sha256((user.pin_hash or "").encode()).hexdigest()[:16],
        "iat": now, "exp": now + timedelta(minutes=MFA_TOKEN_MINUTES),
    }, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def read_mfa_token(db, token: str, purpose: str):
    from models.user import User
    try:
        p = jwt.decode(token or "", settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        raise HTTPException(401, "Étape de vérification expirée : reconnectez-vous avec votre PIN.")
    if p.get("type") != "mfa" or p.get("purpose") != purpose:
        raise HTTPException(401, "Étape de vérification invalide : reconnectez-vous avec votre PIN.")
    try:
        user = db.query(User).filter(User.id == int(p.get("sub"))).with_for_update().first()
    except (TypeError, ValueError):
        user = None
    if (not user or not user.is_active
            or p.get("ph") != hashlib.sha256((user.pin_hash or "").encode()).hexdigest()[:16]):
        raise HTTPException(401, "Étape de vérification invalide : reconnectez-vous avec votre PIN.")
    return user
