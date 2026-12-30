import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { RedisService } from '../src/config/redis';
import { InventoryService } from '../src/modules/inventory/inventory.module';
import { TokenService } from '../src/modules/auth/token.service';

// Hard safety guard: refuse to execute against non-test databases
const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('kivora_test') && !dbUrl.includes(':5433/')) {
  throw new Error(
    `SAFETY ABORT: marketplace-e2e.test.ts must ONLY run against the isolated test DB (got DATABASE_URL host/db mismatch).`
  );
}

describe(
  'Kivora Marketplace Core Backend — Isolated E2E Integration Suite',
  { timeout: 60000 },
  () => {
    const app = createApp({ trustProxy: false });
    const ts = Date.now();

    let adminToken = '';
    let customerToken = '';
    let customerId = '';
    let customer2Token = '';
    let sellerAToken = '';
    let sellerAProfileId = '';
    let sellerAStoreId = '';
    let sellerBToken = '';
    let sellerBProfileId = '';
    let sellerBStoreId = '';
    let categoryId = '';
    let productAId = '';
    let productBId = '';
    let variantAId = '';
    let variantBId = '';
    let variantRaceId = '';
    let addressId = '';
    let couponCode = `MKT${String(ts).slice(-5)}`;
    let createdOrderId = '';
    let sellerOrderAId = '';
    let sellerOrderBId = '';

    beforeAll(async () => {
      await prisma.$connect();
      await RedisService.connect();

      // Seed an isolated admin user directly in test DB
      const admin = await prisma.user.create({
        data: {
          email: `admin_${ts}@kivora.test`,
          passwordHash: 'unused-in-token-gen',
          role: 'ADMIN',
          isActive: true,
          customerProfile: { create: { firstName: 'Test', lastName: 'Admin' } },
        },
      });
      adminToken = TokenService.generateAccessToken({
        sub: admin.id,
        email: admin.email,
        role: 'ADMIN',
        tokenVersion: 1,
      }).token;
    });

    afterAll(async () => {
      await prisma.$disconnect();
      await RedisService.disconnect();
    });

    it('1. registers customer, second customer, and two sellers (persisting seller names)', async () => {
      const custRes = await request(app)
        .post('/api/v1/auth/register/customer')
        .send({
          email: `cust1_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Ananya',
          lastName: 'Rao',
        });
      expect(custRes.status).toBe(201);
      customerToken = custRes.body.data.tokens.accessToken;
      customerId = custRes.body.data.user.id;

      const cust2Res = await request(app)
        .post('/api/v1/auth/register/customer')
        .send({
          email: `cust2_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Other',
          lastName: 'Buyer',
        });
      expect(cust2Res.status).toBe(201);
      customer2Token = cust2Res.body.data.tokens.accessToken;

      const panA = `ABCPA${String(ts).slice(-4)}A`;
      const sARes = await request(app)
        .post('/api/v1/auth/register/seller')
        .send({
          email: `sellerA_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Aarav',
          lastName: 'Merchant',
          storeName: `Store Alpha ${ts}`,
          panNumber: panA,
        });
      expect(sARes.status).toBe(201);
      expect(sARes.body.data.user.customerProfile?.firstName).toBe('Aarav');
      sellerAToken = sARes.body.data.tokens.accessToken;
      sellerAProfileId = sARes.body.data.user.sellerProfile.id;
      sellerAStoreId = sARes.body.data.user.sellerProfile.store.id;

      const panB = `ABCPB${String(ts).slice(-4)}B`;
      const sBRes = await request(app)
        .post('/api/v1/auth/register/seller')
        .send({
          email: `sellerB_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Meera',
          lastName: 'Studio',
          storeName: `Store Beta ${ts}`,
          panNumber: panB,
        });
      expect(sBRes.status).toBe(201);
      sellerBToken = sBRes.body.data.tokens.accessToken;
      sellerBProfileId = sBRes.body.data.user.sellerProfile.id;
      sellerBStoreId = sBRes.body.data.user.sellerProfile.store.id;
    });

    it('2. blocks unapproved seller, approves both sellers as admin, and prevents cross-store edits', async () => {
      // Unapproved seller cannot create product
      const blocked = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({ name: 'Nope' });
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('SELLER_NOT_APPROVED');

      // Approve both sellers
      const appA = await request(app)
        .patch(`/api/v1/admin/sellers/${sellerAProfileId}/kyc`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'ACTIVE' });
      expect(appA.status).toBe(200);

      const appB = await request(app)
        .patch(`/api/v1/admin/sellers/${sellerBProfileId}/kyc`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'ACTIVE' });
      expect(appB.status).toBe(200);

      // Seller A cannot modify Seller B store
      const crossEdit = await request(app)
        .patch(`/api/v1/stores/${sellerBStoreId}`)
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({ name: 'Hijacked Store' });
      expect(crossEdit.status).toBe(403);
      expect(crossEdit.body.error.code).toBe('UNAUTHORIZED_STORE_ACCESS');
    });

    it('3. manages categories with ADMIN RBAC, hierarchy cycle prevention, and delete protection', async () => {
      const custDenied = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ name: 'Unauthorized Cat' });
      expect(custDenied.status).toBe(403);

      const createRes = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `Footwear ${ts}`, commissionRate: 12 });
      expect(createRes.status).toBe(201);
      categoryId = createRes.body.data.id;

      // Self-parent cycle rejected
      const cycleRes = await request(app)
        .patch(`/api/v1/categories/${categoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ parentId: categoryId });
      expect(cycleRes.status).toBe(400);

      const listRes = await request(app).get('/api/v1/categories');
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.some((c: { id: string }) => c.id === categoryId)).toBe(true);
    });

    it('4. creates products with variants, signs image upload, enforces ownership & hides drafts', async () => {
      const prodARes = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({
          categoryId,
          name: `Artisan Leather Loafer ${ts}`,
          description: 'Handcrafted tan leather loafer for marketplace E2E testing.',
          status: 'ACTIVE',
          variants: [
            {
              sku: `LOAF-A-${ts}`,
              price: 1000,
              attributes: [{ attributeName: 'Size', value: '8' }],
              quantity: 10,
            },
            {
              sku: `RACE-A-${ts}`,
              price: 500,
              attributes: [{ attributeName: 'Size', value: '9' }],
              quantity: 2,
            },
          ],
          images: [
            {
              url: 'https://placehold.co/600x600.png',
              publicId: `test/loaf-${ts}`,
              isPrimary: true,
            },
          ],
        });
      expect(prodARes.status).toBe(201);
      productAId = prodARes.body.data.id;
      variantAId = prodARes.body.data.variants.find((v: { sku: string }) =>
        v.sku.startsWith('LOAF-A-')
      ).id;
      variantRaceId = prodARes.body.data.variants.find((v: { sku: string }) =>
        v.sku.startsWith('RACE-A-')
      ).id;

      // Draft product hidden from public catalog
      const draftRes = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({
          categoryId,
          name: `Hidden Draft Item ${ts}`,
          description: 'This draft product must never appear in public search results.',
          status: 'DRAFT',
          variants: [
            {
              sku: `DRAFT-${ts}`,
              price: 400,
              attributes: [{ attributeName: 'Color', value: 'Tan' }],
              quantity: 5,
            },
          ],
        });
      expect(draftRes.status).toBe(201);
      const hiddenCheck = await request(app).get(`/api/v1/products/${draftRes.body.data.id}`);
      expect(hiddenCheck.status).toBe(404);

      // Image signing rejects bad MIME types and accepts valid image/png
      const badMime = await request(app)
        .post(`/api/v1/products/${productAId}/images/sign-upload`)
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({ filename: 'evil.exe', mimeType: 'application/octet-stream', sizeBytes: 1024 });
      expect(badMime.status).toBe(400);

      const goodSign = await request(app)
        .post(`/api/v1/products/${productAId}/images/sign-upload`)
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({ filename: 'shoe.png', mimeType: 'image/png', sizeBytes: 102400 });
      expect(goodSign.status).toBe(200);
      expect(goodSign.body.data.provider).toBe('local-dev');

      // Cross-seller product edit rejected
      const crossProd = await request(app)
        .patch(`/api/v1/products/${productAId}`)
        .set('Authorization', `Bearer ${sellerBToken}`)
        .send({ name: 'Tampered Name' });
      expect(crossProd.status).toBe(403);

      // Seller B creates active product
      const prodBRes = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${sellerBToken}`)
        .send({
          categoryId,
          name: `Handwoven Canvas Sneaker ${ts}`,
          description: 'Comfortable organic canvas sneaker from Store Beta.',
          status: 'ACTIVE',
          variants: [
            {
              sku: `SNKR-B-${ts}`,
              price: 800,
              attributes: [{ attributeName: 'Size', value: '9' }],
              quantity: 10,
            },
          ],
        });
      expect(prodBRes.status).toBe(201);
      productBId = prodBRes.body.data.id;
      variantBId = prodBRes.body.data.variants[0].id;

      // Public search, filter, sort, pagination
      const searchRes = await request(app).get(
        `/api/v1/products?q=Loafer&categoryId=${categoryId}&minPrice=900&maxPrice=1100&inStock=true&sort=price_asc&limit=5`
      );
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.data.some((p: { id: string }) => p.id === productAId)).toBe(true);
      expect(searchRes.body.meta.limit).toBe(5);

      // Category referenced by products cannot be deleted
      const delCat = await request(app)
        .delete(`/api/v1/categories/${categoryId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delCat.status).toBe(409);
    });

    it('5. manages customer addresses, multi-vendor cart, coupons, checkout preview, idempotent order creation & cancellation', async () => {
      // Address CRUD + single default invariant
      const addrRes = await request(app)
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          recipientName: 'Ananya Rao',
          phone: '9876543210',
          street: '101 Heritage Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
          isDefault: true,
        });
      expect(addrRes.status).toBe(201);
      addressId = addrRes.body.data.id;

      // Add products from BOTH sellers to cart
      const addA = await request(app)
        .post('/api/v1/cart/items')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ variantId: variantAId, quantity: 2 });
      expect(addA.status).toBe(200);

      const addB = await request(app)
        .post('/api/v1/cart/items')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ variantId: variantBId, quantity: 1 });
      expect(addB.status).toBe(200);
      expect(addB.body.data.vendorGroups.length).toBe(2);
      expect(addB.body.data.summary.subtotal).toBe('2800.00'); // 2*1000 + 1*800

      // Admin creates 10% platform coupon
      const cpnRes = await request(app)
        .post('/api/v1/coupons')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: couponCode,
          discountType: 'PERCENTAGE',
          discountValue: 10,
          minOrderAmount: 500,
          usageLimit: 10,
        });
      expect(cpnRes.status).toBe(201);

      // Checkout preview (server-side Decimal math)
      const previewRes = await request(app)
        .post('/api/v1/checkout/preview')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ shippingAddressId: addressId, couponCode });
      expect(previewRes.status).toBe(200);
      expect(previewRes.body.data.subtotal).toBe('2800.00');
      expect(previewRes.body.data.discountAmount).toBe('280.00'); // 10% of 2800
      expect(previewRes.body.data.sellerGroups.length).toBe(2);

      // Customer 2 cannot use Customer 1's address
      const badAddrOrder = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customer2Token}`)
        .send({
          shippingAddressId: addressId,
          items: [{ variantId: variantBId, quantity: 1 }],
          useCart: false,
        });
      expect(badAddrOrder.status).toBe(404);

      // Create payment-pending order with Idempotency-Key
      const idemKey = `idem-${ts}`;
      const orderRes = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', idemKey)
        .send({ shippingAddressId: addressId, couponCode });
      expect(orderRes.status).toBe(201);
      expect(orderRes.body.data.idempotentReplay).toBe(false);
      expect(orderRes.body.data.order.status).toBe('PENDING_PAYMENT');
      expect(orderRes.body.data.order.sellerOrders.length).toBe(2);

      createdOrderId = orderRes.body.data.order.id;
      sellerOrderAId = orderRes.body.data.order.sellerOrders.find(
        (so: { storeId: string }) => so.storeId === sellerAStoreId
      ).id;
      sellerOrderBId = orderRes.body.data.order.sellerOrders.find(
        (so: { storeId: string }) => so.storeId === sellerBStoreId
      ).id;

      // Idempotent replay returns exact same order (200 OK)
      const replayRes = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', idemKey)
        .send({ shippingAddressId: addressId, couponCode });
      expect(replayRes.status).toBe(200);
      expect(replayRes.body.data.idempotentReplay).toBe(true);
      expect(replayRes.body.data.order.id).toBe(createdOrderId);

      // Verify inventory reserved accurately
      const invA = await prisma.inventoryItem.findUnique({ where: { variantId: variantAId } });
      expect(invA?.quantity).toBe(10);
      expect(invA?.reservedQuantity).toBe(2);

      // Cross-customer & cross-seller order access blocked
      const cust2View = await request(app)
        .get(`/api/v1/orders/${createdOrderId}`)
        .set('Authorization', `Bearer ${customer2Token}`);
      expect(cust2View.status).toBe(404);

      const sellerBViewA = await request(app)
        .get(`/api/v1/orders/seller/${sellerOrderAId}`)
        .set('Authorization', `Bearer ${sellerBToken}`);
      expect(sellerBViewA.status).toBe(403);

      // Invalid transition PENDING_PAYMENT -> SHIPPED rejected
      const badTrans = await request(app)
        .patch(`/api/v1/orders/seller/${sellerOrderAId}/status`)
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({ status: 'SHIPPED' });
      expect(badTrans.status).toBe(409);

      // Customer cancels order -> idempotent -> reservations released
      const cancel1 = await request(app)
        .post(`/api/v1/orders/${createdOrderId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ reason: 'Changed mind' });
      expect(cancel1.status).toBe(200);
      expect(cancel1.body.data.status).toBe('CANCELLED');

      const cancel2 = await request(app)
        .post(`/api/v1/orders/${createdOrderId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ reason: 'Retry cancel' });
      expect(cancel2.status).toBe(200);

      const invAAfter = await prisma.inventoryItem.findUnique({ where: { variantId: variantAId } });
      expect(invAAfter?.quantity).toBe(10);
      expect(invAAfter?.reservedQuantity).toBe(0);

      void sellerOrderBId;
      void customerId;
    });

    it('6. prevents overselling under 10 concurrent reservations for 2 units & verifies DB CHECK constraints', async () => {
      // Fire 10 concurrent reservations for 1 unit each against stock = 2
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          prisma.$transaction((tx) =>
            InventoryService.reserveInTx(tx, { variantId: variantRaceId, quantity: 1 })
          )
        )
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled.length).toBe(2);
      expect(rejected.length).toBe(8);

      const raceInv = await prisma.inventoryItem.findUnique({
        where: { variantId: variantRaceId },
      });
      expect(raceInv?.quantity).toBe(2);
      expect(raceInv?.reservedQuantity).toBe(2);

      // Cannot reduce physical stock below reservedQuantity
      const badAdjust = await request(app)
        .put(`/api/v1/inventory/${variantRaceId}`)
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({ quantity: 1 });
      expect(badAdjust.status).toBe(409);

      // Direct SQL DB CHECK constraint verification
      await expect(
        prisma.$executeRaw`UPDATE "InventoryItem" SET "reservedQuantity" = 999 WHERE "variantId" = ${variantRaceId}`
      ).rejects.toThrow();
      await expect(
        prisma.$executeRaw`UPDATE "InventoryItem" SET "quantity" = -5 WHERE "variantId" = ${variantRaceId}`
      ).rejects.toThrow();

      // Expire overdue reservations cleanly
      await prisma.inventoryReservation.updateMany({
        where: { variantId: variantRaceId, status: 'ACTIVE' },
        data: { expiresAt: new Date(Date.now() - 5000) },
      });
      const sweep = await InventoryService.expireOverdueReservations();
      expect(sweep.expiredCount).toBeGreaterThanOrEqual(2);

      const raceAfter = await prisma.inventoryItem.findUnique({
        where: { variantId: variantRaceId },
      });
      expect(raceAfter?.reservedQuantity).toBe(0);

      // Double release is idempotent (returns false)
      const firstId = (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value.id;
      const secondRelease = await prisma.$transaction((tx) =>
        InventoryService.releaseInTx(tx, firstId)
      );
      expect(secondRelease).toBe(false);
    });

    it('7. enforces review rating range, duplicate prevention, and ownership', async () => {
      const rev1 = await request(app)
        .post(`/api/v1/reviews/product/${productBId}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ rating: 5, title: 'Great quality', comment: 'Loved the organic canvas material.' });
      expect(rev1.status).toBe(201);
      const reviewId = rev1.body.data.id;

      // Duplicate rejected
      const dup = await request(app)
        .post(`/api/v1/reviews/product/${productBId}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ rating: 4, comment: 'Duplicate review attempt' });
      expect(dup.status).toBe(409);

      // Other customer cannot edit
      const hijack = await request(app)
        .patch(`/api/v1/reviews/${reviewId}`)
        .set('Authorization', `Bearer ${customer2Token}`)
        .send({ rating: 1 });
      expect(hijack.status).toBe(403);

      // DB CHECK constraint blocks rating = 6
      await expect(
        prisma.$executeRaw`UPDATE "Review" SET "rating" = 6 WHERE "id" = ${reviewId}`
      ).rejects.toThrow();

      // Public list includes stats
      const list = await request(app).get(`/api/v1/reviews/product/${productBId}`);
      expect(list.status).toBe(200);
      expect(list.body.data.stats.averageRating).toBe(5);
    });
  }
);
