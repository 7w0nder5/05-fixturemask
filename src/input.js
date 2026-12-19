import { constants, promises as fs } from "node:fs";
import { resolve } from "node:path";
import { TextDecoder } from "node:util";

import { FixtureMaskError } from "./errors.js";

export const INPUT_LIMIT = 10 * 1024 * 1024;
export const POLICY_LIMIT = 1024 * 1024;
const READ_BUFFER_BYTES = 64 * 1024;

function sameFile(left, right) {
  return left.isFile() === right.isFile()
    && left.dev === right.dev
    && left.ino === right.ino
    && left.size === right.size
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs;
}

function readFailure(label, absolutePath) {
  return new FixtureMaskError(
    "READ_FAILED",
    `could not read ${label} file ${JSON.stringify(absolutePath)}`,
  );
}

function assertRegular(stats, label, absolutePath) {
  if (!stats.isFile()) throw readFailure(label, absolutePath);
}

function assertSize(stats, label, limit) {
  if (stats.size > BigInt(limit)) {
    throw new FixtureMaskError(
      "FILE_TOO_LARGE",
      `${label} file exceeds the ${limit}-byte limit`,
    );
  }
}

export async function readSource(filePath, label, limit) {
  const absolutePath = resolve(filePath);
  let initial;
  try {
    initial = await fs.stat(absolutePath, { bigint: true });
  } catch {
    throw readFailure(label, absolutePath);
  }
  assertRegular(initial, label, absolutePath);
  assertSize(initial, label, limit);

  let handle;
  try {
    handle = await fs.open(absolutePath, constants.O_RDONLY);
  } catch {
    throw readFailure(label, absolutePath);
  }

  let bytes;
  try {
    const opened = await handle.stat({ bigint: true });
    assertRegular(opened, label, absolutePath);
    assertSize(opened, label, limit);
    if (!sameFile(initial, opened)) {
      throw new FixtureMaskError("INPUT_CHANGED", `${label} file changed while being opened`);
    }

    const expectedSize = Number(opened.size);
    const buffer = Buffer.allocUnsafe(Math.min(limit + 1, expectedSize + 1));
    let total = 0;
    while (total < buffer.length) {
      const capacity = Math.min(READ_BUFFER_BYTES, buffer.length - total);
      const { bytesRead } = await handle.read(buffer, total, capacity, total);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > limit) {
        throw new FixtureMaskError(
          "FILE_TOO_LARGE",
          `${label} file exceeds the ${limit}-byte limit`,
        );
      }
    }

    const finalHandle = await handle.stat({ bigint: true });
    let finalPath;
    try {
      finalPath = await fs.stat(absolutePath, { bigint: true });
    } catch {
      throw new FixtureMaskError("INPUT_CHANGED", `${label} file changed while being read`);
    }
    if (
      !sameFile(opened, finalHandle)
      || !sameFile(opened, finalPath)
      || BigInt(total) !== opened.size
    ) {
      throw new FixtureMaskError("INPUT_CHANGED", `${label} file changed while being read`);
    }
    bytes = buffer.subarray(0, total);
  } catch (error) {
    if (error instanceof FixtureMaskError) throw error;
    throw readFailure(label, absolutePath);
  } finally {
    try {
      await handle.close();
    } catch {
      // Only a successfully validated read sets bytes, even for empty files.
      if (bytes !== undefined) throw readFailure(label, absolutePath);
    }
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

export async function readFixtureSources(inputPath, policyPath) {
  const [inputResult, policyResult] = await Promise.allSettled([
    readSource(inputPath, "input", INPUT_LIMIT),
    readSource(policyPath, "policy", POLICY_LIMIT),
  ]);
  if (inputResult.status === "rejected") throw inputResult.reason;
  if (policyResult.status === "rejected") throw policyResult.reason;
  return [inputResult.value, policyResult.value];
}
