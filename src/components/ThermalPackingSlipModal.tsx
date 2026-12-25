import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Eye, EyeOff, Printer, X } from 'lucide-react';
import type { DashboardSnapshot, InvoiceRecord } from '../types/erp.ts';
import {
  downloadThermalPackingSlipsPdf,
  type ThermalPaperFormat,
} from '../lib/pdfExport.ts';

interface ThermalPackingSlipModalProps {
  isOpen: boolean;
  invoices: InvoiceRecord[];
  snapshot: DashboardSnapshot;
  onClose: () => void;
  onRecordPackingSlips?: (payload: {
    paperFormat: ThermalPaperFormat;
    blindSlip: boolean;
    slips: Array<{
      invoiceId: number;
      invoiceNumber: string;
      customerName: string;
      totalUnits: number;
    }>;
  }) => Promise<void>;
}

interface SlipPickLine {
  sku: string;
  label: string;
  warehouse: string;
  qty: number;
}

function buildDeterministicBars(code: string): number[] {
  const bars: number[] = [];
  const seed = code.replace(/[^A-Z0-9]/gi, '') || 'JANBAZAR';
  for (let i = 0; i < 42; i++) {
    const ch = seed.charCodeAt(i % seed.length);
    const weight = ((ch * (i + 7) + i * 13) % 3) + 1;
    bars.push(weight);
  }
  return bars;
}

function getSlipPickLines(
  invoice: InvoiceRecord,
  snapshot: DashboardSnapshot,
): SlipPickLine[] {
  const channelMatches = snapshot.inventoryItems.filter(
    (item) =>
      item.fulfillmentChannel.toLowerCase() ===
      invoice.fulfillmentChannel.toLowerCase(),
  );
  const pool =
    channelMatches.length > 0 ? channelMatches : snapshot.inventoryItems;

  if (pool.length === 0) {
    return [
      {
        sku: `PKG-${invoice.id}`,
        label: `${invoice.serviceType} Fulfillment Carton`,
        warehouse: 'Central Dispatch Hub',
        qty: 1,
      },
    ];
  }

  const startIdx = invoice.id % pool.length;
  const picked: SlipPickLine[] = [];
  const count = Math.min(3, pool.length);
  for (let i = 0; i < count; i++) {
    const item = pool[(startIdx + i) % pool.length];
    const estimatedQty = Math.max(
      1,
      Math.min(12, Math.round(invoice.subtotalInr / Math.max(1000, item.tierPriceInr * 4))),
    );
    picked.push({
      sku: item.sku,
      label: item.name,
      warehouse: item.warehouse,
      qty: estimatedQty,
    });
  }
  return picked;
}

