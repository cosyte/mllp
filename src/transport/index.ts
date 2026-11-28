/**
 * Transport interface, the abstraction boundary between Connection and raw I/O.
 *
 * All transports implement this callback-bag contract. Implementations:
 * - `NetTransport`, wraps `net.Socket` (production TCP)
 * - `TlsTransport`, wraps `tls.TLSSocket` (MLLPS / TLS hardening)
 * - `InMemoryTransport`, deterministic test double (`@cosyte/mllp/testing`)
 *
 * @example
 * ```typescript
 * import { NetTransport } from '@cosyte/mllp';
 * import { createConnection } from 'node:net';
 * const socket = createConnection({ host: 'localhost', port: 2575 });
 * const transport: Transport = new NetTransport(socket);
 * transport.onData((chunk) => reader.push(chunk));
 * transport.onConnect(() => console.log('connected'));
 * ```
 *
 * @packageDocumentation
 */

export type { Transport } from "./transport.js";
export { NetTransport } from "./net-transport.js";
export { TlsTransport } from "./tls-transport.js";
export type { TlsOptions, ServerTlsOptions, ClientAuth, PemInput } from "./tls-options.js";
export {
  MLLP_TLS_VERIFY_DISABLED,
  MLLP_BIND_ALL_INTERFACES,
  type SecurityWarning,
  type SecurityWarningCode,
} from "./security-warnings.js";
export {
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
} from "./error.js";
export {
  ATNA_CIPHER_SUITES,
  TLS13_DEFAULT_CIPHER_SUITES,
  ATNA_CIPHER_LIST,
  resolveTlsCipherPolicy,
  type TlsCipherPolicyInput,
  type ResolvedTlsCipherPolicy,
} from "./tls-cipher-policy.js";
export { readNegotiatedTlsParameters, type NegotiatedTlsParameters } from "./negotiated-tls.js";
