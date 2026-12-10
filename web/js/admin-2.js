// Extrait de admin.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
 let allUsers = [];
 let currentTab = "dashboard";

 // ═══════════════════════════════════════════════════════════════
 // PERMISSIONS & INITIALISATION MULTI-PROFILS
 // ═══════════════════════════════════════════════════════════════
 
 let currentPermissions = null;  // capabilities du user connecté, chargé à l'init
 
 document.addEventListener("DOMContentLoaded", async () => {
     // Mode cookie : profil réhydraté en mémoire (rien en stockage) avant tout affichage
     const user = (await btAuth.ready()) || btAuth.getUser();
     // Garde locale supplémentaire (requireAuth fait déjà le job, ceinture + bretelles)
     if (!user || (user.role !== "admin" && user.role !== "staff")) {
         window.location.href = "login.html";
         return;
     }
     // PIN provisoire pas encore remplacé : changement obligatoire avant tout accès
     if (user.must_change_pin) {
         showForcedPinChange();
         return;
     }
 
     // Nom affiché dans le header
     document.getElementById("admin-name").textContent = user.name || "Membre GoEvent";
     // Staff pendant le délai de grâce : « activez la double authentification avant le … »
     if (typeof btMfaBanner === "function") btMfaBanner(user);
 
     // Charger les permissions AVANT toute autre initialisation.
     // Erreur réseau ou serveur (coupure, redéploiement de l'API) : on réessaie, JAMAIS de
     // déconnexion — une session réellement finie est déjà gérée par btFetch (401).
     for (let essai = 1; ; essai++) {
         try {
             currentPermissions = await btApi.get("/admin/staff/me/permissions");
             break;
         } catch (err) {
             // PIN réinitialisé pendant une session ouverte : le serveur exige le changement
             if (err && /PIN provisoire/.test(err.message || "")) {
                 showForcedPinChange();
                 return;
             }
             console.error("Permissions (essai " + essai + ") :", err);
             if (essai >= 4) {
                 btToast("Impossible de charger vos droits pour l'instant (réseau ?). Rechargez la page.", "error");
                 return;
             }
             await new Promise((r) => setTimeout(r, 1500 * essai));
         }
     }
     if (!currentPermissions) return;   // déconnexion en cours (session finie)
 
     // Personnaliser le header selon le profil
     _applyProfileHeader(currentPermissions);
 
     // Masquer les onglets sidebar interdits
     _applyCapabilitiesToSidebar(currentPermissions.capabilities);
 
     // Trouver le premier onglet autorisé et l'activer
     const firstAllowedTab = _findFirstAllowedTab(currentPermissions.capabilities);
     if (firstAllowedTab) {
         showTab(firstAllowedTab);
     } else {
         // Profil sans aucune capability — ne devrait jamais arriver, mais on protège
         document.querySelectorAll('section[id^="section-"]').forEach(s => s.classList.add("section-hidden"));
         document.querySelector("main").insertAdjacentHTML("afterbegin",
             '<div class="card p-8 text-center"><h2 class="text-xl font-black text-gray-900">Bienvenue</h2><p class="text-sm text-gray-500 mt-2">Aucune section ne vous est attribuée. Contactez l\'administrateur.</p></div>'
         );
     }
 });
 
 
 function _applyProfileHeader(perms) {
     const title = document.getElementById("admin-header-title");
     const subtitle = document.getElementById("admin-header-subtitle");
     if (!title || !subtitle) return;
 
     // Mapping profil → libellé
     const labels = {
         admin: { title: "GoEvent Admin", subtitle: "Console Super-Admin" },
         commercial: { title: "GoEvent Régie", subtitle: "Espace Commercial" },
         cm: { title: "GoEvent Communauté", subtitle: "Espace Community Manager" },
         designer: { title: "GoEvent Affiches", subtitle: "Espace Designer" },
         envoi: { title: "GoEvent Invitations", subtitle: "Envoi des pass" },
     };
 
     let key;
     if (perms.is_admin) {
         key = "admin";
     } else if (perms.staff_function && labels[perms.staff_function]) {
         key = perms.staff_function;
     } else {
         key = "admin"; // fallback
     }
 
     title.textContent = labels[key].title;
     subtitle.textContent = labels[key].subtitle;
 }
 
 
 function _applyCapabilitiesToSidebar(caps) {
     if (!caps) return;
 
     // Boucle sur tous les boutons (sidebar desktop ET mobile) qui ont data-capability
     document.querySelectorAll("[data-capability]").forEach(btn => {
         const required = btn.getAttribute("data-capability");
         // « a|b » : l'une des capacités suffit (ex. Invitations : gestion OU envoi seul)
         const allowed = required.split("|").some((c) => caps[c] === true);
         if (!allowed) {
             btn.style.display = "none";
         }
     });
 }
 
 
 function _findFirstAllowedTab(caps) {
     // Ordre de priorité : Dashboard d'abord, puis l'ordre naturel de la sidebar
     const priorityOrder = [
         { tab: "dashboard",     cap: "view_dashboard" },
         { tab: "events",        cap: "view_events" },
         { tab: "users",         cap: "view_users" },
         { tab: "finance",       cap: "view_finance" },
         { tab: "refunds",       cap: "view_finance" },
         { tab: "partners",      cap: "moderate_partners" },
         { tab: "cancellations", cap: "moderate_cancellations" },
         { tab: "team",          cap: "staff_manage" },
         { tab: "feedbacks",     cap: "moderate_feedbacks" },
         { tab: "contracts",     cap: "ads_contracts_read" },
         { tab: "slides",        cap: "ads_slides_read" },
         { tab: "fbpacks",       cap: "fb_packages_manage" },
         { tab: "content",       cap: "content_manage" },
         { tab: "invitations",   cap: "invitations_manage" },
         { tab: "invitations",   cap: "invitations_send" },
     ];
 
     for (const { tab, cap } of priorityOrder) {
         if (caps[cap] === true) return tab;
     }
     return null;
 }
 
 
 // Helper exposé pour usage dans 8.6.b/c/d
 function hasCapability(name) {
     if (!currentPermissions) return false;
     return currentPermissions.capabilities[name] === true;
 }

 // ── NAVIGATION ──────────────────────────────────────────────
 // Mapping onglet → capability requise (cohérent avec data-capability dans le HTML)
 const TAB_CAPABILITIES = {
     dashboard:     "view_dashboard",
     events:        "view_events",
     users:         "view_users",
     finance:       "view_finance",
     partners:      "moderate_partners",
     cancellations: "moderate_cancellations",
     team:          "staff_manage",
     feedbacks:     "moderate_feedbacks",
     contracts:     "ads_contracts_read",
     slides:        "ads_slides_read",
     fbpacks:       "fb_packages_manage",
     refunds:       "view_finance",
     content:       "content_manage",
     invitations:   "invitations_manage|invitations_send",
 };
 
 function showTab(tab) {
     // Garde-fou côté client : refuse l'affichage si capability manquante
     const requiredCap = TAB_CAPABILITIES[tab];
     if (requiredCap && !requiredCap.split("|").some(hasCapability)) {
         btToast("Vous n'avez pas accès à cette section.", "error");
         return;
     }
 
     currentTab = tab;
     document.querySelectorAll("[data-tab]").forEach((b) => {
         b.classList.toggle("active", b.dataset.tab === tab);
     });
     document.querySelectorAll('section[id^="section-"]').forEach((s) => {
         s.classList.toggle("section-hidden", s.id !== `section-${tab}`);
     });
     if (tab === "dashboard") loadDashboard();
     if (tab === "content" && typeof cmsInit === "function") cmsInit();
     if (tab === "invitations" && typeof invInit === "function") invInit();
     if (tab !== "invitations" && typeof invLeave === "function") invLeave();
     if (tab === "events") loadEvents();
     if (tab === "users") loadUsers();
     if (tab === "finance") loadFinance();
     if (tab === "partners") loadPartners();
     if (tab === "cancellations") loadCancellations();
     if (tab === "feedbacks") loadFeedbacks();
     if (tab === "team") loadStaff();
     if (tab === "contracts") loadContracts();
     if (tab === "slides") loadSlides();
     if (tab === "fbpacks") loadFbPacks();
 }

