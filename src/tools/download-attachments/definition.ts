import { mkdirSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

import { sanitizeFilename, uniquePath } from '../../files.js';
import { text } from '../../format.js';
import { attachmentsOf, downloadAttachment, getMessage } from '../../mail.js';
import { formatSize } from '../../text.js';
import type { Input } from './schema.js';

export const description =
  'Download multiple attachments from an email in a single call and save them to disk. Omit partIds to download all file attachments. Returns the saved path for each file.';

export async function handler({
  messageId,
  partIds,
  saveTo,
  includeInline,
}: Input) {
  // Fetch the message once and reuse it for every part.
  const message = await getMessage(messageId);
  const all = attachmentsOf(message);

  const lines: string[] = [];
  let targets;
  if (partIds?.length) {
    const known = new Set(all.map((a) => a.partId));
    for (const id of partIds) {
      if (!known.has(id)) lines.push(`Not found: attachment part ${id}`);
    }
    targets = all.filter((a) => partIds.includes(a.partId));
  } else {
    targets = all.filter((a) => includeInline || !a.isInline);
  }

  if (targets.length === 0) {
    lines.push('No attachments to download.');
    return text(lines.join('\n'));
  }

  const dir = saveTo ?? join(homedir(), 'Downloads');
  mkdirSync(dir, { recursive: true });

  // Sequential on purpose: uniquePath checks disk, so parallel downloads of
  // same-named attachments could race into the same target path.
  for (const a of targets) {
    try {
      const att = await downloadAttachment(messageId, a.partId, message);
      const filePath = uniquePath(dir, sanitizeFilename(att.filename));
      writeFileSync(filePath, att.data, { flag: 'wx' });
      lines.push(`Saved: ${filePath} (${formatSize(att.data.length)})`);
    } catch (err) {
      lines.push(
        `Failed: ${a.filename} — ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return text(lines.join('\n'));
}
