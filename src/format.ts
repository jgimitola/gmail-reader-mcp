import type { AttachmentInfo, EmailDetail, EmailSummary } from './mail.js';
import { formatSize } from './text.js';

export function text(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

export function formatSummary(m: EmailSummary, index: number): string {
  return [
    `[${index}] ID: ${m.id}`,
    `    Thread: ${m.threadId}`,
    `    Subject: ${m.subject}`,
    `    From: ${m.from}`,
    `    Date: ${m.date}`,
    `    Unread: ${m.unread} | Attachments: ${m.hasAttachments}`,
    `    Labels: ${m.labels.join(', ')}`,
    `    Snippet: ${m.snippet.slice(0, 200)}`,
  ].join('\n');
}

export function formatAttachment(a: AttachmentInfo, index: number): string {
  return [
    `[${index}] Part ID: ${a.partId}`,
    `    Name: ${a.filename}`,
    `    Size: ${formatSize(a.size)}`,
    `    Type: ${a.mimeType}`,
    `    Inline: ${a.isInline}`,
  ].join('\n');
}

export function formatDetail(m: EmailDetail): string {
  const attachments = m.attachments.length
    ? m.attachments
        .map(
          (a) =>
            `${a.filename} (part ${a.partId}, ${a.mimeType}, ${formatSize(a.size)}${a.isInline ? ', inline' : ''})`,
        )
        .join('; ')
    : 'none';
  const lines = [
    `ID: ${m.id}`,
    `Thread: ${m.threadId}`,
    `Subject: ${m.subject}`,
    `From: ${m.from}`,
    `To: ${m.to}`,
  ];
  if (m.cc) lines.push(`Cc: ${m.cc}`);
  if (m.replyTo) lines.push(`Reply-To: ${m.replyTo}`);
  lines.push(
    `Date: ${m.headerDate || m.date}`,
    `Labels: ${m.labels.join(', ')}`,
    `Attachments: ${attachments}`,
    m.bodyFormat === 'html-converted'
      ? '--- (body converted from HTML)'
      : '---',
    m.body || '(no text body)',
  );
  return lines.join('\n');
}
