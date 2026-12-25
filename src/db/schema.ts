import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const pricingPlans = pgTable('pricing_plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  targetAudience: text('target_audience').notNull(),
  monthlyPriceInr: integer('monthly_price_inr').notNull(),
  commissionRatePct: integer('commission_rate_pct').notNull(),
  maxBranches: integer('max_branches').notNull(),
  maxUsers: integer('max_users').notNull(),
  permissionsJson: text('permissions_json').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  role: text('role').notNull().default('Premium Users'),
  tierLevel: integer('tier_level').notNull().default(6),
  pricingPlanId: integer('pricing_plan_id').references(() => pricingPlans.id),
  region: text('region').notNull().default('Maharashtra · West Zone'),
  walletBalanceInr: integer('wallet_balance_inr').notNull().default(0),
  referralCode: text('referral_code').notNull().unique(),
  referredBy: text('referred_by'),
  monthlyTargetInr: integer('monthly_target_inr').notNull().default(250000),
  monthlyAchievedInr: integer('monthly_achieved_inr').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inventoryItems = pgTable('inventory_items', {
  id: serial('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  warehouse: text('warehouse').notNull(),
  fulfillmentChannel: text('fulfillment_channel').notNull(),
  stockQty: integer('stock_qty').notNull().default(0),
  reorderThreshold: integer('reorder_threshold').notNull().default(25),
  unitPriceInr: integer('unit_price_inr').notNull(),
  tierPriceInr: integer('tier_price_inr').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const servicesCatalog = pgTable('services_catalog', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  categoryGroup: text('category_group').notNull(),
  billingModel: text('billing_model').notNull(),
  commissionPct: integer('commission_pct').notNull(),
  monthlyVolumeInr: integer('monthly_volume_inr').notNull().default(0),
  activeSubscribers: integer('active_subscribers').notNull().default(0),
  imagePath: text('image_path').notNull(),
  description: text('description').notNull(),
  isEnabled: boolean('is_enabled').default(true).notNull(),
});

export const invoices = pgTable('invoices', {
  id: serial('id').primaryKey(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  userId: integer('user_id').references(() => users.id),
  customerName: text('customer_name').notNull(),
  dealerTier: text('dealer_tier').notNull(),
  serviceType: text('service_type').notNull(),
  fulfillmentChannel: text('fulfillment_channel').notNull(),
  subtotalInr: integer('subtotal_inr').notNull(),
  taxAmountInr: integer('tax_amount_inr').notNull(),
  commissionInr: integer('commission_inr').notNull(),
  totalAmountInr: integer('total_amount_inr').notNull(),
  status: text('status').notNull().default('Paid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const payoutTransactions = pgTable('payout_transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  recipientName: text('recipient_name').notNull(),
  roleTier: text('role_tier').notNull(),
  region: text('region').notNull(),
  txType: text('tx_type').notNull(),
  amountInr: integer('amount_inr').notNull(),
  status: text('status').notNull().default('Settled'),
  referenceCode: text('reference_code').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorEmail: text('actor_email').notNull(),
  actorUid: text('actor_uid'),
  actionType: text('action_type').notNull(),
  entityType: text('entity_type').notNull(),
  entityRef: text('entity_ref').notNull(),
  summary: text('summary').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const departmentBudgets = pgTable('department_budgets', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  department: text('department').notNull(),
  thresholdInr: integer('threshold_inr').notNull(),
  updatedBy: text('updated_by').notNull().default('system@janbazar.in'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const packingSlipDispatches = pgTable('packing_slip_dispatches', {
  id: serial('id').primaryKey(),
  slipCode: text('slip_code').notNull().unique(),
  invoiceId: integer('invoice_id')
    .references(() => invoices.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceNumber: text('invoice_number').notNull(),
  customerName: text('customer_name').notNull(),
  paperFormat: text('paper_format').notNull().default('4x6'),
  blindSlip: boolean('blind_slip').default(true).notNull(),
  totalUnits: integer('total_units').notNull().default(1),
  printedByEmail: text('printed_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pricingPlansRelations = relations(pricingPlans, ({ many }) => ({
  users: many(users),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  pricingPlan: one(pricingPlans, {
    fields: [users.pricingPlanId],
    references: [pricingPlans.id],
  }),
  invoices: many(invoices),
  payouts: many(payoutTransactions),
}));

export const invoicesRelations = relations(invoices, ({ one, many }) => ({
  owner: one(users, {
    fields: [invoices.userId],
    references: [users.id],
  }),
  packingSlips: many(packingSlipDispatches),
}));

export const packingSlipDispatchesRelations = relations(
  packingSlipDispatches,
  ({ one }) => ({
    invoice: one(invoices, {
      fields: [packingSlipDispatches.invoiceId],
      references: [invoices.id],
    }),
  }),
);

export const payoutTransactionsRelations = relations(payoutTransactions, ({ one }) => ({
  recipient: one(users, {
    fields: [payoutTransactions.userId],
    references: [users.id],
  }),
}));
