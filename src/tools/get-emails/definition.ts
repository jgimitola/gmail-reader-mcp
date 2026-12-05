import { formatDetail, text } from '../../format.js';
import { getEmails } from '../../mail.js';
import type { Input } from './schema.js';

export const description =
  'Get the full content of multiple emails by their IDs in one call (fetched concurrently). Much faster than calling get_email repeatedly. Returns headers, plain-text body, and attachment list for each.';

export async function handler({ ids }: Input) {
  const results = await getEmails(ids);
  return text(
    results
      .map(
        (r, i) =>
          `===== [${i + 1}/${results.length}] =====\n` +
          (r.ok
            ? formatDetail(r.email)
            : `Failed to fetch ${r.id}: ${r.error}`),
      )
      .join('\n\n'),
  );
}
