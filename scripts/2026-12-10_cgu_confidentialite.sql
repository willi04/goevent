-- Publication des CGU et de la politique de confidentialité (10/12/2026)
-- Nouvelles versions construites à partir des versions EN LIGNE (site_page_revisions 7 et 8) par
-- remplacements exacts. Append-only : les anciennes versions restent dans l'historique du
-- back-office (Contenu → Pages légales → Versions) pour un retour arrière.
-- À lancer sur Neon (production), en une fois. Contrôles avant / après en fin de fichier.

BEGIN;

-- Garde-fou : les versions en ligne doivent être exactement celles qui ont servi de base
DO $chk$
BEGIN
  IF (SELECT max(id) FROM site_page_revisions WHERE slug = 'cgu') <> 7
     OR (SELECT max(id) FROM site_page_revisions WHERE slug = 'confidentialite') <> 8
     OR (SELECT md5(body_html) FROM site_page_revisions WHERE id = 7) <> 'cbfe44129c961fc53aad916d5612d496'
     OR (SELECT md5(body_html) FROM site_page_revisions WHERE id = 8) <> '58b164ea2e379537933bf963694d46d6' THEN
    RAISE EXCEPTION 'Les pages ont changé depuis la préparation du script : rien n''est publié.';
  END IF;
END $chk$;

