import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileText, Mail, Printer, Search } from 'lucide-react';
import type { DashboardSnapshot, InvoiceRecord } from '../types/erp.ts';
import { ALL_ERP_ROLES, FULFILLMENT_CHANNELS } from '../types/erp.ts';
import {
  downloadExecutiveSummaryPdf,
  downloadInvoiceLedgerPdf,
  downloadInvoicePdf,
} from '../lib/pdfExport.ts';
import { ThermalPackingSlipModal } from './ThermalPackingSlipModal.tsx';

interface BillingViewProps {
  snapshot: DashboardSnapshot;
  defaultServiceType?: string;
  externalSearchQuery?: string;
  onCreateInvoice: (payload: {
    userId: number | null;
    customerName: string;
    dealerTier: string;
    serviceType: string;
    fulfillmentChannel: string;
    subtotalInr: number;
    commissionPct: number;
    status: string;
  }) => Promise<void>;
  onUpdateInvoiceStatus: (invoiceId: number, status: 'Paid' | 'Pending' | 'Overdue') => Promise<void>;
  onRecordPackingSlips?: (payload: {
    paperFormat: '4x6' | '80mm';
    blindSlip: boolean;
    slips: Array<{
      invoiceId: number;
      invoiceNumber: string;
      customerName: string;
      totalUnits: number;
    }>;
  }) => Promise<void>;
  onEmailInvoice?: (invoice: InvoiceRecord) => void;
  isAuthenticated: boolean;
}

