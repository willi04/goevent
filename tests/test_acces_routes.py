"""Matrice d'accès route × rôle.

1. Instantané : chaque route de l'API et sa garde (public, optionnel, connecte, admin, equipe:<fonctions>)
   sont figés dans tests/acces_routes.txt. Toute route ajoutée, retirée ou dont la garde change fait
   échouer la CI tant que le fichier n'est pas régénéré : le changement d'accès devient visible dans
   le diff et passe en revue.
       Régénérer : UPDATE_ACCES=1 python -m pytest tests/test_acces_routes.py
2. Contrôle réel : chaque route gardée est appelée sans jeton, puis avec un compte qui ne doit PAS y
   accéder (fan sur le back-office et sur les routes organisateur, staff hors de sa fonction sur les
   routes admin ou d'une autre fonction). Seuls 401 et 403 sont acceptés.
"""
import os
import re
from pathlib import Path

import pytest
from fastapi.routing import APIRoute

import main
from core import permissions, security
from helpers import client, mkuser, login, bearer

SNAPSHOT = Path(__file__).with_name("acces_routes.txt")
REFUS = (401, 403)

# Routes /admin volontairement hors des gardes de rôle, avec leur protection réelle.
ADMIN_HORS_GARDE = {
    ("GET", "/admin/staff/me/permissions"),   # tout compte connecté : ses propres droits
    ("POST", "/admin/reconcile"),              # cron : secret X-Reconcile-Secret
}
FONCTIONS = permissions.STAFF_FUNCTIONS_VALIDES


def _calls(dep, acc):
    for sub in dep.dependencies:
        acc.append(sub.call)
        _calls(sub, acc)
    return acc


def garde(route):
    calls = _calls(route.dependant, [])
    if permissions.get_current_admin in calls:
        return "admin"
    for c in calls:
        if getattr(c, "__qualname__", "").startswith("require_staff_function"):
            fonctions = next(cell.cell_contents for cell in c.__closure__
                             if isinstance(cell.cell_contents, tuple))
            return "equipe:" + ",".join(sorted(fonctions))
    if permissions.get_current_admin_or_staff in calls:
        return "equipe"
    if permissions.get_current_organizer in calls:
        return "organisateur"
    if security.get_current_user in calls:
        return "connecte"
    if security.get_optional_user in calls:
        return "optionnel"
    return "public"


def routes():
    out = []
    for r in main.app.routes:
        if isinstance(r, APIRoute):
            for m in sorted(r.methods - {"HEAD", "OPTIONS"}):
                out.append((m, r.path, garde(r), r))
    return sorted(out, key=lambda x: (x[1], x[0]))


def url(path):
    """Paramètres de chemin remplis par une valeur neutre (la garde répond avant toute validation)."""
    return re.sub(r"\{[^}]+\}", "1", path)


def appel(c, method, path, headers=None):
    kw = {"headers": headers or {}}
    if method in ("POST", "PUT", "PATCH"):
        kw["json"] = {}
    return c.request(method, url(path), **kw)


def test_instantane_des_gardes():
    lignes = ["%-7s %-60s %s" % (m, p, g) for m, p, g, _ in routes()]
    texte = "\n".join(lignes) + "\n"
    if os.environ.get("UPDATE_ACCES") == "1":
        SNAPSHOT.write_text(texte, encoding="utf-8")
        pytest.skip("tests/acces_routes.txt régénéré : relire le diff avant de commiter")
    attendu = SNAPSHOT.read_text(encoding="utf-8").splitlines()
    ajout = sorted(set(lignes) - set(attendu))
    retrait = sorted(set(attendu) - set(lignes))
    assert not ajout and not retrait, (
        "Accès aux routes modifié. Vérifier puis régénérer : UPDATE_ACCES=1 python -m pytest "
        "tests/test_acces_routes.py\n+ " + "\n+ ".join(ajout) + "\n- " + "\n- ".join(retrait))


def test_back_office_toujours_garde_par_role():
    """docs/05-CONVENTIONS.md « Vérifications d'accès » : une route /admin porte une dépendance de
    rôle de core/permissions.py (jamais get_current_user + test du rôle dans le corps)."""
    fautes = [(m, p, g) for m, p, g, _ in routes()
              if p.startswith("/admin") and not (g == "admin" or g.startswith("equipe"))
              and (m, p) not in ADMIN_HORS_GARDE]
    assert not fautes, fautes


def test_routes_gardees_refusees_sans_jeton():
    c = client()
    fautes = []
    for m, p, g, _ in routes():
        if g in ("public", "optionnel") and not (p.startswith("/admin") and (m, p) in ADMIN_HORS_GARDE):
            continue
        if (m, p) == ("GET", "/admin/staff/me/permissions"):
            g = "connecte"
        r = appel(c, m, p)
        if r.status_code not in REFUS:
            fautes.append((m, p, g, r.status_code))
    assert not fautes, fautes


def test_back_office_refuse_au_fan():
    c = client()
    fan = bearer(login(c, mkuser("fan")).json()["access_token"])
    fautes = []
    for m, p, g, _ in routes():
        if not p.startswith("/admin") or (m, p) in ADMIN_HORS_GARDE:
            continue
        r = appel(c, m, p, fan)
        if r.status_code not in REFUS:
            fautes.append((m, p, g, r.status_code))
    assert not fautes, fautes


def test_routes_organisateur_refusees_au_fan_et_a_l_agent():
    """Garde get_current_organizer (lot B, 08/12/2026) : avant, tests de rôle inline divergents."""
    c = client()
    jetons = [bearer(login(c, mkuser(r)).json()["access_token"]) for r in ("fan", "agent")]
    fautes = []
    for m, p, g, _ in routes():
        if g != "organisateur":
            continue
        for h in jetons:
            r = appel(c, m, p, h)
            if r.status_code not in REFUS:
                fautes.append((m, p, r.status_code))
    assert not fautes, fautes


def test_staff_limite_a_sa_fonction():
    c = client()
    jetons = {}
    for fn in FONCTIONS:
        d = login(c, mkuser("staff", staff_function=fn)).json()
        jetons[fn] = bearer(d["access_token"])
    fautes = []
    for m, p, g, _ in routes():
        if g == "admin":
            interdits = FONCTIONS
        elif g.startswith("equipe:"):
            autorises = g.split(":", 1)[1].split(",")
            interdits = [fn for fn in FONCTIONS if fn not in autorises]
        else:
            continue
        for fn in interdits:
            r = appel(c, m, p, jetons[fn])
            if r.status_code not in REFUS:
                fautes.append((m, p, g, fn, r.status_code))
    assert not fautes, fautes
