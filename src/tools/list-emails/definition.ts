import { formatSummary, text } from '../../format.js';
import { ListEmailsResult, listEmails } from '../../mail.js';
import type { Input } from './schema.js';

export const description =
  'List emails in a Gmail label (default INBOX), newest first, optionally narrowed with a Gmail search query. Returns IDs, thread IDs, subject, sender, date, unread/attachment flags, and a snippet. Use pageToken to page through results.';

export function formatList(
  { emails, nextPageToken }: ListEmailsResult,
  emptyMessage: string,
): string {
  if (emails.length === 0) return emptyMessage;
  const body = emails.map((m, i) => formatSummary(m, i + 1)).join('\n\n');
  return nextPageToken
    ? `${body}\n\n(More results exist. Use pageToken="${nextPageToken}" for the next page.)`
    : body;
}

export async function handler({ label, query, maxResults, pageToken }: Input) {
  const result = await listEmails({
    labelIds: label ? [label] : undefined,
    query,
    maxResults,
    pageToken,
  });
  return text(formatList(result, 'No emails found.'));
}
