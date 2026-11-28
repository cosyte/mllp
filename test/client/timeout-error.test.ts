/**
 * MllpTimeoutError tests.
 *
 * Verifies the error class shape: readonly fields, name discrimination,
 * Error.captureStackTrace discipline, and instanceof correctness.
 */

import { describe, it, expect } from "vitest";
import { MllpTimeoutError } from "../../src/client/error.js";

describe("MllpTimeoutError", () => {
  it("Test 1: constructs with all fields readable as readonly", () => {
    const err = new MllpTimeoutError("ack timeout", {
      messageControlIdBytes: 8,
      elapsedMs: 30_000,
      sentAt: 1234567890,
    });
    expect(err.message).toBe("ack timeout");
    expect(err.messageControlIdBytes).toBe(8);
    expect(err.elapsedMs).toBe(30_000);
    expect(err.sentAt).toBe(1234567890);
  });

  it('Test 2: name is "MllpTimeoutError" and instanceof checks pass', () => {
    const err = new MllpTimeoutError("ack timeout", {
      messageControlIdBytes: 8,
      elapsedMs: 100,
      sentAt: 1,
    });
    expect(err.name).toBe("MllpTimeoutError");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(MllpTimeoutError);
  });

  it("Test 3: messageControlIdBytes accepts undefined (FIFO mode)", () => {
    const err = new MllpTimeoutError("ack timeout (fifo)", {
      messageControlIdBytes: undefined,
      elapsedMs: 50,
      sentAt: 100,
    });
    expect(err.messageControlIdBytes).toBeUndefined();
    expect(err.elapsedMs).toBe(50);
  });

  it("Test 4: stack trace excludes the constructor frame", () => {
    const err = new MllpTimeoutError("ack timeout", {
      messageControlIdBytes: 5,
      elapsedMs: 10,
      sentAt: 0,
    });
    // The error's own constructor frame should be filtered out by
    // Error.captureStackTrace(this, MllpTimeoutError). The first frame
    // captured should be the call site (this test), not the constructor.
    expect(err.stack).toBeDefined();
    expect(err.stack).not.toMatch(/at new MllpTimeoutError/);
  });

  it("Test 5: no placeholder comment for a later fill remains in the error source", async () => {
    // Read the file directly to assert placeholder hygiene at the source level.
    const fs = await import("node:fs/promises");
    const url = new URL("../../src/client/error.ts", import.meta.url);
    const text = await fs.readFile(url, "utf8");
    // Any `<PREFIX>-<n> fills` placeholder, whatever its number.
    expect(text).not.toMatch(/\b[A-Z]+-\d+ fills\b/);
  });
});
