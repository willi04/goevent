"""Police d'icônes Material Symbols réduite aux icônes utilisées par le site.

  python tools/front/icons.py check   # CI : toute icône du code est dans icons.txt et dans la police
  python tools/front/icons.py build   # régénère web/fonts/material-symbols/material-symbols-outlined.woff2
                                      # (pré-requis : cd tools/front && npm ci ; pip install fonttools brotli)

Repérage dans web/ : contenu des balises class="material-symbols-outlined …">nom<, _btIcon("nom"…),
icon: "nom". Une icône choisie dynamiquement (variable) ne se repère pas : l'ajouter à la main dans
icons.txt. Source : paquet npm material-symbols (version figée dans package.json) ; axes conservés :
FILL 0→1, wght 100→700 ; GRAD 0 et opsz 24 figés (mêmes valeurs que la police Google d'avant).
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
LIST = Path(__file__).with_name("icons.txt")
FONT = WEB / "fonts" / "material-symbols" / "material-symbols-outlined.woff2"
SOURCE = Path(__file__).with_name("node_modules") / "material-symbols" / "material-symbols-outlined.woff2"

PATTERNS = [
    re.compile(r"material-symbols-outlined[^>]*>\s*([a-z0-9_]+)\s*<"),
    re.compile(r"_btIcon\(\s*[\"']([a-z0-9_]+)[\"']"),
    re.compile(r"\bicon\s*:\s*[\"']([a-z0-9_]+)[\"']"),
]


def wanted():
    return {l.strip() for l in LIST.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")}


def used_in_code():
    found = {}
    files = [p for p in WEB.rglob("*") if p.suffix in (".html", ".js") and "vendor" not in p.parts]
    for p in files:
        txt = p.read_text(encoding="utf-8", errors="replace")
        for rx in PATTERNS:
            for name in rx.findall(txt):
                found.setdefault(name, p.relative_to(ROOT).as_posix())
    return found


def ligatures(font):
    """{nom d'icône: glyphe} lus dans la table GSUB (ligatures)."""
    rev = {g: chr(c) for c, g in font.getBestCmap().items()}
    out = {}
    for lk in font["GSUB"].table.LookupList.Lookup:
        for st in lk.SubTable:
            st = getattr(st, "ExtSubTable", st)
            for first, lst in (getattr(st, "ligatures", None) or {}).items():
                for lg in lst:
                    try:
                        out["".join(rev[g] for g in [first] + list(lg.Component))] = lg.LigGlyph
                    except KeyError:
                        pass
    return out


def check():
    from fontTools.ttLib import TTFont
    names = wanted()
    missing_list = {n: f for n, f in used_in_code().items() if n not in names}
    in_font = set(ligatures(TTFont(FONT)))
    missing_font = sorted(names - in_font)
    for n, f in sorted(missing_list.items()):
        print("Icône « %s » (%s) absente de tools/front/icons.txt" % (n, f))
    for n in missing_font:
        print("Icône « %s » de icons.txt absente de la police : python tools/front/icons.py build" % n)
    if missing_list or missing_font:
        sys.exit(1)
    print("Icônes : %d dans la police, toutes celles du code présentes." % len(names))


def build():
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer
    from fontTools import subset
    font = TTFont(SOURCE)
    ligs = ligatures(font)
    names = wanted()
    unknown = sorted(n for n in names if n not in ligs)
    if unknown:
        sys.exit("Inconnues dans Material Symbols : " + ", ".join(unknown))
    cmap = font.getBestCmap()
    letters = {cmap[ord(c)] for c in "abcdefghijklmnopqrstuvwxyz0123456789_" if ord(c) in cmap}
    keep = sorted(letters | {ligs[n] for n in names})
    opts = subset.Options()
    opts.layout_closure = False          # sinon toutes les ligatures (donc toutes les icônes) reviennent
    opts.layout_features = ["*"]
    opts.flavor = "woff2"
    opts.notdef_outline = True
    opts.name_IDs = ["*"]
    sub = subset.Subsetter(opts)
    sub.populate(glyphs=keep)
    sub.subset(font)
    # Axes figés APRÈS le sous-ensemble (moins de glyphes à traiter)
    font = instancer.instantiateVariableFont(font, {"GRAD": 0, "opsz": 24})
    FONT.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(FONT)
    print("%s : %d icônes, %d Ko" % (FONT.relative_to(ROOT), len(names), FONT.stat().st_size // 1024))


if __name__ == "__main__":
    {"check": check, "build": build}.get(sys.argv[1] if len(sys.argv) > 1 else "", lambda: sys.exit(__doc__))()
