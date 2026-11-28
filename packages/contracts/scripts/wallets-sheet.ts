/**
 * Writes `BASE_SEPOLIA_WALLETS.local.md` at the repo root: every Base Sepolia
 * demo wallet of the root `.env` (role, address, private key, live balance),
 * plus the deployed contracts when `deployments/baseSepolia.json` exists.
 *
 *   pnpm wallets:sheet
 *
 * The output contains private keys: it is git-ignored (`*.local.md`). Share it
 * privately with the demo team only. Testnet keys only, never fund them with
 * real assets.
 *
 * Run with plain Node (>= 22.18, native TypeScript type stripping).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createPublicClient, formatEther, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ENV_FILE = path.join(ROOT, ".env");
const DEPLOYMENT_FILE = path.join(ROOT, "packages/contracts/deployments/baseSepolia.json");
const OUT_FILE = path.join(ROOT, "BASE_SEPOLIA_WALLETS.local.md");
const EXPLORER = "https://sepolia.basescan.org/address/";

const WALLETS: { env: string; label: string; role: string }[] = [
  { env: "DEPLOYER_PRIVATE_KEY", label: "Deployer", role: "Déploie et distribue le gas. Aucun rôle ensuite" },
  { env: "ADMIN_A1_PRIVATE_KEY", label: "Admin A1", role: "Admin de l'organisation A (multisig 2-of-2)" },
  { env: "ADMIN_A2_PRIVATE_KEY", label: "Admin A2", role: "Admin de l'organisation A (multisig 2-of-2)" },
  { env: "ISSUER_A_PRIVATE_KEY", label: "Trainer A", role: "Membre émetteur de A (signe les credentials de démo)" },
  { env: "ISSUER_A2_PRIVATE_KEY", label: "Trainer A2", role: "Second membre émetteur de A" },
  { env: "ADMIN_B_PRIVATE_KEY", label: "Admin B", role: "Admin de l'organisation B (1-of-1)" },
  { env: "ISSUER_B_PRIVATE_KEY", label: "Trainer B", role: "Membre émetteur de B" },
  { env: "ADMIN_C_PRIVATE_KEY", label: "Admin C", role: "Admin de l'organisation candidate C (admise par vote)" },
  { env: "HOLDER_PRIVATE_KEY", label: "Holder", role: "Travailleur, détient les badges" },
  { env: "ATTACKER_PRIVATE_KEY", label: "Attacker", role: "Aucun rôle, pour les démos d'échec" },
];

function readVar(content: string, name: string): string {
  const match = content.match(new RegExp(`^${name}=(.*)$`, "m"));
  return (match?.[1] ?? "").trim().replace(/^"|"$/g, "");
}

if (!fs.existsSync(ENV_FILE)) throw new Error("No .env at the repo root. Run `pnpm env:keys` first.");
const env = fs.readFileSync(ENV_FILE, "utf8");
const rpc = readVar(env, "BASE_SEPOLIA_RPC_URL") || "https://sepolia.base.org";
const client = createPublicClient({ chain: baseSepolia, transport: http(rpc) });

const rows: string[] = [];
for (const wallet of WALLETS) {
  const key = readVar(env, wallet.env);
  if (!key) continue;
  const normalized = (key.startsWith("0x") ? key : `0x${key}`) as Hex;
  const { address } = privateKeyToAccount(normalized);
  let balance = "?";
  try {
    balance = Number(formatEther(await client.getBalance({ address }))).toFixed(5);
  } catch {
    // Offline: leave the balance unknown.
  }
  rows.push(
    `| ${wallet.label} | ${wallet.role} | [\`${address}\`](${EXPLORER}${address}) | \`${normalized}\` | ${balance} |`,
  );
}

let contracts = "_Pas encore déployé : lancer `pnpm deploy:base-sepolia` puis `pnpm wallets:sheet`._";
if (fs.existsSync(DEPLOYMENT_FILE)) {
  const d = JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8"));
  const line = (name: string, address: string) => `| ${name} | [\`${address}\`](${EXPLORER}${address}) |`;
  contracts = [
    "| Contrat | Adresse |",
    "| --- | --- |",
    line("IssuerRegistry", d.issuerRegistry),
    line("SiteCredentialManager", d.siteCredentialManager),
    ...d.foundingOrganizations.map((org: { name: string; address: string }) => line(`Organization ${org.name}`, org.address)),
    "",
    `Déployé le ${d.deployedAt} (bloc ${d.deploymentBlock}).`,
  ].join("\n");
}

const sheet = `# SitePass - Portefeuilles de démo Base Sepolia (CONFIDENTIEL)

> **Fichier généré par \`pnpm wallets:sheet\` le ${new Date().toISOString()}. Ne pas committer** (ignoré par git).
> Clés **de testnet uniquement** : ne jamais y envoyer de vrais fonds. Partager uniquement avec l'équipe de démo,
> par un canal privé (gestionnaire de mots de passe partagé, de préférence). Quiconque a ces clés peut agir au nom
> des organisations de démo (révoquer, voter, émettre).

Réseau : **Base Sepolia** · chain id \`84532\` · RPC \`https://sepolia.base.org\` · explorateur <https://sepolia.basescan.org>

## Portefeuilles

| Personne | Rôle | Adresse | Clé privée | Solde (ETH) |
| --- | --- | --- | --- | --- |
${rows.join("\n")}

Import dans MetaMask : *Ajouter un compte → Importer un compte → coller la clé privée*. Un profil navigateur (ou un
téléphone) par personne évite de se tromper de compte pendant la démo.

## Contrats

${contracts}
`;

fs.writeFileSync(OUT_FILE, sheet);
console.log(`✔ Wrote ${path.relative(ROOT, OUT_FILE)} (${rows.length} wallets). Contains private keys: share privately.`);
