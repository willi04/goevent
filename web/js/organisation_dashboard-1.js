// Extrait de organisation_dashboard.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
 let uploadedImageBase64 = "";
 let user = {};

 document.addEventListener("DOMContentLoaded", async () => {
   // Garde auth (déplacée ici pour éviter race condition <head>)
   if (typeof requireAuth === "function") requireAuth(["organizer"]);
   
   const nav = document.getElementById("navbar");
   const footEl = document.getElementById("dash-footer");

   setTimeout(() => loadPayoutHistory(), 1000);
   
   if (nav && typeof btNavbar === "function") nav.innerHTML = btNavbar();
   if (footEl && typeof btFooter === "function")
     footEl.innerHTML = btFooter();
   // Bottom nav mobile (composant centralisé bt-api.js)
   if (typeof btMobileBottomNav === "function") {
     const bnEl = document.getElementById("bottom-nav-mobile");
     if (bnEl) bnEl.innerHTML = btMobileBottomNav("compte");
   }
   // Promo simulateur (composant centralisé bt-api.js)
   if (typeof btSimulatorPromo === "function") {
     const spEl = document.getElementById("simulator-promo");
     if (spEl) spEl.innerHTML = btSimulatorPromo("dashboard");
   }

   // Sections drawer (Aide + Support WhatsApp + Inviter un ami)
   if (typeof btMobileDrawerSections === "function") {
     const drawerSectionsEl = document.getElementById("mobile-drawer-sections");
     if (drawerSectionsEl) drawerSectionsEl.innerHTML = (typeof btMobileDrawerCompact === "function" ? btMobileDrawerCompact() : btMobileDrawerSections());
   }
   
   if (!btAuth.isLogged()) {
     window.location.href = "login.html";
     return;
   }

   // Profil complet (email, Orange Money, photo) depuis l'API : rien n'est gardé dans le navigateur
   user = await btAuth.loadProfile(true);

   const orgName =
     user.org_name || user.organization_name || "Mon Organisation";
   const userName = user.full_name || user.name || "Administrateur";

   document
     .querySelectorAll(".dyn-org-name")
     .forEach((el) => (el.textContent = orgName));
   document
     .querySelectorAll(".dyn-user-name")
     .forEach((el) => (el.textContent = userName));

   const welcomeEl = document.getElementById("welcome-msg");
   if (welcomeEl)
     welcomeEl.textContent = `Bonjour, ${userName.split(" ")[0]} 👋`;
   if (!user.profile_picture && typeof btInitials === "function") {
     ["sb-avatar", "mo-avatar"].forEach((id) => { const el = document.getElementById(id); if (el) el.textContent = btInitials(orgName !== "Mon Organisation" ? orgName : userName); });
     const prev = document.getElementById("settings-avatar-preview");
     if (prev && typeof btAvatarSvg === "function") prev.src = btAvatarSvg(orgName !== "Mon Organisation" ? orgName : userName);
   }
   
   // TEMP : annonce Orange Money pré-lancement (clés NGSER prod en attente, cf TECH_Core ROADMAP S0).
   // Retirer ce bloc dès la bascule prod NGSER effectuée.
   if (!sessionStorage.getItem("bt_om_notice_seen")) {
     btToast(
       "Le paiement Orange Money arrive très bientôt sur GoEvent. En attendant, publie tes événements gratuits dès maintenant pour construire ton audience. Bonne visite !",
       "info",
       12000
     );
     sessionStorage.setItem("bt_om_notice_seen", "1");
   }
   
   const inputFullName = document.getElementById("set-fullname");
   const inputPhone = document.getElementById("set-phone");
   const inputOrgName = document.getElementById("set-orgname");
   const inputEmail = document.getElementById("set-email");
   const inputOrange = document.getElementById("set-orangemoney");
   const inputPin = document.getElementById("set-pin");

   if (inputFullName) inputFullName.value = userName;
   if (inputPhone) inputPhone.value = user.phone_number || "";
   if (inputOrgName) inputOrgName.value = orgName;
   if (typeof btEmailField === "function") btEmailField("set-email");   // lot V : lecture seule + code
   if (typeof btEmailBanner === "function") btEmailBanner();
   if (inputOrange) inputOrange.value = user.orange_money || "";

   // Activation de la validation en temps réel
   if (inputFullName)
     inputFullName.addEventListener("input", validateOrgSettingsForm);
   if (inputOrgName)
     inputOrgName.addEventListener("input", validateOrgSettingsForm);
   if (inputOrange)
     inputOrange.addEventListener("input", validateOrgSettingsForm);
   if (inputPin) inputPin.addEventListener("input", validateOrgPinForm);

   validateOrgSettingsForm();
   validateOrgPinForm();

   setTimeout(initAvatarUpload, 500);

   addTierRow(true);
   showSection("dash");
   await loadOrganizerStats();
   await loadEventsForAgents(); // Charge les événements dans le formulaire
   await loadAgents();
 });

 function validateOrgSettingsForm() {
   const btn = document.getElementById("btn-save-settings");
   if (!btn) return;

   const name = document.getElementById("set-fullname").value.trim();
   const orgName = document.getElementById("set-orgname").value.trim();
   const orange = document.getElementById("set-orangemoney").value.trim();

   const origName = user.full_name || user.name || "Administrateur";
   const origOrg =
     user.org_name || user.organization_name || "Mon Organisation";
   const origOrange = user.orange_money || "";

   const hasChanged =
     name !== origName ||
     orgName !== origOrg ||
     orange !== origOrange;

   let isValid = name.length >= 2 && orgName.length >= 2;

   // Lot V : l'adresse ne se modifie plus ici (btShowEmail : PIN + code)

   btn.disabled = !(isValid && hasChanged);
 }

 function validateOrgPinForm() {
   const btn = document.getElementById("btn-save-pin");
   const pin = document.getElementById("set-pin");
   if (!btn || !pin) return;
   btn.disabled = !/^\d{6}$/.test(pin.value.trim());
 }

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

 function logout() {
   // btAuth est un `const` global : absent de window → typeof (sinon la session n'était jamais fermée)
   if (typeof btAuth !== "undefined" && btAuth.logout) btAuth.logout();
   else localStorage.clear();
   window.location.href = "login.html";
 }
 
 function showSection(id) {
   const sections = [
     "dash",
     "events",
     "create",
     "followers",
     "team",
     "settings",
     "finance",
     "promotion",
     "audience",
   ];
   sections.forEach((s) => {
     const el = document.getElementById("sec-" + s);
     const linkPC = document.getElementById("link-" + s);
     const linkMoDrawer = document.getElementById(
       "mo-link-" + s + "-drawer",
     );

     if (el) el.classList.add("hidden");
     if (linkPC) linkPC.classList.remove("active");
     if (linkMoDrawer) linkMoDrawer.classList.remove("active");
   });

   const target = document.getElementById("sec-" + id);
   const targetLinkPC = document.getElementById("link-" + id);
   const targetLinkMoDrawer = document.getElementById(
     "mo-link-" + id + "-drawer",
   );

   if (target) {
     target.classList.remove("hidden");
     target.classList.add("block");
   }
   if (targetLinkPC) targetLinkPC.classList.add("active");
   if (targetLinkMoDrawer) targetLinkMoDrawer.classList.add("active");
 }

