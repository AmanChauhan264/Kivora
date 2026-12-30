# KIVORA — MASTER PROMPT 1: CORE MARKETPLACE BACKEND COMPLETION

> **Date:** 2026-12-30  
> **Project Root:** `C:\Users\Aaradhya\OneDrive\Desktop\Kivora`  
> **Status:** **READY FOR MASTER PROMPT 2** (Razorpay payment processing, settlement ledger postings, automated payouts, and frontend clients)  
> **Note:** Development PostgreSQL (`5432`) and Redis (`6379`) were **NOT modified**. All migrations, seeds, and integration tests ran strictly against isolated `tmpfs` containers (`kivora-postgres-test:5433`, `kivora-redis-test:6380`). No commits or pushes were made.

---

## 1. Implemented Modules

| Module                                                                        | File                                    | Status                                      |
| :---------------------------------------------------------------------------- | :-------------------------------------- | :------------------------------------------ |
| Auth Closure & Security Hardening                                             | `modules/auth/*`, `middleware/*`        | **WORKING AND TESTED**                      |
| Categories (CRUD, hierarchy, cycle prevention, delete protection)             | `modules/category/category.module.ts`   | **WORKING AND TESTED**                      |
| Stores (public browse, seller profile, ownership, admin status)               | `modules/store/store.module.ts`         | **WORKING AND TESTED**                      |
| Admin (KYC approval/rejection, seller listing, stats)                         | `modules/admin/admin.module.ts`         | **WORKING AND TESTED**                      |
| Products, Variants, Search & Discovery                                        | `modules/product/product.module.ts`     | **WORKING AND TESTED**                      |
| Image Storage Abstraction (Cloudinary + dev-only fallback)                    | `services/image-storage.service.ts`     | **WORKING AND TESTED**                      |
| Inventory (set/delta, atomic reserve/release/commit/expire)                   | `modules/inventory/inventory.module.ts` | **WORKING AND TESTED**                      |
| Customer Addresses (CRUD, ownership, single-default invariant)                | `modules/address/address.module.ts`     | **WORKING AND TESTED**                      |
| Shopping Cart (multi-vendor grouping, live Decimal pricing)                   | `modules/cart/cart.module.ts`           | **WORKING AND TESTED**                      |
| Coupons (platform + store-scoped, validation, atomic consume)                 | `modules/coupon/coupon.module.ts`       | **WORKING AND TESTED**                      |
| Checkout (preview, Decimal math, idempotency, reservations)                   | `modules/order/order.module.ts`         | **WORKING AND TESTED**                      |
| Multi-Vendor Orders (parent/seller state machine, cancel/restore)             | `modules/order/order.module.ts`         | **WORKING AND TESTED**                      |
| Product Reviews (CRUD, 1–5 rating, verified purchase check)                   | `modules/review/review.module.ts`       | **WORKING AND TESTED**                      |
| Shared Helpers (`money.ts`, `pagination.ts`, `slug.ts`, `commerce.ts`)        | `utils/*`, `config/commerce.ts`         | **WORKING AND TESTED**                      |
| Demo Marketplace Seed (`20` products, `2` stores, `2` customers, `2` coupons) | `prisma/seed-demo.ts`                   | **WORKING AND TESTED** _(isolated test DB)_ |
| Razorpay Payments, Ledger Posting, Payouts, WebSockets                        | Deferred to Master Prompt 2             | **NOT IMPLEMENTED**                         |
| Frontend Apps (`mobile`, `seller-web`, `admin-web`)                           | Stub packages only                      | **NOT IMPLEMENTED**                         |

---

## 2. API Endpoint Inventory

All endpoints mounted under `/api/v1` (`apps/backend/src/app.ts`) using standardized JSON envelopes (`ApiResponseBuilder`), Zod validation, and centralized error handling.

