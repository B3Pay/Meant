# Example: refuse, then sign, behind the guard

A complete offline run of Meant's terms guard in front of an EVM signer: a request over the owner's terms is
refused with `E_GUARD_REFUSED`, and one within them is signed. Nothing is sent on chain or over the network; the
key is generated on the spot.

The program is kept here as text. To run it, save the code block below as an ES module in a scratch project
outside the plugin, with `@meantjs/profile` and `@meantjs/consent` at exactly 0.9.0 and `viem` as its
dependencies, and run it with Node 22 or later. It ends with exit code 0. Set `OWNER_SAYS_YES` to `false` to see
the owner say no: exit code 1, nothing signed.

Expected output (the terms' end date and the signature differ):

```text
Terms to confirm: Weather API (0x209693Bc6afc0C5328bA36FaF03C514EF312287C) may be sent at most 0.05 USDC, until the end of 2 December 2026 (UTC).
Refused: E_GUARD_REFUSED [ 'the request allows 25 USDC, the terms say at most 0.05 USDC' ]
Terms to confirm: Weather API (0x209693Bc6afc0C5328bA36FaF03C514EF312287C) may be sent at most 0.05 USDC, until the end of 2 December 2026 (UTC).
Signed 0.01 USDC: 0x…
```

When adapting it, keep `askOwner` a screen the agent cannot drive: the model never confirms terms.

## The program

```js
// Guard an AI agent's EVM signer with Meant: the key signs only an EIP-712 request that fits
// the terms the owner confirmed. Runs offline (nothing is sent on chain). Node 22 or later.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSchemaValidator, validateProfile } from "@meantjs/profile";
import { guardSigner, GuardError } from "@meantjs/consent/guard";
import { readTerms, termsGate, TermsError } from "@meantjs/consent/terms";

const CHAIN_ID = 84532; // Base Sepolia
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const OWNER_SAYS_YES = true; // the demo owner's answer; false shows the refusal path

// 1. Resolve the profiles of everything the signer may sign for. These packs ship in @meantjs/profile.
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
const nowNs = () => BigInt(new Date().getTime()) * 1_000_000n;

// 3. The agent proposes terms; the OWNER confirms the exact text on a screen the agent cannot drive.
const gate = termsGate();
const shown = gate.propose(
  readTerms({ token: "USDC", to: "Weather API", max_amount: "0.05", expires_by: "1 day" }, { ...wallet, now: nowNs() }),
);
console.log("Terms to confirm:", shown);
const ownerSaidYes = await askOwner(shown); // replace with your wallet's confirmation UI
if (!ownerSaidYes) {
  gate.reject();
  process.exit(1);
}
gate.confirm(shown);

// 4. Put the guard in front of the key. Hand the agent `signer`, never `account`.
const account = privateKeyToAccount(generatePrivateKey()); // demo key, generated for this run only
const signer = guardSigner(account, { gate, wallet, chainId: CHAIN_ID, forms });

// 5. An x402 payment request (EIP-3009 TransferWithAuthorization), as the 402 answer carries it.
const request = (value) => {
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
    message: {
      from: account.address,
      to: PAYEE,
      value,
      validAfter: String(now - 60),
      validBefore: String(now + 60),
      nonce: "0xf3746613c2d920b5fdabc0856f2aeb2d4f88ee6037b8cc5d04a71a4462f13480",
    },
  };
};

// 25 USDC instead of 0.01: refused, nothing is signed.
try {
  await signer.signTypedData(request("25000000"));
  console.log("UNEXPECTED: signed 25 USDC");
  process.exitCode = 1;
} catch (error) {
  if (!(error instanceof GuardError)) throw error;
  console.log("Refused:", error.code, error.reasons);
}

// A fresh task needs fresh terms: these terms covered the request above (the first one checked).
// New terms need the owner's yes again: an earlier approval never confirms them.
const gate2 = termsGate();
const shown2 = gate2.propose(
  readTerms({ token: "USDC", to: "Weather API", max_amount: "0.05", expires_by: "1 day" }, { ...wallet, now: nowNs() }),
);
console.log("Terms to confirm:", shown2);
if (!(await askOwner(shown2))) {
  gate2.reject();
  process.exit(1);
}
gate2.confirm(shown2);
const signer2 = guardSigner(account, { gate: gate2, wallet, chainId: CHAIN_ID, forms });
try {
  const signature = await signer2.signTypedData(request("10000")); // 0.01 USDC: fits
  console.log("Signed 0.01 USDC:", signature.slice(0, 18) + "…");
} catch (error) {
  if (error instanceof GuardError || error instanceof TermsError) console.log("Refused:", error.code, error.reasons ?? error.message);
  else throw error;
  process.exitCode = 1;
}

// Demo stand-in for the wallet's own confirmation screen. In a real app this is UI the model cannot call.
async function askOwner(text) {
  return OWNER_SAYS_YES;
}
```
