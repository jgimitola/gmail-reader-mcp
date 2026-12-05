import { gmail, gmail_v1 } from '@googleapis/gmail';

import { getAuthClient } from './auth';
import { decodeBase64Url, htmlToText } from './text';

type MessagePart = gmail_v1.Schema$MessagePart;

// Gmail's per-user quota is 250 units/s and messages.get costs 5 units, so
// ~10 concurrent fetches keeps large batches well under the limit.
const CONCURRENCY = 10;

// Partial response for list views: headers + part tree (to detect
// attachments) without any body data.
const PART_TREE =
  'partId,mimeType,filename,headers,body/attachmentId,body/size';
const SUMMARY_FIELDS =
  `id,threadId,labelIds,snippet,internalDate,` +
  `payload(${PART_TREE},parts(${PART_TREE},parts(${PART_TREE},parts(${PART_TREE}))))`;

async function client(): Promise<gmail_v1.Gmail> {
  return gmail({ version: 'v1', auth: await getAuthClient() });
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function header(part: MessagePart | undefined, name: string): string {
  const lower = name.toLowerCase();
  return (
    part?.headers?.find((h) => h.name?.toLowerCase() === lower)?.value ?? ''
  );
}

function* walkParts(part: MessagePart | undefined): Generator<MessagePart> {
  if (!part) return;
  yield part;
  for (const child of part.parts ?? []) yield* walkParts(child);
}

export interface AttachmentInfo {
  partId: string;
  filename: string;
  mimeType: string;
  size: number;
  isInline: boolean;
}

function isAttachmentPart(p: MessagePart): boolean {
  return (
    !!p.filename || (!!p.body?.attachmentId && !p.mimeType?.startsWith('text/'))
  );
}

function toAttachmentInfo(p: MessagePart): AttachmentInfo {
  const disposition = header(p, 'Content-Disposition').toLowerCase();
  return {
    partId: p.partId ?? '',
    filename: p.filename || `part-${p.partId}`,
    mimeType: p.mimeType ?? 'application/octet-stream',
    size: p.body?.size ?? 0,
    isInline:
      disposition.startsWith('inline') ||
      (!disposition && !!header(p, 'Content-ID')),
  };
}

export function attachmentsOf(
  message: gmail_v1.Schema$Message,
): AttachmentInfo[] {
  return [...walkParts(message.payload ?? undefined)]
    .filter(isAttachmentPart)
    .map(toAttachmentInfo);
}

export interface EmailSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  unread: boolean;
  labels: string[];
  hasAttachments: boolean;
  snippet: string;
}

function internalDateIso(m: gmail_v1.Schema$Message): string {
  return m.internalDate
    ? new Date(Number(m.internalDate)).toISOString()
    : header(m.payload, 'Date');
}

function toSummary(m: gmail_v1.Schema$Message): EmailSummary {
  return {
    id: m.id ?? '',
    threadId: m.threadId ?? '',
    subject: header(m.payload, 'Subject') || '(no subject)',
    from: header(m.payload, 'From'),
    to: header(m.payload, 'To'),
    date: internalDateIso(m),
    unread: m.labelIds?.includes('UNREAD') ?? false,
    labels: m.labelIds ?? [],
    hasAttachments: attachmentsOf(m).some((a) => !a.isInline),
    // Snippets come HTML-escaped from the API.
    snippet: htmlToText(m.snippet ?? ''),
  };
}

export interface ListEmailsOptions {
  query?: string;
  labelIds?: string[];
  maxResults?: number;
  pageToken?: string;
  includeSpamTrash?: boolean;
}

export interface ListEmailsResult {
  emails: EmailSummary[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

export async function listEmails(
  options: ListEmailsOptions = {},
): Promise<ListEmailsResult> {
  const g = await client();
  const res = await g.users.messages.list({
    userId: 'me',
    q: options.query || undefined,
    labelIds: options.labelIds?.length ? options.labelIds : undefined,
    maxResults: options.maxResults ?? 10,
    pageToken: options.pageToken || undefined,
    includeSpamTrash: options.includeSpamTrash ?? false,
  });

  const ids = (res.data.messages ?? []).map((m) => m.id!).filter(Boolean);
  const emails = await mapLimit(ids, CONCURRENCY, async (id) => {
    const r = await g.users.messages.get({
      userId: 'me',
      id,
      format: 'full',
      fields: SUMMARY_FIELDS,
    });
    return toSummary(r.data);
  });

  return {
    emails,
    nextPageToken: res.data.nextPageToken ?? undefined,
    resultSizeEstimate: res.data.resultSizeEstimate ?? undefined,
  };
}

export interface EmailDetail extends EmailSummary {
  cc: string;
  replyTo: string;
  headerDate: string;
  body: string;
  bodyFormat: 'text' | 'html-converted' | 'none';
  attachments: AttachmentInfo[];
}

function charsetOf(part: MessagePart): string {
  const m = /charset\s*=\s*"?([^";\s]+)"?/i.exec(header(part, 'Content-Type'));
  return m?.[1] ?? 'utf-8';
}

function decodeText(buf: Buffer, charset: string): string {
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}

async function partText(
  g: gmail_v1.Gmail,
  messageId: string,
  part: MessagePart,
): Promise<string> {
  // Large text parts come back as an attachment reference instead of data.
  let data = part.body?.data;
  if (!data && part.body?.attachmentId) {
    const r = await g.users.messages.attachments.get({
      userId: 'me',
      messageId,
      id: part.body.attachmentId,
    });
    data = r.data.data;
  }
  return data ? decodeText(decodeBase64Url(data), charsetOf(part)) : '';
}

