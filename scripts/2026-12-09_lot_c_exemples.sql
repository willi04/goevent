-- ═══════════════════════════════════════════════════════════════════════════
-- Lot C (09/12/2026) — événements d'exemple (vitrine en attendant les vrais événements)
--
-- Décision CTO du 08/12 : TOUS les événements publics existants sont fictifs ; page d'accueil
-- non vide ; aucun nom réel (personne, institution, entreprise, lieu identifiable).
--
-- Ordre (console SQL Neon, branche production) :
--   ÉTAPE 1 : l'ALTER ci-dessous, seul, AVANT le push (events est lue par toutes les routes).
--   ÉTAPE 2 : le reste du script (contrôle, transaction, contrôle), AVANT le push aussi.
--   ÉTAPE 3 : push du lot C.
-- Idempotent : relancé, il remet les mêmes valeurs. Rien n'est supprimé (billets de test,
-- codes promo et boosts restent attachés à leurs événements).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── ÉTAPE 1 (seule, avant tout le reste) ────────────────────────────────────
SET lock_timeout = '5s';
ALTER TABLE events ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;


-- ── ÉTAPE 2 ─────────────────────────────────────────────────────────────────
-- 0. Contrôle avant : 59 événements publics au plus, aucun créé après le 08/12/2026
SELECT count(*) AS publics, max(id) AS id_max, max(created_at) AS dernier_cree
FROM events WHERE visibility = 'public';

BEGIN;

-- 1. Tous les événements publics existants (ids 1 à 59) deviennent des exemples
UPDATE events SET is_demo = true
WHERE visibility = 'public' AND id <= 59;

-- 2. Vitrine : 13 exemples, noms génériques, dates de janvier à mars 2027 (heure de Bangui − 1 h
--    = UTC), prix réalistes, rattachés au compte « Exemples GoEvent » (17)
CREATE TEMP TABLE _vitrine (
  id INT, title TEXT, location TEXT, event_date TIMESTAMP, total_seats INT, tiers JSONB, description TEXT
) ON COMMIT DROP;

INSERT INTO _vitrine VALUES
 (44, 'Nuit afro-zouk live', 'Salle de concert, Bangui', '2027-01-16 19:00', 800,
  '[{"name":"Standard","price":5000},{"name":"VIP","price":15000}]',
  '<p>Une soirée live avec des artistes afro-zouk de la sous-région.</p>'),
 (46, 'Sommet tech et innovation', 'Centre de conférences, Bangui', '2027-01-23 08:00', 300,
  '[{"name":"Standard","price":10000}]',
  '<p>Une journée de conférences sur le numérique, la fintech et l''innovation en Afrique francophone.</p>'),
 (50, 'Soirée stand-up', 'Salle de spectacle, Bangui', '2027-01-30 18:30', 250,
  '[{"name":"Standard","price":3000},{"name":"Premier rang","price":7000}]',
  '<p>Une soirée d''humour avec les jeunes talents du stand-up.</p>'),
 (55, 'Nuit du cinéma africain', 'Jardin culturel, Bangui', '2027-02-06 18:00', 300,
  '[{"name":"Entrée","price":2000}]',
  '<p>Projection en plein air de films primés du continent.</p>'),
 (57, 'Concert gospel de louange', 'Grande salle, Bangui', '2027-02-13 16:00', 1000,
  '[{"name":"Entrée","price":2000}]',
  '<p>Une soirée de louange avec chorales et artistes gospel.</p>'),
 (48, 'Tournoi de football inter-quartiers', 'Stade municipal, Bangui', '2027-02-14 14:00', 2000,
  '[{"name":"Tribune","price":1000},{"name":"Tribune couverte","price":3000}]',
  '<p>La finale du tournoi des quartiers, ambiance garantie en tribunes.</p>'),
 (53, 'Salon de la gastronomie centrafricaine', 'Esplanade, Bangui', '2027-02-20 09:00', 1500,
  '[{"name":"Entrée","price":1000}]',
  '<p>Dégustations, chefs et producteurs locaux sur deux jours.</p>'),
 (49, 'Théâtre : Le Retour au village', 'Centre culturel, Bangui', '2027-02-27 17:00', 250,
  '[{"name":"Standard","price":3000}]',
  '<p>Une pièce contemporaine sur la jeunesse et la tradition.</p>'),
 (56, 'Exposition d''art contemporain', 'Galerie d''art, Bangui', '2027-03-06 09:00', 300,
  '[{"name":"Entrée libre","price":0}]',
  '<p>Exposition gratuite d''artistes plasticiens.</p>'),
 (54, 'Défilé de mode', 'Salle des fêtes, Bangui', '2027-03-13 18:00', 300,
  '[{"name":"Standard","price":10000},{"name":"VIP","price":25000}]',
  '<p>Défilé de créateurs centrafricains et invités de la sous-région.</p>'),
 (59, 'Course solidaire pour l''éducation', 'Départ centre-ville, Bangui', '2027-03-20 06:00', 800,
  '[{"name":"Dossard","price":2000}]',
  '<p>Course de 10 km au profit de la scolarisation des enfants.</p>'),
 (52, 'Afterwork entrepreneurs', 'Lounge, Bangui', '2027-03-25 17:30', 120,
  '[{"name":"Entrée","price":5000}]',
  '<p>Rencontre entre professionnels et porteurs de projets.</p>'),
 (51, 'Atelier marketing digital', 'Espace coworking, Bangui', '2027-03-27 08:00', 40,
  '[{"name":"Place","price":15000}]',
  '<p>Une journée de formation pratique pour vendre en ligne.</p>');

