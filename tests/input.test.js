import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { readFixtureSources, readSource } from "../src/input.js";

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "fixturemask-input-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test("input reader returns one stable UTF-8 snapshot", async (t) => {
  const directory = await temporaryDirectory(t);
  const input = path.join(directory, "input.json");
  await fs.writeFile(input, '{"value":"safe"}', "utf8");
  assert.equal(await readSource(input, "input", 1024), '{"value":"safe"}');
});

test("paired reads report the input error even when the policy fails first", async (t) => {
  const directory = await temporaryDirectory(t);
  const input = path.join(directory, "input-directory");
  const policy = path.join(directory, "policy-directory");
  await fs.mkdir(input);
  await fs.mkdir(policy);
  const stat = fs.stat.bind(fs);
  t.mock.method(fs, "stat", async (...args) => {
    if (args[0] === input) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return stat(...args);
  });

  await assert.rejects(
    readFixtureSources(input, policy),
    (error) => error.code === "READ_FAILED"
      && error.message.includes('input file "')
      && !error.message.includes('policy file "'),
  );
});

test("input reader rejects a file that changes during reading", async (t) => {
  const directory = await temporaryDirectory(t);
  const input = path.join(directory, "input.json");
  await fs.writeFile(input, '{"value":"first"}', "utf8");
  const originalOpen = fs.open.bind(fs);
  let changed = false;

  t.mock.method(fs, "open", async (...args) => {
    const handle = await originalOpen(...args);
    const originalRead = handle.read.bind(handle);
    return new Proxy(handle, {
      get(target, property) {
        if (property === "read") {
          return async (...readArgs) => {
            const result = await originalRead(...readArgs);
            if (!changed) {
              changed = true;
              await fs.appendFile(input, " ", "utf8");
            }
            return result;
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });

  await assert.rejects(
    readSource(input, "input", 1024),
    (error) => error.code === "INPUT_CHANGED",
  );
});

test("input reader enforces the byte limit after opening", async (t) => {
  const directory = await temporaryDirectory(t);
  const input = path.join(directory, "input.json");
  await fs.writeFile(input, "1234", "utf8");
  const originalOpen = fs.open.bind(fs);
  t.mock.method(fs, "open", async (...args) => {
    await fs.appendFile(input, "5");
    return originalOpen(...args);
  });
  await assert.rejects(
    readSource(input, "input", 4),
    (error) => error.code === "FILE_TOO_LARGE",
  );
});

test("close failures are visible unless validation already failed", async (t) => {
  const directory = await temporaryDirectory(t);
  const input = path.join(directory, "input.json");
  await fs.writeFile(input, "");
  const originalOpen = fs.open.bind(fs);
  let grow = false;
  t.mock.method(fs, "open", async (...args) => {
    const handle = await originalOpen(...args);
    if (grow) await fs.appendFile(input, "x");
    const close = handle.close.bind(handle);
    handle.close = async () => {
      await close();
      throw new Error("close failed");
    };
    return handle;
  });

  await assert.rejects(readSource(input, "input", 1024), { code: "READ_FAILED" });
  grow = true;
  await assert.rejects(readSource(input, "input", 1024), { code: "INPUT_CHANGED" });
});