/** First non-attachment part of the given MIME type, depth-first. */
function findBodyPart(
  root: MessagePart | undefined,
  mimeType: string,
): MessagePart | undefined {
  for (const p of walkParts(root)) {
    if (p.mimeType === mimeType && !p.filename) return p;
  }
  return undefined;
}

async function toDetail(
  g: gmail_v1.Gmail,
  m: gmail_v1.Schema$Message,
): Promise<EmailDetail> {
  const plain = findBodyPart(m.payload, 'text/plain');
  const html = findBodyPart(m.payload, 'text/html');
  let body = '';
  let bodyFormat: EmailDetail['bodyFormat'] = 'none';
  if (plain) {
    body = (await partText(g, m.id!, plain)).trim();
    bodyFormat = 'text';
  }
  // Some senders ship an empty text/plain alongside the real HTML body.
  if (!body && html) {
    body = htmlToText(await partText(g, m.id!, html));
    bodyFormat = 'html-converted';
  }

  return {
    ...toSummary(m),
    cc: header(m.payload, 'Cc'),
    replyTo: header(m.payload, 'Reply-To'),
    headerDate: header(m.payload, 'Date'),
    body,
    bodyFormat,
    attachments: attachmentsOf(m),
  };
}

async function getFullMessage(
  g: gmail_v1.Gmail,
  id: string,
): Promise<gmail_v1.Schema$Message> {
  const r = await g.users.messages.get({ userId: 'me', id, format: 'full' });
  return r.data;
}

export async function getEmail(id: string): Promise<EmailDetail> {
  const g = await client();
  return toDetail(g, await getFullMessage(g, id));
}

export type BatchEmailResult =
  { ok: true; email: EmailDetail } | { ok: false; id: string; error: string };

export async function getEmails(ids: string[]): Promise<BatchEmailResult[]> {
  const g = await client();
  return mapLimit(ids, CONCURRENCY, async (id): Promise<BatchEmailResult> => {
    try {
      return {
        ok: true,
        email: await toDetail(g, await getFullMessage(g, id)),
      };
    } catch (err) {
      const e = err as { status?: number; message?: string };
      return {
        ok: false,
        id,
        error: `${e.status ? `HTTP ${e.status}: ` : ''}${e.message ?? String(err)}`,
      };
    }
  });
}

export async function getThread(id: string): Promise<EmailDetail[]> {
  const g = await client();
  const r = await g.users.threads.get({ userId: 'me', id, format: 'full' });
  const messages = r.data.messages ?? [];
  return mapLimit(messages, CONCURRENCY, (m) => toDetail(g, m));
}

export interface LabelInfo {
  id: string;
  name: string;
  type: string;
  messagesTotal: number;
  messagesUnread: number;
  threadsTotal: number;
  threadsUnread: number;
}

export async function listLabels(): Promise<LabelInfo[]> {
  const g = await client();
  const res = await g.users.labels.list({ userId: 'me' });
  // labels.list omits counts; labels.get includes them.
  const labels = await mapLimit(
    res.data.labels ?? [],
    CONCURRENCY,
    async (l) => (await g.users.labels.get({ userId: 'me', id: l.id! })).data,
  );
  return labels
    .map((l) => ({
      id: l.id ?? '',
      name: l.name ?? '',
      type: l.type ?? '',
      messagesTotal: l.messagesTotal ?? 0,
      messagesUnread: l.messagesUnread ?? 0,
      threadsTotal: l.threadsTotal ?? 0,
      threadsUnread: l.threadsUnread ?? 0,
    }))
    .sort(
      (a, b) =>
        // System labels first, then user labels alphabetically.
        Number(a.type === 'user') - Number(b.type === 'user') ||
        a.name.localeCompare(b.name),
    );
}

/**
 * Gmail attachment IDs change on every fetch, so they are useless as
 * handles across tool calls. Attachments are addressed by MIME part ID
 * instead (stable for a given message), and the current attachment ID is
 * resolved at download time.
 */
export async function getMessage(
  messageId: string,
): Promise<gmail_v1.Schema$Message> {
  return getFullMessage(await client(), messageId);
}

export async function listAttachments(
  messageId: string,
): Promise<AttachmentInfo[]> {
  return attachmentsOf(await getMessage(messageId));
}

/**
 * Downloads one attachment by part ID. Pass `message` (fetched with
 * getMessage) to avoid re-fetching it when downloading several parts.
 */
export async function downloadAttachment(
  messageId: string,
  partId: string,
  message?: gmail_v1.Schema$Message,
): Promise<{ filename: string; mimeType: string; data: Buffer }> {
  const g = await client();
  const m = message ?? (await getFullMessage(g, messageId));
  const part = [...walkParts(m.payload ?? undefined)].find(
    (p) => p.partId === partId,
  );
  if (!part) {
    throw new Error(
      `No part ${partId} in message ${messageId}. Re-run list_attachments to get current part IDs.`,
    );
  }

  // Small parts carry their data inline; larger ones need a separate fetch.
  let data = part.body?.data;
  if (!data && part.body?.attachmentId) {
    const r = await g.users.messages.attachments.get({
      userId: 'me',
      messageId,
      id: part.body.attachmentId,
    });
    data = r.data.data;
  }
  if (!data) throw new Error(`Part ${partId} has no downloadable content.`);

  const info = toAttachmentInfo(part);
  return {
    filename: info.filename,
    mimeType: info.mimeType,
    data: decodeBase64Url(data),
  };
}
