import { createHash } from 'node:crypto';
import { UsageError } from '../../src/shared/errors.mjs';

/** @typedef {import('../../src/net/adapter.mjs').Asset} Asset */
/** @typedef {import('../../src/net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../../src/net/adapter.mjs').FeeEstimate} FeeEstimate */
/** @typedef {import('../../src/net/adapter.mjs').SendIntent} SendIntent */
/** @typedef {'settled'|'failed'|'unknown'} Outcome */
/** @typedef {'assets'|'addressOf'|'normalizeAddress'|'balanceOf'|'estimateFee'|'buildAndSign'|'broadcast'|'statusOf'|'preflight'} MethodName */

/** @type {Record<'solana'|'base', { native: 'SOL'|'ETH', assets: Asset[] }>} */
const CHAINS = {
  solana: {
    native: 'SOL',
    assets: [
      { symbol: 'SOL', network: 'solana', decimals: 9 },
      { symbol: 'USDC', network: 'solana', decimals: 6 },
    ],
  },
  base: {
    native: 'ETH',
    assets: [
      { symbol: 'ETH', network: 'base', decimals: 18 },
      { symbol: 'USDC', network: 'base', decimals: 6 },
    ],
  },
};

/** Canonical decimal strings, chosen to look like live devnet/testnet fees. */
const DEFAULT_FEE = { solana: '0.000005', base: '0.0001' };
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * Per-method overrides plus a few convenience knobs. Every override replaces
 * only that method; the fake still counts calls and records arguments.
 *
 * @typedef {object} FakeOptions
 * @property {'solana'|'base'} network
 * @property {Record<string, string>} [balances] canonical balances by symbol
 * @property {Record<string, string>} [fees] canonical fees by fee-asset symbol
 * @property {Outcome} [status] status returned once `statuses` is empty
 * @property {Outcome[]} [statuses] consumed in order before the fallback status
 * @property {() => Asset[]} [assets]
 * @property {(seedHex: string) => string} [addressOf]
 * @property {(address: string) => string} [normalizeAddress]
 * @property {(address: string, asset: Asset) => Promise<string>} [balanceOf]
 * @property {(args: SendIntent) => Promise<FeeEstimate>} [estimateFee]
 * @property {(args: SendIntent, keyHex: string) => Promise<{ hash: string, raw: string }>} [buildAndSign]
 * @property {(raw: string) => Promise<void>} [broadcast]
 * @property {(hash: string) => Promise<Outcome>} [statusOf]
 * @property {(to: string, asset: Asset) => Promise<void>} [preflight]
 */

/** @typedef {ChainAdapter & { calls: Record<MethodName, number>, log: Record<MethodName, unknown[][]> }} FakeAdapter */

/**
 * A deterministic, offline ChainAdapter for integration tests. No clock, no
 * randomness, no network: the same inputs always produce the same address,
 * balance, fee, signature and raw bytes.
 *
 * @param {FakeOptions} options
 * @returns {FakeAdapter}
 */
