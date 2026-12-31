// A `text.pattern` run in linear time (D-050).
//
// A pattern is the profile author's code, run on text an agent wrote, and JavaScript's own engine backtracks: a
// pattern such as `^(a|aa)+$` or `^\w*\w*\w*\w*$` takes exponential or high polynomial time on a few dozen
// characters. This module answers what `new RegExp(pattern, "u").test(text)` answers, by following every way through
// the pattern at once (Thompson's construction and Pike's simulation, without captures): the work is at most twice the
// number of states times one more than the number of code points. Each test of one character is still the engine's
// own (`^(?:atom)$` with the `u` flag, on one code point), so what a class, an escape or `.` matches is exactly what it
// would have matched; only the way through the pattern is this module's.
//
// It tries code point boundaries only, as the specification's `RegExpBuiltinExec` does with the `u` flag. V8 also
// tries an empty match inside a surrogate pair, where `\B` holds: `/\B/u.test("a\u{1F600}b")` is true in V8, and false
// here as in the specification. V8 14.6 (Node 26) also misses an astral character that a class before `$` must match:
// `/[^a]$/u.test("\u{1F600}")` is false there (nodejs/node issue 68197), and true here; a pattern with a leading `^`, as
// every test of one character is, does not have that bug. The tests (test/pattern.test.mjs) find no other answer that
// differs.
//
// It runs what the `u` flag accepts except back references and lookarounds, which are not regular, and groups other
// than `( )`, `(?: )` and `(?<name> )`. A pattern outside that, or one whose counted repeats expand to more than
// MAX_PATTERN_STATES states, is refused with the reason.

/** The most states a pattern may expand to; the work of one test is at most twice this times (code points + 1). */
export const MAX_PATTERN_STATES = 4096;

const WORD = /^[A-Za-z0-9_]$/u; // `\w` with the `u` flag and no `i`: what `\b` looks at

class Refusal extends Error {}

/** Parse a pattern the `u` flag accepts into a tree of atoms, assertions, sequences, alternatives and repeats. */
function parse(p) {
  let i = 0;
  const atom = (src) => ({ t: "atom", src });
  function escape() {
    const c = p[i + 1];
    const take = (end) => {
      const node = atom(p.slice(i, end));
      i = end;
      return node;
    };
    if (c === "b" || c === "B") {
      i += 2;
      return { t: "assert", kind: c };
    }
    if (c === "k" || (c >= "1" && c <= "9")) throw new Refusal("the text pattern has a back reference");
    if (c === "p" || c === "P" || (c === "u" && p[i + 2] === "{")) return take(p.indexOf("}", i) + 1);
    if (c === "u") {
      // a lead and a trail surrogate written as two escapes are one code point with the `u` flag
      let end = i + 6;
      const lead = parseInt(p.slice(i + 2, i + 6), 16);
      if (lead >= 0xd800 && lead <= 0xdbff && /^\\u[0-9A-Fa-f]{4}/u.test(p.slice(end))) {
        const trail = parseInt(p.slice(end + 2, end + 6), 16);
        if (trail >= 0xdc00 && trail <= 0xdfff) end += 6;
      }
      return take(end);
    }
    if (c === "x") return take(i + 4);
    if (c === "c") return take(i + 3);
    return take(i + 2); // \0, \d \D \w \W \s \S, \t \n \v \f \r, an escaped syntax character or /
  }
  function charClass() {
    let j = i + 1;
    if (p[j] === "^") j++;
    while (p[j] !== "]") j += p[j] === "\\" ? 2 : 1; // with the `u` flag, `[` inside a class is a character
    const node = atom(p.slice(i, j + 1));
    i = j + 1;
    return node;
  }
  function group() {
    if (p[i + 1] === "?") {
      if (p[i + 2] === ":") i += 3;
      else if (p[i + 2] === "<" && p[i + 3] !== "=" && p[i + 3] !== "!") i = p.indexOf(">", i) + 1;
      else if (p[i + 2] === "=" || p[i + 2] === "!" || p[i + 2] === "<") throw new Refusal("the text pattern has a lookaround");
      else throw new Refusal("the text pattern has a group form the layer does not run");
    } else i += 1;
    const inner = alternatives();
    i += 1; // `)`
    return inner;
  }
  function term() {
    const c = p[i];
    if (c === "(") return group();
    if (c === "[") return charClass();
    if (c === "\\") return escape();
    if (c === "^" || c === "$") {
      i += 1;
      return { t: "assert", kind: c };
    }
    const cp = String.fromCodePoint(p.codePointAt(i));
    i += cp.length;
    return atom(cp === "." ? "." : cp.replace(/[\\^$.*+?()[\]{}|/]/u, "\\$&"));
  }
  function quantified() {
    const node = term();
    let min;
    let max;
    const c = p[i];
    if (c === "*" || c === "+" || c === "?") {
      [min, max] = c === "*" ? [0, Infinity] : c === "+" ? [1, Infinity] : [0, 1];
      i += 1;
    } else if (c === "{") {
      const m = /^\{(\d+)(,(\d*))?\}/u.exec(p.slice(i));
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[3] === "" ? Infinity : Number(m[3]);
      i += m[0].length;
    } else return node;
    if (p[i] === "?") i += 1; // lazy or greedy, the same answer to `test`
    if (min > MAX_PATTERN_STATES || (max !== Infinity && max > MAX_PATTERN_STATES)) {
      throw new Refusal(`the text pattern has more than ${MAX_PATTERN_STATES} states`);
    }
    return { t: "rep", body: node, min, max };
  }
  function sequence() {
    const items = [];
    while (i < p.length && p[i] !== "|" && p[i] !== ")") items.push(quantified());
    return { t: "seq", items };
  }
  function alternatives() {
    const alts = [sequence()];
    while (p[i] === "|") {
      i += 1;
      alts.push(sequence());
    }
    return alts.length === 1 ? alts[0] : { t: "alt", alts };
  }
  const tree = alternatives();
  if (i !== p.length) throw new Refusal("the text pattern is not an ECMAScript regular expression"); // unreachable once RegExp accepted it
  return tree;
}

