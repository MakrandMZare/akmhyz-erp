import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Plus, QrCode, Search, X } from 'lucide-react';
import QRCode from 'qrcode';
import type { DashboardSnapshot, InventoryItem } from '../types/erp.ts';

interface InventoryViewProps {
  snapshot: DashboardSnapshot;
  externalSearchQuery?: string;
  openAddFormSignal?: number;
  onAdjustStock: (itemId: number, delta: number) => Promise<void>;
  onCreateSku: (payload: {
    sku: string;
    name: string;
    category: string;
    warehouse: string;
    fulfillmentChannel: string;
    stockQty: number;
    reorderThreshold: number;
    unitPriceInr: number;
    tierPriceInr: number;
  }) => Promise<void>;
  isAuthenticated: boolean;
}

function formatInr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

function buildQrPayload(item: InventoryItem, mode: 'json' | 'sku'): string {
  if (mode === 'sku') {
    return item.sku;
  }
  return JSON.stringify({
    erp: 'JanBazar',
    sku: item.sku,
    name: item.name,
    category: item.category,
    warehouse: item.warehouse,
    channel: item.fulfillmentChannel,
    qty: item.stockQty,
    reorder: item.reorderThreshold,
    dealerInr: item.tierPriceInr,
    mrpInr: item.unitPriceInr,
  });
}

