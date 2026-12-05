import { getSignedInAccount, startLoopbackAuth } from '../../auth.js';
import { text } from '../../format.js';
import type { Input } from './schema.js';

export const description =
  'Sign in to the Google account used by the other tools. Returns a Google sign-in URL: show it to the user and ask them to open it in a browser on this machine and grant read-only Gmail access. Run this when other tools report that authentication is required. Safe to call anytime — reports the current account if already signed in.';

export async function handler(_input: Input) {
  const account = await getSignedInAccount();
  if (account) {
    return text(
      `Already signed in as ${account}. Other tools are ready to use.`,
    );
  }

  const url = await startLoopbackAuth();
  return text(
    `Open this URL to sign in to Google and grant read-only Gmail access:\n${url}\n\n` +
      'Show the URL to the user and ask them to open it in a browser on this ' +
      'computer (the sign-in redirects to a temporary local listener, valid for ' +
      '10 minutes). Once they see "Signed in", retry the original request — no ' +
      'need to run this tool again.',
  );
}
