# KIVORA — PHASE 3.4A: REPOSITORY AND BUILD STABILIZATION COMPLETION REPORT

> **Date:** 2026-12-30  
> **Project Root:** `C:\Users\Aaradhya\OneDrive\Desktop\Kivora`  
> **Scope:** Phase 3.4A ONLY (Repository & Build Stabilization)  
> **Status / Recommendation:** **PHASE 3.4A COMPLETE — READY FOR REVIEW**  
> _(Note: Phase 3.4B, Phase 3.4C, and Phase 4 have NOT been started. Changes are uncommitted.)_

---

## 1. Executive Summary

Phase 3.4A restored a clean, compilable, and maintainable baseline for Kivora without modifying database records, Prisma migrations, existing Phase 3.3 architecture, or actual `.env` files. All targeted stabilization defects were verified directly against source code and resolved:

- Fixed the `@kivora/backend` TypeScript compilation error (`TS2345`) in `TokenService.isTokenRevoked` by validating Redis `MGET` array shape, entry types (`string | null`), and parsed JSON structure, falling back to authoritative PostgreSQL on any malformed/incomplete cache response while preserving fail-closed `503` behavior.
- Added 10 isolated unit regression tests in `apps/backend/tests/token-service-redis.test.ts` (zero real PostgreSQL or Redis access; 10/10 passed).
- Verified zero references and whitespace-identical duplication before deleting the accidental `apps/backend/src/modules/auth/kivora2.ts` and `apps/backend/src/modules/auth/Kivora.code-workspace` files (preserving `auth.service.ts`, `security-consistency.test.ts`, and all legitimate changes from commit `3ae2ba0`).
- Sanitized `apps/backend/.env.example` (removed hardcoded `INITIAL_ADMIN_PASSWORD` and added documented development defaults `TRUST_PROXY=false` and `REDIS_REQUIRED=false`), and clarified the development-default note in root `.env.example`.
- Fixed cross-platform tooling without adding any dependencies: root `lint` now activates `eslint.config.mjs` via `ESLINT_USE_FLAT_CONFIG=true` on Windows/Linux/macOS, and all 7 workspace `clean` scripts replace undeclared `rimraf dist` with `node:fs` `rmSync`.
- Corrected outdated claims and duplicated sections in `README.md`, `apps/backend/README.md`, and `docs/api/AUTH_API.md`, explicitly documenting that client apps are stubs and Phase 3.4B remains pending.
- Verified clean backend `dist/` regeneration (`auth-outbox.service.js` present, no `kivora2.js`), `7/7` Turborepo builds passing, `10/10` Turborepo type-checks passing, `pnpm lint` passing (`0` errors/warnings), and Prisma validation/migration status passing (`5/5` applied).

---

## 2. Initial Git Status and Commit Hash

- **Note on HEAD commit vs prompt:** The prompt referenced last inspected commit `3ae2ba0d0caa129a89e6dfbe461e328449fac0c7`. At the start of Phase 3.4A, HEAD had advanced by one commit (the owner had committed the handover report):
  - **Initial HEAD:** `e73d1264f7b5176c93b643e0af35793cb1f412d9` (`main...origin/main`, message: `"handover"`, adding `KIVORA_TECHNICAL_HANDOVER_AUDIT.md`)
  - **Parent commit:** `3ae2ba0d0caa129a89e6dfbe461e328449fac0c7` (`"did something"`)
- **Initial Working Tree:** Clean before Phase 3.4A edits began.

---

## 3. Verified Defects Before Implementation

Every reported defect was verified directly against the repository before editing:

