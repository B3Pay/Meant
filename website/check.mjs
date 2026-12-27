#!/usr/bin/env node
/* Documentation gates.
 *
 * Zero dependencies. Run after build.mjs:
 *
 *   node website/check.mjs
 *
 * Everything here failed in a draft at least once, which is the bar for a
 * check earning its place. The checks are deliberately mechanical: they catch
 * the class of mistake a writer cannot see by re-reading their own page.
 */

import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSnippets } from "./snippets.mjs";
import { CHAINS, CLAIMS, EFFECTS, LAYERS, MeantChains, OUTCOMES, chainOptions, chainTags, renderChain } from "./components.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CONTENT = join(HERE, "content");
const DIST = (() => {
  const at = process.argv.indexOf("--dist");
  return at > -1 ? resolve(process.argv[at + 1]) : join(HERE, "dist");
})();

const failures = [];
const fail = (page, message) => failures.push({ page, message });

const site = JSON.parse(await readFile(join(CONTENT, "_site.json"), "utf8"));

/* The crate version the pages must agree with, read from the manifest rather
 * than repeated here, so a release makes every stale dependency line in the
 * documentation fail on the next run instead of quietly lying. */
const manifest = await readFile(join(HERE, "..", "Cargo.toml"), "utf8");
const CRATE_VERSION = (manifest.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
if (!CRATE_VERSION) throw new Error("could not read the crate version from Cargo.toml");

/* The crates a page may show a dependency line for, each with the version its
 * own manifest holds, read the same way. `meant` is the root package (it was
 * `candid-core` until the rename, so a `candid-core` line is refused outright
 * below); `meant-format` versions on its own. */
/* Exact while pre-1.0, not only while a prerelease: any 0.x release may break,
 * so the pages pin `=0.1.0` as they pinned the betas (issue #259). */
const requirementFor = (version) =>
  version.includes("-") || version.startsWith("0.") ? `=${version}` : version;
const CRATES = [
  { name: "meant", version: CRATE_VERSION },
  {
    name: "meant-format",
    version: ((await readFile(join(ROOT, "crates", "meant-format", "Cargo.toml"), "utf8")).match(
      /^version\s*=\s*"([^"]+)"/m,
    ) || [])[1],
  },
];
for (const crate of CRATES) {
  if (!crate.version) throw new Error(`could not read the ${crate.name} version from its Cargo.toml`);
  crate.requirement = requirementFor(crate.version);
}

/* Crate versions a manifest holds that crates.io does not yet: a release
 * prepared on main before its publish. A dependency line or a `cargo add` for
 * one cannot resolve, so it is refused in a code block, as UNPUBLISHED_NPM_SPECS
 * refuses the npm equivalent. The publish removes the entry. */
// Emptied when meant-format 0.2.0 was published on 2026-10-29. The rule
// stays, so the next prepared crate version is one entry away.
const UNPUBLISHED_CRATES = [];

/* The @meantjs packages and the version each releases under, read from their
 * package.json files: an install line naming another version would install a
 * different surface from the one the page describes. The five profile packages
 * release together under one version; the pair, `@meantjs/schema` and
 * `@meantjs/cli` (`@candid-core/schema` and `@candid-core/cli` through 0.5.0
 * and 0.4.0, issue #306), each under its own. */
const MEANTJS_PACKAGES = {};
for (const dir of [
  join("profile", "packages", "resolver"),
  join("profile", "packages", "format"),
  join("profile", "packages", "consent"),
  join("profile", "packages", "tools"),
  join("profile", "packages", "reconcile"),
  join("crates", "meant-ts", "ts"),
  join("crates", "meant-wasm", "npm"),
]) {
  const manifest = JSON.parse(await readFile(join(ROOT, dir, "package.json"), "utf8"));
  MEANTJS_PACKAGES[manifest.name] = manifest.version;
}

/* Every diagnostic code a page may show with <diag>: the codes the profile
 * spec, the profile packages and meant-format define. A code that is in none
 * of them was invented by the page. */
