"""
scripts/sync_legal_fallback.py
Aligne le HTML de repli des pages légales (web/cgu.html, web/confidentialite.html,
web/remboursements.html) sur la version publiée par le CMS.

En production, ces pages affichent la version du CMS (site_page_revisions, GET /pages/{slug}) ;
le HTML du dépôt ne s'affiche que si l'API ne répond pas. Sans alignement, ce repli montrait des
textes périmés (paiement en espèces, pas de § 6 bis…).

Usage (après chaque publication d'une page légale) :
    python scripts/sync_legal_fallback.py            # API de production
    python scripts/sync_legal_fallback.py --api URL  # autre environnement
puis relire `git diff web/` et committer. Lecture seule côté API (route publique).
"""
import argparse
import json
import re
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

PAGES = ("cgu", "confidentialite", "remboursements")
MOIS = ("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre",
        "octobre", "novembre", "décembre")
RACINE = Path(__file__).resolve().parent.parent


def corps_existant(html: str, slug: str) -> tuple[int, int]:
    """Bornes du contenu du <div … data-cms-page="slug"> (divs imbriqués compris)."""
    m = re.search(r'<div[^>]*data-cms-page="%s"[^>]*>' % re.escape(slug), html)
    if not m:
        raise SystemExit("%s : balise data-cms-page introuvable" % slug)
    debut, i, prof = m.end(), m.end(), 1
    balise = re.compile(r"<(/?)div\b[^>]*>", re.I)
    while prof:
        t = balise.search(html, i)
        if not t:
            raise SystemExit("%s : <div> non refermé" % slug)
        prof += -1 if t.group(1) else 1
        i = t.end()
        fin = t.start()
    return debut, fin


def date_fr(iso: str) -> str:
    d = datetime.fromisoformat(iso.replace("Z", ""))
    return "%d %s %d" % (d.day, MOIS[d.month - 1], d.year)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="https://api.goevent.africa")
    args = ap.parse_args()
    for slug in PAGES:
        with urllib.request.urlopen("%s/pages/%s" % (args.api.rstrip("/"), slug), timeout=20) as r:
            page = json.load(r)
        chemin = RACINE / "web" / ("%s.html" % slug)
        with open(chemin, encoding="utf-8", newline="") as f:
            html = f.read()
        nl = "\r\n" if "\r\n" in html else "\n"
        debut, fin = corps_existant(html, slug)
        corps = page["body_html"].replace("\r\n", "\n").replace("\n", nl)
        html = html[:debut] + nl + "        " + corps.strip() + nl + "      " + html[fin:]
        html = re.sub(r"(<p[^>]*data-cms-page-date[^>]*>\s*)Dernière mise à jour : [^<]*",
                      lambda m: m.group(1) + "Dernière mise à jour : " + date_fr(page["updated_at"]) + nl + "        ",
                      html, count=1)
        with open(chemin, "w", encoding="utf-8", newline="") as f:
            f.write(html)
        print("%-16s version %s du %s → %s" % (slug, page.get("version"), date_fr(page["updated_at"]), chemin.name))


if __name__ == "__main__":
    sys.exit(main())
