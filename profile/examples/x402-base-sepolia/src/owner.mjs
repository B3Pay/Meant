// The owner's side: the standing terms the agent's key works under, confirmed once, and the guarded account the agent
// gets in place of its key. The agent never sees the key's own signing methods, and it cannot change these terms.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createSchemaValidator, validateProfile } from "@meantjs/profile";
import { guardAccount } from "@meantjs/consent/guard";
import { confirmPolicy, memoryLedger, policyText, readPolicy } from "@meantjs/consent/policy";

/** Circle's USDC on Base Sepolia (developers.circle.com, "USDC contract addresses"; the usdc-domain-usdc pack reads it). */
export const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const BASE_SEPOLIA = 84532;

/** The wallet: the tokens and the names the owner knows. Values are looked up here, never guessed from the agent's words. */
export const walletFor = (payTo) => ({
  tokens: { USDC: { address: USDC_BASE_SEPOLIA, decimals: 6 } },
  apps: { "Weather API": payTo },
});

/** The owner's standing terms: USDC on Base Sepolia, only to the Weather API, at most 0.05 a request and 0.20 a day, for 30 days. */
export const TERMS = {
  chain_id: BASE_SEPOLIA,
  tokens: { USDC: { max_per_request: "0.05", budget: "0.20", per: "1 day" } },
  pay_to: ["Weather API"],
  expires_by: "30 days",
};

/** The profiles the guard reads requests with: USDC's own messages (x402's default, EIP-3009) and x402's Permit2 payments. */
export async function forms() {
  const validateSchema = await createSchemaValidator();
  const read = async (name) => {
    const { default: doc } = await import(`@meantjs/profile/packs/${name}.profile.json`, { with: { type: "json" } });
    const v = await validateProfile(doc, { validateSchema, resolved: true });
    if (!v.ok) throw new Error(`${name}: ${JSON.stringify(v.diagnostics)}`);
    return v.resolved;
  };
  return Promise.all(["usdc-domain-usdc", "permit2", "x402-exact-permit2"].map(read));
}

/**
 * A ledger kept in a JSON file, so a budget still counts what was signed before a restart. One process at a time: a
 * wallet with several processes keeps its ledger where two writers are safe (a database row per entry).
 */
export function fileLedger(path) {
  const load = () => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : []);
  let queue = Promise.resolve();
  return {
    entries: () => load(),
    add: (entry) => writeFileSync(path, JSON.stringify([...load(), entry], null, 2) + "\n"),
    // The guard checks the budget and records the payment inside lock(), so two guards on this ledger take turns.
    lock: (task) => {
      const run = queue.then(() => task());
      queue = run.catch(() => {});
      return run;
    },
  };
}

/**
 * The standing terms, confirmed, and the guarded account. `confirm` is where the owner reads the terms and says yes:
 * here the text is printed and confirmed by running the command; a wallet shows it on its own screen.
 */
export async function guardedAgent(account, { payTo, ledger = memoryLedger(), now, log = () => {} } = {}) {
  const wallet = walletFor(payTo);
  const draft = readPolicy(TERMS, { ...wallet, now: now ? now() : BigInt(Date.now()) * 1_000_000n });
  log(`Standing terms the owner confirmed:\n${policyText(draft)}\n`);
  const policy = confirmPolicy(draft);
  return { policy, account: guardAccount(account, { policy, wallet, forms: await forms(), ledger, ...(now ? { now } : {}) }) };
}
