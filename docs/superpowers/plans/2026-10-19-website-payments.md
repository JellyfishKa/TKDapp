# Website payment visibility

User request: show in TKDapp whether the website received a payment, then explain the remaining roadmap. Build on existing confirmed website data; do not create, capture, refund or send real payments.

1. Add read-only `paymentReceipts` to scoped mobile snapshots. Preserve existing charges and their balances. Include verified RUB succeeded line items, with their actual athlete/service/period/charge and paid date. Use line period or linked-charge period; never infer service month from receipt date. Include successful legacy payments without line items as one admin-only record per payment, flag reconciliation, and attribute athlete only if the contract has exactly one athlete. Do not duplicate parent payment totals across children.
2. Unlinked receipts have no club attribution: expose only to federation administrators. Charge-linked receipts use existing allowedCharge checks plus athlete scope. Never return provider IDs, checkout URLs, status tokens, parent contacts or other siblings' amounts.
3. Extend the local collection registry so receipts are cached and replaced during full scoped synchronization. Old clients continue ignoring the additive collection. No database migration needed.
4. Add a read-only website receipts panel to Payments: month selector, athlete search, confirmed per-athlete amounts, actual period/date/service, separate unallocated/unknown-period records for administrators. Preserve existing event billing and cash-entry behavior. Distinguish incoming confirmed money from charge settlement; an unlinked payment must not silently mark an ambiguous invoice paid. No receipt is 'no confirmed payment', not an invented debt.
5. Test status/currency filters, per-child amounts, unknown periods/legacy uniqueness, period formatting and scope isolation. Run client typecheck/tests, backend suites and real PostgreSQL integration with fixtures in a disposable local database. No production test transactions.
6. Independently review code, back up production code/image/database, deploy only changed mobile read routes, verify site/health/access restrictions and receipt aggregate coverage without printing personal records.
7. Release 0.1.4 / Android code5, same package/signature, retaining navigation, logo, training and password fixes. Build/verify APK and deliver a stable local link.

Accounting constraints: this feature reports the server's saved successful-payment status. Existing backend has no refund ledger; do not claim a reconstructed net balance. Keep integer kopecks. Do not add manual reconciliation writes or infer club/month/athlete for ambiguous legacy records.

Roadmap after this release: generate lessons from schedules and track trainer substitutions; attendance/trainer reports; debt/reminder workflow after explicit reconciliation; tournament Excel/Word templates from user samples; end-to-end phone/offline pilot.
