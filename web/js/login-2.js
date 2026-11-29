// Extrait de login.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
async function doLogin() {
  var phoneInput = document.getElementById("phone");
  var pinInput = document.getElementById("pin");
  if (!phoneInput || !pinInput) return;

  var phone = phoneInput.value.trim().replace(/[^0-9]/g, "");
  var pin = pinInput.value.trim();

  if (!phone) {
    btToast("Numéro de téléphone requis", "error");
    phoneInput.focus();
    return;
  }
  if (phone.length !== 8) {
    btToast("Le numéro doit comporter exactement 8 chiffres", "error");
    phoneInput.focus();
    return;
  }
  var allowedPrefixes = ["70", "72", "73", "74", "75", "76", "77"];
  if (allowedPrefixes.indexOf(phone.substring(0, 2)) === -1) {
    btToast("Préfixe invalide (70, 72, 73, 74, 75, 76 ou 77)", "error");
    phoneInput.focus();
    return;
  }
  if (pin.length !== 6 || !/^\d{6}$/.test(pin)) {
    btToast("Le PIN doit comporter exactement 6 chiffres", "error");
    pinInput.focus();
    return;
  }

  var btn = document.getElementById("btn-login");
  if (!btn) return;
  var originalHTML = btn.innerHTML;
  btn.innerHTML = "Connexion en cours...";
  btn.disabled = true;

  try {
    var formattedPhone = phone.startsWith("+236")
      ? phone
      : "+236" + phone;
    // Mode cookie : jeton de renouvellement en cookie HttpOnly, rien dans le navigateur.
    var firstStep = await btApi.post("/auth/login", {
      phone_number: formattedPhone,
      pin_code: pin,
    }, { headers: { "X-GoEvent-Auth": "cookie" } });
    // Double authentification (équipe, organisateur qui l'a activée) : code avant la session
    var responseData = await btCompleteLogin(firstStep, { headers: { "X-GoEvent-Auth": "cookie" } });

    btAuth.setSession(responseData.access_token, responseData.user);
    btToast("Connexion réussie ! Redirection...");

    setTimeout(function () {
      window.location.href = btDashRoute(
        responseData.user && responseData.user.role,
      );
    }, 700);
  } catch (error) {
    btToast(error.message || "Erreur de connexion", "error");
    btn.innerHTML = originalHTML;
    btn.disabled = false;
  }
}
// --- LOGIQUE MOT DE PASSE OUBLIÉ ---

function openForgotModal() {
  const modal = document.getElementById("forgot-modal");
  const card = document.getElementById("forgot-card");

  // Réinitialisation de l'affichage (retour à l'étape 1)
  document.getElementById("forgot-step-1").classList.remove("hidden");
  document.getElementById("forgot-step-2").classList.add("hidden");
  document.getElementById("forgot-email").value = "";
  document.getElementById("forgot-code").value = "";
  document.getElementById("forgot-new-pin").value = "";

  // Animation d'ouverture
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  setTimeout(() => {
    modal.classList.remove("opacity-0");
    card.classList.remove("scale-95");
  }, 10);
}

function closeForgotModal() {
  const modal = document.getElementById("forgot-modal");
  const card = document.getElementById("forgot-card");

  try { sessionStorage.removeItem("goevent_reset_email"); } catch (e) {}

  // Animation de fermeture
  modal.classList.add("opacity-0");
  card.classList.add("scale-95");
  setTimeout(() => {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }, 300);
}

async function sendForgotCode() {
  const email = document.getElementById("forgot-email").value.trim();
  if (!email || !email.includes("@")) {
    if (typeof btToast === "function")
      btToast("Veuillez entrer un email valide.", "error");
    return;
  }

  const btn = document.getElementById("btn-forgot-send");
  const origText = btn.innerHTML;
  btn.innerHTML =
    '<span class="material-symbols-outlined animate-spin align-middle mr-2">sync</span>Envoi...';
  btn.disabled = true;

  try {
    // APPEL AU SERVEUR (Étape 1)
    await btApi.post("/auth/forgot-password", { email: email });

    if (typeof btToast === "function")
      btToast("Code envoyé ! Vérifiez votre boîte mail.", "success");

    // Reprise à l'étape 2 si l'onglet est rechargé (retour de l'appli mail) : onglet seulement
    try { sessionStorage.setItem("goevent_reset_email", email); } catch (e) {}

    // On passe à l'étape 2
    document.getElementById("forgot-step-1").classList.add("hidden");
    document.getElementById("forgot-step-2").classList.remove("hidden");
  } catch (e) {
    if (typeof btToast === "function")
      btToast(e.message || "Cet email n'est pas reconnu.", "error");
  } finally {
    btn.innerHTML = origText;
    btn.disabled = false;
  }
}

async function resetPassword() {
  const email = document.getElementById("forgot-email").value.trim();
  const code = document
    .getElementById("forgot-code")
    .value.trim()
    .toUpperCase();
  const newPin = document.getElementById("forgot-new-pin").value.trim();

  if (code.length !== 6) {
    if (typeof btToast === "function")
      btToast("Le code doit contenir exactement 6 lettres.", "error");
    return;
  }
 if (!/^\d{6}$/.test(newPin)) {
    if (typeof btToast === "function")
      btToast("Le PIN doit contenir exactement 6 chiffres.", "error");
    return;
  }

  const btn = document.getElementById("btn-forgot-reset");
  const origText = btn.innerHTML;
  btn.innerHTML = "Validation...";
  btn.disabled = true;

  try {
    // APPEL AU SERVEUR (Étape 2)
    await btApi.post("/auth/reset-password", {
      email: email,
      code: code,
      new_password: newPin,
    });

    if (typeof btToast === "function")
      btToast(
        "Code PIN modifié ! Connectez-vous avec votre nouveau code.",
        "success",
      );

    try { sessionStorage.removeItem("goevent_reset_email"); } catch (e) {}

    closeForgotModal();
    
    // Focus auto sur le champ téléphone après reset
    setTimeout(function() {
      var phoneInput = document.getElementById("phone");
      if (phoneInput) phoneInput.focus();
    }, 400);
    
  } catch (e) {
    if (typeof btToast === "function")
      btToast(e.message || "Code invalide ou expiré.", "error");
  } finally {
    btn.innerHTML = origText;
    btn.disabled = false;
  }
}
// NOUVEAU : Vérification de sauvegarde au chargement de la page
document.addEventListener("DOMContentLoaded", () => {
  let emailEnAttente = null;
  try { emailEnAttente = sessionStorage.getItem("goevent_reset_email"); } catch (e) {}

  if (emailEnAttente) {
    // On remplit le champ caché
    document.getElementById("forgot-email").value = emailEnAttente;

    // On ouvre la modale
    openForgotModal();

    // On saute directement à l'étape 2 (saisie du code)
    document.getElementById("forgot-step-1").classList.add("hidden");
    document.getElementById("forgot-step-2").classList.remove("hidden");
  }
});

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  closeForgotModal: () => closeForgotModal, doLogin: () => doLogin, openForgotModal: () => openForgotModal, resetPassword: () => resetPassword, sendForgotCode: () => sendForgotCode,
});