1. **`TS2345` compilation failure & unsafe `MGET` handling** (`apps/backend/src/modules/auth/token.service.ts:179-195`): Confirmed `pnpm --filter @kivora/backend type-check` failed (`TS2345`: `string | undefined` passed to `JSON.parse`). Line 181 also checked `revokedJti !== null` (which would falsely match `undefined`), and `JSON.parse` output was blindly cast with `as { tokenVersion: number; isActive: boolean }`.
2. **Accidental files in `src/modules/auth/`**:
   - `git grep -n -E "kivora2|Kivora\.code-workspace" -- . ':!KIVORA_TECHNICAL_HANDOVER_AUDIT.md'` returned exit code `1` (**0 references**).
   - `git diff --no-index -w apps/backend/src/modules/auth/auth.service.ts apps/backend/src/modules/auth/kivora2.ts` returned exit code `0` (**identical ignoring whitespace**).
   - `Kivora.code-workspace` was an 8-line VS Code workspace pointer misplaced inside `src/modules/auth/`.
3. **Hardcoded admin password & missing env defaults** (`apps/backend/.env.example`): Confirmed line 16 contained a realistic hardcoded `INITIAL_ADMIN_PASSWORD` value (redacted here), and `TRUST_PROXY` / `REDIS_REQUIRED` were absent. Root `.env.example` already had both keys and no admin password, but `REDIS_REQUIRED=false` lacked a development-default caveat.
4. **ESLint 8 flat config not activated** (`package.json`): Root `"lint": "eslint ."` ran ESLint `8.57.1` without `ESLINT_USE_FLAT_CONFIG=true`, leaving `eslint.config.mjs` inactive.
5. **Undeclared `rimraf` in `clean` scripts**: Confirmed all 7 workspace `package.json` files called `rimraf dist` while `rimraf` is not declared anywhere in the workspace.
6. **Stale backend `dist/`**: Previously lacked `auth-outbox.service.js`.
7. **Outdated/duplicated documentation**: Confirmed incorrect script names (`db:migrate`/`db:seed`), duplicate tables/bullets in `README.md`, claims of `trust proxy 1` and Redis-only `revoked:user`/`revoked:family`, JWT-shaped example refresh tokens in `AUTH_API.md`, and missing stub/pending disclaimers.

---

## 4. Root Cause of the TypeScript Compilation Error

`packages/config/typescript/base.json` enables `"noUncheckedIndexedAccess": true` (inherited by `node.json` and `apps/backend/tsconfig.json`).

In `TokenService.isTokenRevoked`:

```ts
const [revokedJti, userStateRaw, familyState] = await client.mget(keys);
```

Because `client.mget(keys)` returns `(string | null)[]`, `noUncheckedIndexedAccess: true` widens each destructured element to `string | null | undefined`. Checking only `if (userStateRaw !== null)` did not narrow away `undefined`, causing `TS2345` at `JSON.parse(userStateRaw)`. Similarly, `if (revokedJti !== null)` would evaluate to `true` for `undefined`, falsely treating an incomplete Redis reply as a revoked JTI.

---

## 5. Every Modified File and Reason for Modification

