import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applyFixture, checkFixture } from "../src/core.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const required = [
  ".gitattributes",
  ".github/workflows/test.yml",
  ".gitignore",
  "CHANGELOG.md",
  "LICENSE",
  "README.md",
  "README.zh-CN.md",
  "SECURITY.md",
  "examples/customer.masked.json",
  "examples/customer.raw.json",
  "examples/policy.json",
  "package-lock.json",
  "package.json",
  "src/cli.js",
  "src/core.js",
  "src/errors.js",
  "src/input.js",
  "src/json-source.js",
  "src/output.js",
  "scripts/package-smoke.js",
];

async function filesBelow(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if ([".git", "coverage", "node_modules"].includes(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesBelow(absolute));
    else if (entry.isFile()) files.push(absolute);
  }
  return files;
}

for (const relative of required) {
  await readFile(path.join(root, relative));
}

const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
assert.equal(manifest.name, "fixturemask");
assert.equal(manifest.version, "0.1.0");
assert.equal(manifest.private, true);
assert.equal(manifest.type, "module");
assert.equal(manifest.bin.fixturemask, "src/cli.js");
assert.equal(manifest.engines.node, ">=20");
assert.equal(manifest.license, "MIT");

const input = await readFile(path.join(root, "examples/customer.raw.json"), "utf8");
const policy = await readFile(path.join(root, "examples/policy.json"), "utf8");
const expected = await readFile(path.join(root, "examples/customer.masked.json"), "utf8");
const applied = applyFixture(input, policy);
assert.equal(applied.output, expected, "documented example output must match apply");
assert.equal(checkFixture(expected, policy).ok, true, "documented example must pass check");

const cli = await readFile(path.join(root, "src/cli.js"), "utf8");
assert.equal(cli.startsWith("#!/usr/bin/env node\n"), true, "CLI must keep its executable shebang");

const textExtensions = new Set([".js", ".json", ".md", ".txt", ".yml"]);
const unfinishedMarkers = [/\bTODO\b/, /\bFIXME\b/];
for (const file of await filesBelow(root)) {
  if (!textExtensions.has(path.extname(file))) continue;
  const text = await readFile(file, "utf8");
  for (const marker of unfinishedMarkers) {
    assert.equal(marker.test(text), false, `${path.relative(root, file)} contains an unfinished marker`);
  }
  assert.equal(
    text.includes("C:\\Users\\Administrator"),
    false,
    `${path.relative(root, file)} contains a machine-specific path`,
  );
}

console.log(`Release checks passed for ${manifest.name} ${manifest.version}.`);
