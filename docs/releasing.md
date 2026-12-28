# Releasing Meant

This is the exact procedure for turning a commit into a published version. It
holds no stored crates.io credential anywhere: the publish step exchanges a
GitHub OIDC identity for a token that expires shortly and is revoked when the
job ends, so there is no long-lived token in Actions secrets and none on an
operator's workstation either.

The npm release workflows and the downstream check run `main`'s workflow
files against the commit they publish, and those files name
`crates/meant-ts` and `crates/meant-wasm`. A commit from before those folders
were renamed (2026-11-02) cannot be published by them.

Steps 1–6 are read-only with respect to the outside world, and every workflow
that runs on a pull request — `Verify` and `Release candidate` — holds no more
than `contents: read` and is unable to tag, publish, or release. The three steps
that mutate anything outside this repository — creating a tag, publishing to
crates.io, and creating a GitHub release — are gathered at the end under
[Authorized mutation](#7-authorized-mutation). They live in a separate
`workflow_dispatch`-only workflow, and each one waits for its own explicit human
approval after the evidence in steps 1–6 exists.

Read [§8 Irreversibility](#8-irreversibility-yanking-and-rollback) **before**
the first publish. A crates.io version cannot be deleted, and yanking is not
deletion.

Tool versions are pinned in exactly one place:
[`tests/fixtures/packaging/release-tools.env`](../tests/fixtures/packaging/release-tools.env).
Every command below and the `Release candidate` workflow read that file, so a
local run and a CI run cannot disagree about what was executed. Source it first:

```sh
. tests/fixtures/packaging/release-tools.env
rustup toolchain install "${RELEASE_TOOLCHAIN}"
```

`RELEASE_TOOLCHAIN` is the exact Cargo that packages and publishes. It is pinned
rather than left as `stable` because `cargo package` is byte-stable within one
Cargo version and not across versions: this tree at one commit packaged by
1.91.1 and by 1.94.1 unpacks identically and yields different `.crate` digests.
`cargo publish` re-packages rather than uploading an archive you hand it, so if
the operator's Cargo differs from CI's, the recorded SHA-256 describes an
archive nobody published. Use `cargo "+${RELEASE_TOOLCHAIN}"` for every
packaging and publishing command below.

## 1. Prepare a release candidate from a clean, exact commit

A release is identified by a commit, not by a branch name. Everything that
follows must run against one commit with nothing uncommitted, because the
archive's SHA-256 is only meaningful if the tree that produced it is pinned.

```sh
git switch main
git pull --ff-only
git status --porcelain          # must be empty
git rev-parse HEAD              # record this; it is the release commit
```

If `git status --porcelain` is not empty, stop. An untracked scratch directory
does not merely make `cargo package` refuse to run — it is a directory that a
default Cargo configuration would have published. The `include` allowlist in
`Cargo.toml` is what prevents that, and
`tests/fixtures/packaging/verify_package_manifest.py` is what proves it, but
neither is a reason to package a dirty tree.

Then confirm the version is the one being released, in all three places it is
recorded:

```sh
grep '^version' Cargo.toml
grep -A1 '^name = "meant"$' Cargo.lock
grep -A1 '^name = "meant"$' fuzz/Cargo.lock
```

`tests/release_metadata.rs` pins the expected version as a literal, so a bump
that forgets a lockfile fails the suite rather than surfacing as a mismatched
`ProducerInfo` in a consumer's build.

## 2. Run the full Verify matrix and the release gates

Everything the `Verify` workflow runs, plus everything the `Release candidate`
workflow runs. Both must be green on the release commit. Locally:

```sh
cargo fmt --check
git diff --check

# Debug feature matrix — every supported combination.
cargo test --all-targets --locked
cargo test --all-targets --locked --no-default-features
cargo test --all-targets --locked --no-default-features --features host-value
cargo test --all-targets --locked --no-default-features --features compiler
cargo test --all-targets --locked --no-default-features --features compiler,host-value
cargo test --all-targets --locked --no-default-features --features filesystem-compiler
cargo test --all-targets --locked --all-features

# Lints, with warnings denied, across the supported combinations.
cargo clippy --all-targets --all-features --locked -- -D warnings
cargo clippy --all-targets --locked --no-default-features -- -D warnings
cargo clippy --all-targets --locked --no-default-features --features host-value -- -D warnings
cargo clippy --all-targets --locked --no-default-features --features compiler -- -D warnings
cargo clippy --all-targets --locked --no-default-features --features filesystem-compiler -- -D warnings

# Release profile, and the advertised MSRV.
cargo test --release --all-targets --locked
cargo +1.78.0 test --all-targets --locked

# Doctests and rustdoc, reduced and full surfaces, warnings denied.
cargo test --doc --locked --no-default-features
cargo test --doc --locked --all-features
RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --locked --no-default-features
RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --locked --all-features

# WASM build checks and the browser runtime suite.
cargo check --lib --target wasm32-unknown-unknown --locked --no-default-features
cargo check --lib --target wasm32-unknown-unknown --locked --no-default-features --features compiler
cargo check --lib --target wasm32-unknown-unknown --locked
cargo clippy --lib --target wasm32-unknown-unknown --locked --no-default-features --features compiler -- -D warnings
wasm-pack test --headless --chrome --chromedriver "$CHROMEDRIVER_PATH" -- --locked --test browser_wasm --no-default-features --features compiler

# Benchmarks compile and run once; no wall-clock threshold is enforced (#39).
cargo bench --benches --locked -- --test

# Fuzzing: lockfile freshness, every target builds, tracked corpora replay.
cargo metadata --manifest-path fuzz/Cargo.toml --locked --format-version 1 > /dev/null
cargo +nightly fuzz build --dev
for target in $(cargo +nightly fuzz list); do
  cargo +nightly fuzz run --dev "$target" \
    "fuzz/corpus/$target" "fuzz/seeds/$target" "fuzz/regressions/$target" -- -runs=0
done

# The two independent references. Neither calls Rust.
python3 tests/fixtures/conformance/verify_vectors.py
python3 tests/fixtures/artifact-identity/verify_artifact_ids.py

# Feature dependency boundaries.
python3 tests/fixtures/packaging/verify_feature_graph.py
```

The full list of gates and what each one is evidence *for* is in
[verification.md](verification.md).

## 3. Inspect the archive: manifest, size, SHA-256, unpacked source

Build the archive and look at it. Do not skip to the dry run — the dry run
succeeding tells you the archive compiles, not that it contains the right files.

```sh
cargo "+${RELEASE_TOOLCHAIN}" --version                # must be ${RELEASE_TOOLCHAIN}
cargo "+${RELEASE_TOOLCHAIN}" package --locked

# What is in it, and nothing else.
python3 tests/fixtures/packaging/verify_package_manifest.py --locked
cargo "+${RELEASE_TOOLCHAIN}" package --list --locked | sort

# How big, and exactly which bytes.
ls -l target/package/meant-*.crate
shasum -a 256 target/package/meant-*.crate     # sha256sum -b on Linux

# The unpacked source, read as a consumer would receive it.
tar -tzf target/package/meant-*.crate | sort
tar -xzf target/package/meant-*.crate -C "$(mktemp -d)"
```

Record the byte size and the SHA-256 in the evidence table (step 6), together
with the Cargo version that produced them. The digest identifies an archive only
in combination with both the commit and the Cargo: change either and the bytes
change even though the unpacked source does not. The digest belongs in a release
record, never committed to the repository — the next commit changes
`.cargo_vcs_info.json` and invalidates it, so a committed checksum is a stale
checksum by construction.

Read the unpacked tree, not just the file list. Three things to confirm by eye:

- The normalized `Cargo.toml` still declares each `candid`/`candid_parser`
  dependency with an exact `version = "=X.Y.Z"`. `ProducerInfo::current` reads
  that text at compile time through `CARGO_MANIFEST_DIR`, and it panics if the
  pin is not there in a spelling it understands.
- `src/bounded.rs` is present. The binary reaches it through a `#[path]`
  attribute, so no `mod` declaration in `lib.rs` would reveal its absence.
- Cargo has dropped the `[[test]]` and `[[bench]]` sections, because the
  allowlist excludes their files. If they are still there, a consumer's manifest
  parse fails on a missing target file.

## 4. Verify the dry run and clean consumers built from the archive

```sh
cargo "+${RELEASE_TOOLCHAIN}" publish --dry-run --locked
bash tests/fixtures/packaging/verify_packaged_consumers.sh
```

`verify_packaged_consumers.sh` is the check a repository-relative test cannot
make. It unpacks the archive into a fresh temporary directory, refuses to run if
that directory is inside the repository, and then builds six external consumer
crates plus an installed CLI against it:

| Consumer | Feature selection |
| --- | --- |
| base | `default-features = false` |
| compiler | `default-features = false, features = ["compiler"]` |
| all-features | `["compiler", "filesystem-compiler", "host-value"]` |
| CLI | `cargo install --locked --path <unpacked> --no-default-features --features filesystem-compiler` |
| wasm base | `default-features = false`, `--target wasm32-unknown-unknown` |
| wasm compiler | `default-features = false, features = ["compiler"]`, `--target wasm32-unknown-unknown` |

It also runs `cargo tree` over the base consumer and fails if `candid`,
`candid_parser`, `cap-std`, or `ic_principal` appears — the feature boundary has
to hold in the *published* manifest, not only in this repository's. The CLI smoke
writes its own `.did` file, compiles it, extracts the Contract, and validates
that, because every fixture under `tests/` is deliberately outside the archive.

## 5. Review the changelog, migrations, limitations, and public API

- [`CHANGELOG.md`](../CHANGELOG.md) has an entry for the version being released,
  and it states the pre-1.0 API and wire instability, the migrations, and the
  known limitations honestly. Deferred work is named with its issue number
  rather than omitted. Between releases, user-visible changes that are on
  `main` but in no crate release accumulate in an `## Unreleased` section at
  the top of that file; release prep renames it to the heading of the version
  being released, as it does for the npm changelogs' ([every publish after
  that](#every-publish-after-that)), leaving no `## Unreleased` section behind.
  A `**BREAKING**` acknowledgement survives the rename: on the release commit
  `verify_semver.py` reads the section of the version being released as well
  as `## Unreleased`, because `Cargo.toml`'s version is no longer the baseline
  it compares against.
- ADR status in [verification.md](verification.md) matches reality. An ADR is
  **Verified** only when every gate in its required-verification list has a
  *recorded run*. Wiring a CI job is not evidence that it ran.
- The public API inventory is current:

  ```sh
  bash tests/fixtures/packaging/verify_public_api.sh
  ```

  This fails on unreviewed drift. If the drift is intended, re-run with
  `--write` and commit the regenerated snapshot alongside the change that caused
  it — that commit is the review.

- The installation examples in the README and in
  [the interface layer](interface-layer.md) name the version being released. A
  prerelease is not selected by a caret requirement: `"0.1"` will not resolve to
  a prerelease, so the examples pin it exactly, `=<version>`.

## 6. Present the evidence

Fill in [the evidence template in verification.md](verification.md#release-candidate-evidence-template)
and present it for review *before* asking for authorization. Values that do not
exist yet are marked `pending`, never guessed. In particular: do not write a PR
number, a CI run URL, a merge commit, or a crates.io URL until it exists.

## 7. Authorized mutation

Everything above is read-only with respect to the outside world. Everything
below is not. The three mutations — the tag, the crates.io publish, and the
GitHub release — are performed by the `Release` workflow
([`.github/workflows/release.yml`](../.github/workflows/release.yml)), and each
one requires a separate explicit approval from the repository owner, given after
seeing the step 6 evidence.

Automating these steps did not move the authorization; it moved *where the
authorization is recorded*. Each mutation runs in its own GitHub Environment
with required reviewers, so the run pauses until a human approves that specific
job. Approving the tag does not approve the publish, and approving the publish
does not approve the release.

### Prerequisites, configured once

- **Trusted Publishing.** Configure this repository (`B3Pay` / `Meant`) and
  `release.yml`, with the `crates-io` environment, as a trusted publisher for
  `meant` in the crates.io UI. The workflow holds no
  crates.io token: `rust-lang/crates-io-auth-action` exchanges the workflow's
  OIDC identity for a token that expires shortly and is revoked when the job
  ends. **Do not add a crates.io token to Actions secrets.** The `Release
  candidate` workflow runs on every pull request and is designed to be unable to
  publish; a stored token would remove that property, and Trusted Publishing
  means no such token needs to exist anywhere — including on an operator's
  workstation, which is where the credential used to live.
  Trusted Publishing cannot be configured for a crate that does not exist, which
  is why `0.1.0-beta.1` was published by hand, and `meant` 0.1.0, the first
  version under the crate's new name, too.
- **Three protected environments** — `release-tag`, `crates-io`, and
  `github-release` — each with required reviewers. Without required reviewers
  the environments are not gates and the three approvals collapse into one.
- **A release note.** Write `.github/release-notes/<version>.md` and land it in
  the pull request that prepares the release, so its wording is reviewed. See
  [the convention](../.github/release-notes/README.md).

### Running it

Dispatch `Release` with the release commit, the version, and the `.crate`
SHA-256 recorded by the `Release candidate` run for that commit. The `crate`
input defaults to `meant`; `meant-format` is released the same way, with the
differences listed under [meant-format](#meant-format):

```sh
gh workflow run release.yml \
  --field commit=<40-character release commit SHA> \
  --field version=<version> \
  --field expected_sha256=<.crate SHA-256 from step 3>
```

The `guard` job runs before any approval is requested and fails closed on: a
commit that is not a full SHA or not reachable from `main`, a version that does
not match `Cargo.toml`, a tag that already exists, a Cargo other than
`RELEASE_TOOLCHAIN`, a missing release note, a package-manifest violation, and —
the check this procedure could previously only ask a human to perform by eye — a
repackaged archive whose digest differs from `expected_sha256`.

Then approve, in order:

1. **`release-tag`** — creates an annotated `v<version>` on the input commit,
   never on `HEAD`, and verifies the pushed tag is annotated and resolves to
   that commit.
2. **`crates-io`** — publishes with `RELEASE_TOOLCHAIN`. The toolchain is not
   optional: `cargo publish` builds its own archive rather than uploading the one
   step 3 measured, so publishing with a different Cargo uploads different bytes
   and silently detaches the recorded digest from the artifact.
3. **`github-release`** — creates the release from the tag with the reviewed
   notes, marked as a prerelease whenever the version carries a semver
   prerelease suffix. The flag is derived from the version string rather than
   supplied, so a typo cannot publish a beta as a stable release.

Between steps 2 and 3 the `confirm` job reads crates.io's own recorded checksum
back and compares it with `expected_sha256`. That value, not the locally
computed one, is what a consumer's `Cargo.lock` carries. If it differs, the
release gates measured an archive that was not published: say so in the release
record and in `CHANGELOG.md`, and treat it as a defect in this procedure rather
than a discrepancy to reconcile by hand. The version cannot be re-published
(§8), so the correction is a follow-up version.

The job order is the same order a human would use, and for the same reason: a
tag without a publish is recoverable; a publish without a tag leaves a version
on crates.io that no commit in the repository is identified with.

### Doing it by hand

The workflow is the supported path. If it is unavailable, the equivalent manual
commands are `git tag -a v<version> -m "meant <version>" <commit>` and
`git push origin refs/tags/v<version>`; `cargo "+${RELEASE_TOOLCHAIN}" publish
--locked` with the operator authenticating interactively; the checksum read-back
above; and `gh release create v<version> --verify-tag --prerelease`. Record that
the manual path was used and why.

## 8. Irreversibility, yanking, and rollback

**A published crates.io version can never be deleted or replaced.** The name,
the version number, and the exact archive bytes are permanent. There is no
force-push equivalent. This is the single most important sentence in this
document, and it is why steps 3 and 4 exist.

What *is* available:

- **Yanking** — `cargo yank --version <version>` — marks a version so that new
  dependency resolution will not pick it. It does **not** delete the archive, it
  does **not** remove it from the index, and it does **not** break builds that
  already have it in a `Cargo.lock`. Anyone who pins the version explicitly, as
  every consumer of this prerelease is instructed to, still resolves it. Yanking
  is a "stop new adoption" signal, not a recall.
- **Un-yanking** — `cargo yank --version <version> --undo` — reverses the mark.
- **A follow-up version.** This is the actual fix for a bad release. Publish
  the next version with the correction — the prerelease after the bad one, or
  the next patch once out of prerelease — record the reason in `CHANGELOG.md`,
  and yank the bad version so new consumers do not find it. Never attempt to re-publish the same version number; crates.io
  rejects it, and if it did not, it would silently change what a pinned
  requirement means.

If a release has to be withdrawn:

1. Yank the version and say so in `CHANGELOG.md`, with the reason.
2. Open an issue describing what was wrong and what the correcting version will
   change.
3. Prepare the follow-up version through this same document from step 1.
4. Leave the tag and the GitHub release in place, editing the release body to
   point at the correction. Deleting a tag that consumers may have fetched
   creates a worse problem than the one being fixed.

For a prerelease specifically: because `"0.1"` does not select any
prerelease, a broken beta reaches only consumers who asked for it by exact
version. That narrows the blast radius; it does not remove the permanence.

## meant-format

The `meant-format` crate (`crates/meant-format`) is versioned on its own and
released by the same `Release` workflow, dispatched with `crate: meant-format`
(#300). Everything in §7 and §8 holds, with these differences:

- **Evidence.** `Release candidate` packages it in its own job, "Package and
  inspect the meant-format archive", with `RELEASE_TOOLCHAIN`, and records the
  archive's SHA-256 and contents in that job's summary. That digest is the
  `expected_sha256` of the dispatch. Its file list is pinned once, in
  [`tests/fixtures/packaging/meant-format-files.txt`](../tests/fixtures/packaging/meant-format-files.txt),
  and checked by `Verify`, `Release candidate` and `Release`. The root
  package's gates (consumers, docs from the archive, public API, semver) do not
  apply to it. Its own gates run in `Verify` (the `meant-format` job), the
  parity test against `@meantjs/format` among them.
- **Release note.** `.github/release-notes/meant-format/<version>.md`, never the
  top level ([the convention](../.github/release-notes/README.md)).
- **Tag and title.** `meant-format-v<version>`, and the GitHub release is titled
  `meant-format <version>`.
- **Trusted publisher.** A separate entry on the crate's own crates.io settings:
  `B3Pay` / `Meant`, `release.yml`, environment `crates-io`.

```sh
gh workflow run release.yml \
  --field crate=meant-format \
  --field commit=<40-character release commit SHA> \
  --field version=<version> \
  --field expected_sha256=<.crate SHA-256 from the meant-format job>
```

`0.1.0` was published by hand, before the workflow took a crate, and has no tag.


## npm: `@meantjs/schema`

Published as `@candid-core/schema` through 0.5.0, and as `@meantjs/schema`
from 0.6.0 (issue #306): the project ships under two names, ic-reactor and
Meant, and the npm pair took the `@meantjs` scope of the profile packages. A
new name is a new package, so the first-publish steps below apply to it
again; [renaming a package](#npm-renaming-a-package) has the rest.

npm names and versions are as permanent as crates.io's; the same three
properties hold. **Prerequisites, once, all three required before the first dispatch:**

1. Hold the npm organization of the package's scope, `@meantjs` — scope
   ownership is the anti-squat measure. `@candid-core`, the scope of the
   names before the rename, stays registered for the same reason.
2. Enable OIDC trusted publishing for this repository on the package; no
   token is created, stored, or reachable from any PR-triggered workflow.
3. **Create the `npm-publish` environment with required reviewers.** GitHub
   creates a referenced-but-missing environment at run time with *no*
   protection rules, so without this step the "protected" publish job would
   run unapproved — the same failure mode the crates.io section warns about.
   The workflow's verify job checks this and refuses to proceed, so the
   omission fails closed rather than publishing silently.

### The first publish of a new package is manual, once

npm has no "pending publisher": a trusted publisher can only be attached to
a package that **already exists** on the registry (`npm trust` documents it
as a prerequisite — "the package you're configuring must already exist" —
and npm/cli#8544, open since September 2025, is the request to lift this).
So the workflow cannot perform a package's *first* publish, and it will fail
with an auth or 404 error if pointed at a name that has never been published.

The bootstrap, done once per package name by the owner, from a local
checkout of the merged commit:

```bash
cd crates/meant-ts/ts
npm ci                                          # the pinned compiler, not a global one
npm login                                       # interactive, 2FA
npm version 0.0.0-bootstrap --no-git-tag-version
npm run build
npm publish --access public --tag bootstrap     # never becomes `latest`
npm logout                                      # invalidate the credential login created
git checkout package.json package-lock.json     # discard the local version bump
```

`npm ci` comes first because `npm run build` resolves `tsc` from
`node_modules/.bin`: without it, a machine with a global TypeScript silently
builds the permanent artifact with the wrong compiler, and a machine without
one just fails. `npm version` updates the manifest and the lockfile
together, so they stay in sync and `npm ci` remains valid either side of the
bump.

`--tag bootstrap` is what keeps the placeholder inert once a real version
exists: `latest` moves to the first real version, and from then a plain
`npm i` never resolves to it. Until then npm points `latest` at the
placeholder too (observed on 2026-11-01, when `@meantjs/cli`'s `latest`
stayed on `0.0.0-bootstrap` until 0.5.0 published), so a plain `npm i`
installs the empty placeholder: dispatch the first release soon after. The
version bump is deliberately local and discarded — the repository's manifest
stays at the version the workflow will verify.

`npm login` **does** create a credential: it writes a registry token into
`~/.npmrc`, which is why `npm logout` follows immediately — that invalidates
the token rather than leaving a publish credential on the workstation. This
is the one moment in the whole pipeline where a publishing credential
exists; it lasts for the two commands between login and logout, and after
that the OIDC-only posture holds with nothing to revoke.

Then configure the trusted publisher (npmjs.com → the package → Settings →
Trusted publishing → GitHub Actions), with values that must match this
repository exactly:

| Field | Value |
| --- | --- |
| Organization or user | `B3Pay` |
| Repository | `Meant` |
| Workflow filename | `npm-release.yml` |
| Environment | `npm-publish` |
| Allowed actions | publish (at least one is required since 2026-05-20) |

npm does not validate this configuration when saved — a typo surfaces only
as a failed publish. After the first successful workflow publish, harden the
package: Settings → Publishing access → require two-factor authentication
and disallow tokens. That setting affects token auth only; trusted
publishing keeps working, because OIDC is not a token.

### Every publish after that

Publishing is `npm release` (`.github/workflows/npm-release.yml`),
dispatch-only, with `{commit, version, dist-tag}`, an optional
`stable-off-latest`, and the optional `accept-downstream-failure` and
`downstream-ref` of [the downstream check](#npm-the-downstream-check):

```bash
# A stable version: it becomes what a plain `npm i` installs.
gh workflow run npm-release.yml \
  --field commit=<40-character SHA> --field version=0.3.0 --field dist-tag=latest

# A prerelease: it lands under its own dist-tag, and consumers opt in with
# `npm i @meantjs/schema@beta`. `latest` does not move.
gh workflow run npm-release.yml \
  --field commit=<40-character SHA> --field version=0.3.0-beta.1 --field dist-tag=beta
```

1. The `verify` job shape-checks the inputs (`commit` must be a full
   40-character SHA — a branch name could resolve differently after the
   approval pause — and it must be reachable from `origin/main`, so
   unreviewed bytes cannot be published; `dist-tag` must be lowercase
   letters, digits and dashes) and checks the dist-tag against the version:
   a prerelease (a version with a `-` suffix, derived exactly as `release.yml`
   derives its prerelease flag) is refused under `latest`, and a stable
   version is refused under any other tag unless `stable-off-latest=true`
   says so explicitly, which is for a backport that must not move `latest`.
   `stable-off-latest=true` with a prerelease or with `latest` is refused
   too, so the flag cannot sit on unnoticed. It then confirms the `npm-publish`
   environment is genuinely protected, refuses a `version` input that
   differs from `ts/package.json` at that commit, then reruns the type gate,
   the runtime suites, and the packaged-consumer verification
   (`tests/fixtures/packaging/verify_npm_package.py` — the artifact `npm
   pack` produces must ship exactly the promised files, compile under strict
   TypeScript *without* `skipLibCheck`, and execute standalone).
2. The `downstream` job runs beside `verify` and builds ic-reactor against
   the tarballs of the same commit ([the downstream
   check](#npm-the-downstream-check)).
3. The `publish` job needs both. It sits behind the protected `npm-publish`
   environment; the owner's approval there is the explicit authorization for
   the irreversible step. It publishes with `--provenance` and
   `--tag <dist-tag>`, always explicit.

The pinned Node (24.18.0) ships npm 11.16.0, above both floors that matter:
11.5.1 for OIDC publishing and 11.15.0 for the `npm trust` CLI. That npm
refuses to publish a prerelease without an explicit `--tag` ("You must
specify a tag using --tag when publishing a prerelease version."), but it
accepts a prerelease with an explicit `--tag latest`. So npm's own check
would stop a tagless beta only in the publish job, after the approval, and
would not stop a beta tagged `latest` at all. The verify job's dist-tag
check is what covers both cases, before the approval is requested. Trusted
publishing also requires a GitHub-hosted runner and, for automatic
provenance, a public repository publishing a public package — all true here.

The package has no runtime dependency and no peer: it exports exactly `.`,
`./validate`, `./contract`, and `./codec`, and no shipped module imports
`@icp-sdk/core`. The smoke asserts all of that — the export map and the
absence of any dependency field, a consumer of every subpath compiling and
executing with no `@icp-sdk/core` installed, and each subpath 0.2.0 exported
but this package no longer does (`./actor`, `./transport-icp`, `./forms`,
`./labels`) failing to resolve, at runtime with
`ERR_PACKAGE_PATH_NOT_EXPORTED` and at compile time with `TS2307`.

The package versions independently of the crate (pre-1.0). Bump
`ts/package.json` in an ordinary reviewed PR; state in that PR's body which
`meant` generator version the release pairs with, and record the pair
in the npm release notes, `.github/release-notes/npm/schema/<version>.md`
(the convention, and why npm notes never sit at that directory's top level,
is in [its README](../.github/release-notes/README.md)).

Between releases, changes accumulate in an `## Unreleased` section at the
top of `ts/CHANGELOG.md`. Release prep, in that same version-bump PR, renames
it to `## <version> — <YYYY-MM-DD>` and adds the pairing line, leaving no
`## Unreleased` section behind. The rename is what re-arms the packaged-
artifact gate's measured-number check: while an `## Unreleased` section
exists, `verify_npm_package.py` treats the tree as development past the
packed version and does not compare figures the released entry states (such
as the `schema.d.ts` line count) against the artifact, because that entry
measured the artifact it shipped, not the one a later PR packs. Once the
section is renamed, every figure the entry being released states must match
the artifact exactly, and the gate refuses a stale one.

## npm: `@meantjs/cli`

The second package of the pair (the name `@candid-core/cli` recorded with
owner sign-off on issue #153, per the #106 precedent; `@meantjs/cli`, with
the command `meant`, from 0.5.0, issue #306), publishing from
`crates/meant-wasm/npm` through
[`.github/workflows/npm-release-cli.yml`](../.github/workflows/npm-release-cli.yml)
— a faithful mirror of `npm-release.yml`: dispatch-only `{commit, version,
dist-tag}` with the optional `stable-off-latest`, `accept-downstream-failure`
and `downstream-ref`, the same downstream check, the same input shape checks
and dist-tag guard, the same ancestor-of-main requirement, the same
protected `npm-publish` environment whose reviewers the verify job confirms
exist, and OIDC trusted publishing with `--provenance`. Everything in the
schema package's section above applies unchanged — the once-per-name
prerequisites, the manual bootstrap first publish (run from
`crates/meant-wasm/npm`, with `npm run build` building the wasm), and
the trusted-publisher configuration with **workflow filename
`npm-release-cli.yml`**.

The packaged-consumer verification is this package's own,
[`verify_npm_cli_package.py`](../tests/fixtures/packaging/verify_npm_cli_package.py):
what the tarball actually ships, that the wasm is in it and is a real
artifact, that it installs exactly one command, `meant`, and that a clean
consumer can install it, run `gen` end to end through that command, and
compile against the `@meantjs/schema` peer it declares — with no DOM lib,
which is the shape a Node consumer of a CLI actually uses. It runs in the
release verify job *and* on every pull request through the `wasm CLI`
workflow, so its first execution is never the dispatch itself.

Two differences, both because the artifact embeds a wasm build:

1. The verify and publish jobs build with the exact-pinned release toolchain
   (`RELEASE_TOOLCHAIN` from `tests/fixtures/packaging/release-tools.env`)
   plus the pinned `wasm-pack` 0.14.0 — never the rolling `stable` of
   ordinary CI — and `wasm-opt` is deliberately off, so the published bytes
   are a pure function of those two pins.
2. The version pairing is a **revision** pairing: the package embeds
   `meant` and the unpublishable `meant-ts` generator from the
   dispatched commit itself. `npm/CHANGELOG.md` names the embedded
   `meant` version per release, and the release record names the exact
   SHA; the `wasm CLI` workflow's parity gates are what make that pairing a
   verified property rather than a claim.

The name's first publish was the owner's explicit act, per the standing
release discipline: the once-per-name bootstrap above, then the trusted
publisher, then a dispatch of this workflow like any other.

## npm: the downstream check

Both npm release workflows run a `downstream` job beside `verify`:
[`downstream.yml`](../.github/workflows/downstream.yml), which builds
B3Pay/ic-reactor against the two tarballs the dispatched commit would publish
instead of the releases ic-reactor pins. The publish job needs it, so the
`npm-publish` approval is requested only once it passes. The work is
[`verify_downstream.py`](../tests/fixtures/packaging/verify_downstream.py),
taken from the ref the workflow runs from (`main`), not from the commit being
released: a release from a commit older than the check still gets it, and the
check that judges a release is the reviewed one.

1. It packs `@meantjs/schema` and `@meantjs/cli` from the commit, both
   of them whichever package is being released, because the pair releases
   from one commit. The toolchains are the release workflows' pins.
2. It regenerates every module ic-reactor checks in with that CLI and compares
   the result with the checked-in bytes. A module is a `.ts` file whose first
   line is the generator's header, and its source is either the
   `meant gen` script of its package (each example's `gen`) or the
   `.did` of the same name beside it (`packages/core/tests/fixtures`,
   `scripts/check-snippets/app/generated`). A module with no source is listed
   and not regenerated, and modules outside ic-reactor's pnpm workspace (its
   `evals/`) are listed and left out. ic-reactor's modules were written by the
   CLI it pins, so the drift covers every change since that release, not only
   the last one.
3. It repins ic-reactor to the tarballs' versions the way ic-reactor's own
   repin does: it writes them into `stack.json`, under the `meant` key, and
   runs `pnpm sync:stack`, which rewrites every pin of the pair, the
   vite-plugin's CLI version constant included. Then it installs the tarballs
   through `pnpm.overrides`, checks that every `@meantjs/schema` and
   `@meantjs/cli` the install links holds exactly
   the files of its tarball, and runs ic-reactor's `pnpm build`, `typecheck`,
   `test`, `typecheck:examples` and `check:snippets` against the regenerated
   modules. Every step runs even when an earlier one failed, so one run shows
   all of them.

The check fails on ic-reactor's side (the script's exit 1) when ic-reactor
cannot be checked out or its pnpm enabled, when a step fails (the repin
included), when the new CLI
refuses one of ic-reactor's `.did` files, when a `gen` script is anything but
a plain `meant gen <.did>... -o <dir>` (the regenerated set would be
a guess), when its `stack.json` has no `meant` pins (an ic-reactor that still
installs the `@candid-core` pair), or when the install would load other
bytes than the tarballs'. It
fails on Meant's side when a toolchain or the wasm does not build, when
the two packages cannot be built, packed or installed, when the packed CLI
writes another header than the one the script looks for (exit 2), or when the
script itself crashes (exit 3). It allows one registry link and reports it:
where a project depends on the CLI and not on the schema (the vite-plugin) and
the registry already has the schema's version (a release of the CLI alone),
pnpm resolves the CLI's optional `@meantjs/schema` peer from the registry,
because an override to a tarball is not a peer range. Only the CLI's own code
could load that copy, and the check reads the CLI's shipped JavaScript and
declarations to confirm that they name no `@meantjs/schema`.

ic-reactor pins stable releases only, and `pnpm sync:stack` refuses a
prerelease, so for a beta the repin step fails, on ic-reactor's side. The run
goes on against the tarballs, and the report shows what else a beta breaks:
the vite-plugin test that holds its CLI pin to the installed CLI fails with
it. A beta goes out over that with `accept-downstream-failure`, below, once
the report shows nothing else.

Drift does not fail it. A change here often means to change the generated
modules, and the repin in ic-reactor regenerates them anyway (its
CONTRIBUTING.md, "The Meant pins"). The report says which files moved.

The report is the job summary and the `downstream-report` artifact:
`summary.md`; `report.json`, with both tarballs' SHA-256, the ic-reactor
commit, and each step's exit code and time; `drift.diff`; and one log per
step. ic-reactor's `main` moves, so each run records the commit it built, and
a re-run can build another one.

The check runs ic-reactor's own code (its install, build and tests) in the
same job. The job holds a token that reads contents and no secret, so that
code cannot publish anything; the check does trust it not to forge its own
result. It takes away the runner's file commands (`GITHUB_ENV`, `GITHUB_PATH`,
`GITHUB_OUTPUT` and the rest) from every ic-reactor command, so those cannot
change what the job's later steps run or report.

### Proceeding past a downstream failure

Read the report first. A failure this release causes is fixed here, or in
ic-reactor before the repin, and not accepted. When the failure is
ic-reactor's own (its `main` is red without this change) or the release has to
go out anyway (a security fix), dispatch the workflow again with the same
inputs, `--field accept-downstream-failure=true`, and
`--field downstream-ref=<the ic-reactor commit the report names>`, so that the
new run builds the commit whose failure was read and not whatever `main` has
become since. Read that run's summary too before approving `npm-publish`. Its
downstream job passes with a warning, the summary says the failure was
accepted, and the run's name ends with "accepting a downstream failure", which
the runs list keeps. Say why in the release note's **Release record**.

Only a failure on ic-reactor's side can be accepted. The `verify` job's gates
and every failure on Meant's side (above) still stop the publish.

### Outside a release

The same workflow runs every Monday against `main`, so drift that merged shows
up before a release, and on any pull request that changes the check itself.
To see what a pull request does to ic-reactor while it is still in review,
dispatch the workflow with that pull request's head:

```bash
gh workflow run downstream.yml --field commit=<40-character SHA>
gh workflow run downstream.yml --field commit=<SHA> --field downstream-ref=<ic-reactor branch, tag or SHA>
```

A dispatch also takes `accept-failure`, the input a release passes on, so the
accepting path can be tried without a release.

Locally: build the wasm and run `npm ci` in the schema package, as for the
packaged-consumer gates, enable pnpm through corepack, and point the script at
a fresh clone:

```bash
git clone https://github.com/B3Pay/ic-reactor.git /tmp/ic-reactor
python3 tests/fixtures/packaging/verify_downstream.py \
  --downstream /tmp/ic-reactor --report /tmp/downstream-report
```

`--meant <path>` packs another tree than the script's own, as the
workflow does.

The script writes into the clone (the regenerated modules, the overrides, the
install), so it refuses a checkout with local changes: clone again for the
next run. Run it as a user that file permissions apply to. One of ic-reactor's
vite-plugin tests makes a directory read-only and expects a write into it to
fail, and a write by root succeeds.

## npm: a coordinated beta of the pair

The 0.3 beta line below was published under the names of the time,
`@candid-core/schema` and `@candid-core/cli`, which its commands and examples
keep. A beta of the renamed pair is the same procedure with
`@meantjs/schema`, `@meantjs/cli` and the command `meant`.

While `@candid-core/schema` changes shape for its downstream (the 0.3 line),
the two packages release as a pair of betas: `@candid-core/schema`
`0.3.0-beta.N` and `@candid-core/cli` `0.2.0-beta.N`, both under the `beta`
dist-tag, with `latest` left on the last stable versions. The CLI declares the
schema package as an optional peer at **exactly** the paired version, not a
range. That is the lockstep: a generated module needs the runtime release it
was generated for, so every schema beta forces a CLI beta that raises the
exact peer, even when the generator did not change. The schema package stays
0.x through ic-reactor's 4.0 release; 1.0 follows after a stability window.

### The version-bump pull request

One pull request carries both packages, because the CLI's packaging gate
installs the local schema tarball beside the CLI tarball and compiles against
it. A schema version the CLI's exact peer does not name fails that gate
either way, at one of two steps (both measured with npm 11.3.0, installing the
local schema tarball as the gate does). When the peer names a version the
registry does not hold, the install itself succeeds — the peer is optional, so
npm only warns `ERESOLVE overriding peer dependency` and leaves the schema
package out of the tree — and the gate fails compiling the consumer (`TS2307`
for `@candid-core/schema/contract`). A consumer cannot reach that case: beside
a schema version from the registry, npm warns the same way and then fails with
`ETARGET` for the missing peer version. When the peer names a
published version, such as the last beta, npm refuses the install with
`ERESOLVE could not resolve`. It contains, and contains only:

1. `crates/meant-ts/ts/package.json` and the two root entries of its
   `package-lock.json` at the schema beta; `crates/meant-wasm/npm/package.json`
   and the two root entries of its `package-lock.json` at the CLI beta, with
   `peerDependencies["@candid-core/schema"]` set to the schema beta exactly.
   `crates/meant-wasm/Cargo.toml`'s version is not the CLI's and is
   not bumped.
2. Both changelogs: `## Unreleased` renamed to `## <version> — <YYYY-MM-DD>`,
   the date being the day the dispatch is planned. The gates require a real
   date and refuse "prepared"; if the merge slips past that day, a commit
   correcting the date comes first, and that commit is the one dispatched. The
   entry is reconciled into one text for a reader upgrading from the last
   stable version: every **BREAKING** item kept, no per-PR "release ordering"
   notes left contradicting each other, and every measured figure re-measured
   (the rename re-arms `verify_npm_package.py`'s check of the `schema.d.ts`
   line count). The schema entry carries ``Pairs with `meant` X.``; the
   CLI entry carries ``Embeds `meant` X …``, where X is the root
   `Cargo.toml` version (the CLI gate compares the two).
3. When the tree's `meant` source has moved past the archive crates.io
   holds for X, but the change neither moves a Contract nor an identity of an
   input X accepts, no crate release is required first: the schema entry still
   pairs with X, because the documents it loads are X's, and the README's
   `cargo install meant --version X` (which the schema gate holds to the
   pairing) still installs a compiler whose output it loads. The CLI entry
   names X and says, in the same paragraph, what the embedded source has that
   X's archive does not; the release record names the SHA. A change that does
   move a Contract or an identity needs the crate released first, and both
   entries then pair with the new version.
4. The one-line compatibility non-goal, identical in both READMEs, both
   changelog entries and both release notes.
5. Release notes at `.github/release-notes/npm/schema/<version>.md` and
   `.github/release-notes/npm/cli/<version>.md`, each with the public-API diff
   against the previous release: the exported names of the shipped
   `dist/*.d.ts` (schema) and `lib/index.d.ts` plus the command grammar (CLI),
   every break marked. Build the baseline from the previous release's
   `gitHead` (`npm view <package>@<version> gitHead`) and confirm the rebuilt
   tarball's integrity equals `npm view <package>@<version> dist.integrity`
   before diffing against it.
6. The package READMEs, which ship in the tarballs, describing the beta they
   ship in, with `@beta` install lines and `--save-exact`.
7. The repository-side prose that the rename makes false the moment it merges
   (anything pointing at `## Unreleased`), and `website/check.mjs`'s
   `UNPUBLISHED_NPM_SPECS` naming each prepared version and the `beta` tag
   while the tag does not exist on the registry, so no page offers a copyable
   line that resolves to nothing. Pages say in prose what the line will be.
   For a package the registry already holds, `PUBLISHED_WHILE_PREPARED`
   names the release its install and npx blocks keep selecting until the
   publish, because `website/check.mjs` otherwise holds every pinned
   `@meantjs/…@<version>` in a block to the version in `package.json`.

### Dispatch, schema first

After the merge, from the merge commit (`git rev-parse origin/main`), the owner
dispatches the schema package first, because the CLI's peer must exist before
a consumer can install the CLI:

```bash
gh workflow run npm-release.yml \
  --field commit=<merge SHA> --field version=0.3.0-beta.1 --field dist-tag=beta
# approve npm-publish once the verify and downstream jobs are green, then:
gh workflow run npm-release-cli.yml \
  --field commit=<merge SHA> --field version=0.2.0-beta.1 --field dist-tag=beta
# approve npm-publish once the verify and downstream jobs are green
```

`stable-off-latest` stays unset (false) for a beta; the verify job refuses a
prerelease under `latest`, and refuses `stable-off-latest=true` with a
prerelease.

### Checking the install from the tag

Read-only, after each publish:

```bash
npm view @candid-core/schema dist-tags          # beta: 0.3.0-beta.1, latest unchanged
npm view @candid-core/schema@0.3.0-beta.1 gitHead dist.integrity
npm view @candid-core/cli dist-tags             # beta: 0.2.0-beta.1, latest unchanged
npm view @candid-core/cli@0.2.0-beta.1 peerDependencies gitHead

# a clean consumer, from the tag rather than from a tarball
cd "$(mktemp -d)" && npm init -y >/dev/null
npm install --save-exact @candid-core/schema@beta @candid-core/cli@beta
printf 'service : { ping : () -> () };\n' > s.did
npx candid-core-cli gen ./s.did -o out            # writes out/s.ts and out/s.envelope.json
npx candid-core-cli gen ./s.did -o out --check    # exit 0: a second run reproduces the bytes
```

`gitHead` must be the dispatched SHA; a plain `npm install @candid-core/schema`
in the same directory must still resolve `latest`.

### Publish day

Once both are on the registry (`npm view <package> dist-tags` shows them under
`beta`), a follow-up pull request turns what was prepared into what is
installable: the published specs leave `UNPUBLISHED_NPM_SPECS`, the prose
install lines on the website become checked blocks, the one release note per
TypeScript page (`NOTE_TITLE` in `website/check.mjs`, "Published as a beta"
from 0.3.0-beta.1 until the stable pair) says which beta the page describes
and that `latest` differs, the status page records the publish date and both
release runs, and each npm release note gains its release record (commit,
run, shasum, integrity, from `npm view`). Nothing in a tarball can change after the fact,
which is why the package READMEs carry their beta lines in the version-bump
pull request instead. For 0.3.0-beta.1 / 0.2.0-beta.1 this was the pull
request that closed #194.

### The next beta

The next round is the same pull request with N + 1: changes accumulate under
`## Unreleased` in both changelogs between rounds; the bump renames them to
`0.3.0-beta.N+1` and `0.2.0-beta.N+1` (the CLI gets a beta even if only the
schema changed, saying so in its entry), raises the exact peer, adds both
version specs to `UNPUBLISHED_NPM_SPECS`, and diffs the public API against
the previous beta. Dispatch order is again schema first.

### A stable release of the pair

A stable pair (`0.3.0` / `0.2.0`, the first) is the same pull request, items 1
to 7, with these differences:

- The versions carry no prerelease suffix, and the CLI's exact peer names the
  stable schema version.
- Each changelog entry is written for a reader upgrading from the last
  *stable* version (`0.2.0` / `0.1.0`), not from the previous beta. The beta
  entries stay as they were published: they are history, and they shipped in
  their own tarballs. The stable entry says that it and the beta entries
  below it are one upgrade, summarises every break between the last stable
  version and this one, and then lists, with each **BREAKING** item kept,
  what changed since the last beta.
- The public-API diff in the release notes is against the previous stable
  release, rebuilt from its `gitHead` as in item 5; a line says what moved
  since the last beta.
- The package READMEs describe the stable release with plain install lines,
  `npm install --save-exact @meantjs/schema` and
  `npm install --save-dev --save-exact @meantjs/cli`, and say what the
  previous stable version lacks.
- `UNPUBLISHED_NPM_SPECS` names the two exact versions only: `latest` and
  `beta` both resolve already.
- Both workflows are dispatched with `--field dist-tag=latest`, schema first,
  `stable-off-latest` unset. Afterwards `latest` names the stable pair and
  `beta` still names the last betas; nothing moves `beta`.
- The read-only checks after each publish are those of "Checking the install
  from the tag", with the stable versions: `npm view <package> dist-tags`
  shows `latest` at the stable pair and `beta` unmoved on the last betas, and
  the clean consumer installs with a plain
  `npm install --save-exact @meantjs/schema @meantjs/cli` (no
  `@beta`), which must resolve without `ERESOLVE`, then runs `gen` and
  `gen --check`.
- Between the two publishes, `latest` pairs the new schema with the previous
  stable CLI, whose peer does not admit it, so a plain install of both fails
  with `ERESOLVE could not resolve` (measured with npm 11.3.0, schema
  `0.3.0-beta.1` beside CLI `0.1.0`). A beta dispatch never opens that
  window, because `latest` does not move. The CLI workflow's verify job
  builds the schema tarball from the same commit and does not need it on the
  registry, so dispatch both workflows from the one commit up front and wait
  until both runs' verify and downstream jobs are green; then approve the
  schema's `npm-publish`,
  check its dist-tags, and approve the CLI's straight after. A CLI verify
  failure is then found before `latest` moves, and the window is the CLI's
  publish job alone. If the CLI's publish fails, either fix
  forward (a commit on `main`, the CLI dispatched from it, and both release
  notes corrected on publish day where they say both packages come from one
  commit), or put `latest` back by hand,
  `npm dist-tag add @meantjs/schema@<previous stable> latest`, with the
  interactive login of "Promoting to `latest`", until the CLI is out.
- On publish day the follow-up pull request empties `UNPUBLISHED_NPM_SPECS`,
  turns the prose install lines into blocks, and rewrites the release note on
  each TypeScript page (`NOTE_TITLE`), which until then says which beta the
  page describes. Since 0.3.0 / 0.2.0 its title is "Upgrading from an earlier
  release", and it says which stable release the page describes, how the
  previous stable release differs, and that `beta` still names the last
  betas. It also replaces every install and `npx` line that still names a
  beta (`@beta`, `@<schema>-beta.N`, `@<cli>-beta.N`) with the plain
  stable line: those keep working after the publish, so no check flags them,
  but they install the betas, which lack what the stable entries added. Find
  them with
  `git grep -n -E '(npm install|npx) [^<]*@(beta|[0-9.]+-beta\.[0-9]+)' -- README.md docs/interface-layer.md website/content`
  (the pages that carry them: `quickstart-typescript.html`, `packages.html`,
  `ts-overview.html`, `schema-from-contract.html`, `cli-npm.html`,
  `generator.html`, `interface-layer.html`, `migrating-from-0-2.html`,
  `status.html`, and the root `README.md`). And it rewrites the prose that
  says the site describes the `beta` dist-tag: `website/README.md` (the
  `NOTE_TITLE` paragraph), `_site.json` (the migration page's lead) and
  `interface-layer.html`.

If the merge slips past the date in the two changelog headings, a commit
correcting the date comes first and is the one dispatched, as for a beta.

### The next stable release of the pair

A stable pair after the first (`0.4.0` / `0.3.0` is the first such) is the
same pull request again, items 1 to 7 with the differences of the section
above, and these:

- No beta precedes it, so each changelog's `## Unreleased` section is renamed
  and becomes the whole entry, written for a reader upgrading from the
  previous stable pair: the pairing line, what an app on that pair has to do,
  and every break marked **BREAKING**. The CLI raises its exact peer even
  when the schema release breaks nothing, and a schema release that only adds
  API is still a minor (`^0.3.0` does not admit `0.4.0`), so the two stay in
  lockstep.
- The one-line non-goal of item 4 describes the release line that broke the
  API (`@candid-core/schema` 0.3 against 0.2). The READMEs and the new release
  notes keep it word for word, and the notes say it is that line's; a new
  changelog entry carries it only if that release breaks the API again,
  with a line of its own.
- The release notes say what an app on the previous pair does, step by step,
  besides the public-API diff against the previous stable release (item 5,
  rebuilt from its `gitHead`).
- If the step breaks anything for a user of the previous pair, a short
  migration page (`migrating-from-<previous minor>.html`, such as
  `migrating-from-0-3.html`) says what, with compiled before and after
  blocks where the compiler shows it, and is listed in `_site.json`.
- The site's notes (`NOTE_TITLE`) keep describing the published pair, which
  is what the install and `npx` blocks still select, and each gains one
  sentence: the repository is prepared as the next pair, not yet published,
  what the page shows that is new there, and a link to that migration page.
  Every passage that documents something new in the prepared pair says so
  where it does ("new in `0.3.0`"), and a section that is wholly new carries
  a note saying it is not yet published. A page outside `NOTE_PAGES` that
  shows something new says so inline.
- `UNPUBLISHED_NPM_SPECS` names the two exact versions only, as before.
- Dispatch, the window between the two publishes and the checks afterwards
  are the section above's, with the new versions.
- On publish day the follow-up pull request empties `UNPUBLISHED_NPM_SPECS`
  and `PUBLISHED_WHILE_PREPARED`, moves every pinned install and npx block to
  the new versions, rewrites each note so the new pair is the one published and the previous
  one is the release that differs, and rewrites every marker of the
  prepared pair: "not yet published", "prepared" and "does not hold yet",
  some of which wrap across a line break, so
  `git grep -n -E 'not yet|prepared|does not hold yet' -- README.md docs/interface-layer.md website/README.md website/content`
  is the search, not the phrase alone. It also lists a few lines that are
  not markers and stay (the pre-publish history on `decisions.html`, the
  bootstrap paragraph on `status.html`, the description of the two lists in
  `website/README.md`, and ordinary uses of "not yet"). The search does not
  find prose that names the previous pair as `latest`, as "the previous
  stable release" or only by its version numbers, without a marker. For
  0.4.0 / 0.3.0 those were the version table and the pre-1.0 warning on
  `packages.html`, the pre-1.0 warning on the home page, the "Published on
  npm" note on `cli-npm.html`, the registry table on `status.html`, the
  install paragraph of `migrating-from-0-2.html` and its lead in
  `_site.json`. For 0.5.0 / 0.4.0 they were also the lead and the install
  lines of every earlier migration page, which say what a plain install
  selects, the install paragraph of `interface-layer.html`, and the
  pinned `npx @candid-core/cli@<version>` lines, which
  `git grep -n '@candid-core/cli@' -- website/content` finds. Two more searches are read through, the second with the
  previous pair's versions (here 0.3.0 and 0.2.0):
  `git grep -n -E 'latest|previous stable' -- README.md docs/interface-layer.md website/README.md website/content`
  and
  `git grep -n -E '<code>0\.(2|3)\.0</code>|published <code>@(candid-core|meantjs)' -- README.md docs/interface-layer.md website/content`.
  Every hit the second one finds that says what the registry holds now, as
  a table row or a sentence like "the published `@candid-core/schema` is
  0.2.0", names the new pair. The pull request then turns the migration
  page's prose install lines into blocks, records the publish date and both
  runs on the status page, and appends each npm release note's **Release
  record**.

### A release of the CLI alone

When the generator and the schema runtime do not change, the CLI can release
without the schema: a compiler fix is one, since the CLI embeds `meant` from
the dispatched commit, as in `@meantjs/cli` `0.5.1`. The pull request
is items 1 to 7 above for the CLI only: its manifest and the two lock roots,
with the exact peer unchanged; a changelog entry dated the day the release is
dispatched (it ships in the tarball, so if that turns out to be another day,
a pull request moves the date first), written for a reader on the previous
release, that says what the embedded source has that the
crate archive does not and what the upgrade changes, measured against the
registry's tarball over the repository's tracked `.did` files; the package
README; the release note with the public-API diff; the prepared version in
`UNPUBLISHED_NPM_SPECS`, the published one in `PUBLISHED_WHILE_PREPARED`;
and one sentence, in each note that says what the repository builds of the
CLI, that it is prepared and not yet published. Only `npm-release-cli.yml` is
dispatched. Its downstream check still packs both packages from the commit;
where a project depends on the CLI alone, pnpm takes the schema peer from the
registry, the one registry link the check allows. ic-reactor's repin follows
the publish (its CONTRIBUTING.md, "The Meant pins").

On publish day the follow-up pull request empties both lists, moves every
pinned CLI install and `npx` block to the new version, and rewrites each
sentence above so the new release is the published one and the previous
release is the one that differs. It does the same to each note that names the
CLI's `latest` without such a sentence, and to the leads and install
paragraphs of the migration pages, which say what a plain install selects.
It records the run on the status page and appends the release note's
**Release record**, as for a pair. The wasm module records the paths of
the machine that builds it, those of the checkout and of the Cargo registry,
so no local pack reproduces the published module's bytes or size, even with
the pinned toolchain: a size the release note states for the new module is
the registry tarball's, read after the publish. For `0.5.1`, two local
builds with both pins, from checkouts at different paths, gave 1 959 468
bytes (the size the prepared note stated) and 1 959 946, and the registry's
module is 1 959 854.

### Promoting to `latest`

The supported way to move `latest` is a stable release through the workflows
(`0.3.0` with `dist-tag=latest`, above). Pointing `latest` at an already-published
version by hand, a beta included, is the owner's act outside the workflows,
with an interactive login exactly as for the bootstrap:

```bash
npm login                                             # interactive, 2FA
npm dist-tag add @meantjs/schema@<schema-version> latest
npm dist-tag add @meantjs/cli@<cli-version> latest   # the CLI that pairs with it
npm dist-tag rm @meantjs/schema beta              # only if the tag should go
npm dist-tag rm @meantjs/cli beta                 # likewise
npm view @meantjs/schema dist-tags
npm view @meantjs/cli dist-tags
npm logout
```

Both packages move in the one login, schema first. Moving only the schema
leaves `latest` on a CLI whose peer range does not admit it: a plain install
of both then pairs the new schema with the old CLI, and npm refuses it with
`ERESOLVE could not resolve` (measured with npm 11.3.0). `<cli-version>`
is the CLI release whose exact peer is `<schema-version>`.

No guard checks this path: `npm dist-tag add` will point `latest` at a
prerelease, which makes a plain `npm install` resolve a beta.

## npm: renaming a package

npm cannot rename a package: a new name is a new package, with its own
versions, dist-tags and trusted publisher, and the old name keeps every
version it published. The pair is renamed once, from `@candid-core/schema`
and `@candid-core/cli` to `@meantjs/schema` and `@meantjs/cli`, with the
command `candid-core-cli` becoming `meant` (issue #306), in this order:

1. A version-bump pull request like any other
   ([the version-bump pull request](#the-version-bump-pull-request), with
   the differences of [a stable release of the pair](#a-stable-release-of-the-pair)),
   which also changes the `name` in both manifests and their lockfiles, the
   CLI's `bin` and exact peer, the import and header the generator writes
   (so the goldens), and the names the packaging gates and the downstream
   check expect. The new versions continue the old lines, 0.6.0 and 0.5.0,
   because the generated modules change: the same numbers would name
   different artifacts under the two names.
2. After the merge, the owner's first publish of each new name by hand,
   [as above](#the-first-publish-of-a-new-package-is-manual-once), from the
   merge commit; then a trusted publisher for each, `npm-release.yml` for the
   schema and `npm-release-cli.yml` for the CLI. npm drops a new trusted
   publisher that no publish uses within 48 hours, so each is added right
   before its dispatch. On 2026-11-01 each new name also gained a
   `0.0.0-stage` version a minute before its bootstrap, as the five profile
   packages' names did on 2026-10-28: two files, no code, the description
   "Temporary package placeholder for staged publishing", and no dist-tag.
   Its cause is open; it is inert.
3. Both releases, dispatched from the merge commit, schema first, as for any
   stable pair. The downstream check builds ic-reactor's repin branch, which
   installs the new names (`--field downstream-ref=<that branch>`): until it
   merges, ic-reactor's `main` installs the old pair, so a run against `main`
   fails on ic-reactor's side, at the repin. On 2026-11-01 the first attempt
   of both publish jobs got `E404 Not Found` on its `PUT` and published
   nothing, and a re-run of each failed job published. npm checks a trusted
   publisher only at publish, so after an E404 compare its fields with
   [the table above](#the-first-publish-of-a-new-package-is-manual-once)
   before re-running.
4. The publish-day pull request, as for any release, which here also moves
   the pages to the new names. Until then the site and the root README
   teach the published pair, and only generated modules show the new header
   and import. That pull request turns every install line, import and
   `candid-core-cli` command on the site and in the root README to the new
   names (`git grep -n -E '@candid-core/|candid-core-cli' -- README.md website/content`
   lists them; the migration pages' history stays), gives the two blocks
   that quote the schema README, on `quickstart-typescript.html` and
   `schema-codec.html`, their `data-file` back, drops the old names from
   `PAIR_NAMES` in `website/snippets.mjs`, empties `UNPUBLISHED_NPM` in
   `website/check.mjs`, and rewords what says "the `@meantjs` packages" of
   the five profile packages alone (`git grep -n '@meantjs' -- website/content`),
   since the scope then holds seven.
5. Once ic-reactor has released on the new pair, the owner deprecates the old
   names, with the interactive login of "Promoting to `latest`":

   ```bash
   npm deprecate "@candid-core/schema@*" "Renamed to @meantjs/schema"
   npm deprecate "@candid-core/cli@*" "Renamed to @meantjs/cli, whose command is meant"
   ```

   A deprecation only warns at install: every version stays installable. The
   `@candid-core` scope stays registered, so nobody else can publish under
   it.

   Done on 2026-11-02. It waited for the five profile packages as well as
   ic-reactor 4.1.0: `@meantjs/profile` and `@meantjs/consent` 0.7.0 still
   depended on the old pair, and 0.8.0, published the same day, moved them
   to the new one. `npm view` then showed the message on all eight versions
   of `@candid-core/schema` and all six of `@candid-core/cli`.

## Moving the repository

This repository was `candid-core` under the `b3hr4d` account until
2026-10-28, when the owner moved it to the B3Pay organization. GitHub's name
for it is `B3Pay/Meant`, capital M included. The workflows read the
repository from `github.repository`, so a move changes nothing in them, but
it breaks every trust that names the old owner and name, and only the owner
can renew those:

- **Trusted publishers.** crates.io and npm accept a workflow's OIDC identity
  only from the owner, repository, workflow file and environment a trusted
  publisher names, so one configured under the old name refuses the next
  publish. Configure each with the owner and name exactly as GitHub spells
  them, `B3Pay` and `Meant`, and remove the ones that name the old
  repository:
  - crates.io: `meant`, with `release.yml` and the `crates-io` environment.
    Its 0.1.0 was published by hand, as the first version of a name has to
    be, so it may have no trusted publisher yet; `candid-core`'s named the
    old repository.
  - npm: `@meantjs/schema` with `npm-release.yml`, and `@meantjs/cli`
    with `npm-release-cli.yml`, both with the `npm-publish` environment (the
    names were `@candid-core/schema` and `@candid-core/cli` at the move).
- **Provenance.** npm compares the `repository.url` of a package published
  with `--provenance` with the repository that signed the provenance, and
  refuses a mismatch with E422. Both `package.json` files name
  `git+https://github.com/B3Pay/Meant.git`, spelled as GitHub spells it.
- **Environments.** `release-tag`, `crates-io`, `github-release` and
  `npm-publish` moved with the repository. Check that each still requires the
  owner's review: an environment without required reviewers is not a gate
  ([§7](#7-authorized-mutation)), and the npm verify jobs refuse to go on
  without one.
- **The site's first address**, `b3hr4d.github.io/candid-core/`, was this
  repository's Pages site and answers 404 after the move. Nothing had been
  announced there, so nothing keeps it (`website/README.md`, Publishing).
  Never create a repository named `candid-core` under `b3hr4d`: GitHub would
  then stop redirecting the old repository address here.
