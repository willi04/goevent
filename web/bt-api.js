// ============================================================
//  GoEvent — bt-api.js v4
//  Design fidèle Stitch · Material Symbols · Pas d'émojis
// ============================================================

const BT_API ="https://api.goevent.africa";
// ──────────────────────────────────────────────────────────────
// SENTRY FRONTEND — Tracking erreurs JS côté browser
// ⚠️ Remplace la DSN ci-dessous par ta vraie DSN frontend Sentry
// ──────────────────────────────────────────────────────────────
const SENTRY_DSN_FRONTEND = "https://9ee6e572b3037059eeb78b655a5cb0f7@o4511610783793152.ingest.de.sentry.io/4511610811449424";
const SENTRY_ENV_FE = /^(www\.)?goevent\.africa$/.test(window.location.hostname) ? "production" : "development";

(function loadSentryFE() {
  if (!SENTRY_DSN_FRONTEND || SENTRY_DSN_FRONTEND.includes("VOTRE_DSN")) {
    console.log("[Sentry FE] Désactivé (DSN non configurée)");
    return;
  }
  // Script hébergé sur le site (tools/front, version figée) : plus de code tiers chargé depuis un CDN
  const script = document.createElement("script");
  script.src = "/vendor/sentry-browser-8.40.0.min.js";
  script.onload = function () {
    Sentry.init({
      dsn: SENTRY_DSN_FRONTEND,
      environment: SENTRY_ENV_FE,
      release: "goevent-fe@1.0.0",
      tracesSampleRate: 0.1,
      ignoreErrors: [
        "Failed to fetch",
        "NetworkError",
        "Load failed",
        "Erreur serveur",
        "Erreur de chargement",
      ],
      beforeSend(event) {
        try {
          const user = btAuth.getUser();
          if (user && user.id) {
            event.user = { id: String(user.id), username: "user_" + user.id };
            event.tags = event.tags || {};
            event.tags.user_role = user.role || "guest";
          }
        } catch (e) {}
        return event;
      },
    });
    console.log("[Sentry FE] Activé — env=" + SENTRY_ENV_FE);
  };
  document.head.appendChild(script);
})();