| File                                                     | Reason for Modification                                                                                                                                                                |
| :------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/backend/src/modules/auth/token.service.ts`         | Fixed `TS2345` and hardened Redis `MGET` shape/type/JSON validation with PG fallback and fail-closed behavior                                                                          |
| `apps/backend/tests/token-service-redis.test.ts` _(new)_ | Added 10 isolated unit regression tests for Redis `MGET` handling                                                                                                                      |
| `apps/backend/.env.example`                              | Removed hardcoded `INITIAL_ADMIN_PASSWORD` (set empty with runtime instructions); added documented dev defaults `TRUST_PROXY=false` and `REDIS_REQUIRED=false`                         |
| `.env.example`                                           | Clarified that `TRUST_PROXY=false` and `REDIS_REQUIRED=false` are development defaults only                                                                                            |
| `package.json`                                           | Updated `lint` script to activate `eslint.config.mjs` cross-platform via `node` + `ESLINT_USE_FLAT_CONFIG=true` (zero new dependencies)                                                |
| `apps/backend/package.json`                              | Replaced `rimraf dist` with `node:fs` `rmSync('dist', { recursive: true, force: true })`                                                                                               |
| `apps/admin-web/package.json`                            | Replaced `rimraf dist` with `node:fs` `rmSync`                                                                                                                                         |
| `apps/seller-web/package.json`                           | Replaced `rimraf dist` with `node:fs` `rmSync`                                                                                                                                         |
| `apps/mobile/package.json`                               | Replaced `rimraf dist` with `node:fs` `rmSync`                                                                                                                                         |
| `packages/types/package.json`                            | Replaced `rimraf dist` with `node:fs` `rmSync`                                                                                                                                         |
| `packages/ui/package.json`                               | Replaced `rimraf dist` with `node:fs` `rmSync`                                                                                                                                         |
| `packages/validation/package.json`                       | Replaced `rimraf dist` with `node:fs` `rmSync`                                                                                                                                         |
| `README.md`                                              | Removed duplicates, fixed script names (`prisma:*`), clarified stub apps & opaque refresh/PG revocation, marked Phase 3.4B pending                                                     |
| `apps/backend/README.md`                                 | Updated to match Phase 3.3/3.4A implementation (`TRUST_PROXY`, opaque tokens, `SessionFamily`, `RevokedAccessToken`, `User.tokenVersion`, `AuthOutboxEvent`), noted Phase 3.4B pending |
| `docs/api/AUTH_API.md`                                   | Fixed example refresh token format (64-char opaque hex), updated revocation/outbox/`TRUST_PROXY` docs, added `503 SERVICE_UNAVAILABLE`, noted Phase 3.4B pending                       |

---

## 6. Every Deleted File and Safety Evidence

| Deleted File                                          | Evidence Removal Was Safe                                                                                                                                                                                                                    |
| :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/backend/src/modules/auth/kivora2.ts`            | `git diff --no-index -w apps/backend/src/modules/auth/auth.service.ts apps/backend/src/modules/auth/kivora2.ts` exited `0` (zero non-whitespace differences). `git grep` confirmed 0 imports/references. `auth.service.ts` preserved intact. |
| `apps/backend/src/modules/auth/Kivora.code-workspace` | 8-line VS Code workspace JSON referencing `../../../../..` misplaced inside `src/modules/auth/`. `git grep` confirmed 0 references.                                                                                                          |

_Preserved from commit `3ae2ba0`:_ `apps/backend/tests/security-consistency.test.ts` and `apps/backend/tests/env.test.ts` were left untouched; commit history was not rewritten.

---

## 7. Relevant Before-and-After Code Excerpts

### `apps/backend/src/modules/auth/token.service.ts` (`isTokenRevoked`)

**Before:**

```ts
const [revokedJti, userStateRaw, familyState] = await client.mget(keys);

if (revokedJti !== null) {
  return true;
}

let userCacheHitValid = false;
if (userStateRaw !== null) {
  const parsedUser = JSON.parse(userStateRaw) as {
    tokenVersion: number;
    isActive: boolean;
  };
  if (!parsedUser.isActive || tokenVersion < parsedUser.tokenVersion) {
    return true;
  }
  userCacheHitValid = true;
}
```

**After:**

```ts
const results = await client.mget(keys);

if (Array.isArray(results) && results.length === keys.length) {
  const revokedJti = results[0];
  const userStateRaw = results[1];
  const familyState = familyStateKey ? results[2] : null;

  const hasValidEntryTypes =
    (revokedJti === null || typeof revokedJti === 'string') &&
    (userStateRaw === null || typeof userStateRaw === 'string') &&
    (familyState === null || typeof familyState === 'string');

  if (hasValidEntryTypes) {
    if (typeof revokedJti === 'string') {
      return true;
    }

    let userCacheHitValid = false;
    if (typeof userStateRaw === 'string') {
      const parsed: unknown = JSON.parse(userStateRaw);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'tokenVersion' in parsed &&
        'isActive' in parsed &&
        typeof parsed.tokenVersion === 'number' &&
        Number.isInteger(parsed.tokenVersion) &&
        typeof parsed.isActive === 'boolean'
      ) {
        if (!parsed.isActive || tokenVersion < parsed.tokenVersion) {
          return true;
        }
        userCacheHitValid = true;
      } else {
        logger.warn(
          'Malformed Redis auth user state payload; falling back to authoritative PostgreSQL',
          { userId: payload.sub }
        );
      }
    }

    if (familyStateKey) {
      if (familyState === 'revoked') {
        return true;
      }
      if (userCacheHitValid && familyState === 'active') {
        return false;
      }
    } else if (userCacheHitValid) {
      return false;
    }
  } else {
    logger.warn(
      'Incomplete or invalid Redis MGET entry types; falling back to authoritative PostgreSQL',
      { userId: payload.sub }
    );
  }
} else {
  logger.warn('Unexpected Redis MGET response shape; falling back to authoritative PostgreSQL', {
    userId: payload.sub,
  });
}
```

