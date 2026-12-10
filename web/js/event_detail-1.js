// Extrait de event_detail.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
 
 let currentEvent = null;
 let availableTiers = []; // NOUVEAU : Va stocker uniquement les billets disponibles
 let selectedTierIndex = null;
 let appliedPromo = null;        // Chantier 19.A : code promo validé
 let qty = 1;                    // Lot 5.5 : nombre de billets de la commande
 let promoFromUrl = null;        // Chantier 19.A : code lu depuis ?promo=

 // 1. Menu Mobile
 function toggleMobileMenu() {
   const menu = document.getElementById("mobile-menu");
   const drawer = document.getElementById("mobile-drawer");
   if (!menu || !drawer) return;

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

 // 2. Chargement de la page
 document.addEventListener("DOMContentLoaded", async () => {
   // Touche Entrée dans l'input code promo → déclenche Appliquer (UX clavier).
   const promoInput = document.getElementById("promo-code-input");
   if (promoInput) {
     promoInput.addEventListener("keydown", (e) => {
       if (e.key === "Enter") {
         e.preventDefault();
         applyManualPromo();
       }
     });
   }
   
   if (
     document.getElementById("navbar") &&
     typeof btNavbar === "function"
   ) {
     document.getElementById("navbar").innerHTML = btNavbar("evenements");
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
   if (bnEl) bnEl.innerHTML = btMobileBottomNav("evenements"); // ← clé adaptée par page
 }
 // Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
 if (typeof btMobileDrawerLinks === "function") {
   var dlEl = document.getElementById("mobile-drawer-links");
   if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("evenements");
 }
   // Sections drawer (Aide + Support WhatsApp + Inviter un ami)
 if (typeof btMobileDrawerSections === "function") {
   var drawerSecEl = document.getElementById("mobile-drawer-sections");
   if (drawerSecEl) drawerSecEl.innerHTML = btMobileDrawerSections();
 }
   
   // Drawer auth mobile (centralisé bt-api.js)
   const mobileAuthContainer = document.getElementById("mobile-auth-buttons");
   if (mobileAuthContainer && typeof btMobileAuthSection === "function") {
     mobileAuthContainer.innerHTML = btMobileAuthSection();
   }

  const params = new URLSearchParams(window.location.search);
   const pathMatch = window.location.pathname.match(/^\/e\/([^\/]+)$/);
   const slug = params.get("slug") || (pathMatch ? pathMatch[1] : null);
   const eventId = params.get("id");
   promoFromUrl = (params.get("promo") || "").trim().toUpperCase() || null;  // Chantier 19.A
   
   if (!eventId && !slug) {
     window.location.href = "/index.html";
     return;
   }
   
   try {
       // Si on a un slug, on utilise la route /events/by-slug/
       // Sinon, on utilise /events/{id}
       if (slug) {
         currentEvent = await btApi.get(`/events/by-slug/${slug}`);
       } else {
         currentEvent = await btApi.get(`/events/${eventId}`);
       }
       // Si on a chargé via ?id=, on remplace l'URL par /e/SLUG
       if (eventId && currentEvent?.slug && !slug) {
         window.history.replaceState({}, "", `/e/${currentEvent.slug}`);
     }
     
     const titleEl = document.getElementById("e-title");
     const descEl = document.getElementById("e-desc");
     const coverEl = document.getElementById("e-image");
     const catEl = document.getElementById("e-category");

     // NOUVEAUX IDs correspondants à nos nouvelles cases
     const locEl = document.getElementById("event-location-large");
     const dateEl = document.getElementById("event-date-large");
     const organizerEl = document.getElementById("event-organizer");

     if (titleEl) titleEl.textContent = currentEvent.title;
     if (descEl)
       descEl.textContent = edPlain(currentEvent.description) || "Aucune description disponible.";
     if (catEl) catEl.textContent = currentEvent.category || "Événement";

     // Injection dans les nouvelles cases (Lieu et Organisateur)
     if (locEl)
       locEl.textContent = currentEvent.location || "Lieu non précisé";
     if (organizerEl)
       organizerEl.textContent =
         currentEvent.organizer || "Organisateur Certifié";

     if (coverEl) {
       coverEl.src =
         currentEvent.cover_image_url ||
         "icons/event-default.svg";
     }

     // Injection dans la nouvelle case (Date)
     if (dateEl && currentEvent.event_date) {
       const dateObj = new Date(currentEvent.event_date);
       dateEl.textContent = dateObj
         .toLocaleDateString("fr-FR", {
           timeZone: "Africa/Bangui",
           weekday: "long",
           day: "numeric",
           month: "long",
           hour: "2-digit",
           minute: "2-digit",
         })
         .replace(":", "h");
     }

     // --- LOGIQUE POUR ÉVÉNEMENT TERMINÉ ---
     const btnReserve = document.getElementById("btn-reserve");
     const isPast = edVentesCloses();

     if (isPast && btnReserve) {
       // On transforme le bouton en badge vert TERMINE
       btnReserve.disabled = true;
       btnReserve.onclick = null; // On enlève l'action de clic
       btnReserve.className = "w-full py-4 md:py-5 rounded-2xl bg-primary text-white font-black text-center flex items-center justify-center gap-2 shadow-lg cursor-not-allowed";
       btnReserve.innerHTML = `<span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1">history</span> ${edLibelleClos(true)}`;
     }

     

     // --- LA MAGIE EST ICI : Décodage robuste des billets ---
     let rawTiers = [];

     // 1. On vérifie ce que le serveur Python a réellement renvoyé
     if (currentEvent.ticket_tiers) {
       // Si la base de données a renvoyé du texte, on le force à redevenir une vraie liste
       if (typeof currentEvent.ticket_tiers === "string") {
         try {
           rawTiers = JSON.parse(currentEvent.ticket_tiers);
         } catch (e) {
           console.error("Impossible de lire les billets:", e);
         }
       }
       // Si c'est déjà une liste propre, on la garde
       else if (Array.isArray(currentEvent.ticket_tiers)) {
         rawTiers = currentEvent.ticket_tiers;
       }
     }

     // 2. Si c'est toujours vide (ou si l'API n'a rien renvoyé), on remet le "Standard"
     if (rawTiers.length === 0) {
       rawTiers = [
         {
           name: "Standard",
           price: currentEvent.price || 0,
           seats_available: currentEvent.seats_available,
         },
       ];
     }

     // 3. Filtrage pour ne garder que les billets en stock
     // is_sold_out global (seats_sold >= total_seats) prime sur les compteurs
     // JSONB des tiers : si l'event est physiquement complet, aucun tier ne
     // peut être vendu, peu importe l'état du JSONB (source unique de vérité BD).
     // Billetterie fermée (retiré du site, annulé, organisateur désactivé) : comme complet,
     // avec son propre message. Avant : bouton d'achat affiché, refus seulement au paiement.
     // Événement d'exemple (lot C) : vitrine, jamais vendu (refus 409 côté serveur aussi)
     if (currentEvent.is_sold_out || currentEvent.is_active === false || currentEvent.is_demo || currentEvent.sales_paused) {
       availableTiers = [];
     } else {
       availableTiers = rawTiers.filter((tier) => {
         const placesRestantes =
           tier.seats_available !== undefined
             ? tier.seats_available
             : tier.seats;
         return placesRestantes === undefined || placesRestantes > 0;
       });
     }

     // --- LOGIQUE FOMO (Urgence) ---
     // On calcule le pourcentage restant (sécurité pour éviter division par zéro)
     const pctLeft = currentEvent.total_seats > 0 ? (currentEvent.seats_available / currentEvent.total_seats) : 1;
     
     // On déclenche si > 0 places, et (moins de 20% restant OU moins de 10 places)
     const isAlmostFull = currentEvent.seats_available > 0 && (pctLeft <= 0.20 || currentEvent.seats_available <= 15);
     
     if (!isPast && isAlmostFull) {
         const ticketSection = document.getElementById("ticket-tiers-selection");
         if (ticketSection) {
             const fomoDiv = document.createElement('div');
             fomoDiv.className = "bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded-2xl flex items-center gap-3 mb-4 shadow-sm animate-pulse";
             fomoDiv.innerHTML = `<span class="material-symbols-outlined text-amber-600 text-2xl" style="font-variation-settings: 'FILL' 1">local_fire_department</span>
                                  <div>
                                     <p class="text-sm font-black uppercase tracking-widest text-amber-600">Vite !</p>
                                     <p class="text-sm font-bold">Il ne reste plus que ${currentEvent.seats_available} places disponibles.</p>
                                  </div>`;
             ticketSection.parentNode.insertBefore(fomoDiv, ticketSection);
         }
     }
     
     renderTiers();
     edExtras(isPast);
     // On déclenche la fonction pour qu'elle s'exécute au chargement de la page
     loadOtherEvents();

     // Chantier 19.A : validation auto si ?promo=CODE dans l'URL
     if (!isPast && promoFromUrl) {
         tryApplyPromoFromUrl();
     }
   } catch (error) {
     console.error("Erreur API :", error);
   }
 });

 // ════════════════════════════════════════════════════════
 // CHANTIER 19.A — Code promo (validation + bandeau + prix barré)
 // ════════════════════════════════════════════════════════

 async function tryApplyPromoFromUrl() {
     // Wrapper rétrocompat : applique le code lu depuis ?promo= (variable globale).
     if (!promoFromUrl) return;
     await applyPromoCode(promoFromUrl);
 }
 
 // Saisie manuelle déclenchée par le bouton "Appliquer" ou la touche Entrée.
 async function applyManualPromo() {
     const input = document.getElementById("promo-code-input");
     if (!input) return;
     const code = (input.value || "").trim().toUpperCase();
     if (!code) {
         btToast("Saisissez un code promo", "error");
         input.focus();
         return;
     }
     if (code.length < 3) {
         btToast("Le code doit comporter au moins 3 caractères", "error");
         input.focus();
         return;
     }
     // L'action manuelle écrase toute promo URL précédente (dernier choix utilisateur gagne).
     promoFromUrl = null;
     await applyPromoCode(code);
 }
 
 // Cœur partagé URL + manuel : validation backend + bandeau + refresh prix.
 async function applyPromoCode(code) {
     if (!currentEvent || !code) return;
     const btn = document.getElementById("promo-apply-btn");
     const origBtn = btn ? btn.innerHTML : null;
     if (btn) {
         btn.disabled = true;
         btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-sm">sync</span>';
     }
     try {
         const tierName = (selectedTierIndex !== null && availableTiers[selectedTierIndex])
           ? availableTiers[selectedTierIndex].name
           : null;
         const res = await btApi.post("/promo-codes/validate", {
             event_id: currentEvent.id,
             tier_name: tierName,
             code: code,
         });
         if (res.valid) {
             appliedPromo = res;
             showPromoBanner(res, true);
             renderTiers();
         } else {
             appliedPromo = null;
             showPromoBanner(res, false);
             renderTiers();
         }
     } catch (err) {
         appliedPromo = null;
         showPromoBanner({ code: code, message: err.message || "Code invalide" }, false);
         renderTiers();
     } finally {
         if (btn && origBtn !== null) {
             btn.disabled = false;
             btn.innerHTML = origBtn;
         }
     }
 }
 
 function showPromoBanner(promo, isValid) {
     // Supprime un bandeau existant
     const existing = document.getElementById("promo-banner");
     if (existing) existing.remove();

     const section = document.getElementById("ticket-tiers-selection");
     if (!section) return;

     const banner = document.createElement("div");
     banner.id = "promo-banner";
     if (isValid) {
         banner.className = "bg-green-50 border-2 border-green-200 rounded-2xl p-4 mb-4 flex items-center gap-3";
         banner.innerHTML = `
             <span class="material-symbols-outlined text-green-600 text-2xl" style="font-variation-settings: 'FILL' 1">verified</span>
             <div class="flex-1 min-w-0">
                 <p class="text-xs font-black uppercase tracking-widest text-green-700">Code appliqué</p>
                 <p class="text-sm font-bold text-green-900 truncate">
                     <span class="font-mono">${_btEscapeHtml(promo.code)}</span> — ${_btEscapeHtml(promo.message)}
                 </p>
             </div>
             <button data-on-click="clearPromo()" class="text-green-600 hover:text-green-800 p-1" title="Retirer le code">
                 <span class="material-symbols-outlined text-base">close</span>
             </button>`;
     } else {
         banner.className = "bg-orange-50 border-2 border-orange-200 rounded-2xl p-4 mb-4 flex items-center gap-3";
         banner.innerHTML = `
             <span class="material-symbols-outlined text-orange-600 text-2xl">info</span>
             <div class="flex-1 min-w-0">
                 <p class="text-xs font-black uppercase tracking-widest text-orange-700">Code non appliqué</p>
                 <p class="text-sm font-bold text-orange-900 truncate">
                     <span class="font-mono">${_btEscapeHtml(promo.code)}</span> — ${_btEscapeHtml(promo.message)}
                 </p>
             </div>
             <button data-on-click="removePromoBanner()" class="text-orange-600 hover:text-orange-800 p-1">
                 <span class="material-symbols-outlined text-base">close</span>
             </button>`;
     }
     section.parentNode.insertBefore(banner, section);
 }

 function clearPromo() {
     appliedPromo = null;
     promoFromUrl = null;
     const b = document.getElementById("promo-banner");
     if (b) b.remove();
     // Reset l'input pour permettre une nouvelle saisie sans rechargement de page.
     const input = document.getElementById("promo-code-input");
     if (input) {
         input.value = "";
         input.focus();
     }
     renderTiers();
 }

 // Lot K : billetterie fermée à sales_close_at (fin des ventes réglable), pas forcément au début
 function edVentesCloses() {
   if (!currentEvent) return false;
   const fin = currentEvent.sales_close_at || currentEvent.event_date;
   return !!fin && new Date(fin) <= new Date();
 }
 // Libellé : « Terminé » si l'événement a commencé, sinon « Ventes closes » (fermées en avance)
 function edLibelleClos(maj) {
   const commence = currentEvent && currentEvent.event_date && new Date(currentEvent.event_date) <= new Date();
   const l = commence ? "Terminé" : "Ventes closes";
   return maj ? l.toUpperCase() : l;
 }

 function computeDiscountedPrice(tierPrice, tierName) {
     if (!appliedPromo) return tierPrice;
     let discount = 0;
     // appliedPromo vient de /validate : on récupère discount_fcfa basé sur le prix de validation.
     // Pour les tiers multiples on recalcule côté UI pour rester juste.
     // L'autorité reste backend (qui re-validera au moment du paiement).
     // Ici on approxime visuellement.
     // → on relit le code via les champs déjà validés
     const codeStr = appliedPromo.code;
     // Heuristique : si le validate a renvoyé un new_price pour un autre tier, on recalcule.
     // Lot K : prix exact par catégorie renvoyé par /validate (même calcul que le paiement)
     if (Array.isArray(appliedPromo.tiers) && appliedPromo.tiers.length && tierName) {
         const t = appliedPromo.tiers.find((x) => x.name === tierName);
         if (t) return t.applicable ? t.new_price : tierPrice;
     }
     // Repli (événement sans catégorie) : ratio sur le prix validé
     if (appliedPromo.original_price && appliedPromo.original_price > 0) {
         const ratio = appliedPromo.discount_fcfa / appliedPromo.original_price;
         discount = Math.round(tierPrice * ratio);
     }
     return Math.max(0, tierPrice - discount);
 }
 
 // 3. Dessiner les billets disponibles
function renderTiers() {
       // CORRECTION : Le vrai ID de ton HTML
       const container = document.getElementById("ticket-tiers-selection");
       if (!container) return;

       // Détection si l'événement est passé
       const isPast = edVentesCloses();

       // --- 1. CAS : ÉVÉNEMENT TERMINÉ ---
       if (isPast) {
           if (!availableTiers || availableTiers.length === 0) {
               container.innerHTML = '<p class="text-center py-4 text-outline text-sm">Détails non disponibles</p>';
           } else {
               // On dessine les billets en mode gris/désactivé
               container.innerHTML = availableTiers
                 .map((tier) => {
                   return `
                   <div class="border-2 rounded-[1.5rem] py-5 px-6 flex items-center gap-4 transition-all duration-200 border-gray-100 bg-gray-50 opacity-60 grayscale cursor-not-allowed">
                       <div class="flex items-center justify-center w-12 h-12 rounded-full border bg-gray-200 border-gray-300 shrink-0">
                           <span class="material-symbols-outlined text-gray-400 text-2xl" style="font-variation-settings: 'FILL' 1;">local_activity</span>
                       </div>
                       <div class="flex-1">
                           <p class="font-headline font-extrabold text-base text-gray-500">${_btEscapeHtml(tier.name)}</p>
                           <p class="text-[10px] text-gray-400 font-bold uppercase tracking-wider">${edLibelleClos(true)}</p>
                       </div>
                       <p class="font-headline font-extrabold text-base text-gray-500">${tier.price === 0 ? "Gratuit" : tier.price.toLocaleString("fr-FR") + " FCFA"}</p>
                   </div>
                   `;
                 })
                 .join("");
           }
             
           // On s'assure que le bouton "Choisir un billet" devient bien "TERMINE"
           const btn = document.getElementById("btn-reserve");
           if (btn) {
               btn.disabled = true;
               btn.onclick = null;
               btn.className = "w-full py-4 md:py-5 rounded-2xl bg-primary text-white font-black text-center flex items-center justify-center gap-2 shadow-lg cursor-not-allowed transition-all";
               btn.innerHTML = `<span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1">history</span> ${edLibelleClos(true)}`;
           }
           return; // On s'arrête ici
       }

       // --- 2. CAS NORMAL : BILLETS DISPONIBLES ---
       if (availableTiers.length === 0) {
         container.innerHTML = `
               <div class="bg-red-50 border-2 border-red-100 rounded-[1.5rem] p-6 text-center animate-in fade-in duration-500">
                   <span class="material-symbols-outlined text-red-500 text-4xl mb-2">event_busy</span>
                   <p class="font-headline font-extrabold text-red-700 text-lg">Guichet Fermé</p>
                   <p class="text-sm text-red-500 mt-1 font-medium">${currentEvent && currentEvent.is_demo
                     ? "Événement d'exemple : il montre à quoi ressemblera une page GoEvent. Aucun billet n'est en vente."
                     : currentEvent && currentEvent.sales_paused && currentEvent.is_active !== false
                     ? "Ventes suspendues momentanément par l'organisateur. Revenez plus tard : les billets déjà achetés restent valables."
                     : currentEvent && currentEvent.is_active === false
                     ? "La billetterie de cet événement est fermée. Les billets déjà achetés restent consultables dans « Mes billets »."
                     : "Toutes les catégories sont épuisées pour cet événement."}</p>
               </div>
           `;
         updateReserveButton();
         return;
       }

       container.innerHTML = availableTiers
         .map((tier, index) => {
           const isSelected = index === selectedTierIndex;

           const classesBordure = isSelected
             ? "border-primary bg-primary/5 shadow-sm"
             : "border-gray-100 bg-white hover:border-primary/20";
           const classesBadge = isSelected
             ? "bg-white/50 border-white"
             : "bg-primary/5 border-primary/10";
           const classesTexteTitre = isSelected
             ? "text-primary"
             : "text-gray-800";
           const classesTexteAcces = isSelected
             ? "text-primary/70"
             : "text-gray-400";
           const classesTextePrix = "text-primary";

           // Chantier 19.A : prix réduit éventuel
           const discounted = computeDiscountedPrice(tier.price, tier.name);
           const hasDiscount = appliedPromo && discounted < tier.price;
           const fmtPrice = (n) => n === 0 ? "Gratuit" : edN(n) + " FCFA";
           const priceBlock = hasDiscount
             ? `<div class="text-right">
                  <p class="text-xs text-gray-400 line-through font-bold">${fmtPrice(tier.price)}</p>
                  <p class="font-headline font-extrabold text-base text-green-600 whitespace-nowrap">${fmtPrice(discounted)}</p>
                </div>`
             : `<p class="font-headline font-extrabold text-base whitespace-nowrap ${classesTextePrix}">${fmtPrice(tier.price)}</p>`;
           const left = tier.seats_available;
           const leftLine = (availableTiers.length > 1 && typeof left === "number" && left > 0 && left <= 50)
             ? `<p class="text-[11px] font-bold text-red-600">Plus que ${edN(left)} place${left > 1 ? "s" : ""}</p>` : "";

           return `
               <div data-on-click="selectTier(${Number(index)})" role="radio" aria-checked="${isSelected}" class="cursor-pointer border-2 rounded-[1.25rem] py-4 px-4 flex items-center gap-3 transition-all duration-200 ${classesBordure}">
                   <div class="flex items-center justify-center w-10 h-10 rounded-full border ${classesBadge} shrink-0">
                       <span class="material-symbols-outlined text-primary text-xl" style="font-variation-settings: 'FILL' 1;">${isSelected ? "check_circle" : "local_activity"}</span>
                   </div>
                   <div class="flex-1 min-w-0">
                       <p class="font-headline font-extrabold text-base leading-tight ${classesTexteTitre}">${_btEscapeHtml(tier.name)}</p>
                       ${Number(tier.per_ticket) > 1 ? `<p class="text-[11px] font-bold ${classesTexteAcces}">1 billet = ${edN(Number(tier.per_ticket))} personnes</p>` : ""}
                       ${leftLine}
                   </div>
                   ${priceBlock}
               </div>
           `;
         })
         .join("");

       updateReserveButton();
     }

 function selectTier(index) {
   selectedTierIndex = index;
   renderTiers();
 }

 // Lot 5.5 : 5 billets payants par commande, 3 gratuits par compte ; jamais plus que les places restantes
 function maxQty() {
   if (!currentEvent || !availableTiers.length) return 1;
   const t = selectedTierIndex !== null ? availableTiers[selectedTierIndex] : availableTiers[0];
   const free = computeDiscountedPrice(Number(t.price) || 0, t.name) === 0;
   const left = typeof currentEvent.seats_available === "number" ? currentEvent.seats_available : 99;
   return Math.max(1, Math.min(free ? 3 : 5, left));
 }
 function renderQty() {
   const wrap = document.getElementById("qty-wrap");
   if (!wrap || !currentEvent) return;
   const isPast = edVentesCloses();
   const m = maxQty();
   if (qty > m) qty = m;
   wrap.classList.toggle("hidden", isPast || !availableTiers.length || m < 2 || !edIsBuyer());
   document.getElementById("qty-val").textContent = qty;
   document.getElementById("qty-minus").disabled = qty <= 1;
   document.getElementById("qty-plus").disabled = qty >= m;
   document.getElementById("qty-hint").textContent = m + " maximum · un pass QR par billet, à envoyer à chacun.";
 }
 function changeQty(d) { qty = Math.max(1, Math.min(maxQty(), qty + d)); renderQty(); updateReserveButton(); }

 // 4. Mettre à jour le bouton de réservation
 // Comptes fan (et admin) uniquement ; visiteur non connecté : il se connectera au paiement
 function edIsBuyer() {
   const u = (typeof btAuth !== "undefined" && btAuth.getUser && btAuth.getUser()) || null;
   return !u || ["fan", "admin"].indexOf(u.role) >= 0;
 }

 function updateReserveButton() {
   const btn = document.getElementById("btn-reserve");
   if (!btn) return;

   if (!edIsBuyer() && availableTiers.length) {
     btn.disabled = true;
     btn.className = "w-full py-4 md:py-5 rounded-2xl bg-gray-100 text-gray-500 font-bold text-sm cursor-not-allowed";
     btn.innerHTML = "Achat réservé aux comptes fan";
     document.getElementById("buyer-note").classList.remove("hidden");
     const promo = document.getElementById("promo-input-wrap");
     if (promo) promo.classList.add("hidden");
     return;
   }

   // Cas complet
   if (availableTiers.length === 0) {
     btn.disabled = true;
     btn.className =
       "w-full py-4 md:py-5 rounded-2xl bg-gray-100 text-gray-400 font-bold text-sm transition-all cursor-not-allowed";
     btn.innerHTML = currentEvent && currentEvent.is_demo ? "Événement d'exemple"
       : currentEvent && currentEvent.sales_paused && currentEvent.is_active !== false ? "Ventes suspendues"
       : currentEvent && currentEvent.is_active === false ? "Billetterie fermée" : "Événement Complet";
     return;
   }

   // Rien de sélectionné
   if (selectedTierIndex === null) {
     btn.disabled = true;
     btn.className =
       "w-full py-4 md:py-5 rounded-2xl bg-surface-container-high text-on-surface-variant font-bold text-sm transition-all cursor-not-allowed";
     btn.innerHTML = "Choisir un billet";
   }
   // Billet sélectionné
   else {
     const selectedTier = availableTiers[selectedTierIndex];
     const finalPrice = computeDiscountedPrice(selectedTier.price, selectedTier.name);  // Chantier 19.A
     btn.disabled = false;
     btn.className =
       "w-full py-4 md:py-5 rounded-2xl bg-primary text-white font-bold text-sm transition-all hover:bg-primary-container shadow-lg shadow-primary/20 active:scale-95";
     renderQty();
     btn.innerHTML = finalPrice === 0
       ? `<span class="material-symbols-outlined align-middle text-base">confirmation_number</span> ` +
         (qty > 1 ? `Obtenir mes ${qty} billets gratuits` : `Obtenir mon billet gratuit`)
       : (qty > 1 ? `Réserver ${qty} billets • ${edN(finalPrice * qty)} FCFA` : `Réserver • ${edN(finalPrice)} FCFA`);
   }
 }

 // 5. Passer à la caisse
// 5. Passer à la caisse
 function proceedToCheckout() {
   if (
     !currentEvent ||
     selectedTierIndex === null ||
     availableTiers.length === 0
   )
     return;

   const selected = availableTiers[selectedTierIndex];

   const urlParams = new URLSearchParams();
   urlParams.append("id", currentEvent.id);
   urlParams.append("title", currentEvent.title);
   urlParams.append("tier", selected.name);
   urlParams.append("price", selected.price);
   if (qty > 1) urlParams.append("qty", qty);   // Lot 5.5
   // Chantier 19.A : propagation du code promo (UNIQUEMENT s'il a été validé)
   if (appliedPromo && appliedPromo.code) {
     urlParams.append("promo", appliedPromo.code);
   }
   
   window.location.href = "checkout.html?" + urlParams.toString();
 }
 // ==========================================
 // 6. Charger les "Autres événements"
 // ==========================================
 // ════════════════════════════════════════════════════════
 // Lot 5 : infos pratiques, organisateur, panneau billets (téléphone),
 // « À découvrir aussi »
 // ════════════════════════════════════════════════════════
 // Milliers séparés par une espace insécable classique (l'espace fine de
 // toLocaleString n'existe pas dans la police des titres : « 5000 »).
 function edN(n) { return String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }
 function edPrice(n) { return n > 0 ? edN(n) + " FCFA" : "Gratuit"; }
 // Texte brut : décode « &amp; » laissé par le nettoyage serveur, sans exécuter de HTML.
 function edPlain(html) {
   if (!html) return "";
   var doc = new DOMParser().parseFromString(String(html).replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>\s*<p[^>]*>/gi, "\n\n"), "text/html");
   return (doc.body.textContent || "").trim();
 }
 function edBangui(iso, opts) { return new Date(iso).toLocaleString("fr-FR", Object.assign({ timeZone: "Africa/Bangui" }, opts)); }

 function edTix(open) {
   var t = document.getElementById("tix"), b = document.getElementById("tix-backdrop");
   if (!t) return;
   t.classList.toggle("tix-open", !!open);
   b.classList.toggle("hidden", !open);
   document.body.style.overflow = open ? "hidden" : "";
 }

 function edIcs() {
   var e = currentEvent; if (!e || !e.event_date) return;
   var start = new Date(e.event_date), end = new Date(start.getTime() + 3 * 3600000);
   var f = function (d) { return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); };
   var esc = function (s) { return String(s || "").replace(/[\\,;]/g, function (c) { return "\\" + c; }).replace(/\n/g, "\\n"); };
   var url = (typeof buildShareLink === "function") ? buildShareLink() : location.href;
   var ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GoEvent//FR", "BEGIN:VEVENT",
     "UID:goevent-" + e.id + "@goevent.africa", "DTSTAMP:" + f(new Date()), "DTSTART:" + f(start), "DTEND:" + f(end),
     "SUMMARY:" + esc(e.title), "LOCATION:" + esc(e.location), "DESCRIPTION:" + esc("Billets : " + url), "URL:" + url,
     "END:VEVENT", "END:VCALENDAR"].join("\r\n");
   var a = document.createElement("a");
   a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
   a.download = "goevent-" + (e.slug || e.id) + ".ics";
   document.body.appendChild(a); a.click(); a.remove();
 }

 async function edOrganizer() {
   var e = currentEvent; if (!e || !e.organizer_id) return;
   var btn = document.getElementById("follow-btn");
   try {
     var o = await btApi.get("/organizers/" + e.organizer_id + "/card");
     var av = document.getElementById("org-avatar");
     if (av) av.textContent = o.initials || "GO";
     var st = document.getElementById("org-stats");
     if (st) st.textContent = o.events_count + " événement" + (o.events_count > 1 ? "s" : "") + " · " +
       o.followers_count + " abonné" + (o.followers_count > 1 ? "s" : "");
     var paint = function (on) {
       btn.textContent = on ? "Suivi ✓" : "Suivre";
       btn.className = "shrink-0 px-4 py-2 rounded-full border-2 text-sm font-bold " +
         (on ? "border-gray-200 text-gray-600 bg-gray-50" : "border-primary text-primary hover:bg-primary hover:text-white");
     };
     paint(o.is_followed);
     btn.onclick = async function () {
       if (!btAuth.isLogged()) {
         btToast("Connectez-vous pour suivre cet organisateur.", "info");
         setTimeout(function () { location.href = "login.html?redirect=" + encodeURIComponent(location.pathname + location.search); }, 900);
         return;
       }
       btn.disabled = true;
       try { var r = await btApi.post("/organizers/" + e.organizer_id + "/follow", {}); paint(r.is_followed); btToast(r.message, "success"); }
       catch (ex) { btToast(ex.message || "Erreur", "error"); }
       btn.disabled = false;
     };
   } catch (ex) { /* bloc organisateur sans statistiques */ }
 }

 function edExtras(isPast) {
   var e = currentEvent; if (!e) return;
   document.title = e.title + " — GoEvent";
   var minPrice = (availableTiers.length ? availableTiers : [{ price: e.price || 0 }])
     .reduce(function (m, t) { return Math.min(m, Number(t.price) || 0); }, Infinity);
   // Pastilles sous le titre : date, lieu, prix
   var chips = document.getElementById("e-hero-chips");
   if (chips) {
     var c = [];
     if (e.event_date) c.push(edBangui(e.event_date, { weekday: "short", day: "numeric", month: "short" }) + " · " +
       edBangui(e.event_date, { hour: "2-digit", minute: "2-digit" }).replace(":", "h"));
     if (e.location) c.push(e.location);
     chips.innerHTML = c.map(function (t) { return '<span class="bg-white/15 backdrop-blur px-3 py-1 rounded-full">' + _btEscapeHtml(t) + "</span>"; }).join("") +
       (isPast ? '<span class="bg-gray-900/80 px-3 py-1 rounded-full">' + edLibelleClos() + "</span>"
         : '<span class="bg-secondary-container text-black px-3 py-1 rounded-full">' + (minPrice > 0 ? "dès " + edPrice(minPrice) : "Gratuit") + "</span>") +
       (e.is_demo ? '<span class="bg-amber-100 text-amber-800 px-3 py-1 rounded-full font-black">Exemple</span>' : "");
   }
   // Agenda + itinéraire
   var cal = document.getElementById("add-cal");
   if (cal && !isPast && e.event_date) { cal.classList.remove("hidden"); cal.onclick = edIcs; }
   var maps = document.getElementById("maps-link");
   if (maps && e.location) {
     maps.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(e.location + ", Centrafrique");
     maps.classList.remove("hidden");
   }
   document.getElementById("follow-btn").classList.remove("hidden");
   edOrganizer();
   // Barre fixe téléphone + panneau billets
   var bar = document.getElementById("buy-bar"), bb = document.getElementById("buy-bar-btn");
   var lab = document.getElementById("buy-bar-label"), pr = document.getElementById("buy-bar-price");
   if (bar) {
     bar.classList.remove("hidden");
     if (isPast) { lab.textContent = edLibelleClos() === "Terminé" ? "Événement terminé" : "Billetterie"; pr.textContent = edBangui(e.event_date, { day: "numeric", month: "long" }); bb.disabled = true; bb.textContent = edLibelleClos(); }
     else if (!availableTiers.length) {
       var etat = e.is_demo ? "Exemple" : e.is_active === false ? "Fermée" : e.sales_paused ? "Suspendue" : "Complet";
       lab.textContent = "Billetterie"; pr.textContent = etat; bb.disabled = true; bb.textContent = etat;
     }
     else {
       lab.textContent = minPrice > 0 ? "À partir de" : "Entrée"; pr.textContent = edPrice(minPrice); bb.onclick = function () { edTix(true); };
       if (!edIsBuyer()) bb.textContent = "Voir les billets";
     }
   }
   document.getElementById("tix-close").onclick = function () { edTix(false); };
   document.getElementById("qty-minus").onclick = function () { changeQty(-1); };
   document.getElementById("qty-plus").onclick = function () { changeQty(1); };
   renderQty();
   document.getElementById("tix-backdrop").onclick = function () { edTix(false); };
   document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") edTix(false); });
 }

 // « À découvrir aussi » : même organisateur → mis en avant → même catégorie → les plus proches
 async function loadOtherEvents() {
   var grid = document.getElementById("suggestions-grid"), sec = document.getElementById("related-section");
   if (!grid || !currentEvent) return;
   try {
     var list = await btApi.get("/events/" + currentEvent.id + "/related?limit=6");
     if (!list || !list.length) { sec.classList.add("hidden"); return; }
     grid.innerHTML = list.map(function (e, i) {
       var tag = e.is_demo ? "Exemple" : e.related_reason === "organizer" ? "Même organisateur" : (e.is_boosted && !e.is_sold_out ? "À la une" : "");
       return '<a href="event_detail.html?id=' + e.id + '" class="snap-start shrink-0 w-[72%] sm:w-[45%] md:w-auto bg-white rounded-3xl overflow-hidden shadow-sm border border-gray-100 hover:shadow-xl transition-shadow flex flex-col' + (i > 2 ? " md:hidden" : "") + '">' +
         '<div class="relative aspect-[16/10] bg-gray-100"><img src="' + _btEscapeHtml(e.cover_image_url || "icons/event-default.svg") + '" alt="" loading="lazy" class="w-full h-full object-cover" data-on-error="imgSrc(this, \'icons/event-default.svg\')">' +
         '<span class="absolute top-3 left-3 bg-white/95 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider text-primary">' + _btEscapeHtml(e.category || "Événement") + "</span>" +
         (e.is_sold_out ? '<span class="absolute top-3 right-3 bg-gray-900/90 text-white px-2 py-0.5 rounded-full text-[10px] font-black uppercase">Complet</span>' : "") + "</div>" +
         '<div class="p-4 flex-1 flex flex-col">' +
         (tag ? '<p class="text-[10px] font-black uppercase tracking-widest ' + (tag === "À la une" ? "text-orange-600" : tag === "Exemple" ? "text-amber-800" : "text-gray-400") + ' mb-1">' + tag + "</p>" : "") +
         '<p class="text-xs text-primary font-bold">' + _btEscapeHtml(edBangui(e.event_date, { weekday: "short", day: "numeric", month: "short" })) + "</p>" +
         '<h4 class="font-headline font-extrabold text-gray-900 text-base leading-tight line-clamp-2 mt-0.5">' + _btEscapeHtml(e.title) + "</h4>" +
         '<p class="text-sm text-gray-500 truncate mt-0.5">' + _btEscapeHtml(e.location || "") + "</p>" +
         '<p class="mt-auto pt-3 font-extrabold ' + (e.price > 0 ? "text-secondary" : "text-primary") + '">' + edPrice(e.price) + "</p></div></a>";
     }).join("");
     sec.classList.remove("hidden");
   } catch (error) {
     sec.classList.add("hidden");
   }
 }

 const mainImage = document.getElementById("e-image");
 const lightbox = document.getElementById("image-lightbox");
 const lightboxImg = document.getElementById("lightbox-img");
 const closeBtn = document.getElementById("close-lightbox");

 function openLightbox() {
   if (!mainImage || !mainImage.src) return;
   lightboxImg.src = mainImage.src; // On copie l'image

   lightbox.classList.remove("hidden");
   lightbox.classList.add("flex");

   // Léger délai pour déclencher l'animation CSS
   setTimeout(() => {
     lightbox.classList.remove("opacity-0");
     lightboxImg.classList.remove("scale-90");
     lightboxImg.classList.add("scale-100"); // L'image zoome vers nous
   }, 10);
 }

 function closeLightboxFunc() {
   lightbox.classList.add("opacity-0");
   lightboxImg.classList.remove("scale-100");
   lightboxImg.classList.add("scale-90"); // L'image recule

   // On attend la fin de l'animation pour la cacher vraiment
   setTimeout(() => {
     lightbox.classList.add("hidden");
     lightbox.classList.remove("flex");
     lightboxImg.src = "";
   }, 300);
 }

 // Les déclencheurs (Clics)
 if (mainImage) mainImage.addEventListener("click", openLightbox);
 if (closeBtn) closeBtn.addEventListener("click", closeLightboxFunc);
 if (lightbox) {
   lightbox.addEventListener("click", function (event) {
     // Si on clique sur le fond noir (et pas sur l'image elle-même), ça ferme
     if (event.target === lightbox) closeLightboxFunc();
   });
 }
 document.getElementById("footer").innerHTML = btFooter();
 // ════════════════════════════════════════════════════════
 // PARTAGE D'ÉVÉNEMENT
 // ════════════════════════════════════════════════════════
 
