// `text.pattern` in linear time (D-050): `linearPattern` gives the answer `RegExp.prototype.test` gives with the `u`
// flag, on hand-picked patterns and on random ones, and its work stays within twice its states times (code points + 1)
// on the shapes that make the engine's backtracking take exponential or high polynomial time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PATTERN_STATES, linearPattern } from "../src/pattern.mjs";

const native = (pattern, text) => new RegExp(pattern, "u").test(text);
// The specification's loop (RegExpBuiltinExec): the engine tries one code point boundary after another, sticky.
function specified(pattern, text) {
  const r = new RegExp(pattern, "uy");
  for (let i = 0; ; i += String.fromCodePoint(text.codePointAt(i)).length) {
    r.lastIndex = i;
    if (r.test(text)) return true;
    if (i >= text.length) return false;
  }
}
// V8 also tries an empty match inside a surrogate pair, where `\B` holds: `/\B/u.exec("a😀b").index` is 2. Nothing
// else can match there, so that is the one way its own `test` and the specification's loop part.
function insidePair(pattern, text) {
  const k = new RegExp(pattern, "u").exec(text)?.index;
  return k > 0 && k < text.length && /[\uD800-\uDBFF]/u.test(text[k - 1]) && /[\uDC00-\uDFFF]/u.test(text[k]);
}
// V8 14.6 (Node 26) misses an astral code point that a class before `$` must match: `/[^a]$/u.test("😀")` is false there,
// and true in V8 before it, in V8 15 and in the specification (nodejs/node issue 68197). Only an engine that has the bug
// may differ, only by missing a match, and only on a pattern with `$` and a text with an astral code point.
const MISSES_AT_END = !/[^a]$/u.test("😀");
const missedAtEnd = (pattern, text, answer) => MISSES_AT_END && answer && pattern.includes("$") && /[\u{10000}-\u{10FFFF}]/u.test(text);
const matcher = (pattern) => {
  const m = linearPattern(pattern);
  assert.ok(m.ok, `${pattern}: ${m.why}`);
  return m;
};
function agrees(m, pattern, text) {
  const answer = m.test(text);
  const where = `${JSON.stringify(pattern)} on ${JSON.stringify(text)}`;
  assert.equal(answer, specified(pattern, text), where);
  if (answer !== native(pattern, text)) {
    assert.ok(insidePair(pattern, text) || missedAtEnd(pattern, text, answer), `${where}: V8 answers otherwise, not inside a surrogate pair`);
  }
}

const TEXTS = ["", "a", "b", "ab", "ba", "aab", "abab", "aaaa", "A", "0", "1234", "_", "a1_b2", " ", "a b", "a-b", "-", "\n", "\r", "\u2028", "x\ny", "ab\n", "\na", "é", "aé", "😀", "a😀b", "😀😀", "\uD83D", "/", ".", "*", "\0", "\t", "]"];

const HAND = [
  // literals, anchors, and a match anywhere in the text
  "", "a", "ab", "^a", "a$", "^a$", "^$", "^", "$", "b^", "$a", "^ab$|^ba$",
  // \b and \B look at ASCII word characters with the `u` flag, and at the ends of the text
  "\\b", "\\B", "\\ba", "a\\b", "\\bab\\b", "\\B\\B", "^\\b", "\\b$", "é\\b", "\\b😀", "_\\b", "\\B$",
  // `.` stops at line terminators; an astral code point is one character
  ".", "^.$", "^..$", "^.*$", "^[^]*$", "^[\\s\\S]$",
  // classes, escapes and properties
  "[ab]", "^[^ab]$", "[]", "[^]", "^[a-z]+$", "[\\]a]", "[\\\\]", "[😀é]", "^[😀]$", "[^\\n]", "\\d", "\\D", "\\w", "\\W", "\\s", "\\S",
  "\\p{L}", "^\\P{L}$", "\\p{Lu}", "\\p{Script=Latin}", "\\x41", "\\u0061", "\\u{1F600}", "^\\uD83D\\uDE00$", "\\uD83D", "\\cJ", "\\0", "\\.", "\\*", "\\/", "\\t|\\n|\\r|\\v|\\f", "\\]", "-",
  // groups, captured or not, named; alternatives, empty ones too
  "(a)", "(?:a|b)", "(?<x>a)b", "a|", "|a", "(|a)b", "()", "(?:)", "((a)|b)+$", "^(?:(?:a|b)(?:a|))+$",
  // repeats, lazy or not, counted, around empty bodies and around assertions
  "a*", "^a*$", "^a+$", "^a?$", "^a*?$", "^a+?b", "^a??$", "^a{2}$", "^a{2,}$", "^a{1,3}$", "^a{1,3}?$", "^a{0}$", "^a{0,0}b$", "^(?:ab){2}$", "^(?:a|b){2,3}$",
  "^(?:)*$", "^(?:a*)*$", "^(?:a?)+b$", "^(?:\\b)+a", "^(?:$)*a", "(?:^)*a", "^(?:a|\\b)*$", "(?:\\B|b){2}a",
  // the shapes that backtrack, on short text
  "^(a|aa)+$", "^(a|a)*$", "^(?:a+)+$", "^\\w*\\w*\\w*$", "(x+x+)+y",
];

test("the answer RegExp.prototype.test gives, on hand-picked patterns", () => {
  // between two word characters an astral one leaves no place where `\B` holds, by the specification
  assert.equal(matcher("\\B").test("a😀b"), false);
  assert.equal(matcher("\\B").test("a😀😀b"), true);
  for (const pattern of HAND) {
    const m = matcher(pattern);
    for (const text of TEXTS) agrees(m, pattern, text);
  }
});

