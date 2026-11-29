// Point d'entrée du bundle Sentry auto-hébergé (web/vendor/sentry-browser-<version>.min.js).
// Expose window.Sentry comme le script CDN ; seules les fonctions utilisées sont incluses.
export { init, captureException, captureMessage, setUser, setTag, withScope, browserTracingIntegration } from "@sentry/browser";