function buildShareLink() {
   const eventSlug = currentEvent?.slug;
   if (eventSlug) return `https://goevent.africa/e/${eventSlug}`;
   return `https://goevent.africa/event_detail.html?id=${currentEvent?.id}`;
 }
 
 function buildShareMessage() {
   if (!currentEvent) return "";
 
   const date = currentEvent.event_date 
     ? new Date(currentEvent.event_date).toLocaleString("fr-FR", {
         timeZone: "Africa/Bangui",
         weekday: "long", day: "numeric", month: "long", year: "numeric",
         hour: "2-digit", minute: "2-digit"
       })
     : "Date à confirmer";
 
   const orga = currentEvent.organizer || currentEvent.organizer_name || "Organisateur";
   const price = currentEvent.price 
     ? `${currentEvent.price.toLocaleString("fr-FR")} FCFA` 
     : "Prix à confirmer";
 
   return `🎉 ${currentEvent.title}
 
   📅 ${date}
   📍 ${currentEvent.location || "Lieu à confirmer"}
   💰 À partir de ${price}
   🎤 Organisé par ${orga}
   
   Réserve ta place sur GoEvent :
   ${buildShareLink()}`;
 }
 
 function openShareModal() {
   if (!currentEvent) {
     if (typeof btToast === "function") btToast("Événement non chargé", "error");
     return;
   }
 
   // Mettre à jour les aperçus
   document.getElementById("share-link-preview").textContent = buildShareLink();
   document.getElementById("share-message-preview").textContent = buildShareMessage();
 
   // Afficher la modale
   const modal = document.getElementById("share-modal");
   modal.classList.remove("hidden");
   modal.classList.add("flex");
 }
 
 function closeShareModal() {
   const modal = document.getElementById("share-modal");
   modal.classList.add("hidden");
   modal.classList.remove("flex");
 }
 
 // Fermer en cliquant en dehors
 document.addEventListener("DOMContentLoaded", function() {
   const modal = document.getElementById("share-modal");
   if (modal) {
     modal.addEventListener("click", function(e) {
       if (e.target.id === "share-modal") closeShareModal();
     });
   }
 });
 
 // Fermer avec Escape
 document.addEventListener("keydown", function(e) {
   if (e.key === "Escape") {
     const modal = document.getElementById("share-modal");
     if (modal && !modal.classList.contains("hidden")) closeShareModal();
   }
 });
 
 // ─── WhatsApp ─────────────────────────────────────
 function shareWhatsApp() {
   const message = encodeURIComponent(buildShareMessage());
   window.open(`https://api.whatsapp.com/send?text=${message}`, "_blank");
 }
 
 // ─── Facebook ─────────────────────────────────────
 function shareFacebook() {
   const url = encodeURIComponent(buildShareLink());
   window.open(`https://www.facebook.com/sharer/sharer.php?u=${url}`, "_blank", "width=600,height=400");
 }
 
 // ─── Copier lien ─────────────────────────────────────
 async function copyShareLink() {
   try {
     await navigator.clipboard.writeText(buildShareLink());
 
     // Feedback visuel
     const icon = document.getElementById("copy-icon");
     const label = document.getElementById("copy-label");
     if (icon) icon.textContent = "check_circle";
     if (label) label.textContent = "Copié !";
 
     setTimeout(() => {
       if (icon) icon.textContent = "content_copy";
       if (label) label.textContent = "Copier le lien";
     }, 2000);
 
     if (typeof btToast === "function") btToast("Lien copié !", "success");
   } catch (err) {
     console.error("Erreur copie:", err);
     if (typeof btToast === "function") btToast("Impossible de copier", "error");
   }
 }
 
 // ─── QR Code ─────────────────────────────────────
 function downloadQrCode() {
   if (!currentEvent) return;
   // QR généré dans le navigateur (bt-api.js) : plus d'appel à un service tiers
   btQrReady().then(function () {
     const a = document.createElement("a");
     a.href = btQrDataUrl(buildShareLink(), 1024, 4);
     const safeTitle = (currentEvent.title || "evenement")
       .replace(/[^a-zA-Z0-9\s-_]/g, "_").substring(0, 40);
     a.download = `GoEvent_QR_${safeTitle}.png`;
     document.body.appendChild(a);
     a.click();
     document.body.removeChild(a);
     if (typeof btToast === "function") btToast("QR Code téléchargé !", "success");
   }).catch(function (err) {
     console.error("Erreur QR:", err);
     if (typeof btToast === "function") btToast("Erreur lors de la génération du QR", "error");
   });
 }

function removePromoBanner() {
  const b = document.getElementById("promo-banner");
  if (b) b.remove();
}

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  applyManualPromo: () => applyManualPromo, clearPromo: () => clearPromo, closeShareModal: () => closeShareModal,
  copyShareLink: () => copyShareLink, downloadQrCode: () => downloadQrCode, openShareModal: () => openShareModal,
  proceedToCheckout: () => proceedToCheckout, removePromoBanner: () => removePromoBanner, selectTier: () => selectTier,
  shareFacebook: () => shareFacebook, shareWhatsApp: () => shareWhatsApp,
});
