"""
api/auth.py
Routeur authentification : register, login, refresh, logout, profil, PIN,
mot de passe oublié / reset. Sessions serveur : core/auth_sessions.py.
"""
import json
import re
import secrets
import string
from datetime import datetime, timedelta

from typing import Optional

from pydantic import BaseModel, EmailStr, Field

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials
from jose import jwt, JWTError
from sqlalchemy.orm import Session

from core.config import settings
from core.database import get_db
from core.limiter import hit_or_429, limiter, user_key
from core import auth_sessions as sessions
from core.security import (
    hash_pin, verify_pin,
    create_access_token, security,
    get_current_user, get_optional_user, log_security_event,
)
from core import two_factor
from core.email import envoyer_mail_code, envoyer_code_verification, envoyer_alerte_changement_email
from core import email_verification as ev
from models.user import User, PasswordReset
from schemas.auth import (
    UserRegister, UserLogin, RefreshTokenRequest,
    UserUpdate, PinChange,
)

router = APIRouter()

from core.permissions import ROLES_VALIDES


def _user_out(user: User) -> dict:
    """Profil renvoyé par login et refresh (affichage du menu, garde de page)."""
    return {
        "id": user.id,
        "name": user.full_name,
        "role": user.role,
        "phone_number": user.phone_number,
        "staff_function": user.staff_function,  # utilisé par admin.html
        "org_name": user.org_name,
        "agent_event_id": user.agent_event_id,  # scanner : événement de l'agent
        "must_change_pin": bool(user.must_change_pin),  # PIN provisoire (staff) : écran de changement
        "two_factor": two_factor.status(user),            # bandeau d'activation / écran Sécurité
        **ev.etat(user),                                  # lot V : adresse confirmée / en attente
    }


def _issue(db: Session, user: User, request: Request, response: Response, user_out: dict,
           amr: str = "pin") -> dict:
    """Ouvre une session et construit la réponse de connexion.
    En-tête X-GoEvent-Auth: cookie → jeton de renouvellement en cookie HttpOnly (absent du corps).
    Sinon (front actuel) → jeton opaque dans le corps, lié à la session, non tourné.
    amr « pin+otp » : session ouverte après le code de double authentification (core/two_factor.py)."""
    cookie = sessions.wants_cookie(request)
    if cookie:
        sessions.require_trusted_origin(request)
    s, token = sessions.open_session(db, user, request, "cookie" if cookie else "body", amr=amr)
    out = {
        "access_token": create_access_token(user.id, user.role, s.id),
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "user": user_out,
    }
    if cookie:
        sessions.set_refresh_cookie(response, token, s, request)
    else:
        out["refresh_token"] = token
    return out


# ── REGISTER ────────────────────────────────────────────────────
# Limites (lot auth) : par numéro / email / compte, + plafond IP large. En RCA une IP
# publique = souvent des centaines d'abonnés (CGNAT) ou toute une salle (Wi-Fi).
def _digits(phone) -> str:
    return re.sub(r"\D", "", str(phone or ""))[-12:]


