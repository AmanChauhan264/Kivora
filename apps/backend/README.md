# Kivora Backend Service (`@kivora/backend`)

Centralized backend API service for the Kivora multi-vendor marketplace platform. Built with Node.js, Express, TypeScript, PostgreSQL (Prisma ORM), and Redis.

> **Status:** Only the `health` and `auth` modules are currently implemented. Client apps (`apps/mobile`, `apps/seller-web`, `apps/admin-web`) are placeholder stubs. Authentication security remediation is still in progress (**Phase 3.4B remains pending**); authentication security is **not** yet fully approved for production.

---

## 1. Authentication & Security Engine

The authentication engine currently implements:

- **Password Hashing:** Argon2id (`memoryCost: 65536, timeCost: 3, parallelism: 4`). Passwords are never stored in plaintext and never returned in API payloads.
- **Short-Lived Access Tokens:** Signed with `JWT_ACCESS_SECRET`, default TTL 15 minutes, explicit `token_type: 'access'`, unique `jti`, `familyId`, `tokenVersion`, issuer `kivora-backend`, audience `kivora-app`.
- **Cryptographically Random Opaque Refresh Tokens:** 256-bit random tokens (`crypto.randomBytes(32).toString('hex')`, 64 hex chars — **not JWTs**), stored exclusively as SHA-256 hashes in PostgreSQL linked to `SessionFamily`.
- **Concurrency-Safe Token Rotation (SEC-01):** Locks the `SessionFamily` row (`SELECT ... FOR UPDATE`) inside a Prisma transaction and commits family-wide revocation on reuse/collision before returning `401 TOKEN_REUSE_DETECTED`. Also performs a conditional `updateMany(isRevoked: false)` update as defense-in-depth.
- **CSRF Defense (SEC-02):** Ambient cookie requests to state-changing endpoints (`/refresh`, `/logout`) and cookie-authenticated requests require valid `Origin`/`Referer` (matching `CORS_ORIGIN`) and custom headers (`X-Requested-With` or `X-CSRF-Token`). Mobile and API clients passing explicit Bearer tokens or `body.refreshToken` are exempt.
- **PostgreSQL-Authoritative Access-Token Revocation & Transactional Outbox (SEC-03):** PostgreSQL is the durable source of truth via `SessionFamily.isRevoked`, `RevokedAccessToken` (`jti`), and `User.tokenVersion` (with `sessionsInvalidatedAt`). Revocation mutations enqueue `AuthOutboxEvent` records (`REDIS_REVOKE_FAMILY`, `REDIS_REVOKE_JTI`, `REDIS_UPDATE_USER_VERSION`) inside the same database transaction and flush them to Redis post-commit and via a 5-second background worker / reconnect hook. Redis (`revoked:jti:<jti>`, `auth:user_state:<userId>`, `auth:family_state:<familyId>`) serves as a fast-path cache (30s max positive TTL); incomplete, invalid, or unavailable Redis responses fall back to PostgreSQL, and PostgreSQL failure fails closed with HTTP `503`. _(Note: stale positive-cache consistency remediation is tracked for Phase 3.4B.)_
- **CORS Hardening (SEC-04):** Explicit origin allowlist from `CORS_ORIGIN` without wildcard reflections (`*` stripped) and clean rejection (`callback(null, false)`).
- **Environment-Driven Trusted Reverse Proxy (SEC-05):** Configured via `TRUST_PROXY` (defaults to `'false'` in development/test; required explicitly in production). Rejects wildcard values (`'true'`, `'*'`, `'0.0.0.0/0'`, `'::/0'`) and accepts hop counts (`1`–`10`), presets (`loopback`, `linklocal`, `uniquelocal`), or validated IP/CIDR entries.
- **Secure Administrator Provisioning (SEC-06):** `prisma/seed-admin.ts` requires explicit runtime `INITIAL_ADMIN_PASSWORD` meeting strict complexity requirements; hardcoded fallback passwords are rejected.
- **Token Type Isolation (SEC-07):** Strict verification of `token_type === 'access'` prevents cross-token substitution attacks.
- **Rate Limiting:** Redis-backed limiter (with in-memory fallback) protects login (10/15m), registration (15/1h), and refresh (30/15m) endpoints.
- **Role-Based Authorization:** `requireRole`, `requireApprovedSeller`, and `requireStoreOwnership` middleware are implemented and unit-tested (not yet mounted on domain routes).

---

## 2. API Endpoints

### Public Endpoints

- `GET /api/v1/health` — Centralized health check for PostgreSQL and Redis.
- `POST /api/v1/auth/register/customer` — Registers customer account with `CustomerProfile`, `SessionFamily`, and `RefreshToken`.
- `POST /api/v1/auth/register/seller` — Registers seller account with `SellerProfile`, `Store` (KYC pending), `SessionFamily`, and `RefreshToken`.
- `POST /api/v1/auth/login` — Authenticates credentials and creates a new `SessionFamily` + token pair (and sets HttpOnly refresh cookie).
- `POST /api/v1/auth/refresh` — Rotates opaque refresh token (reads from request body or HttpOnly cookie).
- `POST /api/v1/auth/logout` — Durably revokes `SessionFamily`, refresh tokens, and access-token `jti` (`RevokedAccessToken`) in PostgreSQL, enqueues outbox events, and clears cookies after commit.

### Protected Endpoints (`Authorization: Bearer <token>` or cookie + CSRF headers)

- `GET /api/v1/auth/me` — Returns authenticated user profile.
- `POST /api/v1/auth/logout-all` — Increments `User.tokenVersion`, sets `sessionsInvalidatedAt`, revokes all `SessionFamily` and `RefreshToken` rows, and enqueues `REDIS_UPDATE_USER_VERSION`.

---

## 3. Storage Guidance for Client Applications

### Web Applications (Seller Web & Admin Web — currently placeholder stubs)

- Refresh tokens are stored in `HttpOnly`, `Secure` (production), `SameSite=Strict/Lax` cookies (`path: '/api/v1/auth'`), shielding them from XSS exfiltration.
- Access tokens should be kept in memory or non-persistent browser runtime.

### Mobile Application (Expo React Native — currently placeholder stub)

- Refresh credentials must be stored securely using `expo-secure-store` (backed by iOS Keychain and Android Keystore).
- Avoid `AsyncStorage` for sensitive cryptographic credentials.

---

## 4. Scripts

```bash
# Development server with hot reload
pnpm --filter @kivora/backend dev

# Type-check & build
pnpm --filter @kivora/backend type-check
pnpm --filter @kivora/backend build

# Run Vitest test suite (Note: integration suites write to DB/Redis; use an isolated test environment)
pnpm --filter @kivora/backend test

# Seed taxonomy categories
pnpm --filter @kivora/backend prisma:seed

# Provision platform administrator (provide INITIAL_ADMIN_PASSWORD securely at runtime)
pnpm --filter @kivora/backend exec tsx prisma/seed-admin.ts

# Apply database migrations
pnpm --filter @kivora/backend prisma:deploy

# Inspect migration status
pnpm --filter @kivora/backend prisma:status
```
