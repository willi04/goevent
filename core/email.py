"""
core/email.py
Contenu des e-mails transactionnels (l'envoi, le journal et les relances : core/mailer.py, lot E) :
- Billet + QR code après paiement
- Code de réinitialisation du PIN
"""
import io
from html import escape
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import qrcode
import qrcode.image.pure

from core.config import settings
from core.mailer import envoyer, nouveau_message


def qr_png(data: str, box_size: int = 10) -> bytes:
    """QR code PNG généré localement. Le qr_hash d'un billet vaut droit d'entrée :
    il ne doit jamais être transmis à un service tiers (ex-api.qrserver.com)."""
    q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=box_size, border=4)
    q.add_data(data)
    q.make(fit=True)
    buf = io.BytesIO()
    q.make_image(image_factory=qrcode.image.pure.PyPNGImage).save(buf)
    return buf.getvalue()


_BILLET_HTML = """
    <html>
    <body style="font-family: 'Arial', sans-serif; background-color: #f4f4f4; padding: 20px; text-align: center;">
        <div style="background-color: #ffffff; max-width: 450px; margin: 0 auto; padding: 30px; border-radius: 20px; border: 1px solid #e2e2e2; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">
            <h2 style="color: #00502c; font-size: 24px; margin-bottom: 5px;">GoEvent</h2>
            <p style="color: #888; font-size: 12px; text-transform: uppercase; letter-spacing: 2px;">{entete}</p>

            <h3 style="color: #1a1c1c; font-size: 20px; margin-top: 20px;">{title}</h3>
            {date_ligne}
            <p style="color: #666; margin: 5px 0;">📍 {location}</p>
            {details}
            <p style="color: #00502c; font-weight: bold; font-size: 18px; margin: 15px 0;">{label_prix}</p>

            <hr style="border: none; border-top: 2px dashed #e2e2e2; margin: 25px 0;">

            <p style="color: #00502c; font-weight: bold; margin-bottom: 15px;">Voici votre QR Code d'accès :</p>
            <img src="cid:qr-billet" alt="QR Code Billet" style="width: 200px; height: 200px; border-radius: 10px; border: 4px solid #f9f9f9;">
            <p style="color: #aaa; font-size: 10px; margin-top: 10px; letter-spacing: 1px;">ID: {id_court}</p>

            <p style="color: #666; font-size: 12px; margin-top: 25px; margin-bottom: 8px;">Accès à votre billet à tout moment :</p>
            <a href="{lien_magique}" style="display: inline-block; background: #00502c; color: white; text-decoration: none; padding: 12px 28px; border-radius: 12px; font-weight: bold; font-size: 13px;">🎫 Voir mon billet</a>
            {autres_billets}
            <p style="color: #aaa; font-size: 10px; margin-top: 15px;">Conservez cet email — il est votre preuve de billet.</p>

            <div style="background-color: #fff4f4; border-left: 4px solid #ba1a1a; padding: 10px; margin-top: 25px; text-align: left;">
                <p style="color: #ba1a1a; font-size: 12px; margin: 0; font-weight: bold;">⚠️ IMPORTANT POUR LE JOUR-J</p>
                <p style="color: #ba1a1a; font-size: 11px; margin: 5px 0 0 0;">Faites une capture d'écran de ce QR Code maintenant au cas où vous n'auriez pas de connexion internet à l'entrée.</p>
            </div>
        </div>
    </body>
    </html>
    """


def _lien_billet(t):
    return f"https://goevent.africa/ticket_view.html?qr_hash={t.qr_hash}"


def _date_billet(event) -> str:
    """« samedi 14 novembre 2026 à 16h00 » (heure de Bangui), vide si inconnue."""
    from core.invitations import fmt_date_fr
    try:
        return fmt_date_fr(getattr(event, "event_date", None))
    except Exception:
        return ""


