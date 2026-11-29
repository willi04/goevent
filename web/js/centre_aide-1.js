// Extrait de centre_aide.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
// Menu du haut et pied de page communs (conteneurs présents mais jamais remplis jusqu'ici)
if (typeof btNavbar === "function") {
  var nvEl = document.getElementById("navbar");
  if (nvEl) nvEl.innerHTML = btNavbar("");
}
if (typeof btFooter === "function") {
  var ftEl = document.getElementById("footer");
  if (ftEl) ftEl.innerHTML = btFooter();
}
if (typeof btMobileDrawerHeader === "function") {
   var hdrEl = document.getElementById("mobile-drawer-header");
   if (hdrEl) hdrEl.innerHTML = btMobileDrawerHeader();
 }
 // Bottom nav mobile (composant centralisé bt-api.js)
 if (typeof btMobileBottomNav === "function") {
   var bnEl = document.getElementById("bottom-nav-mobile");
   if (bnEl) bnEl.innerHTML = btMobileBottomNav("");
 }
 // Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
 if (typeof btMobileDrawerLinks === "function") {
   var dlEl = document.getElementById("mobile-drawer-links");
   if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("");
 }

 // Sections drawer (Aide + Support WhatsApp + Inviter un ami)
 if (typeof btMobileDrawerSections === "function") {
   var drawerSecEl = document.getElementById("mobile-drawer-sections");
   if (drawerSecEl) drawerSecEl.innerHTML = btMobileDrawerSections();
 }

 // Render section auth selon état connecté
 if (typeof btMobileAuthSection === "function") {
   var authSecEl = document.getElementById("mobile-auth-section");
   if (authSecEl) authSecEl.innerHTML = btMobileAuthSection();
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

 // ── Toggle FAQ ─────────────────────────────
 function toggleFaq(button) {
   const item = button.parentElement;
   item.classList.toggle("open");
 }

 // ── Filtre catégorie ─────────────────────────────
 function filterCategory(cat) {
   // Mettre à jour le bouton actif
   document.querySelectorAll(".category-pill").forEach(p => {
     p.classList.toggle("active", p.dataset.cat === cat);
   });

   // Filtrer les FAQ
   const items = document.querySelectorAll(".faq-item");
   items.forEach(item => {
     if (cat === "all" || item.dataset.cat === cat) {
       item.style.display = "";
     } else {
       item.style.display = "none";
     }
   });

   // Reset recherche
   document.getElementById("faq-search").value = "";
   document.getElementById("faq-clear").classList.add("hidden");
   document.getElementById("no-results").classList.add("hidden");
 }

 // ── Recherche ─────────────────────────────
 function filterFaq() {
   const query = document.getElementById("faq-search").value.toLowerCase().trim();
   const clearBtn = document.getElementById("faq-clear");
   const noResults = document.getElementById("no-results");
   const items = document.querySelectorAll(".faq-item");

   clearBtn.classList.toggle("hidden", query === "");

   // Reset filtre catégorie quand on recherche
   if (query) {
     document.querySelectorAll(".category-pill").forEach(p => {
       p.classList.toggle("active", p.dataset.cat === "all");
     });
   }

   let foundCount = 0;
   items.forEach(item => {
     const text = item.textContent.toLowerCase();
     if (query === "" || text.includes(query)) {
       item.style.display = "";
       foundCount++;
       // Auto-ouvrir le premier résultat si recherche
       if (query && foundCount === 1) {
         item.classList.add("open");
       }
     } else {
       item.style.display = "none";
       item.classList.remove("open");
     }
   });

   // Afficher message "pas de résultat"
   noResults.classList.toggle("hidden", foundCount > 0 || query === "");
 }

 function clearSearch() {
   document.getElementById("faq-search").value = "";
   document.getElementById("faq-clear").classList.add("hidden");
   document.getElementById("no-results").classList.add("hidden");

   // Réafficher tout
   document.querySelectorAll(".faq-item").forEach(item => {
     item.style.display = "";
     item.classList.remove("open");
   });

   // Reset filtre catégorie
   document.querySelectorAll(".category-pill").forEach(p => {
     p.classList.toggle("active", p.dataset.cat === "all");
   });
 }

 // ── WhatsApp Modal ─────────────────────────────
 function contactWhatsApp() {
   // Numéro piloté par le back-office (global.contact.whatsapp) ; modale si non renseigné.
   const wa = typeof btCmsValue === "function" ? btCmsValue("global.contact.whatsapp", "23670066852") : "23670066852";
   if (wa) {
     window.open("https://wa.me/" + String(wa).replace(/\D/g, ""), "_blank", "noopener");
     return;
   }
   const modal = document.getElementById("whatsapp-modal");
   modal.classList.remove("hidden");
   modal.classList.add("flex");
 }

 function closeWhatsAppModal() {
   const modal = document.getElementById("whatsapp-modal");
   modal.classList.add("hidden");
   modal.classList.remove("flex");
 }

 // Fermer la modale en cliquant en dehors
 document.getElementById("whatsapp-modal").addEventListener("click", (e) => {
   if (e.target.id === "whatsapp-modal") closeWhatsAppModal();
 });

 // Fermer avec Escape
 document.addEventListener("keydown", (e) => {
   if (e.key === "Escape") closeWhatsAppModal();
 });

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  clearSearch: () => clearSearch, closeWhatsAppModal: () => closeWhatsAppModal, contactWhatsApp: () => contactWhatsApp, filterCategory: () => filterCategory, filterFaq: () => filterFaq, toggleFaq: () => toggleFaq,
});
