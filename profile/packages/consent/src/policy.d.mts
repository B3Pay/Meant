// Types for @meantjs/consent/policy: standing terms the owner of an agent's key confirms once, and the check of a
// request's grant against them (D-067). Hand-written; the source is src/policy.mjs. scripts/types.test.mjs keeps the
// declared names equal to the runtime exports.
import type { Grant } from "./index.mjs";
import type { Wallet } from "./terms.mjs";

export declare const VIOLATIONS: {
  readonly WRONG_CHAIN: "WRONG_CHAIN";
  readonly UNKNOWN_REQUEST: "UNKNOWN_REQUEST";
  readonly AMBIGUOUS_REQUEST: "AMBIGUOUS_REQUEST";
  readonly NO_GRANT: "NO_GRANT";
  readonly WRONG_OWNER: "WRONG_OWNER";
  readonly WRONG_TOKEN: "WRONG_TOKEN";
  readonly WRONG_PAYEE: "WRONG_PAYEE";
  readonly WRONG_SPENDER: "WRONG_SPENDER";
  readonly UNLIMITED: "UNLIMITED";
  readonly OVER_REQUEST_CAP: "OVER_REQUEST_CAP";
  readonly OVER_BUDGET: "OVER_BUDGET";
  readonly POLICY_EXPIRED: "POLICY_EXPIRED";
  readonly OUTLIVES_POLICY: "OUTLIVES_POLICY";
  readonly NOT_TYPED_DATA: "NOT_TYPED_DATA";
};
export type ViolationCode = (typeof VIOLATIONS)[keyof typeof VIOLATIONS];
/** One rule a request breaks: its code, and the rule in words for the agent and the owner. */
export interface Violation {
  code: ViolationCode;
  message: string;
}

/** The standing terms as the owner writes them. */
export interface PolicyFields {
  /** The chain's id: 8453 for Base, 84532 for Base Sepolia. */
  chain_id: number | string;
  /** Each token by the symbol the wallet knows: the most one request may move, and an optional budget over a rolling window ("1" per "1 day"). */
  tokens: Record<string, { max_per_request: string; budget?: string; per?: string }>;
  /** Who may be paid directly: names the wallet knows, or addresses. */
  pay_to?: string[];
  /** Who may be let spend the tokens (an allowance): names the wallet knows, or addresses. */
  spenders?: string[];
  /** As readTerms reads it: YYYY-MM-DD, a length from today, hours from now, or "never". */
  expires_by: string;
}

/** Standing terms in the wallet's own values. */
export interface Policy {
  /** The chain's id, a decimal string. */
  chainId: string;
  /** `max` and `budget.units` in base units, decimal strings; `budget.seconds` the window's length. */
  tokens: { token: string; symbol: string; decimals: number; max: string; budget: { units: string; seconds: string } | null }[];
  payTo: { id: string; name: string | null }[];
  spenders: { id: string; name: string | null }[];
  ends: { at: string; day?: string } | { never: true };
  utcOffsetMinutes: number;
  /** The fields as the owner wrote them. */
  written: Record<string, unknown>;
}
/** Standing terms the owner confirmed: `id` is the SHA-256 of their canonical JSON (RFC 8785), lowercase hex. */
export type ConfirmedPolicy = Readonly<Policy & { id: string }>;

/**
 * One request guardAccount signed: its digest, the signing account (lowercase), token, base units, when (nanoseconds
 * since the Unix epoch) and the standing terms' id. A retry is the same digest from the same account.
 */
export interface LedgerEntry {
  digest: string;
  signer?: string;
  token: string;
  units: string;
  at: string;
  policy: string;
}
/**
 * Where guardAccount counts what it signed. A wallet that restarts or runs in several processes keeps its own, whose
 * `lock` holds across processes: guardAccount checks the budget, signs and records inside one `lock`.
 */
export interface Ledger {
  entries(): LedgerEntry[] | Promise<LedgerEntry[]>;
  add(entry: LedgerEntry): void | Promise<void>;
  /** Runs `task` with no other task of this ledger running; resolves or rejects as `task` does. */
  lock<T>(task: () => Promise<T>): Promise<T>;
}

/** Reads the owner's standing terms. Throws TermsError when one cannot be read; it never guesses. */
export function readPolicy(fields: PolicyFields | Record<string, unknown>, wallet: Wallet): Policy;
/** The standing terms in words, exactly, for the owner to confirm on the wallet's own screen. */
export function policyText(policy: Policy | ConfirmedPolicy): string;
/** The standing terms once the owner has confirmed exactly `policyText(policy)`: frozen, with their `id`. */
export function confirmPolicy(policy: Policy): ConfirmedPolicy;
/** The token of the standing terms a grant moves, or null. */
export function policyToken(policy: ConfirmedPolicy, grant: Grant | null): Policy["tokens"][number] | null;
/** Whether a grant fits confirmed standing terms, and every rule it breaks. `spent`: base units of its token signed in its budget window before it. */
export function checkPolicy(policy: ConfirmedPolicy, grant: Grant | null, at: { now: bigint; spent?: bigint | string }): { fits: boolean; violations: Violation[] };
/** An in-memory ledger, lost when the process ends. */
export interface MemoryLedger extends Ledger {
  entries(): LedgerEntry[];
  add(entry: LedgerEntry): void;
  lock<T>(task: () => Promise<T>): Promise<T>;
}
export function memoryLedger(entries?: LedgerEntry[]): MemoryLedger;
