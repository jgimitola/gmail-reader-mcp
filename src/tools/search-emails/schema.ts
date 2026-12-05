import { z } from 'zod';

export const schema = z.object({
  query: z
    .string()
    .min(1)
    .describe(
      'Gmail search query — same syntax as the Gmail search box. Plain keywords ("invoice acme") or operators: from:, to:, subject:, has:attachment, filename:pdf, is:unread, label:, after:2024/01/01, before:, newer_than:7d, larger:5M, "exact phrase", OR, -exclude.',
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(10)
    .describe('Number of results to return (max 50)'),
  pageToken: z
    .string()
    .optional()
    .describe(
      'Token from a previous response ("nextPageToken") to fetch the next page',
    ),
  includeSpamTrash: z
    .boolean()
    .optional()
    .default(false)
    .describe('Also search Spam and Trash. Default false.'),
});

export type Input = z.infer<typeof schema>;
