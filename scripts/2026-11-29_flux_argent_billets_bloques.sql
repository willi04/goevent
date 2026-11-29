-- ═══════════════════════════════════════════════════════════════════════════
-- Flux d'argent (29/11/2026) — libération des billets bloqués « en attente de paiement »
-- depuis mai-juin 2026 (19 billets au 29/11 : 17 commandes des 20-21/05, 2 du 10/06).
-- NGSER n'a jamais répondu lisiblement pour eux : l'ancienne purge les gardait À VIE
-- (paiements « pending », codes promo réservés ; places déjà recorrigées, cf. étape 3).
--
-- À lancer dans la console SQL Neon (production) AVANT le déploiement du lot, en une fois.
-- Idempotent : relancé, il ne trouve plus rien (le filtre porte sur « en_attente_om »).
-- Rien n'est supprimé : statut « expire_sans_preuve », paiement « expired ». Si un paiement réel
-- remontait plus tard, le nouveau code le traiterait comme paiement tardif (billet réactivé
-- ou remboursement intégral créé).
-- ═══════════════════════════════════════════════════════════════════════════

-- 0. Contrôle avant : doit lister les 19 billets (événements 3, 13, 14 ; aucun après le 30/06/2026)
SELECT id, event_id, payment_ref, purchased_at
FROM tickets
WHERE payment_status = 'en_attente_om' AND purchased_at < '2026-07-01'
ORDER BY purchased_at;

BEGIN;

CREATE TEMP TABLE _bloques ON COMMIT DROP AS
SELECT id, event_id, payment_ref
FROM tickets
WHERE payment_status = 'en_attente_om' AND purchased_at < '2026-07-01'
FOR UPDATE;

-- 1. Paiements « pending » de ces billets → expired
UPDATE payments p SET status = 'expired'
FROM _bloques b
WHERE p.ticket_id = b.id AND p.transaction_id = b.payment_ref AND p.status = 'pending';

-- 2. Codes promo réservés : compteur rendu, usage libéré
UPDATE promo_codes pc SET used_count = GREATEST(0, pc.used_count - x.n)
FROM (SELECT pu.promo_id, count(*) AS n
      FROM promo_usages pu JOIN _bloques b ON b.id = pu.ticket_id
      WHERE pu.status = 'reserved' GROUP BY pu.promo_id) x
WHERE pc.id = x.promo_id;

UPDATE promo_usages pu SET status = 'released'
FROM _bloques b
WHERE pu.ticket_id = b.id AND pu.status = 'reserved';

-- 3. Places : NE PAS décrémenter seats_sold. Relevé du 29/11 (branche de test) : les 3 événements
--    concernés (3, 13, 14) ont déjà seats_sold = billets payés (0, 1, 1) — ces places avaient été
--    corrigées à la main. Retirer 19 places fausserait les compteurs (et les 3 dates sont passées).

-- 4. Billets : expirés sans preuve (trace conservée)
UPDATE tickets t SET payment_status = 'expire_sans_preuve'
FROM _bloques b
WHERE t.id = b.id;

-- 5. Trace dans le journal de sécurité
INSERT INTO security_logs (event_type, details, created_at)
SELECT 'ticket_expired_no_proof',
       'Script 2026-11-29 : ' || count(*) || ' billet(s) bloqué(s) depuis mai-juin libéré(s)', (now() AT TIME ZONE 'utc')
FROM _bloques;

COMMIT;

-- 6. Contrôle après : 0 ligne attendue
SELECT count(*) AS encore_bloques
FROM tickets
WHERE payment_status = 'en_attente_om' AND purchased_at < '2026-07-01';
