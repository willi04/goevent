// Extrait de checkout.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
      // ==========================================
// 1. ÉTAT GLOBAL
// ==========================================
// V1 : Orange Money par défaut (cash réservé aux events gratuits, géré en interne)
let selectedPaymentMethod = "orange_money"; 
let currentEventPrice = 0; 
let isFreeEvent = false;
// Lot 5.5 : nombre de billets (fiche événement → ?qty=) ; 5 payants, 3 gratuits max
let orderQty = Math.max(1, Math.min(5, parseInt(new URLSearchParams(location.search).get("qty") || "1", 10) || 1));
let promoCode = null;          // Chantier 19.A
let promoDiscount = 0;         // Chantier 19.A

// ==========================================
// 2. MENU MOBILE
// ==========================================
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

// Bottom nav mobile (composant centralisé bt-api.js)
if (typeof btMobileBottomNav === "function") {
  var bnEl = document.getElementById("bottom-nav-mobile");
  if (bnEl) bnEl.innerHTML = btMobileBottomNav("evenements");
}
// Tiroir mobile (composants centralisés bt-api.js, mêmes que les autres pages)
if (typeof btMobileDrawerLinks === "function") {
  var dhEl = document.getElementById("mobile-drawer-header");
  if (dhEl) dhEl.innerHTML = btMobileDrawerHeader();
  var dlEl = document.getElementById("mobile-drawer-links");
  if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("evenements");
  var dsEl = document.getElementById("mobile-drawer-sections");
  if (dsEl) dsEl.innerHTML = btMobileDrawerSections();
}

// ==========================================
// 3. CHANTIER 19.A — Bandeau promo + ligne récap
// ==========================================
function showCheckoutPromoBanner(promo) {
    const paymentBlock = document.getElementById("payment-block");
    if (paymentBlock && !document.getElementById("checkout-promo-banner")) {
        const banner = document.createElement("div");
        banner.id = "checkout-promo-banner";
        banner.className = "bg-green-50 border-2 border-green-200 rounded-2xl p-4 flex items-center gap-3 mb-6";
        banner.innerHTML = `
            <span class="material-symbols-outlined text-green-600 text-2xl" style="font-variation-settings: 'FILL' 1">verified</span>
            <div class="flex-1 min-w-0">
                <p class="text-xs font-black uppercase tracking-widest text-green-700">Code promo</p>
                <p class="text-sm font-bold text-green-900">
                    <span class="font-mono">${promo.code}</span> appliqué : -${promo.discount_fcfa.toLocaleString("fr-FR")} FCFA
                </p>
            </div>`;
        paymentBlock.parentNode.insertBefore(banner, paymentBlock);
    }

    const summaryBlock = document.querySelector("#summary-subtotal")?.closest(".space-y-3");
    if (summaryBlock && !document.getElementById("summary-promo")) {
        const line = document.createElement("div");
        line.id = "summary-promo";
        line.className = "flex justify-between text-green-600 font-medium";
        line.innerHTML = `
            <span>Code ${promo.code}</span>
            <span class="font-bold">-${promo.discount_fcfa.toLocaleString("fr-FR")} FCFA</span>`;
        summaryBlock.appendChild(line);
    }
}

