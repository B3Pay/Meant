// The terms guard in front of an EVM signer (D-062): a signer such as a viem account or x402's ClientEvmSigner, whose
// signTypedData signs only a request that a profile reads (eip712Consent) and whose grant fits the terms the user
// confirmed (termsGate, D-056). Every other way the signer can sign (signTransaction, signMessage, signAuthorization)
// is withheld, so nothing is signed around the guard.
//
// guardAccount (D-067) is the same guard under standing terms the owner confirmed once (policy.mjs): any number of
// requests, each within the most per request and the budget of its window, to the payees and spenders they name.
// It returns a viem LocalAccount, so a viem wallet client signs through it and its other ways to sign throw.

import { jcs } from "@meantjs/profile/evm";
import { CODES, ConsentError, fail } from "./errors.mjs";
import { eip712Consent } from "./evm.mjs";
import { VIOLATIONS, checkPolicy, memoryLedger, policyToken } from "./policy.mjs";

export class GuardError extends Error {
  /**
   * @param {string} code  one of GUARD_CODES
   * @param {string} message
   * @param {{ reasons: string[], consent?: object | null, violations?: { code: string, message: string }[] }} details
   */
  constructor(code, message, { reasons, consent = null, violations = [] }) {
    super(message);
    this.name = "GuardError";
    this.code = code;
    this.reasons = reasons;
    this.consent = consent;
    this.violations = violations;
  }
}

export const GUARD_CODES = Object.freeze({
  /** No profile given reads the request, or the profiles that read it disagree on what it grants. */
  UNKNOWN: "E_GUARD_UNKNOWN",
  /** The request's grant does not fit the confirmed terms. */
  REFUSED: "E_GUARD_REFUSED",
  /** guardAccount: a way to sign it withholds (a transaction, a plain message, an EIP-7702 authorization). */
  WITHHELD: "E_GUARD_WITHHELD",
});

const systemNow = () => BigInt(Date.now()) * 1_000_000n;

/**
 * The messages that name whose tokens they move, and the member that does: EIP-3009's authorizations, EIP-2612's Permit
 * and DAI's. Permit2's messages name nobody: the contract takes the signer as the owner.
 */
const OWNER_MEMBERS = Object.freeze({
  TransferWithAuthorization: ["from"],
  ReceiveWithAuthorization: ["from"],
  Permit: ["owner", "holder"],
});

/**
 * The rule broken when a request names another owner than the signer (D-068), or null. The token contract refuses such
 * a signature from an ordinary key, but it would still use up the terms' budget, and the grant the terms are checked
 * against does not say whose tokens move. Called once a profile has read the request, so its members are the profile's.
 */
function wrongOwner({ types, primaryType, message }, address) {
  if (!Object.hasOwn(OWNER_MEMBERS, primaryType)) return null;
  const members = OWNER_MEMBERS[primaryType].filter((name) => types[primaryType].some((m) => m.name === name && m.type === "address"));
  const other = members.find((name) => String(message[name]).toLowerCase() !== address.toLowerCase());
  if (other === undefined) return null;
  return { code: VIOLATIONS.WRONG_OWNER, message: `the request moves the tokens of ${message[other]} (its ${other}), and the key signs for ${address}` };
}

/**
 * @param {{ address: string, signTypedData: Function, readContract?: Function }} signer
 * @param {{ gate: ReturnType<typeof import("./terms.mjs").termsGate>, wallet: object, chainId: number | bigint | string, forms: object[], now?: () => bigint }} options
 */
export function guardSigner(signer, { gate, wallet, chainId, forms, now = systemNow } = {}) {
  if (typeof signer?.address !== "string" || typeof signer.signTypedData !== "function") fail(CODES.REQUEST, "signer must have an address and signTypedData, as a viem account or x402's ClientEvmSigner has");
  if (typeof gate?.read !== "function" || typeof gate.check !== "function") fail(CODES.REQUEST, "gate must be a termsGate()");
  if (typeof wallet?.tokens !== "object" || wallet.tokens === null) fail(CODES.REQUEST, "wallet must be the terms' wallet, with its tokens");
  if (!Array.isArray(forms) || forms.length === 0) fail(CODES.REQUEST, "forms must list the resolved forms of the contracts and messages the signer may sign for");
  if (typeof now !== "function") fail(CODES.REQUEST, "now must be a function returning nanoseconds since the Unix epoch as a bigint");
  const tokens = tokensOf(wallet);

  async function signTypedData(params) {
    const typedData = copyOf(params); // the request checked is the one signed
    gate.read();
    const consent = readRequest(typedData, { forms, chainId, tokens });
    // Before the gate's check, so a request that is refused here does not use up the terms.
    const owner = wrongOwner(typedData, signer.address);
    if (owner) throw new GuardError(GUARD_CODES.REFUSED, `the request does not fit the confirmed terms: ${owner.message}`, { reasons: [owner.message], consent, violations: [owner] });
    const { fits, reasons } = gate.check(consent.grant, { ...wallet, now: now() }, consent.digest);
    if (!fits) throw new GuardError(GUARD_CODES.REFUSED, `the request does not fit the confirmed terms: ${reasons.join("; ")}`, { reasons, consent });
    return signer.signTypedData(typedData);
  }

  const guarded = { address: signer.address, signTypedData };
  if (typeof signer.readContract === "function") guarded.readContract = (args) => signer.readContract(args);
  return Object.freeze(guarded);
}

