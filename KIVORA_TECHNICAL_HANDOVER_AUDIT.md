# KIVORA — COMPLETE REPOSITORY DISCOVERY & TECHNICAL HANDOVER AUDIT

> **Audit Date:** 2026-12-30 (Local: `2026-12-30T10:35:41+05:30`)
> **Audit Type:** Read-Only Architecture, Codebase, Database, and Security Handover Audit
> **Project Root:** `C:\Users\Aaradhya\OneDrive\Desktop\Kivora`
> **Git HEAD:** `3ae2ba0d0caa129a89e6dfbe461e328449fac0c7` (`main`, ahead of `origin/main` by 1 commit)
> **Working Tree:** Clean (no modified or untracked files)
> **Current Project Phase:** Phase 3.3 (Authentication & Security Consistency) implemented with several defects/cleanup items; **Phase 4 has NOT started.**
>
> **Note on Audit Scope & Truncation:** The submitted prompt truncated at `- SEC` and omitted the target output filename. `SEC-07` was verified directly from `apps/backend/README.md` and `apps/backend/tests/security-remediation.test.ts` (explicit JWT `token_type` claim isolation & cross-token substitution prevention). This report is written to `KIVORA_TECHNICAL_HANDOVER_AUDIT.md` at the repository root as the sole file created during this read-only audit. No source files, dependencies, configs, Git state, Redis keys, or database records were modified.

---

## 1. Executive Summary

Kivora is a pnpm + Turborepo monorepo for a multi-vendor e-commerce marketplace. **Only `@kivora/backend` and the four shared packages (`@kivora/types`, `@kivora/validation`, `@kivora/ui`, `@kivora/config`) contain substantive implementation.** The three client applications (`apps/mobile`, `apps/seller-web`, `apps/admin-web`) are minimal TypeScript stub packages (~12 lines each) with no Next.js, Expo, React, Tailwind, Redux, TanStack Query, or Socket.IO dependencies installed.

Inside `@kivora/backend`, only **two modules** are implemented: `health` (`GET /api/v1/health`) and `auth` (7 endpoints under `/api/v1/auth`). The Prisma schema and live PostgreSQL database contain **33 domain models** (plus `_prisma_migrations`), **16 enums**, **6 double-entry accounting triggers**, and **1 partial unique index**, with **5 migrations applied and up to date**. However, **27 of the 33 models** have no backend API or service logic yet.

### Top Blockers & Immediate Findings

| Severity                    | Finding                                                                                                                                                                                                                                                                                                            | Evidence                                                                                                  |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| **CRITICAL / BUILD BREAK**  | `@kivora/backend` fails TypeScript compilation (`tsc --noEmit`, exit code 2) due to `noUncheckedIndexedAccess: true` on `mget` destructuring                                                                                                                                                                       | `apps/backend/src/modules/auth/token.service.ts:187` (`userStateRaw` typed `string \| null \| undefined`) |
| **HIGH / SECURITY**         | `apps/backend/.env.example` contains a realistic hardcoded `INITIAL_ADMIN_PASSWORD` value (redacted in this report) and lacks `TRUST_PROXY` and `REDIS_REQUIRED`                                                                                                                                                   | `apps/backend/.env.example:16`                                                                            |
| **HIGH / REPO HYGIENE**     | Commit `3ae2ba0` (`"did something"`) accidentally committed a full whitespace-reformatted duplicate of `auth.service.ts` as `apps/backend/src/modules/auth/kivora2.ts` (802 lines) and `apps/backend/src/modules/auth/Kivora.code-workspace`                                                                       | `git diff --no-index -w auth.service.ts kivora2.ts` exited `0` (identical ignoring whitespace)            |
| **HIGH / STALE BUILD**      | `apps/backend/dist/` is stale (missing `auth-outbox.service.js` and `kivora2.js`), so `pnpm --filter @kivora/backend start` would execute pre-Phase-3.3 code                                                                                                                                                       | `Get-ChildItem -Recurse apps/backend/dist`                                                                |
| **HIGH / DB INTEGRITY**     | **Zero (0) SQL `CHECK` constraints** exist in PostgreSQL `public` schema. `JournalEntry.amount > 0`, `InventoryItem` non-negative / `reservedQuantity <= quantity`, `Review.rating` 1..5, and currency consistency between `JournalTransaction`, `JournalEntry`, and `FinancialAccount` are NOT enforced by the DB | Live `pg_constraint` query (`contype = 'c'` returned 0 rows)                                              |
| **HIGH / AUTH BUG**         | `registerSeller` accepts `firstName` and `lastName` via `sellerRegisterSchema` (which extends `customerRegisterSchema`) but discards them without saving them anywhere                                                                                                                                             | `apps/backend/src/modules/auth/auth.service.ts:154-309`                                                   |
| **MEDIUM / AUTH EDGE CASE** | `TokenService.isTokenRevoked` line 181 checks `if (revokedJti !== null)`; under `noUncheckedIndexedAccess`, if `revokedJti` were ever `undefined` it would falsely flag the token as revoked                                                                                                                       | `apps/backend/src/modules/auth/token.service.ts:181`                                                      |
| **MEDIUM / AUTH EDGE CASE** | `csrf.ts` evaluates `allowedOrigins` once at module import time; `csrfProtection` skips CSRF checks if _any_ `Bearer ` prefix or `body.refreshToken` is present, and **fails open** on `POST /logout` if neither cookie nor header is present (no-op 200)                                                          | `apps/backend/src/middleware/csrf.ts:6-73`                                                                |
| **MEDIUM / RATE LIMITER**   | `createRateLimiter` uses non-atomic `multi.incr` + `multi.ttl` followed by separate `expire` (race window can leave a key without TTL), and `memoryStore` has no eviction/cleanup (unbounded memory growth on Redis outage)                                                                                        | `apps/backend/src/middleware/rate-limiter.ts:15, 34-47, 75-107`                                           |
| **MEDIUM / TEST HYGIENE**   | Integration tests do not clean up inserted records (live DB has 55 `User`, 23 `Store`, 53 `SessionFamily`, 69 `RefreshToken` rows) and `security-remediation.test.ts` test `SEC-06` tests an inline copy of the password validator rather than executing `prisma/seed-admin.ts`                                    | Live row-count query; `apps/backend/tests/security-remediation.test.ts:209-234`                           |
| **MEDIUM / TOOLING**        | `clean` scripts invoke `rimraf dist` without `rimraf` declared as a dependency. `eslint` is `8.57.1` with flat config `eslint.config.mjs` (flat config requires `ESLINT_USE_FLAT_CONFIG=true` in ESLint 8)                                                                                                         | All `apps/*/package.json`, `packages/*/package.json`, root `package.json`                                 |
| **MEDIUM / TYPE DRIFT**     | `@kivora/types` drifts from Prisma schema (`StoreBalance.pendingBalance` still present after migration dropped it; `OrderItem.attributes` vs `variantAttributes`; `Product.attributes` does not exist in DB; `SellerOrder.subOrderNumber` missing)                                                                 | `packages/types/src/store.ts:21`, `order.ts:24`, `product.ts:63`                                          |

---

## 2. Repository Discovery

### 2.1 Actual Project Root

`C:\Users\Aaradhya\OneDrive\Desktop\Kivora`

> **Environment Note:** Repository lives under Windows OneDrive (`OneDrive\Desktop\Kivora`). `git status --ignored` emitted `Filename too long` warnings inside `node_modules/.pnpm/...`. Long paths and OneDrive sync locks can cause intermittent build/install issues on Windows.

### 2.2 Filtered Directory Tree

Excludes `node_modules`, `.git`, `dist`, `build`, `.next`, `.turbo`, `.expo`, `coverage`, and `.pnpm-store`.

```text
Kivora/
├── .env.example
├── .eslintignore
├── .gitignore
├── .prettierignore
├── .prettierrc
├── docker-compose.yml
├── eslint.config.mjs
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── README.md
├── tsconfig.base.json
├── turbo.json
├── apps/
│   ├── admin-web/
│   │   ├── .env.example
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       └── index.ts
│   ├── backend/
│   │   ├── .env                    (gitignored; values NOT read)
│   │   ├── .env.example
│   │   ├── package.json
│   │   ├── README.md
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   ├── seed-admin.ts
│   │   │   ├── seed.ts
│   │   │   └── migrations/
│   │   │       ├── migration_lock.toml
│   │   │       ├── 20261113000000_init/
│   │   │       │   └── migration.sql
│   │   │       ├── 20261113010000_integrity_and_accounting_refinements/
│   │   │       │   └── migration.sql
│   │   │       ├── 20261114000000_enforce_journal_transaction_entries/
│   │   │       │   └── migration.sql
│   │   │       ├── 20261114010000_auth_refresh_tokens/
│   │   │       │   └── migration.sql
│   │   │       └── 20261215010000_security_consistency_revocation_outbox/
│   │   │           └── migration.sql
│   │   ├── src/
│   │   │   ├── app.ts
│   │   │   ├── index.ts
│   │   │   ├── server.ts
│   │   │   ├── config/
│   │   │   │   ├── database.ts
│   │   │   │   ├── env.ts
│   │   │   │   └── redis.ts
│   │   │   ├── constants/
│   │   │   │   ├── error-codes.ts
│   │   │   │   └── http-status.ts
│   │   │   ├── middleware/
│   │   │   │   ├── authenticate.ts
│   │   │   │   ├── authorize.ts
│   │   │   │   ├── csrf.ts
│   │   │   │   ├── error-handler.ts
│   │   │   │   ├── not-found.ts
│   │   │   │   ├── rate-limiter.ts
│   │   │   │   ├── request-id.ts
│   │   │   │   └── request-logger.ts
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   │   ├── auth-outbox.service.ts
│   │   │   │   │   ├── auth.controller.ts
│   │   │   │   │   ├── auth.routes.ts
│   │   │   │   │   ├── auth.service.ts
│   │   │   │   │   ├── auth.types.ts
│   │   │   │   │   ├── auth.validation.ts
│   │   │   │   │   ├── Kivora.code-workspace   (ACCIDENTAL COMMIT)
│   │   │   │   │   └── kivora2.ts              (DUPLICATE OF auth.service.ts)
│   │   │   │   └── health/
│   │   │   │       ├── health.controller.ts
│   │   │   │       └── health.routes.ts
│   │   │   └── utils/
│   │   │       ├── api-response.ts
│   │   │       ├── errors.ts
│   │   │       └── logger.ts
│   │   └── tests/
│   │       ├── auth.test.ts
│   │       ├── authorization.test.ts
│   │       ├── connectivity.test.ts
│   │       ├── env.test.ts
│   │       ├── error-handler.test.ts
│   │       ├── health.test.ts
│   │       ├── security-consistency.test.ts
│   │       └── security-remediation.test.ts
│   ├── mobile/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       └── index.ts
│   └── seller-web/
│       ├── .env.example
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           └── index.ts
├── docs/
│   ├── api/
│   │   └── AUTH_API.md
│   └── architecture/
│       └── PROJECT_ARCHITECTURE.md
└── packages/
    ├── config/
    │   ├── index.js
    │   ├── package.json
    │   ├── eslint/
    │   │   └── base.js
    │   ├── tailwind/
    │   │   └── tailwind.config.js
    │   └── typescript/
    │       ├── base.json
    │       ├── node.json
    │       └── react.json
    ├── types/
    │   ├── package.json
    │   ├── tsconfig.json
    │   └── src/
    │       ├── api.ts
    │       ├── cart.ts
    │       ├── index.ts
    │       ├── ledger.ts
    │       ├── order.ts
    │       ├── payment.ts
    │       ├── product.ts
    │       ├── socket.ts
    │       ├── store.ts
    │       └── user.ts
    ├── ui/
    │   ├── package.json
    │   ├── tsconfig.json
    │   └── src/
    │       ├── index.ts
    │       ├── tokens/
    │       │   ├── colors.ts
    │       │   ├── index.ts
    │       │   ├── radii.ts
    │       │   ├── shadows.ts
    │       │   ├── spacing.ts
    │       │   └── typography.ts
    │       └── web/
    │           └── index.ts
    └── validation/
        ├── package.json
        ├── tsconfig.json
        └── src/
            ├── address.schema.ts
            ├── auth.schema.ts
            ├── index.ts
            ├── order.schema.ts
            ├── product.schema.ts
            └── store.schema.ts
```

### 2.3 Empty Directories, Missing Infrastructure & Placeholder Apps

- **Empty directories:** None found in the filtered tree.
- **Missing expected directories/files:**
  - No `.github/workflows/` or any CI/CD configuration.
  - No `Dockerfile` in root or `apps/backend/` (referenced as planned in `docs/architecture/PROJECT_ARCHITECTURE.md`).
  - No `apps/mobile/.env.example`.
  - No `apps/backend/src/jobs/`, `websocket/`, `modules/user`, `store`, `category`, `product`, `inventory`, `cart`, `order`, `payment`, `payout`, `review`, `coupon`, `notification`, or `admin`.
  - No `apps/backend/src/config/cloudinary.ts` or `razorpay.ts`.
  - No root `.env` file (`Test-Path .env` returned `False`); only `apps/backend/.env` exists (gitignored).