// ── Actions déclaratives (CSP sans 'unsafe-inline') ───────────
// Plus de onclick="…" : <button data-on-click="showTab('finance')">. Valeur = suite d'appels
// séparés par « ; », chacun vers une fonction ENREGISTRÉE (window.BT_ACTIONS), avec des arguments
// littéraux seulement : 'chaîne', "chaîne", nombre, true, false, null, this, event, this.value,
// this.checked ; « return false » annule l'action par défaut. Rien n'est évalué : une fonction
// non enregistrée est refusée (console.error), donc du HTML injecté ne peut appeler qu'une action
// déjà prévue, et seulement sur un clic de l'utilisateur.
// Événements automatiques (data-on-error, data-on-load) : seulement les actions de BT_AUTO_ACTIONS
// (repli d'image, ajustement d'affichage), jamais une action métier.
// Enregistrer : btActions({ showTab: showTab }) ; si la fonction est déclarée plus loin ou dans un
// script chargé après : btActionsLazy({ showTab: () => showTab }) (résolue au moment du clic).
// Les scripts de page, chargés avant OU après bt-api.js, utilisent la forme sans dépendance :
//   window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, { showTab: () => showTab });
//   (window.BT_AUTO_ACTIONS_LAZY pour les actions automatiques error/load.)
window.BT_ACTIONS = window.BT_ACTIONS || {};
window.BT_AUTO_ACTIONS = window.BT_AUTO_ACTIONS || {};
function btActions(map, auto) {
  Object.keys(map).forEach(function (k) { (auto ? window.BT_AUTO_ACTIONS : window.BT_ACTIONS)[k] = map[k]; });
}
function btActionsLazy(map, auto) {
  Object.keys(map).forEach(function (k) { (auto ? window.BT_AUTO_ACTIONS : window.BT_ACTIONS)[k] = { get: map[k] }; });
}
var _btActCache = {};
function _btParseActions(src) {
  if (_btActCache[src]) return _btActCache[src];
  var i = 0, n = src.length, out = [];
  function ws() { while (i < n && /\s/.test(src[i])) i++; }
  function fail(msg) { throw new Error("data-on : " + msg + " dans « " + src + " »"); }
  function ident() {
    var m = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/.exec(src.slice(i));
    if (!m) fail("nom attendu");
    i += m[0].length;
    return m[0];
  }
  function str(q) {
    var v = ""; i++;
    while (i < n && src[i] !== q) {
      if (src[i] === "\\") {
        var c = src[++i];
        if (c === "u") { v += String.fromCharCode(parseInt(src.substr(i + 1, 4), 16)); i += 5; continue; }
        v += ({ n: "\n", t: "\t", r: "\r" })[c] || c; i++; continue;
      }
      v += src[i++];
    }
    if (src[i] !== q) fail("chaîne non fermée");
    i++;
    return { v: v };
  }
  function arg() {
    ws();
    var c = src[i];
    if (c === "'" || c === '"') return str(c);
    var m = /^-?\d+(?:\.\d+)?/.exec(src.slice(i));
    if (m) { i += m[0].length; return { v: Number(m[0]) }; }
    var id = ident();
    var lit = { "true": { v: true }, "false": { v: false }, "null": { v: null }, "this": { t: "this" }, "event": { t: "event" },
                "this.value": { t: "value" }, "this.checked": { t: "checked" } }[id];
    if (!lit) fail("argument non littéral « " + id + " »");
    return lit;
  }
  while (true) {
    ws();
    if (i >= n) break;
    var name = ident();
    ws();
    if (name === "return") { var f = ident(); if (f !== "false") fail("seul « return false » est permis"); out.push({ ret: false }); }
    else {
      if (src[i] !== "(") fail("« ( » attendu après " + name);
      i++; ws();
      var args = [];
      if (src[i] !== ")") { while (true) { args.push(arg()); ws(); if (src[i] === ",") { i++; continue; } break; } }
      ws();
      if (src[i] !== ")") fail("« ) » attendue");
      i++;
      out.push({ fn: name, args: args });
    }
    ws();
    if (src[i] === ";") i++;
    else if (i < n) fail("« ; » attendu");
  }
  return (_btActCache[src] = out);
}
function _btResolveAction(name, auto) {
  var parts = name.split("."), reg = auto ? window.BT_AUTO_ACTIONS : window.BT_ACTIONS;
  if (window.BT_ACTIONS_LAZY) { btActionsLazy(window.BT_ACTIONS_LAZY); window.BT_ACTIONS_LAZY = null; }
  if (window.BT_AUTO_ACTIONS_LAZY) { btActionsLazy(window.BT_AUTO_ACTIONS_LAZY, true); window.BT_AUTO_ACTIONS_LAZY = null; }
  if (!Object.prototype.hasOwnProperty.call(reg, parts[0])) return null;
  var ctx = null, cur = reg[parts[0]];
  if (cur && typeof cur === "object" && typeof cur.get === "function") { try { cur = cur.get(); } catch (e) { return null; } }
  // btAuth.logout : propriétés propres seulement (ni prototype, ni constructor → Function)
  for (var k = 1; k < parts.length; k++) {
    if (cur == null || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, parts[k])) return null;
    ctx = cur; cur = cur[parts[k]];
  }
  return typeof cur === "function" ? { fn: cur, ctx: ctx } : null;
}
function _btRunActions(el, ev, type) {
  var src = el.getAttribute("data-on-" + type);
  if (src == null) return;
  var auto = type === "error" || type === "load";
  var steps;
  try { steps = _btParseActions(src); } catch (e) { console.error(e.message); return; }
  for (var s = 0; s < steps.length; s++) {
    var st = steps[s];
    if (st.ret === false) { ev.preventDefault(); continue; }
    var r = _btResolveAction(st.fn, auto);
    if (!r) { console.error("data-on-" + type + " : action non enregistrée « " + st.fn + " »"); return; }
    var args = st.args.map(function (a) {
      return a.t === "this" ? el : a.t === "event" ? ev : a.t === "value" ? el.value : a.t === "checked" ? el.checked : a.v;
    });
    var res = r.fn.apply(r.ctx, args);
    if (res === false) ev.preventDefault();
  }
}
(function () {
  ["click", "change", "input", "submit"].forEach(function (type) {
    document.addEventListener(type, function (ev) {
      // Comme les gestionnaires en ligne : du plus profond au plus haut, arrêt si stopPropagation
      var el = ev.target && ev.target.closest ? ev.target : ev.target && ev.target.parentElement;
      while (el && el !== document) {
        if (el.hasAttribute && el.hasAttribute("data-on-" + type)) {
          _btRunActions(el, ev, type);
          if (ev.cancelBubble) break;
        }
        el = el.parentElement;
      }
    });
  });
  // error / load ne remontent pas : capture sur le document
  ["error", "load"].forEach(function (type) {
    document.addEventListener(type, function (ev) {
      var el = ev.target;
      if (el && el.hasAttribute && el.hasAttribute("data-on-" + type)) _btRunActions(el, ev, type);
    }, true);
  });
  // Images déjà en échec avant le chargement de ce script
  function sweep() {
    document.querySelectorAll("img[data-on-error]").forEach(function (img) {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) _btRunActions(img, new Event("error"), "error");
    });
    document.querySelectorAll("img[data-on-load]").forEach(function (img) {
      if (img.complete && img.naturalWidth > 0) _btRunActions(img, new Event("load"), "load");
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sweep); else sweep();
})();

// Actions communes. go/stop/back/reload/removeParent/closeClosest : geste de l'utilisateur seulement ;
// img*/digitsOnly : sûres aussi en automatique.
var _btOmLogo = '<div class="w-14 h-14 bg-om-primary rounded-2xl flex items-center justify-center shadow-sm">' +
  '<span class="material-symbols-outlined text-white text-3xl" style="font-variation-settings: \'FILL\' 1">payments</span></div>';
var BT_SAFE_ACTIONS = {
  imgHide: function (img) { img.style.display = "none"; },
  imgSrc: function (img, url) { img.removeAttribute("data-on-error"); img.src = url; },
  imgOmLogo: function (img) { img.outerHTML = _btOmLogo; },
  digitsOnly: function (input) { input.value = input.value.replace(/[^0-9]/g, ""); },
};
btActions(BT_SAFE_ACTIONS, true);
btActions(Object.assign({
  // Chemin relatif au site seulement : ni schéma (« : » exclu) ni « // » (URL vers un autre hôte)
  go: function (url) { url = String(url); if (/^[a-z0-9_\-./?=&%#]*$/i.test(url) && !/^\/\//.test(url)) window.location.href = url; },
  stop: function (ev) { ev.stopPropagation(); },
  back: function () { history.back(); },
  reload: function () { window.location.reload(); },
  // Fermer un bloc (ligne ajoutée, fenêtre) : this.parentElement / this.closest(sélecteur)
  removeParent: function (el) { if (el && el.parentElement) el.parentElement.remove(); },
  closeClosest: function (el, sel) { var t = el && el.closest(String(sel)); if (t) t.remove(); },
}, BT_SAFE_ACTIONS));

// ── Auth ──────────────────────────────────────────────────────
// Deux modes pendant la transition (docs/02, flux 1) :
//  « cookie » : le jeton de renouvellement est un cookie HttpOnly posé par l'API (illisible
//    ici) ; jeton d'accès et profil vivent EN MÉMOIRE seulement : rien dans le stockage du
//    navigateur. Le cookie ge_auth (rôle, sans secret) indique qu'une session existe.
//  « legacy » : ancien mode localStorage (bt_token / bt_refresh_token / bt_user), converti
//    en cookie au premier chargement (btAuth.ready), quel que soit le rôle (lot 3).
var _btMem = { token: null, user: null };
var _btRefreshing = null, _btReady = null;
var _btLast = { nav: null, bottom: null };

function _btLs(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function _btLsDel() {
  try { ["bt_token", "bt_refresh_token", "bt_user"].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
}
function _btHint() {
  var m = document.cookie.match(/(?:^|;\s*)ge_auth=([^;]*)/);
  return m && m[1] ? decodeURIComponent(m[1]) : null;
}
function _btClearHint() {
  document.cookie = "ge_auth=; Max-Age=0; Path=/; Secure; SameSite=Lax";
  if (/(^|\.)goevent\.africa$/.test(location.hostname))
    document.cookie = "ge_auth=; Max-Age=0; Path=/; Domain=goevent.africa; Secure; SameSite=Lax";
}
// Une seule opération de renouvellement à la fois, y compris entre onglets (rotation du cookie).
function _btLocked(fn) {
  return (navigator.locks && navigator.locks.request) ? navigator.locks.request("goevent-auth", fn) : fn();
}
function _btOfflineError(status) {
  var e = new Error(status === 429 ? "Trop de requêtes en ce moment : réessayez dans quelques secondes."
    : status ? "Service momentanément indisponible : réessayez dans un instant."
    : "Hors ligne — vérifiez votre connexion");
  e.offline = true;
  return e;
}
function _btPostRefresh(body) {
  return fetch(BT_API + "/auth/refresh", { method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", "X-GoEvent-Auth": "cookie" }, body: JSON.stringify(body || {}) });
}

// Renouvellement par cookie. true = jeton en mémoire ; false = session finie ;
// exception .offline = réseau / 429 / 5xx (ne JAMAIS déconnecter : agent au contrôle, réseau faible).
function _btRefreshCookie() {
  if (_btRefreshing) return _btRefreshing;
  var stale = _btMem.token;
  _btRefreshing = _btLocked(function () {
    if (_btMem.token && _btMem.token !== stale) return true;   // un autre appel l'a déjà fait
    return _btPostRefresh({}).then(function (r) {
      if (r.ok) return r.json().then(function (d) {
        _btMem.token = d.access_token; if (d.user) _btMem.user = d.user; return true;
      });
      if (r.status === 401 || r.status === 403) { _btMem.token = null; _btMem.user = null; _btClearHint(); return false; }
      throw _btOfflineError(r.status);
    }, function () { throw _btOfflineError(0); });
  }).then(function (v) { _btRefreshing = null; return v; }, function (e) { _btRefreshing = null; throw e; });
  return _btRefreshing;
}

// Ancien mode → cookie : le jeton du localStorage est échangé contre le cookie HttpOnly,
// puis effacé. Aucun re-login. 429/5xx/réseau : on reste en ancien mode (nouvel essai plus tard).
function _btUpgrade() {
  return _btLocked(function () {
    var rt = _btLs("bt_refresh_token");
    if (!rt) return !!_btHint();                       // un autre onglet l'a déjà fait
    return _btPostRefresh({ refresh_token: rt }).then(function (r) {
      if (r.ok) return r.json().then(function (d) {
        _btMem.token = d.access_token; _btMem.user = d.user || null; _btLsDel(); return true;
      });
      if (r.status === 401 || r.status === 403) { _btLsDel(); return false; }
      return false;
    }, function () { return false; });
  });
}

function _btRerender() {
  var set = function (id, fn) {
    var el = document.getElementById(id);
    if (el && el.innerHTML.trim()) { try { el.innerHTML = fn(); } catch (e) {} }
  };
  if (_btLast.nav !== null) set("navbar", function () { return btNavbar(_btLast.nav); });
  if (typeof btMobileDrawerHeader === "function") set("mobile-drawer-header", btMobileDrawerHeader);
  if (typeof btMobileAuthSection === "function") set("mobile-drawer-auth-cta", btMobileAuthSection);
  if (_btLast.bottom !== null) set("bottom-nav-mobile", function () { return btMobileBottomNav(_btLast.bottom); });
}

const btAuth = {
  mode: function () { return _btLs("bt_refresh_token") ? "legacy" : (_btHint() ? "cookie" : null); },
  getToken: function () { return btAuth.mode() === "legacy" ? _btLs("bt_token") : _btMem.token; },
  getRefreshToken: function () { return _btLs("bt_refresh_token"); },
  // Mode cookie avant réhydratation : { role } seulement (indice ge_auth). Après btAuth.ready() :
  // profil complet. Les pages qui affichent le profil à l'ouverture attendent btAuth.ready().
  getUser: function () {
    if (btAuth.mode() === "legacy") { try { return JSON.parse(_btLs("bt_user") || "null"); } catch (e) { return null; } }
    if (_btMem.user) return _btMem.user;
    var r = _btHint();
    return r ? { role: r } : null;
  },
  isLogged: function () { return !!btAuth.mode(); },

  // Ancien mode (login.html / signup.html jusqu'au lot 3) si refreshToken est fourni ;
  // sinon mise à jour du profil (et du jeton d'accès) dans le mode courant.
  save: function (token, refreshToken, user) {
    if (refreshToken || btAuth.mode() === "legacy") {
      try {
        if (token) localStorage.setItem("bt_token", token);
        if (refreshToken) localStorage.setItem("bt_refresh_token", refreshToken);
        if (user) localStorage.setItem("bt_user", JSON.stringify(user));
      } catch (e) {}
      return;
    }
    if (token) _btMem.token = token;
    if (user) _btMem.user = user;
  },
  // Connexion en mode cookie (réponse de /auth/login avec X-GoEvent-Auth: cookie).
  setSession: function (token, user) {
    _btLsDel();
    _btMem.token = token; _btMem.user = user || null;
    _btReady = Promise.resolve(_btMem.user);
  },

  // Résout le profil une fois la session prête (réhydratation ou mise à niveau) ; null = pas de session.
  ready: function () {
    if (_btReady) return _btReady;
    var m = btAuth.mode(), p;
    if (m === "legacy") {
      p = _btUpgrade();
    } else if (m === "cookie") {
      p = _btMem.token ? Promise.resolve(true) : _btRefreshCookie().catch(function () { return true; });
    } else {
      p = Promise.resolve(false);
    }
    _btReady = p.then(function () { _btRerender(); return btAuth.getUser(); });
    return _btReady;
  },

  // Profil complet pour les écrans de compte (email, Orange Money, photo) : le profil de session
  // est minimal et rien n'est gardé en cache dans le navigateur. Échec réseau → profil de session.
  loadProfile: async function (withPicture) {
    var u = Object.assign({}, (await btAuth.ready()) || btAuth.getUser() || {});
    try {
      var me = await btApi.get("/auth/me");
      if (me) Object.assign(u, me);
      if (withPicture && me && me.has_picture) {
        var pic = await btApi.get("/auth/me/picture");
        if (pic && pic.profile_picture) u.profile_picture = pic.profile_picture;
      }
    } catch (e) {}
    btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), u);
    return u;
  },

  logout: function () {
    // Ferme la session côté serveur puis quitte la page : 2 s au plus (réseau faible ou
    // coupé : la déconnexion locale a lieu quand même). Requête CORS simple (pas d'en-tête)
    // + keepalive : elle part même si la page appelante navigue aussitôt.
    var rt = _btLs("bt_refresh_token"), cookie = !rt && !!_btHint();
    _btLsDel(); _btClearHint();
    // Listes hors ligne du scanner (empreintes, noms des porteurs) : effacées à la déconnexion,
    // y compris celles de l'organisateur qui a contrôlé ses entrées (lot I). Les files d'entrées
    // non synchronisées (queue / tqueue) restent : les effacer perdrait des entrées réelles.
    try { Object.keys(localStorage).filter(function (k) { return k.indexOf("goevent_offline_") === 0 &&
        k.indexOf("goevent_offline_queue:") !== 0 && k.indexOf("goevent_offline_tqueue:") !== 0; })
      .forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { /* stockage indisponible */ }
    _btMem.token = null; _btMem.user = null; _btReady = null;
    var leave = function () { window.location.href = "index.html"; };
    if (!rt && !cookie) return leave();
    var done = false, go = function () { if (!done) { done = true; leave(); } };
    setTimeout(go, 2000);
    fetch(BT_API + "/auth/logout", rt
      ? { method: "POST", keepalive: true, body: JSON.stringify({ refresh_token: rt }) }
      : { method: "POST", keepalive: true, credentials: "include" }).then(go, go);
  },
};

function btDashRoute(role) {
  if (role === "admin") return "admin.html";
  if (role === "staff") return "admin.html";     // ← staff partage le back-office admin
  if (role === "agent") return "scanner.html";
  if (role === "organizer") return "organisation_dashboard.html";
  return "user_dashboard.html";
}

// ── API fetch ─────────────────────────────────────────────────
function _btIsAuthPage() {
  var p = window.location.pathname;
  return p.includes("login.html") || p.includes("signup.html") || p.includes("admin-login.html");
}

// Requête authentifiée brute (Response) : jeton d'accès ajouté, renouvellement transparent sur
// 401, déconnexion si la session est finie. Pour les téléchargements (PDF, CSV, images) et les
// envois FormData. `opts.body` est envoyé tel quel.
async function btFetchRaw(path, opts) {
  opts = opts || {};
  var noRefresh = /^\/auth\/(login|register|refresh)/.test(path);
  if (btAuth.mode() && !noRefresh) { try { await btAuth.ready(); } catch (e) {} }
  var build = function () {
    var token = btAuth.getToken();
    var o = Object.assign({}, opts, {
      headers: Object.assign({}, token ? { Authorization: "Bearer " + token } : {}, opts.headers || {}),
    });
    if (path.indexOf("/auth/") === 0) o.credentials = "include";
    return o;
  };
  var res = await fetch(BT_API + path, build());
  if (res.status !== 401 || noRefresh) return res;

  // 🔒 401 : renouvellement invisible puis nouvel essai
  var mode = btAuth.mode(), ok = false;
  if (mode === "cookie") {
    ok = await _btRefreshCookie();                     // .offline → remonte, pas de déconnexion
  } else if (mode === "legacy") {
    var refreshRes;
    try {
      refreshRes = await fetch(BT_API + "/auth/refresh", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: btAuth.getRefreshToken() }) });
    } catch (netErr) {
      throw _btOfflineError(0);
    }
    if (refreshRes.ok) {
      var d = await refreshRes.json();
      btAuth.save(d.access_token, null, null);
      ok = true;
    } else if (refreshRes.status !== 401 && refreshRes.status !== 403) {
      throw _btOfflineError(refreshRes.status);
    }
  }
  if (ok) return fetch(BT_API + path, build());
  if (!_btIsAuthPage()) { btAuth.logout(); return null; }
  return res;
}

async function btFetch(path, opts) {
  opts = opts || {};
  var res = await btFetchRaw(path, Object.assign({}, opts, {
    headers: Object.assign({ "Content-Type": "application/json" }, opts.headers || {}),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }));
  if (!res) return;                                    // déconnexion en cours
  var data = await res.json().catch(function () {
    return {};
  });

  if (!res.ok) throw new Error(_btFormatApiError(data, res.status));
  return data;
}

// Normalise les erreurs FastAPI (string, array Pydantic 422, objet, ou rien)
function _btFormatApiError(data, status) {
  if (!data) return "Erreur " + status;
  var d = data.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) {
    // Format Pydantic v2 : [{loc:["body","event_date"], msg:"...", type:"..."}, ...]
    return d.map(function (e) {
      var loc = Array.isArray(e.loc) ? e.loc[e.loc.length - 1] : null;
      var label = _btFieldLabel(loc) || loc || "champ";
      return label + " : " + (e.msg || "invalide");
    }).join(" • ");
  }
  if (d && typeof d === "object") {
    return d.message || JSON.stringify(d);
  }
  return "Erreur " + status;
}

// Traduit les noms de champs techniques en libellés humains
function _btFieldLabel(field) {
  var map = {
    "title": "Titre",
    "description": "Description",
    "location": "Lieu",
    "category": "Catégorie",
    "event_date": "Date de l'événement",
    "price": "Prix",
    "total_seats": "Nombre de places",
    "cover_image_url": "Affiche",
    "ticket_tiers": "Catégories de billets",
    "phone_number": "Téléphone",
    "pin_code": "Code PIN",
    "email": "Email",
    "full_name": "Nom complet",
    "org_name": "Nom de l'organisation",
    "orange_money": "Numéro Orange Money",
    "amount": "Montant",
    "event_id": "Événement",
    "code": "Code",
    "discount_type": "Type de réduction",
    "discount_value": "Valeur de la réduction",
    "old_pin": "Ancien PIN",
    "new_pin": "Nouveau PIN",
    "refresh_token": "Session"
  };
  return map[field] || null;
}

var btApi = {
  get: function (p) {
    return btFetch(p);
  },
  post: function (p, b, o) {
    return btFetch(p, Object.assign({ method: "POST", body: b }, o || {}));
  },
  put: function (p, b) {
    return btFetch(p, { method: "PUT", body: b });
  },
  patch: function (p, b) {
    return btFetch(p, { method: "PATCH", body: b });
  },
  delete: function (p) {
    return btFetch(p, { method: "DELETE" });
  },
};

// ── Toast Stitch style ────────────────────────────────────────
function btToast(msg, type, duration ) {
  type = type || "success";
  duration = duration || 4000;
  document.querySelectorAll(".bt-toast").forEach(function (t) {
    t.remove();
  });
  var el = document.createElement("div");
  el.className = "bt-toast";
  var bg = type === "error" ? "#ba1a1a" 
         : type === "info"  ? "#3b82f6" 
         : "#00502c";
  el.style.cssText = [
    "position:fixed",
    "bottom:24px",
    "right:24px",
    "z-index:99999",
    "display:flex",
    "align-items:center",
    "gap:12px",
    "background:" + bg,
    "color:#fff",
    "padding:14px 20px",
    "border-radius:12px",
    "font-family:Manrope,sans-serif",
    "font-weight:600",
    "font-size:14px",
    "max-width:400px",
    "box-shadow:0 8px 32px rgba(0,0,0,.18)",
    "animation:btIn .3s cubic-bezier(.175,.885,.32,1.275)",
    "cursor:pointer",
  ].join(";");
 var icon = type === "error" ? "error" 
           : type === "info"  ? "info" 
           : "check_circle";
  // Message en texte : il contient souvent une donnée externe (paramètre d'URL, réponse d'API)
  el.innerHTML =
    '<span class="material-symbols-outlined" style="font-size:1.3rem;font-variation-settings:\'FILL\' 1">' +
    icon +
    "</span><span></span>";
  el.lastChild.textContent = msg == null ? "" : String(msg);
  el.onclick = function () {
    el.remove();
  };
  document.body.appendChild(el);
  setTimeout(function () {
    el.style.opacity = "0";
    el.style.transition = "opacity .3s";
  }, duration - 300);
  setTimeout(function () {
    el.remove();
  }, duration);
}

// ── Formatters ────────────────────────────────────────────────
function btPrice(p) {
  // Lot M1 : « 10 400 FCFA » (espace insécable ordinaire) partout. Avant : « 10.400 FCFA », et
  // « 1000.000 FCFA » au-delà d'un million.
  var n = Math.round(Number(p) || 0);
  if (n <= 0) return "Gratuit";
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") + "\u00a0FCFA";
}

// Avatar par défaut : initiales sur fond vert, en image locale (data:) — sans service tiers.
function btAvatarSvg(name) {
  var ini = (typeof btInitials === "function" ? btInitials(name) : String(name || "?").charAt(0)).replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?";
  var svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='#00502c'/>" +
    "<text x='32' y='41' font-family='Arial,sans-serif' font-size='24' font-weight='700' fill='#fff' text-anchor='middle'>" + ini + "</text></svg>";
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

function btDate(iso) {
  if (!iso) return "";
  var d = new Date(iso);
  var days = [
    "Dimanche",
    "Lundi",
    "Mardi",
    "Mercredi",
    "Jeudi",
    "Vendredi",
    "Samedi",
  ];
  var months = [
    "Janvier",
    "Février",
    "Mars",
    "Avril",
    "Mai",
    "Juin",
    "Juillet",
    "Août",
    "Septembre",
    "Octobre",
    "Novembre",
    "Décembre",
  ];
  return (
    days[d.getDay()] +
    " " +
    d.getDate() +
    " " +
    months[d.getMonth()] +
    " " +
    d.getFullYear() +
    " · " +
    String(d.getHours()).padStart(2, "0") +
    "h" +
    String(d.getMinutes()).padStart(2, "0")
  );
}

function btDateShort(iso) {
  if (!iso) return "";
  var d = new Date(iso);
  var months = [
    "Jan",
    "Fév",
    "Mar",
    "Avr",
    "Mai",
    "Jun",
    "Jul",
    "Aoû",
    "Sep",
    "Oct",
    "Nov",
    "Déc",
  ];
  return d.getDate() + " " + months[d.getMonth()] + " " + d.getFullYear();
}

function btInitials(name) {
  return (name || "U")
    .split(" ")
    .slice(0, 2)
    .map(function (s) {
      return s[0] || "";
    })
    .join("")
    .toUpperCase();
}

// ── CSS global ────────────────────────────────────────────────
(function () {
  var s = document.createElement("style");
  s.textContent = [
    ":root{--om-primary:#FF7900;--om-dark:#E66A00;--om-light:#FFF3E6;}",
    ".bg-om-primary{background-color:var(--om-primary)!important}",
    ".bg-om-light{background-color:var(--om-light)!important}",
    ".text-om-primary{color:var(--om-primary)!important}",
    ".text-om-dark{color:var(--om-dark)!important}",
    ".border-om-primary{border-color:var(--om-primary)!important}",
    ".ring-om-primary{--tw-ring-color:var(--om-primary)!important}",
    "@keyframes btIn{from{transform:translateY(16px) scale(.95);opacity:0}to{transform:none;opacity:1}}",
    ".bt-loading{opacity:.6!important;pointer-events:none!important;cursor:not-allowed!important}",
    // Modal overlay
    ".bt-overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;padding:16px;animation:btIn .2s ease}",
    ".bt-dialog{background:#fff;border-radius:1.5rem;padding:32px;width:100%;max-width:520px;max-height:90vh;overflow-y:auto;font-family:Manrope,sans-serif;box-shadow:0 24px 64px rgba(0,0,0,.15)}",
    '.bt-dialog h3{font-family:"Plus Jakarta Sans",sans-serif;font-weight:800;font-size:1.3rem;margin-bottom:18px;color:#1a1c1c}',
    // Form elements
    ".bt-field{margin-bottom:16px}",
    ".bt-label{display:block;font-size:.7rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6f7a70;margin-bottom:6px}",
    ".bt-input{width:100%;padding:14px 16px;border-radius:.75rem;border:1.5px solid #e2e2e2;font-size:.9rem;font-family:Manrope,sans-serif;outline:none;transition:border-color .2s,background .2s;background:#f3f3f3;box-sizing:border-box;color:#1a1c1c}",
    ".bt-input:focus{border-color:#00502c;background:#fff}",
    ".bt-input::placeholder{color:#6f7a70}",
    // Buttons
    ".bt-btn-primary{width:100%;padding:14px;border-radius:9999px;background:linear-gradient(to right,#00502c,#006b3c);color:#fff;font-weight:700;font-size:.95rem;border:none;cursor:pointer;font-family:Manrope,sans-serif;box-shadow:0 4px 14px rgba(0,80,44,.3);transition:transform .2s,opacity .2s;margin-top:4px}",
    ".bt-btn-primary:hover{opacity:.9;transform:scale(1.02)}",
    ".bt-btn-primary:active{transform:scale(.97)}",
    ".bt-btn-outline{width:100%;padding:14px;border-radius:9999px;background:#fff;color:#1a1c1c;font-weight:700;font-size:.95rem;border:1.5px solid #e2e2e2;cursor:pointer;font-family:Manrope,sans-serif;transition:all .2s;margin-top:4px}",
    ".bt-btn-outline:hover{border-color:#00502c;color:#00502c}",
    ".bt-g2{display:grid;grid-template-columns:1fr 1fr;gap:12px}",
    // Sidebar links
    ".sb-link{display:flex;align-items:center;gap:10px;padding:11px 14px;border-radius:.75rem;font-size:.9rem;font-weight:500;color:#3f4941;cursor:pointer;transition:all .15s;background:transparent;border:none;width:100%;text-align:left;font-family:Manrope,sans-serif;text-decoration:none;margin-bottom:2px}",
    ".sb-link:hover{background:#f3f3f3;color:#00502c}",
    ".sb-link.active{background:#9df6b9;color:#00210f;font-weight:700}",
    ".sb-link .material-symbols-outlined{font-size:1.2rem;flex-shrink:0}",
  ].join("");
  document.head.appendChild(s);
})();

// ── NAVIGATION PARTAGÉE (menu du haut + tiroir mobile) ────────
// Source unique des liens : même ordre et mêmes libellés partout.
// Nouvelle page dans le menu = une ligne ici (clé = celle passée par la page).
var BT_NAV_LINKS = [
  { key: "accueil",     label: "Accueil",     href: "index.html",       icon: "home" },
  { key: "evenements",  label: "Événements",  href: "event.html",       icon: "stadium" },
  { key: "invitations", label: "Invitations", href: "invitations.html", icon: "qr_code_2", hint: "Mariages, dots, galas" },
  { key: "partenaire",  label: "Partenaires", href: "partenaire.html",  icon: "handshake" },
  { key: "apropos",     label: "À propos",    href: "a_propos.html",    icon: "info" },
];
var BT_ROLE_LABELS = {
  fan: "Membre", organizer: "Organisateur", agent: "Agent de contrôle",
  staff: "Équipe GoEvent", admin: "Administrateur", partner: "Partenaire",
};
function _btUserName(user) {
  return String((user && (user.full_name || user.name)) || "").trim() || "Membre GoEvent";
}
// « Mireille Ndakala » → « Mireille N. »
function _btShortName(name) {
  var p = String(name || "").trim().split(/\s+/);
  return p.length < 2 ? p[0] || "" : p[0] + " " + p[p.length - 1].charAt(0).toUpperCase() + ".";
}
function _btIcon(name, size, color, filled) {
  return '<span class="material-symbols-outlined" aria-hidden="true" style="font-size:' + size + "px" +
    (color ? ";color:" + color : "") + (filled ? ";font-variation-settings:'FILL' 1" : "") + '">' + name + "</span>";
}

// ── NAVBAR (ordinateur) ───────────────────────────────────────
function btNavbar(activePage) {
  activePage = activePage || "";
  _btLast.nav = activePage;
  var user = btAuth.getUser();
  var isLogged = btAuth.isLogged();

  var navLinks = BT_NAV_LINKS.map(function (l) {
    var on = activePage === l.key;
    return '<a href="' + l.href + '"' + (on ? ' aria-current="page"' : "") +
      ' class="px-3 xl:px-4 py-2 rounded-full text-sm xl:text-[15px] whitespace-nowrap transition-colors ' +
      (on ? "bg-[#e3f4e9] text-primary font-extrabold" : "text-neutral-600 font-semibold hover:bg-neutral-100 hover:text-primary") +
      '">' + l.label + "</a>";
  }).join("");

  var right;
  if (isLogged) {
    var name = _btUserName(user);
    var role = BT_ROLE_LABELS[user && user.role] || "Membre";
    var org = user && user.role === "organizer" && user.org_name ? " · " + user.org_name : "";
    right =
      '<div class="relative" id="bt-account">' +
        '<button type="button" id="bt-account-btn" data-on-click="btToggleAccountMenu(event)" aria-haspopup="menu" aria-expanded="false" aria-controls="bt-account-menu" ' +
          'class="flex items-center gap-2.5 pl-1.5 pr-2 lg:pr-3 py-1.5 rounded-full border border-neutral-200 bg-white hover:border-emerald-700/40 transition-colors">' +
          '<span class="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center font-extrabold text-sm">' + _btEscapeHtml(btInitials(name)) + "</span>" +
          '<span class="hidden lg:inline font-bold text-sm text-neutral-900 max-w-[160px] truncate">' + _btEscapeHtml(_btShortName(name)) + "</span>" +
          _btIcon("expand_more", 20, "#5b6660") +
        "</button>" +
        '<div id="bt-account-menu" role="menu" aria-labelledby="bt-account-btn" class="hidden absolute right-0 top-full mt-2 w-72 bg-white border border-neutral-200 rounded-2xl shadow-xl shadow-emerald-950/10 p-2">' +
          '<div class="px-3 pt-3 pb-3.5 mb-1.5 border-b border-neutral-100">' +
            '<p class="font-extrabold text-[15px] text-neutral-900 truncate">' + _btEscapeHtml(name) + "</p>" +
            '<p class="text-[13px] text-neutral-500 mt-0.5 truncate">' + _btEscapeHtml(role + org) + "</p>" +
          "</div>" +
          '<a role="menuitem" href="' + btDashRoute(user && user.role) + '" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-neutral-900 hover:bg-neutral-100">' + _btIcon("space_dashboard", 20, "#00502c") + "Mon espace</a>" +
          '<button type="button" role="menuitem" data-on-click="btShowSecurity()" class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-neutral-900 hover:bg-neutral-100 text-left">' + _btIcon("verified_user", 20, "#00502c") + "Sécurité du compte</button>" +
          '<a role="menuitem" href="centre_aide.html" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-neutral-900 hover:bg-neutral-100">' + _btIcon("help", 20, "#00502c") + "Centre d'aide</a>" +
          '<div class="h-px bg-neutral-100 my-1.5 mx-1"></div>' +
          '<button type="button" role="menuitem" data-on-click="btAuth.logout()" class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-red-700 hover:bg-red-50 text-left">' + _btIcon("logout", 20) + "Déconnexion</button>" +
        "</div>" +
      "</div>";
  } else {
    right =
      '<div class="flex items-center gap-2">' +
        '<a href="login.html" class="hidden lg:inline-flex px-4 py-2.5 rounded-full text-sm font-bold text-primary hover:bg-neutral-100 transition-colors">Se connecter</a>' +
        '<a href="signup.html" class="px-5 py-2.5 rounded-full text-sm font-extrabold bg-primary text-white shadow-md shadow-primary/20 hover:bg-primary-container transition-colors whitespace-nowrap">' +
          '<span class="lg:hidden">S\'inscrire</span><span class="hidden lg:inline">Créer un compte</span></a>' +
      "</div>";
  }

  return (
    '<nav class="fixed top-0 w-full z-50 bg-white border-b border-neutral-200/80 h-20 px-5 lg:px-10 flex justify-between items-center gap-4 max-w-full">' +
      '<a href="index.html" class="flex items-center gap-2.5 shrink-0">' +
        '<img src="icons/event.png" alt="GoEvent" class="w-9 h-9 rounded-[10px]" />' +
        '<span class="hidden lg:inline text-[22px] font-extrabold tracking-tight text-primary font-headline">GoEvent</span>' +
      "</a>" +
      '<div class="hidden md:flex items-center gap-0.5 xl:gap-1 font-body">' + navLinks + "</div>" +
      right +
    "</nav>"
  );
}

// Menu du compte (navbar) : ouverture au clic, fermeture au clic extérieur et sur Échap
function btToggleAccountMenu(e) {
  if (e) e.stopPropagation();
  var menu = document.getElementById("bt-account-menu");
  var btn = document.getElementById("bt-account-btn");
  if (!menu || !btn) return;
  var open = menu.classList.toggle("hidden") === false;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) { var first = menu.querySelector("[role=menuitem]"); if (first) first.focus(); }
}
(function () {
  function close(refocus) {
    var menu = document.getElementById("bt-account-menu");
    if (!menu || menu.classList.contains("hidden")) return;
    menu.classList.add("hidden");
    var btn = document.getElementById("bt-account-btn");
    if (btn) { btn.setAttribute("aria-expanded", "false"); if (refocus) btn.focus(); }
  }
  document.addEventListener("click", function (e) {
    var box = document.getElementById("bt-account");
    if (box && !box.contains(e.target)) close(false);
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(true); });
})();

// Lien social du footer : masqué si la valeur CMS est vide (cms.js retire .hidden)
function _btFooterSocial(key, prefix, label) {
  return (
    '<a href="#" target="_blank" rel="noopener" class="hidden px-3 py-1.5 rounded-full bg-white text-primary text-xs font-bold ' +
    'border border-neutral-200 hover:border-primary transition-colors" data-cms-href="' + key + '" ' +
    (prefix ? 'data-cms-href-prefix="' + prefix + '" ' : "") + "data-cms-hide-empty>" + label + "</a>"
  );
}

// ── FOOTER — Design Stitch ────────────────────────────────────
function btFooter() {
  return (
    '<footer class="bg-neutral-100 mt-12">' +
    // LA CORRECTION EST ICI : lg:grid-cols-6 pour avoir la place pour tout le monde
    '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-8 px-8 md:px-16 py-16 max-w-7xl mx-auto">' +
    // Brand (Prend 2 colonnes sur tablette et grand écran)
    '<div class="sm:col-span-2 lg:col-span-2">' +
    '<a href="index.html" class="flex items-center gap-2 transition-opacity mb-4">' +
    '<img src="icons/event.png" alt="Logo" class="w-10 h-10 rounded-3xl shadow-sm" />' +
    '<span class="text-2xl font-bold tracking-tight bg-gradient-to-r from-emerald-900 to-emerald-700 bg-clip-text text-transparent font-headline">GoEvent</span>' +
    "</a>" +
    '<p class="text-neutral-500 text-sm leading-relaxed mb-6 font-body max-w-sm" data-cms="global.footer.tagline">Billetterie et invitations digitales, conçues à Bangui. Un pass, une entrée, zéro fraude.</p>' +
    // Réseaux sociaux / contact : liens pilotés par le back-office (Contenu du site → Éléments communs),
    // masqués tant qu'aucune valeur n'est renseignée (data-cms-hide-empty, cf. cms.js).
    '<div class="flex flex-wrap gap-2">' +
    _btFooterSocial("global.social.facebook", "", "Facebook") +
    _btFooterSocial("global.social.instagram", "", "Instagram") +
    _btFooterSocial("global.social.tiktok", "", "TikTok") +
    _btFooterSocial("global.social.linkedin", "", "LinkedIn") +
    _btFooterSocial("global.contact.whatsapp", "https://wa.me/", "WhatsApp") +
    _btFooterSocial("global.contact.email", "mailto:", "Email") +
    "</div>" +
    "</div>" +
    // Navigation
    "<div>" +
    '<h4 class="font-headline text-xs font-bold tracking-widest uppercase text-emerald-900 mb-6">Navigation</h4>' +
    '<ul class="space-y-3 text-sm text-neutral-500">' +
    '<li><a href="index.html" class="hover:text-primary transition-colors">Accueil</a></li>' +
    '<li><a href="event.html" class="hover:text-primary transition-colors">Événements</a></li>' +
    '<li><a href="invitations.html" class="hover:text-primary transition-colors">Invitations digitales</a></li>' +
    '<li><a href="a_propos.html" class="hover:text-primary transition-colors">À propos</a></li>' +
    "</ul>" +
    "</div>" +
    // Partenaires
    "<div>" +
    '<h4 class="font-headline text-xs font-bold tracking-widest uppercase text-emerald-900 mb-6">Partenaires</h4>' +
    '<ul class="space-y-3 text-sm text-neutral-500">' +
    '<li><a href="partenaire.html" class="hover:text-primary transition-colors">Devenir partenaire</a></li>' +
    '<li><a href="partenaire.html#avantages" class="hover:text-primary transition-colors">Nos avantages</a></li>' +
    '<li><a href="partenaire.html#contact" class="hover:text-primary transition-colors">Nous contacter</a></li>' +
    "</ul>" +
    "</div>" +
    // Assistance
    "<div>" +
    '<h4 class="font-headline text-xs font-bold tracking-widest uppercase text-emerald-900 mb-6">Assistance</h4>' +
    '<ul class="space-y-3 text-sm text-neutral-500">' +
    '<li><a href="feedback.html" class="hover:text-primary transition-colors">Feedback</a></li>' +
    '<li><a href="feedback.html#noter" class="hover:text-primary transition-colors">Noter l\'application</a></li>' +
    '<li><a href="centre_aide.html" class="hover:text-primary transition-colors">Centre d\'aide</a></li>' +
    '<li><a href="centre_aide.html" class="hover:text-primary transition-colors">Support WhatsApp</a></li>' +
    "</ul>" +
    "</div>" +
    // Légal + paiement
    "<div>" +
    '<h4 class="font-headline text-xs font-bold tracking-widest uppercase text-emerald-900 mb-6">Légal</h4>' +
    '<ul class="space-y-3 text-sm text-neutral-500 mb-6">' +
    '<li><a href="mentions.html" class="hover:text-primary transition-colors">Mentions légales</a></li>' +
    '<li><a href="cgu.html" class="hover:text-primary transition-colors">Conditions Générales</a></li>' +
    '<li><a href="confidentialite.html" class="hover:text-primary transition-colors">Confidentialité</a></li>' +
    '<li><a href="remboursements.html" class="hover:text-primary transition-colors">Remboursements</a></li>' +
    "</ul>" +
    '<div class="bg-neutral-200 p-4 rounded-xl">' +
    '<div class="flex items-center gap-2 text-emerald-900 mb-1">' +
    '<span class="material-symbols-outlined text-sm" style="font-variation-settings:\'FILL\' 1">payments</span>' +
    '<span class="text-xs font-black font-headline uppercase" data-cms="global.footer.payment_title">Orange Money</span>' +
    "</div>" +
    '<p class="text-[11px] text-neutral-500" data-cms="global.footer.payment_text">Payez en toute sécurité avec votre compte Orange Money local.</p>' +
    "</div>" +
    "</div>" +
    "</div>" + // Fin de la grille
    // Copyright
    '<div class="border-t border-neutral-200 py-8 px-8 md:px-16 text-center">' +
    '<p class="text-neutral-400 text-xs font-headline font-bold uppercase tracking-widest" data-cms="global.footer.copyright">© 2026 GoEvent SARLU · RCCM CA/BG/2026B2593 · Tous droits réservés.</p>' +
    "</div>" +
    "</footer>"
  );
}

// ── Carte événement (style Stitch exact) ──────────────────────
function btEventCard(e) {
  var pct = e.total_seats > 0 ? Math.round((1 - e.seats_available / e.total_seats) * 100) : 0;
  var sold = e.is_sold_out;
  
  // 1. On récupère la date de l'événement et celle d'aujourd'hui
  var d = e.event_date ? new Date(e.event_date) : null;
  var isPast = d ? (d < new Date()) : false; // VRAI si l'événement est déjà passé

  var months = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
  var dateStr = d ? d.getDate() + " " + months[d.getMonth()] + ", " + d.getFullYear() : "";
  
  // 2. On adapte les couleurs et les textes en fonction de la date
  var barColor = isPast ? "bg-gray-400" : (sold ? "bg-error" : pct > 70 ? "bg-amber-500" : "bg-primary");
  var barLabel = isPast ? "Événement terminé" : (sold ? "Guichet fermé" : pct > 70 ? "Derniers billets ! Vendus: " + pct + "%" : "Vendus: " + pct + "%");
  var seatsLabel = isPast ? "Passé" : (sold ? "Complet" : "Il reste " + e.seats_available + " places");
  var btnLabel = isPast ? "Terminé" : (sold ? "Complet" : "Acheter");
  var btnIcon = isPast ? "history" : (sold ? "block" : "shopping_cart");
  
  // Si c'est passé OU complet, on bloque le bouton
  var disabledBtn = isPast || sold; 
  var id = Number(e.id) || 0, title = _btEscapeHtml(e.title);

  return (
    '<div class="bg-surface-container-lowest rounded-xl overflow-hidden group transition-shadow flex flex-col ' + 
    (isPast ? 'opacity-75 grayscale-[30%]' : 'hover:shadow-xl cursor-pointer') + '" ' +
    (disabledBtn ? '' : 'data-on-click="go(\'event_detail.html?id=' + id + '\')"') +
    '>' +
    '<div class="relative h-64">' +
    (e.cover_image_url ? '<img class="w-full h-full object-cover ' + (disabledBtn ? '' : 'group-hover:scale-105') + ' transition-transform duration-500" src="' + _btEscapeHtml(e.cover_image_url) + '" alt="' + title + '" data-on-error="imgHide(this)">' : "") +
    '<div class="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity"></div>' +
    '<div class="absolute top-4 right-4 bg-secondary-container text-on-secondary-container px-4 py-2 rounded-lg font-black font-headline shadow-lg text-sm">' +
    btPrice(e.price) +
    "</div>" +
    "</div>" +
    '<div class="p-6 flex-1 flex flex-col">' +
    '<div class="flex items-center gap-2 text-outline text-sm mb-3">' +
    '<span class="material-symbols-outlined text-sm">calendar_today</span>' +
    "<span>" + dateStr + "</span>" +
    "</div>" +
    '<h3 class="text-xl font-bold font-headline mb-2 text-on-surface">' + title + "</h3>" +
    '<p class="text-on-surface-variant text-sm mb-6 flex items-center gap-1">' +
    '<span class="material-symbols-outlined text-sm">person</span>' + _btEscapeHtml(e.organizer || "Organisateur") +
    "</p>" +
    '<div class="mt-auto">' +
    '<div class="mb-4">' +
    '<div class="flex justify-between text-xs font-bold text-outline mb-1">' +
    "<span>" + barLabel + "</span>" +
    "<span>" + seatsLabel + "</span>" +
    "</div>" +
    '<div class="w-full bg-surface-container-high h-2 rounded-full overflow-hidden">' +
    '<div class="' + barColor + ' h-full rounded-full transition-all duration-700" style="width:' + (isPast ? '100' : pct) + '%"></div>' +
    "</div>" +
    "</div>" +
    (disabledBtn
      ? '<button disabled class="w-full bg-surface-container text-outline py-4 rounded-xl font-bold flex items-center justify-center gap-2 cursor-not-allowed"><span class="material-symbols-outlined">' + btnIcon + '</span> ' + btnLabel + '</button>'
      : "<button data-on-click=\"stop(event); go('event_detail.html?id=" + id + '\')" class="w-full bg-gradient-to-r from-primary to-primary-container text-white py-4 rounded-xl font-bold flex items-center justify-center gap-2 hover:opacity-90 active:scale-95 transition-all shadow-md shadow-primary/10">' +
        '<span class="material-symbols-outlined">' + btnIcon + "</span> " + btnLabel + "</button>") +
    "</div>" +
    "</div>" +
    "</div>"
  );
}
// ── BOTTOM NAV MOBILE — persistante sur les pages publiques ──
// 5 onglets : Accueil · Events · Invitations · Partenaires · Connexion / Espace.
// Onglet actif : icône pleine sur pastille verte. Hauteur 60 px (les pages
// réservent pb-[60px]), zone sûre iOS incluse.
function btMobileBottomNav(activePage) {
  activePage = activePage || "";
  _btLast.bottom = activePage;
  var user = btAuth.getUser();
  var tabs = [
    { key: "accueil",     href: "index.html",       icon: "home",      label: "Accueil" },
    { key: "evenements",  href: "event.html",       icon: "stadium",   label: "Événements" },
    { key: "invitations", href: "invitations.html", icon: "qr_code_2", label: "Invitations" },
    { key: "partenaire",  href: "partenaire.html",  icon: "handshake", label: "Partenaires" },
    btAuth.isLogged()
      ? { key: "compte", href: btDashRoute(user && user.role), icon: "person", label: "Espace" }
      : { key: "login",  href: "login.html",                    icon: "login",  label: "Connexion" },
  ];
  var tabsHtml = tabs.map(function (t) {
    var on = activePage === t.key;
    return (
      '<a href="' + t.href + '"' + (on ? ' aria-current="page"' : "") +
        ' class="flex flex-col items-center justify-center gap-1 flex-1 min-w-0 active:scale-95 transition-transform">' +
        '<span class="flex items-center justify-center w-14 h-7 rounded-full' + (on ? " bg-[#9df6b9]" : "") + '">' +
          _btIcon(t.icon, 24, on ? "#00210f" : "#4a554e", on) +
        "</span>" +
        '<span class="text-[11px] leading-none whitespace-nowrap ' + (on ? "font-extrabold text-primary" : "font-bold text-[#4a554e]") + '">' + t.label + "</span>" +
      "</a>"
    );
  }).join("");
  return (
    '<nav aria-label="Navigation mobile" class="md:hidden fixed bottom-0 left-0 right-0 z-[90] bg-white/95 backdrop-blur border-t border-gray-200/80 shadow-[0_-6px_20px_rgba(13,20,17,0.05)] flex items-stretch h-[60px] px-1" style="padding-bottom:env(safe-area-inset-bottom)">' +
      tabsHtml +
    "</nav>"
  );
}
// ── DRAWER MOBILE : EN-TÊTE ───────────────────────────────────
// Visiteur : logo + accroche. Connecté : carte verte (initiales, nom, rôle) → espace.
function btMobileDrawerHeader() {
  var closeBtn =
    '<button type="button" data-on-click="toggleMobileMenu()" aria-label="Fermer le menu" class="w-11 h-11 shrink-0 rounded-full bg-gray-100 text-gray-700 flex items-center justify-center hover:bg-gray-200 transition-colors">' +
      _btIcon("close", 22) +
    "</button>";

  if (!btAuth.isLogged()) {
    return (
      '<img src="icons/event.png" alt="" class="w-10 h-10 rounded-[11px] shrink-0" />' +
      '<div class="flex-1 min-w-0">' +
        '<p class="font-headline font-extrabold text-lg leading-tight text-primary">GoEvent</p>' +
        '<p class="text-xs text-gray-500 truncate">Billetterie &amp; invitations digitales</p>' +
      "</div>" +
      closeBtn
    );
  }
  var user = btAuth.getUser() || {};
  var name = _btUserName(user);
  var role = BT_ROLE_LABELS[user.role] || "Membre";
  return (
    '<a href="' + btDashRoute(user.role) + '" aria-label="Mon espace" class="flex items-center gap-3 flex-1 min-w-0 p-3 rounded-2xl bg-primary text-white active:scale-[0.98] transition-transform">' +
      '<span class="w-10 h-10 shrink-0 rounded-full bg-[#9df6b9] text-[#00210f] flex items-center justify-center font-extrabold text-sm">' + _btEscapeHtml(btInitials(name)) + "</span>" +
      '<span class="flex-1 min-w-0">' +
        '<span class="block font-extrabold text-sm leading-tight line-clamp-2 break-words">' + _btEscapeHtml(name) + "</span>" +
        '<span class="flex items-center gap-0.5 text-xs font-bold text-emerald-100 mt-0.5">' + _btEscapeHtml(role) + _btIcon("chevron_right", 16) + "</span>" +
      "</span>" +
    "</a>" +
    closeBtn
  );
}
// ── DRAWER MOBILE : LIENS (même tableau que la navbar) ────────
// <nav id="mobile-drawer-links"> dans chaque page publique, rempli au chargement :
//   btMobileDrawerLinks("accueil" | "evenements" | "invitations" | "follow" | "partenaire" | "apropos" | "")
function btMobileDrawerLinks(activePage) {
  activePage = activePage || "";
  var cta = btAuth.isLogged() ? '<div class="pt-3"></div>' :
    '<div class="grid grid-cols-2 gap-2 px-1 pt-4 pb-4 mb-3 border-b border-gray-100">' +
      '<a href="login.html" class="h-11 rounded-full border-[1.5px] border-[#c9d3cd] flex items-center justify-center font-extrabold text-sm text-primary active:scale-95 transition-transform">Se connecter</a>' +
      '<a href="signup.html" class="h-11 rounded-full bg-primary flex items-center justify-center font-extrabold text-sm text-white active:scale-95 transition-transform">Créer un compte</a>' +
    "</div>";
  var rows = BT_NAV_LINKS.map(function (l) {
    var on = activePage === l.key;
    var label = l.hint
      ? '<span class="flex-1 min-w-0"><span class="block text-[15px]">' + l.label + "</span>" +
        '<span class="block text-xs font-semibold ' + (on ? "text-[#2f6a48]" : "text-gray-500") + '">' + l.hint + "</span></span>"
      : '<span class="text-[15px]">' + l.label + "</span>";
    return (
      '<a href="' + l.href + '"' + (on ? ' aria-current="page"' : "") + ' class="flex items-center gap-3 px-2.5 py-2 rounded-2xl transition-colors ' +
        (on ? "bg-[#e3f4e9] text-primary font-extrabold" : "text-gray-800 font-bold hover:bg-gray-50") + '">' +
        '<span class="w-9 h-9 shrink-0 rounded-[10px] flex items-center justify-center ' + (on ? "bg-[#9df6b9]" : "bg-gray-100") + '">' +
          _btIcon(l.icon, 22, on ? "#00210f" : "#3f4943", on) +
        "</span>" + label +
      "</a>"
    );
  }).join("");
  return cta + '<div class="space-y-0.5">' + rows + "</div>";
}

// ── Modal générique ───────────────────────────────────────────
function btModal(contentHtml) {
  var ov = document.createElement("div");
  ov.className = "bt-overlay";
  ov.innerHTML = '<div class="bt-dialog">' + contentHtml + "</div>";
  ov.addEventListener("click", function (e) {
    if (e.target === ov) ov.remove();
  });
  document.body.appendChild(ov);
  return ov;
}

// Remplacé par btMobileDrawerHeader (fusion carte user + close en tête du drawer).
// Conservé vide pour rétro-compatibilité avec les pages qui l'appellent encore.
function btMobileAuthSection() {
  return "";
}

// ── DRAWER MOBILE : SECTIONS DU BAS (aide, support, inviter, déconnexion, légal) ─
// Lot M4 : bloc compact des tableaux de bord (menu mobile) : aide, WhatsApp, inviter, sécurité en
// tuiles icône + légende courte sur une ligne ; « Déconnexion » reste un bouton en toutes lettres.
// opts.legendes === false : icônes seules (libellé en aria-label / title).
function btMobileDrawerCompact(opts) {
  opts = opts || {};
  var legendes = opts.legendes !== false;
  var supportPhone = "23670066852";
  var inviteText = encodeURIComponent(
    "Salut ! Je viens de découvrir GoEvent, la plateforme de billetterie en RCA. " +
    "Tu peux acheter tes billets en ligne via Orange Money. Découvre : https://goevent.africa");
  var tuile = function (tag, attrs, icon, color, label) {
    return "<" + tag + " " + attrs + ' aria-label="' + label + '" title="' + label + '" class="flex flex-col items-center gap-1 rounded-2xl ' +
      (legendes ? "py-2.5 px-1" : "py-3") + ' bg-gray-50 hover:bg-gray-100 active:scale-95 transition-all text-gray-800">' +
      _btIcon(icon, 22, color) + (legendes ? '<span class="text-[11px] font-bold leading-tight text-center">' + label + "</span>" : "") +
      "</" + tag + ">";
  };
  var connecte = btAuth.isLogged();
  var tuiles = [
    tuile("a", 'href="centre_aide.html"', "help", "#3f4943", "Aide"),
    tuile("a", 'href="https://wa.me/' + supportPhone + '" target="_blank" rel="noopener" data-cms-href="global.contact.whatsapp" data-cms-href-prefix="https://wa.me/"', "chat", "#1a7f45", "WhatsApp"),
    tuile("a", 'href="https://api.whatsapp.com/send?text=' + inviteText + '" target="_blank" rel="noopener"', "person_add", "#3f4943", "Inviter"),
  ];
  if (connecte) tuiles.push(tuile("button", 'type="button" data-on-click="btShowSecurity()"', "verified_user", "#00502c", "Sécurité"));
  return (
    '<p class="text-[11px] font-extrabold tracking-[.12em] uppercase text-gray-500 px-1 pb-2">Besoin d\'aide ?</p>' +
    '<div class="grid ' + (tuiles.length === 4 ? "grid-cols-4" : "grid-cols-3") + ' gap-2">' + tuiles.join("") + "</div>" +
    (connecte ? '<button type="button" data-on-click="btAuth.logout()" class="mt-3 flex items-center justify-center gap-2 w-full h-11 rounded-full text-red-700 bg-red-50 font-extrabold text-sm active:scale-95 transition-all hover:bg-red-100">' +
      _btIcon("logout", 20) + "Déconnexion</button>" : "") +
    '<div class="mt-3 pt-3 px-1 border-t border-gray-100 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-gray-500">' +
      '<a href="mentions.html" class="hover:text-primary">Mentions légales</a>' +
      '<a href="cgu.html" class="hover:text-primary">CGU</a>' +
      '<a href="confidentialite.html" class="hover:text-primary">Confidentialité</a>' +
      '<span class="font-medium">© 2026 GoEvent SARLU</span>' +
    "</div>"
  );
}

function btMobileDrawerSections() {
  // Numéro réel = valeur CMS global.contact.whatsapp (cms.js remplace le href) ;
  // celui-ci ne sert que si le CMS ne répond pas.
  var supportPhone = "23670066852";
  var inviteText = encodeURIComponent(
    "Salut ! Je viens de découvrir GoEvent, la plateforme de billetterie en RCA. " +
    "Tu peux acheter tes billets en ligne via Orange Money. " +
    "Découvre : https://goevent.africa"
  );
  var row = function (href, icon, color, label, extra) {
    return '<a href="' + href + '"' + (extra || "") + ' class="flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-sm font-bold text-gray-800 hover:bg-gray-50 transition-colors">' +
      _btIcon(icon, 20, color) + label + "</a>";
  };
  var securityBlock = btAuth.isLogged()
    ? '<button type="button" data-on-click="btShowSecurity()" class="mt-4 flex items-center justify-center gap-2 w-full h-11 rounded-full text-primary bg-emerald-50 font-extrabold text-sm active:scale-95 transition-all hover:bg-emerald-100">' +
        _btIcon("verified_user", 20) + "Sécurité du compte</button>"
    : "";
  var logoutBlock = btAuth.isLogged()
    ? '<button type="button" data-on-click="btAuth.logout()" class="mt-4 flex items-center justify-center gap-2 w-full h-11 rounded-full text-red-700 bg-red-50 font-extrabold text-sm active:scale-95 transition-all hover:bg-red-100">' +
        _btIcon("logout", 20) + "Déconnexion</button>"
    : "";
  return (
    '<p class="text-[11px] font-extrabold tracking-[.12em] uppercase text-gray-500 px-2.5 pb-1.5">Besoin d\'aide ?</p>' +
    '<div class="space-y-0.5">' +
      row("centre_aide.html", "help", "#3f4943", "Centre d'aide &amp; FAQ") +
      row("https://wa.me/" + supportPhone, "chat", "#1a7f45", "Support WhatsApp",
          ' target="_blank" rel="noopener" data-cms-href="global.contact.whatsapp" data-cms-href-prefix="https://wa.me/"') +
      row("https://api.whatsapp.com/send?text=" + inviteText, "person_add", "#3f4943", "Inviter un ami", ' target="_blank" rel="noopener"') +
    "</div>" +
    securityBlock +
    logoutBlock +
    '<div class="mt-4 pt-3 px-2.5 border-t border-gray-100">' +
      '<div class="flex flex-wrap gap-x-3.5 gap-y-1 text-xs font-bold">' +
        '<a href="mentions.html" class="text-gray-500 hover:text-primary">Mentions légales</a>' +
        '<a href="cgu.html" class="text-gray-500 hover:text-primary">CGU</a>' +
        '<a href="confidentialite.html" class="text-gray-500 hover:text-primary">Confidentialité</a>' +
      "</div>" +
      '<p class="text-[11px] text-gray-500 mt-1.5">© 2026 GoEvent SARLU · Bangui</p>' +
    "</div>"
  );
}

// Helper : échappement HTML basique pour éviter injection via full_name
function _btEscapeHtml(s) {
  if (!s) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ── QR codes générés localement ───────────────────────────────
// Le contenu d'un QR de billet (qr_hash) VAUT droit d'entrée : il ne doit
// jamais être envoyé à un service tiers. Bibliothèque figée dans web/vendor/
// (qrcode-generator 2.0.4, MIT), chargée à la demande.
//   <img data-bt-qr="texte">  → rendu automatique (MutationObserver)
//   btQrDataUrl(texte, px)    → data URL PNG (téléchargement, impression)
var _BT_VENDOR = (function () {
  try {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/[^\/]*$/, "") + "vendor/" : "vendor/";
  } catch (e) { return "vendor/"; }
})();
var _btQrLoading = null;
function btQrReady() {
  if (typeof qrcode === "function") return Promise.resolve();
  if (!_btQrLoading) {
    _btQrLoading = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = _BT_VENDOR + "qrcode-generator-2.0.4.js";
      s.onload = function () { typeof qrcode === "function" ? resolve() : reject(new Error("QR indisponible")); };
      s.onerror = function () { _btQrLoading = null; reject(new Error("QR indisponible")); };
      document.head.appendChild(s);
    });
  }
  return _btQrLoading;
}
function btQrDataUrl(text, px, margin) {
  var q = qrcode(0, "M");
  q.addData(String(text));
  q.make();
  var n = q.getModuleCount(), m = margin == null ? 4 : margin, total = n + 2 * m;
  var cell = Math.max(2, Math.floor((px || 256) / total));
  var c = document.createElement("canvas");
  c.width = c.height = cell * total;
  var g = c.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000000";
  for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + m) * cell, (r + m) * cell, cell, cell);
  return c.toDataURL("image/png");
}
function btRenderQr(root) {
  var nodes = (root || document).querySelectorAll("[data-bt-qr]:not([data-bt-qr-done])");
  if (!nodes.length) return Promise.resolve();
  return btQrReady().then(function () {
    Array.prototype.forEach.call(nodes, function (el) {
      var txt = el.getAttribute("data-bt-qr");
      if (!txt) return;
      var size = parseInt(el.getAttribute("data-bt-qr-size") || "320", 10);
      var url = btQrDataUrl(txt, size, el.hasAttribute("data-bt-qr-margin") ? parseInt(el.getAttribute("data-bt-qr-margin"), 10) : 4);
      if (el.tagName === "IMG") el.src = url;
      else { var img = document.createElement("img"); img.src = url; img.alt = "QR Code"; img.style.width = "100%"; el.appendChild(img); }
      el.setAttribute("data-bt-qr-done", "1");
    });
  }).catch(function (e) { console.warn("[QR]", e.message); });
}
(function () {
  function watch() {
    btRenderQr(document);
    if (typeof MutationObserver === "undefined" || !document.body) return;
    var pending = false;
    new MutationObserver(function () {
      if (pending) return;
      pending = true;
      setTimeout(function () { pending = false; if (document.querySelector("[data-bt-qr]:not([data-bt-qr-done])")) btRenderQr(document); }, 0);
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
  else watch();
})();

// ── Mes Billets ───────────────────────────────────────────────
// ── Affichage des billets (Dashboard) ──────────────────────────
async function btShowTickets() {
  // 1. On vérifie que la zone d'affichage existe dans le HTML
  var container = document.getElementById("tickets-container");
  if (!container) return;

  // 2. On affiche l'état de chargement
  container.innerHTML =
    '<p class="text-gray-500 font-medium py-4 text-center">Chargement de vos billets...</p>';

  try {
    // 3. On appelle notre nouvelle route FastAPI
    var tickets = await btApi.get("/tickets/my");

    // 4. Si la base de données ne renvoie aucun billet
    if (!tickets || tickets.length === 0) {
      container.innerHTML = `
        <div class="bg-white p-8 rounded-2xl text-center shadow-sm border border-gray-100 mt-4">
          <span class="material-symbols-outlined text-5xl text-gray-300 mb-3 block">confirmation_number</span>
          <p class="text-gray-600 font-bold text-lg">Vous n'avez aucun billet.</p>
          <p class="text-gray-400 text-sm mt-1">Vos futurs achats apparaîtront ici.</p>
        </div>`;
      return;
    }

    // 5. On boucle sur chaque billet (avec la fameuse variable "t" !)
    var html = tickets
      .map(function (t) {
        var ok = t.payment_status === "paye" || t.payment_status === "Valide";
        var statusLabel = ok ? "Valide" : "En attente de paiement";
        var statusCls = ok
          ? "bg-green-100 text-green-700 border border-green-200"
          : "bg-orange-100 text-orange-700 border border-orange-200";

        return (
          '<div class="bg-white border border-gray-100 shadow-sm rounded-[1.5rem] p-5 mb-4">' +
          // En-tête du billet (Titre, lieu, statut)
          '<div class="flex justify-between items-start mb-4">' +
          "<div>" +
          '<p class="font-black font-headline text-lg text-gray-900">' +
          (t.event_title || "Événement") +
          "</p>" +
          '<p class="text-sm text-gray-500 flex items-center gap-1 mt-1"><span class="material-symbols-outlined text-sm">location_on</span>' +
          (t.event_location || "-") +
          "</p>" +
          "</div>" +
          '<span class="px-3 py-1 rounded-full text-xs font-bold ' +
          statusCls +
          '">' +
          statusLabel +
          "</span>" +
          "</div>" +
          // Le QR Code (s'affiche uniquement si "ok" est vrai)
          (ok && t.qr_hash
            ? '<div class="my-6 flex flex-col items-center justify-center bg-gray-50 p-4 rounded-xl border-2 border-dashed border-gray-200">' +
              '<img data-bt-qr="' + _btEscapeHtml(t.qr_hash) + '" data-bt-qr-size="256" alt="QR Code" class="w-32 h-32 mix-blend-multiply opacity-90 mb-2">' +
              '<p class="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Billet #' +
              t.ticket_id +
              "</p>" +
              "</div>"
            : "") +
          // Bas du billet (Prix et Bouton Simuler)
          '<div class="flex justify-between items-center mt-4 pt-4 border-t border-gray-100">' +
          '<p class="font-black text-primary text-xl">' +
          (t.price ? t.price.toLocaleString("fr-FR") + " FCFA" : "Gratuit") +
          "</p>" +
          // Le bouton simuler (s'affiche uniquement si "ok" est faux)
          "" +
          "</div>" +
          "</div>"
        );
      })
      .join("");

    // 6. On injecte le tout dans la page
    container.innerHTML = html;
  } catch (err) {
    console.error("Erreur chargement billets:", err);
    container.innerHTML =
      '<p class="text-red-500 font-bold p-4 bg-red-50 rounded-xl">Impossible de charger les billets. Vérifiez la connexion au serveur.</p>';
  }
}

// ── Favoris ───────────────────────────────────────────────────
async function btShowFavorites() {
  var ov = btModal(
    '<h3>Mes Favoris</h3><div id="fv-list"><p class="text-center text-outline py-8">Chargement...</p></div>',
  );
  try {
    var events = await btApi.get("/favorites");
    var list = document.getElementById("fv-list");
    if (!events.length) {
      list.innerHTML =
        '<div class="text-center py-8"><span class="material-symbols-outlined text-4xl text-outline block mb-3">favorite</span><p class="text-outline mb-4">Aucun favori</p><a href="event.html" class="text-primary font-bold hover:underline">Découvrir des événements</a></div>';
      return;
    }
    list.innerHTML = events
      .map(function (e) {
        return (
          "<div data-on-click=\"go('event_detail.html?id=" +
          (Number(e.id) || 0) +
          '\')" class="flex items-center gap-4 border border-outline-variant/30 rounded-xl p-4 mb-3 cursor-pointer hover:border-primary/40 transition-colors">' +
          '<div class="w-12 h-12 rounded-xl bg-gradient-to-br from-primary to-primary-container flex items-center justify-center flex-shrink-0">' +
          '<span class="material-symbols-outlined text-white text-xl" style="font-variation-settings:\'FILL\' 1">music_note</span>' +
          "</div>" +
          '<div class="flex-1 min-w-0"><p class="font-bold text-sm text-on-surface truncate">' +
          _btEscapeHtml(e.title) +
          "</p>" +
          '<p class="text-xs text-outline flex items-center gap-1"><span class="material-symbols-outlined text-xs">location_on</span>' +
          _btEscapeHtml(e.location) +
          "</p></div>" +
          '<span class="font-black font-headline text-sm text-primary flex-shrink-0">' +
          btPrice(e.price) +
          "</span>" +
          "</div>"
        );
      })
      .join("");
  } catch (e) {
    document.getElementById("fv-list").innerHTML =
      '<p class="text-error text-center py-4">' + e.message + "</p>";
  }
}

// ── Paramètres ────────────────────────────────────────────────
function btShowSettings() {
  var user = btAuth.getUser() || {};
  var isOrg = user.role === "organisation";
  var orgExtra = isOrg
    ? '<div class="bt-field"><label class="bt-label">Nom de l\'organisation</label>' +
      '<input class="bt-input" id="s-org" value="' +
      _btEscapeHtml(user.org_name || "") +
      '" placeholder="Nom de votre organisation"></div>'
    : "";
  var ov = btModal(
    "<h3>Paramètres</h3>" +
      '<p class="text-xs font-bold uppercase tracking-widest text-outline mb-4">Profil</p>' +
      '<div class="bt-field"><label class="bt-label">Nom complet</label><input class="bt-input" id="s-name" value="' +
      _btEscapeHtml(user.name || "") +
      '"></div>' +
      '<div class="bt-field"><label class="bt-label">Email</label><input class="bt-input" id="s-email" type="email" readonly value="' +
      _btEscapeHtml(user.email || user.email_pending || "") +
      '" placeholder="Aucune adresse"><button type="button" class="bt-btn-outline" id="s-email-btn" style="margin-top:8px">' +
      (user.email_pending ? "Confirmer l'adresse (code)" : user.email ? "Changer d'adresse" : "Ajouter une adresse") + "</button></div>" +
      orgExtra +
      '<button class="bt-btn-primary" id="s-save">Sauvegarder le profil</button>' +
      '<hr class="my-6 border-outline-variant/30">' +
      '<p class="text-xs font-bold uppercase tracking-widest text-outline mb-4">Sécurité — Changer le PIN</p>' +
      '<div class="bt-field"><label class="bt-label">Ancien PIN</label><input class="bt-input" id="s-old" type="password" maxlength="6" placeholder="Votre PIN actuel"></div>' +
      '<div class="bt-g2">' +
      '<div class="bt-field"><label class="bt-label">Nouveau PIN</label><input class="bt-input" id="s-new" type="password" maxlength="6" placeholder="Nouveau"></div>' +
      '<div class="bt-field"><label class="bt-label">Confirmer</label><input class="bt-input" id="s-conf" type="password" maxlength="6" placeholder="Confirmer"></div>' +
      "</div>" +
      '<button class="bt-btn-outline" id="s-pin">Modifier le PIN</button>' +
      '<button class="bt-btn-outline" id="s-security" style="margin-top:10px">Double authentification et appareils connectés</button>',
  );
  document.getElementById("s-security").addEventListener("click", function () { ov.remove(); btShowSecurity(); });
  document.getElementById("s-email-btn").addEventListener("click", function () { ov.remove(); btShowEmail(); });
  document.getElementById("s-save").onclick = async function () {
    var btn = document.getElementById("s-save");
    btn.classList.add("bt-loading");
    btn.textContent = "Sauvegarde...";
    try {
      // Lot V : l'adresse ne passe plus par le profil (btShowEmail : PIN + code)
      var body = { full_name: document.getElementById("s-name").value.trim() };
      if (isOrg) body.org_name = document.getElementById("s-org").value.trim();
      await btApi.put("/auth/me", body);
      Object.assign(user, body);
      btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user);
      btToast("Profil mis à jour avec succès.");
      ov.remove();
    } catch (e) {
      btToast(e.message, "error");
      btn.classList.remove("bt-loading");
      btn.textContent = "Sauvegarder le profil";
    }
  };
  document.getElementById("s-pin").onclick = async function () {
    var n = document.getElementById("s-new").value;
    if (!/^\d{6}$/.test(n)) {
      btToast("Le PIN doit comporter exactement 6 chiffres", "error");
      return;
    }
    if (n !== document.getElementById("s-conf").value) {
      btToast("Les deux PINs ne correspondent pas", "error");
      return;
    }
    try {
      await btApi.put("/auth/pin", {
        old_pin: document.getElementById("s-old").value,
        new_pin: n,
      });
      btToast("PIN modifié avec succès.");
      ov.remove();
    } catch (e) {
      btToast(e.message, "error");
    }
  };
}

// ── Feedback ──────────────────────────────────────────────────
function btShowFeedback() {
  var ov = btModal(
    "<h3>Feedback & Note</h3>" +
      '<p class="text-on-surface-variant text-sm mb-4">Votre avis nous aide à améliorer GoEvent pour toute la communauté</p>' +
      '<div class="bt-field">' +
      '<label class="bt-label">Note de l\'application</label>' +
      '<div class="flex gap-3 mt-2" id="bt-stars">' +
      [1, 2, 3, 4, 5]
        .map(function (i) {
          return (
            '<span data-on-click="btSetStar(' +
            i +
            ')" data-star="' +
            i +
            '" class="material-symbols-outlined cursor-pointer transition-all" style="font-size:2rem;color:#e2e2e2;font-variation-settings:\'FILL\' 0">star</span>'
          );
        })
        .join("") +
      "</div>" +
      "</div>" +
      '<div class="bt-field"><label class="bt-label">Catégorie</label>' +
      '<select class="bt-input" id="bt-fb-cat"><option>Bug / Erreur technique</option><option>Suggestion</option><option>Félicitations</option><option>Problème de paiement</option><option>Autre</option></select>' +
      "</div>" +
      '<div class="bt-field"><label class="bt-label">Votre message</label>' +
      '<textarea class="bt-input" id="bt-fb-msg" rows="4" placeholder="Décrivez votre expérience..." style="resize:vertical"></textarea>' +
      "</div>" +
      '<button class="bt-btn-primary" id="bt-fb-send">Envoyer le feedback</button>',
  );
  window._btStar = 0;
  window.btSetStar = function (n) {
    window._btStar = n;
    document.querySelectorAll("#bt-stars span").forEach(function (s, i) {
      if (i < n) {
        s.style.color = "#fecb00";
        s.style.fontVariationSettings = "'FILL' 1";
      } else {
        s.style.color = "#e2e2e2";
        s.style.fontVariationSettings = "'FILL' 0";
      }
    });
  };
  document.getElementById("bt-fb-send").onclick = function () {
    var msg = document.getElementById("bt-fb-msg").value.trim();
    if (!msg) {
      btToast("Veuillez écrire votre message", "error");
      return;
    }
    btToast("Merci pour votre retour. Nous en prenons note.");
    ov.remove();
  };
}

// ── Sidebar wiring ────────────────────────────────────────────
function btWireSidebar(role) {
  document.querySelectorAll("[data-bt]").forEach(function (el) {
    var action = el.getAttribute("data-bt");
    el.addEventListener("click", function (e) {
      e.preventDefault();
      if (action === "tickets") btShowTickets();
      if (action === "favorites") btShowFavorites();
      if (action === "settings") btShowSettings();
      if (action === "security") btShowSecurity();
      if (action === "feedback") btShowFeedback();
      if (action === "logout") btAuth.logout();
    });
  });
}

// ═══════════════════════════════════════════════════════════════
// COMPRESSEUR IMAGE — bt-api.js
// Compresse une image (File) en JPG ≤ 1 Mo, max 1920×1080.
// Qualité dynamique 85% → 60%. PNG transparent → JPG fond blanc.
// ═══════════════════════════════════════════════════════════════

async function btCompressImage(file, options) {
  options = options || {};
  var maxWidth = options.maxWidth || 1920;
  var maxHeight = options.maxHeight || 1080;
  var targetBytes = options.targetBytes || 1024 * 1024;  // 1 Mo
  var maxBytes = options.maxBytes || 10 * 1024 * 1024;   // 10 Mo brut
  var skipBelow = options.skipBelow || 1024 * 1024;      // < 1 Mo : skip

  if (!(file instanceof File) && !(file instanceof Blob)) {
    throw new Error("btCompressImage attend un File ou Blob");
  }
  if (file.size > maxBytes) {
    throw new Error("Image trop lourde (max " + Math.round(maxBytes / 1024 / 1024) + " Mo)");
  }

  // Skip compression si déjà sous la cible ET pas de redimensionnement nécessaire
  // On charge quand même l'image pour vérifier les dimensions
  var img = await _btLoadImage(file);

  var needResize = img.width > maxWidth || img.height > maxHeight;
  var needCompress = file.size > skipBelow;

  if (!needResize && !needCompress) {
    return await _btFileToBase64(file);
  }

  // Calcul des dimensions cibles (preserve ratio)
  var ratio = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
  var targetW = Math.round(img.width * ratio);
  var targetH = Math.round(img.height * ratio);

  // Canvas avec fond blanc (gère la transparence PNG)
  var canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  var ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  // Compression dynamique par paliers
  var qualities = [0.85, 0.80, 0.75, 0.70, 0.65, 0.60];
  var bestBase64 = null;
  for (var i = 0; i < qualities.length; i++) {
    var base64 = canvas.toDataURL("image/jpeg", qualities[i]);
    var approxBytes = (base64.length * 3) / 4;
    bestBase64 = base64;
    if (approxBytes <= targetBytes) {
      return base64;
    }
  }

  // À 60% on est encore au-dessus : on refuse
  var finalBytes = (bestBase64.length * 3) / 4;
  if (finalBytes > targetBytes) {
    throw new Error(
      "Image trop dense même après compression maximale. " +
      "Fournissez une version plus petite ou moins détaillée."
    );
  }
  return bestBase64;
}

function _btLoadImage(file) {
  return new Promise(function (resolve, reject) {
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error("Image illisible"));
    };
    img.src = url;
  });
}

