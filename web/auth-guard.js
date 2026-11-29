// ============================================================
//  GoEvent — auth-guard.js
//  Protection des pages par authentification et rôle
// ============================================================

/**
 * Vérifie si l'utilisateur est connecté et a le bon rôle.
 * À appeler en haut de chaque page protégée.
 *
 * @param {string[]|null} allowedRoles - Rôles autorisés. null = tous les connectés.
 * @param {string} redirectTo - Page de redirection si non autorisé.
 */
// Source unique : btAuth (bt-api.js), qui gère l'ancien mode (localStorage) et le mode cookie
// (rien en stockage : rôle lu dans l'indicateur ge_auth, profil en mémoire après btAuth.ready()).
function _agUser() {
    if (typeof btAuth !== "undefined") return btAuth.isLogged() ? btAuth.getUser() : null;
    // Appel avant bt-api.js (requireGuest dans le <head> des pages de connexion) : lecture directe
    try {
        if (localStorage.getItem("bt_refresh_token")) return JSON.parse(localStorage.getItem("bt_user") || "null");
    } catch (e) {}
    const m = document.cookie.match(/(?:^|;\s*)ge_auth=([^;]*)/);
    return m && m[1] ? { role: decodeURIComponent(m[1]) } : null;
}

function _agLegacyToken() {
    if (typeof btAuth !== "undefined") return btAuth.mode() === "legacy" ? (btAuth.getToken() || "") : null;
    try { return localStorage.getItem("bt_refresh_token") ? (localStorage.getItem("bt_token") || "") : null; } catch (e) { return null; }
}

function requireAuth(allowedRoles = null, redirectTo = "login.html") {
    const user = _agUser();

    // 1. Pas de session → login
    if (!user) {
        _redirectWithMessage(redirectTo, "Connectez-vous pour accéder à cette page.");
        return false;
    }
    // 2. Rôle non autorisé → accueil
    if (allowedRoles && !allowedRoles.includes(user.role)) {
        _redirectWithMessage("index.html", "Accès refusé — vous n'avez pas les droits nécessaires.");
        return false;
    }

    return true;
}

/**
 * Redirige vers login si connecté (pour login.html et signup.html).
 * Évite qu'un utilisateur déjà connecté revienne sur ces pages.
 *
 * @param {string} redirectTo - Page de redirection si déjà connecté.
 */
function requireGuest(redirectTo = null) {
    const user = _agUser();
    const token = _agLegacyToken();          // null = mode cookie ; chaîne = ancien mode
    const legacy = token !== null;

    if (user && (!legacy || (token && !_isTokenExpired(token)))) {
        const dest = redirectTo || _getDashboardByRole(user.role);
        window.location.href = dest;
        return false;
    }
    return true;
}

/**
 * Retourne l'utilisateur connecté ou null.
 */
function getAuthUser() {
    return _agUser();
}

/**
 * Déconnecte l'utilisateur et redirige vers l'accueil.
 */
function authLogout() {
    sessionStorage.clear();
    if (typeof btAuth !== "undefined") return btAuth.logout();
    window.location.href = "index.html";
}

// ── Fonctions internes ────────────────────────────────────────

function _isTokenExpired(token) {
    try {
        const payload = JSON.parse(atob(token.split(".")[1]));
        return payload.exp && Date.now() / 1000 > payload.exp;
    } catch {
        return true; // Token malformé = expiré
    }
}

function _redirectWithMessage(page, message) {
    sessionStorage.setItem("auth_message", message);
    window.location.href = page;
}

function _getDashboardByRole(role) {
    if (role === "admin")     return "admin.html";
    if (role === "staff")     return "admin.html";
    if (role === "organizer") return "organisation_dashboard.html";
    if (role === "agent")     return "scanner.html";
    return "user_dashboard.html";
}

// Affiche le message d'auth si présent (à appeler sur login.html)
function showAuthMessage() {
    const msg = sessionStorage.getItem("auth_message");
    if (msg) {
        sessionStorage.removeItem("auth_message");
        if (typeof btToast === "function") btToast(msg, "error");
    }
}
