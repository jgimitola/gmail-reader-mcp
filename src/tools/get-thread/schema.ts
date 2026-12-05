import { z } from 'zod';

export const schema = z.object({
  threadId: z
    .string()
    .describe(
      'The thread ID (the "Thread" field from list_emails, search_emails, or get_email)',
    ),
});

export type Input = z.infer<typeof schema>;
