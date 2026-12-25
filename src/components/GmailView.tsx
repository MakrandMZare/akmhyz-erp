import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  FileText,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { DashboardSnapshot, InvoiceRecord } from '../types/erp.ts';
import {
  buildInvoiceEmailTemplate,
  createGmailDraft,
  deleteGmailMessagePermanently,
  fetchGmailLabels,
  fetchGmailProfile,
  GmailAuthError,
  listGmailMessages,
  modifyGmailMessageLabels,
  sendGmailMessage,
  trashGmailMessage,
  untrashGmailMessage,
  type GmailLabel,
  type GmailMessageDetail,
  type GmailProfile,
} from '../lib/gmail.ts';

interface GmailViewProps {
  snapshot: DashboardSnapshot;
  googleAccessToken: string | null;
  signingIn: boolean;
  onSignInWithGoogle: () => Promise<void>;
  onTokenInvalidated: () => void;
  prefillInvoice?: InvoiceRecord | null;
  onClearPrefillInvoice?: () => void;
}

type FolderKey = 'INBOX' | 'STARRED' | 'SENT' | 'DRAFT' | 'TRASH' | 'ALL';

const SYSTEM_FOLDERS: { id: FolderKey; label: string; icon: typeof Inbox }[] = [
  { id: 'INBOX', label: 'Inbox', icon: Inbox },
  { id: 'STARRED', label: 'Starred', icon: Star },
  { id: 'SENT', label: 'Sent', icon: Send },
  { id: 'DRAFT', label: 'Drafts', icon: FileText },
  { id: 'TRASH', label: 'Trash', icon: Trash2 },
  { id: 'ALL', label: 'All Mail', icon: Mail },
];

interface PendingConfirmation {
  title: string;
  description: string;
  items?: string[];
  confirmLabel: string;
  destructive?: boolean;
  execute: () => Promise<void>;
}

function formatShortDate(ms: number, fallbackDate: string): string {
  if (!ms) return fallbackDate || '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function extractSenderName(fromHeader: string): string {
  const match = fromHeader.match(/^"?([^"<]+)"?\s*<.+>$/);
  if (match && match[1]) return match[1].trim();
  return fromHeader.replace(/[<>]/g, '').trim();
}

function extractEmailAddress(header: string): string {
  const match = header.match(/<([^>]+)>/);
  if (match && match[1]) return match[1].trim();
  return header.trim();
}

