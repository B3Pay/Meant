# Changelog: @meantjs/reconcile

The five Meant profile library packages (`@meantjs/profile`, `/format`, `/consent`, `/tools`, `/reconcile`) release together under one version and pin each other exactly; a version appears here even when this package did not change. Release steps: `docs/releasing.md` in the repository.

## 0.11.0 — 2026-12-31

No changes in this package.

## 0.10.0 — 2026-12-04

No changes in this package.

## 0.9.0 — 2026-11-27

- README and description say that it reads Internet Computer ledgers only; EVM receipts are open (OQ-18, D-065).
  No code change.

## 0.8.0 — 2026-11-02

No changes in this package.

## 0.7.0 — 2026-11-01

No changes in this package.

## 0.6.0 — 2026-11-01

No changes in this package.

## 0.5.0 — 2026-10-30

- Docs: the README and the source comments cite spec §5.3's outcome handling rules for consumers, not a §7.3 that
  does not exist (D-057). No change in behavior.

## 0.4.0 — 2026-10-30

No changes in this package.

## 0.3.0 — 2026-10-29

No changes in this package.

## 0.2.0 — 2026-10-28

No changes in this package.

## 0.1.0 — 2026-10-28

First published version.

Published under the `@meantjs` scope (D-051). Before any release, this package was `@candid-core/profile-reconcile`.

- After an unknown outcome, the ICRC-3 block an ICRC-1/2 write leaves (`expectedTransaction`) and whether the blocks
  read since the first send hold it: found, absent, not yet, or unreadable with a lookalike (`matchBlocks`). Every
  rule errs on the safe side: never "absent" while a send may still land.
- No transport and no Node built-in: runs in browsers.
- TypeScript declarations.
