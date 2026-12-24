import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

test("redaction demo proves failure before masking and success afterward", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const result = spawnSync(process.execPath, [path.join(root, "scripts/demo.js")], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    rawCheckExit: 1,
    failedRules: 3,
    applyExit: 0,
    maskedCheckExit: 0,
    outputMatchesFixture: true
  });
});
