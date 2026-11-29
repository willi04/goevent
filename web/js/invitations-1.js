// Extrait de invitations.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
// Composants partagés (même menu, tiroir, pied de page et barre mobile que les autres pages)
document.getElementById("navbar").innerHTML = btNavbar("invitations");
if (typeof btMobileDrawerHeader === "function") document.getElementById("mobile-drawer-header").innerHTML = btMobileDrawerHeader();
if (typeof btMobileDrawerSections === "function") document.getElementById("mobile-drawer-sections").innerHTML = btMobileDrawerSections();
if (typeof btMobileBottomNav === "function") document.getElementById("bottom-nav-mobile").innerHTML = btMobileBottomNav("invitations");
if (typeof btMobileDrawerLinks === "function") document.getElementById("mobile-drawer-links").innerHTML = btMobileDrawerLinks("invitations");
document.getElementById("footer").innerHTML = btFooter();
function toggleMobileMenu() {
  var menu = document.getElementById("mobile-menu"), drawer = document.getElementById("mobile-drawer");
  if (menu.classList.contains("hidden")) {
    menu.classList.remove("hidden");
    setTimeout(function () { menu.classList.remove("opacity-0"); drawer.classList.remove("translate-x-full"); }, 10);
  } else {
    menu.classList.add("opacity-0"); drawer.classList.add("translate-x-full");
    setTimeout(function () { menu.classList.add("hidden"); }, 300);
  }
}