export function InventoryView({
  snapshot,
  externalSearchQuery,
  openAddFormSignal,
  onAdjustStock,
  onCreateSku,
  isAuthenticated,
}: InventoryViewProps) {
  const [search, setSearch] = useState(externalSearchQuery || '');
  const [channelFilter, setChannelFilter] = useState('All');
  const [showAddForm, setShowAddForm] = useState(Boolean(openAddFormSignal));

  // QR Warehouse Scanning Modal state
  const [qrItemId, setQrItemId] = useState<number | null>(null);
  const [qrMode, setQrMode] = useState<'json' | 'sku'>('json');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string>('');
  const [copiedPayload, setCopiedPayload] = useState(false);

  useEffect(() => {
    if (externalSearchQuery !== undefined) {
      setSearch(externalSearchQuery);
      setChannelFilter('All');
    }
  }, [externalSearchQuery]);

  useEffect(() => {
    if (openAddFormSignal && openAddFormSignal > 0) {
      setShowAddForm(true);
    }
  }, [openAddFormSignal]);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Retail Hardware');
  const [warehouse, setWarehouse] = useState('Pune Central Hub');
  const [fulfillmentChannel, setFulfillmentChannel] = useState('Online Shopping');
  const [stockQty, setStockQty] = useState('45');
  const [reorderThreshold, setReorderThreshold] = useState('20');
  const [unitPriceInr, setUnitPriceInr] = useState('4500');
  const [tierPriceInr, setTierPriceInr] = useState('3600');
  const [submitting, setSubmitting] = useState(false);

  const filterOptions = [
    'All',
    'Low Stock Only',
    'Offline Shopping',
    'Online Shopping',
    'Direct Shipping',
    'Warehouse Pickup',
  ];

  const filtered = snapshot.inventoryItems.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.sku.toLowerCase().includes(search.toLowerCase()) ||
      item.warehouse.toLowerCase().includes(search.toLowerCase());

    if (!matchesSearch) return false;
    if (channelFilter === 'All') return true;
    if (channelFilter === 'Low Stock Only') {
      return item.stockQty <= item.reorderThreshold;
    }
    return item.fulfillmentChannel === channelFilter;
  });

  const selectedQrItem = useMemo(
    () => snapshot.inventoryItems.find((item) => item.id === qrItemId) ?? null,
    [snapshot.inventoryItems, qrItemId],
  );

  const qrPayload = useMemo(() => {
    if (!selectedQrItem) return '';
    return buildQrPayload(selectedQrItem, qrMode);
  }, [selectedQrItem, qrMode]);

  useEffect(() => {
    if (!selectedQrItem || !qrPayload) {
      setQrDataUrl('');
      setQrError('');
      return;
    }

    let cancelled = false;
    setQrError('');

    QRCode.toDataURL(qrPayload, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrError('Unable to encode QR payload for this SKU.');
          setQrDataUrl('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedQrItem, qrPayload]);

  useEffect(() => {
    if (!selectedQrItem) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setQrItemId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedQrItem]);

  const handleOpenScanner = () => {
    const fallbackItem = filtered[0] ?? snapshot.inventoryItems[0];
    if (fallbackItem) {
      setQrItemId(fallbackItem.id);
    }
  };

  const handleCopyPayload = async () => {
    if (!qrPayload) return;
    try {
      await navigator.clipboard.writeText(qrPayload);
      setCopiedPayload(true);
      setTimeout(() => setCopiedPayload(false), 2000);
    } catch {
      setCopiedPayload(false);
    }
  };

  const handleDownloadLabel = () => {
    if (!selectedQrItem || !qrDataUrl) return;

    const canvas = document.createElement('canvas');
    const width = 560;
    const height = 340;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // White printable warehouse sticker surface
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, width - 24, height - 24);

    // Header brand strip
    ctx.fillStyle = '#5B14B8';
    ctx.fillRect(12, 12, width - 24, 44);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('JANBAZAR WAREHOUSE SKU LABEL', 28, 40);

    const qrImg = new Image();
    qrImg.onload = () => {
      ctx.drawImage(qrImg, 28, 76, 224, 224);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 22px monospace';
      ctx.fillText(selectedQrItem.sku, 272, 108);

      ctx.font = 'bold 15px sans-serif';
      const titleLine =
        selectedQrItem.name.length > 26
          ? `${selectedQrItem.name.slice(0, 26)}...`
          : selectedQrItem.name;
      ctx.fillText(titleLine, 272, 138);

      ctx.fillStyle = '#475569';
      ctx.font = '13px sans-serif';
      ctx.fillText(`Hub: ${selectedQrItem.warehouse}`, 272, 174);
      ctx.fillText(`Channel: ${selectedQrItem.fulfillmentChannel}`, 272, 198);
      ctx.fillText(`Category: ${selectedQrItem.category}`, 272, 222);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(
        `Stock: ${selectedQrItem.stockQty} (Min ${selectedQrItem.reorderThreshold})`,
        272,
        258,
      );
      ctx.fillText(
        `Dealer: Rs.${selectedQrItem.tierPriceInr.toLocaleString('en-IN')}`,
        272,
        282,
      );

      const link = document.createElement('a');
      link.download = `janbazar-qr-${selectedQrItem.sku.toLowerCase()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    };
    qrImg.src = qrDataUrl;
  };

  const handleAddSku = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onCreateSku({
        sku,
        name,
        category,
        warehouse,
        fulfillmentChannel,
        stockQty: Number(stockQty) || 0,
        reorderThreshold: Number(reorderThreshold) || 20,
        unitPriceInr: Number(unitPriceInr) || 1000,
        tierPriceInr: Number(tierPriceInr) || 850,
      });
      setSku('');
      setName('');
      setShowAddForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Multi-Warehouse Stock Control · Real-Time Reorder Thresholds
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Inventory Tracking & Stock Alerts
          </h1>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={snapshot.inventoryItems.length === 0}
            onClick={handleOpenScanner}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <QrCode className="h-4 w-4" />
            SKU QR Generator
          </button>
          <button
            type="button"
            disabled={!isAuthenticated}
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {showAddForm ? 'Close SKU Form' : 'Add Inventory SKU'}
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddSku}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Register New Warehouse SKU
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">SKU Code</label>
              <input
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="JB-POS-909"
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">Product Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enterprise Bluetooth Barcode Printer"
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Category</label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Warehouse Hub</label>
              <input
                value={warehouse}
                onChange={(e) => setWarehouse(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Fulfillment Channel
              </label>
              <select
                value={fulfillmentChannel}
                onChange={(e) => setFulfillmentChannel(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#5B14B8] focus:outline-none"
              >
                <option value="Offline Shopping">Offline Shopping</option>
                <option value="Online Shopping">Online Shopping</option>
                <option value="Direct Shipping">Direct Shipping</option>
                <option value="Warehouse Pickup">Warehouse Pickup</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Initial Qty</label>
              <input
                type="number"
                min={0}
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Reorder Threshold
              </label>
              <input
                type="number"
                min={1}
                value={reorderThreshold}
                onChange={(e) => setReorderThreshold(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#5B14B8] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">MRP (INR)</label>
                <input
                  type="number"
                  min={1}
                  value={unitPriceInr}
                  onChange={(e) => setUnitPriceInr(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#5B14B8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Dealer (INR)</label>
                <input
                  type="number"
                  min={1}
                  value={tierPriceInr}
                  onChange={(e) => setTierPriceInr(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#5B14B8] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#5B14B8] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A0D9E] cursor-pointer"
            >
              {submitting ? 'Saving SKU...' : 'Save SKU'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, item name, or warehouse..."
            className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto">
          {filterOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setChannelFilter(opt)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                channelFilter === opt
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      {/* High-Density Inventory Data Grid */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">Product & Category</th>
                <th className="py-3 px-4">Warehouse & Channel</th>
                <th className="py-3 px-4 text-right">Dealer / MRP</th>
                <th className="py-3 px-4 text-right">On Hand</th>
                <th className="py-3 px-4">Stock State</th>
                <th className="py-3 px-4 text-right">Actions & QR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                    No inventory items match the selected filter.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const isLow = item.stockQty <= item.reorderThreshold;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                        {item.sku}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500">{item.category}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-xs font-medium text-slate-800">
                          {item.warehouse}
                        </div>
                        <div className="text-xs text-slate-500">
                          {item.fulfillmentChannel}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-slate-900">
                          {formatInr(item.tierPriceInr)}
                        </span>
                        <span className="text-slate-400">
                          {' '}
                          / {formatInr(item.unitPriceInr)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {item.stockQty} / min {item.reorderThreshold}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                        {isLow ? (
                          <span className="text-amber-700">Low Stock Alert</span>
                        ) : (
                          <span className="text-emerald-700">Nominal</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!isAuthenticated || item.stockQty === 0}
                            onClick={() => onAdjustStock(item.id, -1)}
                            className="rounded border border-slate-200 px-2 py-1 font-mono text-xs text-slate-700 hover:border-slate-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            -1
                          </button>
                          <button
                            type="button"
                            disabled={!isAuthenticated}
                            onClick={() => onAdjustStock(item.id, 10)}
                            className="rounded border border-slate-200 px-2 py-1 font-mono text-xs text-[#5B14B8] hover:border-[#5B14B8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            +10
                          </button>
                          <button
                            type="button"
                            onClick={() => setQrItemId(item.id)}
                            aria-label={`Generate QR code for ${item.sku}`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:bg-[#5B14B8]/5 hover:text-[#5B14B8] transition-colors cursor-pointer"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            QR
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Warehouse SKU QR Code Modal */}
      {selectedQrItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sku-qr-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setQrItemId(null)}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Warehouse Bin & Dispatch Scanning · {selectedQrItem.warehouse}
                </p>
                <h2
                  id="sku-qr-modal-title"
                  className="mt-0.5 text-lg font-bold text-slate-900"
                >
                  Warehouse SKU QR Label
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setQrItemId(null)}
                aria-label="Close QR modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Toolbar: SKU Switcher & Payload Format */}
            <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/70 px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <label
                  htmlFor="qr-sku-select"
                  className="text-xs font-medium text-slate-600 whitespace-nowrap"
                >
                  Selected SKU
                </label>
                <select
                  id="qr-sku-select"
                  value={selectedQrItem.id}
                  onChange={(e) => setQrItemId(Number(e.target.value))}
                  className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                >
                  {snapshot.inventoryItems.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.sku} · {inv.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setQrMode('json')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    qrMode === 'json'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Warehouse JSON
                </button>
                <button
                  type="button"
                  onClick={() => setQrMode('sku')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    qrMode === 'sku'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  SKU Code Only
                </button>
              </div>
            </div>

            {/* Modal Body: QR Code & SKU Telemetry */}
            <div className="grid grid-cols-1 gap-6 p-6 sm:grid-cols-12 sm:items-start">
              <div className="sm:col-span-5 flex flex-col items-center justify-center rounded-lg bg-slate-50/80 p-4">
                {qrError ? (
                  <p className="py-12 text-center text-xs text-red-600">{qrError}</p>
                ) : qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QR code for SKU ${selectedQrItem.sku}`}
                    className="h-52 w-52 bg-white p-1.5 object-contain"
                  />
                ) : (
                  <div className="h-52 w-52 animate-pulse rounded bg-slate-200" />
                )}
                <p className="mt-2.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {selectedQrItem.sku}
                </p>
              </div>

              <div className="sm:col-span-7 space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {selectedQrItem.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedQrItem.category} · {selectedQrItem.fulfillmentChannel}
                  </p>
                </div>

                <dl className="divide-y divide-slate-100 border-y border-slate-200 text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-slate-500">Warehouse Hub</dt>
                    <dd className="font-medium text-slate-900">
                      {selectedQrItem.warehouse}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-slate-500">Stock On Hand</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {selectedQrItem.stockQty} units · min {selectedQrItem.reorderThreshold}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-slate-500">Dealer / MRP Price</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatInr(selectedQrItem.tierPriceInr)} /{' '}
                      {formatInr(selectedQrItem.unitPriceInr)}
                    </dd>
                  </div>
                </dl>

                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1">
                    Encoded Scanner Payload
                  </p>
                  <pre className="max-h-24 overflow-auto rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] leading-relaxed text-slate-700 whitespace-pre-wrap break-all">
                    {qrPayload}
                  </pre>
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-6 py-3.5">
              <button
                type="button"
                onClick={handleCopyPayload}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
              >
                {copiedPayload ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copied Payload
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy Payload
                  </>
                )}
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setQrItemId(null)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={!qrDataUrl}
                  onClick={handleDownloadLabel}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download PNG Label
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