const CODE_SOURCES = [
  join(ROOT, "profile", "docs"),
  join(ROOT, "profile", "packages", "resolver", "src"),
  join(ROOT, "profile", "packages", "format", "src"),
  join(ROOT, "profile", "packages", "consent", "src"),
  join(ROOT, "profile", "packages", "tools", "src"),
  join(ROOT, "profile", "packages", "reconcile", "src"),
  join(ROOT, "crates", "meant-format", "src"),
];
const KNOWN_CODES = new Set();
for (const dir of CODE_SOURCES) {
  for (const entry of await readdir(dir, { recursive: true })) {
    if (!/\.(md|mjs|mts|rs)$/.test(entry)) continue;
    const text = await readFile(join(dir, entry), "utf8");
    for (const match of text.matchAll(/\b[EWI]_[A-Z0-9]+(?:_[A-Z0-9]+)*\b/g)) KNOWN_CODES.add(match[0]);
  }
}
const slugs = new Set(site.sections.flatMap((section) => section.pages.map((page) => page.slug)));
for (const section of site.sections) {
  for (const holder of [section, ...section.pages]) {
    if (holder.layer !== undefined && !LAYERS[holder.layer]) {
      fail("_site.json", `"${holder.slug || section.title}" has layer "${holder.layer}"; it is one of ${Object.keys(LAYERS).join(", ")}`);
    }
  }
}

/* Commands and dependency lines that must never appear in a CODE BLOCK.
 *
 * These are checked against <pre> content only, not prose. A page is expected
 * to *discuss* the broken spellings — explaining that a caret requirement
 * selects nothing is exactly the right thing for a page to do. What must never
 * appear is a copyable line that does not work.
 */
/* npm names this repository has prepared but not published.
 *
 * A list rather than a hardcoded pattern, for the same reason CRATE_VERSION is
 * read out of Cargo.toml above: publishing a name should be one edit in one
 * place, not a hunt for regexes. Emptying this list is what a first publish
 * does here; adding to it is what preparing the next package does.
 *
 * Both spellings a reader can copy are refused: the install line and the bare
 * import specifier. The import form matters as much — a `<pre data-lang="js">`
 * block importing an unpublished name is exactly as broken as an `npm i` line
 * for it, and is the form this page had while the earlier pattern only looked
 * for installs.
 */
// Emptied when the pair's new names, `@meantjs/schema` 0.6.0 and
// `@meantjs/cli` 0.5.0, were published under `latest` on 2026-11-01
// (issue #306), as it was by the first publish of `@candid-core/cli`. The rule
// stays, so the next prepared name is one entry away. The owner's placeholder,
// `0.0.0-bootstrap` under the `bootstrap` tag, is not a release, so a name
// stays here until its first release is on `latest`.
const UNPUBLISHED_NPM = [];

/* The header line every generated module opens with, read from a golden the
 * generator's tests hold to its output. A block that opens with it is the
 * generator's output, not code a reader writes, so the import rule above does
 * not apply to it: its import is whatever the generator in this repository
 * writes, which is the prepared name while a rename is prepared. Install lines
 * get no such exemption. */
const GENERATED_HEADER = (
  await readFile(join(ROOT, "crates", "meant-ts", "tests", "goldens", "ledger.ts"), "utf8")
).split("\n")[0];
if (!GENERATED_HEADER.startsWith("// Generated by ")) {
  throw new Error(`could not read the generated header from the ledger golden: ${JSON.stringify(GENERATED_HEADER)}`);
}

const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const unpublishedRules = UNPUBLISHED_NPM.flatMap((name) => [
  {
    pattern: new RegExp(
      `(npm\\s+(i|install|exec)|npx|bunx|pnpm\\s+(add|dlx)|yarn\\s+add)\\s+(-\\S+\\s+)*${escapeRe(name)}\\b`,
    ),
    message: `install/npx line for ${name}, which is not published on npm`,
  },
  {
    /* Both spellings that reach a module specifier: `import x from "n"` and
     * the side-effect form `import "n"`, which carries no `from` at all. The
     * optional parenthesis also catches a dynamic `import("n")`. */
    pattern: new RegExp(
      `(from|import)\\s*\\(?\\s*["']${escapeRe(name)}(/[^"']*)?["']`,
    ),
    message: `import of ${name}, which is not published on npm`,
    skipsGenerated: true,
  },
]);

