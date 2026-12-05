import { formatAttachment, text } from '../../format.js';
import { listAttachments } from '../../mail.js';
import type { Input } from './schema.js';

export const description =
  "List all attachments of a specific email. Returns each attachment's part ID, name, size, MIME type, and whether it is inline (embedded image/signature). Use download_attachment for one file, or download_attachments to save several (or all) in a single call.";

export async function handler({ messageId }: Input) {
  const attachments = await listAttachments(messageId);
  if (attachments.length === 0) return text('No attachments found.');
  return text(
    attachments.map((a, i) => formatAttachment(a, i + 1)).join('\n\n'),
  );
}
