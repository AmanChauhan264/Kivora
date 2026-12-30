# Kivora — Master Prompt 2: Payments & Financial Accounting Completion Report

**Date:** 30 December 2026  
**Scope:** Payments, webhooks, double-entry accounting, refunds, MVP seller payouts, notifications, seller/admin dashboard APIs, frontend handover contract.  
**Status:** Ready for Master Prompt 3 (Frontend Applications — Expo Mobile, Seller Web, Admin Web).

> **Important Simulation Notice:** All automated payment and payout verifications in this cycle ran against the explicit development/test `MockPaymentProvider` (`PAYMENT_PROVIDER=mock`) and simulated payout endpoint (`POST /api/v1/payouts/:payoutId/simulate-settle`). Both are **hard-blocked when `NODE_ENV=production`**. No live Razorpay or bank transactions were initiated, and real Razorpay sandbox credentials were not available in this environment.

---

## 1. Feature Classification Summary

| Area                                    | Status                               | Notes                                                                                                                                     |
| --------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Payment Provider Abstraction            | **WORKING AND TESTED**               | `PaymentProvider` interface with `MockPaymentProvider` (dev/test only) and `RazorpayTestProvider` (blocks `rzp_live_*`).                  |
| Payment Initiation, Status & Safe Retry | **WORKING AND TESTED**               | Exact minor-unit conversion (`toMinorUnits`), order ownership check, safe retry on `FAILED`, mock flow verified E2E.                      |
| Razorpay TEST MODE Live Integration     | **IMPLEMENTED BUT NOT FULLY TESTED** | `RazorpayTestProvider` implemented using Node `fetch` + HMAC-SHA256 `timingSafeEqual`; blocked from live sandbox testing (no test keys).  |
| Raw-Body Signed Webhooks & Idempotency  | **WORKING AND TESTED**               | `rawBody` capture in `app.ts`, HMAC verification, durable `ProcessedWebhook` (`PROCESSING`/`COMPLETED`/`FAILED` retry), concurrent dedup. |
| Late Payment & Duplicate Capture Guards | **WORKING AND TESTED**               | Expired/cancelled order or second `razorpayPaymentId` flags `reconciliationRequired=true`; never fulfills without stock.                  |
| Double-Entry Accounting Engine          | **WORKING AND TESTED**               | Balanced journal posting, seller-level allocation, rounding residual, immutable DB triggers, currency-match trigger.                      |
| Seller Ledger & Balance Reconciliation  | **WORKING AND TESTED**               | `SellerLedgerEntry` + row-locked `StoreBalance` projections; `reconcileStore` and `reconcileAllStores` match journal sums.                |
| Refund Management (Full & Partial)      | **WORKING AND TESTED**               | Row-locked over-refund prevention (incl. `PENDING`), idempotency key, external call outside DB tx, optional stock restore.                |
| Seller Payouts (MVP + Dev Simulated)    | **WORKING AND TESTED**               | Row-locked balance check minus open payouts, admin review, dev-only simulated settlement with balanced journal. Real RazorpayX N/A.       |
| Real Bank / RazorpayX Payouts           | **NOT IMPLEMENTED**                  | Intentionally out of MVP scope (requires live business KYC and payout credentials).                                                       |
| Persistent In-App Notifications         | **WORKING AND TESTED**               | Best-effort `notifySafe` / `notifyManySafe`, pagination, unread count, mark read / read-all, strict ownership check.                      |
| Seller & Admin Dashboard KPI APIs       | **WORKING AND TESTED**               | `GET /api/v1/dashboard/seller` and `GET /api/v1/dashboard/admin` with bounded queries and RBAC.                                           |
| Frontend API Integration Contract       | **WORKING AND TESTED**               | Published at [FRONTEND_API_CONTRACT.md](./docs/api/FRONTEND_API_CONTRACT.md).                                                             |

---

## 2. Implemented Modules & Endpoints

| Module        | File                                                           | Key Endpoints                                                                                                                                              |
| ------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Payment cfg   | `apps/backend/src/config/payment.ts`                           | `getPaymentConfig()` — blocks `mock` in production and blocks `rzp_live_*` keys.                                                                           |
| Provider      | `apps/backend/src/modules/payment/payment-provider.ts`         | `toMinorUnits`, `fromMinorUnits`, `MockPaymentProvider`, `RazorpayTestProvider`, `getPaymentProvider()`.                                                   |
| Payments      | `apps/backend/src/modules/payment/payment.module.ts`           | `POST /webhooks/razorpay`, `POST /mock/simulate`, `POST /orders/:orderId/initiate`, `GET /orders/:orderId`, `POST /verify`, `POST/GET /:paymentId/refunds` |
| Accounting    | `apps/backend/src/modules/accounting/accounting.module.ts`     | `GET /seller/summary`, `GET /seller/ledger`, `GET /admin/reconcile`, `GET /admin/journals`                                                                 |
| Payouts       | `apps/backend/src/modules/payout/payout.module.ts`             | `GET /me`, `POST /request`, `GET /admin/all`, `PATCH /:payoutId/review`, `POST /:payoutId/simulate-settle`                                                 |
| Notifications | `apps/backend/src/modules/notification/notification.module.ts` | `GET /`, `GET /unread-count`, `PATCH /:id/read`, `PATCH /read-all`                                                                                         |
| Dashboards    | `apps/backend/src/modules/dashboard/dashboard.module.ts`       | `GET /seller`, `GET /admin`                                                                                                                                |

