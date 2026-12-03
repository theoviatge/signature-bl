# Signature BL

Faire signer les bons de livraison sur le téléphone, même sans réseau, et garder les preuves dans le Drive.

Adresse de l'appli : https://theoviatge.github.io/signature-bl/

- **Au bureau (ordinateur)** : onglet **Importer**, choisir les scans des BL (PDF ou photos). L'appli lit le client, l'adresse, le n° de livraison, la date, le code client, le total TTC et les articles avec leurs n° de lot (réglé sur les BL de la SCEA du Lacas). Un PDF peut contenir plusieurs bons, et un bon peut faire plusieurs pages : les pages qui ont le même n° de livraison (ou « Page N° 2 ») sont regroupées en un seul BL.
- **En tournée (téléphone)** : onglet **À signer**, toucher le BL, vérifier, **Faire signer**. Le nom du signataire est facultatif. On peut aussi **photographier un BL sur place** ; pour un bon de plusieurs pages, **+ Ajouter une page** (photo ou fichier), puis ↑ ↓ pour l'ordre et **Retirer** pour enlever une page. Le PDF de preuve contient toutes les pages, avec la signature sous la dernière.
- **Sans réseau** : tout est gardé dans le téléphone (la lecture des BL marche aussi), et part tout seul au retour du réseau.
- **Dans le Drive**, dossier **Signatures BL** (à côté de la feuille) :
  - `Preuves AAAA-MM` : un PDF par livraison signée (infos, signature, horodatage, BL remis),
  - `Scans BL` : les scans importés,
  - `Signatures` : les signatures seules,
  - `Clients / NOM DU CLIENT` : une copie de chaque preuve signée, rangée par client (mise à jour toutes les 15 minutes ; le code client sert à regrouper les variantes d'un même nom).
- La feuille **Signatures BL – synchro** a un onglet **Livraisons** avec toutes les livraisons et les liens vers les PDF.
- **Chaque lundi vers 7 h**, une sauvegarde part par mail : la liste de la semaine, les PDF de la semaine dans un .zip, et le fichier .json complet.

La lecture des BL se fait dans l'appareil (sans Claude, sans internet). Elle marche bien sur un BL imprimé propre, mais il faut parfois corriger un nom : tout reste modifiable avant la signature.

Le dépôt ne contient **aucune donnée client**, seulement l'appli. Les données sont dans le Drive et dans les appareils.

## Relier la feuille Google (une seule fois)

1. Ouvrir la feuille **Signatures BL – synchro** (Drive › SYNCHRONISATION, déjà créée).
2. Menu **Extensions › Apps Script**. Effacer ce qui est écrit et coller le contenu de [`apps-script/Code.gs`](apps-script/Code.gs). Enregistrer.
3. En haut, choisir la fonction **installer** et cliquer **Exécuter**. Autoriser l'accès demandé (feuille, Drive, mail). Cela crée le dossier **Signatures BL**, le code d'accès, et programme la sauvegarde du lundi (un premier mail part tout de suite).
4. **Déployer › Nouveau déploiement**, type **Application Web**, « Exécuter en tant que : **moi** », « Qui a accès : **Tout le monde** ». Copier l'adresse qui finit par `/exec`.
5. Le code d'accès est dans l'onglet caché `_reglages`, case A2 (menu Affichage › Feuilles masquées).
6. Dans l'appli, sur chaque appareil : **Signés › Réglages et sauvegarde**, coller l'adresse `/exec` et le code, puis **Relier à la feuille**.
   Ou bien ouvrir une fois le lien : `https://theoviatge.github.io/signature-bl/#synchro=ADRESSE_EXEC&code=CODE`

L'onglet **Livraisons** se refait tout seul : ne pas le modifier à la main. L'onglet caché `_sync` sert à la synchronisation : ne pas y toucher.

## Installer sur le téléphone

1. Ouvrir l'adresse de l'appli avec du réseau (Chrome sur Android, Safari sur iPhone).
2. Menu du navigateur › **Ajouter à l'écran d'accueil**.
3. Attendre quelques secondes avec du réseau à la première ouverture (l'appli se met dans le téléphone, lecture des BL comprise). Ensuite elle s'ouvre même sans réseau.

## Remettre une sauvegarde

Dans l'appli : **Signés › Réglages et sauvegarde › Importer une sauvegarde**, et choisir le fichier .json reçu par mail. L'import ajoute seulement ce qui manque, il n'efface rien.

## Mettre à jour l'appli

Quand l'appli change sur GitHub, l'appareil prend la nouvelle version à l'ouverture suivante avec du réseau.

## Après une nouvelle version du script

Recoller `apps-script/Code.gs` dans Apps Script, enregistrer, puis lancer de nouveau la fonction **installer** (pas de mail en plus). Ensuite **Déployer › Gérer les déploiements › crayon › Version : Nouvelle version › Déployer** : l'adresse /exec reste la même.