// ==========================================
// 4. CALCUL DU TOTAL
// ==========================================
function refreshTotals() {
  const sumFee = document.getElementById("summary-fee");
  const sumFeeLabel = document.getElementById("summary-fee-label");
  const sumTot = document.getElementById("summary-total");
  const btnText = document.getElementById("btn-text");
  const btnIcon = document.getElementById("btn-icon");

  const sumTier = document.getElementById("summary-tier");
  if (sumTier) sumTier.textContent = (orderQty > 1 ? orderQty + " × " : "") + (new URLSearchParams(location.search).get("tier") || "Standard");
  if (isFreeEvent) {
    if (sumFee) sumFee.textContent = "0 FCFA";
    if (sumFeeLabel) sumFeeLabel.textContent = "Frais de service";
    if (sumTot) sumTot.textContent = "Gratuit";
    if (btnText) btnText.innerHTML = orderQty > 1 ? "Obtenir mes " + orderQty + " billets gratuits" : "Obtenir mon billet gratuit";
    if (btnIcon) btnIcon.textContent = "confirmation_number";
    return;
  }

  // Frais acheteur en vigueur (GET /pricing) ; même calcul que l'API :
  // total = int(prix + prix × taux) (api/payments.py) → montant affiché = montant débité.
  const pct = (window.btPricingCache && window.btPricingCache.commission) ? window.btPricingCache.commission.buyer_pct : 4;
  // Par billet, puis × quantité (api/payments.py : total = N × int(prix + frais))
  const unit = Math.trunc(currentEventPrice + currentEventPrice * (pct / 100));
  const total = unit * orderQty;
  const fee = total - currentEventPrice * orderQty;

  if (sumFee) sumFee.textContent = fee.toLocaleString("fr-FR") + " FCFA";
  if (sumFeeLabel) sumFeeLabel.textContent = "Frais de service (" + String(pct).replace(".", ",") + "%)";
  if (sumTot) sumTot.textContent = total.toLocaleString("fr-FR") + " FCFA";
  if (btnText) btnText.innerHTML = `Payer ${total.toLocaleString("fr-FR")} FCFA`;
  if (btnIcon) btnIcon.textContent = "lock";
}

// ==========================================
// 5. VALIDATION DYNAMIQUE DU FORMULAIRE
// ==========================================
window.checkForm = function() {
  const nameInput = document.getElementById("buyer-name");
  const emailInput = document.getElementById("buyer-email");
  const phoneInput = document.getElementById("buyer-phone");
  const btnPay = document.getElementById("btn-pay");
  if (!btnPay) return;

  const isNameValid = nameInput ? nameInput.value.trim() !== "" : false;
  const isEmailValid = emailInput ? emailInput.value.includes("@") : false;
  let isValid = false;

  if (isFreeEvent) {
    // Event gratuit : juste nom + email
    isValid = isNameValid && isEmailValid;
  } else if (phoneInput) {
    // Orange Money : nom + email + tel valide 8 chiffres préfixe 7/72/73/74
    const phoneVal = phoneInput.value.trim();
    const isPrefixValid = phoneVal.startsWith("72") || phoneVal.startsWith("73") || phoneVal.startsWith("74") || phoneVal.startsWith("75") || phoneVal.startsWith("77");
    isValid = isNameValid && isEmailValid && phoneVal.length === 8 && isPrefixValid;
  }

  if (isValid) {
    btnPay.disabled = false;
    btnPay.className = "w-full bg-primary text-white py-4 md:py-5 rounded-2xl font-black text-lg hover:bg-primary-container transition-all shadow-lg flex items-center justify-center gap-3 active:scale-95 cursor-pointer";
  } else {
    btnPay.disabled = true;
    btnPay.className = "w-full bg-gray-400 text-white py-4 md:py-5 rounded-2xl font-black text-lg opacity-50 cursor-not-allowed transition-all shadow-sm flex items-center justify-center gap-3";
  }
};

