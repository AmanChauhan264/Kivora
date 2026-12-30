export interface AuthUser {
  id: string;
  email: string;
  phone?: string | null;
  role: 'CUSTOMER' | 'SELLER' | 'ADMIN';
  isActive: boolean;
  createdAt?: string;
  customerProfile?: { firstName: string; lastName: string } | null;
  sellerProfile?: {
    id: string;
    kycVerified: boolean;
    store?: { id: string; name: string; status: string } | null;
  } | null;
}

export interface AdminDashboardData {
  totalUsers: number;
  totalSellers: number;
  pendingSellerApprovals: number;
  totalStores: number;
  totalProducts: number;
  totalOrders: number;
  capturedPaymentVolume: string;
  capturedPaymentCount: number;
  platformCommission: string;
  platformCommissionGst: string;
  refundSummary: { count: number; totalAmount: string };
  pendingPayoutRequests: number;
  reconciliationIssues: number;
}

export interface SellerRecord {
  id: string;
  kycVerified: boolean;
  panNumber?: string | null;
  gstNumber?: string | null;
  rejectionReason?: string | null;
  createdAt: string;
  user: AuthUser;
  store?: {
    id: string;
    name: string;
    slug: string;
    status: string;
    commissionRate?: string | number;
  } | null;
}

export interface StoreRecord {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  status: string;
  commissionRate?: string | number;
  createdAt: string;
  sellerProfile?: {
    kycVerified: boolean;
    user?: { email: string };
  };
}

export interface CategoryRecord {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isActive: boolean;
  commissionRate: string | number;
  parentId?: string | null;
  _count?: { products: number };
}

export interface AdminProductRecord {
  id: string;
  name: string;
  slug: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  store: { id: string; name: string; slug: string; status: string };
  category: { id: string; name: string; slug: string };
  images: Array<{ url: string }>;
  variants: Array<{
    id: string;
    sku: string;
    price: string | number;
    inventory?: { quantity: number; reservedQuantity: number } | null;
  }>;
  createdAt: string;
}

export interface AdminOrderRecord {
  id: string;
  orderNumber: string;
  status: string;
  subtotal: string | number;
  discountAmount: string | number;
  shippingFee: string | number;
  taxAmount: string | number;
  totalAmount: string | number;
  currency: string;
  createdAt: string;
  user?: { id: string; email: string; phone?: string | null };
  payment?: {
    id: string;
    status: string;
    provider: string;
    reconciliationRequired?: boolean;
  } | null;
  sellerOrders: Array<{
    id: string;
    subOrderNumber: string;
    status: string;
    subtotal: string | number;
    sellerEarnings: string | number;
    store?: { name: string };
  }>;
}

export interface AdminPaymentRecord {
  id: string;
  orderId: string;
  provider: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  amount: string | number;
  currency: string;
  status: string;
  reconciliationRequired: boolean;
  reconciliationNotes?: string | null;
  capturedAt?: string | null;
  createdAt: string;
  order: { id: string; orderNumber: string; status: string; user: { id: string; email: string } };
  refunds: Array<{
    id: string;
    amount: string | number;
    status: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface AdminPayoutRecord {
  id: string;
  storeId: string;
  amount: string | number;
  status: string;
  bankAccountNumber: string;
  bankIfscCode: string;
  bankReferenceNumber?: string | null;
  failureReason?: string | null;
  isSimulated: boolean;
  createdAt: string;
  store: { id: string; name: string; slug: string };
}

export interface NotificationRecord {
  id: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}
