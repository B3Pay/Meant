---
name: guard-signer
description: Adds Meant's terms guard in front of an AI agent's EVM signer so the key signs only EIP-712 requests that fit what the owner confirmed, either standing terms with a per-request cap and a budget, or terms for one task. Use when the user asks to "guard the agent's signer", "limit what the agent can sign", "make x402 payments safe", "cap what my agent can spend", "give my agent a daily budget", "add Meant", or is wiring an agent key into viem, x402's EVM scheme, Permit2, EIP-2612 or EIP-3009 signing.
---

# Guard an agent's EVM signer with Meant

Meant puts a deterministic check between an agent and its key. The owner confirms terms once; the key then
signs only an EIP-712 request that a Meant profile reads and whose grant fits those terms.

Checked against `@meantjs/profile` and `@meantjs/consent` version 0.10.0 (Node 22 or later, ES modules). Meant
is pre-1.0 and any minor may break: if the project uses another version, read that version's own type
declarations (`guard.d.mts`, `policy.d.mts` and `terms.d.mts` under `src/` in the project's copy of
`@meantjs/consent`) and follow them over this file.

## Pick the kind of terms

| The agent | Use | Terms the owner confirms |
| --- | --- | --- |
| Signs many requests over time, such as paying an x402 API all day | `guardAccount` with `@meantjs/consent/policy` (standing terms) | The chain, each token's most per request and an optional budget per window, who may be paid or may spend, and the end. |
| Signs one request for one task | `guardSigner` with `@meantjs/consent/terms` (`termsGate`) | One token, one payee or spender, the most, and the end. They cover the first request checked. |

Default to standing terms unless the task is plainly one request.

## Rules that must hold

1. **The model never confirms terms.** `confirmPolicy(draft)` or `gate.confirm(shown)` runs only after the
   owner approved exactly the text `policyText(draft)` or `gate.propose()` returned, in UI or a prompt the
   agent cannot call. Never expose confirming as an agent tool, never auto-confirm outside a test, and say so
   when existing code does.
2. **The agent gets the guarded account, never the raw one.** Any path that still reaches the unguarded key
   (`signTransaction`, `signMessage`, a second client built from the account) defeats the guard. Find and
   remove those paths, or report them.
3. **Never guess a token, decimals, an app address or a chain id.** They come from the project's own
   configuration or from the user. If one is missing, ask.
4. **A refusal is a result, not a bug.** Never widen terms, add a profile, or catch-and-ignore to make a
   refused request go through. Report the reasons and let the owner decide on new terms.
5. **Budgets need a ledger that outlives the process.** `memoryLedger()` is lost on restart, so a budget
   starts again. A wallet that restarts or runs in several processes passes its own
   `{ entries(), add(entry), lock(task) }`, where `lock` makes the budget check and the record one step.
   Say which one the project uses.
6. **Pin exactly.** Both packages at exactly 0.10.0, with no range (`^` or `~`) in the project's manifest.

## Steps

1. **Find the signing path.** Search for `privateKeyToAccount`, `mnemonicToAccount`, `signTypedData`,
   `ExactEvmScheme`, `@x402/`, `createWalletClient`. Note every place the key or account is handed to agent
   code, and the chain id used.
2. **Check the fit.** The guard covers EIP-712 requests read by the profiles in step 4. If the agent must
   send transactions or sign raw messages, tell the user the guard withholds those (see Limits) before
   changing anything.
3. **Add the packages.** If the project lacks them, add `@meantjs/profile` and `@meantjs/consent` as
   dependencies at exactly 0.10.0, the way the project already adds its dependencies, and tell the user.