export function ThermalPackingSlipModal({
  isOpen,
  invoices,
  snapshot,
  onClose,
  onRecordPackingSlips,
}: ThermalPackingSlipModalProps) {
  const [paperFormat, setPaperFormat] = useState<ThermalPaperFormat>('4x6');
  const [blindSlip, setBlindSlip] = useState(true);
  const [qrMap, setQrMap] = useState<Record<number, string>>({});
  const [exportingPdf, setExportingPdf] = useState(false);

  const userById = useMemo(() => {
    const lookup = new Map<number, DashboardSnapshot['users'][number]>();
    snapshot.users.forEach((u) => lookup.set(u.id, u));
    return lookup;
  }, [snapshot.users]);

  useEffect(() => {
    if (!isOpen || invoices.length === 0) return;
    let cancelled = false;

    const generateAllQr = async () => {
      const entries: Record<number, string> = {};
      for (const inv of invoices) {
        const payload = `JANBAZAR|INV:${inv.invoiceNumber}|CUST:${inv.customerName}|TIER:${inv.dealerTier}|CH:${inv.fulfillmentChannel}|ST:${inv.status}`;
        try {
          entries[inv.id] = await QRCode.toDataURL(payload, {
            width: 140,
            margin: 1,
            color: { dark: '#000000', light: '#ffffff' },
          });
        } catch {
          // Ignore QR generation edge failure
        }
      }
      if (!cancelled) {
        setQrMap(entries);
      }
    };

    void generateAllQr();
    return () => {
      cancelled = true;
    };
  }, [isOpen, invoices]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || invoices.length === 0) return null;

  const buildSlipLogPayload = () => ({
    paperFormat,
    blindSlip,
    slips: invoices.map((inv) => {
      const lines = getSlipPickLines(inv, snapshot);
      const totalUnits = lines.reduce((sum, l) => sum + l.qty, 0);
      return {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName,
        totalUnits,
      };
    }),
  });

  const handlePrintThermal = () => {
    if (onRecordPackingSlips) {
      void onRecordPackingSlips(buildSlipLogPayload());
    }
    document.body.classList.add('printing-thermal-slip');
    const cleanup = () => {
      document.body.classList.remove('printing-thermal-slip');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Fallback cleanup in case afterprint doesn't fire in embedded iframes
    setTimeout(cleanup, 1500);
  };

  const handleDownloadThermalPdf = async () => {
    setExportingPdf(true);
    try {
      await downloadThermalPackingSlipsPdf(invoices, snapshot, {
        paperFormat,
        hidePricing: blindSlip,
      });
      if (onRecordPackingSlips) {
        void onRecordPackingSlips(buildSlipLogPayload());
      }
    } finally {
      setExportingPdf(false);
    }
  };

  const slipWidthClass =
    paperFormat === '4x6' ? 'w-[380px] max-w-full' : 'w-[304px] max-w-full';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="thermal-packing-slip-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Modal Control Header (hidden during print) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              203 DPI Monochrome Warehouse Thermal Output
            </p>
            <h2
              id="thermal-packing-slip-title"
              className="text-base font-bold text-slate-900"
            >
              Printable Packing Slips ({invoices.length}{' '}
              {invoices.length === 1 ? 'Invoice' : 'Invoices'})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setPaperFormat('4x6')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  paperFormat === '4x6'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                4×6&quot; Label (100×150mm)
              </button>
              <button
                type="button"
                onClick={() => setPaperFormat('80mm')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  paperFormat === '80mm'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                80mm Roll
              </button>
            </div>

            <button
              type="button"
              onClick={() => setBlindSlip((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400 cursor-pointer"
              title="Toggle whether invoice amounts appear on the warehouse packing slip"
            >
              {blindSlip ? (
                <EyeOff className="h-3.5 w-3.5 text-slate-600" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-[#5B14B8]" />
              )}
              {blindSlip ? 'Blind Slip (No Prices)' : 'Show Declared Value'}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close packing slip preview"
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Thermal Preview Canvas */}
        <div className="flex-1 overflow-y-auto bg-slate-200/75 p-6">
          <div className="thermal-print-root flex flex-col items-center gap-6">
            {invoices.map((inv, idx) => {
              const stakeholder = inv.userId ? userById.get(inv.userId) : undefined;
              const pickLines = getSlipPickLines(inv, snapshot);
              const totalUnits = pickLines.reduce((sum, l) => sum + l.qty, 0);
              const dispatchHub = pickLines[0]?.warehouse || 'Central Dispatch Hub';
              const bars = buildDeterministicBars(inv.invoiceNumber);
              const qrSrc = qrMap[inv.id];

              return (
                <article
                  key={inv.id}
                  className={`thermal-slip-page ${slipWidthClass} bg-white text-black font-mono border-2 border-black p-3.5 shadow-md`}
                >
                  {/* Top Banner */}
                  <div className="flex items-start justify-between border-b-2 border-black pb-2">
                    <div>
                      <div className="text-sm font-black tracking-tight uppercase">
                        JANBAZAR ERP
                      </div>
                      <div className="text-[10px] font-bold uppercase tracking-wider">
                        WAREHOUSE PACKING SLIP
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="inline-block border-2 border-black bg-black px-1.5 py-0.5 text-[10px] font-black text-white uppercase">
                        SLIP {idx + 1}/{invoices.length}
                      </div>
                      <div className="mt-0.5 text-[9px] font-bold">
                        {paperFormat === '4x6' ? '100×150MM' : '80MM ROLL'}
                      </div>
                    </div>
                  </div>

                  {/* Order Reference & QR Block */}
                  <div className="flex items-center justify-between gap-2 border-b-2 border-black py-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[9px] font-bold uppercase">
                        DISPATCH / INVOICE NO.
                      </div>
                      <div className="text-base font-black tracking-tight leading-none">
                        {inv.invoiceNumber}
                      </div>
                      <div className="pt-1 text-[10px] leading-tight">
                        <span className="font-bold">DATE:</span>{' '}
                        {new Date(inv.createdAt).toLocaleDateString('en-IN')}
                      </div>
                      <div className="text-[10px] leading-tight">
                        <span className="font-bold">CHANNEL:</span>{' '}
                        {inv.fulfillmentChannel.toUpperCase()}
                      </div>
                      <div className="text-[10px] leading-tight">
                        <span className="font-bold">STATUS:</span>{' '}
                        {inv.status.toUpperCase()}
                      </div>
                    </div>
                    {qrSrc && (
                      <img
                        src={qrSrc}
                        alt={`QR code for ${inv.invoiceNumber}`}
                        className="h-20 w-20 shrink-0 border border-black p-0.5"
                      />
                    )}
                  </div>

                  {/* Consignee / Ship To */}
                  <div className="border-b border-dashed border-black py-2 text-[10px] leading-snug">
                    <div className="flex items-center justify-between">
                      <span className="font-black uppercase">SHIP TO / CONSIGNEE</span>
                      <span className="border border-black px-1 text-[9px] font-bold uppercase">
                        {inv.dealerTier}
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-black uppercase">
                      {inv.customerName}
                    </div>
                    <div>
                      ZONE: {(stakeholder?.region || 'National Distribution Zone').toUpperCase()}
                    </div>
                    <div>
                      ORIGIN HUB: {dispatchHub.toUpperCase()}
                    </div>
                    <div>
                      VERTICAL: {inv.serviceType.toUpperCase()}
                    </div>
                  </div>

                  {/* Pick & Pack Manifest Table */}
                  <div className="border-b-2 border-black py-2">
                    <div className="flex items-center justify-between border-b border-black pb-1 text-[9px] font-black uppercase">
                      <span>CHK · SKU / ITEM DESCRIPTION</span>
                      <span>QTY</span>
                    </div>
                    <div className="divide-y divide-dashed divide-black">
                      {pickLines.map((line) => (
                        <div
                          key={`${inv.id}-${line.sku}`}
                          className="flex items-start justify-between gap-2 py-1.5 text-[10px]"
                        >
                          <div className="min-w-0">
                            <div className="font-black">
                              [ ] {line.sku}
                            </div>
                            <div className="text-[9px] leading-tight">
                              {line.label}
                            </div>
                            <div className="text-[8px] uppercase">
                              BIN: {line.warehouse}
                            </div>
                          </div>
                          <div className="shrink-0 text-xs font-black tabular-nums">
                            ×{line.qty}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between border-t border-black pt-1.5 text-[10px] font-black">
                      <span>TOTAL UNITS TO PACK: {totalUnits}</span>
                      <span>
                        {blindSlip
                          ? 'BLIND SLIP (NO PRICE)'
                          : `DECLARED: INR ${inv.totalAmountInr.toLocaleString('en-IN')}`}
                      </span>
                    </div>
                  </div>

                  {/* Warehouse Picker Verification */}
                  <div className="grid grid-cols-2 gap-2 border-b border-dashed border-black py-2 text-[9px] font-bold uppercase">
                    <div>PICKED BY: ____________</div>
                    <div>PACKED BY: ____________</div>
                    <div>CARTON: ___ OF ___</div>
                    <div>SEAL OK: [ ] YES  [ ] NO</div>
                  </div>

                  {/* Linear Barcode Strip */}
                  <div className="pt-2 text-center">
                    <div
                      className="mx-auto flex h-9 w-full max-w-[240px] items-stretch justify-center gap-[1.5px] bg-white px-1"
                      aria-hidden="true"
                    >
                      {bars.map((w, i) => (
                        <span
                          key={i}
                          className="inline-block bg-black"
                          style={{
                            width: `${w === 1 ? 1 : w === 2 ? 2 : 3}px`,
                          }}
                        />
                      ))}
                    </div>
                    <div className="mt-1 text-[9px] font-bold tracking-[0.2em]">
                      *{inv.invoiceNumber}*
                    </div>
                    <div className="mt-1 text-[8px] uppercase">
                      THERMAL DISPATCH COPY · VERIFY SEAL BEFORE HANDOVER
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        {/* Modal Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5">
          <p className="text-xs text-slate-500">
            Monochrome high-contrast layout optimized for Zebra, Rollo, TSC (4×6&quot;) and Epson/Star (80mm) thermal printers.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadThermalPdf}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:border-[#5B14B8] hover:text-[#5B14B8] transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingPdf
                ? 'Generating Thermal PDF...'
                : `Download ${paperFormat === '4x6' ? '4×6"' : '80mm'} PDF`}
            </button>
            <button
              type="button"
              onClick={handlePrintThermal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print {invoices.length === 1 ? 'Packing Slip' : `${invoices.length} Packing Slips`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
