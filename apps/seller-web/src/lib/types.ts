export interface AuthUser {
  id: string;
  email: string;
  phone?: string | null;
  role: 'CUSTOMER' | 'SELLER' | 'ADMIN';
  isActive: boolean;
  customerProfile?: { firstName: string; lastName: string } | null;
  sellerProfile?: {
    id: string;
    kycVerified: boolean;
    rejectionReason?: string | null;
    panNumber?: string | null;
    gstNumber?: string | null;
    store?: StoreSummary | null;
  } | null;
}

export interface StoreSummary {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
  commissionRate?: string | number;
  createdAt?: string;
}

export interface CategoryRecord {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isActive: boolean;
  commissionRate: string | number;
  parentId?: string | null;
}

export interface ProductVariantRecord {
  id: string;
  sku: string;
  price: string | number;
  compareAtPrice?: string | number | null;
  isActive: boolean;
  attributes?: Array<{ attributeName: string; value: string }>;
  inventory?: {
    id: string;
    quantity: number;
    reservedQuantity: number;
    lowStockThreshold: number;
    availableQuantity?: number;
  } | null;
}

export interface ProductImageRecord {
  id: string;
  url: string;
  altText?: string | null;
  sortOrder: number;
}

export interface ProductRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  categoryId: string;
  category?: { id: string; name: string; slug: string };
  storeId: string;
  images?: ProductImageRecord[];
  variants?: ProductVariantRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface SellerInventoryRow {
  id: string;
  variantId: string;
  quantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
  availableQuantity: number;
  updatedAt: string;
  variant: {
    id: string;
    sku: string;
    price: string | number;
    isActive: boolean;
    productId: string;
    attributes?: Array<{ attributeName: string; value: string }>;
    product: {
      id: string;
      name: string;
      status: string;
      images?: ProductImageRecord[];
    };
  };
}

export interface SellerOrderItemRecord {
  id: string;
  productName: string;
  variantSku: string;
  quantity: number;
  unitPrice: string | number;
  totalPrice: string | number;
}

export interface SellerOrderRecord {
  id: string;
  orderId: string;
  subOrderNumber: string;
  status: 'PENDING_PAYMENT' | 'PAID' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';
  subtotal: string | number;
  platformFee: string | number;
  commissionGst: string | number;
  shippingFee: string | number;
  sellerEarnings: string | number;
  trackingNumber?: string | null;
  courierName?: string | null;
  createdAt: string;
  items: SellerOrderItemRecord[];
  order?: {
    orderNumber: string;
    status: string;
    currency: string;
    shippingAddressSnapshot?: {
      recipientName?: string;
      phone?: string;
      street?: string;
      city?: string;
      state?: string;
      postalCode?: string;
    } | null;
  };
}

export interface LedgerEntryRecord {
  id: string;
  type: 'CREDIT' | 'DEBIT' | 'PAYOUT';
  category: string;
  amount: string | number;
  balanceAfter: string | number;
  description: string;
  referenceId: string;
  createdAt: string;
}

export interface PayoutRecord {
  id: string;
  amount: string | number;
  status: 'PENDING' | 'ELIGIBLE' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  bankAccountNumber: string;
  bankIfscCode: string;
  bankReferenceNumber?: string | null;
  failureReason?: string | null;
  isSimulated: boolean;
  createdAt: string;
  processedAt?: string | null;
}

export interface NotificationRecord {
  id: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  createdAt: string;
}

export interface SellerDashboardData {
  storeId: string;
  totalProducts: number;
  lowStockProducts: number;
  totalOrders: number;
  pendingOrders: number;
  salesSummary: {
    grossSales: string;
    totalEarnings: string;
    totalCommission: string;
    totalCommissionGst: string;
  };
  balances: {
    availableBalance: string;
    pendingSettlementBalance: string;
    totalPaidOut: string;
  };
  recentTransactions: LedgerEntryRecord[];
  recentPayouts: PayoutRecord[];
}
