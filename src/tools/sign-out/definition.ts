import { clearAuth } from '../../auth.js';
import { text } from '../../format.js';
import type { Input } from './schema.js';

export const description =
  "Sign out of the Google account: revokes this app's access token at Google, removes the saved session from this machine, and cancels any pending sign-in. After this, the authenticate tool must be run again before other tools work.";

export async function handler(_input: Input) {
  const { email, revoked } = await clearAuth();
  if (!email) return text('No saved session found — already signed out.');
  return text(
    `Signed out: ${email}. ` +
      (revoked
        ? 'Access was revoked at Google. '
        : 'Could not reach Google to revoke access (removed locally only; revoke at https://myaccount.google.com/permissions if needed). ') +
      'Run the authenticate tool to sign in again.',
  );
}