// ==========================================
// 6. INITIALISATION
// ==========================================
document.addEventListener("DOMContentLoaded", async () => {
  // Garde d'auth (déplacée ici pour éviter la race condition <head>)
  if (typeof requireAuth === "function") requireAuth();

  // Drawer auth mobile (centralisé bt-api.js)
  const mobileAuthEl = document.getElementById("mobile-auth-section");
  if (mobileAuthEl && typeof btMobileAuthSection === "function") {
    mobileAuthEl.innerHTML = btMobileAuthSection();
  }

  // Footer
  if (typeof btFooter === "function") {
    const footerEl = document.getElementById("footer");
    if (footerEl) footerEl.innerHTML = btFooter();
  }

  // Écouteurs de validation
  const nameInput = document.getElementById("buyer-name");
  const emailInput = document.getElementById("buyer-email");
  const phoneInput = document.getElementById("buyer-phone");
  if (nameInput) nameInput.addEventListener("input", window.checkForm);
  if (emailInput) emailInput.addEventListener("input", window.checkForm);
  if (phoneInput) phoneInput.addEventListener("input", window.checkForm);

  // Pré-remplissage depuis user connecté
  const user = btAuth.isLogged() ? await btAuth.loadProfile(false) : null;
  // Achat réservé aux comptes fan (et admin) : l'API refuse les autres comptes (403)
  if (user && ["fan", "admin"].indexOf(user.role) < 0) {
    const form = document.getElementById("payment-form");
    if (form) form.innerHTML = '<div class="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-amber-900">' +
      '<p class="font-black text-lg mb-2">Compte fan requis</p>' +
      '<p class="text-sm">Les billets s\'achètent avec un compte fan. Votre compte actuel est un compte de travail ' +
      '(organisateur, agent ou équipe). Déconnectez-vous puis connectez-vous avec votre compte fan, ou créez-en un.</p>' +
      '<button type="button" data-on-click="btAuth.logout()" class="mt-4 px-5 py-3 rounded-xl bg-primary text-white font-bold">Me déconnecter</button></div>';
    return;
  }
  if (user) {
    if (nameInput && !nameInput.value) nameInput.value = user.full_name || user.name || "";
    if (emailInput && !emailInput.value) emailInput.value = user.email || "";
    window.checkForm();
  }

  // Récupération du contexte URL
  const params = new URLSearchParams(window.location.search);
  const eventId = params.get("id");
  const tierName = params.get("tier");
  const promoFromUrl = (params.get("promo") || "").trim().toUpperCase() || null;

  if (!eventId) {
    const sumTitle = document.getElementById("summary-title");
    if (sumTitle) sumTitle.textContent = "Erreur : ID manquant";
    btToast("URL invalide : ID événement manquant.", "error");
    return;
  }

  try {
    const event = await btApi.get("/events/" + eventId);

    const sumTitle = document.getElementById("summary-title");
    if (sumTitle) sumTitle.textContent = event.title;
    
    const sumImg = document.getElementById("summary-img");
    if (sumImg && event.cover_image_url) sumImg.src = event.cover_image_url;
    
    const sumTier = document.getElementById("summary-tier");
    if (sumTier) sumTier.textContent = tierName || "Standard";

    // Détermination du prix selon le tier sélectionné
    let price = event.price || 0;
    if (tierName && event.ticket_tiers) {
      let tiers = event.ticket_tiers;
      if (typeof tiers === "string") {
        try { tiers = JSON.parse(tiers); } catch (e) { tiers = []; }
      }
      if (Array.isArray(tiers)) {
        const selectedTier = tiers.find(t => t.name === tierName);
        if (selectedTier && selectedTier.price !== undefined) {
          price = parseFloat(selectedTier.price);
        }
      }
    }
    currentEventPrice = price;

    // Chantier 19.A : promo via URL
    if (promoFromUrl && price > 0) {
      try {
        const res = await btApi.post("/promo-codes/validate", {
          event_id: parseInt(eventId),
          tier_name: tierName,
          code: promoFromUrl,
        });
        if (res.valid) {
          promoCode = res.code;
          promoDiscount = res.discount_fcfa || 0;
          currentEventPrice = res.new_price !== undefined ? res.new_price : price;
          showCheckoutPromoBanner(res);
        } else {
          btToast(`Code ${promoFromUrl} non appliqué : ${res.message}`, "error");
        }
      } catch (err) {
        console.warn("Validation promo échouée :", err);
      }
    }

    // Affichage sous-total
    const sumSubtotal = document.getElementById("summary-subtotal");
    if (sumSubtotal) {
      sumSubtotal.textContent = currentEventPrice > 0
        ? currentEventPrice.toLocaleString("fr-FR") + " FCFA"
        : "Gratuit";
    }
    
    // BRANCHE GRATUITE vs PAYANTE
    isFreeEvent = currentEventPrice === 0;
    if (isFreeEvent) orderQty = Math.min(orderQty, 3);
    if (isFreeEvent) {
      // Cacher Orange Money fields, afficher message gratuit
      const orangeFields = document.getElementById("orange-money-fields");
      const freeInfo = document.getElementById("free-event-info");
      if (orangeFields) orangeFields.classList.add("hidden");
      if (freeInfo) freeInfo.classList.remove("hidden");

      // Cacher le label "Paiement par Orange Money" → mettre "Confirmation"
      const h2 = document.querySelector("#payment-block h2");
      if (h2) {
        h2.innerHTML = `<span class="bg-primary/10 text-primary w-8 h-8 rounded-full flex items-center justify-center text-sm">2</span> Confirmation`;
      }
    }
    
    refreshTotals();
    window.checkForm();

  } catch (error) {
    console.error("Erreur API:", error);
    const sumTitle = document.getElementById("summary-title");
    if (sumTitle) sumTitle.textContent = "Événement introuvable";
    btToast("Erreur de chargement. Vérifiez votre connexion.", "error");
  }
});