// ── DASHBOARD ───────────────────────────────────────────────
 async function loadDashboard() {
   try {
     const s = await btApi.get("/admin/global-stats");
     renderDashboardCards(s);
   } catch (e) {
     console.error("Stats:", e);
     document.getElementById("dashboard-cards-grid").innerHTML =
       '<div class="col-span-full text-center text-red-500 py-8 text-sm">Erreur de chargement</div>';
   }
 }
 
 // Catalogue des cartes possibles. Chaque entrée :
 //   key      : champ attendu dans la réponse /admin/global-stats
 //   label    : titre affiché
 //   hint     : sous-titre
 //   format   : (v) => string
 //   color    : couleur du chiffre (Tailwind class)
 //   icon     : material symbol (optionnel)
 const DASHBOARD_CARDS = [
   { key: "revenue_net",     label: "Bénéfices nets",     hint: "Commissions GoEvent",
     format: v => (v||0).toLocaleString() + " FCFA",      color: "text-green-700" },
   { key: "ca_total",        label: "Volume CA",          hint: "Total brut encaissé",
     format: v => (v||0).toLocaleString() + " FCFA",      color: "text-gray-900" },
   { key: "total_tickets",   label: "Billets vendus",     hint: "Tous statuts",
     format: v => (v||0).toString(),                      color: "text-gray-900" },
   { key: "total_users",     label: "Utilisateurs",       hint: "Fans + Organisateurs",
     format: v => (v||0).toString(),                      color: "text-gray-900" },
   { key: "total_events",    label: "Événements actifs",  hint: "Actuellement publiés",
     format: v => (v||0).toString(),                      color: "text-green-700", icon: "stadium" },
   { key: "total_orgas",     label: "Organisateurs",      hint: "Inscrits",
     format: v => (v||0).toString(),                      color: "text-amber-600", icon: "groups" },
   { key: "pending_payouts", label: "Retraits en attente",hint: "À valider",
     format: v => (v||0).toString(),                      color: "text-red-600",   icon: "pending" },
   { key: "slides_active",   label: "Affiches en ligne",  hint: "Carrousel hero",
     format: v => (v||0).toString(),                      color: "text-blue-700",  icon: "view_carousel" },
   { key: "feedbacks_new",   label: "Feedbacks nouveaux", hint: "À modérer",
     format: v => (v||0).toString(),                      color: "text-red-600",   icon: "forum" },
 ];
 
 function renderDashboardCards(stats) {
   const grid = document.getElementById("dashboard-cards-grid");
   // On garde uniquement les cartes dont la clé est présente dans la réponse
   const visible = DASHBOARD_CARDS.filter(c => stats[c.key] !== undefined);
 
   if (!visible.length) {
     grid.innerHTML = '<div class="col-span-full text-center text-gray-400 py-8 text-sm">Aucune donnée disponible pour votre profil.</div>';
     return;
   }
 
   grid.innerHTML = visible.map(c => `
     <div class="stat-card">
       <p class="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">${c.label}</p>
       <p class="text-2xl font-black ${c.color}">${c.format(stats[c.key])}</p>
       <p class="text-[10px] text-gray-400 mt-1">${c.hint}</p>
     </div>
   `).join("");
 }

 // ── ÉVÉNEMENTS ──────────────────────────────────────────────
 function loadEvents() {
     if (window.adminEvents) window.adminEvents.load();
 }

 // ── UTILISATEURS ────────────────────────────────────────────
 async function loadUsers() {
   const tbody = document.getElementById("users-tbody");
   try {
     allUsers = await btApi.get("/admin/users");
     renderUsers(allUsers);
   } catch (e) {
     tbody.innerHTML =
       '<tr><td colspan="6" class="text-center text-red-500 py-8 text-sm">Erreur de chargement</td></tr>';
   }
 }

 function filterUsers(role) {
   const filtered =
     role === "all" ? allUsers : allUsers.filter((u) => u.role === role);
   renderUsers(filtered);
 }

 function renderUsers(users) {
   const tbody = document.getElementById("users-tbody");
   if (!users.length) {
     tbody.innerHTML =
       '<tr><td colspan="6"><div class="empty-state"><span class="material-symbols-outlined">group_off</span>Aucun utilisateur</div></td></tr>';
     return;
   }
   const roleBadge = (r) => {
     if (r === "admin")
       return '<span class="badge" style="background:#fef3c7;color:#92400e">Admin</span>';
     if (r === "organizer")
       return '<span class="badge badge-blue">Organisateur</span>';
     if (r === "agent")
       return '<span class="badge badge-gray">Agent</span>';
     return '<span class="badge badge-green">Fan</span>';
   };
   tbody.innerHTML = users
     .map(
       (u) => `
   <tr>
     <td>
       <div class="flex items-center gap-3">
         <div class="w-8 h-8 rounded-full bg-green-50 text-green-700 flex items-center justify-center text-xs font-black flex-shrink-0">
           ${_btEscapeHtml((u.name || u.phone || "U").slice(0, 2).toUpperCase())}
         </div>
         <span class="font-bold text-gray-900 text-sm">${_btEscapeHtml(u.name) || "—"}</span>
       </div>
     </td>
     <td><span class="text-xs font-mono">${_btEscapeHtml(u.phone) || "—"}</span></td>
     <td>${roleBadge(u.role)}${u.advance ? ` <span class="badge" style="background:#eff6ff;color:#1d4ed8" title="Avance sur recettes ouverte">Avance ${Number(u.advance.rate_pct)} %</span>` : ""}</td>
     <td><span class="text-xs text-gray-500">${_btEscapeHtml(u.email) || "—"}</span></td>
     <td><span class="text-xs text-gray-400">${u.created_at ? new Date(u.created_at).toLocaleDateString("fr-FR") : "—"}</span></td>
     <td>
       ${["organizer", "organisation", "artiste"].includes(u.role) ? `<button data-on-click="gererAvance(${Number(u.id)})" class="action-btn text-xs" style="background:#eff6ff;color:#1d4ed8" title="Avance sur recettes">Avance…</button>` : ""}
       <button data-on-click="showUserSessions(${Number(u.id)}, ${_btEscapeHtml(JSON.stringify(u.name || u.phone || ""))})" class="action-btn text-xs" style="background:#f3f4f6;color:#374151" title="Sessions ouvertes">Appareils</button>
       <button data-on-click="toggleUser(${u.id}, ${u.is_active})" class="action-btn ${u.is_active ? "btn-danger" : "btn-success"} text-xs">
         ${u.is_active ? "Désactiver" : "Activer"}
       </button>
     </td>
   </tr>
 `,
     )
     .join("");
 }

 async function toggleUser(id, isActive) {
   if (
     !confirm(
       `Confirmer : ${isActive ? "désactiver" : "activer"} ce compte ?`,
     )
   )
     return;
   try {
     await btApi.put(`/admin/users/${id}`, { is_active: !isActive });
     btToast("Compte mis à jour", "success");
     loadUsers();
   } catch (e) {
     btToast(e.message, "error");
   }
 }

 // ── AVANCE SUR RECETTES (lot L) ─────────────────────────────
 // Ouvrir, régler (taux, plafond) ou fermer l'avance d'un organisateur vérifié, engagement signé.
 async function gererAvance(id) {
   let g;
   try { g = await btApi.get(`/admin/organizers/${id}/advance`); }
   catch (e) { btToast(e.message || "Erreur", "error"); return; }
   const a = g.agreement, d = g.defaults;
   const intro = (a ? `Avance ouverte : ${a.rate_pct} %, plafond ${a.cap_fcfa.toLocaleString("fr-FR")} FCFA.\nEngagement : ${a.note}\n\n`
                    : "Aucune avance ouverte.\n\n") +
     `Conditions fixes : événement passé avec ventes (${g.past_events_ok} pour ce compte), ${d.min_tickets} billets payés en ligne, à partir de J-${d.days_before}, une avance par événement.\n\n`;
   const taux = prompt(intro + `Taux en % (1 à ${d.rate_max})` + (a ? ", 0 pour FERMER l'avance" : "") + " :", a ? a.rate_pct : d.rate_pct);
   if (taux === null) return;
   const t = parseInt(taux, 10);
   if (a && t === 0) {
     if (!confirm("Fermer l'avance de ce compte ? Une avance en attente sera refusée à la validation.")) return;
     try { await btApi.delete(`/admin/organizers/${id}/advance`); btToast("Avance fermée.", "success"); loadUsers(); }
     catch (e) { btToast(e.message || "Erreur", "error"); }
     return;
   }
   const plafond = prompt(`Plafond par événement en FCFA (au plus ${d.cap_max.toLocaleString("fr-FR")}) :`, a ? a.cap_fcfa : d.cap_fcfa);
   if (plafond === null) return;
   const note = prompt("Référence de l'engagement signé et de la vérification (obligatoire) :", a ? a.note : "");
   if (note === null) return;
   try {
     await btApi.put(`/admin/organizers/${id}/advance`, { rate_pct: t, cap_fcfa: parseInt(plafond, 10), note: note.trim() });
     btToast("Avance enregistrée.", "success");
     loadUsers();
   } catch (e) { btToast(e.message || "Erreur", "error"); }
 }

 // ── FINANCE ─────────────────────────────────────────────────
 async function loadFinance() {
   try {
     const s = await btApi.get("/admin/global-stats");
     document.getElementById("finance-revenue").textContent =
       (s.revenue_net || 0).toLocaleString() + " FCFA";
     document.getElementById("stat-payouts").textContent =
       s.pending_payouts || 0;
   } catch (e) {}

   const listPending = document.getElementById("payouts-list");
   const listHistory = document.getElementById("finance-history-list");
   
   try {
     // 🔴 MODIFICATION : On appelle la nouvelle route qui ramène TOUT
     const allPayouts = await btApi.get("/admin/payouts");
     
     // On sépare en deux groupes
     const payoutsPending = allPayouts.filter(p => p.status === "en_attente");
     // en_cours = virement envoyé, issue en attente de confirmation NGSER
     // (réponse ambiguë/timeout). Visible dans l'historique, NE PAS relancer.
     const payoutsHistory = allPayouts.filter(p => p.status === "paye" || p.status === "en_cours");

     // 1. Mise à jour des "En attente"
     document.getElementById("payouts-badge").textContent = payoutsPending.length;
     if (!payoutsPending.length) {
       listPending.innerHTML =
         '<div class="card p-6 text-center text-gray-400 text-sm">Aucun retrait en attente</div>';
     } else {
       listPending.innerHTML = payoutsPending
         .map(
           (p) => `
       <div class="card p-5 flex justify-between items-center gap-4">
         <div>
           <p class="font-black text-gray-900">${_btEscapeHtml(p.org_name) || "Organisateur"}</p>
           <div class="flex items-center gap-2 mt-1">
             ${p.kind === "avance" ? '<span class="badge" style="background:#eff6ff;color:#1d4ed8" title="Avant l\'événement : recontrôlée au virement">Avance</span>' : ""}
             <span class="text-sm font-bold text-green-700">${(p.amount || 0).toLocaleString()} FCFA</span>
             <span class="text-[10px] text-gray-400 uppercase font-bold">Événement #${p.event_id}</span>
           </div>
           <p class="text-xs text-gray-400 mt-1">Orange Money : ${_btEscapeHtml(p.phone_number) || "Non renseigné"}</p>
         </div>
         <button data-on-click="validerRetrait(${Number(p.id)}, ${Number(p.amount) || 0}, ${_btEscapeHtml(JSON.stringify(p.phone_number || ""))}, ${p.kind === "avance"})"
                 class="action-btn btn-primary text-xs flex-shrink-0">
           Valider le paiement
         </button>
         <button data-on-click="refuserRetrait(${Number(p.id)})" class="action-btn text-xs flex-shrink-0" style="background:#fef2f2;color:#b91c1c">
           Refuser
         </button>
       </div>
     `
         ).join("");
     }

     // 2. Mise à jour de "l'Historique"
     if (!payoutsHistory.length) {
       listHistory.innerHTML =
         '<tr><td colspan="6"><div class="empty-state"><span class="material-symbols-outlined">receipt_long</span>Aucun historique</div></td></tr>';
     } else {
       listHistory.innerHTML = payoutsHistory
         .map(
           (p) => `
       <tr>
         <td><span class="text-xs text-gray-400">${new Date(p.created_at).toLocaleDateString("fr-FR")}</span></td>
         <td><span class="font-bold text-gray-900 text-sm">${_btEscapeHtml(p.org_name) || "Organisateur"}</span></td>
         <td><span class="text-xs font-bold text-gray-500">Événement #${p.event_id}</span></td>
         <td><span class="text-sm font-bold text-gray-500">${(p.amount || 0).toLocaleString()} FCFA</span>${p.kind === "avance" ? ' <span class="text-[10px] font-bold text-blue-700">AVANCE</span>' : ""}</td>
         <td><span class="text-xs font-mono text-gray-500">${_btEscapeHtml(p.phone_number) || "—"}</span></td>
         <td>${p.status === "en_cours"
           ? '<span class="badge flex items-center gap-1 w-max" style="background:#fef3c7;color:#92400e" title="Vérification NGSER automatique (cron). Ne pas relancer."><span class="material-symbols-outlined text-[12px]">hourglass_top</span> En cours</span>'
           : '<span class="badge badge-green flex items-center gap-1 w-max"><span class="material-symbols-outlined text-[12px]">check_circle</span> Payé</span>'}</td>
       </tr>
     `
         ).join("");
     }
   } catch (e) {
     listPending.innerHTML = '<div class="text-center text-red-500 text-sm py-8">Erreur de chargement</div>';
     if(listHistory) listHistory.innerHTML = '<tr><td colspan="6" class="text-center text-red-500 text-sm py-8">Erreur de chargement</td></tr>';
   }
 }

 // Lot J : refus motivé d'une demande en attente (aucun virement) ; l'organisateur reçoit le motif
 async function refuserRetrait(id) {
   const motif = prompt("Motif du refus (envoyé à l'organisateur, 5 caractères au moins) :");
   if (motif === null) return;
   if (motif.trim().length < 5) { btToast("Motif trop court.", "error"); return; }
   try {
     await btApi.post(`/admin/payouts/${id}/reject`, { reason: motif.trim() });
     btToast("Demande refusée, organisateur prévenu.", "success");
     loadFinance();
   } catch (e) { btToast(e.message || "Erreur", "error"); }
 }

 async function validerRetrait(id, amount, phone, avance) {
   if (
     !confirm(
       `Confirmer l'envoi RÉEL de ${amount.toLocaleString()} FCFA au ${phone || "numéro de l'organisateur"} via Orange Money ?` +
       (avance ? "\n\nAVANCE SUR RECETTES : versée AVANT l'événement. En cas d'annulation, GoEvent rembourse les acheteurs et récupère l'avance auprès de l'organisateur." : "")
     )
   )
     return;
     
   try {
     // 1. Notification de patience
     if (typeof btToast === "function") btToast("Création de la session NGSER...", "info");
     
     // 2. Appel au serveur qui déclenche le retrait
     const response = await btApi.post(`/admin/payouts/${id}/validate`, {});
     
     // 3. Succès ! On vérifie si NGSER nous a donné un lien à ouvrir
     if (response.payment_url) {
         if (typeof btToast === "function") btToast("Redirection vers NGSER pour finaliser...", "success");
         // Ouvre la page de validation NGSER dans un nouvel onglet
         window.open(response.payment_url, "_blank", "noopener");
     } else {
         if (typeof btToast === "function") btToast(response.message || "Versement validé", "success");
     }
     
     loadFinance(); // Rafraîchit la liste
     
   } catch (e) {
     // 4. En cas d'erreur (fonds insuffisants, faux numéro, réponse ambiguë)
     btToast(e.message || "Erreur lors du transfert", "error");
     loadFinance(); // le statut a pu passer en_cours côté serveur
   }
 }

 // ── PARTENAIRES ─────────────────────────────────────────────
 async function loadPartners() {
   const list = document.getElementById("partners-list");
   try {
     const partners = await btApi.get("/admin/partners");
     document.getElementById("partners-count").textContent =
       `${partners.length} demandes`;
     if (!partners.length) {
       list.innerHTML =
         '<div class="card p-6 text-center text-gray-400 text-sm">Aucune demande partenaire</div>';
       return;
     }
     const statusBadge = (s) => {
       if (s === "traite")
         return '<span class="badge badge-green">Traité</span>';
       if (s === "rejete")
         return '<span class="badge badge-red">Rejeté</span>';
       return '<span class="badge badge-yellow">Nouveau</span>';
     };
     list.innerHTML = partners
       .map(
         (p) => `
     <div class="card p-5">
       <div class="flex justify-between items-start gap-4 mb-3">
         <div>
           <p class="font-black text-gray-900">${_btEscapeHtml(p.company_name)}</p>
           <p class="text-xs text-gray-500 mt-1">${_btEscapeHtml(p.partnership_type)}</p>
         </div>
         ${statusBadge(p.status)}
       </div>
       <p class="text-sm text-gray-600 mb-3 leading-relaxed">${_btEscapeHtml(p.message)}</p>
       <div class="flex flex-wrap items-center gap-3">
         <span class="text-xs text-gray-400 flex items-center gap-1">
           <span class="material-symbols-outlined text-sm">email</span>${_btEscapeHtml(p.email)}
         </span>
         <span class="text-xs text-gray-400 flex items-center gap-1">
           <span class="material-symbols-outlined text-sm">phone</span>${_btEscapeHtml(p.phone)}
         </span>
         ${
           p.status === "nouveau"
             ? `
           <div class="flex gap-2 ml-auto">
             <button data-on-click="updatePartner(${p.id}, 'traite')" class="action-btn btn-success text-xs">Marquer traité</button>
             <button data-on-click="updatePartner(${p.id}, 'rejete')" class="action-btn btn-danger text-xs">Rejeter</button>
           </div>
         `
             : ""
         }
       </div>
     </div>
   `,
       )
       .join("");
   } catch (e) {
     list.innerHTML =
       '<div class="text-center text-red-500 text-sm py-8">Erreur de chargement</div>';
   }
 }

 async function updatePartner(id, status) {
   try {
     await btApi.put(`/admin/partners/${id}`, { status });
     btToast("Demande mise à jour", "success");
     loadPartners();
   } catch (e) {
     btToast(e.message, "error");
   }
 }

 // ═══════════════════════════════════════════════════════════════
 // GESTION STAFF (Commit 8.6.b)
 // ═══════════════════════════════════════════════════════════════
 
 let staffEditId = null;  // null = création, sinon édition
 
 async function loadStaff() {
     const tbody = document.getElementById("staff-tbody");
     try {
         const list = await btApi.get("/admin/staff");
         if (!list.length) {
             tbody.innerHTML = '<tr><td colspan="9"><div class="empty-state"><span class="material-symbols-outlined">badge</span><p class="font-bold text-gray-400 mt-2">Aucun employé créé</p><p class="text-sm text-gray-400 mt-1">Cliquez sur "Nouvel employé" pour commencer.</p></div></td></tr>';
             return;
         }
 
         const labelFn = (fn) => {
             if (fn === "commercial") return '<span class="badge badge-blue">Commercial</span>';
             if (fn === "cm") return '<span class="badge" style="background:#ede9fe;color:#5b21b6">CM</span>';
             if (fn === "designer") return '<span class="badge" style="background:#fce7f3;color:#9d174d">Designer</span>';
             if (fn === "envoi") return '<span class="badge" style="background:#dcfce7;color:#166534">Envoi WhatsApp</span>';
             return '<span class="badge badge-gray">—</span>';
         };
 
         tbody.innerHTML = list.map(s => `
             <tr>
                 <td>
                     <div class="flex items-center gap-3">
                         <div class="w-8 h-8 rounded-full bg-green-50 text-green-700 flex items-center justify-center text-xs font-black flex-shrink-0">
                             ${_btEscapeHtml((s.full_name || "U").slice(0, 2).toUpperCase())}
                         </div>
                         <span class="font-bold text-gray-900 text-sm">${_btEscapeHtml(s.full_name)}</span>
                     </div>
                 </td>
                 <td><span class="text-xs font-mono">${_btEscapeHtml(s.phone_number)}</span></td>
                 <td>${labelFn(s.staff_function)}${s.must_change_pin ? ' <span class="badge" style="background:#fef3c7;color:#854d0e" title="PIN provisoire pas encore remplacé">PIN provisoire</span>' : ''}${s.is_2fa_enabled ? ' <span class="badge badge-green" title="Double authentification active">2FA</span>' : ' <span class="badge badge-gray" title="Double authentification pas encore activée">Sans 2FA</span>'}</td>
                 <td><span class="text-xs font-mono font-bold">${_btEscapeHtml(s.sales_code) || "—"}</span></td>
                 <td><span class="text-xs font-bold">${s.commission_rate !== null && s.commission_rate !== undefined ? Math.round(s.commission_rate * 100) + ' %' : '—'}</span></td>
                 <td><span class="text-xs text-gray-500">${_btEscapeHtml(s.email) || "—"}</span></td>
                 <td><span class="text-xs text-gray-400">${new Date(s.created_at).toLocaleDateString("fr-FR")}</span></td>
                 <td><span class="badge ${s.is_active ? 'badge-green' : 'badge-gray'}">${s.is_active ? 'Actif' : 'Désactivé'}</span></td>
                 <td>
                     <div class="flex gap-2 flex-wrap">
                         <button data-on-click="openStaffModal(${s.id})" class="action-btn text-xs" style="background:#f3f4f6;color:#374151">Modifier</button>
                         <button data-on-click="showUserSessions(${Number(s.id)}, ${_btEscapeHtml(JSON.stringify(s.full_name || ""))})" class="action-btn text-xs" style="background:#f3f4f6;color:#374151" title="Sessions ouvertes">Appareils</button>
                         <button data-on-click="resetStaffPin(${Number(s.id)}, ${_btEscapeHtml(JSON.stringify(s.full_name || ""))}, ${_btEscapeHtml(JSON.stringify(s.phone_number || ""))})" class="action-btn text-xs" style="background:#fef3c7;color:#854d0e">Reset PIN</button>
                         ${s.is_2fa_enabled ? `<button data-on-click="resetStaff2fa(${Number(s.id)}, ${_btEscapeHtml(JSON.stringify(s.full_name || ""))})" class="action-btn text-xs" style="background:#ede9fe;color:#5b21b6" title="Téléphone perdu ou changé">Réinit. 2FA</button>` : ""}
                         ${s.staff_function === "commercial" ? `<button data-on-click="transferStaff(${Number(s.id)}, ${_btEscapeHtml(JSON.stringify(s.full_name || ""))})" class="action-btn text-xs" style="background:#e0f2fe;color:#075985">Transférer</button>` : ""}
                         ${s.is_active ? `<button data-on-click="toggleStaff(${s.id}, true)" class="action-btn btn-danger text-xs">Désactiver</button>` : `<button data-on-click="toggleStaff(${s.id}, false)" class="action-btn btn-success text-xs">Réactiver</button>`}
                     </div>
                 </td>
             </tr>
         `).join("");
     } catch (e) {
         tbody.innerHTML = `<tr><td colspan="9" class="text-center text-red-500 py-8 text-sm">${_btEscapeHtml(e.message || 'Erreur de chargement')}</td></tr>`;
     }
 }
 
 function openStaffModal(id) {
     staffEditId = id || null;
     document.getElementById("staff-error").textContent = "";
     document.getElementById("staff-modal-title").textContent = id ? "Modifier l'employé" : "Nouvel employé";
     document.getElementById("btn-staff-submit").textContent = id ? "Enregistrer" : "Créer";
 
     // Reset des champs
     document.getElementById("staff-name").value = "";
     document.getElementById("staff-phone").value = "";
     document.getElementById("staff-email").value = "";
     document.getElementById("staff-function").value = "commercial";
     document.getElementById("staff-rate").value = "";
     document.getElementById("staff-code").value = "";
     syncStaffCode();
 
     // En édition : phone désactivé, PIN géré par « Reset PIN »
     const pinWrapper = document.getElementById("staff-pin-wrapper");
     if (id) {
         document.getElementById("staff-phone").disabled = true;
         pinWrapper.style.display = "none";
         // Préremplir depuis la table
         btApi.get("/admin/staff").then(list => {
             const s = list.find(x => x.id === id);
             if (!s) return;
             document.getElementById("staff-name").value = s.full_name || "";
             document.getElementById("staff-phone").value = s.phone_number || "";
             document.getElementById("staff-email").value = s.email || "";
             document.getElementById("staff-function").value = s.staff_function || "commercial";
             document.getElementById("staff-rate").value = s.commission_rate !== null && s.commission_rate !== undefined ? Math.round(s.commission_rate * 100) : "";
             document.getElementById("staff-code").value = s.sales_code || "";
             syncStaffCode();
         });
     } else {
         document.getElementById("staff-phone").disabled = false;
         pinWrapper.style.display = "";
     }
 
     document.getElementById("staff-modal").classList.remove("hidden");
 }
 
 function syncStaffCode() {
     const fn = document.getElementById("staff-function").value;
     document.getElementById("staff-code-wrapper").style.display = fn === "commercial" ? "" : "none";
 }
 document.addEventListener("DOMContentLoaded", () => {
     const f = document.getElementById("staff-function");
     if (f) f.addEventListener("change", syncStaffCode);
 });
 
 function closeStaffModal() {
     document.getElementById("staff-modal").classList.add("hidden");
     staffEditId = null;
 }
 
 async function submitStaff() {
     const errEl = document.getElementById("staff-error");
     errEl.textContent = "";
 
     const name = document.getElementById("staff-name").value.trim();
     const phone = document.getElementById("staff-phone").value.trim();
     const email = document.getElementById("staff-email").value.trim();
     const fn = document.getElementById("staff-function").value;
     const rateRaw = document.getElementById("staff-rate").value.trim();
     const rate = rateRaw === "" ? null : parseFloat(rateRaw) / 100;
     const code = document.getElementById("staff-code").value.trim().toUpperCase();
     if (code && !/^[A-Z0-9-]{1,20}$/.test(code)) { errEl.textContent = "Code commercial : lettres, chiffres et tirets (20 max)"; return; }
 
     if (!name || name.length < 2) { errEl.textContent = "Nom requis (2 caractères min)"; return; }
     if (rate !== null && (isNaN(rate) || rate < 0 || rate > 1)) { errEl.textContent = "Commission entre 0 et 100"; return; }
 
     const btn = document.getElementById("btn-staff-submit");
     const origText = btn.textContent;
     btn.disabled = true;
     btn.textContent = "Envoi...";
 
     try {
         if (staffEditId) {
             // Édition (PATCH)
             const body = {
                 full_name: name,
                 email: email || null,
                 staff_function: fn,
                 commission_rate: rate,
             };
             if (fn === "commercial") body.sales_code = code || null;
             await btApi.patch(`/admin/staff/${staffEditId}`, body);
             btToast("Employé mis à jour", "success");
         } else {
             // Création (POST)
             if (!phone.match(/^\+236\d{8}$/)) { errEl.textContent = "Téléphone au format +236XXXXXXXX"; btn.disabled = false; btn.textContent = origText; return; }
             const body = {
                 full_name: name,
                 phone_number: phone,
                 email: email || null,
                 staff_function: fn,
                 commission_rate: rate,
                 sales_code: fn === "commercial" ? (code || null) : null,
             };
             const created = await btApi.post("/admin/staff", body);
             btToast("Employé créé", "success");
             showPinModal(created.id, created.full_name, created.phone_number, created.temporary_pin, created.welcome_text, "Compte créé : PIN provisoire");
         }
         closeStaffModal();
         loadStaff();
     } catch (e) {
         errEl.textContent = e.message || "Erreur";
     } finally {
         btn.disabled = false;
         btn.textContent = origText;
     }
 }
 
 async function toggleStaff(id, isActive) {
     const action = isActive ? "désactiver" : "réactiver";
     const hint = isActive ? "\n\nCommercial : transférez d'abord son portefeuille (bouton « Transférer ») ; ses commissions acquises restent dues." : "";
     if (!confirm(`Confirmer : ${action} cet employé ?${hint}`)) return;
     try {
         if (isActive) {
             await btApi.delete(`/admin/staff/${id}`);
         } else {
             await btApi.patch(`/admin/staff/${id}`, { is_active: true });
         }
         btToast(`Employé ${action === "désactiver" ? "désactivé" : "réactivé"}`, "success");
         loadStaff();
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     }
 }
 
 // Appareils connectés d'un compte (incident : compte compromis, téléphone volé) — admin
 async function showUserSessions(id, name) {
     const ov = btModal('<h3>Appareils connectés — ' + _btEscapeHtml(name) + '</h3><div id="us-list" class="text-sm text-gray-500">Chargement…</div>' +
         '<div class="bt-g2" style="margin-top:16px"><button type="button" class="bt-btn-outline" id="us-close">Fermer</button>' +
         '<button type="button" class="bt-btn-primary" id="us-all" style="background:#b91c1c">Tout déconnecter</button></div>');
     const box = ov.querySelector("#us-list");
     ov.querySelector("#us-close").addEventListener("click", () => ov.remove());
     async function load() {
         try {
             const list = await btApi.get(`/admin/users/${id}/sessions`);
             box.innerHTML = btSessionsHtml(list);
             box.querySelectorAll("[data-sid]").forEach((b) => b.addEventListener("click", async () => {
                 b.disabled = true;
                 try { await btApi.delete(`/admin/users/${id}/sessions/${encodeURIComponent(b.getAttribute("data-sid"))}`); btToast("Session fermée"); load(); }
                 catch (e) { b.disabled = false; btToast(e.message || "Erreur", "error"); }
             }));
         } catch (e) { box.textContent = e.message || "Erreur"; }
     }
     ov.querySelector("#us-all").addEventListener("click", async () => {
         if (!confirm(`Fermer toutes les sessions de ${name} ? Il/elle devra se reconnecter.`)) return;
         try { const r = await btApi.post(`/admin/users/${id}/sessions/revoke-all`, {}); btToast(`${r.revoked || 0} session(s) fermée(s)`); load(); }
         catch (e) { btToast(e.message || "Erreur", "error"); }
     });
     load();
 }

 // Téléphone perdu / changé : 2FA remise à zéro, sessions fermées, réactivation à la prochaine connexion
 async function resetStaff2fa(id, name) {
     if (!confirm(`Réinitialiser la double authentification de ${name} ?\nSes sessions seront fermées ; elle la réactivera (nouveau QR code) à sa prochaine connexion.`)) return;
     try {
         const r = await btApi.post(`/admin/staff/${id}/reset-2fa`, {});
         btToast(r.message || "Double authentification réinitialisée", "success");
         if (typeof loadStaff === "function") loadStaff();
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     }
 }

 async function resetStaffPin(id, name, phone) {
     if (!confirm(`Générer un nouveau PIN pour ${name} ?\nL'ancien PIN ne fonctionnera plus.`)) return;
     try {
         const resp = await btApi.post(`/admin/staff/${id}/reset-pin`, {});
         showPinModal(id, name, phone, resp.temporary_pin, resp.welcome_text, "PIN provisoire généré");
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     }
 }
 
 // PIN provisoire + fiche de bienvenue : gardés en mémoire le temps de la modale, jamais stockés
 let pinModalState = null;
 function showPinModal(id, name, phone, pin, welcome, title) {
     pinModalState = { id: id, pin: pin, welcome: welcome || "" };
     document.getElementById("pin-modal-title").textContent = title || "PIN provisoire généré";
     document.getElementById("pin-modal-name").textContent = name;
     document.getElementById("pin-modal-phone").textContent = phone;
     document.getElementById("pin-modal-code").textContent = pin;
     document.getElementById("pin-modal").classList.remove("hidden");
 }
 function copyWelcome() {
     if (!pinModalState) return;
     navigator.clipboard.writeText(pinModalState.welcome).then(() => btToast("Texte copié : collez-le dans WhatsApp", "success"))
         .catch(() => window.prompt("Copiez :", pinModalState.welcome));
 }
 async function downloadWelcomePdf() {
     if (!pinModalState) return;
     const btn = document.getElementById("pin-modal-pdf");
     btn.disabled = true;
     try {
         const res = await btFetchRaw("/admin/staff/" + pinModalState.id + "/welcome.pdf", {
             method: "POST", headers: { "Content-Type": "application/json" },
             body: JSON.stringify({ pin: pinModalState.pin }),
         });
         if (!res) return;
         if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.detail || "Erreur " + res.status); }
         const url = URL.createObjectURL(await res.blob());
         const a = document.createElement("a");
         a.href = url; a.download = "goevent-bienvenue.pdf"; document.body.appendChild(a); a.click(); a.remove();
         setTimeout(() => URL.revokeObjectURL(url), 2000);
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     } finally {
         btn.disabled = false;
     }
 }
 async function transferStaff(id, name) {
     let sellers = [];
     try { sellers = (await btApi.get("/admin/sales/sellers")).sellers.filter(x => x.id !== id && x.is_active); } catch (e) {}
     const choices = ["0 — Administration (vous)"].concat(sellers.map(x => x.id + " — " + x.full_name + (x.sales_code ? " (" + x.sales_code + ")" : "")));
     const pick = window.prompt("Transférer le portefeuille de " + name + " (devis non convertis et événements privés) vers :\n" + choices.join("\n") + "\n\nTapez le numéro :", "0");
     if (pick === null) return;
     const toId = parseInt(pick, 10);
     if (isNaN(toId) || (toId !== 0 && !sellers.some(x => x.id === toId))) { btToast("Choix invalide", "error"); return; }
     if (!confirm("Confirmer le transfert ? Les ventes déjà réalisées et leurs commissions restent à " + name + ".")) return;
     try {
         const r = await btApi.post("/admin/staff/" + id + "/transfer", { to_user_id: toId || null });
         btToast(r.quotes + " devis et " + r.events + " événement(s) transférés", "success");
     } catch (e) { btToast(e.message || "Erreur", "error"); }
 }
 // ── Changement obligatoire du PIN provisoire (connexion via login.html → admin.html) ──
 function showForcedPinChange() {
     const box = document.getElementById("force-pin");
     box.classList.remove("hidden");
     box.classList.add("flex");
     document.getElementById("fp-old").focus();
     document.getElementById("force-pin-form").onsubmit = async (e) => {
         e.preventDefault();
         const oldPin = document.getElementById("fp-old").value.trim();
         const p1 = document.getElementById("fp-new").value.trim();
         const p2 = document.getElementById("fp-new2").value.trim();
         const err = document.getElementById("fp-error");
         const btn = document.getElementById("fp-btn");
         err.textContent = "";
         if (!/^\d{6}$/.test(p1)) { err.textContent = "Le code PIN doit contenir 6 chiffres."; return; }
         if (p1 !== p2) { err.textContent = "Les deux codes ne sont pas identiques."; return; }
         btn.disabled = true;
         try {
             await btApi.put("/auth/pin", { old_pin: oldPin, new_pin: p1 });
             const u = btAuth.getUser() || {};
             u.must_change_pin = false;
             btAuth.save(btAuth.getToken(), null, u);
             window.location.reload();
         } catch (ex) {
             err.textContent = ex.message || "Erreur";
             btn.disabled = false;
         }
     };
 }

 function closePinModal() {
     document.getElementById("pin-modal").classList.add("hidden");
     document.getElementById("pin-modal-code").textContent = "----";
     pinModalState = null;
     loadStaff();
 }
 
 function copyPin() {
     const code = document.getElementById("pin-modal-code").textContent;
     navigator.clipboard.writeText(code).then(() => btToast("PIN copié", "success"));
 }
 
 // ═══════════════════════════════════════════════════════════════
 // CONTRATS RÉGIE PUB (Commit 8.6.c)
 // ═══════════════════════════════════════════════════════════════
 
 let allContracts = [];
 let contractEditId = null;
 let contractFilter = "all";
 
 async function loadContracts() {
     const tbody = document.getElementById("contracts-tbody");
     try {
         allContracts = await btApi.get("/admin/ads/contracts");
         renderContractStats(allContracts);
         renderContracts();
     } catch (e) {
         tbody.innerHTML = `<tr><td colspan="7" class="text-center text-red-500 py-8 text-sm">${_btEscapeHtml(e.message || 'Erreur')}</td></tr>`;
     }
 }
 
 function renderContractStats(list) {
     const now = new Date();
     let active = 0, pending = 0, billed = 0, unpaid = 0;
     list.forEach(c => {
         if (c.status === "active") active++;
         if (c.status === "pending") pending++;
         billed += c.amount_fcfa || 0;
         if (c.payment_status !== "paid") unpaid += (c.amount_fcfa || 0) - (c.paid_amount || 0);
     });
     document.getElementById("ctr-stat-active").textContent = active;
     document.getElementById("ctr-stat-pending").textContent = pending;
     document.getElementById("ctr-stat-billed").textContent = billed.toLocaleString("fr-FR") + " F";
     document.getElementById("ctr-stat-unpaid").textContent = unpaid.toLocaleString("fr-FR") + " F";
 }
 
 function filterContracts(status) {
     contractFilter = status;
     ["all","active","pending","expired","cancelled"].forEach(s => {
         const btn = document.getElementById("cf-" + s);
         if (!btn) return;
         if (s === status) {
             btn.className = "action-btn btn-primary text-xs";
         } else {
             const colors = {
                 all: "background:#f3f4f6;color:#374151",
                 active: "background:#d1fae5;color:#065f46",
                 pending: "background:#fef9c3;color:#854d0e",
                 expired: "background:#f3f4f6;color:#374151",
                 cancelled: "background:#fee2e2;color:#991b1b",
             };
             btn.className = "action-btn text-xs";
             btn.setAttribute("style", colors[s]);
         }
     });
     renderContracts();
 }
 
 function renderContracts() {
     const tbody = document.getElementById("contracts-tbody");
     const list = contractFilter === "all" ? allContracts : allContracts.filter(c => c.status === contractFilter);
 
     if (!list.length) {
         tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><span class="material-symbols-outlined">handshake</span><p class="font-bold text-gray-400 mt-2">Aucun contrat</p></div></td></tr>';
         return;
     }
 
     const statusBadge = (s) => {
         if (s === "active") return '<span class="badge badge-green">Actif</span>';
         if (s === "pending") return '<span class="badge badge-yellow">En attente</span>';
         if (s === "expired") return '<span class="badge badge-gray">Expiré</span>';
         if (s === "cancelled") return '<span class="badge badge-red">Annulé</span>';
         return '<span class="badge badge-gray">—</span>';
     };
     const paymentBadge = (p) => {
         if (p === "paid") return '<span class="badge badge-green">Payé</span>';
         if (p === "partial") return '<span class="badge badge-yellow">Partiel</span>';
         return '<span class="badge badge-red">Impayé</span>';
     };
     const fmtDate = (d) => d ? new Date(d).toLocaleDateString("fr-FR") : "—";
 
     tbody.innerHTML = list.map(c => `
         <tr>
             <td><span class="font-bold text-gray-900 text-sm">${_btEscapeHtml(c.sponsor_name)}</span></td>
             <td>
                 <div class="text-xs text-gray-500">
                     ${c.sponsor_contact ? `<div>${_btEscapeHtml(c.sponsor_contact)}</div>` : ''}
                     ${c.sponsor_phone ? `<div class="font-mono">${_btEscapeHtml(c.sponsor_phone)}</div>` : ''}
                     ${c.sponsor_email ? `<div>${_btEscapeHtml(c.sponsor_email)}</div>` : ''}
                 </div>
             </td>
             <td><span class="text-xs text-gray-500">${fmtDate(c.start_date)}<br>→ ${fmtDate(c.end_date)}</span></td>
             <td>
                 <div class="text-xs">
                     <div class="font-bold text-gray-900">${(c.amount_fcfa || 0).toLocaleString("fr-FR")} F</div>
                     ${c.paid_amount > 0 ? `<div class="text-green-600">Reçu : ${c.paid_amount.toLocaleString("fr-FR")}</div>` : ''}
                 </div>
             </td>
             <td>${paymentBadge(c.payment_status)}</td>
             <td>${statusBadge(c.status)}</td>
             <td>
                 <div class="flex gap-2 flex-wrap">
                     <button data-on-click="openContractModal(${c.id})" class="action-btn text-xs" style="background:#f3f4f6;color:#374151">Modifier</button>
                     <button data-on-click="deleteContract(${c.id})" class="action-btn btn-danger text-xs">Suppr.</button>
                 </div>
             </td>
         </tr>
     `).join("");
 }
 
 function openContractModal(id) {
     contractEditId = id || null;
     document.getElementById("contract-error").textContent = "";
     document.getElementById("contract-modal-title").textContent = id ? "Modifier le contrat" : "Nouveau contrat";
     document.getElementById("btn-contract-submit").textContent = id ? "Enregistrer" : "Créer";
     document.getElementById("ctr-pricing-hint").style.display = id ? "none" : "";
 
     // Reset
     ["ctr-sponsor","ctr-phone","ctr-email","ctr-contact","ctr-start","ctr-end","ctr-amount","ctr-paid","ctr-notes"].forEach(k => document.getElementById(k).value = "");
     document.getElementById("ctr-status").value = "pending";
     document.getElementById("ctr-payment").value = "unpaid";
 
     if (id) {
         const c = allContracts.find(x => x.id === id);
         if (c) {
             document.getElementById("ctr-sponsor").value = c.sponsor_name || "";
             document.getElementById("ctr-phone").value = c.sponsor_phone || "";
             document.getElementById("ctr-email").value = c.sponsor_email || "";
             document.getElementById("ctr-contact").value = c.sponsor_contact || "";
             document.getElementById("ctr-start").value = c.start_date ? c.start_date.split("T")[0] : "";
             document.getElementById("ctr-end").value = c.end_date ? c.end_date.split("T")[0] : "";
             document.getElementById("ctr-amount").value = c.amount_fcfa || "";
             document.getElementById("ctr-paid").value = c.paid_amount || "";
             document.getElementById("ctr-status").value = c.status || "pending";
             document.getElementById("ctr-payment").value = c.payment_status || "unpaid";
             document.getElementById("ctr-notes").value = c.notes || "";
         }
     }
 
     document.getElementById("contract-modal").classList.remove("hidden");
 }
 
 function closeContractModal() {
     document.getElementById("contract-modal").classList.add("hidden");
     contractEditId = null;
 }
 
 // Boutons de tarif rapide (tarif en vigueur lu par admin-cms.js, sinon valeur par défaut)
