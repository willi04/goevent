// Extrait de index.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
      // 0. Style Netflix Infini (3 événements sur desktop)
      const netflixStyle = document.createElement("style");
      netflixStyle.innerHTML = `
        .netflix-card { flex: 0 0 85%; scroll-snap-align: start; transition: transform 0.3s; position: relative; cursor: pointer; }
        @media(min-width: 640px) { .netflix-card { flex: 0 0 calc(50% - 10px); } }
        @media(min-width: 1024px) { .netflix-card { flex: 0 0 calc(33.333% - 14px); } }
        .netflix-card:hover { transform: scale(1.03); z-index: 10; }
        .netflix-track-inner { display: flex; gap: 20px; overflow-x: auto; scroll-snap-type: x mandatory; padding-bottom: 20px; scroll-behavior: smooth; }
        .netflix-track-inner::-webkit-scrollbar { display: none; }
      `;
      document.head.appendChild(netflixStyle);

      // 1. Navbar et Menu Mobile
      if (typeof btNavbar === "function") {
        document.getElementById("navbar").innerHTML = btNavbar("accueil");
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
        if (bnEl) bnEl.innerHTML = btMobileBottomNav("accueil"); // ← clé adaptée par page
      }
      // Liens du tiroir (composant centralisé bt-api.js, même liste que la navbar)
      if (typeof btMobileDrawerLinks === "function") {
        var dlEl = document.getElementById("mobile-drawer-links");
        if (dlEl) dlEl.innerHTML = btMobileDrawerLinks("accueil");
      }
      // Promo simulateur (composant centralisé bt-api.js)
      if (typeof btSimulatorPromo === "function") {
        var spLandEl = document.getElementById("simulator-promo-landing");
        if (spLandEl) spLandEl.innerHTML = btSimulatorPromo("landing");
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

      // 2. MOTEUR INFINI PARFAIT (Sans aucun va-et-vient)
      let carouselTimer = null;

      // Fonction pour les flèches manuelles
      window.scrollNetflix = function (direction) {
        const track = document.getElementById("netflix-track-inner");
        if (!track) return;
        const cardWidth = track.querySelector(".netflix-card").clientWidth + 20;
        track.scrollBy({ left: direction * cardWidth, behavior: "smooth" });
        resetTimer();
      };

      // Fonction automatique de boucle infinie
      const autoSlide = () => {
        const track = document.getElementById("netflix-track-inner");
        // S'il n'y a pas assez de cartes pour faire un joli carrousel, on ne fait rien
        if (!track || track.children.length < 4) return;

        const firstCard = track.firstElementChild;
        const cardWidth = firstCard.clientWidth + 20; // Largeur de la carte + l'espace (gap)

        // On avance doucement d'une case
        track.scrollBy({ left: cardWidth, behavior: "smooth" });

        // LE SECRET DE LA BOUCLE INFINIE :
        // 400ms après (quand l'animation est finie), on prend la carte de gauche et on la remet à droite
        setTimeout(() => {
          track.style.scrollBehavior = "auto"; // On coupe l'animation temporairement
          track.style.scrollSnapType = "none";

          track.appendChild(firstCard); // La première carte passe à la fin
          track.scrollLeft -= cardWidth; // On recule la vue pour que l'utilisateur ne voie pas le saut

          // On réactive les animations
          requestAnimationFrame(() => {
            track.style.scrollBehavior = "smooth";
            track.style.scrollSnapType = "x mandatory";
          });
        }, 400);
      };

      function resetTimer() {
        if (carouselTimer) clearInterval(carouselTimer);
        carouselTimer = setInterval(autoSlide, 5000); // 1.2 seconde
      }

      function startAutoCarousel() {
        resetTimer();
        const wrapper = document.getElementById("netflix-wrapper");
        if (wrapper) {
          // Pause si l'utilisateur met la souris dessus
          wrapper.onmouseenter = () => clearInterval(carouselTimer);
          wrapper.onmouseleave = () => resetTimer();
          // Pause sur mobile
          wrapper.ontouchstart = () => clearInterval(carouselTimer);
          wrapper.ontouchend = () => resetTimer();
        }
      }
      // ═══════════════════════════════════════════════════════════════
// HERO CARROUSEL — Régie publicitaire
// ═══════════════════════════════════════════════════════════════

      const heroCarousel = {
        slides: [],
        current: 0,
        timer: null,
        intervalMs: 5000,
      
        async init() {
          const brand = document.getElementById("hero-brand");
          const carousel = document.getElementById("hero-carousel");
          try {
            const slides = await btApi.get("/ads/homepage");
            if (!slides || slides.length === 0) {
              // Pas de campagne : on garde le hero de marque (#hero-brand), régie masquée
              console.log("[Hero] Aucune campagne active, hero de marque affiché");
              return;
            }
            // Campagne active : la régie reprend le hero
            this.slides = slides;
            if (carousel) carousel.classList.remove("hidden");
            if (brand) brand.classList.add("hidden");
            this.render();
            if (slides.length > 1) {
              this.start();
            }
          } catch (err) {
            console.warn("[Hero] API ads indisponible, hero de marque affiché :", err.message);
            // Le hero de marque reste affiché, aucune action
          }
        },
      
        render() {
          const track = document.getElementById("hero-slides-track");
          const indicators = document.getElementById("hero-indicators");
          const prevBtn = document.getElementById("hero-prev");
          const nextBtn = document.getElementById("hero-next");
          if (!track || !indicators) return;
      
          // Vider le fallback
          track.innerHTML = "";
      
          // Construire les slides
          track.innerHTML = this.slides.map((s, i) => this._slideHtml(s, i)).join("");
      
          // Indicateurs (uniquement si > 1 slide)
          if (this.slides.length > 1) {
            indicators.innerHTML = this.slides
              .map((_, i) => `<button class="hero-indicator ${i === 0 ? "active" : ""}" data-on-click="heroCarousel.goTo(${i})" aria-label="Slide ${i + 1}"></button>`)
              .join("");
            prevBtn.classList.remove("hidden");
            prevBtn.classList.add("md:flex");
            nextBtn.classList.remove("hidden");
            nextBtn.classList.add("md:flex");
          } else {
            indicators.innerHTML = "";
          }
      
          // Pause sur hover (desktop)
          const carouselEl = document.getElementById("hero-carousel");
          if (carouselEl && this.slides.length > 1) {
            carouselEl.addEventListener("mouseenter", () => this.pause());
            carouselEl.addEventListener("mouseleave", () => this.start());
            carouselEl.addEventListener("touchstart", () => this.pause(), { passive: true });
            carouselEl.addEventListener("touchend", () => this.start(), { passive: true });
          }
        },
      
        _slideHtml(s, i) {
          const cta = s.cta_link && s.cta_text
            ? `<a href="${this._escapeAttr(s.cta_link)}" class="inline-flex items-center gap-2 mt-8 px-8 py-4 bg-primary-fixed text-on-primary-fixed rounded-full font-bold text-base md:text-lg hover:scale-105 active:scale-95 transition-transform shadow-2xl">
                 ${this._escapeHtml(s.cta_text)}
                 <span class="material-symbols-outlined">arrow_forward</span>
               </a>`
            : "";
      
          const subtitle = s.subtitle
            ? `<p class="text-lg md:text-xl text-white/90 font-medium max-w-xl">${this._escapeHtml(s.subtitle)}</p>`
            : "";
      
          return `
            <div class="hero-slide ${i === 0 ? "active" : ""}" data-slide-index="${i}">
              <div class="absolute inset-0 z-0 overflow-hidden">
                <img
                  class="hero-bg w-full h-full object-cover brightness-50"
                  src="${this._escapeAttr(s.image_url || "")}"
                  alt="${this._escapeAttr(s.title || "")}"
                  data-on-load="heroFit(this)"
                  data-on-error="imgHide(this)"
                />
                <div class="hero-shade absolute inset-0 bg-gradient-to-t from-background via-transparent to-transparent opacity-90"></div>
              </div>
              <div class="hero-content absolute inset-0 flex items-center px-6 md:px-16">
                <div class="hero-poster-fig"><img src="${this._escapeAttr(s.image_url || "")}" alt="" loading="lazy" /></div>
                <div class="hero-text relative z-10 max-w-4xl">
                  <h1 class="text-4xl md:text-7xl font-extrabold font-headline text-white leading-tight mb-4 md:mb-6">
                    ${this._escapeHtml(s.title || "")}
                  </h1>
                  ${subtitle}
                  ${cta}
                </div>
              </div>
            </div>
          `;
        },
      
        // Image en portrait (affiche) → mode « affiche » pour cette slide
        _fit(img) {
          const slide = img.closest(".hero-slide");
          if (!slide || !img.naturalWidth || img.naturalHeight <= img.naturalWidth * 1.05) return;
          slide.classList.add("is-poster");
          slide.style.setProperty("--poster-ratio", String(img.naturalWidth / img.naturalHeight));
          const carousel = document.getElementById("hero-carousel");
          if (carousel) carousel.classList.add("has-poster");
        },

        goTo(idx) {
          const slides = document.querySelectorAll(".hero-slide");
          const indicators = document.querySelectorAll(".hero-indicator");
          slides.forEach((el, i) => el.classList.toggle("active", i === idx));
          indicators.forEach((el, i) => el.classList.toggle("active", i === idx));
          this.current = idx;
          this._restart();
        },
      
        next() {
          this.goTo((this.current + 1) % this.slides.length);
        },
      
        prev() {
          this.goTo((this.current - 1 + this.slides.length) % this.slides.length);
        },
      
        start() {
          if (this.slides.length <= 1) return;
          this.pause();
          this.timer = setInterval(() => this.next(), this.intervalMs);
        },
      
        pause() {
          if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
          }
        },
      
        _restart() {
          if (this.slides.length > 1) {
            this.pause();
            this.start();
          }
        },
      
        _escapeHtml(s) {
          if (!s) return "";
          return String(s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
        },
      
        _escapeAttr(s) {
          if (!s) return "";
          return String(s).replace(/"/g, "&quot;").replace(/</g, "&lt;");
        },
      };
      
      // Lancement au DOMContentLoaded
      window.addEventListener("DOMContentLoaded", () => heroCarousel.init());
      // 3. Chargement et Logique d'affichage
      async function loadPublicEvents(category = "") {
        const grid = document.getElementById("egrid");
        const countEl = document.getElementById("ecount");
        const emptyState = document.getElementById("eempty");
        const carouselTrack = document.getElementById("ct");

        try {
          // 1. On récupère les événements (jusqu'à 50 pour être large)
          const response = await btApi.get("/events?upcoming_only=true&limit=50");
          let allEvents =
            response.events || (Array.isArray(response) ? response : []);

          if (category && category !== "") {
            allEvents = allEvents.filter((e) => e.category === category);
          }

          if (!grid) return;

          if (allEvents.length === 0) {
            grid.innerHTML = "";
            if (emptyState) emptyState.classList.remove("hidden");
            if (carouselTrack) carouselTrack.innerHTML = "";
            if (countEl) countEl.textContent = "0 événement";
            return;
          }

          if (emptyState) emptyState.classList.add("hidden");
          
          const featuredEvents = allEvents.slice(0, 6);
          // Si peu d'events, on autorise le doublon ; sinon on skip les vedettes
          const upcomingEvents = allEvents.length > 10
            ? allEvents.slice(6, 14)
            : allEvents.slice(0, 8);

          // MISE À JOUR DU COMPTEUR (Seulement pour la grille du bas)
          if (countEl) {
            countEl.textContent = `${upcomingEvents.length} événement${upcomingEvents.length > 1 ? "s" : ""}`;
          }

          // --- AFFICHAGE DE LA GRILLE ---
          grid.innerHTML = upcomingEvents
            .map((event) => renderEventCard(event))
            .join("");

          // AJOUT DU BOUTON PERMANENT "DÉCOUVREZ PLUS"
          const btnContainer = document.createElement("div");
          btnContainer.className = "col-span-full flex justify-center mt-12";
          btnContainer.innerHTML = `
            <button data-on-click="go('event.html')" class="px-8 py-4 rounded-2xl bg-white border-2 border-primary text-primary font-bold hover:bg-primary hover:text-white transition-all duration-300 shadow-sm flex items-center gap-2 group">
                Découvrez plus d'événements
                <span class="material-symbols-outlined transition-transform group-hover:translate-x-1">arrow_forward</span>
            </button>
          `;
          grid.appendChild(btnContainer);

          // --- AFFICHAGE DU CARROUSEL VEDETTE (Sponsors) ---
          // Layout horizontal scroll (.netflix-card) TOUJOURS, peu importe le nombre
          // (85% mobile / 50% sm / 33% lg via CSS, donc déjà responsive iso-comportement).
          // Flèches + auto-scroll réservés à >3 events (sinon gênant/inutile à 1-2 cards).
          if (carouselTrack && category === "" && featuredEvents.length > 0) {
            const showArrows = featuredEvents.length > 3;
            carouselTrack.innerHTML = `
                    <div id="netflix-wrapper" class="relative group w-full">
                        ${showArrows ? `<button data-on-click="scrollNetflix(-1)" class="absolute left-0 top-0 bottom-0 z-20 bg-black/40 hover:bg-black/70 text-white w-10 md:w-14 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all rounded-l-2xl">
                            <span class="material-symbols-outlined text-3xl">chevron_left</span>
                        </button>` : ""}
                        <div id="netflix-track-inner" class="netflix-track-inner px-6 md:px-0">
                            ${featuredEvents.map((event) => renderNetflixCard(event)).join("")}
                        </div>
                        ${showArrows ? `<button data-on-click="scrollNetflix(1)" class="absolute right-0 top-0 bottom-0 z-20 bg-black/40 hover:bg-black/70 text-white w-10 md:w-14 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all rounded-r-2xl">
                            <span class="material-symbols-outlined text-3xl">chevron_right</span>
                        </button>` : ""}
                    </div>
                `;
            if (showArrows) startAutoCarousel();
          }
        } catch (error) {
          console.error("Erreur:", error);
        }
      }

      // Fonction pour dessiner une carte dans la grille
      function renderEventCard(event) {
        const d = new Date(event.event_date);
        const dateStr = !isNaN(d)
          ? d.toLocaleDateString("fr-FR", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })
          : "Bientôt";
        const priceAffichage =
          event.price > 0
            ? event.price.toLocaleString("fr-FR") + " FCFA"
            : "Gratuit";
        const cat = _btEscapeHtml(event.category || "Événement");
        // Chantier 17 : badge "Mis en avant" si event boosté ET visible ce bucket
        const boostBadge = (event.is_boosted && !event.is_sold_out)
          ? `<div class="absolute top-3 right-3 bg-gradient-to-r from-orange-500 to-red-500 text-white px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shadow-lg flex items-center gap-1">
               <span class="material-symbols-outlined text-[12px]" style="font-variation-settings: 'FILL' 1">local_fire_department</span>
               Mis en avant
             </div>`
          : "";

       // Badge "GRATUIT" si event sans prix (P2 events gratuits)
        const isFree = !event.price || event.price === 0;
        const freeBadge = (isFree && !event.is_boosted && !event.is_sold_out)
          ? `<div class="absolute top-3 right-3 bg-gradient-to-r from-green-500 to-emerald-600 text-white px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shadow-lg flex items-center gap-1">
               <span class="material-symbols-outlined text-[12px]" style="font-variation-settings: 'FILL' 1">card_giftcard</span>
               Gratuit
             </div>`
          : "";

        // Badge "COMPLET" (override boost + gratuit : rien à mettre en avant si sold-out)
        const soldOutBadge = event.is_sold_out
          ? `<div class="absolute top-3 right-3 bg-gray-900/90 backdrop-blur text-white px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shadow-lg flex items-center gap-1">
               <span class="material-symbols-outlined text-[12px]" style="font-variation-settings: 'FILL' 1">block</span>
               Complet
             </div>`
          : "";
        
        return `
            <div class="bg-white rounded-[1.5rem] p-3 shadow-sm border border-gray-100 hover:shadow-lg hover:border-primary/30 transition-all duration-300 cursor-pointer group flex flex-col" data-on-click="go('event_detail.html?id=${Number(event.id) || 0}')">
                <div class="relative h-44 rounded-2xl overflow-hidden mb-4 bg-gray-100 shrink-0">
                    <img src="${_btEscapeHtml(event.cover_image_url || "icons/event-default.svg")}" class="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105">
                    <div class="absolute top-3 left-3 bg-white/95 backdrop-blur px-3 py-1.5 rounded-lg text-[10px] font-black uppercase text-primary tracking-wider shadow-sm">
                        ${cat}
                    </div>
                    ${boostBadge}
                    ${freeBadge}
                    ${soldOutBadge}
                    ${event.is_demo ? '<div class="absolute bottom-3 left-3 bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shadow-sm">Exemple</div>' : ""}
                </div>
                <div class="px-2 flex flex-col flex-grow">
                    <h3 class="font-headline font-extrabold text-gray-900 text-lg line-clamp-2 mb-2 leading-tight group-hover:text-primary transition-colors">${_btEscapeHtml(event.title)}</h3>
                    <p class="text-xs text-gray-500 flex items-center gap-1.5 mb-4 font-medium mt-auto">
                        <span class="material-symbols-outlined text-[15px]">calendar_today</span> ${dateStr}
                    </p>
                    <div class="flex items-center justify-between pt-3 border-t border-gray-100">
                        <span class="text-[10px] text-gray-400 font-bold uppercase tracking-wider">Dès</span>
                        <span class="font-black text-primary text-base">${priceAffichage}</span>
                    </div>
                </div>
            </div>
          `;
      }

      // Construction de la carte (Avec vraie catégorie dynamique !)
     function renderNetflixCard(event, isCarousel = true) {
        const d = new Date(event.event_date);
        const dateStr = !isNaN(d)
          ? d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })
          : "Bientôt";
        const cardClass = isCarousel ? "netflix-card" : "w-full";

        const vraieCategorie = event.category ? event.category : "Événement";

        // Badge "Mis en avant" UNIQUEMENT si event boosté (Chantier 17).
        const boostBadge = (event.is_boosted && !event.is_sold_out)
          ? `<div class="absolute top-3 right-3 bg-gradient-to-r from-orange-500 to-red-500 text-white text-[9px] font-black uppercase px-2 py-1 rounded shadow-md flex items-center gap-1">
               <span class="material-symbols-outlined text-[11px]" style="font-variation-settings: 'FILL' 1">local_fire_department</span>
               Mis en avant
             </div>`
          : "";

         // Badge "Gratuit" P2 (si pas boosté et pas complet pour éviter cumul visuel)
        const isFree = !event.price || event.price === 0;
        const freeBadgeNetflix = (isFree && !event.is_boosted && !event.is_sold_out)
          ? `<div class="absolute top-3 right-3 bg-gradient-to-r from-green-500 to-emerald-600 text-white text-[9px] font-black uppercase px-2 py-1 rounded shadow-md flex items-center gap-1">
               <span class="material-symbols-outlined text-[11px]" style="font-variation-settings: 'FILL' 1">card_giftcard</span>
               Gratuit
             </div>`
          : "";

        // Badge "COMPLET" override (Chantier UX pré-lancement : informer avant clic)
        const soldOutBadgeNetflix = event.is_sold_out
          ? `<div class="absolute top-3 right-3 bg-gray-900/90 backdrop-blur text-white text-[9px] font-black uppercase px-2 py-1 rounded shadow-md flex items-center gap-1">
               <span class="material-symbols-outlined text-[11px]" style="font-variation-settings: 'FILL' 1">block</span>
               Complet
             </div>`
          : "";
       
        return `
            <div class="${cardClass}" data-on-click="go('event_detail.html?id=${Number(event.id) || 0}')">
                <div class="relative h-56 md:h-64 rounded-2xl overflow-hidden shadow-lg bg-gray-900 border border-gray-800">
                    <img src="${_btEscapeHtml(event.cover_image_url || "default-event.jpg")}" class="w-full h-full object-cover opacity-80 transition-opacity duration-300 hover:opacity-100">
                    <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-transparent"></div>
                    
                    ${boostBadge}
                    ${freeBadgeNetflix}
                    ${soldOutBadgeNetflix}
                    ${event.is_demo ? '<div class="absolute top-3 left-3 bg-amber-100 text-amber-800 text-[9px] font-black uppercase px-2 py-1 rounded shadow-md">Exemple</div>' : ""}
                    <div class="absolute bottom-4 left-4 right-4">
                        <h3 class="text-white font-extrabold text-base md:text-lg line-clamp-1 leading-tight">${_btEscapeHtml(event.title)}</h3>
                        <p class="text-primary-fixed font-bold text-[10px] uppercase mt-1">
                            ${vraieCategorie} • ${dateStr}
                        </p>
                    </div>
                </div>
            </div>
        `;
      }

      // Lancement immédiat
      window.addEventListener("DOMContentLoaded", () => loadPublicEvents(""));
      document.getElementById("footer").innerHTML = btFooter();

// Recherche du bandeau mobile (ex-onclick en ligne)
function mobileSearch() {
  const q = document.getElementById("mobile-search").value.trim();
  if (q) window.location.href = "event.html?search=" + encodeURIComponent(q);
}

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  heroCarousel: () => heroCarousel, scrollNetflix: () => window.scrollNetflix, mobileSearch: () => mobileSearch,
});
// Ajustement de l'image du carrousel au chargement (affichage seulement)
window.BT_AUTO_ACTIONS_LAZY = Object.assign(window.BT_AUTO_ACTIONS_LAZY || {}, {
  heroFit: () => (img) => heroCarousel._fit(img),
});