// Tarifs chargés par cms.js (defer) : recalcul du récapitulatif à leur arrivée
document.addEventListener("DOMContentLoaded", () => {
  if (typeof window.btPricing === "function") window.btPricing().then(() => { if (!isFreeEvent && currentEventPrice > 0) refreshTotals(); });
});
// ==========================================
// 7. SOUMISSION
// ==========================================
async function validerPaiement(event) {
  event.preventDefault();
  
  const btn = document.getElementById("btn-pay");
  const originalBtnContent = btn.innerHTML;
  
  const urlParams = new URLSearchParams(window.location.search);
  const eventId = urlParams.get("id");
  const tierName = urlParams.get("tier") || null;
  
  if (!eventId) {
    btToast("Erreur : événement introuvable", "error");
    return;
  }
  
  btn.disabled = true;
  btn.innerHTML = '<span class="material-symbols-outlined animate-spin">sync</span> Traitement...';
  
  try {
    const payload = {
      event_id: parseInt(eventId),
      tier_name: tierName,
      email: document.getElementById("buyer-email") ? document.getElementById("buyer-email").value : null
    };
    if (promoCode) payload.promo_code = promoCode;
    payload.quantity = orderQty;   // Lot 5.5 : un seul paiement pour N billets

    if (isFreeEvent) {
      // FLUX GRATUIT : billet 0 FCFA (NGSER refuse montant 0) — event gratuit ou promo -100 %
      const response = await btApi.post("/tickets/reserve-free", payload);
      btToast("Billet gratuit généré avec succès !", "success");
      sessionStorage.setItem("last_reservation", JSON.stringify({
        ticket_id: response.ticket_id,
        amount: 0,
        event_title: response.event_title,
        instructions: response.instructions
      }));
      setTimeout(() => { window.location.href = "user_dashboard.html"; }, 1500);
    } else {
      // FLUX PAYANT : NGSER Orange Money
      const response = await btApi.post("/payment/initiate-ngser", payload);
      if (response.payment_url) {
        btToast("Redirection vers l'espace sécurisé Orange Money...", "info");
        setTimeout(() => { window.location.href = response.payment_url; }, 1500);
      } else {
        btToast("Erreur lors de l'initialisation du paiement.", "error");
        btn.disabled = false;
        btn.innerHTML = originalBtnContent;
      }
    }
  } catch (error) {
    console.error("Erreur transaction:", error);
    btToast(error.message || "Erreur lors de la transaction", "error");
    btn.disabled = false;
    btn.innerHTML = originalBtnContent;
  }
}

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  validerPaiement: () => validerPaiement,
});