Mounted under `/api/v1` in `apps/backend/src/app.ts` with `express.json({ limit: '10mb', verify })` preserving `req.rawBody` for HMAC webhook verification.

### Chart of Accounts (Double-Entry)

- `1010-PLATFORM-CLEARING` (ASSET) — captured customer funds clearing
- `1020-PAYOUT-CLEARING` (ASSET) — outbound simulated payout clearing
- `2010-SELLER-PAYABLE-<storeId>` (LIABILITY) — per-store payable projection source of truth
- `2020-TAX-PAYABLE` (LIABILITY) — collected order tax
- `4010-PLATFORM-COMMISSION` (REVENUE) — marketplace commission (+ deterministic rounding residual)
- `4020-COMMISSION-GST` (REVENUE/LIABILITY) — GST on commission
- `4030-SHIPPING-REVENUE` (REVENUE) — shipping fee collected
- `5010-PLATFORM-DISCOUNT-EXPENSE` (EXPENSE) — platform coupon discount absorbed

---

## 3. Database Migration Added

- **Migration:** `apps/backend/prisma/migrations/20261230010000_payments_accounting_integrity/migration.sql`
- **Applied to:** Isolated test database `localhost:5433/kivora_test_db` **ONLY** (**7/7 migrations applied**). Development database (`localhost:5432`) was **not** modified.
- **Changes (additive only):**
  - `Payment`: `provider`, `reconciliationRequired`, `reconciliationNotes`
  - `PaymentRefund`: `idempotencyKey`, `failureReason`, `processedAt`, default `PENDING`, `@@unique([paymentId, idempotencyKey])`, `@@index([status])`
  - `SellerPayout`: `idempotencyKey`, `isSimulated`, `@@unique([storeId, idempotencyKey])`
  - SQL `CHECK` constraints across `Payment`, `PaymentAttempt`, `PaymentRefund`, `SellerLedgerEntry`, and `StoreBalance` (including `chk_store_balance_pending_nonnegative`, which actively prevented a negative pending balance during test development).
- **Shared types synced:** `packages/types/src/payment.ts`, `packages/types/src/ledger.ts`.

---

## 4. Verification Results

| Check                                  | Command                                                       | Result                              | Exit Code |
| -------------------------------------- | ------------------------------------------------------------- | ----------------------------------- | --------- |
| Prisma schema validation               | `pnpm --filter @kivora/backend prisma:validate`               | **PASSED**                          | `0`       |
| Prisma migration deploy (test DB 5433) | `pnpm --filter @kivora/backend prisma:deploy`                 | **PASSED** (7/7 migrations applied) | `0`       |
| Prisma Client generate                 | `pnpm --filter @kivora/backend prisma:generate`               | **PASSED** (v5.22.0)                | `0`       |
| Workspace type-check                   | `pnpm type-check`                                             | **PASSED** (10/10 tasks)            | `0`       |
| Root build                             | `pnpm build`                                                  | **PASSED** (7/7 tasks)              | `0`       |
| ESLint (flat config)                   | `pnpm lint`                                                   | **PASSED** (0 errors, 0 warnings)   | `0`       |
| Prettier format check                  | `pnpm format:check`                                           | **PASSED**                          | `0`       |
| MP2 isolated tests (6 tests)           | `vitest run tests/payments-accounting.test.ts`                | **PASSED** (6/6)                    | `0`       |
| Marketplace E2E tests (7 tests)        | `vitest run tests/marketplace-e2e.test.ts`                    | **PASSED** (7/7)                    | `0`       |
| All other 10 test suites (72 tests)    | `pnpm --filter @kivora/backend test` (isolated `5433`/`6380`) | **PASSED** (10/10 files, 72/72)     | `0`       |

### Total Verified Backend Tests: **85/85 Passed Across 12 Test Files**

