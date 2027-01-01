import { getAddress } from 'viem';
import { randomBytes } from 'node:crypto';
import { InternalError } from '../../shared/errors.mjs';
import { accountFromKey } from '../../net/base/keys.mjs';
import { x402Asset } from '../assets.mjs';
import { evmWindow } from '../window.mjs';

/**
 * The EIP-3009 payload (design: x402 §3.2). `pay` signs an authorization the
 * seller redeems on chain; APM never broadcasts anything. The domain comes from
 * the asset table rather than the offer, so a seller cannot ask for a signature
 * under a name the token contract does not use — and an offer that advertises
 * another name is refused before this function is reached (`rules.mjs`).
 *
 * @typedef {import('../offer.mjs').Candidate} Candidate
 */

/**
 * @param {object} args
 * @param {Candidate} args.candidate
 * @param {string} args.seedHex
 * @param {number} args.now Unix seconds
 * @returns {Promise<{ payload: Record<string, unknown>, validBefore: number }>}
 */
export async function evmPayload({ candidate, seedHex, now }) {
  const asset = x402Asset(candidate.caip2);
  if (!asset?.domain || asset.chainId === undefined) {
    throw new InternalError('internal', 'internal: this chain has no signing domain');
  }
  const account = accountFromKey(seedHex, 'key');
  const validBefore = evmWindow(now, candidate.accept.maxTimeoutSeconds);
  const authorization = {
    from: getAddress(account.address),
    to: getAddress(candidate.payTo),
    value: candidate.units.toString(),
    validAfter: '0',
    validBefore: String(validBefore),
    nonce: `0x${randomBytes(32).toString('hex')}`,
  };
  const signature = await account.signTypedData({
    domain: {
      name: asset.domain.name,
      version: asset.domain.version,
      chainId: asset.chainId,
      verifyingContract: /** @type {`0x${string}`} */ (getAddress(candidate.asset)),
    },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: authorization.from,
      to: authorization.to,
      value: BigInt(authorization.value),
      validAfter: 0n,
      validBefore: BigInt(authorization.validBefore),
      nonce: /** @type {`0x${string}`} */ (authorization.nonce),
    },
  });
  return { payload: { authorization, signature }, validBefore };
}
