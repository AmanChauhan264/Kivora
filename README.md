# Kivora — Multi-Vendor E-Commerce Marketplace

**Kivora** is a full-stack multi-vendor marketplace monorepo built with **Express + TypeScript + PostgreSQL + Prisma + Redis** on the backend, **Next.js 14 App Router** for Seller & Admin dashboards, and **Expo 52 + React Native (Expo Router)** for the Customer mobile application.

---

## Architecture Overview

```mermaid
flowchart LR
  Mobile["Customer Mobile<br/>(Expo 52 / Expo Router :8081)"] --> API["Kivora Backend API<br/>(Express + TS :5000/api/v1)"]
  Seller["Seller Studio<br/>(Next.js 14 :3000)"] --> API
  Admin["Admin Console<br/>(Next.js 14 :3001)"] --> API
  API --> PG[("PostgreSQL 16<br/>Authoritative Source of Truth")]
  API --> Redis[("Redis 7<br/>Atomic Rate Limiting & Outbox")]
  API --> Pay["Payment Provider<br/>(Mock Dev/Test | Razorpay TEST)"]
```

- **Brand Palette:** Primary Brown `#3B2418` · Warm Cream `#F2E8DA` · Baby Blue `#8EC5FF` · **Baloo Bhai 2** typography.
- **PostgreSQL-Authoritative Security:** Every protected request verifies user status, `tokenVersion`, `SessionFamily` ownership/revocation, and `RevokedAccessToken` inside a `RepeatableRead` snapshot. Fails closed with HTTP `503` if PostgreSQL is unreachable.
- **Inventory Consistency:** Row-locked conditional `UPDATE` prevents overselling under concurrent checkouts; SQL `CHECK` constraints enforce non-negative and valid reservation invariants.
- **Double-Entry Accounting:** Balanced immutable `JournalTransaction` / `JournalEntry` rows with SQL immutability and currency-match triggers; `SellerLedgerEntry` and `StoreBalance` are reconciled projections.
- **Payment Safety:** Raw-body HMAC-SHA256 webhooks, durable `ProcessedWebhook` idempotency, late-payment reconciliation flags, and row-locked refund/payout limits. `MockPaymentProvider` and simulated payouts are **hard-blocked in production**.

---

## Monorepo Structure

| Workspace             | Stack                                                            | Dev Port | Purpose                                                    |
| --------------------- | ---------------------------------------------------------------- | -------- | ---------------------------------------------------------- |
| `apps/backend`        | Express, TypeScript, Prisma 5.22, PostgreSQL, Redis, Zod         | `5000`   | Core marketplace, auth, payments, accounting, dashboards   |
| `apps/seller-web`     | Next.js 14 App Router, Tailwind, TanStack Query, RHF, Recharts   | `3000`   | Seller Studio (12 routes)                                  |
| `apps/admin-web`      | Next.js 14 App Router, Tailwind, TanStack Query, RHF, Recharts   | `3001`   | Admin Console (12 routes)                                  |
| `apps/mobile`         | Expo 52, Expo Router, Redux Toolkit, TanStack Query, SecureStore | `8081`   | Customer Mobile App (5 tabs + 9 stack screens)             |
| `packages/types`      | TypeScript                                                       | —        | Shared API & domain contracts                              |
| `packages/validation` | Zod                                                              | —        | Shared validation schemas                                  |
| `packages/ui`         | TypeScript                                                       | —        | Design tokens, formatters, single-flight `KivoraApiClient` |
| `packages/config`     | TypeScript / ESLint                                              | —        | Shared workspace configuration                             |

---

## Quick Start — Isolated Local Demo (Windows PowerShell)

### One-command launch (after setting a demo password)

```powershell
pnpm install --frozen-lockfile
.\scripts\start-demo.ps1 -DemoPassword "ChooseStrongDemoPass123!"
```

This starts isolated PostgreSQL (`5433`) and Redis (`6380`), applies migrations, runs the idempotent demo seed, and launches Backend (`:5000`), Seller Web (`:3000`), and Admin Web (`:3001`) **without touching development databases on `5432`/`6379`**.

### Manual startup

```powershell
# 1. Start isolated test/demo infrastructure
docker compose -f docker-compose.test.yml up -d

# 2. Deploy migrations & seed demo data on port 5433
$env:DATABASE_URL='postgresql://kivora_test:kivora_test_only@localhost:5433/kivora_test_db?schema=public'
$env:REDIS_URL='redis://:kivora_test_redis_only@localhost:6380'
$env:JWT_ACCESS_SECRET='kivora_isolated_demo_access_secret_min_32_chars_a'
$env:JWT_REFRESH_SECRET='kivora_isolated_demo_refresh_secret_min_32_chars_b'
$env:TRUST_PROXY='false'
$env:PAYMENT_PROVIDER='mock'
$env:MOCK_PAYMENT_WEBHOOK_SECRET='kivora_demo_mock_webhook_secret_123456'
$env:CORS_ORIGIN='http://localhost:3000,http://localhost:3001,http://localhost:3002'
pnpm --filter @kivora/backend prisma:deploy
pnpm --filter @kivora/backend prisma:generate

# 3. Run services in separate terminals
pnpm --filter @kivora/backend dev        # http://localhost:5000/api/v1/health
pnpm --filter @kivora/seller-web dev     # http://localhost:3000
pnpm --filter @kivora/admin-web dev      # http://localhost:3001
pnpm --filter @kivora/mobile dev         # Expo Metro on :8081
```