function formatInr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function BillingView({
  snapshot,
  defaultServiceType,
  externalSearchQuery,
  onCreateInvoice,
  onUpdateInvoiceStatus,
  onRecordPackingSlips,
  onEmailInvoice,
  isAuthenticated,
}: BillingViewProps) {
  const [statusFilter, setStatusFilter] = useState('All');
  const [dealerTierFilter, setDealerTierFilter] = useState('All');
  const [invoiceSearch, setInvoiceSearch] = useState(externalSearchQuery || '');
  const [selectedUserId, setSelectedUserId] = useState<number>(
    snapshot.users[3]?.id ?? snapshot.users[0]?.id ?? 1,
  );
  const [customerName, setCustomerName] = useState('');
  const [serviceType, setServiceType] = useState(
    defaultServiceType || snapshot.servicesCatalog[0]?.name || 'Offline Shopping',
  );
  const [fulfillmentChannel, setFulfillmentChannel] = useState<string>(
    FULFILLMENT_CHANNELS[0],
  );
  const [subtotalInr, setSubtotalInr] = useState('45000');
  const [invoiceStatus, setInvoiceStatus] = useState<'Paid' | 'Pending'>('Paid');
  const [submitting, setSubmitting] = useState(false);
  const [exportedJustNow, setExportedJustNow] = useState(false);
  const [ledgerExportedJustNow, setLedgerExportedJustNow] = useState(false);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);
  const [packingSlipInvoices, setPackingSlipInvoices] = useState<InvoiceRecord[]>([]);
  const [packingSlipModalOpen, setPackingSlipModalOpen] = useState(false);

  const handleExportSummaryPdf = () => {
    downloadExecutiveSummaryPdf(snapshot, statusFilter);
    setExportedJustNow(true);
    setTimeout(() => setExportedJustNow(false), 2400);
  };

  useEffect(() => {
    if (defaultServiceType) {
      setServiceType(defaultServiceType);
    }
  }, [defaultServiceType]);

  useEffect(() => {
    if (externalSearchQuery !== undefined) {
      setInvoiceSearch(externalSearchQuery);
      setStatusFilter('All');
    }
  }, [externalSearchQuery]);

  const selectedService = snapshot.servicesCatalog.find(
    (s) => s.name === serviceType,
  );
  const selectedUser = snapshot.users.find((u) => u.id === selectedUserId);
  const subtotalNum = Math.max(0, Number(subtotalInr) || 0);
  const gstNum = Math.round(subtotalNum * 0.18);
  const commissionPct = selectedService?.commissionPct ?? 10;
  const commissionNum = Math.round((subtotalNum * commissionPct) / 100);
  const grandTotalNum = subtotalNum + gstNum;

  const dealerTierOptions = useMemo(() => {
    const seen = new Set<string>(ALL_ERP_ROLES);
    for (const inv of snapshot.invoices) {
      if (inv.dealerTier) {
        seen.add(inv.dealerTier);
      }
    }
    return Array.from(seen);
  }, [snapshot.invoices]);

  const filteredInvoices = useMemo(() => {
    return snapshot.invoices.filter((inv) => {
      const matchesStatus = statusFilter === 'All' || inv.status === statusFilter;
      if (!matchesStatus) return false;
      const matchesTier =
        dealerTierFilter === 'All' || inv.dealerTier === dealerTierFilter;
      if (!matchesTier) return false;
      const q = invoiceSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.serviceType.toLowerCase().includes(q) ||
        inv.dealerTier.toLowerCase().includes(q)
      );
    });
  }, [snapshot.invoices, statusFilter, dealerTierFilter, invoiceSearch]);

  const filteredTotals = useMemo(() => {
    return filteredInvoices.reduce(
      (acc, inv) => {
        acc.subtotal += inv.subtotalInr;
        acc.tax += inv.taxAmountInr;
        acc.commission += inv.commissionInr;
        acc.total += inv.totalAmountInr;
        return acc;
      },
      { subtotal: 0, tax: 0, commission: 0, total: 0 },
    );
  }, [filteredInvoices]);

  const handleExportInvoicesPdf = () => {
    downloadInvoiceLedgerPdf(filteredInvoices, {
      statusFilter,
      dealerTierFilter,
      searchQuery: invoiceSearch,
    });
    setLedgerExportedJustNow(true);
    setTimeout(() => setLedgerExportedJustNow(false), 2400);
  };

  const resetLedgerFilters = () => {
    setStatusFilter('All');
    setDealerTierFilter('All');
    setInvoiceSearch('');
  };

  const selectedInvoiceIdSet = useMemo(
    () => new Set(selectedInvoiceIds),
    [selectedInvoiceIds],
  );

  const selectedInvoices = useMemo(
    () => snapshot.invoices.filter((inv) => selectedInvoiceIdSet.has(inv.id)),
    [snapshot.invoices, selectedInvoiceIdSet],
  );

  const allVisibleSelected =
    filteredInvoices.length > 0 &&
    filteredInvoices.every((inv) => selectedInvoiceIdSet.has(inv.id));

  const toggleSelectInvoice = (invoiceId: number) => {
    setSelectedInvoiceIds((curr) =>
      curr.includes(invoiceId)
        ? curr.filter((id) => id !== invoiceId)
        : [...curr, invoiceId],
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredInvoices.map((inv) => inv.id);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedInvoiceIds((curr) => curr.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedInvoiceIds((curr) => Array.from(new Set([...curr, ...visibleIds])));
    }
  };

  const handleOpenSelectedPackingSlips = () => {
    if (selectedInvoices.length === 0) return;
    setPackingSlipInvoices(selectedInvoices);
    setPackingSlipModalOpen(true);
  };

  const handleOpenSinglePackingSlip = (invoice: InvoiceRecord) => {
    setPackingSlipInvoices([invoice]);
    setPackingSlipModalOpen(true);
  };

  const slipCountByInvoiceId = useMemo(() => {
    const counts = new Map<number, number>();
    for (const dispatch of snapshot.packingSlipDispatches ?? []) {
      counts.set(dispatch.invoiceId, (counts.get(dispatch.invoiceId) ?? 0) + 1);
    }
    return counts;
  }, [snapshot.packingSlipDispatches]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser && !customerName.trim()) return;
    setSubmitting(true);
    try {
      await onCreateInvoice({
        userId: selectedUser?.id ?? null,
        customerName: customerName.trim() || selectedUser?.fullName || 'JanBazar Partner',
        dealerTier: selectedUser?.role || 'State Dealer',
        serviceType,
        fulfillmentChannel,
        subtotalInr: Math.max(100, subtotalNum),
        commissionPct,
        status: invoiceStatus,
      });
      setCustomerName('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Automated GST & 6-Tier Commission Workflow · PDF Invoice Export
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Automated Billing & Financial Invoices
          </h1>
        </div>
        <button
          type="button"
          onClick={handleExportSummaryPdf}
          className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A0D9E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-4 w-4" />
          {exportedJustNow ? 'Summary PDF Downloaded' : 'Export PDF Summary'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Automated Invoice Generator */}
        <form
          onSubmit={handleGenerate}
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Generate Automated Invoice
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Computes 18% GST and dispatches tier commission payout automatically
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Assigned Stakeholder / Dealer
            </label>
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
            >
              {snapshot.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} · {u.role} (Tier {u.tierLevel})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Billed Store / Business Name
            </label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={selectedUser?.fullName || 'Enter merchant or client name'}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Service Vertical
              </label>
              <select
                value={serviceType}
                onChange={(e) => setServiceType(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
              >
                {snapshot.servicesCatalog.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name} ({s.commissionPct}%)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Fulfillment Channel
              </label>
              <select
                value={fulfillmentChannel}
                onChange={(e) => setFulfillmentChannel(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
              >
                {FULFILLMENT_CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    {ch}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Subtotal (INR)
              </label>
              <input
                type="number"
                min={100}
                value={subtotalInr}
                onChange={(e) => setSubtotalInr(e.target.value)}
                required
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Initial Status
              </label>
              <select
                value={invoiceStatus}
                onChange={(e) =>
                  setInvoiceStatus(e.target.value as 'Paid' | 'Pending')
                }
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
              >
                <option value="Paid">Paid</option>
                <option value="Pending">Pending</option>
              </select>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-2 text-xs">
            <div className="flex justify-between text-slate-600">
              <span>GST (18% Automated Tax)</span>
              <span className="font-mono tabular-nums">{formatInr(gstNum)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Tier Commission Pool ({commissionPct}%)</span>
              <span className="font-mono tabular-nums text-[#FF6B00]">
                {formatInr(commissionNum)}
              </span>
            </div>
            <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1 border-t border-slate-100">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatInr(grandTotalNum)}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={!isAuthenticated || submitting}
            className="w-full rounded-lg bg-[#5B14B8] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {submitting
              ? 'Creating Invoice...'
              : isAuthenticated
                ? 'Issue Automated Invoice'
                : 'Sign In to Issue Invoice'}
          </button>
        </form>

        {/* Right: Invoice Ledger & PDF Export */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 flex flex-col">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Invoice & Tax Ledger
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Filter by status or dealer tier, then export the formatted invoice ledger PDF
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {['All', 'Paid', 'Pending', 'Overdue'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleOpenSelectedPackingSlips}
                disabled={selectedInvoices.length === 0}
                title={
                  selectedInvoices.length === 0
                    ? 'Select one or more invoices below to generate thermal packing slips'
                    : `Generate thermal packing slips for ${selectedInvoices.length} selected invoice(s)`
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                {selectedInvoices.length > 0
                  ? `Packing Slip (${selectedInvoices.length})`
                  : 'Packing Slip'}
              </button>

              <button
                type="button"
                onClick={handleExportInvoicesPdf}
                disabled={filteredInvoices.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#5B14B8] bg-[#5B14B8]/5 px-3 py-1.5 text-xs font-medium text-[#5B14B8] hover:bg-[#5B14B8] hover:text-white transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                {ledgerExportedJustNow ? 'Invoices PDF Exported' : 'Export Invoices PDF'}
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="relative sm:col-span-7">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                placeholder="Filter invoices by number, stakeholder, or service..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-5">
              <select
                aria-label="Filter by dealer tier"
                value={dealerTierFilter}
                onChange={(e) => setDealerTierFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
              >
                <option value="All">All Dealer Tiers</option>
                {dealerTierOptions.map((tier) => (
                  <option key={tier} value={tier}>
                    {tier}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Filtered Total Summary Strip */}
          <div className="mt-4 grid grid-cols-2 gap-3 border-y border-slate-200 bg-slate-50/70 px-3 py-2.5 sm:grid-cols-5">
            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Matching
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {filteredInvoices.length} / {snapshot.invoices.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Subtotal
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {formatInr(filteredTotals.subtotal)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500">
                GST (18%)
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                {formatInr(filteredTotals.tax)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Commission
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-[#FF6B00] tabular-nums whitespace-nowrap">
                {formatInr(filteredTotals.commission)}
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <div className="text-[11px] font-medium text-slate-500">
                Grand Total
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-[#5B14B8] tabular-nums whitespace-nowrap">
                {formatInr(filteredTotals.total)}
              </div>
            </div>
          </div>

          {selectedInvoices.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="font-medium text-slate-700">
                <strong className="font-semibold text-slate-900">
                  {selectedInvoices.length}
                </strong>{' '}
                {selectedInvoices.length === 1 ? 'invoice' : 'invoices'} selected for thermal warehouse packing slips
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleOpenSelectedPackingSlips}
                  className="inline-flex items-center gap-1 font-semibold text-[#5B14B8] hover:underline cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Generate Thermal Packing Slips
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedInvoiceIds([])}
                  className="text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="mt-4 overflow-x-auto">
            {filteredInvoices.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-slate-700">
                  No invoices match the selected filters
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Adjust the status, dealer tier, or search query to view matching invoices.
                </p>
                <button
                  type="button"
                  onClick={resetLedgerFilters}
                  className="mt-3 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] transition-colors cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 pr-2.5 w-7">
                      <input
                        type="checkbox"
                        aria-label="Select all visible invoices for packing slips"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-[#5B14B8] focus:ring-[#5B14B8] cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 pr-3">Invoice</th>
                    <th className="py-2.5 pr-3">Stakeholder</th>
                    <th className="py-2.5 pr-3 text-right">Commission</th>
                    <th className="py-2.5 pr-3 text-right">Total</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 text-right">Docs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredInvoices.map((inv: InvoiceRecord) => {
                    const isSelected = selectedInvoiceIdSet.has(inv.id);
                    return (
                      <tr
                        key={inv.id}
                        className={
                          isSelected
                            ? 'bg-[#5B14B8]/[0.04] hover:bg-[#5B14B8]/[0.07]'
                            : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-3 pr-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Select invoice ${inv.invoiceNumber} for packing slip`}
                            checked={isSelected}
                            onChange={() => toggleSelectInvoice(inv.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-[#5B14B8] focus:ring-[#5B14B8] cursor-pointer"
                          />
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                            {inv.invoiceNumber}
                          </div>
                          <div className="text-[11px] text-slate-500 whitespace-nowrap">
                            {inv.serviceType}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="text-xs font-medium text-slate-900">
                            {inv.customerName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {inv.dealerTier} · {inv.fulfillmentChannel}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono text-xs text-[#FF6B00] tabular-nums whitespace-nowrap">
                          {formatInr(inv.commissionInr)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatInr(inv.totalAmountInr)}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <select
                            aria-label={`Invoice status for ${inv.invoiceNumber}`}
                            disabled={!isAuthenticated}
                            value={inv.status}
                            onChange={(e) =>
                              onUpdateInvoiceStatus(
                                inv.id,
                                e.target.value as 'Paid' | 'Pending' | 'Overdue',
                              )
                            }
                            className={`rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium focus:outline-none disabled:opacity-60 ${
                              inv.status === 'Paid'
                                ? 'text-emerald-700'
                                : inv.status === 'Pending'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }`}
                          >
                            <option value="Paid">Paid</option>
                            <option value="Pending">Pending</option>
                            <option value="Overdue">Overdue</option>
                          </select>
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenSinglePackingSlip(inv)}
                              title={`Print thermal packing slip for ${inv.invoiceNumber}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:border-slate-900 hover:text-slate-900 cursor-pointer"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              {slipCountByInvoiceId.get(inv.id)
                                ? `Slip (${slipCountByInvoiceId.get(inv.id)})`
                                : 'Slip'}
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadInvoicePdf(inv)}
                              title={`Download GST invoice PDF for ${inv.invoiceNumber}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              PDF
                            </button>
                            {onEmailInvoice && (
                              <button
                                type="button"
                                onClick={() => onEmailInvoice(inv)}
                                title={`Email GST invoice ${inv.invoiceNumber} via Gmail`}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:border-[#FF6B00] hover:text-[#FF6B00] cursor-pointer"
                              >
                                <Mail className="h-3.5 w-3.5" />
                                Email
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <ThermalPackingSlipModal
        isOpen={packingSlipModalOpen}
        invoices={packingSlipInvoices}
        snapshot={snapshot}
        onClose={() => setPackingSlipModalOpen(false)}
        onRecordPackingSlips={isAuthenticated ? onRecordPackingSlips : undefined}
      />
    </div>
  );
}
