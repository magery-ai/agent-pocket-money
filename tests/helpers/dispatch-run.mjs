import { dispatch } from '../../src/cli/dispatch.mjs';
import { NOW, captureIo } from './adversarial.mjs';

/** @typedef {{ solana: import('../../src/net/adapter.mjs').ChainAdapter, base: import('../../src/net/adapter.mjs').ChainAdapter }} Adapters */

/**
 * Run one command at the fixed test clock and collect both streams. Shared by
 * the split end-to-end files so their assertions stay the focus.
 *
 * @param {string[]} argv
 * @param {string} home
 * @param {Adapters} adapters
 * @param {Record<string, unknown>} [extra]
 * @returns {Promise<{ code: number, out: string, err: string }>}
 */
export async function runDispatch(argv, home, adapters, extra = {}) {
  const io = captureIo();
  const code = await dispatch(argv, {
    home, adapters, now: NOW, ...io.sinks, ...extra,
  });
  return { code, out: io.out(), err: io.err() };
}
