import { text } from '../../format.js';
import { listLabels } from '../../mail.js';
import type { Input } from './schema.js';

export const description =
  'List all Gmail labels (system labels like INBOX/SENT and user-created labels) with their IDs and message/unread counts. Use a label ID with list_emails.';

export async function handler(_input: Input) {
  const labels = await listLabels();
  const body = labels
    .map(
      (l) =>
        `${l.name} (id: ${l.id}, ${l.type}, unread: ${l.messagesUnread}, total: ${l.messagesTotal})`,
    )
    .join('\n');
  return text(body || 'No labels found.');
}
