---
name: guard-signer
description: Adds Meant's terms guard in front of an AI agent's EVM signer so the key signs only EIP-712 requests that fit what the owner confirmed. Use when the user asks to "guard the agent's signer", "limit what the agent can sign", "make x402 payments safe", "cap what my agent can spend", "add Meant", or is wiring an agent key into viem, x402's EVM scheme, Permit2, EIP-2612 or EIP-3009 signing.
---

# Guard an agent's EVM signer with Meant

Meant puts a deterministic check between an agent and its key. The owner confirms a task's terms once; the
key then signs only an EIP-712 request that a Meant profile reads and whose grant fits those terms.

Checked against `@meantjs/profile` and `@meantjs/consent` version 0.9.0 (Node 22 or later, ES modules). Meant
is pre-1.0 and any minor may break: if the project uses another version, read that version's own type
declarations (`guard.d.mts` and `terms.d.mts` under `src/` in the project's copy of `@meantjs/consent`) and
follow them over this file.

## Rules that must hold

1. **The model never confirms terms.** `gate.confirm(shown)` runs only after the owner approved exactly the
   text `gate.propose()` returned, in UI or a prompt the agent cannot call. Never expose `confirm` as an agent
   tool, never auto-confirm outside a test, and say so when existing code does.
2. **The agent gets the guarded signer, never the raw account.** Any path that still reaches the unguarded
   key (`signTransaction`, `signMessage`, a second client built from the account) defeats the guard. Find
   and remove those paths, or report them.
3. **Never guess a token, decimals, an app address or a chain id.** They come from the project's own
   configuration or from the user. If one is missing, ask.
4. **A refusal is a result, not a bug.** Never widen terms, add a profile, or catch-and-ignore to make a
   refused request go through. Report the reasons and let the owner decide on new terms.
5. **Pin exactly.** Both packages at exactly 0.9.0, with no range (`^` or `~`) in the project's manifest.

## Steps

1. **Find the signing path.** Search for `privateKeyToAccount`, `mnemonicToAccount`, `signTypedData`,
   `ExactEvmScheme`, `@x402/`, `createWalletClient`. Note every place the key or account is handed to agent
   code, and the chain id used.
2. **Check the fit.** The guard covers EIP-712 requests read by the profiles in step 4. If the agent must
   send transactions or sign raw messages, tell the user the guard withholds those (see Limits) before
   changing anything.
3. **Add the packages.** If the project lacks them, add `@meantjs/profile` and `@meantjs/consent` as
   dependencies at exactly 0.9.0, the way the project already adds its dependencies, and tell the user.
4. **Resolve the profiles** of what the signer may sign for, once at startup:
   ```js
   import { createSchemaValidator, validateProfile } from "@meantjs/profile";

   const validateSchema = await createSchemaValidator();
   const forms = [];
   for (const name of ["usdc", "usdc-domain-usdc", "usdc-base-sepolia", "permit2", "x402-exact-permit2", "x402-upto-permit2"]) {
     const path = "@meantjs/profile/packs/" + name + ".profile.json";
     const { default: doc } = await import(path, { with: { type: "json" } });
     forms.push((await validateProfile(doc, { validateSchema, resolved: true })).resolved);
   }
   ```
   Include only the packs the task needs; [the API reference](references/api.md) lists them.
5. **Describe the wallet**: tokens by symbol with address and decimals, apps by name with address.
   ```js
   const wallet = {
     tokens: { USDC: { address: "0x…", decimals: 6 } },
     apps: { "Weather API": "0x…" },
   };
   ```
6. **Propose, confirm, guard**, once per task:
   ```js
   import { guardSigner } from "@meantjs/consent/guard";
   import { readTerms, termsGate } from "@meantjs/consent/terms";

   const gate = termsGate();
   const shown = gate.propose(
     readTerms({ token: "USDC", to: "Weather API", max_amount: "0.05", expires_by: "1 day" },
               { ...wallet, now: BigInt(new Date().getTime()) * 1_000_000n }),
   );
   // Show `shown` to the owner on the wallet's own screen. Only when they approve that exact text:
   gate.confirm(shown);            // or gate.reject()

   const signer = guardSigner(account, { gate, wallet, chainId, forms });
   // Hand `signer` to the agent, for example: new ExactEvmScheme(signer)
   ```
   Use `to` for a direct payment and `spender` for an allowance: exactly one. The agent may draft the
   terms fields; `readTerms` throws `TermsError` on anything it cannot read exactly.
7. **Handle refusals** where the agent calls the signer:
   ```js
   import { GuardError } from "@meantjs/consent/guard";
   import { TermsError } from "@meantjs/consent/terms";

   try {
     await signer.signTypedData(request);
   } catch (error) {
     if (error instanceof GuardError) return { refused: error.code, reasons: error.reasons };
     if (error instanceof TermsError) return { refused: error.code, reasons: [error.message] };
     throw error;
   }
   ```
   Return the reasons to the agent and the owner. New terms mean a new `termsGate()`.
8. **Prove it.** Add a test, or run the program in [the x402 example](examples/x402-guard.md) adapted to the
   project, that shows both outcomes: a request over the terms is refused with `E_GUARD_REFUSED`, and one
   within them is signed. Report the actual output. Do not claim the guard works from reading the code.

## Limits to tell the user

- **One request per terms.** The terms cover the first request checked; the same request may be signed again
  (a retry), a different one is `E_TERMS_ORDER`, even if it grants the same.
- **Typed data only.** The guarded signer keeps `address`, `signTypedData` and read-only `readContract`. It
  withholds `signTransaction`, `signMessage` and `signAuthorization`, so x402's gas-sponsored approval is off.
- **Unknown is refused.** A chain, contract, domain or message no given profile reads is `E_GUARD_UNKNOWN`.
  Contracts outside the shipped packs need their own profile, which this skill does not write.
- **Stability.** The EIP-712 guard path is stable within v0; EVM calls and ERC-7730 are experimental.

## More

- [The API reference](references/api.md): terms fields, error codes, shipped packs, and checking a request without a signer.
- [The x402 example](examples/x402-guard.md): a complete offline run of refuse-then-sign, as a program to save and run.
