// Extrait de invitations.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
(function () {
  "use strict";
  var API = (typeof BT_API !== "undefined" && BT_API) || "https://api.goevent.africa";
  var $ = function (id) { return document.getElementById(id); };
  var nf = function (n) { return Number(n || 0).toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " "); };
  var fcfa = function (n) { return nf(n) + " FCFA"; };
  // Attribution commerciale : ?ref=<CODE> (lettres, chiffres, tiret, 20 max), sinon ignoré. URL et message uniquement.
  var REF = (new URLSearchParams(location.search).get("ref") || "").trim();
  if (!/^[A-Za-z0-9-]{1,20}$/.test(REF)) REF = "";

  function waNumber() {
    var pick = function (id) { var m = /^https:\/\/wa\.me\/(\d{8,15})$/.exec(($(id) && $(id).getAttribute("href")) || ""); return m ? m[1] : ""; };
    return pick("wa-inv") || pick("wa-global");
  }
  function frDate(v) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || ""); return m ? m[3] + "/" + m[2] + "/" + m[1] : ""; }
  function message(extra) {
    var type = $("q-type").value, date = frDate($("q-date").value), n = parseInt($("q-count").value, 10);
    var count = extra && extra.size ? extra.size + " invités" : (n > 0 ? n + " invités" : "[nombre d'invités]");
    var t = "Bonjour GoEvent, je souhaite un devis pour des invitations : " + (type || "[type d'événement]") + ", " +
            (date || "[date]") + ", " + count + ".";
    if (extra && extra.formula) t += " Formule : " + extra.formula + (extra.size ? " (" + extra.size + " personnes)" : "") + ".";
    if (REF) t += " Réf. : " + REF;
    return t;
  }
  function waHref(extra) {
    var num = waNumber();
    return num ? "https://api.whatsapp.com/send?phone=" + num + "&text=" + encodeURIComponent(message(extra)) : "partenaire.html#contact";
  }
  function refreshLinks() {
    var main = waHref(null);
    // Tous les boutons « Demander un devis » ouvrent WhatsApp avec le message prérempli (champs du formulaire si remplis)
    var ctas = document.querySelectorAll("a.js-wa");
    for (var k = 0; k < ctas.length; k++) {
      ctas[k].setAttribute("href", main);
      if (main.indexOf("https://") === 0) { ctas[k].setAttribute("target", "_blank"); ctas[k].setAttribute("rel", "noopener"); }
    }
    var packs = document.querySelectorAll("[data-pack-size]");
    for (var i = 0; i < packs.length; i++) {
      packs[i].setAttribute("href", waHref({ formula: packs[i].getAttribute("data-formula"), size: packs[i].getAttribute("data-pack-size") }));
    }
  }
  if (REF) { $("q-ref").textContent = "Référence de votre conseiller : " + REF; $("q-ref").classList.remove("hidden"); }
  ["q-type", "q-date", "q-count"].forEach(function (id) { $(id).addEventListener("input", refreshLinks); $(id).addEventListener("change", refreshLinks); });
  if (window.MutationObserver) {
    new MutationObserver(refreshLinks).observe($("wa-inv"), { attributes: true });
    new MutationObserver(refreshLinks).observe($("wa-global"), { attributes: true });
  }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function icon(name, cls) { var s = el("span", "material-symbols-outlined " + (cls || ""), name); s.setAttribute("aria-hidden", "true"); return s; }
  function unitLabel(o) { return o.unit === "flat" ? "forfait" : "par " + (o.unit_label || (o.unit === "per_page" ? "page" : "unité")); }
  var FEATS = { onsite_agents: "Agents GoEvent à l'entrée", track_link: "Suivi des arrivées en direct", team_sends: "Envoi des pass par notre équipe" };

  function render(c) {
    var box = $("plans");
    box.innerHTML = "";
    var formulas = c.formulas || [];
    formulas.forEach(function (f) {
      var packs = (c.packs || []).filter(function (p) { return p.formula_id === f.id; }).sort(function (a, b) { return a.size - b.size; });
      if (!packs.length) return;
      var priced = packs.filter(function (p) { return !p.on_quote && p.price_fcfa != null; });
      var card = el("article", "plan bg-white rounded-3xl p-6 md:p-8 shadow-sm flex flex-col border " +
        (f.badge ? "border-primary ring-2 ring-primary/15 shadow-lg shadow-primary/10" : "border-gray-100"));
      var head = el("div", "flex flex-wrap items-center gap-2");
      head.appendChild(el("h3", "font-headline font-extrabold text-2xl text-gray-900", f.name));
      if (f.badge) head.appendChild(el("span", "bg-secondary-container text-on-secondary-container text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full", f.badge));
      card.appendChild(head);
      if (priced.length) {
        var from = el("p", "mt-2 text-sm text-on-surface-variant", "À partir de ");
        from.appendChild(el("span", "font-headline font-extrabold text-2xl text-primary", fcfa(Math.min.apply(null, priced.map(function (p) { return p.price_fcfa; })))));
        card.appendChild(from);
      }
      if (f.description) card.appendChild(el("p", "mt-3 text-on-surface-variant text-sm leading-relaxed", f.description));
      var items = (f.included || []).slice();
      if (!items.length) Object.keys(FEATS).forEach(function (k) { if (f[k]) items.push(FEATS[k]); });
      if (items.length) {
        var ul = el("ul", "mt-4 space-y-2 text-sm");
        items.forEach(function (t) { var li = el("li", "flex gap-2"); li.appendChild(icon("check", "text-primary text-lg leading-5")); li.appendChild(el("span", "", t)); ul.appendChild(li); });
        card.appendChild(ul);
      }
      var list = el("div", "mt-6 divide-y divide-gray-100 border-t border-gray-100");
      packs.forEach(function (p) {
        var row = el("div", "pk flex items-center gap-3 py-3");
        var l = el("div", "flex-1 min-w-0");
        l.appendChild(el("p", "font-bold text-gray-900 text-sm md:text-base", p.name ? p.name : nf(p.size) + " personnes"));
        var sub = p.name ? nf(p.size) + " personnes" : "";
        if (p.valid_until) sub += (sub ? " · " : "") + "offre valable jusqu'au " + new Date(p.valid_until + (/[zZ]$/.test(p.valid_until) ? "" : "Z")).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "numeric", month: "long" });
        if (sub) l.appendChild(el("p", "text-xs text-on-surface-variant", sub));
        l.appendChild(el("p", "pk-p font-headline font-extrabold text-primary", p.on_quote || p.price_fcfa == null ? "Sur devis" : fcfa(p.price_fcfa)));
        row.appendChild(l);
        var a = el("a", "shrink-0 px-4 py-2 rounded-full border-2 border-primary text-primary text-xs font-bold hover:bg-emerald-50 transition-colors", "Demander ce pack");
        a.setAttribute("data-formula", f.name);
        a.setAttribute("data-pack-size", String(p.size));
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener");
        row.appendChild(a);
        list.appendChild(row);
      });
      card.appendChild(list);
      box.appendChild(card);
    });
    if (!box.children.length) { box.classList.add("hidden"); $("plans-error").classList.remove("hidden"); }
    var opts = c.options || [];
    if (opts.length) {
      var ob = $("options"), names = {};
      ob.innerHTML = "";
      formulas.forEach(function (f) { names[f.id] = f.name; });
      opts.forEach(function (o) {
        var r = el("div", "bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1");
        var l = el("div", "min-w-0 flex-1");
        l.appendChild(el("p", "font-bold text-gray-900", o.name));
        var meta = (o.description ? o.description + " · " : "") + (o.formula_ids || []).map(function (id) { return names[id]; }).filter(Boolean).join(", ");
        if (meta) l.appendChild(el("p", "text-xs text-on-surface-variant", meta));
        r.appendChild(l);
        r.appendChild(el("p", "font-headline font-extrabold text-primary text-right", fcfa(o.price_fcfa) + " " + unitLabel(o)));
        ob.appendChild(r);
      });
      $("options-box").classList.remove("hidden");
    }
    var v = c.vat || {};
    $("vat-note").textContent = v.enabled ? (v.prices_include_vat ? "Prix TTC." : "Prix HT, TVA " + String(v.rate).replace(".", ",") + " % en sus.") : "";
    refreshLinks();
  }
  function fail() {
    $("plans").innerHTML = "";
    $("plans").classList.add("hidden");
    $("plans-error").classList.remove("hidden");
  }
  var ctrl = window.AbortController ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 10000) : null;
  fetch(API + "/invitations/catalog", { credentials: "omit", signal: ctrl ? ctrl.signal : undefined })
    .then(function (r) { if (timer) clearTimeout(timer); if (!r.ok) throw new Error("http"); return r.json(); })
    .then(render).catch(fail);

  // FAQ : une question remplacée par « - » dans le back-office est masquée (5 questions maximum)
  function tidyFaq() {
    var items = document.querySelectorAll("#faq details");
    for (var i = 0; i < items.length; i++) {
      var q = items[i].querySelector("summary [data-cms]"), t = q ? q.textContent.trim() : "";
      items[i].classList.toggle("hidden", !t || t === "-" || t === "—");
    }
  }
  if (window.MutationObserver) new MutationObserver(tidyFaq).observe($("faq"), { childList: true, subtree: true, characterData: true });
  refreshLinks();
  tidyFaq();
})();
