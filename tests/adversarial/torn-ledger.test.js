import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { ledgerPath } from '../../src/shared/paths.mjs';
import { NOW, SOL_TO, captureIo, fakeAdapters } from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';

/**
 * @param {string} id
 * @param {{ hash?: string }} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').SignedRow}
 */
function row(id, overrides = {}) {
  return signedRow({
    id,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: overrides.hash ?? 'sig-torn',
    raw: 'cmF3LXRvcm4=',
  });
}

test('a torn final ledger line is ignored and the file is never truncated', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, row(ID_A, { hash: 'sig-a' }));
  appendRow(home, row(ID_B, { hash: 'sig-b' }));

  const torn = '{"v":1,"id":"01ARZ3NDEKTSV4RRFFQ69G5FA';
  appendFileSync(ledgerPath(home), torn);
  const before = readFileSync(ledgerPath(home));

  assert.equal(readRows(home).length, 2);
  assert.equal(readRows(home).map((entry) => entry.id).join(','), `${ID_A},${ID_B}`);

  const io = captureIo();
  const code = await dispatch(['history', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  const payload = /** @type {{ rows: Array<{ id: string } & Record<string, unknown>> }} */ (JSON.parse(io.out()));
  assert.deepEqual(payload.rows.map((entry) => entry.id), [ID_A, ID_B]);
  assert.equal(payload.rows.some((entry) => 'raw' in entry), false);

  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.equal(readFileSync(ledgerPath(home), 'utf8').endsWith(torn), true);
});
