import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Boxes,
  BrainCircuit,
  Cloud,
  CornerDownLeft,
  FileSpreadsheet,
  History,
  Layers,
  Mail,
  MapPin,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type { DashboardSnapshot } from '../types/erp.ts';

export type SearchTargetTab =
  | 'overview'
  | 'services'
  | 'inventory'
  | 'billing'
  | 'rbac'
  | 'logistics'
  | 'gmail'
  | 'ai'
  | 'audit'
  | 'deploy';

interface GlobalSearchBarProps {
  snapshot: DashboardSnapshot | null;
  disabled?: boolean;
  onSelectResult: (tab: SearchTargetTab, filterTerm: string) => void;
}

interface SearchActionItem {
  key: string;
  tab: SearchTargetTab;
  filterTerm: string;
  title: string;
  subtitle: string;
  rightText: string;
  rightTone?: 'amber' | 'default';
  group: 'Navigation' | 'Inventory' | 'Invoices' | 'Users' | 'Services';
}

const ERP_SECTION_SHORTCUTS: {
  tab: SearchTargetTab;
  title: string;
  subtitle: string;
  keywords: string;
  icon: typeof BarChart3;
}[] = [
  {
    tab: 'overview',
    title: 'Executive Overview',
    subtitle: 'KPI sparklines, monthly revenue & real-time alerts',
    keywords: 'overview dashboard home kpi alerts budget revenue',
    icon: BarChart3,
  },
  {
    tab: 'services',
    title: 'Services & Wallet',
    subtitle: '10 service verticals, wallet payouts & department budgets',
    keywords: 'services wallet payout budget threshold department',
    icon: Layers,
  },
  {
    tab: 'inventory',
    title: 'Inventory & Alerts',
    subtitle: 'SKUs, stock adjustments, QR stickers & reorder alerts',
    keywords: 'inventory stock sku warehouse qr reorder',
    icon: Boxes,
  },
  {
    tab: 'billing',
    title: 'Billing & Invoices',
    subtitle: 'GST invoices, dealer tier filtering & PDF ledger export',
    keywords: 'billing invoices gst pdf dealer tier commission',
    icon: FileSpreadsheet,
  },
  {
    tab: 'rbac',
    title: '6-Tier RBAC & Plans',
    subtitle: 'Stakeholder tiers, permissions & subscription plans',
    keywords: 'rbac roles tiers plans permissions users',
    icon: Shield,
  },
  {
    tab: 'logistics',
    title: 'Logistics & Map',
    subtitle: 'Google Maps warehouse hubs, dealer zones & dispatch routes',
    keywords: 'logistics map warehouse hubs routes places google maps gps',
    icon: MapPin,
  },
  {
    tab: 'gmail',
    title: 'Gmail Dispatch',
    subtitle: 'Read dealer inbox, search threads, draft & email GST invoices',
    keywords: 'gmail email inbox mail compose reply send invoice',
    icon: Mail,
  },
  {
    tab: 'ai',
    title: 'AI Studio',
    subtitle: 'Voice copilot, transcription, Search/Maps grounding, image, video & music',
    keywords: 'ai gemini voice image video music lyria search maps transcribe',
    icon: BrainCircuit,
  },
  {
    tab: 'audit',
    title: 'Audit Logs',
    subtitle: 'Chronological administrative action & security ledger',
    keywords: 'audit logs history security actions',
    icon: History,
  },
  {
    tab: 'deploy',
    title: 'Flutter & Cloud Deploy',
    subtitle: 'Cross-platform Flutter client & Cloud Run readiness',
    keywords: 'deploy flutter cloud run mobile',
    icon: Cloud,
  },
];

