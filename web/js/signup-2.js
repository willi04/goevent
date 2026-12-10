// Extrait de signup.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
// 1. Ajouter dynamiquement le champ "Organisation" sous le choix du rôle
(function () {
  var roleSection = document
    .querySelector('input[name="role"]')
    ?.closest("div.space-y-3");
  if (roleSection && !document.getElementById("bt-org-wrap")) {
    var orgWrap = document.createElement("div");
    orgWrap.id = "bt-org-wrap";
    orgWrap.style.display = "none"; // Caché par défaut (Fan)
    orgWrap.style.marginTop = "16px";
    orgWrap.innerHTML =
      '<label class="text-xs font-bold uppercase tracking-widest text-outline ml-1">Nom de l\'organisation</label>' +
      '<div class="relative mt-2"><input id="f-org" class="w-full pl-4 pr-4 py-4 bg-surface-container-high rounded-xl border-none focus:ring-2 focus:ring-primary/20 transition-all" placeholder="Ex: Soutien aux orphelins, Sango Corp..."></div>';

    roleSection.after(orgWrap);
  }

  // 2. Écouter les clics sur "Fan" ou "Organisateur"
  document
    .querySelectorAll('input[name="role"]')
    .forEach(function (input) {
      input.addEventListener("change", function () {
        var orgWrap = document.getElementById("bt-org-wrap");
        if (this.value === "organizer") {
          orgWrap.style.display = "block"; // On affiche le champ
        } else {
          orgWrap.style.display = "none"; // On cache le champ
        }
      });
    });
})();

// 3. Empêcher la page de recharger quand on tape sur "Entrée"
var form = document.querySelector("form");
if (form) {
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    doSignup();
  });
}

// 4. L'envoi des données à FastAPI
async function doSignup() {
  const name = document.getElementById("fullname")?.value;
  const phone = document.getElementById("phone")?.value.trim();
  const pin = document.getElementById("pin")?.value;
  const email = document.getElementById("email")?.value;
  const roleEl = document.querySelector('input[name="role"]:checked');
  const selectedRole = roleEl ? roleEl.value : "fan";
  const cgu = document.getElementById("cgu")?.checked;

  const orgName = document.getElementById("f-org")
    ? document.getElementById("f-org").value.trim()
    : "";

  // 1. Vérification générale
  if (!name || !phone || !pin || !email) {
    btToast(
      "Veuillez remplir Nom, Téléphone, PIN et email.",
      "error",
    );
    return;
  }
  if (name.trim().length < 2) {
    btToast("Le nom doit comporter au moins 2 caractères.", "error");
    return;
  }
  if (pin.length !== 6 || !/^\d{6}$/.test(pin)) {
    btToast("Le PIN doit comporter exactement 6 chiffres.", "error");
    return;
  }
  var emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    btToast("Adresse email invalide.", "error");
    return;
  }

  // 2. VÉRIFICATION DU TÉLÉPHONE (Exactement 8 chiffres)
  if (phone.length !== 8) {
    btToast(
      "Le numéro de téléphone doit comporter exactement 8 chiffres.",
      "error",
    );
    return;
  }

  // 3. VÉRIFICATION DES PRÉFIXES (Opérateurs Centrafricains)
  const allowedPrefixes = ["70", "72", "73", "74", "75", "76", "77"];
  const phonePrefix = phone.substring(0, 2); // On prend les 2 premiers chiffres

  if (!allowedPrefixes.includes(phonePrefix)) {
    btToast(
      "Le numéro doit commencer par 70, 72, 73, 74, 75, 76 ou 77.",
      "error",
    );
    return;
  }

  // 4. Vérification pour les organisateurs et CGU
  if (selectedRole === "organizer" && !orgName) {
    btToast("Veuillez renseigner le nom de votre organisation", "error");
    return;
  }
  if (!cgu) {
    btToast("Veuillez accepter les conditions d'utilisation", "error");
    return;
  }

  const btn = document.getElementById("btn-signup");
  if (!btn) return;
  const orig = btn.innerHTML;
  btn.innerHTML = "Création en cours...";
  btn.disabled = true;

  // L'objet exact que ton main.py (UserRegister) attend !
  const body = {
    full_name: name,
    phone_number: phone.startsWith("+236") ? phone : "+236" + phone,
    pin_code: pin,
    role: selectedRole,
    email: email,
    org_name: orgName || null,
  };

  try {
    // Mode cookie : jeton de renouvellement en cookie HttpOnly, rien dans le navigateur.
    const data = await btApi.post("/auth/register", body, { headers: { "X-GoEvent-Auth": "cookie" } });
    btToast("Compte créé ! Un code de confirmation a été envoyé à votre adresse e-mail.");

    btAuth.setSession(data.access_token, data.user);

    // Redirection intelligente !
    setTimeout(() => {
      if (selectedRole === "organizer") {
        window.location.href = "organisation_dashboard.html";
      } else {
        window.location.href = "user_dashboard.html";
      }
    }, 1000);
  } catch (error) {
    console.error(error);
    btToast(error.message || "Erreur lors de l'inscription", "error");
    btn.innerHTML = orig;
    btn.disabled = false;
  }
}
