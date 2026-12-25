import React, { useState } from 'react';
import {
  Gift,
  Layers,
  Share2,
  ShoppingBag,
  Store,
  Truck,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import type { DashboardSnapshot, ServiceItem } from '../types/erp.ts';
import type { DepartmentBudgetSummary } from '../lib/budgetAlerts.ts';

interface ServicesViewProps {
  snapshot: DashboardSnapshot;
  departmentBudgets: DepartmentBudgetSummary[];
  onToggleService: (serviceId: number, isEnabled: boolean) => Promise<void>;
  onRecordWalletTx: (payload: {
    userId: number | null;
    recipientName: string;
    roleTier: string;
    region: string;
    txType: string;
    amountInr: number;
    status: string;
  }) => Promise<void>;
  onCreateServiceInvoice: (serviceName: string) => void;
  onUpdateDepartmentThreshold: (department: string, thresholdInr: number) => void;
  onResetDepartmentThresholds: () => void;
  isAuthenticated: boolean;
}

const COMMERCE_MODULES = [
  {
    name: 'Offline Shopping',
    detail: 'POS counter sync, barcode invoicing & branch inventory',
    icon: Store,
  },
  {
    name: 'Online Shopping',
    detail: 'Direct consumer storefront & multi-tier catalog pricing',
    icon: ShoppingBag,
  },
  {
    name: 'Social Media Integration',
    detail: 'One-click WhatsApp, Instagram & YouTube catalog shares',
    icon: Share2,
  },
  {
    name: 'Direct Shipping',
    detail: 'Automated courier dispatch from state & district hubs',
    icon: Truck,
  },
  {
    name: 'Warehouse Pickup',
    detail: 'QR-verified dealer counter pickup with zero freight',
    icon: Warehouse,
  },
  {
    name: 'Affiliate Marketing',
    detail: 'Trackable partner links with instant attribution ledger',
    icon: Users,
  },
  {
    name: 'Referral Bonuses',
    detail: 'Automated 6-tier downline bonus payouts on onboarding',
    icon: Gift,
  },
  {
    name: 'Digital Wallet',
    detail: 'Unified wallet settlement for recharges, bills & payouts',
    icon: Wallet,
  },
];

function formatInr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function ServicesView({
  snapshot,
  departmentBudgets,
  onToggleService,
  onRecordWalletTx,
  onCreateServiceInvoice,
  onUpdateDepartmentThreshold,
  onResetDepartmentThresholds,
  isAuthenticated,
}: ServicesViewProps) {
  const [groupFilter, setGroupFilter] = useState<string>('All');
  const [brokenImages, setBrokenImages] = useState<Record<number, boolean>>({});
  const [selectedUserId, setSelectedUserId] = useState<number>(
    snapshot.users[0]?.id ?? 1,
  );
  const [txType, setTxType] = useState<string>('Digital Wallet Top-Up');
  const [amountInr, setAmountInr] = useState<string>('5000');
  const [submittingTx, setSubmittingTx] = useState(false);
  const [draftThresholds, setDraftThresholds] = useState<Record<string, string>>({});
  const [savedDeptNotice, setSavedDeptNotice] = useState<string | null>(null);

  const handleThresholdSave = (department: string, currentThreshold: number) => {
    const raw = draftThresholds[department];
    const parsed = raw !== undefined ? Number(raw) : currentThreshold;
    if (!Number.isFinite(parsed) || parsed < 1000) return;
    onUpdateDepartmentThreshold(department, parsed);
    setSavedDeptNotice(department);
    setTimeout(() => {
      setSavedDeptNotice((curr) => (curr === department ? null : curr));
    }, 2000);
  };

  const groups = ['All', ...Array.from(new Set(snapshot.servicesCatalog.map((s) => s.categoryGroup)))];

  const filteredServices =
    groupFilter === 'All'
      ? snapshot.servicesCatalog
      : snapshot.servicesCatalog.filter((s) => s.categoryGroup === groupFilter);

  const handleWalletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUser = snapshot.users.find((u) => u.id === selectedUserId);
    if (!targetUser) return;
    setSubmittingTx(true);
    try {
      await onRecordWalletTx({
        userId: targetUser.id,
        recipientName: targetUser.fullName,
        roleTier: targetUser.role,
        region: targetUser.region,
        txType,
        amountInr: Math.max(100, Number(amountInr) || 1000),
        status: 'Settled',
      });
      setAmountInr('5000');
    } finally {
      setSubmittingTx(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Logo-Color-Matched Service Verticals · Automated Billing · Omnichannel Fulfillment
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Services Ecosystem & Digital Wallet
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit max-w-full">
          {groups.map((grp) => (
            <button
              key={grp}
              type="button"
              onClick={() => setGroupFilter(grp)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                groupFilter === grp
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {grp}
            </button>
          ))}
        </div>
      </div>

      {/* 10 Color-Matched Service Verticals */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {filteredServices.map((service: ServiceItem) => (
          <div
            key={service.id}
            className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
          >
            <div>
              <div className="aspect-[4/3] w-full bg-white border-b border-slate-100 overflow-hidden flex items-center justify-center p-2">
                {service.imagePath && !brokenImages[service.id] ? (
                  <img
                    src={service.imagePath}
                    alt={`${service.name} JanBazar ERP service`}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [service.id]: true }))
                    }
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="h-full w-full rounded-lg bg-gradient-to-br from-[#5B14B8]/10 via-[#C4007A]/10 to-[#FF6B00]/10 flex flex-col items-center justify-center p-4 text-center">
                    <Layers className="h-8 w-8 text-[#5B14B8]" />
                    <span className="mt-2 text-xs font-semibold text-slate-800">
                      {service.name}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-4">
                <p className="text-[11px] font-medium text-slate-500">
                  {service.categoryGroup} · {service.billingModel}
                </p>
                <h3 className="mt-1 text-base font-semibold text-slate-900">
                  {service.name}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {service.description}
                </p>
              </div>
            </div>

            <div className="border-t border-slate-100 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-slate-500">
                  {service.commissionPct}% margin
                </span>
                <span className="font-semibold text-slate-900">
                  {formatInr(service.monthlyVolumeInr)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onCreateServiceInvoice(service.name)}
                  className="flex-1 rounded-lg bg-[#5B14B8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors whitespace-nowrap cursor-pointer"
                >
                  Bill Service
                </button>
                <button
                  type="button"
                  disabled={!isAuthenticated}
                  onClick={() => onToggleService(service.id, !service.isEnabled)}
                  title={
                    isAuthenticated
                      ? 'Toggle service availability'
                      : 'Sign in with Google to toggle service status'
                  }
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    service.isEnabled
                      ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {service.isEnabled ? 'Active' : 'Paused'}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Omnichannel Commerce & Payout Modules + Digital Wallet Action */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">
            8 Integrated Commerce, Logistics & Growth Engines
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Unified backend workflows shared across Flutter mobile and web ERP portals
          </p>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {COMMERCE_MODULES.map((mod) => {
              const Icon = mod.icon;
              return (
                <div
                  key={mod.name}
                  className="flex items-start gap-3 border-b border-slate-100 pb-3.5"
                >
                  <div className="rounded-lg bg-[#5B14B8]/8 p-2 text-[#5B14B8] shrink-0">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{mod.name}</p>
                    <p className="mt-0.5 text-xs text-slate-600">{mod.detail}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Digital Wallet, Referral & Affiliate Payout
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Disburse real-time wallet credits or referral bonuses to your workspace ledger
          </p>

          <form onSubmit={handleWalletSubmit} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Stakeholder Account
              </label>
              <select
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
              >
                {snapshot.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.role} · Wallet {formatInr(u.walletBalanceInr)})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Transaction Type
                </label>
                <select
                  value={txType}
                  onChange={(e) => setTxType(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                >
                  <option value="Digital Wallet Top-Up">Digital Wallet Top-Up</option>
                  <option value="Referral Bonus">Referral Bonus</option>
                  <option value="Affiliate Payout">Affiliate Payout</option>
                  <option value="Commission Payout">Commission Payout</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Amount (INR)
                </label>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={amountInr}
                  onChange={(e) => setAmountInr(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!isAuthenticated || submittingTx}
              className="w-full rounded-lg bg-[#FF6B00] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#E05E00] transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submittingTx
                ? 'Recording Settlement...'
                : isAuthenticated
                  ? 'Settle Payout Transaction'
                  : 'Sign In to Settle Payout'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-4 space-y-2.5">
            <p className="text-xs font-medium text-slate-500">Latest Payouts</p>
            {snapshot.payoutTransactions.slice(0, 3).map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between text-xs"
              >
                <div className="truncate pr-2">
                  <span className="font-medium text-slate-800">{tx.recipientName}</span>
                  <span className="text-slate-500"> · {tx.txType}</span>
                </div>
                <span className="font-mono font-medium text-slate-900 tabular-nums shrink-0">
                  {formatInr(tx.amountInr)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Department Service Expense Thresholds & Budget Overrun Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Department Service Expense Thresholds & Budget Alerts
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Configure monthly expense limits per department; overruns trigger real-time toast and overview alerts
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setDraftThresholds({});
              onResetDepartmentThresholds();
            }}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Reset Default Thresholds
          </button>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4">Department</th>
                <th className="py-2.5 pr-4 text-right">Service Expense</th>
                <th className="py-2.5 pr-4 text-right">Configured Threshold (INR)</th>
                <th className="py-2.5 pr-4 text-right">Utilization</th>
                <th className="py-2.5 pr-4">State</th>
                <th className="py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {departmentBudgets.map((dept) => {
                const draftVal =
                  draftThresholds[dept.department] ?? String(dept.thresholdInr);
                const nearLimit = !dept.isOverrun && dept.utilizationPct >= 85;
                return (
                  <tr key={dept.department} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4">
                      <div className="text-xs font-semibold text-slate-900">
                        {dept.department}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {dept.serviceNames.join(', ')}
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatInr(dept.totalExpenseInr)}
                    </td>
                    <td className="py-3 pr-4 text-right whitespace-nowrap">
                      <input
                        type="number"
                        min={1000}
                        step={5000}
                        aria-label={`Budget threshold for ${dept.department}`}
                        value={draftVal}
                        onChange={(e) =>
                          setDraftThresholds((prev) => ({
                            ...prev,
                            [dept.department]: e.target.value,
                          }))
                        }
                        className="w-32 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-right font-mono text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                      />
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <span
                        className={
                          dept.isOverrun
                            ? 'font-semibold text-red-700'
                            : nearLimit
                              ? 'font-semibold text-amber-700'
                              : 'text-slate-700'
                        }
                      >
                        {dept.utilizationPct}%
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-xs font-medium whitespace-nowrap">
                      {dept.isOverrun ? (
                        <span className="text-red-700">
                          Overrun (+{formatInr(dept.overrunInr)})
                        </span>
                      ) : nearLimit ? (
                        <span className="text-amber-700">Near Limit</span>
                      ) : (
                        <span className="text-emerald-700">Within Budget</span>
                      )}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          handleThresholdSave(dept.department, dept.thresholdInr)
                        }
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-800 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer"
                      >
                        {savedDeptNotice === dept.department ? 'Saved' : 'Save Limit'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
