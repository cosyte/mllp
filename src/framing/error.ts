/**
 * Typed framing error class for unrecoverable MLLP wire-format violations.
 *
 * @example
 * ```typescript
 * import { MllpFramingError } from '@cosyte/mllp';
 * try {
 *   encodeFrame(payloadWithVt);
 * } catch (err) {
 *   if (err instanceof MllpFramingError) {
 *     logger.error({ code: err.code, offset: err.byteOffset });
 *   }
 * }
 * ```
 *
 * @packageDocumentation
 */

import { Buffer } from "node:buffer";
import type { WarningCode } from "./registry.js";

/** Maximum number of bytes captured in the `snippet` field. */
const MAX_SNIPPET_BYTES = 64;

/**
 * Thrown for unrecoverable MLLP wire-format violations.
 *
 * - `code`, stable `WarningCode` identifying the violation
 * - `byteOffset`, absolute stream position where the violation was detected
 * - `snippet`, the single framing-boundary byte that broke the structure, or empty when the
 *   anomaly is not a specific byte. **Never a run of payload content** (see the `snippet` PHI
 *   contract below); the constructor caps whatever it is given to 64 bytes as a backstop.
 *
 * @example
 * ```typescript
 * // Pass only the offending framing-boundary byte, never a slice of payload content.
 * throw new MllpFramingError('MLLP_MISSING_LEADING_VT', byteOffset, Buffer.from([byte]));
 * ```
 */
export class MllpFramingError extends Error {
  override readonly name = "MllpFramingError" as const;

  /** Stable warning code identifying the violation type. */
  readonly code: WarningCode;

  /** Absolute byte offset in the stream where the error was detected. */
  readonly byteOffset: number;

  /**
   * Up to 64 bytes copied from around the anomaly.
   *
   * This is a **copied** Buffer, isolated from the source buffer so it remains
   * valid after the underlying buffer is reused or overwritten.
   *
   * **PHI contract:** the decoder only ever populates this with the single
   * framing-boundary byte that violated the frame structure (whose hex value the
   * `message` already discloses), never a run of payload content bytes. For anomalies
   * whose fault is not a specific byte (`MLLP_FRAME_TOO_LARGE`, the accumulated size),
   * the snippet is **empty**: a payload slice on a public error field would leak a
   * field-body slice of clinical content. Callers constructing this directly are
   * responsible for the same discipline.
   */
  readonly snippet: Buffer;

  /**
   * Construct an MLLP framing error.
   *
   * @param code - The stable warning code classifying the violation.
   * @param byteOffset - Absolute stream byte offset where the violation was detected.
   * @param snippet - Raw bytes copied from around the anomaly (capped to 64 bytes).
   * @param message - Optional human-readable override message.
   */
  constructor(
    code: WarningCode,
    byteOffset: number,
    /** Raw bytes around the anomaly. Capped to MAX_SNIPPET_BYTES (64). */
    snippet: Buffer,
    message?: string,
  ) {
    super(message ?? `MLLP framing error: ${code} at byte offset ${byteOffset}`);
    this.code = code;
    this.byteOffset = byteOffset;
    // Copy and cap, error must outlive source buffer; never store a view.
    this.snippet = Buffer.from(snippet.subarray(0, MAX_SNIPPET_BYTES));
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, MllpFramingError);
    }
  }
}
