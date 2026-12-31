// Standing terms (D-067): what the owner of an agent's key allows for every request until they end, not for one task
// (terms.mjs, D-056). The owner writes them once: the chain, the tokens with a most per request and an optional
// budget over a rolling window, who may be paid and who may spend, and when they end. The wallet shows them exactly
// (policyText) and the owner confirms them on the wallet's own screen or in its config, never through a tool the
// agent can call (spec section 11 item 10; confirmPolicy). guardAccount (guard.mjs) then signs a request only if its
// grant fits them (checkPolicy), counting what it signed against the budget.
//
// Pure, like terms.mjs: no clock of its own (the wallet passes `now`, nanoseconds since the Unix epoch as a bigint) and
// nothing rounded. Each amount, address and end is read by readTerms, so standing terms read a value exactly as
// one-task terms do.

import { displayAmount } from "@meantjs/format";
import { jcs } from "@meantjs/profile/evm";
import { CODES, fail } from "./errors.mjs";
import { sha256Hex } from "./sha256.mjs";
import { TERMS_CODES, TermsError, readTerms, termsText } from "./terms.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const NS_PER_S = 1_000_000_000n;
const NATURAL = /^(0|[1-9][0-9]*)$/;
const SECONDS = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,9}))?$/;
const WINDOW = /^(\d{1,4})\s*(minute|hour|day|week)s?$/i;
const WINDOW_SECONDS = { minute: 60n, hour: 3600n, day: 86_400n, week: 604_800n };
/** Chain names the text gives next to a chain id; any other chain is shown by its id alone. */
const CHAIN_NAMES = { 1: "Ethereum", 8453: "Base", 84532: "Base Sepolia", 5042002: "Arc testnet" };

/** Why guardAccount refused a request: one code per broken rule, with the rule in words. */
export const VIOLATIONS = Object.freeze({
  /** The request's EIP-712 domain names another chain than the standing terms'. */
  WRONG_CHAIN: "WRONG_CHAIN",
  /** No profile given reads the request: an unknown message or primaryType, a look-alike contract, another deployment. */
  UNKNOWN_REQUEST: "UNKNOWN_REQUEST",
  /** The profiles that read the request disagree on what it grants. */
  AMBIGUOUS_REQUEST: "AMBIGUOUS_REQUEST",
  /** The request grants nothing a profile describes, so no terms cover it. */
  NO_GRANT: "NO_GRANT",
  /** The request moves the tokens of another address than the one that signs (an EIP-3009 `from`, a permit's `owner`). */
  WRONG_OWNER: "WRONG_OWNER",
  /** The request moves a token the standing terms do not name. */
  WRONG_TOKEN: "WRONG_TOKEN",
  /** The request pays someone the standing terms do not let be paid. */
  WRONG_PAYEE: "WRONG_PAYEE",
  /** The request lets someone spend whom the standing terms do not let spend. */
  WRONG_SPENDER: "WRONG_SPENDER",
  /** The request allows an unlimited amount. */
  UNLIMITED: "UNLIMITED",
  /** The request allows more than the most per request. */
  OVER_REQUEST_CAP: "OVER_REQUEST_CAP",
  /** The request, with what was signed in the budget's window, allows more than the budget. */
  OVER_BUDGET: "OVER_BUDGET",
  /** The standing terms have ended. */
  POLICY_EXPIRED: "POLICY_EXPIRED",
  /** The request's permission lasts longer than the standing terms, or never ends. */
  OUTLIVES_POLICY: "OUTLIVES_POLICY",
  /** A way to sign that the guard withholds: a transaction, a plain message, an EIP-7702 authorization. */
  NOT_TYPED_DATA: "NOT_TYPED_DATA",
});

/** The owner's words for a window, "1 day", "24 hours", "30 minutes", "1 week": its length in seconds. */
function windowSeconds(text, where) {
  const m = typeof text === "string" ? WINDOW.exec(text.trim()) : null;
  if (!m || BigInt(m[1]) === 0n) throw new TermsError(TERMS_CODES.END, `${where} must be a length of time as a number and a unit (minutes, hours, days or weeks), such as "1 hour" or "1 day"; got ${JSON.stringify(text)}`);
  return BigInt(m[1]) * WINDOW_SECONDS[m[2].toLowerCase()];
}

