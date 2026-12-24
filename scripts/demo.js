import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "src/cli.js");
const input = path.join(root, "examples/customer.raw.json");
const policy = path.join(root, "examples/policy.json");
const expected = path.join(root, "examples/customer.masked.json");
const temporary = await mkdtemp(path.join(os.tmpdir(), "fixturemask-demo-"));
const output = path.join(temporary, "customer.masked.json");

function run(arguments_) {
  return spawnSync(process.execPath, [cli, ...arguments_], { cwd: root, encoding: "utf8" });
}

try {
  const before = run(["check", input, "--policy", policy]);
  assert.equal(before.status, 1);
  assert.equal(before.stdout, "");
  assert.match(before.stderr, /3 rule\(s\) failed/);

  const apply = run(["apply", input, "--policy", policy, "--output", output]);
  assert.equal(apply.status, 0, apply.stderr);
  assert.equal(apply.stderr, "");

  const check = run(["check", output, "--policy", policy]);
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stdout, "fixturemask: check passed for 3 rule(s)\n");
  assert.equal(await readFile(output, "utf8"), await readFile(expected, "utf8"));

  process.stdout.write(`${JSON.stringify({
    rawCheckExit: before.status,
    failedRules: 3,
    applyExit: apply.status,
    maskedCheckExit: check.status,
    outputMatchesFixture: true
  })}\n`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
