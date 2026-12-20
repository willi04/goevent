// Extrait de user_dashboard.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
 let user = {};

 document.addEventListener("DOMContentLoaded", async () => {
   if (typeof requireAuth === "function") requireAuth();
   const navEl = document.getElementById("navbar");
   const footEl = document.getElementById("dash-footer");

   if (navEl && typeof btNavbar === "function")
     navEl.innerHTML = btNavbar();
   if (footEl && typeof btFooter === "function")
     footEl.innerHTML = btFooter();

   if (!btAuth.isLogged()) {
     window.location.href = "login.html";
     return;
   }
   // Sections drawer (Aide + Support WhatsApp + Inviter)
   var drawerSectionsEl = document.getElementById("mobile-drawer-sections");
   if (drawerSectionsEl && typeof btMobileDrawerSections === "function") {
     drawerSectionsEl.innerHTML = (typeof btMobileDrawerCompact === "function" ? btMobileDrawerCompact() : btMobileDrawerSections());
   }
   // Bottom nav mobile (composant centralisé bt-api.js)
   if (typeof btMobileBottomNav === "function") {
     var bnEl = document.getElementById("bottom-nav-mobile");
     if (bnEl) bnEl.innerHTML = btMobileBottomNav("compte");
   }
   
   // Profil complet (email, photo) depuis l'API : rien n'est gardé dans le navigateur
   user = await btAuth.loadProfile(true);

   const personalName = user.full_name || user.name || "Fan";
   document
     .querySelectorAll(".dyn-user-name")
     .forEach((el) => (el.textContent = personalName));

   const sbName = document.getElementById("sb-name");
   const welcomeMsg = document.getElementById("welcome-msg");
   const avatar = document.getElementById("sb-avatar");
   const moAvatar = document.getElementById("mo-avatar");

   if (sbName) sbName.textContent = personalName;
   if (welcomeMsg)
     welcomeMsg.textContent =
       "Bonjour, " + personalName.split(" ")[0] + " 👋";

   const initialText =
     typeof btInitials === "function"
       ? btInitials(personalName)
       : personalName.charAt(0);
   if (avatar && !user.profile_picture) avatar.textContent = initialText;
   if (moAvatar && !user.profile_picture)
     moAvatar.textContent = initialText;
   const avatarPreview = document.getElementById("settings-avatar-preview");
   if (avatarPreview && !user.profile_picture && typeof btAvatarSvg === "function")
     avatarPreview.src = btAvatarSvg(personalName);   // initiales, sans service tiers

   const inputFullName = document.getElementById("set-fullname");
   const inputEmail = document.getElementById("set-email");
   const inputPhone = document.getElementById("set-phone");
   const inputOrange = document.getElementById("set-orangemoney");
   const inputPin = document.getElementById("set-pin");

   if (inputFullName) inputFullName.value = personalName;
   if (typeof btEmailField === "function") btEmailField("set-email");   // lot V : lecture seule + code
   if (typeof btEmailBanner === "function") btEmailBanner();
   if (inputPhone) inputPhone.value = user.phone_number || "";
   if (inputOrange) inputOrange.value = user.orange_money || "";

   setTimeout(initAvatarUpload, 500);

   if (inputFullName)
     inputFullName.addEventListener("input", validateSettingsForm);
   if (inputOrange)
     inputOrange.addEventListener("input", validateSettingsForm);
   if (inputPin) inputPin.addEventListener("input", validatePinForm);
   const inputCurrentPin = document.getElementById("current-pin");
   if (inputCurrentPin)
     inputCurrentPin.addEventListener("input", validatePinForm);
   validateSettingsForm();
   validatePinForm();

   try {
     await loadDashboardData();
   } catch (e) {
     console.error("Erreur chargement dashboard:", e);
   }
 });

 // Gestion de l'ouverture/fermeture du menu Hamburger
 function toggleMobileMenu() {
   const menu = document.getElementById("mobile-menu");
   const drawer = document.getElementById("mobile-drawer");

   if (menu.classList.contains("hidden")) {
     document.documentElement.classList.add("overflow-hidden");   // lot M4 : la page ne défile plus sous le menu
     menu.classList.remove("hidden");
     setTimeout(() => {
       menu.classList.remove("opacity-0");
       drawer.classList.remove("translate-x-full");
     }, 10);
   } else {
     document.documentElement.classList.remove("overflow-hidden");
     menu.classList.add("opacity-0");
     drawer.classList.add("translate-x-full");
     setTimeout(() => {
       menu.classList.add("hidden");
     }, 300);
   }
 }

 function validateSettingsForm() {
   const btn = document.getElementById("btn-save-settings");
   if (!btn) return;

   const name = document.getElementById("set-fullname").value.trim();
   const orange = document.getElementById("set-orangemoney").value.trim();

   const origName = user.full_name || user.name || "Fan";
   const origOrange = user.orange_money || "";

   const hasChanged = name !== origName || orange !== origOrange;

   let isValid = name.length >= 2;

   // Lot V : l'adresse ne se modifie plus ici (btShowEmail : PIN + code)

   btn.disabled = !(isValid && hasChanged);
 }

 function validatePinForm() {
   const btn = document.getElementById("save-pin-btn");
   const cur = document.getElementById("current-pin");
   const pin = document.getElementById("set-pin");
   if (!btn || !pin || !cur) return;
   const curOk = /^\d{6}$/.test(cur.value.trim());
   const newOk = /^\d{6}$/.test(pin.value.trim());
   btn.disabled = !(curOk && newOk);
 }

 function showSection(id) {
   ["dash", "payment", "tickets", "settings"].forEach(function (s) {
     const el = document.getElementById("sec-" + s);
     if (el) el.classList.add("hidden");
   });

   const target = document.getElementById("sec-" + id);
   if (target) target.classList.remove("hidden");

   // Gérer les menus PC
   document.querySelectorAll(".sb-link").forEach(function (l) {
     l.classList.remove("active");
   });
   const linkPC = document.getElementById("link-" + id);
   if (linkPC) linkPC.classList.add("active");

   // Gérer le Drawer Menu Mobile (Menu Tiroir)
   document.querySelectorAll(".mo-link-drawer").forEach(function (l) {
     l.classList.remove("active");
   });
   const linkDrawer = document.getElementById("mo-link-" + id + "-drawer");
   if (linkDrawer) linkDrawer.classList.add("active");
 }

 function initAvatarUpload() {
   const avatarInput = document.getElementById("avatar-upload");
   if (!avatarInput) return;

   const updateAllAvatars = (base64) => {
     const preview = document.getElementById("settings-avatar-preview");
     const sbAvatar = document.getElementById("sb-avatar");
     const moAvatar = document.getElementById("mo-avatar");

     if (preview) preview.src = base64;
     if (sbAvatar)
       sbAvatar.innerHTML = `<img src="${base64}" class="w-full h-full rounded-full object-cover">`;
     if (moAvatar)
       moAvatar.innerHTML = `<img src="${base64}" class="w-full h-full rounded-full object-cover">`;
   };

   if (user && user.profile_picture)
     updateAllAvatars(user.profile_picture);

   avatarInput.addEventListener("change", async (e) => {
     const file = e.target.files[0];
     if (!file) return;

     if (file.size > 5 * 1024 * 1024) {
       if (typeof btToast === "function")
         btToast("L'image est trop lourde (Max 5MB).", "error");
       return;
     }

     if (typeof btToast === "function") btToast("Compression en cours...", "info");
     
     try {
       // Compression à 500x500 max, cible 500 Ko (avatar = petite zone)
       const base64String = await btCompressImage(file, {
         maxWidth: 500,
         maxHeight: 500,
         targetBytes: 500 * 1024,
         skipBelow: 100 * 1024,
       });
       
       updateAllAvatars(base64String);
       if (typeof btToast === "function")
         btToast("Sauvegarde en cours...", "info");

       try {
         await btApi.put("/auth/me", { profile_picture: base64String });
         user.profile_picture = base64String;
         btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user);
         if (typeof btToast === "function")
           btToast("Photo mise à jour !", "success");
       } catch (err) {
         if (typeof btToast === "function")
           btToast("Erreur lors de la sauvegarde.", "error");
       }
     } catch (err) {
       if (typeof btToast === "function")
         btToast(err.message || "Erreur compression image", "error");
     }
   });
 }

 async function saveUserSettings() {
   const btn = document.getElementById("btn-save-settings");
   const origText = btn.innerHTML;
   btn.innerHTML = "Enregistrement...";
   btn.disabled = true;

   const newFullName = document
     .getElementById("set-fullname")
     .value.trim();
   let newOrangeMoney = document
     .getElementById("set-orangemoney")
     .value.trim();
   if (newOrangeMoney && !newOrangeMoney.startsWith("+236"))
     newOrangeMoney = "+236" + newOrangeMoney;

   try {
     await btApi.put("/auth/me", {
       full_name: newFullName,
       orange_money: newOrangeMoney,
     });

     user.full_name = newFullName;
     user.orange_money = newOrangeMoney;
     btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user);

     document
       .querySelectorAll(".dyn-user-name")
       .forEach((el) => (el.textContent = newFullName));

     const welcomeMsg = document.getElementById("welcome-msg");
     if (welcomeMsg)
       welcomeMsg.textContent =
         "Bonjour, " + newFullName.split(" ")[0] + " 👋";

     if (typeof btToast === "function")
       btToast("Paramètres mis à jour avec succès !", "success");
   } catch (error) {
     if (typeof btToast === "function")
       btToast(error.message || "Erreur lors de la sauvegarde", "error");
     else alert("Erreur lors de la sauvegarde");
   } finally {
     btn.innerHTML = origText;
     validateSettingsForm();
   }
 }