INSERT INTO site_page_revisions (slug, title, body_html, note, created_at)
SELECT slug, title, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body_html, $gx$          <li><strong>Commission</strong> : pourcentage prélevé par GoEvent sur chaque billet vendu.</li>
        </ul>$gx$, $gx$          <li><strong>Commission</strong> : pourcentage prélevé par GoEvent sur chaque billet vendu.</li>
          <li><strong>Billet de courtoisie</strong> : billet gratuit et nominatif émis par un Organisateur pour une personne qu'il invite à son Événement (article 6.6).</li>
          <li><strong>Avance sur recettes</strong> : versement anticipé d'une partie des revenus d'un Événement, consenti par GoEvent avant sa tenue (article 6.3.3).</li>
        </ul>$gx$), $gx$          <li>Une adresse e-mail valide</li>$gx$, $gx$          <li>Une adresse e-mail valide, confirmée par un code à 6 chiffres envoyé à cette adresse</li>$gx$), $gx$          d'accès, il doit en informer GoEvent dans les plus brefs délais.
        </p>$gx$, $gx$          d'accès, il doit en informer GoEvent dans les plus brefs délais.
        </p>
        <p>
          Seule une adresse e-mail <strong>confirmée</strong> permet de récupérer le code PIN et reçoit les
          alertes de sécurité. Tant qu'une adresse n'est pas confirmée, les billets peuvent y être envoyés,
          mais elle ne permet pas de récupérer le compte.
        </p>
        <p>
          Le changement d'adresse e-mail exige la saisie du code PIN, puis la confirmation de la nouvelle
          adresse par un code. L'ancienne adresse est prévenue du changement et reste active jusqu'à cette
          confirmation.
        </p>$gx$), $gx$          <li>Créer et publier des événements payants</li>$gx$, $gx$          <li>Créer et publier des événements payants ou gratuits</li>$gx$), $gx$          <li>Recevoir leurs paiements via Orange Money après validation</li>$gx$, $gx$          <li>Fixer l'heure de fin des ventes en ligne, suspendre puis reprendre les ventes</li>
          <li>Émettre des billets de courtoisie, dans la limite prévue à l'article 6.6</li>
          <li>Contrôler eux-mêmes les entrées avec le scanner GoEvent, y compris sans connexion internet</li>
          <li>Recevoir leurs paiements via Orange Money après validation par GoEvent et, le cas échéant, une avance sur recettes</li>
          <li>Être informés par e-mail de leurs ventes et de leurs versements</li>$gx$), $gx$          Pour les <strong>premiers Organisateurs partenaires fondateurs</strong>, GoEvent
          applique une commission Organisateur de <strong>0 %</strong> sur les trois premiers
          événements organisés sur la Plateforme. Les frais de service Acheteur restent dus.$gx$, $gx$          <strong>Offre fondateurs</strong> : GoEvent peut désigner jusqu'à <strong>cinq (5) Organisateurs
          fondateurs</strong>. Pour chacun d'eux, la commission Organisateur est de <strong>0 %</strong> sur
          son <strong>premier événement payant</strong> publié sur la Plateforme, désigné par GoEvent. Les
          frais de service Acheteur (4 %) restent dus. Le taux applicable est celui en vigueur au moment de
          chaque achat.$gx$), $gx$        <h3>6.3 Versement aux Organisateurs</h3>
        <p>
          Les revenus issus de la billetterie sont versés à l'Organisateur après l'événement,
          sous un délai maximal de <strong>48 heures ouvrables</strong> suivant la demande de
          versement. Les versements sont effectués par Orange Money sur le numéro renseigné par
          l'Organisateur.
        </p>$gx$, $gx$        <h3>6.3 Versement aux Organisateurs</h3>
        <p><strong>6.3.1 Demande de paiement.</strong> L'Organisateur peut demander le paiement de ses revenus
          à partir de <strong>48 heures après l'heure de début</strong> de l'Événement, depuis son tableau de
          bord. Le montant est calculé par GoEvent : prix payés en ligne par les Acheteurs, diminués de la
          commission Organisateur, des sommes déjà versées ou avancées et des remboursements dus. Une adresse
          e-mail confirmée est exigée pour demander un paiement.
        </p>
        <p><strong>6.3.2 Validation et versement.</strong> GoEvent contrôle chaque demande et la traite dans un
          délai de <strong>48 heures ouvrables</strong>. Le versement est effectué par Orange Money sur le
          numéro indiqué par l'Organisateur lors de sa demande ; tout changement de ce numéro est signalé par
          e-mail. GoEvent peut refuser une demande en indiquant le motif ; le montant reste alors disponible
          pour une nouvelle demande. Aucun paiement n'est dû pour un Événement annulé.
        </p>
        <p><strong>6.3.3 Avance sur recettes.</strong> GoEvent peut, à sa seule discrétion, ouvrir à un
          Organisateur une avance sur recettes, après vérification de son identité et signature d'un
          engagement de remboursement. Les conditions sont les suivantes :
        </p>
        <ul>
          <li>jamais sur le premier événement de l'Organisateur sur la Plateforme ;</li>
          <li>une seule avance par Événement, demandée au plus tôt <strong>3 jours</strong> avant son début et au plus tard avant son début ;</li>
          <li>un nombre minimal de billets payés en ligne, fixé par GoEvent ;</li>
          <li>un montant égal au pourcentage convenu de la part de l'Organisateur déjà encaissée en ligne (30 % à l'ouverture), dans la limite du plafond convenu (250 000 FCFA à l'ouverture) ;</li>
          <li>l'avance est déduite du paiement dû après l'Événement ;</li>
          <li>en cas d'annulation de l'Événement, l'Organisateur rembourse l'avance à GoEvent, qui rembourse les Acheteurs ; GoEvent peut la déduire de toute somme due à l'Organisateur.</li>
        </ul>
        <p>GoEvent peut suspendre ou retirer la possibilité d'avance à tout moment ; une demande en cours est alors refusée.</p>$gx$), $gx$n'est pas autorisé.</li></ul><div><h2><strong>6 bis.$gx$, $gx$n'est pas autorisé.</li></ul>
        <h3>6.5 Ouverture et fin des ventes</h3>
        <p>
          L'Organisateur fixe l'heure de fin des ventes en ligne de son Événement, entre sept (7) jours avant
          et douze (12) heures après l'heure de début. À défaut, les ventes ferment à l'heure de début. Après
          cette heure, aucun billet ne peut être acheté ni réservé sur la Plateforme.
        </p>
        <p>
          L'Organisateur peut suspendre puis reprendre les ventes à tout moment avant leur fin ; l'Événement
          reste visible et les billets déjà vendus restent valables. Les ventes s'arrêtent également lorsque
          toutes les places, ou toutes les places d'une catégorie, sont vendues.
        </p>
        <h3>6.6 Billets de courtoisie</h3>
        <p>
          L'Organisateur peut émettre, depuis son tableau de bord, des billets de courtoisie pour les
          personnes qu'il invite à son Événement (presse, partenaires, artistes, etc.). Ce service est
          distinct de GoEvent Invitations (article 6 bis). Les règles suivantes s'appliquent :
        </p>
        <ul>
          <li>chaque billet de courtoisie est nominatif, au nom de l'invité indiqué par l'Organisateur, qui lui en transmet lui-même le lien ;</li>
          <li>il occupe une place de l'Événement et, le cas échéant, de la catégorie choisie ;</li>
          <li>leur nombre est limité par Événement à dix (10) billets ou, si ce nombre est plus élevé, à 10 % des places ; GoEvent peut modifier cette limite ;</li>
          <li>il ne donne lieu à aucun paiement, aucune commission ni aucun frais, et n'entre pas dans les revenus versés à l'Organisateur ;</li>
          <li>il ne peut être <strong>ni vendu ni échangé contre une somme d'argent</strong>, par l'Organisateur comme par l'invité ;</li>
          <li>l'Organisateur peut le retirer tant qu'il n'a pas été utilisé ; il est alors refusé à l'entrée ;</li>
          <li>il est contrôlé à l'entrée comme tout billet et n'est valable qu'une fois ;</li>
          <li>en cas d'annulation de l'Événement, il est annulé sans remboursement, aucun paiement n'ayant été effectué.</li>
        </ul>
        <p>
          L'Organisateur garantit qu'il est autorisé à communiquer le nom de chaque invité à GoEvent. La
          vente de places en dehors de la Plateforme sous la forme de billets de courtoisie constitue un
          manquement grave aux présentes CGU (article 4.3).
        </p>
<div><h2><strong>6 bis.$gx$), $gx$          <li>Ne pas revendre, partager ou dupliquer ses billets sans autorisation</li>$gx$, $gx$          <li>Ne pas revendre, partager ou dupliquer ses billets sans autorisation ; un billet de courtoisie ne peut jamais être revendu</li>$gx$), $gx$          <li>Ne pas utiliser la Plateforme pour des activités illégales, frauduleuses ou nuisibles</li>
        </ul>$gx$, $gx$          <li>Ne pas utiliser la Plateforme pour des activités illégales, frauduleuses ou nuisibles</li>
          <li>Ne pas vendre de places en dehors de la Plateforme, notamment sous la forme de billets de courtoisie, et respecter la limite prévue à l'article 6.6</li>
          <li>Garder une adresse e-mail confirmée et un numéro Orange Money exacts pour la réception de ses paiements</li>
          <li>Rembourser à GoEvent toute avance sur recettes perçue en cas d'annulation de l'Événement, conformément à l'engagement signé</li>
        </ul>$gx$), $gx$Version du 29 Octobre 2026 $gx$, $gx$Version du 10 Décembre 2026$gx$),
  'Lots D, H, I, K, L, V : fondateurs, versements, avance, fin des ventes, billets de courtoisie, adresse e-mail confirmée', now()
