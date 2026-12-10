"""
core/config.py
Configuration centralisée GoEvent.
Validation au DÉMARRAGE via pydantic-settings.
Si une variable critique manque, l'app refuse de booter
au lieu de crasher au premier paiement.
"""
from pydantic_settings import BaseSettings, SettingsConfigDict

# ─── Chantier 17 : Régie publicitaire forfaitaire ─────────────────────

BOOST_PACKAGES = {
    "7d":  {"duration_days": 7,  "amount_fcfa": 10_000,  "label": "7 jours"},
    "30d": {"duration_days": 30, "amount_fcfa": 35_000,  "label": "30 jours"},
    "90d": {"duration_days": 90, "amount_fcfa": 130_000, "label": "90 jours"},
}

FB_PACK_MIN_BUDGET = 35_000   # Budget Facebook minimum (FCFA)
FB_PACK_MARGIN_RATE = 0.30    # 30% de marge GoEvent fixe
# ⚠️ Valeurs PAR DÉFAUT : les tarifs en vigueur se règlent dans le back-office
# (Contenu du site → Tarifs) et sont lus via core/pricing.get_pricing().

# Commission billetterie (CGU art. 6) : modifiable uniquement ici + CGU.
COMMISSION_BUYER_RATE = 0.04      # frais de service à la charge de l'acheteur
COMMISSION_ORGANIZER_RATE = 0.07  # commission à la charge de l'organisateur