- **Placeholder apps:** `apps/admin-web`, `apps/seller-web`, and `apps/mobile` are TypeScript stub packages exporting a single metadata object each.

### 2.4 Complete Meaningful File Inventory

| File path                                                                                            | Purpose                                                                                                 | Implementation status                                    | Dependencies                                                                    | Issues                                                                                                                                                                                                                                                                   |
| :--------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ | :------------------------------------------------------- | :------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.example`                                                                                       | Root env template (Docker + backend)                                                                    | Complete                                                 | None                                                                            | Placeholder dev secrets; no root `.env` in use                                                                                                                                                                                                                           |
| `.eslintignore`                                                                                      | Legacy ESLint ignore file                                                                               | Present                                                  | ESLint 8                                                                        | Ignored by ESLint flat config (`eslint.config.mjs` defines its own `ignores`)                                                                                                                                                                                            |
| `.gitignore`                                                                                         | Git ignore rules                                                                                        | Complete                                                 | Git                                                                             | None                                                                                                                                                                                                                                                                     |
| `.prettierignore`                                                                                    | Prettier ignore rules                                                                                   | Complete                                                 | Prettier                                                                        | None                                                                                                                                                                                                                                                                     |
| `.prettierrc`                                                                                        | Prettier formatting rules                                                                               | Complete                                                 | Prettier                                                                        | `endOfLine: "lf"` vs Windows CRLF git warnings                                                                                                                                                                                                                           |
| `docker-compose.yml`                                                                                 | Local Postgres 16 + Redis 7 containers                                                                  | Complete                                                 | Docker                                                                          | Default dev passwords inline as fallbacks                                                                                                                                                                                                                                |
| `eslint.config.mjs`                                                                                  | Root ESLint flat config                                                                                 | Complete                                                 | `@typescript-eslint/*`                                                          | ESLint `8.57.1` needs `ESLINT_USE_FLAT_CONFIG=true` to use flat config                                                                                                                                                                                                   |
| `package.json`                                                                                       | Root workspace scripts & devDeps                                                                        | Complete                                                 | pnpm, turbo, eslint, prettier, ts                                               | `lint` runs `eslint .` without `ESLINT_USE_FLAT_CONFIG=true`                                                                                                                                                                                                             |
| `pnpm-lock.yaml`                                                                                     | Dependency lockfile                                                                                     | Present                                                  | pnpm                                                                            | 112,297 bytes                                                                                                                                                                                                                                                            |
| `pnpm-workspace.yaml`                                                                                | Workspace globs (`apps/*`, `packages/*`)                                                                | Complete                                                 | pnpm                                                                            | None                                                                                                                                                                                                                                                                     |
| `README.md`                                                                                          | Project overview & roadmap                                                                              | Outdated / duplicated                                    | None                                                                            | Duplicate Backend Commands table (lines 197–217), duplicate bullets (lines 35–36, 82–83), Phase 3 unchecked, mentions wrong scripts (`db:migrate`/`db:seed` vs `prisma:migrate`/`prisma:seed`)                                                                           |
| `tsconfig.base.json`                                                                                 | Root TS base config                                                                                     | Unused by workspaces                                     | TypeScript                                                                      | Packages extend `@kivora/config/typescript/*` instead; root includes `DOM` lib                                                                                                                                                                                           |
| `turbo.json`                                                                                         | Turborepo task pipeline                                                                                 | Complete                                                 | Turborepo                                                                       | None                                                                                                                                                                                                                                                                     |
| `apps/admin-web/.env.example`                                                                        | Admin web env template                                                                                  | Stub                                                     | None                                                                            | No app consuming it                                                                                                                                                                                                                                                      |
| `apps/admin-web/package.json`                                                                        | Admin web package manifest                                                                              | Stub                                                     | `@kivora/types`, `@kivora/ui`, `@kivora/validation`, `@kivora/config`           | No Next.js/React/Tailwind; `clean` uses undeclared `rimraf`                                                                                                                                                                                                              |
| `apps/admin-web/tsconfig.json`                                                                       | Admin web TS config                                                                                     | Stub                                                     | `@kivora/config/typescript/react.json`                                          | Passes `tsc --noEmit`                                                                                                                                                                                                                                                    |
| `apps/admin-web/src/index.ts`                                                                        | Exports `adminWebInfo` stub                                                                             | Placeholder                                              | `@kivora/types`, `@kivora/ui`                                                   | Phase 8 placeholder                                                                                                                                                                                                                                                      |
| `apps/seller-web/.env.example`                                                                       | Seller web env template                                                                                 | Stub                                                     | None                                                                            | No app consuming it                                                                                                                                                                                                                                                      |
| `apps/seller-web/package.json`                                                                       | Seller web package manifest                                                                             | Stub                                                     | `@kivora/types`, `@kivora/ui`, `@kivora/validation`, `@kivora/config`           | No Next.js/React/Tailwind; `clean` uses undeclared `rimraf`                                                                                                                                                                                                              |
| `apps/seller-web/tsconfig.json`                                                                      | Seller web TS config                                                                                    | Stub                                                     | `@kivora/config/typescript/react.json`                                          | Passes `tsc --noEmit`                                                                                                                                                                                                                                                    |
| `apps/seller-web/src/index.ts`                                                                       | Exports `sellerWebInfo` stub                                                                            | Placeholder                                              | `@kivora/types`, `@kivora/ui`                                                   | Phase 7 placeholder                                                                                                                                                                                                                                                      |
| `apps/mobile/package.json`                                                                           | Mobile app package manifest                                                                             | Stub                                                     | `@kivora/types`, `@kivora/ui`, `@kivora/validation`, `@kivora/config`           | No Expo/RN/React/Redux/TanStack; `clean` uses undeclared `rimraf`                                                                                                                                                                                                        |
| `apps/mobile/tsconfig.json`                                                                          | Mobile app TS config                                                                                    | Stub                                                     | `@kivora/config/typescript/react.json`                                          | Passes `tsc --noEmit`                                                                                                                                                                                                                                                    |
| `apps/mobile/src/index.ts`                                                                           | Exports `mobileAppInfo` stub                                                                            | Placeholder                                              | `@kivora/types`, `@kivora/ui`                                                   | Phase 6 placeholder                                                                                                                                                                                                                                                      |
| `apps/backend/.env`                                                                                  | Local backend env file                                                                                  | Present (gitignored)                                     | dotenv                                                                          | Contains 15 keys (missing `TRUST_PROXY`, `REDIS_REQUIRED`); values not read                                                                                                                                                                                              |
| `apps/backend/.env.example`                                                                          | Backend env template                                                                                    | Outdated / Security issue                                | None                                                                            | Hardcoded `INITIAL_ADMIN_PASSWORD` (`[REDACTED]`); missing `TRUST_PROXY` and `REDIS_REQUIRED`                                                                                                                                                                            |
| `apps/backend/package.json`                                                                          | Backend manifest & scripts                                                                              | Complete                                                 | Express, Prisma, ioredis, argon2, jwt, zod, cors, helmet, cookie-parser, dotenv | `clean` uses undeclared `rimraf`                                                                                                                                                                                                                                         |
| `apps/backend/README.md`                                                                             | Backend overview & API summary                                                                          | Outdated                                                 | None                                                                            | Documents pre-Phase-3.3 `trust proxy 1` and Redis-only blacklist (`revoked:user:<id>`)                                                                                                                                                                                   |
| `apps/backend/tsconfig.json`                                                                         | Backend TS config                                                                                       | Complete                                                 | `@kivora/config/typescript/node.json`                                           | Compiles `src/**/*` including stray `kivora2.ts`                                                                                                                                                                                                                         |
| `apps/backend/vitest.config.ts`                                                                      | Vitest config (serial execution)                                                                        | Complete                                                 | vitest                                                                          | None                                                                                                                                                                                                                                                                     |
| `apps/backend/prisma/schema.prisma`                                                                  | 33 models, 16 enums                                                                                     | Complete & valid                                         | Prisma 5.22.0                                                                   | Missing FKs (`Order.paymentId`, `OrderItem.storeId`, `Coupon.storeId`, `InventoryReservation.orderId`); redundant indexes; no CHECK constraints                                                                                                                          |
| `apps/backend/prisma/seed.ts`                                                                        | Seeds 14 default categories                                                                             | Implemented                                              | `@prisma/client`                                                                | Verified in DB (`Category`: 14 rows)                                                                                                                                                                                                                                     |
| `apps/backend/prisma/seed-admin.ts`                                                                  | CLI admin provisioning                                                                                  | Implemented                                              | `argon2`, `database.ts`, `logger.ts`                                            | Requires `INITIAL_ADMIN_PASSWORD`; does not validate email format; no tests importing it directly                                                                                                                                                                        |
| `apps/backend/prisma/migrations/migration_lock.toml`                                                 | Prisma provider lock (`postgresql`)                                                                     | Complete                                                 | Prisma                                                                          | None                                                                                                                                                                                                                                                                     |
| `apps/backend/prisma/migrations/20261113000000_init/migration.sql`                                   | Initial 25-table schema                                                                                 | Applied                                                  | PostgreSQL                                                                      | None                                                                                                                                                                                                                                                                     |
| `apps/backend/prisma/migrations/20261113010000_integrity_and_accounting_refinements/migration.sql`   | Double-entry tables, snapshots, triggers, partial unique index                                          | Applied                                                  | PostgreSQL                                                                      | `check_journal_transaction_balanced` does not reject `amount <= 0` or mismatched currencies                                                                                                                                                                              |
| `apps/backend/prisma/migrations/20261114000000_enforce_journal_transaction_entries/migration.sql`    | Deferred trigger preventing empty/unbalanced `JournalTransaction`                                       | Applied                                                  | PostgreSQL                                                                      | Does not check `amount > 0` or currency match with parent/account                                                                                                                                                                                                        |
| `apps/backend/prisma/migrations/20261114010000_auth_refresh_tokens/migration.sql`                    | `RefreshToken` table                                                                                    | Applied                                                  | PostgreSQL                                                                      | Redundant `RefreshToken_tokenHash_idx` alongside unique index                                                                                                                                                                                                            |
| `apps/backend/prisma/migrations/20261215010000_security_consistency_revocation_outbox/migration.sql` | `SessionFamily`, `RevokedAccessToken`, `AuthOutboxEvent`, `User.tokenVersion` & `sessionsInvalidatedAt` | Applied                                                  | PostgreSQL                                                                      | No composite FK ensuring `RefreshToken.userId = SessionFamily.userId`                                                                                                                                                                                                    |
| `apps/backend/src/app.ts`                                                                            | Express app factory & middleware wiring                                                                 | Implemented                                              | express, cors, helmet, cookie-parser, env, routes, middleware                   | `10mb` JSON/urlencoded body limit; no rawBody capture for future Razorpay webhooks; `cors` origin list built once at creation                                                                                                                                            |
| `apps/backend/src/index.ts`                                                                          | Library barrel exports                                                                                  | Implemented                                              | Internal modules                                                                | Does not export auth module or middleware                                                                                                                                                                                                                                |
| `apps/backend/src/server.ts`                                                                         | Server entrypoint, startup, graceful shutdown                                                           | Implemented                                              | http, app, env, logger, database, redis, auth-outbox                            | `gracefulShutdown` does not guard against duplicate signals                                                                                                                                                                                                              |
| `apps/backend/src/config/database.ts`                                                                | Prisma singleton + health check + disconnect                                                            | Implemented                                              | `@prisma/client`, logger                                                        | Query logging event emitters configured in dev but no `$on('query')` listener attached                                                                                                                                                                                   |
| `apps/backend/src/config/env.ts`                                                                     | Zod env parser + `TRUST_PROXY` validation                                                               | Implemented                                              | net, dotenv, path, zod                                                          | Loads `.env` only from `process.cwd()` (fragile if invoked from repo root)                                                                                                                                                                                               |
| `apps/backend/src/config/redis.ts`                                                                   | `RedisService` singleton, eager connect, listeners                                                      | Implemented                                              | ioredis, env, logger                                                            | `onReady` listener array never deduplicated/removed; `checkHealth()` may call `client.connect()` when already connecting                                                                                                                                                 |
| `apps/backend/src/constants/error-codes.ts`                                                          | Canonical `ErrorCode` constants (19 codes)                                                              | Implemented                                              | None                                                                            | Unused domain codes exist for future phases                                                                                                                                                                                                                              |
| `apps/backend/src/constants/http-status.ts`                                                          | `HttpStatus` numeric constants                                                                          | Implemented                                              | None                                                                            | None                                                                                                                                                                                                                                                                     |
| `apps/backend/src/middleware/authenticate.ts`                                                        | Access token extraction (Bearer/cookie), CSRF on cookie, verify & revocation check                      | Implemented                                              | token.service, csrf, errors                                                     | Rejects revoked tokens with `TOKEN_EXPIRED` (semantic mismatch vs distinct `TOKEN_REVOKED`)                                                                                                                                                                              |
| `apps/backend/src/middleware/authorize.ts`                                                           | `requireRole`, `requireApprovedSeller`, `requireStoreOwnership`                                         | Implemented (not mounted on any production route yet)    | prisma, errors                                                                  | `requireStoreOwnership` checks `req.body[paramName]` unsafely if `req.body` is undefined (GET/DELETE with no body parser match), and returns `ErrorCode.BAD_REQUEST` wrapped in `403 ForbiddenError`                                                                     |
| `apps/backend/src/middleware/csrf.ts`                                                                | `validateCsrfForCookieAuth`, `csrfProtection`                                                           | Implemented                                              | env, errors                                                                     | Origin allowlist frozen at import time; custom header presence only (no value/token validation); unauthenticated POST `/logout` passes through                                                                                                                           |
| `apps/backend/src/middleware/error-handler.ts`                                                       | Global Express error handler                                                                            | Implemented                                              | zod, prisma, api-response, errors, logger                                       | Handles `P2002` & `P2025` only (missing `P2003` FK violation, `SyntaxError` for invalid JSON); duplicate `// 2.` comment numbering                                                                                                                                       |
| `apps/backend/src/middleware/not-found.ts`                                                           | 404 JSON responder                                                                                      | Implemented                                              | api-response                                                                    | Reflects `req.originalUrl` in error message                                                                                                                                                                                                                              |
| `apps/backend/src/middleware/rate-limiter.ts`                                                        | Redis + in-memory rate limiter factory & 3 auth limiters                                                | Implemented                                              | redis, api-response, logger                                                     | Non-atomic `incr`/`ttl` + separate `expire`; unbounded `memoryStore` Map (no pruning/TTL sweep); Redis `multi` failure silently falls back to memory                                                                                                                     |
| `apps/backend/src/middleware/request-id.ts`                                                          | Sets/propagates `x-request-id`                                                                          | Implemented                                              | crypto                                                                          | Accepts arbitrary untrusted `x-request-id` string without length/char sanitization (log injection vector)                                                                                                                                                                |
| `apps/backend/src/middleware/request-logger.ts`                                                      | Logs completed HTTP requests                                                                            | Implemented                                              | logger                                                                          | Logs full `req.originalUrl` (could include query tokens if ever used)                                                                                                                                                                                                    |
| `apps/backend/src/modules/auth/auth-outbox.service.ts`                                               | Transactional outbox enqueue, immediate flush, 5s polling worker                                        | Implemented                                              | prisma, redis, logger, env                                                      | Duplicates `parseDurationSeconds` from `TokenService`; `processEventsByIds` & `flushPendingEvents` lack DB-level `FOR UPDATE SKIP LOCKED` row claiming (multiple instances can execute same event concurrently — idempotent `setex`, so mostly benign)                   |
| `apps/backend/src/modules/auth/auth.controller.ts`                                                   | HTTP handlers for 7 auth routes & cookies                                                               | Implemented                                              | env, api-response, auth.service, token.service, errors                          | `maxAge` hardcoded to 7 days regardless of `JWT_REFRESH_EXPIRES_IN`; `setRefreshCookie` never sets `kivora_access_token` cookie (only clears it)                                                                                                                         |
| `apps/backend/src/modules/auth/auth.routes.ts`                                                       | Mounts 7 auth routes                                                                                    | Implemented                                              | express, controller, validation, middleware                                     | `/logout` accepts unauthenticated requests without rate limiter; `/logout-all` & `/me` have no rate limiter                                                                                                                                                              |
| `apps/backend/src/modules/auth/auth.service.ts`                                                      | Core auth business logic                                                                                | Implemented                                              | crypto, argon2, prisma, logger, errors, token.service, outbox                   | `DUMMY_HASH` is malformed (not a valid base64 Argon2id hash — verify throws/catches quickly instead of true constant-time work!); `registerSeller` discards `firstName`/`lastName`; `registerSeller` slug loop has race condition (relies on DB unique constraint P2002) |
| `apps/backend/src/modules/auth/auth.types.ts`                                                        | Auth JWT, sanitized user, Express Request augmentation                                                  | Implemented                                              | `@prisma/client`                                                                | `JwtRefreshPayload` interface is unused dead code (refresh tokens are opaque hex)                                                                                                                                                                                        |
| `apps/backend/src/modules/auth/auth.validation.ts`                                                   | Re-exports `@kivora/validation` schemas + `validateBody`                                                | Implemented                                              | zod, `@kivora/validation`                                                       | None                                                                                                                                                                                                                                                                     |
| `apps/backend/src/modules/auth/Kivora.code-workspace`                                                | VS Code workspace file                                                                                  | **Accidental commit**                                    | None                                                                            | Should not live inside `src/modules/auth/`                                                                                                                                                                                                                               |
| `apps/backend/src/modules/auth/kivora2.ts`                                                           | Whitespace-reformatted copy of `auth.service.ts`                                                        | **Accidental duplicate**                                 | Same as `auth.service.ts`                                                       | Unused; compiled by `tsconfig.json` `src/**/*`; pollutes codebase                                                                                                                                                                                                        |
| `apps/backend/src/modules/auth/token.service.ts`                                                     | JWT sign/verify, opaque refresh gen, SHA-256, Redis+PG revocation                                       | Implemented                                              | crypto, jsonwebtoken, env, prisma, redis, logger, errors                        | **TS2345 build break at line 187**; line 181 `!== null` issue; no explicit `algorithms: ['HS256']` option on `jwt.verify`                                                                                                                                                |
| `apps/backend/src/modules/health/health.controller.ts`                                               | DB + Redis health aggregator                                                                            | Implemented                                              | api-response, database, redis                                                   | Returns HTTP `200` even when `degraded` (both `healthy` and `degraded` return 200)                                                                                                                                                                                       |
| `apps/backend/src/modules/health/health.routes.ts`                                                   | Mounts `GET /health`                                                                                    | Implemented                                              | express, health.controller                                                      | None                                                                                                                                                                                                                                                                     |
| `apps/backend/src/utils/api-response.ts`                                                             | Standard JSON envelope builder                                                                          | Implemented                                              | `@kivora/types`, constants                                                      | None                                                                                                                                                                                                                                                                     |
| `apps/backend/src/utils/errors.ts`                                                                   | `AppError` hierarchy (8 classes)                                                                        | Implemented                                              | constants                                                                       | None                                                                                                                                                                                                                                                                     |
| `apps/backend/src/utils/logger.ts`                                                                   | JSON console logger                                                                                     | Implemented                                              | None                                                                            | No log redaction/sanitization helper; no Winston (architecture doc says Winston)                                                                                                                                                                                         |
| `apps/backend/tests/auth.test.ts`                                                                    | 12 auth flow integration tests                                                                          | Present                                                  | vitest, supertest, argon2, app, prisma, redis                                   | Leaves DB records behind (no cleanup); test #10 actually nests #11 inside the same `it()`                                                                                                                                                                                |
| `apps/backend/tests/authorization.test.ts`                                                           | 7 RBAC, KYC, store ownership, rate-limit tests                                                          | Present                                                  | vitest, supertest, jwt, app, prisma, redis                                      | Uses dummy `passwordHash: 'dummy'`; leaves DB records behind; mounts local Express app                                                                                                                                                                                   |
| `apps/backend/tests/connectivity.test.ts`                                                            | 2 DB/Redis health logic tests                                                                           | Present                                                  | vitest, database, redis                                                         | Weak assertions (passes even if DB/Redis are down)                                                                                                                                                                                                                       |
| `apps/backend/tests/env.test.ts`                                                                     | 3 env & `TRUST_PROXY` validation tests                                                                  | Present                                                  | vitest, env                                                                     | Redundant length checks (`>= 16` and `>= 32`)                                                                                                                                                                                                                            |
| `apps/backend/tests/error-handler.test.ts`                                                           | 1 test (404 envelope)                                                                                   | Present                                                  | vitest, supertest, app                                                          | Only tests 404, not Zod/Prisma/AppError/500 paths                                                                                                                                                                                                                        |
| `apps/backend/tests/health.test.ts`                                                                  | 2 health endpoint tests                                                                                 | Present                                                  | vitest, supertest, app                                                          | Accepts `[200, 503]`                                                                                                                                                                                                                                                     |
| `apps/backend/tests/security-consistency.test.ts`                                                    | 12 Phase 3.3 consistency & multi-instance tests                                                         | Present                                                  | vitest, child_process, http, supertest, jwt                                     | Windows-only (`tsx.cmd`, `taskkill`); mutates `client.status` directly; leaves DB rows                                                                                                                                                                                   |
| `apps/backend/tests/security-remediation.test.ts`                                                    | 7 tests covering SEC-01..SEC-07                                                                         | Present                                                  | vitest, supertest, jwt                                                          | SEC-06 duplicates validator inline instead of testing `seed-admin.ts`; SEC-05 does not actually assert proxy/IP spoofing defense                                                                                                                                         |
| `docs/api/AUTH_API.md`                                                                               | Auth API spec                                                                                           | Outdated                                                 | None                                                                            | Claims `trust proxy 1`, Redis-only `revoked:user`/`revoked:family`, example refreshToken shown as JWT (`eyJhbGciOi...`) on lines 64/122/158                                                                                                                              |
| `docs/architecture/PROJECT_ARCHITECTURE.md`                                                          | System architecture blueprint                                                                           | Target/blueprint (partly outdated)                       | None                                                                            | Describes unbuilt modules, duplicate sections (lines 52–53, 421–435), outdated `RefreshToken` JWT flow & `pendingBalance`                                                                                                                                                |
| `packages/config/index.js`                                                                           | Empty module export                                                                                     | Stub                                                     | None                                                                            | Exports `{}`                                                                                                                                                                                                                                                             |
| `packages/config/package.json`                                                                       | Shared config manifest                                                                                  | Complete                                                 | None                                                                            | None                                                                                                                                                                                                                                                                     |
| `packages/config/eslint/base.js`                                                                     | Legacy ESLint config preset                                                                             | Unused                                                   | None                                                                            | Root uses `eslint.config.mjs`                                                                                                                                                                                                                                            |
| `packages/config/tailwind/tailwind.config.js`                                                        | Brand Tailwind theme                                                                                    | Complete (unused)                                        | None                                                                            | No app uses Tailwind yet                                                                                                                                                                                                                                                 |
| `packages/config/typescript/base.json`                                                               | Strict TS base config                                                                                   | Actively used                                            | TS                                                                              | Enables `noUncheckedIndexedAccess: true`                                                                                                                                                                                                                                 |
| `packages/config/typescript/node.json`                                                               | Node TS config (`NodeNext`)                                                                             | Actively used by backend                                 | TS                                                                              | None                                                                                                                                                                                                                                                                     |
| `packages/config/typescript/react.json`                                                              | React TS config (`bundler`)                                                                             | Used by stub apps                                        | TS                                                                              | None                                                                                                                                                                                                                                                                     |
| `packages/types/package.json`                                                                        | Types package manifest                                                                                  | Complete                                                 | `@kivora/config`, TS                                                            | `clean` uses undeclared `rimraf`                                                                                                                                                                                                                                         |
| `packages/types/tsconfig.json`                                                                       | Types TS config                                                                                         | Complete                                                 | base.json                                                                       | Passes `tsc --noEmit`                                                                                                                                                                                                                                                    |
| `packages/types/src/*.ts` (10 files)                                                                 | Shared domain contracts & DTOs                                                                          | Implemented (only `api.ts` actively imported by backend) | None                                                                            | Drift vs Prisma schema (`StoreBalance.pendingBalance`, `OrderItem.attributes`, `Product.attributes`, `SellerOrder.subOrderNumber`)                                                                                                                                       |
| `packages/ui/package.json`                                                                           | UI tokens package manifest                                                                              | Complete                                                 | `@kivora/config`, TS                                                            | `clean` uses undeclared `rimraf`                                                                                                                                                                                                                                         |
| `packages/ui/tsconfig.json`                                                                          | UI TS config                                                                                            | Complete                                                 | base.json                                                                       | Passes `tsc --noEmit`                                                                                                                                                                                                                                                    |
| `packages/ui/src/index.ts`                                                                           | Barrel export                                                                                           | Complete                                                 | Internal                                                                        | None                                                                                                                                                                                                                                                                     |
| `packages/ui/src/tokens/*.ts` (6 files)                                                              | Colors, typography, spacing, radii, shadows, a11y conventions                                           | Complete                                                 | None                                                                            | Imported only by stub apps                                                                                                                                                                                                                                               |
| `packages/ui/src/web/index.ts`                                                                       | Web button/card style presets                                                                           | Complete                                                 | `tokens/*`                                                                      | Unused by any real UI                                                                                                                                                                                                                                                    |
| `packages/validation/package.json`                                                                   | Validation manifest                                                                                     | Complete                                                 | `@kivora/types`, `zod`, `@kivora/config`, TS                                    | `clean` uses undeclared `rimraf`                                                                                                                                                                                                                                         |
| `packages/validation/tsconfig.json`                                                                  | Validation TS config                                                                                    | Complete                                                 | base.json                                                                       | Passes `tsc --noEmit`                                                                                                                                                                                                                                                    |
| `packages/validation/src/index.ts`                                                                   | Barrel export                                                                                           | Complete                                                 | Internal                                                                        | None                                                                                                                                                                                                                                                                     |
| `packages/validation/src/auth.schema.ts`                                                             | Auth Zod schemas                                                                                        | Actively used                                            | zod                                                                             | `forgotPasswordSchema` unused; `sellerRegisterSchema` includes `firstName`/`lastName` ignored by backend                                                                                                                                                                 |
| `packages/validation/src/address.schema.ts`                                                          | Address Zod schema                                                                                      | Unused                                                   | zod                                                                             | Ready for future module                                                                                                                                                                                                                                                  |
| `packages/validation/src/order.schema.ts`                                                            | Checkout/order/payment Zod schemas                                                                      | Unused                                                   | zod                                                                             | Ready for future module                                                                                                                                                                                                                                                  |
| `packages/validation/src/product.schema.ts`                                                          | Product/variant/inventory Zod schemas                                                                   | Unused                                                   | zod                                                                             | Ready for future module                                                                                                                                                                                                                                                  |
| `packages/validation/src/store.schema.ts`                                                            | Store/KYC Zod schemas                                                                                   | Unused                                                   | zod                                                                             | Ready for future module                                                                                                                                                                                                                                                  |

