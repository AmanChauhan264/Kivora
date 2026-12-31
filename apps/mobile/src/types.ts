export interface MobileUser {
  id: string;
  email: string;
  phone?: string | null;
  role: 'CUSTOMER' | 'SELLER' | 'ADMIN';
  isActive: boolean;
  customerProfile?: { firstName: string; lastName: string } | null;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isActive: boolean;
}

export interface ProductVariant {
  id: string;
  sku: string;
  price: string | number;
  compareAtPrice?: string | number | null;
  isActive: boolean;
  attributes?: Array<{ attributeName: string; value: string }>;
  inventory?: {
    quantity: number;
    reservedQuantity: number;
    availableQuantity?: number;
  } | null;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  category?: { id: string; name: string; slug: string };
  store?: { id: string; name: string; slug: string };
  images: Array<{ id: string; url: string; altText?: string | null }>;
  variants: ProductVariant[];
}

export interface CartItemRecord {
  id: string;
  variantId: string;
  productId: string;
  productName: string;
  sku: string;
  attributes?: Array<{ attributeName: string; value: string }> | null;
  imageUrl?: string | null;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  availableQuantity: number;
  isAvailable: boolean;
  availabilityIssue?: string | null;
}

export interface CartResponse {
  cartId: string;
  currency: string;
  itemsCount: number;
  hasUnavailableItems: boolean;
  vendorGroups: Array<{
    storeId: string;
    storeName: string;
    storeSlug: string;
    subtotal: string;
    estimatedShipping: string;
    items: CartItemRecord[];
  }>;
  summary: {
    itemsCount: number;
    subtotal: string;
    estimatedShipping: string;
    estimatedTax: string;
    total: string;
  };
  updatedAt?: string;
}

export interface Address {
  id: string;
  recipientName: string;
  phone: string;
  street: string;
  landmark?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

export interface CheckoutPreview {
  subtotal: string;
  discountAmount: string;
  shippingFee: string;
  taxAmount: string;
  totalAmount: string;
  currency: string;
  appliedCouponCode?: string | null;
  sellerGroups: Array<{
    storeId: string;
    storeName: string;
    subtotal: string;
    shippingFee: string;
    taxAmount: string;
    items: Array<{ productName: string; quantity: number; lineTotal: string }>;
  }>;
}

export interface OrderRecord {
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
  payment?: { id: string; status: string; provider: string; razorpayOrderId: string } | null;
  sellerOrders: Array<{
    id: string;
    subOrderNumber: string;
    status: string;
    subtotal: string | number;
    trackingNumber?: string | null;
    courierName?: string | null;
    store?: { name: string };
    items: Array<{ id: string; productName: string; quantity: number; unitPrice: string | number }>;
  }>;
}

export interface ReviewRecord {
  id: string;
  userId: string;
  rating: number;
  title?: string | null;
  comment?: string | null;
  createdAt: string;
  user?: { customerProfile?: { firstName: string; lastName: string } | null };
}

export interface NotificationRecord {
  id: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}