function applySlotPricing(days, code, fallback) {
     applyPricing(days, typeof window._slotPrice === "function" ? window._slotPrice(code, fallback) : fallback);
}

function applyPricing(days, amount) {
     const start = document.getElementById("ctr-start").value;
     const base = start ? new Date(start) : new Date();
     const end = new Date(base);
     end.setDate(end.getDate() + days);
     if (!start) document.getElementById("ctr-start").value = base.toISOString().split("T")[0];
     document.getElementById("ctr-end").value = end.toISOString().split("T")[0];
     document.getElementById("ctr-amount").value = amount;
 }
 
 async function submitContract() {
     const errEl = document.getElementById("contract-error");
     errEl.textContent = "";
 
     const sponsor = document.getElementById("ctr-sponsor").value.trim();
     const start = document.getElementById("ctr-start").value;
     const end = document.getElementById("ctr-end").value;
     const amount = parseFloat(document.getElementById("ctr-amount").value) || 0;
     const paid = parseFloat(document.getElementById("ctr-paid").value) || 0;
 
     if (sponsor.length < 2) { errEl.textContent = "Annonceur requis"; return; }
     if (!start || !end) { errEl.textContent = "Dates de début et fin requises"; return; }
     if (new Date(end) <= new Date(start)) { errEl.textContent = "La fin doit être après le début"; return; }
     if (amount < 0) { errEl.textContent = "Montant invalide"; return; }
 
     const body = {
         sponsor_name: sponsor,
         sponsor_contact: document.getElementById("ctr-contact").value.trim() || null,
         sponsor_phone: document.getElementById("ctr-phone").value.trim() || null,
         sponsor_email: document.getElementById("ctr-email").value.trim() || null,
         amount_fcfa: amount,
         paid_amount: paid,
         start_date: start + "T00:00:00",
         end_date: end + "T23:59:59",
         status: document.getElementById("ctr-status").value,
         payment_status: document.getElementById("ctr-payment").value,
         notes: document.getElementById("ctr-notes").value.trim() || null,
     };
 
     const btn = document.getElementById("btn-contract-submit");
     const orig = btn.textContent;
     btn.disabled = true;
     btn.textContent = "Envoi...";
 
     try {
         if (contractEditId) {
             await btApi.patch(`/admin/ads/contracts/${contractEditId}`, body);
             btToast("Contrat mis à jour", "success");
         } else {
             await btApi.post("/admin/ads/contracts", body);
             btToast("Contrat créé", "success");
         }
         closeContractModal();
         loadContracts();
     } catch (e) {
         errEl.textContent = e.message || "Erreur";
     } finally {
         btn.disabled = false;
         btn.textContent = orig;
     }
 }
 
 async function deleteContract(id) {
     if (!confirm("Supprimer définitivement ce contrat ?\n(Impossible si une affiche y est liée)")) return;
     try {
         await btApi.delete(`/admin/ads/contracts/${id}`);
         btToast("Contrat supprimé", "success");
         loadContracts();
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     }
 }

 // ═══════════════════════════════════════════════════════════════
 // AFFICHES / SLIDES (Commit 8.6.d)
 // ═══════════════════════════════════════════════════════════════
 
 let allSlides = [];
 let slideEditId = null;
 let slideFilter = "all";
 let slideImageBase64 = "";
 
 async function loadSlides() {
     const grid = document.getElementById("slides-grid");
     try {
         allSlides = await btApi.get("/admin/ads/slides");
         renderSlideStats(allSlides);
         renderSlides();
     } catch (e) {
         grid.innerHTML = `<div class="col-span-full text-center text-red-500 py-8 text-sm">${_btEscapeHtml(e.message || 'Erreur')}</div>`;
     }
 }
 
 function renderSlideStats(list) {
     const now = new Date();
     const inWindow = (s) => {
         if (!s.is_active) return false;
         if (s.starts_at && new Date(s.starts_at) > now) return false;
         if (s.ends_at && new Date(s.ends_at) < now) return false;
         return true;
     };
     const live = list.filter(inWindow);
     const liveAd = live.filter(s => s.type === "ad").length;
     const liveSys = live.filter(s => s.type === "system").length;
     const scheduled = list.filter(s => s.is_active && s.starts_at && new Date(s.starts_at) > now).length;
 
     document.getElementById("sl-stat-live").textContent = live.length;
     document.getElementById("sl-stat-scheduled").textContent = scheduled;
     document.getElementById("sl-stat-ad").textContent = liveAd + " / 4";
     document.getElementById("sl-stat-system").textContent = liveSys + " / 1";
 }
 
 function filterSlides(f) {
     slideFilter = f;
     ["all","ad","system","active"].forEach(s => {
         const btn = document.getElementById("sf-" + s);
         if (!btn) return;
         if (s === f) {
             btn.className = "action-btn btn-primary text-xs";
         } else {
             const colors = {
                 all: "background:#f3f4f6;color:#374151",
                 ad: "background:#dbeafe;color:#1e40af",
                 system: "background:#fef3c7;color:#92400e",
                 active: "background:#d1fae5;color:#065f46",
             };
             btn.className = "action-btn text-xs";
             btn.setAttribute("style", colors[s]);
         }
     });
     renderSlides();
 }
 
 function renderSlides() {
     const grid = document.getElementById("slides-grid");
     const now = new Date();
     let list = allSlides;
     if (slideFilter === "ad") list = list.filter(s => s.type === "ad");
     else if (slideFilter === "system") list = list.filter(s => s.type === "system");
     else if (slideFilter === "active") {
         list = list.filter(s => {
             if (!s.is_active) return false;
             if (s.starts_at && new Date(s.starts_at) > now) return false;
             if (s.ends_at && new Date(s.ends_at) < now) return false;
             return true;
         });
     }
 
     if (!list.length) {
         grid.innerHTML = '<div class="card p-6 empty-state col-span-full"><span class="material-symbols-outlined">view_carousel</span><p class="font-bold text-gray-400 mt-2">Aucune affiche</p></div>';
         return;
     }
 
     const isLive = (s) => {
         if (!s.is_active) return false;
         if (s.starts_at && new Date(s.starts_at) > now) return false;
         if (s.ends_at && new Date(s.ends_at) < now) return false;
         return true;
     };
     const fmt = (d) => d ? new Date(d).toLocaleDateString("fr-FR", {day:"2-digit", month:"short"}) : "—";
 
     grid.innerHTML = list.map(s => `
         <div class="card overflow-hidden flex flex-col">
             <div class="relative h-32 bg-gray-100">
                 ${s.image_url ? `<img src="${_btEscapeHtml(s.image_url)}" class="w-full h-full object-cover" />` : '<div class="w-full h-full flex items-center justify-center text-gray-300"><span class="material-symbols-outlined text-4xl">image</span></div>'}
                 ${isLive(s) ? '<div class="absolute top-2 left-2 bg-green-500 text-white text-[10px] font-black px-2 py-1 rounded-full flex items-center gap-1"><span class="w-1.5 h-1.5 bg-white rounded-full animate-pulse"></span>EN DIFFUSION</div>' : ''}
                 <div class="absolute top-2 right-2 ${s.type === 'system' ? 'bg-amber-500' : 'bg-blue-500'} text-white text-[10px] font-black px-2 py-1 rounded-full uppercase">${s.type === 'system' ? 'Système' : 'Pub'}</div>
             </div>
             <div class="p-4 flex-1 flex flex-col">
                 <h3 class="font-black text-sm text-gray-900 mb-1 line-clamp-2">${_btEscapeHtml(s.title)}</h3>
                 ${s.sponsor_name ? `<p class="text-[10px] text-gray-500 mb-2">${_btEscapeHtml(s.sponsor_name)}</p>` : '<p class="text-[10px] text-gray-400 mb-2">—</p>'}
                 <div class="text-[10px] text-gray-500 mb-3">
                     <div>${fmt(s.starts_at)} → ${fmt(s.ends_at)}</div>
                     <div>Position : ${s.position}</div>
                 </div>
                 <div class="mt-auto flex flex-wrap gap-1">
                     <button data-on-click="previewSlideById(${Number(s.id)})" class="action-btn text-[10px]" style="background:#ede9fe;color:#5b21b6">Aperçu</button>
                     <button data-on-click="openSlideModal(${s.id})" class="action-btn text-[10px]" style="background:#f3f4f6;color:#374151">Modifier</button>
                     <button data-on-click="toggleSlide(${s.id}, ${s.is_active})" class="action-btn text-[10px] ${s.is_active ? 'btn-danger' : 'btn-success'}">${s.is_active ? 'Désactiver' : 'Activer'}</button>
                     <button data-on-click="deleteSlide(${s.id})" class="action-btn btn-danger text-[10px]">Suppr.</button>
                 </div>
             </div>
         </div>
     `).join("");
 }
 
 function onSlideTypeChange() {
     const type = document.getElementById("sl-type").value;
     document.getElementById("sl-contract-wrapper").style.display = type === "ad" ? "" : "none";
 }
 
 async function loadContractsForSelect() {
     try {
         const list = await btApi.get("/admin/ads/contracts");
         const sel = document.getElementById("sl-contract");
         sel.innerHTML = '<option value="">Sélectionner un contrat...</option>' + list.map(c => `<option value="${c.id}">${_btEscapeHtml(c.sponsor_name)} — ${(c.amount_fcfa||0).toLocaleString("fr-FR")} F</option>`).join("");
         return list;
     } catch (e) { return []; }
 }
 
 async function openSlideModal(id) {
     slideEditId = id || null;
     slideImageBase64 = "";
     document.getElementById("slide-error").textContent = "";
     document.getElementById("slide-modal-title").textContent = id ? "Modifier l'affiche" : "Nouvelle affiche";
     document.getElementById("btn-slide-submit").textContent = id ? "Enregistrer" : "Créer";
 
     ["sl-title","sl-subtitle","sl-cta-text","sl-cta-link","sl-starts","sl-ends","sl-image-file"].forEach(k => document.getElementById(k).value = "");
     document.getElementById("sl-position").value = 0;
     document.getElementById("sl-type").value = "ad";
     document.getElementById("sl-active").checked = true;
     document.getElementById("sl-image-preview-wrap").classList.add("hidden");
     document.getElementById("sl-image-info").textContent = "Format hero : 1920×1080 recommandé. Compression auto à 1 Mo.";
 
     await loadContractsForSelect();
     onSlideTypeChange();
 
     if (id) {
         const s = allSlides.find(x => x.id === id);
         if (s) {
             document.getElementById("sl-type").value = s.type || "ad";
             document.getElementById("sl-position").value = s.position || 0;
             document.getElementById("sl-contract").value = s.ad_contract_id || "";
             document.getElementById("sl-title").value = s.title || "";
             document.getElementById("sl-subtitle").value = s.subtitle || "";
             document.getElementById("sl-cta-text").value = s.cta_text || "";
             document.getElementById("sl-cta-link").value = s.cta_link || "";
             document.getElementById("sl-starts").value = s.starts_at ? s.starts_at.substring(0,16) : "";
             document.getElementById("sl-ends").value = s.ends_at ? s.ends_at.substring(0,16) : "";
             document.getElementById("sl-active").checked = !!s.is_active;
             onSlideTypeChange();
             if (s.image_url) {
                 slideImageBase64 = s.image_url;
                 document.getElementById("sl-image-preview").src = s.image_url;
                 document.getElementById("sl-image-preview-wrap").classList.remove("hidden");
                 document.getElementById("sl-image-info").textContent = "Image actuelle conservée si non remplacée.";
             }
         }
     }
 
     document.getElementById("slide-modal").classList.remove("hidden");
 }
 
 function closeSlideModal() {
     document.getElementById("slide-modal").classList.add("hidden");
     slideEditId = null;
     slideImageBase64 = "";
 }
 
 async function onSlideImagePick(event) {
     const file = event.target.files[0];
     if (!file) return;
     const info = document.getElementById("sl-image-info");
     info.textContent = "Compression en cours...";
     try {
         if (typeof btCompressImage !== "function") {
             const r = new FileReader();
             r.onload = () => {
                 slideImageBase64 = r.result;
                 document.getElementById("sl-image-preview").src = slideImageBase64;
                 document.getElementById("sl-image-preview-wrap").classList.remove("hidden");
                 info.textContent = "Image chargée (sans compression — btCompressImage manquant).";
             };
             r.readAsDataURL(file);
             return;
         }
         const b64 = await btCompressImage(file);
         slideImageBase64 = b64;
         document.getElementById("sl-image-preview").src = b64;
         document.getElementById("sl-image-preview-wrap").classList.remove("hidden");
         const approxKb = Math.round((b64.length * 3 / 4) / 1024);
         info.textContent = `Compressée à ~${approxKb} Ko (max 1 Mo cible).`;
     } catch (e) {
         info.textContent = e.message || "Erreur compression";
         slideImageBase64 = "";
     }
 }
 
 async function submitSlide() {
     const errEl = document.getElementById("slide-error");
     errEl.textContent = "";
     const type = document.getElementById("sl-type").value;
     const title = document.getElementById("sl-title").value.trim();
     const contractId = document.getElementById("sl-contract").value;
 
     if (title.length < 2) { errEl.textContent = "Titre requis"; return; }
     if (!slideImageBase64) { errEl.textContent = "Image requise"; return; }
     if (type === "ad" && !contractId) { errEl.textContent = "Contrat lié obligatoire pour une slide commerciale"; return; }
 
     const starts = document.getElementById("sl-starts").value;
     const ends = document.getElementById("sl-ends").value;
     if (starts && ends && new Date(ends) <= new Date(starts)) { errEl.textContent = "Fin doit être après début"; return; }
 
     const body = {
         title: title,
         subtitle: document.getElementById("sl-subtitle").value.trim() || null,
         image_url: slideImageBase64,
         cta_text: document.getElementById("sl-cta-text").value.trim() || null,
         cta_link: document.getElementById("sl-cta-link").value.trim() || null,
         position: parseInt(document.getElementById("sl-position").value) || 0,
         is_active: document.getElementById("sl-active").checked,
         starts_at: starts ? starts + ":00" : null,
         ends_at: ends ? ends + ":00" : null,
         ad_contract_id: type === "ad" ? parseInt(contractId) : null,
     };
 
     const btn = document.getElementById("btn-slide-submit");
     const orig = btn.textContent;
     btn.disabled = true;
     btn.textContent = "Envoi...";
 
     try {
         if (slideEditId) {
             await btApi.patch(`/admin/ads/slides/${slideEditId}`, body);
             btToast("Affiche mise à jour", "success");
         } else {
             await btApi.post(`/admin/ads/slides?slide_type=${type}`, body);
             btToast("Affiche créée", "success");
         }
         closeSlideModal();
         loadSlides();
     } catch (e) {
         errEl.textContent = e.message || "Erreur";
     } finally {
         btn.disabled = false;
         btn.textContent = orig;
     }
 }
 
 async function toggleSlide(id, isActive) {
     try {
         await btApi.patch(`/admin/ads/slides/${id}`, { is_active: !isActive });
         btToast(isActive ? "Affiche désactivée" : "Affiche activée", "success");
         loadSlides();
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     }
 }
 
 async function deleteSlide(id) {
     if (!confirm("Supprimer définitivement cette affiche ?")) return;
     try {
         await btApi.delete(`/admin/ads/slides/${id}`);
         btToast("Affiche supprimée", "success");
         loadSlides();
     } catch (e) {
         btToast(e.message || "Erreur", "error");
     }
 }
 
 function previewSlide() {
     const data = {
         image_url: slideImageBase64,
         title: document.getElementById("sl-title").value.trim() || "Titre de l'affiche",
         subtitle: document.getElementById("sl-subtitle").value.trim(),
         cta_text: document.getElementById("sl-cta-text").value.trim(),
         cta_link: document.getElementById("sl-cta-link").value.trim(),
     };
     renderSlidePreview(data);
 }
 
 function previewSlideFromList(s) {
     renderSlidePreview(s);
 }
 
 // Lot 7 : plus d'objet sérialisé dans un onclick ; l'aperçu relit la diapositive par son id
 function previewSlideById(id) {
     const s = allSlides.find((x) => x.id === id);
     if (s) renderSlidePreview(s);
 }
 
 function closeSlidePreview() {
     document.getElementById("slide-preview-modal").classList.add("hidden");
 }
 
 function renderSlidePreview(s) {
     const cta = (s.cta_text && s.cta_link) ? `<a role="link" aria-disabled="true" style="display:inline-flex;align-items:center;gap:8px;margin-top:24px;padding:12px 28px;background:#9df6b9;color:#00210f;border-radius:9999px;font-weight:700;font-size:16px;text-decoration:none">${_btEscapeHtml(s.cta_text)} →</a>` : "";
     const sub = s.subtitle ? `<p style="font-size:18px;color:rgba(255,255,255,0.9);max-width:600px;margin-top:8px">${_btEscapeHtml(s.subtitle)}</p>` : "";
     document.getElementById("slide-preview-content").innerHTML = `
         ${s.image_url ? `<img src="${_btEscapeHtml(s.image_url)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:brightness(0.5)" />` : '<div style="position:absolute;inset:0;background:#03361e"></div>'}
         <div style="position:absolute;inset:0;background:linear-gradient(to top,#f9f9f9,transparent,transparent);opacity:0.9"></div>
         <div style="position:absolute;inset:0;display:flex;align-items:center;padding:64px;z-index:10">
             <div style="max-width:900px">
                 <h1 style="font-size:56px;font-weight:800;color:white;line-height:1.1;font-family:'Plus Jakarta Sans',sans-serif">${_btEscapeHtml(s.title)}</h1>
                 ${sub}
                 ${cta}
             </div>
         </div>
     `;
     document.getElementById("slide-preview-modal").classList.remove("hidden");
 }
 
 // ── ANNULATIONS ─────────────────────────────────────────────
 async function loadCancellations() {
   const list = document.getElementById("cancellations-list");
   list.innerHTML =
     '<div class="text-center py-8"><span class="material-symbols-outlined spin">sync</span></div>';

   try {
     const cancels = await btApi.get("/admin/cancellations");
     document.getElementById("cancellations-count").textContent =
       `${cancels.length} demandes`;

     if (!cancels.length) {
       list.innerHTML =
         '<div class="card p-6 text-center text-gray-400 text-sm">Aucune demande d\'annulation.</div>';
       return;
     }

     list.innerHTML = cancels
       .map(
         (c) => `
     <div class="card p-5 border-l-4 ${c.status === "traite" ? "border-green-500" : c.status === "rejete" ? "border-gray-300" : "border-red-500"}">
       <div class="flex justify-between items-start gap-4 mb-3">
         <div>
           <p class="font-black text-gray-900">${_btEscapeHtml(c.event_title)}</p>
           <p class="text-xs font-bold text-gray-500 mt-1 flex items-center gap-1">
             <span class="material-symbols-outlined text-[14px]">storefront</span> ${_btEscapeHtml(c.organizer_name)}
           </p>
         </div>
         <span class="badge ${c.status === "traite" ? "badge-green" : c.status === "rejete" ? "badge-gray" : "badge-red"}">
           ${c.status === "traite" ? "Acceptée" : c.status === "rejete" ? "Refusée" : "Urgent - En attente"}
         </span>
       </div>
       <div class="bg-red-50 p-4 rounded-xl mb-3 border border-red-100">
           <p class="text-[10px] font-bold text-red-600 uppercase tracking-widest mb-2">Raison détaillée (Min 100 caractères) :</p>
           <p class="text-sm text-gray-800 italic leading-relaxed">"${_btEscapeHtml(c.reason)}"</p>
       </div>
       ${c.status === "rejete" && c.admin_note ? `<p class="text-sm text-gray-600 mb-3"><b>Motif du refus :</b> ${_btEscapeHtml(c.admin_note)}</p>` : ""}
       ${
         c.status === "en_attente"
           ? `
       <div class="mt-4 pt-4 border-t border-red-100 flex justify-end gap-2 flex-wrap">
           <button data-on-click="refuserAnnulation(${c.id})" class="px-5 py-2.5 bg-gray-100 text-gray-700 font-bold rounded-xl hover:bg-gray-200 active:scale-95 transition-all flex items-center gap-2 text-sm">
               <span class="material-symbols-outlined text-[18px]">block</span>
               Refuser
           </button>
           <button data-on-click="approuverAnnulation(${c.id})" class="px-5 py-2.5 bg-red-600 text-white font-bold rounded-xl hover:bg-red-700 active:scale-95 transition-all flex items-center gap-2 text-sm shadow-md">
               <span class="material-symbols-outlined text-[18px]">delete_forever</span>
               Accepter : annuler et rembourser
           </button>
       </div>
       `
           : ""
       }
       <p class="text-[11px] font-bold text-gray-400 uppercase">
           Reçue le : ${new Date(c.created_at).toLocaleDateString("fr-FR")} à ${new Date(c.created_at).toLocaleTimeString("fr-FR")}
       </p>
     </div>
   `,
       )
       .join("");
   } catch (e) {
     list.innerHTML =
       '<div class="text-center text-red-500 text-sm py-8">Erreur de chargement des annulations</div>';
   }
 }
 async function refuserAnnulation(requestId) {
     const motif = prompt("Motif du refus (envoyé à l'organisateur, 5 caractères minimum) :");
     if (motif === null) return;
     if (motif.trim().length < 5) { btToast("Motif trop court.", "error"); return; }
     try {
         await btApi.post("/admin/cancellations/" + requestId + "/reject", { reason: motif.trim() });
         btToast("Demande refusée : l'organisateur est prévenu.", "success");
         loadCancellations();
     } catch (error) {
         btToast(error.message || "Erreur", "error");
     }
 }
 async function approuverAnnulation(requestId) {
     if (!confirm("⚠️ ATTENTION : Cela va annuler l'événement, créer les demandes de remboursement et notifier tous les acheteurs par email. Êtes-vous sûr ?")) return;
 
     try {
         const res = await btApi.post("/admin/cancellations/" + requestId + "/approve");
         btToast(`Annulation traitée. ${res.refunds_created} remboursement(s) à effectuer, ${res.emails_sent} email(s) envoyé(s).`, "success");
         loadCancellations();
         loadEvents();
     } catch (error) {
         btToast(error.message || "Erreur lors de l'annulation", "error");
     }
 }
 // ════════════════════════════════════════════════════════
 // GESTION DES FEEDBACKS
 // ════════════════════════════════════════════════════════
 async function loadFeedbacks() {
   const statusFilter = document.getElementById("fb-filter-status").value;
   const catFilter = document.getElementById("fb-filter-cat").value;
   const listEl = document.getElementById("feedbacks-list");

   listEl.innerHTML = '<div class="card p-6 empty-state"><span class="material-symbols-outlined text-gray-300">hourglass_empty</span><p class="font-bold text-gray-400 mt-2">Chargement...</p></div>';

   try {
     let url = "/admin/feedbacks?limit=100";
     if (statusFilter) url += "&status=" + encodeURIComponent(statusFilter);
     if (catFilter) url += "&category=" + encodeURIComponent(catFilter);

     const data = await btApi.get(url);

     document.getElementById("fb-stat-total").textContent = data.stats.total;
     document.getElementById("fb-stat-new").textContent = data.stats.nouveau;
     document.getElementById("fb-stat-read").textContent = data.stats.lu;
     document.getElementById("fb-stat-handled").textContent = data.stats.traite;
     document.getElementById("fb-stat-avg").textContent =
       data.stats.avg_rating !== null ? data.stats.avg_rating + " ⭐" : "—";

     const badge = document.getElementById("badge-feedbacks-new");
     if (badge) {
       if (data.stats.nouveau > 0) {
         badge.textContent = data.stats.nouveau;
         badge.classList.remove("hidden");
       } else {
         badge.classList.add("hidden");
       }
     }

     if (data.items.length === 0) {
       listEl.innerHTML = '<div class="card p-6 empty-state"><span class="material-symbols-outlined text-gray-300">inbox</span><p class="font-bold text-gray-400 mt-2">Aucun feedback ne correspond à vos filtres</p></div>';
       return;
     }

     listEl.innerHTML = data.items.map(renderFeedbackCard).join("");
   } catch (err) {
     console.error("Erreur chargement feedbacks:", err);
     listEl.innerHTML = '<div class="card p-6 empty-state"><span class="material-symbols-outlined text-red-300">error</span><p class="font-bold text-red-500 mt-2">Erreur de chargement</p><p class="text-sm text-gray-500">' + (err.message || "Erreur inconnue") + '</p></div>';
   }
 }

 function renderFeedbackCard(fb) {
   const date = new Date(fb.created_at).toLocaleString("fr-FR", {
     day: "2-digit", month: "short", year: "numeric",
     hour: "2-digit", minute: "2-digit",
   });

   const statusColors = {
     nouveau: "bg-red-100 text-red-700 border-red-200",
     lu: "bg-yellow-100 text-yellow-700 border-yellow-200",
     traite: "bg-green-100 text-green-700 border-green-200",
     ignore: "bg-gray-100 text-gray-500 border-gray-200",
   };
   const statusBadge = statusColors[fb.status] || statusColors.nouveau;

   let stars = "";
   if (fb.rating) {
     for (let i = 1; i <= 5; i++) {
       stars += '<span class="material-symbols-outlined text-base ' +
                (i <= fb.rating ? 'text-yellow-400' : 'text-gray-300') +
                '" style="font-variation-settings:\'FILL\' 1">star</span>';
     }
   } else {
     stars = '<span class="text-xs text-gray-400 italic">Pas de note</span>';
   }

   let userInfo = "";
   if (fb.user) {
     userInfo = '<div class="flex items-center gap-2 text-xs text-gray-600 flex-wrap">' +
       '<span class="material-symbols-outlined text-sm">account_circle</span>' +
       '<strong>' + escapeHtmlAdmin(fb.user.name) + '</strong>' +
       '<span class="text-gray-400">·</span>' +
       '<span>' + escapeHtmlAdmin(fb.user.phone) + '</span>' +
       (fb.user.email ? '<span class="text-gray-400">·</span><span>' + escapeHtmlAdmin(fb.user.email) + '</span>' : '') +
       '<span class="px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded text-[10px] font-bold uppercase">' + fb.user.role + '</span>' +
       '</div>';
   } else {
     userInfo = '<div class="flex items-center gap-2 text-xs text-gray-400 italic"><span class="material-symbols-outlined text-sm">person_off</span>Utilisateur non connecté</div>';
   }

   let emailContact = "";
   if (fb.email_contact) {
     emailContact = '<div class="flex items-center gap-2 text-xs text-blue-600 mt-1"><span class="material-symbols-outlined text-sm">mail</span><a href="mailto:' + fb.email_contact + '" class="underline hover:text-blue-800">' + escapeHtmlAdmin(fb.email_contact) + '</a></div>';
   }

   return '<div class="card p-5 ' + (fb.status === "nouveau" ? "border-l-4 border-red-500" : "") + '">' +
     '<div class="flex justify-between items-start gap-4 mb-3 flex-wrap">' +
       '<div class="flex-1 min-w-0">' +
         '<div class="flex items-center gap-2 mb-1 flex-wrap">' +
           '<span class="px-2 py-1 ' + statusBadge + ' border rounded-md text-[10px] font-bold uppercase tracking-wider">' + fb.status + '</span>' +
           (fb.category ? '<span class="text-xs text-gray-500 font-medium">' + escapeHtmlAdmin(fb.category) + '</span>' : '') +
           '<span class="text-xs text-gray-400">' + date + '</span>' +
         '</div>' +
         '<div class="flex items-center gap-1 mb-2">' + stars + '</div>' +
         userInfo + emailContact +
       '</div>' +
     '</div>' +
     '<div class="bg-gray-50 rounded-lg p-3 my-3">' +
       '<p class="text-sm text-gray-800 whitespace-pre-wrap">' + escapeHtmlAdmin(fb.message) + '</p>' +
     '</div>' +
     (fb.admin_note ? '<div class="bg-yellow-50 border-l-4 border-yellow-400 rounded-r p-3 my-3"><p class="text-[11px] font-bold uppercase text-yellow-700 mb-1">Note admin</p><p class="text-sm text-yellow-900 whitespace-pre-wrap">' + escapeHtmlAdmin(fb.admin_note) + '</p></div>' : '') +
     '<div class="flex flex-wrap gap-2 pt-3 border-t border-gray-100">' +
       (fb.status === "nouveau" ? '<button data-on-click="updateFeedbackStatus(' + fb.id + ', \'lu\')" class="action-btn btn-secondary text-xs flex items-center gap-1"><span class="material-symbols-outlined text-sm">visibility</span> Marquer comme lu</button>' : '') +
       (fb.status !== "traite" ? '<button data-on-click="updateFeedbackStatus(' + fb.id + ', \'traite\')" class="action-btn btn-primary text-xs flex items-center gap-1"><span class="material-symbols-outlined text-sm">check_circle</span> Traité</button>' : '') +
       (fb.status !== "ignore" ? '<button data-on-click="updateFeedbackStatus(' + fb.id + ', \'ignore\')" class="action-btn btn-secondary text-xs flex items-center gap-1"><span class="material-symbols-outlined text-sm">block</span> Ignorer</button>' : '') +
       '<button data-on-click="addAdminNote(' + fb.id + ')" class="action-btn btn-secondary text-xs flex items-center gap-1"><span class="material-symbols-outlined text-sm">edit_note</span> ' + (fb.admin_note ? 'Modifier' : 'Ajouter') + ' note</button>' +
       '<button data-on-click="deleteFeedback(' + fb.id + ')" class="action-btn text-xs flex items-center gap-1 text-red-600 hover:bg-red-50 ml-auto"><span class="material-symbols-outlined text-sm">delete</span></button>' +
     '</div>' +
   '</div>';
 }

 function escapeHtmlAdmin(text) {
   if (!text) return "";
   const div = document.createElement("div");
   div.textContent = text;
   return div.innerHTML;
 }

 async function updateFeedbackStatus(id, newStatus) {
   try {
     await btApi.patch("/admin/feedbacks/" + id, { status: newStatus });
     if (typeof btToast === "function") btToast("Statut mis à jour", "success");
     loadFeedbacks();
   } catch (err) {
     if (typeof btToast === "function") btToast(err.message || "Erreur", "error");
   }
 }

 async function addAdminNote(id) {
   const note = prompt("Note admin (interne, non visible par l'utilisateur) :");
   if (note === null) return;

   try {
     await btApi.patch("/admin/feedbacks/" + id, { admin_note: note });
     if (typeof btToast === "function") btToast("Note ajoutée", "success");
     loadFeedbacks();
   } catch (err) {
     if (typeof btToast === "function") btToast(err.message || "Erreur", "error");
   }
 }

 async function deleteFeedback(id) {
   if (!confirm("Supprimer définitivement ce feedback ? Cette action est irréversible.")) return;

   try {
     await btApi.delete("/admin/feedbacks/" + id);
     if (typeof btToast === "function") btToast("Feedback supprimé", "success");
     loadFeedbacks();
   } catch (err) {
     if (typeof btToast === "function") btToast(err.message || "Erreur", "error");
   }
 }

 // ═══════════════════════════════════════════════════════════════
 // REMBOURSEMENTS
 // ═══════════════════════════════════════════════════════════════
 
 let allRefunds = [];
 let refundFilter = "a_rembourser";
 let currentRefundId = null;
 
 // Brancher dans showTab : déclenchement du loadRefunds
 const _origShowTab = window.showTab;
 window.showTab = function(tab) {
     _origShowTab(tab);
     if (tab === "refunds") loadRefunds();
 };
 
 async function loadRefunds() {
     const tbody = document.getElementById("refunds-tbody");
     try {
         const data = await btApi.get("/admin/refunds");
         allRefunds = data.items || [];
         const stats = data.stats || {};
 
         document.getElementById("rf-stat-pending").textContent = stats.a_rembourser || 0;
         document.getElementById("rf-stat-amount").textContent = (stats.amount_pending || 0).toLocaleString("fr-FR") + " F";
         document.getElementById("rf-stat-paid").textContent = stats.paye || 0;
         document.getElementById("rf-stat-total").textContent = stats.total || 0;
 
         // Badge sidebar
         const badge = document.getElementById("badge-refunds-pending");
         if (badge) {
             if (stats.a_rembourser > 0) {
                 badge.textContent = stats.a_rembourser;
                 badge.classList.remove("hidden");
             } else {
                 badge.classList.add("hidden");
             }
         }
 
         renderRefunds();
     } catch (e) {
         tbody.innerHTML = `<tr><td colspan="7" class="text-center text-red-500 py-8 text-sm">${_btEscapeHtml(e.message || 'Erreur')}</td></tr>`;
     }
 }
 
 function filterRefunds(status) {
     refundFilter = status;
     ["a_rembourser", "paye", "all"].forEach(s => {
         const key = s === "a_rembourser" ? "pending" : (s === "paye" ? "paid" : "all");
         const btn = document.getElementById("rff-" + key);
         if (!btn) return;
         if (s === status) {
             btn.className = "action-btn btn-primary text-xs";
         } else {
             const colors = {
                 a_rembourser: "background:#fee2e2;color:#991b1b",
                 paye: "background:#d1fae5;color:#065f46",
                 all: "background:#f3f4f6;color:#374151",
             };
             btn.className = "action-btn text-xs";
             btn.setAttribute("style", colors[s]);
         }
     });
     renderRefunds();
 }
 
 function renderRefunds() {
     const tbody = document.getElementById("refunds-tbody");
     const list = refundFilter === "all" ? allRefunds : allRefunds.filter(r => r.status === refundFilter);
 
     if (!list.length) {
         tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><span class="material-symbols-outlined">check_circle</span><p class="font-bold text-gray-400 mt-2">Aucun remboursement dans cette catégorie</p></div></td></tr>';
         return;
     }
 
     const statusBadge = (s) => {
         if (s === "a_rembourser") return '<span class="badge badge-red">À payer</span>';
         if (s === "paye") return '<span class="badge badge-green">Payé</span>';
         if (s === "annule") return '<span class="badge badge-gray">Annulé</span>';
         return '<span class="badge badge-gray">—</span>';
     };
 
     tbody.innerHTML = list.map(r => `
         <tr>
             <td>
                 <p class="font-bold text-gray-900 text-sm">${_escapeHtml(r.user_name)}</p>
                 ${r.user_email ? `<p class="text-[11px] text-gray-400">${_escapeHtml(r.user_email)}</p>` : ''}
             </td>
             <td>
                 <p class="text-xs font-bold text-gray-700 max-w-[200px] truncate">${_escapeHtml(r.event_title)}</p>
                 <p class="text-[10px] text-gray-400">Ticket #${r.ticket_id}</p>
             </td>
             <td><span class="font-black text-gray-900">${(r.amount || 0).toLocaleString("fr-FR")} F</span></td>
             <td><span class="text-xs font-mono">${_escapeHtml(r.phone_number || '—')}</span></td>
             <td><span class="text-xs text-gray-500">${new Date(r.created_at).toLocaleDateString("fr-FR")}</span></td>
             <td>
                 ${statusBadge(r.status)}
                 ${r.payment_proof ? `<p class="text-[10px] text-gray-400 mt-1 font-mono">Réf: ${_escapeHtml(r.payment_proof)}</p>` : ''}
             </td>
             <td>
                 ${r.status === "a_rembourser" 
                     ? `<button data-on-click="openRefundModal(${r.id})" class="action-btn btn-primary text-xs">Marquer payé</button>` 
                     : (r.paid_at ? `<span class="text-[10px] text-gray-400">Payé le ${new Date(r.paid_at).toLocaleDateString("fr-FR")}</span>` : '—')
                 }
             </td>
         </tr>
     `).join("");
 }
 
 function openRefundModal(id) {
     const refund = allRefunds.find(r => r.id === id);
     if (!refund) return;
     currentRefundId = id;
 
     document.getElementById("refund-modal-summary").innerHTML = `
         <p class="text-[10px] font-bold text-amber-700 uppercase tracking-widest mb-2">Récap</p>
         <p class="text-sm text-gray-900"><strong>${_escapeHtml(refund.user_name)}</strong></p>
         <p class="text-xs text-gray-500 mt-1">${_escapeHtml(refund.event_title)}</p>
         <div class="flex justify-between items-center mt-3 pt-3 border-t border-amber-200">
             <span class="text-xs text-gray-500">À virer sur</span>
             <span class="font-mono text-sm font-bold">${_escapeHtml(refund.phone_number)}</span>
         </div>
         <div class="flex justify-between items-center mt-1">
             <span class="text-xs text-gray-500">Montant</span>
             <span class="font-black text-lg text-amber-700">${(refund.amount || 0).toLocaleString("fr-FR")} FCFA</span>
         </div>
     `;
     document.getElementById("refund-proof").value = "";
     document.getElementById("refund-note").value = "";
     document.getElementById("refund-error").textContent = "";
     document.getElementById("refund-modal").classList.remove("hidden");
 }
 
 function closeRefundModal() {
     document.getElementById("refund-modal").classList.add("hidden");
     currentRefundId = null;
 }
 
 async function submitRefundPaid() {
     const errEl = document.getElementById("refund-error");
     errEl.textContent = "";
     const proof = document.getElementById("refund-proof").value.trim();
     const note = document.getElementById("refund-note").value.trim();
 
     if (proof.length < 4) {
         errEl.textContent = "Le numéro de transaction OM est obligatoire (min 4 caractères)";
         return;
     }
 
     const btn = document.getElementById("btn-refund-submit");
     const orig = btn.textContent;
     btn.disabled = true;
     btn.textContent = "Envoi...";
 
     try {
         await btApi.post(`/admin/refunds/${currentRefundId}/mark-paid`, {
             payment_proof: proof,
             admin_note: note,
         });
         btToast("Remboursement marqué comme payé", "success");
         closeRefundModal();
         loadRefunds();
     } catch (e) {
         errEl.textContent = e.message || "Erreur";
     } finally {
         btn.disabled = false;
         btn.textContent = orig;
     }
 }
 
 function _escapeHtml(s) {
     if (!s) return "";
     const div = document.createElement("div");
     div.textContent = String(s);
     return div.innerHTML;
 }
 
 // Charger le badge au démarrage si on a la capability
 document.addEventListener("DOMContentLoaded", () => {
     setTimeout(() => {
         if (typeof hasCapability === "function" && hasCapability("view_finance")) {
             loadRefunds();
         }
     }, 1500);
 });
 // ═══════════════════════════════════════════════════════════════
 // PACK FACEBOOK ADS (Chantier 17 — CM workflow)
 // ═══════════════════════════════════════════════════════════════
 
 let allFbPacks = [];
 let fbpackFilter = "paye_attente_cm";
 let currentFbPackId = null;
 let currentFbPackAction = "launch";  // launch | complete | cancel
 
 async function loadFbPacks() {
     const listEl = document.getElementById("fbpacks-list");
     try {
         // Le backend filtre par statut via query param ; on charge tout côté admin/cm
         allFbPacks = await btApi.get("/admin/fb-packages");
         renderFbPackStats(allFbPacks);
         renderFbPacks();
         updateFbPackBadge(allFbPacks);
     } catch (e) {
         listEl.innerHTML = `<div class="card p-6 text-center text-red-500 text-sm">${_btEscapeHtml(e.message || 'Erreur de chargement')}</div>`;
     }
 }
 
 function renderFbPackStats(list) {
     const pending = list.filter(p => p.status === "paye_attente_cm").length;
     const active = list.filter(p => p.status === "actif").length;
     const totalBudget = list
         .filter(p => p.status === "actif" || p.status === "paye_attente_cm" || p.status === "termine")
         .reduce((sum, p) => sum + (p.budget_fb_fcfa || 0), 0);
 
     document.getElementById("fbp-stat-pending").textContent = pending;
     document.getElementById("fbp-stat-active").textContent = active;
     document.getElementById("fbp-stat-budget").textContent = totalBudget.toLocaleString("fr-FR") + " F";
     document.getElementById("fbp-stat-total").textContent = list.length;
 }
 
 function updateFbPackBadge(list) {
     const pending = list.filter(p => p.status === "paye_attente_cm").length;
     const badge = document.getElementById("badge-fbpacks-pending");
     if (!badge) return;
     if (pending > 0) {
         badge.textContent = pending;
         badge.classList.remove("hidden");
     } else {
         badge.classList.add("hidden");
     }
 }
 
 function filterFbPacks(status) {
     fbpackFilter = status;
     ["paye_attente_cm", "actif", "termine", "all"].forEach(s => {
         const map = { "paye_attente_cm": "pending", "actif": "active", "termine": "done", "all": "all" };
         const btn = document.getElementById("fbpf-" + map[s]);
         if (!btn) return;
         if (s === status) {
             btn.className = "action-btn btn-primary text-xs";
         } else {
             const colors = {
                 "paye_attente_cm": "background:#fee2e2;color:#991b1b",
                 "actif": "background:#d1fae5;color:#065f46",
                 "termine": "background:#f3f4f6;color:#374151",
                 "all": "background:#f3f4f6;color:#374151",
             };
             btn.className = "action-btn text-xs";
             btn.setAttribute("style", colors[s]);
         }
     });
     renderFbPacks();
 }
 
 function renderFbPacks() {
     const listEl = document.getElementById("fbpacks-list");
     const list = fbpackFilter === "all" ? allFbPacks : allFbPacks.filter(p => p.status === fbpackFilter);
 
     if (!list.length) {
         const msg = fbpackFilter === "paye_attente_cm"
             ? "Aucune demande à traiter pour l'instant. Bonne journée !"
             : "Aucun Pack FB dans cette catégorie.";
         listEl.innerHTML = `<div class="card p-6 empty-state"><span class="material-symbols-outlined">campaign</span><p class="font-bold text-gray-400 mt-2">${msg}</p></div>`;
         return;
     }
 
     listEl.innerHTML = list.map(p => renderFbPackCard(p)).join("");
 }
 
 function renderFbPackCard(p) {
     const statusBadge = fbpackStatusBadge(p.status);
     const dateCreated = new Date(p.created_at).toLocaleDateString("fr-FR", {
         day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
     });
     const dateLaunched = p.launched_at
         ? new Date(p.launched_at).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" })
         : null;
 
     // Actions disponibles selon statut
     let actions = "";
     if (p.status === "paye_attente_cm") {
         actions = `
             <button data-on-click="openFbPackModal(${p.id}, 'launch')" class="action-btn btn-primary text-xs">
                 <span class="material-symbols-outlined text-sm">play_arrow</span> Lancer la campagne
             </button>
             <button data-on-click="openFbPackModal(${p.id}, 'cancel')" class="action-btn btn-danger text-xs">
                 <span class="material-symbols-outlined text-sm">cancel</span> Annuler
             </button>
         `;
     } else if (p.status === "actif") {
         actions = `
             <button data-on-click="openFbPackModal(${p.id}, 'complete')" class="action-btn btn-success text-xs">
                 <span class="material-symbols-outlined text-sm">check_circle</span> Marquer terminée
             </button>
         `;
     }
 
     // Ciblage
     const targetingParts = [];
     if (p.age_range) targetingParts.push(`Âge : ${_escapeHtml(p.age_range)}`);
     if (p.zone) targetingParts.push(`Zone : ${_escapeHtml(p.zone)}`);
     const targeting = targetingParts.length
         ? `<div class="text-xs text-gray-500 mt-1">${targetingParts.join(" · ")}</div>`
         : "";
 
     // Notes orga
     const orgaNotes = p.notes
         ? `<div class="mt-3 p-3 bg-gray-50 rounded-lg border-l-2 border-blue-300">
                <p class="text-[10px] font-bold text-blue-700 uppercase tracking-widest mb-1">Notes de l'organisateur</p>
                <p class="text-xs text-gray-700 whitespace-pre-wrap">${_escapeHtml(p.notes)}</p>
            </div>`
         : "";
 
     // Notes CM
     const cmNotes = p.cm_notes
         ? `<div class="mt-2 p-3 bg-yellow-50 rounded-lg border-l-2 border-yellow-400">
                <p class="text-[10px] font-bold text-yellow-700 uppercase tracking-widest mb-1">Notes CM</p>
                <p class="text-xs text-yellow-900 whitespace-pre-wrap">${_escapeHtml(p.cm_notes)}</p>
            </div>`
         : "";
 
     // ID campagne FB si lancée
     const fbCmpId = p.fb_campaign_id
         ? `<div class="text-[10px] text-gray-500 mt-1 font-mono">FB Campaign ID : ${_escapeHtml(p.fb_campaign_id)}</div>`
         : "";
 
     return `
         <div class="card p-5 ${p.status === 'paye_attente_cm' ? 'border-l-4 border-red-500' : ''}">
             <div class="flex justify-between items-start gap-4 flex-wrap mb-3">
                 <div class="flex-1 min-w-0">
                     <div class="flex items-center gap-2 mb-1 flex-wrap">
                         <span class="material-symbols-outlined text-blue-600">campaign</span>
                         <p class="font-black text-gray-900 truncate">${_escapeHtml(p.event_title)}</p>
                         ${statusBadge}
                     </div>
                     ${targeting}
                     <div class="text-[11px] text-gray-400 mt-2">
                         Demandé le ${dateCreated}
                         ${dateLaunched ? ` · Lancé le ${dateLaunched}` : ""}
                     </div>
                     <div class="text-[10px] text-gray-400 mt-1 font-mono">UTM : ${_escapeHtml(p.utm_campaign)}</div>
                     ${fbCmpId}
                 </div>
                 <div class="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3 text-right shrink-0">
                     <p class="text-[10px] font-bold text-blue-700 uppercase tracking-widest">Budget FB</p>
                     <p class="text-xl font-black text-blue-900">${(p.budget_fb_fcfa || 0).toLocaleString("fr-FR")} F</p>
                     <p class="text-[10px] text-gray-500 mt-1">Marge GoEvent : ${(p.margin_fcfa || 0).toLocaleString("fr-FR")} F</p>
                 </div>
             </div>
 
             ${orgaNotes}
             ${cmNotes}
 
             ${actions ? `<div class="flex flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">${actions}</div>` : ""}
         </div>
     `;
 }
 
 function fbpackStatusBadge(status) {
     const map = {
         "en_attente_om":      ["badge-yellow",  "En attente paiement"],
         "paye_attente_cm":    ["badge-red",     "À TRAITER"],
         "actif":              ["badge-green",   "Campagne active"],
         "termine":            ["badge-gray",    "Terminée"],
         "annule":             ["badge-red",     "Annulée"],
         "echec_paiement":     ["badge-red",     "Paiement échoué"],
         "expire_abandonne":   ["badge-gray",    "Abandonnée"],
     };
     const [cls, label] = map[status] || ["badge-gray", status];
     return `<span class="badge ${cls}">${label}</span>`;
 }
 
 function openFbPackModal(id, action) {
     const pack = allFbPacks.find(p => p.id === id);
     if (!pack) return;
     currentFbPackId = id;
     currentFbPackAction = action;
 
     // Titre + sommaire selon action
     const titleEl = document.getElementById("fbpack-modal-title");
     const summaryEl = document.getElementById("fbpack-modal-summary");
     const cmpidWrapper = document.getElementById("fbpack-cmpid-wrapper");
     const submitBtn = document.getElementById("btn-fbpack-submit");
 
     if (action === "launch") {
         titleEl.textContent = "Lancer la campagne FB";
         cmpidWrapper.style.display = "";
         submitBtn.textContent = "Lancer";
         submitBtn.className = "action-btn btn-primary flex-1 py-3";
     } else if (action === "complete") {
         titleEl.textContent = "Marquer la campagne terminée";
         cmpidWrapper.style.display = "none";
         submitBtn.textContent = "Confirmer terminée";
         submitBtn.className = "action-btn btn-success flex-1 py-3";
     } else if (action === "cancel") {
         titleEl.textContent = "Annuler la demande";
         cmpidWrapper.style.display = "none";
         submitBtn.textContent = "Confirmer annulation";
         submitBtn.className = "action-btn btn-danger flex-1 py-3";
     }
 
     summaryEl.innerHTML = `
         <p class="text-[10px] font-bold text-blue-700 uppercase tracking-widest mb-2">Récap</p>
         <p class="text-sm text-gray-900 font-bold">${_escapeHtml(pack.event_title)}</p>
         <div class="flex justify-between items-center mt-3 pt-3 border-t border-blue-200">
             <span class="text-xs text-gray-500">Budget à injecter dans FB</span>
             <span class="font-black text-blue-900">${(pack.budget_fb_fcfa || 0).toLocaleString("fr-FR")} FCFA</span>
         </div>
         <div class="flex justify-between items-center mt-1">
             <span class="text-xs text-gray-500">UTM tracking</span>
             <span class="font-mono text-[10px] text-gray-700">${_escapeHtml(pack.utm_campaign)}</span>
         </div>
         ${pack.age_range || pack.zone ? `
             <div class="mt-3 pt-3 border-t border-blue-200 text-xs text-gray-600">
                 <strong>Ciblage demandé :</strong>
                 ${pack.age_range ? ` Âge ${_escapeHtml(pack.age_range)}` : ""}
                 ${pack.zone ? ` · Zone ${_escapeHtml(pack.zone)}` : ""}
             </div>
         ` : ""}
     `;
 
     // Reset champs
     document.getElementById("fbpack-cmpid").value = pack.fb_campaign_id || "";
     document.getElementById("fbpack-note").value = pack.cm_notes || "";
     document.getElementById("fbpack-error").textContent = "";
 
     document.getElementById("fbpack-modal").classList.remove("hidden");
 }
 
 function closeFbPackModal() {
     document.getElementById("fbpack-modal").classList.add("hidden");
     currentFbPackId = null;
     currentFbPackAction = null;
 }
 
 async function submitFbPackAction() {
     const errEl = document.getElementById("fbpack-error");
     errEl.textContent = "";
 
     const note = document.getElementById("fbpack-note").value.trim();
     const fbCmpId = document.getElementById("fbpack-cmpid").value.trim();
 
     // Validation spécifique à 'launch'
     if (currentFbPackAction === "launch" && !fbCmpId) {
         errEl.textContent = "L'ID de la campagne Facebook est obligatoire pour lancer.";
         return;
     }
 
     // Confirmation pour annulation
     if (currentFbPackAction === "cancel") {
         if (!confirm("Confirmer l'annulation de cette demande ?\nL'organisateur devra être remboursé manuellement.")) return;
     }
 
     const btn = document.getElementById("btn-fbpack-submit");
     const orig = btn.textContent;
     btn.disabled = true;
     btn.textContent = "Envoi...";
 
     try {
         const body = { action: currentFbPackAction };
         if (currentFbPackAction === "launch") {
             body.fb_campaign_id = fbCmpId;
         }
         if (note) {
             body.cm_notes = note;
         }
 
         await btApi.patch(`/admin/fb-packages/${currentFbPackId}`, body);
         btToast("Action effectuée avec succès", "success");
         closeFbPackModal();
         loadFbPacks();
     } catch (e) {
         errEl.textContent = e.message || "Erreur";
     } finally {
         btn.disabled = false;
         btn.textContent = orig;
     }
 }
 
 // Charger le badge au démarrage si on a la capability
 document.addEventListener("DOMContentLoaded", () => {
     setTimeout(() => {
         if (typeof hasCapability === "function" && hasCapability("fb_packages_manage")) {
             loadFbPacks();
         }
     }, 1500);
 });