# ─── Invitations digitales : moyens de paiement des packs ──────────────
# Activation MANUELLE par l'admin, uniquement après un paiement reçu sur un
# moyen AU NOM DE GoEvent SARLU. La référence (n° de reçu, ID de transaction…)
# est obligatoire et unique par canal. Activer/désactiver un canal :
# variable INVITATION_CHANNELS_ACTIVE (codes séparés par des virgules).
INVITATION_PAYMENT_CHANNELS = [
    {"code": "especes_recu", "label": "Espèces contre reçu GoEvent SARLU", "ref_label": "N° du reçu GoEvent SARLU"},
    {"code": "orange_money_goevent", "label": "Orange Money GoEvent SARLU", "ref_label": "ID de transaction Orange Money"},
    {"code": "virement_ecobank", "label": "Virement Ecobank GoEvent SARLU", "ref_label": "Référence du virement"},
]
# Formules, tailles et prix des packs : catalogue en base (core/invitation_catalog.py, lot 2.2)
INVITATION_RETENTION_DAYS = 30                        # purge des listes d'invités après l'événement
INVITATION_HOUSE_PHONE = "+23600000001"               # compte orga interne (inactif) des événements accompagnés


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # ── BASE & SÉCURITÉ (obligatoires) ──────────────────────────
    DATABASE_URL: str
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    # Double authentification (29/11/2026) : obligatoire tout de suite pour l'admin ; pour le
    # staff, activation proposée jusqu'à cette date (UTC, AAAA-MM-JJ) puis obligatoire.
    # Modifiable sur Render sans déploiement de code.
    TWO_FACTOR_STAFF_DEADLINE: str = "2026-12-07"
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # ── ENVIRONNEMENT ───────────────────────────────────────────
    ENV: str = "production"

    # ── OFFRE FONDATEURS (lot D) ────────────────────────────────
    # Nombre maximal d'organisateurs fondateurs (0 % de commission sur un événement).
    FONDATEURS_MAX: int = 5
    # Lot K : billets de courtoisie (invitations de l'organisateur) par événement : au plus
    # max(COURTOISIE_MIN, COURTOISIE_PCT % des places). Sans plafond, un organisateur pourrait
    # vendre ses places hors GoEvent (en espèces) sous forme d'« invitations ».
    COURTOISIE_PCT: int = 10
    COURTOISIE_MIN: int = 10

    # ── AVANCE SUR RECETTES (lot L) ─────────────────────────────
    # Valeurs proposées à l'admin quand il ouvre l'avance à un organisateur (taux et plafond
    # réglables ensuite par organisateur, dans les bornes MAX). Modifiables sur Render.
    AVANCE_TAUX_DEFAUT: int = 30            # % de la part organisateur déjà encaissée en ligne
    AVANCE_PLAFOND_DEFAUT: int = 250_000    # FCFA par événement
    AVANCE_TAUX_MAX: int = 50
    AVANCE_PLAFOND_MAX: int = 1_000_000
    AVANCE_MIN_BILLETS: int = 50            # billets payés en ligne sur l'événement
    AVANCE_JOURS_AVANT: int = 3             # demande possible à partir de J-3

    # ── ÉVÉNEMENTS D'EXEMPLE (lot C) ────────────────────────────
    # Les exemples disparaissent des listes dès qu'il y a au moins ce nombre de vrais
    # événements publics à venir. Modifiable sur Render sans déploiement de code.
    EXEMPLES_MASQUES_A: int = 6

    # ── NGSER / ORANGE MONEY ────────────────────────────────────
    NGSER_BASE_URL: str = "https://securetest.crossroad-africa.net"
    NGSER_AUTH_TOKEN: str               # obligatoire : flux d'achat
    NGSER_PAYMENT_TOKEN: str            # obligatoire : flux d'achat
    NGSER_WITHDRAWAL_TOKEN: str | None = None  # optionnel : retraits orga
    NGSER_SERVICE_NAME: str = "GOEVENT TEST"

    # ── CRON / RÉCONCILIATION ───────────────────────────────────
    RECONCILE_SECRET: str = ""
    
    # ── HASHIDS (slugs événements) ──────────────────────────────
    HASHIDS_SALT: str = "GoEvent-RCA-2026-Bangui-Madoukou-Secret"
    HASHIDS_ALPHABET: str = (
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    )
    HASHIDS_MIN_LENGTH: int = 8

    # ── EMAIL (SMTP) ────────────────────────────────────────────
    # Lot E : un seul point d'envoi (core/mailer.py). Par défaut, comportement d'avant : Gmail
    # avec SENDER_EMAIL / SENDER_PASSWORD. Bascule vers un service dédié (ZeptoMail) en changeant
    # SMTP_HOST / SMTP_PORT / SMTP_SECURITY / SMTP_USER / SMTP_PASSWORD / MAIL_FROM sur Render.
    SENDER_EMAIL: str = ""
    SENDER_PASSWORD: str = ""
    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    SMTP_SECURITY: str = "starttls"      # starttls (587) | ssl (465)
    SMTP_USER: str = ""                  # vide = SENDER_EMAIL
    SMTP_PASSWORD: str = ""              # vide = SENDER_PASSWORD
    MAIL_FROM: str = ""                  # adresse d'expédition ; vide = SENDER_EMAIL
    MAIL_FROM_NAME: str = "GoEvent"
    MAIL_REPLY_TO: str = ""              # ex. contact@goevent.africa (réponses des destinataires)
    MAIL_CONTACT: str = "goevent.africa@gmail.com"   # adresse de contact citée dans les e-mails
    EMAIL_JOURNAL_JOURS: int = 90        # durée de conservation du journal des envois

    # ── INVITATIONS ─────────────────────────────────────────────
    # Canaux de paiement actifs (BPMC : à ajouter à l'ouverture du compte)
    INVITATION_CHANNELS_ACTIVE: str = "especes_recu,orange_money_goevent"
    # Domaine des liens de pass (QR) et de suivi
    PUBLIC_SITE_URL: str = "https://goevent.africa"
    # URL publique de l'API (liens absolus : affiche et aperçu de partage des inscriptions)
    PUBLIC_API_URL: str = "https://api.goevent.africa"

    # ── IP CLIENT (rate limit, journaux) ───────────────────────
    # peer | header:<nom> | xff:<n> — cf. core/client_ip.py et docs/07. Défaut = historique.
    CLIENT_IP_STRATEGY: str = "peer"

    @property
    def cors_origins(self) -> list[str]:
        origins = [
            "https://goevent.africa",
            "https://www.goevent.africa",
        ]
        if self.ENV == "development":
            origins += [
                "http://localhost:5500",
                "http://localhost:8000",
                "http://127.0.0.1:5500",
            ]
        return origins
        
    @property    
    def NGSER_VERIFY_SSL(self) -> bool:
        # Vérification SSL obligatoire (flux d'argent), coupée SEULEMENT en développement déclaré.
        # Avant : active seulement si ENV == "production" exactement — une faute de frappe dans ENV
        # (« prod », « Production ») coupait la vérification en prod.
        return self.ENV != "development"
        
settings = Settings()
