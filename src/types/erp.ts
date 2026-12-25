export const ALL_ERP_ROLES = [
  'Super Admin',
  'Admin',
  'Manager',
  'State Dealer',
  'District Dealer',
  'Taluka Dealer',
  'City Dealer',
  'Village Dealer',
  'Business Partner',
  'Business Associates',
  'Premium Users',
] as const;

export type ErpRole = (typeof ALL_ERP_ROLES)[number];

export const DISTRIBUTION_TIERS = [
  { tier: 1, label: 'Tier 1 · State Dealer & HQ', roles: ['Super Admin', 'Admin', 'State Dealer'], splitPct: 8 },
  { tier: 2, label: 'Tier 2 · District Dealer', roles: ['Manager', 'District Dealer'], splitPct: 6 },
  { tier: 3, label: 'Tier 3 · Taluka Dealer', roles: ['Taluka Dealer'], splitPct: 5 },
  { tier: 4, label: 'Tier 4 · City Dealer', roles: ['City Dealer'], splitPct: 4 },
  { tier: 5, label: 'Tier 5 · Village & Partner', roles: ['Village Dealer', 'Business Partner'], splitPct: 4 },
  { tier: 6, label: 'Tier 6 · Associate & Premium', roles: ['Business Associates', 'Premium Users'], splitPct: 3 },
] as const;

export const FULFILLMENT_CHANNELS = [
  'Offline Shopping',
  'Online Shopping',
  'Direct Shipping',
  'Warehouse Pickup',
  'Digital Wallet',
] as const;

export interface PricingPlan {
  id: number;
  slug: string;
  name: string;
  targetAudience: string;
  monthlyPriceInr: number;
  commissionRatePct: number;
  maxBranches: number;
  maxUsers: number;
  permissionsJson: string;
  isActive: boolean;
}

export interface UserRecord {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: string;
  tierLevel: number;
  pricingPlanId: number | null;
  region: string;
  walletBalanceInr: number;
  referralCode: string;
  referredBy: string | null;
  monthlyTargetInr: number;
  monthlyAchievedInr: number;
  createdAt: string;
}

export interface InventoryItem {
  id: number;
  sku: string;
  name: string;
  category: string;
  warehouse: string;
  fulfillmentChannel: string;
  stockQty: number;
  reorderThreshold: number;
  unitPriceInr: number;
  tierPriceInr: number;
  updatedAt: string;
}

export interface ServiceItem {
  id: number;
  slug: string;
  name: string;
  categoryGroup: string;
  billingModel: string;
  commissionPct: number;
  monthlyVolumeInr: number;
  activeSubscribers: number;
  imagePath: string;
  description: string;
  isEnabled: boolean;
}

export interface InvoiceRecord {
  id: number;
  invoiceNumber: string;
  userId: number | null;
  customerName: string;
  dealerTier: string;
  serviceType: string;
  fulfillmentChannel: string;
  subtotalInr: number;
  taxAmountInr: number;
  commissionInr: number;
  totalAmountInr: number;
  status: 'Paid' | 'Pending' | 'Overdue';
  createdAt: string;
}

export interface PayoutTransaction {
  id: number;
  userId: number | null;
  recipientName: string;
  roleTier: string;
  region: string;
  txType: string;
  amountInr: number;
  status: string;
  referenceCode: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actorEmail: string;
  actorUid: string | null;
  actionType: string;
  entityType: string;
  entityRef: string;
  summary: string;
  metadataJson: string | null;
  createdAt: string;
}

export interface DepartmentBudgetRecord {
  id: number;
  slug: string;
  department: string;
  thresholdInr: number;
  updatedBy: string;
  updatedAt: string;
}

export interface PackingSlipDispatchRecord {
  id: number;
  slipCode: string;
  invoiceId: number;
  invoiceNumber: string;
  customerName: string;
  paperFormat: string;
  blindSlip: boolean;
  totalUnits: number;
  printedByEmail: string;
  createdAt: string;
}

export interface DashboardSnapshot {
  pricingPlans: PricingPlan[];
  users: UserRecord[];
  inventoryItems: InventoryItem[];
  servicesCatalog: ServiceItem[];
  invoices: InvoiceRecord[];
  payoutTransactions: PayoutTransaction[];
  auditLogs: AuditLogRecord[];
  departmentBudgets: DepartmentBudgetRecord[];
  packingSlipDispatches: PackingSlipDispatchRecord[];
}
