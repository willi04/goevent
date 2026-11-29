// Extrait de admin-login.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
// LE GARDE-BARRIÈRE (La logique de sécurité)
// LE GARDE-BARRIÈRE
document
  .getElementById("admin-login-form")
  .addEventListener("submit", async function (e) {
    e.preventDefault();

    const phone_number = document.getElementById("phone").value.trim(); // Modifié ici
    const pin_code = document.getElementById("pin").value.trim(); // Modifié ici
    const btn = document.getElementById("submit-btn");
    const errBox = document.getElementById("error-msg");
    const errText = document.getElementById("error-text");

    btn.innerHTML =
      '<span class="material-symbols-outlined animate-spin align-middle">progress_activity</span> Authentification...';
    btn.disabled = true;
    errBox.classList.add("hidden");

    try {
      // On appelle ton API avec les bonnes clés !
      // Mode cookie : jeton de renouvellement en cookie HttpOnly, rien dans le navigateur.
      const first = await btApi.post("/auth/login", {
        phone_number,
        pin_code,
      }, { headers: { "X-GoEvent-Auth": "cookie" } });
      // Double authentification : code de l'application (ou activation guidée) avant la session
      const res = await btCompleteLogin(first, { headers: { "X-GoEvent-Auth": "cookie" } });

      if (
        res.user.role === "admin" ||
        res.user.role === "staff" ||
        res.user.role === "commercial"
      ) {
        btAuth.setSession(res.access_token, res.user);
        if (res.user.must_change_pin) {
          showPinChange(pin_code);
          return;
        }
        window.location.href = "admin.html";
      } else {
        // Pas un compte de l'équipe : la session ouverte est refermée aussitôt.
        btAuth.setSession(res.access_token, res.user);
        btApi.post("/auth/logout", {}).catch(() => {});
        errText.textContent =
          "Accès refusé : Ce portail est strictement réservé au personnel GoEvent.";
        errBox.classList.remove("hidden");
      }
    } catch (error) {
      errText.textContent = error.message || "Numéro ou PIN incorrect.";
      errBox.classList.remove("hidden");
    } finally {
      btn.innerHTML = "Accéder au tableau de bord";
      btn.disabled = false;
    }
  });
// ── Changement obligatoire du PIN provisoire ──
let provisionalPin = null;
function showPinChange(oldPin) {
  provisionalPin = oldPin;
  document.getElementById("admin-login-form").classList.add("hidden");
  document.getElementById("pin-change-form").classList.remove("hidden");
  document.getElementById("new-pin").focus();
}
if (/[?&]pin=1/.test(location.search)) {
  const box = document.getElementById("error-msg");
  document.getElementById("error-text").textContent = "Reconnectez-vous avec votre code PIN provisoire pour choisir votre propre code.";
  box.classList.remove("hidden");
  try { _btLsDel(); _btClearHint(); } catch (e) {}
}
document.getElementById("pin-change-form").addEventListener("submit", async function (e) {
  e.preventDefault();
  const p1 = document.getElementById("new-pin").value.trim();
  const p2 = document.getElementById("new-pin2").value.trim();
  const err = document.getElementById("pin-error");
  const btn = document.getElementById("pin-btn");
  err.classList.add("hidden");
  if (!/^\d{6}$/.test(p1)) { err.textContent = "Le code PIN doit contenir 6 chiffres."; err.classList.remove("hidden"); return; }
  if (p1 !== p2) { err.textContent = "Les deux codes ne sont pas identiques."; err.classList.remove("hidden"); return; }
  btn.disabled = true;
  try {
    await btApi.put("/auth/pin", { old_pin: provisionalPin, new_pin: p1 });
    const u = btAuth.getUser() || {};
    u.must_change_pin = false;
    btAuth.save(btAuth.getToken(), null, u);
    provisionalPin = null;
    window.location.href = "admin.html";
  } catch (ex) {
    err.textContent = ex.message || "Erreur";
    err.classList.remove("hidden");
    btn.disabled = false;
  }
});
