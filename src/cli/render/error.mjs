import { TypedError } from '../../shared/errors.mjs';
import { exitCodeFor } from '../exit.mjs';

/**
 * The human sentence for any failure. Typed errors already carry their §12
 * prefix; an unclassified error is a bug and says so (§12).
 *
 * @param {unknown} error
 * @returns {string}
 */
export function errorMessage(error) {
  if (error instanceof TypedError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  return `error: ${message} (bug in agent-pocket-money; rerun with --debug for a stack trace)`;
}

/**
 * The §8.1 generic failure envelope. `code` is the exit code; `reason` is the
 * stable machine token; `detail` never carries key material, pending contents,
 * or raw bytes. Never adds fields the error did not already carry.
 *
 * @param {unknown} error
 * @returns {{ error: { code: number, reason: string, message: string, detail: Record<string, unknown> } }}
 */
export function errorEnvelope(error) {
  const code = exitCodeFor(error);
  const typed = error instanceof TypedError;
  return {
    error: {
      code,
      reason: typed ? error.reason : 'internal',
      message: errorMessage(error),
      detail: typed ? error.detail : {},
    },
  };
}

/**
 * A result object that carries `error` only when the action failed after it
 * began (§8.1). Success passes the object through untouched.
 *
 * @param {Record<string, unknown>} result
 * @param {unknown} [error]
 * @returns {Record<string, unknown>}
 */
export function resultObject(result, error) {
  if (error === undefined || error === null) return result;
  return { ...result, error: errorFields(error) };
}

/**
 * @param {unknown} error
 * @returns {{ code: number, reason: string, message: string, detail: Record<string, unknown> }}
 */
function errorFields(error) {
  if (error instanceof Error) return errorEnvelope(error).error;
  if (error !== null && typeof error === 'object' && 'message' in error) {
    const record = /** @type {Record<string, unknown>} */ (error);
    return {
      code: typeof record.code === 'number' ? record.code : 1,
      reason: typeof record.reason === 'string' ? record.reason : 'internal',
      message: String(record.message),
      detail: isRecord(record.detail) ? record.detail : {},
    };
  }
  return errorEnvelope(new Error(String(error))).error;
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