// Charger automatiquement quand on entre dans la section
 const originalShowSection = window.showSection;
 window.showSection = function(section) {
   originalShowSection(section);
   if (section === "finance") { 
     loadPayoutHistory();
   }
   if (section === "promotion") {
     loadMyPromotions();
     showPromoView("menu");
   }
   if (section === "audience") {
     initAudienceSection();
   }
 };
 
 function previewImage(event) {
   const file = event.target.files[0];
   const container = document.getElementById("image-preview-container");
   const img = document.getElementById("image-preview");

   if (file) {
     if (!file.type.startsWith("image/")) {
       if (typeof btToast === "function")
         btToast("Veuillez sélectionner une image valide.", "error");
       event.target.value = "";
       return;
     }
     // Lot E : compressée dans le navigateur (≤ 1600 px, ≤ 600 Ko) avant l'envoi ; le serveur
     // la contrôle et la ré-encode ensuite. Avant : photo brute du téléphone (3 à 6 Mo).
     btCompressImage(file, { maxWidth: 1600, maxHeight: 1600, targetBytes: 600 * 1024,
                             skipBelow: 600 * 1024, maxBytes: 15 * 1024 * 1024 })
       .then(function (dataUrl) {
         img.src = dataUrl;
         uploadedImageBase64 = dataUrl;
         container.classList.remove("hidden");
       })
       .catch(function (err) {
         if (typeof btToast === "function") btToast(err.message || "Image illisible.", "error");
         event.target.value = "";
         uploadedImageBase64 = "";
         container.classList.add("hidden");
       });
   } else {
     container.classList.add("hidden");
     uploadedImageBase64 = "";
   }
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

 async function saveOrgSettings() {
   const btn = document.getElementById("btn-save-settings");
   const origText = btn.innerHTML;
   btn.innerHTML = "Enregistrement...";
   btn.disabled = true;

   const newFullName = document
     .getElementById("set-fullname")
     .value.trim();
   const newOrgName = document.getElementById("set-orgname").value.trim();
   let newOrangeMoney = document
     .getElementById("set-orangemoney")
     .value.trim();
   if (newOrangeMoney && !newOrangeMoney.startsWith("+236"))
     newOrangeMoney = "+236" + newOrangeMoney;

   try {
     await btApi.put("/auth/me", {
       full_name: newFullName,
       org_name: newOrgName,
       orange_money: newOrangeMoney,
     });

     user.full_name = newFullName;
     user.org_name = newOrgName;
     user.orange_money = newOrangeMoney;
     btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user);

     document
       .querySelectorAll(".dyn-org-name")
       .forEach((el) => (el.textContent = newOrgName));
     document
       .querySelectorAll(".dyn-user-name")
       .forEach((el) => (el.textContent = newFullName));

     const welcomeMsg = document.getElementById("welcome-msg");
     if (welcomeMsg)
       welcomeMsg.textContent = `Bonjour, ${newFullName.split(" ")[0]} 👋`;

     if (typeof btToast === "function")
       btToast("Paramètres mis à jour avec succès !", "success");
   } catch (error) {
     if (typeof btToast === "function")
       btToast(error.message || "Erreur de sauvegarde", "error");
   } finally {
     btn.innerHTML = origText;
     validateOrgSettingsForm();
   }
 }

 async function updateOrgPin() {
     const btn = document.getElementById("btn-save-pin");
     const newPin = document.getElementById("set-pin").value.trim();
 
     if (newPin.length !== 6 || !/^\d{6}$/.test(newPin)) return;
 
     const oldPin = prompt("Pour des raisons de sécurité, saisissez votre PIN actuel :");
     if (oldPin === null) return;
     if (oldPin.length !== 6 || !/^\d{6}$/.test(oldPin)) {
         if (typeof btToast === "function") btToast("Ancien PIN invalide", "error");
         return;
     }
 
     btn.disabled = true;
     btn.innerHTML = "Mise à jour...";
     try {
         await btApi.put("/auth/pin", { old_pin: oldPin, new_pin: newPin });
         if (typeof btToast === "function")
             btToast("Code PIN modifié avec succès !", "success");
         document.getElementById("set-pin").value = "";
         validateOrgPinForm();
     } catch (e) {
         if (typeof btToast === "function")
             btToast(e.message || "Erreur lors de la modification du PIN", "error");
         validateOrgPinForm();
     }
 }

 // ── FIN DES VENTES (lot K) : minutes par rapport au début (core/orders.fermeture_ventes) ──
 const FIN_VENTES = [[-1440, "La veille (24 h avant le début)"], [-180, "3 h avant le début"],
   [0, "À l'heure de début (par défaut)"], [60, "1 h après le début (vente à l'entrée)"],
   [180, "3 h après le début"], [360, "6 h après le début"], [720, "12 h après le début"]];
 function optionsFinVentes(courant) {
   const c = Number(courant) || 0;
   const liste = FIN_VENTES.some(([v]) => v === c) ? FIN_VENTES : FIN_VENTES.concat([[c, (c > 0 ? "+" : "") + c + " min"]]);
   return liste.map(([v, l]) => `<option value="${v}"${v === c ? " selected" : ""}>${_btEscapeHtml(l)}</option>`).join("");
 }
 document.addEventListener("DOMContentLoaded", () => {
   const s = document.getElementById("ev-sales-end");
   if (s) s.innerHTML = optionsFinVentes(0);
 });

 // ── SCANNER (lot I) ─────────────────────────────────────────
 // Contrôlable : pas annulé, pas un exemple, jusqu'à 12 h après le début (core/scan_events.py).
 const SCAN_FENETRE_MS = 12 * 3600 * 1000;
 function evenementControlable(e) {
   if (!e || !e.event_date || e.cancellation_status === "traite" || e.is_demo) return false;
   return Date.now() < new Date(e.event_date).getTime() + SCAN_FENETRE_MS;
 }
 function lienScanner(eventId) {
   return "scanner.html?event=" + encodeURIComponent(Number(eventId) || 0);
 }
 // Bandeau jour J : événement dans les 24 h ou en cours → « Ouvrir le scanner » en tête de l'accueil
 function renderBandeauJourJ(events) {
   const box = document.getElementById("jourj-banner");
   if (!box) return;
   const now = Date.now();
   const jourJ = (events || []).filter((e) => {
     if (!evenementControlable(e)) return false;
     const t = new Date(e.event_date).getTime();
     return t - now <= 24 * 3600 * 1000;
   }).sort((a, b) => new Date(a.event_date) - new Date(b.event_date));
   if (!jourJ.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }
   box.innerHTML = jourJ.map((e) => {
     const d = new Date(e.event_date);
     const heure = d.toLocaleTimeString("fr-FR", { timeZone: "Africa/Bangui", hour: "2-digit", minute: "2-digit" }).replace(":", "h");
     const quand = d.getTime() <= now ? "En cours depuis " + heure
       : (d.toDateString() === new Date().toDateString() ? "Aujourd'hui à " : "Demain à ") + heure;
     const vendus = Number(e.seats_sold) || 0;
     return `
       <div class="bg-[#00502c] text-white rounded-3xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
         <div class="min-w-0">
           <p class="text-[11px] font-bold uppercase tracking-widest text-white/70">Jour J</p>
           <p class="text-lg font-black font-headline truncate">${_btEscapeHtml(e.title)}</p>
           <p class="text-sm text-white/80 font-medium">${quand} · ${e.checkin && e.checkin.valid != null ? nbO(e.checkin.scanned) + " entrée(s) sur " + nbO(e.checkin.valid) + " billet(s)" : nbO(vendus) + " billet(s)"}</p>
           <p class="text-xs text-white/70 mt-1">Ouvrez le scanner une fois avec du réseau avant l'ouverture des portes : la liste des billets se télécharge sur le téléphone.</p>
         </div>
         <a href="${lienScanner(e.id)}" class="shrink-0 bg-white text-[#00502c] px-5 py-3 rounded-2xl font-bold text-[15px] flex items-center justify-center gap-2 active:scale-95 transition-all">
           <span class="material-symbols-outlined text-[20px]">qr_code_scanner</span> Ouvrir le scanner
         </a>
       </div>`;
   }).join("");
   box.classList.remove("hidden");
 }

 // Lot M1 : un seul format de nombre (espace insécable ordinaire ; l'espace fine de
 // toLocaleString("fr-FR") est presque invisible : « 1395000 »), dates à l'heure de Bangui.
 function nbO(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0"); }
 function fcfaO(n) { return nbO(n) + "\u00a0FCFA"; }
 // Numéro lisible : « +23672001122 » → « +236 72 00 11 22 » (autres formats affichés tels quels)
 function telO(t) {
   const d = String(t || "").replace(/\D/g, "");
   if (d.length === 11 && d.startsWith("236")) return "+236 " + d.slice(3).match(/../g).join(" ");
   return String(t || "");
 }
 // Lien d'appel (téléphone) : numéro affiché lisible, href sans espaces
 function telLienO(t, cls) {
   if (!t) return "—";
   const d = String(t).replace(/[^\d+]/g, "");
   return `<a href="tel:${_btEscapeHtml(d)}" class="${cls || "hover:text-primary"}">${_btEscapeHtml(telO(t))}</a>`;
 }
 const TZ_ORG = "Africa/Bangui";
 function dateOrg(iso, heure) {
   if (!iso) return "Date à définir";
   const o = { timeZone: TZ_ORG, weekday: "short", day: "numeric", month: "short" };
   if (heure) { o.hour = "2-digit"; o.minute = "2-digit"; } else { o.year = "numeric"; }
   return new Date(iso).toLocaleString("fr-FR", o).replace(":", "h");
 }
 // « Gratuit », « 5 000 F » ou « dès 3 000 F » (plusieurs catégories)
 function prixEvenement(e) {
   const prix = Array.isArray(e.ticket_tiers) && e.ticket_tiers.length ? e.ticket_tiers.map((t) => Number(t.price) || 0) : [Number(e.price) || 0];
   const min = Math.min.apply(null, prix), max = Math.max.apply(null, prix);
   if (max <= 0) return "Gratuit";
   return (min !== max ? "dès " : "") + nbO(min) + "\u00a0F";
 }
 // État affiché sur la carte d'un événement
 function etatEvenement(e) {
   const now = Date.now();
   const debut = e.event_date ? new Date(e.event_date).getTime() : null;
   if (e.cancellation_status === "traite") return ["Annulé", "bg-red-50 text-red-700"];
   if (debut && debut <= now) return ["Terminé", "bg-gray-100 text-gray-600"];
   if (e.is_active === false) return ["Retiré du site", "bg-gray-100 text-gray-600"];
   if (e.cancellation_status === "en_attente") return ["Annulation demandée", "bg-orange-50 text-orange-700"];
   if (e.sales_paused) return ["Ventes suspendues", "bg-amber-50 text-amber-800"];
   if (e.is_sold_out) return ["Complet", "bg-blue-50 text-blue-800"];
   if (e.sales_close_at && new Date(e.sales_close_at).getTime() <= now) return ["Ventes closes", "bg-gray-100 text-gray-600"];
   return [e.visibility === "private" ? "Privé · en vente" : "En vente", "bg-green-50 text-green-700"];
 }

 async function loadOrganizerStats() {
   try {
     window.myPayouts = await btApi.get("/organizer/payouts");

     const stats = await btApi.get("/organizer/stats");
     window.lastOrganizerStats = stats;
     renderBandeauJourJ(stats.events);   // lot I
     const events = stats.events || [];
     const tot = stats.totals || {};
     const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

     // Lot M1 : billets PAYÉS (avant : places occupées, paiements en cours, gratuits et invitations
     // compris) ; part nette et montants identiques à « Gérer l'événement » (core/payouts.finances).
     set("s-sold", nbO(tot.tickets_paid != null ? tot.tickets_paid : (stats.total_sold || 0)));
     set("s-sold-sub", [tot.tickets_free ? "+ " + nbO(tot.tickets_free) + " gratuit" + (tot.tickets_free > 1 ? "s" : "") : "",
                        tot.tickets_comp ? nbO(tot.tickets_comp) + " invitation" + (tot.tickets_comp > 1 ? "s" : "") : "",
                        tot.tickets_pending ? nbO(tot.tickets_pending) + " paiement" + (tot.tickets_pending > 1 ? "s" : "") + " en cours" : ""].filter(Boolean).join(" · "));
     set("s-events", nbO(stats.total_events || 0));
     set("s-events-sub", (stats.active_events || 0) + " à venir");
     const soldeDisponible = tot.available_fcfa != null ? tot.available_fcfa
       : events.reduce((sum, e) => sum + ((e.finances && e.finances.available_fcfa) || 0), 0);
     set("s-available", fcfaO(Math.max(0, soldeDisponible)));
     set("s-available-sub", [tot.paid_out_fcfa ? "Déjà versé : " + fcfaO(tot.paid_out_fcfa) : "",
                             tot.in_progress_fcfa ? "En cours : " + fcfaO(tot.in_progress_fcfa) : ""].filter(Boolean).join(" · ") || "Retrait possible 48 h après chaque événement");
     set("s-rev", fcfaO(tot.net_fcfa != null ? tot.net_fcfa : (stats.total_revenue || 0)));
     set("s-rev-sub", tot.gross_fcfa ? "Ventes : " + fcfaO(tot.gross_fcfa) + ", commission déduite" : "");

     // Activité : prochains événements d'abord (date la plus proche), puis les passés, plus récent
     // d'abord. Avant : tri croissant coupé à 5 → les 5 plus anciens, jamais les prochains.
     const eventsList = document.getElementById("events-list");
     if (eventsList) {
       const now = Date.now();
       const t = (e) => (e.event_date ? new Date(e.event_date).getTime() : Infinity);
       const prochains = events.filter((e) => t(e) >= now).sort((x, y) => t(x) - t(y));
       const passes = events.filter((e) => t(e) < now).sort((x, y) => t(y) - t(x));
       const choix = prochains.concat(passes).slice(0, 5);
       if (!choix.length) {
         eventsList.innerHTML = '<p class="text-gray-500 text-[13px] md:text-[14px] py-4 text-center border border-gray-100 rounded-xl bg-gray-50/50">Aucun événement pour le moment.</p>';
       } else {
         eventsList.innerHTML = choix.map((e) => {
           const f = e.finances || {};
           const etat = etatEvenement(e);
           return `
                 <div class="bg-gray-50/50 rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-3 border border-gray-100 hover:border-gray-200 transition-colors">
                     <div class="min-w-0">
                         <p class="font-bold text-[13px] sm:text-[15px] text-gray-900 truncate">${_btEscapeHtml(e.title)}</p>
                         <p class="text-[11px] sm:text-[13px] font-medium text-gray-500 mt-0.5 truncate">${_btEscapeHtml(dateOrg(e.event_date, false))}</p>
                         <span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${etat[1]}">${_btEscapeHtml(etat[0])}</span>
                     </div>
                     <div class="flex-shrink-0 bg-white px-3 py-2 sm:px-4 sm:py-2.5 rounded-xl border border-gray-100 shadow-sm text-right">
                         <p class="text-[9px] sm:text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Payés</p>
                         <p class="font-black text-[12px] sm:text-[15px] text-gray-900 leading-none">${nbO(f.tickets_paid != null ? f.tickets_paid : e.seats_sold)} <span class="text-gray-400 font-bold text-[10px] sm:text-[13px]">/ ${nbO(e.total_seats)}</span></p>
                         <div class="w-full h-px bg-gray-100 my-1.5"></div>
                         <p class="text-[9px] sm:text-[10px] font-bold text-green-500 uppercase tracking-widest mb-0.5">Votre part</p>
                         <p class="font-black text-[12px] sm:text-[14px] text-green-600 leading-none whitespace-nowrap">${nbO(f.net_fcfa != null ? f.net_fcfa : e.cagnotte)}&nbsp;F</p>
                     </div>
                 </div>`;
         }).join("");
       }
     }

     // Liste complète : prochains d'abord, puis passés (plus récent d'abord)
     const allEventsList = document.getElementById("all-events-list");
     if (allEventsList) {
       if (!events.length) {
         allEventsList.innerHTML = '<p class="col-span-full text-gray-500 text-center py-10">Vous n\'avez publié aucun événement.</p>';
       } else {
         const now = Date.now();
         const t = (e) => (e.event_date ? new Date(e.event_date).getTime() : Infinity);
         const ordonnes = events.filter((e) => t(e) >= now).sort((x, y) => t(x) - t(y))
           .concat(events.filter((e) => t(e) < now).sort((x, y) => t(y) - t(x)));
         allEventsList.innerHTML = ordonnes.map((e) => {
           const f = e.finances || {};
           const etat = etatEvenement(e);
           const payes = f.tickets_paid != null ? f.tickets_paid : (e.seats_sold || 0);
           const remplissage = e.total_seats ? Math.min(100, Math.round((e.seats_sold || 0) / e.total_seats * 100)) : 0;
           return `
             <div class="bg-white rounded-[24px] md:rounded-[32px] overflow-hidden border border-gray-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 flex flex-col group cursor-pointer">
                 <div class="h-40 md:h-48 bg-gray-100 relative overflow-hidden shrink-0">
                     ${e.cover_image_url ? `<img src="${_btEscapeHtml(e.cover_image_url)}" class="w-full h-full object-cover transform group-hover:scale-105 transition-transform duration-700">` : '<div class="w-full h-full bg-primary/5 flex items-center justify-center text-primary/40"><span class="material-symbols-outlined text-4xl">image</span></div>'}
                     <span class="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-bold shadow-sm z-10 ${etat[1]}">${_btEscapeHtml(etat[0])}</span>
                     <div class="absolute top-3 right-3 bg-white/95 backdrop-blur-md text-[12px] md:text-[13px] font-black px-3 py-1.5 rounded-xl text-primary shadow-sm z-10 group-hover:bg-primary group-hover:text-white transition-colors duration-300 whitespace-nowrap">
                         ${_btEscapeHtml(prixEvenement(e))}
                     </div>
                 </div>
                 <div class="p-5 md:p-6 flex-1 flex flex-col justify-between">
                     <div>
                         <h3 class="font-extrabold font-headline text-base md:text-lg text-gray-900 line-clamp-1 group-hover:text-primary transition-colors duration-300">${_btEscapeHtml(e.title)}</h3>
                         <div class="mt-2 mb-4 space-y-1.5">
                             <p class="text-[12px] md:text-[13px] font-medium text-gray-500 flex items-center gap-1.5">
                                 <span class="material-symbols-outlined text-primary text-[16px] shrink-0">calendar_month</span>
                                 <span class="truncate">${_btEscapeHtml(dateOrg(e.event_date, true))}</span>
                             </p>
                             <p class="text-[12px] md:text-[13px] font-medium text-gray-500 flex items-center gap-1.5">
                                 <span class="material-symbols-outlined text-primary text-[16px] shrink-0">location_on</span>
                                 <span class="truncate">${_btEscapeHtml(e.location || "Lieu à définir")}</span>
                             </p>
                         </div>
                     </div>
                     <div class="pt-4 border-t border-gray-100 mb-4">
                         <div class="flex justify-between items-center">
                             <div>
                                 <p class="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Payés</p>
                                 <p class="font-black text-lg md:text-xl text-gray-900">${nbO(payes)} <span class="text-gray-400 text-xs font-bold">/ ${nbO(e.total_seats)}</span></p>
                             </div>
                             <div class="text-right bg-green-50 px-3 py-2 rounded-xl border border-green-100">
                                 <p class="text-[10px] font-bold text-green-600 uppercase tracking-widest mb-0.5">Votre part</p>
                                 <p class="font-black text-lg md:text-xl text-green-700 whitespace-nowrap">${nbO(f.net_fcfa != null ? f.net_fcfa : e.cagnotte)}&nbsp;F</p>
                             </div>
                         </div>
                         <div class="mt-3 h-1.5 rounded-full bg-gray-100 overflow-hidden" title="Places occupées : ${remplissage} %">
                             <div class="h-full bg-primary rounded-full" style="width:${remplissage}%"></div>
                         </div>
                     </div>
                     <button data-event-id="${Number(e.id) || 0}" data-event-title="${_btEscapeHtml(e.title)}" data-event-cagnotte="${Number(e.cagnotte) || 0}" data-on-click="ouvrirGestionEvenementBtn(this)" class="w-full bg-gray-50 text-gray-700 group-hover:bg-primary group-hover:text-white px-4 py-3 rounded-xl font-bold text-[13px] transition-all duration-300 active:scale-95">
                         Gérer l'événement
                     </button>
                 </div>
             </div>`;
         }).join("");
       }
     }
   } catch (error) {
     console.error("Erreur stats:", error);
   }
 }

 // --- FONCTION POUR AJOUTER UNE LIGNE DE BILLET (VIP, VVIP, etc.) ---
 // --- 1. FONCTION POUR CRÉER UNE LIGNE DE BILLET ---
 function addTierRow(isDefault = false) {
   const container = document.getElementById("tiers-container");
   if (!container) return;

   const row = document.createElement("div");
   // Design fidèle à ton dashboard : gris clair, arrondi, avec animation
   row.className =
     "tier-row flex flex-wrap md:flex-nowrap gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100 mb-3 animate-in fade-in slide-in-from-top-2 duration-300";

   row.innerHTML = `
     <div class="flex-1 min-w-[140px]">
       <label class="block text-[10px] font-black uppercase text-gray-400 mb-1 tracking-widest">Catégorie</label>
       <input type="text" class="tier-name w-full bg-white border-none rounded-xl px-4 py-2.5 text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none shadow-sm" 
              placeholder="ex: VIP" value="${isDefault ? "Standard" : ""}" ${isDefault ? "readonly" : ""}>
     </div>

     <div class="w-full md:w-32">
       <label class="block text-[10px] font-black uppercase text-gray-400 mb-1 tracking-widest">Prix (FCFA)</label>
       <input type="number" class="tier-price w-full bg-white border-none rounded-xl px-4 py-2.5 text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none shadow-sm" 
              placeholder="0">
     </div>

     <div class="w-full md:w-32">
       <label class="block text-[10px] font-black uppercase text-gray-400 mb-1 tracking-widest">Billets</label>
       <input type="number" min="1" class="tier-seats w-full bg-white border-none rounded-xl px-4 py-2.5 text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none shadow-sm" 
              placeholder="100">
     </div>

     <div class="w-full md:w-28">
       <label class="block text-[10px] font-black uppercase text-gray-400 mb-1 tracking-widest">Pers./billet</label>
       <input type="number" min="1" max="50" value="1" class="tier-per w-full bg-white border-none rounded-xl px-4 py-2.5 text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none shadow-sm"
              title="Table de 6 : 6. Un seul QR, 6 personnes entrent.">
     </div>

     ${
       !isDefault
         ? `
     <button type="button" data-on-click="removeParent(this)" class="self-end p-2.5 text-red-400 hover:bg-red-50 hover:text-red-600 rounded-xl transition-all shadow-sm bg-white">
       <span class="material-symbols-outlined text-xl">delete</span>
     </button>
     `
         : '<div class="w-10 md:block hidden"></div>'
     }
   `;

   container.appendChild(row);
 }

 // --- 2. INITIALISATION AU CHARGEMENT ---
 document.addEventListener("DOMContentLoaded", () => {
   const container = document.getElementById("tiers-container");
   if (container && container.children.length === 0) {
     addTierRow(true); // 'true' signifie que c'est le billet par défaut
   }
 });

 // --- FONCTION DE SOUMISSION D'ÉVÉNEMENT (100% SÉCURISÉE) ---
 async function submitEvent(event) {
   // Optionnel : empêche la page de se rafraîchir si on soumet via la touche Entrée
   if (event && event.preventDefault) event.preventDefault();

   // 1. SÉCURITÉ SUR LE BOUTON
   const btn =
     document.getElementById("btn-submit-event") ||
     document.getElementById("btn-create") ||
     document.querySelector("form button[type='submit']");

   let origText = "Enregistrer";

   if (btn) {
     origText = btn.innerHTML;
     btn.innerHTML = "Publication en cours...";
     btn.classList.add("opacity-70", "cursor-not-allowed");
   }

   try {
     let categories = [];
     let totalSeats = 0;
     let basePrice = null;

     // 2. Récupération sécurisée des billets
     const tierRows = document.querySelectorAll(
       "#tiers-container .tier-row",
     );
     if (tierRows.length > 0) {
       tierRows.forEach((row) => {
         const nameInput = row.querySelector(".tier-name");
         const priceInput = row.querySelector(".tier-price");
         const seatsInput = row.querySelector(".tier-seats");
         const perInput = row.querySelector(".tier-per");

         const name = nameInput ? nameInput.value.trim() : "";
         const price = priceInput ? parseFloat(priceInput.value) : 0;
         const seats = seatsInput ? parseInt(seatsInput.value) : 0;
         const perTicket = perInput ? parseInt(perInput.value) || 1 : 1;

         // Lot F : le serveur applique maintenant ces places par catégorie (avant : ignorées)
         if (name && !isNaN(price) && !isNaN(seats) && seats > 0) {
           categories.push({ name, price, seats, per_ticket: perTicket });
           totalSeats += seats;
           if (basePrice === null || price < basePrice) basePrice = price;
         }
       });
       if (basePrice === null) basePrice = 0;  // aucune tier valide
     }

     // 3. Récupération sécurisée des champs de base
     const descInput = document.getElementById("event-desc-input");
     const catInput =
       document.getElementById("ev-category") ||
       document.getElementById("event-category-input");
     const titleInput =
       document.getElementById("ev-title") ||
       document.getElementById("event-title-input");
     const dateInput =
       document.getElementById("ev-date") ||
       document.getElementById("event-date-input");
     const locInput =
       document.getElementById("ev-location") ||
       document.getElementById("event-location-input");

     // APRÈS
     const rawDate = dateInput ? dateInput.value : "";
     if (!rawDate) {
       btToast("Veuillez choisir une date pour l'événement", "error");
       if (btn) { btn.innerHTML = origText; btn.classList.remove("opacity-70", "cursor-not-allowed"); }
       return;
     }
     const eventDateISO = new Date(rawDate).toISOString();
     
     const payload = {
       title: titleInput ? titleInput.value.trim() : "",
       category: catInput ? catInput.value : "Concert",
       event_date: eventDateISO,
       location: locInput ? locInput.value.trim() : "",
       cover_image_url:
         typeof uploadedImageBase64 !== "undefined" && uploadedImageBase64
           ? uploadedImageBase64
           : null,
       total_seats: totalSeats,
       price: basePrice,
       ticket_tiers: categories,
       description: descInput ? descInput.value.trim() : "",
       sales_end_offset_min: parseInt((document.getElementById("ev-sales-end") || {}).value || "0", 10) || 0,
     };

     // 4. Envoi au serveur Python
     await btApi.post("/events", payload);

     if (typeof btToast === "function")
       btToast("Événement mis en vente avec succès !", "success");

     // 5. Nettoyage de l'interface en toute sécurité
     const form =
       document.querySelector("#sec-create form") ||
       document.querySelector("form");
     if (form) form.reset();

     const tiersContainer = document.getElementById("tiers-container");
     if (tiersContainer) tiersContainer.innerHTML = "";

     if (typeof addTierRow === "function") addTierRow(true);

     const previewContainer = document.getElementById(
       "image-preview-container",
     );
     if (previewContainer) previewContainer.classList.add("hidden");

     if (typeof uploadedImageBase64 !== "undefined")
       uploadedImageBase64 = "";

     // 6. Mise à jour des stats et retour à l'accueil
     if (typeof loadOrganizerStats === "function")
       await loadOrganizerStats();
     if (typeof showSection === "function") showSection("events");
   } catch (error) {
     console.error("Erreur de soumission :", error);
     if (typeof btToast === "function")
       btToast(error.message || "Erreur lors de la création", "error");
   } finally {
     // 7. On rend toujours son état normal au bouton, quoiqu'il arrive
     if (btn) {
       btn.innerHTML = origText;
       btn.classList.remove("opacity-70", "cursor-not-allowed");
     }
   }
 }
 // 1. Charger la liste des événements dans le menu déroulant
 async function loadEventsForAgents() {
   const select = document.getElementById("ag-event");
   try {
     // Lot M3 : statistiques déjà chargées réutilisées (avant : second appel complet)
     const stats = window.lastOrganizerStats || await btApi.get("/organizer/stats");
     window.lastOrganizerStats = stats;
     // Lot I : événements encore contrôlables seulement (le serveur refuse les autres)
     const cibles = (stats.events || []).filter((e) => evenementControlable(e) && e.visibility !== "private")
       .sort((a, b) => new Date(a.event_date) - new Date(b.event_date));
     if (cibles.length > 0) {
       select.innerHTML =
         '<option value="">Sélectionnez un événement...</option>' +
         cibles
           .map((e) => `<option value="${Number(e.id) || 0}">${_btEscapeHtml(e.title)} · ${new Date(e.event_date).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui" })}</option>`)
           .join("");
     } else {
       select.innerHTML =
         '<option value="">Aucun événement disponible</option>';
     }
   } catch (e) {
     select.innerHTML = '<option value="">Erreur de chargement</option>';
   }
 }

 // 2. Charger l'historique des agents
 async function loadAgents() {
   const container = document.getElementById("agents-list");
   try {
     const agents = await btApi.get("/organizer/agents");
     if (agents.length === 0) {
       container.innerHTML = `<div class="text-center py-10 bg-gray-50 rounded-2xl border border-dashed border-gray-200"><span class="material-symbols-outlined text-4xl text-gray-300 mb-2">person_off</span><p class="text-gray-500 font-medium text-sm">Aucun agent créé pour le moment.</p></div>`;
       return;
     }

     window._orgAgents = agents;
     container.innerHTML = agents
       .map(
         (a) => `
       <div class="bg-gray-50 rounded-2xl p-4 flex items-center justify-between gap-3 border border-gray-100 hover:border-primary/20 transition-all">
           <div class="flex items-center gap-4 min-w-0 flex-1">
               <div class="w-10 h-10 bg-primary/10 text-primary rounded-full flex items-center justify-center font-bold">
                   ${_btEscapeHtml((a.full_name || "?").charAt(0).toUpperCase())}
               </div>
               <div>
                   <p class="font-bold text-gray-900 text-sm">${_btEscapeHtml(a.full_name)}${a.locked ? ' <span title="5 PIN faux : bloqué 15 minutes. Donnez-lui un nouveau PIN pour le débloquer." class="ml-1 text-[10px] font-bold text-red-700 bg-red-50 px-2 py-0.5 rounded-full align-middle">Bloqué</span>' : ""}</p>
                   <p class="text-xs text-gray-500 flex items-center gap-1 mt-0.5"><span class="material-symbols-outlined text-[14px]">phone_iphone</span> ${telLienO(a.phone_number)}</p>
                   <p class="text-[10px] font-bold text-primary mt-1 px-2 py-0.5 bg-primary/10 rounded-full inline-block truncate max-w-[150px] sm:max-w-[200px]">🎟️ ${_btEscapeHtml(a.event_name)}${a.event_date ? " · " + new Date(a.event_date).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui" }) : ""}</p>
               </div>
           </div>
           <div class="flex items-center gap-1 shrink-0">
             ${a.managed_by_goevent ? "" : `<button data-on-click="ouvrirReaffectation(${Number(a.id) || 0})" title="Affecter à un autre événement" class="p-2 text-gray-500 hover:text-primary hover:bg-primary/10 rounded-xl transition-colors">
               <span class="material-symbols-outlined">event</span>
             </button>
             <button data-on-click="ouvrirNouveauPin(${Number(a.id) || 0})" title="Nouveau PIN" class="p-2 ${a.locked ? "text-red-600 bg-red-50" : "text-gray-500"} hover:text-primary hover:bg-primary/10 rounded-xl transition-colors">
               <span class="material-symbols-outlined">lock_reset</span>
             </button>`}
             ${a.managed_by_goevent ? '<span title="Agent d’invitations géré par GoEvent" class="text-[10px] font-bold text-gray-500 bg-gray-100 px-2 py-1 rounded-full whitespace-nowrap">GoEvent</span>' : `<button data-on-click="deleteAgent(${Number(a.id) || 0})" title="Retirer l'agent" class="p-2 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors">
               <span class="material-symbols-outlined">delete</span>
             </button>`}
           </div>
       </div>
   `,
       )
       .join("");
   } catch (error) {
     container.innerHTML = `<p class="text-red-500 text-center text-sm py-4">Erreur de chargement.</p>`;
   }
 }

 // 3. Soumettre le formulaire
 async function submitAgent() {
   const btn = document.getElementById("btn-agent");
   const origText = btn.innerHTML;
   btn.innerHTML = "Création...";
   btn.disabled = true;

   // Lot M3 : « 72 00 00 00 », « 0023672… » ou « +236 72… » → +23672000000 (le serveur vérifie)
   let phone = document.getElementById("ag-phone").value.replace(/\D/g, "");
   if (phone.startsWith("00236")) phone = phone.slice(2);
   if (phone.length === 8) phone = "236" + phone;
   phone = "+" + phone;

   const payload = {
     full_name: document.getElementById("ag-name").value.trim(),
     phone_number: phone,
     pin_code: document.getElementById("ag-pin").value.trim(),
     event_id: parseInt(document.getElementById("ag-event").value),
   };

   try {
     const response = await btApi.post("/organizer/create-agent", payload);
     if (typeof btToast === "function") {
       if (response.reactivated) {
         btToast("✓ " + response.message, "success");
       } else {
         btToast("Agent assigné avec succès !", "success");
       }
     }
     document.getElementById("form-agent").reset();
     loadAgents(); // On rafraîchit la liste direct !
   } catch (error) {
     let msgErreur = error.message;
     if (msgErreur === "[object Object]")
       msgErreur = "Veuillez sélectionner un événement valide.";
     if (typeof btToast === "function") btToast(msgErreur, "error");
   } finally {
     btn.innerHTML = origText;
     btn.disabled = false;
   }
 }

 // 4. Supprimer un agent
 async function deleteAgent(id) {
   if (!confirm("Voulez-vous vraiment révoquer l'accès de cet agent ?"))
     return;
   try {
     await btApi.delete("/organizer/agents/" + id);
     if (typeof btToast === "function")
       btToast("Agent supprimé", "success");
     loadAgents(); // Rafraîchit la liste
   } catch (error) {
     if (typeof btToast === "function")
       btToast(error.message || "Erreur lors de la suppression", "error");
   }
 }

 // 5. Réaffecter un agent à un autre événement (lot I) : même compte, même PIN
 async function ouvrirReaffectation(agentId) {
   const a = (window._orgAgents || []).find((x) => x.id === agentId);
   if (!a) return;
   let stats = window.lastOrganizerStats;
   if (!stats) {
     try { stats = await btApi.get("/organizer/stats"); window.lastOrganizerStats = stats; }
     catch (e) { btToast(e.message || "Erreur", "error"); return; }
   }
   const cibles = (stats.events || []).filter((e) => evenementControlable(e) && e.visibility !== "private" && e.id !== a.event_id)
     .sort((x, y) => new Date(x.event_date) - new Date(y.event_date));
   if (!cibles.length) { btToast("Aucun autre événement à venir.", "error"); return; }
   const modal = document.createElement("div");
   modal.className = "fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4";
   modal.innerHTML = `
     <div class="bg-white rounded-3xl max-w-md w-full p-6 relative shadow-2xl text-left">
       <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
         <span class="material-symbols-outlined">close</span>
       </button>
       <h3 class="text-xl font-black font-headline text-gray-900 mb-1">Changer d'événement</h3>
       <p class="text-sm text-gray-500 font-medium mb-5">${_btEscapeHtml(a.full_name)} · actuellement : ${_btEscapeHtml(a.event_name)}</p>
       <label class="block text-sm font-bold text-gray-700 mb-2">Nouvel événement</label>
       <select id="reassign-event" class="w-full bg-white border border-gray-300 rounded-xl px-4 py-3.5 outline-none font-semibold text-gray-900 mb-3">
         ${cibles.map((e) => `<option value="${Number(e.id) || 0}">${_btEscapeHtml(e.title)} · ${new Date(e.event_date).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui" })}</option>`).join("")}
       </select>
       <p class="text-xs text-gray-500 mb-5">L'agent garde son numéro et son PIN. Il ne pourra plus contrôler l'ancien événement ; son scanner passe au nouveau à la prochaine ouverture.</p>
       <button id="btn-reassign" data-on-click="confirmerReaffectation(${Number(agentId) || 0})" class="w-full py-4 rounded-xl font-bold bg-primary text-white active:scale-95 shadow-md flex items-center justify-center gap-2">
         <span class="material-symbols-outlined text-[20px]">check_circle</span> Confirmer
       </button>
     </div>`;
   document.body.appendChild(modal);
 }

 async function confirmerReaffectation(agentId) {
   const eventId = parseInt(document.getElementById("reassign-event").value, 10);
   const btn = document.getElementById("btn-reassign");
   btn.disabled = true;
   try {
     const r = await btApi.patch("/organizer/agents/" + agentId, { event_id: eventId });
     btToast(r.message || "Agent réaffecté.", "success");
     document.querySelectorAll(".fixed.inset-0").forEach((m) => m.remove());
     loadAgents();
   } catch (e) {
     btToast(e.message || "Erreur", "error");
     btn.disabled = false;
   }
 }

 // 6. Nouveau PIN d'un agent (PIN oublié, bloqué après 5 essais, téléphone perdu ou prêté)
 function ouvrirNouveauPin(agentId) {
   const a = (window._orgAgents || []).find((x) => x.id === agentId);
   if (!a) return;
   const champ = (id, label) => `
       <label for="${id}" class="block text-sm font-bold text-gray-700 mb-2">${label}</label>
       <input id="${id}" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password"
         class="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none tracking-widest text-center mb-3" placeholder="••••••">`;
   const modal = document.createElement("div");
   modal.className = "fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4";
   modal.innerHTML = `
     <div class="bg-white rounded-3xl max-w-md w-full p-6 relative shadow-2xl text-left">
       <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
         <span class="material-symbols-outlined">close</span>
       </button>
       <h3 class="text-xl font-black font-headline text-gray-900 mb-1">Nouveau PIN</h3>
       <p class="text-sm text-gray-500 font-medium mb-5">${_btEscapeHtml(a.full_name)} · ${_btEscapeHtml(telO(a.phone_number))}</p>
       ${champ("pin-new", "Nouveau PIN (6 chiffres)")}
       ${champ("pin-new2", "Confirmer le PIN")}
       <p class="text-xs text-gray-500 mb-5">Le compte est débloqué et le scanner de l'agent se déconnecte : il se reconnecte avec ce PIN. Les entrées non synchronisées restent sur son téléphone.</p>
       <button id="btn-new-pin" data-on-click="confirmerNouveauPin(${Number(agentId) || 0})" class="w-full py-4 rounded-xl font-bold bg-primary text-white active:scale-95 shadow-md flex items-center justify-center gap-2">
         <span class="material-symbols-outlined text-[20px]">lock_reset</span> Enregistrer le PIN
       </button>
     </div>`;
   document.body.appendChild(modal);
   const f = document.getElementById("pin-new");
   if (f) f.focus();
 }

 async function confirmerNouveauPin(agentId) {
   const pin = (document.getElementById("pin-new").value || "").trim();
   const pin2 = (document.getElementById("pin-new2").value || "").trim();
   if (!/^\d{6}$/.test(pin)) { btToast("Le PIN doit contenir exactement 6 chiffres.", "error"); return; }
   if (pin !== pin2) { btToast("Les deux PIN ne correspondent pas.", "error"); return; }
   const btn = document.getElementById("btn-new-pin");
   btn.disabled = true;
   try {
     const r = await btApi.post("/organizer/agents/" + agentId + "/reset-pin", { pin_code: pin });
     btToast(r.message || "Nouveau PIN enregistré.", "success");
     document.querySelectorAll(".fixed.inset-0").forEach((m) => m.remove());
     loadAgents();
   } catch (e) {
     btToast(e.message || "Erreur", "error");
     btn.disabled = false;
   }
 }

 // --- FONCTION POUR AFFICHER LA MODALE DE GESTION ---
 let myPayouts = []; // Stocke l'historique globalement
 
 // À appeler au démarrage (ajoute cette ligne dans ton document.addEventListener('DOMContentLoaded', ...))
 // setTimeout(() => loadPayoutHistory(), 1000);
 
 async function loadPayoutHistory() {
     try {
         myPayouts = await btApi.get("/organizer/payouts");
         const list = document.getElementById("payout-history-list");
         if (!list) return;
 
         if (myPayouts.length === 0) {
             list.innerHTML = '<tr><td colspan="4" class="text-center p-6 text-gray-400 font-medium">Aucune demande de retrait effectuée.</td></tr>';
             return;
         }
 
         list.innerHTML = myPayouts.map(p => {
             const date = new Date(p.created_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: '2-digit', month: 'short', year: 'numeric' });
             let badge = "";
             if (p.status === "paye") badge = '<span class="bg-green-100 text-green-700 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 w-max"><span class="material-symbols-outlined text-[14px]">check_circle</span> Payé</span>';
             else if (p.status === "en_attente") badge = '<span class="bg-orange-100 text-orange-700 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 w-max"><span class="material-symbols-outlined text-[14px]">hourglass_empty</span> En attente</span>';
             else badge = `<span class="bg-red-100 text-red-700 px-3 py-1 rounded-full text-xs font-bold">${p.status}</span>`;
 
             return `
                 <tr class="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                     <td class="p-4 text-sm text-gray-500 font-medium">${date}</td>
                     <td class="p-4 text-sm text-gray-900 font-bold">${_btEscapeHtml(p.event_title)}${p.kind === "avance" ? ' <span class="text-[10px] font-bold uppercase text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">Avance</span>' : ""}</td>
                     <td class="p-4 text-sm text-green-600 font-black">${nbO(p.amount)} FCFA</td>
                     <td class="p-4">${badge}</td>
                 </tr>
             `;
         }).join('');
     } catch (e) { console.error("Erreur historique:", e); }
 }
 
 function ouvrirGestionEvenement(eventId, eventTitle, cagnotte) {
     window._orgGestion = { eventId: eventId, cagnotte: cagnotte, eventTitle: eventTitle };
     const eventData = window.lastOrganizerStats?.events?.find(e => e.id === eventId);
     const eventDate = eventData?.event_date ? new Date(eventData.event_date) : null;
     const now = new Date();
     // Avant : `const eventTermine = true` en dur → bouton d'annulation jamais affiché,
     // « Cet événement est terminé » sur tous les événements, même à venir.
     const eventTermine = !!(eventDate && eventDate <= now);
     const statutAnnulation = eventData?.cancellation_status || null;   // null | en_attente | traite
     const f = eventData?.finances || {};
     const fcfa = fcfaO;   // lot M2 : même format que le tableau de bord (« 500 000 FCFA »)
     const dispo = f.available_fcfa || 0;

     // Bouton de retrait : état donné par le serveur (lot H1, core/payouts.finances).
     // Avant : déduit dans le navigateur, un retrait annulé restait « En attente de paiement ».
     let btnPaiementClass, btnPaiementDisabled, btnPaiementMessage, onClickAction;
     let iconBtn = "payments";
     if (!f.payout_blocked_reason) {
         btnPaiementClass = "bg-gray-900 text-white hover:bg-gray-800 active:scale-95 shadow-md";
         btnPaiementDisabled = "";
         btnPaiementMessage = "Demander mon paiement (" + fcfa(dispo) + ")";
         onClickAction = "ouvrirModalPaiementCtx()";
     } else if ((f.paid_out_fcfa || 0) > 0 && !dispo && !(f.in_progress_fcfa > 0)) {
         btnPaiementClass = "bg-green-100 text-green-700 cursor-not-allowed border border-green-200";
         btnPaiementDisabled = "disabled";
         btnPaiementMessage = "Paiement effectué";
         iconBtn = "check_circle";
         onClickAction = "return false";
     } else {
         btnPaiementClass = "bg-amber-50 text-amber-800 cursor-not-allowed border border-amber-200";
         btnPaiementDisabled = "disabled";
         btnPaiementMessage = _btEscapeHtml(f.payout_blocked_reason);
         iconBtn = f.in_progress_fcfa > 0 ? "hourglass_empty" : "schedule";
         onClickAction = "return false";
     }
     const ligne = (label, val, cls) => `<div class="flex justify-between text-sm ${cls || "text-gray-600"}"><span>${label}</span><span class="font-bold">${val}</span></div>`;
     const taux = eventData?.founder_offer ? 0 : _btPct("organizer_pct", 7);
     const blocMontants = `
         <div class="bg-gray-50 rounded-2xl p-4 border border-gray-100 mb-4 space-y-2 text-left">
           ${ligne("Billets payés", nbO((f.tickets_paid || 0)) + (f.tickets_free ? " (+ " + f.tickets_free + " gratuit" + (f.tickets_free > 1 ? "s" : "") + ")" : ""))}
           ${f.tickets_comp ? ligne("Invitations offertes", String(f.tickets_comp)) : ""}
           ${ligne("Ventes (prix des billets)", fcfa(f.gross_fcfa))}
           ${ligne("Commission GoEvent (" + taux + " %)", "−\u00a0" + fcfa(f.organizer_fee_fcfa), "text-red-500")}
           <div class="w-full h-px bg-gray-200"></div>
           ${ligne("Votre part", fcfa(f.net_fcfa), "text-gray-900")}
           ${f.paid_out_fcfa ? ligne("Déjà versé", "−\u00a0" + fcfa(f.paid_out_fcfa)) : ""}
           ${f.in_progress_fcfa ? ligne("Retrait en cours", "−\u00a0" + fcfa(f.in_progress_fcfa), "text-amber-700") : ""}
           ${f.tickets_pending ? `<p class="text-[11px] text-gray-400">${f.tickets_pending} paiement(s) en cours, pas encore comptés.</p>` : ""}
         </div>`;
     // Avance sur recettes (lot L) : affichée seulement si GoEvent l'a ouverte pour ce compte ;
     // montant et motif de refus donnés par le serveur (core/advances.py).
     const av = eventData?.advance || {};
     let blocAvance = "";
     if (av.offered && (av.status || !eventTermine)) {
       const etatAvance = { en_attente: "en attente de validation", en_cours: "virement en cours", paye: "versée", annule: "annulée" };
       const tete = `<p class="text-sm font-bold text-blue-900">Avance sur recettes</p>
           <p class="text-xs text-blue-800/80 mt-1">${Number(av.rate_pct) || 0} % de votre part déjà encaissée en ligne, au plus ${fcfa(av.cap_fcfa)}, à partir de ${Number(av.min_tickets) || 0} billets payés en ligne et ${av.opens_at ? "du " + new Date(av.opens_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui" }) : "3 jours avant"}. Déduite de votre paiement après l'événement.</p>`;
       let corps;
       if (av.status && av.status !== "annule") {
         corps = `<p class="text-sm font-bold text-blue-900 mt-3">Avance de ${fcfa(av.requested_fcfa)} : ${etatAvance[av.status] || _btEscapeHtml(av.status)}</p>`;
       } else if (!av.blocked_reason) {
         corps = `<button data-on-click="ouvrirModalAvance(${Number(eventId) || 0})" class="w-full mt-3 py-3 rounded-xl font-bold bg-blue-600 text-white hover:bg-blue-700 active:scale-95 transition-all flex items-center justify-center gap-2">
             <span class="material-symbols-outlined text-[20px]">payments</span> Demander une avance de ${fcfa(av.amount_fcfa)}
           </button>`;
       } else {
         corps = `<p class="text-xs font-medium text-amber-800 mt-3">${_btEscapeHtml(av.blocked_reason)}</p>`;
       }
       blocAvance = `<div class="bg-blue-50 rounded-2xl p-4 border border-blue-100 mb-4 text-left">${tete}${corps}</div>`;
     }
     // Lot M2 : ventes par catégorie (payés / offerts / en cours, capacité) et entrées du jour J
     const ventesCat = eventData?.tiers_sales || [];
     const blocCategories = ventesCat.length ? `
         <div class="bg-white rounded-2xl p-4 border border-gray-100 mb-4 text-left space-y-3">
           <p class="text-sm font-bold text-gray-900">Ventes par catégorie</p>
           ${ventesCat.map((c) => {
             const occupe = (c.paid || 0) + (c.free || 0) + (c.comp || 0);
             const pct = c.seats ? Math.min(100, Math.round((occupe + (c.pending || 0)) / c.seats * 100)) : null;
             const detail = [(c.paid || 0) + " payé" + (c.paid > 1 ? "s" : ""),
                             c.free ? c.free + " gratuit" + (c.free > 1 ? "s" : "") : "",
                             c.comp ? c.comp + " offert" + (c.comp > 1 ? "s" : "") : "",
                             c.pending ? c.pending + " en cours" : ""].filter(Boolean).join(" · ");
             return `<div>
               <div class="flex justify-between gap-3 text-sm">
                 <span class="font-bold text-gray-800 truncate">${_btEscapeHtml(c.name || "Billets")}${Number(c.price) > 0 ? ' <span class="font-medium text-gray-400">· ' + nbO(c.price) + "&nbsp;F</span>" : ""}</span>
                 <span class="font-black text-gray-900 shrink-0">${nbO(occupe)}${c.seats ? ' <span class="text-gray-400 font-bold">/ ' + nbO(c.seats) + "</span>" : ""}</span>
               </div>
               ${pct !== null ? `<div class="mt-1.5 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div class="h-full bg-primary rounded-full" style="width:${pct}%"></div></div>` : ""}
               <p class="text-[11px] text-gray-500 mt-1">${_btEscapeHtml(detail)}${c.gross_fcfa ? " · ventes " + fcfaO(c.gross_fcfa) : ""}</p>
             </div>`;
           }).join("")}
         </div>` : "";
     const ck = eventData?.checkin || {};
     const blocEntrees = (evenementControlable(eventData) || ck.scanned) && ck.valid ? `
         <div class="bg-white rounded-2xl p-4 border border-gray-100 mb-4 text-left">
           <div class="flex items-center justify-between gap-3">
             <p class="text-sm font-bold text-gray-900">Entrées</p>
             <button data-on-click="rafraichirEntrees(${Number(eventId) || 0})" class="text-xs font-bold text-primary flex items-center gap-1"><span class="material-symbols-outlined text-[16px]">refresh</span>Actualiser</button>
           </div>
           <p class="mt-1 text-2xl font-black text-gray-900">${nbO(ck.scanned)} <span class="text-sm font-bold text-gray-400">/ ${nbO(ck.valid)} billets</span></p>
           <div class="mt-1.5 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div class="h-full bg-primary rounded-full" style="width:${Math.min(100, Math.round(ck.scanned / ck.valid * 100))}%"></div></div>
           <p class="text-[11px] text-gray-500 mt-1">${ck.last_scan_at ? "Dernière entrée enregistrée à " + new Date(ck.last_scan_at).toLocaleTimeString("fr-FR", { timeZone: TZ_ORG, hour: "2-digit", minute: "2-digit" }).replace(":", "h") + ". " : ""}Les entrées faites hors ligne apparaissent après synchronisation du scanner.</p>
         </div>` : "";
     const peutModifier = !eventTermine && eventData?.is_active !== false && statutAnnulation !== "traite";
     const enPause = !!eventData?.sales_paused;
     const blocVentes = peutModifier ? `
         ${enPause ? `<p class="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-100 rounded-xl p-3 mb-2">Ventes suspendues : l'événement reste visible, personne ne peut acheter.</p>` : ""}
         <button data-on-click="basculerVentes(${Number(eventId) || 0}, ${enPause ? "false" : "true"})" class="w-full py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${enPause ? "bg-green-600 text-white hover:bg-green-700" : "bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200"} active:scale-95 mb-3">
           <span class="material-symbols-outlined text-[20px]">${enPause ? "play_arrow" : "pause"}</span>
           ${enPause ? "Reprendre les ventes" : "Suspendre les ventes"}
         </button>` : "";

     // Lot I : scanner de l'organisateur ouvert directement sur CET événement
     const blocScanner = evenementControlable(eventData) ? `
         <a href="${lienScanner(eventId)}" class="w-full py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-[#00502c] text-white hover:opacity-90 active:scale-95 mb-3">
           <span class="material-symbols-outlined text-[20px]">qr_code_scanner</span>
           Ouvrir le scanner
         </a>` : "";

     // Lot K : invitations de courtoisie (billets offerts, plafonnés)
     const blocInvitations = evenementControlable(eventData) && eventData?.is_active !== false && eventData?.visibility !== "private" ? `
         <button data-on-click="ouvrirInvitations(${Number(eventId) || 0})" class="w-full py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-gray-100 text-gray-800 hover:bg-gray-200 active:scale-95 border border-gray-200 mb-3">
           <span class="material-symbols-outlined text-[20px]">confirmation_number</span>
           Invitations (billets offerts)
         </button>` : "";

     const peutAnnuler = !eventTermine && (!statutAnnulation || statutAnnulation === "rejete");
     let blocAnnulation;
     if (statutAnnulation === "traite") {
       blocAnnulation = `
           <div class="w-full py-3 px-4 rounded-xl bg-red-50 text-red-600 text-center text-sm border border-red-100">
             <span class="material-symbols-outlined text-[16px] align-middle">cancel</span> Événement annulé : GoEvent rembourse les acheteurs
           </div>`;
     } else if (statutAnnulation === "en_attente") {
       blocAnnulation = `
           <div class="w-full py-3 px-4 rounded-xl bg-orange-50 text-orange-800 text-center text-sm border border-orange-100">
             <span class="material-symbols-outlined text-[16px] align-middle">hourglass_empty</span> Demande d'annulation en cours d'examen par GoEvent
           </div>`;
     } else if (peutAnnuler) {
       blocAnnulation = (statutAnnulation === "rejete" ? `
           <div class="w-full py-3 px-4 rounded-xl bg-gray-50 text-gray-600 text-sm border border-gray-100 mb-3 text-left">
             <b>Demande d'annulation refusée.</b> ${_btEscapeHtml(eventData?.cancellation_note || "")}
           </div>` : "") + `
           <button data-on-click="ouvrirModalAnnulationCtx()" class="w-full py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-red-50 text-red-600 hover:bg-red-100 active:scale-95 border border-red-100">
             <span class="material-symbols-outlined text-[20px]">cancel</span>
             Annuler l'événement
           </button>`;
     } else {
       blocAnnulation = `
           <div class="w-full py-3 px-4 rounded-xl bg-gray-50 text-gray-500 text-center text-sm border border-gray-100">
             <span class="material-symbols-outlined text-[16px] align-middle">info</span> ${evenementControlable(eventData) ? "Événement en cours" : "Cet événement est terminé"}
           </div>`;
     }
     // Lot M2 : « En cours » pendant les 12 h suivant le début (avant : « Terminé » dès l'ouverture des portes)
     const enCours = eventTermine && evenementControlable(eventData);
     const dateInfo = eventDate ? `<p class="text-xs text-gray-500 mt-2">📅 ${enCours ? 'En cours depuis le' : eventTermine ? 'Terminé le' : 'Prévu le'} ${eventDate.toLocaleDateString('fr-FR', { timeZone: TZ_ORG, day: '2-digit', month: 'long', year: 'numeric' })}${enCours ? " à " + eventDate.toLocaleTimeString("fr-FR", { timeZone: TZ_ORG, hour: "2-digit", minute: "2-digit" }).replace(":", "h") : ""}</p>` : '';
 
     const modalContent = `
       <div class="text-center p-2">
         <div class="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4 text-primary">
           <span class="material-symbols-outlined text-3xl" style="font-variation-settings: 'FILL' 1">account_balance_wallet</span>
         </div>
         <h3 class="text-xl font-black font-headline text-gray-900 mb-1">${_btEscapeHtml(eventTitle)}</h3>
         <p class="text-sm text-gray-500 font-medium">Gestion financière</p>
         ${dateInfo}
 
         <div class="bg-green-50 p-6 rounded-3xl border border-green-100 mt-6 mb-4 relative overflow-hidden">
           <p class="text-[10px] font-bold text-green-600 uppercase tracking-widest mb-1 relative z-10">Disponible au retrait</p>
           <p class="text-3xl font-black text-green-700 relative z-10">${fcfa(dispo)}</p>
           ${f.payout_opens_at && new Date(f.payout_opens_at) > now ? '<p class="text-xs text-amber-600 mt-2 font-medium relative z-10">⏳ Retrait possible à partir du ' + new Date(f.payout_opens_at).toLocaleDateString('fr-FR') + '</p>' : ''}
         </div>
         ${blocMontants}
         ${blocCategories}
         ${blocEntrees}
         ${blocAvance}
 
         ${eventData?.founder_offer ? `
         <div class="w-full py-3 px-4 rounded-xl bg-green-50 text-green-800 text-sm border border-green-100 mb-4 flex items-center gap-2">
           <span class="material-symbols-outlined text-[18px]">check_circle</span>
           Offre fondateur : 0 % de commission organisateur sur cet événement.
         </div>` : ""}
         <button data-on-click="${onClickAction}" ${btnPaiementDisabled}
           class="w-full py-4 rounded-xl font-bold transition-all flex items-center justify-center gap-2 mb-4 ${btnPaiementClass}">
           <span class="material-symbols-outlined text-[20px]">${iconBtn}</span>
           ${btnPaiementMessage}
         </button>
         
         ${peutModifier ? `
         <button data-on-click="ouvrirEditionEvenementCtx()" class="w-full py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-gray-100 text-gray-800 hover:bg-gray-200 active:scale-95 border border-gray-200 mb-3">
           <span class="material-symbols-outlined text-[20px]">edit_note</span>
           Modifier l'événement
         </button>` : ""}
         ${blocScanner}
         ${blocVentes}
         ${blocInvitations}
         <button data-on-click="ouvrirPartageEvenement(${Number(eventId) || 0})" class="w-full py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-blue-50 text-blue-700 hover:bg-blue-100 active:scale-95 border border-blue-100 mb-3">
           <span class="material-symbols-outlined text-[20px]">share</span>
           Partager l'événement
         </button>
         ${eventData?.has_sales ? `
         <div class="grid grid-cols-2 gap-2 mb-3">
           <button data-on-click="telechargerRelevePdf(${Number(eventId) || 0})" class="py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-gray-100 text-gray-800 hover:bg-gray-200 active:scale-95">
             <span class="material-symbols-outlined text-[20px]">download</span> Relevé PDF
           </button>
           <button data-on-click="telechargerReleve(${Number(eventId) || 0})" class="py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-gray-100 text-gray-800 hover:bg-gray-200 active:scale-95">
             <span class="material-symbols-outlined text-[20px]">download</span> Relevé CSV
           </button>
         </div>` : ""}
         
         ${blocAnnulation}
       </div>
     `;
 
     const modal = document.createElement('div');
     modal.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4';
     modal.innerHTML = `
       <div class="bg-white rounded-3xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto relative">
         <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
           <span class="material-symbols-outlined">close</span>
         </button>
         ${modalContent}
       </div>
     `;
     document.body.appendChild(modal);
     window.currentPayoutModal = modal;
 }
 
 // 🆕 LA NOUVELLE MODALE : Détails du paiement + Numéro
 function ouvrirModalPaiement(eventId, cagnotteNet, eventTitle) {
     if (window.currentPayoutModal) window.currentPayoutModal.remove();
 
     const eventData = window.lastOrganizerStats?.events?.find(e => e.id === eventId);
     const f = (eventData && eventData.finances) || {};
     // Lot H1 : montants du serveur (avant : brut = places × prix, frais = brut − net, faux)
     const brut = f.gross_fcfa || 0, frais = f.organizer_fee_fcfa || 0, deja = (f.paid_out_fcfa || 0) + (f.in_progress_fcfa || 0);
     cagnotteNet = f.available_fcfa || 0;
     const taux = eventData && eventData.founder_offer ? 0 : _btPct("organizer_pct", 7);
     const phone = user.orange_money || ""; // Préremplir avec son profil
 
     const modalContent = `
         <div class="text-left p-2">
             <h3 class="text-xl font-black font-headline text-gray-900 mb-1">Détails du retrait</h3>
             <p class="text-sm text-gray-500 font-medium mb-5 truncate">${_btEscapeHtml(eventTitle)}</p>
 
             <div class="bg-gray-50 rounded-2xl p-4 border border-gray-100 mb-6 space-y-3">
                 <div class="flex justify-between text-sm text-gray-600">
                     <span>Recette brute des ventes</span>
                     <span class="font-bold">${nbO(brut)} FCFA</span>
                 </div>
                 <div class="flex justify-between text-sm text-red-500">
                     <span>Commission GoEvent (${taux} %)</span>
                     <span class="font-bold">- ${nbO(frais)} FCFA</span>
                 </div>
                 ${deja ? `<div class="flex justify-between text-sm text-gray-600">
                     <span>Déjà versé ou en cours</span>
                     <span class="font-bold">- ${nbO(deja)} FCFA</span>
                 </div>` : ""}
                 <div class="w-full h-px bg-gray-200 my-2"></div>
                 <div class="flex justify-between text-lg text-green-700 font-black">
                     <span>Net à vous transférer</span>
                     <span>${nbO(cagnotteNet)} FCFA</span>
                 </div>
             </div>
 
             <div class="mb-6">
                 <label class="block text-sm font-bold text-gray-700 mb-2">Numéro de réception (Orange Money) <span class="text-red-500">*</span></label>
                 <div class="relative">
                     <span class="absolute inset-y-0 left-0 flex items-center pl-3 text-orange-500"><span class="material-symbols-outlined">phone_iphone</span></span>
                     <input type="text" id="payout-phone" value="${_btEscapeHtml(phone)}" placeholder="+236..." class="w-full bg-white border border-gray-300 rounded-xl pl-10 pr-4 py-3.5 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 outline-none transition-all font-semibold text-gray-900 text-lg">
                 </div>
                 <p class="text-xs text-gray-400 mt-2">L'argent sera transféré sur ce compte. Veuillez revérifier le numéro.</p>
             </div>
 
             <button id="btn-confirm-payout" data-on-click="confirmerPaiement(${Number(eventId) || 0}, ${Number(cagnotteNet) || 0})" class="w-full py-4 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-primary text-white hover:bg-primary-container active:scale-95 shadow-md">
                 <span class="material-symbols-outlined text-[20px]">send</span>
                 Confirmer la demande
             </button>
         </div>
     `;
 
     const modal = document.createElement('div');
     modal.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4';
     modal.innerHTML = `
       <div class="bg-white rounded-3xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto relative shadow-2xl">
         <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
           <span class="material-symbols-outlined">close</span>
         </button>
         ${modalContent}
       </div>
     `;
     document.body.appendChild(modal);
     window.currentPayoutRequestModal = modal;
 }
 
 // 🆕 L'ENVOI FINAL AU SERVEUR
 async function confirmerPaiement(eventId, cagnotte) {
     const phone = document.getElementById("payout-phone").value.trim();
     if(!phone || phone.length < 8) {
         if (typeof btToast === "function") btToast("Veuillez saisir un numéro Orange Money valide", "error");
         return;
     }
 
     const btn = document.getElementById("btn-confirm-payout");
     const origText = btn.innerHTML;
     btn.innerHTML = `<span class="material-symbols-outlined animate-spin text-[20px]">autorenew</span> Envoi...`;
     btn.disabled = true;
 
     try {
         await btApi.post("/organizer/payout-request", {
             event_id: eventId,
             amount: cagnotte,
             phone_number: phone
         });
     
         if (typeof btToast === "function") btToast("Demande envoyée avec succès !", "success");
     
         if (window.currentPayoutRequestModal) window.currentPayoutRequestModal.remove();
     
         // Mettre à jour le profil local (pour lui éviter de retaper la prochaine fois)
         user.orange_money = phone;
         btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user);
 
         // On rafraîchit l'historique et les événements !
         await loadPayoutHistory();
         await loadOrganizerStats();
         
     } catch (error) {
         if (typeof btToast === "function") btToast(error.message || "Erreur de traitement", "error");
     } finally {
         btn.innerHTML = origText;
         btn.disabled = false;
     }
 }
 
 function ouvrirModalAnnulation(eventId, eventTitle) {
   // Fermer la modale de gestion financière
   if (window.currentPayoutModal) window.currentPayoutModal.remove();

   const modalContent = `
         <div class="text-left p-2">
             <div class="flex items-center gap-3 mb-4">
                 <div class="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center text-red-600 shrink-0">
                     <span class="material-symbols-outlined text-2xl" style="font-variation-settings: 'FILL' 1">warning</span>
                 </div>
                 <div>
                     <h3 class="text-xl font-black font-headline text-gray-900">Annuler l'événement</h3>
                     <p class="text-xs font-bold text-gray-500">${_btEscapeHtml(eventTitle)}</p>
                 </div>
             </div>
             
             <div class="bg-orange-50 p-4 rounded-2xl border border-orange-100 mb-6">
                 <p class="text-xs text-orange-800 font-medium leading-relaxed">
                     <strong>Attention :</strong> l'annulation est définitive une fois acceptée par GoEvent. Les acheteurs sont alors remboursés du prix de leur billet (hors frais de service) et la cagnotte de cet événement ne vous est pas versée.
                 </p>
             </div>

             <div class="mb-4">
                 <label class="block text-sm font-bold text-gray-700 mb-2">Raisons de l'annulation <span class="text-red-500">*</span></label>
                 <textarea id="cancel-reason" rows="5" class="w-full px-4 py-3 rounded-xl border border-gray-200 focus:ring-2 focus:ring-red-500/20 focus:border-red-500 outline-none transition-all resize-none text-sm" placeholder="Expliquez en détail pourquoi vous annulez cet événement... (100 caractères min)"></textarea>
                 <div class="flex justify-between items-center mt-1">
                     <p id="char-error" class="text-[11px] text-red-500 font-bold hidden">Minimum 100 caractères requis.</p>
                     <p class="text-right text-[11px] font-bold text-gray-400 ml-auto"><span id="char-count">0</span> / 100 min</p>
                 </div>
             </div>

             <button id="btn-submit-cancel" data-on-click="soumettreAnnulation(${Number(eventId) || 0})" disabled
                 class="w-full mt-2 py-4 rounded-xl font-bold transition-all flex items-center justify-center gap-2 bg-red-600 text-white hover:bg-red-700 active:scale-95 shadow-md disabled:opacity-50 disabled:cursor-not-allowed">
                 <span class="material-symbols-outlined text-[20px]">send</span>
                 Soumettre la demande
             </button>
         </div>
     `;

   window.currentCancelModal = btModal(modalContent);

   const textarea = document.getElementById("cancel-reason");
   const charCount = document.getElementById("char-count");
   const btnSubmit = document.getElementById("btn-submit-cancel");
   const charError = document.getElementById("char-error");

   textarea.addEventListener("input", function () {
     const len = this.value.trim().length;
     charCount.textContent = len;

     if (len >= 100) {
       charCount.parentElement.classList.replace(
         "text-gray-400",
         "text-green-600",
       );
       charCount.parentElement.classList.replace(
         "text-red-500",
         "text-green-600",
       );
       charError.classList.add("hidden");
       btnSubmit.disabled = false;
     } else {
       charCount.parentElement.classList.replace(
         "text-green-600",
         "text-red-500",
       );
       charCount.parentElement.classList.replace(
         "text-gray-400",
         "text-red-500",
       );
       btnSubmit.disabled = true;
     }
   });
 }

 async function soumettreAnnulation(eventId) {
   const reasonInput = document.getElementById("cancel-reason");
   const reason = reasonInput.value.trim();

   if (reason.length < 100) {
     document.getElementById("char-error").classList.remove("hidden");
     return;
   }

   const btn = document.getElementById("btn-submit-cancel");
   const origText = btn.innerHTML;
   btn.innerHTML = "Envoi en cours...";
   btn.disabled = true;

   try {
     await btApi.post("/organizer/events/" + eventId + "/cancel-request", {
       reason: reason,
     });

     if (window.currentCancelModal) window.currentCancelModal.remove();

     btModal(`
             <div class="text-center p-4">
                 <div class="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4 text-green-600 shadow-inner">
                     <span class="material-symbols-outlined text-4xl" style="font-variation-settings: 'FILL' 1">check_circle</span>
                 </div>
                 <h3 class="text-xl font-black font-headline text-gray-900 mb-2">Demande soumise avec succès</h3>
                 <p class="text-sm text-gray-600 font-medium leading-relaxed mb-6">
                     Votre demande d'annulation est envoyée. L'équipe GoEvent l'examine sous 48 h. Si elle est acceptée, les acheteurs sont prévenus et remboursés par GoEvent, et la cagnotte de cet événement ne vous est pas versée.
                 </p>
                 <button data-on-click="closeClosest(this, '.bt-overlay')" class="w-full py-4 bg-gray-900 text-white rounded-xl font-bold hover:bg-gray-800 transition-all active:scale-95 shadow-md">
                     J'ai compris
                 </button>
             </div>
         `);
     // Statut « en cours d'examen » visible dans la gestion de l'événement
     if (typeof loadOrganizerStats === "function") loadOrganizerStats().catch(() => {});
   } catch (error) {
     if (typeof btToast === "function")
       btToast(error.message || "Erreur lors de l'envoi", "error");
     btn.innerHTML = origText;
     btn.disabled = false;
   }
 }
 // ════════════════════════════════════════════════════════
 // PARTAGE D'ÉVÉNEMENT
 // ════════════════════════════════════════════════════════
 
 let _shareEventData = null;
 
 function buildShareLink() {
   const slug = _shareEventData?.slug;
   if (slug) return `https://goevent.africa/e/${slug}`;
   return `https://goevent.africa/event_detail.html?id=${_shareEventData?.id}`;
 }
 
 function buildShareMessage() {
   if (!_shareEventData) return "";
   const e = _shareEventData;
   const date = e.event_date 
     ? new Date(e.event_date).toLocaleString("fr-FR", {
         timeZone: "Africa/Bangui", weekday: "long", day: "numeric", month: "long", year: "numeric",
         hour: "2-digit", minute: "2-digit"
       })
     : "Date à confirmer";
   const orga = e.organizer || e.organizer_name || "Organisateur";
   const price = e.price 
     ? `${nbO(e.price)} FCFA` 
     : "Prix à confirmer";
   return `🎉 ${e.title}\n\n📅 ${date}\n📍 ${e.location || "Lieu à confirmer"}\n💰 À partir de ${price}\n🎤 Organisé par ${orga}\n\nRéserve ta place sur GoEvent :\n${buildShareLink()}`;
 }
 
 function ouvrirPartageEvenement(eventId) {
   const eventData = window.lastOrganizerStats?.events?.find(e => e.id === eventId);
   if (!eventData) {
     if (typeof btToast === "function") btToast("Événement introuvable", "error");
     return;
   }
   _shareEventData = eventData;
   
   // Fermer le modal de gestion s'il est ouvert
   if (window.currentPayoutModal) {
     window.currentPayoutModal.remove();
     window.currentPayoutModal = null;
   }
   
   document.getElementById("share-link-preview").textContent = buildShareLink();
   document.getElementById("share-message-preview").textContent = buildShareMessage();
   
   const modal = document.getElementById("share-modal");
   modal.classList.remove("hidden");
   modal.classList.add("flex");
 }
 
 function closeShareModal() {
   const modal = document.getElementById("share-modal");
   modal.classList.add("hidden");
   modal.classList.remove("flex");
 }
 
 function shareWhatsApp() {
   const message = encodeURIComponent(buildShareMessage());
   window.open(`https://api.whatsapp.com/send?text=${message}`, "_blank");
 }
 
 function shareFacebook() {
   const url = encodeURIComponent(buildShareLink());
   window.open(`https://www.facebook.com/sharer/sharer.php?u=${url}`, "_blank", "width=600,height=400");
 }
 
 async function copyShareLink() {
   try {
     await navigator.clipboard.writeText(buildShareLink());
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
 
 function downloadQrCode() {
   if (!_shareEventData) return;
   // QR généré dans le navigateur (bt-api.js) : plus d'appel à un service tiers
   btQrReady().then(function () {
     const a = document.createElement("a");
     a.href = btQrDataUrl(buildShareLink(), 1024, 4);
     const safeTitle = (_shareEventData.title || "evenement")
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
 
 // Fermer modale share au clic extérieur + Escape
 document.addEventListener("DOMContentLoaded", function() {
   const modal = document.getElementById("share-modal");
   if (modal) {
     modal.addEventListener("click", function(e) {
       if (e.target.id === "share-modal") closeShareModal();
     });
   }
 });
 document.addEventListener("keydown", function(e) {
   if (e.key === "Escape") {
     const modal = document.getElementById("share-modal");
     if (modal && !modal.classList.contains("hidden")) closeShareModal();
   }
 });

 // ════════════════════════════════════════════════════════
 // CHANTIER 17 : PROMOTION (Boost + Pack FB)
 // ════════════════════════════════════════════════════════

 // Valeurs par défaut : remplacées par les tarifs en vigueur (GET /pricing via cms.js),
 // les mêmes que ceux facturés par l'API (core/pricing.py).
 const BOOST_PACKAGES = {
   "7d":  { duration: 7,  amount: 10000,  label: "7 jours" },
   "30d": { duration: 30, amount: 35000,  label: "30 jours" },
   "90d": { duration: 90, amount: 130000, label: "90 jours" },
 };
 const FB_PACK = { min: 35000, marginPct: 30 };
 function _btPct(key, fallback) {
   const c = window.btPricingCache && window.btPricingCache.commission;
   return c && typeof c[key] === "number" ? String(c[key]).replace(".", ",") : fallback;
 }
 function _applyPromoPricing(p) {
   if (!p) return;
   Object.keys(BOOST_PACKAGES).forEach((code) => {
     if (p.boost && p.boost[code]) BOOST_PACKAGES[code].amount = p.boost[code].amount;
   });
   if (p.fb_pack) { FB_PACK.min = p.fb_pack.min_budget; FB_PACK.marginPct = p.fb_pack.margin_pct; }
   // Coût par jour et économie vs 7 jours, recalculés depuis les tarifs
   const base = BOOST_PACKAGES["7d"].amount / BOOST_PACKAGES["7d"].duration;
   document.querySelectorAll("[data-boost-perday]").forEach((el) => {
     const pk = BOOST_PACKAGES[el.getAttribute("data-boost-perday")];
     const perDay = pk.amount / pk.duration;
     const saving = Math.round((1 - perDay / base) * 100);
     el.textContent = "≈ " + nbO(Math.round(perDay)) + " / jour" + (saving >= 5 ? " (-" + saving + "%)" : "");
   });
   const input = document.getElementById("fbpack-budget");
   if (input) input.min = String(FB_PACK.min);
 }
 if (typeof window.btPricing === "function") window.btPricing().then(_applyPromoPricing);
 else document.addEventListener("DOMContentLoaded", () => { if (window.btPricing) window.btPricing().then(_applyPromoPricing); });

 let _selectedBoostPkg = null;
 let _myBoosts = [];
 let _myFbPacks = [];
 
 // Bascule entre les 4 vues : menu / boost / fbpack / promo
 function showPromoView(view) {
   const menu = document.getElementById("promo-menu");
   const viewBoost = document.getElementById("promo-view-boost");
   const viewFbPack = document.getElementById("promo-view-fbpack");
   const viewPromo = document.getElementById("promo-view-promo");

   // Cartes "Mes campagnes en cours" et "Historique" : on les masque dans les sous-vues
   const activeBlock = document.getElementById("promo-active-list")?.closest(".bg-white");
   const historyBlock = document.getElementById("promo-history-list")?.closest(".bg-white");

   const allViews = [viewBoost, viewFbPack, viewPromo];

   if (view === "menu") {
     menu.classList.remove("hidden");
     allViews.forEach(v => v && v.classList.add("hidden"));
     if (activeBlock) activeBlock.classList.remove("hidden");
     if (historyBlock) historyBlock.classList.remove("hidden");
   } else if (view === "boost") {
     menu.classList.add("hidden");
     allViews.forEach(v => v && v.classList.add("hidden"));
     if (viewBoost) viewBoost.classList.remove("hidden");
     if (activeBlock) activeBlock.classList.add("hidden");
     if (historyBlock) historyBlock.classList.add("hidden");
     populateEventSelects();
     prefilOrangeMoneyFields();
   } else if (view === "fbpack") {
     menu.classList.add("hidden");
     allViews.forEach(v => v && v.classList.add("hidden"));
     if (viewFbPack) viewFbPack.classList.remove("hidden");
     if (activeBlock) activeBlock.classList.add("hidden");
     if (historyBlock) historyBlock.classList.add("hidden");
     populateEventSelects();
     prefilOrangeMoneyFields();
   } else if (view === "promo") {
     menu.classList.add("hidden");
     allViews.forEach(v => v && v.classList.add("hidden"));
     if (viewPromo) viewPromo.classList.remove("hidden");
     if (activeBlock) activeBlock.classList.add("hidden");
     if (historyBlock) historyBlock.classList.add("hidden");
     loadPromoCodes();
   }
 }

 // Remplit les <select> de sélection d'event dans les 2 sous-vues
 function populateEventSelects() {
   const events = window.lastOrganizerStats?.events || [];
   const now = new Date();
   // Lot M3 : mêmes règles que le serveur (public, en ligne, à venir, ni exemple ni annulation)
   const futureEvents = events.filter(e => e.visibility !== "private" && e.is_active !== false && !e.is_demo
     && (!e.cancellation_status || e.cancellation_status === "rejete")
     && (!e.event_date || new Date(e.event_date) >= now));

   const optionsHtml = futureEvents.length === 0
     ? '<option value="">Aucun événement à venir</option>'
     : '<option value="">Sélectionnez un événement...</option>' +
       futureEvents.map(e => `<option value="${e.id}">${_btEscapeHtml(e.title)}</option>`).join("");

   const boostSel = document.getElementById("boost-event-select");
   const fbpackSel = document.getElementById("fbpack-event-select");
   if (boostSel) boostSel.innerHTML = optionsHtml;
   if (fbpackSel) fbpackSel.innerHTML = optionsHtml;
   majForfaitsBoost();
 }

 // Lot M3 : un forfait plus long que le temps restant avant l'événement est grisé (le serveur le
 // refuse) ; le plus court reste toujours possible.
 function majForfaitsBoost() {
   const sel = document.getElementById("boost-event-select");
   const ev = (window.lastOrganizerStats?.events || []).find((e) => String(e.id) === String(sel && sel.value));
   const restants = ev && ev.event_date ? Math.max(1, Math.ceil((new Date(ev.event_date) - Date.now()) / 86400000)) : Infinity;
   const plusCourt = Math.min.apply(null, Object.values(BOOST_PACKAGES).map((p) => p.duration));
   const note = document.getElementById("boost-pkg-note");
   let grises = 0;
   document.querySelectorAll(".boost-pkg-card").forEach((card) => {
     const pk = BOOST_PACKAGES[card.dataset.pkg];
     const off = !!pk && pk.duration > Math.max(plusCourt, restants);
     card.disabled = off;
     card.classList.toggle("opacity-40", off);
     card.classList.toggle("cursor-not-allowed", off);
     if (off) grises++;
     if (off && _selectedBoostPkg === card.dataset.pkg) {
       _selectedBoostPkg = null;
       card.classList.add("border-gray-200"); card.classList.remove("border-primary", "bg-primary/5");
       const recap = document.getElementById("boost-recap"); if (recap) recap.classList.add("hidden");
       const btn = document.getElementById("btn-initiate-boost"); if (btn) btn.disabled = true;
     }
   });
   if (note) {
     note.textContent = grises ? `L'événement a lieu dans ${restants} jour${restants > 1 ? "s" : ""} : les forfaits plus longs ne sont pas proposés.` : "";
     note.classList.toggle("hidden", !grises);
   }
 }

 function prefilOrangeMoneyFields() {
   const om = user.orange_money || "";
   const boostPhone = document.getElementById("boost-phone");
   const fbpackPhone = document.getElementById("fbpack-phone");
   if (boostPhone && !boostPhone.value) boostPhone.value = om;
   if (fbpackPhone && !fbpackPhone.value) fbpackPhone.value = om;
 }

 // ─── BOOST ────────────────────────────────────────────

 function selectBoostPackage(code) {
   const carte = document.querySelector(`.boost-pkg-card[data-pkg="${code}"]`);
   if (carte && carte.disabled) return;
   _selectedBoostPkg = code;
   document.querySelectorAll(".boost-pkg-card").forEach(card => {
     if (card.dataset.pkg === code) {
       card.classList.remove("border-gray-200");
       card.classList.add("border-primary", "bg-primary/5");
     } else {
       card.classList.add("border-gray-200");
       card.classList.remove("border-primary", "bg-primary/5");
     }
   });

   const pkg = BOOST_PACKAGES[code];
   const recap = document.getElementById("boost-recap");
   const recapText = document.getElementById("boost-recap-text");
   if (recap && recapText) {
     recap.classList.remove("hidden");
     recapText.textContent = `${pkg.label} de boost — ${nbO(pkg.amount)} FCFA`;
   }

   document.getElementById("btn-initiate-boost").disabled = false;
 }

 async function submitBoost() {
   const eventId = parseInt(document.getElementById("boost-event-select").value);

   if (!eventId) {
     btToast("Sélectionnez un événement", "error");
     return;
   }
   if (!_selectedBoostPkg) {
     btToast("Choisissez une durée de boost", "error");
     return;
   }

   const btn = document.getElementById("btn-initiate-boost");
   const origText = btn.innerHTML;
   btn.disabled = true;
   btn.innerHTML = '<span class="material-symbols-outlined animate-spin">autorenew</span> Initialisation...';

   try {
     const res = await btApi.post("/organizer/boost/initiate", {
       event_id: eventId,
       package_code: _selectedBoostPkg,
     });

     if (res.payment_url) {
       btToast("Redirection vers Orange Money...", "success");
       setTimeout(() => { window.location.href = res.payment_url; }, 800);
     } else {
       btToast("Erreur : pas d'URL de paiement reçue", "error");
       btn.innerHTML = origText;
       btn.disabled = false;
     }
   } catch (err) {
     btToast(err.message || "Erreur lors de l'initialisation du boost", "error");
     btn.innerHTML = origText;
     btn.disabled = false;
   }
 }

 // ─── PACK FB ──────────────────────────────────────────

 function updateFbPackRecap() {
   const budget = parseInt(document.getElementById("fbpack-budget").value) || 0;
   const recap = document.getElementById("fbpack-recap");
   if (budget < FB_PACK.min) {
     recap.classList.add("hidden");
     return;
   }
   const margin = Math.round(budget * FB_PACK.marginPct / 100);
   const total = budget + margin;
   document.getElementById("fbpack-budget-display").textContent = nbO(budget) + " FCFA";
   document.getElementById("fbpack-margin-display").textContent = nbO(margin) + " FCFA";
   document.getElementById("fbpack-total-display").textContent = nbO(total) + " FCFA";
   recap.classList.remove("hidden");
 }

 async function submitFbPack() {
   const eventId = parseInt(document.getElementById("fbpack-event-select").value);
   const budget = parseInt(document.getElementById("fbpack-budget").value);
   const age_range = document.getElementById("fbpack-age").value || null;
   const zone = document.getElementById("fbpack-zone").value.trim() || null;
   const notes = document.getElementById("fbpack-notes").value.trim() || null;

   if (!eventId) {
     btToast("Sélectionnez un événement", "error");
     return;
   }
   if (!budget || budget < FB_PACK.min) {
     btToast("Le budget minimum est de " + nbO(FB_PACK.min) + " FCFA", "error");
     return;
   }
   const btn = document.getElementById("btn-initiate-fbpack");
   const origText = btn.innerHTML;
   btn.disabled = true;
   btn.innerHTML = '<span class="material-symbols-outlined animate-spin">autorenew</span> Initialisation...';

   try {
     const payload = {
       event_id: eventId,
       budget_fb_fcfa: budget,
     };
     if (age_range) payload.age_range = age_range;
     if (zone) payload.zone = zone;
     if (notes) payload.notes = notes;

     const res = await btApi.post("/organizer/fb-package/request", payload);

     if (res.payment_url) {
       btToast("Redirection vers Orange Money...", "success");
       setTimeout(() => { window.location.href = res.payment_url; }, 800);
     } else {
       btToast("Erreur : pas d'URL de paiement reçue", "error");
       btn.innerHTML = origText;
       btn.disabled = false;
     }
   } catch (err) {
     btToast(err.message || "Erreur lors de l'initialisation du Pack FB", "error");
     btn.innerHTML = origText;
     btn.disabled = false;
   }
 }

 // ─── Liste campagnes actives + historique ──────────────

 async function loadMyPromotions() {
   const activeList = document.getElementById("promo-active-list");
   const historyList = document.getElementById("promo-history-list");
   if (!activeList || !historyList) return;

   activeList.innerHTML = '<p class="text-center text-gray-400 py-6 text-sm">Chargement...</p>';

   try {
     const [boosts, fbpacks] = await Promise.all([
       btApi.get("/organizer/boost/my").catch(() => []),
       btApi.get("/organizer/fb-package/my").catch(() => []),
     ]);
     _myBoosts = boosts || [];
     _myFbPacks = fbpacks || [];

     const isActive = (s) => s === "actif" || s === "en_attente_om" || s === "paye_attente_cm";
     const activeBoosts = _myBoosts.filter(b => isActive(b.status));
     const activePacks = _myFbPacks.filter(p => isActive(p.status));
     const historyBoosts = _myBoosts.filter(b => !isActive(b.status));
     const historyPacks = _myFbPacks.filter(p => !isActive(p.status));

     // ── Actives ──
     if (activeBoosts.length === 0 && activePacks.length === 0) {
       activeList.innerHTML = `
         <div class="text-center py-8 text-gray-400">
           <span class="material-symbols-outlined text-4xl">campaign</span>
           <p class="font-bold text-gray-500 mt-2">Aucune campagne active</p>
           <p class="text-sm mt-1">Boostez un événement pour le voir apparaître ici.</p>
         </div>`;
     } else {
       activeList.innerHTML =
         activeBoosts.map(renderBoostCard).join("") +
         activePacks.map(renderFbPackCard).join("");
     }

     // ── Historique ──
     if (historyBoosts.length === 0 && historyPacks.length === 0) {
       historyList.innerHTML = '<p class="text-center text-gray-400 py-6 text-sm">Aucun historique pour le moment.</p>';
     } else {
       historyList.innerHTML =
         historyBoosts.map(renderBoostCard).join("") +
         historyPacks.map(renderFbPackCard).join("");
     }
   } catch (err) {
     console.error("Erreur loadMyPromotions:", err);
     activeList.innerHTML = '<p class="text-center text-red-400 py-6 text-sm">Erreur de chargement</p>';
   }
 }

 function renderBoostCard(b) {
   const programme = b.status === "actif" && b.starts_at && new Date(b.starts_at) > new Date();
   const statusInfo = boostStatusBadge(programme ? "programme" : b.status);
   const dateInfo = programme
     ? `Commence le ${new Date(b.starts_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "2-digit", month: "short" })}`
     : b.ends_at
     ? `Jusqu'au ${new Date(b.ends_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "2-digit", month: "short", year: "numeric" })}`
     : `Créé le ${new Date(b.created_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "2-digit", month: "short" })}`;

   return `
     <div class="border border-gray-200 bg-orange-50/30 rounded-2xl p-4 flex items-center justify-between flex-wrap gap-3">
       <div class="flex items-center gap-3 min-w-0 flex-1">
         <div class="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center shrink-0">
           <span class="material-symbols-outlined text-orange-600">local_fire_department</span>
         </div>
         <div class="min-w-0">
           <p class="font-bold text-gray-900 text-sm truncate">🔥 Boost ${b.duration_days} jours — ${_btEscapeHtml(b.event_title)}</p>
           <p class="text-xs text-gray-500 mt-0.5">${dateInfo} · ${nbO(b.amount_fcfa)} FCFA</p>
         </div>
       </div>
       ${statusInfo}
     </div>`;
 }

 function renderFbPackCard(p) {
   const statusInfo = fbpackStatusBadge(p.status);
   return `
     <div class="border border-gray-200 bg-blue-50/30 rounded-2xl p-4 flex items-center justify-between flex-wrap gap-3">
       <div class="flex items-center gap-3 min-w-0 flex-1">
         <div class="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center shrink-0">
           <span class="material-symbols-outlined text-blue-600">campaign</span>
         </div>
         <div class="min-w-0">
           <p class="font-bold text-gray-900 text-sm truncate">📘 Pack FB — ${_btEscapeHtml(p.event_title)}</p>
           <p class="text-xs text-gray-500 mt-0.5">Budget ${nbO(p.budget_fb_fcfa)} FCFA · Total payé ${nbO(p.total_paid_fcfa)} FCFA</p>
           ${p.cm_notes && (p.status === "annule" || p.status === "actif" || p.status === "termine") ? `<p class="text-xs text-gray-600 mt-1">Note GoEvent : ${_btEscapeHtml(p.cm_notes)}</p>` : ""}
         </div>
       </div>
       ${statusInfo}
     </div>`;
 }

 function boostStatusBadge(status) {
   const map = {
     "actif":              ["bg-green-100 text-green-700",   "Actif",            "check_circle"],
     "programme":          ["bg-blue-100 text-blue-700",     "Programmé",        "schedule"],
     "en_attente_om":      ["bg-orange-100 text-orange-700", "En attente paiement", "hourglass_empty"],
     "expire":             ["bg-gray-100 text-gray-600",     "Terminé",          "history"],
     "expire_sans_preuve": ["bg-gray-100 text-gray-500",     "Paiement non finalisé", "block"],
     "annule":             ["bg-red-100 text-red-700",       "Annulé",           "cancel"],
     "echec_paiement":     ["bg-red-100 text-red-700",       "Paiement échoué",  "error"],
     "expire_abandonne":   ["bg-gray-100 text-gray-500",     "Abandonné",        "block"],
   };
   const [cls, label, icon] = map[status] || ["bg-gray-100 text-gray-600", status, "info"];
   return `<span class="inline-flex items-center gap-1 ${cls} px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap"><span class="material-symbols-outlined text-[14px]">${icon}</span>${_btEscapeHtml(label)}</span>`;
 }
 // ════════════════════════════════════════════════════════
 // CHANTIER 19.A : CODES PROMO (CRUD + partage)
 // ════════════════════════════════════════════════════════

 let _myPromoCodes = [];

 async function loadPromoCodes() {
   const listEl = document.getElementById("promo-codes-list");
   if (!listEl) return;
   listEl.innerHTML = '<p class="text-center text-gray-400 py-6 text-sm">Chargement...</p>';

   try {
     _myPromoCodes = await btApi.get("/organizer/promo-codes");
     renderPromoCodes();
   } catch (err) {
     listEl.innerHTML = '<p class="text-center text-red-400 py-6 text-sm">Erreur de chargement</p>';
     console.error("loadPromoCodes:", err);
   }
 }

 function renderPromoCodes() {
   const listEl = document.getElementById("promo-codes-list");
   if (!listEl) return;

   if (!_myPromoCodes || _myPromoCodes.length === 0) {
     listEl.innerHTML = `
       <div class="text-center py-12 text-gray-400">
         <span class="material-symbols-outlined text-5xl mb-2">sell</span>
         <p class="font-bold text-gray-500">Aucun code promo créé</p>
         <p class="text-sm mt-1">Cliquez sur "Nouveau code" pour démarrer.</p>
       </div>`;
     return;
   }

   listEl.innerHTML = _myPromoCodes.map(renderPromoRow).join("");
 }

 function renderPromoRow(p) {
   const valueLabel = p.discount_type === "percent"
     ? `-${p.discount_value}%`
     : `-${nbO(parseInt(p.discount_value))} FCFA`;

   const usageLabel = p.max_uses_global
     ? `${p.used_count}/${p.max_uses_global}`
     : `${p.used_count}`;

   const maintenant = Date.now();
   const [etatCls, etatLabel] = !p.is_active ? ["bg-gray-100 text-gray-500", "Désactivé"]
     : p.ends_at && new Date(p.ends_at).getTime() < maintenant ? ["bg-gray-100 text-gray-500", "Expiré"]
     : p.max_uses_global && p.used_count >= p.max_uses_global ? ["bg-gray-100 text-gray-500", "Épuisé"]
     : p.starts_at && new Date(p.starts_at).getTime() > maintenant ? ["bg-blue-100 text-blue-700", "Programmé"]
     : ["bg-green-100 text-green-700", "Actif"];
   const statusBadge = `<span class="${etatCls} px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap">${etatLabel}</span>`;
   const periode = [p.starts_at ? "du " + new Date(p.starts_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "numeric", month: "short" }) : "",
                    p.ends_at ? "jusqu'au " + new Date(p.ends_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "numeric", month: "short" }) : ""].filter(Boolean).join(" ");

   const scopeLabel = p.event_id
     ? (p.tier_name
         ? `${p.event_title || "Événement"} · ${p.tier_name}`
         : (p.event_title || "Événement"))
     : "Tous événements";

   return `
     <div class="border border-gray-200 bg-white rounded-2xl p-4 flex flex-col gap-3 hover:border-purple-300 transition-colors">
       <div class="flex items-start justify-between gap-3 flex-wrap">
         <div class="flex items-center gap-3 min-w-0 flex-1">
           <div class="w-10 h-10 bg-purple-100 rounded-xl flex items-center justify-center shrink-0">
             <span class="material-symbols-outlined text-purple-600">sell</span>
           </div>
           <div class="min-w-0 flex-1">
             <div class="flex items-center gap-2 flex-wrap">
               <span class="font-black text-base text-gray-900 font-mono tracking-wide">${_btEscapeHtml(p.code)}</span>
               ${statusBadge}
             </div>
             <p class="text-xs text-gray-500 mt-0.5 truncate">${_btEscapeHtml(scopeLabel)}${periode ? " · " + _btEscapeHtml(periode) : ""}</p>
           </div>
         </div>
         <div class="text-right shrink-0">
           <div class="text-lg font-black text-purple-600">${valueLabel}</div>
           <div class="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Usages : ${usageLabel}</div>
         </div>
       </div>
       <div class="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
         ${p.share_link ? `
         <button data-on-click="copyPromoLinkById(${Number(p.id) || 0})" class="flex items-center gap-1 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded-lg text-xs font-bold transition-colors">
           <span class="material-symbols-outlined text-[14px]">link</span>
           Copier le lien
         </button>` : ''}
         <button data-on-click="viewPromoStats(${Number(p.id) || 0})" class="flex items-center gap-1 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-bold transition-colors">
           <span class="material-symbols-outlined text-[14px]">analytics</span>
           Stats
         </button>
         <button data-on-click="togglePromoActive(${Number(p.id) || 0}, ${!p.is_active})" class="flex items-center gap-1 px-3 py-1.5 ${p.is_active ? 'bg-orange-50 hover:bg-orange-100 text-orange-700' : 'bg-green-50 hover:bg-green-100 text-green-700'} rounded-lg text-xs font-bold transition-colors">
           <span class="material-symbols-outlined text-[14px]">${p.is_active ? 'toggle_off' : 'toggle_on'}</span>
           ${p.is_active ? 'Désactiver' : 'Réactiver'}
         </button>
       </div>
     </div>`;
 }

 function copyPromoLink(link, code) {
   navigator.clipboard.writeText(link).then(() => {
     btToast(`Lien du code ${code} copié !`, "success");
   }).catch(() => {
     btToast("Impossible de copier", "error");
   });
 }

 async function togglePromoActive(promoId, newState) {
   try {
     await btApi.patch(`/organizer/promo-codes/${promoId}`, { is_active: newState });
     btToast(newState ? "Code réactivé" : "Code désactivé", "success");
     loadPromoCodes();
   } catch (err) {
     btToast(err.message || "Erreur", "error");
   }
 }

 async function viewPromoStats(promoId) {
   try {
     const p = await btApi.get(`/organizer/promo-codes/${promoId}`);
     const totalDiscount = nbO(parseInt(p.total_discount_fcfa || 0));
     const valueLabel = p.discount_type === "percent"
       ? `-${p.discount_value}%`
       : `-${nbO(parseInt(p.discount_value))} FCFA`;

     btModal(`
       <h3>📊 Stats du code <span class="font-mono text-purple-600">${_btEscapeHtml(p.code)}</span></h3>
       <div class="space-y-4 mt-4">
         <div class="grid grid-cols-2 gap-3">
           <div class="bg-purple-50 border border-purple-200 rounded-xl p-3">
             <div class="text-[10px] font-bold text-purple-700 uppercase tracking-widest">Réduction</div>
             <div class="text-xl font-black text-purple-700 mt-1">${valueLabel}</div>
           </div>
           <div class="bg-green-50 border border-green-200 rounded-xl p-3">
             <div class="text-[10px] font-bold text-green-700 uppercase tracking-widest">Conversions</div>
             <div class="text-xl font-black text-green-700 mt-1">${p.confirmed_count || 0}</div>
           </div>
           <div class="bg-orange-50 border border-orange-200 rounded-xl p-3">
             <div class="text-[10px] font-bold text-orange-700 uppercase tracking-widest">Réservations en cours</div>
             <div class="text-xl font-black text-orange-700 mt-1">${(p.used_count || 0) - (p.confirmed_count || 0)}</div>
           </div>
           <div class="bg-gray-50 border border-gray-200 rounded-xl p-3">
             <div class="text-[10px] font-bold text-gray-700 uppercase tracking-widest">Total réduit</div>
             <div class="text-xl font-black text-gray-900 mt-1">${totalDiscount} F</div>
           </div>
         </div>
         <div class="bg-gray-50 rounded-xl p-3">
           <div class="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1">Quota</div>
           <p class="text-sm text-gray-700">
             Global : ${p.used_count}${p.max_uses_global ? '/' + p.max_uses_global : ' (illimité)'} ·
             Par fan : ${p.max_uses_per_user}
           </p>
         </div>
         ${p.share_link ? `
         <div class="bg-purple-50 rounded-xl p-3">
           <div class="text-[10px] font-bold text-purple-700 uppercase tracking-widest mb-1">Lien partageable</div>
           <p class="text-xs text-gray-600 font-mono break-all">${p.share_link}</p>
         </div>` : ''}
         <button data-on-click="closeClosest(this, '.bt-overlay')" class="bt-btn-outline">Fermer</button>
       </div>
     `);
   } catch (err) {
     btToast(err.message || "Erreur", "error");
   }
 }

 function openPromoCreateModal() {
   const events = window.lastOrganizerStats?.events || [];
   const now = new Date();
   const futureEvents = events.filter(e => !e.event_date || new Date(e.event_date) >= now);

   const eventOptions = futureEvents.length === 0
     ? '<option value="">Aucun événement à venir</option>'
     : '<option value="">— Sélectionner un événement —</option>' +
       futureEvents.map(e => `<option value="${e.id}" data-tiers='${JSON.stringify(e.ticket_tiers || []).replace(/'/g, "&#39;")}'>${_btEscapeHtml(e.title)}</option>`).join("");

   btModal(`
     <h3>🎟️ Nouveau code promo</h3>
     <div class="space-y-4 mt-2">
       <div class="bt-field">
         <label class="bt-label">Code <span class="text-red-500">*</span></label>
         <div class="flex gap-2">
           <input type="text" id="pc-code" class="bt-input" placeholder="EX: ETE2026" maxlength="20" style="text-transform: uppercase;">
           <button type="button" data-on-click="generatePromoCode()" class="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold whitespace-nowrap">
             Générer
           </button>
         </div>
         <p class="text-[11px] text-gray-400 mt-1">Lettres, chiffres, tirets et underscores. 3-20 caractères.</p>
       </div>

       <div class="bt-g2">
         <div class="bt-field">
           <label class="bt-label">Type <span class="text-red-500">*</span></label>
           <select id="pc-type" class="bt-input" data-on-change="updatePromoValueHint()">
             <option value="percent">Pourcentage (%)</option>
             <option value="fixed">Montant fixe (FCFA)</option>
           </select>
         </div>
         <div class="bt-field">
           <label class="bt-label">Valeur <span class="text-red-500">*</span></label>
           <input type="number" id="pc-value" class="bt-input" placeholder="20" min="1" step="1">
           <p id="pc-value-hint" class="text-[11px] text-gray-400 mt-1">Max 100 pour les %.</p>
         </div>
       </div>

       <div class="bt-field">
         <label class="bt-label">Événement (optionnel)</label>
         <select id="pc-event" class="bt-input" data-on-change="updateTierSelect()">
           ${eventOptions}
         </select>
         <p class="text-[11px] text-gray-400 mt-1">Laissez vide pour appliquer le code à tous vos événements.</p>
       </div>

       <div class="bt-field" id="pc-tier-wrap" style="display:none;">
         <label class="bt-label">Catégorie de billet (optionnel)</label>
         <select id="pc-tier" class="bt-input">
           <option value="">Toutes les catégories</option>
         </select>
       </div>

       <div class="bt-g2">
         <div class="bt-field">
           <label class="bt-label">Limite globale</label>
           <input type="number" id="pc-max-global" class="bt-input" placeholder="∞ illimité" min="1">
         </div>
         <div class="bt-field">
           <label class="bt-label">Max par fan</label>
           <input type="number" id="pc-max-user" class="bt-input" value="1" min="1" max="100">
         </div>
       </div>

       <div class="bt-g2">
         <div class="bt-field">
           <label class="bt-label">Début (optionnel)</label>
           <input type="datetime-local" id="pc-starts" class="bt-input">
         </div>
         <div class="bt-field">
           <label class="bt-label">Fin (optionnel)</label>
           <input type="datetime-local" id="pc-ends" class="bt-input">
         </div>
       </div>

       <button class="bt-btn-primary" id="pc-submit" data-on-click="submitPromoCreate()">
         Créer le code
       </button>
     </div>
   `);

   // Uppercase automatique sur le champ code
   const codeInput = document.getElementById("pc-code");
   if (codeInput) {
     codeInput.addEventListener("input", function() {
       this.value = this.value.toUpperCase();
     });
   }
 }

 function updatePromoValueHint() {
   const type = document.getElementById("pc-type").value;
   const hint = document.getElementById("pc-value-hint");
   const input = document.getElementById("pc-value");
   if (type === "percent") {
     hint.textContent = "Max 100 pour les %.";
     input.max = 100;
   } else {
     hint.textContent = "Montant en FCFA.";
     input.removeAttribute("max");
   }
 }

 function updateTierSelect() {
   const sel = document.getElementById("pc-event");
   const wrap = document.getElementById("pc-tier-wrap");
   const tierSel = document.getElementById("pc-tier");
   if (!sel.value) {
     wrap.style.display = "none";
     return;
   }
   const opt = sel.options[sel.selectedIndex];
   let tiers = [];
   try {
     tiers = JSON.parse((opt.getAttribute("data-tiers") || "[]").replace(/&#39;/g, "'"));
   } catch (e) { tiers = []; }
   if (!Array.isArray(tiers) || tiers.length <= 1) {
     wrap.style.display = "none";
     return;
   }
   tierSel.innerHTML = '<option value="">Toutes les catégories</option>' +
     tiers.map(t => `<option value="${_btEscapeHtml(t.name)}">${_btEscapeHtml(t.name)}</option>`).join("");
   wrap.style.display = "block";
 }

 async function generatePromoCode() {
   try {
     const res = await btApi.post("/organizer/promo-codes/generate-code", {});
     document.getElementById("pc-code").value = res.code;
   } catch (err) {
     btToast(err.message || "Erreur génération", "error");
   }
 }

 async function submitPromoCreate() {
   const code = document.getElementById("pc-code").value.trim();
   const type = document.getElementById("pc-type").value;
   const value = parseFloat(document.getElementById("pc-value").value);
   const eventId = document.getElementById("pc-event").value;
   const tierEl = document.getElementById("pc-tier");
   const tierName = tierEl ? tierEl.value : "";
   const maxGlobal = document.getElementById("pc-max-global").value;
   const maxUser = parseInt(document.getElementById("pc-max-user").value) || 1;
   const startsAt = document.getElementById("pc-starts").value;
   const endsAt = document.getElementById("pc-ends").value;

   if (!code || code.length < 3) {
     btToast("Code trop court (3 caractères min)", "error");
     return;
   }
   if (!value || value <= 0) {
     btToast("Valeur de réduction requise", "error");
     return;
   }
   if (type === "percent" && value > 100) {
     btToast("Pourcentage max : 100", "error");
     return;
   }

   const payload = {
     code: code,
     discount_type: type,
     discount_value: value,
     max_uses_per_user: maxUser,
   };
   if (eventId) payload.event_id = parseInt(eventId);
   if (tierName) payload.tier_name = tierName;
   if (maxGlobal) payload.max_uses_global = parseInt(maxGlobal);
   if (startsAt) payload.starts_at = new Date(startsAt).toISOString();
   if (endsAt) payload.ends_at = new Date(endsAt).toISOString();

   const btn = document.getElementById("pc-submit");
   const orig = btn.innerHTML;
   btn.disabled = true;
   btn.innerHTML = "Création...";

   try {
     await btApi.post("/organizer/promo-codes", payload);
     btToast("Code promo créé !", "success");
     const overlay = document.querySelector(".bt-overlay:last-child");
     if (overlay) overlay.remove();
     loadPromoCodes();
   } catch (err) {
     btToast(err.message || "Erreur création", "error");
     btn.disabled = false;
     btn.innerHTML = orig;
   }
 }

 function fbpackStatusBadge(status) {
   const map = {
     "en_attente_om":      ["bg-orange-100 text-orange-700", "En attente paiement", "hourglass_empty"],
     "paye_attente_cm":    ["bg-yellow-100 text-yellow-700", "En attente CM",    "schedule"],
     "actif":              ["bg-green-100 text-green-700",   "Campagne active",  "check_circle"],
     "termine":            ["bg-gray-100 text-gray-600",     "Terminé",          "history"],
     "annule":             ["bg-red-100 text-red-700",       "Annulé",           "cancel"],
     "echec_paiement":     ["bg-red-100 text-red-700",       "Paiement échoué",  "error"],
     "expire_abandonne":   ["bg-gray-100 text-gray-500",     "Abandonné",        "block"],
     "expire_sans_preuve": ["bg-gray-100 text-gray-500",     "Paiement non finalisé", "block"],
   };
   const [cls, label, icon] = map[status] || ["bg-gray-100 text-gray-600", status, "info"];
   return `<span class="inline-flex items-center gap-1 ${cls} px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap"><span class="material-symbols-outlined text-[14px]">${icon}</span>${_btEscapeHtml(label)}</span>`;
 }

 // ════════════════════════════════════════════════════════
 // CHANTIER 19.B : AUDIENCE (listing + segments + export)
 // ════════════════════════════════════════════════════════

 const AUD_PAGE_SIZE = 50;
 const AUD_MAX_TOTAL = 2000;

 let _audState = {
   offset: 0,
   loading: false,
   hasMore: true,
   totalLoaded: 0,
   vue: "contacts",          // « contacts » : une ligne par acheteur ; « billets » : une ligne par billet
   filters: {
     event_id: null,
     status: null,
     segment: null,
     q: null,
     include_abandoned: false,
   },
   observer: null,
   debounceTimer: null,
 };

 function initAudienceSection() {
   // Reset état au moment où l'orga entre dans l'onglet
   _audState.offset = 0;
   _audState.loading = false;
   _audState.hasMore = true;
   _audState.totalLoaded = 0;
   _audState.filters = {
     event_id: null,
     status: null,
     segment: null,
     q: null,
     include_abandoned: false,
   };
   if (_audState.observer) {
     _audState.observer.disconnect();
     _audState.observer = null;
   }

   // Reset UI filtres
   const evSel = document.getElementById("aud-filter-event");
   const stSel = document.getElementById("aud-filter-status");
   const qInp = document.getElementById("aud-filter-q");
   const abChk = document.getElementById("aud-filter-abandoned");
   if (evSel) evSel.value = "";
   if (stSel) stSel.value = "";
   if (qInp) qInp.value = "";
   if (abChk) abChk.checked = false;

   clearSegmentFilter();
   populateAudienceEventSelect();
   loadAudienceStats();
   loadAudienceList(true);
   setupInfiniteScroll();
 }

 function populateAudienceEventSelect() {
   const sel = document.getElementById("aud-filter-event");
   if (!sel) return;

   const events = window.lastOrganizerStats?.events || [];
   const optionsHtml = events.length === 0
     ? '<option value="">Aucun événement</option>'
     : '<option value="">Tous mes events</option>' +
       events.map(e => `<option value="${Number(e.id) || 0}">${_btEscapeHtml(e.title)}</option>`).join("");
   sel.innerHTML = optionsHtml;
 }

 async function loadAudienceStats() {
   try {
     const stats = await btApi.get("/organizer/audience/stats");

     document.getElementById("aud-total-contacts").textContent = nbO(stats.total_contacts);
     document.getElementById("aud-total-ca").textContent = nbO(parseInt(stats.total_ca_fcfa)) + " F";
     document.getElementById("aud-nb-events").textContent = stats.nb_events;
     document.getElementById("aud-unique-buyers").textContent = nbO((stats.segments?.total_unique_buyers || 0));

     document.getElementById("aud-seg-recurrent").textContent = stats.segments?.recurrent || 0;
     document.getElementById("aud-seg-premium").textContent = stats.segments?.premium || 0;
     document.getElementById("aud-seg-dormant").textContent = stats.segments?.dormant || 0;
   } catch (err) {
     console.error("loadAudienceStats:", err);
     ["aud-total-contacts","aud-total-ca","aud-nb-events","aud-unique-buyers","aud-seg-recurrent","aud-seg-premium","aud-seg-dormant"].forEach(id => {
       const el = document.getElementById(id);
       if (el) el.textContent = "—";
     });
   }
 }

 function readAudienceFilters() {
   const evSel = document.getElementById("aud-filter-event");
   const stSel = document.getElementById("aud-filter-status");
   const qInp = document.getElementById("aud-filter-q");
   const abChk = document.getElementById("aud-filter-abandoned");

   _audState.filters.event_id = evSel?.value ? parseInt(evSel.value) : null;
   _audState.filters.status = stSel?.value || null;
   _audState.filters.q = (qInp?.value || "").trim() || null;
   _audState.filters.include_abandoned = !!abChk?.checked;
 }

 function buildAudienceQueryString() {
   const f = _audState.filters;
   const params = new URLSearchParams();
   if (f.event_id) params.append("event_id", f.event_id);
   if (f.status) params.append("status", f.status);
   if (f.segment) params.append("segment", f.segment);
   if (f.q) params.append("q", f.q);
   if (f.include_abandoned) params.append("include_abandoned", "true");
   return params.toString();
 }

 async function loadAudienceList(reset) {
   if (_audState.loading) return;
   if (reset) {
     _audState.offset = 0;
     _audState.totalLoaded = 0;
     _audState.hasMore = true;
     readAudienceFilters();
   }
   if (!_audState.hasMore) return;
   if (_audState.totalLoaded >= AUD_MAX_TOTAL) {
     showAudienceCap();
     return;
   }

   _audState.loading = true;
   const sentinel = document.getElementById("audience-sentinel");
   const listEl = document.getElementById("audience-list");

   if (reset && listEl) {
     listEl.innerHTML = '<div class="text-center py-12 text-gray-400"><span class="material-symbols-outlined text-5xl mb-2">hourglass_empty</span><p class="font-bold">Chargement...</p></div>';
   } else if (sentinel) {
     sentinel.classList.remove("hidden");
     sentinel.textContent = "Chargement...";
   }

   try {
     const qs = buildAudienceQueryString();
     const vueContacts = _audState.vue === "contacts";
     const url = `/organizer/audience${vueContacts ? "/contacts" : ""}?${qs}&offset=${_audState.offset}&limit=${AUD_PAGE_SIZE}`;
     const res = await btApi.get(url);

     if (reset) {
       listEl.innerHTML = "";
     }

     if (res.contacts.length === 0 && reset) {
       listEl.innerHTML = `
         <div class="text-center py-12 text-gray-400">
           <span class="material-symbols-outlined text-5xl mb-2">person_off</span>
           <p class="font-bold text-gray-500">Aucun contact trouvé</p>
           <p class="text-sm mt-1">Ajustez vos filtres ou attendez les premières ventes.</p>
         </div>`;
     } else {
       const html = res.contacts.map(vueContacts ? renderAudiencePersonne : renderAudienceRow).join("");
       listEl.insertAdjacentHTML("beforeend", html);
     }

     _audState.offset += res.contacts.length;
     _audState.totalLoaded += res.contacts.length;
     _audState.hasMore = res.has_more && _audState.totalLoaded < AUD_MAX_TOTAL;

     // Compteur
     const counter = document.getElementById("aud-list-counter");
     if (counter) {
       counter.textContent = `${nbO(_audState.totalLoaded)} / ${nbO(res.total)} ${vueContacts ? "contacts" : "billets"}`;
     }

     if (sentinel) {
       if (_audState.hasMore) {
         sentinel.classList.remove("hidden");
         sentinel.textContent = "Scrollez pour charger plus...";
       } else if (_audState.totalLoaded >= AUD_MAX_TOTAL && res.total > AUD_MAX_TOTAL) {
         sentinel.classList.remove("hidden");
         sentinel.innerHTML = `<div class="text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3 inline-block"><strong>Limite affichage atteinte (${nbO(AUD_MAX_TOTAL)}).</strong> Affinez vos filtres ou exportez en CSV pour la liste complète.</div>`;
       } else {
         sentinel.classList.add("hidden");
       }
     }
   } catch (err) {
     console.error("loadAudienceList:", err);
     if (listEl) {
       listEl.innerHTML = `<p class="text-center text-red-400 py-6 text-sm">Erreur de chargement : ${_btEscapeHtml(err.message || "")}</p>`;
     }
   } finally {
     _audState.loading = false;
   }
 }

 function showAudienceCap() {
   const sentinel = document.getElementById("audience-sentinel");
   if (sentinel) {
     sentinel.classList.remove("hidden");
     sentinel.innerHTML = `<div class="text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3 inline-block"><strong>Limite affichage atteinte (${nbO(AUD_MAX_TOTAL)}).</strong> Affinez vos filtres ou exportez en CSV.</div>`;
   }
 }

 function renderAudienceRow(c) {
   const segBadges = badgesSegmentsAud(c.segments);

   const statusBadgeCls = {
     "paye":              "bg-green-100 text-green-700",
     "paye_cash":         "bg-green-100 text-green-700",
     "reservation_cash":  "bg-orange-100 text-orange-700",
     "en_attente_om":     "bg-yellow-100 text-yellow-700",
     "expire_abandonne":  "bg-gray-100 text-gray-500",
     "echec_paiement":    "bg-red-100 text-red-700",
     "echec_init_ngser":  "bg-red-100 text-red-700",
   }[c.statut] || "bg-gray-100 text-gray-600";

   const dateAchat = c.date_achat
     ? new Date(c.date_achat).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "2-digit", month: "short", year: "numeric" })
     : "—";

   const prix = c.prix_paye_fcfa
     ? nbO(parseInt(c.prix_paye_fcfa)) + " F"
     : "Gratuit";

   const tel = telLienO(c.telephone);
   const email = c.email || "—";

   return `
     <div class="p-4 md:p-5 hover:bg-gray-50/50 transition-colors">
       <div class="flex items-start justify-between gap-3 flex-wrap">
         <div class="flex items-center gap-3 min-w-0 flex-1">
           <div class="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center text-primary font-bold text-sm shrink-0">
             ${_btEscapeHtml((c.nom || "?").charAt(0).toUpperCase())}
           </div>
           <div class="min-w-0 flex-1">
             <div class="flex items-center gap-2 flex-wrap">
               <p class="font-bold text-sm text-gray-900 truncate">${_btEscapeHtml(c.nom || "—")}</p>
               ${segBadges}
             </div>
             <p class="text-xs text-gray-500 mt-0.5 truncate">
               <span class="material-symbols-outlined text-[12px] align-middle">phone_iphone</span> ${tel} · 
               <span class="material-symbols-outlined text-[12px] align-middle">mail</span> ${_btEscapeHtml(email)}
             </p>
             <p class="text-[11px] text-gray-400 mt-1 truncate">
               🎫 ${_btEscapeHtml(c.event_titre)}${c.categorie ? ' · ' + _btEscapeHtml(c.categorie) : ''} · ${dateAchat}
             </p>
           </div>
         </div>
         <div class="text-right shrink-0">
           <div class="text-base font-black text-gray-900">${prix}</div>
           <span class="${statusBadgeCls} text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">${_btEscapeHtml(({
             paye: "Payé", paye_cash: "Payé", reservation_cash: "Réservé", en_attente_om: "Paiement en cours",
             expire_abandonne: "Abandonné", echec_paiement: "Paiement échoué", echec_init_ngser: "Paiement échoué",
           })[c.statut] || c.statut)}</span>
         </div>
       </div>
     </div>`;
 }

 // Badges de segment (communs aux deux vues)
 function badgesSegmentsAud(segments) {
   const map = {
     "recurrent": ["bg-orange-100 text-orange-700", "🔥 Récurrent"],
     "premium":   ["bg-purple-100 text-purple-700", "💰 Premium"],
     "dormant":   ["bg-blue-100 text-blue-700",     "💤 Dormant"],
   };
   return (segments || []).map(s => {
     const [cls, label] = map[s] || ["bg-gray-100 text-gray-600", s];
     return `<span class="${cls} text-[10px] font-bold px-2 py-0.5 rounded-full">${_btEscapeHtml(label)}</span>`;
   }).join(" ");
 }

 // Vue « par contact » : un acheteur, ses billets regroupés
 function renderAudiencePersonne(p) {
   const dernier = p.dernier_achat
     ? new Date(p.dernier_achat).toLocaleDateString("fr-FR", { timeZone: "Africa/Bangui", day: "2-digit", month: "short", year: "numeric" })
     : "—";
   const evs = (p.evenements || []).map(e => _btEscapeHtml(e.titre) + (e.nb_billets > 1 ? " ×" + e.nb_billets : "")).join(" · ");
   const autresEvs = (p.nb_evenements || 0) - (p.evenements || []).length;
   const nonPayes = (p.nb_billets || 0) - (p.nb_payes || 0);
   const libStatut = { reservation_cash: "réservé", en_attente_om: "paiement en cours", expire_abandonne: "abandonné",
                       echec_paiement: "paiement échoué", echec_init_ngser: "paiement échoué" };
   const enAttente = Object.entries(p.statuts || {}).filter(([s]) => s !== "paye" && s !== "paye_cash")
     .map(([s, n]) => n + " " + (libStatut[s] || s)).join(", ");
   const montant = p.total_paye_fcfa ? nbO(parseInt(p.total_paye_fcfa)) + " F" : (p.nb_payes ? "Gratuit" : "—");
   return `
     <div class="p-4 md:p-5 hover:bg-gray-50/50 transition-colors">
       <div class="flex items-start justify-between gap-3">
         <div class="flex items-center gap-3 min-w-0 flex-1">
           <div class="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center text-primary font-bold text-sm shrink-0">
             ${_btEscapeHtml((p.nom || "?").charAt(0).toUpperCase())}
           </div>
           <div class="min-w-0 flex-1">
             <div class="flex items-center gap-2 flex-wrap">
               <p class="font-bold text-sm text-gray-900 truncate">${_btEscapeHtml(p.nom || "—")}</p>
               ${badgesSegmentsAud(p.segments)}
             </div>
             <p class="text-xs text-gray-500 mt-0.5 truncate">
               <span class="material-symbols-outlined text-[12px] align-middle">phone_iphone</span> ${telLienO(p.telephone)}${p.email ? ` · <span class="material-symbols-outlined text-[12px] align-middle">mail</span> ${_btEscapeHtml(p.email)}` : ""}
             </p>
             <p class="text-[11px] text-gray-400 mt-1 truncate">🎫 ${evs}${autresEvs > 0 ? ` · +${autresEvs} autre${autresEvs > 1 ? "s" : ""}` : ""}</p>
             <p class="text-[11px] text-gray-400 truncate">Dernier achat : ${dernier}${(p.categories || []).length ? " · " + _btEscapeHtml(p.categories.join(", ")) : ""}</p>
           </div>
         </div>
         <div class="text-right shrink-0">
           <div class="text-base font-black text-gray-900">${montant}</div>
           <p class="text-[11px] font-bold text-gray-500 whitespace-nowrap">${nbO(p.nb_billets)} billet${p.nb_billets > 1 ? "s" : ""}${p.nb_evenements > 1 ? " · " + p.nb_evenements + " évén." : ""}</p>
           ${nonPayes > 0 ? `<span class="bg-orange-100 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">${_btEscapeHtml(enAttente)}</span>` : ""}
         </div>
       </div>
     </div>`;
 }

 function changerVueAudience(vue) {
   if (vue !== "contacts" && vue !== "billets") return;
   _audState.vue = vue;
   [["contacts", "aud-vue-contacts"], ["billets", "aud-vue-billets"]].forEach(([v, id]) => {
     const b = document.getElementById(id);
     if (!b) return;
     const actif = v === vue;
     b.setAttribute("aria-pressed", actif ? "true" : "false");
     b.classList.toggle("bg-white", actif); b.classList.toggle("shadow-sm", actif);
     b.classList.toggle("text-gray-900", actif); b.classList.toggle("text-gray-500", !actif);
   });
   loadAudienceList(true);
 }

 function debounceReloadAudience() {
   if (_audState.debounceTimer) clearTimeout(_audState.debounceTimer);
   _audState.debounceTimer = setTimeout(() => {
     reloadAudience();
   }, 350);
 }

 function reloadAudience() {
   loadAudienceList(true);
 }

 function filterAudienceBySegment(segment) {
   // Si on reclique sur le segment actif, on désactive
   if (_audState.filters.segment === segment) {
     clearSegmentFilter();
     return;
   }
   _audState.filters.segment = segment;
   updateSegmentBadgeUI();
   loadAudienceList(true);
 }

 function clearSegmentFilter() {
   _audState.filters.segment = null;
   updateSegmentBadgeUI();
   loadAudienceList(true);
 }

 function updateSegmentBadgeUI() {
   // Update visuel des cartes segments
   document.querySelectorAll(".seg-card").forEach(card => {
     const seg = card.dataset.segment;
     if (seg === _audState.filters.segment) {
       card.classList.add("ring-2", "ring-primary", "ring-offset-2");
     } else {
       card.classList.remove("ring-2", "ring-primary", "ring-offset-2");
     }
   });

   // Badge filtre actif
   const badge = document.getElementById("aud-segment-active");
   const label = document.getElementById("aud-segment-active-label");
   if (_audState.filters.segment) {
     const labels = {
       "recurrent": "🔥 Récurrents uniquement",
       "premium":   "💰 Gros payeurs uniquement",
       "dormant":   "💤 Dormants uniquement",
     };
     if (label) label.textContent = labels[_audState.filters.segment] || _audState.filters.segment;
     if (badge) badge.classList.remove("hidden");
   } else {
     if (badge) badge.classList.add("hidden");
   }
 }

 function setupInfiniteScroll() {
   if (_audState.observer) {
     _audState.observer.disconnect();
   }

   const sentinel = document.getElementById("audience-sentinel");
   if (!sentinel) return;

   _audState.observer = new IntersectionObserver((entries) => {
     entries.forEach(entry => {
       if (entry.isIntersecting && _audState.hasMore && !_audState.loading) {
         loadAudienceList(false);
       }
     });
   }, { rootMargin: "200px" });

   _audState.observer.observe(sentinel);
 }

 // ──────────────────────────────────────────────────────
 // EXPORT CSV avec confirmation
 // ──────────────────────────────────────────────────────

 function openExportModal() {
   readAudienceFilters();
   const f = _audState.filters;

   // Récap des filtres actifs
   const filtersList = [];
   if (f.event_id) {
     const evSel = document.getElementById("aud-filter-event");
     const evName = evSel?.options[evSel.selectedIndex]?.text || `Event #${f.event_id}`;
     filtersList.push(`Événement : <strong>${_btEscapeHtml(evName)}</strong>`);
   } else {
     filtersList.push(`Événement : <strong>Tous</strong>`);
   }
   if (f.status) filtersList.push(`Statut : <strong>${_btEscapeHtml(f.status)}</strong>`);
   if (f.segment) filtersList.push(`Segment : <strong>${f.segment}</strong>`);
   if (f.q) filtersList.push(`Recherche : <strong>"${_btEscapeHtml(f.q)}"</strong>`);
   if (f.include_abandoned) filtersList.push(`<strong>Inclut les abandons</strong>`);
   filtersList.push(_audState.vue === "contacts" ? "Une ligne <strong>par contact</strong>" : "Une ligne <strong>par billet</strong>");

   const filtersHtml = filtersList.map(x => `<li>${x}</li>`).join("");

   btModal(`
     <div class="flex items-center gap-3 mb-4">
       <div class="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center shrink-0">
         <span class="material-symbols-outlined text-primary text-2xl">download</span>
       </div>
       <h3 class="mb-0">Confirmer l'export</h3>
     </div>

     <div class="bg-gray-50 border border-gray-200 rounded-xl p-4 mb-4">
       <p class="text-xs font-bold text-gray-500 uppercase tracking-widest mb-2">Filtres appliqués</p>
       <ul class="text-sm text-gray-700 space-y-1 list-disc list-inside">${filtersHtml}</ul>
     </div>

     <div class="bg-amber-50 border-2 border-amber-200 rounded-xl p-4 mb-4">
       <p class="text-xs font-black text-amber-800 uppercase tracking-widest mb-2 flex items-center gap-2">
         <span class="material-symbols-outlined text-base">shield</span>
         Engagement légal
       </p>
       <p class="text-xs text-amber-900 leading-relaxed">
         En téléchargeant ce fichier, vous vous engagez à <strong>ne pas revendre, céder ou partager</strong> ces contacts à un tiers. Tout usage abusif entraînera <strong>suspension immédiate et poursuites judiciaires</strong>. Votre téléchargement est <strong>horodaté et tracé</strong>.
       </p>
     </div>

     <button data-on-click="doExportAudience(this)" class="bt-btn-primary">
       <span class="material-symbols-outlined align-middle text-base mr-1">download</span>
       Télécharger le CSV
     </button>
     <button data-on-click="closeClosest(this, '.bt-overlay')" class="bt-btn-outline">
       Annuler
     </button>
   `);
 }

 async function doExportAudience(btn) {
   if (btn) {
     btn.disabled = true;
     btn.innerHTML = '<span class="material-symbols-outlined animate-spin">autorenew</span> Génération en cours...';
   }

   try {
     readAudienceFilters();
     const qs = buildAudienceQueryString();
     const res = await btFetchRaw("/organizer/audience/export?" + qs + (qs ? "&" : "") + "vue=" + _audState.vue);
     if (!res) return;

     if (!res.ok) {
       const data = await res.json().catch(() => ({}));
       throw new Error(data.detail || `Erreur ${res.status}`);
     }

     const blob = await res.blob();
     const downloadUrl = window.URL.createObjectURL(blob);
     const a = document.createElement("a");
     a.href = downloadUrl;

     // Récupère le nom de fichier depuis Content-Disposition si possible
     const cd = res.headers.get("Content-Disposition") || "";
     const match = cd.match(/filename="?([^"]+)"?/);
     a.download = match ? match[1] : "audience_export.csv";

     document.body.appendChild(a);
     a.click();
     document.body.removeChild(a);
     window.URL.revokeObjectURL(downloadUrl);

     btToast("Export téléchargé. Votre engagement légal est enregistré.", "success");

     // Fermer la modale
     const overlay = btn?.closest(".bt-overlay");
     if (overlay) overlay.remove();
   } catch (err) {
     btToast(err.message || "Erreur lors de l'export", "error");
     if (btn) {
       btn.disabled = false;
       btn.innerHTML = '<span class="material-symbols-outlined align-middle text-base mr-1">download</span> Télécharger le CSV';
     }
   }
 }

// Lot M2 : entrées actualisées (stats rechargées, fenêtre rouverte au même endroit)
async function rafraichirEntrees(eventId) {
  await loadOrganizerStats();
  const e = (window.lastOrganizerStats?.events || []).find((x) => x.id === eventId);
  document.querySelectorAll(".bt-overlay").forEach((o) => o.remove());
  if (e) ouvrirGestionEvenement(e.id, e.title, e.cagnotte);
}

// Lot M2 : relevé de ventes CSV (comptabilité, litiges), sans données personnelles des acheteurs
function telechargerRelevePdf(eventId) { return telechargerReleve(eventId, "pdf"); }
async function telechargerReleve(eventId, format) {
  const ext = format === "pdf" ? "pdf" : "csv";
  try {
    const res = await btFetchRaw("/organizer/events/" + Number(eventId) + "/statement." + ext);
    if (!res) return;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.detail || "Erreur " + res.status);
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    const m = (res.headers.get("Content-Disposition") || "").match(/filename="?([^"]+)"?/);
    a.href = url;
    a.download = m ? m[1] : "releve_ventes." + ext;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
    btToast("Relevé téléchargé.", "success");
  } catch (err) {
    btToast(err.message || "Téléchargement impossible", "error");
  }
}

// Gestion financière (lot 7) : identifiants et titre lus depuis le bouton / le contexte en mémoire,
// jamais réinjectés dans un attribut d'action (plus d'échappement de guillemets à la main).
function ouvrirGestionEvenementBtn(btn) {
  ouvrirGestionEvenement(Number(btn.dataset.eventId) || 0, btn.dataset.eventTitle || "", Number(btn.dataset.eventCagnotte) || 0);
}
function ouvrirModalPaiementCtx() {
  const g = window._orgGestion;
  if (g) ouvrirModalPaiement(g.eventId, g.cagnotte, g.eventTitle);
}
// ════════════════════════════════════════════════════════
// MODIFIER UN ÉVÉNEMENT (lot H1) — PUT /events/{id}. Date et lieu figés dès la 1re vente
// (le serveur refuse ; report = GoEvent). Catégories de billets non modifiables ici.
// ════════════════════════════════════════════════════════
let _orgCategories = null;
async function orgCategories() {
  if (!_orgCategories) {
    try { _orgCategories = await btApi.get("/categories/all"); }
    catch (e) { _orgCategories = ["Concert", "Sport", "Festival", "Cinéma", "Autre"]; }
  }
  return _orgCategories;
}
// Formulaire de création : les 23 catégories du serveur (avant : 5 en dur dans le HTML)
document.addEventListener("DOMContentLoaded", async () => {
  const sel = document.getElementById("ev-category");
  if (!sel) return;
  const cats = await orgCategories();
  const cur = sel.value;
  sel.innerHTML = cats.map((c) => `<option value="${_btEscapeHtml(c)}">${_btEscapeHtml(c)}</option>`).join("");
  if (cats.indexOf(cur) >= 0) sel.value = cur;
});
function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
}
let _editCover = null;
async function ouvrirEditionEvenement(eventId) {
  const e = window.lastOrganizerStats?.events?.find((x) => x.id === eventId);
  if (!e) return;
  if (window.currentEditModal) window.currentEditModal.remove();
  _editCover = null;
  const cats = await orgCategories();
  const fige = !!e.has_sales;
  const esc = _btEscapeHtml;
  const champ = "w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold focus:bg-white focus:border-primary outline-none";
  const lab = (t) => `<label class="block text-[11px] font-black uppercase text-gray-500 tracking-widest mb-1 mt-3">${t}</label>`;
  const modal = document.createElement("div");
  modal.className = "fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4";
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto relative shadow-2xl text-left">
      <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
        <span class="material-symbols-outlined">close</span>
      </button>
      <h3 class="text-xl font-black font-headline text-gray-900 mb-1">Modifier l'événement</h3>
      ${fige ? `<p class="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-xl p-3 mt-2">Des billets sont vendus : la date et le lieu ne peuvent plus changer ici. Pour un report, contactez GoEvent (les acheteurs seront prévenus).</p>` : ""}
      ${lab("Titre")}<input id="ed-title" maxlength="200" class="${champ}" value="${esc(e.title || "")}">
      ${lab("Catégorie")}<select id="ed-category" class="${champ}">${cats.map((c) => `<option value="${esc(c)}" ${c === e.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
      ${lab("Date et heure")}<input id="ed-date" type="datetime-local" class="${champ}" value="${toLocalInput(e.event_date)}" ${fige ? "disabled" : ""}>
      ${lab("Lieu")}<input id="ed-location" maxlength="100" class="${champ}" value="${esc(e.location || "")}" ${fige ? "disabled" : ""}>
      ${lab("Fin des ventes en ligne")}<select id="ed-sales-end" class="${champ}">${optionsFinVentes(e.sales_end_offset_min)}</select>
      ${lab("Places au total")}<input id="ed-seats" type="number" min="${Number(e.seats_sold) || 1}" class="${champ}" value="${Number(e.total_seats) || ""}">
      <p class="text-[11px] text-gray-400 mt-1">${Number(e.seats_sold) || 0} déjà vendue(s) ou réservée(s).</p>
      ${lab("Description")}<textarea id="ed-desc" rows="4" maxlength="5000" class="${champ}">${esc((e.description || "").replace(/<[^>]*>/g, ""))}</textarea>
      ${lab("Nouvelle affiche (facultatif)")}<input id="ed-cover" type="file" accept="image/*" data-on-change="previewEditCover(event)" class="text-sm">
      <p id="ed-err" class="text-xs text-red-600 min-h-4 mt-3"></p>
      <button id="ed-save" data-on-click="soumettreEdition(${Number(eventId) || 0})" class="w-full py-4 rounded-xl font-bold bg-primary text-white active:scale-95 shadow-md mt-2">Enregistrer</button>
    </div>`;
  document.body.appendChild(modal);
  window.currentEditModal = modal;
}
function ouvrirEditionEvenementCtx() {
  const g = window._orgGestion;
  if (g) ouvrirEditionEvenement(g.eventId);
}
function previewEditCover(ev) {
  const file = ev.target.files[0];
  _editCover = null;
  if (!file) return;
  btCompressImage(file, { maxWidth: 1600, maxHeight: 1600, targetBytes: 600 * 1024, skipBelow: 600 * 1024, maxBytes: 15 * 1024 * 1024 })
    .then((d) => { _editCover = d; })
    .catch((err) => { ev.target.value = ""; btToast(err.message || "Image illisible.", "error"); });
}
async function soumettreEdition(eventId) {
  const e = window.lastOrganizerStats?.events?.find((x) => x.id === eventId);
  if (!e) return;
  const v = (id) => document.getElementById(id);
  const body = {};
  const title = v("ed-title").value.trim(), cat = v("ed-category").value, loc = v("ed-location").value.trim();
  const seats = parseInt(v("ed-seats").value, 10), desc = v("ed-desc").value.trim();
  if (title !== (e.title || "")) body.title = title;
  if (cat !== e.category) body.category = cat;
  if (!v("ed-date").disabled && v("ed-date").value && v("ed-date").value !== toLocalInput(e.event_date)) body.event_date = new Date(v("ed-date").value).toISOString();
  if (!v("ed-location").disabled && loc !== (e.location || "")) body.location = loc;
  if (seats && seats !== e.total_seats) body.total_seats = seats;
  const fin = parseInt(v("ed-sales-end").value, 10) || 0;
  if (fin !== (Number(e.sales_end_offset_min) || 0)) body.sales_end_offset_min = fin;
  if (desc !== (e.description || "").replace(/<[^>]*>/g, "")) body.description = desc;
  if (_editCover) body.cover_image_url = _editCover;
  if (!Object.keys(body).length) { v("ed-err").textContent = "Aucune modification."; return; }
  const btn = v("ed-save");
  btn.disabled = true; btn.textContent = "Enregistrement…";
  try {
    await btApi.put("/events/" + eventId, body);
    if (window.currentEditModal) window.currentEditModal.remove();
    document.querySelectorAll(".fixed.inset-0").forEach((m) => m.remove());   // ferme aussi la gestion (données à jour)
    btToast("Événement mis à jour.", "success");
    loadOrganizerStats().catch(() => {});
  } catch (err) {
    v("ed-err").textContent = err.message || "Erreur lors de l'enregistrement.";
    btn.disabled = false; btn.textContent = "Enregistrer";
  }
}

// Suspendre / reprendre les ventes (lot H2) : PATCH /events/{id}/sales
async function basculerVentes(eventId, pause) {
  if (pause && !confirm("Suspendre les ventes ? L'événement reste visible, personne ne pourra acheter tant que vous ne les reprenez pas.")) return;
  try {
    await btApi.patch("/events/" + eventId + "/sales", { paused: !!pause });
    document.querySelectorAll(".fixed.inset-0").forEach((m) => m.remove());
    btToast(pause ? "Ventes suspendues." : "Ventes reprises.", "success");
    loadOrganizerStats().catch(() => {});
  } catch (err) {
    btToast(err.message || "Erreur", "error");
  }
}

// Avance sur recettes (lot L) : POST /organizer/advance-request, montant fixé par le serveur
function ouvrirModalAvance(eventId) {
  const ev = window.lastOrganizerStats?.events?.find((e) => e.id === eventId);
  const av = (ev && ev.advance) || {};
  if (!av.offered || av.blocked_reason) return;
  const fcfa = (n) => nbO(Math.round(n || 0)) + " FCFA";
  const modal = document.createElement("div");
  modal.className = "fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4";
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto relative shadow-2xl text-left">
      <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
        <span class="material-symbols-outlined">close</span>
      </button>
      <h3 class="text-xl font-black font-headline text-gray-900 mb-1">Avance sur recettes</h3>
      <p class="text-sm text-gray-500 font-medium mb-5 truncate">${_btEscapeHtml(ev.title || "")}</p>
      <div class="bg-blue-50 rounded-2xl p-4 border border-blue-100 mb-5">
        <div class="flex justify-between text-lg text-blue-900 font-black"><span>Avance</span><span>${fcfa(av.amount_fcfa)}</span></div>
        <p class="text-xs text-blue-800/80 mt-2">${Number(av.rate_pct) || 0} % de votre part encaissée en ligne (${fcfa(ev.finances && ev.finances.net_fcfa)}), au plus ${fcfa(av.cap_fcfa)}. Une seule avance par événement.</p>
      </div>
      <p class="text-xs text-gray-600 mb-5">Ce montant sera déduit de votre paiement après l'événement. Si l'événement est annulé, GoEvent rembourse les acheteurs et vous remboursez l'avance, selon l'engagement que vous avez signé.</p>
      <label class="block text-sm font-bold text-gray-700 mb-2">Numéro de réception (Orange Money) <span class="text-red-500">*</span></label>
      <input type="text" id="advance-phone" value="${_btEscapeHtml(user.orange_money || "")}" placeholder="+236..." class="w-full bg-white border border-gray-300 rounded-xl px-4 py-3.5 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 outline-none font-semibold text-gray-900 text-lg mb-5">
      <button id="btn-confirm-advance" data-on-click="confirmerAvance(${Number(eventId) || 0})" class="w-full py-4 rounded-xl font-bold bg-blue-600 text-white hover:bg-blue-700 active:scale-95 shadow-md flex items-center justify-center gap-2">
        <span class="material-symbols-outlined text-[20px]">send</span> Confirmer la demande d'avance
      </button>
    </div>`;
  document.body.appendChild(modal);
}

async function confirmerAvance(eventId) {
  const phone = (document.getElementById("advance-phone").value || "").trim();
  if (!/^\+236\d{8}$/.test(phone)) { btToast("Numéro Orange Money invalide (format +236XXXXXXXX)", "error"); return; }
  const btn = document.getElementById("btn-confirm-advance");
  btn.disabled = true;
  try {
    const r = await btApi.post("/organizer/advance-request", { event_id: eventId, phone_number: phone });
    btToast(r.message || "Demande d'avance envoyée.", "success");
    document.querySelectorAll(".fixed.inset-0").forEach((m) => m.remove());
    user.orange_money = phone;
    btAuth.save(btAuth.getToken(), btAuth.getRefreshToken(), user);
    await loadPayoutHistory();
    await loadOrganizerStats();
  } catch (err) {
    btToast(err.message || "Erreur", "error");
    btn.disabled = false;
  }
}

// ── INVITATIONS DE COURTOISIE (lot K) : GET/POST /organizer/events/{id}/comps, DELETE /organizer/comps/{id}
async function ouvrirInvitations(eventId) {
  const ev = window.lastOrganizerStats?.events?.find((e) => e.id === eventId) || {};
  let d;
  try { d = await btApi.get("/organizer/events/" + eventId + "/comps"); }
  catch (e) { btToast(e.message || "Erreur", "error"); return; }
  document.querySelectorAll(".bt-inv-modal").forEach((m) => m.remove());
  const esc = _btEscapeHtml;
  const tiers = Array.isArray(ev.ticket_tiers) ? ev.ticket_tiers.filter((t) => t && t.name) : [];
  const actives = d.tickets.filter((t) => t.status === "paye");
  const lignes = d.tickets.map((t) => `
      <div class="flex items-center justify-between gap-2 py-2 border-b border-gray-100">
        <div class="min-w-0">
          <p class="text-sm font-bold text-gray-900 truncate ${t.status !== "paye" ? "line-through text-gray-400" : ""}">${esc(t.holder || "Invité")}</p>
          <p class="text-[11px] text-gray-500">${t.tier_name ? esc(t.tier_name) + " · " : ""}${t.status !== "paye" ? "retirée" : t.is_used ? "entrée faite" : "valable"}</p>
        </div>
        ${t.status === "paye" ? `<div class="flex gap-1 shrink-0">
          <button data-on-click="partagerInvitation(${Number(t.id)})" title="Envoyer" class="p-2 rounded-lg text-primary hover:bg-primary/10"><span class="material-symbols-outlined text-[18px]">share</span></button>
          ${t.is_used ? "" : `<button data-on-click="retirerInvitation(${Number(t.id)}, ${Number(eventId)})" title="Retirer" class="p-2 rounded-lg text-red-500 hover:bg-red-50"><span class="material-symbols-outlined text-[18px]">delete</span></button>`}
        </div>` : ""}
      </div>`).join("");
  window._invitations = Object.fromEntries(d.tickets.map((t) => [t.id, t]));
  const modal = document.createElement("div");
  modal.className = "bt-inv-modal fixed inset-0 bg-black/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4";
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto relative shadow-2xl text-left">
      <button data-on-click="closeClosest(this, '.fixed')" class="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
        <span class="material-symbols-outlined">close</span>
      </button>
      <h3 class="text-xl font-black font-headline text-gray-900 mb-1">Invitations</h3>
      <p class="text-sm text-gray-500 mb-4">${esc(ev.title || "")} · ${actives.length} / ${Number(d.max) || 0} au plus. Chaque invitation est un billet nominatif qui prend une place ; ni commission ni paiement.</p>
      <label class="block text-[11px] font-black uppercase text-gray-500 tracking-widest mb-1">Invités (un nom par ligne, 20 au plus)</label>
      <textarea id="inv-noms" rows="4" class="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold" placeholder="Radio Ndeke Luka&#10;Artiste invité"></textarea>
      ${tiers.length ? `<label class="block text-[11px] font-black uppercase text-gray-500 tracking-widest mb-1 mt-3">Catégorie</label>
      <select id="inv-tier" class="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold">${tiers.map((t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join("")}</select>` : ""}
      <button id="inv-create" data-on-click="creerInvitations(${Number(eventId)})" class="w-full py-3.5 rounded-xl font-bold bg-primary text-white active:scale-95 shadow-md mt-3">Créer les invitations</button>
      <div class="mt-5">${lignes || '<p class="text-sm text-gray-400 text-center py-4">Aucune invitation.</p>'}</div>
    </div>`;
  document.body.appendChild(modal);
}
async function creerInvitations(eventId) {
  const noms = (document.getElementById("inv-noms").value || "").split("\n").map((s) => s.trim()).filter(Boolean);
  if (!noms.length) { btToast("Indiquez au moins un nom.", "error"); return; }
  const tier = document.getElementById("inv-tier");
  const btn = document.getElementById("inv-create");
  btn.disabled = true;
  try {
    const r = await btApi.post("/organizer/events/" + eventId + "/comps", { names: noms, tier_name: tier ? tier.value : null });
    btToast(r.tickets.length + " invitation(s) créée(s). Envoyez le lien à chaque invité.", "success");
    ouvrirInvitations(eventId);
    loadOrganizerStats().catch(() => {});
  } catch (e) { btToast(e.message || "Erreur", "error"); btn.disabled = false; }
}
async function partagerInvitation(id) {
  const t = (window._invitations || {})[id];
  if (!t || !t.link) return;
  const texte = "Votre invitation GoEvent" + (t.holder ? " (" + t.holder + ")" : "") + " : " + t.link;
  if (navigator.share) { try { await navigator.share({ text: texte }); return; } catch (e) { /* annulé */ } }
  try { await navigator.clipboard.writeText(t.link); btToast("Lien copié.", "success"); }
  catch (e) { window.open("https://wa.me/?text=" + encodeURIComponent(texte), "_blank", "noopener"); }
}
async function retirerInvitation(id, eventId) {
  if (!confirm("Retirer cette invitation ? Le billet sera refusé à l'entrée et la place libérée.")) return;
  try { await btApi.delete("/organizer/comps/" + id); btToast("Invitation retirée.", "success"); ouvrirInvitations(eventId); loadOrganizerStats().catch(() => {}); }
  catch (e) { btToast(e.message || "Erreur", "error"); }
}

function ouvrirModalAnnulationCtx() {
  const g = window._orgGestion;
  if (g) ouvrirModalAnnulation(g.eventId, g.eventTitle);
}
function copyPromoLinkById(id) {
  const p = (_myPromoCodes || []).find((x) => x.id === id);
  if (p) copyPromoLink(p.share_link, p.code);
}

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  majForfaitsBoost: () => majForfaitsBoost, telechargerRelevePdf: () => telechargerRelevePdf,
  rafraichirEntrees: () => rafraichirEntrees, telechargerReleve: () => telechargerReleve,
  addTierRow: () => addTierRow, clearSegmentFilter: () => clearSegmentFilter,
  ouvrirEditionEvenementCtx: () => ouvrirEditionEvenementCtx, previewEditCover: () => previewEditCover,
  soumettreEdition: () => soumettreEdition, basculerVentes: () => basculerVentes,
  ouvrirModalAvance: () => ouvrirModalAvance, confirmerAvance: () => confirmerAvance,
  ouvrirReaffectation: () => ouvrirReaffectation, confirmerReaffectation: () => confirmerReaffectation,
  ouvrirNouveauPin: () => ouvrirNouveauPin, confirmerNouveauPin: () => confirmerNouveauPin,
  changerVueAudience: () => changerVueAudience,
  ouvrirInvitations: () => ouvrirInvitations, creerInvitations: () => creerInvitations,
  partagerInvitation: () => partagerInvitation, retirerInvitation: () => retirerInvitation,
  closeShareModal: () => closeShareModal, confirmerPaiement: () => confirmerPaiement,
  copyPromoLinkById: () => copyPromoLinkById, copyShareLink: () => copyShareLink,
  debounceReloadAudience: () => debounceReloadAudience, deleteAgent: () => deleteAgent,
  doExportAudience: () => doExportAudience, downloadQrCode: () => downloadQrCode,
  filterAudienceBySegment: () => filterAudienceBySegment, generatePromoCode: () => generatePromoCode,
  loadMyPromotions: () => loadMyPromotions, loadPayoutHistory: () => loadPayoutHistory, logout: () => logout,
  openExportModal: () => openExportModal, openPromoCreateModal: () => openPromoCreateModal,
  ouvrirGestionEvenementBtn: () => ouvrirGestionEvenementBtn,
  ouvrirModalAnnulationCtx: () => ouvrirModalAnnulationCtx,
  ouvrirModalPaiementCtx: () => ouvrirModalPaiementCtx, ouvrirPartageEvenement: () => ouvrirPartageEvenement,
  previewImage: () => previewImage, reloadAudience: () => reloadAudience,
  saveOrgSettings: () => saveOrgSettings, selectBoostPackage: () => selectBoostPackage,
  shareFacebook: () => shareFacebook, shareWhatsApp: () => shareWhatsApp, showPromoView: () => showPromoView,
  showSection: () => showSection, soumettreAnnulation: () => soumettreAnnulation,
  submitAgent: () => submitAgent, submitBoost: () => submitBoost, submitEvent: () => submitEvent,
  submitFbPack: () => submitFbPack, submitPromoCreate: () => submitPromoCreate,
  togglePromoActive: () => togglePromoActive, updateFbPackRecap: () => updateFbPackRecap,
  updateOrgPin: () => updateOrgPin, updatePromoValueHint: () => updatePromoValueHint,
  updateTierSelect: () => updateTierSelect, viewPromoStats: () => viewPromoStats,
});
