// Types for @meantjs/consent/guard: the terms guard in front of an EVM signer (D-062), and the guarded account under
// standing terms (D-067). Hand-written; the source is src/guard.mjs. scripts/types.test.mjs keeps the declared names
// equal to the runtime exports.
import type { ResolvedForm } from "./index.mjs";
import type { eip712Consent } from "./evm.mjs";
import type { TermsGate, Wallet } from "./terms.mjs";
import type { ConfirmedPolicy, Ledger, Violation } from "./policy.mjs";

/** An EIP-712 signer: a viem LocalAccount, or x402's ClientEvmSigner (`@x402/evm`), has this shape. */
export interface EvmSigner {
  readonly address: `0x${string}`;
  signTypedData(params: { domain: Record<string, unknown>; types: Record<string, unknown>; primaryType: string; message: Record<string, unknown> }): Promise<`0x${string}`>;
  readContract?(args: { address: `0x${string}`; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
}

export interface GuardOptions {
  /** The task's termsGate, with terms the user confirmed on the wallet's own screen. */
  gate: TermsGate;
  /** The terms' wallet. Its `now` is not used: the guard reads the clock (`now`) when a request comes. */
  wallet: Omit<Wallet, "now">;
  /** The chain the signer signs for: a request whose domain names another is refused. */
  chainId: number | bigint | string;
  /** The resolved forms of the contracts and messages the signer may sign for, such as the x402 and USDC profiles. */
  forms: ResolvedForm[];
  /** Nanoseconds since the Unix epoch. Default: the system clock. */
  now?: () => bigint;
}

/**
 * A request the guard did not sign. `reasons` are in words, for the agent; `consent` is the request read, when one was;
 * `violations` name each rule broken by its code (guardAccount; from either guard, an unknown request and WRONG_OWNER).
 */
export declare class GuardError extends Error {
  constructor(code: string, message: string, details: { reasons: string[]; consent?: ReturnType<typeof eip712Consent> | null; violations?: Violation[] });
  readonly code: GuardCode;
  readonly reasons: string[];
  readonly consent: ReturnType<typeof eip712Consent> | null;
  readonly violations: Violation[];
}
export declare const GUARD_CODES: {
  /** No profile given reads the request, or the profiles that read it disagree on what it grants. */
  readonly UNKNOWN: "E_GUARD_UNKNOWN";
  /** The request's grant does not fit the confirmed terms. */
  readonly REFUSED: "E_GUARD_REFUSED";
  /** guardAccount: a way to sign it withholds (a transaction, a plain message, an EIP-7702 authorization). */
  readonly WITHHELD: "E_GUARD_WITHHELD";
};
export type GuardCode = (typeof GUARD_CODES)[keyof typeof GUARD_CODES];

/**
 * The signer behind the terms guard. `signTypedData` signs only a request that one of `forms` reads and whose grant
 * fits the gate's confirmed terms; the gate's rules hold, so the terms cover one request (the same one may be signed
 * again) and a second is `E_TERMS_ORDER`. Otherwise it throws `GuardError`, or `TermsError` from the gate, and signs
 * nothing. Only `address`, `signTypedData` and the read-only `readContract` are kept: every other way to sign is withheld.
 */
export function guardSigner(signer: EvmSigner, options: GuardOptions): EvmSigner;

export interface AccountOptions {
  /** confirmPolicy's result: the standing terms the owner confirmed. */
  policy: ConfirmedPolicy;
  /** The wallet the standing terms were read with: its tokens and apps. Its `now` is not used. */
  wallet: Omit<Wallet, "now"> & { now?: bigint };
  /** The resolved forms of the contracts and messages the account may sign for, such as the x402 and USDC profiles. */
  forms: ResolvedForm[];
  /** Where it counts what it signed, for the budgets. Default: memoryLedger(), lost when the process ends. */
  ledger?: Ledger;
  /** Nanoseconds since the Unix epoch. Default: the system clock. */
  now?: () => bigint;
}

/** A viem LocalAccount behind standing terms: it signs EIP-712 requests only, and throws for every other way to sign. */
export interface GuardedAccount extends EvmSigner {
  readonly type: "local";
  readonly source: "meant-guard";
  readonly publicKey?: `0x${string}`;
  signMessage(...args: unknown[]): Promise<never>;
  signTransaction(...args: unknown[]): Promise<never>;
  signAuthorization(...args: unknown[]): Promise<never>;
}

/**
 * An agent's account behind standing terms the owner confirmed (D-067). `signTypedData` signs only an EIP-712 request
 * that one of `forms` reads, on the terms' chain, whose grant fits the terms with what was signed in each budget's
 * window; requests are checked one at a time. Otherwise it throws `GuardError` with `violations`, and signs nothing.
 * `signMessage`, `signTransaction` and `signAuthorization` throw `E_GUARD_WITHHELD`.
 */
export function guardAccount(account: EvmSigner & { publicKey?: `0x${string}` }, options: AccountOptions): GuardedAccount;