/** A TermsError from readTerms, with the field it came from. */
function at(where, read) {
  try {
    return read();
  } catch (e) {
    if (e instanceof TermsError) throw new TermsError(e.code, `${where}: ${e.message}`);
    throw e;
  }
}

/**
 * The owner's standing terms, read: in the wallet's own values, every value read by readTerms. Throws TermsError when
 * one cannot be read; it never guesses a token, an app, a number of decimals or a date.
 *
 * @param {{ chain_id: number | string, tokens: Record<string, { max_per_request: string, budget?: string, per?: string }>,
 *   pay_to?: string[], spenders?: string[], expires_by: string }} fields  as the owner wrote them: the chain; each token
 *   by the symbol the wallet knows, with the most one request may move ("0.05") and, optionally, a budget over a rolling
 *   window (`budget` "1" `per` "1 day"); who may be paid directly and who may be let spend, each by the name the wallet
 *   knows or an address; and the end, as readTerms reads `expires_by`
 * @param {import("./terms.mjs").Wallet} wallet
 */
export function readPolicy(fields, wallet) {
  const o = isObject(fields) ? fields : {};
  const missing = (what) => {
    throw new TermsError(TERMS_CODES.MISSING, `missing parameter: ${what}`);
  };
  const chain = typeof o.chain_id === "number" ? String(o.chain_id) : typeof o.chain_id === "string" ? o.chain_id.trim() : "";
  if (!NATURAL.test(chain) || chain === "0") missing("chain_id, the chain's id as a whole number (8453 for Base, 84532 for Base Sepolia)");
  if (!isObject(o.tokens) || Object.keys(o.tokens).length === 0) missing('tokens, each by its symbol with its max_per_request: { USDC: { max_per_request: "0.05" } }');
  if (typeof o.expires_by !== "string" || o.expires_by.trim() === "") missing("expires_by");
  const list = (k) => {
    if (o[k] === undefined) return [];
    if (!Array.isArray(o[k]) || !o[k].every((v) => typeof v === "string" && v.trim() !== "")) throw new TermsError(TERMS_CODES.MISSING, `${k} must be a list of names or addresses`);
    return o[k].map((v) => v.trim());
  };
  const payTo = list("pay_to");
  const spenders = list("spenders");
  if (payTo.length + spenders.length === 0) missing("pay_to or spenders: who may be paid, or who may be let spend");

  const tokens = [];
  for (const [symbol, t] of Object.entries(o.tokens)) {
    const where = `tokens.${symbol}`;
    if (!isObject(t)) missing(`${where}.max_per_request`);
    // readTerms reads the token and the amount; the token's own address stands in for the party, which it reads too.
    const probe = (max_amount) => readTerms({ token: symbol, to: "0x0000000000000000000000000000000000000001", max_amount, expires_by: "never" }, wallet);
    const first = at(where, () => probe("unlimited"));
    if (!first.token.startsWith("0x")) throw new TermsError(TERMS_CODES.TOKEN, `${where}: standing terms are for an EVM chain, and ${first.symbol} is not an EVM token`);
    if (tokens.some((k) => k.token === first.token)) throw new TermsError(TERMS_CODES.TOKEN, `${where}: ${first.symbol} is named twice`);
    if (typeof t.max_per_request !== "string" || t.max_per_request.trim() === "") missing(`${where}.max_per_request`);
    if (t.max_per_request.trim().toLowerCase() === "unlimited") throw new TermsError(TERMS_CODES.AMOUNT, `${where}.max_per_request must be an amount: standing terms never allow an unlimited request`);
    const max = at(`${where}.max_per_request`, () => probe(t.max_per_request.trim())).amount.units;
    let budget = null;
    if ((t.budget === undefined) !== (t.per === undefined)) missing(`${where}: budget and per go together ("budget": "1", "per": "1 day")`);
    if (t.budget !== undefined) {
      if (typeof t.budget !== "string" || t.budget.trim().toLowerCase() === "unlimited") throw new TermsError(TERMS_CODES.AMOUNT, `${where}.budget must be an amount`);
      const units = at(`${where}.budget`, () => probe(t.budget.trim())).amount.units;
      if (BigInt(units) < BigInt(max)) throw new TermsError(TERMS_CODES.AMOUNT, `${where}.budget is less than its max_per_request, so no request of the most could be signed; ask the owner which they meant`);
      budget = { units, seconds: String(windowSeconds(t.per, `${where}.per`)) };
    }
    tokens.push({ token: first.token, symbol: first.symbol, decimals: first.decimals, max, budget });
  }

  const party = (role, text, where) => {
    const read = at(where, () => readTerms({ token: tokens[0].symbol, [role]: text, max_amount: "unlimited", expires_by: "never" }, wallet));
    return { id: read[role], name: read.name };
  };
  const unique = (parties, what) => {
    const seen = new Set();
    for (const p of parties) {
      if (seen.has(p.id)) throw new TermsError(TERMS_CODES.PARTY, `${what} names ${p.id} twice`);
      seen.add(p.id);
    }
    return parties;
  };
  const end = at("expires_by", () => readTerms({ token: tokens[0].symbol, to: "0x0000000000000000000000000000000000000001", max_amount: "unlimited", expires_by: o.expires_by.trim() }, wallet));
  return {
    chainId: chain,
    tokens,
    payTo: unique(payTo.map((p, i) => party("to", p, `pay_to[${i}]`)), "pay_to"),
    spenders: unique(spenders.map((p, i) => party("spender", p, `spenders[${i}]`)), "spenders"),
    ends: end.ends,
    utcOffsetMinutes: end.utcOffsetMinutes,
    written: JSON.parse(JSON.stringify(o)),
  };
}