FROM site_page_revisions WHERE id = 7;

INSERT INTO site_page_revisions (slug, title, body_html, note, created_at)
SELECT slug, title, replace(replace(replace(replace(replace(replace(replace(replace(body_html, $gx$              <td>Notifications, contact, récupération de compte</td>$gx$, $gx$              <td>Envoi des billets, notifications, récupération du code PIN (adresse confirmée par un code)</td>$gx$), $gx$          <li><strong>Données comportementales</strong> : pages visitées, organisateurs suivis, événements favoris</li>
        </ul>$gx$, $gx$          <li><strong>Données comportementales</strong> : pages visitées, organisateurs suivis, événements favoris</li>
          <li><strong>Journal des e-mails envoyés</strong> : adresse du destinataire, objet, date et statut de l'envoi, pour vérifier qu'un billet ou un code est bien parti et relancer un envoi en échec</li>
        </ul>$gx$), $gx$        <h2>4. Finalités du traitement</h2>$gx$, $gx$        <h3>3.5 Billets de courtoisie</h3>
        <p>
          Lorsqu'un Organisateur offre un billet de courtoisie, GoEvent enregistre le nom de l'invité saisi par
          l'Organisateur, qui garantit être autorisé à le communiquer. Ce nom figure sur le billet et s'affiche
          à l'agent de contrôle à l'entrée. Aucun numéro ni adresse de l'invité n'est collecté.
        </p>

        <h2>4. Finalités du traitement</h2>$gx$), $gx$<li><strong>L’Organisateur</strong> : il reçoit votre nom et votre numéro lorsque vous achetez un billet pour l’un de ses événements.$gx$, $gx$<li><strong>L’Organisateur</strong> : il reçoit votre nom et votre numéro lorsque vous achetez ou réservez un billet pour l’un de ses événements, y compris lorsque vous avez commencé un achat sans le terminer.$gx$), $gx$Neon (base de données) et Google (envoi des e-mails de la plateforme, comme la réinitialisation du mot de passe).$gx$, $gx$Neon (base de données) et, pour l’envoi des e-mails de la plateforme (billets, codes de confirmation, réinitialisation du code PIN, notifications aux Organisateurs), Zoho Corporation (service ZeptoMail) et Google.$gx$), $gx$            <tr>
              <td>Listes d'invités (événements privés)</td>$gx$, $gx$            <tr>
              <td>Journal des e-mails envoyés</td>
              <td>90 jours</td>
            </tr>
            <tr>
              <td>Codes de confirmation d'adresse e-mail</td>
              <td>30 minutes (supprimés dès leur utilisation)</td>
            </tr>
            <tr>
              <td>Listes d'invités (événements privés)</td>$gx$), $gx$ainsi que l’envoi des e-mails (Google)$gx$, $gx$ainsi que l’envoi des e-mails (Zoho, Google)$gx$), $gx$Version du 29 Octobre 2026$gx$, $gx$Version du 10 Décembre 2026$gx$),
  'Zoho (ZeptoMail), journal des e-mails (90 j), codes de confirmation, billets de courtoisie, achats non terminés', now()
FROM site_page_revisions WHERE id = 8;

COMMIT;

-- Contrôle : 2 nouvelles versions, avec les nouveaux textes
SELECT id, slug, length(body_html) AS taille, created_at,
       position('6.6 Billets de courtoisie' in body_html) > 0 AS cgu_courtoisie,
       position('ZeptoMail' in body_html) > 0 AS conf_zoho
FROM site_page_revisions WHERE id > 8 ORDER BY id;
