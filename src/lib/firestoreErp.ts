import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import { ensureUserWorkspace } from './firestoreWorkspace.ts';
import {
  DEFAULT_DEPARTMENT_THRESHOLDS,
  clampBudgetThreshold,
  toDepartmentSlug,
} from './budgetAlerts.ts';
import type {
  AuditLogRecord,
  DashboardSnapshot,
  DepartmentBudgetRecord,
  InventoryItem,
  InvoiceRecord,
  PackingSlipDispatchRecord,
  PayoutTransaction,
  PricingPlan,
  ServiceItem,
  UserRecord,
} from '../types/erp.ts';

const PERMISSION_KEYS = [
  'inventory_read',
  'inventory_write',
  'invoice_create',
  'payout_approve',
  'rbac_manage',
  'pdf_export',
  'ai_tools',
] as const;

type PermissionKey = (typeof PERMISSION_KEYS)[number];
type PermissionsMap = Partial<Record<PermissionKey, boolean>>;

// Structural tier plans (zero fabricated transaction/financial records)
export const BASELINE_PRICING_PLANS: readonly PricingPlan[] = [
  {
    id: 1,
    slug: 'associate-starter',
    name: 'Associate Starter',
    targetAudience: 'Business Associates & Premium Users',
    monthlyPriceInr: 999,
    commissionRatePct: 3,
    maxBranches: 1,
    maxUsers: 3,
    permissionsJson: JSON.stringify({
      inventory_read: true,
      inventory_write: false,
      invoice_create: true,
      payout_approve: false,
      rbac_manage: false,
      pdf_export: true,
      ai_tools: true,
    }),
    isActive: true,
  },
  {
    id: 2,
    slug: 'city-taluka-growth',
    name: 'City & Taluka Growth',
    targetAudience: 'Village, City & Taluka Dealers',
    monthlyPriceInr: 2999,
    commissionRatePct: 5,
    maxBranches: 5,
    maxUsers: 15,
    permissionsJson: JSON.stringify({
      inventory_read: true,
      inventory_write: true,
      invoice_create: true,
      payout_approve: false,
      rbac_manage: false,
      pdf_export: true,
      ai_tools: true,
    }),
    isActive: true,
  },
  {
    id: 3,
    slug: 'district-hub',
    name: 'District Hub Pro',
    targetAudience: 'District Dealers & Managers',
    monthlyPriceInr: 6999,
    commissionRatePct: 6,
    maxBranches: 20,
    maxUsers: 60,
    permissionsJson: JSON.stringify({
      inventory_read: true,
      inventory_write: true,
      invoice_create: true,
      payout_approve: true,
      rbac_manage: false,
      pdf_export: true,
      ai_tools: true,
    }),
    isActive: true,
  },
  {
    id: 4,
    slug: 'state-enterprise',
    name: 'State Enterprise Command',
    targetAudience: 'State Dealers, Admins & HQ',
    monthlyPriceInr: 14999,
    commissionRatePct: 8,
    maxBranches: 100,
    maxUsers: 500,
    permissionsJson: JSON.stringify({
      inventory_read: true,
      inventory_write: true,
      invoice_create: true,
      payout_approve: true,
      rbac_manage: true,
      pdf_export: true,
      ai_tools: true,
    }),
    isActive: true,
  },
];

