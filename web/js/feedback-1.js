// Extrait de feedback.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
// 1. Injection de la navigation
// Composants desktop
if (document.getElementById("navbar")) {
  document.getElementById("navbar").innerHTML = btNavbar("");
}
if (document.getElementById("footer")) {
  document.getElementById("footer").innerHTML = btFooter();
}

// Composants mobiles centralisés (bt-api.js)
if (typeof btMobileDrawerHeader === "function") {
  var hdrEl = document.getElementById("mobile-drawer-header");
  if (hdrEl) hdrEl.innerHTML = btMobileDrawerHeader();
}
if (typeof btMobileAuthSection === "function") {
  var ctaEl = document.getElementById("mobile-drawer-auth-cta");
  if (ctaEl) ctaEl.innerHTML = btMobileAuthSection();
}
if (typeof btMobileDrawerSections === "function") {
  var drawerSecEl = document.getElementById("mobile-drawer-sections");
  if (drawerSecEl) drawerSecEl.innerHTML = btMobileDrawerSections();
}
if (typeof btMobileBottomNav === "function") {
  var bnEl = document.getElementById("bottom-nav-mobile");
  if (bnEl) bnEl.innerHTML = btMobileBottomNav("");
}
// Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
if (typeof btMobileDrawerLinks === "function") {
  var dlEl = document.getElementById("mobile-drawer-links");
  if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("");
}

// Toggle drawer mobile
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

// 2. La logique des étoiles (Adaptée à TON code)
var selectedStar = 0;
var labels = [
  "",
  "Très mauvais",
  "Mauvais",
  "Moyen",
  "Bien",
  "Excellent !",
];

// Cette fonction est appelée quand on clique sur une étoile dans ton HTML
function setStar(n) {
  selectedStar = n;

  // On met à jour toutes les balises qui ont la classe "star"
  document.querySelectorAll(".star").forEach(function (s, i) {
    s.textContent = "star"; // Utilise l'icône Google
    s.classList.add("material-symbols-outlined");

    // Le style : taille, curseur, couleur et remplissage
    s.style.fontSize = "40px";
    s.style.cursor = "pointer";
    s.style.fontVariationSettings = i < n ? "'FILL' 1" : "'FILL' 0";
    s.style.color = i < n ? "#f59e0b" : "#e5e7eb"; // Jaune si actif, gris sinon
    s.style.transform = i < n ? "scale(1.1)" : "scale(1)";
    s.style.transition = "transform 0.1s ease";
  });

  // On met à jour le texte en dessous (Mauvais, Bien, Excellent...)
  var labelEl = document.getElementById("star-label");
  if (labelEl) {
    labelEl.textContent = labels[n] || "";
    labelEl.style.color =
      n >= 4 ? "#00502c" : n >= 3 ? "#f59e0b" : "#dc2626";
  }
}

// 3. Au chargement de la page, on affiche les étoiles à 0 (toutes vides)
document.addEventListener("DOMContentLoaded", function () {
  setStar(0);
});
// 🔥 Soumission réelle à l'API
async function submitFeedback() {
  var msg = document.getElementById("fb-msg").value.trim();
  var cat = document.getElementById("fb-cat").value;
  var email = document.getElementById("fb-email").value.trim();

  if (!msg) {
    btToast("Écrivez votre message", "error");
    return;
  }
  if (msg.length < 5) {
    btToast("Votre message est trop court (min 5 caractères)", "error");
    return;
  }
  if (email && !email.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) {
    btToast("L'email semble invalide", "error");
    return;
  }

  try {
    await btApi.post("/feedback", {
      rating: selectedStar > 0 ? selectedStar : null,
      category: cat,
      message: msg,
      email_contact: email || null,
      page_origin: "feedback.html",
    });

    btToast(
      "Merci pour votre feedback" +
        (selectedStar > 0 ? " " + "⭐".repeat(selectedStar) : "") +
        " Nous vous lisons !",
      "success",
    );

    // Reset du formulaire
    document.getElementById("fb-msg").value = "";
    document.getElementById("fb-email").value = "";
    document.getElementById("fb-cat").value = "Suggestion d'amélioration";
    setStar(0);

    // Recharger les avis communauté (au cas où le nouveau feedback ait 4+ étoiles)
    loadCommunityFeedbacks();
  } catch (error) {
    console.error("Erreur feedback :", error);
    btToast(error.message || "Erreur lors de l'envoi", "error");
  }
}

// ── Charger les avis communauté ──────────────────────
async function loadCommunityFeedbacks() {
  var container = document.getElementById("community-feedbacks");
  try {
    var feedbacks = await btApi.get("/feedback/community?limit=5");

    if (!feedbacks || feedbacks.length === 0) {
      container.innerHTML = `
        <div class="bg-white rounded-2xl p-6 border border-gray-100 text-center">
          <span class="material-symbols-outlined text-4xl text-gray-300 mb-2">forum</span>
          <p class="text-gray-500 font-medium">Soyez le premier à donner votre avis !</p>
          <p class="text-sm text-gray-400 mt-1">Les avis positifs apparaîtront ici.</p>
        </div>
      `;
      return;
    }

    // Couleurs avatars (déterministe selon les initiales)
    var colors = [
      "bg-primary",
      "bg-purple-600",
      "bg-orange-500",
      "bg-blue-500",
      "bg-pink-500",
      "bg-teal-500",
    ];

    container.innerHTML = feedbacks
      .map(function (f, idx) {
        var stars = "";
        for (var i = 1; i <= 5; i++) {
          stars +=
            '<span class="material-symbols-outlined text-[16px] ' +
            (i <= f.rating ? "text-yellow-400" : "text-gray-200") +
            '" style="font-variation-settings:\'FILL\' 1">star</span>';
        }
        var color = colors[idx % colors.length];
        var roleBadge = "";
        if (
          f.author_role === "organizer" ||
          f.author_role === "organisation"
        ) {
          roleBadge =
            '<span class="ml-2 text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full font-bold uppercase">Organisateur</span>';
        } else if (f.author_role === "admin") {
          roleBadge =
            '<span class="ml-2 text-[10px] bg-yellow-500/10 text-yellow-700 px-2 py-0.5 rounded-full font-bold uppercase">Équipe</span>';
        }
        return `
        <div class="bg-white rounded-2xl p-5 border border-gray-100 flex gap-4 shadow-sm hover:shadow-md transition-shadow">
          <div class="w-10 h-10 ${color} rounded-full flex items-center justify-center text-white font-bold text-sm shrink-0">
            ${f.author_initials}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center flex-wrap">
              <p class="font-bold text-gray-900 text-sm">${f.author_name}</p>
              ${roleBadge}
            </div>
            <div class="flex text-yellow-400 my-1">${stars}</div>
            <p class="text-sm text-gray-500 leading-relaxed">${escapeHtml(f.message)}</p>
          </div>
        </div>
      `;
      })
      .join("");
  } catch (error) {
    console.error("Erreur chargement avis:", error);
    container.innerHTML = `
      <div class="bg-white rounded-2xl p-5 border border-gray-100 text-center text-gray-400 text-sm">
        Impossible de charger les avis pour le moment.
      </div>
    `;
  }
}

function escapeHtml(text) {
  if (!text) return "";
  var div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// Charger au démarrage
loadCommunityFeedbacks();

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  setStar: () => setStar, submitFeedback: () => submitFeedback,
});
