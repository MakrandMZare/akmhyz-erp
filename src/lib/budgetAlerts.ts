import type { DashboardSnapshot } from '../types/erp.ts';

export const BUDGET_THRESHOLDS_STORAGE_KEY = 'janbazar_dept_budget_thresholds_v1';

export const DEFAULT_DEPARTMENT_THRESHOLDS: Record<string, number> = {
  'Commerce & POS': 550000,
  'Commerce & E-Tail': 750000,
  'On-Demand Field Ops': 450000,
  'Utility & Telecom': 250000,
  'Travel & Events': 320000,
  'Fleet & Mobility': 350000,
  'Assets & Leasing': 300000,
  'Talent & Staffing': 280000,
  'Wealth & Markets': 400000,
  'Productivity Suite': 100000,
};

export const FALLBACK_DEPARTMENT_THRESHOLD_INR = 300000;

export interface DepartmentBudgetSummary {
  department: string;
  slug: string;
  serviceNames: string[];
  activeServicesCount: number;
  baseServiceExpenseInr: number;
  invoicedCommissionInr: number;
  totalExpenseInr: number;
  thresholdInr: number;
  overrunInr: number;
  utilizationPct: number;
  isOverrun: boolean;
}

export function toDepartmentSlug(department: string): string {
  const cleaned = department
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  return cleaned || 'general_dept';
}

export function clampBudgetThreshold(value: number): number {
  if (!Number.isFinite(value)) return FALLBACK_DEPARTMENT_THRESHOLD_INR;
  return Math.max(1000, Math.min(100000000, Math.round(value)));
}

export function loadLocalBudgetThresholds(): Record<string, number> {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_DEPARTMENT_THRESHOLDS };
  }
  try {
    const raw = window.localStorage.getItem(BUDGET_THRESHOLDS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DEPARTMENT_THRESHOLDS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const merged: Record<string, number> = { ...DEFAULT_DEPARTMENT_THRESHOLDS };
    if (parsed && typeof parsed === 'object') {
      for (const [dept, val] of Object.entries(parsed)) {
        if (typeof val === 'number' && Number.isFinite(val)) {
          merged[dept] = clampBudgetThreshold(val);
        }
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_DEPARTMENT_THRESHOLDS };
  }
}

export function saveLocalBudgetThresholds(thresholds: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      BUDGET_THRESHOLDS_STORAGE_KEY,
      JSON.stringify(thresholds),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function computeDepartmentBudgetSummaries(
  snapshot: DashboardSnapshot,
  thresholds: Record<string, number>,
): DepartmentBudgetSummary[] {
  const deptMap = new Map<
    string,
    {
      serviceNames: string[];
      activeServicesCount: number;
      baseServiceExpenseInr: number;
      invoicedCommissionInr: number;
    }
  >();

  const serviceToDept = new Map<string, string>();

  for (const service of snapshot.servicesCatalog) {
    const dept = service.categoryGroup || 'General Operations';
    serviceToDept.set(service.name, dept);
    const entry = deptMap.get(dept) ?? {
      serviceNames: [],
      activeServicesCount: 0,
      baseServiceExpenseInr: 0,
      invoicedCommissionInr: 0,
    };
    entry.serviceNames.push(service.name);
    if (service.isEnabled) {
      entry.activeServicesCount += 1;
    }
    // Operational & partner payout expense derived from monthly volume & service margin (min 5% ops overhead)
    const effectiveExpensePct = Math.max(5, service.commissionPct);
    entry.baseServiceExpenseInr += Math.round(
      (service.monthlyVolumeInr * effectiveExpensePct) / 100,
    );
    deptMap.set(dept, entry);
  }

  for (const invoice of snapshot.invoices) {
    const dept = serviceToDept.get(invoice.serviceType);
    if (!dept) continue;
    const entry = deptMap.get(dept);
    if (!entry) continue;
    entry.invoicedCommissionInr += invoice.commissionInr;
  }

  const summaries: DepartmentBudgetSummary[] = [];
  for (const [department, stats] of deptMap.entries()) {
    const totalExpenseInr =
      stats.baseServiceExpenseInr + stats.invoicedCommissionInr;
    const thresholdInr = clampBudgetThreshold(
      thresholds[department] ??
        DEFAULT_DEPARTMENT_THRESHOLDS[department] ??
        FALLBACK_DEPARTMENT_THRESHOLD_INR,
    );
    const overrunInr = Math.max(0, totalExpenseInr - thresholdInr);
    const utilizationPct =
      thresholdInr > 0 ? Math.round((totalExpenseInr / thresholdInr) * 100) : 0;

    summaries.push({
      department,
      slug: toDepartmentSlug(department),
      serviceNames: stats.serviceNames,
      activeServicesCount: stats.activeServicesCount,
      baseServiceExpenseInr: stats.baseServiceExpenseInr,
      invoicedCommissionInr: stats.invoicedCommissionInr,
      totalExpenseInr,
      thresholdInr,
      overrunInr,
      utilizationPct,
      isOverrun: totalExpenseInr > thresholdInr,
    });
  }

  return summaries.sort((a, b) => {
    if (a.isOverrun !== b.isOverrun) return a.isOverrun ? -1 : 1;
    return b.utilizationPct - a.utilizationPct;
  });
}