function _btFileToBase64(file) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(new Error("Lecture du fichier impossible")); };
    reader.readAsDataURL(file);
  });
}

/**
 * Promo simulateur de rentabilité (aimant vers /simulateur).
 * variant : "dashboard" (carte pleine largeur) | "landing" (lien secondaire hero).
 * Statique, aucune donnée orga → pas d'échappement requis.
 */
function btSimulatorPromo(variant) {
  // Adapte si tu passes en sous-domaine (ex. "https://simulateur.goevent.africa")
  var SIMULATOR_URL = "https://goevent.africa/simulateur/";  // surchargeable : global.simulateur.url
  variant = variant || "dashboard";

  if (variant === "landing") {
    return (
      '<a href="' + SIMULATOR_URL + '" target="_blank" rel="noopener" data-cms-href="global.simulateur.url" ' +
        'class="group relative mt-6 flex items-center gap-3 sm:gap-4 w-full max-w-full ' +
        'rounded-2xl p-3.5 sm:p-4 pr-4 sm:pr-5 bg-white/10 backdrop-blur-xl border border-white/15 ' +
        'hover:bg-white/15 hover:border-secondary-container/60 transition-all duration-300 ' +
        'shadow-lg overflow-hidden">' +

        '<span class="pointer-events-none absolute inset-0 -translate-x-full ' +
        'group-hover:translate-x-full transition-transform duration-700 ease-out ' +
        'bg-gradient-to-r from-transparent via-white/15 to-transparent"></span>' +

        '<span class="relative shrink-0 w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-secondary-container ' +
        'text-on-secondary-container flex items-center justify-center shadow-md ' +
        'group-hover:scale-105 transition-transform">' +
          '<span class="material-symbols-outlined">calculate</span>' +
        '</span>' +

        '<span class="relative flex-1 min-w-0 text-left">' +
          '<span class="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">' +
            '<span class="text-white font-headline font-extrabold text-[14px] sm:text-[15px] leading-tight">' +
              '<span data-cms="global.simulateur.landing_title">Simule ta rentabilité</span>' +
            '</span>' +
            '<span class="shrink-0 whitespace-nowrap text-[9px] font-black tracking-wider uppercase ' +
            'px-1.5 py-0.5 rounded-full bg-secondary-container/20 text-secondary-container ' +
            'border border-secondary-container/30">' +
              '<span data-cms="global.simulateur.landing_badge">Gratuit · 2 min</span>' +
            '</span>' +
          '</span>' +
          '<span class="block text-white/70 text-[12px] sm:text-[12.5px] mt-0.5 leading-snug">' +
            '<span data-cms="global.simulateur.landing_text">Avant de te lancer, vois si ton événement est rentable</span>' +
          '</span>' +
        '</span>' +

        '<span class="relative shrink-0 material-symbols-outlined text-white/80 ' +
        'group-hover:text-secondary-container group-hover:translate-x-1 transition-all">' +
          'arrow_forward' +
        '</span>' +
      '</a>'
    );
  }

  return (
    '<div class="relative overflow-hidden rounded-3xl p-6 md:p-7 text-white lush-gradient shadow-lg shadow-primary/20">' +
      '<div class="absolute -right-8 -top-8 w-40 h-40 bg-white/10 rounded-full"></div>' +
      '<div class="absolute right-16 top-12 w-24 h-24 bg-white/5 rounded-full"></div>' +
      '<div class="relative z-10 flex flex-col sm:flex-row sm:items-center gap-5">' +
        '<div class="shrink-0 w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center">' +
          '<span class="material-symbols-outlined text-3xl">calculate</span>' +
        "</div>" +
        '<div class="flex-1 min-w-0">' +
          '<h3 class="font-headline font-extrabold text-lg md:text-xl leading-tight" data-cms="global.simulateur.dash_title">Ton prochain événement sera-t-il rentable ?</h3>' +
          '<p class="text-white/80 text-sm mt-1.5 max-w-xl" data-cms="global.simulateur.dash_text">Simule tes coûts, tes billets et ton remplissage en 2 minutes. Découvre ton seuil de rentabilité avant de te lancer.</p>' +
        "</div>" +
        '<a href="' + SIMULATOR_URL + '" target="_blank" rel="noopener" data-cms-href="global.simulateur.url" ' +
          'class="shrink-0 inline-flex items-center justify-center gap-2 bg-white text-primary font-bold text-[15px] px-6 py-3.5 rounded-2xl shadow-sm hover:shadow-md active:scale-95 transition-all">' +
          '<span class="material-symbols-outlined">open_in_new</span><span data-cms="global.simulateur.dash_cta">Ouvrir le simulateur</span>' +
        "</a>" +
      "</div>" +
    "</div>"
  );
}

