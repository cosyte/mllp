/**
 * MLLP framing byte constants.
 *
 * All byte values match the MLLP v1 wire protocol as specified in HL7 appendix C.
 *
 * @example
 * ```typescript
 * import { encodeFrame } from '@cosyte/mllp';
 * // Writes VT (0x0B), the payload, FS (0x1C) and CR (0x0D).
 * const frame = encodeFrame(Buffer.from("MSH|^~\\&|SEND|FAC"));
 * ```
 *
 * @packageDocumentation
 */

/** Vertical Tab (0x0B), marks the start of an MLLP frame. */
export const VT = 0x0b;

/** File Separator (0x1C), marks the end of MLLP payload bytes. */
export const FS = 0x1c;

/** Carriage Return (0x0D), terminates the FS byte; together FS+CR ends the frame. */
export const CR = 0x0d;

/** Line Feed (0x0A), used by the MLLP_LF_AFTER_FS tolerance. */
export const LF = 0x0a;

/**
 * Default maximum accumulated payload size in bytes (16 MiB).
 *
 * Exceeding this limit throws `MllpFramingError('MLLP_FRAME_TOO_LARGE')`.
 * Satisfies the DoS-prevention requirement on accumulator growth.
 */
export const DEFAULT_MAX_FRAME_SIZE = 16 * 1024 * 1024;