UPDATE events e SET
  title = v.title, location = v.location, event_date = v.event_date, description = v.description,
  total_seats = v.total_seats, seats_sold = 0, ticket_tiers = v.tiers,
  price = (SELECT min((t->>'price')::float) FROM jsonb_array_elements(v.tiers) t),
  organizer_id = 17, is_demo = true, is_active = true,
  deactivated_reason = NULL, deactivated_at = NULL, deactivated_by = NULL
FROM _vitrine v
WHERE e.id = v.id AND e.visibility = 'public';

-- 3. Tous les autres événements publics existants : retirés du site (motif journalisé en base)
UPDATE events SET is_active = false,
  deactivated_reason = 'Exemple retiré (lot C)', deactivated_at = now() AT TIME ZONE 'utc'
WHERE visibility = 'public' AND id <= 59 AND is_active
  AND id NOT IN (44, 46, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 59);

-- 4. Compte des exemples : nom neutre (affiché « Organisé par »)
UPDATE users SET org_name = 'Exemples GoEvent', full_name = 'Exemples GoEvent' WHERE id = 17;

-- 5. Comptes organisateurs du jeu de démonstration aux noms d'entités réelles (aucune connexion) :
--    nom neutre et compte désactivé (plus listés dans /organizers ; leurs événements, déjà retirés,
--    restent invisibles). NE PAS y ajouter de compte d'une vraie personne.
UPDATE users SET org_name = 'Organisateur exemple ' || id, full_name = 'Organisateur exemple ' || id,
  is_active = false
WHERE role = 'organizer'
  AND id IN (25, 26, 27, 28, 45, 46, 47, 48, 53, 54, 55, 56, 57, 58, 59, 60, 61);

COMMIT;

-- 6. Contrôles après
--    a) 13 exemples en ligne, tous à venir, compte 17
SELECT id, title, location, event_date + interval '1 hour' AS heure_bangui, price, organizer_id
FROM events WHERE visibility = 'public' AND is_active ORDER BY event_date;
--    b) aucun événement public actif hors exemples (doit renvoyer 0)
SELECT count(*) FROM events WHERE visibility = 'public' AND is_active AND NOT is_demo;
--    c) organisateurs encore listés publiquement
SELECT id, org_name, full_name FROM users WHERE role = 'organizer' AND is_active ORDER BY id;