// ── Double authentification (core/two_factor.py) ──────────────
// Connexion en deux temps : /auth/login répond { mfa_required | mfa_setup_required, mfa_token }
// sans session ; btCompleteLogin(res, opts) affiche l'étape du code (ou l'activation guidée avec
// QR dessiné ici même, aucun service tiers) et résout avec la réponse qui ouvre la session
// ({ access_token, user, recovery_codes? }), ou rejette si l'utilisateur annule.
// opts.headers : mêmes en-têtes que le login (X-GoEvent-Auth: cookie).
function _btMfaDialog(innerHtml) {
  var ov = document.createElement("div");
  ov.className = "bt-overlay";
  ov.setAttribute("role", "dialog");
  ov.setAttribute("aria-modal", "true");
  ov.innerHTML = '<div class="bt-dialog">' + innerHtml + "</div>";
  document.body.appendChild(ov);
  return ov;
}
function _btMfaErr(ov, msg) {
  var e = ov.querySelector("[data-mfa-err]");
  if (!e) return;
  e.textContent = msg || "";
  e.style.display = msg ? "block" : "none";
}
var _btMfaCodeField =
  '<div class="bt-field"><label class="bt-label" for="bt-mfa-code">Code à 6 chiffres</label>' +
  '<input id="bt-mfa-code" class="bt-input" inputmode="numeric" autocomplete="one-time-code" maxlength="9" ' +
  'style="font-size:1.6rem;letter-spacing:.35em;text-align:center;font-weight:800" placeholder="••••••"></div>' +
  '<p data-mfa-err style="display:none;color:#ba1a1a;font-size:.85rem;font-weight:700;margin:-6px 0 12px"></p>';

