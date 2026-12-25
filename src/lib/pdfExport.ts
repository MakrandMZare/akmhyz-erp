import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { DashboardSnapshot, InvoiceRecord } from '../types/erp.ts';

function formatInrPlain(amount: number) {
  return `INR ${amount.toLocaleString('en-IN')}`;
}

export function downloadExecutiveSummaryPdf(
  snapshot: DashboardSnapshot,
  invoiceStatusFilter: string = 'All',
) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;

  const ensureSpace = (currentY: number, needed: number): number => {
    if (currentY + needed > pageHeight - 50) {
      doc.addPage();
      doc.setFillColor(91, 20, 184);
      doc.rect(0, 0, pageWidth, 28, 'F');
      doc.setFillColor(255, 107, 0);
      doc.rect(0, 28, pageWidth, 3, 'F');
      return 56;
    }
    return currentY;
  };

  // Brand header bar matching JanBazar logo royal violet & amber orange
  doc.setFillColor(91, 20, 184);
  doc.rect(0, 0, pageWidth, 86, 'F');
  doc.setFillColor(255, 107, 0);
  doc.rect(0, 86, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('JanBazar ERP - Financial, Invoice & Inventory Summary', margin, 40);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString('en-IN')} | Filter: ${invoiceStatusFilter} Invoices | 6-Tier Distribution`,
    margin,
    62,
  );

  const scopedInvoices =
    invoiceStatusFilter === 'All'
      ? snapshot.invoices
      : snapshot.invoices.filter((inv) => inv.status === invoiceStatusFilter);

  const totalRevenue = scopedInvoices.reduce((s, i) => s + i.totalAmountInr, 0);
  const totalTax = scopedInvoices.reduce((s, i) => s + i.taxAmountInr, 0);
  const totalCommission = scopedInvoices.reduce((s, i) => s + i.commissionInr, 0);
  const lowStockItems = snapshot.inventoryItems.filter(
    (item) => item.stockQty <= item.reorderThreshold,
  );
  const totalInventoryValuation = snapshot.inventoryItems.reduce(
    (s, item) => s + item.stockQty * item.tierPriceInr,
    0,
  );

  // 1. Summary KPI Strip
  let y = 118;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('1. Snapshot Financial & Inventory Valuation', margin, y);

  y += 14;
  doc.setFillColor(248, 249, 251);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 58, 4, 4, 'FD');

  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('SCOPED INVOICED REVENUE', margin + 14, y + 18);
  doc.text('18% GST COLLECTED', margin + 160, y + 18);
  doc.text('6-TIER COMMISSION POOL', margin + 290, y + 18);
  doc.text('INVENTORY VALUATION', margin + 420, y + 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(formatInrPlain(totalRevenue), margin + 14, y + 38);
  doc.text(formatInrPlain(totalTax), margin + 160, y + 38);
  doc.setTextColor(255, 107, 0);
  doc.text(formatInrPlain(totalCommission), margin + 290, y + 38);
  doc.setTextColor(91, 20, 184);
  doc.text(formatInrPlain(totalInventoryValuation), margin + 420, y + 38);

  // 2. Invoice Ledger Snapshot
  y += 84;
  y = ensureSpace(y, 80);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text(
    `2. Automated Invoice Snapshot (${scopedInvoices.length} Records · ${invoiceStatusFilter})`,
    margin,
    y,
  );

  y += 18;
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('INVOICE NO', margin, y);
  doc.text('STAKEHOLDER', margin + 95, y);
  doc.text('SERVICE / CHANNEL', margin + 240, y);
  doc.text('COMMISSION', margin + 375, y);
  doc.text('TOTAL', margin + 448, y);
  doc.text('STATUS', pageWidth - margin - 38, y);
  y += 6;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 15;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  if (scopedInvoices.length === 0) {
    doc.text('No invoices match the selected status filter.', margin, y);
    y += 18;
  } else {
    scopedInvoices.forEach((inv) => {
      y = ensureSpace(y, 20);
      doc.text(inv.invoiceNumber, margin, y);
      doc.text(inv.customerName.slice(0, 24), margin + 95, y);
      doc.text(`${inv.serviceType} · ${inv.fulfillmentChannel}`.slice(0, 24), margin + 240, y);
      doc.text(formatInrPlain(inv.commissionInr), margin + 375, y);
      doc.text(formatInrPlain(inv.totalAmountInr), margin + 448, y);
      doc.text(inv.status, pageWidth - margin - 38, y);
      y += 16;
    });
  }

  // 3. Inventory Snapshot & Reorder Alerts
  y += 22;
  y = ensureSpace(y, 80);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text(
    `3. Inventory Snapshot (${snapshot.inventoryItems.length} SKUs · ${lowStockItems.length} Low-Stock Alerts)`,
    margin,
    y,
  );

  y += 18;
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('SKU', margin, y);
  doc.text('PRODUCT NAME', margin + 80, y);
  doc.text('WAREHOUSE HUB', margin + 250, y);
  doc.text('ON HAND / MIN', margin + 375, y);
  doc.text('STATE', pageWidth - margin - 54, y);
  y += 6;
  doc.line(margin, y, pageWidth - margin, y);
  y += 15;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  snapshot.inventoryItems.forEach((item) => {
    y = ensureSpace(y, 20);
    const isLow = item.stockQty <= item.reorderThreshold;
    doc.setTextColor(15, 23, 42);
    doc.text(item.sku, margin, y);
    doc.text(item.name.slice(0, 29), margin + 80, y);
    doc.text(item.warehouse.slice(0, 20), margin + 250, y);
    doc.text(`${item.stockQty} / min ${item.reorderThreshold}`, margin + 375, y);
    if (isLow) {
      doc.setTextColor(180, 83, 9);
      doc.text('Low Alert', pageWidth - margin - 54, y);
    } else {
      doc.setTextColor(21, 128, 61);
      doc.text('Nominal', pageWidth - margin - 54, y);
    }
    y += 16;
  });

  // 4. Footer
  y = ensureSpace(y, 32);
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y + 8, pageWidth - margin, y + 8);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'JanBazar ERP · Automated PostgreSQL Billing & Multi-Warehouse Inventory Report',
    margin,
    y + 22,
  );

  doc.save(`janbazar-erp-summary-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function downloadInvoicePdf(invoice: InvoiceRecord) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(91, 20, 184);
  doc.rect(0, 0, pageWidth, 88, 'F');
  doc.setFillColor(255, 107, 0);
  doc.rect(0, 88, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('JanBazar ERP', 40, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`Automated Tax & Commission Invoice · ${invoice.invoiceNumber}`, 40, 66);

  doc.setTextColor(15, 23, 42);
  let y = 132;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Billed Stakeholder', 40, y);
  doc.text('Fulfillment & Billing Metadata', 320, y);

  y += 20;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.text(`Customer: ${invoice.customerName}`, 40, y);
  doc.text(`Service Module: ${invoice.serviceType}`, 320, y);
  y += 18;
  doc.text(`Role Tier: ${invoice.dealerTier}`, 40, y);
  doc.text(`Channel: ${invoice.fulfillmentChannel}`, 320, y);
  y += 18;
  doc.text(`Invoice Status: ${invoice.status}`, 40, y);
  doc.text(`Issued: ${new Date(invoice.createdAt).toLocaleDateString('en-IN')}`, 320, y);

  y += 40;
  doc.setFillColor(248, 249, 251);
  doc.rect(40, y, pageWidth - 80, 28, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Line Item Description', 52, y + 18);
  doc.text('Amount', pageWidth - 120, y + 18);

  y += 46;
  doc.setFont('helvetica', 'normal');
  doc.text(`${invoice.serviceType} (${invoice.fulfillmentChannel}) Subtotal`, 52, y);
  doc.text(formatInrPlain(invoice.subtotalInr), pageWidth - 120, y);

  y += 22;
  doc.text('GST (18% Automated Tax)', 52, y);
  doc.text(formatInrPlain(invoice.taxAmountInr), pageWidth - 120, y);

  y += 22;
  doc.text(`6-Tier Dealer Commission Allocation (${invoice.dealerTier})`, 52, y);
  doc.text(formatInrPlain(invoice.commissionInr), pageWidth - 120, y);

  y += 24;
  doc.setDrawColor(226, 232, 240);
  doc.line(40, y, pageWidth - 40, y);
  y += 24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Total Payable Amount', 52, y);
  doc.text(formatInrPlain(invoice.totalAmountInr), pageWidth - 120, y);

  doc.save(`${invoice.invoiceNumber}.pdf`);
}

export interface InvoiceLedgerPdfOptions {
  statusFilter: string;
  dealerTierFilter: string;
  searchQuery?: string;
}

function truncateCell(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function downloadInvoiceLedgerPdf(
  invoices: InvoiceRecord[],
  options: InvoiceLedgerPdfOptions,
) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 36;
  const rightEdge = pageWidth - margin;

  const drawContinuationHeader = () => {
    doc.setFillColor(91, 20, 184);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setFillColor(255, 107, 0);
    doc.rect(0, 28, pageWidth, 3, 'F');
    return 54;
  };

  const ensureSpace = (currentY: number, needed: number, onNewPage?: () => number): number => {
    if (currentY + needed > pageHeight - 48) {
      doc.addPage();
      const topY = drawContinuationHeader();
      return onNewPage ? onNewPage() || topY : topY;
    }
    return currentY;
  };

  // Top Header Banner
  doc.setFillColor(91, 20, 184);
  doc.rect(0, 0, pageWidth, 88, 'F');
  doc.setFillColor(255, 107, 0);
  doc.rect(0, 88, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('JanBazar ERP - Invoice Ledger & Tier Summary', margin, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const filterParts = [
    `Generated: ${new Date().toLocaleString('en-IN')}`,
    `Dealer Tier: ${options.dealerTierFilter === 'All' ? 'All Tiers' : options.dealerTierFilter}`,
    `Status: ${options.statusFilter}`,
  ];
  if (options.searchQuery?.trim()) {
    filterParts.push(`Search: "${options.searchQuery.trim().slice(0, 24)}"`);
  }
  doc.text(filterParts.join('  |  '), margin, 62);

  // Aggregate Totals
  const totalSubtotal = invoices.reduce((s, inv) => s + inv.subtotalInr, 0);
  const totalTax = invoices.reduce((s, inv) => s + inv.taxAmountInr, 0);
  const totalCommission = invoices.reduce((s, inv) => s + inv.commissionInr, 0);
  const grandTotal = invoices.reduce((s, inv) => s + inv.totalAmountInr, 0);

  const paidCount = invoices.filter((i) => i.status === 'Paid').length;
  const pendingCount = invoices.filter((i) => i.status === 'Pending').length;
  const overdueCount = invoices.filter((i) => i.status === 'Overdue').length;

  // 1. Total Summary Strip
  let y = 118;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('1. Total Summary', margin, y);

  y += 12;
  doc.setFillColor(248, 249, 251);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 74, 4, 4, 'FD');

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('MATCHING INVOICES', margin + 14, y + 18);
  doc.text('SUBTOTAL (PRE-TAX)', margin + 140, y + 18);
  doc.text('18% GST COLLECTED', margin + 275, y + 18);
  doc.text('GRAND TOTAL VALUE', margin + 405, y + 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`${invoices.length} Records`, margin + 14, y + 36);
  doc.text(formatInrPlain(totalSubtotal), margin + 140, y + 36);
  doc.text(formatInrPlain(totalTax), margin + 275, y + 36);
  doc.setTextColor(91, 20, 184);
  doc.text(formatInrPlain(grandTotal), margin + 405, y + 36);

  doc.setDrawColor(226, 232, 240);
  doc.line(margin + 14, y + 48, rightEdge - 14, y + 48);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Tier Commission Pool: ${formatInrPlain(totalCommission)}   |   Status Breakdown: ${paidCount} Paid · ${pendingCount} Pending · ${overdueCount} Overdue`,
    margin + 14,
    y + 64,
  );

  // 2. Dealer Tier Breakdown
  y += 98;
  const tierMap = new Map<
    string,
    { count: number; subtotal: number; tax: number; commission: number; total: number }
  >();
  for (const inv of invoices) {
    const key = inv.dealerTier || 'Unassigned';
    const curr = tierMap.get(key) ?? { count: 0, subtotal: 0, tax: 0, commission: 0, total: 0 };
    curr.count += 1;
    curr.subtotal += inv.subtotalInr;
    curr.tax += inv.taxAmountInr;
    curr.commission += inv.commissionInr;
    curr.total += inv.totalAmountInr;
    tierMap.set(key, curr);
  }
  const tierRows = Array.from(tierMap.entries()).sort((a, b) => b[1].total - a[1].total);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('2. Dealer Tier Summary', margin, y);

  y += 16;
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('DEALER TIER', margin, y);
  doc.text('INVOICES', margin + 200, y, { align: 'right' });
  doc.text('SUBTOTAL (INR)', margin + 295, y, { align: 'right' });
  doc.text('COMMISSION (INR)', margin + 405, y, { align: 'right' });
  doc.text('TOTAL (INR)', rightEdge, y, { align: 'right' });
  y += 6;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, rightEdge, y);
  y += 14;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);

  if (tierRows.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.text('No dealer tier records match the current filter.', margin, y);
    y += 18;
  } else {
    for (const [tier, stats] of tierRows) {
      y = ensureSpace(y, 18);
      doc.setTextColor(15, 23, 42);
      doc.text(truncateCell(tier, 32), margin, y);
      doc.text(String(stats.count), margin + 200, y, { align: 'right' });
      doc.text(stats.subtotal.toLocaleString('en-IN'), margin + 295, y, { align: 'right' });
      doc.setTextColor(194, 65, 12);
      doc.text(stats.commission.toLocaleString('en-IN'), margin + 405, y, { align: 'right' });
      doc.setTextColor(15, 23, 42);
      doc.text(stats.total.toLocaleString('en-IN'), rightEdge, y, { align: 'right' });
      y += 16;
    }
  }

  // 3. Itemized Invoice List
  const drawInvoiceTableHeader = (startY: number): number => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text('INVOICE NO', margin, startY);
    doc.text('STAKEHOLDER', margin + 68, startY);
    doc.text('DEALER TIER', margin + 166, startY);
    doc.text('SERVICE', margin + 246, startY);
    doc.text('SUBTOTAL', margin + 356, startY, { align: 'right' });
    doc.text('GST 18%', margin + 402, startY, { align: 'right' });
    doc.text('COMM.', margin + 444, startY, { align: 'right' });
    doc.text('TOTAL (INR)', margin + 492, startY, { align: 'right' });
    doc.text('STATUS', rightEdge, startY, { align: 'right' });
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, startY + 6, rightEdge, startY + 6);
    return startY + 19;
  };

  y += 18;
  y = ensureSpace(y, 70);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`3. Itemized Invoice List (${invoices.length})`, margin, y);
  y += 16;
  y = drawInvoiceTableHeader(y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);

  if (invoices.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.text('No invoices match the active status, dealer tier, or search filters.', margin, y);
    y += 20;
  } else {
    invoices.forEach((inv, idx) => {
      y = ensureSpace(y, 20, () => {
        const headerY = drawContinuationHeader();
        return drawInvoiceTableHeader(headerY);
      });

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin - 2, y - 10, pageWidth - margin * 2 + 4, 15, 'F');
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text(truncateCell(inv.invoiceNumber, 14), margin, y);
      doc.text(truncateCell(inv.customerName, 19), margin + 68, y);
      doc.text(truncateCell(inv.dealerTier, 15), margin + 166, y);
      doc.text(truncateCell(inv.serviceType, 14), margin + 246, y);
      doc.text(inv.subtotalInr.toLocaleString('en-IN'), margin + 356, y, { align: 'right' });
      doc.text(inv.taxAmountInr.toLocaleString('en-IN'), margin + 402, y, { align: 'right' });
      doc.setTextColor(194, 65, 12);
      doc.text(inv.commissionInr.toLocaleString('en-IN'), margin + 444, y, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(inv.totalAmountInr.toLocaleString('en-IN'), margin + 492, y, { align: 'right' });

      if (inv.status === 'Paid') {
        doc.setTextColor(21, 128, 61);
      } else if (inv.status === 'Pending') {
        doc.setTextColor(180, 83, 9);
      } else {
        doc.setTextColor(185, 28, 28);
      }
      doc.text(inv.status, rightEdge, y, { align: 'right' });
      y += 16;
    });

    // Grand Totals Row
    y = ensureSpace(y, 28);
    doc.setDrawColor(148, 163, 184);
    doc.line(margin, y - 4, rightEdge, y - 4);
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`TOTAL (${invoices.length} Invoices)`, margin, y);
    doc.text(totalSubtotal.toLocaleString('en-IN'), margin + 356, y, { align: 'right' });
    doc.text(totalTax.toLocaleString('en-IN'), margin + 402, y, { align: 'right' });
    doc.setTextColor(194, 65, 12);
    doc.text(totalCommission.toLocaleString('en-IN'), margin + 444, y, { align: 'right' });
    doc.setTextColor(91, 20, 184);
    doc.text(grandTotal.toLocaleString('en-IN'), margin + 492, y, { align: 'right' });
  }

  // Stamp footer & page count across all pages
  const totalPages = doc.getNumberOfPages();
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    doc.setPage(pageNum);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 34, rightEdge, pageHeight - 34);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'JanBazar ERP · Formatted Invoice Ledger & Dealer Tier Summary',
      margin,
      pageHeight - 20,
    );
    doc.text(`Page ${pageNum} of ${totalPages}`, rightEdge, pageHeight - 20, {
      align: 'right',
    });
  }

  const tierSlug = options.dealerTierFilter
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const statusSlug = options.statusFilter.toLowerCase();
  doc.save(
    `janbazar-invoices-${tierSlug || 'all'}-${statusSlug}-${new Date().toISOString().slice(0, 10)}.pdf`,
  );
}

export type ThermalPaperFormat = '4x6' | '80mm';

export interface ThermalPackingSlipOptions {
  paperFormat: ThermalPaperFormat;
  hidePricing?: boolean;
}

export async function downloadThermalPackingSlipsPdf(
  invoices: InvoiceRecord[],
  snapshot: DashboardSnapshot,
  options: ThermalPackingSlipOptions = { paperFormat: '4x6', hidePricing: true },
) {
  if (invoices.length === 0) return;

  const is4x6 = options.paperFormat === '4x6';
  const pageWidthMm = is4x6 ? 100 : 80;
  const pageHeightMm = is4x6 ? 150 : 148;
  const margin = is4x6 ? 5 : 4;
  const contentWidth = pageWidthMm - margin * 2;

  const doc = new jsPDF({
    unit: 'mm',
    format: [pageWidthMm, pageHeightMm],
    orientation: 'portrait',
  });

  const userById = new Map<number, DashboardSnapshot['users'][number]>();
  snapshot.users.forEach((u) => userById.set(u.id, u));

  for (let idx = 0; idx < invoices.length; idx++) {
    const inv = invoices[idx];
    if (idx > 0) {
      doc.addPage([pageWidthMm, pageHeightMm], 'portrait');
    }

    const stakeholder = inv.userId ? userById.get(inv.userId) : undefined;
    const channelMatches = snapshot.inventoryItems.filter(
      (item) =>
        item.fulfillmentChannel.toLowerCase() ===
        inv.fulfillmentChannel.toLowerCase(),
    );
    const pool = channelMatches.length > 0 ? channelMatches : snapshot.inventoryItems;
    const pickLines =
      pool.length === 0
        ? [
            {
              sku: `PKG-${inv.id}`,
              label: `${inv.serviceType} Fulfillment Carton`,
              warehouse: 'Central Dispatch Hub',
              qty: 1,
            },
          ]
        : Array.from({ length: Math.min(3, pool.length) }, (_, i) => {
            const item = pool[(inv.id + i) % pool.length];
            const estimatedQty = Math.max(
              1,
              Math.min(12, Math.round(inv.subtotalInr / Math.max(1000, item.tierPriceInr * 4))),
            );
            return {
              sku: item.sku,
              label: item.name,
              warehouse: item.warehouse,
              qty: estimatedQty,
            };
          });

    const totalUnits = pickLines.reduce((s, l) => s + l.qty, 0);
    const dispatchHub = pickLines[0]?.warehouse || 'Central Dispatch Hub';

    // Outer high-contrast thermal border
    doc.setDrawColor(0, 0, 0);
    doc.setTextColor(0, 0, 0);
    doc.setLineWidth(0.5);
    doc.rect(margin, margin, contentWidth, pageHeightMm - margin * 2);

    const innerX = margin + 2.5;
    const innerRight = pageWidthMm - margin - 2.5;
    let y = margin + 5.5;

    // Header bar
    doc.setFont('courier', 'bold');
    doc.setFontSize(is4x6 ? 11 : 9.5);
    doc.text('JANBAZAR ERP', innerX, y);
    doc.setFillColor(0, 0, 0);
    const badgeW = is4x6 ? 22 : 18;
    doc.rect(innerRight - badgeW, margin + 2, badgeW, 5.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(7.5);
    doc.text(`SLIP ${idx + 1}/${invoices.length}`, innerRight - badgeW / 2, margin + 5.6, {
      align: 'center',
    });

    doc.setTextColor(0, 0, 0);
    y += 4;
    doc.setFontSize(is4x6 ? 8 : 7);
    doc.text('WAREHOUSE PACKING SLIP', innerX, y);
    doc.text(is4x6 ? '100x150MM' : '80MM ROLL', innerRight, y, { align: 'right' });

    y += 2.5;
    doc.setLineWidth(0.6);
    doc.line(margin, y, pageWidthMm - margin, y);

    // Dispatch Order + QR Code section
    const qrSize = is4x6 ? 21 : 17;
    const qrPayload = `JANBAZAR|INV:${inv.invoiceNumber}|CUST:${inv.customerName}|TIER:${inv.dealerTier}|CH:${inv.fulfillmentChannel}|ST:${inv.status}`;
    try {
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 180,
        margin: 1,
        color: { dark: '#000000', light: '#ffffff' },
      });
      doc.addImage(qrDataUrl, 'PNG', innerRight - qrSize, y + 2, qrSize, qrSize);
    } catch {
      // Fallback if QR encoding fails
    }

    let leftY = y + 4.5;
    doc.setFontSize(6.8);
    doc.setFont('courier', 'bold');
    doc.text('DISPATCH / INVOICE NO.', innerX, leftY);
    leftY += 4.8;
    doc.setFontSize(is4x6 ? 11.5 : 9.5);
    doc.text(inv.invoiceNumber, innerX, leftY);
    leftY += 4.2;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.2);
    doc.text(`DATE: ${new Date(inv.createdAt).toLocaleDateString('en-IN')}`, innerX, leftY);
    leftY += 3.6;
    doc.text(`CH: ${truncateCell(inv.fulfillmentChannel.toUpperCase(), is4x6 ? 22 : 16)}`, innerX, leftY);
    leftY += 3.6;
    doc.text(`STATUS: ${inv.status.toUpperCase()}`, innerX, leftY);

    y = Math.max(y + qrSize + 4, leftY + 3);
    doc.setLineWidth(0.5);
    doc.line(margin, y, pageWidthMm - margin, y);

    // Ship To / Consignee
    y += 4.2;
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.text('SHIP TO / CONSIGNEE', innerX, y);
    doc.text(truncateCell(inv.dealerTier.toUpperCase(), is4x6 ? 18 : 13), innerRight, y, {
      align: 'right',
    });

    y += 4.5;
    doc.setFontSize(is4x6 ? 9.5 : 8.5);
    doc.text(truncateCell(inv.customerName.toUpperCase(), is4x6 ? 34 : 26), innerX, y);

    y += 4;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.text(
      `ZONE: ${truncateCell((stakeholder?.region || 'National Distribution Zone').toUpperCase(), is4x6 ? 34 : 25)}`,
      innerX,
      y,
    );
    y += 3.6;
    doc.text(
      `HUB: ${truncateCell(dispatchHub.toUpperCase(), is4x6 ? 35 : 26)}`,
      innerX,
      y,
    );
    y += 3.6;
    doc.text(
      `VERTICAL: ${truncateCell(inv.serviceType.toUpperCase(), is4x6 ? 32 : 22)}`,
      innerX,
      y,
    );

    y += 3;
    doc.setLineWidth(0.3);
    doc.line(margin, y, pageWidthMm - margin, y);

    // Pick & Pack Line Items
    y += 4.2;
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.2);
    doc.text('CHK  SKU / ITEM DESCRIPTION', innerX, y);
    doc.text('QTY', innerRight, y, { align: 'right' });
    y += 2;
    doc.line(innerX, y, innerRight, y);
    y += 4;

    for (const line of pickLines) {
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.8);
      doc.text(`[ ] ${line.sku}`, innerX, y);
      doc.text(`x${line.qty}`, innerRight, y, { align: 'right' });
      y += 3.5;
      doc.setFont('courier', 'normal');
      doc.setFontSize(6.8);
      doc.text(truncateCell(line.label, is4x6 ? 40 : 30), innerX + 5.5, y);
      y += 3.2;
      doc.text(
        `BIN: ${truncateCell(line.warehouse.toUpperCase(), is4x6 ? 34 : 24)}`,
        innerX + 5.5,
        y,
      );
      y += 4.2;
    }

    doc.setLineWidth(0.5);
    doc.line(innerX, y - 1.5, innerRight, y - 1.5);
    y += 2.6;
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.text(`TOTAL UNITS: ${totalUnits}`, innerX, y);
    doc.text(
      options.hidePricing
        ? 'BLIND SLIP'
        : formatInrPlain(inv.totalAmountInr),
      innerRight,
      y,
      { align: 'right' },
    );

    // Warehouse Picker Verification Block
    y += 3.2;
    doc.line(margin, y, pageWidthMm - margin, y);
    y += 4.5;
    doc.setFont('courier', 'bold');
    doc.setFontSize(6.8);
    const midX = margin + contentWidth / 2 + 1;
    doc.text('PICKED BY: _________', innerX, y);
    doc.text('PACKED BY: _________', midX, y);
    y += 4.5;
    doc.text('CARTON: ___ OF ___', innerX, y);
    doc.text('SEAL OK: [ ]Y [ ]N', midX, y);

    // Linear Barcode Footer
    const barcodeY = pageHeightMm - margin - 17;
    doc.setLineWidth(0.3);
    doc.line(margin, barcodeY - 2, pageWidthMm - margin, barcodeY - 2);

    const seed = inv.invoiceNumber.replace(/[^A-Z0-9]/gi, '') || 'JANBAZAR';
    const totalBars = 42;
    const barcodeMaxW = contentWidth - 14;
    let cursorX = margin + 7;
    doc.setFillColor(0, 0, 0);
    for (let i = 0; i < totalBars; i++) {
      const ch = seed.charCodeAt(i % seed.length);
      const barW = (((ch * (i + 7) + i * 13) % 3) + 1) * (is4x6 ? 0.45 : 0.35);
      if (cursorX + barW > margin + 7 + barcodeMaxW) break;
      doc.rect(cursorX, barcodeY, barW, 8, 'F');
      cursorX += barW + (is4x6 ? 0.85 : 0.68);
    }

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.text(`*${inv.invoiceNumber}*`, pageWidthMm / 2, barcodeY + 11.2, {
      align: 'center',
    });
    doc.setFontSize(5.8);
    doc.text(
      'THERMAL DISPATCH COPY - VERIFY SEAL BEFORE HANDOVER',
      pageWidthMm / 2,
      barcodeY + 14.5,
      { align: 'center' },
    );
  }

  const labelTag = is4x6 ? '4x6' : '80mm';
  const fileSuffix =
    invoices.length === 1
      ? invoices[0].invoiceNumber.toLowerCase()
      : `${invoices.length}-slips`;
  doc.save(`janbazar-packing-slip-${labelTag}-${fileSuffix}.pdf`);
}