- **Health:** `GET /health`
- **Auth (`/auth`):** `POST /register/customer`, `POST /register/seller`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /logout-all` _(auth)_, `GET /me` _(auth)_
- **Categories (`/categories`):** `GET /` (`?tree=true`), `GET /:idOrSlug`, `GET /admin/all` _(ADMIN)_, `POST /` _(ADMIN)_, `PATCH /:id` _(ADMIN)_, `DELETE /:id` _(ADMIN)_
- **Stores (`/stores`):** `GET /`, `GET /:idOrSlug`, `GET /me` _(SELLER)_, `GET /admin/all` _(ADMIN)_, `PATCH /:storeId` _(Approved SELLER owner)_, `PATCH /:storeId/status` _(ADMIN)_
- **Products (`/products`):** `GET /` (`q`, `categoryId`, `categorySlug`, `storeId`, `minPrice`, `maxPrice`, `inStock`, `sort`, `page`, `limit≤100`), `GET /:idOrSlug`, `GET /seller/me` _(Approved SELLER)_, `POST /` _(Approved SELLER)_, `POST /stores/:storeId` _(Approved SELLER owner)_, `PATCH /:productId` _(owner/ADMIN)_, `POST /:productId/archive` _(owner/ADMIN)_, `PATCH /:productId/moderate` _(ADMIN)_, `POST /:productId/variants`, `PATCH /:productId/variants/:variantId`, `POST /:productId/images/sign-upload`, `POST /:productId/images`, `DELETE /:productId/images/:imageId`
- **Inventory (`/inventory`):** `GET /:variantId`, `PUT /:variantId` _(owner/ADMIN)_, `PATCH /:variantId/adjust` _(owner/ADMIN)_, `POST /expire-overdue` _(ADMIN)_
- **Addresses (`/addresses` — auth):** `GET /`, `POST /`, `PATCH /:addressId`, `POST /:addressId/default`, `DELETE /:addressId`
- **Cart (`/cart` — auth):** `GET /`, `GET /summary`, `POST /items`, `PATCH /items/:itemId`, `DELETE /items/:itemId`, `DELETE /`
- **Coupons (`/coupons` — auth):** `POST /validate`, `GET /` _(SELLER/ADMIN)_, `POST /` _(SELLER/ADMIN)_, `PATCH /:couponId` _(owner/ADMIN)_
- **Checkout (`/checkout` — auth):** `POST /preview`, `POST /` (supports `Idempotency-Key` header or `body.idempotencyKey`)
- **Orders (`/orders` — auth):** `GET /` _(customer)_, `GET /:orderId` _(customer owner)_, `POST /:orderId/cancel` _(customer owner)_, `GET /seller/me` _(Approved SELLER)_, `GET /seller/:sellerOrderId` _(owner/ADMIN)_, `PATCH /seller/:sellerOrderId/status` _(owner/ADMIN)_, `GET /admin/all` _(ADMIN)_, `GET /admin/:orderId` _(ADMIN)_
- **Reviews (`/reviews`):** `GET /product/:productId`, `POST /product/:productId` _(auth)_, `PATCH /:reviewId` _(owner/ADMIN)_, `DELETE /:reviewId` _(owner/ADMIN)_
- **Admin (`/admin` — ADMIN):** `GET /sellers`, `PATCH /sellers/:sellerProfileId/kyc`, `GET /stats`

---

## 3. Database Migration Added (Additive — Applied to Isolated Test DB Only)

`apps/backend/prisma/migrations/20261230000000_marketplace_integrity_and_idempotency/migration.sql`

- Added `Order.idempotencyKey`, `Order.couponCode`, unique index `Order_userId_idempotencyKey_key`.
- Added indexes `ProductVariant_price_idx`, `Coupon_storeId_idx`; dropped redundant `Coupon_code_idx`.
- Added FK `Coupon.storeId -> Store.id`.
- Added SQL `CHECK` constraints across `InventoryItem` (`quantity >= 0`, `reservedQuantity >= 0`, `reservedQuantity <= quantity`, `lowStockThreshold >= 0`), `InventoryReservation` (`quantity > 0`), `CartItem` (`quantity > 0`), `ProductVariant` (`price > 0`, `compareAtPrice > 0`), `Order`, `SellerOrder`, `OrderItem`, `Coupon` (`usedCount <= usageLimit`), `Review` (`rating 1..5`), `Store`/`Category` (`commissionRate 0..100`), `JournalEntry` (`amount > 0`), and `SellerPayout` (`amount > 0`).
- Added `trg_journal_entry_currency_match` (`BEFORE INSERT` on `JournalEntry`) verifying currency matches `JournalTransaction` and `FinancialAccount`. All 6 existing double-entry triggers preserved.

> **Action required before deploying to dev/prod:** Review and apply migration `20261230000000_marketplace_integrity_and_idempotency` via `pnpm --filter @kivora/backend prisma:deploy`.

---

## 4. Authentication Closure Fixes Implemented

- Explicit `algorithms: ['HS256']` + non-empty `sub`/`jti` validation in `TokenService.verifyAccessToken`.
- Replaced malformed `AuthService.DUMMY_HASH` with a valid Argon2id hash (`m=65536,t=3,p=4`).
- `registerSeller` now persists `firstName` and `lastName` on `CustomerProfile`.
- `AuthService.logout` rejects cross-user `(accessToken, refreshToken)` mismatches with `403 FORBIDDEN_ACCESS`.
- Refresh cookie `maxAge` derived from `JWT_REFRESH_EXPIRES_IN`.
- `csrf.ts`: dynamic `CORS_ORIGIN` lookup + rejects empty Bearer/body token bypasses.
- `rate-limiter.ts`: atomic Redis Lua script (`INCR` + conditional `EXPIRE`) + bounded `memoryStore` (`MAX_MEMORY_ENTRIES = 10_000`) with expired-entry pruning; exported `generalApiRateLimiter`.
- `authorize.ts`: safe `req.body?.[paramName]` guard + `400 BadRequestError` when `storeId` missing.
- `request-id.ts`: regex allowlist (`/^[A-Za-z0-9._-]{1,128}$/`).
- `error-handler.ts`: added `P2003` (FK conflict → `409`) and malformed JSON `SyntaxError` (`400`).
- Fixed `security-consistency.test.ts` test #1 spy to mock `prisma.$transaction` (matching Phase 3.4B.1 batch transaction).

---

## 5. Verification, Build & End-to-End Smoke Results

All DB/Redis tests ran strictly against isolated `kivora-postgres-test` (`5433`) and `kivora-redis-test` (`6380`).

| Check                                                                            | Result               | Exit Code | Notes                                                                                             |
| :------------------------------------------------------------------------------- | :------------------- | :-------: | :------------------------------------------------------------------------------------------------ |
| `pnpm type-check`                                                                | **PASSED** (`10/10`) |    `0`    | All workspaces green                                                                              |
| `pnpm build`                                                                     | **PASSED** (`7/7`)   |    `0`    | All workspaces built cleanly                                                                      |
| `pnpm lint` (ESLint flat config)                                                 | **PASSED**           |    `0`    | `0` errors, `0` warnings                                                                          |
| `pnpm format:check`                                                              | **PASSED**           |    `0`    | All matched files clean                                                                           |
| `prisma:validate` & `prisma:generate`                                            | **PASSED**           |    `0`    | Schema valid; Client v5.22.0 generated                                                            |
| `prisma:deploy` (isolated test DB)                                               | **PASSED** (`6/6`)   |    `0`    | All 6 migrations applied cleanly                                                                  |
| `seed-demo.ts` (isolated test DB)                                                | **PASSED**           |    `0`    | 20 products, 2 stores, 2 customers, 2 coupons                                                     |
| `marketplace-e2e.test.ts`                                                        | **PASSED** (`7/7`)   |    `0`    | Full 16-step smoke flow, 10-way oversell race (2 win / 8 reject), DB `CHECK` constraints, reviews |
| `auth-distributed-consistency.test.ts`                                           | **PASSED** (`21/21`) |    `0`    | Isolated unit scenarios                                                                           |
| `token-service-redis.test.ts`                                                    | **PASSED** (`5/5`)   |    `0`    | PG-authoritative contract                                                                         |
| `security-consistency.test.ts`                                                   | **PASSED** (`12/12`) |    `0`    | Re-run after flushing test Redis rate-limit keys; includes 2-process revocation test              |
| `security-remediation.test.ts`                                                   | **PASSED** (`7/7`)   |    `0`    | Re-run after transient first-connect blip                                                         |
| `auth.test.ts`                                                                   | **PASSED** (`12/12`) |    `0`    | Real Postgres + Redis                                                                             |
| `authorization.test.ts`                                                          | **PASSED** (`7/7`)   |    `0`    | Real Postgres + Redis                                                                             |
| `env.test.ts`, `health.test.ts`, `connectivity.test.ts`, `error-handler.test.ts` | **PASSED** (`8/8`)   |    `0`    | All green                                                                                         |

**Total: 11/11 test files, 79/79 tests verified passing against isolated test infrastructure.**

---

## 6. Key Implementation Decisions & Environment Variables

- **Monetary math:** Strictly `Prisma.Decimal` via `utils/money.ts` (half-up rounding to 2 decimals). No JS float math for authoritative totals.
- **Configurable commerce defaults (`src/config/commerce.ts`):**
  - `DEFAULT_CURRENCY` (default `INR`)
  - `DEFAULT_TAX_RATE_PERCENT` (default `0`)
  - `DEFAULT_COMMISSION_RATE_PERCENT` (default `10`)
  - `COMMISSION_GST_RATE_PERCENT` (default `18`)
  - `FLAT_SHIPPING_FEE_PER_STORE` (default `50`)
  - `FREE_SHIPPING_THRESHOLD_PER_STORE` (default `999`)
  - `RESERVATION_TTL_MINUTES` (default `15`)
- **Images:** Cloudinary signed direct upload when real `CLOUDINARY_*` keys exist; clearly labelled `local-dev` placeholder descriptor otherwise. Never exposes `CLOUDINARY_API_SECRET`.
- **Shared types synced:** Removed deprecated `StoreBalance.pendingBalance`, aligned `OrderItem.variantAttributes`, added `SellerOrder.subOrderNumber`, `Order.idempotencyKey`/`couponCode`, `InventoryItem.availableQuantity`, removed nonexistent `Product.attributes`.
- **No payment fakes:** Checkout strictly creates `PENDING_PAYMENT` orders; `PENDING_PAYMENT` cannot transition to `SHIPPED`/`DELIVERED`.

---

## 7. Remaining Blockers & Technical Debt Backlog

- Apply new migration `20261230000000_marketplace_integrity_and_idempotency` to the dev DB when owner approves.
- Add `lockedAt`/`lockedBy` columns to `AuthOutboxEvent` (optional observability improvement).
- Add background cron runner for `InventoryService.expireOverdueReservations()`.
- Add `Order.paymentId` FK cleanup and `OrderItem.storeId` / `InventoryReservation.orderId` FKs if desired.
- Replace Windows-specific `tsx.cmd`/`taskkill` in `security-consistency.test.ts` #2 for Linux CI.
- Add GitHub Actions CI workflow (`.github/workflows/`).
- Real Cloudinary direct upload tests require real credentials.

---

## 8. How to Run the Backend

```bash
# Isolated test DB & Redis (already running)
docker compose -f docker-compose.test.yml up -d

# Start dev backend (against dev DB/Redis in apps/backend/.env)
pnpm --filter @kivora/backend dev

# Run demo seed on isolated test DB
ALLOW_DEMO_SEED=true DEMO_SEED_PASSWORD="<strong-password>" \
DATABASE_URL="postgresql://kivora_test:kivora_test_only@localhost:5433/kivora_test_db?schema=public" \
pnpm --filter @kivora/backend exec tsx prisma/seed-demo.ts
```

**Stopped as requested — ready for Master Prompt 2 (Razorpay payments, webhook idempotency, double-entry ledger postings, payouts, and real-time updates).**
