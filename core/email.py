"""
core/email.py
Envoi d'emails transactionnels via SMTP Gmail :
- Billet + QR code après paiement
- Code de réinitialisation du PIN
"""
import io
import smtplib
from html import escape
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import qrcode
import qrcode.image.pure

from core.config import settings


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
            <p style="color: #888; font-size: 12px; text-transform: uppercase; letter-spacing: 2px;">Reçu de paiement</p>

            <h3 style="color: #1a1c1c; font-size: 20px; margin-top: 20px;">{title}</h3>
            <p style="color: #666; margin: 5px 0;">📍 {location}</p>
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


def construire_billet_email(email_client, ticket, event, amount, tickets=None):
    """Message MIME du billet (séparé de l'envoi pour être testable).
    Commande de N billets (lot 5.5) : QR du 1er billet + un lien par billet,
    à transmettre aux personnes concernées."""
    tickets = list(tickets or [ticket])
    n = len(tickets)
    msg = MIMEMultipart("related")
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_client
    msg["Subject"] = f"🎟️ Confirmation & Billet{'s' if n > 1 else ''} : {event.title}" + (f" ({n} billets)" if n > 1 else "")
    lien_magique = _lien_billet(ticket)
    label_prix = "🎟️ ENTRÉE GRATUITE" if amount <= 0 else f"💰 Montant : {amount} FCFA"
    if n > 1:
        label_prix += f" · {n} billets"
    id_court = ticket.qr_hash[:8].upper() if ticket.qr_hash else ""
    autres = ""
    if n > 1:
        lignes = "".join(
            f'<p style="margin:6px 0;"><a href="{_lien_billet(t)}" style="color:#00502c;font-weight:bold;">🎫 Billet {i} sur {n}</a></p>'
            for i, t in enumerate(tickets, 1))
        autres = ('<div style="background:#f0fdf4;border-radius:12px;padding:12px;margin-top:20px;text-align:left;">'
                  '<p style="color:#00502c;font-size:12px;font-weight:bold;margin:0 0 6px 0;">Vos billets — un lien par personne :</p>'
                  + lignes +
                  '<p style="color:#666;font-size:11px;margin:8px 0 0 0;">Chaque lien est un billet unique : envoyez-le à la personne concernée '
                  '(ou depuis « Mes billets » sur goevent.africa).</p></div>')
    html_body = _BILLET_HTML.format(title=_esc(event.title), location=_esc(event.location),
                                    label_prix=label_prix, id_court=id_court, lien_magique=lien_magique,
                                    autres_billets=autres)
    msg.attach(MIMEText(html_body, "html"))
    img = MIMEImage(qr_png(ticket.qr_hash), "png")
    img.add_header("Content-ID", "<qr-billet>")
    img.add_header("Content-Disposition", "inline", filename="billet-qr.png")
    msg.attach(img)
    return msg


def _esc(s):
    return escape(str(s or ""))


def envoyer_billet_email(email_client, nom_client, ticket, event, amount, tickets=None):
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return

    msg = construire_billet_email(email_client, ticket, event, amount, tickets=tickets)

    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
        print(f"📧 Email envoyé avec succès à {email_client}")
    except Exception as e:
        print(f"❌ Erreur lors de l'envoi de l'email : {e}")


def envoyer_mail_code(email_client, code_secret):
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing")
        return

    msg = MIMEMultipart()
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_client
    msg["Subject"] = "🔒 Votre code de sécurité GoEvent"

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

    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
        print(f"🔒 Code de sécurité envoyé à {email_client}")
    except Exception as e:
        print(f"❌ Erreur envoi code de sécurité : {e}")