/* Versions and dist-tags of published names that the registry does not hold
 * yet: a release prepared on `main` before its dispatch. The name resolves, so
 * the rules above cannot see the problem, but `@meantjs/schema@beta`
 * resolves to nothing until a beta is published under that tag, and an exact
 * prepared version is a 404. The same two spellings are refused, in code
 * blocks only, so a page can still say in prose what the line will be. The
 * publish-day change empties this list and turns that prose into blocks. */
// Emptied when @candid-core/schema 0.5.0 and @candid-core/cli 0.4.0 were
// published under `latest` on 2026-10-27, as it was for 0.4.0 / 0.3.0 before
// them, and again when `@meantjs/cli@0.5.1`, prepared alone, was published
// under `latest` on 2026-11-06. Each version-bump pull request adds its
// prepared versions back until their own publish. The renamed pair's,
// `@meantjs/schema@0.6.0` and `@meantjs/cli@0.5.0`, needed no entry:
// UNPUBLISHED_NPM refused every line that named either package until their
// publish on 2026-11-01. `@meantjs/cli@0.5.2` is prepared alone, as 0.5.1 was:
// its peer stays `@meantjs/schema` 0.6.0, which the registry holds.
const UNPUBLISHED_NPM_SPECS = ["@meantjs/cli@0.5.2"];

/* While a package's version is prepared (its spec is in UNPUBLISHED_NPM_SPECS),
 * the pages keep describing the release the registry holds, and their install
 * and npx blocks keep selecting it: this names that release. The publish-day
 * change empties it with the list above. Emptied when `@meantjs/cli` 0.5.1
 * was published on 2026-11-06, after naming 0.5.0 while it was prepared. */
const PUBLISHED_WHILE_PREPARED = { "@meantjs/cli": "0.5.1" };

const unpublishedSpecRules = UNPUBLISHED_NPM_SPECS.map((spec) => ({
  /* The spec followed by anything that cannot continue a version or a tag, so
   * `@beta` does not also refuse a later `@beta-2` tag by prefix. */
  pattern: new RegExp(`${escapeRe(spec)}(?![\\w.+-])`),
  message: `${spec}, which the registry does not hold yet`,
}));

const FORBIDDEN_IN_CODE = [
  ...unpublishedRules,
  ...unpublishedSpecRules,
  /* The crate is `meant` now (the README's rename note): `use candid_core::`
   * no longer compiles, and `candid-core` on crates.io is the old name, frozen
   * at 0.1.0. The Contract format's own `candid-core` strings and the identity
   * prefixes are unchanged, and the `@candid-core/` npm names stay published;
   * these patterns touch none of them. */
  {
    pattern: /\bcandid_core::/,
    message: "`candid_core::`, the crate's old path; it is `meant::` since the rename",
  },
  {
    pattern: /\bcargo\s+(add|install)\s+candid-core\b/,
    message: "`cargo add`/`cargo install` of `candid-core`, the crate's old name; it is `meant`",
  },
  {
    pattern: /^[ \t]*candid-core\s*=/m,
    message: "a `candid-core` dependency line, the crate's old name; it is `meant`",
  },
];

/* Claims that must never appear in PROSE, wherever they appear. */
const FORBIDDEN_IN_PROSE = [
  {
    // The project forbids performance claims outright (issue #39).
    pattern:
      /\b(blazing|blazingly|lightning[- ]fast|zero[- ]cost|high[- ]performance|ultra[- ]fast)\b/i,
    message: "performance claim; this project does not make them",
  },
  {
    pattern: /\b(seamless(ly)?|effortless(ly)?|magical|supercharge[ds]?|game[- ]chang\w+)\b/i,
    message: "marketing filler",
  },
];

/* Words that are usually filler. Reported as warnings, not failures. */
const SOFT = [
  /\bsimply\b/i,
  /\bjust\s+(run|call|use|add|write)\b/i,
  /\bpowerful\b/i,
  /\bleverage\b/i,
  /\brobust\b/i,
];

