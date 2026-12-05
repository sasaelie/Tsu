const shopProfileFields = {
  businessName: 150, businessNumber: 60, vatNumber: 60, businessAddress: 350,
  publicEmail: 254, phone: 40, returnAddress: 350, disputeInfo: 1600,
  termsFr: 9000, termsEn: 9000, privacyFr: 9000, privacyEn: 9000
};

async function shopProfile(env) {
  const profile = (await readData(env.DB,'SELECT data FROM shop_profile WHERE id = 1'))[0] ?? {shipping:{}};
  for (const [key,value] of Object.entries(draftShopTexts)) profile[key] ||= value;
  return profile;
}

function shippingRule(input) {
  if (!input) return null;
  const {fee, min, max} = input;
  if (![fee,min,max].every(Number.isSafeInteger) || fee < 0 || fee > 100000 || min < 1 || max < min || max > 60) {
    fail('Renseigne ensemble les frais et les délais minimum et maximum, entre 1 et 60 jours ouvrables.');
  }
  return {fee,min,max};
}

async function saveShopProfile(request, env) {
  const input = await body(request, 48_000);
  if (!input || typeof input !== 'object') fail('Informations boutique invalides.');
  const data = Object.fromEntries(Object.entries(shopProfileFields).map(([key, max])=>[key,text(input[key],max)]));
  if (data.publicEmail && !/^[^\s@<>:]+@[^\s@<>:]+\.[^\s@<>:]+$/.test(data.publicEmail)) fail('Adresse e-mail de contact invalide.');
  if (data.phone && !/^\+?[0-9().\s-]{5,40}$/.test(data.phone)) fail('Numéro de téléphone invalide.');
  data.shippingPreview = input.shippingConfirmed !== true;
  data.shipping = Object.fromEntries(['BE','FR'].map(country=>[country,shippingRule(input.shipping?.[country])]));
  await env.DB.prepare('INSERT INTO shop_profile (id,data) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
    .bind(JSON.stringify(data)).run();
  return json(data);
}

const draftShopTexts = {
  termsFr: `Conditions de vente · TSŪ

Vendeur et champ d’application
TSŪ vend aux particuliers les articles présentés sur la boutique. L’identité du vendeur et ses coordonnées figurent dans les Mentions légales. Les destinations proposées et les frais de livraison sont indiqués dans Livraison et retours et lors de la commande.

Commande et prix
La fiche présente les caractéristiques et variantes du produit. Avant le paiement, le client peut vérifier et modifier son panier, puis consulter en euros le prix total, les taxes applicables et la livraison. Stripe traite le paiement. Conserve le récapitulatif reçu après confirmation.

Fabrication et livraison
Les produits sont fabriqués à la demande avec Printful. La production et le transport sont deux étapes distinctes. Consulte le délai estimé avant de commander. Si le colis est en retard, perdu ou endommagé, contacte TSŪ avec la référence de commande. En cas de difficulté, TSŪ traite la demande en sa qualité de vendeur.

Rétractation et retour
Pour les produits soumis au droit de rétractation, tu peux notifier TSŪ dans les 14 jours calendrier suivant la réception, via « Se rétracter ici » ou par une déclaration écrite non équivoque. En cas de commande livrée en plusieurs fois, le délai court à partir de la réception du dernier bien. Renvoie les articles dans les 14 jours suivant la notification, à l’adresse indiquée sur la page Livraison et retours ou communiquée par TSŪ. Les frais directs de renvoi pour un changement d’avis sont à ta charge s’ils t’ont été communiqués avant l’achat. TSŪ rembourse les sommes dues, y compris la livraison standard initiale d’une commande intégralement retournée, dans les 14 jours suivant la notification et via le moyen de paiement initial sauf accord contraire. Le remboursement peut être différé jusqu’à la récupération des biens ou la réception d’une preuve d’expédition, selon le premier de ces événements. Un article réellement personnalisé selon tes instructions peut être exclu lorsque la fiche le précise avant l’achat. La fabrication à la demande des modèles du catalogue laisse les droits légaux applicables.

Modèle de déclaration à copier
À l’attention du vendeur TSŪ, aux coordonnées de la page Contact. Je vous notifie ma rétractation du contrat portant sur [article ou commande], commandé le [date] et reçu le [date]. Nom, adresse et date. Signature uniquement pour une déclaration sur papier.

Garantie et réclamations
Les biens neufs bénéficient de la garantie légale de conformité applicable, en principe deux ans à compter de la livraison. En cas de défaut ou d’erreur, contacte TSŪ. Les recours légaux, notamment la mise en conformité sans frais et, selon le cas, une réduction du prix ou un remboursement, restent applicables. Les règles du fournisseur ne limitent pas tes droits. Les litiges peuvent d’abord être signalés via Contact. Ces conditions préservent les protections impératives du pays de résidence du consommateur.`,
  termsEn: `Terms of sale · TSŪ

Seller, orders and prices
TSŪ sells the listed goods to consumers. See Legal notice for the seller’s identity and contact details. Review and amend your basket before entering payment. Prices are in euros and the total including applicable taxes and shipping is shown before payment. Stripe processes the payment. Keep the confirmation you receive.

Production and delivery
Printful makes products to order. Production and transport are separate. Check the estimated timeframe before ordering. If an order is delayed, lost or damaged, contact TSŪ with the order reference. TSŪ handles your claim as the seller.

Withdrawal and returns
Where withdrawal rights apply, notify TSŪ within 14 calendar days of receipt using “Withdraw from your contract here” or by sending an unequivocal written statement. For an order delivered in several parts, the period starts when the last item is received. Return the goods within 14 days of notification to the address given on Shipping and returns or communicated by TSŪ. For a change of mind, you bear direct return costs if these were disclosed before purchase. TSŪ refunds amounts due, including original standard delivery for a fully returned order, within 14 days of notification using the original payment method unless otherwise agreed. A refund may be withheld until TSŪ receives the goods or evidence of dispatch, whichever comes first. A genuinely customised product may be exempt when this is explained on the product page before purchase. Catalogue products remain subject to applicable statutory rights when made to order.

Sample notice
To the TSŪ seller using the details under Contact. I give notice that I withdraw from my contract for [item or order], ordered on [date] and received on [date]. Name, address and date. Sign only if sending on paper.

Guarantee and complaints
New goods have the applicable statutory conformity guarantee, generally two years from delivery. Contact TSŪ about a defect or incorrect item. Statutory remedies include bringing the goods into conformity free of charge and, where applicable, a price reduction or refund. Supplier terms leave statutory rights intact. Send complaints using Contact. Mandatory consumer protections in your country of residence remain applicable.`,
  privacyFr: `Politique de confidentialité · TSŪ

Responsable et contact
Le vendeur identifié dans les Mentions légales est le responsable des traitements de la boutique. Pour exercer tes droits ou poser une question, utilise les coordonnées de la page Contact.

Données utilisées et finalités
TSŪ utilise les coordonnées d’achat, le panier, les références de paiement, l’adresse de livraison et les échanges SAV pour traiter la commande, livrer et répondre aux demandes. Un compte est facultatif et permet le suivi et l’assistance. Les données nécessaires servent à l’exécution du contrat ou de démarches demandées avant sa conclusion. Les justificatifs sont conservés quand la loi l’exige. La sécurité du site et la prévention de la fraude reposent sur l’intérêt légitime de protéger la boutique et ses utilisateurs. Les statistiques et l’inscription à la newsletter reposent sur tes choix de consentement. Retire ton accord via Préférences de statistiques ou le lien de désinscription.

Destinataires
Les données nécessaires à l’achat sont traitées avec Stripe pour le paiement, Printful et les transporteurs pour la fabrication et la livraison, l’hébergeur pour le fonctionnement du site, et le prestataire e-mail pour les messages activés. Avec ton accord, Google Analytics traite des données de mesure d’audience. Chaque prestataire reçoit les informations nécessaires à son service. Pour tout transfert hors Espace économique européen, les garanties applicables peuvent être demandées via Contact.

Conservation et droits
Les justificatifs de commande sont conservés pendant les durées imposées par les obligations comptables, fiscales et de garantie. Les données de compte sont utilisées pendant la relation client et les données de support pendant le traitement des demandes, puis selon les obligations applicables et les délais de contestation. L’adresse de newsletter est utilisée jusqu’au désabonnement. Tu peux demander l’accès, la rectification, l’effacement, la limitation ou la portabilité, t’opposer selon la base du traitement, et retirer un consentement. Tu peux saisir l’Autorité de protection des données belge ou l’autorité de ton lieu de résidence. Les données nécessaires à la livraison et au paiement doivent être fournies pour traiter l’achat.`,
  privacyEn: `Privacy policy · TSŪ

Controller and contact
The seller named in Legal notice is the shop’s data controller. Use the details on Contact to exercise your rights or send a question.

Data and purposes
TSŪ uses purchase and contact details, basket contents, payment references, shipping information and support messages to process orders, deliver goods and handle requests. An account is optional and supports tracking and customer service. Necessary data is used to perform the contract or take requested steps before it is concluded. Records are retained where legally required. Shop security and fraud prevention rely on the legitimate interest in protecting the shop and its users. Audience statistics and newsletter subscriptions depend on your consent choices. You can withdraw consent in Statistics preferences or by using the unsubscribe link.

Recipients
Stripe processes payments. Printful and carriers receive the information required for production and delivery. Hosting and email providers process necessary information to run the shop and send enabled messages. With your consent, Google Analytics processes audience measurement data. For transfers outside the European Economic Area, you may request details of applicable safeguards using Contact.

Retention and rights
Order records are kept for applicable accounting, tax and statutory guarantee periods. Account records are used for the customer relationship, and support data is used to handle requests and then retained as needed for applicable duties and limitation periods. Newsletter addresses are used until unsubscribe. You may request access, rectification, erasure, restriction or portability, object where applicable and withdraw consent. You may complain to the Belgian Data Protection Authority or your local authority. Shipping and payment information is required to process an order.`
};