def envoyer_mail_annulation(email_client, nom_client, event_title, amount, is_refund):
    """
    Email de notification d'annulation.
    is_refund=True  → annonce du remboursement (délai de la politique de remboursement § 2.1)
    is_refund=False → rien n'avait été payé (billet gratuit, ancienne réservation cash)
    """
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return

    msg = MIMEMultipart()
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_client
    msg["Subject"] = "❌ Événement annulé : " + " ".join(str(event_title or "").split())[:120]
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
                Pour toute question, contactez notre support à <a href="mailto:support@goevent.africa" style="color: #00502c;">support@goevent.africa</a>.
            </p>

            <p style="color: #aaa; font-size: 11px; margin-top: 20px;">
                — L'équipe GoEvent
            </p>
        </div>
    </body>
    </html>
    """

    msg.attach(MIMEText(html_body, "html"))

    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
        print(f"📧 Email annulation envoyé à {email_client}")
    except Exception as e:
        print(f"❌ Erreur envoi email annulation : {e}")


def envoyer_mail_desactivation(email_orga, nom_orga, event_title, motif):
    """Prévient l'organisateur qu'un événement a été retiré du site par l'équipe (lot 5)."""
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return
    msg = MIMEMultipart()
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_orga
    msg["Subject"] = f"Événement retiré du site : {event_title}"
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
    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
    except Exception as e:
        print(f"❌ Erreur e-mail désactivation : {e}")


def envoyer_alerte_numero_retrait(email_orga, nom_orga, ancien, nouveau, montant):
    """Alerte au titulaire du compte : le numéro Orange Money de réception des retraits a changé
    (si ce n'est pas lui, son compte est compromis et la cagnotte serait détournée)."""
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return
    def masque(n):
        n = str(n or "")
        return ("•" * max(0, len(n) - 4) + n[-4:]) if n else "aucun"
    montant_txt = f"{int(montant):,}".replace(",", " ")
    msg = MIMEMultipart()
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_orga
    msg["Subject"] = "Sécurité : numéro de réception de vos retraits modifié"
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
    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
    except Exception as e:
        print(f"❌ Erreur e-mail alerte numéro de retrait : {e}")

def envoyer_alerte_annulation_admin(destinataires, nom_orga, event_title, event_id, event_date, billets_payes):
    """Alerte l'équipe : un organisateur demande l'annulation d'un événement (à traiter dans
    Back-office → Annulations). Avant : un print() dans les logs, personne n'était prévenu."""
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return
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
        msg = MIMEMultipart()
        msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
        msg["To"] = dest
        msg["Subject"] = "Demande d'annulation : " + " ".join(str(event_title or "").split())[:80]
        msg.attach(MIMEText(html_body, "html"))
        try:
            server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
            server.starttls()
            server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
            server.send_message(msg)
            server.quit()
        except Exception as e:
            print(f"❌ Erreur e-mail alerte annulation : {e}")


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
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return
    lignes = []
    if new_date != old_date:
        lignes.append(f"Date : <s>{_esc(_bangui(old_date))}</s> → <strong>{_esc(_bangui(new_date))}</strong> (heure de Bangui)")
    if new_loc != old_loc:
        lignes.append(f"Lieu : <s>{_esc(old_loc)}</s> → <strong>{_esc(new_loc)}</strong>")
    if acheteur:
        suite = ("Votre billet reste <strong>valable</strong> : vous n'avez rien à faire. Si vous ne pouvez pas venir, "
                 "vous pouvez demander le remboursement intégral <strong>dans les 7 jours</strong> en écrivant à "
                 "goevent.africa@gmail.com avec votre numéro de billet.")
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
    msg = MIMEMultipart()
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_dest
    msg["Subject"] = "Changement : " + " ".join(str(event_title or "").split())[:100]
    msg.attach(MIMEText(html_body, "html"))
    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
    except Exception as e:
        print(f"❌ Erreur e-mail report : {e}")


def envoyer_refus_annulation(email_dest, nom, event_title, motif):
    """Demande d'annulation refusée par l'équipe (lot H1) : l'événement reste en vente."""
    if not settings.SENDER_EMAIL or not settings.SENDER_PASSWORD:
        print("⚠️ Email credentials missing, skipping email")
        return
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
          depuis votre tableau de bord, ou nous écrire à goevent.africa@gmail.com.</p>
      </div>
    </body></html>
    """
    msg = MIMEMultipart()
    msg["From"] = f"GoEvent <{settings.SENDER_EMAIL}>"
    msg["To"] = email_dest
    msg["Subject"] = "Demande d'annulation refusée : " + " ".join(str(event_title or "").split())[:90]
    msg.attach(MIMEText(html_body, "html"))
    try:
        server = smtplib.SMTP("smtp.gmail.com", 587, timeout=10)
        server.starttls()
        server.login(settings.SENDER_EMAIL, settings.SENDER_PASSWORD)
        server.send_message(msg)
        server.quit()
    except Exception as e:
        print(f"❌ Erreur e-mail refus annulation : {e}")