/* The surface the site teaches is the one the repository builds. These names
 * belong to the surface 0.2.0 has and 0.3.0 (and the 0.3 beta before it, and
 * 0.4.0, `latest`, after it) does not, so they may be named only where the
 * change is the subject: the migration page, and the release history on the
 * status page. Anywhere else they would be prose or a snippet that teaches
 * something that no longer exists. The check reads prose and code alike,
 * because a page that shows `createActor` in a block teaches it as surely as
 * one that says so. */
const REMOVED_SURFACE = [
  /\bcreateActor\b/,
  /\bcallFunc\b/,
  /\bhttpTransport\b/,
  /\bHttpTransportOptions\b/,
  /\bActorError\b/,
  /\bPrincipalValue\b/,
  /\bDecodedPrincipal\b/,
  /\bformModel\b/,
  /\bformNodeAt\b/,
  /\bunrepresentable_option\b/,
  /\bUnrepresentableOption\b/,
  /@(candid-core|meantjs)\/schema\/(actor|transport-icp|forms|labels)\b/,
  /\.\/transport-icp\b/,
  /\.\/actor\b/,
  /\.\/forms\b/,
  /\.\/labels\b/,
];
const REMOVED_SURFACE_PAGES = new Set(["migrating-from-0-2", "status"]);

/* Pages that describe the schema runtime or the generator carry the one note
 * saying which release they describe (`latest`, 0.4.0 / 0.3.0), how the
 * previous stable releases (0.3.0 / 0.2.0, and 0.2.0 / 0.1.0 before them)
 * differ, and where to read what changed: the note links each migration page,
 * inside the callout itself. */
const NOTE_TITLE = "Upgrading from an earlier release";
const NOTE_RE = new RegExp(`<callout[^>]*title="${NOTE_TITLE}"`, "g");
const NOTE_BODY_RE = new RegExp(`<callout[^>]*title="${NOTE_TITLE}"[\\s\\S]*?<\\/callout>`);
const NOTE_LINKS = [
  "migrating-from-0-5.html",
  "migrating-from-0-4.html",
  "migrating-from-0-3.html",
  "migrating-from-0-2.html",
];
const NOTE_PAGES = new Set([
  "index",
  "quickstart-typescript",
  "packages",
  "ts-overview",
  "schema-builders",
  "schema-validation",
  "schema-codec",
  "schema-from-contract",
  "generator",
  "cli-npm",
  "reference-mapping",
  "reference-diagnostics",
  "status",
  "migrating-from-0-2",
]);

const warnings = [];
const anchorLinks = [];
const snippetPages = [];

