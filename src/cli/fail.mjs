import { exitCodeFor } from './exit.mjs';
import {
  errorEnvelope,
  errorMessage,
  renderPayHuman,
  renderPayJson,
  renderSendHuman,
  renderSendJson,
} from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('./render/send.mjs').SendView} SendView */
/** @typedef {import('./render/pay.mjs').PayView} PayView */
/** @typedef {SendView | PayView} CarriedView */

/**
 * Turn one failure into the §8.1 output and the exit code. Without `--json` a
 * generic failure writes nothing to stdout. A `send` or `pay` failure that already
 * produced a result object carries it in `detail.result`; that result is printed
 * instead of the envelope (R17), and which renderer prints it is the result's own
 * shape: only a pay view names a `url`. Exits `5`, `8` and `9` also write the
 * human sentence to stderr, while exit `11` stays silent (R32); `error` is
 * attached to the result object only for `8` and `9` (R30). `--debug` adds the
 * stack to stderr and never changes the exit code (R12).
 *
 * @param {unknown} error
 * @param {Parsed | undefined} parsed
 * @param {(text: string) => void} stdout
 * @param {(text: string) => void} stderr
 * @returns {number}
 */
export function reportError(error, parsed, stdout, stderr) {
  const code = exitCodeFor(error);
  /** A parse-stage failure carries its own best-effort state (R12). */
  const fallback = error !== null && typeof error === 'object'
    ? /** @type {{ partial?: Parsed, jsonAllowed?: boolean }} */ (error)
    : {};
  const flags = parsed?.flags ?? fallback.partial?.flags;
  const jsonAllowed = parsed === undefined ? fallback.jsonAllowed === true : parsed.flags.json;
  const carried = carriedResult(error);
  if (carried !== null) {
    const view = code === 8 || code === 9 ? { ...carried, error } : carried;
    stdout(flags?.json === true ? `${JSON.stringify(carriedJson(view))}\n` : carriedHuman(view));
    if (code === 5 || code === 8 || code === 9) stderr(`${errorMessage(error)}\n`);
    debugStack(error, flags, stderr);
    return code;
  }
  if (jsonAllowed && flags?.json === true) {
    stdout(`${JSON.stringify(errorEnvelope(error))}\n`);
  }
  stderr(`${errorMessage(error)}\n`);
  debugStack(error, flags, stderr);
  return code;
}

/**
 * @param {CarriedView} view
 * @returns {Record<string, unknown>}
 */
function carriedJson(view) {
  return isPay(view) ? renderPayJson(view) : renderSendJson(view);
}

/**
 * @param {CarriedView} view
 * @returns {string}
 */
function carriedHuman(view) {
  return isPay(view) ? renderPayHuman(view) : renderSendHuman(view);
}

/**
 * A send result never names an endpoint, so `url` alone tells the two flows apart, and
 * neither renderer has to know about the other.
 *
 * @param {CarriedView} view
 * @returns {view is PayView}
 */
function isPay(view) {
  return 'url' in view;
}

/**
 * @param {unknown} error
 * @param {Parsed['flags'] | undefined} flags
 * @param {(text: string) => void} stderr
 * @returns {void}
 */
function debugStack(error, flags, stderr) {
  if (flags?.debug === true && error instanceof Error && error.stack !== undefined) {
    stderr(`${error.stack}\n`);
  }
}

/**
 * @param {unknown} error
 * @returns {CarriedView | null}
 */
function carriedResult(error) {
  if (error === null || typeof error !== 'object') return null;
  const detail = /** @type {{ detail?: unknown }} */ (error).detail;
  if (detail === null || typeof detail !== 'object' || !('result' in detail)) return null;
  const result = /** @type {{ result?: unknown }} */ (detail).result;
  if (result === null || typeof result !== 'object') return null;
  return /** @type {CarriedView} */ (result);
}
