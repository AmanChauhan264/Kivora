# Kivora — Frontend API Integration Contract (Master Prompt 3 Handover)

> **Base URL (Local Dev):** `http://localhost:5000/api/v1`  
> **Clients:** Customer Mobile (`apps/mobile`, Expo), Seller Web (`apps/seller-web`, Next.js), Admin Web (`apps/admin-web`, Next.js)

---

## 1. Authentication & Headers

- **Access Token:** Short-lived JWT (`15m`), passed as `Authorization: Bearer <accessToken>` (mobile & web) or `kivora_access_token` cookie (web).
- **Refresh Token:** 64-char opaque hex string (`7d`).
  - **Mobile (Expo):** Store in `expo-secure-store`. Pass `{ "refreshToken": "..." }` in body to `POST /auth/refresh` and `POST /auth/logout`.
  - **Web (Next.js):** Stored in `HttpOnly` cookie `kivora_refresh_token` (`path=/api/v1/auth`). Requests relying on cookies MUST include `credentials: 'include'`, a trusted `Origin`, and `X-Requested-With: XMLHttpRequest` (or `X-CSRF-Token`).
- **Idempotency:** Send `Idempotency-Key: <uuid>` on `POST /checkout`, `POST /payments/:paymentId/refunds`, and `POST /payouts/request`.

---

## 2. Standard Response & Error Envelopes

```json
// Success
{ "success": true, "statusCode": 200, "message": "...", "data": { }, "meta": { "page": 1, "limit": 20, "total": 42, "totalPages": 3, "hasNextPage": true, "hasPrevPage": false } }

// Error
{ "success": false, "statusCode": 401, "message": "...", "error": { "code": "TOKEN_EXPIRED", "message": "...", "details": [{ "field": "email", "message": "..." }] } }
```

Common error codes: `VALIDATION_ERROR` (400), `AUTHENTICATION_REQUIRED` (401), `TOKEN_EXPIRED` (401), `TOKEN_INVALID` (401), `TOKEN_REUSE_DETECTED` (401), `FORBIDDEN_ACCESS` (403), `SELLER_NOT_APPROVED` (403), `UNAUTHORIZED_STORE_ACCESS` (403), `RESOURCE_NOT_FOUND` (404), `CONFLICT_ERROR` (409), `INSUFFICIENT_STOCK` (409), `PAYMENT_FAILED` (400/409), `RATE_LIMIT_EXCEEDED` (429), `SERVICE_UNAVAILABLE` (503).

---

## 3. Core Endpoints by App

### Shared / Auth

- `GET /health`
- `POST /auth/register/customer` | `POST /auth/register/seller` | `POST /auth/login`
- `POST /auth/refresh` | `POST /auth/logout` | `POST /auth/logout-all` _(auth)_ | `GET /auth/me` _(auth)_
- `GET /notifications` _(auth, `?unreadOnly=true&page=1&limit=20`)_
- `GET /notifications/unread-count` _(auth)_ | `PATCH /notifications/:id/read` | `PATCH /notifications/read-all`

### Customer Mobile App (`apps/mobile`)

- `GET /categories?tree=true` | `GET /categories/:idOrSlug`
- `GET /stores` | `GET /stores/:idOrSlug`
- `GET /products?q=&categoryId=&categorySlug=&storeId=&minPrice=&maxPrice=&inStock=true&sort=newest|price_asc|price_desc&page=1&limit=20`
- `GET /products/:idOrSlug` | `GET /inventory/:variantId`
- `GET /reviews/product/:productId` | `POST /reviews/product/:productId` | `PATCH /reviews/:reviewId` | `DELETE /reviews/:reviewId`
- `GET /addresses` | `POST /addresses` | `PATCH /addresses/:id` | `POST /addresses/:id/default` | `DELETE /addresses/:id`
- `GET /cart` | `GET /cart/summary` | `POST /cart/items` | `PATCH /cart/items/:itemId` | `DELETE /cart/items/:itemId` | `DELETE /cart`
- `POST /coupons/validate`
- `POST /checkout/preview` | `POST /checkout` _(returns `PENDING_PAYMENT` order)_
- `GET /orders` | `GET /orders/:orderId` | `POST /orders/:orderId/cancel`
- `POST /payments/orders/:orderId/initiate` | `GET /payments/orders/:orderId` | `POST /payments/verify` | `GET /payments/:paymentId/refunds`

### Seller Web Dashboard (`apps/seller-web` — `SELLER` + Approved KYC)

- `GET /dashboard/seller` _(KPIs: products, low stock, orders, sales, earnings, balances, recent ledger/payouts)_
- `GET /stores/me` | `PATCH /stores/:storeId`
- `GET /products/seller/me` | `POST /products` | `PATCH /products/:productId` | `POST /products/:productId/archive`
- `POST /products/:productId/variants` | `PATCH /products/:productId/variants/:variantId`
- `POST /products/:productId/images/sign-upload` | `POST /products/:productId/images` | `DELETE /products/:productId/images/:imageId`
- `PUT /inventory/:variantId` | `PATCH /inventory/:variantId/adjust` | `GET /inventory/seller/me` _(`?page=&limit=&q=&lowStock=true`)_
- `GET /orders/seller/me` | `GET /orders/seller/:sellerOrderId` | `PATCH /orders/seller/:sellerOrderId/status`
- `GET /coupons` | `POST /coupons` | `PATCH /coupons/:couponId`
- `GET /accounting/seller/summary` | `GET /accounting/seller/ledger`
- `GET /payouts/me` | `POST /payouts/request`

### Admin Web Dashboard (`apps/admin-web` — `ADMIN`)

- `GET /dashboard/admin` _(KPIs: users, sellers, pending KYC, stores, products, orders, captured volume, commission, refunds, pending payouts, reconciliation issues)_
- `GET /admin/sellers` | `PATCH /admin/sellers/:sellerProfileId/kyc` | `GET /admin/stats`
- `GET /admin/users` _(`?q=&role=&isActive=`)_ | `PATCH /admin/users/:userId/status`
- `GET /admin/products` _(`?q=&status=`)_ | `GET /admin/payments` _(`?status=&reconciliationRequired=true`)_
- `GET /categories/admin/all` | `POST /categories` | `PATCH /categories/:id` | `DELETE /categories/:id`
- `GET /stores/admin/all` | `PATCH /stores/:storeId/status`
- `PATCH /products/:productId/moderate` | `POST /inventory/expire-overdue`
- `GET /orders/admin/all` | `GET /orders/admin/:orderId`
- `POST /payments/:paymentId/refunds` | `GET /payments/:paymentId/refunds`
- `GET /accounting/admin/reconcile` | `GET /accounting/admin/journals`
- `GET /payouts/admin/all` | `PATCH /payouts/:payoutId/review` | `POST /payouts/:payoutId/simulate-settle` _(dev/test only)_

---

## 4. Mock Payment Development Workflow

When Razorpay test credentials are not configured (`PAYMENT_PROVIDER=mock`, disabled in production):

1. Customer calls `POST /checkout` → receives `{ order }` (`status: "PENDING_PAYMENT"`).
2. Customer calls `POST /payments/orders/:orderId/initiate` → receives `{ checkout: { provider: "mock", isSimulated: true, orderId: "mock_order_...", amountMinorUnits, currency } }`.
3. Dev client/test triggers `POST /payments/mock/simulate` with `{ "event": "payment.captured", "orderId": "<uuid>" }` (or `"payment.failed"`). This routes through the **exact same HMAC-verified webhook handler** (`POST /payments/webhooks/razorpay`) to commit inventory, post double-entry journals, update `StoreBalance`, and emit notifications.