_No `any`, `@ts-ignore`, or unsafe type assertions were used; `noUncheckedIndexedAccess` remains enabled._

---

## 8. Environment Template Changes (No Secrets Exposed)

- **`apps/backend/.env.example`**:
  - Replaced hardcoded `INITIAL_ADMIN_PASSWORD=[REDACTED]` with empty `INITIAL_ADMIN_PASSWORD=` and comments explaining that `prisma/seed-admin.ts` requires an explicit runtime password (≥12 chars with upper, lower, digit, and special character).
  - Added `TRUST_PROXY=false` and `REDIS_REQUIRED=false` explicitly labelled as development defaults only (and noted that production must explicitly configure `TRUST_PROXY` and evaluate `REDIS_REQUIRED=true`).
- **`.env.example`**:
  - Updated comment wording to clearly mark `TRUST_PROXY=false` and `REDIS_REQUIRED=false` as development defaults only (and also mention avoiding `*` and `::/0`).
- **Actual `.env` files**: `apps/backend/.env` was **NOT** modified and its secret values were **NOT** read.
- **Credential Rotation Advisory:** If the previously committed `INITIAL_ADMIN_PASSWORD` value in `apps/backend/.env.example` (still present in prior Git history; history was NOT rewritten) was ever used for any real account or environment, **rotate that credential immediately**.

---

## 9. Tooling Corrections

