// Extrait de a_propos.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
if (document.getElementById("navbar")) {
  document.getElementById("navbar").innerHTML = btNavbar("apropos");
  // Bottom nav mobile (composant centralisé bt-api.js)
  if (typeof btMobileDrawerHeader === "function") {
    var hdrEl = document.getElementById("mobile-drawer-header");
    if (hdrEl) hdrEl.innerHTML = btMobileDrawerHeader();
  }
  if (typeof btMobileAuthSection === "function") {
    var ctaEl = document.getElementById("mobile-drawer-auth-cta");
    if (ctaEl) ctaEl.innerHTML = btMobileAuthSection();
  }
  if (typeof btMobileBottomNav === "function") {
    var bnEl = document.getElementById("bottom-nav-mobile");
    if (bnEl) bnEl.innerHTML = btMobileBottomNav(""); // ← clé adaptée par page
  }
  // Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
  if (typeof btMobileDrawerLinks === "function") {
    var dlEl = document.getElementById("mobile-drawer-links");
    if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("apropos");
  }
  if (typeof btMobileAuthSection === "function") {
    var authEl = document.getElementById("mobile-auth-section");
    if (authEl) authEl.innerHTML = btMobileAuthSection();
  }
  if (typeof btMobileDrawerSections === "function") {
    var dsEl = document.getElementById("mobile-drawer-sections");
    if (dsEl) dsEl.innerHTML = btMobileDrawerSections();
  }
}

function toggleMobileMenu() {
  const menu = document.getElementById("mobile-menu");
  const drawer = document.getElementById("mobile-drawer");
  if (menu.classList.contains("hidden")) {
    menu.classList.remove("hidden");
    setTimeout(() => {
      menu.classList.remove("opacity-0");
      drawer.classList.remove("translate-x-full");
    }, 10);
  } else {
    menu.classList.add("opacity-0");
    drawer.classList.add("translate-x-full");
    setTimeout(() => {
      menu.classList.add("hidden");
    }, 300);
  }
}
// Sections drawer (Aide + Support WhatsApp + Inviter un ami)
  if (typeof btMobileDrawerSections === "function") {
    var drawerSecEl = document.getElementById("mobile-drawer-sections");
    if (drawerSecEl) drawerSecEl.innerHTML = btMobileDrawerSections();
  }
document.getElementById("footer").innerHTML = btFooter();

// ════════════════════════════════════════════════════════
// STATS DYNAMIQUES — STRATÉGIE HYBRIDE A/B
// ════════════════════════════════════════════════════════
// Si seuils atteints → affichage chiffres réels (Stratégie A)
// Sinon → affichage valeurs/forces (Stratégie B)
// ════════════════════════════════════════════════════════

// Seuils à partir desquels on bascule en Stratégie A
const STAT_THRESHOLDS = {
  events: 20,
  tickets: 200,
  organizers: 15
};

// Valeurs par défaut (phase de lancement) : désormais dans le HTML (data-cms), éditables au back-office.

function formatNumber(n) {
  if (n === 0) return "0";
  if (n < 1000) return n.toString();
  if (n < 10000) return (n / 1000).toFixed(1).replace(".0", "") + "K";
  return Math.floor(n / 1000) + "K";
}

function animateCount(elementId, finalValue) {
  const el = document.getElementById(elementId);
  if (!el) return;

  if (finalValue === 0) {
    el.textContent = "0";
    return;
  }

  const duration = 1500;
  const steps = 30;
  const stepDuration = duration / steps;
  let current = 0;

  const interval = setInterval(() => {
    current += finalValue / steps;
    if (current >= finalValue) {
      el.textContent = formatNumber(finalValue) + "+";
      clearInterval(interval);
    } else {
      el.textContent = formatNumber(Math.floor(current));
    }
  }, stepDuration);
}

function setStatA(statKey, value, label) {
  // Stratégie A : afficher le chiffre réel animé
  document.getElementById("stat-" + statKey + "-label").textContent = label;
  animateCount("stat-" + statKey + "-value", value);
}

async function loadPublicStats() {
  try {
    const stats = await btApi.get("/stats/public");

    // Seuil atteint → on remplace la valeur par défaut (HTML) par le chiffre réel.
    // Sinon → on garde la valeur par défaut éditable du HTML.
    if (stats.events >= STAT_THRESHOLDS.events) {
      setStatA("events", stats.events, "Événements publiés");
    }
    if (stats.tickets_sold >= STAT_THRESHOLDS.tickets) {
      setStatA("tickets", stats.tickets_sold, "Billets vendus");
    }
    if (stats.organizers >= STAT_THRESHOLDS.organizers) {
      setStatA("organizers", stats.organizers, "Organisateurs actifs");
    }

  } catch (error) {
    // Hors ligne / erreur : on garde les valeurs par défaut du HTML (data-cms).
  }
}

// Charger les stats au démarrage
loadPublicStats();
