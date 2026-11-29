// Extrait de confidentialite.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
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