def construire_billet_email(email_client, ticket, event, amount, tickets=None, nom_client=None):
    """Message MIME du billet (séparé de l'envoi pour être testable).
    Commande de N billets (lot 5.5) : QR du 1er billet + un lien par billet,
    à transmettre aux personnes concernées.
    Structure : related[ alternative[texte, html], QR ] (la version texte aide la délivrabilité)."""
    tickets = list(tickets or [ticket])
    n = len(tickets)
    msg = nouveau_message(email_client, f"🎟️ Confirmation & Billet{'s' if n > 1 else ''} : {event.title}" + (f" ({n} billets)" if n > 1 else ""), "related")
    lien_magique = _lien_billet(ticket)
    gratuit = amount <= 0
    label_prix = "🎟️ ENTRÉE GRATUITE" if gratuit else f"💰 Montant payé : {amount} FCFA"
    if n > 1:
        label_prix += f" · {n} billets"
    id_court = ticket.qr_hash[:8].upper() if ticket.qr_hash else ""
    date = _date_billet(event)
    nom = " ".join(str(nom_client or "").split())
    categorie = getattr(ticket, "tier_name", None) if n == 1 else None
    details = ""
    if nom or categorie:
        morceaux = ([f"Au nom de : <b>{_esc(nom)}</b>"] if nom else []) + ([f"Catégorie : <b>{_esc(categorie)}</b>"] if categorie else [])
        details = '<p style="color: #666; font-size: 13px; margin: 5px 0;">' + " · ".join(morceaux) + "</p>"
    autres = ""
    if n > 1:
        def ligne(i, t):
            cat = getattr(t, "tier_name", None)
            return (f'<p style="margin:6px 0;"><a href="{_lien_billet(t)}" style="color:#00502c;font-weight:bold;">🎫 Billet {i} sur {n}'
                    + (f" · {_esc(cat)}" if cat else "") + "</a></p>")
        lignes = "".join(ligne(i, t) for i, t in enumerate(tickets, 1))
        autres = ('<div style="background:#f0fdf4;border-radius:12px;padding:12px;margin-top:20px;text-align:left;">'
                  '<p style="color:#00502c;font-size:12px;font-weight:bold;margin:0 0 6px 0;">Vos billets — un lien par personne :</p>'
                  + lignes +
                  '<p style="color:#666;font-size:11px;margin:8px 0 0 0;">Chaque lien est un billet unique : envoyez-le à la personne concernée '
                  '(ou depuis « Mes billets » sur goevent.africa).</p></div>')
    html_body = _BILLET_HTML.format(
        title=_esc(event.title), location=_esc(event.location), label_prix=label_prix, id_court=id_court,
        lien_magique=lien_magique, autres_billets=autres, entete="Billet gratuit" if gratuit else "Reçu de paiement",
        date_ligne=(f'<p style="color: #1a1c1c; font-weight: bold; margin: 5px 0;">📅 {_esc(date)}</p>' if date else ""),
        details=details)
    texte = [f"GoEvent — {'Billet gratuit' if gratuit else 'Reçu de paiement'}", "", str(event.title or "")]
    if date:
        texte.append(f"Date : {date}")
    texte.append(f"Lieu : {event.location or ''}")
    if nom:
        texte.append(f"Au nom de : {nom}")
    if categorie:
        texte.append(f"Catégorie : {categorie}")
    texte.append("Entrée gratuite" if gratuit else f"Montant payé : {amount} FCFA")
    texte += ["", "Votre billet : " + lien_magique]
    if n > 1:
        texte += ["", "Un lien par personne :"] + [f"Billet {i} sur {n} : {_lien_billet(t)}" for i, t in enumerate(tickets, 1)]
    texte += ["", "Présentez le QR code à l'entrée. Faites-en une capture d'écran au cas où vous n'auriez pas de réseau.",
              "Conservez cet e-mail : il est votre preuve de billet."]
    corps = MIMEMultipart("alternative")
    corps.attach(MIMEText("\n".join(texte), "plain", "utf-8"))
    corps.attach(MIMEText(html_body, "html", "utf-8"))
    msg.attach(corps)
    img = MIMEImage(qr_png(ticket.qr_hash), "png")
    img.add_header("Content-ID", "<qr-billet>")
    img.add_header("Content-Disposition", "inline", filename="billet-qr.png")
    msg.attach(img)
    return msg


def _esc(s):
    return escape(str(s or ""))


def envoyer_billet_email(email_client, nom_client, ticket, event, amount, tickets=None):

    msg = construire_billet_email(email_client, ticket, event, amount, tickets=tickets, nom_client=nom_client)

    envoyer(msg, "billet")


