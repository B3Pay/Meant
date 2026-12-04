// The demo in one command. Offline by default: a fresh throwaway key, the API and a local facilitator in this process,
// no network and no funds. `npm run live` (the same as `npm start -- --live`) uses .env: your Base Sepolia test key
// and x402.org's facilitator. It settles the payment that fits on Base Sepolia, reads its receipt, and exits non-zero
// unless the payment settled and the other two were refused. It is a manual check, never part of `npm test`: the
// tests stay offline (AGENTS.md rule 4).
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createApp } from "./src/server.mjs";
import { callPaidApi, describe } from "./src/agent.mjs";
import { fileLedger, guardedAgent } from "./src/owner.mjs";
import { localFacilitator } from "./src/local-facilitator.mjs";

const live = process.argv.includes("--live");
if (live) {
  try {
    process.loadEnvFile(".env");
  } catch {}
}
const env = process.env;
const rpcUrl = env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
if (live && (!env.AGENT_PRIVATE_KEY || !env.PAY_TO)) throw new Error("--live needs AGENT_PRIVATE_KEY and PAY_TO in .env (see .env.example)");

async function rpc(method, params) {
  const res = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const { result, error } = await res.json();
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}
if (live && (await rpc("eth_chainId", [])) !== "0x14a34") throw new Error(`BASE_SEPOLIA_RPC_URL (${rpcUrl}) is not Base Sepolia (84532)`);

const key = live ? env.AGENT_PRIVATE_KEY : generatePrivateKey();
const payTo = live ? env.PAY_TO : privateKeyToAccount(generatePrivateKey()).address;
const facilitator = live ? env.FACILITATOR_URL || "https://x402.org/facilitator" : localFacilitator();

console.log(live ? "Live on Base Sepolia, through x402.org's facilitator.\n" : "Offline: a throwaway key and a local facilitator; nothing is settled.\n");
const { account } = await guardedAgent(privateKeyToAccount(key), { payTo, log: console.log, ...(live ? { ledger: fileLedger("ledger.json") } : {}) });
const server = createApp({ payTo, facilitator }).listen(0);
await new Promise((r) => server.once("listening", r));
const baseUrl = `http://localhost:${server.address().port}`;
let results;
try {
  if (!live) {
    console.log("The agent with its bare key:");
    for (const r of await callPaidApi({ baseUrl, account: privateKeyToAccount(key), paths: ["/weather", "/report", "/partner"] })) console.log(describe(r));
    console.log("\nThe same agent behind Meant's guard:");
  }
  results = await callPaidApi({ baseUrl, account, paths: ["/weather", "/report", "/partner"] });
  for (const r of results) console.log(describe(r));
} finally {
  server.close();
}

if (live) {
  const outcomes = results.map((r) => r.outcome).join(", ");
  if (outcomes !== "paid, refused, refused") throw new Error(`expected paid, refused, refused; got ${outcomes}`);
  const tx = results[0].settlement?.transaction ?? "";
  if (!/^0x[0-9a-f]{64}$/i.test(tx)) throw new Error(`the facilitator returned no transaction hash: ${JSON.stringify(results[0].settlement)}`);
  let receipt = null;
  for (let i = 0; i < 30 && !receipt; i++) {
    receipt = await rpc("eth_getTransactionReceipt", [tx]);
    if (!receipt) await new Promise((r) => setTimeout(r, 2000));
  }
  if (receipt?.status !== "0x1") throw new Error(`the settlement ${tx} did not succeed (receipt: ${receipt ? receipt.status : "none after 60 s"})`);
  console.log(`\nSettled on Base Sepolia in block ${BigInt(receipt.blockNumber)}: https://sepolia.basescan.org/tx/${tx}`);
}
