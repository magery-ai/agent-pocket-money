/**
 * The network boundary (design §10, rev 3.12). This module intentionally holds
 * only JSDoc typedefs: no runtime code, no SDK imports, no side effects.
 */

/**
 * @typedef {object} Asset
 * @property {'SOL'|'ETH'|'USDC'} symbol
 * @property {'solana'|'base'} network
 * @property {number} decimals
 */

/**
 * @typedef {object} SendIntent
 * @property {'solana'|'base'} network
 * @property {Asset} asset
 * @property {string} to        // canonical chain address
 * @property {string} amount    // canonical decimal string, native units
 */

/**
 * @typedef {object} FeeEstimate
 * @property {string} amount    // native units of the fee asset
 * @property {Asset} asset      // the fee asset
 */

/**
 * @typedef {object} ChainAdapter
 * @property {'solana'|'base'} network
 * @property {() => Asset[]} assets
 * @property {(seedHex: string) => string} addressOf
 * @property {(address: string) => string} normalizeAddress
 * @property {(address: string, asset: Asset) => Promise<string>} balanceOf
 * @property {(args: SendIntent) => Promise<FeeEstimate>} estimateFee
 * @property {(args: SendIntent, keyHex: string) => Promise<{ hash: string, raw: string }>} buildAndSign
 * @property {(raw: string) => Promise<void>} broadcast
 * @property {(hash: string) => Promise<'settled'|'failed'|'unknown'>} statusOf
 * @property {(to: string, asset: Asset) => Promise<void>} preflight
 */
