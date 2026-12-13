# Meant plugin for Claude

Teaches Claude to use Meant, the meaning layer for contract calls and signing requests, when it writes or
reviews code that lets an AI agent sign on EVM chains.

An agent's key signs whatever it is handed. With Meant, the owner confirms terms once (which tokens, who is
paid or may spend, the most per request and per day, and until when), and the key then signs only an EIP-712
request that a Meant profile can read and whose grant fits those terms. Everything else is refused, with reasons in words.

## Install

In Claude Code:

```
/plugin install meant --marketplace B3Pay/Meant
```

## What it adds

| Skill | Use it for |
| --- | --- |
| `meant:guard-signer` | Putting a viem account or an x402 client behind `guardAccount` and standing terms (a most per request and a budget over time), or behind `guardSigner` and `termsGate` for one task, handling refusals, and checking the result. |

The skill is pinned to `@meantjs/profile` and `@meantjs/consent` version **0.10.0**. Meant is pre-1.0, so each
plugin release names the exact package versions it was checked against.

## What it runs, sends and fetches

Nothing by itself. The plugin has no hooks, no MCP server, no executables and no script files: it is
instructions in Markdown, with one example program written out as text. When you ask Claude to integrate
Meant, Claude may add the two pinned packages to your project and run code in your project, as it would for
any library. The example program signs with a key it generates on the spot and sends nothing on chain or over
the network.

With the plugin on, ask, for example, "guard this agent's signer with Meant" or "make my x402 client
pay only within a limit".

## Limits

- EVM EIP-712 signing only: x402 (EIP-3009 and Permit2), Permit2, EIP-2612, DAI's permit and USDC. EVM
  calls, Internet Computer tools and profile authoring are not covered by this version.
- The owner confirms terms on a screen the agent cannot drive. The skill never has the model confirm them.

## Licence

Apache-2.0.
