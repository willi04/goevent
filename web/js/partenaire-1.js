// Extrait de partenaire.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
if (document.getElementById("navbar")) {
  document.getElementById("navbar").innerHTML = btNavbar("partenaire");
}
if (typeof btMobileDrawerHeader === "function") {
  var hdrEl = document.getElementById("mobile-drawer-header");
  if (hdrEl) hdrEl.innerHTML = btMobileDrawerHeader();
}
if (typeof btMobileAuthSection === "function") {
  var ctaEl = document.getElementById("mobile-drawer-auth-cta");
  if (ctaEl) ctaEl.innerHTML = btMobileAuthSection();
}
// Bottom nav mobile (composant centralisé bt-api.js)
if (typeof btMobileBottomNav === "function") {
  var bnEl = document.getElementById("bottom-nav-mobile");
  if (bnEl) bnEl.innerHTML = btMobileBottomNav("partenaire"); // ← clé adaptée par page
}
// Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
if (typeof btMobileDrawerLinks === "function") {
  var dlEl = document.getElementById("mobile-drawer-links");
  if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("partenaire");
}
if (typeof btMobileAuthSection === "function") {
  var authEl = document.getElementById("mobile-auth-section");
  if (authEl) authEl.innerHTML = btMobileAuthSection();
}
// Sections drawer (Aide + Support WhatsApp + Inviter un ami)
if (typeof btMobileDrawerSections === "function") {
  var drawerSecEl = document.getElementById("mobile-drawer-sections");
  if (drawerSecEl) drawerSecEl.innerHTML = btMobileDrawerSections();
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

async function submitPartner() {
  // 1. On récupère le bouton pour le griser pendant l'envoi
  const btn = document.querySelector('button[data-on-click="submitPartner()"]');
  const origText = btn.innerHTML;

  // 2. On récupère toutes les valeurs du formulaire
  const company = document.getElementById("p-company").value.trim();
  const email = document.getElementById("p-email").value.trim();
  const phone = document.getElementById("p-phone").value.trim();
  const type = document.getElementById("p-type").value;
  const msg = document.getElementById("p-msg").value.trim();

  // 3. Validation
  if (!email) {
    if (typeof btToast === "function")
      btToast("Email professionnel requis", "error");
    return;
  }
  if (!msg) {
    if (typeof btToast === "function")
      btToast("Décrivez votre projet de partenariat", "error");
    return;
  }

  // 4. On indique le chargement
  btn.disabled = true;
  btn.innerHTML =
    '<span class="material-symbols-outlined animate-spin mr-2">sync</span> Envoi en cours...';
  btn.classList.add("opacity-70", "cursor-not-allowed");

  try {
    // 5. Envoi des données à ton backend Python
    await btApi.post("/partner-request", {
      company_name: company,
      email: email,
      phone: phone,
      partnership_type: type,
      message: msg,
    });

    // 6. Succès !
    if (typeof btToast === "function") {
      btToast(
        "Demande envoyée ! Nous vous contactons sous 48h.",
        "success",
      );
    }

    // 7. On vide le formulaire pour faire propre
    document.getElementById("p-company").value = "";
    document.getElementById("p-email").value = "";
    document.getElementById("p-phone").value = "";
    document.getElementById("p-msg").value = "";
  } catch (error) {
    if (typeof btToast === "function") {
      btToast(error.message || "Erreur de connexion au serveur", "error");
    }
  } finally {
    // 8. On remet le bouton à son état normal
    btn.disabled = false;
    btn.innerHTML = origText;
    btn.classList.remove("opacity-70", "cursor-not-allowed");
  }
}
// ════════════════════════════════════════════════════════
// CHANTIER 17 : Boutons intelligents Boost & Pack FB
// ════════════════════════════════════════════════════════

function goBoost() {
  if (typeof btAuth !== "undefined" && btAuth.isLogged()) {
    const user = btAuth.getUser() || {};
    if (user.role === "organizer" || user.role === "organisation") {
      // Orga déjà connecté → direct dans son dashboard, tab Promotion
      window.location.href = "organisation_dashboard.html";
      return;
    }
    if (user.role === "admin" || user.role === "staff") {
      if (typeof btToast === "function")
        btToast("Vous êtes connecté en admin/staff. Connectez-vous comme organisateur.", "info");
      return;
    }
    // Fan connecté → propose l'upgrade
    if (typeof btToast === "function")
      btToast("Vous êtes connecté en tant que fan. Inscrivez-vous comme organisateur.", "info");
    setTimeout(() => { window.location.href = "signup.html?role=organizer"; }, 1500);
    return;
  }
  // Non connecté → signup orga
  window.location.href = "signup.html?role=organizer";
}

function goFbPack() {
  // Même logique que goBoost — l'orga gère le Pack FB depuis son dashboard
  goBoost();
}

// ════════════════════════════════════════════════════════
// CHANTIER 17 : Pré-inscription Services Premium
// ════════════════════════════════════════════════════════

async function submitPremiumInterest() {
  const emailInput = document.getElementById("premium-email");
  const feedbackEl = document.getElementById("premium-feedback");
  const btn = document.getElementById("btn-premium-submit");

  const email = emailInput.value.trim();
  feedbackEl.classList.add("hidden");

  if (!email) {
    showPremiumFeedback("Email requis", "error");
    return;
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    showPremiumFeedback("Format d'email invalide", "error");
    return;
  }

  const origText = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-base">autorenew</span> Envoi...';

  try {
    const res = await btApi.post("/premium-interest", { email });
    if (res.status === "already_registered") {
      showPremiumFeedback("Vous êtes déjà inscrit. Merci !", "info");
    } else {
      showPremiumFeedback("Inscription confirmée ! Nous vous notifierons au lancement.", "success");
      emailInput.value = "";
    }
  } catch (err) {
    showPremiumFeedback(err.message || "Erreur. Réessayez plus tard.", "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = origText;
  }
}

function showPremiumFeedback(msg, type) {
  const el = document.getElementById("premium-feedback");
  const colors = {
    success: "text-green-700",
    error: "text-red-600",
    info: "text-blue-600",
  };
  el.className = `text-xs mt-3 font-bold ${colors[type] || colors.info}`;
  el.textContent = msg;
  el.classList.remove("hidden");
}

document.getElementById("footer").innerHTML = btFooter();

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  goBoost: () => goBoost, goFbPack: () => goFbPack, submitPartner: () => submitPartner, submitPremiumInterest: () => submitPremiumInterest,
});
