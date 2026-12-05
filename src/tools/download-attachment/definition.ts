import { mkdirSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

import { sanitizeFilename, uniquePath } from '../../files.js';
import { text } from '../../format.js';
import { downloadAttachment } from '../../mail.js';
import { formatSize } from '../../text.js';
import type { Input } from './schema.js';

export const description =
  'Download a specific email attachment and save it to disk. Use list_attachments (or get_email) first to get the part ID. To save several (or all) attachments from an email in one call, use download_attachments instead. Returns the full path where the file was saved.';

export async function handler({ messageId, partId, saveTo }: Input) {
  const att = await downloadAttachment(messageId, partId);

  const dir = saveTo ?? join(homedir(), 'Downloads');
  mkdirSync(dir, { recursive: true });

  const filePath = uniquePath(dir, sanitizeFilename(att.filename));
  writeFileSync(filePath, att.data, { flag: 'wx' });

  return text(
    `Saved: ${filePath}\nSize: ${formatSize(att.data.length)}\nType: ${att.mimeType}`,
  );
}