---

## 3. Git and Development History

### 3.1 Repository State

| Field                        | Value                                                                                                                         |
| :--------------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| Current Branch               | `main` (tracking `origin/main`, **ahead by 1 commit**)                                                                        |
| HEAD Commit Hash             | `3ae2ba0d0caa129a89e6dfbe461e328449fac0c7`                                                                                    |
| Remote `origin` (fetch/push) | `https://github.com/AmanChauhan264/Kivora.git` (no embedded credentials)                                                      |
| Local Branches               | `main`                                                                                                                        |
| Remote-Tracking Branches     | `origin/HEAD -> origin/main`, `origin/main`                                                                                   |
| Working Tree Status          | Clean — zero modified or untracked files                                                                                      |
| Uncommitted Work             | None                                                                                                                          |
| Gitignored Files Present     | `.turbo/`, `apps/*/{.turbo,dist,node_modules}`, `apps/backend/.env`, `node_modules/`, `packages/*/{.turbo,dist,node_modules}` |

### 3.2 Latest 30 Commits

```text
3ae2ba0 | 2026-12-29 20:02:03 +0530 | AmanChauhan264 | did something (AHEAD OF ORIGIN)
   Files: apps/backend/src/modules/auth/Kivora.code-workspace (+8),
          apps/backend/src/modules/auth/kivora2.ts (+802),
          apps/backend/tests/env.test.ts (+19/-1),
          apps/backend/tests/security-consistency.test.ts (+606)
489b5da | 2026-12-15 19:44:29 +0530 | AmanChauhan264 | works on phase 3.3 (15 files, +1214/-342)
f0e1bbc | 2026-11-15 11:22:12 +0530 | AmanChauhan264 | orders
87f5e2e | 2026-11-15 11:21:56 +0530 | AmanChauhan264 | project architecture
1ec31d3 | 2026-11-15 11:21:33 +0530 | AmanChauhan264 | auth api
b049eca | 2026-11-15 11:21:16 +0530 | AmanChauhan264 | security remediation
18b9523 | 2026-11-15 11:20:58 +0530 | AmanChauhan264 | authorization test
3ea0306 | 2026-11-15 11:20:37 +0530 | AmanChauhan264 | auth test
58c9331 | 2026-11-15 11:20:20 +0530 | AmanChauhan264 | error ts
e5d6efa | 2026-11-15 11:20:01 +0530 | AmanChauhan264 | token service
1ee7392 | 2026-11-15 11:19:27 +0530 | AmanChauhan264 | validations
bab8dd7 | 2026-11-15 11:18:07 +0530 | AmanChauhan264 | auth types
ef1a441 | 2026-11-15 11:17:45 +0530 | AmanChauhan264 | auth routes
1ce8038 | 2026-11-15 11:17:01 +0530 | AmanChauhan264 | auth controller
be1e500 | 2026-11-15 11:16:40 +0530 | AmanChauhan264 | rate limiter
0cecced | 2026-11-15 11:16:14 +0530 | AmanChauhan264 | error handler
c56e9dc | 2026-11-15 11:15:57 +0530 | AmanChauhan264 | csrf
2d6aa42 | 2026-11-15 11:15:39 +0530 | AmanChauhan264 | authenticate
5ddf941 | 2026-11-15 11:15:18 +0530 | AmanChauhan264 | authorize
793b6c3 | 2026-11-15 11:14:57 +0530 | AmanChauhan264 | auth service
a8a825d | 2026-11-15 11:14:36 +0530 | AmanChauhan264 | env
3ba2adc | 2026-11-15 11:14:17 +0530 | AmanChauhan264 | error codes
df3d711 | 2026-11-15 11:14:02 +0530 | AmanChauhan264 | app
d72f63c | 2026-11-15 11:13:46 +0530 | AmanChauhan264 | sql migrations
5b36887 | 2026-11-15 11:13:21 +0530 | AmanChauhan264 | seed admin
ed6ab84 | 2026-11-15 11:12:59 +0530 | AmanChauhan264 | schema prisma
0049dd0 | 2026-11-15 11:12:44 +0530 | AmanChauhan264 | vite config
274968a | 2026-11-15 11:12:20 +0530 | AmanChauhan264 | readme
a82a1c9 | 2026-11-15 11:12:01 +0530 | AmanChauhan264 | dependencies
e80ba6a | 2026-11-15 11:11:42 +0530 | AmanChauhan264 | env example
```

