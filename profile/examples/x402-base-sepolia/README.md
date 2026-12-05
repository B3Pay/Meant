# An AI agent pays an x402 API on Base Sepolia, behind Meant's guard

An agent that holds a key signs whatever an x402 API asks it to pay. Here the agent pays through Meant's guarded
account instead. The owner confirms **standing terms** once: which chain, which token, who may be paid, the most per
request, a budget per day, and an end date. After that, the key signs only EIP-712 payments that fit those terms.
It refuses anything else before signing, and each refusal comes with a code and a reason in words.

The API has three paid routes. The agent tries all three:

| Route | Price | Pays | Bare key | Behind the guard |
|---|---|---|---|---|
| `/weather` | 0.01 USDC | `PAY_TO` | paid | **paid** |
| `/report` | 0.10 USDC | `PAY_TO` | paid | refused: `OVER_REQUEST_CAP` |
| `/partner` | 0.01 USDC | another address | paid | refused: `WRONG_PAYEE` |

`/report` costs less than x402's own default limit of $1 per payment, so x402's client alone would pay it.

## Run it offline (no network, no funds)

```sh
cd examples/x402-base-sepolia
npm ci
npm start
```

This runs everything in one process: the API (`@x402/express`), the agent (`@x402/fetch` with `@x402/evm`'s `exact`
scheme), a throwaway key, and a local facilitator. The facilitator checks each payment's signature the way a real
one would, but settles nothing. Expected output (the addresses change every run):

```text
Standing terms the owner confirmed:
On Base Sepolia (chain 84532), until the end of 3 January 2027 (UTC):
- Weather API (0x…) may be paid directly.
- Nobody may be let spend tokens.
- USDC: at most 0.05 USDC a request, and at most 0.2 USDC in any 1 day.

The agent with its bare key:
PAID     /weather: 200, verified by the local facilitator, nothing settled
PAID     /report: 200, verified by the local facilitator, nothing settled
PAID     /partner: 200, verified by the local facilitator, nothing settled

The same agent behind Meant's guard:
PAID     /weather: 200, verified by the local facilitator, nothing settled
REFUSED  /report: OVER_REQUEST_CAP (the request allows 0.1 USDC, the standing terms allow at most 0.05 USDC a request)
REFUSED  /partner: WRONG_PAYEE (the request pays 0x1111111111111111111111111111111111111111, the standing terms let Weather API (0x…) be paid)
```

`npm test` runs the same flow and checks it. It also checks that the 21st payment of 0.01 USDC in one day is refused
with `OVER_BUDGET`. The tests never touch a network; the live run below is a separate, manual command.

## The two-minute demo

```sh
npm run demo          # paced for a screen recording, about 16 seconds of output; --fast prints it at once
```

It runs offline, like `npm start`, in five scenes, and ends with a summary:

1. **The owner confirms standing terms once.** USDC on Base Sepolia, only to the Weather API, at most 0.05 a request
   and 0.20 a day, for 30 days.
