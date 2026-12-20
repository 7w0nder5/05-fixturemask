import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { FixtureMaskError } from "./errors.js";

export async function writeOutputAtomically(outputPath, text) {
  const absolutePath = resolve(outputPath);
  try {
    await fs.lstat(absolutePath);
    throw new FixtureMaskError(
      "OUTPUT_EXISTS",
      `output file ${JSON.stringify(absolutePath)} already exists`,
    );
  } catch (error) {
    if (error instanceof FixtureMaskError) throw error;
    if (error?.code !== "ENOENT") {
      throw new FixtureMaskError(
        "WRITE_FAILED",
        `could not create output file ${JSON.stringify(absolutePath)}`,
      );
    }
  }
  const temporaryPath = join(
    dirname(absolutePath),
    `.${basename(absolutePath)}.fixturemask-${process.pid}-${randomUUID()}.tmp`,
  );
  let handle;
  let created = false;
  let published = false;

  try {
    handle = await fs.open(temporaryPath, "wx", 0o600);
    created = true;
    await handle.writeFile(text, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.link(temporaryPath, absolutePath);
    published = true;
  } catch (error) {
    if (created && error?.code === "EEXIST") {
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
      if (created) await fs.unlink(temporaryPath);
    } catch {
      if (published) {
        throw new FixtureMaskError(
          "CLEANUP_FAILED",
          `output was created but temporary file ${JSON.stringify(temporaryPath)} could not be removed`,
        );
      }
    }
  }

  return absolutePath;
}