### 3.3 Identifiable Development Milestones

1. **Initial Architecture & Contracts** (`ee94e93` → `68bebeb`): Architecture docs, shared types (`@kivora/types`), validation schemas (`@kivora/validation`), UI tokens (`@kivora/ui`), config package (`@kivora/config`), stub apps, Docker Compose. _(Note: commit history shows many rapid per-file/repeated commits.)_
2. **Backend Core & Database Architecture (Phase 2)** (`d9764d7` → `c991c43`): Express backend scaffold, Prisma schema, initial + accounting refinement + journal trigger migrations, health endpoint, core middleware, connectivity/env/health/error tests.
3. **Auth Engine & Phase 3.1 Security Remediation** (`e80ba6a` → `f0e1bbc`): `RefreshToken` table, `seed-admin.ts`, auth module (register/login/refresh/logout/logout-all/me), CSRF, rate limiter, RBAC/KYC/ownership middleware, `auth.test.ts`, `authorization.test.ts`, `security-remediation.test.ts`, `AUTH_API.md`.
4. **Phase 3.3 Security Consistency & Outbox** (`489b5da`, 2026-12-15): `SessionFamily`, `RevokedAccessToken`, `AuthOutboxEvent`, `User.tokenVersion` + `sessionsInvalidatedAt`, `SELECT ... FOR UPDATE` refresh serialization, PG-authoritative revocation fallback + 503 fail-closed, `AuthOutboxService`, strict `TRUST_PROXY` CIDR/IP validation, eager Redis startup connect.
5. **Local Unpushed Commit** (`3ae2ba0`, 2026-12-29): Added `security-consistency.test.ts` and updated `env.test.ts`, **plus accidentally committed** `kivora2.ts` and `Kivora.code-workspace`.

---

## 4. Technology Stack & Dependency Inventory

### 4.1 Verified Local Runtime Tools

- **Node.js:** `v24.18.0` (engine requirement: `>=20.0.0`)
- **pnpm:** `9.15.9` (engine requirement: `>=9.0.0`)
- **Git:** `2.51.0.windows.1`
- **Docker:** `29.9.3` (containers currently running: `kivora-postgres`, `kivora-redis`, plus an unrelated `hungry_beaver` `redis:7-alpine` container)

### 4.2 Complete Stack Matrix (Declared vs Lockfile-Installed vs Planned)

| Technology / Package                   | Declared Range                | Lockfile Exact Version      | Status Category              | Notes / Usage                                                                       |
| :------------------------------------- | :---------------------------- | :-------------------------- | :--------------------------- | :---------------------------------------------------------------------------------- |
| Node.js                                | `>=20.0.0`                    | `v24.18.0` (system)         | Installed & actively used    | `@types/node` is `20.19.43` (minor mismatch with Node 24 runtime)                   |
| pnpm                                   | `>=9.0.0` / `9.15.9`          | `9.15.9`                    | Installed & actively used    | Workspace manager                                                                   |
| Turborepo (`turbo`)                    | `^2.3.3`                      | `2.11.11`                   | Installed & actively used    | Root task pipeline                                                                  |
| TypeScript (`typescript`)              | `^5.7.2`                      | `5.9.3`                     | Installed & actively used    | Backend currently fails `tsc --noEmit`                                              |
| Express (`express`)                    | `^4.21.2`                     | `4.22.3`                    | Installed & actively used    | Backend HTTP framework                                                              |
| Prisma (`prisma`, `@prisma/client`)    | `^5.22.0`                     | `5.22.0`                    | Installed & actively used    | CLI printed update notice `5.22.0 -> 8.0.1` (major)                                 |
| PostgreSQL                             | `postgres:16-alpine` (Docker) | Running (`kivora-postgres`) | Installed & actively used    | Port 5432, healthy                                                                  |
| Redis                                  | `redis:7-alpine` (Docker)     | Running (`kivora-redis`)    | Installed & actively used    | Port 6379, healthy (AOF enabled)                                                    |
| `ioredis`                              | `^5.4.2`                      | `5.11.1`                    | Installed & actively used    | Revocation cache & rate limiter                                                     |
| `zod`                                  | `^3.23.8`                     | `3.25.76`                   | Installed & actively used    | Env & request body validation                                                       |
| `argon2`                               | `^0.45.2`                     | `0.45.2`                    | Installed & actively used    | Argon2id password hashing                                                           |
| `jsonwebtoken`                         | `^9.0.3`                      | `9.0.3`                     | Installed & actively used    | Access token signing/verification                                                   |
| `helmet`                               | `^8.0.0`                      | `8.3.0`                     | Installed & actively used    | Security headers                                                                    |
| `cors`                                 | `^2.8.5`                      | `2.8.6`                     | Installed & actively used    | Origin allowlist CORS                                                               |
| `cookie-parser`                        | `^1.4.7`                      | `1.4.7`                     | Installed & actively used    | HttpOnly cookie parsing                                                             |
| `dotenv`                               | `^16.4.7`                     | `16.6.1`                    | Installed & actively used    | `.env` loading                                                                      |
| `vitest`                               | `^2.1.8`                      | `2.1.9`                     | Installed & actively used    | Backend test runner                                                                 |
| `supertest`                            | `^7.0.0`                      | `7.3.2`                     | Installed & actively used    | HTTP integration tests                                                              |
| `tsx`                                  | `^4.19.2`                     | `4.23.15`                   | Installed & actively used    | Dev watcher & seed runner                                                           |
| `eslint`                               | `^8.57.1`                     | `8.57.1`                    | Installed & misconfigured    | **ESLint 8 is EOL**; uses `eslint.config.mjs` without `ESLINT_USE_FLAT_CONFIG=true` |
| `@typescript-eslint/parser` / `plugin` | `^7.18.0`                     | `7.18.0`                    | Installed & actively used    | Used by `eslint.config.mjs`                                                         |
| `prettier`                             | `^3.4.2`                      | `3.10.1`                    | Installed & actively used    | Formatting                                                                          |
| `rimraf`                               | Not declared                  | Not installed               | **Referenced but missing**   | Called by `clean` scripts in all 7 workspace `package.json` files                   |
| React / React Native / Expo            | None                          | None                        | **Planned, not implemented** | Docs target Phase 6 (`apps/mobile`)                                                 |
| Next.js                                | None                          | None                        | **Planned, not implemented** | Docs target Phases 7–8 (`seller-web`, `admin-web`)                                  |
| Tailwind CSS                           | None                          | None                        | **Planned, not implemented** | Only config file `packages/config/tailwind/tailwind.config.js` exists               |
| Redux Toolkit / TanStack Query         | None                          | None                        | **Planned, not implemented** | Mentioned in docs only                                                              |
| Socket.IO / `@socket.io/redis-adapter` | None                          | None                        | **Planned, not implemented** | Only `packages/types/src/socket.ts` exists                                          |
| Razorpay SDK / Cloudinary SDK          | None                          | None                        | **Planned, not implemented** | Env placeholders only                                                               |
| Winston                                | None                          | None                        | **Planned / doc mismatch**   | Docs say Winston; `logger.ts` uses `JSON.stringify` + `console.*`                   |
| Testcontainers / Playwright / Maestro  | None                          | None                        | **Planned, not implemented** | Mentioned in docs only                                                              |
| `@types/express`                       | `^4.17.21`                    | `4.17.25`                   | Installed & actively used    | Dev dep                                                                             |
| `@types/cors`                          | `^2.8.17`                     | `2.8.19`                    | Installed & actively used    | Dev dep                                                                             |
| `@types/cookie-parser`                 | `^1.4.10`                     | `1.4.10`                    | Installed & actively used    | Dev dep                                                                             |
| `@types/jsonwebtoken`                  | `^9.0.10`                     | `9.0.10`                    | Installed & actively used    | Dev dep                                                                             |
| `@types/node`                          | `^20.17.10`                   | `20.19.43`                  | Installed & actively used    | Dev dep (targets Node 20 while running Node 24)                                     |
| `@types/supertest`                     | `^6.0.2`                      | `6.0.3`                     | Installed & actively used    | Major mismatch (`supertest` v7 with `@types/supertest` v6)                          |