def envoyer_mail_code(email_client, code_secret):

    msg = nouveau_message(email_client, "🔒 Votre code de sécurité GoEvent")

    html_body = f"""
    <html>
    <body style="font-family: 'Arial', sans-serif; background-color: #f4f4f4; padding: 20px; text-align: center;">
        <div style="background-color: #ffffff; max-width: 400px; margin: 0 auto; padding: 30px; border-radius: 20px; box-shadow: 0 5px 15px rgba(0,0,0,0.05);">
            <h2 style="color: #00502c; font-size: 24px; margin-bottom: 5px;">GoEvent</h2>
            <p style="color: #888; font-size: 10px; text-transform: uppercase; letter-spacing: 2px;">Sécurité du compte</p>

            <p style="color: #333; margin-top: 30px;">Bonjour,</p>
            <p style="color: #666; font-size: 14px; line-height: 1.5;">Vous avez demandé à réinitialiser votre code PIN. Voici votre code de vérification à saisir dans l'application :</p>

            <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; padding: 20px; margin: 25px auto; border-radius: 12px;">
                <h1 style="color: #00502c; font-size: 32px; letter-spacing: 8px; margin: 0; font-family: monospace;">{code_secret}</h1>
            </div>

            <p style="color: #888; font-size: 11px; line-height: 1.5;">Ce code est valide pendant <b>15 minutes</b>.<br>Si vous n'avez pas fait cette demande, veuillez ignorer cet email.</p>
        </div>
    </body>
    </html>
    """

    msg.attach(MIMEText(html_body, "html"))

    envoyer(msg, "code")

def envoyer_mail_annulation(email_client, nom_client, event_title, amount, is_refund):
    """
    Email de notification d'annulation.
    is_refund=True  → annonce du remboursement (délai de la politique de remboursement § 2.1)
    is_refund=False → rien n'avait été payé (billet gratuit, ancienne réservation cash)
    """

    msg = nouveau_message(email_client, "❌ Événement annulé : " + " ".join(str(event_title or "").split())[:120])
    nom_client, event_title = _esc(nom_client), _esc(event_title)   # saisis par des tiers

    if is_refund:
        refund_block = f"""
            <div style="background-color: #f0fdf4; border-left: 4px solid #00502c; padding: 15px; margin: 25px 0; text-align: left;">
                <p style="color: #00502c; font-size: 13px; margin: 0; font-weight: bold;">💰 REMBOURSEMENT</p>
                <p style="color: #1a1c1c; font-size: 14px; margin: 8px 0 0 0;">
                    Le montant de <strong>{int(amount)} FCFA</strong> vous sera reversé sur votre compte Orange Money
                    dans un délai maximal de <strong>14 jours ouvrables</strong>.
                </p>
                <p style="color: #6b7280; font-size: 11px; margin: 8px 0 0 0;">
                    Note : les frais de service (4%) ne sont pas remboursés conformément à nos CGU.
                </p>
            </div>
        """
    else:
        refund_block = """
            <div style="background-color: #fff7ed; border-left: 4px solid #f97316; padding: 15px; margin: 25px 0; text-align: left;">
                <p style="color: #c2410c; font-size: 13px; margin: 0; font-weight: bold;">ℹ️ INFORMATION</p>
                <p style="color: #1a1c1c; font-size: 14px; margin: 8px 0 0 0;">
                    Votre billet est annulé. Aucun paiement n'avait été effectué pour ce billet : aucun remboursement n'est nécessaire.
                </p>
            </div>
        """

    html_body = f"""
    <html>
    <body style="font-family: 'Arial', sans-serif; background-color: #f4f4f4; padding: 20px; text-align: center;">
        <div style="background-color: #ffffff; max-width: 500px; margin: 0 auto; padding: 30px; border-radius: 20px; border: 1px solid #e2e2e2; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">
            <h2 style="color: #00502c; font-size: 24px; margin-bottom: 5px;">GoEvent</h2>
            <p style="color: #888; font-size: 12px; text-transform: uppercase; letter-spacing: 2px;">Avis d'annulation</p>

            <h3 style="color: #1a1c1c; font-size: 20px; margin-top: 25px;">Bonjour {nom_client or "cher utilisateur"},</h3>

            <p style="color: #4b5563; font-size: 14px; line-height: 1.6; margin-top: 15px;">
                Nous avons le regret de vous informer que l'événement suivant, pour lequel vous aviez réservé une place, a été annulé par l'organisateur :
            </p>

            <div style="background-color: #f9fafb; padding: 15px; border-radius: 10px; margin: 20px 0;">
                <p style="color: #1a1c1c; font-size: 16px; font-weight: bold; margin: 0;">{event_title}</p>
            </div>

            {refund_block}

            <p style="color: #6b7280; font-size: 12px; line-height: 1.5; margin-top: 25px;">
                Pour toute question, contactez notre support à <a href="mailto:{_esc(settings.MAIL_CONTACT)}" style="color: #00502c;">{_esc(settings.MAIL_CONTACT)}</a>.
            </p>

            <p style="color: #aaa; font-size: 11px; margin-top: 20px;">
                — L'équipe GoEvent
            </p>
        </div>
    </body>
    </html>
    """

    msg.attach(MIMEText(html_body, "html"))

    envoyer(msg, "annulation")


