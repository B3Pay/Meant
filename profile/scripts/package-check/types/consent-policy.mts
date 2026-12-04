// @meantjs/consent/policy and guardAccount as a TypeScript consumer uses them: standing terms the owner confirms once,
// and an account that signs x402 payments within them and refuses one over the most per request, with its code.
import { createSchemaValidator, validateProfile } from "@meantjs/profile";
import usdcDoc from "@meantjs/profile/packs/usdc-domain-usdc.profile.json" with { type: "json" };
import { GUARD_CODES, GuardError, guardAccount, type GuardedAccount } from "@meantjs/consent/guard";
import { VIOLATIONS, confirmPolicy, memoryLedger, policyText, readPolicy, type ConfirmedPolicy } from "@meantjs/consent/policy";
import type { Wallet } from "@meantjs/consent/terms";
import { check } from "./check.mts";

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAYEE = "0x5037546753d64F77A6fA95B6f85659B6a4A7F6FD";
const now = BigInt(Date.parse("2026-10-29T23:00:00Z")) * 1_000_000n;
const wallet: Wallet = { tokens: { USDC: { address: USDC, decimals: 6 } }, apps: { "Weather API": PAYEE }, now };

const usdc = await validateProfile(usdcDoc, { validateSchema: await createSchemaValidator(), resolved: true });
const form = usdc.resolved;
check(usdc.ok && form !== undefined && form !== null, "the USDC profile");

const draft = readPolicy({ chain_id: 84532, tokens: { USDC: { max_per_request: "0.05", budget: "1", per: "1 day" } }, pay_to: ["Weather API"], expires_by: "2026-10-31" }, wallet);
check(policyText(draft).startsWith("On Base Sepolia (chain 84532)"), "the standing terms in words");
const policy: ConfirmedPolicy = confirmPolicy(draft);
const ledger = memoryLedger();
const signed: unknown[] = [];
const account: GuardedAccount = guardAccount(
  { address: "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826", signTypedData: async (params) => (signed.push(params), "0x00") },
  { policy, wallet, forms: [form], ledger, now: () => now },
);
let nonce = 0;
const payment = (value: bigint) => ({
  domain: { name: "USDC", version: "2", chainId: 84532, verifyingContract: USDC },
  types: {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  },
  primaryType: "TransferWithAuthorization",
  message: { from: account.address, to: PAYEE, value, validAfter: 0n, validBefore: 1793318600n, nonce: `0x${(++nonce).toString(16).padStart(64, "0")}` },
});

check((await account.signTypedData(payment(40000n))) === "0x00" && account.type === "local" && ledger.entries().length === 1, "a payment within the standing terms is signed and counted");
let refused: GuardError | null = null;
try {
  await account.signTypedData(payment(60000n));
} catch (e) {
  if (e instanceof GuardError) refused = e;
}
check(refused !== null && refused.code === GUARD_CODES.REFUSED && refused.violations[0]?.code === VIOLATIONS.OVER_REQUEST_CAP && signed.length === 1, "a payment over the most per request is refused with its code");
