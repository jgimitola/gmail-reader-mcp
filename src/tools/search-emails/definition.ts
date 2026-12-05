import { text } from '../../format.js';
import { listEmails } from '../../mail.js';
import { formatList } from '../list-emails/definition.js';
import type { Input } from './schema.js';

export const description =
  'Search all Gmail mail using Gmail search syntax (keywords plus operators like from:, subject:, has:attachment, after:, newer_than:). Searches subject, body, sender, recipients, and attachment names.';

export async function handler({
  query,
  maxResults,
  pageToken,
  includeSpamTrash,
}: Input) {
  const result = await listEmails({
    query,
    maxResults,
    pageToken,
    includeSpamTrash,
  });
  return text(formatList(result, 'No results found.'));
}
