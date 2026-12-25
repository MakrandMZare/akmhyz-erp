import { useEffect, useState } from 'react';
import { Check, Search, ShieldCheck } from 'lucide-react';
import type { DashboardSnapshot, PricingPlan, UserRecord } from '../types/erp.ts';
import { ALL_ERP_ROLES, DISTRIBUTION_TIERS } from '../types/erp.ts';

interface RbacPlansViewProps {
  snapshot: DashboardSnapshot;
  externalSearchQuery?: string;
  onUpdateUserRole: (
    userId: number,
    role: string,
    tierLevel: number,
    pricingPlanId: number | null,
    region: string,
  ) => Promise<void>;
  onUpdatePlanPermissions: (
    planId: number,
    permissionsJson: string,
    commissionRatePct: number,
  ) => Promise<void>;
  isAuthenticated: boolean;
}

const PERMISSION_KEYS = [
  { key: 'inventory_read', label: 'Inventory Read' },
  { key: 'inventory_write', label: 'Stock Adjustments' },
  { key: 'invoice_create', label: 'Automated Billing' },
  { key: 'payout_approve', label: 'Payout Approval' },
  { key: 'rbac_manage', label: 'RBAC Hierarchy Admin' },
  { key: 'pdf_export', label: 'PDF Report Export' },
  { key: 'ai_tools', label: 'Free AI Tools' },
] as const;

function formatInr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

function getTierForRole(role: string): number {
  const found = DISTRIBUTION_TIERS.find((t) =>
    (t.roles as readonly string[]).includes(role),
  );
  return found ? found.tier : 6;
}