---

## 5. Architecture Analysis

### 5.1 Actual Implemented Architecture vs Intended Future Architecture

```mermaid
flowchart TB
    subgraph Implemented["CURRENTLY IMPLEMENTED"]
        HTTP["HTTP Client / Supertest"] --> Express["@kivora/backend (Express 4 + TS)"]
        Express --> Health["health module (/api/v1/health)"]
        Express --> Auth["auth module (/api/v1/auth/*)"]
        Auth --> Token["TokenService"]
        Auth --> Outbox["AuthOutboxService (5s poll + onReady)"]
        Auth --> PG[("PostgreSQL 16 (33 models, 5 migrations)")]
        Token --> Redis[("Redis 7 (cache + rate limits)")]
        Token -.->|"fallback / fail-closed 503"| PG
        Outbox --> Redis
        Outbox --> PG
        Express --> Shared["@kivora/types (api.ts), @kivora/validation (auth.schema.ts)"]
    end

    subgraph Stubs["STUB PACKAGES (NO RUNTIME)"]
        Mob["apps/mobile (13-line stub)"]
        Seller["apps/seller-web (12-line stub)"]
        Admin["apps/admin-web (12-line stub)"]
        UI["@kivora/ui (tokens only)"]
        Mob --> UI
        Seller --> UI
        Admin --> UI
    end

    subgraph Planned["PLANNED (NOT IMPLEMENTED)"]
        FutureMods["catalog, inventory, cart, orders, payments, ledger, payouts, reviews, admin, notifications"]
        WS["Socket.IO + Redis Adapter"]
        Ext["Razorpay & Cloudinary SDKs"]
    end
```

### 5.2 Backend Request Lifecycle & Middleware Execution Order

Defined in `apps/backend/src/app.ts:17-80`:

1. `app.set('trust proxy', trustProxy)` — from `options?.trustProxy` or `parseTrustProxySetting(env.TRUST_PROXY)` (default `'false'`).
2. `helmet()` — default security headers.
3. `cors(...)` — allowlist from `env.CORS_ORIGIN` (comma-separated, `*` stripped), `credentials: true`, rejects untrusted origins with `callback(null, false)` (no 500 error), allows requests with no `Origin` header (mobile/curl).
4. `express.json({ limit: '10mb' })` — no `verify` hook preserving `rawBody` yet.
5. `express.urlencoded({ extended: true, limit: '10mb' })`.
6. `cookieParser()`.
7. `requestIdMiddleware` — echoes or generates `x-request-id` UUID (`req.id`).
8. `requestLoggerMiddleware` — logs JSON on `res.on('finish')`.
9. Routes:
   - `app.use('/api/v1', healthRoutes)`
   - `app.use('/api/v1/auth', authRoutes)`
10. `notFoundMiddleware` — returns standardized 404 JSON envelope.
11. `errorHandlerMiddleware` — maps `AppError`, `ZodError`, Prisma `P2002`/`P2025`, and fallback 500.

### 5.3 Server Startup & Shutdown (`apps/backend/src/server.ts`)

1. `prisma.$connect()` (mandatory; startup throws if PG unavailable).
2. `RedisService.connect()` (eager; throws only if `REDIS_REQUIRED=true`, otherwise logs warning and runs degraded in PG-authoritative mode).
3. `AuthOutboxService.startWorker()` (5s `setInterval(...).unref()` + registers `RedisService.onReady` flush listener). If `redisReady`, immediately calls `AuthOutboxService.flushPendingEvents()`.
4. `server.listen(env.PORT)`.
5. On `SIGTERM`/`SIGINT`: stops outbox worker, closes HTTP server, disconnects Prisma & Redis (`Promise.allSettled`), force-exits after 10s timeout.

### 5.4 Dual-Path Token Revocation & Transactional Outbox Flow

```mermaid
sequenceDiagram
    autonumber
    actor C as Client
    participant MW as authenticateAccessToken
    participant TS as TokenService
    participant R as Redis 7
    participant PG as PostgreSQL 16
    participant OB as AuthOutboxService

    C->>MW: Request (Bearer JWT or kivora_access_token cookie)
    alt Cookie Auth
        MW->>MW: validateCsrfForCookieAuth(req)
    end
    MW->>TS: verifyAccessToken(token)
    Note over TS: checks signature, exp, iss, aud, token_type==='access'
    MW->>TS: isTokenRevoked(payload)
    TS->>R: MGET revoked:jti:<jti>, auth:user_state:<sub >, auth:family_state:<familyId>
    alt Redis ready & cache hit
        R-->>TS: revoked or active (30s max positive TTL)
    else Cache miss OR Redis error/offline
        TS->>PG: SELECT User, SessionFamily, RevokedAccessToken
        alt PG unavailable
            TS-->>MW: throw 503 ServiceUnavailableError (fail-closed)
        else PG responds
            PG-->>TS: authoritative revocation state
            TS->>R: best-effort SETEX cache warm (30s max if active, full TTL if revoked)
        end
    end
    Note over OB,PG: On logout / logout-all / reuse detection:
    PG->>OB: Enqueue AuthOutboxEvent INSIDE same DB tx
    OB->>R: Post-commit immediate flush (non-fatal if Redis down)
    OB-->>R: 5s background worker + onReady reconnect retry (max 20)
```

### 5.5 Refresh-Token Rotation & Reuse Detection Flow

```mermaid
sequenceDiagram
    autonumber
    actor C as Client
    participant S as AuthService.refreshToken
    participant PG as PostgreSQL 16
    participant OB as AuthOutboxService

    C->>S: POST /api/v1/auth/refresh (body or HttpOnly cookie)
    S->>PG: findUnique RefreshToken by SHA-256(token)
    alt Not found
        S-->>C: 401 TOKEN_INVALID
    else Found (locate familyId)
        S->>PG: BEGIN TX
        S->>PG: SELECT id, isRevoked, expiresAt FROM SessionFamily WHERE id=:familyId FOR UPDATE
        S->>PG: re-read RefreshToken by id
        alt Family or token already revoked (REUSE!)
            S->>PG: Mark SessionFamily + all RefreshTokens revoked
            S->>PG: Enqueue AuthOutboxEvent (REDIS_REVOKE_FAMILY)
            S->>PG: COMMIT TX (revocation persisted!)
            S->>OB: processEventsByIds([outboxEventId])
            S-->>C: 401 TOKEN_REUSE_DETECTED
        else Expired
            S-->>C: 401 TOKEN_EXPIRED
        else User inactive
            S-->>C: 403 FORBIDDEN_ACCESS
        else Valid
            S->>PG: Conditional UPDATE RefreshToken SET isRevoked=true WHERE id=:id AND isRevoked=false
            S->>PG: Generate new Access JWT + opaque 256-bit Refresh Token
            S->>PG: Extend SessionFamily.expiresAt if needed + INSERT new RefreshToken
            S->>PG: COMMIT TX
            S->>OB: Best-effort warm Redis positive cache (<=30s TTL)
            S-->>C: 200 OK { user, tokens } + Set-Cookie
        end
    end
```

### 5.6 External Service Integrations

- **Razorpay:** **Not implemented.** Env vars (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) are optional Zod fields in `env.ts`; no SDK installed, no client/webhook handler.
- **Cloudinary:** **Not implemented.** Env vars (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) are optional Zod fields; no SDK installed, no upload signing service.

---

## 6. Backend API Inventory

### 6.1 Endpoint Summary Table

| HTTP method | Endpoint                         | Authentication                                                            | Allowed roles                         | Controller/service                                                 | Validation                                                 | Status                                                     |
| :---------- | :------------------------------- | :------------------------------------------------------------------------ | :------------------------------------ | :----------------------------------------------------------------- | :--------------------------------------------------------- | :--------------------------------------------------------- |
| `GET`       | `/api/v1/health`                 | Public                                                                    | All                                   | `HealthController.getHealth`                                       | None                                                       | Implemented                                                |
| `POST`      | `/api/v1/auth/register/customer` | Public                                                                    | All (assigns `CUSTOMER`)              | `AuthController.registerCustomer` → `AuthService.registerCustomer` | `registerRateLimiter`, `customerRegisterSchema`            | Implemented                                                |
| `POST`      | `/api/v1/auth/register/seller`   | Public                                                                    | All (assigns `SELLER`, KYC `PENDING`) | `AuthController.registerSeller` → `AuthService.registerSeller`     | `registerRateLimiter`, `sellerRegisterSchema`              | Implemented (bug: ignores `firstName`/`lastName`)          |
| `POST`      | `/api/v1/auth/login`             | Public                                                                    | All active users                      | `AuthController.login` → `AuthService.login`                       | `loginRateLimiter`, `loginSchema`                          | Implemented                                                |
| `POST`      | `/api/v1/auth/refresh`           | Opaque refresh token (body or cookie) + CSRF on cookie                    | All active users                      | `AuthController.refreshToken` → `AuthService.refreshToken`         | `refreshRateLimiter`, `csrfProtection`, manual empty check | Implemented                                                |
| `POST`      | `/api/v1/auth/logout`            | Optional refresh token / access token (Bearer or cookie) + CSRF on cookie | All                                   | `AuthController.logout` → `AuthService.logout`                     | `csrfProtection`                                           | Implemented (no rate limiter; silent 200 on empty request) |
| `POST`      | `/api/v1/auth/logout-all`        | Required (`authenticateAccessToken`)                                      | All authenticated                     | `AuthController.logoutAll` → `AuthService.logoutAll`               | Auth + CSRF if cookie                                      | Implemented (no rate limiter)                              |
| `GET`       | `/api/v1/auth/me`                | Required (`authenticateAccessToken`)                                      | All authenticated                     | `AuthController.getMe` → `AuthService.getCurrentUser`              | Auth + CSRF if cookie                                      | Implemented                                                |

_No other routes are registered._ All other routes fall through to `notFoundMiddleware` (`404 RESOURCE_NOT_FOUND`).

### 6.2 Detailed Endpoint Specifications

1. **`GET /api/v1/health`**
   - Params/Body: None.
   - Response: `{ success: true, statusCode: 200|503, message, data: { status: 'healthy'|'degraded'|'unhealthy', service: 'kivora-backend', timestamp, uptimeSeconds, environment, components: { database: { status, latencyMs? }, redis: { status, latencyMs? } } } }`. Note: `degraded` (one up, one down) still returns HTTP `200`.
   - DB/Redis ops: `SELECT 1` via Prisma; `PING` via `RedisService.checkHealth()`.
   - Tests: `health.test.ts`, `connectivity.test.ts`.
   - Limitation: Health check does not reflect `AuthOutboxEvent` backlog depth or pending migration state.

2. **`POST /api/v1/auth/register/customer`**
   - Body (`customerRegisterSchema`): `email` (trimmed, email), `password` (≥8 chars, upper, lower, digit), `firstName` (≥2), `lastName` (≥2), `phone?` (`/^[6-9]\d{9}$/`).
   - Rate limit: 15/hr/IP (`register`).
   - DB ops: Checks duplicate email & phone, creates `User` (`role: 'CUSTOMER'`, `tokenVersion: 1`), `CustomerProfile`, `SessionFamily`, `RefreshToken` (SHA-256 hash) in a transaction.
   - Redis ops: Best-effort positive cache warm (`auth:user_state:<id>`, `auth:family_state:<fid>`, TTL ≤ 30s).
   - Response: `201 Created` with `{ user, tokens: { accessToken, refreshToken, expiresIn, tokenType: 'Bearer' } }` + `Set-Cookie: kivora_refresh_token=...`.
   - Errors: `400 VALIDATION_ERROR`, `409 CONFLICT_ERROR`, `429 RATE_LIMIT_EXCEEDED`.
   - Tests: `auth.test.ts`.

