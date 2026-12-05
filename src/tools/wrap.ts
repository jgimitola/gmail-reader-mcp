import { AuthRequiredError } from '../auth.js';

type ToolResult = {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
};

/**
 * Wraps a tool handler so Gmail API/network errors come back as readable
 * tool output instead of a raw stack trace.
 */
export function wrapHandler<I>(
  fn: (input: I) => Promise<ToolResult>,
): (input: I) => Promise<ToolResult> {
  return async (input: I) => {
    try {
      return await fn(input);
    } catch (err) {
      return {
        content: [{ type: 'text' as const, text: friendlyError(err) }],
        isError: true,
      };
    }
  };
}

function friendlyError(err: unknown): string {
  if (err instanceof AuthRequiredError) return err.message;
  // GaxiosError: HTTP status on .status (or .response.status), Google's
  // error message on .message.
  const e = err as {
    status?: number;
    response?: { status?: number };
    message?: string;
  };
  const status = e?.status ?? e?.response?.status;
  const details = e?.message ?? String(err);
  switch (status) {
    case 400:
      return `Bad request — likely an invalid ID, label, or search query. Details: ${details}`;
    case 401:
      return 'Authentication failed or token expired. Run the authenticate tool to sign in again.';
    case 403:
      return `Permission denied. The Gmail API may not be enabled in the Google Cloud project, or the gmail.readonly scope was not granted. Details: ${details}`;
    case 404:
      return 'Not found. The message, thread, label, or attachment ID may be stale — re-run list_emails or list_attachments to get fresh IDs.';
    case 429:
      return 'Gmail API rate limit hit (429). Wait a moment and retry.';
    default:
      return `Request failed${status ? ` (HTTP ${status})` : ''}: ${details}`;
  }
}
