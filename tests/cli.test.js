import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const SOURCE_SECRET = "FIXTUREMASK_SOURCE_SECRET_7F3C";
const REPLACEMENT_SECRET = "FIXTUREMASK_REPLACEMENT_SECRET_9A2D";

function run(args, options = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: options.cwd,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function assertExit(result, status) {
  assert.equal(result.signal, null);
  assert.equal(result.status, status, result.stderr);
}

function assertValuesAreAbsent(result) {
  const diagnostics = `${result.stdout}${result.stderr}`;
  assert.equal(diagnostics.includes(SOURCE_SECRET), false);
  assert.equal(diagnostics.includes(REPLACEMENT_SECRET), false);
}

async function fixtureDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "fixturemask-cli-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function policy(rules) {
  return JSON.stringify({ schemaVersion: 1, rules });
}

test("help and version are stable", () => {
  const help = run([]);
  assertExit(help, 0);
  assert.match(help.stdout, /fixturemask apply <input\.json>/);
  assert.equal(help.stderr, "");

  const explicitHelp = run(["--help"]);
  assertExit(explicitHelp, 0);
  assert.equal(explicitHelp.stdout, help.stdout);

  const version = run(["--version"]);
  assertExit(version, 0);
  assert.equal(version.stdout, "0.1.0\n");
  assert.equal(version.stderr, "");
});

test("pointers emits deterministic JSON with types and no values", async (t) => {
  const directory = await fixtureDirectory(t);
  const input = join(directory, "指针 input.json");
  await writeFile(
    input,
    `{"a/b":{"~key":[true,null]},"":"${SOURCE_SECRET}","number":1,"text":"private"}`,
    "utf8",
  );

  const first = run(["pointers", input]);
  const second = run(["pointers", input]);
  assertExit(first, 0);
  assertExit(second, 0);
  assert.equal(first.stdout, second.stdout);
  assert.equal(first.stderr, "");
  assertValuesAreAbsent(first);
  assert.deepEqual(JSON.parse(first.stdout), {
    schemaVersion: 1,
    pointers: [
      { pointer: "", type: "object" },
      { pointer: "/", type: "string" },
      { pointer: "/a~1b", type: "object" },
      { pointer: "/a~1b/~0key", type: "array" },
      { pointer: "/a~1b/~0key/0", type: "boolean" },
      { pointer: "/a~1b/~0key/1", type: "null" },
      { pointer: "/number", type: "number" },
      { pointer: "/text", type: "string" },
    ],
  });
});

test("checked-in example runs from pointer inventory through apply and check", async (t) => {
  const directory = await fixtureDirectory(t);
  const examples = fileURLToPath(new URL("../examples/", import.meta.url));
  const input = join(examples, "customer.raw.json");
  const policyPath = join(examples, "policy.json");
  const expected = join(examples, "customer.masked.json");
  const output = join(directory, "customer.masked.json");
  const inputBefore = await readFile(input);

  const pointers = run(["pointers", input]);
  assertExit(pointers, 0);
  assert.equal(pointers.stderr, "");
  assert.deepEqual(JSON.parse(pointers.stdout), {
    schemaVersion: 1,
    pointers: [
      { pointer: "", type: "object" },
      { pointer: "/customer", type: "object" },
      { pointer: "/customer/email", type: "string" },
      { pointer: "/customer/id", type: "string" },
      { pointer: "/customer/profile", type: "object" },
      { pointer: "/customer/profile/display~1name", type: "string" },
      { pointer: "/orders", type: "array" },
      { pointer: "/orders/0", type: "object" },
      { pointer: "/orders/0/reference", type: "string" },
      { pointer: "/orders/0/total", type: "number" },
    ],
  });

  const applied = run(["apply", input, "--policy", policyPath, "--output", output]);
  assertExit(applied, 0);
  assert.equal(applied.stderr, "");
  assert.equal(
    applied.stdout,
    `fixturemask: wrote ${JSON.stringify(output)} using 3 rule(s)\n`,
  );
  assert.deepEqual(await readFile(output), await readFile(expected));
  assert.deepEqual(await readFile(input), inputBefore);

  const checked = run(["check", output, "--policy", policyPath]);
  assertExit(checked, 0);
  assert.equal(checked.stdout, "fixturemask: check passed for 3 rule(s)\n");
  assert.equal(checked.stderr, "");
});

test("apply and check preserve source text, support Unicode paths, and never overwrite", async (t) => {
  const directory = await fixtureDirectory(t);
  const nested = join(directory, "带空格的目录");
  await mkdir(nested);
  const input = join(nested, "原始 fixture.json");
  const policyPath = join(nested, "脱敏 policy.json");
  const output = join(nested, "输出 fixture.json");
  const inputSource = "\uFEFF{\r\n"
    + `  "token": "${SOURCE_SECRET}",\r\n`
    + "  \"keep\": 123456789012345678901234567890,\r\n"
    + "  \"nested\": {\"id\": 7}\r\n"
    + "}\r\n";
  const expectedOutput = "\uFEFF{\r\n"
    + "  \"token\": \"[MASKED]\",\r\n"
    + "  \"keep\": 123456789012345678901234567890,\r\n"
    + "  \"nested\": {\"id\": 0}\r\n"
    + "}\r\n";
  const policySource = policy([
    { pointer: "/token", expectedType: "string", replacement: "[MASKED]" },
    { pointer: "/nested/id", expectedType: "number", replacement: 0 },
  ]);
  await writeFile(input, inputSource, "utf8");
  await writeFile(policyPath, policySource, "utf8");

  const applied = run(["apply", input, "--policy", policyPath, "--output", output]);
  assertExit(applied, 0);
  assertValuesAreAbsent(applied);
  assert.equal(await readFile(input, "utf8"), inputSource);
  assert.equal(await readFile(output, "utf8"), expectedOutput);

  const checked = run(["check", output, "--policy", policyPath]);
  assertExit(checked, 0);
  assertValuesAreAbsent(checked);

  const repeated = run(["apply", input, "--policy", policyPath, "--output", output]);
  assertExit(repeated, 2);
  assert.match(repeated.stderr, /OUTPUT_EXISTS/);
  assertValuesAreAbsent(repeated);
  assert.equal(await readFile(output, "utf8"), expectedOutput);
  assert.deepEqual(
    (await readdir(nested)).filter((name) => name.includes(".fixturemask-")),
    [],
  );
});