4. **Resolve the profiles** of what the account may sign for, once at startup:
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
6. **Standing terms: read, show, confirm, guard**, once:
   ```js
   import { guardAccount } from "@meantjs/consent/guard";
   import { confirmPolicy, memoryLedger, policyText, readPolicy } from "@meantjs/consent/policy";

   const draft = readPolicy(
     {
       chain_id: 84532, // Base Sepolia; from the project, never guessed
       tokens: { USDC: { max_per_request: "0.05", budget: "1", per: "1 day" } },
       pay_to: ["Weather API"], // `spenders` lists who may get an allowance
       expires_by: "30 days",
     },
     { ...wallet, now: BigInt(new Date().getTime()) * 1_000_000n },
   );
   // Show policyText(draft) to the owner on the wallet's own screen. Only when they approve that exact text:
   const policy = confirmPolicy(draft);

   const guarded = guardAccount(privateKeyToAccount(key), { policy, wallet, forms, ledger: memoryLedger() });
   // Hand `guarded` to the agent, for example: new ExactEvmScheme(guarded), or createWalletClient({ account: guarded, … })
   ```
   `readPolicy` throws `TermsError` on anything it cannot read exactly, and never allows an unlimited request.
   **One-task terms instead:**
   ```js
   import { guardSigner } from "@meantjs/consent/guard";
   import { readTerms, termsGate } from "@meantjs/consent/terms";

   const gate = termsGate();
   const shown = gate.propose(
     readTerms({ token: "USDC", to: "Weather API", max_amount: "0.05", expires_by: "1 day" },
               { ...wallet, now: BigInt(new Date().getTime()) * 1_000_000n }),
   );
   // Show `shown` to the owner. Only when they approve that exact text:
   gate.confirm(shown);            // or gate.reject()
   const guarded = guardSigner(privateKeyToAccount(key), { gate, wallet, chainId, forms }); // hand `guarded` to the agent
   ```
   Use `to` for a direct payment and `spender` for an allowance: exactly one. New terms mean a new `termsGate()`.
7. **Handle refusals** where the agent calls the guarded object (`guarded` in both options, never the raw account):
   ```js
   import { GuardError } from "@meantjs/consent/guard";
   import { TermsError } from "@meantjs/consent/terms";

   try {
     await guarded.signTypedData(request);
   } catch (error) {
     if (error instanceof GuardError) return { refused: error.code, reasons: error.reasons, violations: error.violations };
     if (error instanceof TermsError) return { refused: error.code, reasons: [error.message] };
     throw error;
   }
   ```
   Return the reasons to the agent and the owner. Under standing terms, `violations` names each broken rule by
   its code (`OVER_REQUEST_CAP`, `OVER_BUDGET`, `WRONG_PAYEE` and the rest in the API reference).
8. **Prove it.** Add a test, or run the program in [the x402 example](examples/x402-guard.md) adapted to the
   project, that shows both outcomes: a request over the terms is refused with `E_GUARD_REFUSED`, and one
   within them is signed. Report the actual output. Do not claim the guard works from reading the code.

## Limits to tell the user

- **Typed data only.** The guarded account keeps `address`, `signTypedData` and read-only `readContract`.
  `guardAccount` throws `E_GUARD_WITHHELD` for `signMessage`, `signTransaction` and `signAuthorization`, so
  x402's gas-sponsored approval is off.
- **Unknown is refused.** A chain, contract, domain or message no given profile reads is `E_GUARD_UNKNOWN`.
  Contracts outside the shipped packs need their own profile, which this skill does not write.
- **One-task terms cover one request.** Under `guardSigner`, the same request may be signed again (a retry); a
  different one is `E_TERMS_ORDER`, even if it grants the same.
- **Budgets live in the ledger.** With `memoryLedger()` a restart resets them (rule 5).
- **Stability.** The EIP-712 guard path is stable within v0; EVM calls and ERC-7730 are experimental.

## More

- [The API reference](references/api.md): standing terms and terms fields, violation and error codes, shipped
  packs, and checking a request without a signer.
- [The x402 example](examples/x402-guard.md): a complete offline run of refuse-then-sign under standing terms,
  as a program to save and run.
