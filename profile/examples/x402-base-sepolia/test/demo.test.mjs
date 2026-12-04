// The demo script, run as a person runs it: it must finish, refuse each bad ask with its own code, and say so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("npm run demo: the bare key pays 3 of 3; behind the guard 20 are paid and 6 refused, each with its code", { timeout: 60_000 }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["demo.mjs", "--fast"], { cwd: new URL("..", import.meta.url) });
  const codes = [...stdout.matchAll(/^REFUSED .*?: ([A-Z_]+)/gm)].map((m) => m[1]);
  assert.deepEqual(codes, ["OVER_REQUEST_CAP", "WRONG_PAYEE", "OVER_BUDGET", "WRONG_SPENDER", "WRONG_CHAIN", "NOT_TYPED_DATA"]);
  assert.match(stdout, /UNLIMITED \(the request is unlimited/);
  assert.match(stdout, /^Bare key: {5}paid 3 of 3,/m);
  assert.match(stdout, /^Behind Meant: paid 20 \(each within the terms\), refused 6,/m);
  assert.doesNotMatch(stdout, /^(SIGNED|FAILED)/m);
});