// Structural service catalog matching DEFAULT_DEPARTMENT_THRESHOLDS categories
export const BASELINE_SERVICES_CATALOG: readonly ServiceItem[] = [
  {
    id: 1,
    slug: 'offline-pos-commerce',
    name: 'Offline Shopping',
    categoryGroup: 'Commerce & POS',
    billingModel: 'Per Invoice + Monthly',
    commissionPct: 4,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_offline_shopping_1795317756364.jpg',
    description: 'Branch POS billing, counter inventory sync, and barcode receipts.',
    isEnabled: true,
  },
  {
    id: 2,
    slug: 'online-storefront',
    name: 'Online Shopping',
    categoryGroup: 'Commerce & E-Tail',
    billingModel: 'Order Commission',
    commissionPct: 5,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_online_shopping_1795317756754.jpg',
    description: 'Direct B2B/B2C storefront with multi-tier dealer pricing.',
    isEnabled: true,
  },
  {
    id: 3,
    slug: 'on-demand-field-ops',
    name: 'On-Demand Field Dispatch',
    categoryGroup: 'On-Demand Field Ops',
    billingModel: 'Per Job',
    commissionPct: 6,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_field_services_1795317756758.jpg',
    description: 'Field sales, delivery verification, and service ticket routing.',
    isEnabled: true,
  },
  {
    id: 4,
    slug: 'utility-telecom',
    name: 'Utility & Telecom Recharge',
    categoryGroup: 'Utility & Telecom',
    billingModel: 'Per Transaction',
    commissionPct: 3,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_mobile_recharge_1795317756684.jpg',
    description: 'BBPS bill payments, mobile recharges, and digital wallet settlements.',
    isEnabled: true,
  },
  {
    id: 5,
    slug: 'travel-events',
    name: 'Travel & Events Booking',
    categoryGroup: 'Travel & Events',
    billingModel: 'Booking Margin',
    commissionPct: 5,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_ticket_booking_1795317757724.jpg',
    description: 'Regional ticketing, partner conferences, and distributor travel.',
    isEnabled: true,
  },
  {
    id: 6,
    slug: 'fleet-mobility',
    name: 'Fleet & Mobility Logistics',
    categoryGroup: 'Fleet & Mobility',
    billingModel: 'Per Shipment',
    commissionPct: 6,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_cab_mobility_1795317756730.jpg',
    description: 'Warehouse dispatch, thermal packing slips, and courier tracking.',
    isEnabled: true,
  },
  {
    id: 7,
    slug: 'assets-leasing',
    name: 'Assets & Equipment Leasing',
    categoryGroup: 'Assets & Leasing',
    billingModel: 'Monthly Lease',
    commissionPct: 4,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_equipment_rental_1795317756890.jpg',
    description: 'POS hardware, racks, and fleet equipment lease lifecycle.',
    isEnabled: true,
  },
  {
    id: 8,
    slug: 'talent-staffing',
    name: 'Talent & Staffing Ops',
    categoryGroup: 'Talent & Staffing',
    billingModel: 'Per Placement',
    commissionPct: 5,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_jobs_portal_1795317757131.jpg',
    description: 'Regional hub staffing and associate onboarding coordination.',
    isEnabled: true,
  },
  {
    id: 9,
    slug: 'wealth-markets',
    name: 'Wealth & Partner Credits',
    categoryGroup: 'Wealth & Markets',
    billingModel: 'Fee Share',
    commissionPct: 4,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_stocks_trading_1795317756882.jpg',
    description: 'Working capital ledger, payouts, and partner credit settlements.',
    isEnabled: true,
  },
  {
    id: 10,
    slug: 'productivity-suite',
    name: 'ERP Productivity & AI Suite',
    categoryGroup: 'Productivity Suite',
    billingModel: 'Workspace Subscription',
    commissionPct: 2,
    monthlyVolumeInr: 0,
    activeSubscribers: 0,
    imagePath: '/src/assets/images/service_ai_tools_1795317757078.jpg',
    description: 'Global search, workspace notes, Gmail dispatch, and Gemini tools.',
    isEnabled: true,
  },
];

function nextNumericId(): number {
  return Math.max(1, Date.now() * 100 + Math.floor(Math.random() * 99));
}

function toIsoString(ts: Timestamp | string | null | undefined): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts === 'string') return ts;
  if (typeof ts.toDate === 'function') return ts.toDate().toISOString();
  return new Date().toISOString();
}

function clampStr(value: string, maxLen: number, fallback: string): string {
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function sanitizeDocId(prefix: string, raw: string | number): string {
  const safe = String(raw)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 90);
  return `${prefix}_${safe || 'item'}`.slice(0, 128);
}

function sanitizePermissionsMap(rawJson: string): PermissionsMap {
  const out: PermissionsMap = {};
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      for (const key of PERMISSION_KEYS) {
        if (typeof parsed[key] === 'boolean') {
          out[key] = parsed[key];
        }
      }
    }
  } catch {
    // Keep empty valid map on malformed input
  }
  return out;
}

function buildDefaultBudgetRecords(uid?: string): DepartmentBudgetRecord[] {
  const now = new Date().toISOString();
  return Object.entries(DEFAULT_DEPARTMENT_THRESHOLDS).map(([department, thresholdInr], idx) => ({
    id: idx + 1,
    slug: toDepartmentSlug(department),
    department,
    thresholdInr,
    updatedBy: uid || 'workspace',
    updatedAt: now,
  }));
}

