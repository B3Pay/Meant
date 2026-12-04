# Audit: shipping Meant live on Base (Phase 0)

Date: 2026-12-04. Scope: B3Pay/Meant at `f3dc66a` (main) and its private working repository b3hr4d/candid-profile at
`f0dbb9c` (main). No code was changed. Labels: **FACT** (checked, with the source), **ASSUMPTION** (believed, not
checked), **OPEN QUESTION** (needs a decision or a check).

## Summary

Most of what Phase 1 asks for already exists, but in a different shape. `@meantjs/consent/guard` already wraps an
agent's EIP-712 signer (a viem account or x402's `ClientEvmSigner`) and signs only requests a profile reads and whose
grant fits terms the owner confirmed. Profiles for x402 `exact` (EIP-3009 and Permit2), x402 `upto`, Permit2,
EIP-2612 and USDC on Base and Base Sepolia ship in the published 0.9.0 packages, and a replay of Base Sepolia's own
contracts shows a bare key signing 11 of 11 bad requests and the guarded key 0 of 11.

What blocks a credible "live on Base" product is the terms model and the proof, not the signing flows:

1. **Terms cover one request.** A `termsGate` allows exactly one signature, so an agent that pays an x402 API many
   times needs a new owner confirmation for each payment. There is no rolling budget, no list of payees, and no
   standing policy the owner sets once. This is the main gap, and it is a spec change (D-056, D-062).
2. **Refusals are words, not codes.** `GuardError` has two codes (`E_GUARD_UNKNOWN`, `E_GUARD_REFUSED`) and a list of
   English reasons. There is no machine-readable "amount over cap" or "wrong payee".
3. **Nothing has run on a real network.** Every signing test and the replay run in process. There is no x402 server,
   no payment through a real facilitator, and no transaction hash on Base Sepolia or Base.
4. **The guard runs in the agent's process.** It stops a model that is tricked into signing. It does not stop code
   that can read the key. Grant reviewers will compare this with custodial policy engines (Fireblocks, Coinbase CDP),
   which enforce at a separate signer.
5. **x402 itself now has client spend controls** (a $1 default cap per payment since the August 2026 fixes) and Base's
   docs recommend a local policy hook. Meant's pitch has to say what it adds on top of these.

## 1. Repository map

**FACT.** B3Pay/Meant is two products in one repository:

