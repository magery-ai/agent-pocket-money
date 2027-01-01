# Exit codes

Every command exits with one code. Use the code as the instruction; do not parse
the prose to decide what to do.

| Code | Meaning | What you do |
|---:|---|---|
| `0` | Success; for `status`, settled | Continue. |
| `1` | Bug in this tool | Stop. Show the human the message. Do not retry blindly. |
| `2` | Usage or configuration error | Fix the flags, or show the human the policy problem. |
| `3` | Denied: amount exceeds `maxPerSend` | Tell the human the exact policy key. Do not split the payment to evade the limit. |
| `4` | Denied: `spentToday + amount` exceeds `maxPerDay` | Tell the human. Wait for the UTC reset or ask for a new decision. |
| `5` | Outcome unknown; for `status`, the node has no record | Do not build a new transaction. Read `status <hash>` and follow the unknown-outcome rule. |
| `6` | Insufficient funds, including the fee | Tell the human the shortfall and the address to top up. Do not swap or top up yourself. |
| `7` | Too many open signed transactions for this network | Inspect open rows with `status`; wait for them to resolve, or clear a Base nonce manually. Do not start more sends. |
| `8` | Chain, RPC or preflight error | Report it. A rejected broadcast is not a retry signal. |
| `9` | Transaction reverted on chain | Report the hash. The budget is released; do not reuse the old approval. |
| `10` | Busy: another `agent-pocket-money` process holds the write lock | Wait briefly and retry the same command. |
| `11` | Approval required: show the human the request id and terms; nothing signed | Show the human the request id and terms. Do not retry blindly. |
| `12` | Approval request unusable: expired, unknown, used, or terms changed | For `send --request`: start over with a new request, never patch the old flags. For `cancel`: the id no longer exists or has expired; run `agent-pocket-money pending` to see what is left. |
| `13` | Too many open approval requests (limit 10); clear one or wait for expiry | Run `agent-pocket-money pending`, then `agent-pocket-money cancel <id>` for requests you no longer want, or wait for expiry. |
| `14` | `pay`: the seller's offer is not one this wallet pays; nothing signed | Show the human which offer was refused and why — the reason token is in the message and in `error.detail.reasons`. Do not retry the same endpoint, and do not change the policy to make an offer payable. |

## Notes

`11` and `12` were added instead of renumbering `0`–`10`, so an agent that
already learned the table does not have to relearn it.

`11` is not a failure to retry. It means "show the human the id and the terms".

`12` always means "start over with a new request", never "fix the flags". A
fresh request is the only way to get a new approval.

`13` is a fixed resource bound, not a policy field. Run
`agent-pocket-money pending`, then `agent-pocket-money cancel <id>` for requests
you no longer want, or wait for expiry.

`10` is transient. A busy wallet is not a wrong command line: retry the same
command instead of re-reading argv.

`14` is `pay` only, and it never crosses a signature. It says the offer itself is not
payable here — the network or cluster is not one of the four, the asset is not the
table's USDC, the scheme is not `exact`, the amount is zero or not an integer, the
payee does not parse, the domain is not the one the table names for that chain, an SVM
offer needs a fee payer or an associated token account this tool will not create, or
the quote redirected. Nothing was signed and nothing was paid, so the answer is a
different endpoint or a different offer, never a retry of this one and never a policy
edit to widen what is payable.

The reason token tells you which: `not-payment-required`, `no-payment-required-header`,
`version-not-2`, `header-too-large`, `header-not-json-object`, `accepts-empty` and
`redirect` describe the seller's answer, and `unknown-network`, `cluster-mismatch`,
`asset-not-usdc`, `scheme-not-exact`, `amount-zero`, `amount-not-integer`,
`payto-invalid`, `timeout-out-of-range`, `extra-not-record`, `domain-mismatch`,
`transfer-method-not-eip3009`, `fee-payer-missing`, `transaction-version-unsupported`,
`ata-creation-required`, `splits-unsupported` and `memo-too-long` describe why each
offer was skipped. `14` and `5` are not the same complaint: `14` is "this offer is not
payable", `5` is "the payment was sent and the answer is unknown". Confusing them is
how a wallet pays twice.

`6` is separate from `3` and `4` on purpose. Policy denial says "reduce the
amount" (`3`) or "wait for the reset" (`4`); `6` says "top up or reduce the
amount because the balance cannot cover the transfer and its fee".