/** The wallet's tokens are the ones an amount may be in: eip712Consent's `tokens`, keyed by address. */
function tokensOf(wallet) {
  const tokens = {};
  for (const [symbol, t] of Object.entries(wallet.tokens)) if (typeof t?.address === "string") tokens[t.address] = { decimals: t.decimals, symbol };
  return tokens;
}

const copyOf = (params) => {
  const { domain, types, primaryType, message } = params ?? {};
  return structuredClone({ domain, types, primaryType, message });
};

/**
 * The request read by the forms given: eip712Consent's result. None reads it, or those that read it disagree on what
 * it grants: GuardError E_GUARD_UNKNOWN. A form that does not read the request never vetoes one that does.
 */
function readRequest(typedData, { forms, chainId, tokens }) {
  // A token's own message (EIP-2612, EIP-3009) reads its decimals and symbol as `query:` refs of the verifying contract.
  const own = Object.entries(tokens).find(([address]) => address.toLowerCase() === String(typedData.domain?.verifyingContract).toLowerCase())?.[1];
  const refs = own ? { "query:decimals": own.decimals, "query:symbol": own.symbol } : {};
  const read = [];
  const refusals = [];
  forms.forEach((resolved, i) => {
    try {
      read.push({ i, consent: eip712Consent({ resolved, typedData, chainId, refs, tokens }) });
    } catch (e) {
      if (!(e instanceof ConsentError)) throw e;
      refusals.push(`forms[${i}]: ${e.code}: ${e.message}`);
    }
  });
  if (read.length === 0) {
    const message = `no profile reads this request: ${refusals.join("; ")}`;
    throw new GuardError(GUARD_CODES.UNKNOWN, message, { reasons: refusals, violations: [{ code: VIOLATIONS.UNKNOWN_REQUEST, message: `no profile reads this ${JSON.stringify(String(typedData.primaryType))} request for ${typedData.domain?.verifyingContract ?? "no contract"}` }] });
  }
  const grants = read.map(({ i, consent }) => [i, jcs(consent.grant ?? null)]);
  if (grants.some(([, g]) => g !== grants[0][1])) {
    const reasons = grants.map(([i, g]) => `forms[${i}] reads its grant as ${g}`);
    throw new GuardError(GUARD_CODES.UNKNOWN, "the profiles that read this request disagree on what it grants", { reasons, violations: [{ code: VIOLATIONS.AMBIGUOUS_REQUEST, message: "the profiles that read this request disagree on what it grants" }] });
  }
  return read[0].consent;
}

/**
 * An agent's account behind standing terms the owner confirmed (D-067): a viem LocalAccount whose signTypedData signs
 * only an EIP-712 request that one of `forms` reads, on the terms' chain, whose grant fits the terms (checkPolicy) with
 * what it signed in each budget's window, counted in `ledger`. Requests are checked and signed one at a time under the
 * ledger's lock, so two at once, through any guard that shares the ledger, cannot both spend the last of a budget. Otherwise it throws GuardError, with `violations` naming each rule
 * broken, and signs nothing. signMessage, signTransaction and signAuthorization throw E_GUARD_WITHHELD; the key's
 * other methods are not reachable.
 *
 * @param {{ address: string, signTypedData: Function, publicKey?: string, readContract?: Function }} account  a viem
 *   LocalAccount, or any signer of x402's ClientEvmSigner shape
 * @param {{ policy: object, wallet: { tokens: object, apps?: object, utcOffsetMinutes?: number }, forms: object[],
 *   ledger?: ReturnType<typeof import("./policy.mjs").memoryLedger>, now?: () => bigint }} options  confirmPolicy's
 *   result; the wallet the terms were read with (its tokens and apps; its `now` is not used); the resolved forms of
 *   the contracts and messages it may sign for; where it counts what it signed (default: in memory); the clock
 */