/** Standing terms as readPolicy wrote them (with `id` when confirmed), checked. */
function policyOf(policy, { confirmed = false } = {}) {
  const bad = (why) => fail(CODES.REQUEST, `policy ${why}: it comes from readPolicy${confirmed ? ", then confirmPolicy" : ""}`);
  if (!isObject(policy)) bad("must be an object");
  const want = ["chainId", "tokens", "payTo", "spenders", "ends", "utcOffsetMinutes", "written", ...(confirmed ? ["id"] : [])];
  const keys = Object.keys(policy);
  if (keys.length !== want.length || !want.every((k) => Object.hasOwn(policy, k))) bad(`must have exactly ${want.join(", ")}`);
  if (typeof policy.chainId !== "string" || !NATURAL.test(policy.chainId)) bad("give its chain id as a decimal string");
  if (!Array.isArray(policy.tokens) || policy.tokens.length === 0) bad("name at least one token");
  for (const t of policy.tokens) {
    if (!isObject(t) || typeof t.token !== "string" || typeof t.symbol !== "string" || !NATURAL.test(String(t.max))) bad("give each token its address, symbol, decimals and max");
    if (t.budget !== null && (!isObject(t.budget) || !NATURAL.test(String(t.budget.units)) || !NATURAL.test(String(t.budget.seconds)))) bad("give each budget as { units, seconds }");
  }
  for (const k of ["payTo", "spenders"]) if (!Array.isArray(policy[k]) || !policy[k].every((p) => isObject(p) && typeof p.id === "string")) bad(`give ${k} as a list of { id, name }`);
  if (policy.payTo.length + policy.spenders.length === 0) bad("name someone who may be paid or may spend");
  const end = isObject(policy.ends) ? Object.keys(policy.ends).sort().join() : "";
  if (!((end === "at" || end === "at,day") && SECONDS.test(policy.ends.at)) && !(end === "never" && policy.ends.never === true)) bad("give its end as { at }, { at, day } or { never: true }");
  if (confirmed && policy.id !== policyId(policy)) bad("is not the one the owner confirmed: it changed after confirmPolicy");
  return policy;
}

const policyId = ({ id, ...rest }) => sha256Hex(jcs(rest));
const partyText = (p) => (p.name ? `${p.name} (${p.id})` : p.id);
const listText = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
const amountText = (units, t) => displayAmount(String(units), { decimals: t.decimals, symbol: t.symbol });
/** "1 day", "24 hours", "90 minutes": the window in the largest unit that divides it. */
function windowText(seconds) {
  const s = BigInt(seconds);
  for (const [unit, n] of [["week", 604_800n], ["day", 86_400n], ["hour", 3600n], ["minute", 60n]]) {
    if (s % n === 0n) return `${s / n} ${unit}${s / n === 1n ? "" : "s"}`;
  }
  return `${s} seconds`;
}
/**
 * The end in termsText's own words ("until the end of 3 January 2027 (UTC)", "until 2 November 2026 at 14:00 (UTC)",
 * "and this permission never ends"), so standing terms and one-task terms say an end the same way.
 */