function _btMfaVerify(res, opts) {
  return new Promise(function (resolve, reject) {
    var ov = _btMfaDialog(
      "<h3>Vérification en deux étapes</h3>" +
      '<p style="color:#3f4941;font-size:.9rem;line-height:1.5;margin-bottom:16px">Ouvrez votre application ' +
      "d'authentification (Google Authenticator, Microsoft Authenticator…) et saisissez le code <b>GoEvent</b>.</p>" +
      _btMfaCodeField +
      '<p style="color:#6f7a70;font-size:.8rem;margin:0 0 16px">Téléphone indisponible ? Saisissez un de vos <b>codes de secours</b> (XXXX-XXXX).</p>' +
      '<div class="bt-g2"><button type="button" class="bt-btn-outline" data-mfa-cancel>Annuler</button>' +
      '<button type="button" class="bt-btn-primary" data-mfa-ok>Valider</button></div>');
    var input = ov.querySelector("#bt-mfa-code"), ok = ov.querySelector("[data-mfa-ok]");
    input.focus();
    function submit() {
      var code = input.value.trim();
      if (!/^\d{6}$/.test(code) && !/^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(code)) {
        _btMfaErr(ov, "Saisissez les 6 chiffres affichés par l'application."); return;
      }
      ok.disabled = true; _btMfaErr(ov, "");
      btApi.post("/auth/2fa/verify", { mfa_token: res.mfa_token, code: code }, { headers: opts.headers })
        .then(function (r) { ov.remove(); resolve(r); })
        .catch(function (e) {
          ok.disabled = false; input.value = ""; input.focus();
          _btMfaErr(ov, (e && e.message) || "Code incorrect.");
          if (e && /reconnectez-vous|verrouill/i.test(e.message || "")) {   // jeton expiré / compte verrouillé
            setTimeout(function () { ov.remove(); reject(e); }, 2500);
          }
        });
    }
    ok.addEventListener("click", submit);
    input.addEventListener("keydown", function (ev) { if (ev.key === "Enter") submit(); });
    ov.querySelector("[data-mfa-cancel]").addEventListener("click", function () {
      ov.remove(); reject(new Error("Connexion annulée."));
    });
  });
}

