# Changelog: @meantjs/profile

The five Meant profile library packages (`@meantjs/profile`, `/format`, `/consent`, `/tools`, `/reconcile`) release together under one version and pin each other exactly; a version appears here even when this package did not change. Release steps: `docs/releasing.md` in the repository.

## 0.11.0 — 2026-12-31

- Depends on `@meantjs/cli` 0.5.1 instead of 0.5.0: its compiler counts every `opt` and `vec` against the source
  nesting limit, so a deeply nested `.did` is refused with an error instead of overflowing the stack. The resolved
  forms of this repository come out byte-identical.

## 0.10.0 — 2026-12-04

No changes in this package.

## 0.9.0 — 2026-11-27

- Package description, keywords and README lead with EVM (D-065). Spec section 15's EIP-712 messages are stable
  within v0, ABI functions stay experimental; the `--abi` help line and the `./evm` types say so. Seven EIP-712 packs
  and contract profiles drop "experimental" from their descriptions, so their `profile_id`s change; no rule, tag or
  resolved-form field changes.
- The command is `meant-profile` (D-064). `candid-profile`, its name until now, still runs it and prints a warning on
  stderr; a later release removes it. Its usage text and messages say `meant-profile`.
- The spec is named Meant Profile v0, and the guide `renderApiDoc` and `meant-profile api-doc` write says "the
  canister's Meant profile" in its first paragraph. Nothing else in the guide, the resolved form or any identity
  changes: the `format` values and id prefixes keep their names.

## 0.8.0 — 2026-11-02

- Depends on `@meantjs/cli` 0.5.0 instead of `@candid-core/cli` 0.4.0: the same Candid compiler under its new name
  (Meant). The repository's resolved forms come out byte-identical, and so do the `didToDocAttributes` responses its
  tests read. `@meantjs/profile/browser` still loads `candid_core_wasm_bg.wasm` from next to the bundle; a build that
  copies it there now finds it in `node_modules/@meantjs/cli/wasm/`. The help for `--envelope` names `meant gen`.

## 0.7.0 — 2026-11-01