export function buildBaselineSnapshot(): DashboardSnapshot {
  return {
    pricingPlans: BASELINE_PRICING_PLANS.map((p) => ({ ...p })),
    users: [],
    inventoryItems: [],
    servicesCatalog: BASELINE_SERVICES_CATALOG.map((s) => ({ ...s })),
    invoices: [],
    payoutTransactions: [],
    auditLogs: [],
    departmentBudgets: buildDefaultBudgetRecords(),
    packingSlipDispatches: [],
  };
}

export async function ensureErpUserProfile(
  uid: string,
  email: string,
  displayName?: string,
): Promise<UserRecord> {
  const safeName = clampStr(displayName || email.split('@')[0] || 'JanBazar User', 120, 'JanBazar User');
  const safeEmail = clampStr(email || 'partner@janbazar.in', 160, 'partner@janbazar.in');
  await ensureUserWorkspace(uid, safeName);

  const profileRef = doc(db, 'users', uid, 'erpProfiles', 'primary');
  const path = `users/${uid}/erpProfiles/primary`;
  try {
    const snap = await getDoc(profileRef);
    if (snap.exists()) {
      const data = snap.data();
      if (data.email !== safeEmail || data.fullName !== safeName) {
        await updateDoc(profileRef, {
          email: safeEmail,
          fullName: data.fullName || safeName,
          updatedAt: serverTimestamp(),
        });
      }
      return {
        id: Number(data.recordId) || 1,
        uid,
        email: String(data.email || safeEmail),
        fullName: String(data.fullName || safeName),
        role: String(data.role || 'Business Associates'),
        tierLevel: Number(data.tierLevel) || 6,
        pricingPlanId: Number(data.pricingPlanId) || 1,
        region: String(data.region || 'Maharashtra · West Zone'),
        walletBalanceInr: Number(data.walletBalanceInr) || 0,
        referralCode: String(data.referralCode || 'JB-USER'),
        referredBy: data.referredBy ? String(data.referredBy) : null,
        monthlyTargetInr: Number(data.monthlyTargetInr) || 500000,
        monthlyAchievedInr: Number(data.monthlyAchievedInr) || 0,
        createdAt: toIsoString(data.createdAt),
      };
    }

    const refSuffix = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USER01';
    const recordId = 1;
    const payload = {
      ownerUid: uid,
      recordId,
      email: safeEmail,
      fullName: safeName,
      role: 'Business Associates',
      tierLevel: 6,
      pricingPlanId: 1,
      region: 'Maharashtra · West Zone',
      walletBalanceInr: 0,
      referralCode: `JB-${refSuffix}`,
      referredBy: 'JB-HQ-001',
      monthlyTargetInr: 500000,
      monthlyAchievedInr: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(profileRef, payload);
    return {
      id: recordId,
      uid,
      email: safeEmail,
      fullName: safeName,
      role: payload.role,
      tierLevel: payload.tierLevel,
      pricingPlanId: payload.pricingPlanId,
      region: payload.region,
      walletBalanceInr: payload.walletBalanceInr,
      referralCode: payload.referralCode,
      referredBy: payload.referredBy,
      monthlyTargetInr: payload.monthlyTargetInr,
      monthlyAchievedInr: payload.monthlyAchievedInr,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadFirestoreDashboardSnapshot(
  uid: string,
  email: string,
  displayName?: string,
): Promise<DashboardSnapshot> {
  await ensureErpUserProfile(uid, email, displayName);

  const ownedQuery = (subcol: string, maxRows = 50) =>
    query(collection(db, 'users', uid, subcol), where('ownerUid', '==', uid), limit(maxRows));

  try {
    const [
      profileSnap,
      invSnap,
      invoiceSnap,
      txSnap,
      auditSnap,
      slipSnap,
      budgetSnap,
      configSnap,
    ] = await Promise.all([
      getDocs(ownedQuery('erpProfiles', 25)),
      getDocs(ownedQuery('inventoryItems', 100)),
      getDocs(ownedQuery('invoices', 100)),
      getDocs(ownedQuery('payoutTransactions', 100)),
      getDocs(ownedQuery('auditLogs', 100)),
      getDocs(ownedQuery('packingSlipDispatches', 100)),
      getDocs(ownedQuery('departmentBudgets', 50)),
      getDocs(ownedQuery('erpConfigs', 50)),
    ]);

    const users: UserRecord[] = profileSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: Number(data.recordId) || 1,
          uid: String(data.ownerUid || uid),
          email: String(data.email || email),
          fullName: String(data.fullName || displayName || email),
          role: String(data.role || 'Business Associates'),
          tierLevel: Number(data.tierLevel) || 6,
          pricingPlanId: Number(data.pricingPlanId) || null,
          region: String(data.region || 'Maharashtra · West Zone'),
          walletBalanceInr: Number(data.walletBalanceInr) || 0,
          referralCode: String(data.referralCode || 'JB-USER'),
          referredBy: data.referredBy ? String(data.referredBy) : null,
          monthlyTargetInr: Number(data.monthlyTargetInr) || 500000,
          monthlyAchievedInr: Number(data.monthlyAchievedInr) || 0,
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => a.tierLevel - b.tierLevel || b.monthlyAchievedInr - a.monthlyAchievedInr);

    const inventoryItems: InventoryItem[] = invSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: Number(data.recordId) || 1,
          sku: String(data.sku || ''),
          name: String(data.name || ''),
          category: String(data.category || ''),
          warehouse: String(data.warehouse || ''),
          fulfillmentChannel: String(data.fulfillmentChannel || ''),
          stockQty: Number(data.stockQty) || 0,
          reorderThreshold: Number(data.reorderThreshold) || 1,
          unitPriceInr: Number(data.unitPriceInr) || 1,
          tierPriceInr: Number(data.tierPriceInr) || 1,
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => a.stockQty - b.stockQty);

    const invoices: InvoiceRecord[] = invoiceSnap.docs
      .map((d) => {
        const data = d.data();
        const status = data.status === 'Pending' || data.status === 'Overdue' ? data.status : 'Paid';
        return {
          id: Number(data.recordId) || 1,
          invoiceNumber: String(data.invoiceNumber || ''),
          userId: Number(data.userId) > 0 ? Number(data.userId) : null,
          customerName: String(data.customerName || ''),
          dealerTier: String(data.dealerTier || ''),
          serviceType: String(data.serviceType || ''),
          fulfillmentChannel: String(data.fulfillmentChannel || ''),
          subtotalInr: Number(data.subtotalInr) || 0,
          taxAmountInr: Number(data.taxAmountInr) || 0,
          commissionInr: Number(data.commissionInr) || 0,
          totalAmountInr: Number(data.totalAmountInr) || 0,
          status,
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => b.id - a.id);

    const payoutTransactions: PayoutTransaction[] = txSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: Number(data.recordId) || 1,
          userId: Number(data.userId) > 0 ? Number(data.userId) : null,
          recipientName: String(data.recipientName || ''),
          roleTier: String(data.roleTier || ''),
          region: String(data.region || ''),
          txType: String(data.txType || ''),
          amountInr: Number(data.amountInr) || 0,
          status: String(data.status || 'Settled'),
          referenceCode: String(data.referenceCode || ''),
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => b.id - a.id);

    const auditLogs: AuditLogRecord[] = auditSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: Number(data.recordId) || 1,
          actorEmail: String(data.actorEmail || email),
          actorUid: String(data.actorUid || uid),
          actionType: String(data.actionType || ''),
          entityType: String(data.entityType || ''),
          entityRef: String(data.entityRef || ''),
          summary: String(data.summary || ''),
          metadataJson: null,
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => b.id - a.id);

    const packingSlipDispatches: PackingSlipDispatchRecord[] = slipSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: Number(data.recordId) || 1,
          slipCode: String(data.slipCode || ''),
          invoiceId: Number(data.invoiceId) || 1,
          invoiceNumber: String(data.invoiceNumber || ''),
          customerName: String(data.customerName || ''),
          paperFormat: data.paperFormat === '80mm' ? '80mm' : '4x6',
          blindSlip: Boolean(data.blindSlip),
          totalUnits: Number(data.totalUnits) || 1,
          printedByEmail: String(data.printedByEmail || email),
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => b.id - a.id);

    const serviceOverrides = new Map<number, boolean>();
    const planOverrides = new Map<number, { commissionRatePct?: number; permissions?: PermissionsMap }>();
    for (const d of configSnap.docs) {
      const data = d.data();
      const targetId = Number(data.targetId);
      if (data.configType === 'service' && typeof data.isEnabled === 'boolean') {
        serviceOverrides.set(targetId, data.isEnabled);
      } else if (data.configType === 'plan') {
        planOverrides.set(targetId, {
          commissionRatePct:
            typeof data.commissionRatePct === 'number' ? data.commissionRatePct : undefined,
          permissions:
            data.permissions && typeof data.permissions === 'object'
              ? (data.permissions as PermissionsMap)
              : undefined,
        });
      }
    }

    const servicesCatalog: ServiceItem[] = BASELINE_SERVICES_CATALOG.map((service) => {
      const matchingInvoices = invoices.filter((inv) => inv.serviceType === service.name);
      const volume = matchingInvoices.reduce((sum, inv) => sum + inv.subtotalInr, 0);
      return {
        ...service,
        monthlyVolumeInr: volume,
        activeSubscribers: matchingInvoices.length,
        isEnabled: serviceOverrides.has(service.id)
          ? Boolean(serviceOverrides.get(service.id))
          : service.isEnabled,
      };
    });

    const pricingPlans: PricingPlan[] = BASELINE_PRICING_PLANS.map((plan) => {
      const override = planOverrides.get(plan.id);
      if (!override) return { ...plan };
      return {
        ...plan,
        commissionRatePct: override.commissionRatePct ?? plan.commissionRatePct,
        permissionsJson: override.permissions
          ? JSON.stringify(override.permissions)
          : plan.permissionsJson,
      };
    });

    const budgetMap = new Map<string, number>();
    for (const d of budgetSnap.docs) {
      const data = d.data();
      if (data.department && typeof data.thresholdInr === 'number') {
        budgetMap.set(String(data.department), clampBudgetThreshold(data.thresholdInr));
      }
    }
    const departmentBudgets: DepartmentBudgetRecord[] = buildDefaultBudgetRecords(email).map((b) => ({
      ...b,
      thresholdInr: budgetMap.get(b.department) ?? b.thresholdInr,
    }));

    return {
      pricingPlans,
      users,
      inventoryItems,
      servicesCatalog,
      invoices,
      payoutTransactions,
      auditLogs,
      departmentBudgets,
      packingSlipDispatches,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}`);
  }
}

export async function appendErpAuditLog(
  uid: string,
  actorEmail: string,
  payload: {
    actionType: string;
    entityType: string;
    entityRef: string;
    summary: string;
  },
): Promise<void> {
  const recordId = nextNumericId();
  const docId = sanitizeDocId('log', recordId);
  const path = `users/${uid}/auditLogs/${docId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'auditLogs', docId), {
      ownerUid: uid,
      recordId,
      actorEmail: clampStr(actorEmail, 160, 'partner@janbazar.in'),
      actorUid: uid,
      actionType: clampStr(payload.actionType, 80, 'ERP Action'),
      entityType: clampStr(payload.entityType, 80, 'Workspace'),
      entityRef: clampStr(payload.entityRef, 160, 'Record'),
      summary: clampStr(payload.summary, 500, 'Action recorded in JanBazar ERP.'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createFirestoreSku(
  uid: string,
  actorEmail: string,
  payload: {
    sku: string;
    name: string;
    category: string;
    warehouse: string;
    fulfillmentChannel: string;
    stockQty: number;
    reorderThreshold: number;
    unitPriceInr: number;
    tierPriceInr: number;
  },
): Promise<void> {
  await ensureErpUserProfile(uid, actorEmail);
  const recordId = nextNumericId();
  const cleanSku = clampStr(payload.sku.toUpperCase(), 64, `SKU-${recordId}`);
  const docId = sanitizeDocId('sku', cleanSku);
  const path = `users/${uid}/inventoryItems/${docId}`;
  try {
    const existing = await getDoc(doc(db, 'users', uid, 'inventoryItems', docId));
    if (existing.exists()) {
      throw new Error(`SKU ${cleanSku} already exists in your inventory.`);
    }
    await setDoc(doc(db, 'users', uid, 'inventoryItems', docId), {
      ownerUid: uid,
      recordId,
      sku: cleanSku,
      name: clampStr(payload.name, 160, cleanSku),
      category: clampStr(payload.category, 100, 'General'),
      warehouse: clampStr(payload.warehouse, 120, 'Main Hub'),
      fulfillmentChannel: clampStr(payload.fulfillmentChannel, 60, 'Online Shopping'),
      stockQty: Math.max(0, Math.round(payload.stockQty || 0)),
      reorderThreshold: Math.max(1, Math.round(payload.reorderThreshold || 20)),
      unitPriceInr: Math.max(1, Math.round(payload.unitPriceInr || 1000)),
      tierPriceInr: Math.max(1, Math.round(payload.tierPriceInr || 850)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendErpAuditLog(uid, actorEmail, {
    actionType: 'SKU Created',
    entityType: 'Inventory',
    entityRef: cleanSku,
    summary: `Registered ${payload.name.trim()} (${Math.max(0, Math.round(payload.stockQty || 0))} units) at ${payload.warehouse.trim()}.`,
  });
}

export async function adjustFirestoreStock(
  uid: string,
  actorEmail: string,
  recordId: number,
  delta: number,
): Promise<void> {
  const path = `users/${uid}/inventoryItems`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'inventoryItems'),
        where('ownerUid', '==', uid),
        limit(100),
      ),
    );
    const docSnap = snap.docs.find((d) => Number(d.data().recordId) === recordId);
    if (!docSnap) {
      throw new Error('Inventory item not found.');
    }
    const data = docSnap.data();
    const nextQty = Math.max(0, Math.round((Number(data.stockQty) || 0) + delta));
    await updateDoc(docSnap.ref, {
      stockQty: nextQty,
      updatedAt: serverTimestamp(),
    });
    await appendErpAuditLog(uid, actorEmail, {
      actionType: 'Stock Update',
      entityType: 'Inventory',
      entityRef: String(data.sku || recordId),
      summary: `Adjusted ${String(data.name || 'SKU')} by ${delta >= 0 ? `+${delta}` : delta} units (now ${nextQty} units).`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createFirestoreInvoice(
  uid: string,
  actorEmail: string,
  payload: {
    userId: number | null;
    customerName: string;
    dealerTier: string;
    serviceType: string;
    fulfillmentChannel: string;
    subtotalInr: number;
    commissionPct: number;
    status: string;
  },
): Promise<{ invoiceNumber: string }> {
  await ensureErpUserProfile(uid, actorEmail);
  const recordId = nextNumericId();
  const invoiceNumber = `INV-2026-${Math.floor(1100 + Math.random() * 8800)}`;
  const subtotalInr = Math.max(100, Math.round(payload.subtotalInr));
  const commissionPct = Math.max(0, Math.min(40, Number(payload.commissionPct) || 0));
  const taxAmountInr = Math.round(subtotalInr * 0.18);
  const commissionInr = Math.round((subtotalInr * commissionPct) / 100);
  const totalAmountInr = subtotalInr + taxAmountInr;
  const status: 'Paid' | 'Pending' | 'Overdue' =
    payload.status === 'Pending' || payload.status === 'Overdue' ? payload.status : 'Paid';

  const docId = sanitizeDocId('inv', recordId);
  const path = `users/${uid}/invoices/${docId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'invoices', docId), {
      ownerUid: uid,
      recordId,
      invoiceNumber,
      userId: payload.userId && payload.userId > 0 ? payload.userId : 0,
      customerName: clampStr(payload.customerName, 160, 'Customer'),
      dealerTier: clampStr(payload.dealerTier, 60, 'Business Associates'),
      serviceType: clampStr(payload.serviceType, 100, 'Offline Shopping'),
      fulfillmentChannel: clampStr(payload.fulfillmentChannel, 60, 'Online Shopping'),
      subtotalInr,
      taxAmountInr,
      commissionInr,
      totalAmountInr,
      status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  if (commissionInr > 0) {
    await recordFirestoreWalletTx(uid, actorEmail, {
      userId: payload.userId,
      recipientName: payload.customerName,
      roleTier: payload.dealerTier,
      region: 'Automated Billing Split',
      txType: 'Commission Payout',
      amountInr: commissionInr,
      status: status === 'Paid' ? 'Settled' : 'Queued',
      skipAudit: true,
    });
  }

  await appendErpAuditLog(uid, actorEmail, {
    actionType: 'Invoice Generated',
    entityType: 'Billing',
    entityRef: invoiceNumber,
    summary: `Issued ${payload.serviceType} invoice for ${payload.customerName} (INR ${totalAmountInr.toLocaleString('en-IN')}).`,
  });

  return { invoiceNumber };
}

export async function updateFirestoreInvoiceStatus(
  uid: string,
  actorEmail: string,
  recordId: number,
  status: 'Paid' | 'Pending' | 'Overdue',
): Promise<void> {
  const path = `users/${uid}/invoices`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'invoices'),
        where('ownerUid', '==', uid),
        limit(100),
      ),
    );
    const docSnap = snap.docs.find((d) => Number(d.data().recordId) === recordId);
    if (!docSnap) {
      throw new Error('Invoice not found.');
    }
    const data = docSnap.data();
    await updateDoc(docSnap.ref, {
      status,
      updatedAt: serverTimestamp(),
    });
    await appendErpAuditLog(uid, actorEmail, {
      actionType: 'Invoice Status',
      entityType: 'Billing',
      entityRef: String(data.invoiceNumber || recordId),
      summary: `Updated invoice ${String(data.invoiceNumber || recordId)} status to ${status}.`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordFirestorePackingSlips(
  uid: string,
  actorEmail: string,
  payload: {
    paperFormat: '4x6' | '80mm';
    blindSlip: boolean;
    slips: Array<{
      invoiceId: number;
      invoiceNumber: string;
      customerName: string;
      totalUnits: number;
    }>;
  },
): Promise<void> {
  await ensureErpUserProfile(uid, actorEmail);
  const stamp = Date.now().toString(36).toUpperCase();
  const slips = payload.slips.slice(0, 50);
  for (let idx = 0; idx < slips.length; idx += 1) {
    const entry = slips[idx];
    const recordId = nextNumericId() + idx;
    const slipCode = clampStr(`SLIP-${entry.invoiceNumber}-${stamp}-${idx + 1}`, 100, `SLIP-${recordId}`);
    const docId = sanitizeDocId('slip', recordId);
    try {
      await setDoc(doc(db, 'users', uid, 'packingSlipDispatches', docId), {
        ownerUid: uid,
        recordId,
        slipCode,
        invoiceId: Math.max(1, Math.round(entry.invoiceId || 1)),
        invoiceNumber: clampStr(entry.invoiceNumber, 64, 'INV-0000'),
        customerName: clampStr(entry.customerName, 160, 'Customer'),
        paperFormat: payload.paperFormat === '80mm' ? '80mm' : '4x6',
        blindSlip: payload.blindSlip !== false,
        totalUnits: Math.max(1, Math.min(100000, Math.round(entry.totalUnits || 1))),
        printedByEmail: clampStr(actorEmail, 160, 'partner@janbazar.in'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/packingSlipDispatches/${docId}`);
    }
  }

  await appendErpAuditLog(uid, actorEmail, {
    actionType: 'Packing Slip Dispatched',
    entityType: 'Warehouse Dispatch',
    entityRef: slips.length === 1 ? slips[0].invoiceNumber : `${slips.length} Thermal Slips`,
    summary: `Generated ${slips.length} ${payload.paperFormat} thermal packing slip(s) (${payload.blindSlip ? 'blind' : 'declared value'}).`,
  });
}

export async function toggleFirestoreService(
  uid: string,
  actorEmail: string,
  serviceId: number,
  isEnabled: boolean,
): Promise<void> {
  await ensureErpUserProfile(uid, actorEmail);
  const docId = sanitizeDocId('service', serviceId);
  const ref = doc(db, 'users', uid, 'erpConfigs', docId);
  const path = `users/${uid}/erpConfigs/${docId}`;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        isEnabled: Boolean(isEnabled),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        configType: 'service',
        targetId: serviceId,
        isEnabled: Boolean(isEnabled),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  const meta = BASELINE_SERVICES_CATALOG.find((s) => s.id === serviceId);
  await appendErpAuditLog(uid, actorEmail, {
    actionType: 'Service Toggled',
    entityType: 'Service',
    entityRef: meta?.name || `Service #${serviceId}`,
    summary: `${isEnabled ? 'Enabled' : 'Paused'} ${meta?.name || `Service #${serviceId}`} vertical.`,
  });
}

export async function recordFirestoreWalletTx(
  uid: string,
  actorEmail: string,
  payload: {
    userId: number | null;
    recipientName: string;
    roleTier: string;
    region: string;
    txType: string;
    amountInr: number;
    status: string;
    skipAudit?: boolean;
  },
): Promise<void> {
  await ensureErpUserProfile(uid, actorEmail);
  const recordId = nextNumericId();
  const amountInr = Math.max(100, Math.round(payload.amountInr));
  const referenceCode = `PAY-2026-${Math.floor(1000 + Math.random() * 8999)}`;
  const status: 'Settled' | 'Queued' | 'Pending' =
    payload.status === 'Queued' || payload.status === 'Pending' ? payload.status : 'Settled';
  const docId = sanitizeDocId('tx', recordId);
  try {
    await setDoc(doc(db, 'users', uid, 'payoutTransactions', docId), {
      ownerUid: uid,
      recordId,
      userId: payload.userId && payload.userId > 0 ? payload.userId : 0,
      recipientName: clampStr(payload.recipientName, 160, 'Partner'),
      roleTier: clampStr(payload.roleTier, 60, 'Business Associates'),
      region: clampStr(payload.region, 120, 'National Hub'),
      txType: clampStr(payload.txType, 80, 'Commission Payout'),
      amountInr,
      status,
      referenceCode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (payload.txType === 'Digital Wallet Top-Up') {
      const profileRef = doc(db, 'users', uid, 'erpProfiles', 'primary');
      const profileSnap = await getDoc(profileRef);
      if (profileSnap.exists()) {
        const currentBal = Number(profileSnap.data().walletBalanceInr) || 0;
        await updateDoc(profileRef, {
          walletBalanceInr: currentBal + amountInr,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/payoutTransactions/${docId}`);
  }

  if (!payload.skipAudit) {
    await appendErpAuditLog(uid, actorEmail, {
      actionType: 'Wallet Settlement',
      entityType: 'Wallet',
      entityRef: referenceCode,
      summary: `Processed ${payload.txType} of INR ${amountInr.toLocaleString('en-IN')} to ${payload.recipientName}.`,
    });
  }
}

export async function updateFirestoreUserProfilePlan(
  uid: string,
  actorEmail: string,
  pricingPlanId: number | null,
  region: string,
  role: string,
  tierLevel: number,
): Promise<void> {
  const ref = doc(db, 'users', uid, 'erpProfiles', 'primary');
  const path = `users/${uid}/erpProfiles/primary`;
  try {
    await updateDoc(ref, {
      pricingPlanId: pricingPlanId && pricingPlanId > 0 ? pricingPlanId : 1,
      region: clampStr(region, 120, 'Maharashtra · West Zone'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  await appendErpAuditLog(uid, actorEmail, {
    actionType: 'Profile Plan Updated',
    entityType: 'RBAC',
    entityRef: actorEmail,
    summary: `Updated workspace plan assignment (${role}, Tier ${tierLevel}) in ${region}.`,
  });
}

export async function updateFirestorePlanPermissions(
  uid: string,
  actorEmail: string,
  planId: number,
  permissionsJson: string,
  commissionRatePct: number,
): Promise<void> {
  await ensureErpUserProfile(uid, actorEmail);
  const clampedRate = Math.max(0, Math.min(50, Math.round(commissionRatePct)));
  const permsMap = sanitizePermissionsMap(permissionsJson);
  const docId = sanitizeDocId('plan', planId);
  const ref = doc(db, 'users', uid, 'erpConfigs', docId);
  const path = `users/${uid}/erpConfigs/${docId}`;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        commissionRatePct: clampedRate,
        permissions: permsMap,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerUid: uid,
        configType: 'plan',
        targetId: planId,
        commissionRatePct: clampedRate,
        permissions: permsMap,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  const plan = BASELINE_PRICING_PLANS.find((p) => p.id === planId);
  await appendErpAuditLog(uid, actorEmail, {
    actionType: 'Plan Permissions',
    entityType: 'Pricing Plan',
    entityRef: plan?.name || `Plan #${planId}`,
    summary: `Updated permissions for ${plan?.name || `Plan #${planId}`} (${clampedRate}% commission).`,
  });
}