// Enrôlement : jeton « setup » (obligatoire, sans session) ou session ouverte (volontaire).
function _btMfaEnroll(mfaToken, opts, intro) {
  return new Promise(function (resolve, reject) {
    var body = mfaToken ? { mfa_token: mfaToken } : {};
    var ov = _btMfaDialog('<p style="text-align:center;color:#6f7a70">Préparation…</p>');
    Promise.all([btApi.post("/auth/2fa/setup", body, { headers: opts.headers }), btQrReady()])
      .then(function (r) {
        var st = r[0], qr = "";
        try { qr = btQrDataUrl(st.otpauth_uri, 220, 2); } catch (e) {}
        var key = String(st.secret || "").replace(/(.{4})/g, "$1 ").trim();
        ov.querySelector(".bt-dialog").innerHTML =
          "<h3>Activer la double authentification</h3>" +
          '<p style="color:#3f4941;font-size:.9rem;line-height:1.5;margin-bottom:12px">' + _btEscapeHtml(intro ||
            "Votre compte d'équipe est protégé par un code qui change toutes les 30 secondes.") + "</p>" +
          '<ol style="color:#1a1c1c;font-size:.88rem;line-height:1.55;margin:0 0 12px 18px;list-style:decimal">' +
          "<li>Installez <b>Google Authenticator</b> ou <b>Microsoft Authenticator</b> sur votre téléphone.</li>" +
          "<li>Dans l'application : <b>+</b> puis <b>Scanner un code QR</b>.</li>" +
          "<li>Saisissez ci-dessous le code à 6 chiffres affiché pour <b>GoEvent</b>.</li></ol>" +
          (qr ? '<div style="text-align:center;margin:4px 0 8px"><img alt="QR code d\'activation" src="' + qr +
            '" style="width:200px;height:200px;display:inline-block;border-radius:12px;border:1px solid #e2e2e2"></div>' : "") +
          '<p style="text-align:center;color:#6f7a70;font-size:.78rem;margin:0 0 14px">Scan impossible ? Clé à saisir : ' +
          '<b style="font-family:monospace;color:#1a1c1c;letter-spacing:.05em">' + _btEscapeHtml(key) + "</b></p>" +
          _btMfaCodeField +
          '<div class="bt-g2"><button type="button" class="bt-btn-outline" data-mfa-cancel>Annuler</button>' +
          '<button type="button" class="bt-btn-primary" data-mfa-ok>Activer</button></div>';
        var input = ov.querySelector("#bt-mfa-code"), ok = ov.querySelector("[data-mfa-ok]");
        input.focus();
        function submit() {
          var code = input.value.trim();
          if (!/^\d{6}$/.test(code)) { _btMfaErr(ov, "Saisissez les 6 chiffres affichés par l'application."); return; }
          ok.disabled = true; _btMfaErr(ov, "");
          btApi.post("/auth/2fa/activate", Object.assign({ code: code }, body), { headers: opts.headers })
            .then(function (out) { _btMfaRecovery(ov, out.recovery_codes || [], function () { resolve(out); }); })
            .catch(function (e) { ok.disabled = false; input.value = ""; input.focus(); _btMfaErr(ov, (e && e.message) || "Code incorrect."); });
        }
        ok.addEventListener("click", submit);
        input.addEventListener("keydown", function (ev) { if (ev.key === "Enter") submit(); });
        ov.querySelector("[data-mfa-cancel]").addEventListener("click", function () {
          ov.remove(); reject(new Error("Activation annulée."));
        });
      })
      .catch(function (e) { ov.remove(); reject(e); });
  });
}