| Path | What it is | Where it is edited |
|---|---|---|
| `src/`, `crates/`, `fuzz/`, `benches/`, `tests/`, root `examples/*.rs` | Rust crate `meant` (crates.io), Candid to a contract graph; `crates/meant-ts` (TypeScript generator, unpublished); `crates/meant-format` (crates.io, exact amount conversion) | here |
| `profile/` | The profile spec, packs and the five `@meantjs/*` npm packages | **b3hr4d/candid-profile**, synced here by a public-copy PR that replaces `profile/` whole (CLAUDE.md, "profile/, a synced copy") |
| `website/` | Docs site, served at b3pay.net/docs/meant/ | here |
| `plugins/meant/` | Claude plugin with the `guard-signer` skill (PR #347, #348) | here |

So the code Phase 1 adds (a viem integration, new terms) belongs in candid-profile's `packages/consent`, then reaches
this repository through a sync PR. A change made only under `profile/` here is undone by the next sync.

**npm packages (FACT, `profile/packages/*/package.json`, npm registry 2026-12-04):**

| Package | Version | Exports | Role for Base |
|---|---|---|---|
| `@meantjs/profile` | 0.9.0 | `.`, `./address`, `./browser`, `./evm`, `./schema.json`, `./packs/*` | resolves profiles; ships the USDC, Permit2, x402 packs |
| `@meantjs/consent` | 0.9.0 | `.`, `./sns`, `./evm`, `./erc7730`, `./terms`, `./guard` | `eip712Consent`, `termsGate`, `guardSigner` |
| `@meantjs/format` | 0.9.0 | `.` | exact amounts, no rounding |
| `@meantjs/tools`, `@meantjs/reconcile` | 0.9.0 | `.` | Internet Computer agent tools; not needed for Base |

Each is ESM with hand-written `.d.mts` types, Apache-2.0, exact-pinned dependencies, and published from B3Pay/Meant by
`.github/workflows/npm-release-profile.yml` with SLSA provenance behind the `npm-publish` environment. 0.9.0 was
published 2026-11-29 (`profile/docs/releasing.md`). **So the packages are already publish-ready; Phase 2's "publish-ready
config" is a 0.10.0 release through the existing flow, not a first publish.**

**Tests (FACT, run 2026-12-04 in candid-profile):** `npm run validate` passes. The four suites that cover EVM signing
(`guard`, `x402`, `terms`, `eip712` in `packages/consent/test/`) pass, 51 tests. The full `npm test` passes: 1,243 tests,
1,233 pass, 0 fail, 10 skipped. candid-profile's CI (`CI`, `Guard`, `Public copy`) was green on main on
2026-12-04; B3Pay/Meant's `Verify`, `Release candidate` and `wasm CLI` were green on 2026-12-01.

## 2. Signing flows: what is implemented and tested

**FACT** (packs in `profile/packs/`, tests in `packages/consent/test/`, run in `examples/evm-signing-check/results.md`):

| Flow | Profile (pack) | Base 8453 | Base Sepolia 84532 | Unit tests | Settled in the replay |
|---|---|---|---|---|---|
| x402 `exact` by EIP-3009 `TransferWithAuthorization` (x402's default) | `usdc`, `usdc-domain-usdc` | yes | yes | guard, x402 | yes |
| EIP-3009 `ReceiveWithAuthorization` | `usdc`, `usdc-domain-usdc` | yes | yes | x402 | no |
| x402 `exact` by Permit2 `PermitWitnessTransferFrom` (spender pinned to x402's proxy `0x402085c2…0001`) | `x402-exact-permit2` | yes | yes | guard, x402 | yes |
| x402 `upto` by Permit2 (proxy `0x4020A4f3…0002`) | `x402-upto-permit2` | yes | yes | x402 | yes |
| Permit2 `PermitSingle`, `PermitBatch`, `PermitTransferFrom` | `permit2` | yes | yes | eip712 | `PermitSingle` yes |
| EIP-2612 `Permit` on USDC | `usdc`, `usdc-domain-usdc` | yes | yes | eip712, x402 | refused (never ends) |
| EIP-2612 `Permit` on any token | `erc2612` (pack; reads decimals from the token) | any | any | eip712 | no |
| DAI's permit | `dai-permit` | Ethereum only | no | eip712 | no |

What the guard checks today (`guardSigner` in `packages/consent/src/guard.mjs`, `checkGrant` in `terms.mjs`):

| Phase 1 asks for | Today | Gap |
|---|---|---|
| chain id | `chainId` option; a request for another chain is read by no profile and refused (`E_GUARD_UNKNOWN`) | none, but the reason is the profile's error text, not "wrong chain" |
| allowed token(s) | one token per terms | one token only |
| allowed payees or patterns | one `to` (payee) or one `spender` per terms | no list, no patterns |
| per-request cap | `max_amount` | none |
| rolling budget per hour or day | none | **missing** |
| expiry | `expires_by` (date, length, hours, "never"); a grant that outlives the terms is refused | none |
| unknown `primaryType` | refused (`E_GUARD_UNKNOWN`) | none |
| typed error that says why | `GuardError.code` is `E_GUARD_UNKNOWN` or `E_GUARD_REFUSED`; `reasons` are English sentences | **no per-reason codes** |
| many payments under one approval | terms cover one request; a second is `E_TERMS_ORDER` | **missing** |
| viem integration | `guardSigner(account, …)` returns `{ address, signTypedData, readContract? }`; a viem wallet client and x402's `ExactEvmScheme` both accept it (replay, viem 2.57.4, @x402/evm 2.30.0) | not a viem `LocalAccount` (no `type: "local"`), so viem sends `signMessage` to the RPC node as `personal_sign` and `sendTransaction` as `eth_sendTransaction` instead of throwing a guard error (**FACT**, viem 2.57.4 `actions/wallet/signMessage.ts:98`, `sendTransaction.ts:313`; a public RPC holds no key, so this fails closed, but with a confusing error) |

Also present: exact units everywhere (no rounding), EIP-712 domain and type-hash checks against the deployed contract,
a `fixed` pin so an x402 Permit2 payment is read only when its spender is x402's proxy, consent text for each request,
and ERC-7730 export (experimental).

## 3. Outside facts checked today

- **FACT (npm registry, 2026-12-04):** `@x402/core`, `@x402/evm`, `@x402/fetch`, `@x402/express`, `@x402/hono` are at
  2.33.0 (2026-12-01). viem is at 2.58.10, published today; by our pinning rule we would pin a release at least two
  weeks old. The replay pins @x402/evm 2.30.0, viem 2.57.4 and @meantjs 0.8.0.
- **FACT (@x402/evm 2.33.0 type declarations, ClientEvmSigner):** the signer shape is still `{ address,
  signTypedData, readContract? }`, so `guardSigner`'s output still fits. The exact and upto proxy addresses are
  unchanged. 2.33.0 also signs new types for its `batch-settlement` and `auth-capture` schemes (`Voucher`,
  `ChannelConfig`, `ClaimBatch`, `Charge`, `Capture`, `Void`, `Refund`, proxies ending `…0003`, `…0004`, `…0005`).
  Meant has no profile for them, so the guard refuses them (fails closed).
- **FACT (@x402/core 2.33.0 `SpendControls`, CSA research note 2026-10-25):** after a review found that x402 clients
  paid whatever the server asked, x402 added client spend controls: by default only known USD stablecoins, at most
  `$1` per payment, plus `registerPolicy` and an `onBeforePaymentCreation` hook. There is no payee allowlist, no
  rolling budget and no check at the signer.
- **FACT (docs.base.org, "Call a paid service"):** Base's agent example registers `ExactEvmScheme`, `UptoEvmScheme`
  and `BatchSettlementEvmScheme`, and applies "local policy before any signature is created" in
  `onBeforePaymentCreation` (network, USDC address, per-request cap, session cap). It says the public x402.org
  facilitator is for testnets only, and that mainnet needs a production facilitator and spend caps that hold across
  processes.
- **FACT (x402 Express README):** a seller uses `paymentMiddleware` from `@x402/express`, `x402ResourceServer`,
  `HTTPFacilitatorClient({ url: "https://x402.org/facilitator" })` and `ExactEvmScheme` from `@x402/evm/exact/server`,
  network `eip155:84532`. The testnet facilitator takes no keys in that example.
- **FACT (docs.cdp.coinbase.com x402 quickstarts):** Coinbase's own quickstarts now use the CDP SDK
  (`CdpX402Client`, `createX402Server`) and need `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`; mainnet is
  `environment: "production"`, network `eip155:8453`.
- **FACT (Base and Circle docs, third-party limits unverified):** Base Sepolia USDC comes from faucet.circle.com (a
  guide says 20 USDC per 2 hours) or the CDP faucet (1 USDC a claim). An EIP-3009 payment needs no ETH from the payer:
  the facilitator submits it.
- **FACT (circle.com/grant, Circle blog):** Circle's developer grants relaunched in 2026, milestone-based in USDC, and
  prioritize Arc (Circle's chain) and Circle product integrations. Meant's `usdc-domain-usdc` pack already reads USDC
  on Arc testnet (5042002). **OPEN QUESTION:** whether a Base-only application scores well there.
- **ASSUMPTION (third-party listings only):** Base Builder Grants are retroactive, mostly found by the Base team or
  nominated, typically 1 to 5 ETH, and favor apps live on Base mainnet. No official application page was found.

## 4. Competitors to take seriously (first pass; Phase 4 does the full list)

| Who | What it enforces | Where | Note |
|---|---|---|---|
| x402 SDK `SpendControls` | $1 per payment, stablecoins only, custom policies | in the agent's x402 client | free, default-on; any code that holds the key bypasses it |
| Base docs pattern | per-request and session caps, network and asset | `onBeforePaymentCreation` hook | official guidance, a few lines of code |
| Fireblocks x402 agent | per-payment cap, hourly or daily velocity, payee allowlist, human approval | Fireblocks policy at signing, custodial | **strong**: covers all of Phase 1's terms, outside the agent's process |
| Coinbase CDP Policy Engine | `signEvmTypedData` rules on fields and verifying contract; USD limits for transactions | CDP server wallets, custodial | **strong** for CDP users; typed-data USD caps not documented |
| ampersend (Edge & Node), agentwallet-sdk, AgentPay MCP, PolicyLayer | budgets, daily caps, allowlists | wallet layer or MCP | found by search only, not checked |

**Honest flag:** per-request caps, velocity budgets and payee allowlists are already sold by Fireblocks and offered by
CDP, and x402 caps payments by default. Meant's distinct claims, all of which hold in today's code, are: it reads what
an EIP-712 request **means** (decimals, who may spend, until when, Permit2 witness binding, look-alike domains and type
hashes), not raw field values; it works on a plain local key with no custodian; it is open source; and the owner, not
the model, confirms the terms. The pitch should lead with those and treat caps and budgets as table stakes.

## 5. Gaps that block a "live on Base" demo

| # | Gap | Blocks | Size |
|---|---|---|---|
| G1 | Standing terms: several payments under one owner approval, with a per-request cap, a rolling budget per hour or day, a list of payees, more than one token, an expiry | Phase 1.2, any real agent | large; spec change (proposal + decision D-067 in candid-profile) |
| G2 | Typed refusal codes (`amount_over_cap`, `wrong_payee`, `wrong_token`, `wrong_chain`, `expired`, `budget_exceeded`, `unknown_request`) next to the English reasons | Phase 1.1 | small; additive |
| G3 | `guardAccount(account, terms)` returning a viem `LocalAccount` whose `signTransaction`, `signMessage` and `signAuthorization` throw a guard error | Phase 1.1 | small; no viem dependency needed (viem's `toAccount` only adds `type` and `source`) |
| G4 | Budget state that survives restarts and is shared across processes (Base's mainnet advice) | Phase 3 | medium; a small store interface, in-memory default, file store in the example |
| G5 | `examples/x402-base-sepolia`: an x402 server (`@x402/express`) and an agent paying it through the guard, live on Base Sepolia via the x402.org facilitator | Phase 1.3 | medium |
| G6 | An end-to-end test on Base Sepolia, skipped without `BASE_SEPOLIA_RPC_URL` and a test key | Phase 1.4 | small once G5 exists |
| G7 | A test key funded with Base Sepolia USDC | G5, G6 | Behrad: faucet (no ETH needed for EIP-3009) |
| G8 | Base mainnet facilitator: CDP API keys (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`) and at most $1 of USDC | Phase 3 | Behrad: CDP account and funds, explicit go |
| G9 | Threat model: the guard runs in the agent's process | Phase 2 README, grant credibility | write it down now; a separate signer process is a later option |
| G10 | Hosting for the demo endpoint and page | Phase 3.2 | **OPEN QUESTION** |

Not blocking, but worth noting: the replay pins @x402/evm 2.30.0 and @meantjs 0.8.0, three x402 releases and one
Meant release behind; x402's `batch-settlement` and `auth-capture` are refused (fine for a demo that uses `exact`).

## 6. Proposed phase plan

Each phase ends with a short report and waits for Behrad's OK, as asked.

**Phase 1 (about 1 week): standing terms and a live Base Sepolia payment.**
1. Proposal `docs/proposals/w0-standing-terms.md` in candid-profile (decision D-067): the terms shape (chain, tokens,
   payees, per-request cap, budget window, expiry), how a budget counts (at signing, the full amount a request can
   move, so an `upto` payment counts its maximum), the refusal codes, and that the owner sets these terms once on the
   wallet's own screen or config, never the model. Behrad picks the open choices on one card.
2. `@meantjs/consent/guard`: `guardAccount(account, terms)` returning a viem `LocalAccount`, standing terms with a
   budget store, typed codes on `GuardError`. Unit tests for every refusal reason, each proven by a planted fault.
   One-request `termsGate` stays as it is.
3. `examples/x402-base-sepolia/` in candid-profile (synced to `profile/examples/` here, like `evm-signing-check`):
   an Express server with `@x402/express` on `eip155:84532` via `https://x402.org/facilitator`, an agent with
   `@x402/fetch` and the guarded account, one paid call that succeeds and two that are refused (over the cap, wrong
   payee). `.env.example`, gitignored `.env`, README with exact commands and the faucet. The e2e test is skipped
   without `BASE_SEPOLIA_RPC_URL` and `AGENT_PRIVATE_KEY`.
4. Run it once on Base Sepolia and record the transaction hash.

**Phase 2 (about 3 days): presentable.** Root README section for the guard (pitch, the problem, 30-second quickstart,
the x402 example, what Meant prevents and what it does not); release 0.10.0 through the existing flow (release PR,
sync PR with the site's install lines, then the `npm release (profile)` workflow that Behrad approves); a demo script
that prints allowed and refused payments in under 2 minutes.

**Phase 3 (2 to 3 days, needs Behrad's go and funds):** the same example on Base mainnet through the CDP facilitator,
at most $1 total, hashes in `docs/MAINNET-PROOF.md`. Optional hosted page.

**Phase 4 (2 days, drafts only):** the two grant drafts, the launch thread and post, the competitor list.

## 7. Open questions for Behrad

1. **Where should the code live?** Recommended: library changes and the example in candid-profile, synced here (the
   rule today). Faster but against that rule: the example only, at root `examples/x402-base-sepolia/` here.
2. **Who confirms standing terms?** Recommended: the owner writes them in config or on a wallet screen, and the
   guard refuses any change the agent asks for. This keeps the rule that the model never confirms terms.
3. **Budget counting:** at signing (safe, may over-count payments that never settle) or after settlement (exact, needs
   the facilitator's answer). Recommended: at signing.
4. **Circle grant fit:** add Arc testnet to the example (the USDC profile already reads it), or keep Base only?
5. **Hosting** for the Phase 3 demo endpoint and page.

## Verification

- Read: the files named above on B3Pay/Meant `f3dc66a` and candid-profile `f0dbb9c`; npm registry metadata; the
  @x402/core and @x402/evm 2.33.0 tarballs' type declarations; the docs pages cited.
- Ran in candid-profile: `npm run validate` (pass); `node --test` on the guard, x402, terms and eip712 suites (51
  pass, 0 fail); `npm test` (1,243 tests: 1,233 pass, 0 fail, 10 skipped).
- Not checked: Base Builder Grants terms (no official page found), Circle faucet limits, the competitors marked
  "search only".