// Actions data-on-* de admin.html et des gabarits ci-dessus (résolues au clic : bt-api.js
// peut être chargé avant ou après). btAuth.logout est fourni par bt-api.js.
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  addAdminNote: () => addAdminNote, applySlotPricing: () => applySlotPricing,
  approuverAnnulation: () => approuverAnnulation, refuserAnnulation: () => refuserAnnulation,
  closeContractModal: () => closeContractModal,
  closeFbPackModal: () => closeFbPackModal, closePinModal: () => closePinModal,
  closeRefundModal: () => closeRefundModal, closeSlideModal: () => closeSlideModal,
  closeSlidePreview: () => closeSlidePreview, closeStaffModal: () => closeStaffModal, copyPin: () => copyPin,
  copyWelcome: () => copyWelcome, deleteContract: () => deleteContract, deleteFeedback: () => deleteFeedback,
  deleteSlide: () => deleteSlide, downloadWelcomePdf: () => downloadWelcomePdf,
  filterContracts: () => filterContracts, filterFbPacks: () => filterFbPacks,
  filterRefunds: () => filterRefunds, filterSlides: () => filterSlides, filterUsers: () => filterUsers,
  loadFbPacks: () => loadFbPacks, loadFeedbacks: () => loadFeedbacks, loadRefunds: () => loadRefunds,
  onSlideImagePick: () => onSlideImagePick, onSlideTypeChange: () => onSlideTypeChange,
  openContractModal: () => openContractModal, openFbPackModal: () => openFbPackModal,
  openRefundModal: () => openRefundModal, openSlideModal: () => openSlideModal,
  openStaffModal: () => openStaffModal, previewSlide: () => previewSlide,
  previewSlideById: () => previewSlideById, resetStaffPin: () => resetStaffPin, showTab: () => showTab,
  resetStaff2fa: () => resetStaff2fa, showUserSessions: () => showUserSessions,
  submitContract: () => submitContract, submitFbPackAction: () => submitFbPackAction,
  submitRefundPaid: () => submitRefundPaid, submitSlide: () => submitSlide, submitStaff: () => submitStaff,
  toggleSlide: () => toggleSlide, toggleStaff: () => toggleStaff, toggleUser: () => toggleUser,
  gererAvance: () => gererAvance,
  transferStaff: () => transferStaff, updateFeedbackStatus: () => updateFeedbackStatus,
  updatePartner: () => updatePartner, validerRetrait: () => validerRetrait, refuserRetrait: () => refuserRetrait,
});
