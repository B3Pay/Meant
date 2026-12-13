# Reference: @meantjs/consent 0.10.0, the guard path

The source of truth is the package's own type declarations: `guard.d.mts`, `policy.d.mts`, `terms.d.mts`
and `evm.d.mts` under `src/` in `@meantjs/consent`. This page summarises 0.10.0.

## Standing terms fields (`readPolicy(fields, wallet)`, `@meantjs/consent/policy`)

| Field | Value |
| --- | --- |
| `chain_id` | The chain's id: `8453` for Base, `84532` for Base Sepolia. A request whose domain names another is `WRONG_CHAIN`. |
| `tokens` | Each token by its symbol in `wallet.tokens`: `{ max_per_request, budget?, per? }`. `max_per_request` is an amount, never `"unlimited"`. `budget` and `per` go together (`"1"` per `"1 day"`), and the budget is at least the most per request. |
| `pay_to` | Optional. Who may be paid directly: names in `wallet.apps`, or addresses. |
| `spenders` | Optional. Who may be let spend the tokens (an allowance): names in `wallet.apps`, or addresses. |
| `expires_by` | As `readTerms` reads it (below). |

`policyText(draft)` is the exact text the owner confirms; `confirmPolicy(draft)` freezes it with an `id`
(SHA-256 of its canonical JSON). `guardAccount(account, { policy, wallet, forms, ledger?, now? })` returns a
viem `LocalAccount`. `ledger` defaults to `memoryLedger()`, lost when the process ends; a wallet that
restarts or runs in several processes passes its own `{ entries(), add(entry), lock(task) }`.

## Violations (`GuardError.violations` under `guardAccount`)

| Code | When |
| --- | --- |
| `WRONG_CHAIN` | The request's domain names another chain. |
| `UNKNOWN_REQUEST`, `AMBIGUOUS_REQUEST` | No profile reads it, or the profiles that read it disagree (`E_GUARD_UNKNOWN`). |
| `NO_GRANT` | It grants nothing a profile describes. |
| `WRONG_TOKEN`, `WRONG_PAYEE`, `WRONG_SPENDER` | Its token, payee or spender is not one the terms name. |
| `UNLIMITED`, `OVER_REQUEST_CAP` | It allows an unlimited amount, or more than the most per request. |
| `OVER_BUDGET` | With what was signed in the window, it allows more than the budget. |
| `POLICY_EXPIRED`, `OUTLIVES_POLICY` | The terms have ended, or the permission lasts longer than they do (or never ends). |
| `NOT_TYPED_DATA` | `signMessage`, `signTransaction` or `signAuthorization` was called (`E_GUARD_WITHHELD`). |

The rest of this page covers one-task terms (`termsGate`, `guardSigner`) and what both guards share.

## Terms fields (`readTerms(fields, wallet)`)

| Field | Value |
| --- | --- |
| `token` | A symbol in `wallet.tokens`. |
| `spender` or `to` | Exactly one. A name in `wallet.apps`, or an address the user gave. `spender` may spend; `to` is paid directly. |
| `max_amount` | Tokens in human units: `"100"`, `"0.5"`, `"100 USDC"`, or `"unlimited"`. More decimals than the token has is an error, never rounded. |
| `expires_by` | `YYYY-MM-DD` (the whole day in the user's zone), a length (`"30 days"`, `"2 weeks"`, `"1 month"`, `"1 year"`), hours (`"2 hours"`), or `"never"`. |

`wallet`: `{ tokens, apps?, now, utcOffsetMinutes? }`, with `now` in nanoseconds as a bigint. `guardSigner`
takes the wallet without `now` and reads the clock itself (option `now: () => bigint` to override).

## The gate's order

`propose(terms)` returns the text to show, `confirm(shown)` takes the text the owner approved, `read()`
comes before the agent reads a request, `check(grant, wallet, requestId)` compares one request.
`guardSigner` calls `read` and `check` for you. `reject()` drops a draft. Out of order is `E_TERMS_ORDER`.

## Errors

| Thrown | Code | Meaning |
| --- | --- | --- |
| `TermsError` | `E_TERMS_MISSING` | A field is missing or empty, or both `spender` and `to` are given. |
| `TermsError` | `E_TERMS_TOKEN` | A token the wallet does not know. |
| `TermsError` | `E_TERMS_PARTY` | An app the wallet does not know, or not an address. |
| `TermsError` | `E_TERMS_AMOUNT` | An amount that cannot be read, or has too many decimals. |
| `TermsError` | `E_TERMS_END` | An end that cannot be read, or a date before today. |
| `TermsError` | `E_TERMS_ORDER` | A step out of order: terms not confirmed yet, a confirmed text that is not the proposed one, terms changed after the request was read, or a second, different request. |
| `GuardError` | `E_GUARD_UNKNOWN` | No given profile reads the request, or profiles disagree on its grant. `reasons` lists each refusal. |
| `GuardError` | `E_GUARD_REFUSED` | The grant does not fit the terms. `reasons` says why; `consent` is the request as read; under `guardAccount`, `violations` names each broken rule. |
| `GuardError` | `E_GUARD_WITHHELD` | `guardAccount` only: a way to sign it withholds (a transaction, a plain message, an EIP-7702 authorization). |

## Packs shipped in `@meantjs/profile/packs/`

`usdc`, `usdc-domain-usdc`, `usdc-base-sepolia`, `permit2`, `x402-exact-permit2`, `x402-upto-permit2`,
`erc2612`, `dai-permit`, `erc20` (experimental, calls), and `icrc1`, `icrc2` for the Internet Computer
adapter, which this skill does not use.

Import as `@meantjs/profile/packs/<name>.profile.json` with `{ type: "json" }` and resolve with
`validateProfile(doc, { validateSchema, resolved: true })`. Check the packs the project's copy holds
(its `data/packs/` folder) rather than trusting this list.

## Checking a request without a signer

To show what a request grants, or to check it where no key is involved:

```js
import { eip712Consent } from "@meantjs/consent/evm";

const tokens = { [wallet.tokens.USDC.address]: { decimals: 6, symbol: "USDC" } }; // the wallet's tokens, by address
const refs = { "query:decimals": 6, "query:symbol": "USDC" }; // the verifying contract's own token
const consent = eip712Consent({ resolved, typedData, chainId, tokens, refs });
const { read, check } = gate; // the gate's methods are plain functions
read(); // after the owner confirmed the terms; check throws E_TERMS_ORDER without it
check(consent.grant, { ...wallet, now }, consent.digest); // { fits, reasons }
```

`resolved` is one resolved form. A message names its amount's token one of two ways, and each needs its own input,
or `eip712Consent` throws `E_REF_UNRESOLVED`:

- `tokens`, keyed by address, for a token a member names, as Permit2's messages do (`details.token`).
- `refs`, for the verifying contract's own token, as EIP-2612 and EIP-3009 messages do (`query:decimals`,
  `query:symbol`): pass them only when the verifying contract is that token in `wallet.tokens`.

`guardSigner` builds both from the wallet for you. The result carries the consent text, the `grant` and the
`digest`.
