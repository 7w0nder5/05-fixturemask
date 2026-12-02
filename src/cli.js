#!/usr/bin/env node

import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { TextDecoder } from "node:util";

import { applyFixture, checkFixture, pointerInventory } from "./core.js";
import { FixtureMaskError } from "./errors.js";
import { writeOutputAtomically } from "./output.js";

const INPUT_LIMIT = 10 * 1024 * 1024;
const POLICY_LIMIT = 1024 * 1024;

const HELP = `FixtureMask masks JSON fixtures only at explicit RFC 6901 pointers.

Usage:
  fixturemask pointers <input.json>
  fixturemask apply <input.json> --policy <policy.json> --output <masked.json>
  fixturemask check <input.json> --policy <policy.json>
  fixturemask --help
  fixturemask --version

Commands:
  pointers  List every JSON pointer and type without printing values.
  apply     Validate every rule, then create a new masked fixture.
  check     Verify that every configured replacement is present.

FixtureMask never selects fields by name and never overwrites an existing file.
`;

function usageError(message) {
  throw new FixtureMaskError("USAGE", message);
}

function parseOptions(args, allowedOptions) {
  const positionals = [];
  const options = {};

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }
    if (!allowedOptions.has(argument)) {
      usageError(`unknown option ${JSON.stringify(argument)}`);
    }
    if (index + 1 >= args.length || args[index + 1].startsWith("--")) {
      usageError(`option ${JSON.stringify(argument)} requires a value`);
    }
    if (Object.hasOwn(options, argument)) {
      usageError(`option ${JSON.stringify(argument)} was provided more than once`);
    }
    options[argument] = args[index + 1];
    index += 1;
  }

  return { positionals, options };
}

async function readSource(filePath, label, limit) {
  const absolutePath = resolve(filePath);
  let fileInfo;
  try {
    fileInfo = await stat(absolutePath);
  } catch {
    throw new FixtureMaskError(
      "READ_FAILED",
      `could not read ${label} file ${JSON.stringify(absolutePath)}`,
    );
  }

  if (fileInfo.size > limit) {
    throw new FixtureMaskError(
      "FILE_TOO_LARGE",
      `${label} file exceeds the ${limit}-byte limit`,
    );
  }

  let bytes;
  try {
    bytes = await readFile(absolutePath);
  } catch {
    throw new FixtureMaskError(
      "READ_FAILED",
      `could not read ${label} file ${JSON.stringify(absolutePath)}`,
    );
  }

  if (bytes.length > limit) {
    throw new FixtureMaskError(
      "FILE_TOO_LARGE",
      `${label} file exceeds the ${limit}-byte limit`,
    );
  }

  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new FixtureMaskError(
      "INVALID_UTF8",
      `${label} file is not valid UTF-8`,
    );
  }
}

async function version() {
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  process.stdout.write(`${packageJson.version}\n`);
}

async function pointers(args) {
  const { positionals, options } = parseOptions(args, new Set());
  if (positionals.length !== 1 || Object.keys(options).length !== 0) {
    usageError("pointers requires exactly one input file");
  }

  const inputSource = await readSource(positionals[0], "input", INPUT_LIMIT);
  process.stdout.write(`${JSON.stringify(pointerInventory(inputSource), null, 2)}\n`);
}

async function apply(args) {
  const { positionals, options } = parseOptions(args, new Set(["--policy", "--output"]));
  if (
    positionals.length !== 1
    || !Object.hasOwn(options, "--policy")
    || !Object.hasOwn(options, "--output")
  ) {
    usageError("apply requires one input file, --policy, and --output");
  }
  if (options["--output"] === "-") {
    usageError("--output requires a file path and does not accept standard output");
  }
  if (resolve(positionals[0]) === resolve(options["--output"])) {
    throw new FixtureMaskError("OUTPUT_EQUALS_INPUT", "output must be different from input");
  }

  const [inputSource, policySource] = await Promise.all([
    readSource(positionals[0], "input", INPUT_LIMIT),
    readSource(options["--policy"], "policy", POLICY_LIMIT),
  ]);
  const result = applyFixture(inputSource, policySource);
  const outputPath = await writeOutputAtomically(options["--output"], result.output);
  process.stdout.write(
    `fixturemask: wrote ${JSON.stringify(outputPath)} using ${result.ruleCount} rule(s)\n`,
  );
}

async function check(args) {
  const { positionals, options } = parseOptions(args, new Set(["--policy"]));
  if (positionals.length !== 1 || !Object.hasOwn(options, "--policy")) {
    usageError("check requires one input file and --policy");
  }

  const [inputSource, policySource] = await Promise.all([
    readSource(positionals[0], "input", INPUT_LIMIT),
    readSource(options["--policy"], "policy", POLICY_LIMIT),
  ]);
  const result = checkFixture(inputSource, policySource);

  if (result.ok) {
    process.stdout.write(`fixturemask: check passed for ${result.ruleCount} rule(s)\n`);
    return;
  }

  for (const failure of result.failures) {
    process.stderr.write(
      `fixturemask: CHECK_FAILED: rule ${failure.index + 1} at ${JSON.stringify(failure.pointer)}: ${failure.kind}\n`,
    );
  }
  process.stderr.write(
    `fixturemask: CHECK_FAILED: ${result.failures.length} rule(s) failed\n`,
  );
  process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (args[0] === "--version") {
    await version();
    return;
  }

  if (args[0] === "pointers") {
    await pointers(args.slice(1));
  } else if (args[0] === "apply") {
    await apply(args.slice(1));
  } else if (args[0] === "check") {
    await check(args.slice(1));
  } else {
    usageError(`unknown command ${JSON.stringify(args[0])}`);
  }
}

process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") {
    process.exit(0);
  }
  throw error;
});

main().catch((error) => {
  if (error instanceof FixtureMaskError) {
    process.stderr.write(`fixturemask: ${error.code}: ${error.message}\n`);
    process.exitCode = error.exitCode;
    return;
  }
  process.stderr.write("fixturemask: INTERNAL_ERROR: the operation failed unexpectedly\n");
  process.exitCode = 2;
});
