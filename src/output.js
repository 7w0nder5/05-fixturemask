import { randomUUID } from "node:crypto";
import { link, open, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { FixtureMaskError } from "./errors.js";

export async function writeOutputAtomically(outputPath, text) {
  const absolutePath = resolve(outputPath);
  const temporaryPath = join(
    dirname(absolutePath),
    `.${basename(absolutePath)}.fixturemask-${process.pid}-${randomUUID()}.tmp`,
  );
  let handle;

  try {
    handle = await open(temporaryPath, "wx", 0o600);
    await handle.writeFile(text, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await link(temporaryPath, absolutePath);
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new FixtureMaskError(
        "OUTPUT_EXISTS",
        `output file ${JSON.stringify(absolutePath)} already exists`,
      );
    }
    if (error instanceof FixtureMaskError) {
      throw error;
    }
    throw new FixtureMaskError(
      "WRITE_FAILED",
      `could not create output file ${JSON.stringify(absolutePath)}`,
    );
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // The original write error is more useful than a close error.
      }
    }
    try {
      await unlink(temporaryPath);
    } catch {
      // No temporary file remains after a successful cleanup.
    }
  }

  return absolutePath;
}
