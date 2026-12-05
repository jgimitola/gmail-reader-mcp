import { formatDetail, text } from '../../format.js';
import { getThread } from '../../mail.js';
import type { Input } from './schema.js';

export const description =
  'Get every message of a Gmail conversation (thread) in chronological order, with full plain-text bodies and attachment lists.';

export async function handler({ threadId }: Input) {
  const messages = await getThread(threadId);
  if (messages.length === 0) return text('Thread has no messages.');
  return text(
    messages
      .map(
        (m, i) =>
          `===== Message ${i + 1}/${messages.length} =====\n${formatDetail(m)}`,
      )
      .join('\n\n'),
  );
}
