/**
 * MLLP warning code registry and `MllpWarning` factory.
 *
 * `WarningCode` is a **stable public API**. The set is open: a code may be added in any release, so
 * keep a default branch. Renaming or removing a code is a change a caller must act on.
 *
 * @example
 * ```typescript
 * import { createWarning, type MllpWarning, type WarningCode } from '@cosyte/mllp';
 * const w: MllpWarning = createWarning('MLLP_EMPTY_PAYLOAD', 128, 'Empty payload between VT and FS');
 * ```
 *
 * @packageDocumentation
 */

/**
 * Union of all stable MLLP warning codes.
 *
 * These codes are a **public API**, they appear in `onWarning` handlers, log pipelines,
 * monitoring dashboards, and error messages. Renaming is a breaking change.
 *
 * @example
 * ```typescript
 * const code: WarningCode = 'MLLP_FS_WITHOUT_CR';
 * ```
 */
export type WarningCode =
  | "MLLP_MISSING_LEADING_VT"
  | "MLLP_FS_WITHOUT_CR"
  | "MLLP_LF_AFTER_FS"
  | "MLLP_LEADING_WHITESPACE"
  | "MLLP_TRAILING_BYTES"
  | "MLLP_PAYLOAD_CONTAINS_VT"
  | "MLLP_PAYLOAD_CONTAINS_FS"
  | "MLLP_EMPTY_PAYLOAD"
  | "MLLP_FRAME_TOO_LARGE"
  | "MLLP_ACK_UNMATCHED_CONTROL_ID"
  | "MLLP_ACK_AFTER_TIMEOUT";

/**
 * A frozen warning object emitted when the decoder tolerates a framing deviation.
 *
 * `connectionId` is `undefined` when emitted by a standalone `FrameReader`.
 * `Connection` enriches it to the real UUIDv4 before forwarding upstream.
 *
 * @example
 * ```typescript
 * const reader = new FrameReader({
 *   onFrame: (p) => process(p),
 *   onWarning: (w: MllpWarning) => logger.warn(w),
 *   allowFsOnly: true,
 * });
 * ```
 */
export interface MllpWarning {
  readonly code: WarningCode;
  /**
   * Stable human-readable description. It carries structural facts (a byte
   * offset, an accumulated size) and **never a run of payload content**.
   *
   * Two codes carry exactly one input byte, and it is worth knowing which:
   * `MLLP_MISSING_LEADING_VT` and `MLLP_FS_WITHOUT_CR` render the hex of the
   * single byte found where a framing byte was expected, and on a stream that
   * omits its leading `VT` that byte is the first byte of the unframed content.
   * One byte, never a run, the same bound `MllpFramingError.snippet` carries. If
   * that is more than your threat model allows, log `code` and `byteOffset`
   * rather than `message`.
   *
   * The ACK-correlation codes are stricter: their text comes from a frozen
   * registry and does not vary with the wire at all.
   */
  readonly message: string;
  /** Absolute stream byte offset where the anomaly was detected. */
  readonly byteOffset: number;
  /**
   * Connection identifier. `undefined` at the framing layer;
   * enriched by `Connection` before emitting upstream.
   */
  readonly connectionId: string | undefined;
  /** Wall-clock time at point of emission. */
  readonly timestamp: Date;
}

/**
 * Callback type for receiving MLLP framing warnings.
 *
 * @example
 * ```typescript
 * const onWarning: OnWarning = (w) => logger.warn({ code: w.code, offset: w.byteOffset });
 * ```
 */
export type OnWarning = (warning: MllpWarning) => void;

/**
 * Create a frozen `MllpWarning` object. The returned object is `Object.freeze()`'d
 * so subscribers cannot mutate shared warning state.
 *
 * `connectionId` is always `undefined` here; `Connection` enriches it via
 * `{ ...w, connectionId: this.connectionId }` then re-freezes.
 *
 * @example
 * ```typescript
 * const w = createWarning('MLLP_EMPTY_PAYLOAD', 64, 'Empty payload between VT and FS');
 * // w.connectionId === undefined
 * ```
 */
export function createWarning(code: WarningCode, byteOffset: number, message: string): MllpWarning {
  return Object.freeze<MllpWarning>({
    code,
    message,
    byteOffset,
    connectionId: undefined,
    timestamp: new Date(),
  });
}