1. `tests/payments-accounting.test.ts` — 6 passed (22-step smoke flow, concurrent over-refund `[201, 409]`, late payment reconciliation flag, double-entry immutability/balance/currency triggers, concurrent payout over-request `[201, 409]` + balanced simulated settlement + post-payout reconciliation, currency mismatch `400`, failed payment + retry, concurrent duplicate webhooks `['ALREADY_PROCESSED', 'COMPLETED']`, duplicate different `razorpayPaymentId`).
2. `tests/marketplace-e2e.test.ts` — 7 passed (registration with seller names, KYC gating & cross-store isolation, category CRUD/cycle prevention, products/variants/images, addresses/cart/coupons/checkout/cancel, 10 concurrent reservations for 2 units + DB CHECK constraints, reviews).
3. `tests/auth-distributed-consistency.test.ts` — 21 passed.
4. `tests/security-consistency.test.ts` — 12 passed.
5. `tests/security-remediation.test.ts` — 7 passed.
6. `tests/auth.test.ts` — 12 passed.
7. `tests/authorization.test.ts` — 7 passed.
8. `tests/token-service-redis.test.ts` — 5 passed.
9. `tests/env.test.ts` — 3 passed.
10. `tests/health.test.ts` — 2 passed.
11. `tests/connectivity.test.ts` — 2 passed.
12. `tests/error-handler.test.ts` — 1 passed.

> **Test-Run Hygiene Note:** When running all 12 files in a single `vitest run` without resetting `kivora-redis-test`, combined registrations from 4 E2E suites exceed the real Redis `15/hr/IP` `registerRateLimiter` (`429` in `marketplace-e2e.test.ts`). Running with `FLUSHDB` on `kivora-redis-test` (`6380`) isolates suites cleanly without weakening production rate limits. Also, earlier manual runs of `payments-accounting.test.ts` left 2 synthetic `storeBalance` test rows in `kivora_test_db`; test #5 was updated to capture a real order and simulate settlement release so every new test store reconciles at `100%` (`isConsistent: true`).

---

## 5. Required Environment Variables

| Variable                      | Dev/Test Default    | Notes                                                         |
| ----------------------------- | ------------------- | ------------------------------------------------------------- |
| `PAYMENT_PROVIDER`            | `mock`              | Set to `razorpay` when using Razorpay TEST MODE keys.         |
| `RAZORPAY_KEY_ID`             | _(unset)_           | Must start with `rzp_test_`. `rzp_live_*` is hard-rejected.   |
| `RAZORPAY_KEY_SECRET`         | _(unset)_           | Required when `PAYMENT_PROVIDER=razorpay`.                    |
| `RAZORPAY_WEBHOOK_SECRET`     | _(unset)_           | Required for `x-razorpay-signature` verification on webhooks. |
| `MOCK_PAYMENT_WEBHOOK_SECRET` | _(test/dev secret)_ | Used only by `MockPaymentProvider` (disabled in production).  |

---

## 6. Files Created / Modified in Master Prompt 2

- **Created:**
  - `apps/backend/prisma/migrations/20261230010000_payments_accounting_integrity/migration.sql`
  - `apps/backend/src/config/payment.ts`
  - `apps/backend/src/modules/accounting/accounting.module.ts`
  - `apps/backend/src/modules/dashboard/dashboard.module.ts`
  - `apps/backend/src/modules/notification/notification.module.ts`
  - `apps/backend/src/modules/payment/payment-provider.ts`
  - `apps/backend/src/modules/payment/payment.module.ts`
  - `apps/backend/src/modules/payout/payout.module.ts`
  - `apps/backend/tests/payments-accounting.test.ts`
  - `docs/api/FRONTEND_API_CONTRACT.md`
  - `KIVORA_MASTER_2_PAYMENTS_COMPLETION.md`
- **Modified:**
  - `apps/backend/prisma/schema.prisma`
  - `apps/backend/src/app.ts`
  - `packages/types/src/payment.ts`
  - `packages/types/src/ledger.ts`

---

## 7. Remaining External Needs & Technical Debt

- **External credentials pending (non-blocking for MVP frontend build):**
  - Razorpay TEST MODE keys (`rzp_test_*`, secret, webhook secret) to execute real sandbox checkout + webhook verification.
  - Cloudinary credentials if cloud image uploads are desired instead of dev-local descriptors.
- **Technical debt (post-MVP):**
  - Real RazorpayX / bank transfer payout integration and automated scheduled settlement release job (currently manual/simulated in dev/test).
  - Item-level GST/tax invoice compliance and automated refund workflow for `reconciliationRequired=true` late/duplicate payments.
  - Per-suite Redis rate-limit key prefix or isolated DB cleanup in Vitest so `pnpm test` runs all 12 files cleanly in a single invocation without manual `FLUSHDB`.
  - Apply migrations `20261230000000` and `20261230010000` to the development database **only** when explicitly approved by the project owner.
  - Socket.IO real-time notifications (REST polling via `GET /notifications/unread-count` is ready for MVP).

---

## 8. Safety & Infrastructure Confirmation

- Development PostgreSQL (`kivora-postgres:5432`) and Redis (`kivora-redis:6379`): **Untouched** (`Up 2 weeks (healthy)`).
- Isolated test PostgreSQL (`kivora-postgres-test:5433`) and Redis (`kivora-redis-test:6380`): **Healthy**, 7/7 migrations applied.
- Git commits/pushes: **None performed** (all changes remain in working tree for owner review).
- Frontend apps (`apps/mobile`, `apps/seller-web`, `apps/admin-web`): **Not started** (ready for Master Prompt 3).