- The text of a canister's `get_api_doc` query, from its profile (spec §8.2, D-060): `renderApiDoc(resolved, { refs,
  title })` and `candid-profile api-doc <service.did> [--profile …] [--packs] [--ref from=value …] [--title t]` write
  the Markdown guide that DFINITY's ICP MCP connector and other agents read before calling a canister: what needs a
  person's yes, base units, the retry rules, and each method's effect, intent, positions and outcomes. Deterministic;
  strict (`ApiDocError` for a tag or value it has no sentence for); refuses an EVM resolved form and one with errors.
  Also in `@meantjs/profile/browser`.

## 0.6.0 — 2026-11-01

- x402's usage-based payment, x402's other networks and USDC's permit (D-059, experimental). New standard contract
  profiles, shipped beside the packs: `x402-upto-permit2`, x402's `upto` payment through Permit2 (witness
  `Witness(address to,address facilitator,uint256 validAfter)`), its spender pinned to x402's `upto` proxy and its
  grant the maximum to `witness.to`; and `usdc-domain-usdc`, USDC's messages on the eleven chains where it signs under
  the domain name `USDC` (Base Sepolia among them). `usdc` and `usdc-domain-usdc` also read USDC's EIP-2612 `Permit`
  (`approve`, a grant to `spender` that never ends). `usdc` lists chains 1, 137, 8453, 42161, 43113, 43114 and 421614;
  `x402-exact-permit2` 20 networks; `permit2` 23. Their profile ids changed. `usdc-base-sepolia` is unchanged and kept
  for 0.5.0 code; `usdc-domain-usdc` reads the same messages there with the same words.

## 0.5.0 — 2026-10-30

- Pins, experimental (spec §15.4, D-058): the new tag `fixed`, with `value` one address, says that a profile describes
  a call or an EIP-712 message only with that address at an `address` position of its arguments. Elsewhere it is
  `E_TAG_TARGET` or `E_TAG_NOT_APPLICABLE`, a value with a bad checksum `E_ADDRESS_CHECKSUM`, and two profiles that pin
  one position to different addresses conflict in any layers (`E_CONFLICT`, at the lower one). A profile with a pin
  that does not hold supplies only its effects, without grants, and its pins that hold; a pin's error is never an
  `I_PACK_ANNOTATION_SKIPPED`. The resolved form carries the tag.
- New standard contract profiles, shipped beside the packs: `usdc` and `usdc-base-sepolia` (USDC's EIP-3009
  messages `TransferWithAuthorization`, `ReceiveWithAuthorization` and `CancelAuthorization` on Ethereum, Base and
  Arbitrum, and on Base Sepolia, whose USDC signs under another domain name), and `x402-exact-permit2` (x402's
  `exact` payment through Permit2, its spender pinned to x402's proxy). The `permit2` profile also lists Base and Base
  Sepolia (chains 8453 and 84532), so its profile id changed.
- A contract profile resolved against another ABI (`resolveService({ abi })`, `candid-profile resolve --abi`) reports
  `W_REBOUND` and `E_STALE` at `binds.abi`, naming the identity of its ABI (spec §15.3, D-057). They were reported at
  `binds.interface_id`, which a contract profile does not have, and `W_REBOUND` read "profile is bound to undefined".
  Canister profiles are unchanged.
- Docs: the spec now lists `named` among the tags a stale profile does not supply, as the resolver has done since D-045;
  the README and `served.mjs` no longer point at the kit, which is not public yet.

## 0.4.0 — 2026-10-30

- What a call grants (spec §5.3, D-056): an `effect` of kind `transfer` or `approve` may carry `grant`, the positions of
  who may take the tokens (`spender` or `to`), the `amount` and the `ends`. The validator checks them (new code
  `E_GRANT`); a pack whose grant does not hold where it applies keeps its effect and loses the grant
  (`I_PACK_ANNOTATION_SKIPPED`). The resolved form carries `grant` inside `effect`.
- The packs carry grants: `icrc1`, `icrc2`, `erc20` and `erc2612`, and the contract profiles `permit2` and
  `dai-permit`. Their profile ids changed with them.

## 0.3.0 — 2026-10-29

- EIP-712 typed messages, experimental (spec §15.9, D-055). A contract profile or EVM pack may carry
  `binds.eip712: { domain?, types }`, and a contract profile may have it instead of `binds.abi`. A message is a type
  the same document tags with `intent`, addressed like a function (`PermitSingle(0).details.amount`); the resolved form
  lists messages under a new `messages` map (`encode_type`, `type_hash`, `tags`, `args`) and the bound domain as
  `profiles[].eip712_domain`. Without types, the resolved form and the interface id are unchanged.
- `amount` takes `token`, a relative path to the `address` field that names its token (EVM only); `timestamp` takes
  `threshold` with `message`, and `labels` (display only). New errors `E_EIP712` and `E_TOKEN_PATH`.
- `@meantjs/profile/evm` exports `encodeType`, `eip712TypeHash` and `parseEip712Types`; `abiInterfaceId` takes the
  struct types as a second argument.
- New standard files: the `erc2612` pack (in `STANDARD_PACKS` and `loadPacks()`), and the `permit2` and `dai-permit`
  contract profiles, shipped beside the packs (`@meantjs/profile/packs/permit2.profile.json`); `loadPacks()` returns
  packs only, as before.

## 0.2.0 — 2026-10-28

- `intent` and `effect` may sit on a case of a variant in a method's arguments, such as `propose(0).Transfer`
  (spec §5.2, D-053). The resolved form carries them on the case node. New errors: `E_CASE_OVERLAP` (two tagged cases
  of one method that one call can hold both of) and `E_CASE_EFFECT` (a case effect that needs confirmation, or is
  irreversible, under a method effect that does not or is not); `E_TAG_TARGET` for a case tag at any other value
  address; `E_TEMPLATE_PATH` for a case template's placeholder through another case of a variant on its path. A
  profile that 0.1.0 accepts resolves as before.
- EVM contracts, experimental (spec §15, D-054). `kind: "contract"` profiles carry an ABI (`binds.abi`, human-readable
  fragments or JSON entries) and optional `binds.deployments`; EVM packs carry `binds.abi` and apply by selector, with
  their addresses and placeholders rewritten to the contract's parameter names. `resolveService({ abi })` and
  `candid-profile resolve --abi <file>` resolve a contract; its resolved form has `"chain": "evm"`, `abi` nodes, and
  each method's `selector`, `signature` and `state_mutability`. A new standard pack, `erc20`; `loadPacks()` and
  `STANDARD_PACKS` now list it first, and a Candid service skips it. New errors: `E_ABI`, `E_CHAIN`,
  `E_ADDRESS_CHECKSUM`; on a contract, `E_TAG_TARGET` for `idempotency`, `outcome`, `list`, `names` and `named`,
  `E_TAG_NOT_APPLICABLE` for `account` and `subaccount`, and `E_TEMPLATE` for `[ ]` segments.
- `@meantjs/profile/evm`, browser-safe and without dependencies: Keccak-256, ABI fragments (`parseAbi`,
  `parseSignature`, canonical text, selectors, `abiInterfaceId`), a strict ABI codec (`encodeParams`, `encodeCall`,
  `decodeParams`, which refuses anything but the canonical encoding), EIP-55 addresses (`toChecksumAddress`,
  `readAddress`) and EIP-712 digests (`typedDataDigest`).
- The schema: `amount` takes `threshold` and `message` (display only: a value at or above the threshold shows as the
  message and the symbol, "Unlimited USDC").

## 0.1.0 — 2026-10-28

First published version.

Published under the `@meantjs` scope (D-051). Before any release, this package was `@candid-core/profile`.

- Validates Candid Profile v0 documents against the schema and the service's Candid interface, matches packs by Candid
  subtyping (with the result-variant relaxation), merges layers by precedence and emits the resolved form
  (`resolveService`, `validateProfile`, `matchPack`).
- Takes the service as `.did` source (compiled with `@candid-core/cli` 0.4.0) or as its candid-core `ContractEnvelope`.
- Ships the profile schema and the ICRC-1 and ICRC-2 packs as data (`./schema.json`, `./packs/*`); the Node entry's
  defaults (`createSchemaValidator()`, `loadPacks()`, `candid-profile resolve --packs`) read these copies.
- Entries: `.` (Node), `./browser` (no Node built-in), `./address` (the address grammar, no dependency), and the
  `candid-profile` CLI.
- TypeScript declarations for every entry.
- Names (spec §5.3, D-045): the experimental `names` and `named` tags and their checks (six errors and
  `W_NAMED_UNPATTERNED`).
- Doc annotations (spec §9, proposal `docs/proposals/w1-doc-attributes.md`): `profileFromDocAttributes` turns the tags
  an author writes as `.did` doc comments, as candid-core's `didToDocAttributes` reads them, into an `author` canister
  profile. `DOC_ATTRIBUTES_VERSION` is the doc attributes version it reads (1). It needs a `@candid-core/cli` release
  after 0.3.0 to be fed from `.did` text.
- The shipped schema is compiled ahead of time (`data/profile-v0.validate.mjs`, ajv's standalone code), so
  `createSchemaValidator()` on it generates no code at run time: a page needs no CSP `'unsafe-eval'` (the cli's wasm
  needs `'wasm-unsafe-eval'`). Its answers equal ajv's run-time compile on every profile in the repository and tens of
  thousands of mutations of them. Another schema document is still compiled at run time, and ajv is loaded only then.
  Each validator keeps its own `errors`. The browser bundle grows from 189.5 KB to 265.6 KB minified.
- Served profiles (spec §8.1, D-048): `readServedProfile(bytes, { canisterId })` checks the bytes a canister serves
  as `icp:public candid:profile` (`E_SERVED` for anything but UTF-8 JSON of an `author` canister profile, at most
  1 MiB, bound to that canister or to none); `SERVED_SECTION`, `SERVED_METADATA` and `SERVED_MAX_BYTES` name the
  section, its metadata path and its limit. In both entries.
- An `outcome` may give `default` alone (spec §5.3, D-049): the class of every reply of a method whose result has no
  variant to select. The schema needs `classes` or `default`; on a result that reaches a variant, `default` alone
  leaves every case to the default (`W_OUTCOME_UNCLASSIFIED`, info).
