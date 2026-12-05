import { z } from 'zod';

export const schema = z.object({
  label: z
    .string()
    .optional()
    .default('INBOX')
    .describe(
      'Label ID to list. System labels: INBOX, SENT, DRAFT, SPAM, TRASH, STARRED, IMPORTANT, UNREAD, CATEGORY_PERSONAL, CATEGORY_SOCIAL, CATEGORY_PROMOTIONS, CATEGORY_UPDATES, CATEGORY_FORUMS. For user labels use the ID from list_labels. Pass an empty string for all mail.',
    ),
  query: z
    .string()
    .optional()
    .describe(
      'Optional Gmail search query to narrow results, e.g. "is:unread", "from:someone@example.com", "after:2024/01/01 before:2024/02/01", "has:attachment".',
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(10)
    .describe('Number of emails to return (max 50)'),
  pageToken: z
    .string()
    .optional()
    .describe(
      'Token from a previous response ("nextPageToken") to fetch the next page',
    ),
});

export type Input = z.infer<typeof schema>;
