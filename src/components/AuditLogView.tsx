import { useState } from 'react';
import { Download, Search, ShieldCheck } from 'lucide-react';
import type { AuditLogRecord, DashboardSnapshot } from '../types/erp.ts';

interface AuditLogViewProps {
  snapshot: DashboardSnapshot;
}

const ENTITY_FILTERS = [
  'All',
  'Inventory',
  'Billing',
  'RBAC',
  'Pricing Plan',
  'Service',
  'Wallet',
] as const;

export function AuditLogView({ snapshot }: AuditLogViewProps) {
  const [entityFilter, setEntityFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const logs = snapshot.auditLogs ?? [];

  const filteredLogs = logs.filter((entry) => {
    const matchesEntity =
      entityFilter === 'All' || entry.entityType === entityFilter;
    if (!matchesEntity) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.actorEmail.toLowerCase().includes(q) ||
      entry.actionType.toLowerCase().includes(q) ||
      entry.entityRef.toLowerCase().includes(q) ||
      entry.summary.toLowerCase().includes(q)
    );
  });

  const handleDownloadCsv = () => {
    const headers = [
      'Timestamp',
      'Actor Email',
      'Action Type',
      'Entity Category',
      'Entity Reference',
      'Summary',
    ];
    const escapeCsv = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = filteredLogs.map((entry) => [
      new Date(entry.createdAt).toISOString(),
      entry.actorEmail,
      entry.actionType,
      entry.entityType,
      entry.entityRef,
      entry.summary,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => escapeCsv(String(cell))).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `janbazar-audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const countByEntity = (type: string) =>
    logs.filter((entry) => entry.entityType === type).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Immutable Event Ledger · Authenticated Attribution
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Administrative Audit Trail & Security Log
          </h1>
        </div>
        <button
          type="button"
          onClick={handleDownloadCsv}
          disabled={filteredLogs.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-4 w-4" />
          Export Audit CSV
        </button>
      </div>

      {/* 4-Column Audit Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Recorded Events</span>
            <ShieldCheck className="h-4 w-4 text-[#5B14B8]" />
          </div>
          <p className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {logs.length}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Verified administrative mutations
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Inventory & SKU Events</p>
          <p className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {countByEntity('Inventory')}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Stock adjustments & SKU registrations
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">RBAC & Plan Changes</p>
          <p className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {countByEntity('RBAC') + countByEntity('Pricing Plan')}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Tier assignments & permission edits
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Billing & Wallet Events</p>
          <p className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {countByEntity('Billing') + countByEntity('Wallet')}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Invoices issued & payouts settled
          </p>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search actor email, SKU, invoice, or summary..."
            className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto">
          {ENTITY_FILTERS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setEntityFilter(opt)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                entityFilter === opt
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      {/* Chronological Audit Trail Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Action · Category</th>
                <th className="py-3 px-4">Target Ref</th>
                <th className="py-3 px-4">Change Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    No administrative audit events match the active filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((entry: AuditLogRecord) => {
                  const dt = new Date(entry.createdAt);
                  const formattedTime = Number.isNaN(dt.getTime())
                    ? entry.createdAt
                    : dt.toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formattedTime}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 whitespace-nowrap">
                        {entry.actorEmail}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className="font-semibold text-slate-900">
                          {entry.actionType}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span className="text-[#5B14B8] font-medium">
                          {entry.entityType}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-800 whitespace-nowrap">
                        {entry.entityRef}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 leading-relaxed min-w-[260px]">
                        {entry.summary}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
