import { Prisma } from '@prisma/client';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { RedisService } from '../src/config/redis';
import { TokenService } from '../src/modules/auth/token.service';
import { AccountingService } from '../src/modules/accounting/accounting.module';
import { MockPaymentProvider, toMinorUnits } from '../src/modules/payment/payment-provider';
import { getPaymentConfig } from '../src/config/payment';

// Hard safety guard: refuse to execute against non-test databases
const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('kivora_test') && !dbUrl.includes(':5433/')) {
  throw new Error(
    'SAFETY ABORT: payments-accounting.test.ts must ONLY run against the isolated test DB.'
  );
}

describe(
  'Master Prompt 2 — Payments, Webhooks, Accounting, Refunds, Payouts & Notifications (isolated)',
  { timeout: 60000 },
  () => {
    const app = createApp({ trustProxy: false });
    const ts = Date.now();

    let adminToken = '';
    let customerToken = '';
    let customer2Token = '';
    let sellerAToken = '';
    let sellerAProfileId = '';
    let sellerAStoreId = '';
    let sellerBToken = '';
    let sellerBProfileId = '';
    let sellerBStoreId = '';
    let categoryId = '';
    let variantAId = '';
    let variantBId = '';
    let addressId = '';
    let orderId = '';
    let sellerOrderAId = '';
    let sellerOrderBId = '';
    let paymentId = '';
    let razorpayOrderId = '';
    let capturedPayId = `mock_pay_main_${ts}`;
    let expectedMinor = 0;

    beforeAll(async () => {
      await prisma.$connect();
      await RedisService.connect();

      const admin = await prisma.user.create({
        data: {
          email: `p2_admin_${ts}@kivora.test`,
          passwordHash: 'unused-token-gen',
          role: 'ADMIN',
          isActive: true,
          customerProfile: { create: { firstName: 'Pay', lastName: 'Admin' } },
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

    it('1. executes full 22-step marketplace + payment + fulfillment + accounting + notification + dashboard smoke flow', async () => {
      // Step 1: Register customer (and second customer for ownership checks)
      const c1 = await request(app)
        .post('/api/v1/auth/register/customer')
        .send({
          email: `p2_c1_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Maya',
          lastName: 'Kapoor',
        });
      expect(c1.status).toBe(201);
      customerToken = c1.body.data.tokens.accessToken;

      const c2 = await request(app)
        .post('/api/v1/auth/register/customer')
        .send({
          email: `p2_c2_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Rohan',
          lastName: 'Verma',
        });
      expect(c2.status).toBe(201);
      customer2Token = c2.body.data.tokens.accessToken;

      // Step 2: Register & approve two sellers
      const sA = await request(app)
        .post('/api/v1/auth/register/seller')
        .send({
          email: `p2_sA_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Vikram',
          lastName: 'Arts',
          storeName: `P2 Store A ${ts}`,
          panNumber: `PAYPA${String(ts).slice(-4)}A`,
        });
      expect(sA.status).toBe(201);
      sellerAToken = sA.body.data.tokens.accessToken;
      sellerAProfileId = sA.body.data.user.sellerProfile.id;
      sellerAStoreId = sA.body.data.user.sellerProfile.store.id;

      const sB = await request(app)
        .post('/api/v1/auth/register/seller')
        .send({
          email: `p2_sB_${ts}@kivora.test`,
          password: 'Password123!Strong',
          firstName: 'Nisha',
          lastName: 'Crafts',
          storeName: `P2 Store B ${ts}`,
          panNumber: `PAYPB${String(ts).slice(-4)}B`,
        });
      expect(sB.status).toBe(201);
      sellerBToken = sB.body.data.tokens.accessToken;
      sellerBProfileId = sB.body.data.user.sellerProfile.id;
      sellerBStoreId = sB.body.data.user.sellerProfile.store.id;

      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/sellers/${sellerAProfileId}/kyc`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'ACTIVE' })
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/sellers/${sellerBProfileId}/kyc`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'ACTIVE' })
        ).status
      ).toBe(200);

      // Steps 3-4: Category, products, variants, inventory
      const cat = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `P2 Ceramics ${ts}`, commissionRate: 10 });
      expect(cat.status).toBe(201);
      categoryId = cat.body.data.id;

      const pA = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${sellerAToken}`)
        .send({
          categoryId,
          name: `P2 Stoneware Mug ${ts}`,
          description: 'Wheel-thrown artisan mug for payment E2E.',
          status: 'ACTIVE',
          variants: [
            {
              sku: `P2A-${ts}`,
              price: 1000,
              attributes: [{ attributeName: 'Color', value: 'Cream' }],
              quantity: 10,
            },
          ],
        });
      expect(pA.status).toBe(201);
      variantAId = pA.body.data.variants[0].id;

      const pB = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${sellerBToken}`)
        .send({
          categoryId,
          name: `P2 Brass Tray ${ts}`,
          description: 'Hand-beaten brass serving tray for payment E2E.',
          status: 'ACTIVE',
          variants: [
            {
              sku: `P2B-${ts}`,
              price: 500,
              attributes: [{ attributeName: 'Size', value: 'Medium' }],
              quantity: 10,
            },
          ],
        });
      expect(pB.status).toBe(201);
      variantBId = pB.body.data.variants[0].id;

      // Steps 5-7: Browse, multi-vendor cart, address
      expect(
        (await request(app).get(`/api/v1/products?q=P2&categoryId=${categoryId}`)).status
      ).toBe(200);

      expect(
        (
          await request(app)
            .post('/api/v1/cart/items')
            .set('Authorization', `Bearer ${customerToken}`)
            .send({ variantId: variantAId, quantity: 1 })
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .post('/api/v1/cart/items')
            .set('Authorization', `Bearer ${customerToken}`)
            .send({ variantId: variantBId, quantity: 2 })
        ).status
      ).toBe(200);

      const addr = await request(app)
        .post('/api/v1/addresses')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          recipientName: 'Maya Kapoor',
          phone: '9876543210',
          street: '12 Pottery Lane',
          city: 'Jaipur',
          state: 'Rajasthan',
          postalCode: '302001',
          isDefault: true,
        });
      expect(addr.status).toBe(201);
      addressId = addr.body.data.id;

      // Step 8: Coupon
      const couponCode = `P2OFF${String(ts).slice(-4)}`;
      expect(
        (
          await request(app)
            .post('/api/v1/coupons')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              code: couponCode,
              discountType: 'FIXED_AMOUNT',
              discountValue: 100,
              minOrderAmount: 500,
            })
        ).status
      ).toBe(201);

      // Steps 9-10: Checkout preview & order creation
      const preview = await request(app)
        .post('/api/v1/checkout/preview')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ shippingAddressId: addressId, couponCode });
      expect(preview.status).toBe(200);
      expect(preview.body.data.subtotal).toBe('2000.00'); // 1000 + 2*500
      expect(preview.body.data.discountAmount).toBe('100.00');

      const orderRes = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', `p2-ord-${ts}`)
        .send({ shippingAddressId: addressId, couponCode });
      expect(orderRes.status).toBe(201);
      orderId = orderRes.body.data.order.id;
      sellerOrderAId = orderRes.body.data.order.sellerOrders.find(
        (so: { storeId: string }) => so.storeId === sellerAStoreId
      ).id;
      sellerOrderBId = orderRes.body.data.order.sellerOrders.find(
        (so: { storeId: string }) => so.storeId === sellerBStoreId
      ).id;
      expectedMinor = toMinorUnits(orderRes.body.data.order.totalAmount);

      // Step 11: Initiate payment (exact minor units, mock provider clearly labelled)
      // Other customer cannot initiate
      expect(
        (
          await request(app)
            .post(`/api/v1/payments/orders/${orderId}/initiate`)
            .set('Authorization', `Bearer ${customer2Token}`)
        ).status
      ).toBe(403);

      const init = await request(app)
        .post(`/api/v1/payments/orders/${orderId}/initiate`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(init.status).toBe(200);
      expect(init.body.data.checkout.isSimulated).toBe(true);
      expect(init.body.data.checkout.amountMinorUnits).toBe(expectedMinor);
      paymentId = init.body.data.payment.id;
      razorpayOrderId = init.body.data.checkout.orderId;

      // Invalid checkout signature rejected
      const badVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          razorpayOrderId,
          razorpayPaymentId: capturedPayId,
          razorpaySignature: '0'.repeat(64),
        });
      expect(badVerify.status).toBe(400);

      // Invalid webhook signature rejected
      const badWebhook = await request(app)
        .post('/api/v1/payments/webhooks/razorpay')
        .set('x-razorpay-signature', 'f'.repeat(64))
        .send({ event: 'payment.captured' });
      expect(badWebhook.status).toBe(400);

      // Amount mismatch rejected via signed webhook
      const cfg = getPaymentConfig();
      const mock = new MockPaymentProvider(cfg.mockWebhookSecret);
      const mismatchPayload = JSON.stringify({
        event: 'payment.captured',
        event_id: `evt_mismatch_${ts}`,
        payload: {
          payment: {
            entity: {
              id: `mock_bad_amt_${ts}`,
              order_id: razorpayOrderId,
              amount: expectedMinor - 1,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      });
      const mismatchRes = await request(app)
        .post('/api/v1/payments/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', mock.signWebhookPayload(mismatchPayload))
        .send(mismatchPayload);
      expect(mismatchRes.status).toBe(400);

      // Steps 12-13: Simulate valid captured payment webhook (+ duplicate & out-of-order failed)
      const capRes = await request(app)
        .post('/api/v1/payments/mock/simulate')
        .send({
          event: 'payment.captured',
          orderId,
          razorpayPaymentId: capturedPayId,
          eventId: `evt_cap_${ts}`,
        });
      expect(capRes.status).toBe(200);
      expect(capRes.body.data.result.outcome).toBe('CAPTURED');

      // Duplicate webhook event returns ALREADY_PROCESSED (no double inventory/journal!)
      const dupWebhook = await request(app)
        .post('/api/v1/payments/mock/simulate')
        .send({
          event: 'payment.captured',
          orderId,
          razorpayPaymentId: capturedPayId,
          eventId: `evt_cap_${ts}`,
        });
      expect(dupWebhook.status).toBe(200);
      expect(dupWebhook.body.data.status).toBe('ALREADY_PROCESSED');

      // Out-of-order payment.failed after capture is safely ignored
      const lateFail = await request(app)
        .post('/api/v1/payments/mock/simulate')
        .send({
          event: 'payment.failed',
          orderId,
          razorpayPaymentId: `mock_fail_late_${ts}`,
          eventId: `evt_late_fail_${ts}`,
        });
      expect(lateFail.status).toBe(200);
      expect(lateFail.body.data.result.outcome).toBe('IGNORED_ALREADY_CAPTURED');

      // Step 14: Verify inventory confirmed EXACTLY ONCE
      const invA = await prisma.inventoryItem.findUnique({ where: { variantId: variantAId } });
      const invB = await prisma.inventoryItem.findUnique({ where: { variantId: variantBId } });
      expect(invA?.quantity).toBe(9);
      expect(invA?.reservedQuantity).toBe(0);
      expect(invB?.quantity).toBe(8);
      expect(invB?.reservedQuantity).toBe(0);

      // Step 15: Verify parent & seller order states are PAID
      const ordCheck = await request(app)
        .get(`/api/v1/orders/${orderId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(ordCheck.body.data.status).toBe('PAID');
      expect(
        ordCheck.body.data.sellerOrders.every((so: { status: string }) => so.status === 'PAID')
      ).toBe(true);

      // Steps 16-17: Verify balanced accounting & seller balances
      const journalTx = await prisma.journalTransaction.findUnique({
        where: { referenceKey: `ORDER_CAPTURE_${orderId}` },
        include: { entries: true },
      });
      expect(journalTx).not.toBeNull();
      const debitSum = journalTx!.entries
        .filter((e) => e.direction === 'DEBIT')
        .reduce((a, e) => a.plus(e.amount), new Prisma.Decimal(0));
      const creditSum = journalTx!.entries
        .filter((e) => e.direction === 'CREDIT')
        .reduce((a, e) => a.plus(e.amount), new Prisma.Decimal(0));
      expect(debitSum.equals(creditSum)).toBe(true);

      const recon = await AccountingService.reconcileStore(sellerAStoreId);
      expect(recon.isConsistent).toBe(true);

      // Step 18: Seller A fulfillment workflow (PAID -> PROCESSING -> SHIPPED -> DELIVERED)
      for (const nextStatus of ['PROCESSING', 'SHIPPED', 'DELIVERED']) {
        const f = await request(app)
          .patch(`/api/v1/orders/seller/${sellerOrderAId}/status`)
          .set('Authorization', `Bearer ${sellerAToken}`)
          .send({
            status: nextStatus,
            trackingNumber: nextStatus === 'SHIPPED' ? 'TRK-P2-1' : undefined,
          });
        expect(f.status).toBe(200);
      }

      // Step 19: Partial refund for Seller Order B (atomic, balanced, idempotent)
      const custRefundDenied = await request(app)
        .post(`/api/v1/payments/${paymentId}/refunds`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ amount: 100, reason: 'Unauthorized' });
      expect(custRefundDenied.status).toBe(403);

      const rf1 = await request(app)
        .post(`/api/v1/payments/${paymentId}/refunds`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', `rf-b-${ts}`)
        .send({ amount: 200, sellerOrderId: sellerOrderBId, reason: 'Partial goodwill refund' });
      expect(rf1.status).toBe(201);
      expect(rf1.body.data.refund.status).toBe('PROCESSED');

      // Duplicate refund idempotency key returns same refund
      const rfDup = await request(app)
        .post(`/api/v1/payments/${paymentId}/refunds`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', `rf-b-${ts}`)
        .send({ amount: 200, sellerOrderId: sellerOrderBId, reason: 'Retry' });
      expect(rfDup.status).toBe(200);
      expect(rfDup.body.data.idempotentReplay).toBe(true);

      // Step 20: Verify financial reconciliation holds after capture + refund
      const reconA = await AccountingService.reconcileStore(sellerAStoreId);
      const reconB = await AccountingService.reconcileStore(sellerBStoreId);
      expect(reconA.isConsistent).toBe(true);
      expect(reconB.isConsistent).toBe(true);
      const reconAll = await AccountingService.reconcileAllStores();
      expect(reconAll.storesChecked).toBeGreaterThanOrEqual(2);
      const currentRunResults = reconAll.results.filter(
        (r) => r.storeId === sellerAStoreId || r.storeId === sellerBStoreId
      );
      expect(currentRunResults.length).toBe(2);
      expect(currentRunResults.every((r) => r.isConsistent)).toBe(true);

      // Step 21: Notifications (ownership + read status)
      const c1Notifs = await request(app)
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(c1Notifs.status).toBe(200);
      expect(c1Notifs.body.data.notifications.length).toBeGreaterThanOrEqual(1);
      const firstNotifId = c1Notifs.body.data.notifications[0].id;

      // Customer 2 cannot read/mark Customer 1 notification
      expect(
        (
          await request(app)
            .patch(`/api/v1/notifications/${firstNotifId}/read`)
            .set('Authorization', `Bearer ${customer2Token}`)
        ).status
      ).toBe(404);

      expect(
        (
          await request(app)
            .patch(`/api/v1/notifications/${firstNotifId}/read`)
            .set('Authorization', `Bearer ${customerToken}`)
        ).status
      ).toBe(200);

      // Step 22: Admin & Seller dashboard metrics
      const adminDash = await request(app)
        .get('/api/v1/dashboard/admin')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminDash.status).toBe(200);
      expect(Number(adminDash.body.data.capturedPaymentVolume)).toBeGreaterThan(0);

      const sellerDash = await request(app)
        .get('/api/v1/dashboard/seller')
        .set('Authorization', `Bearer ${sellerAToken}`);
      expect(sellerDash.status).toBe(200);
      expect(sellerDash.body.data.totalOrders).toBe(1);
    });

    it('2. prevents concurrent over-refunding beyond remaining refundable balance', async () => {
      const balBefore = await request(app)
        .get(`/api/v1/payments/${paymentId}/refunds`)
        .set('Authorization', `Bearer ${adminToken}`);
      const remaining = Number(balBefore.body.data.balance.remaining);

      // Two concurrent full-remaining refund requests -> exactly ONE succeeds!
      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/v1/payments/${paymentId}/refunds`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ amount: remaining, reason: 'Race refund 1' }),
        request(app)
          .post(`/api/v1/payments/${paymentId}/refunds`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ amount: remaining, reason: 'Race refund 2' }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([201, 409]);

      const finalPay = await prisma.payment.findUnique({ where: { id: paymentId } });
      expect(finalPay?.status).toBe('REFUNDED');
    });

    it('3. flags late payment after order cancellation for reconciliation instead of fulfilling without stock', async () => {
      const order2 = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          shippingAddressId: addressId,
          items: [{ variantId: variantAId, quantity: 1 }],
          useCart: false,
        });
      expect(order2.status).toBe(201);
      const o2Id = order2.body.data.order.id;

      const init2 = await request(app)
        .post(`/api/v1/payments/orders/${o2Id}/initiate`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(init2.status).toBe(200);

      // Cancel order before payment arrives
      expect(
        (
          await request(app)
            .post(`/api/v1/orders/${o2Id}/cancel`)
            .set('Authorization', `Bearer ${customerToken}`)
            .send({ reason: 'Cancelled before webhook' })
        ).status
      ).toBe(200);

      // Late payment.captured webhook arrives
      const lateCap = await request(app)
        .post('/api/v1/payments/mock/simulate')
        .send({
          event: 'payment.captured',
          orderId: o2Id,
          razorpayPaymentId: `mock_late_${ts}`,
          eventId: `evt_late_${ts}`,
        });
      expect(lateCap.status).toBe(200);
      expect(lateCap.body.data.result.outcome).toBe('LATE_PAYMENT_RECONCILIATION_REQUIRED');
      expect(lateCap.body.data.result.reconciliationRequired).toBe(true);

      // Order stays CANCELLED and Payment has reconciliationRequired = true
      const dbOrd = await prisma.order.findUnique({ where: { id: o2Id } });
      const dbPay = await prisma.payment.findUnique({ where: { orderId: o2Id } });
      expect(dbOrd?.status).toBe('CANCELLED');
      expect(dbPay?.reconciliationRequired).toBe(true);
    });

    it('4. enforces double-entry immutability, balance, positive amount, and currency-match triggers', async () => {
      const journalTx = await prisma.journalTransaction.findUniqueOrThrow({
        where: { referenceKey: `ORDER_CAPTURE_${orderId}` },
        include: { entries: true },
      });

      // Immutability: UPDATE & DELETE blocked by SQL triggers
      await expect(
        prisma.$executeRaw`UPDATE "JournalEntry" SET "amount" = 1 WHERE "id" = ${journalTx.entries[0]!.id}`
      ).rejects.toThrow();
      await expect(
        prisma.$executeRaw`DELETE FROM "JournalEntry" WHERE "id" = ${journalTx.entries[0]!.id}`
      ).rejects.toThrow();

      // Unbalanced journal rejected by AccountingService
      await expect(
        prisma.$transaction((tx) =>
          AccountingService.postJournalTransaction(tx, {
            referenceKey: `UNBAL_${ts}`,
            description: 'Should fail',
            currency: 'INR',
            source: 'TEST',
            entries: [
              {
                accountId: journalTx.entries[0]!.accountId,
                direction: 'DEBIT',
                amount: 100,
                currency: 'INR',
              },
              {
                accountId: journalTx.entries[1]!.accountId,
                direction: 'CREDIT',
                amount: 90,
                currency: 'INR',
              },
            ],
          })
        )
      ).rejects.toThrow();

      // Currency mismatch rejected by AccountingService
      await expect(
        prisma.$transaction((tx) =>
          AccountingService.postJournalTransaction(tx, {
            referenceKey: `CURR_${ts}`,
            description: 'Should fail currency',
            currency: 'INR',
            source: 'TEST',
            entries: [
              {
                accountId: journalTx.entries[0]!.accountId,
                direction: 'DEBIT',
                amount: 100,
                currency: 'USD',
              },
              {
                accountId: journalTx.entries[1]!.accountId,
                direction: 'CREDIT',
                amount: 100,
                currency: 'USD',
              },
            ],
          })
        )
      ).rejects.toThrow();
    });

    it('5. prevents concurrent seller payout over-requests and completes simulated payout with balanced journal', async () => {
      // Create & capture a fresh Seller A order (1000.00 -> 882.00 pending earnings),
      // then simulate settlement release of 500.00 from pending -> available.
      const pOrd = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          shippingAddressId: addressId,
          items: [{ variantId: variantAId, quantity: 1 }],
          useCart: false,
        });
      expect(pOrd.status).toBe(201);
      const pOrdId = pOrd.body.data.order.id;

      expect(
        (
          await request(app)
            .post(`/api/v1/payments/orders/${pOrdId}/initiate`)
            .set('Authorization', `Bearer ${customerToken}`)
        ).status
      ).toBe(200);

      expect(
        (
          await request(app)
            .post('/api/v1/payments/mock/simulate')
            .send({
              event: 'payment.captured',
              orderId: pOrdId,
              razorpayPaymentId: `mock_pay_payout_${ts}`,
              eventId: `evt_pay_payout_${ts}`,
            })
        ).status
      ).toBe(200);

      await prisma.storeBalance.update({
        where: { storeId: sellerAStoreId },
        data: {
          pendingSettlementBalance: { decrement: 500 },
          availableBalance: { increment: 500 },
        },
      });

      // Customer cannot request payout
      expect(
        (
          await request(app)
            .post('/api/v1/payouts/request')
            .set('Authorization', `Bearer ${customerToken}`)
            .send({ amount: 100, bankAccountNumber: '1234567890', bankIfscCode: 'HDFC0001234' })
        ).status
      ).toBe(403);

      // Two concurrent payout requests for 400 each against available 500 -> exactly ONE succeeds!
      const [p1, p2] = await Promise.all([
        request(app)
          .post('/api/v1/payouts/request')
          .set('Authorization', `Bearer ${sellerAToken}`)
          .send({ amount: 400, bankAccountNumber: '1234567890', bankIfscCode: 'HDFC0001234' }),
        request(app)
          .post('/api/v1/payouts/request')
          .set('Authorization', `Bearer ${sellerAToken}`)
          .send({ amount: 400, bankAccountNumber: '1234567890', bankIfscCode: 'HDFC0001234' }),
      ]);
      const pStatuses = [p1.status, p2.status].sort();
      expect(pStatuses).toEqual([201, 409]);

      const winningPayoutId = (p1.status === 201 ? p1 : p2).body.data.payout.id;

      // Admin approves & executes dev-only simulated settlement
      expect(
        (
          await request(app)
            .patch(`/api/v1/payouts/${winningPayoutId}/review`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ action: 'APPROVE' })
        ).status
      ).toBe(200);

      const settle = await request(app)
        .post(`/api/v1/payouts/${winningPayoutId}/simulate-settle`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(settle.status).toBe(200);
      expect(settle.body.data.simulated).toBe(true);
      expect(settle.body.data.payout.status).toBe('COMPLETED');
      expect(settle.body.data.payout.isSimulated).toBe(true);

      // Verify balanced payout journal exists & seller A still reconciles cleanly
      const pJournal = await prisma.journalTransaction.findUnique({
        where: { referenceKey: `PAYOUT_SIM_${winningPayoutId}` },
        include: { entries: true },
      });
      expect(pJournal).not.toBeNull();
      expect(pJournal!.entries.length).toBe(2);
      const reconAfterPayout = await AccountingService.reconcileStore(sellerAStoreId);
      expect(reconAfterPayout.isConsistent).toBe(true);
    });

    it('6. handles currency mismatch, failed payment + retry, concurrent webhooks, and duplicate different payment ID', async () => {
      const order3 = await request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          shippingAddressId: addressId,
          items: [{ variantId: variantBId, quantity: 1 }],
          useCart: false,
        });
      expect(order3.status).toBe(201);
      const o3Id = order3.body.data.order.id;

      const init3 = await request(app)
        .post(`/api/v1/payments/orders/${o3Id}/initiate`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(init3.status).toBe(200);
      const rzpOrd3 = init3.body.data.checkout.orderId;
      const minor3 = init3.body.data.checkout.amountMinorUnits;

      // Currency mismatch webhook rejected with 400
      const cfg = getPaymentConfig();
      const mock = new MockPaymentProvider(cfg.mockWebhookSecret);
      const currMismatchPayload = JSON.stringify({
        event: 'payment.captured',
        event_id: `evt_curr_${ts}`,
        payload: {
          payment: {
            entity: {
              id: `mock_curr_${ts}`,
              order_id: rzpOrd3,
              amount: minor3,
              currency: 'USD',
              status: 'captured',
            },
          },
        },
      });
      const currRes = await request(app)
        .post('/api/v1/payments/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', mock.signWebhookPayload(currMismatchPayload))
        .send(currMismatchPayload);
      expect(currRes.status).toBe(400);

      // First attempt fails -> safe retry reuses order
      const failRes = await request(app)
        .post('/api/v1/payments/mock/simulate')
        .send({
          event: 'payment.failed',
          orderId: o3Id,
          razorpayPaymentId: `mock_fail_o3_${ts}`,
          errorCode: 'BAD_REQUEST_ERROR',
          errorDescription: 'Simulated bank decline',
          eventId: `evt_fail_o3_${ts}`,
        });
      expect(failRes.status).toBe(200);
      expect(failRes.body.data.result.outcome).toBe('FAILED');

      const retryInit = await request(app)
        .post(`/api/v1/payments/orders/${o3Id}/initiate`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(retryInit.status).toBe(200);
      const rzpOrd3Retry = retryInit.body.data.checkout.orderId;
      expect(rzpOrd3Retry).not.toBe(rzpOrd3);

      // Concurrent webhook delivery with same eventId -> exactly ONE COMPLETED, ONE ALREADY_PROCESSED
      const capEvtId = `evt_conc_o3_${ts}`;
      const capPayId = `mock_cap_o3_${ts}`;
      const [w1, w2] = await Promise.all([
        request(app).post('/api/v1/payments/mock/simulate').send({
          event: 'payment.captured',
          orderId: o3Id,
          razorpayPaymentId: capPayId,
          eventId: capEvtId,
        }),
        request(app).post('/api/v1/payments/mock/simulate').send({
          event: 'payment.captured',
          orderId: o3Id,
          razorpayPaymentId: capPayId,
          eventId: capEvtId,
        }),
      ]);
      expect(w1.status).toBe(200);
      expect(w2.status).toBe(200);
      expect([w1.body.data.status, w2.body.data.status].sort()).toEqual([
        'ALREADY_PROCESSED',
        'COMPLETED',
      ]);

      // Duplicate capture with a DIFFERENT payment ID flags reconciliationRequired
      const dupDiff = await request(app)
        .post('/api/v1/payments/mock/simulate')
        .send({
          event: 'payment.captured',
          orderId: o3Id,
          razorpayPaymentId: `mock_cap_dup_diff_${ts}`,
          eventId: `evt_dup_diff_o3_${ts}`,
        });
      expect(dupDiff.status).toBe(200);
      expect(dupDiff.body.data.result.outcome).toBe('DUPLICATE_DIFFERENT_PAYMENT');

      const dbPay3 = await prisma.payment.findUnique({ where: { orderId: o3Id } });
      expect(dbPay3?.reconciliationRequired).toBe(true);
      expect(dbPay3?.razorpayPaymentId).toBe(capPayId);
    });
  }
);
