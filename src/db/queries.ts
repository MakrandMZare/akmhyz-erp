import { asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  departmentBudgets,
  inventoryItems,
  invoices,
  packingSlipDispatches,
  payoutTransactions,
  pricingPlans,
  servicesCatalog,
  users,
} from './schema.ts';

export async function getDashboardSnapshot() {
  try {
    const [
      plans,
      allUsers,
      inventory,
      services,
      invoiceList,
      payouts,
      audits,
      budgets,
      packingSlips,
    ] = await Promise.all([
      db.select().from(pricingPlans).orderBy(asc(pricingPlans.monthlyPriceInr)),
      db
        .select()
        .from(users)
        .orderBy(asc(users.tierLevel), desc(users.monthlyAchievedInr)),
      db.select().from(inventoryItems).orderBy(asc(inventoryItems.stockQty)),
      db.select().from(servicesCatalog).orderBy(asc(servicesCatalog.id)),
      db.select().from(invoices).orderBy(desc(invoices.id)),
      db.select().from(payoutTransactions).orderBy(desc(payoutTransactions.id)),
      db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(100),
      db.select().from(departmentBudgets).orderBy(asc(departmentBudgets.department)),
      db
        .select()
        .from(packingSlipDispatches)
        .orderBy(desc(packingSlipDispatches.createdAt), desc(packingSlipDispatches.id))
        .limit(100),
    ]);

    return {
      pricingPlans: plans,
      users: allUsers,
      inventoryItems: inventory,
      servicesCatalog: services,
      invoices: invoiceList,
      payoutTransactions: payouts,
      auditLogs: audits,
      departmentBudgets: budgets,
      packingSlipDispatches: packingSlips,
    };
  } catch (error) {
    console.error('Database snapshot query failed:', error);
    throw new Error('Failed to load ERP dashboard data from PostgreSQL.', {
      cause: error,
    });
  }
}

export async function recordAuditLog(payload: {
  actorEmail: string;
  actorUid?: string | null;
  actionType: string;
  entityType: string;
  entityRef: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const inserted = await db
      .insert(auditLogs)
      .values({
        actorEmail: payload.actorEmail,
        actorUid: payload.actorUid ?? null,
        actionType: payload.actionType,
        entityType: payload.entityType,
        entityRef: payload.entityRef,
        summary: payload.summary,
        metadataJson: payload.metadata ? JSON.stringify(payload.metadata) : null,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database recordAuditLog failed:', error);
    throw new Error('Failed to record audit log entry.', { cause: error });
  }
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  fullName?: string,
) {
  try {
    const cleanName = fullName?.trim() || email.split('@')[0] || 'JanBazar User';
    const refSuffix = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USER01';
    const referralCode = `JB-${refSuffix}`;

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existing.length > 0) {
      const updated = await db
        .update(users)
        .set({
          email,
          fullName: existing[0].fullName || cleanName,
        })
        .where(eq(users.uid, uid))
        .returning();
      return updated[0];
    }

    const defaultPlan = await db
      .select()
      .from(pricingPlans)
      .orderBy(asc(pricingPlans.monthlyPriceInr))
      .limit(1);

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email,
        fullName: cleanName,
        role: 'Business Associates',
        tierLevel: 6,
        pricingPlanId: defaultPlan[0]?.id ?? null,
        region: 'Maharashtra · West Zone',
        walletBalanceInr: 25000,
        referralCode,
        referredBy: 'JB-HQ-001',
        monthlyTargetInr: 500000,
        monthlyAchievedInr: 120000,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database getOrCreateUser failed:', error);
    throw new Error('Failed to synchronize user profile in PostgreSQL.', {
      cause: error,
    });
  }
}

export async function updateUserRoleAndPlan(
  userId: number,
  role: string,
  tierLevel: number,
  pricingPlanId: number | null,
  region: string,
) {
  try {
    const updated = await db
      .update(users)
      .set({
        role,
        tierLevel,
        pricingPlanId,
        region,
      })
      .where(eq(users.id, userId))
      .returning();

    if (!updated.length) {
      throw new Error('User record not found.');
    }
    return updated[0];
  } catch (error) {
    console.error('Database updateUserRoleAndPlan failed:', error);
    throw new Error('Failed to update role and tier assignment.', { cause: error });
  }
}

export async function adjustInventoryStock(itemId: number, delta: number) {
  try {
    const existing = await db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.id, itemId))
      .limit(1);

    if (!existing.length) {
      throw new Error('Inventory item not found.');
    }

    const nextQty = Math.max(0, existing[0].stockQty + delta);
    const updated = await db
      .update(inventoryItems)
      .set({
        stockQty: nextQty,
        updatedAt: new Date(),
      })
      .where(eq(inventoryItems.id, itemId))
      .returning();

    return updated[0];
  } catch (error) {
    console.error('Database adjustInventoryStock failed:', error);
    throw new Error('Failed to adjust inventory quantity.', { cause: error });
  }
}