export function RbacPlansView({
  snapshot,
  externalSearchQuery,
  onUpdateUserRole,
  onUpdatePlanPermissions,
  isAuthenticated,
}: RbacPlansViewProps) {
  const [roleFilter, setRoleFilter] = useState<string>('All');
  const [userSearch, setUserSearch] = useState<string>(externalSearchQuery || '');
  const [savingUserId, setSavingUserId] = useState<number | null>(null);
  const [savingPlanId, setSavingPlanId] = useState<number | null>(null);

  useEffect(() => {
    if (externalSearchQuery !== undefined) {
      setUserSearch(externalSearchQuery);
      setRoleFilter('All');
    }
  }, [externalSearchQuery]);

  const filteredUsers = snapshot.users.filter((u) => {
    const matchesRole = roleFilter === 'All' || u.role === roleFilter;
    if (!matchesRole) return false;
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      u.region.toLowerCase().includes(q) ||
      u.referralCode.toLowerCase().includes(q)
    );
  });

  const handleRoleChange = async (user: UserRecord, nextRole: string) => {
    setSavingUserId(user.id);
    try {
      const nextTier = getTierForRole(nextRole);
      await onUpdateUserRole(
        user.id,
        nextRole,
        nextTier,
        user.pricingPlanId,
        user.region,
      );
    } finally {
      setSavingUserId(null);
    }
  };

  const handlePlanAssign = async (user: UserRecord, nextPlanId: number) => {
    setSavingUserId(user.id);
    try {
      await onUpdateUserRole(
        user.id,
        user.role,
        user.tierLevel,
        nextPlanId,
        user.region,
      );
    } finally {
      setSavingUserId(null);
    }
  };

  const togglePermission = async (plan: PricingPlan, permKey: string) => {
    let parsed: Record<string, boolean> = {};
    try {
      parsed = JSON.parse(plan.permissionsJson);
    } catch {
      parsed = {};
    }
    parsed[permKey] = !parsed[permKey];
    setSavingPlanId(plan.id);
    try {
      await onUpdatePlanPermissions(
        plan.id,
        JSON.stringify(parsed),
        plan.commissionRatePct,
      );
    } finally {
      setSavingPlanId(null);
    }
  };

  return (
    <div className="space-y-10">
      <div className="border-b border-slate-200 pb-6">
        <p className="text-xs font-medium text-slate-500">
          11 Supply-Chain Roles · 6-Tier Commission Hierarchy · Custom Administrative Permissions
        </p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Role-Based Access Control & Tiered Pricing Plans
        </h1>
      </div>

      {/* 6-Tier Hierarchy Chain Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {DISTRIBUTION_TIERS.map((tier) => (
          <div
            key={tier.tier}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between text-xs font-mono text-slate-500">
              <span>TIER 0{tier.tier}</span>
              <span className="font-semibold text-[#FF6B00]">{tier.splitPct}% split</span>
            </div>
            <p className="mt-2 text-sm font-semibold text-slate-900">
              {tier.label.replace(`Tier ${tier.tier} · `, '')}
            </p>
            <p className="mt-1 text-xs text-slate-600">{tier.roles.join(', ')}</p>
          </div>
        ))}
      </div>

      {/* 11-Role Stakeholder RBAC Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Supply Chain Stakeholders & RBAC Assignments
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Reassign roles across all 11 hierarchy levels (Super Admin down to Premium Users)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search user, email, or code..."
                className="rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter stakeholders by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-[#5B14B8] focus:outline-none"
            >
              <option value="All">All 11 Roles ({snapshot.users.length})</option>
              {ALL_ERP_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4">Stakeholder</th>
                <th className="py-2.5 pr-4">Role Assignment</th>
                <th className="py-2.5 pr-4">Tier & Region</th>
                <th className="py-2.5 pr-4">Pricing Plan</th>
                <th className="py-2.5 pr-4 text-right">Wallet</th>
                <th className="py-2.5 text-right">Target Progress</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredUsers.map((u) => {
                const attainment =
                  u.monthlyTargetInr > 0
                    ? Math.min(
                        100,
                        Math.round((u.monthlyAchievedInr / u.monthlyTargetInr) * 100),
                      )
                    : 0;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-900">{u.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {u.email} · {u.referralCode}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <select
                        aria-label={`Role for ${u.fullName}`}
                        disabled={!isAuthenticated || savingUserId === u.id}
                        value={u.role}
                        onChange={(e) => handleRoleChange(u, e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#5B14B8] focus:outline-none disabled:opacity-60"
                      >
                        {ALL_ERP_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-600 whitespace-nowrap">
                      Tier {u.tierLevel} · {u.region}
                    </td>
                    <td className="py-3 pr-4">
                      <select
                        aria-label={`Plan for ${u.fullName}`}
                        disabled={!isAuthenticated || savingUserId === u.id}
                        value={u.pricingPlanId ?? ''}
                        onChange={(e) => handlePlanAssign(u, Number(e.target.value))}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#5B14B8] focus:outline-none disabled:opacity-60"
                      >
                        {snapshot.pricingPlans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatInr(u.walletBalanceInr)}
                    </td>
                    <td className="py-3 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {attainment}% ({formatInr(u.monthlyAchievedInr)})
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tiered Pricing Plans & Custom Administrative Permissions */}
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Tiered Pricing Plans & Custom Administrative Permissions
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Toggle granular capabilities per tier; updates sync immediately to your workspace
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
          {snapshot.pricingPlans.map((plan) => {
            let perms: Record<string, boolean> = {};
            try {
              perms = JSON.parse(plan.permissionsJson);
            } catch {
              perms = {};
            }

            return (
              <div
                key={plan.id}
                className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs font-medium text-[#5B14B8]">
                    {plan.targetAudience}
                  </p>
                  <h3 className="mt-1 text-lg font-bold text-slate-900">
                    {plan.name}
                  </h3>
                  <div className="mt-3 flex items-baseline gap-1">
                    <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                      {formatInr(plan.monthlyPriceInr)}
                    </span>
                    <span className="text-xs text-slate-500">/ month</span>
                  </div>

                  <div className="mt-4 border-y border-slate-100 py-3 grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="font-mono text-sm font-semibold text-[#FF6B00] tabular-nums">
                        {plan.commissionRatePct}%
                      </div>
                      <div className="text-[11px] text-slate-500">Commission</div>
                    </div>
                    <div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {plan.maxBranches}
                      </div>
                      <div className="text-[11px] text-slate-500">Branches</div>
                    </div>
                    <div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {plan.maxUsers}
                      </div>
                      <div className="text-[11px] text-slate-500">Seats</div>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {PERMISSION_KEYS.map((perm) => {
                      const active = Boolean(perms[perm.key]);
                      return (
                        <button
                          key={perm.key}
                          type="button"
                          disabled={!isAuthenticated || savingPlanId === plan.id}
                          onClick={() => togglePermission(plan, perm.key)}
                          className="w-full flex items-center justify-between text-left text-xs py-1 rounded hover:bg-slate-50 px-1.5 transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <span className="text-slate-700">{perm.label}</span>
                          <span
                            className={`inline-flex h-5 w-5 items-center justify-center rounded border ${
                              active
                                ? 'border-[#5B14B8] bg-[#5B14B8] text-white'
                                : 'border-slate-300 bg-white text-transparent'
                            }`}
                          >
                            <Check className="h-3 w-3" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
                  <ShieldCheck className="h-4 w-4 text-[#5B14B8]" />
                  <span>
                    {isAuthenticated
                      ? 'Click any permission to toggle live'
                      : 'Sign in with Google to modify permissions'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
