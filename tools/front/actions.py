"""Contrôle des actions déclaratives data-on-* (CSP script-src 'self', sans 'unsafe-inline').

  python tools/front/actions.py check

Pour chaque page du site (web/**/*.html) et les scripts locaux qu'elle charge :
  1. aucun script en ligne dans le HTML (sauf blocs de données JSON / JSON-LD) ;
  2. aucun gestionnaire en ligne (onclick="…", onerror="…") ni URL javascript:, dans le HTML
     comme dans les gabarits HTML écrits en chaînes JS ;
  3. chaque valeur data-on-* du HTML suit la grammaire de _btParseActions (bt-api.js) ;
  4. chaque action appelée (HTML et gabarits JS) est enregistrée : btActions / btActionsLazy /
     BT_SAFE_ACTIONS de bt-api.js, ou window.BT_ACTIONS_LAZY des scripts de la page ;
     data-on-error / data-on-load : actions automatiques seulement (BT_SAFE_ACTIONS,
     BT_AUTO_ACTIONS_LAZY) ;
  5. page de l'App Shell (web/sw.js) : ses scripts web/js/ y figurent avec le même ?v=.
Règles : docs/05 (Actions déclaratives).
"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"

# Toutes les pages du site (lot 7 terminé) : une page ajoutée est contrôlée d'office.
PAGES = sorted(p.relative_to(WEB).with_suffix("").as_posix() for p in WEB.rglob("*.html")
               if not {"vendor", "node_modules"} & set(p.parts))
# Toujours chargés avec les pages (gabarits partagés)
SHARED = ["bt-api.js", "cms.js", "pwa.js", "auth-guard.js"]

# ── Grammaire (miroir de _btParseActions) ──
ID = re.compile(r"[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*")
NUM = re.compile(r"-?\d+(?:\.\d+)?")
LIT = {"true", "false", "null", "this", "event", "this.value", "this.checked"}


def parse(src):
    """Noms des actions appelées ; ValueError si la valeur sort de la grammaire."""
    i, n, out = 0, len(src), []

    def ws():
        nonlocal i
        while i < n and src[i].isspace():
            i += 1

    def ident():
        nonlocal i
        m = ID.match(src, i)
        if not m:
            raise ValueError("nom attendu (position %d)" % i)
        i = m.end()
        return m.group(0)

    def arg():
        nonlocal i
        ws()
        if i < n and src[i] in "'\"":
            q = src[i]
            i += 1
            while i < n and src[i] != q:
                i += 2 if src[i] == "\\" else 1
            if i >= n:
                raise ValueError("chaîne non fermée")
            i += 1
            return
        m = NUM.match(src, i)
        if m:
            i = m.end()
            return
        idn = ident()
        if idn not in LIT:
            raise ValueError("argument non littéral « %s »" % idn)

    while True:
        ws()
        if i >= n:
            break
        name = ident()
        ws()
        if name == "return":
            if ident() != "false":
                raise ValueError("seul « return false » est permis")
        else:
            if i >= n or src[i] != "(":
                raise ValueError("« ( » attendue après %s" % name)
            i += 1
            ws()
            if i < n and src[i] != ")":
                while True:
                    arg()
                    ws()
                    if i < n and src[i] == ",":
                        i += 1
                        continue
                    break
            ws()
            if i >= n or src[i] != ")":
                raise ValueError("« ) » attendue")
            i += 1
            out.append(name)
        ws()
        if i < n and src[i] == ";":
            i += 1
        elif i < n:
            raise ValueError("« ; » attendu (position %d)" % i)
    return out


# ── Enregistrements ──
def _object_keys(txt, start):
    """Clés de premier niveau de l'objet littéral qui commence à txt[start] == '{'."""
    key = re.compile(r"([A-Za-z_$][\w$]*)\s*:")
    depth, i, keys, q, expect = 0, start, [], None, False
    while i < len(txt):
        c = txt[i]
        if q:
            if c == "\\":
                i += 2
                continue
            if c == q:
                q = None
            i += 1
            continue
        if c == "\\":  # échappement dans une regex littérale (/^\/\//) : ne pas y voir un commentaire
            i += 2
            continue
        if txt.startswith("//", i):
            i = txt.find("\n", i)
            i = len(txt) if i < 0 else i
            continue
        if txt.startswith("/*", i):
            i = txt.find("*/", i) + 2
            continue
        if c.isspace():
            i += 1
            continue
        if depth == 1 and expect:
            m = key.match(txt, i)
            if m:
                keys.append(m.group(1))
                i = m.end()
                expect = False
                continue
        expect = False
        if c in "'\"`":
            q = c
        elif c in "{([":
            depth += 1
            expect = depth == 1
        elif c in "})]":
            depth -= 1
            if depth == 0:
                return keys
        elif c == "," and depth == 1:
            expect = True
        i += 1
    raise ValueError("objet non fermé")


REG = [
    (re.compile(r"\bbtActions(?:Lazy)?\(\s*(?:Object\.assign\(\s*)?\{"), "call"),
    (re.compile(r"\bvar BT_SAFE_ACTIONS\s*=\s*\{"), "safe"),
    (re.compile(r"window\.BT_ACTIONS_LAZY\s*=\s*Object\.assign\(\s*window\.BT_ACTIONS_LAZY\s*\|\|\s*\{\}\s*,\s*\{"), "page"),
    (re.compile(r"window\.BT_AUTO_ACTIONS_LAZY\s*=\s*Object\.assign\(\s*window\.BT_AUTO_ACTIONS_LAZY\s*\|\|\s*\{\}\s*,\s*\{"), "auto"),
]


def registered(js_texts):
    normal, auto = set(), set()
    for txt in js_texts:
        for rx, kind in REG:
            for m in rx.finditer(txt):
                if kind == "call" and txt[m.start():m.start() + 40].startswith("btActions(map"):
                    continue
                keys = _object_keys(txt, m.end() - 1)
                if kind == "safe":
                    normal.update(keys)
                    auto.update(keys)
                elif kind == "auto":
                    auto.update(keys)
                else:
                    normal.update(keys)
    return normal, auto


# ── Repérage ──
INLINE_SCRIPT = re.compile(r"<script\b(?![^>]*\bsrc\s*=)([^>]*)>", re.I)
DATA_TYPES = re.compile(r"type\s*=\s*[\"']application/(?:ld\+)?json[\"']", re.I)
HTML_HANDLER = re.compile(r"<[a-zA-Z][^>]*?\son[a-z]+\s*=", re.S)
JS_HANDLER = re.compile(r"""(?<![.\w$])on[a-z]{3,}\s*=\s*\\?["']""")
JS_SET_HANDLER = re.compile(r"""setAttribute\(\s*["']on[a-z]+["']""")
JS_URL = re.compile(r"javascript:", re.I)
HTML_DATA_ON = re.compile(r"""\sdata-on-([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')""")
JS_DATA_ON = re.compile(r"""data-on-([a-z]+)=(\\?")(.*?)\2""")
SCRIPT_SRC = re.compile(r"<script\b[^>]*\bsrc\s*=\s*[\"']([^\"']+)[\"']", re.I)
AUTO_EVENTS = {"error", "load"}


def local_scripts(page_html, page_dir=WEB):
    out = []
    for src in SCRIPT_SRC.findall(page_html):
        if re.match(r"^(?:[a-z]+:)?//", src, re.I):
            continue
        path = src.split("?")[0]
        p = ((WEB / path.lstrip("/")) if path.startswith("/") else (page_dir / path)).resolve()
        if p.is_file() and WEB in p.parents:
            out.append(p)
    return out


def in_comment(txt, pos):
    """Approximation : la ligne porte un commentaire // avant pos."""
    prefix = txt[txt.rfind("\n", 0, pos) + 1:pos]
    return re.search(r"(?:^|\s)//(?:\s|$)", prefix) is not None


def names_in_js_value(val):
    # Gabarits : concaténations ' + x + ' et interpolations ${…} → valeur neutre
    val = re.sub(r"\$\{[^}]*\}", "0", val)
    val = re.sub(r"""(['"])\s*\+[^+]*\+\s*\1""", "0", val)
    return [m.group(1) for m in re.finditer(r"(?:^|;)\s*([A-Za-z_$][\w$.]*)\s*\(", val) if m.group(1) != "return"]


def check():
    errors = []
    rel = lambda p: p.relative_to(ROOT).as_posix()
    shared_paths = {WEB / f for f in SHARED}
    # Un gabarit d'un script partagé peut ne servir que sur une page (FAQ de cms.js → centre_aide) :
    # ses actions sont contrôlées contre l'union des enregistrements de toutes les pages.
    all_js = set(shared_paths)
    for page in PAGES:
        hp = WEB / (page + ".html")
        all_js.update(local_scripts(hp.read_text(encoding="utf-8"), hp.parent))
    union_normal, union_auto = registered(p.read_text(encoding="utf-8") for p in all_js)
    for page in PAGES:
        hp = WEB / (page + ".html")
        h = hp.read_text(encoding="utf-8")
        # Seulement ce que la page charge : une page sans bt-api.js n'a pas d'interpréteur data-on-*
        scripts = local_scripts(h, hp.parent)
        texts = {p: p.read_text(encoding="utf-8") for p in scripts}
        has_interp = (WEB / "bt-api.js") in scripts
        normal, auto = registered(texts.values())

        for m in INLINE_SCRIPT.finditer(h):
            if not DATA_TYPES.search(m.group(1)):
                errors.append("%s : script en ligne (ligne %d)" % (rel(hp), h[:m.start()].count("\n") + 1))
        for m in HTML_HANDLER.finditer(h):
            errors.append("%s : gestionnaire en ligne on*= (ligne %d)" % (rel(hp), h[:m.start()].count("\n") + 1))
        if JS_URL.search(h):
            errors.append("%s : URL javascript:" % rel(hp))

        def need(name, ev, where, shared=False):
            if not has_interp and not shared:
                errors.append("%s : data-on-%s sans bt-api.js (aucun interpréteur sur cette page)" % (where, ev))
                return
            n_reg, a_reg = (union_normal, union_auto) if shared else (normal, auto)
            if ev in AUTO_EVENTS:
                if name not in a_reg:
                    errors.append("%s : data-on-%s « %s » n'est pas une action automatique" % (where, ev, name))
            elif name.split(".")[0] not in n_reg:
                errors.append("%s : action non enregistrée « %s »" % (where, name))

        for m in HTML_DATA_ON.finditer(h):
            ev, val = m.group(1), html.unescape(m.group(2) if m.group(2) is not None else m.group(3))
            line = h[:m.start()].count("\n") + 1
            try:
                for name in parse(val):
                    need(name, ev, "%s:%d" % (rel(hp), line))
            except ValueError as e:
                errors.append("%s:%d : data-on-%s invalide (%s) : %s" % (rel(hp), line, ev, e, val))

        for p, txt in texts.items():
            for rx, what in ((JS_HANDLER, "gestionnaire en ligne dans un gabarit"), (JS_SET_HANDLER, "setAttribute(\"on…\")"),
                             (JS_URL, "URL javascript:")):
                for m in rx.finditer(txt):
                    if not in_comment(txt, m.start()):
                        errors.append("%s:%d : %s" % (rel(p), txt[:m.start()].count("\n") + 1, what))
            for m in re.finditer(r"""setAttribute\(\s*["']data-on-([a-z]+)["']\s*,\s*["']([^"']*)["']""", txt):
                for name in names_in_js_value(m.group(2)):
                    need(name, m.group(1), "%s:%d" % (rel(p), txt[:m.start()].count("\n") + 1), p in shared_paths)
            for m in JS_DATA_ON.finditer(txt):
                line = txt[:m.start()].count("\n") + 1
                for name in names_in_js_value(m.group(3)):
                    need(name, m.group(1), "%s:%d" % (rel(p), line), p in shared_paths)
    # Service worker : une page de l'App Shell s'ouvre hors ligne ; ses scripts extraits doivent y être aussi
    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    shell = set(re.findall(r'^\s*"(/[^"]*)"', sw[sw.index("const APP_SHELL"):sw.index("];", sw.index("const APP_SHELL"))], re.M))
    for page in PAGES:
        if "/%s.html" % page not in shell:
            continue
        for src in SCRIPT_SRC.findall((WEB / (page + ".html")).read_text(encoding="utf-8")):
            if src.startswith("/js/") and src not in shell:
                errors.append("web/sw.js : APP_SHELL sans %s (script de /%s.html, page en cache hors ligne)" % (src, page))
    return sorted(set(errors))


def main():
    if len(sys.argv) != 2 or sys.argv[1] != "check":
        print(__doc__)
        return 2
    errors = check()
    for e in errors:
        print(e)
    if errors:
        print("\n%d problème(s). Règles : docs/05 (Actions déclaratives)." % len(errors))
        return 1
    print("Actions data-on-* : %d page(s) conformes." % len(PAGES))
    return 0


if __name__ == "__main__":
    sys.exit(main())
