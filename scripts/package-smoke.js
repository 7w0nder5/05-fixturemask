import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const npmExecPath = process.env.npm_execpath;
assert.equal(typeof npmExecPath, "string", "run this check through npm");

function runNpm(args, cacheDirectory) {
  const result = spawnSync(process.execPath, [npmExecPath, ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      npm_config_audit: "false",
      npm_config_cache: cacheDirectory,
      npm_config_fund: "false",
      npm_config_update_notifier: "false",
    },
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  assert.equal(
    result.status,
    0,
    `npm ${args[0]} failed with exit ${result.status}: ${result.stderr}`,
  );
  return result;
}

const temporaryRoot = await mkdtemp(join(tmpdir(), "fixturemask-package-smoke-"));
const cacheDirectory = join(temporaryRoot, "cache");
const installDirectory = join(temporaryRoot, "install");
const packDirectory = join(temporaryRoot, "pack");
const workDirectory = join(temporaryRoot, "work");

try {
  await Promise.all([
    mkdir(cacheDirectory),
    mkdir(installDirectory),
    mkdir(packDirectory),
    mkdir(workDirectory),
  ]);

  const packed = runNpm([
    "pack",
    "--ignore-scripts",
    "--json",
    "--pack-destination",
    packDirectory,
  ], cacheDirectory);
  const artifacts = JSON.parse(packed.stdout);
  assert.equal(artifacts.length, 1);
  const artifact = artifacts[0];
  assert.equal(artifact.name, "fixturemask");
  assert.equal(artifact.version, "0.1.0");
  assert.equal(artifact.filename, "fixturemask-0.1.0.tgz");
  assert.equal(artifact.entryCount, 10);
  assert.deepEqual(
    artifact.files.map(({ path }) => path).sort(),
    [
      "LICENSE",
      "README.md",
      "README.zh-CN.md",
      "package.json",
      "src/cli.js",
      "src/core.js",
      "src/errors.js",
      "src/input.js",
      "src/json-source.js",
      "src/output.js",
    ],
  );

  const tarball = resolve(packDirectory, artifact.filename);
  assert.equal(dirname(tarball), resolve(packDirectory));
  runNpm([
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--offline",
    "--prefix",
    installDirectory,
    tarball,
  ], cacheDirectory);

  const input = join(workDirectory, "customer raw.json");
  const policy = join(workDirectory, "policy 文件.json");
  const output = join(workDirectory, "generated output.json");
  const [inputSource, policySource, expectedOutput] = await Promise.all([
    readFile(join(root, "examples", "customer.raw.json"), "utf8"),
    readFile(join(root, "examples", "policy.json"), "utf8"),
    readFile(join(root, "examples", "customer.masked.json"), "utf8"),
  ]);
  await Promise.all([
    writeFile(input, inputSource, "utf8"),
    writeFile(policy, policySource, "utf8"),
  ]);

  const runFixtureMask = (args) => runNpm([
    "exec",
    "--offline",
    "--prefix",
    installDirectory,
    "--",
    "fixturemask",
    ...args,
  ], cacheDirectory);

  const pointers = runFixtureMask(["pointers", input]);
  const inventory = JSON.parse(pointers.stdout);
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.pointers.length, 10);
  assert.equal(pointers.stdout.includes("person@example.invalid"), false);
  assert.equal(pointers.stdout.includes("order_demo_001"), false);

  runFixtureMask(["apply", input, "--policy", policy, "--output", output]);
  assert.equal(await readFile(output, "utf8"), expectedOutput);
  runFixtureMask(["check", output, "--policy", policy]);

  console.log("Installed package smoke checks passed for fixturemask 0.1.0.");
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}
