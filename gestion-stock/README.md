# Maison Stock

Application indépendante de gestion des stocks et des ventes pour les commerces.

## Lancer en local

Prérequis : Node.js 24 ou plus récent.

```powershell
cd C:\portfolio\gestion-stock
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

## Limites de déploiement

Cette version est un MVP exécutable localement, pas un service public déjà hébergé. Avant toute ouverture sur Internet, il faut choisir un hébergeur, configurer HTTPS et une base de données de production persistante, définir les sauvegardes et les procédures de récupération. Le serveur écoute uniquement sur `127.0.0.1` par défaut et ne doit pas être exposé directement au réseau public.

## Préparation Render

Le fichier `render.yaml` à la racine du dépôt prépare un service Render dans `gestion-stock`, avec un disque persistant pour `data\stocks.sqlite`. Render détecte automatiquement son URL publique pour la validation de l’origine. La configuration utilise une instance payante et un disque : vérifie les tarifs dans Render avant de confirmer la création. Cette configuration simplifie le déploiement mais ne remplace pas une stratégie de sauvegardes.

Après la création du service, remplace dans `projets.html` le bouton « Maison Stock bientôt en ligne » par l’URL `onrender.com` fournie par Render, puis publie à nouveau le portfolio sur GitHub Pages.