test("check returns 1 for missing, type, and replacement mismatches without values", async (t) => {
  const directory = await fixtureDirectory(t);
  const input = join(directory, "input.json");
  const policyPath = join(directory, "policy.json");
  await writeFile(input, `{"typed":"${SOURCE_SECRET}","value":1}`, "utf8");
  await writeFile(policyPath, policy([
    { pointer: "/missing", expectedType: "string", replacement: REPLACEMENT_SECRET },
    { pointer: "/typed", expectedType: "number", replacement: 0 },
    { pointer: "/value", expectedType: "number", replacement: 0 },
  ]), "utf8");

  const result = run(["check", input, "--policy", policyPath]);
  assertExit(result, 1);
  assert.match(result.stderr, /: missing/);
  assert.match(result.stderr, /: type/);
  assert.match(result.stderr, /: replacement/);
  assertValuesAreAbsent(result);
});

test("apply validation failures create no output and disclose no values", async (t) => {
  const directory = await fixtureDirectory(t);
  const input = join(directory, "input.json");
  const policyPath = join(directory, "policy.json");
  const output = join(directory, "output.json");
  await writeFile(input, `{"token":"${SOURCE_SECRET}"}`, "utf8");
  await writeFile(policyPath, policy([
    { pointer: "/missing", expectedType: "string", replacement: REPLACEMENT_SECRET },
  ]), "utf8");

  const result = run(["apply", input, "--policy", policyPath, "--output", output]);
  assertExit(result, 2);
  assert.match(result.stderr, /POINTER_NOT_FOUND/);
  assertValuesAreAbsent(result);
  await assert.rejects(access(output), { code: "ENOENT" });
});

test("invocation errors use exit 2 and standard output cannot be an output path", async (t) => {
  const directory = await fixtureDirectory(t);
  const input = join(directory, "input.json");
  const policyPath = join(directory, "policy.json");
  await writeFile(input, "{}", "utf8");
  await writeFile(policyPath, policy([
    { pointer: "", expectedType: "object", replacement: {} },
  ]), "utf8");

  const cases = [
    ["unknown"],
    ["pointers"],
    ["pointers", input, "--unknown", "value"],
    ["apply", input, "--policy", policyPath],
    ["check", input, "--policy", policyPath, "--policy", policyPath],
    ["apply", input, "--policy", policyPath, "--output", "-"],
    ["apply", input, "--policy", policyPath, "--output", input],
  ];

  for (const args of cases) {
    assertExit(run(args, { cwd: directory }), 2);
  }
  await assert.rejects(access(join(directory, "-")), { code: "ENOENT" });
});

test("I/O, JSON, policy, and UTF-8 errors use exit 2", async (t) => {
  const directory = await fixtureDirectory(t);
  const missing = join(directory, "missing.json");
  const invalidJson = join(directory, "invalid.json");
  const invalidUtf8 = join(directory, "invalid-utf8.json");
  const input = join(directory, "input.json");
  const invalidPolicy = join(directory, "policy.json");
  const output = join(directory, "output.json");
  await writeFile(invalidJson, "{", "utf8");
  await writeFile(invalidUtf8, Buffer.from([0xc3, 0x28]));
  await writeFile(input, "{}", "utf8");
  await writeFile(invalidPolicy, '{"schemaVersion":1,"rules":[]}', "utf8");

  const cases = [
    [run(["pointers", missing]), "READ_FAILED"],
    [run(["pointers", invalidJson]), "INVALID_JSON"],
    [run(["pointers", invalidUtf8]), "INVALID_UTF8"],
    [run(["apply", input, "--policy", invalidPolicy, "--output", output]), "INVALID_POLICY"],
  ];
  for (const [result, code] of cases) {
    assertExit(result, 2);
    assert.match(result.stderr, new RegExp(code));
  }
  await assert.rejects(access(output), { code: "ENOENT" });
});

test("input and policy byte limits are enforced before parsing", async (t) => {
  const directory = await fixtureDirectory(t);
  const oversizedInput = join(directory, "oversized-input.json");
  const input = join(directory, "input.json");
  const oversizedPolicy = join(directory, "oversized-policy.json");
  const output = join(directory, "output.json");
  await writeFile(oversizedInput, Buffer.alloc((10 * 1024 * 1024) + 1, 0x20));
  await writeFile(input, "{}", "utf8");
  await writeFile(oversizedPolicy, Buffer.alloc((1024 * 1024) + 1, 0x20));

  const inputResult = run(["pointers", oversizedInput]);
  assertExit(inputResult, 2);
  assert.match(inputResult.stderr, /FILE_TOO_LARGE/);

  const policyResult = run([
    "apply",
    input,
    "--policy",
    oversizedPolicy,
    "--output",
    output,
  ]);
  assertExit(policyResult, 2);
  assert.match(policyResult.stderr, /FILE_TOO_LARGE/);
  await assert.rejects(access(output), { code: "ENOENT" });
});
