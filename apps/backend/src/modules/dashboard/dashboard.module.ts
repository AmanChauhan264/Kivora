import { Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireApprovedSeller, requireRole } from '../../middleware/authorize';

const router: Router = Router();
router.use(authenticateAccessToken);

// Seller Dashboard KPIs
router.get(
  '/seller',
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = req.user!.storeId!;
      const [
        totalProducts,
        lowStockItems,
        totalOrders,
        pendingOrders,
        salesAgg,
        balance,
        recentTransactions,
        recentPayouts,
      ] = await Promise.all([
        prisma.product.count({ where: { storeId, isDeleted: false } }),
        prisma.inventoryItem.findMany({
          where: { variant: { product: { storeId, isDeleted: false } } },
          select: {
            quantity: true,
            reservedQuantity: true,
            lowStockThreshold: true,
            variant: { select: { sku: true } },
          },
          take: 200,
        }),
        prisma.sellerOrder.count({ where: { storeId } }),
        prisma.sellerOrder.count({
          where: { storeId, status: { in: ['PENDING_PAYMENT', 'PAID', 'PROCESSING'] } },
        }),
        prisma.sellerOrder.aggregate({
          where: { storeId, status: { in: ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED'] } },
          _sum: { subtotal: true, sellerEarnings: true, platformFee: true, commissionGst: true },
        }),
        prisma.storeBalance.findUnique({ where: { storeId } }),
        prisma.sellerLedgerEntry.findMany({
          where: { storeId },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
        prisma.sellerPayout.findMany({
          where: { storeId },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

      const lowStockProducts = lowStockItems.filter(
        (i) => i.quantity - i.reservedQuantity <= i.lowStockThreshold
      ).length;

      ApiResponseBuilder.success(
        res,
        {
          storeId,
          totalProducts,
          lowStockProducts,
          totalOrders,
          pendingOrders,
          salesSummary: {
            grossSales: (salesAgg._sum.subtotal ?? new Prisma.Decimal(0)).toFixed(2),
            totalEarnings: (salesAgg._sum.sellerEarnings ?? new Prisma.Decimal(0)).toFixed(2),
            totalCommission: (salesAgg._sum.platformFee ?? new Prisma.Decimal(0)).toFixed(2),
            totalCommissionGst: (salesAgg._sum.commissionGst ?? new Prisma.Decimal(0)).toFixed(2),
          },
          balances: {
            availableBalance: balance ? balance.availableBalance.toFixed(2) : '0.00',
            pendingSettlementBalance: balance
              ? balance.pendingSettlementBalance.toFixed(2)
              : '0.00',
            totalPaidOut: balance ? balance.totalPaidOut.toFixed(2) : '0.00',
          },
          recentTransactions,
          recentPayouts,
        },
        HttpStatus.OK,
        'Seller dashboard retrieved'
      );
    } catch (err) {
      next(err);
    }
  }
);

// Admin Dashboard KPIs
router.get(
  '/admin',
  requireRole('ADMIN'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const [
        totalUsers,
        totalSellers,
        pendingSellerApprovals,
        totalStores,
        totalProducts,
        totalOrders,
        capturedPaymentsAgg,
        commissionAgg,
        refundsAgg,
        pendingPayoutRequests,
        reconciliationIssues,
      ] = await Promise.all([
        prisma.user.count(),
        prisma.sellerProfile.count(),
        prisma.sellerProfile.count({ where: { kycVerified: false, rejectionReason: null } }),
        prisma.store.count(),
        prisma.product.count({ where: { isDeleted: false } }),
        prisma.order.count(),
        prisma.payment.aggregate({
          where: { status: { in: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } },
          _sum: { amount: true },
          _count: { id: true },
        }),
        prisma.sellerOrder.aggregate({
          where: { status: { in: ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED'] } },
          _sum: { platformFee: true, commissionGst: true },
        }),
        prisma.paymentRefund.aggregate({
          where: { status: { in: ['PENDING', 'PROCESSED'] } },
          _sum: { amount: true },
          _count: { id: true },
        }),
        prisma.sellerPayout.count({ where: { status: 'PENDING' } }),
        prisma.payment.count({ where: { reconciliationRequired: true } }),
      ]);

      ApiResponseBuilder.success(
        res,
        {
          totalUsers,
          totalSellers,
          pendingSellerApprovals,
          totalStores,
          totalProducts,
          totalOrders,
          capturedPaymentVolume: (capturedPaymentsAgg._sum.amount ?? new Prisma.Decimal(0)).toFixed(
            2
          ),
          capturedPaymentCount: capturedPaymentsAgg._count.id,
          platformCommission: (commissionAgg._sum.platformFee ?? new Prisma.Decimal(0)).toFixed(2),
          platformCommissionGst: (
            commissionAgg._sum.commissionGst ?? new Prisma.Decimal(0)
          ).toFixed(2),
          refundSummary: {
            count: refundsAgg._count.id,
            totalAmount: (refundsAgg._sum.amount ?? new Prisma.Decimal(0)).toFixed(2),
          },
          pendingPayoutRequests,
          reconciliationIssues,
        },
        HttpStatus.OK,
        'Admin dashboard retrieved'
      );
    } catch (err) {
      next(err);
    }
  }
);

export const dashboardRoutes: Router = router;