### Physical Android Device & Emulator Networking

- **Android Emulator:** Set `EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:5000/api/v1` in `apps/mobile/.env`.
- **Physical Phone (same Wi-Fi):** Run `ipconfig`, copy your IPv4 address, set `EXPO_PUBLIC_API_BASE_URL=http://<YOUR_LAN_IP>:5000/api/v1`, then run `pnpm --filter @kivora/mobile dev --clear`.

### Shutdown

```powershell
# Stop Node/Next/Expo terminals with Ctrl+C, then stop isolated test containers:
docker compose -f docker-compose.test.yml down
```

---

## Testing & Verification

```powershell
# Run all 12 backend test files (85 tests) against isolated 5433/6380
$env:DATABASE_URL='postgresql://kivora_test:kivora_test_only@localhost:5433/kivora_test_db?schema=public'
$env:REDIS_URL='redis://:kivora_test_redis_only@localhost:6380'
$env:JWT_ACCESS_SECRET='kivora_isolated_test_access_secret_min_32_chars_a'
$env:JWT_REFRESH_SECRET='kivora_isolated_test_refresh_secret_min_32_chars_b'
$env:NODE_ENV='test'
$env:TRUST_PROXY='false'
$env:PAYMENT_PROVIDER='mock'
$env:MOCK_PAYMENT_WEBHOOK_SECRET='kivora_test_mock_webhook_secret_123456'
pnpm --filter @kivora/backend test

# Frontend unit tests
pnpm --filter @kivora/seller-web test
pnpm --filter @kivora/admin-web test
pnpm --filter @kivora/mobile test

# Quality checks
pnpm type-check
pnpm lint
pnpm format:check
```

---

## Deployment Overview

- **Seller Web & Admin Web:** Vercel (Root directories: `apps/seller-web` and `apps/admin-web`, Build: `next build`, Env: `NEXT_PUBLIC_API_BASE_URL=https://<api-domain>/api/v1`).
- **Backend API:** Docker container built from `apps/backend/Dockerfile` on any managed Node/Docker host (Render, Railway, Fly.io, Cloud Run, etc.) with `NODE_ENV=production`, explicit `TRUST_PROXY`, distinct strong `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`, HTTPS-only `CORS_ORIGIN`, managed PostgreSQL, and managed Redis.
- **Mobile App:** Expo EAS Build (`npx eas-cli build`) using `EXPO_PUBLIC_API_BASE_URL=https://<api-domain>/api/v1`.
- **CI Pipeline:** `.github/workflows/ci.yml` runs frozen-lockfile install, Prisma validation/deploy against isolated service containers, lint, Prettier, type-checks, builds, and all backend + frontend test suites.

---

## Known Limitations

- **Payments:** No real-money payments are active. `MockPaymentProvider` is strictly disabled in production (`NODE_ENV=production`). Razorpay TEST MODE requires `rzp_test_*` keys; native Razorpay checkout requires a custom Expo dev build (not Expo Go).
- **Payouts:** Real bank / RazorpayX disbursements are not implemented; simulated settlement is dev/test only.
- **Image Storage:** Cloudinary is supported via signed uploads; without credentials, dev-local fallback descriptors and offline SVG placeholders are used.
- **Notifications:** Uses persistent DB records with REST polling (`30s` on web) rather than Socket.IO.
- **Native Verification:** Android/iOS emulator and physical-device runs have not yet been executed in CI/this environment.

---

## Reports & Documentation

- [KIVORA_FINAL_MVP_COMPLETION_REPORT.md](./KIVORA_FINAL_MVP_COMPLETION_REPORT.md)
- [KIVORA_MASTER_1_BACKEND_COMPLETION.md](./KIVORA_MASTER_1_BACKEND_COMPLETION.md)
- [KIVORA_MASTER_2_PAYMENTS_COMPLETION.md](./KIVORA_MASTER_2_PAYMENTS_COMPLETION.md)
- [KIVORA_MASTER_3_FRONTEND_COMPLETION.md](./KIVORA_MASTER_3_FRONTEND_COMPLETION.md)
- [FRONTEND_API_CONTRACT.md](./docs/api/FRONTEND_API_CONTRACT.md)