@router.post("/auth/register")
@limiter.limit("30/minute")
def register(request: Request, response: Response, data: UserRegister, background_tasks: BackgroundTasks,
             db: Session = Depends(get_db)):
    hit_or_429("10/hour", "register", _digits(data.phone_number),
               "Trop de tentatives d'inscription pour ce numéro. Réessayez dans une heure.")
    # Inscription publique : seulement fan/organizer/agent autorisés.
    # admin/staff sont créés via routes admin dédiées (Commit 8.4).
    # partner est réservé pour usage futur, non inscriptible publiquement.
    ROLES_INSCRIPTIBLES = ("fan", "organizer")
    if data.role not in ROLES_INSCRIPTIBLES:
        raise HTTPException(400, f"Rôle invalide pour inscription publique. Valeurs : {ROLES_INSCRIPTIBLES}")

    if db.query(User).filter(User.phone_number == data.phone_number).first():
        raise HTTPException(400, "Ce numéro est déjà utilisé")
    # Lot V : l'adresse saisie attend son code (pending_email) ; seule une adresse CONFIRMÉE
    # ailleurs est refusée. Avant : posée directement (index unique) → réservée sans preuve.
    if data.email and ev.confirmee_ailleurs(db, data.email, None):
        raise HTTPException(400, "Cet email existe déjà, choisissez-en un autre")

    user = User(
        phone_number=data.phone_number,
        full_name=data.full_name,
        pending_email=ev.normaliser(data.email) or None,
        pin_hash=hash_pin(data.pin_code),
        role=data.role,
        org_name=data.org_name,
        org_type=data.org_type,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    if user.pending_email:
        code = ev.nouveau_code(db, user)
        db.commit()
        background_tasks.add_task(envoyer_code_verification, user.pending_email, user.full_name, code)

    return _issue(db, user, request, response, {
        "id": user.id,
        "name": user.full_name,
        "role": user.role,
        "phone_number": user.phone_number,
        "phone": user.phone_number,
        "org_name": user.org_name,
        "org_type": user.org_type,
        "staff_function": user.staff_function,
        **ev.etat(user),
    })


# ── LOGIN ───────────────────────────────────────────────────────
@router.post("/auth/login")
@limiter.limit("60/minute")
def login(request: Request, response: Response, data: UserLogin, db: Session = Depends(get_db)):
    # Par numéro : un attaquant qui change d'IP reste limité ; une salle entière sur
    # le même Wi-Fi ne se bloque plus mutuellement. Le verrou 5 PIN faux → 15 min reste.
    hit_or_429("5/minute", "login", _digits(data.phone_number),
               "Trop de tentatives de connexion pour ce numéro. Patientez une minute.")
    user = db.query(User).filter(User.phone_number == data.phone_number).first()

    if not user:
        log_security_event(db, "login_failed", request,
                           details=f"Numéro inconnu : {data.phone_number}")
        raise HTTPException(401, "Numéro ou PIN incorrect")

    if not user.is_active:
        log_security_event(db, "login_blocked_inactive", request, user.id,
                           f"Tentative sur compte désactivé (rôle: {user.role})")
        raise HTTPException(403, "Ce compte a été désactivé. Contactez votre administrateur si vous pensez qu'il s'agit d'une erreur.")

    if user.locked_until and user.locked_until > datetime.utcnow():
        log_security_event(db, "login_blocked", request, user.id,
                           "Tentative sur compte verrouillé")
        minutes_restantes = int((user.locked_until - datetime.utcnow()).total_seconds() / 60) + 1
        raise HTTPException(403, f"Compte temporairement verrouillé. Réessayez dans {minutes_restantes} minute(s).")

    if not verify_pin(data.pin_code, user.pin_hash):
        user.failed_login_attempts = (user.failed_login_attempts or 0) + 1

        if user.failed_login_attempts >= 5:
            user.locked_until = datetime.utcnow() + timedelta(minutes=15)
            db.commit()
            log_security_event(db, "account_locked", request, user.id, "5 tentatives échouées")
            raise HTTPException(403, "Trop de tentatives échouées. Compte verrouillé pendant 15 minutes.")

        db.commit()
        log_security_event(db, "login_failed", request, user.id,
                           f"Tentative {user.failed_login_attempts}/5")
        tentatives_restantes = 5 - user.failed_login_attempts
        raise HTTPException(401, f"Numéro ou PIN incorrect. {tentatives_restantes} tentative(s) restante(s).")
        
    if two_factor.requires_code(user):
        # Deuxième étape : AUCUNE session tant que le code n'est pas donné. Le compteur d'échecs
        # n'est pas remis à zéro ici (il l'est après le code) : PIN juste + codes au hasard reste
        # plafonné à 5 essais avant verrouillage.
        purpose = "verify" if user.is_2fa_enabled else "setup"
        log_security_event(db, "login_pin_ok_mfa_pending", request, user.id,
                           f"Rôle: {user.role} ({'code' if purpose == 'verify' else 'activation 2FA'} attendu)")
        return {
            "mfa_required": purpose == "verify",
            "mfa_setup_required": purpose == "setup",
            "mfa_token": two_factor.mfa_token(user, purpose),
            "expires_in": two_factor.MFA_TOKEN_MINUTES * 60,
            "role": user.role,
        }

    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()

    log_security_event(db, "login_success", request, user.id, f"Rôle: {user.role}")

    return _issue(db, user, request, response, _user_out(user))


# ── DOUBLE AUTHENTIFICATION (core/two_factor.py) ────────────────
def _mfa_fail(db: Session, request: Request, user: User, what: str):
    """Code faux : même compteur et même verrou que le PIN (5 essais → 15 min)."""
    user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
    if user.failed_login_attempts >= 5:
        user.locked_until = datetime.utcnow() + timedelta(minutes=15)
        db.commit()
        log_security_event(db, "account_locked", request, user.id, "5 échecs (PIN / code 2FA)")
        raise HTTPException(403, "Trop de tentatives échouées. Compte verrouillé pendant 15 minutes.")
    db.commit()
    log_security_event(db, "mfa_failed", request, user.id, f"{what} : tentative {user.failed_login_attempts}/5")
    raise HTTPException(401, f"Code incorrect. {5 - user.failed_login_attempts} tentative(s) restante(s).")


def _mfa_locked(db: Session, request: Request, user: User):
    if user.locked_until and user.locked_until > datetime.utcnow():
        db.rollback()
        minutes_restantes = int((user.locked_until - datetime.utcnow()).total_seconds() / 60) + 1
        raise HTTPException(403, f"Compte temporairement verrouillé. Réessayez dans {minutes_restantes} minute(s).")


@router.post("/auth/2fa/verify")
@limiter.limit("60/minute")
def mfa_verify(request: Request, response: Response, data: dict, db: Session = Depends(get_db)):
    """Connexion, 2e étape : code de l'application (ou code de secours) → session « pin+otp »."""
    user = two_factor.read_mfa_token(db, data.get("mfa_token"), "verify")
    hit_or_429("10/minute", "mfa", str(user.id), "Trop d'essais. Patientez une minute.")
    _mfa_locked(db, request, user)
    how = two_factor.verify_any(user, data.get("code"))
    if not how:
        _mfa_fail(db, request, user, "Code 2FA")
    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()
    detail = f"Rôle: {user.role}, PIN + code"
    if how == "recovery":
        detail += " de secours (%d restant(s))" % len(two_factor._recovery_hashes(user))
    log_security_event(db, "login_success", request, user.id, detail)
    return _issue(db, user, request, response, _user_out(user), amr=two_factor.AMR_OTP)


@router.post("/auth/2fa/setup")
@limiter.limit("20/minute")
def mfa_setup(request: Request, data: dict, db: Session = Depends(get_db),
              current_user: Optional[User] = Depends(get_optional_user)):
    """Nouveau secret à scanner. Enrôlement obligatoire (jeton MFA « setup », sans session) ou
    volontaire (session ouverte : staff avant la date limite, organisateur, fan)."""
    if data.get("mfa_token"):
        user = two_factor.read_mfa_token(db, data.get("mfa_token"), "setup")
    elif current_user is not None:
        user = db.query(User).filter(User.id == current_user.id).with_for_update().first()
    else:
        raise HTTPException(401, "Token manquant")
    out = two_factor.start_enrollment(user)
    db.commit()
    return out


@router.post("/auth/2fa/activate")
@limiter.limit("20/minute")
def mfa_activate(request: Request, response: Response, data: dict, db: Session = Depends(get_db),
                 current_user: Optional[User] = Depends(get_optional_user)):
    """Premier code juste → 2FA active, 10 codes de secours (affichés une seule fois).
    Depuis le jeton « setup » : ouvre aussi la session (« pin+otp »)."""
    via_token = bool(data.get("mfa_token"))
    if via_token:
        user = two_factor.read_mfa_token(db, data.get("mfa_token"), "setup")
    elif current_user is not None:
        user = db.query(User).filter(User.id == current_user.id).with_for_update().first()
    else:
        raise HTTPException(401, "Token manquant")
    hit_or_429("10/minute", "mfa", str(user.id), "Trop d'essais. Patientez une minute.")
    if user.is_2fa_enabled:
        raise HTTPException(409, "La double authentification est déjà active sur ce compte.")
    if not user.two_factor_secret:
        raise HTTPException(400, "Recommencez l'activation : aucun QR code en cours.")
    if not two_factor.verify_totp(user, data.get("code")):
        db.rollback()
        raise HTTPException(400, "Code incorrect : vérifiez l'heure de votre téléphone et saisissez le code affiché.")
    codes = two_factor.activate(user)
    if via_token:
        user.failed_login_attempts = 0
        user.locked_until = None
    db.commit()
    log_security_event(db, "2fa_enabled", request, user.id, f"Rôle: {user.role}")
    if via_token:
        out = _issue(db, user, request, response, _user_out(user), amr=two_factor.AMR_OTP)
        out["recovery_codes"] = codes
        return out
    # Session déjà ouverte : elle vient de prouver le second facteur → « pin+otp »
    from models.auth_session import AuthSession
    sid = getattr(request.state, "sid", None)
    s = db.get(AuthSession, sid) if sid else None
    if s is not None and s.user_id == user.id:
        s.amr = two_factor.AMR_OTP
        db.commit()
    return {"recovery_codes": codes, "two_factor": two_factor.status(user)}


@router.post("/auth/2fa/recovery-codes")
@limiter.limit("10/minute")
def mfa_new_recovery_codes(request: Request, data: dict, db: Session = Depends(get_db),
                           current_user: User = Depends(get_current_user)):
    """Nouveaux codes de secours (les anciens deviennent invalides) : code de l'application exigé."""
    user = db.query(User).filter(User.id == current_user.id).with_for_update().first()
    if not user.is_2fa_enabled:
        raise HTTPException(400, "La double authentification n'est pas active.")
    hit_or_429("10/minute", "mfa", str(user.id), "Trop d'essais. Patientez une minute.")
    _mfa_locked(db, request, user)
    if not two_factor.verify_totp(user, data.get("code")):
        _mfa_fail(db, request, user, "Codes de secours")
    codes = two_factor.new_recovery_codes(user)
    db.commit()
    log_security_event(db, "2fa_recovery_regenerated", request, user.id, "Nouveaux codes de secours")
    return {"recovery_codes": codes, "two_factor": two_factor.status(user)}


@router.post("/auth/2fa/disable")
@limiter.limit("10/minute")
def mfa_disable(request: Request, data: dict, db: Session = Depends(get_db),
                current_user: User = Depends(get_current_user)):
    """Désactivation volontaire (organisateur, fan). Jamais pour l'admin / le staff."""
    user = db.query(User).filter(User.id == current_user.id).with_for_update().first()
    if user.role in two_factor.MANDATORY_ROLES:
        raise HTTPException(403, "La double authentification est obligatoire pour les comptes de l'équipe.")
    if not user.is_2fa_enabled:
        return {"two_factor": two_factor.status(user)}
    hit_or_429("10/minute", "mfa", str(user.id), "Trop d'essais. Patientez une minute.")
    _mfa_locked(db, request, user)
    if not two_factor.verify_any(user, data.get("code")):
        _mfa_fail(db, request, user, "Désactivation 2FA")
    two_factor.disable(user)
    db.commit()
    log_security_event(db, "2fa_disabled", request, user.id, f"Rôle: {user.role}")
    return {"two_factor": two_factor.status(user)}


# ── REFRESH ─────────────────────────────────────────────────────
# Jeton dans le corps (front actuel, localStorage) OU cookie HttpOnly (X-GoEvent-Auth: cookie).
# Un 401 ici = session finie ; un 429/5xx ne déconnecte pas (bt-api.js).
@router.post("/auth/refresh")
@limiter.limit("600/minute")
def refresh_access_token(request: Request, response: Response,
                         data: Optional[RefreshTokenRequest] = None, db: Session = Depends(get_db)):
    body_token = (data.refresh_token if data else None) or None
    cookie_token = request.cookies.get(sessions.COOKIE_NAME)
    want_cookie = sessions.wants_cookie(request)
    from_cookie = not body_token and bool(cookie_token)
    if want_cookie or from_cookie:
        sessions.require_trusted_origin(request)
    token = body_token or cookie_token
    if not token:
        raise HTTPException(401, sessions.SESSION_EXPIRED)
    # Par session (empreinte du jeton) : 300 fans derrière la même IP ne se gênent pas.
    hit_or_429("30/minute", "refresh", sessions.token_hash(token), "Trop de requêtes, réessayez dans un instant.")
    try:
        user, s, new_token = sessions.refresh(db, token, from_cookie=from_cookie,
                                              want_cookie=want_cookie, request=request)
    except HTTPException as e:
        if e.status_code == 401 and (from_cookie or want_cookie):
            r = JSONResponse({"detail": e.detail}, status_code=401)
            sessions.clear_refresh_cookie(r, request)
            return r
        raise
    if new_token:
        sessions.set_refresh_cookie(response, new_token, s, request)
    # Profil joint : en mode cookie rien n'est stocké côté navigateur, la page se réhydrate
    # (jeton d'accès en mémoire + profil) en un seul aller-retour.
    return {
        "access_token": create_access_token(user.id, user.role, s.id),
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "user": _user_out(user),
    }


# ── LOGOUT ──────────────────────────────────────────────────────
# Idempotent : révoque la session désignée par le jeton de renouvellement (corps ou cookie)
# ou, à défaut, par le sid du jeton d'accès ; efface le cookie dans tous les cas.
# Corps lu quel que soit son Content-Type : le front l'envoie en text/plain (requête CORS
# « simple », sans préflight) avec keepalive, pour qu'elle parte même si la page navigue
# aussitôt (bouton Déconnexion). Ce n'est pas une faille CSRF : il faut connaître le jeton.
def _logout_sync(request: Request, response: Response, body_token: Optional[str],
                 credentials: Optional[HTTPAuthorizationCredentials], db: Session) -> dict:
    cookie_token = request.cookies.get(sessions.COOKIE_NAME)
    s = None
    if body_token:
        s = sessions.session_for_token(db, body_token)
    elif cookie_token:
        sessions.require_trusted_origin(request, need_header=False)
        s = sessions.session_for_token(db, cookie_token)
    elif credentials:
        try:
            payload = jwt.decode(credentials.credentials, settings.SECRET_KEY, algorithms=[settings.ALGORITHM],
                                 options={"verify_exp": False})
            if payload.get("type") == "access" and payload.get("sid"):
                from models.auth_session import AuthSession
                s = db.get(AuthSession, payload["sid"])
        except JWTError:
            s = None
    if s and sessions.revoke_session(db, s, "logout"):
        log_security_event(db, "logout", request, s.user_id, "Session %s… fermée" % s.id[:6])
    sessions.clear_refresh_cookie(response, request)
    return {"message": "Déconnecté"}


@router.post("/auth/logout")
@limiter.limit("60/minute")
async def logout(request: Request, response: Response,
                 credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    body_token = None
    try:
        raw = await request.body()
        if raw and len(raw) <= 4096:
            v = json.loads(raw)
            if isinstance(v, dict) and isinstance(v.get("refresh_token"), str):
                body_token = v["refresh_token"] or None
    except (ValueError, UnicodeDecodeError):
        body_token = None
    return await run_in_threadpool(_logout_sync, request, response, body_token, credentials, db)


# ── PROFIL ──────────────────────────────────────────────────────
@router.get("/auth/me")
def me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "name": current_user.full_name,
        "phone": current_user.phone_number,
        "phone_number": current_user.phone_number,  # alias pour cohérence front
        **ev.etat(current_user),                          # lot V : email confirmé / email_pending
        "role": current_user.role,
        "org_name": current_user.org_name,
        "org_type": current_user.org_type,
        "staff_function": current_user.staff_function,
        "commission_rate": current_user.commission_rate,
        "sales_code": current_user.sales_code,
        "must_change_pin": bool(current_user.must_change_pin),
        "is_active": current_user.is_active,
        "created_at": current_user.created_at,
        "orange_money": current_user.orange_money,
        "has_picture": bool(current_user.profile_picture),
        "two_factor": two_factor.status(current_user),
    }


@router.get("/auth/me/picture")
def my_picture(current_user: User = Depends(get_current_user)):
    """Photo de profil (data URL) : à part de /auth/me (taille), plus aucune copie en localStorage."""
    return {"profile_picture": current_user.profile_picture or None}


@router.put("/auth/me")
def update_profile(data: UserUpdate, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    payload = data.model_dump(exclude_none=True)

    # Lot V : l'adresse ne se change plus ici (PIN + code : POST /auth/email/change). Les écrans
    # renvoient l'adresse affichée à chaque sauvegarde : inchangée ou en attente = ignorée.
    new_email = ev.normaliser(payload.pop("email", None))
    if new_email and new_email not in (ev.normaliser(current_user.email), ev.normaliser(current_user.pending_email)):
        raise HTTPException(409, "Pour changer d'adresse e-mail, utilisez « Changer d'adresse » "
                                 "(code PIN puis code reçu par e-mail).")

    for k, v in payload.items():
        setattr(current_user, k, v)
    db.commit()
    return {"message": "Profil mis à jour"}


@router.put("/auth/pin")
@limiter.limit("10/minute", key_func=user_key)
def change_pin(request: Request, data: PinChange, db: Session = Depends(get_db),
               current_user: User = Depends(get_current_user)):
    # Les AUTRES sessions sont fermées ; celle qui change le PIN reste ouverte.
    if not verify_pin(data.old_pin, current_user.pin_hash):
        raise HTTPException(400, "Ancien PIN incorrect")
    if len(data.new_pin) != 6 or not data.new_pin.isdigit():
        raise HTTPException(400, "Le nouveau PIN doit être 6 chiffres")
    if data.new_pin == data.old_pin:
        raise HTTPException(400, "Choisissez un code PIN différent de l'ancien.")
    from core.sales import is_trivial_pin
    if current_user.role in ("staff", "admin") and is_trivial_pin(data.new_pin):
        raise HTTPException(400, "Code PIN trop simple (suite ou chiffres répétés) : choisissez-en un autre.")
    current_user.pin_hash = hash_pin(data.new_pin)
    was_provisional = bool(current_user.must_change_pin)
    current_user.must_change_pin = False
    db.commit()
    n = sessions.revoke_all(db, current_user.id, "pin_changed", except_sid=getattr(request.state, "sid", None))
    if was_provisional:
        log_security_event(db, "staff_pin_changed", request, current_user.id, "PIN provisoire remplacé")
    log_security_event(db, "sessions_revoked", request, current_user.id,
                       "Changement de PIN : %d autre(s) session(s) fermée(s)" % n)
    return {"message": "PIN modifié avec succès"}


# ── ADRESSE E-MAIL : CHANGEMENT ET CONFIRMATION (lot V) ─────────
class EmailChange(BaseModel):
    email: EmailStr
    pin: str = Field(..., min_length=6, max_length=6)


class EmailCode(BaseModel):
    code: str = Field(..., min_length=6, max_length=6)


@router.post("/auth/email/change")
@limiter.limit("5/hour", key_func=user_key)
def change_email(request: Request, data: EmailChange, background_tasks: BackgroundTasks,
                 db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Nouvelle adresse : PIN exigé (une session volée ne suffit pas), code envoyé à la NOUVELLE
    adresse, ANCIENNE adresse confirmée prévenue et toujours active jusqu'au code."""
    if not verify_pin(data.pin, current_user.pin_hash):
        log_security_event(db, "email_change_bad_pin", request, current_user.id, "PIN incorrect")
        raise HTTPException(400, "Code PIN incorrect.")
    code = ev.demander(db, current_user, data.email)
    db.commit()
    if code:
        background_tasks.add_task(envoyer_code_verification, current_user.pending_email,
                                  current_user.full_name, code)
        if current_user.email:
            background_tasks.add_task(envoyer_alerte_changement_email, current_user.email,
                                      current_user.full_name, current_user.pending_email, False)
        log_security_event(db, "email_change_requested", request, current_user.id,
                           "Nouvelle adresse en attente de confirmation")
    return {**ev.etat(current_user),
            "message": ("Code envoyé à %s : saisissez-le pour confirmer." % current_user.pending_email)
            if code else "Adresse inchangée."}


@router.post("/auth/email/resend")
@limiter.limit("5/hour", key_func=user_key)
def resend_email_code(request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db),
                      current_user: User = Depends(get_current_user)):
    if not current_user.pending_email:
        raise HTTPException(400, "Aucune adresse à confirmer.")
    if ev.confirmee_ailleurs(db, current_user.pending_email, current_user.id):
        raise HTTPException(409, "Cette adresse est déjà confirmée sur un autre compte.")
    code = ev.nouveau_code(db, current_user)
    db.commit()
    background_tasks.add_task(envoyer_code_verification, current_user.pending_email, current_user.full_name, code)
    return {**ev.etat(current_user), "message": "Nouveau code envoyé à %s." % current_user.pending_email}


@router.post("/auth/email/verify")
@limiter.limit("10/hour", key_func=user_key)
def verify_email(request: Request, data: EmailCode, background_tasks: BackgroundTasks,
                 db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    from sqlalchemy.exc import IntegrityError
    ancienne = ev.verifier(db, current_user, data.code)
    try:
        db.commit()
    except IntegrityError:          # course : la même adresse confirmée au même instant ailleurs
        db.rollback()
        raise HTTPException(409, "Cette adresse vient d'être confirmée sur un autre compte.")
    log_security_event(db, "email_verified", request, current_user.id, "Adresse e-mail confirmée")
    if ancienne:
        background_tasks.add_task(envoyer_alerte_changement_email, ancienne, current_user.full_name,
                                  current_user.email, True)
    return {**ev.etat(current_user), "message": "Adresse confirmée."}


@router.delete("/auth/email/pending")
def cancel_pending_email(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    from models.email_verification import EmailVerification
    current_user.pending_email = None
    db.query(EmailVerification).filter(EmailVerification.user_id == current_user.id).delete()
    db.commit()
    return ev.etat(current_user)


# ── MOT DE PASSE OUBLIÉ / RESET PIN ─────────────────────────────
@router.post("/auth/forgot-password")
@limiter.limit("30/hour")
def forgot_password(request: Request, data: dict, db: Session = Depends(get_db)):
    from sqlalchemy import func
    email = (data.get("email") or "").strip().lower()
    hit_or_429("3/hour", "forgot", email, "Trop de demandes pour cet email. Réessayez dans une heure.")
    user = db.query(User).filter(func.lower(User.email) == email).first()

    # Anti-énumération : même réponse que le compte existe ou non.
    # Le code n'est généré/envoyé que si le compte existe, sans le divulguer.
    if user:
        code = "".join(secrets.choice(string.ascii_uppercase) for _ in range(6))
        db.query(PasswordReset).filter(PasswordReset.email == email).delete()
        new_reset = PasswordReset(email=email, code=code)
        db.add(new_reset)
        db.commit()
        envoyer_mail_code(email, code)

    return {"status": "success", "message": "Si un compte existe, un code a été envoyé par email"}

@router.post("/auth/reset-password")
@limiter.limit("60/hour")
def reset_password(request: Request, data: dict, db: Session = Depends(get_db)):
    from sqlalchemy import func
    email = (data.get("email") or "").strip().lower()
    hit_or_429("10/hour", "reset", email, "Trop d'essais pour cet email. Réessayez dans une heure.")
    code = data.get("code", "").upper()
    new_pin = data.get("new_password")

    reset_entry = db.query(PasswordReset).filter(
        PasswordReset.email == email,
        PasswordReset.code == code,
    ).first()
    if not reset_entry:
        raise HTTPException(status_code=400, detail="Code incorrect ou expiré")

    temps_ecoule = datetime.utcnow() - reset_entry.created_at
    if temps_ecoule.total_seconds() > 900:
        db.delete(reset_entry)
        db.commit()
        raise HTTPException(status_code=400, detail="Code expiré (validité 15min)")

    if not new_pin or len(new_pin) != 6 or not new_pin.isdigit():
        raise HTTPException(status_code=400, detail="Le nouveau PIN doit contenir exactement 6 chiffres")

    user = db.query(User).filter(func.lower(User.email) == email).first()
    if not user:
        raise HTTPException(status_code=400, detail="Code incorrect ou expiré")
    user.pin_hash = hash_pin(new_pin)

    db.delete(reset_entry)
    db.commit()
    n = sessions.revoke_all(db, user.id, "pin_reset")
    log_security_event(db, "sessions_revoked", request, user.id,
                       "Réinitialisation du PIN : %d session(s) fermée(s)" % n)

    return {"status": "success", "message": "Code PIN réinitialisé avec succès"}