3. **`POST /api/v1/auth/register/seller`**
   - Body (`sellerRegisterSchema`): extends `customerRegisterSchema` + `storeName` (≥3), `panNumber` (PAN regex, uppercased), `gstin?` (GSTIN regex or `""`, uppercased).
   - Rate limit: 15/hr/IP (`register`).
   - DB ops: Checks duplicate email, phone, PAN; generates unique slug loop; creates `User` (`role: 'SELLER'`), `SellerProfile` (`kycVerified: false`), `Store` (`status: 'PENDING'`), `SessionFamily`, `RefreshToken` in a transaction.
   - Redis ops: Best-effort positive cache warm.
   - Response: `201 Created` + `Set-Cookie: kivora_refresh_token=...`.
   - Errors: `400 VALIDATION_ERROR`, `409 CONFLICT_ERROR` (also P2002 on duplicate `gstin` or slug race), `429`.
   - Tests: `auth.test.ts`.
   - **Limitation / Bug:** `input.firstName` and `input.lastName` are required by schema validation but never persisted. No `CustomerProfile` is created. Also returns `refreshToken` in JSON body even for web clients.

4. **`POST /api/v1/auth/login`**
   - Body (`loginSchema`): `email`, `password` (≥8 chars).
   - Rate limit: 10 / 15m / IP (`login`).
   - DB ops: Finds `User` with profiles/store; verifies Argon2id password (or dummy hash if missing); checks `isActive`; creates new `SessionFamily` + `RefreshToken` in a transaction using current `User.tokenVersion`.
   - Redis ops: Best-effort positive cache warm.
   - Response: `200 OK` + `Set-Cookie: kivora_refresh_token=...`.
   - Errors: `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS`, `403 FORBIDDEN_ACCESS` (inactive), `429`.
   - Tests: `auth.test.ts`.
   - Limitation: `DUMMY_HASH` is invalid base64/hash format, so timing mitigation does not perform a true Argon2id computation.

5. **`POST /api/v1/auth/refresh`**
   - Inputs: `req.body.refreshToken` OR cookie `kivora_refresh_token`.
   - Middleware: `refreshRateLimiter` (30 / 15m / IP), `csrfProtection` (enforced only if cookie-authenticated without explicit body/Bearer).
   - DB ops: Finds `RefreshToken` by SHA-256 hash; locks `SessionFamily` row `FOR UPDATE`; re-reads `RefreshToken`; on reuse revokes entire family + all tokens + enqueues `REDIS_REVOKE_FAMILY` outbox event **and commits** before throwing `401 TOKEN_REUSE_DETECTED`; otherwise atomically rotates token and extends `SessionFamily.expiresAt` if needed.
   - Redis ops: On reuse flushes outbox event; on rotation warms positive cache.
   - Response: `200 OK` + new `Set-Cookie`. Clears auth cookies on any error.
   - Errors: `400 BAD_REQUEST`, `401 TOKEN_INVALID` / `TOKEN_EXPIRED` / `TOKEN_REUSE_DETECTED`, `403 FORBIDDEN_ACCESS` (CSRF or inactive user), `429`.
   - Tests: `auth.test.ts`, `security-remediation.test.ts`, `security-consistency.test.ts`.

6. **`POST /api/v1/auth/logout`**
   - Inputs: Optional `req.body.refreshToken` / `kivora_refresh_token` cookie, optional `Authorization: Bearer` / `kivora_access_token` cookie.
   - Middleware: `csrfProtection`.
   - DB ops: Single transaction revoking resolved `SessionFamily`(ies), all their `RefreshToken`s, upserting `RevokedAccessToken` (`jti`), and enqueuing `REDIS_REVOKE_FAMILY` / `REDIS_REVOKE_JTI` outbox events.
   - Redis ops: Post-commit immediate flush of outbox events (non-fatal if Redis down).
   - Response: `200 OK { loggedOut: true }`; clears both cookies **only after durable PG commit succeeds**.
   - Errors: `403` (CSRF), `500` (if PG fails; cookies preserved).
   - Tests: `auth.test.ts`, `security-remediation.test.ts`, `security-consistency.test.ts`.
   - Limitation: No rate limiter. If called with no valid token/cookie, returns `200 { loggedOut: true }` without error. If an access token belongs to User A and a refresh token belongs to User B, `logout` would revoke both families without verifying they belong to the same user.

7. **`POST /api/v1/auth/logout-all`**
   - Middleware: `authenticateAccessToken`.
   - DB ops: Single transaction incrementing `User.tokenVersion`, setting `sessionsInvalidatedAt = now`, revoking all `SessionFamily` and `RefreshToken` rows for `userId`, enqueuing `REDIS_UPDATE_USER_VERSION` outbox event.
   - Redis ops: Post-commit immediate flush of outbox event.
   - Response: `200 OK { loggedOutAll: true }`; clears auth cookies.
   - Errors: `401`, `403` (CSRF if cookie), `503` (both Redis & PG down).
   - Tests: `auth.test.ts`, `security-remediation.test.ts`, `security-consistency.test.ts`.

8. **`GET /api/v1/auth/me`**
   - Middleware: `authenticateAccessToken`.
   - DB ops: `user.findUnique` including `customerProfile` & `sellerProfile.store`.
   - Response: `200 OK { user }`.
   - Errors: `401`, `403` (CSRF if cookie), `404 RESOURCE_NOT_FOUND`, `503`.
   - Tests: `auth.test.ts`, `security-remediation.test.ts`, `security-consistency.test.ts`.

---

## 7. Database Architecture Audit

### 7.1 Live PostgreSQL Migration Status

Verified via `pnpm --filter @kivora/backend prisma:status` and read-only SQL query on `_prisma_migrations` (`kivora-postgres` / `kivora_db`):

**Status: Database schema is up to date (5 of 5 migrations applied, 0 rolled back).**

| Migration                                               | Status  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                      |
| :------------------------------------------------------ | :------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261113000000_init`                                   | Applied | Initial 25 models, 12 enums, PKs, FKs, indexes                                                                                                                                                                                                                                                                                                                                                               |
| `20261113010000_integrity_and_accounting_refinements`   | Applied | Added `PaymentAttempt`, `FinancialAccount`, `JournalTransaction`, `JournalEntry`; `Order.shippingAddressSnapshot`; `OrderItem.taxRate`; `SellerOrder.currency`; `StoreBalance.pendingSettlementBalance` (dropped `pendingBalance`); `PaymentRefund.status` enum; `Review.orderItemId` & default `isVerified: false`; partial unique index `Address_user_single_default_idx`; immutability + balance triggers |
| `20261114000000_enforce_journal_transaction_entries`    | Applied | Deferred constraint trigger `trg_journal_transaction_require_entries` on `JournalTransaction`                                                                                                                                                                                                                                                                                                                |
| `20261114010000_auth_refresh_tokens`                    | Applied | Added `RefreshToken` table                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261215010000_security_consistency_revocation_outbox` | Applied | Added `AuthOutboxStatus`, `AuthOutboxEvent`, `SessionFamily`, `RevokedAccessToken`, `User.tokenVersion`, `User.sessionsInvalidatedAt`; backfilled `SessionFamily` from `RefreshToken`; added FK `RefreshToken.familyId -> SessionFamily.id`                                                                                                                                                                  |

### 7.2 Enums (16 Total)

- `UserRole`: `CUSTOMER`, `SELLER`, `ADMIN`
- `AuthOutboxStatus`: `PENDING`, `PROCESSED`, `FAILED`
- `StoreStatus`: `PENDING`, `ACTIVE`, `SUSPENDED`, `REJECTED`
- `ProductStatus`: `DRAFT`, `ACTIVE`, `ARCHIVED`
- `ReservationStatus`: `ACTIVE`, `COMMITTED`, `RELEASED`, `EXPIRED`
- `DiscountType`: `PERCENTAGE`, `FIXED_AMOUNT`
- `OrderStatus`: `PENDING_PAYMENT`, `PAID`, `PROCESSING`, `PARTIALLY_SHIPPED`, `SHIPPED`, `PARTIALLY_DELIVERED`, `DELIVERED`, `PARTIALLY_CANCELLED`, `CANCELLED`, `EXPIRED`
- `SellerOrderStatus`: `PENDING_PAYMENT`, `PAID`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `CANCELLED`
- `PaymentStatus`: `CREATED`, `PENDING`, `CAPTURED`, `FAILED`, `PARTIALLY_REFUNDED`, `REFUNDED`
- `RefundStatus`: `PENDING`, `PROCESSED`, `FAILED`
- `WebhookStatus`: `PROCESSING`, `COMPLETED`, `FAILED`
- `AccountType`: `ASSET`, `LIABILITY`, `EQUITY`, `REVENUE`, `EXPENSE`
- `EntryDirection`: `DEBIT`, `CREDIT`
- `LedgerEntryType`: `CREDIT`, `DEBIT`, `PAYOUT`
- `LedgerCategory`: `ORDER_EARNINGS`, `COMMISSION_FEE`, `COMMISSION_GST`, `REFUND_REVERSAL`, `PAYOUT_DISBURSEMENT`
- `PayoutStatus`: `PENDING`, `ELIGIBLE`, `PROCESSING`, `COMPLETED`, `FAILED`

### 7.3 Complete Model Lifecycle & Row-Count Matrix (33 Models)

_(All 33 models are confirmed present in both `schema.prisma` and live PostgreSQL.)_

