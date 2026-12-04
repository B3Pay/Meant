// The agent's side: x402's own client (@x402/fetch and @x402/evm 2.33.0) paying with the guarded account in place of
// the key. When the guard refuses, x402's client never gets a signature, so nothing is paid; the agent gets the
// refusal's codes and words, to tell the owner or to stop.
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { GuardError } from "@meantjs/consent/guard";
import { fileURLToPath } from "node:url";

/**
 * The account as x402's client sees it, keeping the guard's last refusal: @x402/fetch 2.33.0 rethrows a signer's
 * error as a new Error with only its message ("Failed to create payment payload: ..."), so the codes are read here.
 */
function watched(account) {
  const seen = { refusal: null };
  const signTypedData = (params) =>
    account.signTypedData(params).catch((e) => {
      if (e instanceof GuardError) seen.refusal = e;
      throw e;
    });
  return { seen, account: Object.freeze({ ...account, signTypedData }) };
}

/**
 * Calls each path of the API, paying through x402 with `account`. Returns one result per path: paid (status, body and
 * the settlement), refused by the guard (its code and violations), or failed (anything else).
 */
export async function callPaidApi({ baseUrl, account, paths }) {
  const { seen, account: signer } = watched(account);
  const client = new x402Client().register("eip155:84532", new ExactEvmScheme(signer));
  const pay = wrapFetchWithPayment(fetch, client);
  const results = [];
  for (const path of paths) {
    seen.refusal = null;
    try {
      const res = await pay(`${baseUrl}${path}`);
      const header = res.headers.get("PAYMENT-RESPONSE") ?? res.headers.get("X-PAYMENT-RESPONSE");
      results.push({ path, outcome: res.ok ? "paid" : "failed", status: res.status, body: await res.json().catch(() => null), settlement: header ? decodePaymentResponseHeader(header) : null });
    } catch (error) {
      const refused = seen.refusal;
      if (!refused) results.push({ path, outcome: "failed", error: String(error?.message ?? error) });
      else results.push({ path, outcome: "refused", code: refused.code, violations: refused.violations });
    }
  }
  return results;
}

/** One line per result, for a person. */
export function describe(r) {
  if (r.outcome === "paid") return `PAID     ${r.path}: ${r.status}, ${r.settlement?.transaction ? `settled in ${r.settlement.transaction}` : "verified by the local facilitator, nothing settled"}`;
  if (r.outcome === "refused") return `REFUSED  ${r.path}: ${r.violations.map((v) => `${v.code} (${v.message})`).join("; ")}`;
  // A payment signed and verified can still fail to settle: the facilitator says why in its PAYMENT-RESPONSE header.
  const why = r.settlement?.errorReason ? `settlement failed: ${r.settlement.errorReason}${r.settlement.errorMessage ? ` (${r.settlement.errorMessage.split("\n")[0]})` : ""}` : null;
  return `FAILED   ${r.path}: ${r.status ?? ""} ${r.error ?? why ?? JSON.stringify(r.body)}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(".env");
  } catch {} // no .env: the environment alone
  const { privateKeyToAccount } = await import("viem/accounts");
  const { fileLedger, guardedAgent } = await import("./owner.mjs");
  const { AGENT_PRIVATE_KEY, PAY_TO, PORT = "4021" } = process.env;
  if (!AGENT_PRIVATE_KEY || !PAY_TO) throw new Error("set AGENT_PRIVATE_KEY and PAY_TO in .env (see .env.example)");
  const { account } = await guardedAgent(privateKeyToAccount(AGENT_PRIVATE_KEY), { payTo: PAY_TO, ledger: fileLedger("ledger.json"), log: console.log });
  for (const r of await callPaidApi({ baseUrl: `http://localhost:${PORT}`, account, paths: ["/weather", "/report", "/partner"] })) console.log(describe(r));
}
