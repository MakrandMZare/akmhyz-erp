import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  BrainCircuit,
  Cloud,
  FileSpreadsheet,
  Gamepad2,
  History,
  Layers,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Menu,
  Shield,
  StickyNote,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from './context/AuthContext.tsx';
import type { DashboardSnapshot, InvoiceRecord } from './types/erp.ts';
import {
  saveDepartmentBudgetThreshold,
  subscribeDepartmentBudgets,
  subscribeUserWorkspace,
  subscribeWorkspaceNotes,
  type UserWorkspaceDoc,
  type WorkspaceNoteDoc,
} from './lib/firestoreWorkspace.ts';
import {
  adjustFirestoreStock,
  buildBaselineSnapshot,
  createFirestoreInvoice,
  createFirestoreSku,
  loadFirestoreDashboardSnapshot,
  recordFirestorePackingSlips,
  recordFirestoreWalletTx,
  toggleFirestoreService,
  updateFirestoreInvoiceStatus,
  updateFirestorePlanPermissions,
  updateFirestoreUserProfilePlan,
} from './lib/firestoreErp.ts';
import {
  clampBudgetThreshold,
  computeDepartmentBudgetSummaries,
  DEFAULT_DEPARTMENT_THRESHOLDS,
  loadLocalBudgetThresholds,
  saveLocalBudgetThresholds,
} from './lib/budgetAlerts.ts';
import { OverviewView } from './components/OverviewView.tsx';
import { ServicesView } from './components/ServicesView.tsx';
import { InventoryView } from './components/InventoryView.tsx';
import { BillingView } from './components/BillingView.tsx';
import { RbacPlansView } from './components/RbacPlansView.tsx';
import { LogisticsMapView } from './components/LogisticsMapView.tsx';
import { CloudDeployView } from './components/CloudDeployView.tsx';
import { AuditLogView } from './components/AuditLogView.tsx';
import { AiStudioView } from './components/AiStudioView.tsx';
import { GmailView } from './components/GmailView.tsx';
import { DispatchRushGame } from './components/DispatchRushGame.tsx';
import { WorkspaceDrawer } from './components/WorkspaceDrawer.tsx';
import {
  GlobalSearchBar,
  type SearchTargetTab,
} from './components/GlobalSearchBar.tsx';

type NavTab =
  | 'overview'
  | 'services'
  | 'inventory'
  | 'billing'
  | 'rbac'
  | 'logistics'
  | 'gmail'
  | 'audit'
  | 'ai'
  | 'deploy';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof BarChart3 }[] = [
  { id: 'overview', label: 'Executive Overview', icon: BarChart3 },
  { id: 'services', label: 'Services & Wallet', icon: Layers },
  { id: 'inventory', label: 'Inventory & Alerts', icon: Boxes },
  { id: 'billing', label: 'Billing & Invoices', icon: FileSpreadsheet },
  { id: 'rbac', label: '6-Tier RBAC & Plans', icon: Shield },
  { id: 'logistics', label: 'Logistics & Map', icon: MapPin },
  { id: 'gmail', label: 'Gmail Dispatch', icon: Mail },
  { id: 'ai', label: 'AI Studio', icon: BrainCircuit },
  { id: 'audit', label: 'Audit Logs', icon: History },
  { id: 'deploy', label: 'Flutter & Cloud Deploy', icon: Cloud },
];

