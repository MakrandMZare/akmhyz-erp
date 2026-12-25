import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Edit3,
  LogOut,
  Plus,
  Save,
  StickyNote,
  Trash2,
  Trophy,
  UserCircle2,
  X,
} from 'lucide-react';
import {
  createWorkspaceNote,
  deleteWorkspaceNote,
  resolveWorkspaceNote,
  updateUserWorkspacePreferences,
  updateWorkspaceNote,
  type DefaultLandingTab,
  type UserWorkspaceDoc,
  type WorkspaceNoteDoc,
  type WorkspaceNoteModule,
  type WorkspaceNotePriority,
} from '../lib/firestoreWorkspace.ts';
import type { UserRecord } from '../types/erp.ts';

const DISTRIBUTION_ZONES = [
  'Maharashtra · West Zone',
  'Delhi NCR · North Zone',
  'Karnataka · South Zone',
  'Gujarat · West Hub',
  'Telangana · Deccan Hub',
  'West Bengal · East Zone',
  'Tamil Nadu · Coastal Hub',
];

const LANDING_TAB_OPTIONS: { value: DefaultLandingTab; label: string }[] = [
  { value: 'overview', label: 'Executive Overview' },
  { value: 'services', label: 'Services & Wallet' },
  { value: 'inventory', label: 'Inventory & Alerts' },
  { value: 'billing', label: 'Billing & Invoices' },
  { value: 'rbac', label: '6-Tier RBAC & Plans' },
  { value: 'logistics', label: 'Logistics & Map' },
  { value: 'gmail', label: 'Gmail Dispatch' },
  { value: 'ai', label: 'AI Studio' },
  { value: 'audit', label: 'Audit Logs' },
];

const NOTE_MODULES: { value: WorkspaceNoteModule; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'inventory', label: 'Inventory' },
  { value: 'billing', label: 'Billing' },
  { value: 'services', label: 'Services' },
  { value: 'logistics', label: 'Logistics' },
  { value: 'gmail', label: 'Gmail' },
  { value: 'rbac', label: 'RBAC' },
  { value: 'ai', label: 'AI Studio' },
  { value: 'audit', label: 'Audit' },
];

const PRIORITY_STYLES: Record<WorkspaceNotePriority, string> = {
  normal: 'text-slate-600 bg-slate-100',
  high: 'text-amber-800 bg-amber-100',
  urgent: 'text-red-800 bg-red-100',
};

interface WorkspaceDrawerProps {
  open: boolean;
  onClose: () => void;
  firebaseUser: User;
  erpProfile: UserRecord | null;
  workspaceDoc: UserWorkspaceDoc | null;
  notes: WorkspaceNoteDoc[];
  onNavigateTab: (tab: DefaultLandingTab) => void;
  onSignOut: () => Promise<void>;
}

