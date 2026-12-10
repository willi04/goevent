"""Lot E — point d'envoi unique : transport réglable, journal, relance des échecs, codes jamais relancés."""
from datetime import datetime, timedelta
from unittest import mock

import pytest

import main  # noqa: F401 — tables (create_all au chargement de l'app)
from core import mailer
from core.config import settings
from core.database import SessionLocal
from models.email_outbox import EmailOutbox


@pytest.fixture
def smtp_configure(monkeypatch):
    monkeypatch.setattr(settings, "SENDER_EMAIL", "envoi@exemple.test")
    monkeypatch.setattr(settings, "SENDER_PASSWORD", "x")
    monkeypatch.setattr(settings, "MAIL_FROM", "billets@goevent.africa")
    monkeypatch.setattr(settings, "MAIL_REPLY_TO", "contact@goevent.africa")
    yield


def lignes(recipient):
    db = SessionLocal()
    try:
        return db.query(EmailOutbox).filter_by(recipient=recipient).order_by(EmailOutbox.id).all()
    finally:
        db.close()


def dest():
    import uuid
    return "t-%s@exemple.test" % uuid.uuid4().hex[:10]


def test_non_configure_rien_n_est_envoye():
    with mock.patch.object(mailer, "_transmettre") as tr:
        assert mailer.envoyer(mailer.nouveau_message(dest(), "x"), "code") is False
    assert not tr.called


def test_en_tetes_et_journal(smtp_configure):
    d = dest()
    msg = mailer.nouveau_message(d, "Titre\r\nBcc: pirate@exemple.test  sur deux lignes")
    assert msg["From"] == "GoEvent <billets@goevent.africa>" and msg["Reply-To"] == "contact@goevent.africa"
    assert "\n" not in msg["Subject"] and msg["Message-ID"].endswith("@goevent.africa>")
    assert msg["Bcc"] is None
    with pytest.raises(ValueError):
        mailer.nouveau_message("a@b.c\nBcc: x@y.z", "x")
    with mock.patch.object(mailer, "_transmettre") as tr:
        assert mailer.envoyer(msg, "billet") is True
    assert tr.call_count == 1
    (o,) = lignes(d)
    assert o.status == "sent" and o.kind == "billet" and o.raw is None and o.sent_at


def test_transport_reglable(smtp_configure, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.exemple.test")
    monkeypatch.setattr(settings, "SMTP_PORT", 465)
    monkeypatch.setattr(settings, "SMTP_SECURITY", "ssl")
    monkeypatch.setattr(settings, "SMTP_USER", "emailapikey")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", "cle")
    with mock.patch("smtplib.SMTP_SSL") as ssl, mock.patch("smtplib.SMTP") as plain:
        mailer._transmettre(mailer.nouveau_message(dest(), "x"))
    ssl.assert_called_once_with("smtp.exemple.test", 465, timeout=15)
    ssl.return_value.login.assert_called_once_with("emailapikey", "cle")
    assert not plain.called


def test_echec_relance_puis_envoye(smtp_configure):
    d = dest()
    with mock.patch.object(mailer, "_transmettre", side_effect=OSError("quota")):
        assert mailer.envoyer(mailer.nouveau_message(d, "Billet"), "billet") is False
    (o,) = lignes(d)
    assert o.status == "failed" and o.raw and "quota" in o.last_error
    # Pas encore l'heure : rien
    with mock.patch.object(mailer, "_transmettre") as tr:
        mailer.relancer_envois()
    assert not any(c.args and c.args[0]["To"] == d for c in tr.call_args_list)
    db = SessionLocal(); db.query(EmailOutbox).filter_by(id=o.id).update({"next_try_at": datetime.utcnow() - timedelta(minutes=1)}); db.commit(); db.close()
    envoyes = []
    with mock.patch.object(mailer, "_transmettre", side_effect=lambda m: envoyes.append(m["To"])):
        mailer.relancer_envois(limite=500)
    assert d in envoyes
    (o,) = lignes(d)
    assert o.status == "sent" and o.raw is None and o.attempts == 2


def test_abandon_apres_tentatives_et_code_jamais_relance(smtp_configure):
    d = dest()
    with mock.patch.object(mailer, "_transmettre", side_effect=OSError("panne")):
        mailer.envoyer(mailer.nouveau_message(d, "Code"), "code")
    (o,) = lignes(d)
    assert o.status == "abandoned" and o.raw is None

    d2 = dest()
    with mock.patch.object(mailer, "_transmettre", side_effect=OSError("panne")):
        mailer.envoyer(mailer.nouveau_message(d2, "Billet"), "billet")
    db = SessionLocal()
    db.query(EmailOutbox).filter_by(recipient=d2).update({"attempts": mailer.MAX_TENTATIVES - 1,
                                                          "next_try_at": datetime.utcnow() - timedelta(minutes=1)})
    db.commit(); db.close()
    # Seul échec du lot : les autres lignes échues sont repoussées par le même passage
    with mock.patch.object(mailer, "_transmettre", side_effect=OSError("panne")):
        for _ in range(5):
            mailer.relancer_envois(limite=500)
            if lignes(d2)[0].status != "failed":
                break
    (o2,) = lignes(d2)
    assert o2.status == "abandoned" and o2.raw is None


def test_billet_passe_par_le_point_unique(smtp_configure):
    from types import SimpleNamespace
    from core.email import envoyer_billet_email
    d = dest()
    t = SimpleNamespace(qr_hash="0123456789abcdef")
    ev = SimpleNamespace(title="Concert\nTest", location="Bangui")
    with mock.patch.object(mailer, "_transmettre") as tr:
        envoyer_billet_email(d, "Fan", t, ev, 10700)
    msg = tr.call_args.args[0]
    assert msg["To"] == d and "Concert Test" in msg["Subject"] and msg["From"].endswith("<billets@goevent.africa>")
    assert lignes(d)[0].kind == "billet"


def test_purge_du_journal(smtp_configure):
    d = dest()
    db = SessionLocal()
    db.add(EmailOutbox(kind="billet", recipient=d, status="sent", attempts=1,
                       created_at=datetime.utcnow() - timedelta(days=settings.EMAIL_JOURNAL_JOURS + 1)))
    db.commit()
    assert mailer.purger_journal(db) >= 1
    db.close()
    assert not lignes(d)
