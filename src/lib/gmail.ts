import type { InvoiceRecord } from '../types/erp.ts';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GmailAuthError';
    this.status = status;
  }
}

export interface GmailProfile {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId?: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  type?: 'system' | 'user';
  messagesTotal?: number;
  messagesUnread?: number;
}

export interface GmailAttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailMessageDetail {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  internalDate: number;
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  messageIdHeader: string;
  referencesHeader: string;
  isUnread: boolean;
  isStarred: boolean;
  isTrash: boolean;
  isDraft: boolean;
  textBody: string;
  htmlBody: string;
  attachments: GmailAttachmentMeta[];
}

export interface GmailMessageListResult {
  messages: GmailMessageDetail[];
  nextPageToken?: string;
  resultSizeEstimate: number;
}

interface RawGmailHeader {
  name?: string;
  value?: string;
}

interface RawGmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: RawGmailHeader[];
  body?: {
    attachmentId?: string;
    size?: number;
    data?: string;
  };
  parts?: RawGmailPart[];
}

interface RawGmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: RawGmailPart;
}

function decodeBase64UrlUtf8(data?: string): string {
  if (!data) return '';
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeRfc2047Subject(subject: string): string {
  if (/^[\x20-\x7E]*$/.test(subject)) {
    return subject;
  }
  const bytes = new TextEncoder().encode(subject);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function getHeader(headers: RawGmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  const match = headers.find((h) => h.name?.toLowerCase() === target);
  return match?.value?.trim() || '';
}

function extractBodyAndAttachments(part: RawGmailPart | undefined): {
  textBody: string;
  htmlBody: string;
  attachments: GmailAttachmentMeta[];
} {
  let textBody = '';
  let htmlBody = '';
  const attachments: GmailAttachmentMeta[] = [];

  const visit = (node: RawGmailPart | undefined) => {
    if (!node) return;
    const mime = (node.mimeType || '').toLowerCase();
    if (node.filename && node.body?.attachmentId) {
      attachments.push({
        attachmentId: node.body.attachmentId,
        filename: node.filename,
        mimeType: node.mimeType || 'application/octet-stream',
        size: node.body.size || 0,
      });
    }
    if (mime === 'text/plain' && node.body?.data && !textBody) {
      textBody = decodeBase64UrlUtf8(node.body.data);
    } else if (mime === 'text/html' && node.body?.data && !htmlBody) {
      htmlBody = decodeBase64UrlUtf8(node.body.data);
    }
    if (Array.isArray(node.parts)) {
      for (const child of node.parts) {
        visit(child);
      }
    }
  };

  visit(part);

  if (!textBody && !htmlBody && part?.body?.data) {
    const fallback = decodeBase64UrlUtf8(part.body.data);
    if ((part.mimeType || '').toLowerCase().includes('html')) {
      htmlBody = fallback;
    } else {
      textBody = fallback;
    }
  }

  return { textBody, htmlBody, attachments };
}

function parseGmailMessage(raw: RawGmailMessage): GmailMessageDetail {
  const headers = raw.payload?.headers;
  const labelIds = raw.labelIds || [];
  const { textBody, htmlBody, attachments } = extractBodyAndAttachments(raw.payload);
  return {
    id: raw.id,
    threadId: raw.threadId,
    labelIds,
    snippet: raw.snippet || '',
    internalDate: Number(raw.internalDate || 0),
    subject: getHeader(headers, 'Subject') || '(No Subject)',
    from: getHeader(headers, 'From') || 'Unknown Sender',
    to: getHeader(headers, 'To'),
    cc: getHeader(headers, 'Cc'),
    date: getHeader(headers, 'Date'),
    messageIdHeader: getHeader(headers, 'Message-ID'),
    referencesHeader: getHeader(headers, 'References'),
    isUnread: labelIds.includes('UNREAD'),
    isStarred: labelIds.includes('STARRED'),
    isTrash: labelIds.includes('TRASH'),
    isDraft: labelIds.includes('DRAFT'),
    textBody,
    htmlBody,
    attachments,
  };
}

async function gmailFetch<T>(
  accessToken: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${GMAIL_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (res.status === 401 || res.status === 403) {
    const errBody = await res.json().catch(() => ({}));
    const msg =
      errBody?.error?.message ||
      'Gmail authorization expired or missing permissions. Please sign in with Google again.';
    throw new GmailAuthError(msg, res.status);
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || `Gmail request failed (${res.status})`);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export async function fetchGmailProfile(accessToken: string): Promise<GmailProfile> {
  return gmailFetch<GmailProfile>(accessToken, '/profile');
}

export async function fetchGmailLabels(accessToken: string): Promise<GmailLabel[]> {
  const data = await gmailFetch<{ labels?: GmailLabel[] }>(accessToken, '/labels');
  return data.labels || [];
}

export async function getGmailMessage(
  accessToken: string,
  messageId: string,
): Promise<GmailMessageDetail> {
  const raw = await gmailFetch<RawGmailMessage>(
    accessToken,
    `/messages/${encodeURIComponent(messageId)}?format=full`,
  );
  return parseGmailMessage(raw);
}

export async function listGmailMessages(
  accessToken: string,
  options: {
    labelId?: string;
    q?: string;
    maxResults?: number;
    pageToken?: string;
  } = {},
): Promise<GmailMessageListResult> {
  const params = new URLSearchParams();
  params.set('maxResults', String(options.maxResults ?? 18));
  if (options.labelId && options.labelId !== 'ALL') {
    params.set('labelIds', options.labelId);
  }
  if (options.q?.trim()) {
    params.set('q', options.q.trim());
  }
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const listData = await gmailFetch<{
    messages?: { id: string; threadId: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }>(accessToken, `/messages?${params.toString()}`);

  const ids = listData.messages || [];
  if (ids.length === 0) {
    return {
      messages: [],
      nextPageToken: listData.nextPageToken,
      resultSizeEstimate: listData.resultSizeEstimate || 0,
    };
  }

  const details = await Promise.all(ids.map((m) => getGmailMessage(accessToken, m.id)));
  return {
    messages: details,
    nextPageToken: listData.nextPageToken,
    resultSizeEstimate: listData.resultSizeEstimate || details.length,
  };
}

function buildRawMimeMessage(input: {
  to: string;
  cc?: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const sanitizeHeaderValue = (val: string) => val.replace(/[\r\n]+/g, ' ').trim();
  const lines: string[] = [
    `To: ${sanitizeHeaderValue(input.to)}`,
  ];
  if (input.cc?.trim()) {
    lines.push(`Cc: ${sanitizeHeaderValue(input.cc)}`);
  }
  lines.push(`Subject: ${encodeRfc2047Subject(sanitizeHeaderValue(input.subject))}`);
  if (input.inReplyTo?.trim()) {
    lines.push(`In-Reply-To: ${sanitizeHeaderValue(input.inReplyTo)}`);
  }
  if (input.references?.trim()) {
    lines.push(`References: ${sanitizeHeaderValue(input.references)}`);
  }
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  lines.push('Content-Transfer-Encoding: 8bit');
  lines.push('');
  lines.push(input.body);

  return encodeBase64UrlUtf8(lines.join('\r\n'));
}

export async function sendGmailMessage(
  accessToken: string,
  input: {
    to: string;
    cc?: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
  },
): Promise<{ id: string; threadId: string }> {
  const raw = buildRawMimeMessage(input);
  return gmailFetch<{ id: string; threadId: string }>(accessToken, '/messages/send', {
    method: 'POST',
    body: JSON.stringify({
      raw,
      ...(input.threadId ? { threadId: input.threadId } : {}),
    }),
  });
}

export async function createGmailDraft(
  accessToken: string,
  input: {
    to: string;
    cc?: string;
    subject: string;
    body: string;
    threadId?: string;
  },
): Promise<{ id: string }> {
  const raw = buildRawMimeMessage(input);
  return gmailFetch<{ id: string }>(accessToken, '/drafts', {
    method: 'POST',
    body: JSON.stringify({
      message: {
        raw,
        ...(input.threadId ? { threadId: input.threadId } : {}),
      },
    }),
  });
}

export async function modifyGmailMessageLabels(
  accessToken: string,
  messageId: string,
  input: { addLabelIds?: string[]; removeLabelIds?: string[] },
): Promise<void> {
  await gmailFetch(accessToken, `/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    body: JSON.stringify({
      addLabelIds: input.addLabelIds || [],
      removeLabelIds: input.removeLabelIds || [],
    }),
  });
}

export async function trashGmailMessage(
  accessToken: string,
  messageId: string,
): Promise<void> {
  await gmailFetch(accessToken, `/messages/${encodeURIComponent(messageId)}/trash`, {
    method: 'POST',
  });
}

export async function untrashGmailMessage(
  accessToken: string,
  messageId: string,
): Promise<void> {
  await gmailFetch(accessToken, `/messages/${encodeURIComponent(messageId)}/untrash`, {
    method: 'POST',
  });
}

export async function deleteGmailMessagePermanently(
  accessToken: string,
  messageId: string,
): Promise<void> {
  await gmailFetch(accessToken, `/messages/${encodeURIComponent(messageId)}`, {
    method: 'DELETE',
  });
}

export function buildInvoiceEmailTemplate(invoice: InvoiceRecord): {
  subject: string;
  body: string;
} {
  const formatInr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  return {
    subject: `JanBazar ERP GST Invoice ${invoice.invoiceNumber} — ${invoice.customerName} (${invoice.status})`,
    body: [
      `Dear ${invoice.customerName},`,
      '',
      `Please find below the GST billing summary for invoice ${invoice.invoiceNumber} issued via JanBazar ERP:`,
      '',
      `• Invoice Number: ${invoice.invoiceNumber}`,
      `• Stakeholder / Tier: ${invoice.dealerTier}`,
      `• Service Vertical: ${invoice.serviceType}`,
      `• Fulfillment Channel: ${invoice.fulfillmentChannel}`,
      `• Subtotal: ${formatInr(invoice.subtotalInr)}`,
      `• GST (18%): ${formatInr(invoice.taxAmountInr)}`,
      `• Total Amount: ${formatInr(invoice.totalAmountInr)}`,
      `• Status: ${invoice.status}`,
      '',
      'Please reply to this thread if you need a thermal packing slip or PDF ledger copy.',
      '',
      'Regards,',
      'JanBazar ERP Operations',
    ].join('\n'),
  };
}
