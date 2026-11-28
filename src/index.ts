/**
 * `@cosyte/mllp`: an MLLP client and server for Node.js.
 *
 * Transport-only sibling to `@cosyte/hl7`. Handles framing, ACKs, reconnects,
 * backpressure, and TLS without requiring knowledge of the MLLP spec.
 *
 * @example
 * ```typescript
 * import { createStarterServer } from '@cosyte/mllp';
 * const server = await createStarterServer({ port: 2575, onMessage: (buf) => buf });
 * ```
 *
 * @packageDocumentation
 */

/**
 * Package version marker exported from the `@cosyte/mllp` root.
 *
 * Kept in lockstep with `package.json` by `cosyte-process sync-version`, which the `version`
 * script runs immediately after `changeset version`. The `: string` annotation is deliberate, without it
 * TypeScript infers the *literal* type (`declare const VERSION = "0.0.0"`), which leaks the current
 * release into consumers' types and makes an equality check against any other version a compile
 * error.
 *
 * @example
 * ```typescript
 * import { VERSION } from '@cosyte/mllp';
 * console.log(VERSION);
 * ```
 */
export const VERSION: string = "0.1.15";

// Phase 2: framing codec public surface
export type { WarningCode, MllpWarning } from "./framing/index.js";
export { MllpFramingError, encodeFrame, FrameReader, createWarning } from "./framing/index.js";
export type { FrameReaderOptions, EncoderOptions } from "./framing/index.js";

// Phase 3: transport abstraction, connection FSM, and observability
export type { Transport } from "./transport/index.js";
export { NetTransport } from "./transport/index.js";

// Phase 8: TLS / MLLPS hardening
export { TlsTransport } from "./transport/index.js";
export type { TlsOptions, ServerTlsOptions, ClientAuth, PemInput } from "./transport/index.js";
export {
  MLLP_TLS_VERIFY_DISABLED,
  MLLP_BIND_ALL_INTERFACES,
  type SecurityWarning,
  type SecurityWarningCode,
} from "./transport/index.js";

// The ATNA transport-security option: what it offers, what it reports, and how it
// refuses a suite list it cannot honour.
export {
  ATNA_CIPHER_SUITES,
  TLS13_DEFAULT_CIPHER_SUITES,
  ATNA_CIPHER_LIST,
  resolveTlsCipherPolicy,
  type TlsCipherPolicyInput,
  type ResolvedTlsCipherPolicy,
  readNegotiatedTlsParameters,
  type NegotiatedTlsParameters,
  MLLP_TLS_CIPHER_LIST_REJECTED,
  MLLP_TLS_CIPHER_OPTION_CONFLICT,
  MLLP_TLS_DH_PARAMETERS_REJECTED,
  MLLP_TLS_CIPHER_LIST_UNENFORCEABLE,
  MLLP_TLS_DH_PARAMETERS_UNENFORCEABLE,
  MLLP_TLS_PFX_REJECTED,
  MLLP_TLS_CREDENTIAL_CONFLICT,
  MLLP_TLS_OPTIONS_NOT_AN_OBJECT,
  MllpTlsConfigurationError,
  tlsConfigurationMessage,
  type TlsConfigurationErrorCode,
} from "./transport/index.js";

export {
  Connection,
  type ConnectionOptions,
  type ConnectionState,
  type ConnectionStats,
  type StateChangeEvent,
  type ReconnectingEvent,
  MllpConnectionError,
  type ConnectionErrorPhase,
  type ConnectionErrorCause,
} from "./connection/index.js";

// Phase 4: server
export {
  MllpServer,
  createServer,
  createStarterServer,
  type ServerOptions,
  type StarterServerOptions,
  type ServerStats,
  type MessageMeta,
  type NackEvent,
  type NackReason,
  type NackAckCode,
  MLLP_CONNECTION_LIMIT_REACHED,
  type ConnectionRejectedEvent,
} from "./server/index.js";

// Phase 6: fail-safe ACK semantics & the commit contract
export {
  buildRawAck,
  rawAckUncorrelatable,
  resolveNackCode,
  MllpAckError,
  type AckCode,
  type NegativeAckCode,
} from "./server/index.js";

// The acknowledgement-condition table the auto-ACK path reads, as a function a caller building its
// own acknowledgement can use: MSH-15, MSH-16 and an outcome to the code to send.
export {
  selectAckCode,
  type AckCodeSelection,
  type AckCodeSelectionInput,
} from "./server/index.js";

// Phase 5: client
export {
  MllpClient,
  createClient,
  createStarterClient,
  type ClientOptions,
  type ClientStats,
  type StarterClientOptions,
  type RetryContext,
  type RetryStrategy,
  MllpTimeoutError,
  MllpBackpressureError,
  isTransientConnectionError,
  isTlsVerificationErrorCode,
  isTlsProtocolError,
  ackDiagnosticMessage,
  type AckCorrelationCode,
  type AckCorrelationWarning,
} from "./client/index.js";

// Enhanced acknowledgement mode: two-phase correlation on the client, mode-correct code
// selection on the server's auto-ACK path.
export {
  MllpApplicationAckError,
  MllpCommitRejectedError,
  MllpUnreadableAckError,
  ackModeDiagnosticMessage,
  type ApplicationAckFailure,
  type AckModeCode,
  type AckModeWarning,
  type CommitAckReport,
} from "./client/index.js";
export type { AckModeWarningEvent } from "./server/index.js";

// The two halves of a shutdown report: what was never written, and what was written and never
// answered. A caller tells them apart to decide whether resending is safe.
export { MllpNeverDeliveredError, MllpUnknownFateError } from "./client/index.js";

// Differential verification against a peer the caller names: the canonical exchange corpus, the
// run that sends it, and the per-exchange parity / correlation report it returns.
export {
  MLLP_DIFF_PEER_UNPARSEABLE,
  MllpDifferentialConfigurationError,
  canonicalAcknowledgement,
  canonicalExchanges,
  differentialConfigurationMessage,
  resolveDifferentialPeer,
  runDifferential,
} from "./differential/index.js";
export type {
  CanonicalExchange,
  DifferentialConfigurationErrorCode,
  DifferentialConnect,
  DifferentialCorrelationOutcome,
  DifferentialDeviation,
  DifferentialExchangeOutcome,
  DifferentialExchangeReport,
  DifferentialParityOutcome,
  DifferentialPeer,
  DifferentialReport,
  DifferentialReportPeer,
  DifferentialRunOptions,
  DifferentialRunResult,
  DifferentialSkipReason,
} from "./differential/index.js";
