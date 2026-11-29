// Extrait de follow.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
// 1. Initialisation des menus et footers
if (document.getElementById("navbar")) {
  document.getElementById("navbar").innerHTML = btNavbar("follow");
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
  if (bnEl) bnEl.innerHTML = btMobileBottomNav("follow"); // ← clé adaptée par page
}
// Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
if (typeof btMobileDrawerLinks === "function") {
  var dlEl = document.getElementById("mobile-drawer-links");
  if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("follow");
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
document.getElementById("footer").innerHTML = btFooter();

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

// ==========================================
// 🚀 LE MOTEUR DE L'APPLICATION
// ==========================================

let organizers = []; // Notre liste locale

// 2. Charger les données depuis le serveur
async function loadOrganizers() {
  const grid = document.getElementById("artists-grid");
  grid.innerHTML =
    '<div class="col-span-full text-center py-12"><div class="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div><p class="text-gray-500 font-bold">Chargement des organisateurs...</p></div>';

  try {
    organizers = await btApi.get("/organizers");
    applyFilters(); // Affiche la liste initiale
  } catch (error) {
    console.error("Erreur API :", error);
    grid.innerHTML =
      '<div class="col-span-full py-12 text-center bg-red-50 rounded-3xl"><p class="text-red-500 font-bold">Erreur de connexion au serveur.</p></div>';
  }
}

// 3. LA FONCTION MANQUANTE : Le Filtrage !
function applyFilters() {
  const searchInput = document.getElementById("artist-search");
  const query = searchInput ? searchInput.value.toLowerCase().trim() : "";

  let filtered = organizers;

  // Si on a tapé quelque chose, on filtre par nom
  if (query !== "") {
    filtered = filtered.filter((org) =>
      org.name.toLowerCase().includes(query),
    );
  }

  renderGrid(filtered); // On dessine les résultats
}

// 4. Le rendu visuel (Design Premium)
function renderGrid(data) {
  const grid = document.getElementById("artists-grid");
  if (!grid) return;

  if (data.length === 0) {
    grid.innerHTML =
      '<div class="col-span-full py-12 text-center bg-white rounded-3xl border border-gray-100 shadow-sm"><span class="material-symbols-outlined text-5xl text-gray-300 mb-3 block">search_off</span><p class="text-gray-500 font-bold">Aucun résultat.</p></div>';
    return;
  }

  grid.innerHTML = data
    .map((org) => {
      const btnText = org.is_followed ? "Abonné" : "Suivre";
      const btnColor = org.is_followed
        ? "bg-green-50 text-green-800 border border-green-200"
        : "bg-primary text-white";
      const iconFollow = org.is_followed ? "check" : "add";

      return `
            <div class="bg-white rounded-[2rem] p-4 md:p-6 shadow-sm border border-gray-100 text-center transition-all hover:shadow-xl flex flex-col h-full group">
                
                <div class="w-16 h-16 md:w-24 md:h-24 bg-white rounded-full flex items-center justify-center mx-auto mb-3 md:mb-5 text-xl md:text-3xl font-black text-primary shadow-[0_8px_24px_-8px_rgba(0,80,44,0.2)] border-2 border-gray-50 group-hover:scale-105 transition-transform">
                    ${org.initials || "GO"}
                </div>
                
                <h3 class="font-black font-headline text-sm md:text-xl text-gray-900 mb-1 leading-tight line-clamp-1">${_btEscapeHtml(org.name)}</h3>
                <p class="text-[9px] md:text-[10px] text-gray-400 uppercase tracking-widest font-bold mb-4 md:mb-6">${org.type}</p>
                
                <div class="flex gap-2 md:gap-3 mb-4 md:mb-8 mt-auto">
                    <div class="bg-gray-50 rounded-xl md:rounded-2xl py-2 md:py-3 px-1 md:px-2 flex-1 border border-gray-100 transition-colors group-hover:bg-primary/5">
                        <span class="block font-black text-sm md:text-xl text-gray-900">${org.eventsCount}</span>
                        <span class="text-[8px] md:text-[9px] text-gray-500 uppercase tracking-widest font-bold mt-1 block">Events</span>
                    </div>
                    <div class="bg-gray-50 rounded-xl md:rounded-2xl py-2 md:py-3 px-1 md:px-2 flex-1 border border-gray-100 transition-colors group-hover:bg-primary/5">
                        <span class="block font-black text-sm md:text-xl text-gray-900">${org.followersCount}</span>
                        <span class="text-[8px] md:text-[9px] text-gray-500 uppercase tracking-widest font-bold mt-1 block">Followers</span>
                    </div>
                </div>

                <button data-on-click="toggleFollow(${Number(org.id) || 0})" class="w-full py-2.5 md:py-3.5 rounded-xl font-bold text-[11px] md:text-sm transition-all active:scale-95 flex items-center justify-center gap-1 md:gap-2 ${btnColor}">
                    <span class="material-symbols-outlined text-base md:text-lg">${iconFollow}</span>
                    ${btnText}
                </button>
            </div>
        `;
    })
    .join("");
}

// 5. Action d'abonnement
async function toggleFollow(id) {
  if (!btAuth.isLogged()) {
    btToast("Connectez-vous pour suivre cet organisateur", "error");
    setTimeout(() => (window.location.href = "login.html"), 1500);
    return;
  }
  try {
    const res = await btApi.post(`/organizers/${id}/follow`);

    // Mise à jour magique sans recharger la page
    const org = organizers.find((o) => o.id === id);
    if (org) {
      org.is_followed = res.is_followed;
      org.followersCount += res.is_followed ? 1 : -1;
    }
    applyFilters(); // Redessiner avec les nouvelles données
    if (typeof btToast === "function") btToast(res.message);
  } catch (error) {
    if (typeof btToast === "function")
      btToast(error.message || "Erreur", "error");
  }
}
loadOrganizers();

// BONUS : Permettre de chercher en appuyant sur la touche "Entrée"
const searchInput = document.getElementById("artist-search");
if (searchInput) {
  searchInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") applyFilters();
  });
}

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  applyFilters: () => applyFilters, toggleFollow: () => toggleFollow,
});