export default function App() {
  const {
    firebaseUser,
    erpProfile,
    googleAccessToken,
    loading: authLoading,
    isAuthReady,
    signingIn,
    authError,
    signInWithGoogle,
    signOut,
    clearGoogleAccessToken,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [billingDefaultService, setBillingDefaultService] = useState<string | undefined>(
    undefined,
  );
  const [prefillGmailInvoice, setPrefillGmailInvoice] = useState<InvoiceRecord | null>(
    null,
  );
  const [openAddInventorySignal, setOpenAddInventorySignal] = useState(0);
  const [showGameShell, setShowGameShell] = useState(false);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(false);
  const [userWorkspaceDoc, setUserWorkspaceDoc] = useState<UserWorkspaceDoc | null>(null);
  const [workspaceNotes, setWorkspaceNotes] = useState<WorkspaceNoteDoc[]>([]);
  const [firestoreBestScore, setFirestoreBestScore] = useState(0);
  const appliedDefaultTabUidRef = useRef<string | null>(null);
  const [globalFilter, setGlobalFilter] = useState<{
    tab: SearchTargetTab;
    query: string;
  } | null>(null);
  const [departmentThresholds, setDepartmentThresholds] = useState<
    Record<string, number>
  >(() => loadLocalBudgetThresholds());
  const departmentThresholdsRef = useRef<Record<string, number>>(departmentThresholds);
  departmentThresholdsRef.current = departmentThresholds;
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const [toasts, setToasts] = useState<
    {
      id: string;
      kind: 'stock' | 'budget';
      sku?: string;
      department?: string;
      title: string;
      message: string;
    }[]
  >([]);
  const prevStockByIdRef = useRef<Map<number, number>>(new Map());
  const prevExpenseByDeptRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    setToasts((curr) => curr.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: {
      kind: 'stock' | 'budget';
      sku?: string;
      department?: string;
      title: string;
      message: string;
    }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((curr) => {
        const deduplicated = curr.filter((item) => item.message !== toast.message);
        return [...deduplicated.slice(-4), { ...toast, id }];
      });
      setTimeout(() => {
        dismissToast(id);
      }, 8500);
    },
    [dismissToast],
  );

  const handleGlobalSearchSelect = (tab: SearchTargetTab, filterTerm: string) => {
    setGlobalFilter(filterTerm ? { tab, query: filterTerm } : null);
    setActiveTab(tab);
  };

  const loadSnapshot = useCallback(async () => {
    try {
      setDataError(null);
      const data: DashboardSnapshot = firebaseUser
        ? await loadFirestoreDashboardSnapshot(
            firebaseUser.uid,
            firebaseUser.email || 'partner@janbazar.in',
            firebaseUser.displayName || undefined,
          )
        : buildBaselineSnapshot();

      // 1. Evaluate Inventory Stock Alerts
      const prevStockMap = prevStockByIdRef.current;
      const isInitialStockLoad = prevStockMap.size === 0;

      if (isInitialStockLoad) {
        const belowThreshold = data.inventoryItems.filter(
          (item) => item.stockQty < item.reorderThreshold,
        );
        if (belowThreshold.length > 0) {
          const skuPreview = belowThreshold
            .slice(0, 3)
            .map((item) => `${item.sku} (${item.stockQty})`)
            .join(', ');
          pushToast({
            kind: 'stock',
            sku: belowThreshold[0].sku,
            title: `Low Stock Alert · ${belowThreshold.length} SKU${belowThreshold.length === 1 ? '' : 's'} Below Threshold`,
            message: `${skuPreview}${belowThreshold.length > 3 ? ` +${belowThreshold.length - 3} more` : ''} require replenishment.`,
          });
        }
      } else {
        data.inventoryItems.forEach((item) => {
          const prevQty = prevStockMap.get(item.id);
          const fellBelowThreshold =
            prevQty !== undefined &&
            prevQty >= item.reorderThreshold &&
            item.stockQty < item.reorderThreshold;
          const droppedFurtherBelow =
            prevQty !== undefined &&
            item.stockQty < prevQty &&
            item.stockQty < item.reorderThreshold;

          if (
            fellBelowThreshold ||
            droppedFurtherBelow ||
            (prevQty === undefined && item.stockQty < item.reorderThreshold)
          ) {
            pushToast({
              kind: 'stock',
              sku: item.sku,
              title: `Low Stock Alert · ${item.sku}`,
              message: `${item.name} (${item.warehouse}) fell to ${item.stockQty} units (reorder threshold: ${item.reorderThreshold}).`,
            });
          }
        });
      }

      const nextStockMap = new Map<number, number>();
      data.inventoryItems.forEach((item) => {
        nextStockMap.set(item.id, item.stockQty);
      });
      prevStockByIdRef.current = nextStockMap;

      // Hydrate persisted PostgreSQL department budget thresholds before overrun checks
      let activeThresholds = departmentThresholdsRef.current;
      if (Array.isArray(data.departmentBudgets) && data.departmentBudgets.length > 0) {
        const pgThresholds: Record<string, number> = { ...activeThresholds };
        for (const row of data.departmentBudgets) {
          pgThresholds[row.department] = clampBudgetThreshold(row.thresholdInr);
        }
        activeThresholds = pgThresholds;
        departmentThresholdsRef.current = pgThresholds;
        setDepartmentThresholds(pgThresholds);
        saveLocalBudgetThresholds(pgThresholds);
      }

      // 2. Evaluate Department Budget Overrun Alerts
      const budgetSummaries = computeDepartmentBudgetSummaries(
        data,
        activeThresholds,
      );
      const prevExpenseMap = prevExpenseByDeptRef.current;
      const isInitialBudgetLoad = prevExpenseMap.size === 0;

      if (isInitialBudgetLoad) {
        const overrunDepts = budgetSummaries.filter((d) => d.isOverrun);
        if (overrunDepts.length > 0) {
          const deptPreview = overrunDepts
            .slice(0, 2)
            .map(
              (d) =>
                `${d.department} (+₹${d.overrunInr.toLocaleString('en-IN')})`,
            )
            .join(', ');
          pushToast({
            kind: 'budget',
            department: overrunDepts[0].department,
            title: `Budget Overrun Alert · ${overrunDepts.length} Department${overrunDepts.length === 1 ? '' : 's'}`,
            message: `${deptPreview}${overrunDepts.length > 2 ? ` +${overrunDepts.length - 2} more` : ''} exceeded service expense thresholds.`,
          });
        }
      } else {
        budgetSummaries.forEach((dept) => {
          const prevExpense = prevExpenseMap.get(dept.department);
          const crossedThreshold =
            prevExpense !== undefined &&
            prevExpense <= dept.thresholdInr &&
            dept.isOverrun;
          const climbedFurtherOver =
            prevExpense !== undefined &&
            dept.totalExpenseInr > prevExpense &&
            dept.isOverrun;
          const newDeptOverrun = prevExpense === undefined && dept.isOverrun;

          if (crossedThreshold || climbedFurtherOver || newDeptOverrun) {
            pushToast({
              kind: 'budget',
              department: dept.department,
              title: `Budget Overrun Alert · ${dept.department}`,
              message: `Service expenses reached ₹${dept.totalExpenseInr.toLocaleString('en-IN')} vs ₹${dept.thresholdInr.toLocaleString('en-IN')} threshold (+₹${dept.overrunInr.toLocaleString('en-IN')} overrun).`,
            });
          }
        });
      }

      const nextExpenseMap = new Map<string, number>();
      budgetSummaries.forEach((dept) => {
        nextExpenseMap.set(dept.department, dept.totalExpenseInr);
      });
      prevExpenseByDeptRef.current = nextExpenseMap;

      setSnapshot(data);
    } catch (err: unknown) {
      setDataError(
        err instanceof Error ? err.message : 'Unable to reach JanBazar ERP API.',
      );
    } finally {
      setLoadingData(false);
    }
  }, [firebaseUser, pushToast]);

  useEffect(() => {
    if (!isAuthReady) return;
    void loadSnapshot();
  }, [isAuthReady, loadSnapshot]);

  useEffect(() => {
    if (!isAuthReady || !firebaseUser) {
      setUserWorkspaceDoc(null);
      setWorkspaceNotes([]);
      setFirestoreBestScore(0);
      setWorkspaceDrawerOpen(false);
      appliedDefaultTabUidRef.current = null;
      return;
    }
    const unsubWorkspace = subscribeUserWorkspace(firebaseUser.uid, (workspace) => {
      setUserWorkspaceDoc(workspace);
      if (workspace) {
        setFirestoreBestScore(workspace.bestGameScore || 0);
        if (
          workspace.defaultTab &&
          appliedDefaultTabUidRef.current !== firebaseUser.uid
        ) {
          appliedDefaultTabUidRef.current = firebaseUser.uid;
          setActiveTab(workspace.defaultTab);
        }
      }
    });
    const unsubBudgets = subscribeDepartmentBudgets(
      firebaseUser.uid,
      (remoteThresholds) => {
        if (Object.keys(remoteThresholds).length === 0) return;
        setDepartmentThresholds((prev) => {
          const merged = { ...prev, ...remoteThresholds };
          saveLocalBudgetThresholds(merged);
          return merged;
        });
      },
    );
    const unsubNotes = subscribeWorkspaceNotes(firebaseUser.uid, (notes) => {
      setWorkspaceNotes(notes);
    });
    return () => {
      unsubWorkspace();
      unsubBudgets();
      unsubNotes();
    };
  }, [isAuthReady, firebaseUser]);

  const departmentBudgets = useMemo(
    () =>
      snapshot
        ? computeDepartmentBudgetSummaries(snapshot, departmentThresholds)
        : [],
    [snapshot, departmentThresholds],
  );

  const handleUpdateDepartmentThreshold = useCallback(
    (department: string, thresholdInr: number) => {
      const clamped = clampBudgetThreshold(thresholdInr);
      setDepartmentThresholds((prev) => {
        const next = { ...prev, [department]: clamped };
        saveLocalBudgetThresholds(next);
        departmentThresholdsRef.current = next;
        return next;
      });

      if (snapshot) {
        const updatedSummary = computeDepartmentBudgetSummaries(snapshot, {
          ...departmentThresholdsRef.current,
          [department]: clamped,
        }).find((d) => d.department === department);

        if (updatedSummary?.isOverrun) {
          pushToast({
            kind: 'budget',
            department,
            title: `Budget Overrun Alert · ${department}`,
            message: `Service expenses (₹${updatedSummary.totalExpenseInr.toLocaleString('en-IN')}) exceed updated ₹${clamped.toLocaleString('en-IN')} threshold by ₹${updatedSummary.overrunInr.toLocaleString('en-IN')}.`,
          });
        }
      }

      if (firebaseUser) {
        const displayName =
          erpProfile?.fullName ||
          firebaseUser.displayName ||
          firebaseUser.email ||
          'JanBazar Partner';
        void saveDepartmentBudgetThreshold(
          firebaseUser.uid,
          displayName,
          department,
          clamped,
        ).catch((err) => {
          console.error('Failed to sync department budget threshold to Firestore:', err);
        });
      }
    },
    [erpProfile?.fullName, firebaseUser, pushToast, snapshot],
  );

  const handleResetDepartmentThresholds = useCallback(() => {
    const defaults = { ...DEFAULT_DEPARTMENT_THRESHOLDS };
    setDepartmentThresholds(defaults);
    saveLocalBudgetThresholds(defaults);
    departmentThresholdsRef.current = defaults;

    if (firebaseUser) {
      const displayName =
        erpProfile?.fullName ||
        firebaseUser.displayName ||
        firebaseUser.email ||
        'JanBazar Partner';
      for (const [dept, limitInr] of Object.entries(defaults)) {
        void saveDepartmentBudgetThreshold(
          firebaseUser.uid,
          displayName,
          dept,
          limitInr,
        ).catch((err) => {
          console.error('Failed to reset department budget threshold in Firestore:', err);
        });
      }
    }
  }, [erpProfile?.fullName, firebaseUser]);

  const requireSignedInUser = () => {
    if (!firebaseUser) {
      throw new Error('Please sign in with Google to save changes.');
    }
    return {
      uid: firebaseUser.uid,
      email: firebaseUser.email || 'partner@janbazar.in',
    };
  };

  const notify = (type: 'success' | 'error', message: string) => {
    setActionBanner({ type, message });
    setTimeout(() => {
      setActionBanner((curr) => (curr?.message === message ? null : curr));
    }, 3500);
  };

  const handleAdjustStock = async (itemId: number, delta: number) => {
    try {
      const actor = requireSignedInUser();
      await adjustFirestoreStock(actor.uid, actor.email, itemId, delta);
      await loadSnapshot();
      notify('success', 'Inventory stock updated.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Stock update failed');
    }
  };

  const handleCreateSku = async (payload: {
    sku: string;
    name: string;
    category: string;
    warehouse: string;
    fulfillmentChannel: string;
    stockQty: number;
    reorderThreshold: number;
    unitPriceInr: number;
    tierPriceInr: number;
  }) => {
    try {
      const actor = requireSignedInUser();
      await createFirestoreSku(actor.uid, actor.email, payload);
      await loadSnapshot();
      notify('success', `SKU ${payload.sku} registered.`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'SKU creation failed');
    }
  };

  const handleCreateInvoice = async (payload: {
    userId: number | null;
    customerName: string;
    dealerTier: string;
    serviceType: string;
    fulfillmentChannel: string;
    subtotalInr: number;
    commissionPct: number;
    status: string;
  }) => {
    try {
      const actor = requireSignedInUser();
      const data = await createFirestoreInvoice(actor.uid, actor.email, payload);
      await loadSnapshot();
      notify(
        'success',
        `Automated invoice ${data.invoiceNumber} issued with commission split.`,
      );
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Invoice creation failed');
    }
  };

  const handleUpdateInvoiceStatus = async (
    invoiceId: number,
    status: 'Paid' | 'Pending' | 'Overdue',
  ) => {
    try {
      const actor = requireSignedInUser();
      await updateFirestoreInvoiceStatus(actor.uid, actor.email, invoiceId, status);
      await loadSnapshot();
      notify('success', `Invoice marked ${status}.`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Invoice update failed');
    }
  };

  const handleRecordPackingSlips = async (payload: {
    paperFormat: '4x6' | '80mm';
    blindSlip: boolean;
    slips: Array<{
      invoiceId: number;
      invoiceNumber: string;
      customerName: string;
      totalUnits: number;
    }>;
  }) => {
    try {
      const actor = requireSignedInUser();
      await recordFirestorePackingSlips(actor.uid, actor.email, payload);
      await loadSnapshot();
      notify(
        'success',
        `Logged ${payload.slips.length} ${payload.paperFormat} packing slip dispatch(es).`,
      );
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to log packing slip dispatch');
    }
  };

  const handleToggleService = async (serviceId: number, isEnabled: boolean) => {
    try {
      const actor = requireSignedInUser();
      await toggleFirestoreService(actor.uid, actor.email, serviceId, isEnabled);
      await loadSnapshot();
      notify('success', 'Service status updated.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Service toggle failed');
    }
  };

  const handleRecordWalletTx = async (payload: {
    userId: number | null;
    recipientName: string;
    roleTier: string;
    region: string;
    txType: string;
    amountInr: number;
    status: string;
  }) => {
    try {
      const actor = requireSignedInUser();
      await recordFirestoreWalletTx(actor.uid, actor.email, payload);
      await loadSnapshot();
      notify('success', `${payload.txType} settled to ${payload.recipientName}.`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Transaction failed');
    }
  };

  const handleUpdateUserRole = async (
    _userId: number,
    role: string,
    tierLevel: number,
    pricingPlanId: number | null,
    region: string,
  ) => {
    try {
      const actor = requireSignedInUser();
      await updateFirestoreUserProfilePlan(
        actor.uid,
        actor.email,
        pricingPlanId,
        region,
        role,
        tierLevel,
      );
      await loadSnapshot();
      notify('success', `Workspace plan updated for ${region}.`);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Role update failed');
    }
  };

  const handleUpdatePlanPermissions = async (
    planId: number,
    permissionsJson: string,
    commissionRatePct: number,
  ) => {
    try {
      const actor = requireSignedInUser();
      await updateFirestorePlanPermissions(
        actor.uid,
        actor.email,
        planId,
        permissionsJson,
        commissionRatePct,
      );
      await loadSnapshot();
      notify('success', 'Plan permissions saved.');
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Permission update failed');
    }
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const lowStockCount =
    snapshot?.inventoryItems.filter((i) => i.stockQty <= i.reorderThreshold).length ?? 0;
  const budgetOverrunCount = departmentBudgets.filter((d) => d.isOverrun).length;
  const openWorkspaceNotesCount = workspaceNotes.filter((n) => n.status === 'open').length;

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-slate-900 flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-[260px] lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-5">
          <img
            src="/assets/aistudio/janbazar_logo_1_2412b5b3.png"
            alt="JanBazar Logo"
            referrerPolicy="no-referrer"
            className="h-9 w-9 object-contain shrink-0"
          />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            JanBazar ERP
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#5B14B8] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3 whitespace-nowrap">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'inventory' && lowStockCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isActive ? 'text-amber-200' : 'text-amber-700'
                    }`}
                  >
                    {lowStockCount}
                  </span>
                )}
                {item.id === 'services' && budgetOverrunCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isActive ? 'text-red-200' : 'text-red-700'
                    }`}
                  >
                    {budgetOverrunCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => setShowGameShell(true)}
            className="w-full flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-800 hover:border-[#FF6B00] hover:text-[#FF6B00] transition-colors cursor-pointer"
          >
            <Gamepad2 className="h-4 w-4 shrink-0 text-[#FF6B00]" />
            <span className="whitespace-nowrap">Dispatch Rush Game</span>
          </button>
        </div>

        <div className="border-t border-slate-200 p-4 text-xs text-slate-500">
          <p className="font-medium text-slate-800">janbazar-erp-development</p>
          <p className="mt-0.5">6-Tier Supply Chain · Cloud SQL</p>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/janbazar_logo_1_2412b5b3.png"
                  alt="JanBazar Logo"
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 object-contain"
                />
                <span className="font-display text-base font-bold text-slate-900">
                  JanBazar ERP
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#5B14B8] text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShowGameShell(true);
                }}
                className="w-full flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-800 hover:border-[#FF6B00] hover:text-[#FF6B00] cursor-pointer"
              >
                <Gamepad2 className="h-4 w-4 shrink-0 text-[#FF6B00]" />
                Dispatch Rush Game
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[260px] flex flex-col min-w-0">
        {mapsQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        {/* Top Bar Contract: Breadcrumb Left — Global Search Center — Auth Action Right */}
        <header className="sticky top-0 z-30 h-16 border-b border-slate-200 bg-white/95 backdrop-blur px-4 sm:px-8 flex items-center justify-between gap-4 sm:gap-8">
          <div className="flex items-center gap-3 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-medium text-slate-500 hidden md:inline whitespace-nowrap">
                JanBazar ERP
              </span>
              <span className="text-slate-300 hidden md:inline">/</span>
              <span className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {activeNavMeta.label}
              </span>
            </div>
          </div>

          <GlobalSearchBar
            snapshot={snapshot}
            disabled={showGameShell}
            onSelectResult={handleGlobalSearchSelect}
          />

          <div className="flex items-center gap-2.5 shrink-0">
            {authLoading ? (
              <span className="text-xs text-slate-500">Checking session...</span>
            ) : firebaseUser ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setWorkspaceDrawerOpen(true)}
                  className="inline-flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-[#5B14B8]/40 hover:bg-slate-50 transition-colors cursor-pointer"
                  title="Open My Workspace & Action Notes"
                >
                  {firebaseUser.photoURL ? (
                    <img
                      src={firebaseUser.photoURL}
                      alt={userWorkspaceDoc?.displayName || firebaseUser.displayName || 'Account'}
                      referrerPolicy="no-referrer"
                      className="h-7 w-7 rounded-md object-cover shrink-0 border border-slate-200"
                    />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#5B14B8] text-[11px] font-bold text-white shrink-0">
                      {(userWorkspaceDoc?.displayName || firebaseUser.displayName || firebaseUser.email || 'JB')
                        .slice(0, 2)
                        .toUpperCase()}
                    </span>
                  )}
                  <div className="hidden sm:block text-left leading-tight">
                    <div className="text-xs font-semibold text-slate-900 max-w-[140px] truncate">
                      {userWorkspaceDoc?.displayName ||
                        erpProfile?.fullName ||
                        firebaseUser.displayName ||
                        firebaseUser.email}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {erpProfile?.role || 'Authenticated'} · Tier {erpProfile?.tierLevel || 6}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-mono font-semibold text-slate-700">
                    <StickyNote className="h-3 w-3 text-[#5B14B8]" />
                    {openWorkspaceNotesCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={signingIn}
                onClick={signInWithGoogle}
                className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" />
                {signingIn ? 'Signing in...' : 'Sign in with Google'}
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {(authError || dataError || actionBanner) && (
            <div
              className={`rounded-lg border px-4 py-3 text-sm flex items-center justify-between ${
                actionBanner?.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <span>
                {actionBanner?.message || authError || dataError}
              </span>
              {dataError && (
                <button
                  type="button"
                  onClick={loadSnapshot}
                  className="text-xs font-semibold underline ml-4 cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {!firebaseUser && !authLoading && (
            <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <p className="text-xs text-slate-600">
                <strong className="text-slate-900">Read-Only Preview Mode:</strong>{' '}
                Sign in with Google to save inventory stock adjustments, invoices, packing slips, wallet settlements, and RBAC plan updates to your workspace.
              </p>
              <button
                type="button"
                onClick={signInWithGoogle}
                className="rounded-lg bg-[#FF6B00] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#E05E00] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Authenticate Now
              </button>
            </div>
          )}

          {loadingData ? (
            <div className="space-y-4">
              <div className="h-20 rounded-xl border border-slate-200 bg-white animate-pulse" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 rounded-xl border border-slate-200 bg-white animate-pulse"
                  />
                ))}
              </div>
              <div className="h-80 rounded-xl border border-slate-200 bg-white animate-pulse" />
            </div>
          ) : snapshot ? (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  snapshot={snapshot}
                  departmentBudgets={departmentBudgets}
                  onNavigate={(tab) => setActiveTab(tab as NavTab)}
                  onQuickAddInventory={() => {
                    setOpenAddInventorySignal((n) => n + 1);
                    setActiveTab('inventory');
                  }}
                  onQuickRestock={handleAdjustStock}
                  onUpdateDepartmentThreshold={handleUpdateDepartmentThreshold}
                  isAuthenticated={Boolean(firebaseUser)}
                />
              )}
              {activeTab === 'services' && (
                <ServicesView
                  snapshot={snapshot}
                  departmentBudgets={departmentBudgets}
                  onToggleService={handleToggleService}
                  onRecordWalletTx={handleRecordWalletTx}
                  onCreateServiceInvoice={(serviceName) => {
                    setBillingDefaultService(serviceName);
                    setActiveTab('billing');
                  }}
                  onUpdateDepartmentThreshold={handleUpdateDepartmentThreshold}
                  onResetDepartmentThresholds={handleResetDepartmentThresholds}
                  isAuthenticated={Boolean(firebaseUser)}
                />
              )}
              {activeTab === 'inventory' && (
                <InventoryView
                  snapshot={snapshot}
                  externalSearchQuery={
                    globalFilter?.tab === 'inventory' ? globalFilter.query : undefined
                  }
                  openAddFormSignal={openAddInventorySignal}
                  onAdjustStock={handleAdjustStock}
                  onCreateSku={handleCreateSku}
                  isAuthenticated={Boolean(firebaseUser)}
                />
              )}
              {activeTab === 'billing' && (
                <BillingView
                  snapshot={snapshot}
                  defaultServiceType={billingDefaultService}
                  externalSearchQuery={
                    globalFilter?.tab === 'billing' ? globalFilter.query : undefined
                  }
                  onCreateInvoice={handleCreateInvoice}
                  onUpdateInvoiceStatus={handleUpdateInvoiceStatus}
                  onRecordPackingSlips={handleRecordPackingSlips}
                  onEmailInvoice={(inv) => {
                    setPrefillGmailInvoice(inv);
                    setActiveTab('gmail');
                  }}
                  isAuthenticated={Boolean(firebaseUser)}
                />
              )}
              {activeTab === 'rbac' && (
                <RbacPlansView
                  snapshot={snapshot}
                  externalSearchQuery={
                    globalFilter?.tab === 'rbac' ? globalFilter.query : undefined
                  }
                  onUpdateUserRole={handleUpdateUserRole}
                  onUpdatePlanPermissions={handleUpdatePlanPermissions}
                  isAuthenticated={Boolean(firebaseUser)}
                />
              )}
              {activeTab === 'logistics' && (
                <LogisticsMapView snapshot={snapshot} />
              )}
              {activeTab === 'gmail' && (
                <GmailView
                  snapshot={snapshot}
                  googleAccessToken={googleAccessToken}
                  signingIn={signingIn}
                  onSignInWithGoogle={signInWithGoogle}
                  onTokenInvalidated={clearGoogleAccessToken}
                  prefillInvoice={prefillGmailInvoice}
                  onClearPrefillInvoice={() => setPrefillGmailInvoice(null)}
                />
              )}
              {activeTab === 'ai' && (
                <AiStudioView
                  firebaseUser={firebaseUser}
                  onRequireSignIn={signInWithGoogle}
                />
              )}
              {activeTab === 'audit' && <AuditLogView snapshot={snapshot} />}
              {activeTab === 'deploy' && <CloudDeployView />}
            </>
          ) : null}
        </main>
      </div>

      {showGameShell && (
        <DispatchRushGame
          firebaseUser={firebaseUser}
          initialBestScore={firestoreBestScore}
          onExit={() => setShowGameShell(false)}
        />
      )}

      {firebaseUser && (
        <WorkspaceDrawer
          open={workspaceDrawerOpen}
          onClose={() => setWorkspaceDrawerOpen(false)}
          firebaseUser={firebaseUser}
          erpProfile={erpProfile}
          workspaceDoc={userWorkspaceDoc}
          notes={workspaceNotes}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onSignOut={signOut}
        />
      )}

      {/* Real-Time Stock & Budget Overrun Alert Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 w-[calc(100%-2.5rem)] max-w-sm pointer-events-none"
        >
          {toasts.map((toast) => {
            const isBudget = toast.kind === 'budget';
            return (
              <div
                key={toast.id}
                role="alert"
                className={`pointer-events-auto rounded-xl border bg-white p-4 shadow-lg flex items-start gap-3 ${
                  isBudget ? 'border-red-300' : 'border-amber-300'
                }`}
              >
                <div
                  className={`rounded-lg p-2 shrink-0 ${
                    isBudget
                      ? 'bg-red-50 text-red-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {isBudget ? (
                    <TrendingUp className="h-4 w-4" />
                  ) : (
                    <AlertTriangle className="h-4 w-4" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-slate-900">
                    {toast.title}
                  </p>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    {toast.message}
                  </p>
                  <div className="mt-2.5 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (isBudget) {
                          setActiveTab('services');
                        } else {
                          if (toast.sku) {
                            setGlobalFilter({ tab: 'inventory', query: toast.sku });
                          }
                          setActiveTab('inventory');
                        }
                        dismissToast(toast.id);
                      }}
                      className="text-xs font-semibold text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                    >
                      {isBudget ? 'Configure Budgets' : 'Inspect Inventory'}
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissToast(toast.id)}
                      className="text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label={isBudget ? 'Close budget overrun alert' : 'Close stock alert'}
                  className="rounded p-1 text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
