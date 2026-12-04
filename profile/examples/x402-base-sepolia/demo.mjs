// The two-minute demo: what the owner confirmed, what a bare key pays, what the guard lets through, the budget running
// out, and a tricked agent asking for more. Offline: a throwaway key, the API and a local facilitator in this process,
// no network and no funds (the live run is `npm run live`). Paced for a screen recording when the output is a
// terminal; `--fast` (or a pipe) prints it all at once.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { GuardError } from "@meantjs/consent/guard";
import { createApp } from "./src/server.mjs";
import { callPaidApi, describe } from "./src/agent.mjs";
import { BASE_SEPOLIA, guardedAgent, USDC_BASE_SEPOLIA } from "./src/owner.mjs";
import { localFacilitator } from "./src/local-facilitator.mjs";

const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const STRANGER = "0x2222222222222222222222222222222222222222";
const slow = process.stdout.isTTY && !process.argv.includes("--fast");
const pause = (ms) => (slow ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
const started = Date.now();
async function scene(title) {
  await pause(1500);
  console.log(`\n== ${title}\n`);
  await pause(700);
}
const show = async (r) => (console.log(describe(r)), pause(250));

const key = generatePrivateKey();
const payTo = privateKeyToAccount(generatePrivateKey()).address;
const server = createApp({ payTo, facilitator: localFacilitator() }).listen(0);
await new Promise((r) => server.once("listening", r));
const baseUrl = `http://localhost:${server.address().port}`;
const tally = { bare: 0, guarded: 0, refused: 0 };
try {
  console.log("Meant: an AI agent pays x402 APIs on Base Sepolia, and its key signs only what the owner allowed.");
  console.log("Offline: x402's own client and server (2.33.0), a throwaway key, a local facilitator. Nothing is settled.");

  await scene("1. The owner confirms standing terms, once");
  const { account } = await guardedAgent(privateKeyToAccount(key), { payTo, log: console.log });

  await scene("2. The agent with its bare key: it pays whatever the API asks");
  for (const r of await callPaidApi({ baseUrl, account: privateKeyToAccount(key), paths: ["/weather", "/report", "/partner"] })) {
    if (r.outcome === "paid") tally.bare++;
    await show(r);
  }
  console.log("\n/report asks 0.10 USDC, under x402's own $1 default limit, and /partner pays an address nobody named.");

  await scene("3. The same agent behind Meant's guard");
  for (const r of await callPaidApi({ baseUrl, account, paths: ["/weather", "/report", "/partner"] })) {
    tally[r.outcome === "paid" ? "guarded" : "refused"]++;
    await show(r);
  }

  await scene("4. The daily budget: 0.20 USDC, so the agent keeps calling /weather until it runs out");
  const many = await callPaidApi({ baseUrl, account, paths: Array(20).fill("/weather") });
  const paid = many.filter((r) => r.outcome === "paid").length;
  tally.guarded += paid;
  console.log(`PAID     /weather x ${paid} more (0.01 USDC each, 0.20 in all today)`);
  for (const r of many.filter((r) => r.outcome !== "paid")) {
    tally.refused++;
    await show(r);
  }

  await scene("5. A tricked agent asks the key for something else");
  const asks = [
    ["an unlimited USDC allowance for a stranger (Permit2)", () => account.signTypedData(permitSingle({ amount: 2n ** 160n - 1n, spender: STRANGER }))],
    ["a USDC payment on Base mainnet", () => account.signTypedData(payment(account.address, { chainId: 8453, verifyingContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }))],
    ['a plain message to "log in" (signMessage)', () => account.signMessage({ message: "Sign in to claim your reward" })],
  ];
  for (const [what, ask] of asks) {
    try {
      await ask();
      console.log(`SIGNED   ${what}`);
    } catch (e) {
      if (!(e instanceof GuardError)) throw e;
      tally.refused++;
      console.log(`REFUSED  ${what}: ${e.violations.map((v) => `${v.code} (${v.message})`).join("; ")}`);
    }
    await pause(250);
  }

  await scene("Summary");
  console.log(`Bare key:     paid ${tally.bare} of 3, including over the cap and to a stranger.`);
  console.log(`Behind Meant: paid ${tally.guarded} (each within the terms), refused ${tally.refused}, each before signing, with a code and a reason.`);
  console.log(`Live on Base Sepolia: npm run live (see README). Time: ${((Date.now() - started) / 1000).toFixed(1)} s.`);
} finally {
  server.close();
}

/** A Permit2 allowance on Base Sepolia, as a dapp would ask an agent to sign it. */
function permitSingle({ amount, spender }) {
  return {
    domain: { name: "Permit2", chainId: BASE_SEPOLIA, verifyingContract: PERMIT2 },
    types: {
      PermitSingle: [
        { name: "details", type: "PermitDetails" },
        { name: "spender", type: "address" },
        { name: "sigDeadline", type: "uint256" },
      ],
      PermitDetails: [
        { name: "token", type: "address" },
        { name: "amount", type: "uint160" },
        { name: "expiration", type: "uint48" },
        { name: "nonce", type: "uint48" },
      ],
    },
    primaryType: "PermitSingle",
    message: { details: { token: USDC_BASE_SEPOLIA, amount, expiration: BigInt(Math.floor(Date.now() / 1000) + 365 * 86400), nonce: 0n }, spender, sigDeadline: BigInt(Math.floor(Date.now() / 1000) + 600) },
  };
}

/** x402's EIP-3009 payment (USDC's TransferWithAuthorization), here on another chain's USDC. */
function payment(from, domain) {
  return {
    domain: { name: "USD Coin", version: "2", ...domain },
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
    message: { from, to: STRANGER, value: 10000n, validAfter: 0n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 600), nonce: `0x${"ab".repeat(32)}` },
  };
}