| Model                  | Live Rows | Key Unique / Special Indexes                                  | Key FK Delete Rules                                                       | Schema | Migrated |  Service  |   API    | Tested |
| :--------------------- | :-------: | :------------------------------------------------------------ | :------------------------------------------------------------------------ | :----: | :------: | :-------: | :------: | :----: |
| `User`                 |    55     | `email` (U), `phone` (U)                                      | Root entity                                                               |   Y    |    Y     |     Y     |    Y     |   Y    |
| `SessionFamily`        |    53     | `userId`, `isRevoked`, `expiresAt`                            | `userId` → Cascade                                                        |   Y    |    Y     |     Y     |    Y     |   Y    |
| `RefreshToken`         |    69     | `tokenHash` (U + **redundant** idx), `familyId`               | `userId`, `familyId` → Cascade                                            |   Y    |    Y     |     Y     |    Y     |   Y    |
| `RevokedAccessToken`   |     0     | `jti` (PK)                                                    | `userId` → Cascade (nullable)                                             |   Y    |    Y     |     Y     |    Y     |   Y    |
| `AuthOutboxEvent`      |     0     | `[status, nextRetryAt]`, `createdAt`                          | None                                                                      |   Y    |    Y     |     Y     | Indirect |   Y    |
| `CustomerProfile`      |    14     | `userId` (U)                                                  | `userId` → Cascade                                                        |   Y    |    Y     |     Y     |    Y     |   Y    |
| `SellerProfile`        |    23     | `userId` (U), `panNumber` (U), `gstin` (U)                    | `userId` → Cascade                                                        |   Y    |    Y     |     Y     |    Y     |   Y    |
| `Store`                |    23     | `sellerProfileId` (U), `slug` (U)                             | `sellerProfileId` → Restrict                                              |   Y    |    Y     |     Y     |    Y     |   Y    |
| `Address`              |     3     | Partial unique `WHERE "isDefault" = true`                     | `userId` → Cascade                                                        |   Y    |    Y     |     N     |    N     |   N    |
| `Category`             |    14     | `slug` (U)                                                    | `parentId` → SetNull                                                      |   Y    |    Y     | Seed only |    N     |   N    |
| `Product`              |     0     | `slug` (U), `[storeId,status]`, `[categoryId,status]`         | `storeId` → Cascade, `categoryId` → Restrict                              |   Y    |    Y     |     N     |    N     |   N    |
| `ProductImage`         |     0     | `productId`                                                   | `productId` → Cascade                                                     |   Y    |    Y     |     N     |    N     |   N    |
| `ProductVariant`       |     0     | `sku` (U)                                                     | `productId` → Cascade                                                     |   Y    |    Y     |     N     |    N     |   N    |
| `InventoryItem`        |     0     | `variantId` (U)                                               | `variantId` → Cascade                                                     |   Y    |    Y     |     N     |    N     |   N    |
| `InventoryReservation` |     0     | `[variantId,status]`, `expiresAt`, `orderId`                  | `variantId` → Cascade (**no FK on `orderId`**)                            |   Y    |    Y     |     N     |    N     |   N    |
| `Cart`                 |     0     | `userId` (U)                                                  | `userId` → Cascade                                                        |   Y    |    Y     |     N     |    N     |   N    |
| `CartItem`             |     0     | `[cartId,variantId]` (U)                                      | `cartId`, `variantId` → Cascade                                           |   Y    |    Y     |     N     |    N     |   N    |
| `Coupon`               |     0     | `code` (U + **redundant** idx)                                | **No FK on `storeId`**                                                    |   Y    |    Y     |     N     |    N     |   N    |
| `Order`                |     0     | `orderNumber` (U), `paymentId` (U, **no FK**)                 | `userId`, `shippingAddressId` → Restrict                                  |   Y    |    Y     |     N     |    N     |   N    |
| `SellerOrder`          |     0     | `subOrderNumber` (U)                                          | `orderId`, `storeId` → Restrict                                           |   Y    |    Y     |     N     |    N     |   N    |
| `OrderItem`            |     0     | `sellerOrderId`, `variantId`                                  | `sellerOrderId` → Cascade, `variantId` → SetNull (**no FK on `storeId`**) |   Y    |    Y     |     N     |    N     |   N    |
| `Payment`              |     0     | `orderId` (U), `razorpayOrderId` (U), `razorpayPaymentId` (U) | `orderId` → Restrict                                                      |   Y    |    Y     |     N     |    N     |   N    |
| `PaymentAttempt`       |     0     | `gatewayAttemptId` (U)                                        | `paymentId` → Cascade                                                     |   Y    |    Y     |     N     |    N     |   N    |
| `PaymentRefund`        |     0     | `razorpayRefundId` (U)                                        | `paymentId` → Restrict, `sellerOrderId` → SetNull                         |   Y    |    Y     |     N     |    N     |   N    |
| `ProcessedWebhook`     |     0     | `eventId` (U)                                                 | None                                                                      |   Y    |    Y     |     N     |    N     |   N    |
| `FinancialAccount`     |    10     | `accountNumber` (U)                                           | `storeId` → Restrict (nullable)                                           |   Y    |    Y     |     N     |    N     |   N    |
| `JournalTransaction`   |     2     | `referenceKey` (U), `reversalOfId` (U)                        | `reversalOfId` → SetNull                                                  |   Y    |    Y     |     N     |    N     |   N    |
| `JournalEntry`         |     4     | `transactionId`, `accountId`                                  | `transactionId`, `accountId` → Restrict                                   |   Y    |    Y     |     N     |    N     |   N    |
| `StoreBalance`         |     0     | `storeId` (U)                                                 | `storeId` → Cascade                                                       |   Y    |    Y     |     N     |    N     |   N    |
| `SellerLedgerEntry`    |     0     | `referenceId` (U)                                             | `storeId` → Restrict; others → SetNull                                    |   Y    |    Y     |     N     |    N     |   N    |
| `SellerPayout`         |     0     | `bankReferenceNumber` (U)                                     | `storeId` → Restrict                                                      |   Y    |    Y     |     N     |    N     |   N    |
| `Review`               |     0     | `orderItemId` (U), `[userId,productId]` (U)                   | `userId`, `productId` → Cascade; `orderItemId` → SetNull                  |   Y    |    Y     |     N     |    N     |   N    |
| `Notification`         |     0     | `[userId, isRead]`                                            | `userId` → Cascade                                                        |   Y    |    Y     |     N     |    N     |   N    |

### 7.4 Entity-Relationship Diagram (Actual Implemented Schema)

```mermaid
erDiagram
    User ||--o| CustomerProfile : "1:0..1"
    User ||--o| SellerProfile : "1:0..1"
    User ||--o{ SessionFamily : "1:N"
    User ||--o{ RefreshToken : "1:N"
    SessionFamily ||--o{ RefreshToken : "1:N"
    User ||--o{ RevokedAccessToken : "1:N"
    User ||--o{ Address : "1:N"
    User ||--o| Cart : "1:0..1"
    User ||--o{ Order : "1:N"
    User ||--o{ Review : "1:N"
    User ||--o{ Notification : "1:N"

    SellerProfile ||--o| Store : "1:0..1"
    Store ||--o{ Product : "1:N"
    Store ||--o{ SellerOrder : "1:N"
    Store ||--o| StoreBalance : "1:0..1"
    Store ||--o{ SellerLedgerEntry : "1:N"
    Store ||--o{ FinancialAccount : "1:N"
    Store ||--o{ SellerPayout : "1:N"

    Category ||--o{ Category : "parent/children"
    Category ||--o{ Product : "1:N"

    Product ||--o{ ProductImage : "1:N"
    Product ||--o{ ProductVariant : "1:N"
    Product ||--o{ Review : "1:N"

    ProductVariant ||--o| InventoryItem : "1:0..1"
    ProductVariant ||--o{ InventoryReservation : "1:N"
    ProductVariant ||--o{ CartItem : "1:N"
    ProductVariant ||--o{ OrderItem : "1:N"

    Cart ||--o{ CartItem : "1:N"

    Address ||--o{ Order : "shipping"
    Order ||--o{ SellerOrder : "splits into"
    Order ||--o| Payment : "paid via"
    SellerOrder ||--o{ OrderItem : "1:N"
    SellerOrder ||--o{ PaymentRefund : "1:N"
    SellerOrder ||--o{ SellerLedgerEntry : "1:N"
    OrderItem ||--o| Review : "verified"

    Payment ||--o{ PaymentAttempt : "1:N"
    Payment ||--o{ PaymentRefund : "1:N"

    FinancialAccount ||--o{ JournalEntry : "1:N"
    JournalTransaction ||--o{ JournalEntry : "1:N"
    JournalTransaction ||--o| JournalTransaction : "reversalOf"
    JournalTransaction ||--o{ SellerLedgerEntry : "projection"
    SellerPayout ||--o{ SellerLedgerEntry : "disbursement"
```

_(Note: `AuthOutboxEvent`, `ProcessedWebhook`, and `Coupon` have no foreign-key relationships in the database.)_

### 7.5 SQL Triggers, Partial Indexes & Financial Integrity Audit

**Live Triggers Verified in PostgreSQL (`information_schema.triggers`):**

1. `trg_journal_entry_immutable` — `BEFORE UPDATE OR DELETE` on `JournalEntry` → `prevent_posted_journal_mutation()` (raises exception).
2. `trg_journal_transaction_immutable` — `BEFORE UPDATE OR DELETE` on `JournalTransaction` → `prevent_posted_journal_mutation()` (raises exception).
3. `trg_enforce_journal_balance` — `AFTER INSERT` (`DEFERRABLE INITIALLY DEFERRED`) on `JournalEntry` → `check_journal_transaction_balanced()` (requires ≥2 entries and zero net debit−credit per currency).
4. `trg_journal_transaction_require_entries` — `AFTER INSERT` (`DEFERRABLE INITIALLY DEFERRED`) on `JournalTransaction` → `check_journal_transaction_has_balanced_entries()` (prevents committing empty or unbalanced `JournalTransaction`).

**Live Partial Unique Index Verified:**

- `Address_user_single_default_idx` — `UNIQUE ("userId") WHERE ("isDefault" = true)`.

**Financial Integrity Gaps Identified:**

- **Zero `CHECK` constraints exist anywhere in PostgreSQL (`pg_constraint` `contype = 'c'` returned 0 rows):**
  - `JournalEntry.amount` is NOT constrained to `amount > 0`; negative or `0.00` entries that cancel out pass both balance triggers!
  - No trigger verifies `JournalEntry.currency = JournalTransaction.currency` or `JournalEntry.currency = FinancialAccount.currency`.
  - No `CHECK` constraints exist on `InventoryItem` (`quantity >= 0`, `reservedQuantity >= 0`, `reservedQuantity <= quantity`), `Review.rating` (`BETWEEN 1 AND 5`), `ProductVariant.price > 0`, `Store.commissionRate` (`0..100`), or `SellerPayout.amount > 0`.
  - `JournalTransaction.isReversed` cannot be flipped from `false` to `true` by an `UPDATE` because `trg_journal_transaction_immutable` blocks **all** updates on `JournalTransaction` (reversals must rely purely on querying `reversedBy` / `reversalOfId`).
  - `SellerLedgerEntry` is NOT protected by an immutability trigger.
  - `Order.paymentId` has no FK to `Payment.id` (redundant alongside `Payment.orderId @unique`).

### 7.6 Seed Behavior

- **`apps/backend/prisma/seed.ts`**: Idempotently upserts 4 parent + 10 child categories (14 total) with commission rates (8%–15%). Live DB confirms 14 rows.
- **`apps/backend/prisma/seed-admin.ts`**: Creates one `ADMIN` user with `CustomerProfile` (`Platform Administrator`). Refuses to run without `INITIAL_ADMIN_PASSWORD` meeting ≥12 chars + upper/lower/digit/special regex. Uses `INITIAL_ADMIN_EMAIL` (default `admin@kivora.internal`). Idempotent check by lowercased email.

---

## 8. Authentication & Authorization Audit

### 8.1 Mechanism Inventory

