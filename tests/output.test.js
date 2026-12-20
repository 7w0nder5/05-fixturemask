import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import test from "node:test";

import { writeOutputAtomically } from "../src/output.js";

async function fixtureDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "fixturemask-output-test-"));
  t.after(async () => {
    const { rm } = await import("node:fs/promises");
    await chmod(directory, 0o700).catch(() => {});
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

async function temporaryNames(directory) {
  return (await readdir(directory)).filter((name) => name.includes(".fixturemask-"));
}

test("atomic output creates a complete new file and removes its temporary name", async (t) => {
  const directory = await fixtureDirectory(t);
  const output = join(directory, "masked.json");
  const writtenPath = await writeOutputAtomically(output, '{"masked":true}\n');

  assert.equal(isAbsolute(writtenPath), true);
  assert.equal(await readFile(output, "utf8"), '{"masked":true}\n');
  assert.deepEqual(await temporaryNames(directory), []);

  if (process.platform !== "win32") {
    assert.equal((await stat(output)).mode & 0o777, 0o600);
  }
});

test("an existing output is never overwritten and temporary files are cleaned", async (t) => {
  const directory = await fixtureDirectory(t);
  const output = join(directory, "masked.json");
  await writeFile(output, "EXISTING_CONTENT", "utf8");
  const open = fs.open;
  t.mock.method(fs, "open", async (...args) => {
    if (String(args[0]).includes(".fixturemask-")) {
      assert.fail("an existing output must be rejected before creating a temporary file");
    }
    return open(...args);
  });

  await assert.rejects(
    writeOutputAtomically(output, "NEW_CONTENT"),
    { code: "OUTPUT_EXISTS" },
  );
  assert.equal(await readFile(output, "utf8"), "EXISTING_CONTENT");
  assert.deepEqual(await temporaryNames(directory), []);
});

test("a failed exclusive open never removes another writer's temporary file", async (t) => {
  const directory = await fixtureDirectory(t);
  const output = join(directory, "masked.json");
  const open = fs.open;
  let other;
  t.mock.method(fs, "open", async (file, ...args) => {
    other = file;
    await writeFile(file, "another writer", { flag: "wx" });
    return open(file, ...args);
  });
  await assert.rejects(writeOutputAtomically(output, "masked"), { code: "WRITE_FAILED" });
  assert.equal(await readFile(other, "utf8"), "another writer");
  await assert.rejects(stat(output), { code: "ENOENT" });
});

test("concurrent publication creates exactly one complete output", async (t) => {
  const directory = await fixtureDirectory(t);
  const output = join(directory, "masked.json");
  const attempts = await Promise.allSettled([
    writeOutputAtomically(output, "FIRST_COMPLETE_CONTENT"),
    writeOutputAtomically(output, "SECOND_COMPLETE_CONTENT"),
  ]);

  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
  const failure = attempts.find(({ status }) => status === "rejected");
  assert.equal(failure.reason.code, "OUTPUT_EXISTS");
  assert.equal(
    ["FIRST_COMPLETE_CONTENT", "SECOND_COMPLETE_CONTENT"].includes(await readFile(output, "utf8")),
    true,
  );
  assert.deepEqual(await temporaryNames(directory), []);
});

test("a cleanup failure reports the exact sensitive temporary file", async (t) => {
  const directory = await fixtureDirectory(t);
  const output = join(directory, "masked.json");
  const unlink = fs.unlink;
  t.mock.method(fs, "unlink", async (file) => {
    if (String(file).includes(".fixturemask-")) {
      const error = new Error("blocked cleanup");
      error.code = "EACCES";
      throw error;
    }
    return unlink(file);
  });

  let cleanupError;
  await assert.rejects(
    writeOutputAtomically(output, "MASKED_CONTENT"),
    (error) => {
      cleanupError = error;
      return error.code === "CLEANUP_FAILED";
    },
  );
  assert.equal(await readFile(output, "utf8"), "MASKED_CONTENT");
  const [temporary] = await temporaryNames(directory);
  assert.equal(cleanupError.message.includes(JSON.stringify(join(directory, temporary))), true);
});

test("write failures use a stable error and do not create a formal output", async (t) => {
  const directory = await fixtureDirectory(t);
  const missingParent = join(directory, "missing", "masked.json");

  await assert.rejects(
    writeOutputAtomically(missingParent, "content"),
    { code: "WRITE_FAILED" },
  );
  assert.deepEqual(await readdir(directory), []);
});
