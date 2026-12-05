import { formatDetail, text } from '../../format.js';
import { getEmail } from '../../mail.js';
import type { Input } from './schema.js';

export const description =
  'Get the full content of a specific email by its ID: headers, plain-text body (HTML-only emails are converted to text), and its attachment list. To fetch several emails at once use get_emails; for a whole conversation use get_thread.';

export async function handler({ id }: Input) {
  return text(formatDetail(await getEmail(id)));
}
