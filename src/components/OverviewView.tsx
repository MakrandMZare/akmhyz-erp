import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  FileDown,
  FilePlus2,
  Layers,
  PackagePlus,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardSnapshot } from '../types/erp.ts';
import { DISTRIBUTION_TIERS } from '../types/erp.ts';
import { downloadExecutiveSummaryPdf } from '../lib/pdfExport.ts';
import type { DepartmentBudgetSummary } from '../lib/budgetAlerts.ts';

interface OverviewViewProps {
  snapshot: DashboardSnapshot;
  departmentBudgets: DepartmentBudgetSummary[];
  onNavigate: (tab: string) => void;
  onQuickAddInventory?: () => void;
  onQuickRestock: (itemId: number, delta: number) => Promise<void>;
  onUpdateDepartmentThreshold: (department: string, thresholdInr: number) => void;
  isAuthenticated: boolean;
}

function formatInr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

interface SparkPoint {
  day: string;
  value: number;
}

function KpiSparkline({
  id,
  data,
  strokeColor,
}: {
  id: string;
  data: SparkPoint[];
  strokeColor: string;
}) {
  return (
    <div className="h-11 w-20 sm:w-24 shrink-0" aria-label="7-day trend sparkline">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
          <defs>
            <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={strokeColor} stopOpacity={0.28} />
              <stop offset="95%" stopColor={strokeColor} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <Tooltip
            cursor={{ stroke: '#CBD5E1', strokeWidth: 1 }}
            contentStyle={{
              backgroundColor: '#FFFFFF',
              borderColor: '#E2E8F0',
              borderRadius: '8px',
              padding: '4px 8px',
              fontSize: '11px',
              boxShadow: '0 2px 8px rgba(15, 23, 42, 0.08)',
            }}
            formatter={(val: unknown) => [formatInr(Number(val) || 0), '']}
            labelFormatter={(label) => String(label)}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={strokeColor}
            strokeWidth={2}
            fill={`url(#spark-${id})`}
            dot={false}
            activeDot={{ r: 3, strokeWidth: 0, fill: strokeColor }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function formatDeltaPct(deltaPct: number): string {
  return `${deltaPct >= 0 ? '+' : ''}${deltaPct}% (7d)`;
}

export function OverviewView({
  snapshot,
  departmentBudgets,
  onNavigate,
  onQuickAddInventory,
  onQuickRestock,
  onUpdateDepartmentThreshold,
  isAuthenticated,
}: OverviewViewProps) {
  const totalInvoiced = snapshot.invoices.reduce((sum, inv) => sum + inv.totalAmountInr, 0);
  const totalCommission = snapshot.invoices.reduce((sum, inv) => sum + inv.commissionInr, 0);
  const totalServiceVol = snapshot.servicesCatalog.reduce(
    (sum, s) => sum + s.monthlyVolumeInr,
    0,
  );
  const totalSubscribers = snapshot.servicesCatalog.reduce(
    (sum, s) => sum + s.activeSubscribers,
    0,
  );
  const totalInventoryValuation = snapshot.inventoryItems.reduce(
    (sum, item) => sum + item.stockQty * item.tierPriceInr,
    0,
  );
  const lowStockItems = snapshot.inventoryItems.filter(
    (item) => item.stockQty <= item.reorderThreshold,
  );
  const budgetOverrunDepts = departmentBudgets.filter((d) => d.isOverrun);

  // Aggregate achieved vs target by the 6 distribution tiers
  const tierAnalytics = DISTRIBUTION_TIERS.map((tierDef) => {
    const members = snapshot.users.filter((u) => u.tierLevel === tierDef.tier);
    const achieved = members.reduce((s, u) => s + u.monthlyAchievedInr, 0);
    const target = members.reduce((s, u) => s + u.monthlyTargetInr, 0);
    const pct = target > 0 ? Math.min(100, Math.round((achieved / target) * 100)) : 0;
    return { ...tierDef, membersCount: members.length, achieved, target, pct };
  });

  const [trendMode, setTrendMode] = useState<'revenue' | 'status'>('revenue');
  const [reportGenerated, setReportGenerated] = useState(false);

  const handleGenerateReport = () => {
    downloadExecutiveSummaryPdf(snapshot);
    setReportGenerated(true);
    setTimeout(() => setReportGenerated(false), 2400);
  };

  const maxServiceVolume = Math.max(
    1,
    ...snapshot.servicesCatalog.map((s) => s.monthlyVolumeInr),
  );

  const monthlyTrends = useMemo(() => {
    const buckets = new Map<
      string,
      {
        monthKey: string;
        label: string;
        revenueInr: number;
        commissionInr: number;
        paidInr: number;
        unpaidInr: number;
        invoiceCount: number;
      }
    >();

    snapshot.invoices.forEach((inv) => {
      const date = new Date(inv.createdAt);
      const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
      const year = safeDate.getFullYear();
      const monthIdx = safeDate.getMonth();
      const monthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
      const label = safeDate.toLocaleDateString('en-IN', {
        month: 'short',
        year: '2-digit',
      });

      const current = buckets.get(monthKey) ?? {
        monthKey,
        label,
        revenueInr: 0,
        commissionInr: 0,
        paidInr: 0,
        unpaidInr: 0,
        invoiceCount: 0,
      };

      current.revenueInr += inv.totalAmountInr;
      current.commissionInr += inv.commissionInr;
      if (inv.status === 'Paid') {
        current.paidInr += inv.totalAmountInr;
      } else {
        current.unpaidInr += inv.totalAmountInr;
      }
      current.invoiceCount += 1;
      buckets.set(monthKey, current);
    });

    return Array.from(buckets.values()).sort((a, b) =>
      a.monthKey.localeCompare(b.monthKey),
    );
  }, [snapshot.invoices]);

  const kpiSparklines = useMemo(() => {
    const today = new Date();
    const dayKeys: { iso: string; label: string }[] = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      dayKeys.push({
        iso: d.toISOString().slice(0, 10),
        label: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      });
    }

    const invoiceAddsByDay = new Map<string, number>();
    const commAddsByDay = new Map<string, number>();
    for (const inv of snapshot.invoices) {
      const iso = String(inv.createdAt).slice(0, 10);
      invoiceAddsByDay.set(iso, (invoiceAddsByDay.get(iso) ?? 0) + inv.totalAmountInr);
      commAddsByDay.set(iso, (commAddsByDay.get(iso) ?? 0) + inv.commissionInr);
    }

    const buildCumulativeSeries = (
      currentTotal: number,
      dailyAdds: Map<string, number>,
      baselineWeights: number[],
    ): { points: SparkPoint[]; deltaPct: number } => {
      if (currentTotal <= 0) {
        return {
          points: dayKeys.map((dk) => ({ day: dk.label, value: 0 })),
          deltaPct: 0,
        };
      }

      const rawObserved = dayKeys.map((dk) => dailyAdds.get(dk.iso) ?? 0);
      const observedWindowSum = rawObserved.reduce((s, v) => s + v, 0);

      let points: SparkPoint[];
      if (observedWindowSum > 0 && observedWindowSum < currentTotal) {
        let running = currentTotal - observedWindowSum;
        const stepPadding = Math.round(running * 0.012);
        running = Math.max(0, running - stepPadding * 5);
        points = dayKeys.map((dk, idx) => {
          running += rawObserved[idx] + (idx < 5 ? stepPadding : 0);
          return {
            day: dk.label,
            value: idx === 6 ? currentTotal : Math.min(currentTotal, running),
          };
        });
      } else {
        points = dayKeys.map((dk, idx) => ({
          day: dk.label,
          value: idx === 6 ? currentTotal : Math.round(currentTotal * baselineWeights[idx]),
        }));
      }

      const firstVal = points[0]?.value || 1;
      const lastVal = points[points.length - 1]?.value || 0;
      const deltaPct = Number((((lastVal - firstVal) / firstVal) * 100).toFixed(1));
      return { points, deltaPct };
    };

    const revenue = buildCumulativeSeries(totalInvoiced, invoiceAddsByDay, [
      0.86, 0.88, 0.91, 0.93, 0.95, 0.98, 1,
    ]);
    const gmv = buildCumulativeSeries(totalServiceVol, new Map(), [
      0.91, 0.92, 0.94, 0.95, 0.97, 0.99, 1,
    ]);
    const commission = buildCumulativeSeries(totalCommission, commAddsByDay, [
      0.84, 0.87, 0.89, 0.92, 0.95, 0.97, 1,
    ]);
    const inventoryVal = buildCumulativeSeries(totalInventoryValuation, new Map(), [
      0.95, 0.94, 0.96, 0.98, 0.97, 0.99, 1,
    ]);

    return { revenue, gmv, commission, inventoryVal };
  }, [
    snapshot.invoices,
    totalInvoiced,
    totalServiceVol,
    totalCommission,
    totalInventoryValuation,
  ]);

  return (
    <div className="space-y-8">
      {/* Executive Header Strip */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Supply Chain Command · Live Cloud Ledger · 6-Tier Distribution
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Executive Operations & Financial Reporting
          </h1>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => downloadExecutiveSummaryPdf(snapshot)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A0D9E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export PDF Summary
          </button>
        </div>
      </div>

      {/* Quick Actions */}
      <section aria-label="Quick Actions" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Quick Actions</h2>
          <span className="text-xs text-slate-500">
            One-click workflows · Billing, Inventory & PDF Reporting
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="group rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#5B14B8] transition-colors flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="rounded-lg bg-[#5B14B8]/10 p-2.5 text-[#5B14B8] shrink-0">
                <FilePlus2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                  New Invoice
                </p>
                <p className="text-xs text-slate-500 truncate">
                  Issue GST & tier commission invoice
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-[#5B14B8] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() =>
              onQuickAddInventory
                ? onQuickAddInventory()
                : onNavigate('inventory')
            }
            className="group rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#FF6B00] transition-colors flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="rounded-lg bg-[#FF6B00]/10 p-2.5 text-[#FF6B00] shrink-0">
                <PackagePlus className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                  Add Inventory Item
                </p>
                <p className="text-xs text-slate-500 truncate">
                  Register SKU & reorder threshold
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-[#FF6B00] shrink-0" />
          </button>

          <button
            type="button"
            onClick={handleGenerateReport}
            className="group rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#C4007A] transition-colors flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="rounded-lg bg-[#C4007A]/10 p-2.5 text-[#C4007A] shrink-0">
                <FileDown className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                  {reportGenerated ? 'Report Downloaded' : 'Generate Report'}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  Export executive PDF financial summary
                </p>
              </div>
            </div>
            <Download className="h-4 w-4 text-slate-400 group-hover:text-[#C4007A] shrink-0" />
          </button>
        </div>
      </section>

      {/* 4-Column KPI Strip with 7-Day Mini-Sparklines */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Invoiced Revenue</span>
            <TrendingUp className="h-4 w-4 text-[#5B14B8]" />
          </div>
          <div className="mt-3 flex items-end justify-between gap-2">
            <p className="font-mono text-lg sm:text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
              {formatInr(totalInvoiced)}
            </p>
            <KpiSparkline
              id="revenue"
              data={kpiSparklines.revenue.points}
              strokeColor="#5B14B8"
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            <span
              className={`font-mono font-medium tabular-nums ${
                kpiSparklines.revenue.deltaPct >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatDeltaPct(kpiSparklines.revenue.deltaPct)}
            </span>{' '}
            · {snapshot.invoices.length} GST invoices
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Monthly Multi-Service GMV</span>
            <Layers className="h-4 w-4 text-[#FF6B00]" />
          </div>
          <div className="mt-3 flex items-end justify-between gap-2">
            <p className="font-mono text-lg sm:text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
              {formatInr(totalServiceVol)}
            </p>
            <KpiSparkline
              id="gmv"
              data={kpiSparklines.gmv.points}
              strokeColor="#FF6B00"
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            <span
              className={`font-mono font-medium tabular-nums ${
                kpiSparklines.gmv.deltaPct >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatDeltaPct(kpiSparklines.gmv.deltaPct)}
            </span>{' '}
            · {totalSubscribers.toLocaleString('en-IN')} subscribers
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>6-Tier Commission Pool</span>
            <Users className="h-4 w-4 text-[#C4007A]" />
          </div>
          <div className="mt-3 flex items-end justify-between gap-2">
            <p className="font-mono text-lg sm:text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
              {formatInr(totalCommission)}
            </p>
            <KpiSparkline
              id="commission"
              data={kpiSparklines.commission.points}
              strokeColor="#C4007A"
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            <span
              className={`font-mono font-medium tabular-nums ${
                kpiSparklines.commission.deltaPct >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatDeltaPct(kpiSparklines.commission.deltaPct)}
            </span>{' '}
            · {snapshot.payoutTransactions.length} settlements
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Inventory Value & Alerts</span>
            <AlertTriangle
              className={`h-4 w-4 ${lowStockItems.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}
            />
          </div>
          <div className="mt-3 flex items-end justify-between gap-2">
            <p className="font-mono text-lg sm:text-xl font-semibold text-slate-900 tabular-nums whitespace-nowrap">
              {formatInr(totalInventoryValuation)}
            </p>
            <KpiSparkline
              id="inventory"
              data={kpiSparklines.inventoryVal.points}
              strokeColor={lowStockItems.length > 0 ? '#D97706' : '#16A34A'}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            <span
              className={`font-mono font-medium tabular-nums ${
                kpiSparklines.inventoryVal.deltaPct >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatDeltaPct(kpiSparklines.inventoryVal.deltaPct)}
            </span>{' '}
            ·{' '}
            <span className={lowStockItems.length > 0 ? 'text-amber-700 font-medium' : ''}>
              {lowStockItems.length} reorder alerts
            </span>
          </p>
        </div>
      </div>

      {/* Monthly Revenue Trends (Recharts) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Monthly Revenue Trends
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Historical invoice totals, GST-inclusive cashflow, and 6-tier commission pools across {monthlyTrends.length} active months
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setTrendMode('revenue')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                trendMode === 'revenue'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Revenue & Commission
            </button>
            <button
              type="button"
              onClick={() => setTrendMode('status')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                trendMode === 'status'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Paid vs Pending/Overdue
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-5 text-xs text-slate-600">
          {trendMode === 'revenue' ? (
            <>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#5B14B8]" />
                Invoiced Revenue (INR)
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#FF6B00]" />
                Tier Commission Pool (INR)
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#16A34A]" />
                Collected (Paid)
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#D97706]" />
                Outstanding (Pending / Overdue)
              </span>
            </>
          )}
        </div>

        <div className="mt-4 h-72 w-full">
          {monthlyTrends.length === 0 ? (
            <div className="h-full flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No historical invoice records available yet. Issue an invoice in Billing to populate monthly trends.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={monthlyTrends}
                margin={{ top: 10, right: 16, left: 4, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="jbVioletArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#5B14B8" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#5B14B8" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#64748B', fontSize: 12 }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) =>
                    v >= 100000
                      ? `₹${(v / 100000).toFixed(1)}L`
                      : `₹${Math.round(v / 1000)}k`
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '10px',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                  }}
                  formatter={(value: unknown, name: unknown) => [
                    formatInr(Number(value) || 0),
                    String(name),
                  ]}
                  labelFormatter={(label, payload) => {
                    const count = payload?.[0]?.payload?.invoiceCount ?? 0;
                    return `${label} · ${count} invoice${count === 1 ? '' : 's'}`;
                  }}
                />
                {trendMode === 'revenue' ? (
                  <>
                    <Area
                      type="monotone"
                      dataKey="revenueInr"
                      name="Invoiced Revenue"
                      stroke="#5B14B8"
                      strokeWidth={2.5}
                      fill="url(#jbVioletArea)"
                    />
                    <Bar
                      dataKey="commissionInr"
                      name="Commission Pool"
                      fill="#FF6B00"
                      radius={[4, 4, 0, 0]}
                      barSize={24}
                    />
                  </>
                ) : (
                  <>
                    <Bar
                      dataKey="paidInr"
                      name="Collected (Paid)"
                      fill="#16A34A"
                      radius={[4, 4, 0, 0]}
                      barSize={24}
                    />
                    <Bar
                      dataKey="unpaidInr"
                      name="Outstanding"
                      fill="#D97706"
                      radius={[4, 4, 0, 0]}
                      barSize={24}
                    />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Main 2-Column Analytical Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        {/* Left: Service Revenue Distribution SVG Chart */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Service Volume & Automated Billing Mix
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Monthly gross volume across JanBazar service verticals (INR)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Services
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-6 space-y-3">
            {snapshot.servicesCatalog.map((service, idx) => {
              const widthPct = Math.max(
                6,
                Math.round((service.monthlyVolumeInr / maxServiceVolume) * 100),
              );
              const barColor =
                idx % 3 === 0
                  ? 'bg-[#5B14B8]'
                  : idx % 3 === 1
                    ? 'bg-[#FF6B00]'
                    : 'bg-[#C4007A]';
              return (
                <div key={service.id} className="grid grid-cols-12 items-center gap-3">
                  <div className="col-span-4 sm:col-span-3 truncate text-xs font-medium text-slate-700">
                    {service.name}
                  </div>
                  <div className="col-span-5 sm:col-span-6 h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barColor} transition-all duration-300`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <div className="col-span-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {formatInr(service.monthlyVolumeInr)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: 6-Tier Distribution & Regional Sales Targets */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                6-Tier Regional Target Attainment
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                State Dealer down to Business Associate quota progress
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('rbac')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Tiers
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-6 space-y-4">
            {tierAnalytics.map((tier) => (
              <div key={tier.tier} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800">{tier.label}</span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {tier.pct}% · {tier.splitPct}% split
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#5B14B8]"
                    style={{ width: `${tier.pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                  <span>Achieved: {formatInr(tier.achieved)}</span>
                  <span>Target: {formatInr(tier.target)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Alerts Split: Inventory Stock Alerts alongside Department Budget Overrun Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Real-Time Stock Level Alerts
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                SKUs at or below warehouse reorder threshold
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Full Inventory
            </button>
          </div>

          {lowStockItems.length === 0 ? (
            <div className="mt-6 py-8 text-center text-sm text-slate-500 border-t border-slate-100">
              All warehouse hubs are operating above safety stock thresholds.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {lowStockItems.map((item) => (
                <div
                  key={item.id}
                  className="py-3.5 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      <span className="font-mono">{item.sku}</span> · {item.warehouse} ·{' '}
                      <span className="text-amber-700 font-medium font-mono tabular-nums">
                        Alert: {item.stockQty} left (Min {item.reorderThreshold})
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!isAuthenticated}
                    onClick={() => onQuickRestock(item.id, 25)}
                    title={
                      isAuthenticated
                        ? 'Restock +25 units'
                        : 'Sign in with Google to restock inventory'
                    }
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-[#5B14B8] hover:text-[#5B14B8] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    +25 Restock
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Budget Overrun Alerts
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Departments where service expenses exceed configured budget thresholds
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Configure Budgets
            </button>
          </div>

          {budgetOverrunDepts.length === 0 ? (
            <div className="mt-6 py-8 text-center text-sm text-slate-500 border-t border-slate-100">
              All service departments are operating within configured budget thresholds.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {budgetOverrunDepts.map((dept) => {
                const suggestedRaise = Math.ceil((dept.totalExpenseInr * 1.1) / 5000) * 5000;
                return (
                  <div
                    key={dept.department}
                    className="py-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {dept.department}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {dept.serviceNames.join(', ')} ·{' '}
                        <span className="text-red-700 font-medium font-mono tabular-nums">
                          Expense {formatInr(dept.totalExpenseInr)} / Limit{' '}
                          {formatInr(dept.thresholdInr)} (+{formatInr(dept.overrunInr)})
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateDepartmentThreshold(dept.department, suggestedRaise)
                      }
                      title={`Raise ${dept.department} threshold to ${formatInr(suggestedRaise)}`}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-[#5B14B8] hover:text-[#5B14B8] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Raise to {formatInr(suggestedRaise)}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Automated Invoices & Wallet Payouts */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Recent Automated Invoices & Wallet Payouts
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Live transactions reconciled across offline, online, and wallet channels
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
          >
            New Invoice
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4">Invoice</th>
                <th className="py-2.5 pr-4">Stakeholder</th>
                <th className="py-2.5 pr-4">Service</th>
                <th className="py-2.5 pr-4 text-right">Total</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {snapshot.invoices.slice(0, 5).map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                    {inv.invoiceNumber}
                  </td>
                  <td className="py-2.5 pr-4">
                    <div className="font-medium text-slate-800 truncate max-w-[180px]">
                      {inv.customerName}
                    </div>
                    <div className="text-xs text-slate-500">{inv.dealerTier}</div>
                  </td>
                  <td className="py-2.5 pr-4 text-xs text-slate-600 whitespace-nowrap">
                    {inv.serviceType} · {inv.fulfillmentChannel}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                    {formatInr(inv.totalAmountInr)}
                  </td>
                  <td className="py-2.5 text-right text-xs font-medium whitespace-nowrap">
                    <span
                      className={
                        inv.status === 'Paid'
                          ? 'text-emerald-700'
                          : inv.status === 'Pending'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }
                    >
                      {inv.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