function buildSandboxedHtmlDoc(rawHtml: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline';" />
    <style>
      body {
        margin: 0;
        padding: 4px 2px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.55;
        color: #1e293b;
        word-break: break-word;
      }
      img { max-width: 100%; height: auto; }
      a { color: #5B14B8; }
      blockquote {
        margin: 8px 0;
        padding-left: 10px;
        border-left: 2px solid #cbd5e1;
        color: #475569;
      }
    </style>
  </head>
  <body>${rawHtml}</body>
</html>`;
}

export function GmailView({
  snapshot,
  googleAccessToken,
  signingIn,
  onSignInWithGoogle,
  onTokenInvalidated,
  prefillInvoice,
  onClearPrefillInvoice,
}: GmailViewProps) {
  const [profile, setProfile] = useState<GmailProfile | null>(null);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [activeFolder, setActiveFolder] = useState<string>('INBOX');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageDetail[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [viewMode, setViewMode] = useState<'html' | 'text'>('html');
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Compose modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [replyMeta, setReplyMeta] = useState<{
    threadId?: string;
    inReplyTo?: string;
    references?: string;
  } | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');

  // Mandatory confirmation dialog state
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [executingConfirm, setExecutingConfirm] = useState(false);

  const showNotice = useCallback((type: 'success' | 'error', message: string) => {
    setStatusBanner({ type, message });
    setTimeout(() => {
      setStatusBanner((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  }, []);

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof GmailAuthError) {
        onTokenInvalidated();
        showNotice('error', err.message);
        return;
      }
      showNotice('error', err instanceof Error ? err.message : fallbackMessage);
    },
    [onTokenInvalidated, showNotice],
  );

  const loadMailbox = useCallback(
    async (folder = activeFolder, queryStr = appliedQuery) => {
      if (!googleAccessToken) return;
      setLoadingList(true);
      try {
        const [profileData, labelsData, listResult] = await Promise.all([
          fetchGmailProfile(googleAccessToken),
          fetchGmailLabels(googleAccessToken),
          listGmailMessages(googleAccessToken, {
            labelId: folder,
            q: queryStr,
            maxResults: 18,
          }),
        ]);
        setProfile(profileData);
        setLabels(labelsData);
        setMessages(listResult.messages);
        setNextPageToken(listResult.nextPageToken);
        setSelectedIds([]);
        setSelectedMessageId((prev) => {
          if (prev && listResult.messages.some((m) => m.id === prev)) return prev;
          return listResult.messages[0]?.id ?? null;
        });
      } catch (err) {
        handleApiError(err, 'Unable to load Gmail messages.');
      } finally {
        setLoadingList(false);
      }
    },
    [activeFolder, appliedQuery, googleAccessToken, handleApiError],
  );

  useEffect(() => {
    if (!googleAccessToken) {
      setProfile(null);
      setLabels([]);
      setMessages([]);
      setSelectedMessageId(null);
      setSelectedIds([]);
      return;
    }
    void loadMailbox(activeFolder, appliedQuery);
  }, [googleAccessToken, activeFolder, appliedQuery, loadMailbox]);

  // Handle prefill invoice launched from BillingView
  useEffect(() => {
    if (!prefillInvoice) return;
    const tpl = buildInvoiceEmailTemplate(prefillInvoice);
    setComposeTo('');
    setComposeCc('');
    setComposeSubject(tpl.subject);
    setComposeBody(tpl.body);
    setReplyMeta(null);
    setSelectedInvoiceId(String(prefillInvoice.id));
    setComposeOpen(true);
    onClearPrefillInvoice?.();
  }, [prefillInvoice, onClearPrefillInvoice]);

  const handleLoadMore = async () => {
    if (!googleAccessToken || !nextPageToken) return;
    setLoadingMore(true);
    try {
      const more = await listGmailMessages(googleAccessToken, {
        labelId: activeFolder,
        q: appliedQuery,
        maxResults: 18,
        pageToken: nextPageToken,
      });
      setMessages((prev) => [...prev, ...more.messages]);
      setNextPageToken(more.nextPageToken);
    } catch (err) {
      handleApiError(err, 'Failed to load additional messages.');
    } finally {
      setLoadingMore(false);
    }
  };

  const selectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedMessageId) ?? null,
    [messages, selectedMessageId],
  );

  const userCustomLabels = useMemo(
    () =>
      labels
        .filter((l) => l.type === 'user')
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 12),
    [labels],
  );

  const selectedMessageObjects = useMemo(
    () => messages.filter((m) => selectedIds.includes(m.id)),
    [messages, selectedIds],
  );

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const openBlankCompose = () => {
    setComposeTo('');
    setComposeCc('');
    setComposeSubject('');
    setComposeBody('');
    setReplyMeta(null);
    setSelectedInvoiceId('');
    setComposeOpen(true);
  };

  const openReplyCompose = (msg: GmailMessageDetail) => {
    const replyTarget = extractEmailAddress(msg.from);
    const subj = msg.subject.toLowerCase().startsWith('re:')
      ? msg.subject
      : `Re: ${msg.subject}`;
    const quotedSnippet = msg.textBody
      ? msg.textBody.slice(0, 500)
      : msg.snippet;
    setComposeTo(replyTarget);
    setComposeCc('');
    setComposeSubject(subj);
    setComposeBody(
      `\n\n--- On ${msg.date || 'earlier'}, ${msg.from} wrote ---\n${quotedSnippet}`,
    );
    setReplyMeta({
      threadId: msg.threadId,
      inReplyTo: msg.messageIdHeader || undefined,
      references:
        [msg.referencesHeader, msg.messageIdHeader].filter(Boolean).join(' ') ||
        undefined,
    });
    setSelectedInvoiceId('');
    setComposeOpen(true);
  };

  const handleApplyInvoiceTemplate = (invoiceIdStr: string) => {
    setSelectedInvoiceId(invoiceIdStr);
    if (!invoiceIdStr) return;
    const inv = snapshot.invoices.find((i) => String(i.id) === invoiceIdStr);
    if (!inv) return;
    const tpl = buildInvoiceEmailTemplate(inv);
    setComposeSubject(tpl.subject);
    setComposeBody(tpl.body);
  };

  const runConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setExecutingConfirm(true);
    try {
      await pendingConfirm.execute();
      setPendingConfirm(null);
    } catch (err) {
      handleApiError(err, 'Gmail operation failed.');
      setPendingConfirm(null);
    } finally {
      setExecutingConfirm(false);
    }
  };

  const requestSendEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleAccessToken) return;
    if (!composeTo.trim() || !composeSubject.trim()) {
      showNotice('error', 'Recipient email and subject are required.');
      return;
    }
    setPendingConfirm({
      title: 'Send Email via Gmail?',
      description: `This will send an email from ${profile?.emailAddress || 'your Gmail account'} to the recipient below.`,
      items: [
        `To: ${composeTo.trim()}`,
        ...(composeCc.trim() ? [`Cc: ${composeCc.trim()}`] : []),
        `Subject: ${composeSubject.trim()}`,
      ],
      confirmLabel: 'Confirm & Send Email',
      execute: async () => {
        await sendGmailMessage(googleAccessToken, {
          to: composeTo.trim(),
          cc: composeCc.trim() || undefined,
          subject: composeSubject.trim(),
          body: composeBody,
          threadId: replyMeta?.threadId,
          inReplyTo: replyMeta?.inReplyTo,
          references: replyMeta?.references,
        });
        setComposeOpen(false);
        showNotice('success', `Email sent to ${composeTo.trim()}.`);
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  const requestSaveDraft = () => {
    if (!googleAccessToken) return;
    setPendingConfirm({
      title: 'Save Draft to Gmail?',
      description: 'This will create a new draft message in your Gmail Drafts folder.',
      items: [
        `To: ${composeTo.trim() || '(Not specified)'}`,
        `Subject: ${composeSubject.trim() || '(No Subject)'}`,
      ],
      confirmLabel: 'Save Draft',
      execute: async () => {
        await createGmailDraft(googleAccessToken, {
          to: composeTo.trim(),
          cc: composeCc.trim() || undefined,
          subject: composeSubject.trim() || '(No Subject)',
          body: composeBody,
          threadId: replyMeta?.threadId,
        });
        setComposeOpen(false);
        showNotice('success', 'Draft saved to your Gmail mailbox.');
        if (activeFolder === 'DRAFT') {
          await loadMailbox(activeFolder, appliedQuery);
        }
      },
    });
  };

  const requestToggleRead = (targets: GmailMessageDetail[], markAsRead: boolean) => {
    if (!googleAccessToken || targets.length === 0) return;
    setPendingConfirm({
      title: `${markAsRead ? 'Mark as Read' : 'Mark as Unread'} (${targets.length})?`,
      description: `Update the UNREAD label on ${targets.length} Gmail message${targets.length === 1 ? '' : 's'}.`,
      items: targets.slice(0, 5).map((m) => `${m.subject} — ${extractSenderName(m.from)}`),
      confirmLabel: markAsRead ? 'Mark Read' : 'Mark Unread',
      execute: async () => {
        await Promise.all(
          targets.map((m) =>
            modifyGmailMessageLabels(googleAccessToken, m.id, {
              addLabelIds: markAsRead ? [] : ['UNREAD'],
              removeLabelIds: markAsRead ? ['UNREAD'] : [],
            }),
          ),
        );
        showNotice(
          'success',
          `Marked ${targets.length} message${targets.length === 1 ? '' : 's'} as ${markAsRead ? 'read' : 'unread'}.`,
        );
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  const requestToggleStar = (msg: GmailMessageDetail) => {
    if (!googleAccessToken) return;
    const willStar = !msg.isStarred;
    setPendingConfirm({
      title: willStar ? 'Star Email Message?' : 'Remove Star from Email?',
      description: `${willStar ? 'Add' : 'Remove'} the STARRED label on this message in Gmail.`,
      items: [`${msg.subject} — ${extractSenderName(msg.from)}`],
      confirmLabel: willStar ? 'Star Message' : 'Remove Star',
      execute: async () => {
        await modifyGmailMessageLabels(googleAccessToken, msg.id, {
          addLabelIds: willStar ? ['STARRED'] : [],
          removeLabelIds: willStar ? [] : ['STARRED'],
        });
        showNotice('success', willStar ? 'Message starred.' : 'Star removed.');
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  const requestArchive = (targets: GmailMessageDetail[]) => {
    if (!googleAccessToken || targets.length === 0) return;
    setPendingConfirm({
      title: `Archive ${targets.length} Message${targets.length === 1 ? '' : 's'}?`,
      description: 'Archiving removes the INBOX label while keeping the message in All Mail.',
      items: targets.slice(0, 5).map((m) => `${m.subject} — ${extractSenderName(m.from)}`),
      confirmLabel: 'Confirm Archive',
      execute: async () => {
        await Promise.all(
          targets.map((m) =>
            modifyGmailMessageLabels(googleAccessToken, m.id, {
              removeLabelIds: ['INBOX'],
            }),
          ),
        );
        showNotice('success', `Archived ${targets.length} message(s).`);
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  const requestMoveToTrash = (targets: GmailMessageDetail[]) => {
    if (!googleAccessToken || targets.length === 0) return;
    setPendingConfirm({
      title: `Move ${targets.length} Message${targets.length === 1 ? '' : 's'} to Trash?`,
      description: 'Selected email(s) will be moved to your Gmail Trash folder.',
      items: targets.slice(0, 5).map((m) => `${m.subject} — ${extractSenderName(m.from)}`),
      confirmLabel: 'Move to Trash',
      destructive: true,
      execute: async () => {
        await Promise.all(targets.map((m) => trashGmailMessage(googleAccessToken, m.id)));
        showNotice('success', `Moved ${targets.length} message(s) to Trash.`);
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  const requestRestoreFromTrash = (targets: GmailMessageDetail[]) => {
    if (!googleAccessToken || targets.length === 0) return;
    setPendingConfirm({
      title: `Restore ${targets.length} Message${targets.length === 1 ? '' : 's'} from Trash?`,
      description: 'Selected email(s) will be restored out of Gmail Trash.',
      items: targets.slice(0, 5).map((m) => `${m.subject} — ${extractSenderName(m.from)}`),
      confirmLabel: 'Restore Message(s)',
      execute: async () => {
        await Promise.all(targets.map((m) => untrashGmailMessage(googleAccessToken, m.id)));
        showNotice('success', `Restored ${targets.length} message(s) from Trash.`);
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  const requestPermanentDelete = (targets: GmailMessageDetail[]) => {
    if (!googleAccessToken || targets.length === 0) return;
    setPendingConfirm({
      title: `Permanently Delete ${targets.length} Message${targets.length === 1 ? '' : 's'}?`,
      description:
        'This permanently deletes the email(s) from your Gmail account and cannot be undone.',
      items: targets.slice(0, 5).map((m) => `${m.subject} — ${extractSenderName(m.from)}`),
      confirmLabel: 'Delete Forever',
      destructive: true,
      execute: async () => {
        await Promise.all(
          targets.map((m) => deleteGmailMessagePermanently(googleAccessToken, m.id)),
        );
        showNotice('success', `Permanently deleted ${targets.length} message(s).`);
        await loadMailbox(activeFolder, appliedQuery);
      },
    });
  };

  if (!googleAccessToken) {
    return (
      <div className="space-y-6">
        <div className="rounded-xl border border-slate-200 bg-white p-8 max-w-2xl mx-auto text-center space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#5B14B8]/10 text-[#5B14B8]">
            <Mail className="h-6 w-6" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-xl font-bold text-slate-900">
              Connect Gmail to JanBazar ERP
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed max-w-lg mx-auto">
              Sign in with Google to read dealer inquiries, search your inbox, save drafts, and dispatch GST invoice emails directly from your Gmail account. For your security, Gmail access tokens stay strictly in session memory.
            </p>
          </div>

          <div className="flex justify-center pt-1">
            <button
              type="button"
              disabled={signingIn}
              onClick={onSignInWithGoogle}
              className="gsi-material-button"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {signingIn ? 'Connecting Google...' : 'Sign in with Google'}
                </span>
                <span style={{ display: 'none' }}>Sign in with Google</span>
              </div>
            </button>
          </div>

          {prefillInvoice && (
            <p className="text-xs text-slate-500">
              Invoice <strong className="font-mono text-slate-700">{prefillInvoice.invoiceNumber}</strong> is queued to pre-fill once you sign in.
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Mailbox Header */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-lg font-bold text-slate-900">
              Gmail Dispatch & Inbox
            </h1>
            {profile?.emailAddress && (
              <span className="text-xs font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                {profile.emailAddress}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {profile
              ? `${profile.messagesTotal.toLocaleString('en-IN')} total messages · ${profile.threadsTotal.toLocaleString('en-IN')} threads synced directly via Gmail`
              : 'Connecting to your Gmail mailbox...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedQuery(searchInput);
            }}
            className="flex items-center gap-1.5"
          >
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search Gmail (e.g. is:unread, invoice)"
                className="w-60 sm:w-72 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:bg-white focus:outline-none"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedQuery('');
                  }}
                  aria-label="Clear Gmail search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
            >
              Search
            </button>
          </form>

          <button
            type="button"
            onClick={() => loadMailbox(activeFolder, appliedQuery)}
            disabled={loadingList}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={openBlankCompose}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B14B8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#4A0D9E] cursor-pointer"
          >
            <PenSquare className="h-3.5 w-3.5" />
            Compose Email
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between ${
            statusBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{statusBanner.message}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Mailbox Grid: Folders | Message List | Reader */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Folders & Labels */}
        <aside className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-3 space-y-4">
          <div className="space-y-1">
            {SYSTEM_FOLDERS.map((folder) => {
              const Icon = folder.icon;
              const isActive = activeFolder === folder.id;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => setActiveFolder(folder.id)}
                  className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#5B14B8] text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {folder.label}
                  </span>
                </button>
              );
            })}
          </div>

          {userCustomLabels.length > 0 && (
            <div className="border-t border-slate-200 pt-3 space-y-1">
              <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Labels
              </p>
              {userCustomLabels.map((lbl) => {
                const isActive = activeFolder === lbl.id;
                return (
                  <button
                    key={lbl.id}
                    type="button"
                    onClick={() => setActiveFolder(lbl.id)}
                    className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs truncate transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#5B14B8] text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Tag className="h-3 w-3 shrink-0" />
                    <span className="truncate">{lbl.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Message List */}
        <section className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col max-h-[680px]">
          <div className="border-b border-slate-200 px-3.5 py-2.5 bg-slate-50/80 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              {messages.length} Message{messages.length === 1 ? '' : 's'}
            </span>
            {selectedMessageObjects.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => requestToggleRead(selectedMessageObjects, true)}
                  title="Mark selected as read"
                  className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:text-[#5B14B8] cursor-pointer"
                >
                  <MailOpen className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => requestArchive(selectedMessageObjects)}
                  title="Archive selected"
                  className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:text-[#5B14B8] cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    activeFolder === 'TRASH'
                      ? requestPermanentDelete(selectedMessageObjects)
                      : requestMoveToTrash(selectedMessageObjects)
                  }
                  title={activeFolder === 'TRASH' ? 'Delete forever' : 'Move selected to Trash'}
                  className="rounded border border-slate-200 bg-white p-1 text-red-600 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loadingList ? (
              <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#5B14B8]" />
                Loading Gmail messages...
              </div>
            ) : messages.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="text-xs font-medium text-slate-700">No messages found</p>
                <p className="text-[11px] text-slate-500">
                  Try another folder or clear your search filter.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelected = msg.id === selectedMessageId;
                const isChecked = selectedIds.includes(msg.id);
                return (
                  <div
                    key={msg.id}
                    className={`px-3.5 py-3 flex items-start gap-2.5 transition-colors ${
                      isSelected
                        ? 'bg-[#5B14B8]/[0.06]'
                        : msg.isUnread
                          ? 'bg-white hover:bg-slate-50'
                          : 'bg-slate-50/40 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectId(msg.id)}
                      aria-label={`Select message ${msg.subject}`}
                      className="mt-1 h-3.5 w-3.5 rounded border-slate-300 text-[#5B14B8] focus:ring-[#5B14B8] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedMessageId(msg.id)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs truncate ${
                            msg.isUnread
                              ? 'font-bold text-slate-900'
                              : 'font-medium text-slate-700'
                          }`}
                        >
                          {extractSenderName(msg.from)}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {formatShortDate(msg.internalDate, msg.date)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        {msg.isUnread && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#FF6B00] shrink-0" />
                        )}
                        <p
                          className={`text-xs truncate ${
                            msg.isUnread
                              ? 'font-semibold text-slate-900'
                              : 'font-normal text-slate-700'
                          }`}
                        >
                          {msg.subject}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                        {msg.snippet}
                      </p>
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {nextPageToken && (
            <div className="border-t border-slate-200 p-2.5 text-center bg-slate-50/60">
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="text-xs font-semibold text-[#5B14B8] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {loadingMore ? 'Loading more...' : 'Load older messages'}
              </button>
            </div>
          )}
        </section>

        {/* Message Detail Reader */}
        <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white flex flex-col min-h-[540px] max-h-[680px]">
          {!selectedMessage ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <Mail className="h-8 w-8 text-slate-300 mb-2" />
              <p className="text-sm font-medium text-slate-700">Select an email to read</p>
              <p className="mt-1 text-xs text-slate-500">
                Or compose a new dispatch message from your JanBazar ERP billing ledger.
              </p>
            </div>
          ) : (
            <>
              <div className="border-b border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 className="font-display text-base font-bold text-slate-900 leading-snug">
                    {selectedMessage.subject}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openReplyCompose(selectedMessage)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer"
                    >
                      <Reply className="h-3.5 w-3.5" />
                      Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => requestToggleStar(selectedMessage)}
                      title={selectedMessage.isStarred ? 'Unstar' : 'Star'}
                      className={`rounded-lg border px-2 py-1.5 text-xs cursor-pointer ${
                        selectedMessage.isStarred
                          ? 'border-amber-300 bg-amber-50 text-amber-600'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${
                          selectedMessage.isStarred ? 'fill-amber-500' : ''
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        requestToggleRead([selectedMessage], selectedMessage.isUnread)
                      }
                      title={selectedMessage.isUnread ? 'Mark as read' : 'Mark as unread'}
                      className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      {selectedMessage.isUnread ? (
                        <MailOpen className="h-3.5 w-3.5" />
                      ) : (
                        <Mail className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {!selectedMessage.isTrash && (
                      <button
                        type="button"
                        onClick={() => requestArchive([selectedMessage])}
                        title="Archive"
                        className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {selectedMessage.isTrash ? (
                      <>
                        <button
                          type="button"
                          onClick={() => requestRestoreFromTrash([selectedMessage])}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => requestPermanentDelete([selectedMessage])}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete Forever
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => requestMoveToTrash([selectedMessage])}
                        title="Move to Trash"
                        className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-red-600 hover:border-red-200 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="text-xs text-slate-600 space-y-1">
                  <div>
                    <span className="font-semibold text-slate-800">From:</span>{' '}
                    {selectedMessage.from}
                  </div>
                  {selectedMessage.to && (
                    <div>
                      <span className="font-semibold text-slate-800">To:</span>{' '}
                      {selectedMessage.to}
                    </div>
                  )}
                  {selectedMessage.cc && (
                    <div>
                      <span className="font-semibold text-slate-800">Cc:</span>{' '}
                      {selectedMessage.cc}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-mono text-slate-400">
                      {selectedMessage.date}
                    </span>
                    {selectedMessage.htmlBody && selectedMessage.textBody && (
                      <div className="flex items-center gap-1 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setViewMode('html')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            viewMode === 'html'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Rich View
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('text')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            viewMode === 'text'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Plain Text
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {selectedMessage.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {selectedMessage.attachments.map((att) => (
                      <span
                        key={att.attachmentId}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700"
                      >
                        <Paperclip className="h-3 w-3 text-slate-500" />
                        {att.filename}
                        <span className="font-mono text-slate-400">
                          ({Math.max(1, Math.round(att.size / 1024))} KB)
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-5">
                {selectedMessage.htmlBody && viewMode === 'html' ? (
                  <iframe
                    title={`Email content for ${selectedMessage.subject}`}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    srcDoc={buildSandboxedHtmlDoc(selectedMessage.htmlBody)}
                    className="w-full h-[380px] border-0 bg-white"
                  />
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 leading-relaxed">
                    {selectedMessage.textBody || selectedMessage.snippet || '(Empty message body)'}
                  </pre>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Compose / Reply Modal */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Compose Gmail Message"
            className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50/70">
              <h3 className="font-display text-sm font-bold text-slate-900">
                {replyMeta ? 'Reply via Gmail' : 'Compose Gmail Dispatch'}
              </h3>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                aria-label="Close compose window"
                className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={requestSendEmail} className="p-5 space-y-3.5">
              {/* Optional ERP Invoice Pre-fill */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Prefill from ERP Invoice:
                </label>
                <select
                  value={selectedInvoiceId}
                  onChange={(e) => handleApplyInvoiceTemplate(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#5B14B8] focus:outline-none"
                >
                  <option value="">-- Select an invoice to populate summary --</option>
                  {snapshot.invoices.map((inv) => (
                    <option key={inv.id} value={String(inv.id)}>
                      {inv.invoiceNumber} · {inv.customerName} (₹
                      {inv.totalAmountInr.toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    To *
                  </label>
                  <input
                    type="email"
                    required
                    value={composeTo}
                    onChange={(e) => setComposeTo(e.target.value)}
                    placeholder="distributor@example.com"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Cc (Optional)
                  </label>
                  <input
                    type="text"
                    value={composeCc}
                    onChange={(e) => setComposeCc(e.target.value)}
                    placeholder="accounts@example.com"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Subject *
                </label>
                <input
                  type="text"
                  required
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Invoice summary or distributor update"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Message Body
                </label>
                <textarea
                  rows={8}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Write your email message..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={requestSaveDraft}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Save Draft
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setComposeOpen(false)}
                    className="rounded-lg px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4A0D9E] cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send Email
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory User Confirmation Dialog for All Gmail Mutations */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label={pendingConfirm.title}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div
                className={`rounded-lg p-2 shrink-0 ${
                  pendingConfirm.destructive
                    ? 'bg-red-50 text-red-700'
                    : 'bg-[#5B14B8]/10 text-[#5B14B8]'
                }`}
              >
                {pendingConfirm.destructive ? (
                  <AlertTriangle className="h-5 w-5" />
                ) : (
                  <Check className="h-5 w-5" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {pendingConfirm.title}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {pendingConfirm.description}
                </p>
              </div>
            </div>

            {pendingConfirm.items && pendingConfirm.items.length > 0 && (
              <ul className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 space-y-1 text-xs text-slate-700 max-h-36 overflow-y-auto">
                {pendingConfirm.items.map((item, idx) => (
                  <li key={idx} className="truncate">
                    • {item}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={executingConfirm}
                onClick={() => setPendingConfirm(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={executingConfirm}
                onClick={runConfirmedAction}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60 ${
                  pendingConfirm.destructive
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#5B14B8] hover:bg-[#4A0D9E]'
                }`}
              >
                {executingConfirm && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