// Codes de secours : affichés UNE fois ; « Continuer » seulement après les avoir mis de côté.
function _btMfaRecovery(ov, codes, done) {
  var txt = "GoEvent — codes de secours (double authentification)\n" +
    "Chaque code ne sert qu'une fois. À garder hors de votre téléphone.\n\n" + codes.join("\n") + "\n";
  ov.querySelector(".bt-dialog").innerHTML =
    "<h3>Vos codes de secours</h3>" +
    '<p style="color:#3f4941;font-size:.9rem;line-height:1.5;margin-bottom:12px">Si vous perdez votre téléphone, ' +
    "un de ces codes remplace le code de l'application (une seule fois chacun). Ils ne seront <b>plus jamais affichés</b>.</p>" +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#f3f3f3;border-radius:12px;padding:14px;margin-bottom:12px;font-family:monospace;font-size:1rem;font-weight:700;text-align:center">' +
    codes.map(function (c) { return "<span>" + _btEscapeHtml(c) + "</span>"; }).join("") + "</div>" +
    '<div class="bt-g2" style="margin-bottom:12px"><button type="button" class="bt-btn-outline" data-mfa-dl>Télécharger</button>' +
    '<button type="button" class="bt-btn-outline" data-mfa-copy>Copier</button></div>' +
    '<label style="display:flex;gap:8px;align-items:flex-start;font-size:.85rem;color:#1a1c1c;margin-bottom:14px">' +
    '<input type="checkbox" data-mfa-ack style="margin-top:3px"> J\'ai mis ces codes en lieu sûr (papier, coffre, autre appareil).</label>' +
    '<button type="button" class="bt-btn-primary" data-mfa-done disabled style="opacity:.5">Continuer</button>';
  var done_ = ov.querySelector("[data-mfa-done]");
  ov.querySelector("[data-mfa-ack]").addEventListener("change", function () {
    done_.disabled = !this.checked; done_.style.opacity = this.checked ? "1" : ".5";
  });
  ov.querySelector("[data-mfa-dl]").addEventListener("click", function () {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([txt], { type: "text/plain" }));
    a.download = "goevent-codes-de-secours.txt";
    document.body.appendChild(a); a.click(); a.remove();
  });
  ov.querySelector("[data-mfa-copy]").addEventListener("click", function () {
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { btToast("Codes copiés"); });
  });
  done_.addEventListener("click", function () { ov.remove(); done(); });
}

function btCompleteLogin(res, opts) {
  opts = opts || {};
  if (res && res.mfa_required) return _btMfaVerify(res, opts);
  if (res && res.mfa_setup_required) {
    return _btMfaEnroll(res.mfa_token, opts, "Obligatoire pour les comptes de l'équipe : à chaque connexion, " +
      "en plus de votre PIN, un code de votre téléphone sera demandé.");
  }
  return Promise.resolve(res);
}

// Activation volontaire depuis une session ouverte (bandeau du back-office, compte organisateur).
function btMfaActivate() {
  return _btMfaEnroll(null, {}, "En plus de votre PIN, un code de votre téléphone sera demandé à chaque connexion.")
    .then(function (out) {
      var u = btAuth.getUser();
      if (u && out.two_factor) { u.two_factor = out.two_factor; btAuth.save(btAuth.getToken(), null, u); }
      btToast("Double authentification activée.");
      var b = document.getElementById("bt-mfa-banner");
      if (b) b.remove();
      return out;
    });
}

// Bandeau « activez avant le … » (staff pendant le délai de grâce)
function btMfaBanner(user) {
  var tf = user && user.two_factor;
  if (!tf || tf.enabled || !tf.deadline || document.getElementById("bt-mfa-banner")) return;
  var d = tf.deadline.split("-");
  var b = document.createElement("div");
  b.id = "bt-mfa-banner";
  b.setAttribute("role", "alert");
  b.style.cssText = "position:fixed;left:16px;right:16px;bottom:16px;z-index:8000;max-width:640px;margin:0 auto;" +
    "background:#fff7ed;border:1.5px solid #fdba74;border-radius:16px;padding:14px 16px;display:flex;gap:12px;" +
    "align-items:center;box-shadow:0 12px 32px rgba(0,0,0,.12);font-family:Manrope,sans-serif";
  b.innerHTML = '<span class="material-symbols-outlined" style="color:#c2410c">verified_user</span>' +
    '<p style="flex:1;margin:0;font-size:.88rem;color:#1a1c1c"><b>Double authentification obligatoire le ' +
    _btEscapeHtml(d[2] + "/" + d[1] + "/" + d[0]) + ".</b> Activez-la maintenant (2 minutes, une application gratuite).</p>" +
    '<button type="button" data-mfa-go style="background:#c2410c;color:#fff;border:none;border-radius:9999px;padding:10px 16px;font-weight:800;cursor:pointer;white-space:nowrap">Activer</button>' +
    '<button type="button" data-mfa-later aria-label="Plus tard" style="background:none;border:none;color:#6f7a70;cursor:pointer;font-size:1.2rem">×</button>';
  document.body.appendChild(b);
  b.querySelector("[data-mfa-go]").addEventListener("click", function () { btMfaActivate().catch(function () {}); });
  b.querySelector("[data-mfa-later]").addEventListener("click", function () { b.remove(); });
}

// ── Sécurité du compte : double authentification + appareils connectés (lot 4) ──
// Pour tous les rôles (menu du compte, paramètres des tableaux de bord, en-tête du back-office).
function _btDevice(ua) {
  ua = String(ua || "");
  var os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone / iPad"
    : /Windows/i.test(ua) ? "Windows" : /Mac OS X|Macintosh/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "";
  var br = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  var mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return { label: [br, os].filter(Boolean).join(" sur ") || "Appareil inconnu", icon: mobile ? "smartphone" : "computer" };
}
function _btAgo(iso) {
  if (!iso) return "";
  var s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "actif à l'instant";
  if (s < 3600) return "actif il y a " + Math.round(s / 60) + " min";
  if (s < 86400) return "actif il y a " + Math.round(s / 3600) + " h";
  return "actif le " + new Date(iso).toLocaleDateString("fr-FR");
}
// Liste de sessions → HTML (boutons câblés par l'appelant via data-sid)
function btSessionsHtml(list) {
  if (!list || !list.length) return '<p style="color:#6f7a70;font-size:.88rem">Aucune session ouverte.</p>';
  return list.map(function (x) {
    var d = _btDevice(x.user_agent);
    return '<div style="display:flex;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid #f0f0f0">' +
      _btIcon(d.icon, 22, "#00502c") +
      '<div style="flex:1;min-width:0"><p style="margin:0;font-weight:800;font-size:.9rem;color:#1a1c1c">' + _btEscapeHtml(d.label) +
      (x.current ? ' <span style="background:#9df6b9;color:#00210f;border-radius:9999px;padding:2px 8px;font-size:.7rem;margin-left:4px">Cet appareil</span>' : "") +
      (x.two_factor ? ' <span style="background:#ede9fe;color:#5b21b6;border-radius:9999px;padding:2px 8px;font-size:.7rem;margin-left:4px">avec code</span>' : "") +
      '</p><p style="margin:2px 0 0;font-size:.78rem;color:#6f7a70">' + _btEscapeHtml(_btAgo(x.last_used_at)) +
      (x.ip ? " · IP " + _btEscapeHtml(x.ip) : "") + " · ouverte le " + _btEscapeHtml(x.created_at ? new Date(x.created_at).toLocaleDateString("fr-FR") : "—") + "</p></div>" +
      '<button type="button" data-sid="' + _btEscapeHtml(x.id) + '" style="background:#fef2f2;color:#b91c1c;border:none;border-radius:9999px;padding:8px 12px;font-weight:800;font-size:.78rem;cursor:pointer;white-space:nowrap">' +
      (x.current ? "Me déconnecter" : "Déconnecter") + "</button></div>";
  }).join("");
}

