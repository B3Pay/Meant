# Changelog: @meantjs/consent

The five Meant profile library packages (`@meantjs/profile`, `/format`, `/consent`, `/tools`, `/reconcile`) release together under one version and pin each other exactly; a version appears here even when this package did not change. Release steps: `docs/releasing.md` in the repository.

## 0.11.0 — 2026-12-31

- `guardSigner` and `guardAccount` refuse a request that names another owner than the signer (D-068): an EIP-3009
  `from`, an EIP-2612 `owner` or a DAI `holder` that is not the signer's address. `GuardError` `E_GUARD_REFUSED`, with
  the new violation `WRONG_OWNER` from both guards. Before, such a request was signed when its payee and amount fit:
  no ordinary token accepts the signature, but it used up the budget.
- The generic form puts one space between two values that sit side by side in a template (`Pay {a}{b}`, or
  `{a}[{b}]` with the segment present). Their code spans touched, and touching fences are one backtick run, so a value
  with a backtick closed the first span inside itself and the rest of it was Markdown: a link in the second value
  rendered as a link. Templates with text between values render as before. The Rust crate does the same.

## 0.10.0 — 2026-12-04

- Standing terms (D-067): `@meantjs/consent/policy`, a new subpath: `readPolicy`, `policyText`, `confirmPolicy`,
  `checkPolicy`, `policyToken`, `memoryLedger` and `VIOLATIONS`. The owner confirms once the chain, the tokens with a
  most per request and an optional budget over a rolling window, who may be paid, who may spend, and the end.
- `guardAccount(account, { policy, wallet, forms, ledger, now })` in `@meantjs/consent/guard`: a viem `LocalAccount`
  that signs any number of EIP-712 requests that fit the standing terms, counting each budget in the ledger, one
  request at a time under the ledger's `lock`, so guards that share a ledger cannot overspend it. `signMessage`, `signTransaction` and `signAuthorization` throw the new `E_GUARD_WITHHELD`.
- `GuardError` gains `violations`: one `{ code, message }` per broken rule. `guardAccount` sets them on every
  refusal; `guardSigner` sets them when no profile reads a request (`UNKNOWN_REQUEST`) or the profiles disagree
  (`AMBIGUOUS_REQUEST`), and otherwise leaves them empty. Its messages and reasons are unchanged.

## 0.9.0 — 2026-11-27

- README, description and keywords lead with EVM signing: `eip712Consent`, `./terms` and `./guard` are stable within
  v0 (D-065); `evmConsent` for calls and the ERC-7730 export stay experimental. No code change.
- Names in consent messages (spec section 5.3, D-045): `generateConsent` takes `names`, the entries of each names set
  as its method lists them. A `named` position whose value exactly one entry has reads "name (value)", in both forms;
  any other value reads as before. The name is one line and sits in the value's code span in the Markdown form. In the
  fields form such a value is a `Text` field ("Savings (4 TOK)") even where it would otherwise be a `TokenAmount`,
  `TimestampSeconds` or `DurationSeconds`, which have no room for the name. Without an intent template, a named
  record that one entry holds is one field ("Savings (record { id = 4 })"), not one field per part; `buildModel` takes
  `names` for that. The Rust crate does not take names yet.

## 0.8.0 — 2026-11-02

- Depends on `@meantjs/schema` 0.6.0 instead of `@candid-core/schema` 0.5.0: the same codec under its new name
  (Meant). Nothing it decodes, encodes or writes changes. With `@meantjs/profile` 0.8.0, installing this package
  installs nothing from the `@candid-core` scope.

## 0.7.0 — 2026-11-01

- `@meantjs/consent/guard`, new (D-062): `guardSigner` puts confirmed terms in front of an EVM signer, a viem account
  or x402's `ClientEvmSigner`. Its `signTypedData` signs only a request one of the given profiles reads and whose grant
  fits the terms (`termsGate`); otherwise `GuardError` (`E_GUARD_UNKNOWN`, `E_GUARD_REFUSED`, with reasons) or the
  gate's `E_TERMS_ORDER`, and nothing is signed. Every other way to sign is withheld.
- `eip712Consent` reads integers given as bigints, as viem and x402's client pass them. Before, a bigint threw a
  `TypeError` instead of being read.
- Docs: the Rust crate in the repository (`rust/`, not in this package) now answers the whole ICRC-21 call,
  `handle_consent_request`, checked against 67 requests this package answers (D-061); the README says so.

## 0.6.0 — 2026-11-01

- x402's `upto` payment and USDC's permit read with the new and changed contract profiles of `@meantjs/profile`
  (`x402-upto-permit2`, `usdc`, `usdc-domain-usdc`; D-059). An `upto` payment's grant is its maximum, paid to the
  payee directly (`to`), so terms check the most it can cost. A USDC permit's grant lets its `spender` spend with no
  end, so terms for a payee never pass the permit that comes with an x402 payment; terms that name Permit2 and never
  end do.
- `E_DEPLOYMENT`'s message names each address once with its chains ("0x0000…8BA3 on chains 1, 14, 50, …"), not every
  chain and address pair; the code and when it is raised are unchanged.
- The ERC-7730 files of the `permit2`, `usdc` and `x402-exact-permit2` profiles list their new deployments, and
  `usdc`'s has the permit's format, so their `descriptorHash`es changed. `x402-upto-permit2`'s file holds its proxy as
  a `mustMatch` field and shows the facilitator.

## 0.5.0 — 2026-10-30

- Pins (spec §15.4, D-058): `evmConsent` and `eip712Consent` refuse a call or a signing request whose value at a
  position a profile pins (`fixed`) is another address, before any text (new code `E_FIXED`). x402's Permit2 payment
  needs it: its words hold only when the spender is x402's proxy. A pin whose value is not an address is
  `E_RESOLVED_FORM`.