async function updatePin() {
     const btn = document.getElementById("save-pin-btn");
     const curEl = document.getElementById("current-pin");
     const newEl = document.getElementById("set-pin");
     if (!btn || !curEl || !newEl) return;

     const oldPin = curEl.value.trim();
     const newPin = newEl.value.trim();

     if (!/^\d{6}$/.test(oldPin)) {
         btToast("PIN actuel invalide (6 chiffres requis)", "error");
         return;
     }
     if (!/^\d{6}$/.test(newPin)) {
         btToast("Nouveau PIN invalide (6 chiffres requis)", "error");
         return;
     }
     if (oldPin === newPin) {
         btToast("Le nouveau PIN doit être différent de l'actuel", "error");
         return;
     }

     const origText = btn.innerHTML;
     btn.disabled = true;
     btn.innerHTML = "Mise à jour...";
     try {
         await btApi.put("/auth/pin", { old_pin: oldPin, new_pin: newPin });
         btToast("Code PIN modifié avec succès !", "success");
         curEl.value = "";
         newEl.value = "";
     } catch (e) {
         btToast(e.message || "Erreur lors de la modification du PIN", "error");
     } finally {
         btn.innerHTML = origText;
         validatePinForm();
     }
 }
 
 // Lot M1 : un seul format de nombre (espace insécable ordinaire). toLocaleString("fr-FR") pose
 // une espace fine (U+202F) que la police n'affiche presque pas : « 1395000 ».
 function nbF(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0"); }
 function formatPrice(price) { return Number(price) > 0 ? nbF(price) + "\u00a0FCFA" : "Gratuit"; }
 const TZ_BANGUI = "Africa/Bangui";
 function dateCourte(iso) {
   return iso ? new Date(iso).toLocaleString("fr-FR", { timeZone: TZ_BANGUI, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(":", "h") : "";
 }
 const STATUTS = {
   paye: ["Payé", "text-green-600"], paye_cash: ["Payé", "text-green-600"],
   en_attente_om: ["Paiement en cours", "text-orange-600"],
   annule: ["Annulé", "text-gray-500"],
   annule_rembourse_en_attente: ["Remboursement en cours", "text-blue-700"],
   annule_rembourse: ["Remboursé", "text-blue-700"],
   echec_paiement: ["Paiement échoué", "text-red-600"], echec_init_ngser: ["Paiement échoué", "text-red-600"],
   expire_abandonne: ["Paiement non finalisé", "text-gray-500"], expire_sans_preuve: ["Paiement non finalisé", "text-gray-500"],
 };
 function statutFr(st) { return STATUTS[st] || [st || "", "text-gray-500"]; }

 // Billets du compte (une seule requête pour « Mes billets », l'historique et les recommandations).
 // Hors ligne : dernière liste gardée sur l'appareil (QR générés localement), effacée à la
 // déconnexion avec les autres clés goevent_offline_ (bt-api.js, btAuth.logout).
 function cleHorsLigne() { return "goevent_offline_billets:" + ((user && user.id) || "moi"); }
 async function chargerBilletsCompte() {
   try {
     const billets = await btApi.get("/tickets/my");
     window._tousBillets = billets;
     window._billetsHorsLigne = null;
     try { localStorage.setItem(cleHorsLigne(), JSON.stringify({ at: new Date().toISOString(), billets: billets.filter((b) => b.payment_status === "paye" || b.payment_status === "paye_cash") })); } catch (e) { /* stockage plein ou refusé */ }
     return billets;
   } catch (e) {
     let cache = null;
     try { cache = JSON.parse(localStorage.getItem(cleHorsLigne()) || "null"); } catch (e2) { cache = null; }
     if (cache && Array.isArray(cache.billets)) {
       window._tousBillets = cache.billets;
       window._billetsHorsLigne = cache.at;
       return cache.billets;
     }
     throw e;
   }
 }

 async function loadDashboardData() {
   try {
     const statsData = await btApi.get("/dashboard/stats");
     document.getElementById("s-tickets").textContent = statsData.total_tickets || 0;
     document.getElementById("s-upcoming").textContent = String(statsData.upcoming_events || 0).padStart(2, "0");
     document.getElementById("s-spend").textContent = nbF(statsData.total_spend || 0);
     renderTickets(statsData.tickets || []);
   } catch (error) {
     console.error("Erreur dashboard:", error);
   }
   let billets = [];
   try { billets = await chargerBilletsCompte(); } catch (e) { /* recommandations sans exclusion */ }
   renderHistoriquePaiements(billets);
   try {
     // Futurs uniquement, limite large pour pouvoir prioriser les boostés
     const response = await btApi.get("/events?upcoming_only=true&limit=30");
     const eventsList = Array.isArray(response) ? response : response.events || [];
     const achetes = new Set(billets.filter((b) => b.payment_status === "paye" || b.payment_status === "en_attente_om").map((b) => b.event_id));
     renderRecommended(eventsList.filter((e) => !achetes.has(e.id) && !e.is_sold_out && !e.sales_paused));
   } catch (error) {
     console.error("Erreur recommandations:", error);
   }
 }

 // Lot M1 : historique réel (avant : « ✓ Connecté » et « Aucune transaction » écrits en dur).
 // Une ligne par commande : date, événement, nombre de billets, montant, statut.
 function renderHistoriquePaiements(billets) {
   const box = document.getElementById("pay-history");
   if (!box) return;
   const commandes = [];
   const parRef = {};
   (billets || []).filter((b) => b.payment_method !== "gratuit" && b.payment_method !== "courtoisie").forEach((b) => {
     const ref = b.order_ref || "t" + b.ticket_id;
     if (!parRef[ref]) { parRef[ref] = { ref: ref, date: b.purchased_at, titre: b.event_title, n: 0, montant: 0, statut: b.payment_status, remb: null }; commandes.push(parRef[ref]); }
     const c = parRef[ref];
     c.n += 1;
     c.montant += Number(b.price) || 0;
     if (b.refund) c.remb = (c.remb || 0) + (Number(b.refund.amount) || 0);
   });
   if (!commandes.length) {
     box.innerHTML = '<p class="text-center text-gray-400 text-sm py-6">Aucun paiement pour le moment.</p>';
     return;
   }
   box.innerHTML = commandes.slice(0, 30).map((c) => {
     const st = statutFr(c.statut);
     const quand = c.date ? new Date(c.date + (/[zZ]|[+-]\d\d:?\d\d$/.test(c.date) ? "" : "Z")).toLocaleDateString("fr-FR", { timeZone: TZ_BANGUI, day: "numeric", month: "short", year: "numeric" }) : "";
     return `<div class="flex items-center justify-between gap-3 py-3">
         <div class="min-w-0">
           <p class="font-bold text-sm text-gray-900 truncate">${_btEscapeHtml(c.titre || "Événement")}</p>
           <p class="text-xs text-gray-500">${_btEscapeHtml([quand, c.n + " billet" + (c.n > 1 ? "s" : "")].filter(Boolean).join(" · "))}</p>
         </div>
         <div class="text-right shrink-0">
           <p class="font-bold text-sm text-gray-900">${formatPrice(c.montant)}</p>
           <p class="text-[11px] font-bold ${st[1]}">${_btEscapeHtml(st[0])}${c.remb ? " · " + formatPrice(c.remb) : ""}</p>
         </div>
       </div>`;
   }).join("");
 }

 function renderTickets(tickets) {
   const list = document.getElementById("tickets-list");
   if (!list) return;

   if (!tickets.length) {
     // Remplacement de l'émoji par l'icône moderne
     list.innerHTML = `<div class="bg-white rounded-xl p-8 text-center text-gray-400 text-sm border border-gray-100 shadow-sm flex flex-col items-center justify-center gap-2">
       <span class="material-symbols-outlined text-gray-300 text-4xl">confirmation_number</span>
       Aucun billet pour le moment
     </div>`;
     return;
   }

   list.innerHTML = tickets
     .map(function (t) {
       const st = statutFr(t.payment_status);
       const sousTitre = [dateCourte(t.event_date), t.tier_name].filter(Boolean).join(" · ");
       return `
 <div class="bg-white rounded-xl p-4 flex items-center gap-4 shadow-sm border border-gray-100 transition-all duration-300 hover:shadow-md hover:border-primary/20 group">
   <div class="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0 group-hover:bg-primary transition-colors">
     <span class="material-symbols-outlined text-primary group-hover:text-white transition-colors">confirmation_number</span>
   </div>
   <div class="flex-1 min-w-0">
     <p class="font-bold text-sm text-gray-900 truncate">${_btEscapeHtml(t.event_title) || "Événement"}</p>
     <p class="text-[11px] text-gray-500 mt-0.5 truncate">${_btEscapeHtml(sousTitre || t.event_location || "")}</p>
   </div>
   <div class="text-right shrink-0">
     <p class="font-bold text-primary whitespace-nowrap">${formatPrice(t.price)}</p>
     <span class="text-[10px] font-bold uppercase tracking-wider ${st[1]}">${_btEscapeHtml(st[0])}</span>
   </div>
 </div>`;
     })
     .join("");
 }

 function renderRecommended(events) {
   const recGrid = document.getElementById("rec-grid");
   if (!recGrid) return;

   // On garde tes 4 colonnes
   recGrid.className =
     "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6";

   if (!events || events.length === 0) {
     recGrid.innerHTML =
       '<p class="text-sm text-gray-400 col-span-full text-center py-12">Aucun événement à découvrir</p>';
     return;
   }

  // Priorisation : boostés d'abord (aléatoire entre eux), puis events ordinaires
   // en complément aléatoire si <4 boostés. Total max 4 cartes.
   // (Chantier 17 : is_boosted exposé par /events avec calcul bulk backend)
   const shuffle = (arr) => arr.map(v => [Math.random(), v])
                                .sort((a, b) => a[0] - b[0])
                                .map(x => x[1]);

   const boosted = shuffle(events.filter(e => e.is_boosted));
   const rest = shuffle(events.filter(e => !e.is_boosted));

   const randomSelection = [...boosted, ...rest].slice(0, 4);

   recGrid.innerHTML = randomSelection
     .map((e) => {
       // On vérifie le bon nom de l'image (cover_image_url)
       const sourceImg = e.cover_image_url || e.image_url;
       const hasImage = sourceImg && sourceImg.trim() !== "";
       const imageUrl = hasImage
         ? sourceImg.startsWith("http") || sourceImg.startsWith("data:")
           ? sourceImg
           : BT_API + sourceImg
         : null;

       return `
   <div class="bg-white rounded-[2rem] overflow-hidden border border-gray-100 shadow-sm cursor-pointer transition-all duration-500 hover:shadow-2xl hover:-translate-y-2 active:scale-[0.97] group flex flex-col sm:h-[400px]" 
        data-on-click="go('event_detail.html?id=${Number(e.id) || 0}')">
       
       <div class="relative h-36 sm:h-3/5 shrink-0 overflow-hidden bg-gray-50 flex items-center justify-center lush-gradient">
           
           <div class="absolute inset-0 flex items-center justify-center z-0">
               <span class="text-white font-black text-3xl tracking-tighter italic">GoEvent</span>
           </div>

           ${
             hasImage
               ? `
               <img src="${_btEscapeHtml(imageUrl)}" 
                    alt="${_btEscapeHtml(e.title)}" 
                    class="absolute inset-0 w-full h-full object-cover transition-transform duration-1000 group-hover:scale-110 z-10"
                    data-on-error="imgHide(this)">
           `
               : ``
           }
           
           <div class="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 z-20 pointer-events-none"></div>
       </div>

       <div class="p-5 sm:p-6 flex-1 flex flex-col justify-between gap-3 bg-white z-30 relative">
           <div>
                ${e.is_boosted 
                 ? '<p class="text-[10px] font-bold text-orange-600 uppercase tracking-[0.2em] mb-2 flex items-center gap-1"><span class="material-symbols-outlined text-[12px]" style="font-variation-settings: \'FILL\' 1">local_fire_department</span>Vedette</p>'
                 : '<p class="text-[10px] font-bold text-primary uppercase tracking-[0.2em] mb-2 opacity-60">Recommandé</p>'}
               <p class="font-black text-lg text-gray-900 line-clamp-2 leading-tight group-hover:text-primary transition-colors">
                   ${_btEscapeHtml(e.title)}
               </p>
           </div>

           <div class="space-y-3">
               <div class="flex items-center gap-2">
                   <div class="w-8 h-8 rounded-full bg-gray-50 flex items-center justify-center group-hover:bg-primary/10 transition-colors shrink-0">
                       <span class="material-symbols-outlined text-[18px] text-primary">location_on</span>
                   </div>
                   <p class="text-xs text-gray-500 font-semibold truncate">${_btEscapeHtml(e.location || "Bangui")}</p>
               </div>
               
               <div class="flex items-center justify-between pt-2 border-t border-gray-50">
                   <p class="text-primary font-black text-lg">${prixCarte(e)}</p>
                   <div class="w-10 h-10 rounded-full bg-primary text-white flex items-center justify-center shadow-lg shadow-green-900/20 translate-x-4 opacity-0 group-hover:translate-x-0 group-hover:opacity-100 transition-all duration-500 shrink-0">
                       <span class="material-symbols-outlined text-sm">arrow_forward</span>
                   </div>
               </div>
           </div>
       </div>
   </div>`;
     })
     .join("");
 }

 // « Gratuit », « 5 000 FCFA » ou « dès 3 000 FCFA » (plusieurs catégories)
 function prixCarte(e) {
   const prix = (Array.isArray(e.ticket_tiers) && e.ticket_tiers.length ? e.ticket_tiers.map((t) => Number(t.price) || 0) : [Number(e.price) || 0]);
   const min = Math.min.apply(null, prix), max = Math.max.apply(null, prix);
   if (max <= 0) return "Gratuit";
   return (min !== max ? '<span class="text-[11px] font-bold">dès </span>' : "") + nbF(min) + ' <span class="text-[10px]">FCFA</span>';
 }

 // Lot 5.5 : actions sur un billet (prénom, envoi WhatsApp, nouveau lien) — liaison unique
 function bindTicketActions(container) {
   if (container._ticketActions) return;
   container._ticketActions = true;
   const find = (id) => (window._mesBillets || []).find((x) => String(x.ticket_id) === String(id));
   container.addEventListener("change", async (ev) => {
     const input = ev.target.closest("[data-holder]");
     if (!input) return;
     try {
       const r = await btApi.patch(`/tickets/${input.dataset.holder}/holder`, { holder_label: input.value });
       const t = find(input.dataset.holder); if (t) t.holder_label = r.holder_label;
       btToast(r.holder_label ? `Billet attribué à ${r.holder_label}` : "Prénom retiré", "success");
     } catch (e) { btToast(e.message || "Erreur", "error"); }
   });
   container.addEventListener("click", async (ev) => {
     const send = ev.target.closest("[data-send]");
     const re = ev.target.closest("[data-reissue]");
     if (send) {
       const t = find(send.dataset.send); if (!t) return;
       const link = `https://goevent.africa/ticket_view.html?qr_hash=${encodeURIComponent(t.qr_hash)}`;
       const when = t.event_date ? new Date(t.event_date).toLocaleString("fr-FR", { timeZone: "Africa/Bangui", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).replace(":", "h") : "";
       const msg = (t.holder_label ? `Bonjour ${t.holder_label} !\n` : "") +
         `🎟️ Ton billet pour ${t.event_title}\n` + (when ? `📅 ${when}\n` : "") + (t.event_location ? `📍 ${t.event_location}\n` : "") +
         `\n${link}\n\nOuvre le lien et présente le QR code à l'entrée. Ne le transfère pas : un billet = une entrée.`;
       window.open("https://api.whatsapp.com/send?text=" + encodeURIComponent(msg), "_blank", "noopener");
       try { await btApi.post(`/tickets/${t.ticket_id}/shared`, {}); t.shared_at = new Date().toISOString(); } catch (e) { /* l'envoi reste possible */ }
       const card = container.querySelector(`[data-ticket="${t.ticket_id}"] span.rounded-full`);
       if (card && !t.is_used) { card.textContent = "Envoyé"; card.className = "bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest shrink-0"; }
     } else if (re) {
       if (!window.confirm("Créer un nouveau lien pour ce billet ?\n\nL'ancien lien (et son QR code) ne permettra plus d'entrer. Utile si le billet a été envoyé à la mauvaise personne.")) return;
       re.disabled = true;
       try {
         await btApi.post(`/tickets/${re.dataset.reissue}/reissue`, {});
         btToast("Nouveau lien créé : l'ancien ne fonctionne plus. Renvoyez le billet.", "success");
         chargerMesBillets();
       } catch (e) { btToast(e.message || "Erreur", "error"); re.disabled = false; }
     }
   });
 }

 async function chargerMesBillets() {
   const container = document.getElementById("tickets-container");
   if (!container) return;

   container.innerHTML = `<div class="py-10 text-center"><span class="material-symbols-outlined animate-spin text-primary text-3xl">refresh</span></div>`;

   try {
     const billets = await chargerBilletsCompte();

     // Échecs et paiements expirés : rien à faire pour le fan, masqués (gardés en base pour l'audit).
     // Lot M1 : un billet annulé reste affiché, avec l'état du remboursement (avant : il disparaissait).
     const VISIBLES = ["paye", "paye_cash", "en_attente_om", "annule", "annule_rembourse_en_attente", "annule_rembourse"];
     const billetsActifs = billets.filter((b) => VISIBLES.indexOf((b.payment_status || "").toLowerCase()) >= 0);

     const bandeauHorsLigne = window._billetsHorsLigne
       ? `<div class="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-4 mb-4 text-sm font-medium">
            Hors ligne : billets enregistrés sur ce téléphone le ${_btEscapeHtml(dateCourte(window._billetsHorsLigne))}. Les QR codes restent valables à l'entrée.
          </div>` : "";

     if (!billetsActifs.length) {
       container.innerHTML = bandeauHorsLigne + `<div class="bg-white p-8 rounded-2xl text-center border border-gray-100 shadow-sm"><p class="font-bold text-gray-500">Aucun billet pour le moment.</p></div>`;
       return;
     }

     // À venir d'abord (date la plus proche en premier), puis les passés repliés (plus récent d'abord).
     // Un événement reste « à venir » 12 h après son début (soirée en cours).
     const limite = Date.now() - 12 * 3600 * 1000;
     const quand = (b) => (b.event_date ? new Date(b.event_date).getTime() : Infinity);
     const parCommande = (x, y) => String(x.order_ref || "").localeCompare(String(y.order_ref || "")) || (x.order_index || 0) - (y.order_index || 0);
     const aVenir = billetsActifs.filter((b) => quand(b) >= limite).sort((x, y) => quand(x) - quand(y) || parCommande(x, y));
     const passes = billetsActifs.filter((b) => quand(b) < limite).sort((x, y) => quand(y) - quand(x) || parCommande(x, y));

     const nb = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
     const carte = (b, lastOrder) => {
         const st = (b.payment_status || "").toLowerCase();
         const annule = st.indexOf("annule") === 0;
         const showQrCode = (st === "paye" || st === "paye_cash");
         // QR généré localement (bt-api.js → btRenderQr) : le qr_hash ne part chez aucun tiers
         const qrValue = showQrCode ? _btEscapeHtml(b.qr_hash) : "";
         const multi = (b.order_size || 1) > 1;
         let header = "";
         if (multi && !annule && b.order_ref !== lastOrder.ref) {
           header = `<div class="mb-3 mt-2 px-1">
               <p class="text-[11px] font-black uppercase tracking-widest text-primary">Commande de ${b.order_size} billets</p>
               <p class="text-xs text-gray-500">Un billet = une entrée : envoyez chaque billet à la personne concernée.</p>
             </div>`;
         }
         lastOrder.ref = b.order_ref;
         const state = annule ? [statutFr(st)[0], "bg-gray-100 text-gray-700"]
           : !showQrCode ? ["Paiement en cours", "bg-orange-100 text-orange-700"]
           : b.is_used ? ["Scanné à l'entrée", "bg-gray-900 text-white"]
           : b.shared_at ? ["Envoyé", "bg-blue-100 text-blue-800"]
           : multi ? ["À envoyer", "bg-amber-100 text-amber-800"] : ["Billet valide", "bg-green-100 text-green-700"];
         const label = [multi ? `Billet ${b.order_index} sur ${b.order_size}` : "", b.tier_name || ""].filter(Boolean).join(" · ");
         const actions = showQrCode && !b.is_used && !window._billetsHorsLigne ? `
             <div class="mt-4 space-y-2">
               <label class="flex items-center gap-2 bg-gray-50 rounded-2xl px-3 py-2 border border-gray-100">
                 <span class="text-xs font-bold text-gray-500 shrink-0">Pour :</span>
                 <input type="text" maxlength="40" value="${_btEscapeHtml(b.holder_label || "")}" placeholder="prénom (facultatif)"
                   data-holder="${b.ticket_id}" class="flex-1 min-w-0 bg-transparent border-none p-0 text-sm font-bold focus:ring-0" />
               </label>
               <div class="grid grid-cols-2 gap-2">
                 <button type="button" data-send="${b.ticket_id}" class="py-3 rounded-2xl bg-[#25D366] text-white font-bold text-sm flex items-center justify-center gap-1.5">
                   <span class="material-symbols-outlined text-base">send</span> Envoyer
                 </button>
                 <button type="button" data-reissue="${b.ticket_id}" class="py-3 rounded-2xl bg-gray-100 text-gray-700 font-bold text-xs">
                   Nouveau lien
                 </button>
               </div>
             </div>` : "";
         let corps;
         if (annule) {
           const r = b.refund;
           const detail = st === "annule"
             ? "Événement annulé. Ce billet n'avait pas été payé : rien à rembourser."
             : r && r.status === "paye"
               ? `Événement annulé. Remboursement de ${nb(r.amount)} FCFA versé${r.phone_end ? " sur votre numéro se terminant par " + _btEscapeHtml(r.phone_end) : ""}${r.paid_at ? " le " + _btEscapeHtml(new Date(r.paid_at).toLocaleDateString("fr-FR", { timeZone: TZ_BANGUI, day: "numeric", month: "long" })) : ""}.`
               : `Événement annulé. Remboursement${r ? " de " + nb(r.amount) + " FCFA" : ""} en cours${r && r.phone_end ? " sur votre numéro Orange Money se terminant par " + _btEscapeHtml(r.phone_end) : ""}. GoEvent vous prévient dès le versement.`;
           corps = `<div class="bg-gray-50 rounded-3xl p-5 border border-dashed border-gray-200 text-sm font-medium text-gray-700">${detail}</div>`;
         } else if (showQrCode) {
           corps = `<div class="bg-gray-50 rounded-3xl p-6 flex flex-col items-center border border-dashed border-gray-200">
                   <img data-bt-qr="${qrValue}" data-bt-qr-size="320" class="w-40 h-40 mb-4 rounded-xl shadow-inner bg-white p-2" alt="QR Code" />
                   <p class="text-[10px] font-bold text-gray-400 uppercase tracking-widest">ID: ${_btEscapeHtml((b.qr_hash || "").substring(0, 8))}</p>
                   <p class="text-xs font-bold text-primary mt-2">${b.holder_label ? "Pass de " + _btEscapeHtml(b.holder_label) : "Présentez ce code à l'entrée"}</p>
                 </div>`;
         } else {
           corps = `<div class="bg-orange-50/50 rounded-3xl p-6 text-center border border-dashed border-orange-200">
                   <p class="text-sm font-bold text-gray-800">Confirmez le paiement sur votre téléphone pour obtenir votre QR code.</p>
                   <p class="text-xs text-gray-500 mt-1">Sans confirmation, la réservation est annulée automatiquement et rien n'est débité.</p>
                 </div>`;
         }
         return `${header}
           <div class="bg-white p-5 sm:p-6 rounded-[2rem] mb-4 border ${multi && !annule ? "border-primary/20" : "border-gray-100"} shadow-sm relative overflow-hidden ${annule ? "opacity-90" : ""}" data-ticket="${b.ticket_id}">
             <div class="flex justify-between items-start gap-3 mb-3">
               <div class="min-w-0">
                 <h3 class="font-black text-xl text-gray-900 leading-tight">${_btEscapeHtml(b.event_title)}</h3>
                 <p class="text-sm font-bold text-gray-500 mt-1">📍 ${_btEscapeHtml(b.event_location) || "Lieu à confirmer"}</p>
                 <p class="text-xs font-bold text-primary mt-1">${_btEscapeHtml(dateCourte(b.event_date))}</p>
               </div>
               <span class="${state[1]} px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest shrink-0">${_btEscapeHtml(state[0])}</span>
             </div>
             <div class="flex items-center justify-between text-gray-900 mb-4">
               <span class="text-sm font-bold text-gray-500">${_btEscapeHtml(label)}</span>
               <span class="font-black whitespace-nowrap">${formatPrice(b.price)}</span>
             </div>
             ${corps}
             ${actions}
           </div>`;
     };
     const rendu = (liste) => { const lo = { ref: null }; return liste.map((b) => carte(b, lo)).join(""); };

     container.innerHTML = bandeauHorsLigne
       + (aVenir.length ? rendu(aVenir) : `<div class="bg-white p-6 rounded-2xl text-center border border-gray-100 shadow-sm mb-4"><p class="font-bold text-gray-500">Aucun billet à venir.</p></div>`)
       + (passes.length ? `<details class="mt-6"><summary class="cursor-pointer text-sm font-bold text-gray-500 px-1 py-2">Événements passés (${passes.length})</summary><div class="mt-3">${rendu(passes)}</div></details>` : "");
     window._mesBillets = billetsActifs;
     bindTicketActions(container);
   } catch (e) {
     container.innerHTML = `<div class="bg-red-50 p-4 rounded-xl text-red-600 font-bold text-sm text-center">Impossible de charger vos billets. Vérifiez votre connexion et réessayez.</div>`;
   }
 }

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  chargerMesBillets: () => chargerMesBillets, saveUserSettings: () => saveUserSettings, showSection: () => showSection, updatePin: () => updatePin,
});
