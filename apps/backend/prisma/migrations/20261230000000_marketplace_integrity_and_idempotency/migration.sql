-- Kivora Migration: 20261230000000_marketplace_integrity_and_idempotency
-- Purpose: Additive migration adding checkout idempotency key, coupon store FK,
-- search/filter indexes, financial/inventory/review CHECK constraints, and
-- journal entry currency consistency trigger.

-- AlterTable: Order idempotency & applied coupon code
ALTER TABLE "Order"
ADD COLUMN "idempotencyKey" TEXT,
ADD COLUMN "couponCode" TEXT;

-- CreateIndex: Scoped checkout idempotency per user
CREATE UNIQUE INDEX "Order_userId_idempotencyKey_key" ON "Order"("userId", "idempotencyKey");

-- CreateIndex: Price filtering & coupon store lookup
CREATE INDEX "ProductVariant_price_idx" ON "ProductVariant"("price");
CREATE INDEX "Coupon_storeId_idx" ON "Coupon"("storeId");

-- DropIndex: Redundant non-unique Coupon_code_idx (Coupon_code_key already enforces uniqueness)
DROP INDEX IF EXISTS "Coupon_code_idx";

-- AddForeignKey: Coupon -> Store ownership relation
ALTER TABLE "Coupon"
ADD CONSTRAINT "Coupon_storeId_fkey"
FOREIGN KEY ("storeId") REFERENCES "Store"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- ==============================================================================
-- CHECK CONSTRAINTS FOR MARKETPLACE & FINANCIAL INTEGRITY
-- ==============================================================================

-- Inventory invariants
ALTER TABLE "InventoryItem"
ADD CONSTRAINT "chk_inventory_quantity_nonnegative" CHECK ("quantity" >= 0),
ADD CONSTRAINT "chk_inventory_reserved_nonnegative" CHECK ("reservedQuantity" >= 0),
ADD CONSTRAINT "chk_inventory_reserved_lte_quantity" CHECK ("reservedQuantity" <= "quantity"),
ADD CONSTRAINT "chk_inventory_low_stock_nonnegative" CHECK ("lowStockThreshold" >= 0);

ALTER TABLE "InventoryReservation"
ADD CONSTRAINT "chk_reservation_quantity_positive" CHECK ("quantity" > 0);

-- Cart & Order item quantity/price invariants
ALTER TABLE "CartItem"
ADD CONSTRAINT "chk_cart_item_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "ProductVariant"
ADD CONSTRAINT "chk_variant_price_positive" CHECK ("price" > 0),
ADD CONSTRAINT "chk_variant_compare_at_price_positive" CHECK ("compareAtPrice" IS NULL OR "compareAtPrice" > 0);

ALTER TABLE "Order"
ADD CONSTRAINT "chk_order_subtotal_nonnegative" CHECK ("subtotal" >= 0),
ADD CONSTRAINT "chk_order_shipping_nonnegative" CHECK ("shippingFee" >= 0),
ADD CONSTRAINT "chk_order_discount_nonnegative" CHECK ("discountAmount" >= 0),
ADD CONSTRAINT "chk_order_total_nonnegative" CHECK ("totalAmount" >= 0);

ALTER TABLE "SellerOrder"
ADD CONSTRAINT "chk_seller_order_subtotal_nonnegative" CHECK ("subtotal" >= 0),
ADD CONSTRAINT "chk_seller_order_shipping_nonnegative" CHECK ("shippingFee" >= 0),
ADD CONSTRAINT "chk_seller_order_platform_fee_nonnegative" CHECK ("platformFee" >= 0),
ADD CONSTRAINT "chk_seller_order_commission_gst_nonnegative" CHECK ("commissionGst" >= 0),
ADD CONSTRAINT "chk_seller_order_earnings_nonnegative" CHECK ("sellerEarnings" >= 0);

ALTER TABLE "OrderItem"
ADD CONSTRAINT "chk_order_item_quantity_positive" CHECK ("quantity" > 0),
ADD CONSTRAINT "chk_order_item_unit_price_nonnegative" CHECK ("unitPrice" >= 0),
ADD CONSTRAINT "chk_order_item_discount_nonnegative" CHECK ("discount" >= 0),
ADD CONSTRAINT "chk_order_item_tax_nonnegative" CHECK ("tax" >= 0),
ADD CONSTRAINT "chk_order_item_total_nonnegative" CHECK ("totalPrice" >= 0);

-- Coupon invariants
ALTER TABLE "Coupon"
ADD CONSTRAINT "chk_coupon_discount_value_positive" CHECK ("discountValue" > 0),
ADD CONSTRAINT "chk_coupon_used_count_nonnegative" CHECK ("usedCount" >= 0),
ADD CONSTRAINT "chk_coupon_usage_limit_positive" CHECK ("usageLimit" IS NULL OR "usageLimit" > 0),
ADD CONSTRAINT "chk_coupon_min_order_nonnegative" CHECK ("minOrderAmount" IS NULL OR "minOrderAmount" >= 0),
ADD CONSTRAINT "chk_coupon_max_discount_nonnegative" CHECK ("maxDiscountAmount" IS NULL OR "maxDiscountAmount" >= 0),
ADD CONSTRAINT "chk_coupon_usage_within_limit" CHECK ("usageLimit" IS NULL OR "usedCount" <= "usageLimit");

-- Review rating invariant
ALTER TABLE "Review"
ADD CONSTRAINT "chk_review_rating_range" CHECK ("rating" >= 1 AND "rating" <= 5);

-- Commission rate bounds
ALTER TABLE "Store"
ADD CONSTRAINT "chk_store_commission_rate_range" CHECK ("commissionRate" >= 0 AND "commissionRate" <= 100);

ALTER TABLE "Category"
ADD CONSTRAINT "chk_category_commission_rate_range" CHECK ("commissionRate" >= 0 AND "commissionRate" <= 100);

-- Financial double-entry invariants
ALTER TABLE "JournalEntry"
ADD CONSTRAINT "chk_journal_entry_amount_positive" CHECK ("amount" > 0);

ALTER TABLE "SellerPayout"
ADD CONSTRAINT "chk_seller_payout_amount_positive" CHECK ("amount" > 0);

-- Currency consistency trigger for JournalEntry (additive; preserves all existing triggers)
CREATE OR REPLACE FUNCTION check_journal_entry_currency_match()
RETURNS TRIGGER AS $$
DECLARE
    v_tx_currency TEXT;
    v_account_currency TEXT;
BEGIN
    SELECT "currency" INTO v_tx_currency FROM "JournalTransaction" WHERE "id" = NEW."transactionId";
    SELECT "currency" INTO v_account_currency FROM "FinancialAccount" WHERE "id" = NEW."accountId";

    IF v_tx_currency IS NULL THEN
        RAISE EXCEPTION 'Referenced JournalTransaction % does not exist.', NEW."transactionId";
    END IF;
    IF v_account_currency IS NULL THEN
        RAISE EXCEPTION 'Referenced FinancialAccount % does not exist.', NEW."accountId";
    END IF;
    IF NEW."currency" <> v_tx_currency THEN
        RAISE EXCEPTION 'JournalEntry currency (%) must match JournalTransaction currency (%).', NEW."currency", v_tx_currency;
    END IF;
    IF NEW."currency" <> v_account_currency THEN
        RAISE EXCEPTION 'JournalEntry currency (%) must match FinancialAccount currency (%).', NEW."currency", v_account_currency;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_journal_entry_currency_match"
BEFORE INSERT ON "JournalEntry"
FOR EACH ROW
EXECUTE FUNCTION check_journal_entry_currency_match();