/** States of the automaton: `atom` reads one code point, `assert` reads none, `split` goes every way, `match` ends. */
function build(tree) {
  const states = [];
  const atoms = new Map(); // atom source -> index
  const add = (state) => {
    if (states.length >= MAX_PATTERN_STATES) throw new Refusal(`the text pattern has more than ${MAX_PATTERN_STATES} states`);
    states.push(state);
    return states.length - 1;
  };
  // A fragment: its start state, and the exits still to be pointed at what follows ([state, index in `next`]).
  const patch = (exits, to) => {
    for (const [s, k] of exits) states[s].next[k] = to;
  };
  function frag(node) {
    switch (node.t) {
      case "atom": {
        if (!atoms.has(node.src)) atoms.set(node.src, atoms.size);
        const s = add({ kind: "atom", atom: atoms.get(node.src), next: [-1] });
        return { start: s, exits: [[s, 0]] };
      }
      case "assert": {
        const s = add({ kind: "assert", assert: node.kind, next: [-1] });
        return { start: s, exits: [[s, 0]] };
      }
      case "seq": {
        if (node.items.length === 0) {
          const s = add({ kind: "split", next: [-1] });
          return { start: s, exits: [[s, 0]] };
        }
        const parts = node.items.map(frag);
        for (let k = 1; k < parts.length; k++) patch(parts[k - 1].exits, parts[k].start);
        return { start: parts[0].start, exits: parts[parts.length - 1].exits };
      }
      case "alt": {
        const parts = node.alts.map(frag);
        const s = add({ kind: "split", next: parts.map((f) => f.start) });
        return { start: s, exits: parts.flatMap((f) => f.exits) };
      }
      case "rep": {
        // `min` copies, then either a loop or `max - min` optional copies, each a fresh copy of the body
        const s = add({ kind: "split", next: [-1] });
        let exits = [[s, 0]];
        for (let k = 0; k < node.min; k++) {
          const f = frag(node.body);
          patch(exits, f.start);
          exits = f.exits;
        }
        if (node.max === Infinity) {
          const loop = add({ kind: "split", next: [-1, -1] });
          patch(exits, loop);
          const f = frag(node.body);
          states[loop].next[0] = f.start;
          patch(f.exits, loop);
          return { start: s, exits: [[loop, 1]] };
        }
        const out = [];
        for (let k = node.min; k < node.max; k++) {
          const choice = add({ kind: "split", next: [-1, -1] });
          patch(exits, choice);
          out.push([choice, 1]);
          const f = frag(node.body);
          states[choice].next[0] = f.start;
          exits = f.exits;
        }
        return { start: s, exits: [...exits, ...out] };
      }
    }
  }
  const whole = frag(tree);
  const match = add({ kind: "match", next: [] });
  patch(whole.exits, match);
  const tests = [...atoms.keys()].map((src) => new RegExp(`^(?:${src})$`, "u"));
  return { states, start: whole.start, tests };
}

/**
 * The pattern as a matcher whose `test` answers what `RegExp.prototype.test` would, in linear time; or why it is not
 * run. `steps` is for tests: how many states one `test` visited.
 * @param {string} pattern  a pattern `new RegExp(pattern, "u")` accepts
 * @returns {{ ok: true, test: (text: string) => boolean, run: (text: string) => { matched: boolean, steps: number }, states: number } | { ok: false, why: string }}
 */
export function linearPattern(pattern) {
  let automaton;
  try {
    automaton = build(parse(pattern));
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, why: e.message };
    throw e;
  }
  const { states, start, tests } = automaton;
  function run(text) {
    const cps = Array.from(text);
    const n = cps.length;
    const seen = new Int32Array(states.length).fill(-1);
    const memo = tests.map(() => new Map());
    const matches = (atom, ch) => {
      let hit = memo[atom].get(ch);
      if (hit === undefined) memo[atom].set(ch, (hit = tests[atom].test(ch)));
      return hit;
    };
    const word = (k) => k >= 0 && k < n && WORD.test(cps[k]);
    const holds = (kind, pos) =>
      kind === "^" ? pos === 0 : kind === "$" ? pos === n : (word(pos - 1) !== word(pos)) === (kind === "b");
    let steps = 0;
    // Every state reachable from `s` at `pos` without reading: atoms go on `list`; true when `match` is reached.
    const close = (s, pos, list) => {
      const stack = [s];
      while (stack.length > 0) {
        const x = stack.pop();
        if (seen[x] === pos) continue;
        seen[x] = pos;
        steps++;
        const state = states[x];
        if (state.kind === "match") return true;
        if (state.kind === "atom") list.push(x);
        else if (state.kind === "split") for (let k = state.next.length - 1; k >= 0; k--) stack.push(state.next[k]);
        else if (holds(state.assert, pos)) stack.push(state.next[0]);
      }
      return false;
    };
    let list = [];
    if (close(start, 0, list)) return { matched: true, steps };
    for (let pos = 0; pos < n; pos++) {
      const next = [];
      for (const s of list) {
        steps++;
        if (matches(states[s].atom, cps[pos]) && close(states[s].next[0], pos + 1, next)) return { matched: true, steps };
      }
      // a match may start at any position, as `test` looks for one anywhere
      if (close(start, pos + 1, next)) return { matched: true, steps };
      list = next;
    }
    return { matched: false, steps };
  }
  return { ok: true, test: (text) => run(text).matched, run, states: states.length };
}