// A seeded generator (mulberry32), so a failure names a pattern and a text that fail again.
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ATOMS = ["a", "b", "a", "b", "é", "😀", "1", " ", ".", "\\w", "\\W", "\\d", "\\s", "\\S", "[ab]", "[^a]", "[a😀]", "[^]", "[]", "\\p{L}", "\\u{1F600}", "\\n", "\\."];
const ASSERTIONS = ["^", "$", "\\b", "\\B"];
const REPEATS = ["*", "+", "?", "{0}", "{1}", "{2}", "{0,2}", "{1,3}", "{2,}"];
const ALPHABET = ["a", "b", "a", "b", "é", "😀", "1", " ", "\n", "-", "A", "_"];

function randomPattern(rand) {
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  let names = 0;
  const alternatives = (depth) => {
    const n = rand() < 0.7 ? 1 : rand() < 0.7 ? 2 : 3;
    return Array.from({ length: n }, () => sequence(depth)).join("|");
  };
  const sequence = (depth) => {
    let out = "";
    for (let k = Math.floor(rand() * 4); k > 0; k--) {
      const r = rand();
      if (r < 0.15) {
        out += pick(ASSERTIONS);
        continue;
      }
      let item = r < 0.4 && depth < 3 ? `${pick(["(", "(?:", `(?<g${names++}>`])}${alternatives(depth + 1)})` : pick(ATOMS);
      if (rand() < 0.4) item += pick(REPEATS) + (rand() < 0.3 ? "?" : "");
      out += item;
    }
    return out;
  };
  return alternatives(0);
}

test("the answer RegExp.prototype.test gives, on 5 000 random patterns and 40 random texts each", () => {
  const rand = random(0x5eed);
  let compared = 0;
  for (let k = 0; k < 5000; k++) {
    const pattern = randomPattern(rand);
    const m = matcher(pattern);
    for (let j = 0; j < 40; j++) {
      const text = Array.from({ length: Math.floor(rand() * 7) }, () => ALPHABET[Math.floor(rand() * ALPHABET.length)]).join("");
      agrees(m, pattern, text);
      compared++;
    }
  }
  assert.equal(compared, 200_000);
});

test("an astral code point before `$` is matched, also on an engine that misses it", () => {
  for (const pattern of ["[^a]$", "[\\p{L}😀]$", "a[^a]$", "[^a]{1,3}$", "(?:x|[😀])$"]) assert.equal(matcher(pattern).test("a😀"), true, pattern);
  assert.equal(matcher("[^😀]$").test("a😀"), false);
});

test("the engine is asked about one code point at a time, never about the text", () => {
  const asked = [];
  const engine = RegExp.prototype.test;
  RegExp.prototype.test = function (s) {
    asked.push(String(s));
    return engine.call(this, s);
  };
  try {
    matcher("^(?:[a-z]+\\b ?)+$").test(`${"abc ".repeat(100)}😀`);
  } finally {
    RegExp.prototype.test = engine;
  }
  assert.ok(asked.length > 0);
  for (const s of asked) assert.equal(Array.from(s).length, 1, JSON.stringify(s));
});

test("the shapes that backtrack take at most twice states x (code points + 1) steps, on 1 024 code points", () => {
  const n = 1024;
  const a = "a".repeat(n);
  // the answers are worked out by hand: the engine itself would not finish the ones that fail
  const cases = [
    ["^(a|aa)+$", a, true],
    ["^(a|aa)+$", `${a.slice(1)}!`, false],
    ["^(a|a)*$", a, true],
    ["^(a|a)*$", `${a.slice(1)}!`, false],
    ["^(?:a+)+$", a, true],
    ["^(?:a+)+$", `${a.slice(1)}!`, false],
    [`^${"\\w*".repeat(8)}$`, a, true],
    [`^${"\\w*".repeat(8)}$`, `${a.slice(1)}!`, false],
    ["^(?:a?){24}a{24}$", a.slice(0, 48), true],
    ["^(?:a?){24}a{24}$", a, false],
    ["(?:x+x+)+y", "x".repeat(n), false],
    ["(?:x+x+)+y", `${"x".repeat(n - 1)}y`, true],
    ["^(?:.*,){12}$", ",".repeat(n), true],
    ["^(?:.*,){12}$", `${",".repeat(n - 1)}a`, false],
  ];
  for (const [pattern, text, expected] of cases) {
    const m = matcher(pattern);
    const { matched, steps } = m.run(text);
    assert.equal(matched, expected, pattern);
    assert.ok(steps <= 2 * m.states * (Array.from(text).length + 1), `${pattern}: ${steps} steps for ${m.states} states`);
  }
});

test("what it does not run, with the reason: back references, lookarounds, other groups, more states than the bound", () => {
  for (const [pattern, why] of [
    ["(a)\\1", /back reference/],
    ["(?<x>a)\\k<x>", /back reference/],
    ["(?=a)", /lookaround/],
    ["(?!a)", /lookaround/],
    ["(?<=a)b", /lookaround/],
    ["(?<!a)b", /lookaround/],
    ["(?i:a)", /group form/],
    [`a{${MAX_PATTERN_STATES + 1}}`, /more than 4096 states/],
    ["(?:a{100}){100}", /more than 4096 states/],
    ["a{4095}", /more than 4096 states/],
  ]) {
    const m = linearPattern(pattern);
    assert.equal(m.ok, false, pattern);
    assert.match(m.why, why, pattern);
  }
  assert.equal(matcher("a{4094}").states, MAX_PATTERN_STATES, "4 094 atoms, the repeat's start and the match");
});