- **ESLint 8.57.1 Flat Config (`package.json`)**:
  ```json
  "lint": "node -e \"const { spawnSync } = require('node:child_process'); const path = require('node:path'); const eslintBin = path.join(path.dirname(require.resolve('eslint/package.json')), 'bin', 'eslint.js'); const r = spawnSync(process.execPath, [eslintBin, '.'], { stdio: 'inherit', env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'true' } }); process.exit(r.status ?? 1);\""
  ```
  _(Note: An initial attempt using `require.resolve('eslint/bin/eslint.js')` failed with `ERR_PACKAGE_PATH_NOT_EXPORTED` under ESLint 8's `exports` map; resolving `eslint/package.json` and joining `bin/eslint.js` fixed it cleanly across Windows, macOS, and Linux with zero new dependencies.)_
- **Clean Scripts (all 7 workspace `package.json` files)**:
  ```json
  "clean": "node -e \"require('node:fs').rmSync('dist', { recursive: true, force: true })\""
  ```
  Removes only each package's `dist` directory.
- **Dependencies**: Zero dependencies added, upgraded, or removed. `pnpm-lock.yaml` untouched.

---

## 10. Documentation Corrections

- **`README.md`**: Clarified `mobile`, `seller-web`, and `admin-web` are placeholder stubs; removed duplicate bullets and duplicate Backend Commands table; corrected `db:migrate`/`db:seed` to `prisma:migrate`/`prisma:seed` (and added `prisma:deploy`/`prisma:status`); updated auth description to Argon2id + opaque 256-bit refresh tokens + PG-backed revocation; marked Phase 3.4B pending and stated auth security is not yet signed off; marked Phase 4 not started.
- **`apps/backend/README.md`**: Replaced outdated `trust proxy 1` and Redis-only `revoked:user:<id>` descriptions with env-driven `TRUST_PROXY`, opaque refresh tokens, `SessionFamily` `FOR UPDATE` locking, `RevokedAccessToken`, `User.tokenVersion`, transactional `AuthOutboxEvent`, and PG fallback / `503` fail-closed behavior; noted Phase 3.4B pending and stub client apps.
- **`docs/api/AUTH_API.md`**: Replaced JWT-shaped example refresh tokens with `8f3b2a9e...64_hex_chars...`; corrected overview, `/logout`, `/logout-all`, and `TRUST_PROXY` docs; added `503 SERVICE_UNAVAILABLE` to error codes; noted Phase 3.4B pending.

---

## 11. Regression Tests Added

Added **`apps/backend/tests/token-service-redis.test.ts`** (10 completely isolated Vitest unit tests mocking `RedisService.getClient` and `prisma`; **zero** real PostgreSQL or Redis connections):

1. Valid complete active Redis cache hit returns `false` without querying PostgreSQL.
2. Valid revoked JTI string returns `true` immediately.
3. `undefined` entry in Redis `MGET` array falls back to PostgreSQL.
4. Short Redis `MGET` array falls back to PostgreSQL.
5. Non-array Redis `MGET` response falls back to PostgreSQL.
6. Invalid JSON syntax in `auth:user_state` falls back to PostgreSQL.
7. Malformed JSON field types (`string` instead of `number`/`boolean`) fall back to PostgreSQL.
8. Non-integer `tokenVersion` (`1.5`) falls back to PostgreSQL.
9. Incomplete Redis response + PostgreSQL failure fails closed with `ServiceUnavailableError` (`503`).
10. Token without `familyId` executes 2-key `MGET` and safely falls back when a slot is `undefined`.

---

## 12–14. Exact Commands Executed, Outputs & Verification Table

| Check                              | Command                                                                                         | Result      | Exit Code | Notes                                                                                                                                                        |
| :--------------------------------- | :---------------------------------------------------------------------------------------------- | :---------- | :-------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend clean                      | `pnpm --filter @kivora/backend clean`                                                           | **PASSED**  |    `0`    | Deleted `apps/backend/dist` using `node:fs` `rmSync`                                                                                                         |
| Backend type-check                 | `pnpm --filter @kivora/backend type-check`                                                      | **PASSED**  |    `0`    | `tsc --project tsconfig.json --noEmit` succeeded (fixed `TS2345`)                                                                                            |
| Workspace type-checks              | `pnpm type-check`                                                                               | **PASSED**  |    `0`    | `Tasks: 10 successful, 10 total` (`@kivora/backend`, `types`, `validation`, `ui`, `admin-web`, `seller-web`, `mobile`)                                       |
| Root & backend builds              | `pnpm build`                                                                                    | **PASSED**  |    `0`    | `Tasks: 7 successful, 7 total`; regenerated `apps/backend/dist`                                                                                              |
| Backend `dist/` check              | `Get-ChildItem -Name apps/backend/dist/modules/auth`                                            | **PASSED**  |    `0`    | Contains `auth-outbox.service.js`, `token.service.js`, `auth.service.js`, etc.; **no `kivora2.js`**                                                          |
| ESLint (flat config)               | `pnpm lint`                                                                                     | **PASSED**  |    `0`    | Ran with `ESLINT_USE_FLAT_CONFIG=true`; 0 errors, 0 warnings                                                                                                 |
| Prettier (modified files)          | `pnpm exec prettier --write README.md apps/backend/README.md docs/api/AUTH_API.md package.json` | **PASSED**  |    `0`    | All 4 files confirmed formatted (`unchanged` on re-run)                                                                                                      |
| Prettier (repo-wide check)         | `pnpm format:check`                                                                             | **FAILED**  |    `1`    | Only 2 **pre-existing untouched** files warned: `apps/backend/src/modules/auth/auth-outbox.service.ts` and `KIVORA_TECHNICAL_HANDOVER_AUDIT.md`              |
| Prisma schema validate             | `pnpm --filter @kivora/backend prisma:validate`                                                 | **PASSED**  |    `0`    | `The schema at prisma\schema.prisma is valid`                                                                                                                |
| Prisma migration status            | `pnpm --filter @kivora/backend prisma:status`                                                   | **PASSED**  |    `0`    | `5 migrations found in prisma/migrations — Database schema is up to date!`                                                                                   |
| Isolated `TokenService` unit tests | `pnpm --filter @kivora/backend exec vitest run tests/token-service-redis.test.ts`               | **PASSED**  |    `0`    | `Test Files 1 passed (1)`, `Tests 10 passed (10)`, Duration `29.85s` (tests `104ms`)                                                                         |
| Existing integration tests         | `pnpm --filter @kivora/backend test`                                                            | **BLOCKED** |    N/A    | Intentionally not executed: existing integration suites write directly to the dev PostgreSQL DB and Redis keys; isolated test DB/Redis is not yet configured |

---

## 15–16. Final Git Diff Summary & Working Tree Status

```text
 M .env.example
 M README.md
 M apps/admin-web/package.json
 M apps/backend/.env.example
 M apps/backend/README.md
 M apps/backend/package.json
 D apps/backend/src/modules/auth/Kivora.code-workspace
 D apps/backend/src/modules/auth/kivora2.ts
 M apps/backend/src/modules/auth/token.service.ts
 M apps/mobile/package.json
 M apps/seller-web/package.json
 M docs/api/AUTH_API.md
 M package.json
 M packages/types/package.json
 M packages/ui/package.json
 M packages/validation/package.json
?? apps/backend/tests/token-service-redis.test.ts
?? KIVORA_PHASE_3_4A_COMPLETION_REPORT.md  (this report)
```

Tracked diff stat (before writing this report): **`16 files changed, 163 insertions(+), 931 deletions(-)`**. No commits, pushes, or history rewrites were performed.

---

## 17. Remaining Security & Technical Concerns (Deferred — Report Only)

Per Phase 3.4A scope, none of the following were broadly redesigned or fixed:

- Stale positive Redis authorization cache after PostgreSQL revocation (see Section 18).
- Redis and PostgreSQL partial-failure consistency windows.
- Concurrent outbox processing (missing `FOR UPDATE SKIP LOCKED` claiming).
- Refresh and logout concurrency interactions.
- `registerSeller` discarding `firstName` and `lastName`.
- Malformed Argon2id `DUMMY_HASH` in `auth.service.ts`.
- Missing explicit `algorithms: ['HS256']` option on `jwt.verify()`.
- CSRF credential-source ambiguity / presence-only custom header check / no-op unauthenticated `/logout`.
- Non-atomic Redis `INCR`/`TTL`/`EXPIRE` and unbounded `memoryStore` in `rate-limiter.ts`.
- Hardcoded 7-day refresh cookie `maxAge` vs `JWT_REFRESH_EXPIRES_IN`.
- Cross-user access and refresh token combinations during `POST /logout`.
- Unsanitized incoming `x-request-id` header.
- `requireStoreOwnership` unsafe `req.body[paramName]` lookup and `ErrorCode.BAD_REQUEST` wrapped in `403`.
- Zero SQL `CHECK` constraints in PostgreSQL (`JournalEntry.amount > 0`, `InventoryItem`, `Review.rating`, etc.).
- Missing DB-level currency consistency between `JournalTransaction`, `JournalEntry`, and `FinancialAccount`.
- Shared TypeScript type drift in `@kivora/types` (`StoreBalance.pendingBalance`, `OrderItem.attributes`, `Product.attributes`, `SellerOrder.subOrderNumber`).
- Integration test database/Redis isolation and Windows-specific `security-consistency.test.ts` #2 (`tsx.cmd`, `taskkill`).
- Missing CI/CD workflow (`.github/workflows/`).

---

## 18. Redis Positive-Cache Consistency Observations (Report Only)

Evidence inspected in `apps/backend/src/modules/auth/token.service.ts` and `auth.service.ts`:

- `TokenService.POSITIVE_CACHE_MAX_TTL_SECONDS = 30` (`token.service.ts:14`).
- Written by `TokenService.cacheActiveSessionState` from:
  - `AuthService.registerCustomer` (`auth.service.ts:139-145`)
  - `AuthService.registerSeller` (`auth.service.ts:296-302`)
  - `AuthService.login` (`auth.service.ts:387-393`)
  - `AuthService.refreshToken` (`auth.service.ts:599-605`)
  - `TokenService.isTokenRevoked` on PG miss (`token.service.ts:258-264`)
- **Can the 30s positive cache allow stale authorization after durable PG revocation? YES**, in three concrete code paths:
  1. **Outbox delay / Redis write failure post-commit:** On `logout`, `logout-all`, or refresh reuse detection, PostgreSQL commits revocation and enqueues an `AuthOutboxEvent`. If `AuthOutboxService.processEventsByIds` fails or lags (e.g., transient Redis error or multi-instance race before the 5s worker retries), previously cached positive keys (`auth:user_state:<userId>`, `auth:family_state:<familyId>`) remain `'active'` in Redis for up to 30 seconds and `isTokenRevoked` returns `false` without consulting PostgreSQL.
  2. **Post-commit cache-warm overwrite race:** `AuthService.login` / `register` / `refreshToken` call `cacheActiveSessionState` _after_ the Prisma transaction commits without re-checking whether a concurrent `logout-all` or reuse revocation occurred between commit and `pipeline.exec()`. This can overwrite `'revoked'` or a higher `tokenVersion` in Redis for up to 30 seconds.
  3. **Direct DB revocation/deactivation:** Updating `User.isActive = false` or `SessionFamily.isRevoked = true` directly in PostgreSQL without enqueueing an outbox event leaves existing positive Redis entries valid for up to 30 seconds.

_Per Phase 3.4A instructions, no architectural change was made to this caching design._

---

## 19. Blocked Checks & Unresolved Issues

- **Blocked:** Existing integration test suites (`auth.test.ts`, `authorization.test.ts`, `connectivity.test.ts`, `health.test.ts`, `security-consistency.test.ts`, `security-remediation.test.ts`, `env.test.ts`, `error-handler.test.ts`) were **not executed** because no isolated test database or Redis instance is configured.
- **Unresolved (out of scope):** Repo-wide `pnpm format:check` fails solely on 2 pre-existing untouched files (`apps/backend/src/modules/auth/auth-outbox.service.ts` and `KIVORA_TECHNICAL_HANDOVER_AUDIT.md`).

---

## 20. Database & Migration Integrity Confirmation

- **No database records were created, modified, seeded, reset, or deleted.**
- **No Prisma migration files were added, edited, or deleted.**
- `pnpm --filter @kivora/backend prisma:status` confirmed all **5 existing migrations remain applied and up to date**.

---

## 21. Final Recommendation

**`PHASE 3.4A COMPLETE — READY FOR REVIEW`**

**Evidence:** TypeScript compilation across the backend and all 6 other workspaces passes (`10/10`), all Turborepo builds pass (`7/7`), `apps/backend/dist` is freshly regenerated with `auth-outbox.service.js` and no `kivora2.js`, ESLint flat config is active and passes (`exit 0`), accidental files are removed cleanly, env templates are sanitized, docs accurately reflect current implementation and pending Phase 3.4B status, Prisma validation and 5/5 migrations are intact, and 10/10 isolated `TokenService` regression tests pass.

**Recommended Next Action:** Review and approve Phase 3.4A, optionally format the 2 untouched pre-existing files if repo-wide `format:check` is desired in the next PR, rotate the previously committed example admin password if ever reused, and proceed to **Phase 3.4B** (targeted auth & cache-consistency security remediation) before Phase 4.