// Petite fenêtre « code de l'application » (désactivation, nouveaux codes de secours)
function _btAskCode(title, text, allowRecovery) {
  return new Promise(function (resolve, reject) {
    var ov = _btMfaDialog("<h3>" + _btEscapeHtml(title) + "</h3>" +
      '<p style="color:#3f4941;font-size:.9rem;line-height:1.5;margin-bottom:16px">' + _btEscapeHtml(text) + "</p>" + _btMfaCodeField +
      '<div class="bt-g2"><button type="button" class="bt-btn-outline" data-mfa-cancel>Annuler</button>' +
      '<button type="button" class="bt-btn-primary" data-mfa-ok>Valider</button></div>');
    var input = ov.querySelector("#bt-mfa-code");
    input.focus();
    function ok() {
      var c = input.value.trim();
      if (!/^\d{6}$/.test(c) && !(allowRecovery && /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(c))) {
        _btMfaErr(ov, "Saisissez les 6 chiffres affichés par l'application."); return;
      }
      ov.remove(); resolve(c);
    }
    ov.querySelector("[data-mfa-ok]").addEventListener("click", ok);
    input.addEventListener("keydown", function (ev) { if (ev.key === "Enter") ok(); });
    ov.querySelector("[data-mfa-cancel]").addEventListener("click", function () { ov.remove(); reject(new Error("annulé")); });
  });
}

// ── ADRESSE E-MAIL : AJOUT, CHANGEMENT, CONFIRMATION PAR CODE (lot V) ──
// L'adresse confirmée (user.email) reçoit billets, « PIN oublié » et alertes ; une nouvelle adresse
// attend son code (user.email_pending). Changement : PIN exigé, ancienne adresse prévenue.
function _btEmailMaj(r) {
  var u = btAuth.getUser() || {};
  if (r) { u.email = r.email || null; u.email_pending = r.email_pending || null; u.email_confirmed = !!r.email; }
  btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), u);
  document.querySelectorAll("[data-bt-email-field]").forEach(function (el) { btEmailField(el.id); });
  btEmailBanner();
  return u;
}
function btShowEmail() {
  var u = btAuth.getUser() || {};
  var esc = _btEscapeHtml;
  var attente = u.email_pending
    ? '<div class="bt-field" style="background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:12px">' +
      '<p class="text-sm" style="margin:0 0 8px 0">Code envoyé à <b>' + esc(u.email_pending) + "</b> (valable 30 min).</p>" +
      '<input class="bt-input" id="em-code" inputmode="numeric" maxlength="6" placeholder="Code à 6 chiffres">' +
      '<button class="bt-btn-primary" id="em-verify" style="margin-top:8px">Confirmer l\'adresse</button>' +
      '<div style="display:flex;gap:8px;margin-top:8px"><button class="bt-btn-outline" id="em-resend">Renvoyer le code</button>' +
      '<button class="bt-btn-outline" id="em-cancel">Annuler</button></div></div>'
    : "";
  var ov = btModal(
    "<h3>Adresse e-mail</h3>" +
      '<p class="text-sm" style="margin-bottom:12px">' +
      (u.email ? "Adresse confirmée : <b>" + esc(u.email) + "</b>" : "Aucune adresse confirmée.") +
      "<br><span class=\"text-xs\">Elle reçoit vos billets, vos codes « PIN oublié » et les alertes de sécurité.</span></p>" +
      attente +
      '<p class="text-xs font-bold uppercase tracking-widest text-outline mb-2" style="margin-top:12px">' +
      (u.email ? "Changer d'adresse" : "Ajouter une adresse") + "</p>" +
      '<div class="bt-field"><input class="bt-input" id="em-new" type="email" placeholder="nouvelle@adresse.com"></div>' +
      '<div class="bt-field"><input class="bt-input" id="em-pin" type="password" inputmode="numeric" maxlength="6" placeholder="Votre code PIN"></div>' +
      '<button class="bt-btn-outline" id="em-change">Recevoir un code</button>',
  );
  function occupe(btn, fn) {
    return async function () {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch (e) { btToast(e.message || "Erreur", "error"); }
      btn.disabled = false;
    };
  }
  var bChange = document.getElementById("em-change");
  bChange.onclick = occupe(bChange, async function () {
    var r = await btApi.post("/auth/email/change", {
      email: document.getElementById("em-new").value.trim(),
      pin: document.getElementById("em-pin").value.trim(),
    });
    _btEmailMaj(r); btToast(r.message || "Code envoyé.", "success"); ov.remove(); btShowEmail();
  });
  var bVerify = document.getElementById("em-verify");
  if (bVerify) bVerify.onclick = occupe(bVerify, async function () {
    var r = await btApi.post("/auth/email/verify", { code: document.getElementById("em-code").value.trim() });
    _btEmailMaj(r); btToast("Adresse confirmée.", "success"); ov.remove();
  });
  var bResend = document.getElementById("em-resend");
  if (bResend) bResend.onclick = occupe(bResend, async function () {
    var r = await btApi.post("/auth/email/resend", {});
    btToast(r.message || "Code renvoyé.", "success");
  });
  var bCancel = document.getElementById("em-cancel");
  if (bCancel) bCancel.onclick = occupe(bCancel, async function () {
    var r = await btApi.delete("/auth/email/pending");
    _btEmailMaj(r); ov.remove(); btShowEmail();
  });
}
// Champ « email » des écrans Paramètres : lecture seule + état + bouton (l'adresse ne se modifie plus
// dans le formulaire de profil).
function btEmailField(id) {
  var input = document.getElementById(id);
  if (!input) return;
  var u = btAuth.getUser() || {};
  input.readOnly = true;
  input.setAttribute("data-bt-email-field", "1");
  input.value = u.email || u.email_pending || "";
  var box = document.getElementById(id + "-etat");
  if (!box) {
    box = document.createElement("div");
    box.id = id + "-etat";
    box.className = "flex items-center justify-between gap-2 mt-2";
    input.insertAdjacentElement("afterend", box);
  }
  var etat = u.email_pending
    ? '<span class="text-xs font-bold text-amber-700">À confirmer : code envoyé à ' + _btEscapeHtml(u.email_pending) + "</span>"
    : u.email ? '<span class="text-xs font-bold text-green-700">Adresse confirmée</span>'
    : '<span class="text-xs font-bold text-gray-500">Aucune adresse</span>';
  box.innerHTML = etat + '<button type="button" class="text-xs font-bold text-primary underline shrink-0">' +
    (u.email_pending ? "Saisir le code" : u.email ? "Changer" : "Ajouter") + "</button>";
  box.querySelector("button").onclick = btShowEmail;
}
// Bandeau en tête des tableaux de bord : adresse à confirmer
function btEmailBanner() {
  var u = btAuth.getUser() || {};
  var old = document.getElementById("bt-email-banner");
  // Lot J : organisateur sans adresse → ni paiements, ni résumés, ni alertes
  var orgaSans = !u.email && !u.email_pending && (u.role === "organizer" || u.role === "organisation");
  if (orgaSans) {
    var bo = old || document.createElement("div");
    bo.id = "bt-email-banner";
    bo.className = "mx-4 md:mx-8 mt-4 mb-2 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3";
    bo.innerHTML = '<p class="text-sm text-amber-900"><b>Ajoutez votre adresse e-mail.</b> Elle est nécessaire pour demander vos paiements ' +
      "et recevoir le résumé de vos ventes, les avis de versement et les alertes de sécurité.</p>" +
      '<button type="button" class="shrink-0 px-4 py-2 rounded-xl bg-amber-600 text-white font-bold text-sm">Ajouter</button>';
    bo.querySelector("button").onclick = btShowEmail;
    if (!old) (document.querySelector("main") || document.body).insertBefore(bo, (document.querySelector("main") || document.body).firstChild);
    return;
  }
  if (!u.email_pending) { if (old) old.remove(); return; }
  var main = document.querySelector("main") || document.body;
  var b = old || document.createElement("div");
  b.id = "bt-email-banner";
  b.className = "mx-4 md:mx-8 mt-4 mb-2 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3";
  b.innerHTML = '<p class="text-sm text-amber-900"><b>Confirmez votre adresse e-mail.</b> Un code a été envoyé à ' +
    _btEscapeHtml(u.email_pending) + ". Sans confirmation, le « PIN oublié » ne fonctionne pas.</p>" +
    '<button type="button" class="shrink-0 px-4 py-2 rounded-xl bg-amber-600 text-white font-bold text-sm">Saisir le code</button>';
  b.querySelector("button").onclick = btShowEmail;
  if (!old) main.insertBefore(b, main.firstChild);
}

function btShowSecurity() {
  var ov = _btMfaDialog('<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
    '<h3 style="margin:0">Sécurité du compte</h3><button type="button" data-sec-close aria-label="Fermer" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:#6f7a70">×</button></div>' +
    '<p class="bt-label" style="margin-top:18px">Double authentification</p><div data-sec-2fa style="margin-bottom:22px;color:#6f7a70;font-size:.88rem">Chargement…</div>' +
    '<p class="bt-label">Appareils connectés</p><div data-sec-dev style="color:#6f7a70;font-size:.88rem">Chargement…</div>' +
    '<button type="button" data-sec-others class="bt-btn-outline" style="margin-top:14px">Déconnecter tous les autres appareils</button>');
  ov.querySelector("[data-sec-close]").addEventListener("click", function () { ov.remove(); });
  ov.addEventListener("click", function (e) { if (e.target === ov) ov.remove(); });

  function show2fa(me) {
    var tf = me.two_factor || {}, box = ov.querySelector("[data-sec-2fa]"), team = me.role === "admin" || me.role === "staff";
    var html;
    if (tf.enabled) {
      html = '<p style="margin:0 0 10px;color:#1a1c1c"><b style="color:#00502c">Activée.</b> Un code de votre application est demandé à chaque connexion. ' +
        "Codes de secours restants : <b>" + Number(tf.recovery_left || 0) + "</b>.</p>" +
        '<div class="bt-g2"><button type="button" class="bt-btn-outline" data-sec-codes>Nouveaux codes de secours</button>' +
        (team ? '<span style="align-self:center;font-size:.78rem;color:#6f7a70">Obligatoire pour l\'équipe</span>'
              : '<button type="button" class="bt-btn-outline" data-sec-off style="color:#b91c1c">Désactiver</button>') + "</div>";
    } else {
      html = '<p style="margin:0 0 10px;color:#1a1c1c">' + (tf.required ? "<b>Obligatoire</b> pour votre compte." :
        tf.deadline ? "<b>Obligatoire à partir du " + _btEscapeHtml(tf.deadline.split("-").reverse().join("/")) + ".</b>" :
        "Recommandée : protège votre compte même si votre PIN est découvert" + (me.role === "organizer" || me.role === "organisation" ? " (et vos retraits)" : "") + ".") +
        " Un code de votre téléphone sera demandé à chaque connexion.</p>" +
        '<button type="button" class="bt-btn-primary" data-sec-on>Activer la double authentification</button>';
    }
    box.innerHTML = html;
    var on = box.querySelector("[data-sec-on]"), off = box.querySelector("[data-sec-off]"), codes = box.querySelector("[data-sec-codes]");
    if (on) on.addEventListener("click", function () {
      ov.remove();
      btMfaActivate().then(function () { btShowSecurity(); }).catch(function () {});
    });
    if (off) off.addEventListener("click", function () {
      _btAskCode("Désactiver la double authentification", "Saisissez un code de votre application (ou un code de secours) pour confirmer.", true)
        .then(function (c) { return btApi.post("/auth/2fa/disable", { code: c }); })
        .then(function () { btToast("Double authentification désactivée."); load(); })
        .catch(function (e) { if (e && e.message !== "annulé") btToast(e.message || "Erreur", "error"); });
    });
    if (codes) codes.addEventListener("click", function () {
      _btAskCode("Nouveaux codes de secours", "Les anciens codes ne fonctionneront plus. Saisissez un code de votre application pour confirmer.", false)
        .then(function (c) { return btApi.post("/auth/2fa/recovery-codes", { code: c }); })
        .then(function (out) {
          var o2 = _btMfaDialog("");
          _btMfaRecovery(o2, out.recovery_codes || [], function () { load(); });
        })
        .catch(function (e) { if (e && e.message !== "annulé") btToast(e.message || "Erreur", "error"); });
    });
  }

  function showDevices(list) {
    var box = ov.querySelector("[data-sec-dev]");
    box.innerHTML = btSessionsHtml(list);
    ov.querySelector("[data-sec-others]").style.display = list.filter(function (x) { return !x.current; }).length ? "" : "none";
    box.querySelectorAll("[data-sid]").forEach(function (b) {
      b.addEventListener("click", function () {
        var cur = list.some(function (x) { return x.id === b.getAttribute("data-sid") && x.current; });
        b.disabled = true;
        btApi.delete("/auth/sessions/" + encodeURIComponent(b.getAttribute("data-sid")))
          .then(function () { if (cur) { btAuth.logout(); return; } btToast("Appareil déconnecté."); load(); })
          .catch(function (e) { b.disabled = false; btToast(e.message || "Erreur", "error"); });
      });
    });
  }

  function load() {
    btApi.get("/auth/me").then(show2fa).catch(function () { ov.querySelector("[data-sec-2fa]").textContent = "Indisponible."; });
    btApi.get("/auth/sessions").then(showDevices).catch(function () { ov.querySelector("[data-sec-dev]").textContent = "Indisponible."; });
  }
  ov.querySelector("[data-sec-others]").addEventListener("click", function () {
    var btn = this; btn.disabled = true;
    btApi.post("/auth/sessions/revoke-others", {})
      .then(function (r) { btToast((r.revoked || 0) + " appareil(s) déconnecté(s)."); btn.disabled = false; load(); })
      .catch(function (e) { btn.disabled = false; btToast(e.message || "Erreur", "error"); });
  });
  load();
}

// Actions data-on-* des gabarits de ce fichier. btAuth : seulement logout (pas tout l'objet).
btActions({
  btAuth: { logout: function () { return btAuth.logout(); } },
  btToggleAccountMenu: btToggleAccountMenu,
  btShowTickets: btShowTickets,
  btShowFavorites: btShowFavorites,
  btShowSettings: btShowSettings,
  btShowFeedback: btShowFeedback,
  btShowSecurity: btShowSecurity,
  btShowEmail: btShowEmail,
});
btActionsLazy({
  btSetStar: function () { return window.btSetStar; },
  // Déclarée par chaque page publique (menu mobile) ; absente ailleurs
  toggleMobileMenu: function () { return typeof toggleMobileMenu === "function" ? toggleMobileMenu : undefined; },
});

console.log("[BT] bt-api.js v4 — Design Stitch");

// Session existante : réhydratation (mode cookie) ou mise à niveau (ancien mode) dès le
// chargement ; menus re-rendus avec le profil complet. Ancienne clé du PIN oublié : effacée.
try { localStorage.removeItem("bt_reset_email"); } catch (e) {}
if (btAuth.mode()) btAuth.ready();
