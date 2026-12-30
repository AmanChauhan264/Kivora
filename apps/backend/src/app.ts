import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env, parseTrustProxySetting } from './config/env';
import { requestIdMiddleware } from './middleware/request-id';
import { requestLoggerMiddleware } from './middleware/request-logger';
import { notFoundMiddleware } from './middleware/not-found';
import { errorHandlerMiddleware } from './middleware/error-handler';
import { healthRoutes } from './modules/health/health.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { categoryRoutes } from './modules/category/category.module';
import { storeRoutes } from './modules/store/store.module';
import { productRoutes } from './modules/product/product.module';
import { inventoryRoutes } from './modules/inventory/inventory.module';
import { addressRoutes } from './modules/address/address.module';
import { cartRoutes } from './modules/cart/cart.module';
import { couponRoutes } from './modules/coupon/coupon.module';
import { checkoutRoutes, orderRoutes } from './modules/order/order.module';
import { reviewRoutes } from './modules/review/review.module';
import { adminRoutes } from './modules/admin/admin.module';
import { notificationRoutes } from './modules/notification/notification.module';
import { accountingRoutes } from './modules/accounting/accounting.module';
import { paymentRoutes } from './modules/payment/payment.module';
import { payoutRoutes } from './modules/payout/payout.module';
import { dashboardRoutes } from './modules/dashboard/dashboard.module';

export interface AppOptions {
  trustProxy?: boolean | number | string | string[];
}

export function createApp(options?: AppOptions): Application {
  const app: Application = express();

  // 1. Environment-Driven Trust Proxy Configuration
  // Defaults to false in dev/test; must be explicitly configured (CIDR/subnet preferred) in production.
  const trustProxy =
    options?.trustProxy !== undefined
      ? options.trustProxy
      : parseTrustProxySetting(env.TRUST_PROXY);
  app.set('trust proxy', trustProxy);

  // 2. Security Headers
  app.use(helmet());

  // 3. CORS Configuration
  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== '*');

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no origin (such as mobile apps or curl)
        if (!origin) {
          return callback(null, true);
        }
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        // Safely reject untrusted origin without triggering a 500 error
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'x-request-id',
        'x-requested-with',
        'x-csrf-token',
        'idempotency-key',
      ],
    })
  );

  // 4. Body & Cookie Parsers (preserve rawBody Buffer for Razorpay webhook HMAC verification)
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());

  // 5. Request Observability (ID & Logging)
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);

  // 6. API V1 Routes
  app.use('/api/v1', healthRoutes);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/categories', categoryRoutes);
  app.use('/api/v1/stores', storeRoutes);
  app.use('/api/v1/products', productRoutes);
  app.use('/api/v1/inventory', inventoryRoutes);
  app.use('/api/v1/addresses', addressRoutes);
  app.use('/api/v1/cart', cartRoutes);
  app.use('/api/v1/coupons', couponRoutes);
  app.use('/api/v1/checkout', checkoutRoutes);
  app.use('/api/v1/orders', orderRoutes);
  app.use('/api/v1/reviews', reviewRoutes);
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/v1/notifications', notificationRoutes);
  app.use('/api/v1/accounting', accountingRoutes);
  app.use('/api/v1/payments', paymentRoutes);
  app.use('/api/v1/payouts', payoutRoutes);
  app.use('/api/v1/dashboard', dashboardRoutes);

  // 7. 404 Not Found Handling
  app.use(notFoundMiddleware);

  // 8. Centralized Error Handling
  app.use(errorHandlerMiddleware);

  return app;
}