export async function createInventoryItem(payload: {
  sku: string;
  name: string;
  category: string;
  warehouse: string;
  fulfillmentChannel: string;
  stockQty: number;
  reorderThreshold: number;
  unitPriceInr: number;
  tierPriceInr: number;
}) {
  try {
    const inserted = await db
      .insert(inventoryItems)
      .values({
        ...payload,
        updatedAt: new Date(),
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database createInventoryItem failed:', error);
    throw new Error('Failed to create inventory SKU. Ensure SKU is unique.', {
      cause: error,
    });
  }
}

export async function createAutomatedInvoice(payload: {
  userId: number | null;
  customerName: string;
  dealerTier: string;
  serviceType: string;
  fulfillmentChannel: string;
  subtotalInr: number;
  commissionPct: number;
  status: string;
}) {
  try {
    const taxAmountInr = Math.round(payload.subtotalInr * 0.18);
    const commissionInr = Math.round(
      (payload.subtotalInr * payload.commissionPct) / 100,
    );
    const totalAmountInr = payload.subtotalInr + taxAmountInr;
    const invoiceNumber = `INV-2026-${Math.floor(1100 + Math.random() * 8800)}`;

    const inserted = await db
      .insert(invoices)
      .values({
        invoiceNumber,
        userId: payload.userId,
        customerName: payload.customerName,
        dealerTier: payload.dealerTier,
        serviceType: payload.serviceType,
        fulfillmentChannel: payload.fulfillmentChannel,
        subtotalInr: payload.subtotalInr,
        taxAmountInr,
        commissionInr,
        totalAmountInr,
        status: payload.status,
      })
      .returning();

    if (commissionInr > 0) {
      const refCode = `PAY-2026-${Math.floor(1000 + Math.random() * 8999)}`;
      await db.insert(payoutTransactions).values({
        userId: payload.userId,
        recipientName: payload.customerName,
        roleTier: payload.dealerTier,
        region: 'Automated Billing Split',
        txType: 'Commission Payout',
        amountInr: commissionInr,
        status: payload.status === 'Paid' ? 'Settled' : 'Queued',
        referenceCode: refCode,
      });
    }

    return inserted[0];
  } catch (error) {
    console.error('Database createAutomatedInvoice failed:', error);
    throw new Error('Failed to generate automated invoice.', { cause: error });
  }
}

export async function updateInvoiceStatus(invoiceId: number, status: string) {
  try {
    const updated = await db
      .update(invoices)
      .set({ status })
      .where(eq(invoices.id, invoiceId))
      .returning();
    if (!updated.length) {
      throw new Error('Invoice not found.');
    }
    return updated[0];
  } catch (error) {
    console.error('Database updateInvoiceStatus failed:', error);
    throw new Error('Failed to update invoice status.', { cause: error });
  }
}

export async function toggleServiceStatus(serviceId: number, isEnabled: boolean) {
  try {
    const updated = await db
      .update(servicesCatalog)
      .set({ isEnabled })
      .where(eq(servicesCatalog.id, serviceId))
      .returning();
    if (!updated.length) {
      throw new Error('Service record not found.');
    }
    return updated[0];
  } catch (error) {
    console.error('Database toggleServiceStatus failed:', error);
    throw new Error('Failed to update service status.', { cause: error });
  }
}

export async function updatePricingPlanPermissions(
  planId: number,
  permissionsJson: string,
  commissionRatePct: number,
) {
  try {
    const updated = await db
      .update(pricingPlans)
      .set({
        permissionsJson,
        commissionRatePct,
      })
      .where(eq(pricingPlans.id, planId))
      .returning();
    if (!updated.length) {
      throw new Error('Pricing plan not found.');
    }
    return updated[0];
  } catch (error) {
    console.error('Database updatePricingPlanPermissions failed:', error);
    throw new Error('Failed to update pricing plan permissions.', {
      cause: error,
    });
  }
}

export async function recordWalletOrPayoutTransaction(payload: {
  userId: number | null;
  recipientName: string;
  roleTier: string;
  region: string;
  txType: string;
  amountInr: number;
  status: string;
}) {
  try {
    const referenceCode = `PAY-2026-${Math.floor(1000 + Math.random() * 8999)}`;
    const inserted = await db
      .insert(payoutTransactions)
      .values({
        ...payload,
        referenceCode,
      })
      .returning();

    if (payload.userId && payload.txType === 'Digital Wallet Top-Up') {
      const targetUser = await db
        .select()
        .from(users)
        .where(eq(users.id, payload.userId))
        .limit(1);
      if (targetUser.length) {
        await db
          .update(users)
          .set({
            walletBalanceInr: targetUser[0].walletBalanceInr + payload.amountInr,
          })
          .where(eq(users.id, payload.userId));
      }
    }

    return inserted[0];
  } catch (error) {
    console.error('Database recordWalletOrPayoutTransaction failed:', error);
    throw new Error('Failed to record wallet payout transaction.', {
      cause: error,
    });
  }
}

export async function upsertDepartmentBudget(payload: {
  slug: string;
  department: string;
  thresholdInr: number;
  updatedBy: string;
}) {
  try {
    const now = new Date();
    const result = await db
      .insert(departmentBudgets)
      .values({
        slug: payload.slug,
        department: payload.department,
        thresholdInr: payload.thresholdInr,
        updatedBy: payload.updatedBy,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: departmentBudgets.slug,
        set: {
          department: payload.department,
          thresholdInr: payload.thresholdInr,
          updatedBy: payload.updatedBy,
          updatedAt: now,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database upsertDepartmentBudget failed:', error);
    throw new Error('Failed to save department budget threshold in PostgreSQL.', {
      cause: error,
    });
  }
}

export async function resetDepartmentBudgets(
  items: Array<{ slug: string; department: string; thresholdInr: number }>,
  updatedBy: string,
) {
  try {
    const now = new Date();
    const saved = [];
    for (const item of items) {
      const rows = await db
        .insert(departmentBudgets)
        .values({
          slug: item.slug,
          department: item.department,
          thresholdInr: item.thresholdInr,
          updatedBy,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: departmentBudgets.slug,
          set: {
            department: item.department,
            thresholdInr: item.thresholdInr,
            updatedBy,
            updatedAt: now,
          },
        })
        .returning();
      if (rows[0]) saved.push(rows[0]);
    }
    return saved;
  } catch (error) {
    console.error('Database resetDepartmentBudgets failed:', error);
    throw new Error('Failed to reset department budget thresholds in PostgreSQL.', {
      cause: error,
    });
  }
}

export async function recordPackingSlipDispatches(
  entries: Array<{
    invoiceId: number;
    invoiceNumber: string;
    customerName: string;
    paperFormat: '4x6' | '80mm';
    blindSlip: boolean;
    totalUnits: number;
    printedByEmail: string;
  }>,
) {
  try {
    if (entries.length === 0) return [];
    const stamp = Date.now().toString(36).toUpperCase();
    const values = entries.map((entry, idx) => ({
      slipCode: `SLIP-${entry.invoiceNumber}-${stamp}-${idx + 1}`,
      invoiceId: entry.invoiceId,
      invoiceNumber: entry.invoiceNumber,
      customerName: entry.customerName,
      paperFormat: entry.paperFormat,
      blindSlip: entry.blindSlip,
      totalUnits: Math.max(1, entry.totalUnits),
      printedByEmail: entry.printedByEmail,
    }));

    const inserted = await db
      .insert(packingSlipDispatches)
      .values(values)
      .returning();

    return inserted;
  } catch (error) {
    console.error('Database recordPackingSlipDispatches failed:', error);
    throw new Error('Failed to log packing slip dispatch in PostgreSQL.', {
      cause: error,
    });
  }
}