export function makeFakeAdapter(options) {
  const network = options.network;
  if (network !== 'solana' && network !== 'base') {
    throw new UsageError(
      'usage',
      `usage: unknown network "${network}"; expected solana or base`,
      { network },
    );
  }
  const chain = CHAINS[network];
  const balances = options.balances ?? {};
  const fees = options.fees ?? {};
  const statusQueue = [...(options.statuses ?? [])];
  const fallbackStatus = options.status ?? 'settled';

  /** @type {Record<MethodName, number>} */
  const calls = {
    assets: 0,
    addressOf: 0,
    normalizeAddress: 0,
    balanceOf: 0,
    estimateFee: 0,
    buildAndSign: 0,
    broadcast: 0,
    statusOf: 0,
    preflight: 0,
  };
  /** @type {Record<MethodName, unknown[][]>} */
  const log = {
    assets: [],
    addressOf: [],
    normalizeAddress: [],
    balanceOf: [],
    estimateFee: [],
    buildAndSign: [],
    broadcast: [],
    statusOf: [],
    preflight: [],
  };
  /** @param {MethodName} method @param {unknown[]} args @returns {void} */
  const record = (method, args) => {
    calls[method] += 1;
    log[method].push(args);
  };

  /** @type {ChainAdapter} */
  const impl = {
    network,
    assets: options.assets ?? (() => chain.assets.map((asset) => ({ ...asset }))),
    addressOf: options.addressOf ?? ((seedHex) => deriveAddress(network, seedHex)),
    normalizeAddress:
      options.normalizeAddress ??
      ((address) => (network === 'base' ? address.toLowerCase() : address)),
    balanceOf: options.balanceOf ?? (async (_address, asset) => balances[asset.symbol] ?? '0'),
    estimateFee:
      options.estimateFee ??
      (async (_args) => ({
        amount: fees[chain.native] ?? DEFAULT_FEE[network],
        asset: nativeAsset(network),
      })),
    buildAndSign:
      options.buildAndSign ?? (async (args, keyHex) => sign(network, args, keyHex)),
    broadcast: options.broadcast ?? (async (_raw) => {}),
    statusOf:
      options.statusOf ??
      (async (_hash) => {
        const next = statusQueue.shift();
        return next ?? fallbackStatus;
      }),
    preflight: options.preflight ?? (async (_to, _asset) => {}),
  };

  return {
    network,
    calls,
    log,
    assets: () => {
      record('assets', []);
      return impl.assets();
    },
    addressOf: (seedHex) => {
      record('addressOf', [seedHex]);
      return impl.addressOf(seedHex);
    },
    normalizeAddress: (address) => {
      record('normalizeAddress', [address]);
      return impl.normalizeAddress(address);
    },
    balanceOf: async (address, asset) => {
      record('balanceOf', [address, asset]);
      return impl.balanceOf(address, asset);
    },
    estimateFee: async (args) => {
      record('estimateFee', [args]);
      return impl.estimateFee(args);
    },
    buildAndSign: async (args, keyHex) => {
      record('buildAndSign', [args, keyHex]);
      return impl.buildAndSign(args, keyHex);
    },
    broadcast: async (raw) => {
      record('broadcast', [raw]);
      return impl.broadcast(raw);
    },
    statusOf: async (hash) => {
      record('statusOf', [hash]);
      return impl.statusOf(hash);
    },
    preflight: async (to, asset) => {
      record('preflight', [to, asset]);
      return impl.preflight(to, asset);
    },
  };
}

/** @param {string} text @returns {string} */
function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** @param {string} hex @returns {string} */
function base58(hex) {
  let value = BigInt(`0x${hex}`);
  let encoded = '';
  while (value > 0n) {
    encoded = BASE58[Number(value % 58n)] + encoded;
    value /= 58n;
  }
  return encoded === '' ? BASE58[0] : encoded;
}

/** @param {'solana'|'base'} network @param {string} seedHex @returns {string} */
function deriveAddress(network, seedHex) {
  const digest = sha256(`${network}:seed:${seedHex}`);
  return network === 'base' ? `0x${digest.slice(0, 40)}` : base58(digest);
}

/** @param {'solana'|'base'} network @returns {Asset} */
function nativeAsset(network) {
  const asset = CHAINS[network].assets.find(({ symbol }) => symbol === CHAINS[network].native);
  if (asset === undefined) throw new Error('fake adapter invariant: missing native asset');
  return { ...asset };
}

/**
 * @param {'solana'|'base'} network
 * @param {SendIntent} args
 * @param {string} keyHex
 * @returns {{ hash: string, raw: string }}
 */
function sign(network, args, keyHex) {
  const digest = sha256(`${network}:${keyHex}:${args.asset.symbol}:${args.to}:${args.amount}`);
  if (network === 'base') return { hash: `0x${digest}`, raw: `0x${digest}` };
  return { hash: base58(digest), raw: Buffer.from(digest, 'hex').toString('base64') };
}