- `erc7730Descriptor` writes a pinned position as a field with `visible: { mustMatch: [address] }`, which a wallet
  hides and checks; a template that names one gets no `interpolatedIntent`, and `notes` says why.
- x402 payments read with the new contract profiles of `@meantjs/profile` (`usdc`, `usdc-base-sepolia`,
  `x402-exact-permit2`), and their grants pay the payee directly (`to`), so terms for one payee pass no payment to
  another.
- The ERC-7730 file of the `permit2` profile's messages lists its two new deployments (Base and Base Sepolia), so its
  `descriptorHash` changed; a caller that passes the earlier `deployments` gets the earlier file.

## 0.4.0 — 2026-10-30

- What a request grants (spec §5.3, D-056). `evmConsent`, `eip712Consent` and `generateConsent` also return `values`,
  the decoded arguments or message, and `grant`: who may take tokens because of the request, which token, how many
  and until when, read from the effect's `grant` (`{ kind, spender | to, token, amount: { units, unlimited }, ends }`),
  or null. Addresses are EIP-55, accounts their ICRC-1 text, units a decimal string and ends exact seconds, never
  rounded. A grant that cannot be read is null with a `W_GRANT` diagnostic, and the text is the same.
  `generateConsent` takes `canisterId`, the ledger called, and reads the grant only then, so an ICRC-21 message is
  unchanged.
- `@meantjs/consent/terms`, new: terms the user confirms for one task, and the check of a request's grant against them
  (spec §5.3, "Confirmed terms"; §11 item 10). `readTerms` reads an agent's terms in the wallet's values (a token by
  its symbol, an app by its name, an amount never rounded, an end as a date, a length, hours or "never") or throws a
  `TermsError` with a message for the agent; `termsText` writes them out exactly for the wallet's own screen;
  `confirmTerms` freezes them with an id; `checkGrant` says whether a grant fits, and why not; `termsGate` keeps the
  order (confirmed before the request is read, fixed after, one request, named by the id the wallet gives it). It runs
  in browsers.

## 0.3.0 — 2026-10-29

- `@meantjs/consent/evm`: `eip712Consent`, the consent text of an EIP-712 signing request (spec §15.9, D-055),
  matched to a message of the resolved form by its type hash and refused before anything is shown when its domain,
  contract, type hash or values do not match (new codes `E_DOMAIN` and `E_TYPE_HASH`). The text ends with the
  verifying contract, the EIP-712 digest and the note that a signature is not a transaction. `evmConsent` and
  `eip712Consent` take `tokens`, the decimals and symbol of each token an amount's `token` field names; the token's
  address is shown beside its symbol.
- `@meantjs/consent/erc7730`: `erc7730Descriptor(resolved, { context: "eip712" })` writes the ERC-7730 file of the
  messages (formats keyed by `encode_type`, field groups for arrays of tokens). It returns `notes`: a timestamp's
  words and a template ERC-7730 cannot interpolate are left out with a note instead of refusing the file, for
  functions as well. Every file 0.2.0 writes is written the same.
- ICRC-21 fields: an amount at or above its threshold, and a timestamp shown as words, are `Text`, never a
  `TokenAmount` or `TimestampSeconds` of the raw number.

## 0.2.0 — 2026-10-28

- A call takes the `intent` and `effect` of the deepest tagged variant case its arguments hold, else the method's
  (spec §5.2, D-053): the title, template and provenance of the message, the model's `effect` and the effect line
  of the SNS rendering. A resolved form without case tags renders as before. The Rust version does the same.
- EVM contracts, experimental (spec §15, D-054), in two new subpaths; the main entry is unchanged and refuses an EVM
  resolved form (`E_RESOLVED_FORM`).
  - `@meantjs/consent/evm`: `decodeCalldata` (strict) and `evmConsent`, the consent text of a call in the generic or
    fields form, ending with the contract's address and chain. A call to a contract its profiles do not list is
    `E_DEPLOYMENT`; a payable function is refused until its native value has a position.
  - `@meantjs/consent/erc7730`: `erc7730Descriptor`, the ERC-7730 clear-signing file of a contract (schema 2.1.0,
    deterministic) with its ERC-8176 `descriptorHash`; `descriptorHash`; `erc8176Attestation`, the unsigned EAS
    offchain attestation a reviewer signs, with its EIP-712 digest. What a file cannot say is refused (`E_EXPORT`).
  - New codes `E_DEPLOYMENT` and `E_EXPORT`. The Rust version does not cover EVM.

## 0.1.0 — 2026-10-28

First published version.

Published under the `@meantjs` scope (D-051). Before any release, this package was `@candid-core/profile-consent`.

- ICRC-21 consent messages for any method of a resolved form, as `GenericDisplayMessage` (Markdown) and
  `FieldsDisplayMessage`, values formatted by `@meantjs/format` and escaped, nothing rounded
  (`icrc21ConsentMessage`, `handleConsentRequest`, `generateConsent`).
- The ICRC-21 Candid codec (`encodeConsentRequest`, `decodeConsentResponse`, ...), built on `@candid-core/schema` 0.5.0.
- `./sns` (Node only): SNS generic-function validator renderings and the reviewer's check of a stored rendering.
- The main entry imports no Node built-in and runs in browsers.
- The argument bytes may be a `Uint8Array` or an `ArrayBuffer` from any realm (an iframe, an extension's content script),
  or an array of integers 0 to 255. An array with any other element is refused (`E_REQUEST`; `E_DECODE` from
  `decodeArguments` and the SNS rendering), where it used to be wrapped modulo 256 and described as other bytes.
- TypeScript declarations for both entries.
