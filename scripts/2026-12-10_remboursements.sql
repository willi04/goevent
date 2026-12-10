-- Publication de la Politique de remboursements (10/12/2026)
-- Nouvelle version construite à partir de la version EN LIGNE (site_page_revisions 10) par
-- remplacements exacts. Append-only : retour arrière par le back-office (Contenu → Pages légales
-- → Versions → republier la version 10). À lancer sur Neon (production), en une fois.

BEGIN;

DO $chk$
BEGIN
  IF (SELECT max(id) FROM site_page_revisions WHERE slug = 'remboursements') <> 10
     OR (SELECT md5(body_html) FROM site_page_revisions WHERE id = 10) <> '0f720f28784ff7c17ca49d2c20b9907f' THEN
    RAISE EXCEPTION 'La page a changé depuis la préparation du script : rien n''est publié.';
  END IF;
END $chk$;

INSERT INTO site_page_revisions (slug, title, body_html, note, created_at)
SELECT slug, title, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body_html, $gx$(annulation par l'Organisateur, événement reporté, fraude technique avérée)$gx$, $gx$(annulation de l'événement, report, erreur technique, paiement reçu alors que la place n'était plus disponible)$gx$), $gx$          <li>Vous serez automatiquement remboursé(e) intégralement du prix de votre billet.</li>$gx$, $gx$          <li>Vous êtes prévenu(e) par e-mail et automatiquement remboursé(e) du prix payé pour votre billet, après réduction éventuelle d'un code promo.</li>$gx$), $gx$          <li>Le remboursement est effectué via Orange Money sur le numéro utilisé pour l'achat.</li>$gx$, $gx$          <li>Le remboursement est effectué via Orange Money sur le numéro Orange Money enregistré dans votre compte (à défaut, votre numéro de téléphone). Vérifiez-le dans vos Paramètres.</li>$gx$), $gx$<li>Les frais de service (4 %) restent acquis à GoEvent et ne sont pas remboursés.</li>
        </ul>$gx$, $gx$<li>Les frais de service (4 %) restent acquis à GoEvent et ne sont pas remboursés.</li>
          <li>Ce remboursement est dû même si l'Organisateur a déjà perçu une partie des revenus de l'événement (avance sur recettes) : GoEvent vous rembourse et se charge de récupérer ces sommes auprès de lui.</li>
        </ul>$gx$), $gx$          <li>Si vous ne pouvez pas y assister à la nouvelle date, vous pouvez demander le remboursement intégral dans un délai de <strong>7 jours</strong> après l'annonce du report.</li>$gx$, $gx$          <li>Si vous ne pouvez pas y assister à la nouvelle date, vous pouvez demander le remboursement du prix payé pour votre billet (frais de service non compris) dans un délai de <strong>7 jours</strong> après l'annonce du report, en écrivant au support avec votre numéro de billet.</li>$gx$), $gx$        <h2>3. Cas dans lesquels aucun remboursement n'est dû</h2>$gx$, $gx$        <h3>2.5 Paiement reçu alors que la place n'était plus disponible</h3>
        <p>
          Il arrive qu'Orange Money confirme un paiement après l'expiration de votre réservation (délai de
          paiement dépassé, paiement abandonné puis validé plus tard) :
        </p>
        <ul>
          <li>si des places restent disponibles et que l'événement n'a pas commencé, vos billets sont réactivés automatiquement ;</li>
          <li>sinon, ou si l'événement a été annulé, vous êtes remboursé(e) de la <strong>totalité du montant débité, frais de service compris</strong>.</li>
        </ul>

        <h2>3. Cas dans lesquels aucun remboursement n'est dû</h2>$gx$), $gx$          <li><strong>Perte ou vol</strong> du QR code (le QR code est sécurisé et nominatif, donc unique)</li>$gx$, $gx$          <li><strong>Perte ou vol</strong> du QR code : vous pouvez en obtenir un nouveau depuis votre espace tant que le billet n'a pas été utilisé ; l'ancien est alors désactivé</li>$gx$), $gx$          <li><strong>Ticket déjà utilisé</strong> à votre nom (impossibilité d'entrer une seconde fois)</li>
        </ul>$gx$, $gx$          <li><strong>Ticket déjà utilisé</strong> à votre nom (impossibilité d'entrer une seconde fois)</li>
          <li><strong>Billet gratuit ou billet de courtoisie</strong> (invitation offerte par l'Organisateur) : aucun montant n'ayant été payé, rien n'est remboursé, y compris en cas d'annulation de l'événement</li>
          <li><strong>Fin des ventes</strong> : aucun billet ne peut être acheté après l'heure de fin des ventes fixée par l'Organisateur</li>
        </ul>$gx$), $gx$          <li>Le remboursement porte sur le montant net effectivement encaissé</li>$gx$, $gx$          <li>Le remboursement porte sur le prix payé pour le billet, après réduction éventuelle ; les frais de service (4 %) ne sont remboursés que dans le cas prévu à l'article 2.5</li>$gx$), $gx$            <tr class="bg-neutral-50">
              <td class="border border-emerald-200 p-3">Force majeure</td>$gx$, $gx$            <tr class="bg-neutral-50">
              <td class="border border-emerald-200 p-3">Paiement reçu alors que la place n'était plus disponible</td>
              <td class="border border-emerald-200 p-3">14 jours ouvrables</td>
            </tr>
            <tr>
              <td class="border border-emerald-200 p-3">Force majeure</td>$gx$), $gx$Version du 29 octobre 2026$gx$, $gx$Version du 10 décembre 2026$gx$),
  'Lots A, K, L : prix payé, numéro de remboursement, avance, paiement tardif (2.5), billets gratuits et de courtoisie, QR perdu, fin des ventes', now()
FROM site_page_revisions WHERE id = 10;

COMMIT;

-- Contrôle : une nouvelle version, avec les nouveaux textes
SELECT id, slug, length(body_html) AS taille, created_at,
       position('2.5 Paiement reçu' in body_html) > 0 AS paiement_tardif,
       position('billet de courtoisie' in body_html) > 0 AS courtoisie
FROM site_page_revisions WHERE slug = 'remboursements' ORDER BY id DESC LIMIT 1;
