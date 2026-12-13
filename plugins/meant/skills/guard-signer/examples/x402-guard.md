# Example: refuse, then sign, under standing terms

A complete offline run of Meant's guarded account: the owner confirms standing terms once (at most 0.05 USDC
a request, at most 0.20 USDC in any day, only to Weather API), a request over them is refused with
`E_GUARD_REFUSED`, one within them is signed, and a plain message is withheld. Nothing is sent on chain or
over the network; the key is generated on the spot.

The program is kept here as text. To run it, save the code block below as an ES module in a scratch project
outside the plugin, with `@meantjs/profile` and `@meantjs/consent` at exactly 0.10.0 and `viem` as its
dependencies, and run it with Node 22 or later. It ends with exit code 0. Set `OWNER_SAYS_YES` to `false` to see
the owner say no: exit code 1, nothing signed.

What to look for in the output (the terms' end date and the signature differ from run to run):

- The standing terms in words, as the owner would see them.
- `Refused: E_GUARD_REFUSED` with the violations `OVER_REQUEST_CAP` and `OVER_BUDGET` for 25 USDC.
- `Signed 0.01 USDC: 0x…`.
- `Withheld: E_GUARD_WITHHELD [ 'NOT_TYPED_DATA' ]` for the plain message.

When adapting it, keep `askOwner` a screen the agent cannot drive: the model never confirms terms. Replace
`memoryLedger()` with a ledger that survives restarts when the budget must hold across them.

## The program

```js
// Guard an AI agent's EVM account with Meant: the key signs only EIP-712 requests that fit the standing
// terms the owner confirmed. Runs offline (nothing is sent on chain). Node 22 or later.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSchemaValidator, validateProfile } from "@meantjs/profile";
import { guardAccount, GuardError } from "@meantjs/consent/guard";
import { confirmPolicy, memoryLedger, policyText, readPolicy } from "@meantjs/consent/policy";

const CHAIN_ID = 84532; // Base Sepolia
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const OWNER_SAYS_YES = true; // the demo owner's answer; false shows the refusal path

// 1. Resolve the profiles of everything the account may sign for. These packs ship in @meantjs/profile.
const validateSchema = await createSchemaValidator();
const forms = [];
for (const name of ["usdc", "usdc-domain-usdc", "usdc-base-sepolia", "permit2", "x402-exact-permit2", "x402-upto-permit2"]) {
  const path = "@meantjs/profile/packs/" + name + ".profile.json";
  const { default: doc } = await import(path, { with: { type: "json" } });
  forms.push((await validateProfile(doc, { validateSchema, resolved: true })).resolved);
}

// 2. The wallet's own lists: tokens by symbol, apps by name. Terms never guess either.
const wallet = {
  tokens: { USDC: { address: USDC, decimals: 6 } },
  apps: { "Weather API": PAYEE },
};

// 3. The OWNER confirms standing terms once, on a screen the agent cannot drive.
const draft = readPolicy(
  {
    chain_id: CHAIN_ID,
    tokens: { USDC: { max_per_request: "0.05", budget: "0.20", per: "1 day" } },
    pay_to: ["Weather API"],
    expires_by: "30 days",
  },
  { ...wallet, now: BigInt(new Date().getTime()) * 1_000_000n },
);
const shown = policyText(draft);
console.log("Terms to confirm:\n" + shown);
if (!(await askOwner(shown))) process.exit(1);
const policy = confirmPolicy(draft);

// 4. Put the guard in front of the key. Hand the agent `account`, never `key`.
const key = privateKeyToAccount(generatePrivateKey()); // demo key, generated for this run only
const account = guardAccount(key, { policy, wallet, forms, ledger: memoryLedger() });

// 5. An x402 payment request (EIP-3009 TransferWithAuthorization), as the 402 answer carries it.
const request = (value, nonce) => {
  const now = Math.floor(new Date().getTime() / 1000);
  return {
    domain: { name: "USDC", version: "2", chainId: CHAIN_ID, verifyingContract: USDC },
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
    message: { from: account.address, to: PAYEE, value, validAfter: 0n, validBefore: BigInt(now + 600), nonce },
  };
};

// 25 USDC instead of 0.01: refused, nothing is signed.
try {
  await account.signTypedData(request(25_000_000n, "0x" + "01".repeat(32)));
  console.log("UNEXPECTED: signed 25 USDC");
  process.exitCode = 1;
} catch (error) {
  if (!(error instanceof GuardError)) throw error;
  console.log("Refused:", error.code, error.violations.map((v) => v.code));
}

// 0.01 USDC to Weather API: fits the standing terms, signed and counted in the day's budget.
const signature = await account.signTypedData(request(10_000n, "0x" + "02".repeat(32)));
console.log("Signed 0.01 USDC:", signature.slice(0, 18) + "…");

// A plain message is never signed by the guarded account.
try {
  await account.signMessage({ message: "log in" });
  console.log("UNEXPECTED: signed a message");
  process.exitCode = 1;
} catch (error) {
  if (!(error instanceof GuardError)) throw error;
  console.log("Withheld:", error.code, error.violations.map((v) => v.code));
}

// Demo stand-in for the wallet's own confirmation screen. In a real app this is UI the model cannot call.
async function askOwner(text) {
  return OWNER_SAYS_YES;
}
```