for (const name of (await readdir(CONTENT)).filter((f) => f.endsWith(".html"))) {
  const page = `content/${name}`;
  const source = await readFile(join(CONTENT, name), "utf8");
  const isLanding = name === "index.html";

  /* --- document shape --- */
  if (/<!doctype|<html[\s>]|<body[\s>]|<head[\s>]/i.test(source)) {
    fail(page, "content files are body fragments; they must not contain a document shell");
  }
  if (!isLanding && /<h1[\s>]/i.test(source)) {
    fail(page, "the generator supplies <h1> from _site.json; remove it");
  }
  if (!slugs.has(name.replace(/\.html$/, ""))) {
    fail(page, "file is not listed in _site.json, so it is never built");
  }

  /* --- code blocks --- */
  for (const match of source.matchAll(/<pre([^>]*)>/g)) {
    if (!/data-lang="/.test(match[1])) fail(page, "a <pre> is missing data-lang");
  }
  const LANGS = new Set([
    "rust",
    "rs",
    "ts",
    "tsx",
    "js",
    "javascript",
    "typescript",
    "json",
    "bash",
    "sh",
    "shell",
    "console",
    "candid",
    "did",
    "toml",
    "text",
    "txt",
  ]);
  for (const match of source.matchAll(/<pre[^>]*data-lang="([^"]*)"/g)) {
    if (!LANGS.has(match[1])) fail(page, `unknown data-lang "${match[1]}"`);
  }

  /* --- callouts --- */
  for (const match of source.matchAll(/<callout([^>]*)>/g)) {
    const type = (match[1].match(/type="([^"]*)"/) || [, ""])[1];
    if (!["note", "tip", "warn", "danger"].includes(type)) {
      fail(page, `callout has unknown type "${type}"`);
    }
  }
  const opens = (source.match(/<callout[\s>]/g) || []).length;
  const closes = (source.match(/<\/callout>/g) || []).length;
  if (opens !== closes) fail(page, `unbalanced callout tags (${opens} open, ${closes} close)`);

  /* --- internal links --- */
  for (const match of source.matchAll(/href="(?!https?:|mailto:|#|\.\/)([^"#]+)(#[^"]*)?"/g)) {
    const target = match[1];
    if (!target.endsWith(".html")) {
      fail(page, `internal link "${target}" does not point at a .html page`);
      continue;
    }
    const slug = target.replace(/\.html$/, "");
    if (!slugs.has(slug)) {
      fail(page, `link to "${target}", which is not a page in _site.json`);
      continue;
    }
    if (match[2]) anchorLinks.push({ page, target: slug, anchor: match[2].slice(1) });
  }
  for (const match of source.matchAll(/href="#([^"]+)"/g)) {
    anchorLinks.push({ page, target: name.replace(/\.html$/, ""), anchor: match[1] });
  }

  /* --- root-absolute paths ---
   *
   * The site publishes to a subpath (b3pay.net/docs/meant/), so a
   * root-absolute reference resolves above the site root in production while
   * continuing to work on a local server rooted at "/". That asymmetry makes
   * it the one mistake local preview cannot catch, so it is a hard failure. */
  for (const match of source.matchAll(/\b(href|src)="(\/[^\/][^"]*)"/g)) {
    fail(
      page,
      `root-absolute ${match[1]}="${match[2]}"; the site is served from a subpath, so use a relative path`,
    );
  }

  /* --- prose --- */
  const prose = source.replace(/<pre[\s\S]*?<\/pre>/g, " ");
  const preBlocks = [...source.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)].map((m) => m[1]);
  const code = preBlocks.join("\n");
  const handwritten = preBlocks
    .filter((block) => block.trimStart().split("\n")[0].trim() !== GENERATED_HEADER)
    .join("\n");

  for (const rule of FORBIDDEN_IN_CODE) {
    const hit = (rule.skipsGenerated ? handwritten : code).match(rule.pattern);
    if (hit) fail(page, `${rule.message} — found ${JSON.stringify(hit[0].trim())}`);
  }

  /* --- crate dependency requirements ---
   *
   * An allowlist, not a blocklist, for the same reason Cargo.toml's `include`
   * is one: it decides which way a mistake falls. A blocklist of the caret
   * spellings someone thought of missed `candid-core = "0.1.0-beta.3"` — which
   * IS a caret requirement, because a bare string in a manifest means `^` —
   * along with the inline-table form and every other version entirely.
   *
   * While the crate version is a prerelease the `=` is mandatory, because a
   * caret requirement never selects a prerelease at all. Until 1.0 it stays
   * mandatory by policy, because a caret requirement would pull in a breaking
   * 0.x release. After 1.0 the plain requirement becomes the correct one and
   * this rule follows automatically.
   *
   * Scoped to manifest dependency lines on purpose. `cargo install --version
   * 0.1.0-beta.3` is NOT the same defect: cargo's manual states that a
   * `--version` without a requirement operator installs exactly that version
   * and is not treated as a caret requirement, unlike a dependency. */
  for (const crate of CRATES) {
    const lines = new RegExp(`^[ \\t]*${escapeRe(crate.name)}\\s*=\\s*(.+)$`, "gm");
    for (const match of code.matchAll(lines)) {
      const value = match[1].trim();
      const version = (value.match(/^"([^"]*)"/) ||
        value.match(/\bversion\s*=\s*"([^"]*)"/) ||
        [])[1];
      if (version === undefined) {
        fail(page, `${crate.name} dependency line with no readable version: ${JSON.stringify(value)}`);
      } else if (version !== crate.requirement) {
        fail(
          page,
          `${crate.name} dependency requirement ${JSON.stringify(version)}; it must be ${JSON.stringify(crate.requirement)}` +
            (crate.version.includes("-")
              ? " — a caret requirement never selects a prerelease"
              : crate.version.startsWith("0.")
                ? " — before 1.0 a caret requirement would take a breaking 0.x release"
                : ""),
        );
      } else if (UNPUBLISHED_CRATES.includes(`${crate.name}@${crate.version}`)) {
        fail(page, `${crate.name} ${crate.version} dependency line, but crates.io does not hold that version yet`);
      }
    }
    const adds = new RegExp(`\\bcargo\\s+add\\s+${escapeRe(crate.name)}(?:@(\\S+))?(?![\\w-])`, "g");
    for (const match of code.matchAll(adds)) {
      if (match[1] !== crate.requirement) {
        fail(
          page,
          `\`${match[0].trim()}\`; the requirement must be ${JSON.stringify(crate.requirement)} (\`cargo add ${crate.name}@${crate.requirement}\`)`,
        );
      } else if (UNPUBLISHED_CRATES.includes(`${crate.name}@${crate.version}`)) {
        fail(page, `\`${match[0].trim()}\`, but crates.io does not hold ${crate.name} ${crate.version} yet`);
      }
    }
    const installs = new RegExp(`\\bcargo\\s+install\\s+${escapeRe(crate.name)}\\b[^\\n]*?--version\\s+(\\S+)`, "g");
    for (const match of code.matchAll(installs)) {
      if (match[1] !== crate.version) {
        fail(page, `\`cargo install ${crate.name} --version ${match[1]}\`; the manifest holds ${crate.version}`);
      }
    }
  }

  /* --- @meantjs install lines name the version each package releases under,
   * or, while that version is prepared and not yet published, the release the
   * registry holds --- */
  for (const match of code.matchAll(/(@meantjs\/[a-z-]+)@([^\s"'`]+)/g)) {
    const expected = MEANTJS_PACKAGES[match[1]];
    const prepared = expected !== undefined && UNPUBLISHED_NPM_SPECS.includes(`${match[1]}@${expected}`);
    const published = PUBLISHED_WHILE_PREPARED[match[1]];
    if (!expected) fail(page, `${match[1]} is not one of the @meantjs packages this repository builds`);
    else if (prepared && published === undefined) {
      fail(page, `${match[1]}@${expected} is prepared, and PUBLISHED_WHILE_PREPARED names no release for its install lines`);
    } else if (prepared && match[2] !== published && match[2] !== expected) {
      fail(page, `${match[1]}@${match[2]}; ${expected} is prepared and not yet published, so install lines name ${published}`);
    } else if (!prepared && match[2] !== expected) {
      fail(page, `${match[1]}@${match[2]}; its package.json holds ${expected}`);
    }
  }

  /* --- the Meant components carry values they have --- */
  for (const match of source.matchAll(/<layer>([\s\S]*?)<\/layer>/g)) {
    if (!LAYERS[match[1].trim()]) fail(page, `<layer> "${match[1].trim()}" is not one of ${Object.keys(LAYERS).join(", ")}`);
  }
  for (const match of source.matchAll(/<outcome(?:[^>"]|"[^"]*")*>([\s\S]*?)<\/outcome>/g)) {
    if (!OUTCOMES.includes(match[1].trim())) fail(page, `<outcome> "${match[1].trim()}" is not one of ${OUTCOMES.join(", ")}`);
  }
  for (const match of source.matchAll(/<effect>([\s\S]*?)<\/effect>/g)) {
    if (!EFFECTS.includes(match[1].trim())) fail(page, `<effect> "${match[1].trim()}" is not one of ${EFFECTS.join(", ")}`);
  }
  for (const match of source.matchAll(/<consent(?:[^>"]|"[^"]*")*?\beffects="([^"]*)"/g)) {
    for (const effect of match[1].split(/\s+/).filter(Boolean)) {
      if (!EFFECTS.includes(effect)) fail(page, `<consent> effect "${effect}" is not one of ${EFFECTS.join(", ")}`);
    }
  }
  for (const match of source.matchAll(/<claim>([\s\S]*?)<\/claim>/g)) {
    if (!CLAIMS.includes(match[1].trim())) fail(page, `<claim> "${match[1].trim()}" is not one of ${CLAIMS.join(", ")}`);
  }
  for (const match of source.matchAll(/<diag(?:[^>"]|"[^"]*")*>([\s\S]*?)<\/diag>/g)) {
    const code = match[1].trim();
    if (!KNOWN_CODES.has(code)) {
      fail(page, `<diag> ${code} is defined nowhere in the profile spec, the profile packages or meant-format`);
    }
  }
  for (const match of source.matchAll(/<chain-switch((?:[^>"]|"[^"]*")*)>/g)) {
    const chains = ((match[1].match(/chains="([^"]*)"/) || [, "icp evm"])[1]).split(/\s+/);
    for (const chain of chains) {
      if (!CHAINS.some((known) => known.id === chain)) fail(page, `<chain-switch> chain "${chain}" is unknown`);
    }
  }
  for (const match of source.matchAll(/data-chain-panel="([^"]*)"/g)) {
    if (!CHAINS.some((known) => known.id === match[1])) fail(page, `data-chain-panel "${match[1]}" is not a chain`);
  }
  const panels = (source.match(/data-chain-panel="/g) || []).length;
  const switches = (source.match(/<chain-switch[\s>]/g) || []).length;
  if (panels && !switches) fail(page, "chain panels without a <chain-switch>: the reader could not choose one");

  /* --- the Meant Chains components carry the library's values, whole --- */
  const families = Object.keys(MeantChains.ChainBadge.families);
  for (const { tag, body } of chainTags(source)) {
    let options;
    try {
      options = chainOptions(body);
    } catch (error) {
      fail(page, `<${tag}> holds no JSON options: ${error.message}`);
      continue;
    }
    // The library writes whole addresses, digests and amounts; the component
    // shortens what it may and keeps the rest whole. A "…" in the JSON is a
    // value copied by hand.
    if (body.includes("…")) fail(page, `<${tag}> has a value shortened with "…": give the whole value, as @meantjs/consent returns it`);
    for (const effect of options.effects || []) {
      if (!EFFECTS.includes(effect)) fail(page, `<${tag}> effect "${effect}" is not one of ${EFFECTS.join(", ")}`);
    }
    const family = options.chain && options.chain.family;
    if (family !== undefined && !families.includes(family)) fail(page, `<${tag}> chain family "${family}" is not one of ${families.join(", ")}`);
    if (tag === "refusal-panel") {
      if (!MeantChains.RefusalPanel.codes[options.code]) {
        fail(page, `<refusal-panel> code ${options.code} is not a refusal the consent functions throw (${Object.keys(MeantChains.RefusalPanel.codes).join(", ")})`);
      } else if (!KNOWN_CODES.has(options.code)) {
        fail(page, `<refusal-panel> code ${options.code} is defined nowhere in the profile spec, the profile packages or meant-format`);
      }
    }
    try {
      renderChain(tag, body);
    } catch (error) {
      fail(page, `<${tag}> does not render: ${error.message}`);
    }
  }

  /* --- the removed surface, and the release note --- */
  const slug = name.replace(/\.html$/, "");
  snippetPages.push({ slug, source });
  if (!REMOVED_SURFACE_PAGES.has(slug)) {
    for (const pattern of REMOVED_SURFACE) {
      const hit = source.match(pattern);
      if (hit) {
        fail(
          page,
          `names ${JSON.stringify(hit[0])}, which 0.2.0 has and 0.3.0 removes; ` +
            "that belongs on the migration page, not here",
        );
      }
    }
  }
  if (NOTE_PAGES.has(slug)) {
    const notes = (source.match(NOTE_RE) || []).length;
    if (slug === "migrating-from-0-2") {
      if (notes !== 0) fail(page, "the migration page is the note; it must not carry another");
    } else if (notes !== 1) {
      fail(
        page,
        `must carry exactly one <callout title="${NOTE_TITLE}"> saying how the previous release differs (found ${notes})`,
      );
    } else {
      const note = source.match(NOTE_BODY_RE)[0];
      for (const href of NOTE_LINKS) {
        if (!note.includes(`href="${href}"`)) {
          fail(page, `the ${NOTE_TITLE} note must link ${href}`);
        }
      }
    }
  }
  for (const rule of FORBIDDEN_IN_PROSE) {
    const hit = prose.match(rule.pattern);
    if (hit) fail(page, `${rule.message} — found ${JSON.stringify(hit[0])}`);
  }
  for (const rule of SOFT) {
    const hit = prose.match(rule);
    if (hit) warnings.push(`${page}: soft filler ${JSON.stringify(hit[0])}`);
  }
}

/* --- the snippets: compiled against the tree, or excerpted verbatim --- */
const skipSnippets = process.argv.includes("--skip-snippets");
const snippets = await checkSnippets({
  pages: snippetPages,
  root: join(HERE, ".."),
  skipCompile: skipSnippets,
});
for (const problem of snippets.problems) fail(problem.page, problem.message);
if (skipSnippets) {
  warnings.push("snippets were not compiled (--skip-snippets); CI does not pass that flag");
}

/* --- every sitemap entry has a file --- */
for (const slug of slugs) {
  if (!existsSync(join(CONTENT, `${slug}.html`)))
    fail("_site.json", `lists "${slug}" but content/${slug}.html does not exist`);
}

/* --- the built output actually contains every page --- */
if (existsSync(DIST)) {
  for (const slug of slugs) {
    if (!existsSync(join(DIST, `${slug}.html`))) fail("dist", `${slug}.html was not built`);
  }

  /* --- anchors resolve ---
   *
   * Heading ids are generated by build.mjs, so this can only be checked
   * against dist/. A link to a heading that was renamed lands the reader at
   * the top of the page with no error, which is exactly the kind of rot
   * nobody notices. */
  const idsByPage = new Map();
  for (const slug of slugs) {
    const file = join(DIST, `${slug}.html`);
    if (!existsSync(file)) continue;
    const html = await readFile(file, "utf8");
    idsByPage.set(slug, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
  }
  for (const link of anchorLinks) {
    const ids = idsByPage.get(link.target);
    if (!ids) continue;
    if (!ids.has(decodeURIComponent(link.anchor))) {
      fail(
        link.page,
        `link to "${link.target}.html#${link.anchor}", but that page has no such heading`,
      );
    }
  }

  /* --- no root-absolute path in the built pages either ---
   *
   * The check above reads content/; the head, header and footer build.mjs
   * wraps each page in exist only in dist/. That is what B3Pay/ic-reactor
   * publishes under a subpath, as built (README, Publishing), so a
   * root-absolute reference here breaks the published site and nothing
   * else. */
  for (const slug of slugs) {
    const file = join(DIST, `${slug}.html`);
    if (!existsSync(file)) continue;
    const html = await readFile(file, "utf8");
    for (const match of html.matchAll(/\b(href|src|srcset)\s*=\s*["']?(\/(?!\/)[^"'\s>]*)/gi)) {
      fail(
        `dist/${slug}.html`,
        `root-absolute ${match[1]}="${match[2]}"; the site is served from a subpath, so build.mjs must emit a relative path`,
      );
    }
  }
}

if (warnings.length) {
  console.log(`${warnings.length} warning(s):`);
  for (const warning of warnings) console.log(`  ${warning}`);
  console.log("");
}

if (failures.length === 0) {
  const t = snippets.tally;
  console.log(
    `checks passed: ${slugs.size} pages; snippets: ${t.compiled} compiled, ${t.fails} proven stale ` +
      `(must not compile), ${t.excerpts} excerpts matched verbatim, ${t.unchecked.length} unchecked with a reason` +
      (t.unchecked.length ? ` (${t.unchecked.join(", ")})` : ""),
  );
  process.exit(0);
}

console.error(`${failures.length} failure(s):`);
for (const failure of failures) console.error(`  ${failure.page}: ${failure.message}`);
process.exit(1);
