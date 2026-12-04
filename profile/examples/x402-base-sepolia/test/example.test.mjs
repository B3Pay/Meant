// The example offline: x402's own client and server (2.33.0) in this process, a local facilitator that checks each
// payment's signature and settles nothing, a throwaway key. The bare key pays all three routes; behind the guard only
// the one that fits the owner's standing terms is signed, and the other two never reach the facilitator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createApp, PARTNER } from "../src/server.mjs";
import { callPaidApi } from "../src/agent.mjs";
import { guardedAgent, TERMS } from "../src/owner.mjs";
import { localFacilitator } from "../src/local-facilitator.mjs";

async function serve(payTo) {
  const facilitator = localFacilitator();
  const server = createApp({ payTo, facilitator }).listen(0);
  await new Promise((r) => server.once("listening", r));
  return { facilitator, server, baseUrl: `http://localhost:${server.address().port}` };
}
const PATHS = ["/weather", "/report", "/partner"];

test("the bare key pays every route it is asked to: over the cap and to a payee nobody allowed", async (t) => {
  const payTo = privateKeyToAccount(generatePrivateKey()).address;
  const { facilitator, server, baseUrl } = await serve(payTo);
  t.after(() => server.close());
  const results = await callPaidApi({ baseUrl, account: privateKeyToAccount(generatePrivateKey()), paths: PATHS });
  assert.deepEqual(results.map((r) => [r.path, r.outcome, r.status]), PATHS.map((p) => [p, "paid", 200]));
  const settled = facilitator.seen.filter((s) => s.step === "settle").map((s) => [s.req.payTo, s.req.amount]);
  assert.deepEqual(settled, [[payTo, "10000"], [payTo, "100000"], [PARTNER, "10000"]]);
});

test("behind the guard: the payment that fits is signed and verified; over the cap and the wrong payee are refused before signing", async (t) => {
  const payTo = privateKeyToAccount(generatePrivateKey()).address;
  const { facilitator, server, baseUrl } = await serve(payTo);
  t.after(() => server.close());
  const { account, policy } = await guardedAgent(privateKeyToAccount(generatePrivateKey()), { payTo });
  assert.equal(policy.tokens[0].max, "50000");
  const results = await callPaidApi({ baseUrl, account, paths: PATHS });
  assert.deepEqual(results.map((r) => r.outcome), ["paid", "refused", "refused"]);
  assert.equal(results[0].status, 200);
  assert.deepEqual(results[0].body, { city: "Istanbul", forecast: "sunny", celsius: 14 });
  assert.equal(results[0].settlement.success, true);
  assert.deepEqual(results[1].violations.map((v) => v.code), ["OVER_REQUEST_CAP"]);
  assert.equal(results[1].violations[0].message, "the request allows 0.1 USDC, the standing terms allow at most 0.05 USDC a request");
  assert.deepEqual(results[2].violations.map((v) => v.code), ["WRONG_PAYEE"]);
  // Only the payment that fits reached the facilitator, and its signature verified.
  assert.deepEqual(facilitator.seen.map((s) => [s.step, s.req.amount]), [["verify", "10000"], ["settle", "10000"]]);
});

test("the daily budget holds across calls: the 21st 0.01 payment in a day is refused", async (t) => {
  const payTo = privateKeyToAccount(generatePrivateKey()).address;
  const { server, baseUrl } = await serve(payTo);
  t.after(() => server.close());
  assert.equal(TERMS.tokens.USDC.budget, "0.20");
  const { account } = await guardedAgent(privateKeyToAccount(generatePrivateKey()), { payTo });
  const results = await callPaidApi({ baseUrl, account, paths: Array(21).fill("/weather") });
  assert.equal(results.filter((r) => r.outcome === "paid").length, 20);
  assert.deepEqual(results[20].violations.map((v) => v.code), ["OVER_BUDGET"]);
});

test("a payment that was verified but did not settle says why", async () => {
  const { describe } = await import("../src/agent.mjs");
  const line = describe({ path: "/weather", outcome: "failed", status: 402, body: {}, settlement: { success: false, errorReason: "invalid_exact_evm_transaction_failed", errorMessage: "Execution reverted with reason: gas required exceeds allowance (27916).\n\nRequest Arguments: ..." } });
  assert.equal(line, "FAILED   /weather: 402 settlement failed: invalid_exact_evm_transaction_failed (Execution reverted with reason: gas required exceeds allowance (27916).)");
});
