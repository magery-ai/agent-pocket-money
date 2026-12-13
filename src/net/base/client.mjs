/**
 * The slice of a viem PublicClient the Base adapter uses. Tests inject a fake
 * with the same shape, so the unit suite never opens a socket.
 *
 * @typedef {object} BaseClient
 * @property {(args: { address: string }) => Promise<bigint>} getBalance
 * @property {(args: {
 *   address: string,
 *   abi: readonly unknown[],
 *   functionName: string,
 *   args: readonly unknown[],
 * }) => Promise<unknown>} readContract
 * @property {() => Promise<{
 *   maxFeePerGas?: bigint | undefined,
 *   maxPriorityFeePerGas?: bigint | undefined,
 * }>} estimateFeesPerGas
 * @property {(args: {
 *   account?: string | undefined,
 *   to: string,
 *   value?: bigint | undefined,
 *   data?: string | undefined,
 * }) => Promise<bigint>} estimateGas
 * @property {(args: { address: string, blockTag: 'pending' }) => Promise<number>} getTransactionCount
 * @property {(args: { serializedTransaction: string }) => Promise<string>} sendRawTransaction
 * @property {(args: { hash: string }) => Promise<{ status: string }>} getTransactionReceipt
 */

export {};
