// Standing terms and guardAccount (D-067): the owner confirms once what an agent's key may sign (chain, tokens, the
// most per request, a budget over a rolling window, payees, spenders, an end), and the guarded account signs any
// number of requests that fit, refusing the rest with a code for each rule broken. The requests are x402's payments as
// x402's own client hands them to its signer (bigints, checksummed addresses), and Permit2 allowances. The account is a
// stand-in that records what it was asked to sign. No chain, no network, nothing signed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSchemaValidator, validateProfile } from "@meantjs/profile";
import { GUARD_CODES, GuardError, guardAccount } from "../src/guard.mjs";
import { VIOLATIONS, checkPolicy, confirmPolicy, memoryLedger, policyText, readPolicy } from "../src/policy.mjs";
import { TERMS_CODES, TermsError } from "../src/terms.mjs";

const validateSchema = await createSchemaValidator();
const resolvedOf = async (name) => {
  const v = await validateProfile(JSON.parse(readFileSync(new URL(`../../../packs/${name}.profile.json`, import.meta.url), "utf8")), { validateSchema, resolved: true });
  assert.equal(v.ok, true, JSON.stringify(v.diagnostics));
  return v.resolved;
};
const FORMS = await Promise.all(["usdc", "usdc-domain-usdc", "usdc-base-sepolia", "erc2612", "permit2", "x402-exact-permit2", "x402-upto-permit2"].map(resolvedOf));

const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const PROXY = "0x402085c248EeA27D92E8b30b2C58ed07f9E20001";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const EURC = "0x808456652fdb597867f38412077A9182bf77359F";
const PAYEE = "0x5037546753d64F77A6fA95B6f85659B6a4A7F6FD";
const ROUTER = "0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af";
const ALICE = "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826";
const BOB = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
const SEPOLIA = 84532;
const S = 1_000_000_000n;
/** 29 October 2026, 23:00 UTC. */
const NOW = BigInt(Date.parse("2026-10-29T23:00:00Z")) * 1_000_000n;
const WALLET = { tokens: { USDC: { address: USDC, decimals: 6 }, EURC: { address: EURC, decimals: 6 } }, apps: { "Weather API": PAYEE, Uniswap: ROUTER }, now: NOW };
const FIELDS = { chain_id: SEPOLIA, tokens: { USDC: { max_per_request: "0.05", budget: "0.1", per: "1 hour" } }, pay_to: ["Weather API"], expires_by: "2026-10-31" };

const AUTH = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
];
let nonce = 0;
/** x402's EIP-3009 payment in Base Sepolia's USDC, built as exact/client/eip3009.ts builds it; a new nonce each time. */
const payment = (message = {}, domain = {}) => ({
  domain: { name: "USDC", version: "2", chainId: SEPOLIA, verifyingContract: USDC, ...domain },
  types: { TransferWithAuthorization: AUTH },
  primaryType: "TransferWithAuthorization",
  message: { from: ALICE, to: PAYEE, value: 40000n, validAfter: 0n, validBefore: 1793318600n, nonce: `0x${(++nonce).toString(16).padStart(64, "0")}`, ...message },
});
const WITNESS_TYPES = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Witness: [
    { name: "to", type: "address" },
    { name: "validAfter", type: "uint256" },
  ],
};
/** x402's payment through Permit2. */
const permit2Payment = (token = USDC, amount = 11000n) => ({
  domain: { name: "Permit2", chainId: SEPOLIA, verifyingContract: PERMIT2 },
  types: WITNESS_TYPES,
  primaryType: "PermitWitnessTransferFrom",
  message: { permitted: { token, amount }, spender: PROXY, nonce: 3844945942549819n, deadline: 1793318289n, witness: { to: PAYEE, validAfter: 0n } },
});
/** A Permit2 allowance: who may spend, how much, until when. */
const allowance = ({ spender = ROUTER, amount = 30000n, expiration = 1793318289n } = {}) => ({
  domain: { name: "Permit2", chainId: SEPOLIA, verifyingContract: PERMIT2 },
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
  message: { details: { token: USDC, amount, expiration, nonce: 0n }, spender, sigDeadline: 1793318289n },
});