export function WorkspaceDrawer({
  open,
  onClose,
  firebaseUser,
  erpProfile,
  workspaceDoc,
  notes,
  onNavigateTab,
  onSignOut,
}: WorkspaceDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<'notes' | 'profile'>('notes');

  // Profile preferences form
  const [displayName, setDisplayName] = useState('');
  const [preferredRegion, setPreferredRegion] = useState(DISTRIBUTION_ZONES[0]);
  const [defaultTab, setDefaultTab] = useState<DefaultLandingTab>('overview');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefFeedback, setPrefFeedback] = useState<string | null>(null);

  // Notes form & filter
  const [noteFilter, setNoteFilter] = useState<'open' | 'completed' | 'all'>('open');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteModule, setNoteModule] = useState<WorkspaceNoteModule>('inventory');
  const [notePriority, setNotePriority] = useState<WorkspaceNotePriority>('normal');
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  // Inline edit state for an open note
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editModule, setEditModule] = useState<WorkspaceNoteModule>('overview');
  const [editPriority, setEditPriority] = useState<WorkspaceNotePriority>('normal');

  useEffect(() => {
    if (!open) return;
    setDisplayName(
      workspaceDoc?.displayName ||
        erpProfile?.fullName ||
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'JanBazar Partner',
    );
    setPreferredRegion(workspaceDoc?.preferredRegion || erpProfile?.region || DISTRIBUTION_ZONES[0]);
    setDefaultTab(workspaceDoc?.defaultTab || 'overview');
  }, [open, workspaceDoc, erpProfile, firebaseUser]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredNotes = useMemo(() => {
    if (noteFilter === 'all') return notes;
    return notes.filter((n) => n.status === noteFilter);
  }, [notes, noteFilter]);

  const openNotesCount = useMemo(
    () => notes.filter((n) => n.status === 'open').length,
    [notes],
  );

  if (!open) return null;

  const initials = (displayName || firebaseUser.email || 'JB')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    setPrefFeedback(null);
    try {
      await updateUserWorkspacePreferences(firebaseUser.uid, {
        displayName,
        preferredRegion,
        defaultTab,
      });
      setPrefFeedback('Workspace preferences saved to your account.');
      setTimeout(() => setPrefFeedback(null), 3000);
    } catch (err) {
      setPrefFeedback(
        err instanceof Error ? 'Unable to save preferences. Please try again.' : 'Save failed.',
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) {
      setNoteError('Please enter both a title and operational details.');
      return;
    }
    setSavingNote(true);
    setNoteError(null);
    try {
      await createWorkspaceNote(firebaseUser.uid, displayName || 'JanBazar Partner', {
        module: noteModule,
        title: noteTitle,
        content: noteContent,
        priority: notePriority,
      });
      setNoteTitle('');
      setNoteContent('');
      setNotePriority('normal');
      setNoteFilter('open');
    } catch {
      setNoteError('Could not save note. Please verify your session and retry.');
    } finally {
      setSavingNote(false);
    }
  };

  const startEditingNote = (note: WorkspaceNoteDoc) => {
    setEditingNoteId(note.id);
    setEditTitle(note.title);
    setEditContent(note.content);
    setEditModule(note.module);
    setEditPriority(note.priority);
    setNoteError(null);
  };

  const handleSaveEditedNote = async (noteId: string) => {
    if (!editTitle.trim() || !editContent.trim()) {
      setNoteError('Title and details cannot be empty.');
      return;
    }
    setSavingNote(true);
    setNoteError(null);
    try {
      await updateWorkspaceNote(firebaseUser.uid, noteId, {
        module: editModule,
        title: editTitle,
        content: editContent,
        priority: editPriority,
      });
      setEditingNoteId(null);
    } catch {
      setNoteError('Unable to update note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleResolveNote = async (noteId: string) => {
    setNoteError(null);
    try {
      await resolveWorkspaceNote(firebaseUser.uid, noteId);
      if (editingNoteId === noteId) setEditingNoteId(null);
    } catch {
      setNoteError('Unable to mark note resolved.');
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setNoteError(null);
    try {
      await deleteWorkspaceNote(firebaseUser.uid, noteId);
      if (editingNoteId === noteId) setEditingNoteId(null);
    } catch {
      setNoteError('Unable to delete note.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="My Workspace & Account"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            {firebaseUser.photoURL ? (
              <img
                src={firebaseUser.photoURL}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="h-10 w-10 rounded-lg object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#5B14B8] text-xs font-bold text-white shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {workspaceDoc?.displayName || erpProfile?.fullName || firebaseUser.displayName || 'JanBazar Partner'}
              </h2>
              <p className="text-xs text-slate-500 truncate">{firebaseUser.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workspace panel"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Navigation Tabs */}
        <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50/70 px-6 pt-2">
          <button
            type="button"
            onClick={() => setDrawerTab('notes')}
            className={`flex items-center justify-center gap-2 border-b-2 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
              drawerTab === 'notes'
                ? 'border-[#5B14B8] text-[#5B14B8]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <StickyNote className="h-3.5 w-3.5" />
            <span>Action Notes ({openNotesCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawerTab('profile')}
            className={`flex items-center justify-center gap-2 border-b-2 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
              drawerTab === 'profile'
                ? 'border-[#5B14B8] text-[#5B14B8]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <UserCircle2 className="h-3.5 w-3.5" />
            <span>Profile & Preferences</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {drawerTab === 'notes' ? (
            <>
              {/* Create Note Form */}
              <form
                onSubmit={handleCreateNote}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    New Operational Follow-Up
                  </h3>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {noteTitle.length}/140
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={140}
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="e.g., Verify Pune hub restock for SKU-104"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none"
                />
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Add distributor contact, target date, or reconciliation details..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none resize-none"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={noteModule}
                    onChange={(e) => setNoteModule(e.target.value as WorkspaceNoteModule)}
                    aria-label="ERP Module"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#5B14B8] focus:outline-none"
                  >
                    {NOTE_MODULES.map((m) => (
                      <option key={m.value} value={m.value}>
                        Module: {m.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={notePriority}
                    onChange={(e) => setNotePriority(e.target.value as WorkspaceNotePriority)}
                    aria-label="Note Priority"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#5B14B8] focus:outline-none"
                  >
                    <option value="normal">Priority: Normal</option>
                    <option value="high">Priority: High</option>
                    <option value="urgent">Priority: Urgent</option>
                  </select>
                </div>
                {noteError && (
                  <p className="text-xs text-red-600">{noteError}</p>
                )}
                <button
                  type="submit"
                  disabled={savingNote}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5B14B8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#4A0D9E] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {savingNote ? 'Saving...' : 'Save Action Note'}
                </button>
              </form>

              {/* Filter Bar */}
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <span className="text-xs font-semibold text-slate-700">
                  Saved Notes ({filteredNotes.length})
                </span>
                <div className="flex items-center gap-1 text-xs">
                  {(['open', 'completed', 'all'] as const).map((statusKey) => (
                    <button
                      key={statusKey}
                      type="button"
                      onClick={() => setNoteFilter(statusKey)}
                      className={`rounded-md px-2 py-1 font-medium capitalize transition-colors cursor-pointer ${
                        noteFilter === statusKey
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {statusKey === 'completed' ? 'Resolved' : statusKey}
                    </button>
                  ))}
                </div>
              </div>

              {/* Notes List */}
              {filteredNotes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center">
                  <p className="text-xs font-medium text-slate-700">
                    No {noteFilter === 'all' ? '' : noteFilter === 'completed' ? 'resolved ' : 'open '}action notes yet.
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Notes you save stay synced privately to your Google account across sessions.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredNotes.map((note) => {
                    const isEditing = editingNoteId === note.id;
                    const isResolved = note.status === 'completed';
                    const moduleLabel =
                      NOTE_MODULES.find((m) => m.value === note.module)?.label || note.module;

                    return (
                      <div
                        key={note.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 ${
                          isResolved
                            ? 'border-slate-200 bg-slate-50/70 opacity-85'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        {isEditing ? (
                          <div className="space-y-2.5">
                            <input
                              type="text"
                              maxLength={140}
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                            />
                            <textarea
                              rows={2}
                              maxLength={1000}
                              value={editContent}
                              onChange={(e) => setEditContent(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none resize-none"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <select
                                value={editModule}
                                onChange={(e) => setEditModule(e.target.value as WorkspaceNoteModule)}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              >
                                {NOTE_MODULES.map((m) => (
                                  <option key={m.value} value={m.value}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={editPriority}
                                onChange={(e) => setEditPriority(e.target.value as WorkspaceNotePriority)}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              >
                                <option value="normal">Normal</option>
                                <option value="high">High</option>
                                <option value="urgent">Urgent</option>
                              </select>
                            </div>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={savingNote}
                                onClick={() => handleSaveEditedNote(note.id)}
                                className="inline-flex items-center gap-1 rounded-md bg-[#5B14B8] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#4A0D9E] cursor-pointer"
                              >
                                <Check className="h-3 w-3" />
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p
                                  className={`text-xs font-semibold leading-snug ${
                                    isResolved ? 'line-through text-slate-500' : 'text-slate-900'
                                  }`}
                                >
                                  {note.title}
                                </p>
                                <div className="mt-1 flex items-center gap-2 text-[11px]">
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-medium uppercase tracking-wide ${
                                      PRIORITY_STYLES[note.priority]
                                    }`}
                                  >
                                    {note.priority}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onNavigateTab(note.module);
                                      onClose();
                                    }}
                                    className="inline-flex items-center gap-0.5 font-medium text-[#5B14B8] hover:underline cursor-pointer"
                                  >
                                    {moduleLabel}
                                    <ArrowUpRight className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                              {isResolved && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 shrink-0">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Resolved
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                              {note.content}
                            </p>
                            <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                              <div className="flex items-center gap-2">
                                {!isResolved && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleResolveNote(note.id)}
                                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                                    >
                                      <CheckCircle2 className="h-3 w-3" />
                                      Mark Resolved
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => startEditingNote(note)}
                                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                                    >
                                      <Edit3 className="h-3 w-3" />
                                      Edit
                                    </button>
                                  </>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeleteNote(note.id)}
                                aria-label="Delete action note"
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                                Delete
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Account Identity Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">ERP Role</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {erpProfile?.role || 'Authenticated Partner'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Hierarchy Tier</p>
                    <p className="mt-0.5 font-semibold text-slate-900 font-mono">
                      Tier {erpProfile?.tierLevel ?? 6}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                    <Trophy className="h-3.5 w-3.5 text-[#FF6B00]" />
                    Dispatch Rush Record
                  </span>
                  <span className="font-mono font-semibold text-slate-900">
                    {(workspaceDoc?.bestGameScore ?? 0).toLocaleString('en-IN')} pts ·{' '}
                    {workspaceDoc?.gamesPlayed ?? 0} runs
                  </span>
                </div>
              </div>

              {/* Persisted Workspace Preferences Form */}
              <form onSubmit={handleSavePreferences} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Workspace Display Name
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Preferred Distribution Zone
                  </label>
                  <select
                    value={preferredRegion}
                    onChange={(e) => setPreferredRegion(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  >
                    {DISTRIBUTION_ZONES.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Default Landing Module
                  </label>
                  <select
                    value={defaultTab}
                    onChange={(e) => setDefaultTab(e.target.value as DefaultLandingTab)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  >
                    {LANDING_TAB_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Automatically opens when you sign in to JanBazar ERP.
                  </p>
                </div>

                {prefFeedback && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                    {prefFeedback}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingPrefs}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#4A0D9E] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingPrefs ? 'Saving Preferences...' : 'Save Preferences'}
                </button>
              </form>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 px-6 py-3.5 flex items-center justify-between bg-slate-50/70">
          <span className="text-[11px] text-slate-500">
            Signed in with Google
          </span>
          <button
            type="button"
            onClick={async () => {
              onClose();
              await onSignOut();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>
    </div>
  );
}