def envoyer_mail_desactivation(email_orga, nom_orga, event_title, motif):
    """Prévient l'organisateur qu'un événement a été retiré du site par l'équipe (lot 5)."""
    msg = nouveau_message(email_orga, "Événement retiré du site : " + " ".join(str(event_title or "").split())[:100])
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:500px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#1a1c1c; font-size:15px;">Bonjour {_esc(nom_orga) or "cher organisateur"},</p>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Votre événement <strong>{_esc(event_title)}</strong> a été retiré du site par l'équipe GoEvent.</p>
        <div style="background:#fef2f2; border-left:4px solid #b91c1c; padding:12px 15px; margin:20px 0;">
          <p style="color:#b91c1c; font-size:12px; font-weight:bold; margin:0;">MOTIF</p>
          <p style="color:#1a1c1c; font-size:14px; margin:6px 0 0 0;">{_esc(motif)}</p>
        </div>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Les billets déjà payés restent valables. Pour toute question, répondez à cet e-mail ou contactez le support WhatsApp.</p>
      </div>
    </body></html>
    """
    msg.attach(MIMEText(html_body, "html"))
    envoyer(msg, "desactivation")


def envoyer_alerte_numero_retrait(email_orga, nom_orga, ancien, nouveau, montant):
    """Alerte au titulaire du compte : le numéro Orange Money de réception des retraits a changé
    (si ce n'est pas lui, son compte est compromis et la cagnotte serait détournée)."""
    def masque(n):
        n = str(n or "")
        return ("•" * max(0, len(n) - 4) + n[-4:]) if n else "aucun"
    montant_txt = f"{int(montant):,}".replace(",", " ")
    msg = nouveau_message(email_orga, "Sécurité : numéro de réception de vos retraits modifié")
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:500px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#1a1c1c; font-size:15px;">Bonjour {_esc(nom_orga) or "cher organisateur"},</p>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Le numéro Orange Money qui reçoit vos retraits vient d'être modifié,
        avec une demande de retrait de <strong>{montant_txt} FCFA</strong>.</p>
        <div style="background:#fef2f2; border-left:4px solid #b91c1c; padding:12px 15px; margin:20px 0;">
          <p style="color:#1a1c1c; font-size:14px; margin:0;">Ancien numéro : <strong>{_esc(masque(ancien))}</strong><br>
          Nouveau numéro : <strong>{_esc(masque(nouveau))}</strong></p>
        </div>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;"><strong>Ce n'est pas vous ?</strong> Répondez immédiatement à cet e-mail
        ou contactez le support WhatsApp : le retrait sera bloqué avant tout virement. Changez aussi votre code PIN.</p>
      </div>
    </body></html>
    """
    msg.attach(MIMEText(html_body, "html"))
    envoyer(msg, "alerte_retrait")

def envoyer_alerte_annulation_admin(destinataires, nom_orga, event_title, event_id, event_date, billets_payes):
    """Alerte l'équipe : un organisateur demande l'annulation d'un événement (à traiter dans
    Back-office → Annulations). Avant : un print() dans les logs, personne n'était prévenu."""
    quand = event_date.strftime("%d/%m/%Y %H:%M") + " UTC" if event_date else "date inconnue"
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:500px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent — équipe</h2>
        <p style="color:#1a1c1c; font-size:15px;">Demande d'annulation à traiter</p>
        <div style="background:#fef2f2; border-left:4px solid #b91c1c; padding:12px 15px; margin:20px 0;">
          <p style="color:#1a1c1c; font-size:14px; margin:0;"><strong>{_esc(event_title)}</strong> (n° {int(event_id)})</p>
          <p style="color:#4b5563; font-size:13px; margin:6px 0 0 0;">Organisateur : {_esc(nom_orga)}<br>
          Date : {_esc(quand)}<br>Billets payés : {int(billets_payes)}</p>
        </div>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Motif et décision : back-office → Annulations.</p>
      </div>
    </body></html>
    """
    for dest in destinataires:
        msg = nouveau_message(dest, "Demande d'annulation : " + " ".join(str(event_title or "").split())[:80])
        msg.attach(MIMEText(html_body, "html"))
        envoyer(msg, "alerte_annulation_admin")


def _bangui(dt):
    """event_date est stocké en UTC naïf ; Bangui = UTC+1 toute l'année."""
    if not dt:
        return "date à préciser"
    from datetime import timedelta
    return (dt + timedelta(hours=1)).strftime("%d/%m/%Y à %Hh%M")


