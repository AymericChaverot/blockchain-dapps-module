# SitePass : architecture technique détaillée

> Ce document explique **comment fonctionne SitePass de bout en bout** : le problème traité, l'architecture
> d'ensemble, chaque contrat, chaque module off-chain, l'application web, l'outillage, les tests, et surtout
> **pourquoi** chaque choix a été fait (avec les alternatives écartées et les sources).
>
> - Le [README](./README.md) sert de guide d'utilisation (installation, commandes, variables d'environnement).
> - [DEMO.md](./DEMO.md) contient le script de soutenance.
> - Ce fichier est la **référence de conception**.

---

## Sommaire

1. [Le problème et la réponse en une page](#1-le-problème-et-la-réponse-en-une-page)
2. [Vue d'ensemble de l'architecture](#2-vue-densemble-de-larchitecture)
3. [Stack technique et justification de chaque choix](#3-stack-technique-et-justification-de-chaque-choix)
4. [Organisation du monorepo](#4-organisation-du-monorepo)
5. [Modèle de confiance et rôles](#5-modèle-de-confiance-et-rôles)
6. [Couche on-chain : les smart contracts](#6-couche-on-chain--les-smart-contracts)
   - 6.1 [`IssuerRegistry` : la fédération auto-gouvernée](#61-issuerregistry--la-fédération-auto-gouvernée)
   - 6.2 [`Organization` : un multisig M-of-N par organisme](#62-organization--un-multisig-m-of-n-par-organisme)
   - 6.3 [`SiteCredentialManager` : les attestations](#63-sitecredentialmanager--les-attestations)
   - 6.4 [Interactions entre les trois contrats](#64-interactions-entre-les-trois-contrats)
   - 6.5 [Choix transverses côté Solidity](#65-choix-transverses-côté-solidity)
7. [Couche off-chain partagée : `@sitepass/shared`](#7-couche-off-chain-partagée--sitepassshared)
   - 7.1 [Le certificat off-chain et son empreinte](#71-le-certificat-off-chain-et-son-empreinte)
   - 7.2 [Identifiant déterministe d'un credential](#72-identifiant-déterministe-dun-credential)
   - 7.3 [Preuve de contrôle EIP-712](#73-preuve-de-contrôle-eip-712)
   - 7.4 [Vérification d'identité de l'émetteur par DNS](#74-vérification-didentité-de-lémetteur-par-dns)
   - 7.5 [Catalogues](#75-catalogues)
8. [L'application web](#8-lapplication-web)
9. [Flux de bout en bout](#9-flux-de-bout-en-bout)
10. [Confidentialité et RGPD](#10-confidentialité-et-rgpd)
11. [Outillage : chaîne locale, déploiement, seed, vérification](#11-outillage--chaîne-locale-déploiement-seed-vérification)
12. [Stratégie de test](#12-stratégie-de-test)
13. [Analyse de sécurité](#13-analyse-de-sécurité)
14. [Limites connues et évolutions possibles](#14-limites-connues-et-évolutions-possibles)
15. [Glossaire](#15-glossaire)
16. [Sources et références](#16-sources-et-références)

---

## 1. Le problème et la réponse en une page

### Le problème

Sur un chantier sensible (nucléaire, BTP, zones électriques ou ATEX), chaque intervenant doit détenir des
**habilitations** à jour : radioprotection PR1-CC, habilitation électrique B2V, travail en hauteur, CACES… Aujourd'hui :

- les attestations sont des **PDF ou des cartes papier**, faciles à falsifier ou à prêter ;
- une habilitation **retirée** (faute de sécurité, inaptitude médicale) reste matériellement en circulation ;
- le gardien à l'entrée n'a **aucun moyen rapide** d'appeler l'organisme de formation, encore moins la nuit ;
- il n'existe pas de **registre commun** entre organismes de formation concurrents.

### La réponse SitePass

| Besoin | Réponse technique |
| --- | --- |
| Un registre commun, sans opérateur central de confiance | Une blockchain publique (Base Sepolia, L2 Ethereum) |
| Seuls des organismes accrédités peuvent émettre | `IssuerRegistry` : fédération d'organismes qui **s'auto-gouverne par vote**, sans aucun administrateur |
| Un organisme n'est pas une personne | `Organization` : un contrat multisig M-of-N par organisme, dont l'adresse est l'identité permanente |
| Émettre, révoquer avec un motif, expirer | `SiteCredentialManager` : registre d'attestations, motif de révocation obligatoire, expiration calculée à la lecture |
| Le badge ne doit pas pouvoir être prêté / vendu | Aucune primitive de transfert (pas de token ERC-721) + preuve de contrôle par signature EIP-712 |
| Vérifier sans compte ni portefeuille | Lectures gratuites (`eth_call`) via un RPC public, depuis un navigateur |
| Ne mettre aucune donnée personnelle on-chain | Seule l'empreinte SHA-256 d'un certificat **salé** est ancrée ; le certificat reste chez le travailleur |
| Être sûr que « Issuer A » est bien Issuer A | Croisement registre on-chain + enregistrement DNS TXT vérifié via DNS-over-HTTPS |

> **Principe fondamental** : la blockchain prouve qu'*un émetteur accrédité a fait une affirmation*, à une date
> donnée, et qu'elle n'a pas été retirée. Elle ne prouve pas que l'affirmation est vraie ; cela reste la
> responsabilité de l'organisme de formation.

---

## 2. Vue d'ensemble de l'architecture

SitePass est une **dApp sans backend** : il n'y a aucun serveur applicatif, aucune base de données, aucune API
propriétaire. Il y a trois couches :

1. **On-chain** : trois contrats Solidity, source de vérité unique ;
2. **Off-chain partagé** : une bibliothèque TypeScript (`@sitepass/shared`) utilisée à l'identique par le
   navigateur, les scripts de déploiement et les tests ;
3. **Client** : une application web statique (React) qui parle directement à un nœud RPC.

```mermaid
flowchart TB
    subgraph Chain["Blockchain (Base Sepolia / Hardhat local)"]
        REG["IssuerRegistry<br/>fédération, sans owner<br/>quorum · timelock · expiration"]
        ORGA["Organization A<br/>multisig 2-of-2"]
        ORGB["Organization B<br/>multisig 1-of-1"]
        MGR["SiteCredentialManager<br/>mapping d'attestations"]
        REG -- "crée (factory)" --> ORGA
        REG -- "crée (factory)" --> ORGB
        ORGA -- "approve() = vote de l'organisme" --> REG
        ORGB -- "approve()" --> REG
        MGR -- "issuingOrganizationOf / isMemberOf / getOrganization" --> REG
    end

    subgraph Offchain["Hors chaîne"]
        DOC["Certificat JSON<br/>(données personnelles + sel)"]
        DNS["DNS TXT<br/>_sitepass.domaine"]
    end

    subgraph Web["Application web statique (navigateur)"]
        VER["Vérificateur<br/>(sans wallet)"]
        ISS["Formateur<br/>(wallet)"]
        HOL["Travailleur<br/>(wallet)"]
        ADM["Admin d'organisme<br/>(wallet)"]
    end

    ISS -- "issueCredential / revokeCredential" --> MGR
    ADM -- "propose / approve" --> ORGA
    VER -- "eth_call verifyCredential (gratuit)" --> MGR
    VER -- "SHA-256 du fichier" --> DOC
    VER -- "DNS-over-HTTPS" --> DNS
    HOL -- "signature EIP-712 (sans gas)" --> VER
    ISS -- "génère et remet" --> DOC
```

### Ce qui vit où

| Donnée | Emplacement | Raison |
| --- | --- | --- |
| Liste des organismes, statut, nom public, domaine | `IssuerRegistry` (on-chain) | Doit être publique, partagée et non modifiable unilatéralement |
| Admins, formateurs, seuil d'un organisme | `Organization` (on-chain) | Les droits d'émission doivent être vérifiables par le contrat qui émet |
| Credential : titulaire, type, empreinte, dates, révocation | `SiteCredentialManager` (on-chain) | Source de vérité du statut |
| Nom, prénom, date de naissance, employeur, résultat de formation | Certificat JSON, **chez le travailleur** | Données personnelles : jamais on-chain (RGPD) |
| Preuve que le domaine `issuer-a.example` revendique l'organisme | DNS de l'organisme | Canal indépendant de la blockchain |
| Signature de preuve de contrôle | Éphémère (QR code / lien) | Ne sert qu'au moment du contrôle |

---

## 3. Stack technique et justification de chaque choix

### 3.1 Tableau récapitulatif

| Domaine | Technologie (version) | Rôle |
| --- | --- | --- |
| Langage on-chain | **Solidity 0.8.28**, EVM `cancun`, optimiseur 200 runs | Contrats |
| Réseau cible | **Base Sepolia** (chain id 84532) ; **Hardhat EDR** local (31337) | Exécution |
| Framework contrats | **Hardhat 3.18** + `hardhat-toolbox-viem` | Compilation, nœud local, tests, scripts |
| Tests Solidity | **forge-std 1.10** (exécuté par Hardhat 3) | Tests unitaires et fuzzing |
| Tests TypeScript | **`node:test`** + viem | Test d'intégration de bout en bout |
| Vérification sources | `@nomicfoundation/hardhat-verify` (Etherscan v2, Blockscout, Sourcify) | Transparence |
| Client Ethereum | **viem 2.x** | Lecture, écriture, encodage ABI, EIP-712, recover |
| Couche wallet React | **wagmi 2.x** | Connexion wallet, signatures, état du compte |
| Cache et requêtes | **TanStack Query 5** | Cache des lectures on-chain, invalidation après transaction |
| UI | **React 19**, **React Router 7** | SPA |
| Build | **Vite 7** + `@vitejs/plugin-react` | Dev server, build statique |
| Style | **Tailwind CSS v4** + **shadcn/ui** (Radix UI) + lucide-react | Design system |
| QR codes | `qrcode.react` (génération), `BarcodeDetector` natif / **jsQR** (lecture) | Flux mobile sans copier-coller |
| Notifications | sonner | Toasts de transaction |
| Gestionnaire de paquets | **pnpm 10** workspaces | Monorepo |
| Runtime | **Node.js ≥ 22.18** (type stripping natif) | Scripts TypeScript sans transpilation |

### 3.2 Pourquoi une blockchain publique ?

Le besoin central est un **registre partagé entre acteurs qui ne se font pas confiance** (organismes de formation
concurrents, entreprises de BTP, exploitants de sites), **consultable par n'importe qui sans compte** et dont
**personne ne peut réécrire l'historique**. Les alternatives ont été écartées :

| Alternative | Pourquoi écartée |
| --- | --- |
| Base de données centrale + API | Exige un opérateur de confiance unique (qui l'héberge, qui a les droits admin ?), point unique de défaillance et de compromission, historique modifiable |
| Certificats signés (PKI, PDF signé) seuls | Prouve l'émission, mais **pas la révocation** sans infrastructure supplémentaire (CRL/OCSP à opérer), et chaque organisme gère sa propre PKI |
| Blockchain privée / consortium (Hyperledger Fabric…) | Nécessite d'opérer des nœuds entre organismes ; un vérificateur externe ne peut pas lire sans être intégré au consortium |
| Blockchain publique (retenu) | Disponibilité, horodatage, immuabilité et lecture gratuite fournis par le réseau ; la gouvernance est programmée dans les contrats |

### 3.3 Pourquoi Base Sepolia ?

- **Base** est un rollup optimiste L2 d'Ethereum construit sur l'**OP Stack** : sécurité héritée d'Ethereum, frais
  de l'ordre de la fraction de centime, blocs toutes les 2 s.
  ([docs.base.org](https://docs.base.org/), [OP Stack](https://docs.optimism.io/stack/getting-started))
- **Sepolia** est le testnet : ETH gratuit via faucet, explorateurs disponibles (Basescan, Blockscout).
- **Compatibilité EVM totale** : le même bytecode tourne sur Hardhat local, Base Sepolia, puis Base mainnet ou tout
  autre L2 EVM sans modification.
- Le fichier `hardhat.config.ts` déclare `chainType: "op"` pour Base Sepolia : Hardhat 3 sait alors modéliser les
  particularités OP (frais L1 de données) lors des estimations.
- L'EVM cible est `cancun`, supportée par Base depuis la mise à niveau Ecotone.

### 3.4 Pourquoi Hardhat 3 (et pas Foundry seul, ni Hardhat 2) ?

Hardhat 3 combine les deux mondes dont le projet a besoin :

- **Tests Solidity au format Foundry** (`*.t.sol`, `forge-std`, `vm.prank`, `vm.warp`, fuzzing) exécutés
  nativement par Hardhat 3 : on écrit les tests unitaires dans le même langage que les contrats.
- **Tests et scripts TypeScript avec viem** : le test d'intégration réutilise exactement le code off-chain du
  navigateur (`@sitepass/shared`), ce qu'un projet Foundry pur ne permet pas simplement.
- **EDR** (Ethereum Development Runtime, en Rust) : réseau simulé rapide, utilisé à la fois en mémoire pour les
  tests (`hardhat`) et comme nœud JSON-RPC pour le développement (`devnode`).
- **Couverture intégrée** (`hardhat test --coverage`).
- **Configuration déclarative** (`defineConfig`, `configVariable` pour les clés privées lues sans les écrire dans le code).

([Hardhat 3 docs](https://hardhat.org/docs), [Solidity tests dans Hardhat 3](https://hardhat.org/docs/learn-more/writing-solidity-tests))

### 3.5 Pourquoi viem + wagmi (et pas ethers.js / web3.js) ?

- **viem** est typé de bout en bout : avec un ABI déclaré `as const`, le nom des fonctions, les arguments et les
  valeurs de retour sont vérifiés par TypeScript (le type `CredentialView` du front est *dérivé* de l'ABI, cf.
  `apps/web/src/lib/credentials.ts`). Il est modulaire et léger (tree-shaking), et fournit nativement EIP-712
  (`signTypedData`, `recoverTypedDataAddress`) et le décodage d'erreurs custom (`decodeErrorResult`).
- **wagmi** est la couche React au-dessus de viem : connecteurs (`injected`, découverte multi-wallets
  [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963)), hooks (`useAccount`, `useSignTypedData`), intégration
  TanStack Query.
- Le même client (viem) est utilisé côté scripts Hardhat (`hardhat-toolbox-viem`) et côté navigateur : un seul
  modèle mental, un seul format d'ABI.

([viem.sh](https://viem.sh), [wagmi.sh](https://wagmi.sh))

### 3.6 Pourquoi React + Vite + Tailwind + shadcn/ui ?

- **SPA statique** : l'application se compile en fichiers HTML/JS/CSS pouvant être servis par n'importe quel
  hébergement statique (ou IPFS). Pas de serveur = pas de backend à sécuriser, cohérent avec une dApp.
- **Vite** : démarrage instantané, HMR, `loadEnv` pour lire le `.env` unique à la racine, proxy `/rpc` pour les
  téléphones, plugin HTTPS auto-signé pour l'accès caméra sur le LAN.
- **Tailwind v4** : configuration CSS-first (`@import "tailwindcss"`, tokens en variables CSS `oklch`), thème
  clair/sombre.
- **shadcn/ui** : les composants (Button, Card, Dialog, Select…) sont **copiés dans le dépôt**
  (`apps/web/src/components/ui/`) au lieu d'être une dépendance opaque ; ils reposent sur **Radix UI** pour
  l'accessibilité (focus, clavier, ARIA).
- **TanStack Query** : chaque lecture on-chain est une requête mise en cache avec une clé
  (`["holder-credentials", address]`…). `staleTime: 0` et `refetchOnWindowFocus` garantissent un état frais (une
  révocation est visible dès qu'on revient sur l'onglet), et `invalidateQueries()` est appelé après chaque
  transaction confirmée.

### 3.7 Pourquoi un monorepo pnpm ?

Le **même code** doit calculer la même empreinte SHA-256, le même identifiant de credential et le même message
EIP-712 dans trois contextes : le navigateur, les scripts de déploiement/seed, et les tests. Une divergence d'un
octet casserait la vérification. Le monorepo permet de partager `@sitepass/shared` via `workspace:*`, sans
publication npm. pnpm est strict sur les dépendances (pas d'accès à des paquets non déclarés) et économe en disque.
([pnpm workspaces](https://pnpm.io/workspaces))

`@sitepass/shared` exporte directement ses sources `.ts` (`"exports": { ".": "./src/index.ts" }`) : Vite les
compile côté web, et Node ≥ 22.18 les exécute côté scripts grâce au **type stripping** natif
([Node.js – TypeScript](https://nodejs.org/api/typescript.html)). Aucune étape de build intermédiaire.

---

## 4. Organisation du monorepo

```
.
├── package.json                 Scripts racine (pnpm dev, test, deploy:*, web:*…), Node ≥ 22.18, pnpm 10
├── pnpm-workspace.yaml          packages/* et apps/*
├── .env.example                 Configuration UNIQUE de tout le monorepo (copiée en .env, git-ignoré)
├── README.md / DEMO.md / ARCHITECTURE.md
│
├── packages/contracts/          @sitepass/contracts : Hardhat 3 + viem
│   ├── contracts/
│   │   ├── interfaces/IIssuerRegistry.sol   Interface : lectures du manager + hooks des organisations
│   │   ├── IssuerRegistry.sol               Fédération auto-gouvernée + factory d'Organization
│   │   ├── Organization.sol                 Multisig M-of-N d'un organisme
│   │   └── SiteCredentialManager.sol        Émission / révocation / vérification
│   ├── test/
│   │   ├── SitePassBase.sol                 Fixture commune (3 organismes fondateurs)
│   │   ├── IssuerRegistry.t.sol             Gouvernance fédérale
│   │   ├── Organization.t.sol               Multisig interne
│   │   ├── SiteCredentialManager.t.sol      6 scénarios obligatoires + fuzzing
│   │   └── SitePass.integration.ts          Flux complet off-chain ↔ on-chain (node:test)
│   ├── scripts/
│   │   ├── chain.mjs                        Lance le nœud local (minage toutes les 2 s, logs filtrés)
│   │   ├── deploy.ts                        Déploie, exporte adresses + ABI, seed
│   │   ├── seed.ts / lib/seed.ts            Émet 4 credentials de démo + certificats
│   │   ├── demo-failures.ts                 Rejoue 7 cas d'échec et affiche les erreurs décodées
│   │   ├── verify.ts                        Publication des sources (Etherscan/Blockscout/Sourcify)
│   │   ├── export-abi.ts                    Génère apps/web/src/config/abis.ts (as const)
│   │   ├── setup.ts                         Crée .env, génère les clés de démo
│   │   └── lib/context.ts, lib/deployments.ts
│   ├── deployments/<network>.json           Adresses déployées (versionnées)
│   └── hardhat.config.ts
│
├── packages/shared/             @sitepass/shared : logique off-chain commune
│   └── src/
│       ├── catalog.ts            Types d'habilitation, motifs de révocation, statuts (miroir des enums)
│       ├── crypto.ts             SHA-256 (WebCrypto), bytes32 ↔ code ASCII, computeCredentialId
│       ├── document.ts           Format sitepass.credential.v1 (aligné W3C VC 2.0), sérialisation canonique
│       ├── proof.ts              Défi EIP-712 ProofOfControl, encodage compact pour QR code
│       └── dns.ts                Vérification DNS TXT via DNS-over-HTTPS
│
├── apps/web/                    @sitepass/web : Vite + React 19 + Tailwind v4 + shadcn/ui + wagmi
│   └── src/
│       ├── main.tsx, App.tsx     Providers (wagmi, TanStack Query, Router) et routes
│       ├── config/               network, wagmi, mode (demo/production), navigation, abis (généré),
│       │                         deployments.json (généré), demo.ts (personas)
│       ├── hooks/                useRoles (rôles lus on-chain), useContractAction (simulate → sign → wait)
│       ├── lib/                  credentials, governance (lectures), errors (décodage), demoWallet,
│       │                         proofChannel (BroadcastChannel), scan + qrDecoder (QR), theme, format
│       ├── components/           Layout, Wallet, CredentialDetails, ProofRequest, QrScanner,
│       │                         IssuerIdentity (badge DNS), FileDropZone, ui/ (shadcn)
│       └── pages/                Verifier, Holder, Prove, Issuer, Organization, Registry, Demo
│
└── demo/                        Certificats générés par le seed (git-ignoré : données personnelles)
```

**Flux de génération entre packages** : le déploiement écrit les adresses dans
`packages/contracts/deployments/<network>.json` **et** `apps/web/src/config/deployments.json` (indexé par chain id),
puis régénère `apps/web/src/config/abis.ts` depuis les artefacts de compilation. Le front n'a donc jamais d'adresse
ou d'ABI saisie à la main.

---

## 5. Modèle de confiance et rôles

### 5.1 Les acteurs

```mermaid
flowchart LR
    subgraph Fed["Fédération (IssuerRegistry)"]
        direction LR
        OA["Organisme A<br/>(contrat)"]
        OB["Organisme B<br/>(contrat)"]
        OC["Organisme C<br/>(candidat)"]
    end
    A1(("Admin A1")) -- "M-of-N" --> OA
    A2(("Admin A2")) -- "M-of-N" --> OA
    TA(("Formateur A")) -. "membre émetteur" .-> OA
    TA2(("Formateur A2")) -. "membre émetteur" .-> OA
    AB(("Admin B")) -- "1-of-1" --> OB
    TB(("Formateur B")) -. "membre émetteur" .-> OB
    W(("Travailleur")) -- "détient" --> CRED["Credentials"]
    G(("Gardien<br/>sans wallet")) -- "lit" --> CRED
```

| Rôle | Qui | Peut | Ne peut pas |
| --- | --- | --- | --- |
| **Fédération** | Les organismes actifs, collectivement | Admettre, mettre à jour, suspendre, réintégrer un organisme ; changer le quorum | Émettre ou révoquer ; agir sans quorum ; contourner le timelock (sauf suspension) |
| **Organisme** | Un contrat `Organization` ; son adresse = son identité | Voter dans la fédération (via son multisig) ; gérer ses membres | Voter sur sa propre suspension ; modifier un autre organisme |
| **Admin d'organisme** | Une personne (wallet) | Proposer / approuver les décisions de son organisme | Agir seul si le seuil > 1 ; émettre (sauf s'il est aussi membre) ; appartenir à deux organismes |
| **Formateur (membre émetteur)** | Une personne (wallet) | Émettre au nom de l'organisme ; révoquer **n'importe quel** credential de l'organisme | Révoquer ceux d'un autre organisme ; émettre après retrait ou si l'organisme est suspendu |
| **Titulaire** | Le travailleur | Montrer ses badges ; prouver qu'il contrôle son wallet | Transférer, prêter, vendre ; révoquer |
| **Vérificateur** | Gardien, chef de chantier | Tout lire gratuitement ; vérifier un document ; demander une preuve de contrôle | Rien qui modifie l'état (n'a même pas besoin de compte) |
| **Déployeur** | Celui qui lance le script | Choisir les organismes fondateurs (arguments publics du constructeur) | **Quoi que ce soit après le déploiement** |

### 5.2 Pourquoi « aucun administrateur » ?

La version naïve d'un registre d'émetteurs est un contrat `Ownable` dont l'owner ajoute/retire des émetteurs. Cela
recrée exactement le **tiers de confiance central** que la blockchain devait supprimer : une seule clé volée suffit
à accréditer un faux organisme. SitePass remplace l'owner par :

1. une **fédération** où chaque décision exige **strictement plus** que `quorumBps / 10 000` des organismes actifs
   (majorité stricte par défaut) ;
2. un **vote par organisme et non par personne**, exprimé via le multisig interne de l'organisme ; une clé d'admin
   volée n'est donc jamais un vote ;
3. un **timelock** sur tout ce qui accorde du pouvoir, pour que tout le monde puisse réagir (événements
   `ProposalCreated` / `ProposalReady` publics) ;
4. un **déployeur sans aucun rôle** : les organismes fondateurs sont créés et admis **dans le constructeur**. Il
   n'y a donc aucune étape de « passation de pouvoir » qui pourrait être oubliée ou mal faite.

Ce modèle s'inspire des multisigs type [Safe](https://safe.global/) (M-of-N) et du
[`TimelockController` d'OpenZeppelin](https://docs.openzeppelin.com/contracts/5.x/api/governance#TimelockController)
(délai entre décision et exécution), mais il est implémenté sur mesure pour rester minimal et adapté au métier.

### 5.3 Que se passe-t-il si un canal est compromis ?

| Compromission | Conséquence | Réponse |
| --- | --- | --- |
| Clé d'un formateur volée / départ | Il peut émettre au nom de l'organisme | Les admins le retirent ; le retrait est **immédiat** (pas de timelock). Ses credentials passés restent valides (ils appartiennent à l'organisme) et tout autre formateur peut révoquer les suspects |
| Clé d'un admin volée | Avec un seuil > 1, il ne peut rien seul | Les autres admins le retirent ; ses approbations en cours cessent de compter |
| Organisme entier compromis | Il pourrait émettre de faux credentials | Les autres organismes le **suspendent immédiatement** : tous ses credentials passent en `ISSUER_SUSPENDED` (*fail-closed*), ses membres peuvent encore révoquer |
| Majorité d'organismes en collusion | Pourrait admettre un faux organisme | Uniquement après le timelock public, et le faux organisme échouerait au contrôle DNS du domaine qu'il revendique |
| DNS d'un organisme compromis | Le DNS pointe ailleurs | Le registre détient toujours le contrat accrédité ; le vérificateur voit « DNS mismatch ». Il faut compromettre **les deux** canaux |

---

## 6. Couche on-chain : les smart contracts

Caractéristiques communes : Solidity `0.8.28` (pragma `^0.8.24`), **aucune dépendance externe** (OpenZeppelin est
installé mais n'est importé par aucun contrat), **aucun owner**, **aucun proxy / upgrade**, erreurs custom
partout, événements pour chaque changement d'état.

### 6.1 `IssuerRegistry` : la fédération auto-gouvernée

Fichier : [`packages/contracts/contracts/IssuerRegistry.sol`](./packages/contracts/contracts/IssuerRegistry.sol)

#### Cycle de vie d'un organisme

```mermaid
stateDiagram-v2
    [*] --> PENDING: createOrganization() (n'importe qui)
    [*] --> ACTIVE: constructeur (fondateurs)
    PENDING --> ACTIVE: proposition ADMIT votée + timelock
    ACTIVE --> SUSPENDED: proposition SUSPEND votée (immédiat)
    SUSPENDED --> ACTIVE: proposition REINSTATE votée + timelock
    note right of SUSPENDED: jamais supprimé, pour que les<br/>credentials historiques affichent<br/>toujours leur émetteur
```

#### Stockage

| Variable | Type | Rôle |
| --- | --- | --- |
| `_organizations` | `mapping(address => OrganizationInfo)` | Nom, domaine, statut, dates (`createdAt`, `admittedAt`, `updatedAt`) |
| `_organizationAccounts` | `address[]` | Énumération de tous les organismes |
| `_affiliation` | `mapping(address => address)` | Personne → organisme (**un seul organisme par personne**) |
| `_proposals` | `Proposal[]` | Propositions fédérales |
| `_approvers`, `_approverIndex` | `mapping(id => address[])`, `mapping(id => mapping(org => index+1))` | Liste des votes, avec suppression en O(1) (*swap and pop*) |
| `proposalLifetime`, `timelockDelay` | `uint64 immutable` | Paramètres fixés au déploiement |
| `quorumBps` | `uint16` | Quorum en points de base, modifiable par vote |
| `activeOrganizationCount` | `uint256` | Nombre d'électeurs |

#### Construction

```solidity
constructor(uint64 lifetime, uint64 delay, uint16 initialQuorumBps, FoundingOrganization[] memory founders)
```

- vérifie `lifetime > 0` et `delay < lifetime` (sinon une proposition timelockée expirerait avant d'être exécutable) ;
- exige au moins un fondateur ;
- pour chaque fondateur : `new Organization(admins, threshold, members)` puis `_admit(org)`.

Le registre est la **factory** des organisations : il ne fait confiance aux hooks (`syncAffiliation`, `approve`)
que des contrats qu'il a lui-même créés (`_organizations[msg.sender].status != NONE`). Un contrat tiers qui
imiterait l'interface `Organization` ne serait jamais reconnu.

#### Propositions fédérales

| Type (`ProposalKind`) | Qui peut proposer | Timelock | Validation |
| --- | --- | --- | --- |
| `ADMIT` | Admin d'un organisme actif **ou** admin du candidat lui-même | Oui | Cible `PENDING` |
| `UPDATE` (nom/domaine) | Admin d'un organisme actif | Oui | Cible non `PENDING`, nom ≤ 100, domaine ≤ 253 ([RFC 1035](https://www.rfc-editor.org/rfc/rfc1035)) |
| `SUSPEND` | Admin d'un organisme actif | **Non** (urgence) | Cible `ACTIVE`, et au moins 2 organismes actifs |
| `REINSTATE` | Admin d'un organisme actif | Oui | Cible `SUSPENDED` |
| `SET_QUORUM` | Admin d'un organisme actif | Oui | 5 000 ≤ bps ≤ 10 000 |

#### Calcul du quorum

```solidity
eligible = activeOrganizationCount (moins la cible si SUSPEND)
required = min(eligible, floor(eligible * quorumBps / 10_000) + 1)
```

- `5 000` bps → **majorité stricte** : 2 organismes → 2 votes ; 3 → 2 ; 4 → 3.
- `10 000` bps → **unanimité**.
- **Plancher à 5 000** : en dessous, deux coalitions disjointes pourraient faire passer des décisions
  contradictoires.
- Si `eligible == 0`, `required = 1` : la proposition est volontairement irréalisable.

**Les votes sont recomptés au moment de l'exécution** (`_validApprovals` ne compte que les votants encore
`ACTIVE`) : si un organisme votant est suspendu entre-temps, son vote tombe.

#### Cycle d'une proposition

```mermaid
sequenceDiagram
    participant Admin as Admin (personne)
    participant Org as Organization (multisig)
    participant Reg as IssuerRegistry
    participant Any as N'importe qui

    Admin->>Reg: proposeAdmission(orgC)
    Reg-->>Reg: ProposalCreated(id)
    Admin->>Org: propose(APPROVE_FEDERATION_PROPOSAL, -, id)
    Note over Org: 1 / 2 approbations
    Admin->>Org: approve(orgProposalId) (2e admin)
    Note over Org: seuil atteint, vote = action non timelockée
    Org->>Reg: approve(id)
    Reg-->>Reg: quorum atteint → ProposalReady(id, executableAt)
    Note over Reg: ADMIT est timelocké : attente de timelockDelay
    Any->>Reg: execute(id)
    Reg-->>Reg: _admit(orgC) → OrganizationAdmitted
```

Points subtils, tous testés :

- `approve()` ne peut être appelé que par un **contrat `Organization` actif** : un admin qui vote avec son wallet
  personnel reçoit `OrganizationNotActive` (cas d'échec n°7 de `demo-failures.ts`).
- Un organisme **ne vote jamais sur sa propre suspension** (`CannotVoteOnOwnSuspension`).
- Le **dernier organisme actif ne peut pas être suspendu** (`LastActiveOrganization`), sinon plus personne ne
  pourrait voter.
- **Re-validation à l'exécution** : `_execute` rappelle `_validate` sur l'état courant (ex. on ne peut pas admettre
  un organisme qui aurait été admis par une autre proposition entre-temps).
- **Retrait de vote** (`revokeApproval`) : si le quorum n'est plus atteint, `readyAt` repasse à 0 et le timelock
  devra recommencer.
- `execute()` peut être appelé par **n'importe qui** : si le quorum est atteint mais n'a jamais été enregistré
  (ex. le nombre d'électeurs a baissé), le premier appel démarre le timelock et renvoie `false`.
- Toutes les propositions **expirent** après `proposalLifetime` (`ProposalExpired`).

#### Affiliation : « une personne, un organisme »

`_sync(org, account)` lie ou délie une personne selon ses rôles dans l'organisme. Une personne ne peut être liée
qu'à un seul organisme admis (`AlreadyAffiliated`). Les personnes d'un organisme `PENDING` ne sont liées **qu'à son
admission** (sinon n'importe qui pourrait « squatter » une adresse en créant un organisme candidat). Le manager
utilise ensuite :

- `issuingOrganizationOf(account)` : l'organisme au nom duquel `account` peut émettre **maintenant** (membre d'un
  organisme `ACTIVE`), sinon `address(0)` ;
- `isMemberOf(account, org)` : membre actuel de `org`, **quel que soit son statut** (sert à la révocation).

**Justification** : sans cette règle, une même personne membre de A et B pourrait choisir sous quel organisme
émettre, et la question « au nom de qui ce formateur émet-il ? » deviendrait ambiguë.

### 6.2 `Organization` : un multisig M-of-N par organisme

Fichier : [`packages/contracts/contracts/Organization.sol`](./packages/contracts/contracts/Organization.sol)

**Idée clé** : un organisme de formation n'est pas une clé privée. Les personnes changent (départs, pertes de
clé), l'organisme reste. L'**adresse du contrat** est donc l'identité permanente : c'est elle qui est accréditée
par la fédération, vers elle que pointe l'enregistrement DNS, et elle qui apparaît comme `issuer` de chaque
credential.

#### Deux rôles

- **Admins** (≤ 20) : gouvernent l'organisme via des propositions qui requièrent `threshold` approbations ; ils
  expriment aussi le vote de l'organisme dans la fédération.
- **Membres émetteurs** (≤ 200) : émettent et révoquent au nom de l'organisme.

Une personne peut cumuler les deux. Un admin qui n'est pas membre **ne peut pas émettre** : gouverner n'est pas
émettre (séparation des pouvoirs, cas d'échec n°5).

#### Actions et timelock

| Action | Timelock | Raison |
| --- | --- | --- |
| `ADD_MEMBER`, `ADD_ADMIN`, `SET_THRESHOLD` | **Oui** | Accorde du pouvoir : on laisse le temps de réagir |
| `REMOVE_MEMBER`, `REMOVE_ADMIN` | Non | Retirer du pouvoir est la réponse d'urgence à une clé volée |
| `APPROVE_FEDERATION_PROPOSAL`, `REVOKE_FEDERATION_APPROVAL` | Non | Le timelock éventuel est appliqué par le registre lui-même |

Le délai (`timelockDelay`) et la durée de vie (`proposalLifetime`) sont **lus dans le registre** : une seule
politique temporelle pour toute la fédération.

#### Garde-fous

- `propose()` approuve automatiquement pour le proposant ; avec un seuil 1-of-N, une action non timelockée
  s'exécute immédiatement.
- Seules les approbations des **admins actuels** comptent (`_validApprovals`) : un admin retiré perd ses votes en
  cours.
- Impossible de retirer un admin si le seuil deviendrait inatteignable (`InvalidThreshold`).
- `leave()` : n'importe quelle personne peut abandonner ses rôles (porte de sortie si on l'a ajoutée sans son
  consentement), sauf si cela rendait le seuil inatteignable.
- Chaque ajout de personne vérifie qu'elle n'est pas affiliée ailleurs (`AffiliatedElsewhere`) et chaque changement
  notifie le registre (`registry.syncAffiliation(account)`).
- Plafonds 20 / 200 : bornent les boucles de comptage de votes (gas prévisible).

**Pourquoi ne pas utiliser Safe directement ?** Un Safe est un portefeuille générique : le registre devrait alors
faire confiance à n'importe quel contrat présenté comme multisig, et ne pourrait pas lire « qui est membre
émetteur » (Safe ne connaît que des *owners*). Un contrat dédié, créé par le registre, expose exactement les deux
rôles métier et des hooks de synchronisation sûrs.

### 6.3 `SiteCredentialManager` : les attestations

Fichier : [`packages/contracts/contracts/SiteCredentialManager.sol`](./packages/contracts/contracts/SiteCredentialManager.sol)

#### Structure de stockage

```solidity
struct Credential {
    address issuer;      // organisme émetteur (contrat Organization)
    uint64  issuedAt;    // 0 = n'existe pas
    address holder;      // titulaire (pseudonyme)
    uint64  expiresAt;   // 0 = pas d'expiration
    address signer;      // formateur qui a émis
    uint64  revokedAt;   // 0 = non révoqué
    address revokedBy;   // formateur qui a révoqué
    RevocationReason revocationReason;
    bytes32 credentialType;  // code ASCII, ex. "NUC-PR1-CC"
    bytes32 documentHash;    // SHA-256 du certificat off-chain
}
```

L'ordre des champs est choisi pour le **packing** : `address` (20 octets) + `uint64` (8 octets) tiennent dans un
slot de 32 octets. Le credential occupe ainsi 6 slots au lieu de 10, ce qui réduit le coût d'émission.

Index d'énumération : `_credentialsByHolder`, `_credentialsByIssuer`, `_credentialsBySigner`,
`_credentialsByDocumentHash` (tableaux d'identifiants), plus un compteur `_totalCredentials`.

#### Fonctions

| Fonction | Accès | Comportement |
| --- | --- | --- |
| `issueCredential(holder, type, documentHash, expiresAt)` | Membre d'un organisme **actif** | `org = registry.issuingOrganizationOf(msg.sender)` ; refuse holder nul, auto-émission (holder = soi-même ou l'organisme), type / hash nuls, expiration passée, doublon. Stocke, indexe, émet `CredentialIssued`. |
| `revokeCredential(id, reasonCode)` | Membre **actuel** de l'organisme émetteur, même suspendu | Motif 1..4 obligatoire. Marque `revokedAt`, `revokedBy`, `revocationReason`. **Ne supprime rien.** Émet `CredentialRevoked`. |
| `verifyCredential(id)` | `view`, public | Renvoie un `CredentialView` complet **en un seul appel** (statut calculé + nom/domaine/statut de l'émetteur) |
| `verifyCredentials(ids[])` | `view` | Version batch |
| `isCredentialValid(id)` | `view` | Raccourci booléen |
| `getCredentialsByHolder/Issuer/Signer/DocumentHash` | `view` | Énumération |
| `computeCredentialId(issuer, documentHash)` | `view` | `keccak256(abi.encode(chainid, this, issuer, documentHash))` |
| `transferCredential(id, to)` | `view` | **Revert toujours** avec `CredentialNonTransferable(id)` |

#### Calcul du statut à la lecture

```mermaid
flowchart TD
    A{"issuedAt == 0 ?"} -- oui --> U["UNKNOWN"]
    A -- non --> B{"revokedAt != 0 ?"}
    B -- oui --> R["REVOKED"]
    B -- non --> C{"expiresAt != 0 et<br/>block.timestamp >= expiresAt ?"}
    C -- oui --> E["EXPIRED"]
    C -- non --> D{"émetteur ACTIVE ?"}
    D -- non --> S["ISSUER_SUSPENDED"]
    D -- oui --> V["VALID"]
```

Priorité : `UNKNOWN` › `REVOKED` › `EXPIRED` › `ISSUER_SUSPENDED` › `VALID`.

**Justifications** :

- **L'expiration n'est jamais « écrite »** : aucune transaction n'est nécessaire pour qu'un badge expire. C'est
  `block.timestamp` qui fait foi à chaque lecture. D'où le minage toutes les 2 s sur la chaîne locale (sinon le
  timestamp resterait figé entre deux transactions).
- **`ISSUER_SUSPENDED` est fail-closed** : si l'organisme perd son accréditation, tous ses credentials cessent
  immédiatement d'être valides, sans avoir à les révoquer un par un. Une réintégration les rend de nouveau valides.
- **La révocation prime sur l'expiration** : le motif d'une révocation est une information plus importante pour
  le gardien qu'une date dépassée.
- **Une seule requête RPC** pour le vérificateur : le manager appelle lui-même `registry.getOrganization` et
  renvoie le nom et le domaine. Le front n'a pas à orchestrer plusieurs lectures (moins de latence sur mobile).
- **`verifyCredentials` batch** : évite N allers-retours sans dépendre de
  [Multicall3](https://www.multicall3.com/), qui n'est pas déployé sur un nœud local.

#### Révocation : qui et pourquoi

- **N'importe quel membre actuel de l'organisme émetteur** peut révoquer, pas seulement le signataire : un
  credential appartient à l'organisme. Si le formateur qui l'a émis part ou perd sa clé, le credential reste
  révocable.
- **Un organisme suspendu peut encore révoquer** : la révocation ne doit jamais être bloquée.
- **Motif obligatoire** (`SAFETY_BREACH`, `MEDICAL_UNFIT`, `EXPIRED_EARLY`, `FRAUDULENT_ISSUANCE`) : le gardien sait
  pourquoi refuser l'accès, et l'historique est auditable. `NONE` (0) est réservé à « non révoqué » et rejeté en
  entrée.
- **Aucune suppression** : la révocation est un marquage horodaté ; l'historique reste consultable.

#### Pourquoi pas un token ERC-721 « soulbound » ?

Un [ERC-721](https://eips.ethereum.org/EIPS/eip-721) apporte soldes, `ownerOf`, approbations, `transferFrom`,
`safeTransferFrom`, `setApprovalForAll`, hooks de transfert… Pour le rendre non transférable
([EIP-5192](https://eips.ethereum.org/EIPS/eip-5192)), il faut désactiver chacun de ces chemins ; **un seul oubli
rend le badge cessible**. SitePass choisit l'inverse : un simple **mapping d'attestations** dans lequel `holder` est
écrit une fois et **aucun chemin de code** ne peut le modifier. La surface de transfert est nulle par
construction. Les tests vérifient que les sélecteurs ERC-721 n'existent pas et que le contrat refuse l'ETH.

`transferCredential` n'existe que pour qu'une tentative de transfert échoue avec une **erreur lisible** plutôt
qu'un revert anonyme (exigence de démonstration).

### 6.4 Interactions entre les trois contrats

```mermaid
sequenceDiagram
    participant T as Formateur (wallet)
    participant M as SiteCredentialManager
    participant R as IssuerRegistry
    participant O as Organization A

    T->>M: issueCredential(holder, type, hash, expiresAt)
    M->>R: issuingOrganizationOf(T)
    R->>R: _affiliation[T] = OrgA ; OrgA ACTIVE ?
    R->>O: isMember(T)
    O-->>R: true
    R-->>M: OrgA
    M->>M: id = keccak256(chainid, this, OrgA, hash)
    M-->>T: CredentialIssued(id, OrgA, holder, T, …)
```

Dépendances : `SiteCredentialManager → IIssuerRegistry` (interface) ; `IssuerRegistry → Organization` (factory et
lectures) ; `Organization → IIssuerRegistry` (hooks). Le manager ne connaît que l'interface : on pourrait en théorie
déployer un nouveau manager sur le même registre.

### 6.5 Choix transverses côté Solidity

| Choix | Justification |
| --- | --- |
| **Erreurs custom** (`error NotAuthorizedIssuer(address)`) | Moins coûteuses que les chaînes `require(…, "msg")`, et typées avec arguments : le front les décode en message lisible ([Solidity blog](https://soliditylang.org/blog/2021/04/21/custom-errors/)) |
| **Aucun owner, aucun proxy** | Aucun pouvoir résiduel du déployeur ; le code vérifié sur l'explorateur est celui qui s'exécute pour toujours |
| **`immutable`** pour le registre, les durées | Lus depuis le bytecode, moins chers qu'un `SLOAD`, et non modifiables |
| **`uint64` pour les timestamps** | Suffisant jusqu'en l'an 584 milliards ; permet le packing |
| **`bytes32` pour le type d'habilitation** | Code ASCII ≤ 31 caractères, comparable et indexable, sans le coût d'une `string` dynamique |
| **Index « index + 1 »** dans les mappings | 0 signifie « absent », ce qui permet test d'appartenance et suppression *swap and pop* en O(1) |
| **Identifiant déterministe** | Voir §7.2 |
| **Événements riches et indexés** (`id`, `issuer`, `holder`) | Permettent à un indexeur (subgraph) ou à un explorateur de reconstruire tout l'historique |
| **Optimiseur 200 runs, EVM cancun** | Compromis standard coût de déploiement / coût d'appel ; `IssuerRegistry` embarque le bytecode d'`Organization` et pèse ~22,6 Ko pour une limite de 24 Ko ([EIP-170](https://eips.ethereum.org/EIPS/eip-170)) |

---

## 7. Couche off-chain partagée : `@sitepass/shared`

Ce package est **le contrat d'interface off-chain** : tout ce qui doit être calculé de manière identique par
l'émetteur, le vérificateur, les scripts et les tests y vit.

### 7.1 Le certificat off-chain et son empreinte

Fichier : [`packages/shared/src/document.ts`](./packages/shared/src/document.ts)

Format `sitepass.credential.v1`, aligné sur le vocabulaire du
[W3C Verifiable Credentials Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/) (`@context`, `type`,
`issuer`, `validFrom`, `validUntil`, `credentialSubject`), avec des identifiants
[`did:pkh`](https://github.com/w3c-ccg/did-pkh/blob/main/did-pkh-method-draft.md) (`did:pkh:eip155:<chainId>:<adresse>`,
basé sur [CAIP-10](https://chainagnostic.org/CAIPs/caip-10)) :

```json
{
  "@context": ["https://www.w3.org/ns/credentials/v2"],
  "type": ["VerifiableCredential", "SitePassSafetyCredential"],
  "schemaVersion": "sitepass.credential.v1",
  "issuer": { "id": "did:pkh:eip155:84532:0xOrg…", "address": "0xOrg…", "name": "Issuer A",
              "domain": "issuer-a.example", "signer": "0xFormateur…" },
  "validFrom": "2026-10-16T09:00:00.000Z",
  "validUntil": "2029-10-15T21:59:59.000Z",
  "credentialSubject": {
    "id": "did:pkh:eip155:84532:0xTravailleur…", "address": "0xTravailleur…",
    "firstName": "…", "lastName": "…", "birthDate": "…", "employer": "…",
    "clearance": { "code": "NUC-PR1-CC", "label": "…", "category": "nuclear" },
    "training": { "sessionReference": "…", "location": "…", "completedOn": "…", "result": "Passed" }
  },
  "anchor": { "chainId": 84532, "contract": "0xManager…" },
  "salt": "0x<32 octets aléatoires>"
}
```

**Règles** :

1. **Sérialisation canonique** : `JSON.stringify(document, null, 2) + "\n"` (`serializeCredentialDocument`).
2. **Empreinte** : `documentHash = SHA-256(octets exacts du fichier remis)` (`sha256Hex`, via
   [WebCrypto `SubtleCrypto.digest`](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/digest), disponible
   dans le navigateur et dans Node). Le vérificateur hache les **octets bruts** du fichier déposé : la moindre
   modification, même un espace, casse la correspondance.
3. **Sel de 256 bits** (`randomBytes32`, `crypto.getRandomValues`) : sans lui, un attaquant connaissant le format
   pourrait retrouver le contenu d'un certificat à partir de son hash en testant des noms et dates de naissance
   plausibles (attaque par dictionnaire). Avec 2²⁵⁶ valeurs possibles de sel, c'est impossible.

**Pourquoi SHA-256 et pas keccak256 ?** SHA-256 ([FIPS 180-4](https://csrc.nist.gov/pubs/fips/180-4/upd1/final))
est l'algorithme standard hors de l'écosystème Ethereum : un auditeur peut recalculer l'empreinte avec
`sha256sum`, n'importe quel langage, ou WebCrypto, sans bibliothèque Ethereum. keccak256 est réservé aux calculs
internes à l'EVM (identifiant de credential).

**Pourquoi le JSON et pas un PDF signé ?** Le JSON est lisible par machine (le vérificateur affiche les données et
fait des contrôles de cohérence : titulaire, émetteur, type, expiration, contrat d'ancrage) et lisible par un
humain. Le vérificateur accepte cependant **n'importe quel fichier** : si un organisme ancre l'empreinte d'un PDF,
la comparaison d'empreinte fonctionne aussi (simplement sans affichage structuré).

**Pourquoi pas une signature W3C VC complète (JWT/Data Integrity) ?** Dans SitePass, c'est **l'ancrage on-chain par
un membre accrédité** qui joue le rôle de signature de l'émetteur, et c'est lui qui porte la révocation. Une
signature cryptographique supplémentaire dans le document dupliquerait l'information, et sa révocation exigerait un
mécanisme séparé (status list). L'alignement sur le vocabulaire VC 2.0 garde la porte ouverte à une
interopérabilité future.

### 7.2 Identifiant déterministe d'un credential

```
id = keccak256(abi.encode(chainId, managerAddress, organizationAddress, documentHash))
```

Implémenté deux fois, à l'identique : `SiteCredentialManager.computeCredentialId` (Solidity) et
`computeCredentialId` (`packages/shared/src/crypto.ts`, avec `encodeAbiParameters` de viem).

- **Déterministe** : un vérificateur qui détient seulement le certificat JSON peut recalculer l'identifiant (le
  JSON contient `issuer.address`, `anchor.chainId`, `anchor.contract`) sans aucun index.
- **`chainId` + adresse du manager** : un même document ne produit pas le même id sur un autre réseau ou un autre
  déploiement (pas de confusion inter-déploiements).
- **Organisme et non formateur** : le credential appartient à l'organisme ; deux formateurs du même organisme ne
  peuvent pas ancrer deux fois le même document (`CredentialAlreadyExists`).
- `abi.encode` (et non `abi.encodePacked`) évite toute ambiguïté de concaténation.

### 7.3 Preuve de contrôle EIP-712

Fichier : [`packages/shared/src/proof.ts`](./packages/shared/src/proof.ts)

**Problème** : un credential valide prouve qu'*un wallet* détient une habilitation, pas que la personne au portail
est ce wallet. Un QR code peut être photographié et montré par quelqu'un d'autre.

**Solution** : un protocole défi/réponse **sans transaction ni gas**.

```mermaid
sequenceDiagram
    participant V as Vérificateur (gardien)
    participant H as Travailleur (wallet)

    V->>V: createProofChallenge(credentialId, holder attendu, site, TTL 5 min)<br/>nonce = 32 octets aléatoires
    V->>H: QR code / lien /prove?c=<défi encodé>
    H->>H: signTypedData(ProofOfControl) (EIP-712, eth_signTypedData_v4)
    H->>V: signature (QR code, collage, ou BroadcastChannel si même navigateur)
    V->>V: verifyProofSignature : non expiré ?<br/>recoverTypedDataAddress == holder on-chain ?
    V-->>V: « Identité prouvée » ou « mauvais signataire »
```

Message signé (`ProofOfControl`) :

| Champ | Type | Rôle |
| --- | --- | --- |
| `nonce` | `bytes32` | Aléa généré par le vérificateur : empêche de rejouer une ancienne signature |
| `credentialId` | `bytes32` | Lie la preuve à un badge précis |
| `holder` | `address` | Adresse attendue |
| `site` | `string` | Libellé du point de contrôle (« Gate 3 – Flamanville »), affiché dans le wallet |
| `issuedAt`, `expiresAt` | `uint64` | Fenêtre de validité (5 min par défaut) |

Domaine EIP-712 : `{ name: "SitePass", version: "1", chainId, verifyingContract: manager }`. Lier la signature à la
chaîne et au contrat empêche de la réutiliser sur un autre déploiement.

**Pourquoi EIP-712 plutôt que `personal_sign` ?** [EIP-712](https://eips.ethereum.org/EIPS/eip-712) affiche dans
le wallet une structure lisible (champs nommés, site, échéance) au lieu d'un blob hexadécimal : le travailleur sait
ce qu'il signe, et la séparation de domaine est standardisée.

**Pourquoi hors chaîne ?** La vérification est une opération purement cryptographique (`ecrecover`) : la faire
on-chain coûterait du gas au travailleur et laisserait une trace publique de chaque passage au portail
(géolocalisation de fait). Hors chaîne, c'est gratuit, instantané et privé.

**Transport** : le défi est encodé de façon compacte pour rester scannable sur un téléphone :
`2.<base64url(manager ‖ nonce ‖ credentialId ‖ holder)>.<chainId>.<issuedAt>.<ttl>.<site>` (nombres en base 36),
environ 2,5 fois plus court que le JSON. `decodeChallenge` accepte aussi l'ancien format JSON base64url.

### 7.4 Vérification d'identité de l'émetteur par DNS

Fichier : [`packages/shared/src/dns.ts`](./packages/shared/src/dns.ts)

**Problème** : le registre dit « la fédération a accrédité le contrat `0xa16E…` sous le nom *Issuer A*, domaine
*issuer-a.example* ». Mais le nom et le domaine sont de simples chaînes votées. Comment un gardien sait-il que
`0xa16E…` est bien l'organisme qui possède `issuer-a.example` ?

**Solution** : un second canal, indépendant de la blockchain. L'organisme publie :

```
_sitepass.issuer-a.example.  TXT  "sitepass-issuer=0xa16E…"
```

Le navigateur l'interroge via **DNS-over-HTTPS** (API JSON de [Cloudflare](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/),
puis repli sur [Google](https://developers.google.com/speed/public-dns/docs/doh/json) ; principe :
[RFC 8484](https://www.rfc-editor.org/rfc/rfc8484)). Résultats : `VERIFIED`, `MISMATCH`, `NOT_FOUND`, `ERROR`,
affichés en badges.

- **Pourquoi DoH ?** Un navigateur ne peut pas faire de requête DNS TXT directement ; DoH est accessible en
  `fetch()` avec CORS, sans backend.
- **Pourquoi pointer vers le contrat et non vers une personne ?** L'adresse du contrat `Organization` ne change
  jamais : l'enregistrement est publié **une fois** et reste valide quand les formateurs ou admins changent.
- **Pourquoi un préfixe `_sitepass` ?** Convention des enregistrements « underscored » (comme `_dmarc`,
  `_acme-challenge`) pour ne pas polluer l'apex du domaine.
- **Défense en profondeur** : usurper un émetteur exige de compromettre **à la fois** la fédération (vote) **et**
  le DNS de l'organisme. C'est le même principe que la vérification de domaine de Let's Encrypt
  ([ACME DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)) ou de Google Search Console.

Les domaines de démo `issuer-a.example` / `issuer-b.example` sont réservés ([RFC 2606](https://www.rfc-editor.org/rfc/rfc2606))
et n'ont pas d'enregistrement : ils illustrent volontairement le cas « No DNS proof ».

### 7.5 Catalogues

[`packages/shared/src/catalog.ts`](./packages/shared/src/catalog.ts) contient :

- les **types d'habilitation** (`NUC-PR1-CC`, `ELEC-B2V`, `BTP-CACES-R486`, `HAZ-ATEX-1`…) avec libellé, catégorie
  (nucléaire, électrique, BTP, dangereux) et durée de validité proposée ;
- le **miroir des enums Solidity** `RevocationReason` et `CredentialStatus`.

Le catalogue n'est **pas** on-chain : le contrat stocke seulement le code en `bytes32`. Ajouter une habilitation ne
nécessite donc aucun redéploiement ; un code inconnu du catalogue s'affiche tel quel.

---

## 8. L'application web

### 8.1 Démarrage et providers

[`apps/web/src/main.tsx`](./apps/web/src/main.tsx) empile :

```
StrictMode
└── WagmiProvider (wagmiConfig)          connexion wallet, signatures
    └── QueryClientProvider              cache des lectures on-chain (staleTime 0, refetch au focus, 1 retry)
        ├── BrowserRouter → App (routes)
        └── Toaster (sonner)
```

### 8.2 Configuration réseau : un seul réseau à la fois

[`config/network.ts`](./apps/web/src/config/network.ts) :

- `VITE_NETWORK` (`localhost` | `baseSepolia`), forcé par `vite --mode localhost|baseSepolia` (voir
  `vite.config.ts`) ;
- chaîne viem correspondante (`hardhat` ou `baseSepolia`) ;
- URL RPC (`VITE_*_RPC_URL`), **réécrite en `<origine>/rpc`** si l'app est ouverte depuis un téléphone alors que le
  RPC est en `127.0.0.1` (le proxy Vite redirige vers le nœud Hardhat) ;
- adresses des contrats lues dans `deployments.json` (indexé par chain id), surchargeables par variables
  d'environnement ;
- liens vers l'explorateur.

### 8.3 Deux clients séparés : lecture sans wallet, écriture avec wallet

[`config/wagmi.ts`](./apps/web/src/config/wagmi.ts) :

```ts
export const publicClient = createPublicClient({ chain, transport: http(rpcUrl) }); // TOUTES les lectures
export const wagmiConfig  = createConfig({ connectors: [injected(), ...demoConnectors], … }); // écritures/signatures
```

**Justification** : la contrainte « vérifier sans wallet » est garantie *par construction*. Toutes les lectures
(`lib/credentials.ts`, `lib/governance.ts`) passent par `publicClient`, qui n'a ni provider injecté ni compte. Le
gardien peut utiliser une fenêtre privée sans extension.

### 8.4 Rôles lus on-chain et contrôle d'accès

[`hooks/useRoles.ts`](./apps/web/src/hooks/useRoles.ts) dérive les rôles **uniquement de l'état on-chain** (registre +
contrat de l'organisme) :

| Exigence | Satisfaite si |
| --- | --- |
| `public` | Toujours |
| `wallet` | Wallet connecté (travailleur) |
| `issuer` | Membre émetteur d'un organisme |
| `affiliated` | Admin ou membre d'un organisme |
| `orgAdmin` | Admin d'un organisme |

[`components/layout/RequireRole.tsx`](./apps/web/src/components/layout/RequireRole.tsx) applique ces exigences aux
routes. **Le contrôle côté front est un confort d'UX, pas une sécurité** : la sécurité est dans les contrats. C'est
pour cela qu'en mode démo la page reste ouverte avec un avertissement, afin de montrer que **le contrat** rejette
l'action.

### 8.5 Routes

| Route | Page | Accès | Fonction |
| --- | --- | --- | --- |
| `/` | `VerifierPage` | Public | Vérifier par id, adresse ou dépôt de fichier ; demander une preuve de contrôle |
| `/issuers` | `IssuersPage` | Public | Annuaire des organismes, badge DNS, enregistrement à publier |
| `/governance` | `GovernancePage` | Public (actions : admins) | Propositions fédérales, votes, exécution |
| `/organization/:address` | `OrganizationPage` | Public | Détail d'un organisme |
| `/holder/:address` | `HolderPage` | Public | Page partageable des badges d'un travailleur |
| `/prove?c=…` | `ProvePage` | Public (signature : titulaire) | Signer un défi |
| `/wallet` | `HolderPage` | `wallet` | Mes credentials, QR « montrer au vérificateur » |
| `/issuer` | `IssuerOverviewPage` | `issuer` | Credentials de l'organisme, révocation |
| `/issuer/new` | `IssuePage` | `issuer` | Formulaire d'émission |
| `/organization` | `OrganizationPage` | `affiliated` | Multisig interne : personnes, seuil, propositions, votes fédéraux |
| `/demo` | `DemoPage` | Mode démo uniquement | Personas, scénario guidé, certificats authentiques/altérés |

### 8.6 Écriture : simulate → sign → wait

[`hooks/useContractAction.ts`](./apps/web/src/hooks/useContractAction.ts) encapsule **chaque** transaction :

1. `simulateContract` : exécute l'appel en `eth_call` avec le compte connecté. Si le contrat va revert,
   l'erreur custom est connue **avant** d'ouvrir le wallet (pas de gas perdu, message clair) ;
2. `writeContract` : signature dans le wallet ;
3. `waitForTransactionReceipt` : attente de l'inclusion, vérification `status === "success"` ;
4. toast avec lien vers l'explorateur ; `queryClient.invalidateQueries()` pour rafraîchir toute l'UI.

### 8.7 Décodage des erreurs

[`lib/errors.ts`](./apps/web/src/lib/errors.ts) :

- détecte le refus utilisateur (`UserRejectedRequestError`) ;
- remonte la chaîne de causes viem jusqu'à `ContractFunctionRevertedError` ;
- si l'erreur provient d'un **autre contrat** que celui appelé (ex. une `Organization` qui relaie un vote au
  registre, lequel revert), elle est décodée avec l'**union des ABI d'erreurs des trois contrats** ;
- affiche `Reverted: NotAuthorizedIssuer(0x…)` + une explication en langage clair (table de ~40 messages).

### 8.8 Émission côté formateur

`IssuePage` ([`pages/IssuerPage.tsx`](./apps/web/src/pages/IssuerPage.tsx)) :

1. le formulaire construit le `CredentialDocument` (`buildCredentialDocument`) avec un **sel tiré au chargement** ;
2. **prévisualisation en direct** du JSON et de son SHA-256, calculés localement (rien n'est envoyé nulle part) ;
3. `issueCredential(holder, encodeCredentialType(code), hash, expiresAt)` via `useContractAction` ;
4. l'id est recalculé localement (`computeCredentialId`), le **certificat est téléchargé automatiquement** ; c'est
   la seule copie des données personnelles, à remettre au travailleur ;
5. un nouveau sel est tiré pour l'émission suivante.

### 8.9 Vérification côté gardien

`VerifierPage` ([`pages/VerifierPage.tsx`](./apps/web/src/pages/VerifierPage.tsx)) accepte trois entrées :

- **un identifiant** (`bytes32`) → `verifyCredential` ;
- **une adresse** → `getCredentialsByHolder` puis `verifyCredentials` (liste, plus récent en premier) ;
- **un fichier déposé** → `resolveDocument` : SHA-256 des octets bruts → `getCredentialsByDocumentHash` ; et si
  c'est un JSON SitePass du bon réseau, recalcul de l'id via `computeCredentialId` (fonctionne même sans index).
  Le résultat affiche « Document authentique » ou « Document NON conforme », les données d'identité du document (à
  comparer avec la pièce d'identité) et des contrôles de cohérence.

`CredentialDetails` affiche le statut, l'organisme + domaine + **badge DNS** (`IssuerIdentity`, requête DoH mise en
cache par TanStack Query), le formateur signataire, les dates, le motif de révocation. `ProofRequest` génère le défi
de preuve de contrôle et vérifie la réponse.

### 8.10 Flux mobile : QR codes et caméra

L'application est conçue pour **deux téléphones sans copier-coller** :

- **Génération** : `qrcode.react` (SVG). Chaque QR code est une **URL de l'application** (`/?id=…`,
  `/holder/0x…`, `/prove?c=…`) : l'appareil photo natif du téléphone l'ouvre aussi.
- **Lecture** : [`lib/qrDecoder.ts`](./apps/web/src/lib/qrDecoder.ts) utilise l'API native
  [`BarcodeDetector`](https://developer.mozilla.org/docs/Web/API/BarcodeDetector) quand elle existe (Chrome Android)
  et charge **jsQR à la demande** sinon (Safari iOS, Firefox), avec réduction d'image à 720 px pour la vitesse.
- **Interprétation** : [`lib/scan.ts`](./apps/web/src/lib/scan.ts) reconnaît id, adresse, défi, signature et route
  vers la bonne page.
- **Contexte sécurisé** : [`getUserMedia`](https://developer.mozilla.org/docs/Web/API/MediaDevices/getUserMedia)
  exige HTTPS ; `pnpm web:mobile` active `@vitejs/plugin-basic-ssl` (certificat auto-signé) quand Vite écoute sur
  le LAN.
- **Même navigateur** : [`BroadcastChannel`](https://developer.mozilla.org/docs/Web/API/BroadcastChannel)
  (`lib/proofChannel.ts`) pousse automatiquement la signature de l'onglet « prove » vers l'onglet vérificateur.

### 8.11 Mode démo et mode production

[`config/mode.ts`](./apps/web/src/config/mode.ts), choisi au build par `VITE_APP_MODE` :

| | `demo` | `production` |
| --- | --- | --- |
| Navigation | Toutes les pages, cadenas sur celles non autorisées | Seulement les pages du rôle |
| Page non autorisée | Ouverte avec avertissement (pour montrer le rejet du contrat) | Écran « Accès restreint » |
| Console `/demo` | Oui | Redirection vers `/` |
| Wallet persona intégré | Oui, **uniquement sur la chaîne 31337** | Non : les clés sont **éliminées du bundle** (branche morte `import.meta.env.VITE_APP_MODE === "production"`) |

Une build démo peut prévisualiser l'expérience production (préférence locale) ; une build production ne peut jamais
basculer en démo.

**Wallet persona** ([`lib/demoWallet.ts`](./apps/web/src/lib/demoWallet.ts)) : un connecteur wagmi personnalisé qui
implémente un provider [EIP-1193](https://eips.ethereum.org/EIPS/eip-1193) minimal (`eth_requestAccounts`,
`eth_sendTransaction`, `eth_signTypedData_v4`, `personal_sign`…) et signe localement avec les clés publiques de
test Hardhat. Il permet de changer de persona (« Act as ») en un clic pendant une démonstration ; **chaque
transaction passe malgré tout par les vrais contrats** (simulate → sign → send). Seule la gestion des clés diffère.
Les données de démo (`demo-seed.json`, git-ignoré) sont chargées paresseusement via `import.meta.glob`, donc jamais
téléchargées en production.

---

## 9. Flux de bout en bout

### 9.1 Émission

```mermaid
sequenceDiagram
    autonumber
    participant F as Formateur (navigateur + wallet)
    participant S as @sitepass/shared
    participant M as SiteCredentialManager
    participant R as IssuerRegistry
    participant W as Travailleur

    F->>S: buildCredentialDocument(identité, habilitation, dates, sel)
    S-->>F: JSON canonique + SHA-256 (local)
    F->>M: simulate issueCredential(holder, type, hash, expiresAt)
    M->>R: issuingOrganizationOf(formateur)
    R-->>M: OrgA (ou 0x0 → NotAuthorizedIssuer)
    F->>M: issueCredential (signé, gas payé par le formateur)
    M-->>F: CredentialIssued(id, OrgA, holder, formateur, type, hash, dates)
    F->>W: remet le fichier JSON (seule copie des données personnelles)
```

### 9.2 Contrôle au portail

```mermaid
sequenceDiagram
    autonumber
    participant W as Travailleur (téléphone)
    participant G as Gardien (téléphone, sans wallet)
    participant RPC as RPC public
    participant DNS as DoH

    W->>G: QR code « Montrer au vérificateur » (/?id=…)
    G->>RPC: eth_call verifyCredential(id)
    RPC-->>G: VALID / REVOKED / EXPIRED / ISSUER_SUSPENDED + émetteur
    G->>DNS: TXT _sitepass.<domaine>
    DNS-->>G: VERIFIED / MISMATCH / NOT_FOUND
    opt Vérification du document
        W->>G: fichier JSON
        G->>G: SHA-256(octets) == documentHash on-chain ?
    end
    opt Preuve de contrôle
        G->>W: QR défi EIP-712 (nonce, 5 min)
        W->>W: signe (sans gas)
        W->>G: QR signature
        G->>G: recover == holder ? non expiré ?
    end
```

### 9.3 Révocation

Un formateur **quelconque** de l'organisme émetteur appelle `revokeCredential(id, motif)` → `CredentialRevoked` →
au prochain `verifyCredential` (ou au retour sur l'onglet, grâce au refetch TanStack Query), le gardien voit
**Révoqué · motif · date · révoqué par**.

### 9.4 Gouvernance : suspension d'urgence

Admin A1 ouvre `proposeSuspension(OrgB)` → A1 propose dans le multisig A l'action
`APPROVE_FEDERATION_PROPOSAL(id)` (1/2) → A2 approuve (2/2) → le multisig A appelle `registry.approve(id)` → B ne
peut pas voter sur sa propre suspension, A est le seul électeur éligible, quorum atteint → **exécution immédiate**
(pas de timelock) → tous les credentials de B deviennent `ISSUER_SUSPENDED`.

---

## 10. Confidentialité et RGPD

### Ce qui est on-chain (public et définitif)

Adresse du titulaire (pseudonyme), adresse de l'organisme et du formateur, code d'habilitation, horodatages, motif
de révocation, empreinte SHA-256. **Aucun nom, date de naissance, employeur ni résultat**, ni dans le stockage, ni
dans le calldata, ni dans les événements. Le test d'intégration le **vérifie** en cherchant les données
personnelles dans le calldata et les logs des transactions.

### Pourquoi ce design

Le RGPD impose notamment le droit à l'effacement ([art. 17](https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32016R0679)),
incompatible avec l'immuabilité d'une blockchain publique. La [CNIL](https://www.cnil.fr/fr/blockchain-et-rgpd-quelles-solutions-pour-un-usage-responsable-en-presence-de-donnees-personnelles)
et l'[EDPB](https://www.edpb.europa.eu/) (lignes directrices 02/2025 sur la blockchain) recommandent de ne pas
inscrire de données personnelles en clair et, à défaut, de n'inscrire que des **engagements cryptographiques**
(hash salé) dont la donnée source reste hors chaîne et peut être détruite.

| Principe | Mise en œuvre |
| --- | --- |
| Minimisation | Seuls les champs nécessaires à la vérification de statut sont on-chain |
| Engagement salé | `documentHash = SHA-256(document contenant un sel de 256 bits)` : non inversible, même par dictionnaire |
| Effacement | Le certificat est **la seule copie** des données. Le détruire rend le hash on-chain impossible à relier à une personne |
| Pseudonymat | Le travailleur peut utiliser un wallet dédié à SitePass |
| Pas de traçage | La preuve de contrôle est hors chaîne : aucun passage au portail n'est publié |
| Données de démo | `demo/` et `demo-seed.json` sont git-ignorés |

Limite assumée : l'adresse du titulaire reste une donnée pseudonyme au sens du RGPD ; le lien adresse ↔ personne
n'existe toutefois que dans le certificat détenu par le travailleur.

---

## 11. Outillage : chaîne locale, déploiement, seed, vérification

### 11.1 Configuration unique

Un seul fichier `.env` à la racine, lu par Hardhat (`dotenv` dans `hardhat.config.ts`) et par Vite (`envDir` = racine,
préfixe `VITE_`). Les variables `VITE_*` sont **embarquées dans le bundle** : `.env.example` avertit de ne pas y mettre
de clé API secrète. Les clés privées ne sont lues que par les scripts Hardhat via `configVariable`.

`pnpm env:init` crée `.env` ; `pnpm env:keys` génère les clés de démo Base Sepolia (`generatePrivateKey` de viem).

### 11.2 `pnpm dev`

```
concurrently
├── chain   : node scripts/chain.mjs → hardhat node --network devnode
│             (EDR, chain id 31337, automine + bloc toutes les 2 s, lignes « Mined empty block » filtrées)
└── deploy+web : wait-on tcp:127.0.0.1:8545 → pnpm deploy:local → pnpm web:local
```

**Pourquoi un bloc toutes les 2 s ?** En automine pur, `block.timestamp` n'avance qu'à chaque transaction : un badge
« expire dans 5 min » ne passerait jamais en `EXPIRED` lors d'un simple `eth_call`. Le minage par intervalle
reproduit le comportement de Base (bloc toutes les 2 s).

### 11.3 Déploiement (`scripts/deploy.ts`)

1. `getContext()` résout les acteurs : comptes Hardhat #0–#9 en local, clés du `.env` sur Base Sepolia ; paramètres
   de gouvernance (local : durée de vie 1 jour, timelock 60 s ; public : 7 jours / 2 jours ; quorum 5 000 bps) ;
2. déploie `IssuerRegistry` avec les organismes fondateurs (A : 2-of-2, deux formateurs ; B : 1-of-1, un formateur) ;
3. déploie `SiteCredentialManager(registry)` ;
4. écrit `deployments/<network>.json` et `apps/web/src/config/deployments.json` ;
5. exporte les ABI typés (`export-abi.ts` → `abis.ts`, `as const`) ;
6. seed (sauf `SEED_DEMO_DATA=false`) ;
7. affiche les enregistrements DNS à publier.

### 11.4 Seed (`scripts/lib/seed.ts`)

- sur réseau public, approvisionne chaque personne de démo en gas (0,001 ETH si solde < 0,0005) ;
- émet 4 credentials : **valide** (NUC-PR1-CC), **à révoquer en direct** (ELEC-B2V), **expiration courte**
  (`SEED_SHORT_EXPIRY_MINUTES`), **déjà révoqué** par l'organisme B (MEDICAL_UNFIT) ;
- écrit les certificats dans `demo/<network>/` et les fixtures dans `apps/web/src/config/demo-seed.json`.

### 11.5 Cas d'échec (`scripts/demo-failures.ts`)

Simule 7 appels interdits et affiche l'erreur décodée : émission sans rôle, révocation par un autre organisme,
transfert, motif invalide, admin non membre qui émet, déployeur qui propose, admin qui vote sans passer par le
multisig.

### 11.6 Vérification des sources (`scripts/verify.ts`)

Publie le code source du registre, du manager **et de chaque `Organization` fondatrice** (créées par le constructeur,
avec leurs arguments reconstitués) sur Etherscan v2 (si clé), [Blockscout](https://www.blockscout.com/) et
[Sourcify](https://sourcify.dev/) (sans clé). N'importe qui peut ainsi vérifier que le bytecode déployé correspond
au code, et que le déployeur n'a aucun rôle.

---

## 12. Stratégie de test

```bash
pnpm test        # 93 tests Solidity (dont fuzzing) + 7 tests d'intégration TypeScript
pnpm coverage    # 100 % lignes et instructions sur les trois contrats
```

### 12.1 Tests unitaires Solidity (forge-std, exécutés par Hardhat 3)

Fixture commune [`SitePassBase.sol`](./packages/contracts/test/SitePassBase.sol) : 3 organismes fondateurs
(A 2-of-2 avec deux formateurs, B 1-of-1, C 1-of-1), quorum majorité stricte (2/3), `vm.warp` sur une date réaliste.

| Fichier | Couverture |
| --- | --- |
| `SiteCredentialManager.t.sol` | Les 6 scénarios obligatoires : (1) émission valide ; (2) émission par tout autre acteur → revert (admin, contrat d'organisation, organisme suspendu ou en attente, membre retiré, appelants fuzzés) ; (3) révocation valide (motif, date, données préservées, tout membre, signataire parti, organisme suspendu) ; (4) révocation par un autre organisme / attaquant → revert ; (5) aucune primitive de transfert (sélecteurs ERC-721 absents, ETH refusé) ; (6) calcul d'expiration (borne exacte, sans expiration, expiration passée refusée, révoqué > expiré, fuzzing) |
| `IssuerRegistry.t.sol` | Fondateurs, déployeur sans pouvoir, admission, quorum (dont fuzzing), timelock, expiration, règles de suspension, une organisation par personne |
| `Organization.t.sol` | Seuil M-of-N, actions timelockées vs immédiates, approbations d'admins retirés, `leave()`, plafonds, votes fédéraux |

**Pourquoi le fuzzing ?** Les propriétés d'accès (« *aucune* adresse hors membres ne peut émettre ») ne se prouvent
pas avec quelques exemples ; le fuzzer génère des centaines d'appelants et de valeurs aléatoires.

### 12.2 Test d'intégration TypeScript

[`SitePass.integration.ts`](./packages/contracts/test/SitePass.integration.ts) (`node:test` + viem, chaîne EDR en
mémoire) rejoue **le flux exact du front** avec le **même code** `@sitepass/shared` : document → SHA-256 → émission →
vérification sans wallet → preuve EIP-712 (valide, mauvais signataire, expirée) → révocation → erreurs custom
lisibles → gouvernance (aucun admin, suspension par vote 2-of-2, admission après timelock) → **absence de données
personnelles** dans le calldata et les logs.

**Pourquoi deux niveaux ?** Les tests Solidity valident la logique des contrats isolément ; le test d'intégration
valide le **contrat d'interface** entre off-chain et on-chain (même hash, même id, même message EIP-712), qui est
l'endroit où une divergence silencieuse serait la plus dangereuse.

---

## 13. Analyse de sécurité

| Menace | Mitigation |
| --- | --- |
| Faux émetteur | Émission réservée aux membres d'un organisme `ACTIVE` (vérifié on-chain à chaque appel) ; identité croisée par DNS |
| Prise de contrôle du registre | Aucun owner ; décisions par quorum d'organismes ; chaque organisme vote via un multisig ; timelock sur tout ce qui accorde du pouvoir |
| Vote frauduleux d'un individu | `approve()` n'accepte que des contrats `Organization` actifs créés par le registre |
| Auto-protection d'un organisme compromis | Il ne vote pas sur sa propre suspension |
| Blocage de la fédération | Le dernier organisme actif ne peut pas être suspendu ; un admin ne peut pas partir si le seuil devient inatteignable |
| Décision obsolète | Les propositions expirent ; re-validation à l'exécution ; votes recomptés à l'exécution |
| Transfert / revente de badge | Aucune primitive de transfert ; preuve de contrôle EIP-712 au portail |
| Rejeu d'une signature de preuve | Nonce aléatoire, durée de vie 5 min, domaine lié à la chaîne et au contrat |
| Document falsifié | SHA-256 des octets exacts comparé à l'empreinte on-chain |
| Inversion du hash (dictionnaire) | Sel de 256 bits |
| Collision d'id entre déploiements | `chainId` et adresse du manager dans l'id |
| Révocation bloquée | Tout membre actuel peut révoquer, même si l'organisme est suspendu ou si le signataire est parti |
| Réentrance | Aucun appel externe vers un contrat non maîtrisé ; les seuls appels externes visent le registre et les `Organization` créées par lui ; le manager n'envoie ni ne reçoit d'ETH |
| Croissance non bornée des boucles de vote | Plafonds 20 admins / 200 membres ; nombre d'organismes attendu de l'ordre de la dizaine |
| RPC malhonnête | Hypothèse de confiance explicite ; le vérificateur peut croiser avec un second RPC |
| Clés de démo en production | Éliminées du bundle à la compilation ; wallet persona limité à la chaîne 31337 |

---

## 14. Limites connues et évolutions possibles

| Limite | Évolution possible |
| --- | --- |
| Une majorité d'organismes en collusion peut admettre un faux organisme (après timelock) | Surveillance des événements `ProposalCreated` ; vote pondéré ; garant externe (autorité de tutelle) |
| Comptage des votes par boucles : adapté à des dizaines d'organismes, pas des milliers | Compteurs incrémentaux, ou gouvernance par snapshot |
| `IssuerRegistry` proche de la limite de 24 Ko (factory embarquée) | Factory séparée, ou clones [ERC-1167](https://eips.ethereum.org/EIPS/eip-1167) |
| Tableaux d'énumération on-chain qui croissent indéfiniment | Indexeur (subgraph sur `CredentialIssued` / `CredentialRevoked`) |
| Preuve de contrôle par `ecrecover` : wallets EOA uniquement | Support [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) pour les smart wallets |
| DNS via un résolveur DoH de confiance, sans validation DNSSEC | Validation DNSSEC côté client |
| Pas de mise à jour des contrats (choix volontaire) | Migration par redéploiement + vote de la fédération |
| Le travailleur doit posséder un wallet | Wallets embarqués / passkeys ([ERC-4337](https://eips.ethereum.org/EIPS/eip-4337)) |

---

## 15. Glossaire

| Terme | Définition |
| --- | --- |
| **Attestation / credential** | Enregistrement on-chain affirmant qu'un organisme a délivré une habilitation à un titulaire |
| **Basis points (bps)** | Centièmes de pourcent : 5 000 bps = 50 % |
| **dApp** | Application dont la logique de confiance est dans des smart contracts, sans backend central |
| **DoH** | DNS-over-HTTPS : requêtes DNS via HTTPS, utilisables depuis un navigateur |
| **EDR** | Ethereum Development Runtime, moteur de simulation de Hardhat 3 |
| **EIP-712** | Standard de signature de données structurées et typées |
| **`eth_call`** | Exécution d'une fonction en lecture, sans transaction ni gas |
| **Fail-closed** | En cas de doute (émetteur suspendu), le système refuse par défaut |
| **Multisig M-of-N** | Décision valide si M des N signataires l'approuvent |
| **Quorum** | Proportion minimale d'organismes devant approuver une proposition fédérale |
| **Sel (salt)** | Valeur aléatoire ajoutée avant hachage pour empêcher l'inversion par dictionnaire |
| **Soulbound** | Jeton non transférable, lié à son titulaire |
| **Timelock** | Délai obligatoire entre l'approbation d'une décision et son exécution |

---

## 16. Sources et références

**Standards Ethereum**

- EIP-712 : Typed structured data hashing and signing – <https://eips.ethereum.org/EIPS/eip-712>
- EIP-1193 : Ethereum Provider JavaScript API – <https://eips.ethereum.org/EIPS/eip-1193>
- EIP-6963 : Multi Injected Provider Discovery – <https://eips.ethereum.org/EIPS/eip-6963>
- ERC-721 : Non-Fungible Token Standard – <https://eips.ethereum.org/EIPS/eip-721>
- EIP-5192 : Minimal Soulbound NFTs – <https://eips.ethereum.org/EIPS/eip-5192>
- EIP-170 : Contract code size limit – <https://eips.ethereum.org/EIPS/eip-170>
- ERC-1167 : Minimal Proxy Contract – <https://eips.ethereum.org/EIPS/eip-1167>
- ERC-1271 : Standard Signature Validation Method for Contracts – <https://eips.ethereum.org/EIPS/eip-1271>
- ERC-4337 : Account Abstraction – <https://eips.ethereum.org/EIPS/eip-4337>
- CAIP-10 : Account ID Specification – <https://chainagnostic.org/CAIPs/caip-10>

**Identité et credentials**

- W3C Verifiable Credentials Data Model 2.0 – <https://www.w3.org/TR/vc-data-model-2.0/>
- did:pkh Method – <https://github.com/w3c-ccg/did-pkh/blob/main/did-pkh-method-draft.md>
- Ethereum Attestation Service (comparaison) – <https://attest.org/> · <https://docs.attest.org/>

**Cryptographie, DNS et Web**

- FIPS 180-4 : Secure Hash Standard (SHA-256) – <https://csrc.nist.gov/pubs/fips/180-4/upd1/final>
- Web Crypto `SubtleCrypto.digest` – <https://developer.mozilla.org/docs/Web/API/SubtleCrypto/digest>
- RFC 8484 : DNS Queries over HTTPS – <https://www.rfc-editor.org/rfc/rfc8484>
- RFC 1035 : Domain Names – <https://www.rfc-editor.org/rfc/rfc1035>
- RFC 2606 : Reserved Top Level DNS Names – <https://www.rfc-editor.org/rfc/rfc2606>
- Cloudflare DoH JSON API – <https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/>
- Google Public DNS JSON API – <https://developers.google.com/speed/public-dns/docs/doh/json>
- Let's Encrypt, challenge DNS-01 – <https://letsencrypt.org/docs/challenge-types/#dns-01-challenge>
- BarcodeDetector – <https://developer.mozilla.org/docs/Web/API/BarcodeDetector>
- getUserMedia (contexte sécurisé) – <https://developer.mozilla.org/docs/Web/API/MediaDevices/getUserMedia>
- BroadcastChannel – <https://developer.mozilla.org/docs/Web/API/BroadcastChannel>

**Réseau et outillage**

- Base – <https://docs.base.org/> · OP Stack – <https://docs.optimism.io/stack/getting-started>
- Solidity – <https://docs.soliditylang.org/> · Custom errors – <https://soliditylang.org/blog/2021/04/21/custom-errors/>
- Hardhat 3 – <https://hardhat.org/docs>
- forge-std – <https://github.com/foundry-rs/forge-std>
- OpenZeppelin TimelockController (inspiration) – <https://docs.openzeppelin.com/contracts/5.x/api/governance#TimelockController>
- Safe (inspiration multisig) – <https://safe.global/>
- Multicall3 – <https://www.multicall3.com/>
- Sourcify – <https://sourcify.dev/> · Blockscout – <https://www.blockscout.com/>
- viem – <https://viem.sh> · wagmi – <https://wagmi.sh>
- TanStack Query – <https://tanstack.com/query>
- React – <https://react.dev> · React Router – <https://reactrouter.com>
- Vite – <https://vite.dev> · Tailwind CSS – <https://tailwindcss.com>
- shadcn/ui – <https://ui.shadcn.com> · Radix UI – <https://www.radix-ui.com>
- jsQR – <https://github.com/cozmo/jsQR>
- pnpm workspaces – <https://pnpm.io/workspaces>
- Node.js, TypeScript natif – <https://nodejs.org/api/typescript.html>

**Réglementation**

- RGPD, règlement (UE) 2016/679 – <https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32016R0679>
- CNIL, Blockchain et RGPD – <https://www.cnil.fr/fr/blockchain-et-rgpd-quelles-solutions-pour-un-usage-responsable-en-presence-de-donnees-personnelles>
- EDPB, lignes directrices 02/2025 sur le traitement de données personnelles via la blockchain – <https://www.edpb.europa.eu/>
