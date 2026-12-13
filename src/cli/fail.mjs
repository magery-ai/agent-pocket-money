import { exitCodeFor } from './exit.mjs';
import { errorEnvelope, errorMessage, renderSendHuman, renderSendJson } from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('./render/send.mjs').SendView} SendView */

/**
 * Turn one failure into the §8.1 output and the exit code. Without `--json` a
 * generic failure writes nothing to stdout. A `send` failure that already
 * produced a result object carries it in `detail.result`; that result is
 * printed instead of the envelope (R17). Exits `5`, `8` and `9` also write the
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
  const sendView = sendResultOf(error);
  if (sendView !== null) {
    const view = code === 8 || code === 9 ? { ...sendView, error } : sendView;
    stdout(flags?.json === true
      ? `${JSON.stringify(renderSendJson(view))}\n`
      : renderSendHuman(view));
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
 * @returns {SendView | null}
 */
function sendResultOf(error) {
  if (error === null || typeof error !== 'object') return null;
  const detail = /** @type {{ detail?: unknown }} */ (error).detail;
  if (detail === null || typeof detail !== 'object' || !('result' in detail)) return null;
  const result = /** @type {{ result?: unknown }} */ (detail).result;
  if (result === null || typeof result !== 'object') return null;
  return /** @type {SendView} */ (result);
}
