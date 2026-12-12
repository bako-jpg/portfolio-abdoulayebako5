# Maison Stock

Application indépendante de gestion des stocks et des ventes pour les commerces.

## Lancer en local

Prérequis : Node.js 24 ou plus récent.

```powershell
cd C:\portfolio\gestion-stock
npm install
npm start
```

Ouvre ensuite <http://127.0.0.1:4173>. Crée un compte propriétaire pour ton commerce. Les données restent dans `data\stocks.sqlite` et survivent aux redémarrages.

Pour lancer les tests automatisés :

```powershell
npm test
```

## Fonctionnement

- Chaque compte est rattaché à un commerce ; les requêtes de produits, ventes et stocks sont limitées à ce commerce.
- Les prix sont saisis en XAF, en francs CFA sans décimales.
- Une vente multi-produit vérifie le stock et met à jour les quantités dans une transaction atomique.
- Après une vente, une facture imprimable récapitule les articles, le total encaissé et le stock restant. Les factures des ventes récentes restent accessibles depuis le tableau « Dernières ventes ».
- Les mouvements de stock sont conservés ; un produit avec un historique est archivé plutôt que supprimé physiquement.
- Les besoins de réapprovisionnement sont estimés avec les unités vendues sur les 30 derniers jours, le délai fournisseur et le seuil minimum. Sans historique, le seuil défini sur le produit sert de repère.

## Déploiement gratuit de démonstration

Le backend peut utiliser SQLite en local ou PostgreSQL lorsque la variable `DATABASE_URL` est définie. Les données SQLite existantes ne sont ni modifiées ni copiées dans PostgreSQL.

Le fichier `render.yaml` prépare un service Render Free et demande la variable secrète `DATABASE_URL`. Pour une démonstration sans frais :

1. Crée un projet PostgreSQL sur le forfait gratuit de Neon et copie sa chaîne de connexion (avec SSL).
2. Dans Render, crée le service depuis le Blueprint `render.yaml` du dépôt et sélectionne le plan Free.
3. Renseigne `DATABASE_URL` avec la chaîne Neon dans le formulaire sécurisé de Render. Ne la mets jamais dans Git ou dans le portfolio.
4. Attends que le déploiement et `/api/health` soient prêts, puis teste l’inscription, les produits, une vente et sa facture.
5. Seulement après validation, remplace dans `projets.html` le bouton « Maison Stock bientôt en ligne » par l’URL `onrender.com`, puis publie cette mise à jour du portfolio.

### Alternative Vercel Hobby + Neon

Le projet peut aussi être déployé sur Vercel sans serveur permanent. Dans Vercel, importe le dépôt GitHub et définis `gestion-stock` comme **Root Directory**. Vercel utilisera `api/[...path].mjs` pour les routes de l’API, tandis que `index.html`, `app.css` et `app.js` seront servis comme fichiers statiques. La version Node.js 24 est sélectionnée par `engines` dans `package.json`.

Ajoute `DATABASE_URL` comme variable d’environnement secrète avec la chaîne de connexion Neon, puis déploie. Ne copie jamais cette valeur dans Git ou dans le portfolio. Après le déploiement, vérifie `/api/health`, l’inscription, les produits, une vente et sa facture.

Le forfait Vercel Hobby est gratuit avec des quotas mensuels; une fois certaines limites atteintes, des fonctions peuvent être suspendues jusqu’au renouvellement des quotas. Il convient à une démo personnelle, pas à une disponibilité de production garantie. Si Vercel demande une carte ou un paiement pour continuer, arrête-toi avant de valider.

Le PostgreSQL gratuit de Render n’est pas utilisé : il expire après 30 jours. Neon Free offre une base persistante avec des quotas; le service Render Free s’endort après 15 minutes sans trafic et peut prendre environ une minute à redémarrer. Un trafic sortant élevé vers la base externe peut aussi suspendre le service Render Free. Les forfaits gratuits sont adaptés aux prototypes et démonstrations, pas à une activité commerciale avec garantie de disponibilité.

Pour rester à 0 $, ne saisis ni n’enregistre de carte bancaire pour ces services. Si l’un des tableaux de bord demande un moyen de paiement pour continuer, arrête-toi avant de valider et vérifie avec moi. Les quotas gratuits peuvent suspendre la démo lorsqu’ils sont dépassés.