def envoyer_mail_report(email_dest, nom, event_title, old_date, new_date, old_loc, new_loc, motif, acheteur=True):
    """Report / changement de lieu décidé par GoEvent (POST /admin/events/{id}/reschedule).
    Acheteur : billet valable pour la nouvelle date, remboursement possible sous 7 jours
    (politique de remboursement § 2.2). Organisateur : simple confirmation."""
    lignes = []
    if new_date != old_date:
        lignes.append(f"Date : <s>{_esc(_bangui(old_date))}</s> → <strong>{_esc(_bangui(new_date))}</strong> (heure de Bangui)")
    if new_loc != old_loc:
        lignes.append(f"Lieu : <s>{_esc(old_loc)}</s> → <strong>{_esc(new_loc)}</strong>")
    if acheteur:
        suite = ("Votre billet reste <strong>valable</strong> : vous n'avez rien à faire. Si vous ne pouvez pas venir, "
                 "vous pouvez demander le remboursement intégral <strong>dans les 7 jours</strong> en écrivant à "
                 f"{_esc(settings.MAIL_CONTACT)} avec votre numéro de billet.")
    else:
        suite = "Le report est enregistré sur GoEvent et les acheteurs ont été prévenus."
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:500px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#1a1c1c; font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">L'événement <strong>{_esc(event_title)}</strong> change :</p>
        <div style="background:#fff7ed; border-left:4px solid #c2410c; padding:12px 15px; margin:16px 0;">
          <p style="color:#1a1c1c; font-size:14px; margin:0; line-height:1.7;">{"<br>".join(lignes)}</p>
          <p style="color:#4b5563; font-size:13px; margin:8px 0 0 0;">Motif : {_esc(motif)}</p>
        </div>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">{suite}</p>
      </div>
    </body></html>
    """
    msg = nouveau_message(email_dest, "Changement : " + " ".join(str(event_title or "").split())[:100])
    msg.attach(MIMEText(html_body, "html"))
    envoyer(msg, "report")


def envoyer_refus_annulation(email_dest, nom, event_title, motif):
    """Demande d'annulation refusée par l'équipe (lot H1) : l'événement reste en vente."""
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:500px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#1a1c1c; font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Votre demande d'annulation de
          <strong>{_esc(event_title)}</strong> n'a pas été acceptée. L'événement reste en vente.</p>
        <div style="background:#fff7ed; border-left:4px solid #c2410c; padding:12px 15px; margin:16px 0;">
          <p style="color:#1a1c1c; font-size:14px; margin:0;">Motif : {_esc(motif)}</p>
        </div>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Vous pouvez faire une nouvelle demande
          depuis votre tableau de bord, ou nous écrire à {_esc(settings.MAIL_CONTACT)}.</p>
      </div>
    </body></html>
    """
    msg = nouveau_message(email_dest, "Demande d'annulation refusée : " + " ".join(str(event_title or "").split())[:90])
    msg.attach(MIMEText(html_body, "html"))
    envoyer(msg, "refus_annulation")


def _masque_email(adresse):
    """jean.dupont@gmail.com → j•••••••••t@gmail.com (alertes envoyées à l'ancienne adresse)."""
    local, _, dom = str(adresse or "").partition("@")
    if not dom:
        return "•••"
    return (local[0] + "•" * max(1, len(local) - 2) + (local[-1] if len(local) > 1 else "")) + "@" + dom


def envoyer_code_verification(email_dest, nom, code):
    """Lot V : code à 6 chiffres pour confirmer une nouvelle adresse (30 min)."""
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px; text-align: center;">
      <div style="background:#ffffff; max-width:420px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#888; font-size:10px; text-transform:uppercase; letter-spacing:2px;">Confirmation de votre adresse</p>
        <p style="color:#1a1c1c; font-size:15px; margin-top:25px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">Saisissez ce code sur GoEvent pour confirmer
          que cette adresse est bien la vôtre :</p>
        <div style="background:#f0fdf4; border:1px solid #bbf7d0; padding:18px; margin:22px auto; border-radius:12px;">
          <p style="color:#00502c; font-size:32px; letter-spacing:8px; margin:0; font-family:monospace; font-weight:bold;">{_esc(code)}</p>
        </div>
        <p style="color:#888; font-size:11px; line-height:1.5;">Code valable <b>30 minutes</b>. Une fois confirmée, cette
          adresse recevra vos billets, vos codes « PIN oublié » et les alertes de sécurité.<br>
          Si vous n'avez rien demandé, ignorez cet e-mail : l'adresse ne sera pas ajoutée.</p>
      </div>
    </body></html>
    """
    msg = nouveau_message(email_dest, "Votre code de confirmation GoEvent : " + str(code))
    msg.attach(MIMEText(html_body, "html"))
    envoyer(msg, "verification")


def envoyer_alerte_changement_email(ancienne, nom, nouvelle, confirme=False):
    """Lot V : prévient l'ANCIENNE adresse confirmée qu'une autre adresse est demandée (ou vient de la
    remplacer). Si ce n'est pas le titulaire, sa session est compromise : changer le PIN."""
    quoi = ("a remplacé votre adresse sur votre compte GoEvent" if confirme
            else "a été demandée pour remplacer votre adresse sur votre compte GoEvent")
    html_body = f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:500px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#1a1c1c; font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563; font-size:14px; line-height:1.6;">L'adresse <strong>{_esc(_masque_email(nouvelle))}</strong> {quoi}.</p>
        <div style="background:#fef2f2; border-left:4px solid #b91c1c; padding:12px 15px; margin:20px 0;">
          <p style="color:#1a1c1c; font-size:14px; margin:0;"><strong>Ce n'est pas vous ?</strong> Changez immédiatement votre
          code PIN (Paramètres → Sécurité, puis « Déconnecter les autres appareils ») et écrivez-nous à
          {_esc(settings.MAIL_CONTACT)}.</p>
        </div>
      </div>
    </body></html>
    """
    msg = nouveau_message(ancienne, "Sécurité : changement d'adresse e-mail demandé" if not confirme
                          else "Sécurité : votre adresse e-mail a été remplacée")
    msg.attach(MIMEText(html_body, "html"))
    envoyer(msg, "alerte_email")


# ── NOTIFICATIONS ORGANISATEUR ET ÉQUIPE (lot J) ────────────────
_SITE = "https://goevent.africa"


def _fcfa(n):
    return f"{int(round(float(n or 0))):,}".replace(",", " ") + " FCFA"


def _cadre(titre, corps, bouton=None):
    lien = (f'<p style="text-align:center;margin:24px 0 0 0;"><a href="{_esc(bouton[1])}" style="display:inline-block;'
            f'background:#00502c;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:12px;'
            f'font-weight:bold;font-size:14px;">{_esc(bouton[0])}</a></p>') if bouton else ""
    return f"""
    <html><body style="font-family: Arial, sans-serif; background-color: #f4f4f4; padding: 20px;">
      <div style="background:#ffffff; max-width:520px; margin:0 auto; padding:30px; border-radius:20px; border:1px solid #e2e2e2;">
        <h2 style="color:#00502c; margin:0 0 5px 0;">GoEvent</h2>
        <p style="color:#888; font-size:10px; text-transform:uppercase; letter-spacing:2px; margin:0 0 20px 0;">{_esc(titre)}</p>
        {corps}{lien}
        <p style="color:#aaa; font-size:11px; margin-top:24px;">Une question ? Répondez à cet e-mail ou écrivez à {_esc(settings.MAIL_CONTACT)}.</p>
      </div>
    </body></html>"""


def _envoyer_html(dest, sujet, html, kind):
    msg = nouveau_message(dest, sujet)
    msg.attach(MIMEText(html, "html"))
    envoyer(msg, kind)


def envoyer_versement_effectue(dest, nom, event_title, montant, numero, avance=False):
    quoi = "Votre avance sur recettes" if avance else "Votre paiement"
    n = str(numero or "")
    masque = ("•" * max(0, len(n) - 4) + n[-4:]) if n else "votre numéro Orange Money"
    corps = f"""
        <p style="color:#1a1c1c;font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">{quoi} pour <strong>{_esc(event_title)}</strong> a été envoyé.</p>
        <div style="background:#f0fdf4;border-left:4px solid #00502c;padding:12px 15px;margin:18px 0;">
          <p style="color:#00502c;font-size:20px;font-weight:bold;margin:0;">{_fcfa(montant)}</p>
          <p style="color:#4b5563;font-size:13px;margin:6px 0 0 0;">Vers {_esc(masque)} (Orange Money)</p>
        </div>
        {"<p style='color:#4b5563;font-size:13px;line-height:1.6;'>Ce montant sera déduit de votre paiement après l'événement.</p>" if avance else ""}
        <p style="color:#4b5563;font-size:13px;line-height:1.6;">Vous ne le voyez pas d'ici quelques heures ? Répondez à cet e-mail.</p>"""
    _envoyer_html(dest, ("Avance versée : " if avance else "Paiement envoyé : ") + _fcfa(montant),
                  _cadre("Versement", corps, ("Voir mes finances", _SITE + "/organisation_dashboard.html")), "versement")


def envoyer_retrait_refuse(dest, nom, event_title, montant, motif, avance=False):
    corps = f"""
        <p style="color:#1a1c1c;font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">Votre demande {"d'avance" if avance else "de paiement"} de
          <strong>{_fcfa(montant)}</strong> pour <strong>{_esc(event_title)}</strong> n'a pas été acceptée. Aucun argent n'a été envoyé.</p>
        <div style="background:#fff7ed;border-left:4px solid #c2410c;padding:12px 15px;margin:18px 0;">
          <p style="color:#1a1c1c;font-size:14px;margin:0;">Motif : {_esc(motif)}</p>
        </div>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">Le montant reste disponible : vous pouvez refaire une demande
          depuis votre tableau de bord une fois le point réglé.</p>"""
    _envoyer_html(dest, ("Avance refusée : " if avance else "Demande de paiement refusée : ")
                  + " ".join(str(event_title or "").split())[:80],
                  _cadre("Paiement", corps, ("Mon tableau de bord", _SITE + "/organisation_dashboard.html")), "retrait_refuse")


def envoyer_annulation_acceptee(dest, nom, event_title, billets_rembourses):
    corps = f"""
        <p style="color:#1a1c1c;font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">Votre demande d'annulation de <strong>{_esc(event_title)}</strong>
          a été acceptée. L'événement est retiré du site et les acheteurs ont été prévenus par e-mail.</p>
        <div style="background:#f9fafb;padding:12px 15px;border-radius:10px;margin:18px 0;">
          <p style="color:#1a1c1c;font-size:14px;margin:0;">Billets payés à rembourser : <strong>{int(billets_rembourses)}</strong></p>
          <p style="color:#4b5563;font-size:13px;margin:6px 0 0 0;">GoEvent rembourse les acheteurs (prix du billet, frais de service exclus,
          selon la politique de remboursement). Aucun paiement de cet événement ne vous sera versé.</p>
        </div>"""
    _envoyer_html(dest, "Annulation acceptée : " + " ".join(str(event_title or "").split())[:90],
                  _cadre("Annulation", corps), "annulation_acceptee")


def envoyer_resume_ventes(dest, nom, jour, lignes):
    """lignes : [{title, payes, gratuits, brut, part, restantes}] — ventes de la veille (heure de Bangui)."""
    rows = "".join(
        f"""<tr><td style="padding:8px 0;border-bottom:1px solid #eee;color:#1a1c1c;font-size:13px;"><strong>{_esc(l["title"])}</strong>
              <br><span style="color:#6b7280;font-size:12px;">{int(l["payes"])} payé(s){(" · " + str(int(l["gratuits"])) + " gratuit(s)") if l["gratuits"] else ""}
              {(" · " + str(int(l["restantes"])) + " place(s) restante(s)") if l["restantes"] is not None else ""}</span></td>
            <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;font-size:13px;color:#00502c;font-weight:bold;white-space:nowrap;">{_fcfa(l["part"])}</td></tr>"""
        for l in lignes)
    total = sum(float(l["part"] or 0) for l in lignes)
    nb = sum(int(l["payes"]) + int(l["gratuits"]) for l in lignes)
    corps = f"""
        <p style="color:#1a1c1c;font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">Vos ventes du <strong>{_esc(jour)}</strong> : {nb} billet(s),
          <strong>{_fcfa(total)}</strong> pour vous (après commission).</p>
        <table style="width:100%;border-collapse:collapse;margin:14px 0;">{rows}</table>
        <p style="color:#6b7280;font-size:12px;line-height:1.5;">Paiement possible 48 h après chaque événement, depuis votre tableau de bord.
          Résumé envoyé seulement les jours avec des ventes.</p>"""
    _envoyer_html(dest, f"Vos ventes du {jour} : {_fcfa(total)}",
                  _cadre("Résumé des ventes", corps, ("Voir le détail", _SITE + "/organisation_dashboard.html")), "resume_ventes")


def envoyer_rappel_veille(dest, nom, event_title, event_date, vendus, agents, event_id):
    corps = f"""
        <p style="color:#1a1c1c;font-size:15px;">Bonjour {_esc(nom or "")},</p>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;"><strong>{_esc(event_title)}</strong> a lieu le
          <strong>{_esc(_bangui(event_date))}</strong> (heure de Bangui). {int(vendus)} billet(s) vendu(s).</p>
        <div style="background:#f0fdf4;border-left:4px solid #00502c;padding:12px 15px;margin:18px 0;">
          <p style="color:#1a1c1c;font-size:14px;margin:0 0 6px 0;font-weight:bold;">Avant l'ouverture des portes</p>
          <p style="color:#4b5563;font-size:13px;margin:0;line-height:1.7;">
            1. Ouvrez le scanner <strong>avec du réseau</strong> sur chaque téléphone : la liste des billets s'y télécharge et le
               contrôle marche ensuite sans connexion.<br>
            2. Agents : {int(agents)} affecté(s) à cet événement{" — ajoutez-en dans l'onglet Équipe si besoin" if not agents else ""}.<br>
            3. Gardez les téléphones chargés ; ne vous déconnectez pas tant que des entrées restent à synchroniser.</p>
        </div>"""
    _envoyer_html(dest, "Demain : " + " ".join(str(event_title or "").split())[:90],
                  _cadre("Jour J", corps, ("Ouvrir le scanner", f"{_SITE}/scanner.html?event={int(event_id)}")), "rappel_veille")


def envoyer_alerte_retrait_admin(destinataires, nom_orga, event_title, montant, avance, event_date):
    quand = _bangui(event_date)
    corps = f"""
        <p style="color:#1a1c1c;font-size:15px;">{"Avance sur recettes" if avance else "Demande de paiement"} à valider</p>
        <div style="background:#fef2f2;border-left:4px solid #b91c1c;padding:12px 15px;margin:18px 0;">
          <p style="color:#1a1c1c;font-size:14px;margin:0;"><strong>{_fcfa(montant)}</strong> · {_esc(nom_orga)}</p>
          <p style="color:#4b5563;font-size:13px;margin:6px 0 0 0;">{_esc(event_title)} — {_esc(quand)}</p>
        </div>
        {"<p style='color:#b91c1c;font-size:13px;'>Avance : à traiter avant le début de l'événement.</p>" if avance else ""}
        <p style="color:#4b5563;font-size:14px;">Back-office → Finances → retraits en attente.</p>"""
    for dest in destinataires:
        _envoyer_html(dest, ("Avance à valider : " if avance else "Retrait à valider : ") + _fcfa(montant),
                      _cadre("Équipe", corps), "alerte_retrait_admin")