export function guardAccount(account, { policy, wallet, forms, ledger, now = systemNow } = {}) {
  if (typeof account?.address !== "string" || typeof account.signTypedData !== "function") fail(CODES.REQUEST, "account must have an address and signTypedData, as a viem account or x402's ClientEvmSigner has");
  if (typeof wallet?.tokens !== "object" || wallet.tokens === null) fail(CODES.REQUEST, "wallet must be the wallet the standing terms were read with, with its tokens");
  if (!Array.isArray(forms) || forms.length === 0) fail(CODES.REQUEST, "forms must list the resolved forms of the contracts and messages the account may sign for");
  if (typeof now !== "function") fail(CODES.REQUEST, "now must be a function returning nanoseconds since the Unix epoch as a bigint");
  policyToken(policy, null); // throws unless policy is confirmPolicy's result, unchanged
  const book = ledger ?? memoryLedger();
  if (typeof book.entries !== "function" || typeof book.add !== "function" || typeof book.lock !== "function") fail(CODES.REQUEST, "ledger must have entries(), add(entry) and lock(task), as memoryLedger() has");
  const tokens = tokensOf(wallet);
  const chainId = policy.chainId;
  // A digest alone does not name who signs: Permit2's messages leave the owner out, so two accounts that share a
  // ledger can sign the same digest and each signature spends. A retry is the same digest from the same account.
  const signer = account.address.toLowerCase();

  async function check(typedData) {
    const domainChain = typedData.domain?.chainId;
    if (domainChain !== undefined && domainChain !== null && String(domainChain) !== chainId) {
      const message = `the request is for chain ${String(domainChain)}, the standing terms are for chain ${chainId}`;
      throw new GuardError(GUARD_CODES.REFUSED, `the request does not fit the standing terms: ${message}`, { reasons: [message], violations: [{ code: VIOLATIONS.WRONG_CHAIN, message }] });
    }
    const consent = readRequest(typedData, { forms, chainId, tokens });
    const at = now();
    if (typeof at !== "bigint") fail(CODES.REQUEST, "now() must return nanoseconds since the Unix epoch as a bigint");
    const entries = await book.entries();
    const token = policyToken(policy, consent.grant);
    const already = entries.some((e) => e.digest === consent.digest && String(e.signer ?? "").toLowerCase() === signer);
    let spent = 0n;
    if (token?.budget && !already) {
      const since = at - BigInt(token.budget.seconds) * 1_000_000_000n;
      for (const e of entries) if (e.token.toLowerCase() === token.token.toLowerCase() && BigInt(e.at) > since) spent += BigInt(e.units);
    }
    const owner = wrongOwner(typedData, account.address);
    const violations = [...(owner ? [owner] : []), ...checkPolicy(policy, consent.grant, { now: at, spent }).violations];
    if (violations.length > 0) {
      const reasons = violations.map((v) => v.message);
      throw new GuardError(GUARD_CODES.REFUSED, `the request does not fit the standing terms: ${reasons.join("; ")}`, { reasons, consent, violations });
    }
    return { consent, at, already };
  }

  // The ledger's lock spans the budget check, the signature and the record, so two requests (through this account,
  // or another guard that shares the ledger) cannot both spend the last of a budget.
  function signTypedData(params) {
    return book.lock(async () => {
      const typedData = copyOf(params); // the request checked is the one signed
      const { consent, at, already } = await check(typedData);
      const signature = await account.signTypedData(typedData);
      // The same request signed again moves nothing more: it is counted once.
      if (!already && consent.grant) await book.add({ digest: consent.digest, signer, token: consent.grant.token, units: consent.grant.amount.units ?? "0", at: String(at), policy: policy.id });
      return signature;
    });
  }
  const withheld = (what) => async () => {
    const message = `${what} is withheld: the guard signs only EIP-712 requests that fit the standing terms`;
    throw new GuardError(GUARD_CODES.WITHHELD, message, { reasons: [message], violations: [{ code: VIOLATIONS.NOT_TYPED_DATA, message }] });
  };
  const guarded = {
    address: account.address,
    type: "local",
    source: "meant-guard",
    signTypedData,
    signMessage: withheld("signMessage"),
    signTransaction: withheld("signTransaction"),
    signAuthorization: withheld("signAuthorization"),
  };
  if (typeof account.publicKey === "string") guarded.publicKey = account.publicKey;
  if (typeof account.readContract === "function") guarded.readContract = (args) => account.readContract(args);
  return Object.freeze(guarded);
}