function endText(p, ends = p.ends) {
  const t = p.tokens[0];
  const text = termsText({ token: t.token, symbol: t.symbol, decimals: t.decimals, to: t.token, name: null, amount: { units: null, unlimited: true }, ends, utcOffsetMinutes: p.utcOffsetMinutes, written: {} });
  return /\(unlimited\), (.*)\.$/.exec(text)[1];
}

/**
 * The standing terms in words, for the owner to confirm on the wallet's own screen: full addresses, amounts without
 * rounding, the window and the end written out. For example:
 *
 *     On Base Sepolia (chain 84532), until the end of 3 January 2027 (UTC):
 *     - Weather API (0x5037546753d64F77A6fA95B6f85659B6a4A7F6FD) may be paid directly.
 *     - Nobody may be let spend tokens.
 *     - USDC: at most 0.05 USDC a request, and at most 1 USDC in any 1 day.
 */
export function policyText(policy) {
  const p = policyOf(policy, { confirmed: policy?.id !== undefined });
  const chain = CHAIN_NAMES[p.chainId] ? `${CHAIN_NAMES[p.chainId]} (chain ${p.chainId})` : `chain ${p.chainId}`;
  const end = p.ends.never ? "with no end (these terms never end)" : endText(p);
  const lines = [`On ${chain}, ${end}:`];
  lines.push(p.payTo.length ? `- ${listText(p.payTo.map(partyText))} may be paid directly.` : "- Nobody may be paid directly.");
  lines.push(p.spenders.length ? `- ${listText(p.spenders.map(partyText))} may be let spend tokens.` : "- Nobody may be let spend tokens.");
  for (const t of p.tokens) {
    const budget = t.budget ? `, and at most ${amountText(t.budget.units, t)} in any ${windowText(t.budget.seconds)}` : ", with no budget over time";
    lines.push(`- ${t.symbol}: at most ${amountText(t.max, t)} a request${budget}.`);
  }
  return lines.join("\n");
}

/**
 * The standing terms once the owner has confirmed exactly `policyText(policy)`: frozen, with `id`, the SHA-256 of
 * their canonical JSON (RFC 8785), lowercase hex. guardAccount refuses standing terms whose id no longer matches.
 */
export function confirmPolicy(policy) {
  const { id, ...rest } = isObject(policy) ? policy : {};
  policyOf(rest);
  return deepFreeze(structuredClone({ ...rest, id: policyId(rest) }));
}

