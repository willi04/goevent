// Répartition des pages entre les feuilles compilées (web/css/tw-*.css).
// Une page nouvelle doit être ajoutée à un groupe, sinon elle n'a pas de styles.
//  site-r : pages au gabarit « arrondis larges » (rounded-lg = 1rem, rounded-xl = 1.5rem)
//  site   : pages au gabarit Tailwind par défaut (rounded-lg = 0.5rem, rounded-xl = 0.75rem)
//  app    : back-office et scanner (thème Tailwind par défaut, sans plugin, comme avant)
//  ticket : billet (thème par défaut + couleur primary)
module.exports = {
  "site-r": ["a_propos", "checkout", "event", "event_detail", "index", "invitations", "login", "signup"],
  site: ["artist_dashboard", "centre_aide", "cgu", "confidentialite", "feedback", "follow", "mentions",
         "organisation_dashboard", "partenaire", "remboursements", "user_dashboard"],
  app: ["admin", "admin-login", "scanner"],
  ticket: ["ticket_view"],
};
