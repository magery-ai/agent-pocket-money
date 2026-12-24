/** @typedef {import('@solana/kit').Address} Address */
/** @typedef {import('@solana/kit').Blockhash} Blockhash */

/**
 * @typedef {object} LatestBlockhash
 * @property {Blockhash} blockhash
 * @property {bigint} lastValidBlockHeight
 */

/**
 * @typedef {object} SignatureStatus
 * @property {unknown} err
 * @property {string | null} confirmationStatus
 */

/**
 * The narrow RPC seam the adapter needs. `createSolanaRpc()` and the offline
 * test double both satisfy it; the adapter never imports the network client.
 *
 * @typedef {object} SolanaRpc
 * @property {() => { send: () => Promise<{ value: LatestBlockhash }> }} getLatestBlockhash
 * @property {(address: Address) => { send: () => Promise<{ value: bigint }> }} getBalance
 * @property {(address: Address, config: { encoding: 'base64' }) => { send: () => Promise<{ value: { owner: string } | null }> }} getAccountInfo
 * @property {(address: Address) => { send: () => Promise<{ value: { amount: string, decimals: number } }> }} getTokenAccountBalance
 * @property {(message: string) => { send: () => Promise<{ value: bigint | null }> }} getFeeForMessage
 * @property {(raw: string, config: { encoding: 'base64' }) => { send: () => Promise<string> }} sendTransaction
 * @property {(signatures: readonly string[], options?: { searchTransactionHistory?: boolean }) => { send: () => Promise<{ value: readonly (SignatureStatus | null)[] }> }} getSignatureStatuses
 */

export {};