2. **The bare key pays whatever the API asks**: 3 of 3, including 0.10 USDC (under x402's own $1 default) and a
   payee nobody named.
3. **Behind the guard**: `/weather` is paid, and `/report` (`OVER_REQUEST_CAP`) and `/partner` (`WRONG_PAYEE`) are
   refused before signing.
4. **The budget runs out**: 19 more payments of 0.01 are signed, and the next is `OVER_BUDGET`.
5. **A tricked agent asks for more.** An unlimited Permit2 allowance for a stranger (`WRONG_SPENDER`, `UNLIMITED`,
   `OUTLIVES_POLICY`), a payment on Base mainnet (`WRONG_CHAIN`), and a "log in" message (`NOT_TYPED_DATA`) are all
   refused.

The summary reads: bare key paid 3 of 3; behind Meant 20 paid, 6 refused, each with a code and a reason.
`test/demo.test.mjs` runs the script and checks every code, so the demo cannot drift from what the guard does.

A talk track for a recording, about 90 seconds:

> An AI agent with a key pays for APIs with x402. x402 lets an API name its own price and payee, and the key signs.
> Here the owner sets terms once: USDC, this chain, this payee, five cents a request, twenty cents a day. With its
> bare key, the agent pays all three routes, including one twice the cap and one to a stranger. Put Meant's guard
> in front of the same key and only the weather call is paid. The other two are refused before anything is signed,
> and each refusal says which rule it broke. The agent keeps calling until the daily budget is spent, and the next
> call is refused. Then the agent is tricked: an unlimited allowance, a payment on mainnet, a "log in" message.
> The key signs none of them. This same run settled on Base Sepolia: the transaction is linked below.

## Run it live on Base Sepolia

1. Make a **test-only** key for the agent. It must never hold real funds. For example:
   `node -e "import('viem/accounts').then(a => { const k = a.generatePrivateKey(); console.log(k, a.privateKeyToAccount(k).address) })"`
2. Get test USDC for that address from [faucet.circle.com](https://faucet.circle.com) (network: Base Sepolia), or
   from the [CDP faucet](https://portal.cdp.coinbase.com/products/faucet). The agent needs no ETH: x402's `exact`
   scheme pays by EIP-3009, and the facilitator submits the payment.
3. `cp .env.example .env` and set `AGENT_PRIVATE_KEY` and `PAY_TO` (any address you control). `.env` is gitignored.
4. Run it:

```sh
npm run live   # the API and the agent, through x402.org's facilitator
```

`npm run live` checks that the RPC is Base Sepolia, pays `/weather` and settles it, and expects `/report` and
`/partner` to be refused. It then reads the settlement's receipt from `BASE_SEPOLIA_RPC_URL` and prints its Basescan
link. It exits with an error unless the receipt has status 1. It is a manual check: `npm test` and CI stay offline.

Observed on 2026-12-04 (fact, read back from `https://sepolia.base.org`): `/weather` settled in
[`0x064d3888…38d7cc1`](https://sepolia.basescan.org/tx/0x064d3888fb3038a212611870a88b7674e1b52c66d7c6611eacdf4f74038d7cc1), block 67416955, status 1. Its one
`Transfer` moved 10000 base units (0.01 USDC) of `0x036C…CF7e` from the agent (`0x7497…Ed6e`) to `PAY_TO`
(`0xB136…665D`). `/report` (`OVER_REQUEST_CAP`) and `/partner` (`WRONG_PAYEE`) were refused before signing, and the
agent's balance went from 20 to 19.99 USDC.

To run the server and the agent separately: `npm run server`, then `npm run agent` in a second terminal. The agent
keeps its budget in `ledger.json` (gitignored), so the daily budget still holds after a restart.

If `/weather` prints `FAILED ... settlement failed: invalid_exact_evm_transaction_failed (... gas required exceeds
allowance ...)`, the payment was signed and verified, but the facilitator's own account could not pay the gas to
settle it. That is on the facilitator's side (observed with x402.org's public facilitator on 2026-12-04, whose
Base Sepolia account then held almost no ETH); try again later or set `FACILITATOR_URL` to another one. The guard
counted the payment when it signed it, so it stays in `ledger.json` (Q2 of D-067: at signing, safe).

Each live run spends 0.01 test USDC. x402.org's public facilitator serves test networks only. Base mainnet needs a
production facilitator, such as Coinbase CDP's with an API key, and is not part of this example.

## How it fits together

- [`src/owner.mjs`](src/owner.mjs) is the owner's side. It holds the standing terms, which `readPolicy` reads,
  `policyText` shows, and `confirmPolicy` freezes. It also builds the guarded account with
  `guardAccount(account, { policy, wallet, forms, ledger })` from `@meantjs/consent/guard`. The forms are the USDC,
  Permit2 and x402 profiles that ship in `@meantjs/profile`.
- [`src/agent.mjs`](src/agent.mjs) is the agent. It runs x402's client with the guarded account in place of the key.
- [`src/server.mjs`](src/server.mjs) is the API, built the way x402's seller quickstart builds one.
- [`src/local-facilitator.mjs`](src/local-facilitator.mjs) is the offline facilitator: it verifies, and settles
  nothing.

The guarded account is a viem `LocalAccount`, so it also works in a viem wallet client:
`createWalletClient({ account, chain: baseSepolia, transport: http() })`. Its `signMessage`, `signTransaction` and
`signAuthorization` throw `E_GUARD_WITHHELD`, so nothing is signed around the guard.

## What this does not protect against

The guard runs in the agent's process. It stops a model that is tricked into signing a bad request. It does not stop
code that can read `AGENT_PRIVATE_KEY` itself. Keep the key in a separate signer process when that matters.

## Versions

Pinned exactly: `@x402/core`, `@x402/evm`, `@x402/express` and `@x402/fetch` 2.33.0, `express` 5.3.0, `viem`
2.58.4, and `@meantjs/consent` and `@meantjs/profile` 0.10.0 from npm. Node 22.12 or later.