function formatInr(amount: number) {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function GlobalSearchBar({
  snapshot,
  disabled = false,
  onSelectResult,
}: GlobalSearchBarProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [shortcutLabel, setShortcutLabel] = useState('Ctrl+K');
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (
      typeof navigator !== 'undefined' &&
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ) {
      setShortcutLabel('⌘K');
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
        setActiveIndex(0);
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }

      if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const target = e.target as HTMLElement | null;
        const tagName = target?.tagName;
        const isTypingTarget =
          tagName === 'INPUT' ||
          tagName === 'TEXTAREA' ||
          tagName === 'SELECT' ||
          Boolean(target?.isContentEditable);
        if (!isTypingTarget) {
          e.preventDefault();
          setOpen(true);
          setActiveIndex(0);
          inputRef.current?.focus();
        }
        return;
      }

      if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
        inputRef.current?.blur();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [disabled, open]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const trimmed = query.trim().toLowerCase();

  const matchingSections = useMemo(() => {
    if (!trimmed) return ERP_SECTION_SHORTCUTS;
    return ERP_SECTION_SHORTCUTS.filter(
      (sec) =>
        sec.title.toLowerCase().includes(trimmed) ||
        sec.subtitle.toLowerCase().includes(trimmed) ||
        sec.keywords.includes(trimmed),
    );
  }, [trimmed]);

  const matchingInventory = useMemo(() => {
    if (!trimmed || !snapshot) return [];
    return snapshot.inventoryItems.filter(
      (item) =>
        item.name.toLowerCase().includes(trimmed) ||
        item.sku.toLowerCase().includes(trimmed) ||
        item.warehouse.toLowerCase().includes(trimmed) ||
        item.category.toLowerCase().includes(trimmed) ||
        item.fulfillmentChannel.toLowerCase().includes(trimmed),
    );
  }, [snapshot, trimmed]);

  const matchingInvoices = useMemo(() => {
    if (!trimmed || !snapshot) return [];
    return snapshot.invoices.filter(
      (inv) =>
        inv.invoiceNumber.toLowerCase().includes(trimmed) ||
        inv.customerName.toLowerCase().includes(trimmed) ||
        inv.serviceType.toLowerCase().includes(trimmed) ||
        inv.dealerTier.toLowerCase().includes(trimmed) ||
        inv.status.toLowerCase().includes(trimmed),
    );
  }, [snapshot, trimmed]);

  const matchingUsers = useMemo(() => {
    if (!trimmed || !snapshot) return [];
    return snapshot.users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(trimmed) ||
        u.email.toLowerCase().includes(trimmed) ||
        u.role.toLowerCase().includes(trimmed) ||
        u.region.toLowerCase().includes(trimmed) ||
        u.referralCode.toLowerCase().includes(trimmed),
    );
  }, [snapshot, trimmed]);

  const matchingServices = useMemo(() => {
    if (!trimmed || !snapshot) return [];
    return snapshot.servicesCatalog.filter(
      (s) =>
        s.name.toLowerCase().includes(trimmed) ||
        s.categoryGroup.toLowerCase().includes(trimmed) ||
        s.description.toLowerCase().includes(trimmed),
    );
  }, [snapshot, trimmed]);

  const flattenedItems = useMemo<SearchActionItem[]>(() => {
    const items: SearchActionItem[] = [];

    if (!trimmed) {
      for (const sec of matchingSections) {
        items.push({
          key: `nav-${sec.tab}`,
          tab: sec.tab,
          filterTerm: '',
          title: sec.title,
          subtitle: sec.subtitle,
          rightText: 'Go to view',
          group: 'Navigation',
        });
      }
      return items;
    }

    for (const item of matchingInventory.slice(0, 4)) {
      items.push({
        key: `inv-${item.id}`,
        tab: 'inventory',
        filterTerm: item.sku,
        title: item.name,
        subtitle: `${item.sku} · ${item.warehouse}`,
        rightText: `${item.stockQty} qty`,
        rightTone: item.stockQty <= item.reorderThreshold ? 'amber' : 'default',
        group: 'Inventory',
      });
    }

    for (const inv of matchingInvoices.slice(0, 4)) {
      items.push({
        key: `bill-${inv.id}`,
        tab: 'billing',
        filterTerm: inv.invoiceNumber,
        title: inv.customerName,
        subtitle: `${inv.invoiceNumber} · ${inv.serviceType} · ${inv.status}`,
        rightText: formatInr(inv.totalAmountInr),
        group: 'Invoices',
      });
    }

    for (const u of matchingUsers.slice(0, 4)) {
      items.push({
        key: `user-${u.id}`,
        tab: 'rbac',
        filterTerm: u.fullName,
        title: u.fullName,
        subtitle: `${u.role} · ${u.region} · ${u.referralCode}`,
        rightText: `Tier ${u.tierLevel}`,
        group: 'Users',
      });
    }

    for (const svc of matchingServices.slice(0, 3)) {
      items.push({
        key: `svc-${svc.id}`,
        tab: 'services',
        filterTerm: '',
        title: svc.name,
        subtitle: `${svc.categoryGroup} · ${svc.billingModel}`,
        rightText: `${svc.commissionPct}% margin`,
        group: 'Services',
      });
    }

    for (const sec of matchingSections.slice(0, 4)) {
      items.push({
        key: `nav-${sec.tab}`,
        tab: sec.tab,
        filterTerm: '',
        title: sec.title,
        subtitle: sec.subtitle,
        rightText: 'View',
        group: 'Navigation',
      });
    }

    return items;
  }, [
    trimmed,
    matchingSections,
    matchingInventory,
    matchingInvoices,
    matchingUsers,
    matchingServices,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [trimmed, open]);

  const handleChoose = (tab: SearchTargetTab, term: string) => {
    onSelectResult(tab, term);
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }
    if (!open || flattenedItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % flattenedItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(
        (idx) => (idx - 1 + flattenedItems.length) % flattenedItems.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flattenedItems[activeIndex] ?? flattenedItems[0];
      if (target) {
        handleChoose(target.tab, target.filterTerm);
      }
    }
  };

  const renderGroupHeader = (
    group: SearchActionItem['group'],
    countLabel?: string,
    filterTab?: SearchTargetTab,
  ) => {
    const iconEl =
      group === 'Inventory' ? (
        <Boxes className="h-3.5 w-3.5 text-[#5B14B8]" />
      ) : group === 'Invoices' ? (
        <FileSpreadsheet className="h-3.5 w-3.5 text-[#FF6B00]" />
      ) : group === 'Users' ? (
        <Users className="h-3.5 w-3.5 text-[#C4007A]" />
      ) : group === 'Services' ? (
        <Layers className="h-3.5 w-3.5 text-[#5B14B8]" />
      ) : (
        <Search className="h-3.5 w-3.5 text-slate-500" />
      );

    return (
      <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-semibold text-slate-500">
        <span className="flex items-center gap-1.5">
          {iconEl}
          {group === 'Navigation' && !trimmed ? 'Quick Navigation' : group}
          {countLabel ? ` (${countLabel})` : ''}
        </span>
        {filterTab && trimmed && (
          <button
            type="button"
            onClick={() => handleChoose(filterTab, query.trim())}
            className="text-[#5B14B8] hover:underline cursor-pointer"
          >
            Filter in {group}
          </button>
        )}
      </div>
    );
  };

  const groupedOrder: SearchActionItem['group'][] = [
    'Inventory',
    'Invoices',
    'Users',
    'Services',
    'Navigation',
  ];

  return (
    <div ref={containerRef} className="relative flex-1 max-w-md">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onKeyDown={handleInputKeyDown}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Search SKUs, invoices, users, or views..."
          aria-label="Global ERP search"
          aria-expanded={open}
          aria-controls="global-erp-search-results"
          className="w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-9 pr-16 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:bg-white focus:outline-none transition-colors"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setOpen(true);
              inputRef.current?.focus();
            }}
            aria-label="Clear global search"
            className="absolute right-2.5 rounded p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              inputRef.current?.focus();
            }}
            title={`Press ${shortcutLabel} anywhere to jump to Global Search`}
            className="hidden sm:inline-flex items-center absolute right-2 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-500 hover:border-slate-300 hover:text-slate-700 cursor-pointer"
          >
            {shortcutLabel}
          </button>
        )}
      </div>

      {open && (
        <div
          id="global-erp-search-results"
          role="listbox"
          className="absolute left-0 right-0 top-full mt-2 z-50 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden max-h-[72vh] overflow-y-auto"
        >
          {flattenedItems.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No ERP views, SKUs, invoices, or users match &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {groupedOrder.map((groupName) => {
                const groupItems = flattenedItems.filter(
                  (item) => item.group === groupName,
                );
                if (groupItems.length === 0) return null;

                const totalCount =
                  groupName === 'Inventory'
                    ? String(matchingInventory.length)
                    : groupName === 'Invoices'
                      ? String(matchingInvoices.length)
                      : groupName === 'Users'
                        ? String(matchingUsers.length)
                        : groupName === 'Services'
                          ? String(matchingServices.length)
                          : undefined;

                const filterTab: SearchTargetTab | undefined =
                  groupName === 'Inventory'
                    ? 'inventory'
                    : groupName === 'Invoices'
                      ? 'billing'
                      : groupName === 'Users'
                        ? 'rbac'
                        : undefined;

                return (
                  <div key={groupName} className="p-2">
                    {renderGroupHeader(groupName, totalCount, filterTab)}
                    {groupItems.map((item) => {
                      const flatIdx = flattenedItems.findIndex(
                        (f) => f.key === item.key,
                      );
                      const isHighlighted = flatIdx === activeIndex;
                      const sectionMeta =
                        item.group === 'Navigation'
                          ? ERP_SECTION_SHORTCUTS.find((s) => s.tab === item.tab)
                          : undefined;
                      const NavIcon = sectionMeta?.icon;

                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="option"
                          aria-selected={isHighlighted}
                          onMouseEnter={() => setActiveIndex(flatIdx)}
                          onClick={() => handleChoose(item.tab, item.filterTerm)}
                          className={`w-full flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer ${
                            isHighlighted ? 'bg-[#5B14B8]/8' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {NavIcon && (
                              <NavIcon className="h-3.5 w-3.5 text-[#5B14B8] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-900 truncate">
                                {item.title}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {item.subtitle}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`font-mono text-xs tabular-nums shrink-0 ${
                              item.rightTone === 'amber'
                                ? 'text-amber-700 font-medium'
                                : isHighlighted
                                  ? 'text-[#5B14B8] font-medium'
                                  : 'text-slate-600'
                            }`}
                          >
                            {item.rightText}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-3 py-1.5 text-[11px] text-slate-500">
            <span>Use ↑ ↓ arrows to highlight</span>
            <span className="inline-flex items-center gap-1 font-mono">
              <CornerDownLeft className="h-3 w-3" /> Enter to open · Esc to close
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
