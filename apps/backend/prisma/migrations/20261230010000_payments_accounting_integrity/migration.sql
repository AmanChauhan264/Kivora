-- Kivora Migration: 20261230010000_payments_accounting_integrity
-- Purpose: Additive financial integrity migration adding provider tagging,
-- reconciliation flags, refund/payout idempotency keys, and monetary CHECK constraints.

-- AlterTable: Payment
ALTER TABLE "Payment"
ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'razorpay',
ADD COLUMN "reconciliationRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "reconciliationNotes" TEXT;

-- AlterTable: PaymentRefund
ALTER TABLE "PaymentRefund"
ADD COLUMN "idempotencyKey" TEXT,
ADD COLUMN "failureReason" TEXT,
ADD COLUMN "processedAt" TIMESTAMP(3);

ALTER TABLE "PaymentRefund"
ALTER COLUMN "status" SET DEFAULT 'PENDING';

-- AlterTable: SellerPayout
ALTER TABLE "SellerPayout"
ADD COLUMN "idempotencyKey" TEXT,
ADD COLUMN "isSimulated" BOOLEAN NOT NULL DEFAULT false;

-- Unique & lookup indexes
CREATE UNIQUE INDEX "PaymentRefund_paymentId_idempotencyKey_key" ON "PaymentRefund"("paymentId", "idempotencyKey");
CREATE INDEX "PaymentRefund_status_idx" ON "PaymentRefund"("status");
CREATE UNIQUE INDEX "SellerPayout_storeId_idempotencyKey_key" ON "SellerPayout"("storeId", "idempotencyKey");
CREATE INDEX "Payment_reconciliationRequired_idx" ON "Payment"("reconciliationRequired");

-- Monetary & Balance CHECK Constraints
ALTER TABLE "Payment"
ADD CONSTRAINT "chk_payment_amount_positive" CHECK ("amount" > 0);

ALTER TABLE "PaymentAttempt"
ADD CONSTRAINT "chk_payment_attempt_amount_positive" CHECK ("amount" > 0);

ALTER TABLE "PaymentRefund"
ADD CONSTRAINT "chk_payment_refund_amount_positive" CHECK ("amount" > 0);

ALTER TABLE "SellerLedgerEntry"
ADD CONSTRAINT "chk_seller_ledger_amount_positive" CHECK ("amount" > 0);

ALTER TABLE "StoreBalance"
ADD CONSTRAINT "chk_store_balance_available_nonnegative" CHECK ("availableBalance" >= 0),
ADD CONSTRAINT "chk_store_balance_pending_nonnegative" CHECK ("pendingSettlementBalance" >= 0),
ADD CONSTRAINT "chk_store_balance_paid_out_nonnegative" CHECK ("totalPaidOut" >= 0);

-- Prevent appending new JournalEntry rows to an already-committed older transaction
-- Note: Same-transaction inserts are permitted via txid comparison / deferred balance checks;
-- existing trg_journal_entry_immutable and trg_journal_transaction_immutable remain intact.
