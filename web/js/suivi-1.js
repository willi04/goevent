// Extrait de suivi.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
(function () {
  "use strict";
  var host = location.hostname;
  var API = (host === "localhost" || host === "127.0.0.1") ? location.protocol + "//" + host + ":8000" : "https://api.goevent.africa";
  var m = location.pathname.match(/\/suivi\/([A-Za-z0-9_-]{20,64})/);
  var token = m ? m[1] : new URLSearchParams(location.search).get("t");
  var $ = function (id) { return document.getElementById(id); };
  var nf = function (n) { return Number(n || 0).toLocaleString("fr-FR"); };
  var timer = null;
  function line(name, value, pct, sub, cls) {
    var r = document.createElement("div"); r.className = "row";
    var n = document.createElement("span"); n.className = "n " + (cls || ""); n.textContent = name;
    if (sub) { var s = document.createElement("span"); s.className = "sub"; s.textContent = " " + sub; n.appendChild(s); }
    var v = document.createElement("span"); v.className = "v"; v.textContent = value;
    r.append(n, v);
    if (pct != null) { var m = document.createElement("div"); m.className = "mini"; var i = document.createElement("i"); i.style.width = Math.min(100, pct) + "%"; m.appendChild(i); r.appendChild(m); }
    return r;
  }
  // Séances et catégories : chiffres uniquement (textContent), aucun nom d'invité
  function renderLists(d) {
    var ss = d.sessions || [], cs = d.categories || [];
    $("sec-sessions").classList.toggle("hidden", ss.length < 2);
    $("sessions").replaceChildren.apply($("sessions"), ss.map(function (x) {
      return line(x.label, nf(x.entered) + " / " + nf(d.expected), d.expected ? x.entered / d.expected * 100 : 0,
                  (x.current ? "en cours" : "") + (x.reentries ? (x.current ? " · " : "") + nf(x.reentries) + " retour(s)" : ""), x.current ? "cur" : "");
    }));
    $("sec-cats").classList.toggle("hidden", cs.length < 2);
    $("cats-title").textContent = "Par catégorie" + (d.session ? " · " + d.session : "");
    $("cats").replaceChildren.apply($("cats"), cs.map(function (x) {
      return line(x.category, nf(x.entered) + " / " + nf(x.expected), x.expected ? x.entered / x.expected * 100 : 0);
    }));
  }
  function load() {
    fetch(API + "/invitations/track/" + encodeURIComponent(token), { credentials: "omit" })
      .then(function (r) { if (r.status === 404) throw new Error("404"); if (!r.ok) throw new Error("net"); return r.json(); })
      .then(function (d) {
        $("loading").classList.add("hidden"); $("view").classList.remove("hidden");
        $("title").textContent = d.event_title;
        $("date").textContent = (d.dates_label || d.event_date_label) + (d.session ? " · " + (d.session_current ? "en cours : " : "dernière séance : ") + d.session : "");
        renderLists(d);
        $("entered").textContent = nf(d.entered); $("expected").textContent = nf(d.expected);
        $("k-entered").textContent = nf(d.entered); $("k-remaining").textContent = nf(d.remaining);
        $("k-rate").textContent = String(Math.round(d.rate)) + " %";
        $("bar").style.width = Math.min(100, d.rate) + "%";
        $("upd").textContent = "Mis à jour à " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) +
          " · actualisation automatique toutes les 30 secondes";
        document.title = d.event_title + " | Suivi des arrivées";
      })
      .catch(function (e) {
        if (e.message === "404") {
          clearInterval(timer);
          $("loading").classList.add("hidden"); $("view").classList.add("hidden"); $("error").classList.remove("hidden");
        } else if (!$("view").classList.contains("hidden")) {
          $("upd").textContent = "Connexion perdue : nouvel essai dans 30 secondes…";
        }
      });
  }
  if (!token || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) { $("loading").classList.add("hidden"); $("error").classList.remove("hidden"); return; }
  load();
  timer = setInterval(load, 30000);
})();