function deepFreeze(value) {
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** Exact seconds (a grant's or the terms' end) -> ns. */
function nsOf(seconds) {
  const m = SECONDS.exec(seconds);
  return BigInt(m[1]) * NS_PER_S + BigInt((m[2] ?? "").padEnd(9, "0"));
}
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

/**
 * The token of the standing terms a grant moves, or null: what guardAccount needs to count the budget.
 * @param {object} policy  confirmPolicy's result
 * @param {object | null} grant
 */
export function policyToken(policy, grant) {
  return policyOf(policy, { confirmed: true }).tokens.find((t) => same(t.token, grant?.token)) ?? null;
}

/**
 * Whether a request's grant fits confirmed standing terms, and if not, every rule it breaks: `violations`, each a code
 * of VIOLATIONS with its message in words. A grant fits when: the terms have not ended; its token is one of theirs;
 * it pays one they let be paid, or lets spend one they let spend; its amount is limited and at most the token's most
 * per request and, with `spent` (what was signed in the token's budget window), at most its budget; and it ends no
 * later than the terms (one that never ends only under terms that never end). A null grant is not covered.
 *
 * @param {object} policy  confirmPolicy's result, unchanged
 * @param {object | null} grant  the `grant` of eip712Consent or evmConsent
 * @param {{ now: bigint, spent?: bigint | string }} at  the clock (nanoseconds since the Unix epoch), and the base
 *   units of the grant's token signed within its budget window before this request (default 0)
 * @returns {{ fits: boolean, violations: { code: string, message: string }[] }}
 */
export function checkPolicy(policy, grant, { now, spent = 0n } = {}) {
  const p = policyOf(policy, { confirmed: true });
  if (typeof now !== "bigint" || now < 0n) fail(CODES.REQUEST, "checkPolicy needs now: nanoseconds since the Unix epoch, a bigint");
  const violations = [];
  const add = (code, message) => violations.push({ code, message });
  if (!p.ends.never && now > nsOf(p.ends.at)) add(VIOLATIONS.POLICY_EXPIRED, `the standing terms have ended: they said ${endText(p)}`);
  if (grant === null || grant === undefined) {
    add(VIOLATIONS.NO_GRANT, "the request has no grant a profile describes, so the standing terms do not cover it: it needs the owner's confirmation");
    return { fits: false, violations };
  }
  if (!isObject(grant) || (grant.to === undefined) === (grant.spender === undefined) || !isObject(grant.amount) || !isObject(grant.ends)) fail(CODES.REQUEST, "grant must come from eip712Consent or evmConsent");
  const token = p.tokens.find((t) => same(t.token, grant.token));
  if (!token) add(VIOLATIONS.WRONG_TOKEN, `the request moves ${grant.token}, the standing terms allow ${listText(p.tokens.map((t) => `${t.symbol} (${t.token})`))}`);
  if (grant.to !== undefined && !p.payTo.some((q) => same(q.id, grant.to))) {
    add(VIOLATIONS.WRONG_PAYEE, p.payTo.length ? `the request pays ${grant.to}, the standing terms let ${listText(p.payTo.map(partyText))} be paid` : `the request pays ${grant.to} directly, and the standing terms let nobody be paid directly`);
  }
  if (grant.spender !== undefined && !p.spenders.some((q) => same(q.id, grant.spender))) {
    add(VIOLATIONS.WRONG_SPENDER, p.spenders.length ? `the request lets ${grant.spender} spend, the standing terms let ${listText(p.spenders.map(partyText))} spend` : `the request lets ${grant.spender} spend, and the standing terms let nobody spend`);
  }
  if (grant.amount.unlimited) add(VIOLATIONS.UNLIMITED, token ? `the request is unlimited, the standing terms allow at most ${amountText(token.max, token)} a request` : "the request is unlimited");
  else if (token) {
    const units = BigInt(grant.amount.units);
    if (units > BigInt(token.max)) add(VIOLATIONS.OVER_REQUEST_CAP, `the request allows ${amountText(units, token)}, the standing terms allow at most ${amountText(token.max, token)} a request`);
    if (token.budget) {
      const before = BigInt(spent);
      if (before + units > BigInt(token.budget.units)) {
        add(VIOLATIONS.OVER_BUDGET, `the request allows ${amountText(units, token)}, and ${amountText(before, token)} was signed in the last ${windowText(token.budget.seconds)}; the standing terms allow at most ${amountText(token.budget.units, token)} in any ${windowText(token.budget.seconds)}`);
      }
    }
  }
  if (!p.ends.never) {
    if (grant.ends.never) add(VIOLATIONS.OUTLIVES_POLICY, `the permission never ends, and the standing terms last ${endText(p)}`);
    else if (grant.ends.at !== undefined && nsOf(grant.ends.at) > nsOf(p.ends.at)) add(VIOLATIONS.OUTLIVES_POLICY, `the permission lasts ${endText(p, { at: grant.ends.at })}, and the standing terms last ${endText(p)}`);
  }
  return { fits: violations.length === 0, violations };
}

/**
 * Where guardAccount keeps what it signed, to count each budget: an in-memory list, lost when the process ends, with a
 * lock that runs one task at a time, so every guard that shares this ledger checks and records one request at a time.
 * A wallet that runs in more than one process, or restarts, passes its own ledger with the same three methods, kept
 * where it lasts, whose `lock` holds across processes (a database transaction, an advisory lock).
 *
 * @param {{ digest: string, token: string, units: string, at: string, policy: string }[]} [entries]  entries kept earlier
 */
export function memoryLedger(entries = []) {
  const list = entries.map((e) => ({ ...e }));
  let queue = Promise.resolve();
  return {
    /** The entries signed, oldest first: the request's digest, its token and base units, `at` (nanoseconds since the Unix epoch, a decimal string) and the standing terms' id. */
    entries: () => list.map((e) => ({ ...e })),
    /** Records one signed request. */
    add: (entry) => void list.push({ ...entry }),
    /** Runs `task` once every task before it has finished; resolves or rejects as `task` does. */
    lock: (task) => {
      const run = queue.then(() => task());
      queue = run.catch(() => {});
      return run;
    },
  };
}
