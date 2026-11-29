// Extrait de inscription.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
(function () {
  "use strict";
  var host = location.hostname, local = host === "localhost" || host === "127.0.0.1";
  var API = local ? location.protocol + "//" + host + ":8000" : "https://api.goevent.africa";
  // /r/<lien> (rewrite Vercel), alias court /<lien> (ex. /fonej), ?s=<lien> en local
  var m = location.pathname.match(/^\/r\/([a-z0-9-]{3,40})\/?$/) || location.pathname.match(/^\/([a-z0-9-]{3,40})\/?$/);
  var slug = m ? m[1] : (new URLSearchParams(location.search).get("s") || "").toLowerCase();
  var KEY = "goevent_signup:" + slug;
  var $ = function (id) { return document.getElementById(id); };
  var info = null;
  var CLOSED = {
    closed: "Les inscriptions sont fermées.",
    ended: "Les inscriptions sont terminées.",
    inactive: "Les inscriptions ne sont pas encore ouvertes. Revenez un peu plus tard sur ce lien.",
    full: "Complet : il n'y a plus de place disponible."
  };
  var ICON = {
    date: "M7 2h2v2h6V2h2v2h3v18H4V4h3V2Zm11 8H6v10h12V10Z",
    place: "M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z",
    host: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5Z"
  };

  // Pass obtenus sur ce téléphone (jusqu'à 3 personnes par numéro)
  function stored() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "null");
      return Array.isArray(v) ? v : (v && v.token ? [v] : []);
    } catch (e) { return []; }
  }
  function store(list) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-6))); } catch (e) {} }
  function passHref(token) { return local ? "invitation.html?t=" + encodeURIComponent(token) : "/i/" + encodeURIComponent(token); }

  function svg(path) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "currentColor"); s.setAttribute("aria-hidden", "true");
    p.setAttribute("d", path); s.appendChild(p); return s;
  }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function row(icon, title, small) {
    var d = el("div"), t = el("span");
    t.appendChild(el("b", null, title));
    if (small) t.appendChild(el("small", null, small));
    d.append(svg(ICON[icon]), t);
    return d;
  }
  function fillRows(box, p) {
    box.replaceChildren();
    var w = p.when || {};
    if (w.days) box.appendChild(row("date", w.days, [w.hours, p.multi_session ? "un pass valable à chaque séance" : ""].filter(Boolean).join(" · ")));
    if (p.location) box.appendChild(row("place", p.location));
    if (p.host_label) box.appendChild(row("host", p.host_label, "Organisateur"));
  }
  function fillDesc(box, text) {
    box.replaceChildren();
    String(text || "").split(/\n+/).map(function (t) { return t.trim(); }).filter(Boolean)
      .forEach(function (t) { box.appendChild(el("p", null, t)); });
    return box.children.length > 0;
  }

  function render(p) {
    $("loading").classList.add("hidden");
    $("page").classList.remove("hidden");
    document.title = "Inscription · " + (p.event_title || "GoEvent");
    $("days").textContent = String(p.retention_days || 30);
    $("recap-title").textContent = p.event_title || "";
    $("poster-lg-title").textContent = (p.event_title || "") + " · Pass " + String(p.category || "").toLowerCase();
    $("recap-tag").textContent = p.category || "";
    fillRows($("recap-rows"), p);
    fillRows($("about-rows"), p);
    var hasDesc = fillDesc($("recap-desc"), p.description);
    fillDesc($("about-desc"), p.description);
    $("recap-about").classList.toggle("hidden", !hasDesc);
    $("about-desc-col").classList.toggle("hidden", !hasDesc);
    $("about-lg").classList.toggle("nodesc", !hasDesc);
    if (p.cover_url) {
      document.body.classList.add("has-cover");
      $("thumb-img").src = p.cover_url; $("poster-lg-img").src = p.cover_url; $("lb-img").src = p.cover_url;
    } else {
      $("thumb-img").src = "/icons/event-default.svg"; $("thumb-em").classList.add("hidden");
      $("thumb").disabled = true; $("thumb").style.cursor = "default";
    }
    if (p.multi_session && p.when && p.when.days) $("ok-sub").textContent = "Présentez votre pass à l'entrée, à chaque séance (" + p.when.days + ").";
    renderMine();
    showState();
  }
  function renderMine() {
    var list = stored(), box = $("mine");
    box.replaceChildren();
    box.classList.toggle("hidden", !list.length);
    if (!list.length) return;
    box.appendChild(el("b", null, list.length > 1 ? "Inscrits depuis ce téléphone" : "Vous êtes inscrit(e) depuis ce téléphone"));
    list.forEach(function (v) {
      var r = el("div", "p"); r.appendChild(el("span", null, v.guest_name || ""));
      var a = el("a", null, "Voir le pass"); a.href = passHref(v.token); r.appendChild(a);
      box.appendChild(r);
    });
    box.appendChild(el("small", null, "Vous pouvez inscrire jusqu'à " + ((info && info.max_per_phone) || 3) + " personnes avec un même numéro, chacune à son nom."));
  }
  function showState() {
    var open = info.state === "open";
    $("form").classList.toggle("hidden", !open);
    $("closed").classList.toggle("hidden", open);
    if (!open) $("closed").textContent = CLOSED[info.state] || CLOSED.closed;
  }
  function error(msg) { var e = $("error"); e.textContent = msg; e.classList.remove("hidden"); e.scrollIntoView({ block: "center", behavior: "smooth" }); }
  function openOv(id) { $(id).classList.add("on"); document.body.style.overflow = "hidden"; }
  function closeOv(id) { $(id).classList.remove("on"); document.body.style.overflow = ""; }

  function success(v) {
    $("ok-name").textContent = v.guest_name || "";
    $("ok-tag").textContent = v.category || "";
    $("ok-kind").textContent = "Pass " + String(v.category || "d'entrée").toLowerCase();
    $("ok-pass").href = passHref(v.token);
    $("ok-wa").classList.toggle("hidden", !v.wa_url);
    if (v.wa_url) $("ok-wa").href = v.wa_url;
    openOv("ov-ok");
  }
  $("ok-another").addEventListener("click", function () {
    closeOv("ov-ok"); $("form").reset(); $("error").classList.add("hidden"); renderMine(); $("name").focus();
  });
  $("ov-ok").addEventListener("click", function (e) { if (e.target === this) { closeOv("ov-ok"); renderMine(); } });
  $("ok-share").addEventListener("click", function () {
    var url = (info && info.share_url) || location.href.split("?")[0];
    var text = "Inscris-toi gratuitement à " + ((info && info.event_title) || "l'événement") + " :";
    // Le partage du téléphone ajoute lui-même le lien après le texte (sinon il apparaît deux fois)
    if (navigator.share) { navigator.share({ title: info && info.event_title, text: text, url: url }).catch(function () {}); return; }
    window.open("https://api.whatsapp.com/send?text=" + encodeURIComponent(text + " " + url), "_blank", "noopener");
  });
  Array.prototype.forEach.call(document.querySelectorAll(".js-zoom"), function (b) {
    b.addEventListener("click", function () { if (info && info.cover_url) openOv("ov-poster"); });
  });
  $("ov-poster").addEventListener("click", function () { closeOv("ov-poster"); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeOv("ov-poster"); } });

  $("form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    $("error").classList.add("hidden");
    var name = $("name").value.trim(), raw = $("phone").value.trim();
    // 8 chiffres = Centrafrique (+236 affiché) ; « + » ou « 00 » = numéro international tel quel
    var phone = /^(\+|00)/.test(raw) ? raw : raw.replace(/\D/g, "");
    if (name.length < 2) { error("Indiquez votre nom complet."); $("name").focus(); return; }
    if (phone.replace(/\D/g, "").length < 8) { error("Indiquez votre numéro de téléphone (8 chiffres)."); $("phone").focus(); return; }
    if (!$("consent").checked) { error("Cochez la case d'accord pour recevoir votre pass."); return; }
    var btn = $("submit"); btn.disabled = true; $("submit-txt").textContent = "Inscription en cours…";
    fetch(API + "/invitations/signup/" + encodeURIComponent(slug), {
      method: "POST", credentials: "omit", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full_name: name, phone: phone, consent: true, website: $("website").value || null })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; });
    }).then(function (res) {
      if (res.ok) {
        var v = { token: res.d.token, guest_name: res.d.guest_name, category: res.d.category, wa_url: res.d.wa_url };
        var list = stored().filter(function (x) { return x.token !== v.token; }); list.push(v); store(list);
        success(v); return;
      }
      var msg = typeof res.d.detail === "string" ? res.d.detail : null;
      if (res.status === 422 || !msg) msg = "Vérifiez votre nom et votre numéro, puis réessayez.";
      if (res.status === 409 && /Complet|fermées|terminées|pas encore/.test(msg)) {
        info.state = /Complet/.test(msg) ? "full" : "closed"; showState(); $("closed").textContent = msg; return;
      }
      error(msg);
    }).catch(function () {
      error("Connexion impossible. Vérifiez votre connexion internet et réessayez.");
    }).then(function () { btn.disabled = false; $("submit-txt").textContent = "Recevoir mon pass gratuit"; });
  });

  function fail() { $("loading").classList.add("hidden"); $("notfound").classList.remove("hidden"); }
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) { fail(); return; }
  fetch(API + "/invitations/signup/" + encodeURIComponent(slug), { cache: "no-store", credentials: "omit" })
    .then(function (r) { if (r.status === 404) throw new Error("404"); if (!r.ok) throw new Error("net"); return r.json(); })
    .then(function (p) { info = p; render(p); })
    .catch(function (e) {
      if (e.message === "404") { fail(); return; }
      var list = stored();
      if (list.length) {   // hors connexion : on garde l'accès aux pass déjà obtenus
        info = { state: "closed", max_per_phone: 3 };
        render({ event_title: "Votre inscription", category: list[0].category, retention_days: 30 });
        $("closed").textContent = "Pas de connexion : vos pass restent accessibles ci-dessus.";
      } else {
        $("loading").textContent = "Connexion impossible. Vérifiez votre connexion internet puis rechargez la page.";
      }
    });
})();
