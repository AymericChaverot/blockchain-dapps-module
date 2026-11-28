# SitePass sur Base Sepolia : portefeuilles, déploiement, démo

Guide unique pour déployer SitePass sur **Base Sepolia** et faire des démos en conditions réelles avec des
portefeuilles partagés entre l'équipe.

| | |
| --- | --- |
| Réseau | Base Sepolia (testnet L2 de Base) |
| Chain id | `84532` |
| RPC public | `https://sepolia.base.org` |
| Explorateur | <https://sepolia.basescan.org> |
| Devise | ETH de test (gratuit, via faucet) |

> **Deux fichiers, deux usages**
> - `BASE_SEPOLIA.md` (ce fichier) : procédure + adresses **publiques**. Committé, partageable.
> - `BASE_SEPOLIA_WALLETS.local.md` : la fiche des portefeuilles **avec les clés privées**, générée par
>   `pnpm wallets:sheet`. **Ignorée par git** (`*.local.md`). À partager uniquement en privé.

---

## Sommaire

1. [Prérequis](#1-prérequis)
2. [Les portefeuilles de démo](#2-les-portefeuilles-de-démo)
3. [Approvisionner le deployer](#3-approvisionner-le-deployer)
4. [Déployer](#4-déployer)
5. [Lancer l'application web](#5-lancer-lapplication-web)
6. [Partager les portefeuilles avec l'équipe](#6-partager-les-portefeuilles-avec-léquipe)
7. [Configurer MetaMask](#7-configurer-metamask)
8. [Pendant la démo](#8-pendant-la-démo)
9. [Maintenance : regas, reseed, redéploiement](#9-maintenance--regas-reseed-redéploiement)
10. [Dépannage](#10-dépannage)
11. [Sécurité](#11-sécurité)

---

## 1. Prérequis

- **Node.js ≥ 22.18** et **pnpm 10** (`corepack enable`).
- `pnpm install` à la racine.
- Un fichier `.env` à la racine (déjà présent, sinon `pnpm env:init`). Il est **ignoré par git**.

Valeurs déjà réglées dans `.env` pour la démo :

| Variable | Valeur | Pourquoi |
| --- | --- | --- |
| `VITE_NETWORK` | `baseSepolia` | `pnpm web` cible Base Sepolia |
| `VITE_APP_MODE` | `demo` | Console de démo, toutes les pages visibles |
| `GOVERNANCE_TIMELOCK_DELAY` | `120` | Une admission votée s'exécute 2 min après le quorum (au lieu de 2 jours) |
| `GOVERNANCE_PROPOSAL_LIFETIME` | `604800` | Une proposition reste ouverte 7 jours |
| `SEED_SHORT_EXPIRY_MINUTES` | `5` | Le badge « short-expiry » expire 5 min après le déploiement |
| `SEED_MIN_BALANCE_ETH` / `SEED_TOP_UP_ETH` | `0.0001` / `0.00015` | Gas envoyé par le deployer à chaque admin/trainer (voir §3) |

Optionnel :

- `BASE_SEPOLIA_RPC_URL` : un RPC Alchemy/Infura/QuickNode est plus fiable que le public (limité en débit) pour
  les scripts. Ne **pas** mettre de clé API privée dans `VITE_BASE_SEPOLIA_RPC_URL` (elle finit dans le bundle).
- `ISSUER_A_NAME` / `ISSUER_A_DOMAIN` (et B) : nom et domaine publics des organisations fondatrices. Avec un domaine
  que vous contrôlez, la vérification DNS passe au vert (voir [§4](#4-déployer)).
- `ETHERSCAN_API_KEY` : clé Etherscan API v2 pour vérifier les sources sur Basescan.

> ⚠️ Les paramètres de gouvernance et la liste des personnes des organisations A et B sont **figés au
> déploiement** (constructeur). Modifiez `.env` **avant** `pnpm deploy:base-sepolia`.

---

## 2. Les portefeuilles de démo

Ils ont été générés avec `pnpm env:keys` (clés dans `.env`), plus un portefeuille « attaquant » sans rôle.

| Personne | Rôle on-chain | Adresse |
| --- | --- | --- |
| **Deployer** | Déploie les contrats et distribue le gas. **Aucun rôle ensuite** | [`0x70327c4261694cfC84C629853eCf25ECEdbb1FCb`](https://sepolia.basescan.org/address/0x70327c4261694cfC84C629853eCf25ECEdbb1FCb) |
| **Admin A1** | Admin de l'organisation A (multisig **2-of-2**) | [`0x85f6f5c901708c388972b03ae0017BDe82a1AB98`](https://sepolia.basescan.org/address/0x85f6f5c901708c388972b03ae0017BDe82a1AB98) |
| **Admin A2** | Admin de l'organisation A (multisig 2-of-2) | [`0xDbE758eDd75085d6AA77BEEB3443E651EdB93E1f`](https://sepolia.basescan.org/address/0xDbE758eDd75085d6AA77BEEB3443E651EdB93E1f) |
| **Trainer A** | Membre émetteur de A, signe les credentials de démo | [`0x2Ed00B44cB1F13824f3CfFF4b588cf4F63F26d40`](https://sepolia.basescan.org/address/0x2Ed00B44cB1F13824f3CfFF4b588cf4F63F26d40) |
| **Trainer A2** | Second membre émetteur de A | [`0x2740419cd10F05EEad33D4cEF8b4d9c27b81a32d`](https://sepolia.basescan.org/address/0x2740419cd10F05EEad33D4cEF8b4d9c27b81a32d) |
| **Admin B** | Admin de l'organisation B (**1-of-1**) | [`0x8819917ac5Cb2d4A6C566fe678E7bacAc51Aedd7`](https://sepolia.basescan.org/address/0x8819917ac5Cb2d4A6C566fe678E7bacAc51Aedd7) |
| **Trainer B** | Membre émetteur de B | [`0x2C39B1fd9eE7ce53176d95f0b295e78b1Da6f9e1`](https://sepolia.basescan.org/address/0x2C39B1fd9eE7ce53176d95f0b295e78b1Da6f9e1) |
| **Admin C** | Admin de l'organisation candidate C, admise par vote pendant la démo | [`0x8c178bec737Ea0F2961615Ca0fdE570461E5731F`](https://sepolia.basescan.org/address/0x8c178bec737Ea0F2961615Ca0fdE570461E5731F) |
| **Holder** | Travailleur : détient les badges, signe les preuves (sans gas) | [`0x1E21C7C3Db8133aeC14dBCE5299dE54794318028`](https://sepolia.basescan.org/address/0x1E21C7C3Db8133aeC14dBCE5299dE54794318028) |
| **Attacker** | Aucun rôle : montre les refus des contrats (`pnpm demo:failures:base-sepolia`) | [`0x9f06084F772fB048797a7AeFf2cB3c303D54577A`](https://sepolia.basescan.org/address/0x9f06084F772fB048797a7AeFf2cB3c303D54577A) |

Il n'y a **pas d'admin du registre** : la fédération est gouvernée par les organisations elles-mêmes, via leurs
multisigs (`Organization.sol`). Le vérificateur (garde de chantier) n'a besoin d'**aucun** portefeuille.

Les clés privées correspondantes sont dans `.env` et dans `BASE_SEPOLIA_WALLETS.local.md`.

**Régénérer des portefeuilles** : videz les variables `*_PRIVATE_KEY` concernées (et `HOLDER_ADDRESS` si vous
changez le holder) dans `.env`, puis `pnpm env:keys`. Les variables déjà remplies ne sont jamais écrasées. Changer
une personne des organisations A/B après déploiement impose soit un vote de son organisation, soit un
redéploiement.

---

## 3. Approvisionner le deployer

Seul le **deployer** doit être approvisionné : le script de déploiement envoie ensuite `SEED_TOP_UP_ETH` à chaque
personne (admins et trainers) dont le solde est sous `SEED_MIN_BALANCE_ETH`, pour qu'elle puisse signer depuis
MetaMask. Valeurs actuelles dans `.env` : **0.00015 ETH** envoyés sous 0.0001 ETH (défauts du code : 0.001 / 0.0005).

Ordres de grandeur mesurés (gas ≈ 0.007 gwei) : le déploiement complet a coûté **≈ 0.0001 ETH**, une émission
de credential **≈ 0.000003 ETH**. 0.00015 ETH suffisent donc pour une cinquantaine de transactions par personne.
Prévoir au minimum `0.0002 + 7 × SEED_TOP_UP_ETH` sur le deployer (0.002 ETH ont suffi avec ces réglages).

Envoyer l'ETH de test à : **`0x70327c4261694cfC84C629853eCf25ECEdbb1FCb`**

Faucets (la plupart demandent une connexion ou un petit solde sur le mainnet) :

- Coinbase Developer Platform : <https://portal.cdp.coinbase.com/products/faucet>
- Alchemy : <https://www.alchemy.com/faucets/base-sepolia>
- QuickNode : <https://faucet.quicknode.com/base/sepolia>
- Superchain (Optimism) : <https://console.optimism.io/faucet>
- Ou : ETH Sepolia (L1) → bridge officiel <https://bridge.base.org> vers Base Sepolia.

Vérifier le solde :

```bash
pnpm wallets:sheet     # régénère la fiche avec les soldes à jour
```

ou directement sur <https://sepolia.basescan.org/address/0x70327c4261694cfC84C629853eCf25ECEdbb1FCb>.

---

## 4. Déployer

```bash
pnpm test                   # optionnel : tout doit être vert avant de déployer
pnpm deploy:base-sepolia    # registre + organisations A et B + manager + gas aux personnes + 4 credentials de démo
pnpm verify:base-sepolia    # publie les sources (Blockscout/Sourcify, Basescan si ETHERSCAN_API_KEY)
pnpm wallets:sheet          # met à jour la fiche privée avec les adresses des contrats et les soldes
```

Ce que fait `pnpm deploy:base-sepolia` :

1. Déploie `IssuerRegistry`, dont le constructeur crée et admet les organisations fondatrices **A** (2-of-2, deux
   trainers) et **B** (1-of-1, un trainer), chacune sous forme d'un contrat multisig `Organization`.
2. Déploie `SiteCredentialManager`, lié au registre.
3. Écrit les adresses dans `packages/contracts/deployments/baseSepolia.json` et
   `apps/web/src/config/deployments.json` (indexé par chain id), et régénère les ABI du front.
4. Envoie un peu de gas à chaque admin/trainer.
5. Émet 4 credentials de démo au holder : `valid-nuclear` (valide), `to-revoke-live` (à révoquer en direct),
   `short-expiry` (expire après 5 min), `already-revoked` (déjà révoqué). Les certificats hors chaîne sont écrits
   dans `demo/baseSepolia/` (ignoré par git : données personnelles fictives) et le résumé dans
   `demo/baseSepolia/seed-summary.json`.
6. Affiche les enregistrements DNS à publier :
   `_sitepass.<domaine>  TXT  "sitepass-issuer=<adresse du contrat Organization>"`.

Ensuite, **committez** les deux fichiers d'adresses pour que toute l'équipe utilise le même déploiement :

```bash
git add packages/contracts/deployments/baseSepolia.json apps/web/src/config/deployments.json apps/web/src/config/abis.ts
git commit -m "deploy SitePass on Base Sepolia"
```

### Adresses déployées

Déploiement du **2026-11-27**, bloc `64361084`. Sources vérifiées sur Sourcify (Blockscout a renvoyé un `429`,
relancer `pnpm verify:base-sepolia` plus tard pour l'ajouter ; Basescan nécessite `ETHERSCAN_API_KEY`).

| Contrat | Adresse |
| --- | --- |
| `IssuerRegistry` | [`0x43414ca602FFE7115091A939d74D7AeE47BD6Be5`](https://sepolia.basescan.org/address/0x43414ca602FFE7115091A939d74D7AeE47BD6Be5) |
| `SiteCredentialManager` | [`0xc623032a292C5EF565A3Ab1f8E836E5f34A41383`](https://sepolia.basescan.org/address/0xc623032a292C5EF565A3Ab1f8E836E5f34A41383) |
| `Organization` A (« Issuer A », 2-of-2) | [`0x296d2C95998686b63B5Bc23E35d2126763a3F85B`](https://sepolia.basescan.org/address/0x296d2C95998686b63B5Bc23E35d2126763a3F85B) |
| `Organization` B (« Issuer B », 1-of-1) | [`0x390341bb024124Ac83f98E9792805662ddeC3033`](https://sepolia.basescan.org/address/0x390341bb024124Ac83f98E9792805662ddeC3033) |

Gouvernance : propositions ouvertes 7 jours, timelock **120 s**, quorum > 50 %.

Credentials de démo émis au holder :

| Clé | Formation | État | Id |
| --- | --- | --- | --- |
| `valid-nuclear` | NUC-PR1-CC (A) | Valide | `0x6889f344e61da69c16704f44f485636e98a97317eae1ef6d3889b23289449d1e` |
| `to-revoke-live` | ELEC-B2V (A) | Valide, à révoquer en direct | `0x0cd52a050b7ae684a0bbbe6da154e0ba9a0c9084317c093d0041250363cd5300` |
| `short-expiry` | BTP-WORK-AT-HEIGHT (A) | Expiré (5 min après le seed) | `0x929e9d553afdc7144f7b3257ec829ff87c9784f52bf28422d54ee92733015e94` |
| `already-revoked` | HAZ-ATEX-1 (B) | Révoqué (`MEDICAL_UNFIT`) | `0x441388a0d8479ba0bcf97e93d1311f618e8ef3058b7b02bf4e7e7e2f5bc12a0c` |

Les certificats JSON correspondants sont dans `demo/baseSepolia/` sur la machine qui a déployé (non committés) :
les transmettre en privé à qui présente la vérification de document.

Enregistrements DNS (seulement si `ISSUER_*_DOMAIN` pointe vers un domaine que vous contrôlez) :

```
_sitepass.issuer-a.example  TXT  "sitepass-issuer=0x296d2C95998686b63B5Bc23E35d2126763a3F85B"
_sitepass.issuer-b.example  TXT  "sitepass-issuer=0x390341bb024124Ac83f98E9792805662ddeC3033"
```

---

## 5. Lancer l'application web

En local, contre Base Sepolia :

```bash
pnpm web:base-sepolia       # http://localhost:5173
```

Sur téléphone (caméra / QR codes, nécessite HTTPS) :

```bash
pnpm --filter @sitepass/web dev --mode baseSepolia --host
# ouvrir l'URL "Network" affichée par Vite, accepter le certificat auto-signé une fois
```

Avec Docker (image nginx statique, les adresses de `deployments.json` sont intégrées au build, **donc déployer
d'abord**) :

```bash
docker compose up --build   # http://localhost:8080, réseau Base Sepolia forcé
```

Pour une démo accessible de partout, hébergez le build statique (`pnpm web:build` → `apps/web/dist/`, ou l'image
Docker) sur n'importe quel hébergeur HTTPS. Aucune clé privée n'est dans le bundle : `.env` est exclu du build
Docker et le portefeuille persona intégré n'existe que sur la chaîne locale (31337).

### Site hébergé : prod et démo

Le site hébergé est construit **depuis git**. Il ne connaît donc Base Sepolia que si ces trois fichiers générés par
le déploiement sont committés :

| Fichier | Contenu |
| --- | --- |
| `apps/web/src/config/deployments.json` | Adresses des contrats (sans elles : « not deployed ») |
| `apps/web/src/config/demo-seed.baseSepolia.json` | Personas, ids des 4 badges, certificats authentiques/falsifiés pour la console `/demo` |
| `packages/contracts/deployments/baseSepolia.json` | Trace du déploiement |

Ils ne contiennent que des adresses publiques et l'identité fictive « Worker Test » : aucune clé. Après chaque
`pnpm deploy:base-sepolia` ou `pnpm seed:base-sepolia`, commit + push puis rebuild du site.

Variables de build chez l'hébergeur (lues **au build**, pas à l'exécution) :

| Variable | Site « prod » | Site « démo » |
| --- | --- | --- |
| `VITE_NETWORK` | `baseSepolia` | `baseSepolia` |
| `VITE_APP_MODE` | `production` (pages selon le rôle du wallet, aucune aide de démo) | `demo` (console `/demo`, toutes les pages visibles, refus du contrat montrés en live) |
| `VITE_BASE_SEPOLIA_RPC_URL` | `https://sepolia.base.org` (ou un RPC Alchemy/Infura) | idem |

Les deux sites lisent **les mêmes contrats** : un badge émis ou révoqué sur l'un apparaît sur l'autre. Pour la
démo, deux options :

- **Un second site** (même dépôt, `VITE_APP_MODE=demo`), par exemple un projet « sitepass-demo » chez l'hébergeur.
  La prod reste intacte.
- **Le site prod lui-même**, en mode `demo` : le badge du mode permet alors de basculer en « Preview production »
  pour montrer l'expérience réelle. Un build `production` ne peut jamais repasser en démo.

---

## 6. Partager les portefeuilles avec l'équipe

```bash
pnpm wallets:sheet
```

génère `BASE_SEPOLIA_WALLETS.local.md` à la racine : rôle, adresse, **clé privée**, solde en direct de chaque
portefeuille, et adresses des contrats une fois déployés. Relancez-la après chaque déploiement ou top-up.

Bonnes pratiques de partage :

- Canal privé uniquement : coffre partagé d'un gestionnaire de mots de passe (1Password, Bitwarden…) de
  préférence, sinon message chiffré. **Jamais** dans le dépôt, un ticket, un canal public ou une capture d'écran.
- Idéalement, ne donner à chaque personne que les clés de **son** rôle pour la démo.
- Pour reconstruire l'environnement sur une autre machine : partager le fichier `.env` (même canal privé) ; avec les
  fichiers de déploiement committés, `pnpm web:base-sepolia` suffit.

---

## 7. Configurer MetaMask

1. Ajouter le réseau Base Sepolia (l'app propose *Switch network*, ou à la main) :
   nom `Base Sepolia`, RPC `https://sepolia.base.org`, chain id `84532`, symbole `ETH`, explorateur
   `https://sepolia.basescan.org`.
2. *Ajouter un compte → Importer un compte →* coller la clé privée depuis `BASE_SEPOLIA_WALLETS.local.md`.
3. Renommer le compte selon le rôle (« SitePass Admin A1 »…).
4. Conseil : un profil navigateur (ou un téléphone) par rôle, pour éviter de signer avec le mauvais compte en live.

Le **holder** n'a pas de gas et n'en a pas besoin : il ne fait que des signatures EIP-712 hors chaîne.

---

## 8. Pendant la démo

Le script complet (≈15 min) est dans **[DEMO.md](./DEMO.md)**. Rappels propres à Base Sepolia :

| Action | Qui | Gas |
| --- | --- | --- |
| Vérifier un badge (scan QR, PDF/JSON) | Garde, sans portefeuille | Non |
| Prouver le contrôle du badge | Holder (signature EIP-712) | Non |
| Émettre / révoquer un credential | Trainer A, A2 ou B | Oui |
| Ajouter/retirer une personne, voter dans la fédération | Admins (A1 **et** A2 pour A, B seul pour B) | Oui |
| Créer l'organisation C et demander l'admission | Admin C | Oui |

- Admission de C : une proposition doit dépasser le quorum (majorité stricte : avec 2 organisations, A **et** B
  doivent approuver), puis attendre le timelock de **120 s** avant exécution.
- Le badge `short-expiry` expire 5 min après le seed : relancez `pnpm seed:base-sepolia` juste avant la démo pour
  qu'il soit encore valide au début.
- Démo des refus : `pnpm demo:failures:base-sepolia` affiche les messages de revert décodés.
- Plan B si le Wi-Fi ou le testnet lâche : `pnpm dev` (chaîne locale, même script).

---

## 9. Maintenance : regas, reseed, redéploiement

| Besoin | Commande |
| --- | --- |
| Nouveaux credentials de démo (même déploiement) | `pnpm seed:base-sepolia` (refait aussi le top-up de gas) |
| Voir les soldes | `pnpm wallets:sheet` |
| Recharger quelqu'un | Remettre de l'ETH au deployer puis `pnpm seed:base-sepolia`, ou envoyer depuis MetaMask |
| Tout redéployer à neuf | `pnpm deploy:base-sepolia` (nouvelles adresses : recommitter les fichiers de déploiement et rebuild l'app/Docker) |
| Changer la gouvernance ou les personnes fondatrices | Modifier `.env` puis redéployer |

---

## 10. Dépannage

| Symptôme | Cause / solution |
| --- | --- |
| `Missing DEPLOYER_PRIVATE_KEY…` | `.env` incomplet : `pnpm env:keys` |
| `insufficient funds` | Deployer pas (assez) approvisionné : [§3](#3-approvisionner-le-deployer) |
| `429` / timeouts RPC | RPC public limité : renseigner `BASE_SEPOLIA_RPC_URL` (Alchemy, Infura…) |
| L'app affiche « not deployed on Base Sepolia (chain 84532) » | Les adresses sont figées **au build**. Le build hébergé ne contient pas l'entrée `84532` de `apps/web/src/config/deployments.json` : commit + push de ce fichier puis rebuild, ou définir `VITE_ISSUER_REGISTRY_ADDRESS` / `VITE_SITE_CREDENTIAL_MANAGER_ADDRESS` chez l'hébergeur puis rebuild |
| L'app affiche « not deployed on Local Hardhat (chain 31337) » | `VITE_NETWORK=baseSepolia` manquant au moment du build (variable de l'hébergeur ou build-arg Docker) |
| MetaMask « nonce too low » | *Paramètres → Avancé → Effacer les données de l'onglet activité* |
| Vérification DNS « No DNS proof » | Normal sur les domaines `*.example` ; publier le TXT affiché au déploiement sur un vrai domaine |
| L'admission de C ne s'exécute pas | Quorum non atteint (A et B doivent voter) ou timelock de 120 s pas encore écoulé |

---

## 11. Sécurité

- Ce sont des **clés de testnet de démo**, considérées comme semi-publiques dès qu'elles sont partagées. Ne
  jamais y envoyer de vrais fonds, ne jamais les réutiliser sur un mainnet.
- Quiconque possède une clé d'admin ou de trainer peut agir au nom de l'organisation de démo (révoquer des badges,
  voter). En cas de fuite : retirer la personne via le multisig de son organisation, ou redéployer avec de nouvelles
  clés (`pnpm env:keys` après avoir vidé les variables).
- `.env` et `*.local.md` sont ignorés par git : vérifier avec `git status` avant chaque commit.