function fakeAccount(address = ALICE) {
  const signed = [];
  const never = (name) => () => assert.fail(`${name} must not be reachable through the guard`);
  return {
    signed,
    address,
    publicKey: `0x04${"11".repeat(64)}`,
    signTypedData: async (params) => (signed.push(params), `0x${"5".repeat(130)}`),
    signTransaction: never("signTransaction"),
    signMessage: never("signMessage"),
    signAuthorization: never("signAuthorization"),
  };
}
function setup({ fields = FIELDS, clock = { now: NOW }, ledger } = {}) {
  const account = fakeAccount();
  const policy = confirmPolicy(readPolicy(fields, WALLET));
  const book = ledger ?? memoryLedger();
  const guarded = guardAccount(account, { policy, wallet: WALLET, forms: FORMS, ledger: book, now: () => clock.now });
  return { account, policy, guarded, ledger: book, clock };
}
const refusal = async (promise) => {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  assert.fail("expected a refusal");
};
const codes = (e) => e.violations.map((v) => v.code);

test("standing terms are read exactly and shown in words, with the window and the end", () => {
  const policy = readPolicy({ ...FIELDS, spenders: ["Uniswap"] }, WALLET);
  assert.deepEqual(policy.tokens, [{ token: USDC, symbol: "USDC", decimals: 6, max: "50000", budget: { units: "100000", seconds: "3600" } }]);
  assert.deepEqual(policy.payTo, [{ id: PAYEE, name: "Weather API" }]);
  assert.equal(policyText(policy), [
    "On Base Sepolia (chain 84532), until the end of 31 October 2026 (UTC):",
    `- Weather API (${PAYEE}) may be paid directly.`,
    `- Uniswap (${ROUTER}) may be let spend tokens.`,
    "- USDC: at most 0.05 USDC a request, and at most 0.1 USDC in any 1 hour.",
  ].join("\n"));
  const confirmed = confirmPolicy(policy);
  assert.match(confirmed.id, /^[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(confirmed.tokens[0].budget));
  assert.equal(policyText(confirmed), policyText(policy));
  const open = readPolicy({ chain_id: "8453", tokens: { USDC: { max_per_request: "1" } }, pay_to: [BOB], expires_by: "never" }, WALLET);
  assert.equal(policyText(open), `On Base (chain 8453), with no end (these terms never end):\n- ${BOB} may be paid directly.\n- Nobody may be let spend tokens.\n- USDC: at most 1 USDC a request, with no budget over time.`);
});

test("standing terms that cannot be read are refused, never guessed", () => {
  const bad = (fields, code, pattern) => assert.throws(() => readPolicy({ ...FIELDS, ...fields }, WALLET), (e) => e instanceof TermsError && e.code === code && pattern.test(e.message));
  bad({ chain_id: "base" }, TERMS_CODES.MISSING, /chain_id/);
  bad({ tokens: {} }, TERMS_CODES.MISSING, /tokens/);
  bad({ tokens: { DAI: { max_per_request: "1" } } }, TERMS_CODES.TOKEN, /^tokens\.DAI: the wallet knows no token named "DAI"/);
  bad({ tokens: { USDC: { max_per_request: "unlimited" } } }, TERMS_CODES.AMOUNT, /never allow an unlimited request/);
  bad({ tokens: { USDC: { max_per_request: "0.0000001" } } }, TERMS_CODES.AMOUNT, /^tokens\.USDC\.max_per_request: max_amount:/);
  bad({ tokens: { USDC: { max_per_request: "1", budget: "2" } } }, TERMS_CODES.MISSING, /budget and per go together/);
  bad({ tokens: { USDC: { max_per_request: "1", budget: "0.5", per: "1 day" } } }, TERMS_CODES.AMOUNT, /less than its max_per_request/);
  bad({ tokens: { USDC: { max_per_request: "1", budget: "2", per: "a while" } } }, TERMS_CODES.END, /per must be a length of time/);
  bad({ pay_to: [] }, TERMS_CODES.MISSING, /pay_to or spenders/);
  bad({ pay_to: ["Weather Service"] }, TERMS_CODES.PARTY, /^pay_to\[0\]: the wallet knows no app named "Weather Service"/);
  bad({ pay_to: ["Weather API", PAYEE] }, TERMS_CODES.PARTY, /names .* twice/);
  bad({ expires_by: "2026-10-01" }, TERMS_CODES.END, /^expires_by: expires_by 2026-10-01 is before today/);
});

test("x402 payments that fit are signed, any number of them, exactly as read", async () => {
  const { account, guarded, ledger } = setup();
  const first = payment();
  assert.equal(await guarded.signTypedData(first), `0x${"5".repeat(130)}`);
  await guarded.signTypedData(permit2Payment());
  assert.equal(account.signed.length, 2);
  assert.deepEqual(account.signed[0], structuredClone(first));
  assert.deepEqual(ledger.entries().map((e) => [e.token, e.units]), [[USDC, "40000"], [USDC, "11000"]]);
});

test("a viem LocalAccount: type local, its public key kept, every other way to sign withheld", async () => {
  const { guarded } = setup();
  assert.deepEqual(Object.keys(guarded).sort(), ["address", "publicKey", "signAuthorization", "signMessage", "signTransaction", "signTypedData", "source", "type"]);
  assert.equal(guarded.type, "local");
  assert.ok(Object.isFrozen(guarded));
  for (const method of ["signMessage", "signTransaction", "signAuthorization"]) {
    const e = await refusal(guarded[method]({ message: "hi" }));
    assert.ok(e instanceof GuardError);
    assert.equal(e.code, GUARD_CODES.WITHHELD);
    assert.deepEqual(codes(e), [VIOLATIONS.NOT_TYPED_DATA]);
  }
});

test("each rule broken has its own code and words, and nothing is signed", async () => {
  const cases = [
    [payment({}, { chainId: 8453 }), [VIOLATIONS.WRONG_CHAIN], /the request is for chain 8453, the standing terms are for chain 84532/],
    [{ ...payment(), primaryType: "Mail", types: { Mail: [{ name: "contents", type: "string" }] }, message: { contents: "hi" } }, [VIOLATIONS.UNKNOWN_REQUEST], /no profile reads this "Mail" request/],
    [payment({}, { verifyingContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7f" }), [VIOLATIONS.UNKNOWN_REQUEST], /no profile reads this "TransferWithAuthorization" request/],
    [payment({ to: BOB }), [VIOLATIONS.WRONG_PAYEE], new RegExp(`pays ${BOB}, the standing terms let Weather API \\(${PAYEE}\\) be paid`)],
    [payment({ value: 50001n }), [VIOLATIONS.OVER_REQUEST_CAP], /allows 0\.050001 USDC, the standing terms allow at most 0\.05 USDC a request/],
    [permit2Payment(EURC), [VIOLATIONS.WRONG_TOKEN], new RegExp(`moves ${EURC}, the standing terms allow USDC \\(${USDC}\\)`)],
    [allowance(), [VIOLATIONS.WRONG_SPENDER], /lets .* spend, and the standing terms let nobody spend/],
    [allowance({ amount: 2n ** 160n - 1n }), [VIOLATIONS.WRONG_SPENDER, VIOLATIONS.UNLIMITED], /the request is unlimited/],
    [payment({ to: BOB, value: 60000n }, {}), [VIOLATIONS.WRONG_PAYEE, VIOLATIONS.OVER_REQUEST_CAP], /pays .* allows 0\.06 USDC/],
  ];
  for (const [request, want, words] of cases) {
    const { account, guarded, ledger } = setup();
    const e = await refusal(guarded.signTypedData(request));
    assert.ok(e instanceof GuardError, String(e));
    assert.deepEqual(codes(e), want, e.message);
    assert.match(e.violations.map((v) => v.message).join("; "), words);
    assert.equal(account.signed.length, 0);
    assert.equal(ledger.entries().length, 0);
  }
});

test("a request that names another owner than the account is refused, and takes nothing from the budget (D-068)", async () => {
  const { account, guarded, ledger } = setup();
  const other = await refusal(guarded.signTypedData(payment({ from: BOB })));
  assert.ok(other instanceof GuardError);
  assert.equal(other.code, GUARD_CODES.REFUSED);
  assert.deepEqual(codes(other), [VIOLATIONS.WRONG_OWNER]);
  assert.match(other.message, new RegExp(`moves the tokens of ${BOB} \\(its from\\), and the key signs for ${ALICE}`));
  // Listed beside the other rules the request breaks.
  assert.deepEqual(codes(await refusal(guarded.signTypedData(payment({ from: BOB, to: BOB })))), [VIOLATIONS.WRONG_OWNER, VIOLATIONS.WRONG_PAYEE]);
  assert.equal(account.signed.length, 0);
  assert.deepEqual(await ledger.entries(), []);
  // The whole budget (0.1 USDC) is still there, and the account's own address counts in any letter case.
  await guarded.signTypedData(payment({ value: 50000n, from: ALICE.toLowerCase() }));
  await guarded.signTypedData(payment({ value: 50000n }));
  assert.equal(account.signed.length, 2);
});

test("allowances: only to a spender the terms name, limited, and ending no later than the terms", async () => {
  const fields = { ...FIELDS, spenders: ["Uniswap"] };
  const { guarded, account } = setup({ fields });
  await guarded.signTypedData(allowance());
  assert.equal(account.signed.length, 1);
  const late = await refusal(guarded.signTypedData(allowance({ expiration: 1793318289n + 86_400n * 30n })));
  assert.deepEqual(codes(late), [VIOLATIONS.OUTLIVES_POLICY]);
  assert.match(late.message, /the permission lasts until .* 2026 at .*, and the standing terms last until the end of 31 October 2026 \(UTC\)/);
  const unlimited = await refusal(guarded.signTypedData(allowance({ amount: 2n ** 160n - 1n, expiration: 1761955200n })));
  assert.deepEqual(codes(unlimited), [VIOLATIONS.UNLIMITED]);
});

test("the budget counts what was signed in its rolling window, and frees up as the window moves", async () => {
  const clock = { now: NOW };
  const { guarded, ledger } = setup({ clock });
  await guarded.signTypedData(payment()); // 0.04
  clock.now += 10n * 60n * S;
  await guarded.signTypedData(payment()); // 0.08 in the hour
  clock.now += 10n * 60n * S;
  const over = await refusal(guarded.signTypedData(payment()));
  assert.equal(over.code, GUARD_CODES.REFUSED);
  assert.deepEqual(codes(over), [VIOLATIONS.OVER_BUDGET]);
  assert.match(over.message, /allows 0\.04 USDC, and 0\.08 USDC was signed in the last 1 hour; the standing terms allow at most 0\.1 USDC in any 1 hour/);
  await guarded.signTypedData(payment({ value: 20000n })); // exactly 0.1: fits
  clock.now = NOW + 3600n * S + 1n; // the first payment left the window
  await guarded.signTypedData(payment({ value: 30000n }));
  assert.equal(ledger.entries().length, 4);
});

test("the same request signed again is counted once; two at once cannot both spend the last of a budget", async () => {
  const { guarded, ledger, account } = setup();
  const one = payment({ value: 50000n });
  await guarded.signTypedData(one);
  await guarded.signTypedData(payment({ value: 40000n })); // 0.09 of 0.1
  await guarded.signTypedData(one); // a retry: counted again, it would be 0.14
  assert.equal(ledger.entries().length, 2);
  const results = await Promise.allSettled([guarded.signTypedData(payment({ value: 10000n })), guarded.signTypedData(payment({ value: 10000n }))]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.deepEqual(codes(results[1].reason), [VIOLATIONS.OVER_BUDGET]);
  assert.equal(account.signed.length, 4);
});

test("two guards that share a ledger cannot both spend the last of a budget", async () => {
  const ledger = memoryLedger([{ digest: "0xaa", token: USDC, units: "50000", at: String(NOW), policy: "x" }]);
  const one = setup({ ledger });
  const two = guardAccount(fakeAccount(), { policy: one.policy, wallet: WALLET, forms: FORMS, ledger, now: () => NOW });
  const results = await Promise.allSettled([one.guarded.signTypedData(payment()), two.signTypedData(payment())]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.deepEqual(codes(results[1].reason), [VIOLATIONS.OVER_BUDGET]);
  assert.equal(ledger.entries().length, 2);
  assert.throws(() => guardAccount(fakeAccount(), { policy: one.policy, wallet: WALLET, forms: FORMS, ledger: { entries: () => [], add: () => {} } }), /lock\(task\)/);
});

test("a retry is the same request from the same account: another account's identical Permit2 payment still counts", async () => {
  // Permit2's message leaves the owner out, so the digest is the same for every account; each signature spends.
  const ledger = memoryLedger([{ digest: "0xaa", signer: ALICE.toLowerCase(), token: USDC, units: "80000", at: String(NOW), policy: "x" }]);
  const alice = setup({ ledger });
  const bob = guardAccount(fakeAccount(BOB), { policy: alice.policy, wallet: WALLET, forms: FORMS, ledger, now: () => NOW });
  const request = permit2Payment(USDC, 15000n);
  await alice.guarded.signTypedData(request);
  await alice.guarded.signTypedData(request); // Alice's retry: counted once
  assert.equal(ledger.entries().length, 2);
  const e = await refusal(bob.signTypedData(request));
  assert.deepEqual(codes(e), [VIOLATIONS.OVER_BUDGET]);
  assert.deepEqual(ledger.entries().map((x) => x.signer), [ALICE.toLowerCase(), ALICE.toLowerCase()]);
});

test("a ledger kept elsewhere counts too: what was signed before a restart still spends the budget", async () => {
  const kept = memoryLedger([{ digest: "0xaa", token: USDC, units: "90000", at: String(NOW - 60n * S), policy: "x" }]);
  const { guarded } = setup({ ledger: kept });
  const e = await refusal(guarded.signTypedData(payment()));
  assert.deepEqual(codes(e), [VIOLATIONS.OVER_BUDGET]);
  await guarded.signTypedData(payment({ value: 10000n }));
});

test("once the standing terms end, nothing is signed", async () => {
  const clock = { now: NOW };
  const { guarded } = setup({ clock });
  clock.now = BigInt(Date.parse("2026-11-01T00:00:00Z")) * 1_000_000n;
  const e = await refusal(guarded.signTypedData(payment()));
  assert.deepEqual(codes(e), [VIOLATIONS.POLICY_EXPIRED]);
  assert.match(e.message, /the standing terms have ended: they said until the end of 31 October 2026 \(UTC\)/);
});

test("checkPolicy: a request with no grant is not covered; standing terms changed after confirmation are refused", () => {
  const policy = confirmPolicy(readPolicy(FIELDS, WALLET));
  assert.deepEqual(checkPolicy(policy, null, { now: NOW }).violations.map((v) => v.code), [VIOLATIONS.NO_GRANT]);
  const changed = { ...structuredClone(policy), tokens: [{ ...policy.tokens[0], max: "999999999" }] };
  assert.throws(() => checkPolicy(changed, null, { now: NOW }), /not the one the owner confirmed/);
  assert.throws(() => guardAccount(fakeAccount(), { policy: readPolicy(FIELDS, WALLET), wallet: WALLET, forms: FORMS }), /must have exactly/);
});