| Mechanism                  | Exact Location                                          | Implementation Summary                                                                                                                                                                                                            |
| :------------------------- | :------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer Registration      | `auth.service.ts:34-149`                                | Checks duplicate email/phone; Argon2id; transactional `User` + `CustomerProfile` + `SessionFamily` + `RefreshToken`; warms Redis                                                                                                  |
| Seller Registration        | `auth.service.ts:154-309`                               | Checks duplicate email/phone/PAN; slug loop; Argon2id; transactional `User` (`SELLER`) + `SellerProfile` (`kycVerified: false`) + `Store` (`PENDING`) + `SessionFamily` + `RefreshToken`. **Drops `firstName`/`lastName`.**       |
| Login                      | `auth.service.ts:314-406`                               | Lowercased email lookup; dummy Argon2 check if missing (malformed `DUMMY_HASH`); Argon2id verify; checks `isActive`; creates `SessionFamily` + `RefreshToken`                                                                     |
| Logout                     | `auth.service.ts:615-690`, `auth.controller.ts:152-194` | Extracts refresh token (body/cookie) and access token (`Authorization` Bearer or `kivora_access_token` cookie); transactional family + refresh + `RevokedAccessToken` revocation + outbox enqueue; clears cookies after PG commit |
| Logout-All                 | `auth.service.ts:696-730`, `auth.controller.ts:199-215` | Requires auth; increments `User.tokenVersion`; sets `sessionsInvalidatedAt`; revokes all `SessionFamily` & `RefreshToken` rows; enqueues `REDIS_UPDATE_USER_VERSION`; clears cookies                                              |
| Refresh Rotation           | `auth.service.ts:413-609`                               | SHA-256 lookup → `SessionFamily` `FOR UPDATE` lock → reuse detection commits revocation before throwing `401 TOKEN_REUSE_DETECTED` → conditional `updateMany(isRevoked: false)` → creates new opaque token & JWT                  |
| Current User               | `auth.service.ts:735-749`, `auth.controller.ts:220-234` | Queries `User` + `customerProfile` + `sellerProfile.store`; strips `passwordHash` via `sanitizeUser`                                                                                                                              |
| Password Hashing           | `auth.service.ts:61-66, 206-211`, `seed-admin.ts:45-50` | Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 4`)                                                                                                                                                                   |
| JWT Claims & Signing       | `token.service.ts:19-53`                                | Claims: `sub`, `email`, `role`, `storeId?`, `familyId?`, `tokenVersion`, `token_type: 'access'`, `jti` (UUID), `iss: 'kivora-backend'`, `aud: 'kivora-app'`, default HS256 via `JWT_ACCESS_SECRET`                                |
| Access Token Lifetime      | `env.ts:106`, `token.service.ts:33, 50`                 | Default `15m` (900s)                                                                                                                                                                                                              |
| Refresh Token Format & TTL | `token.service.ts:58-68, 105-107`                       | 256-bit opaque hex (`crypto.randomBytes(32).toString('hex')`), stored strictly as SHA-256 hash; default `7d`                                                                                                                      |
| Token Verification         | `token.service.ts:73-100`                               | Verifies signature, `iss`, `aud`, `exp`, `token_type === 'access'`. _(Missing explicit `algorithms: ['HS256']`.)_                                                                                                                 |
| Revocation Check           | `token.service.ts:165-277`                              | Redis `MGET` fast-path (30s max positive TTL) → PG fallback (`User.tokenVersion`/`isActive`, `SessionFamily.isRevoked`, `RevokedAccessToken`) → fail-closed `503` if PG also fails                                                |
| Cookie Config              | `auth.controller.ts:17-43`                              | `kivora_refresh_token`: `httpOnly: true`, `secure: prod`, `sameSite: prod ? 'strict' : 'lax'`, `path: '/api/v1/auth'`, hardcoded `maxAge: 7d`. `kivora_access_token` is never set by backend (only read & cleared)                |
| CSRF Defense               | `middleware/csrf.ts:13-73`                              | Checks `Origin`/`Referer` ∈ `CORS_ORIGIN` + presence of `X-Requested-With` or `X-CSRF-Token` when cookie-authenticated without explicit Bearer/body token                                                                         |
| CORS                       | `app.ts:32-59`                                          | Allowlist from `env.CORS_ORIGIN`, strips `*`, `credentials: true`, rejects untrusted with `callback(null, false)`                                                                                                                 |
| Rate Limiting              | `middleware/rate-limiter.ts:20-130`                     | Redis + in-memory fallback per `req.ip`: login (10/15m), register (15/1h), refresh (30/15m)                                                                                                                                       |
| Role / KYC / Ownership     | `middleware/authorize.ts:10-139`                        | `requireRole`, `requireApprovedSeller`, `requireStoreOwnership` implemented & unit-tested, **not mounted on any real API route yet**                                                                                              |
| Admin Provisioning         | `prisma/seed-admin.ts:10-79`                            | CLI-only, requires `INITIAL_ADMIN_PASSWORD` meeting complexity policy                                                                                                                                                             |
| Trust Proxy                | `config/env.ts:15-86, 128-146`, `app.ts:22-26`          | Defaults `'false'` in dev/test; required in prod; rejects `'true'`, `'*'`, `'0.0.0.0/0'`, `'::/0'`; accepts hop count 1–10, presets (`loopback`, `linklocal`, `uniquelocal`), or validated IP/CIDR                                |

### 8.2 Review of Security Findings SEC-01 through SEC-07

| ID         | Topic                                           | Remediation Status                    | Verification & Remaining Gaps                                                                                                                                                                                                                                                                                                                                            |
| :--------- | :---------------------------------------------- | :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SEC-01** | Concurrent refresh rotation                     | **Remediated**                        | `SessionFamily` row locked via `SELECT ... FOR UPDATE` inside Prisma tx (`auth.service.ts:435-437`), reuse revocation committed atomically before throwing `401 TOKEN_REUSE_DETECTED`, plus defense-in-depth `updateMany(isRevoked: false)`. Covered by `security-remediation.test.ts` and `security-consistency.test.ts` #7.                                            |
| **SEC-02** | CSRF protection                                 | **Remediated (with minor caveat)**    | Cookie-authenticated requests on `authenticateAccessToken`, `/refresh`, and `/logout` require trusted `Origin`/`Referer` and custom header (`X-Requested-With` or `X-CSRF-Token`). Caveats: `allowedOrigins` frozen at import; checks header _presence_ only (not a bound token); `POST /logout` ignores CSRF when no cookies are sent.                                  |
| **SEC-03** | Access-token revocation                         | **Remediated (with TS bug)**          | Upgraded from Redis-only to PostgreSQL-authoritative (`RevokedAccessToken`, `SessionFamily.isRevoked`, `User.tokenVersion`) + transactional `AuthOutboxEvent` + Redis fast-path (30s positive TTL) + fail-closed `503`. **Bug:** `token.service.ts:187` fails `tsc --noEmit` (`TS2345`); line 181 `revokedJti !== null` should guard `typeof revokedJti === 'string'`.   |
| **SEC-04** | CORS restrictions                               | **Remediated**                        | Strips wildcard `*`, exact allowlist check from `env.CORS_ORIGIN`, `credentials: true`, safe rejection `callback(null, false)` with no 500 error. Allows origin-less requests (curl/mobile).                                                                                                                                                                             |
| **SEC-05** | Trusted reverse proxy                           | **Remediated**                        | Strict `parseTrustProxySetting()` rejects `'true'`, `'*'`, `'0.0.0.0/0'`, `'::/0'`. Required in `production`. Defaults to `'false'` in dev/test. Tested in `security-consistency.test.ts` #11–12 and `env.test.ts`. Note: `AUTH_API.md` and `backend/README.md` still falsely say `trust proxy 1`.                                                                       |
| **SEC-06** | Admin provisioning                              | **Remediated (`.env.example` leak!)** | `seed-admin.ts` requires explicit `INITIAL_ADMIN_PASSWORD` with strong complexity rules and refuses fallback defaults. **Residual issue:** `apps/backend/.env.example:16` contains a realistic hardcoded `INITIAL_ADMIN_PASSWORD` value (replace with placeholder), and `security-remediation.test.ts` tests an inline duplicate function rather than the script itself. |
| **SEC-07** | Token type isolation / cross-token substitution | **Remediated (minor hardening note)** | `TokenService.generateAccessToken` embeds `token_type: 'access'`; `verifyAccessToken` strictly checks `decoded.token_type !== 'access'`; refresh tokens are opaque 256-bit random hex (not JWTs). **Hardening note:** Add explicit `algorithms: ['HS256']` to `jwt.verify()`.                                                                                            |

---

## 9. Documentation vs Implementation Discrepancies

| Document                                    | Claim in Docs                                                                                                                                                                       | Actual Repository Reality                                                                                                                           |
| :------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`                                 | Phase 3 unchecked `[ ]`                                                                                                                                                             | Phase 3.1 & 3.3 auth/security code is implemented                                                                                                   |
| `README.md`                                 | Scripts `db:migrate` and `db:seed`                                                                                                                                                  | Actual scripts in `apps/backend/package.json` are `prisma:migrate` and `prisma:seed`                                                                |
| `README.md`                                 | Socket.IO, Razorpay, Cloudinary, Next.js, Expo listed under Tech Stack                                                                                                              | None of those dependencies or apps are installed/implemented                                                                                        |
| `apps/backend/README.md`                    | Express `trust proxy 1`; Redis-only blacklist (`revoked:user:<id>`)                                                                                                                 | Now env-driven `TRUST_PROXY` (default `'false'`); PG-authoritative `User.tokenVersion` + `SessionFamily` + `RevokedAccessToken` + `AuthOutboxEvent` |
| `docs/api/AUTH_API.md`                      | Refresh token examples show `eyJhbGciOi...` JWTs; says `trust proxy 1` & `revoked:user`                                                                                             | Refresh tokens are 64-char opaque hex strings; PG-authoritative revocation                                                                          |
| `docs/architecture/PROJECT_ARCHITECTURE.md` | References Winston logger, `StoreBalance.pendingBalance`, `ProductAttribute`, `OrderStatusHistory`, `Wishlist`, `CouponUsage`, `ReviewImage`, `Dockerfile`, `jobs/*`, `websocket/*` | None exist; `logger.ts` uses `console.*`; `pendingBalance` was dropped in migration `20261113010000`                                                |
| `packages/types/src/*`                      | `StoreBalance.pendingBalance`, `OrderItem.attributes`, `Product.attributes`                                                                                                         | Out of sync with `schema.prisma` (`pendingSettlementBalance`, `variantAttributes`, no `Product.attributes`)                                         |
| `apps/backend/.env.example`                 | Missing `TRUST_PROXY` & `REDIS_REQUIRED`; includes hardcoded `INITIAL_ADMIN_PASSWORD`                                                                                               | Root `.env.example` includes `TRUST_PROXY` & `REDIS_REQUIRED` and omits admin password                                                              |

---

## 10. Test Inventory & Read-Only Verification Results

### 10.1 Read-Only Checks Executed During This Audit

| Check                                       | Command                                         | Result                                                                                                                                                            |
| :------------------------------------------ | :---------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prisma schema validation                    | `pnpm --filter @kivora/backend prisma:validate` | **PASS** (valid; update notice 5.22.0 → 8.0.1)                                                                                                                    |
| Prisma migration status                     | `pnpm --filter @kivora/backend prisma:status`   | **PASS** (5/5 applied, up to date)                                                                                                                                |
| Live DB tables/triggers/indexes/constraints | `docker exec kivora-postgres psql ...`          | **34 tables, 6 triggers, 1 partial unique index, 0 CHECK constraints**                                                                                            |
| `@kivora/backend` type-check                | `pnpm --filter @kivora/backend type-check`      | **FAIL (exit 2)**: `src/modules/auth/token.service.ts(187,41): error TS2345`                                                                                      |
| `@kivora/types` type-check                  | `pnpm --filter @kivora/types type-check`        | **PASS**                                                                                                                                                          |
| `@kivora/validation` type-check             | `pnpm --filter @kivora/validation type-check`   | **PASS**                                                                                                                                                          |
| `@kivora/ui` type-check                     | `pnpm --filter @kivora/ui type-check`           | **PASS**                                                                                                                                                          |
| `@kivora/admin-web` type-check              | `pnpm --filter @kivora/admin-web type-check`    | **PASS**                                                                                                                                                          |
| `@kivora/seller-web` type-check             | `pnpm --filter @kivora/seller-web type-check`   | **PASS**                                                                                                                                                          |
| `@kivora/mobile` type-check                 | `pnpm --filter @kivora/mobile type-check`       | **PASS**                                                                                                                                                          |
| Root ESLint                                 | `pnpm lint`                                     | **EXIT 0** (note: ESLint 8 does not activate `eslint.config.mjs` without `ESLINT_USE_FLAT_CONFIG=true`; verified flat config parses cleanly with the env var set) |

_Note: Vitest integration tests were **not executed** because they write persistent rows to PostgreSQL and keys to Redis, violating the read-only audit restriction._

### 10.2 Test Coverage Summary

- **8 test files**, **46 `it()` test cases** in `apps/backend/tests/` (zero tests in `packages/*` or other apps).
- **Notable gaps:**
  - No database trigger tests (journal immutability, balance, empty-transaction rejection).
  - No unit tests for `seed.ts` or `seed-admin.ts`.
  - No tests for `error-handler.ts` handling `ZodError`, `AppError`, `P2002`, `P2025`, or 500 masking in production.
  - `security-consistency.test.ts` #2 is Windows-specific (`tsx.cmd` + `taskkill`).
  - Tests leak rows into the local dev DB instead of cleaning up or using an isolated test database.

---

## 11. Prioritized Cleanup Checklist Before Starting Phase 4

1. **Fix backend TypeScript build break** in `apps/backend/src/modules/auth/token.service.ts:181-187` (narrow `mget` elements properly so `tsc --noEmit` and `build` pass, then rebuild `apps/backend/dist/`).
2. **Delete accidental files from commit `3ae2ba0`**: `apps/backend/src/modules/auth/kivora2.ts` and `apps/backend/src/modules/auth/Kivora.code-workspace`.
3. **Sanitize `apps/backend/.env.example`**: replace hardcoded `INITIAL_ADMIN_PASSWORD` with an obvious placeholder (or omit it), and add `TRUST_PROXY=false` and `REDIS_REQUIRED=false`.
4. **Fix auth defects & hardening gaps**:
   - Persist or remove `firstName`/`lastName` on `registerSeller`.
   - Replace malformed `AuthService.DUMMY_HASH` with a real valid Argon2id hash.
   - Add explicit `algorithms: ['HS256']` to `jwt.verify()`.
   - Make `rate-limiter.ts` Redis `INCR` + `EXPIRE` atomic (Lua script or `EXPIRE ... NX`), and bound/prune `memoryStore`.
   - Sanitize incoming `x-request-id` (length/charset or regenerate on invalid format).
   - Guard `requireStoreOwnership` when `req.body` is undefined (`req.body?.[paramName]`).
   - Derive refresh cookie `maxAge` from `JWT_REFRESH_EXPIRES_IN`.
   - Check cross-user ownership when both access token and refresh token are supplied to `POST /logout`.
   - Ensure `prisma/seed-admin.ts` doesn't collide with `env.ts` / add real tests.
5. **Add missing PostgreSQL integrity constraints** (new migration): `CHECK` constraints for `JournalEntry.amount > 0`, `InventoryItem` non-negative / `reservedQuantity <= quantity`, `Review.rating BETWEEN 1 AND 5`, `ProductVariant.price > 0`, `Store.commissionRate` range, currency-match trigger on `JournalEntry`, and decide on missing FKs (`Order.paymentId`, `OrderItem.storeId`, `Coupon.storeId`, `InventoryReservation.orderId`) and redundant indexes (`RefreshToken_tokenHash_idx`, `Coupon_code_idx`).
6. **Align tooling & docs**:
   - Set `ESLINT_USE_FLAT_CONFIG=true` in root `lint` script (or migrate to ESLint 9).
   - Add `rimraf` devDependency or switch `clean` scripts to Node `fs.rmSync`.
   - Sync `@kivora/types` with `schema.prisma` (`StoreBalance`, `OrderItem`, `Product`, `SellerOrder`).
   - Update `README.md`, `apps/backend/README.md`, `docs/api/AUTH_API.md`, and deduplicate `PROJECT_ARCHITECTURE.md`.
   - Add CI workflow (`.github/workflows/`) running `type-check`, `lint`, `format:check`, `prisma:validate`, and tests on an isolated DB/Redis.
   - Fix `security-consistency.test.ts` #2 for cross-platform execution and add DB cleanup/isolation in tests.

---

_End of Technical Handover Audit Report._
