import { randomBytes } from 'crypto';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import { homedir } from 'os';
import path from 'path';

import { AsyncEntry } from '@napi-rs/keyring';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';

// Read-only: this server can never send, modify, or delete mail.
const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];
const APP_DIR_NAME = 'gmail-reader-mcp';
const KEYRING_ACCOUNT = 'oauth-refresh-token';
// How long the loopback listener waits for the browser redirect.
const AUTH_TIMEOUT_MS = 10 * 60_000;

export function getConfig(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET environment variables are required. ' +
        'Create a Google Cloud OAuth client of type "Desktop app" with the Gmail API ' +
        'enabled and set both values from it.',
    );
  }
  return { clientId, clientSecret };
}

interface StoredCredentials {
  email: string;
  refreshToken: string;
}

/**
 * Per-user OS data directory, used only for the plaintext fallback. Tokens
 * must never live inside the package or a project folder: they would be
 * world-shared on global installs and one `git add -f` away from publishing.
 */
function dataDir(): string {
  if (process.platform === 'win32') {
    return path.join(
      process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local'),
      APP_DIR_NAME,
    );
  }
  if (process.platform === 'darwin') {
    return path.join(homedir(), 'Library', 'Application Support', APP_DIR_NAME);
  }
  return path.join(
    process.env.XDG_CONFIG_HOME ?? path.join(homedir(), '.config'),
    APP_DIR_NAME,
  );
}

/**
 * Credential storage: the OS credential store (Windows Credential Manager,
 * macOS Keychain, Linux Secret Service) when available, otherwise a
 * permission-restricted plaintext file with a warning on stderr.
 */
interface CredentialStore {
  load(): Promise<StoredCredentials | null>;
  save(creds: StoredCredentials): Promise<void>;
  clear(): Promise<void>;
}

class KeyringStore implements CredentialStore {
  private entry = new AsyncEntry(APP_DIR_NAME, KEYRING_ACCOUNT);
  async load() {
    const raw = await this.entry.getPassword();
    return raw ? parseCredentials(raw) : null;
  }
  async save(creds: StoredCredentials) {
    await this.entry.setPassword(JSON.stringify(creds));
  }
  async clear() {
    await this.entry.deleteCredential();
  }
}

class FileStore implements CredentialStore {
  private file = path.join(dataDir(), 'credentials.json');
  async load() {
    try {
      return parseCredentials(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return null;
    }
  }
  async save(creds: StoredCredentials) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(creds), { mode: 0o600 });
    if (process.platform !== 'win32') fs.chmodSync(this.file, 0o600);
  }
  async clear() {
    fs.rmSync(this.file, { force: true });
  }
}

function parseCredentials(raw: string): StoredCredentials | null {
  try {
    const c = JSON.parse(raw) as Partial<StoredCredentials>;
    return c.email && c.refreshToken
      ? { email: c.email, refreshToken: c.refreshToken }
      : null;
  } catch {
    return null;
  }
}

let storePromise: Promise<CredentialStore> | null = null;

function getStore(): Promise<CredentialStore> {
  storePromise ??= (async () => {
    const keyring = new KeyringStore();
    try {
      // Probe: a missing entry resolves null; an unusable store rejects.
      await keyring.load();
      return keyring;
    } catch (err) {
      const fallback = new FileStore();
      console.error(
        `Warning: OS credential store unavailable (${err instanceof Error ? err.message : err}). ` +
          `Falling back to a plaintext token file in ${dataDir()} — protect this directory.`,
      );
      return fallback;
    }
  })();
  return storePromise;
}

/**
 * Thrown when a request needs the user to sign in. Tool handlers surface the
 * message as tool output so the model can tell the user exactly what to do —
 * auth must never silently block inside a tool call.
 */
export class AuthRequiredError extends Error {}

let authedClient: { email: string; client: OAuth2Client } | null = null;

let pendingAuth: {
  url: string;
  expiresAt: number;
  server: http.Server;
} | null = null;

function newClient(redirectUri?: string): OAuth2Client {
  const { clientId, clientSecret } = getConfig();
  return new OAuth2Client({ clientId, clientSecret, redirectUri });
}

async function fetchEmailAddress(client: OAuth2Client): Promise<string> {
  const res = await client.request<{ emailAddress: string }>({
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
  });
  return res.data.emailAddress;
}

function closePending() {
  pendingAuth?.server.close();
  pendingAuth = null;
}

function htmlPage(title: string, message: string): string {
  const esc = (s: string) =>
    s.replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c]!,
    );
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">` +
    `<h1>${esc(title)}</h1><p>${esc(message)}</p></body></html>`
  );
}

/**
 * Starts the OAuth loopback flow (Authorization Code + PKCE, redirect to a
 * one-shot listener on 127.0.0.1) and resolves as soon as the consent URL is
 * ready, while the listener keeps waiting in the background. Google's device
 * code flow does not allow Gmail scopes, so loopback is the only option for
 * a local app. Calling again while a flow is pending returns the same URL.
 */
export async function startLoopbackAuth(): Promise<string> {
  if (pendingAuth && Date.now() < pendingAuth.expiresAt) {
    return pendingAuth.url;
  }
  closePending();
  getConfig();

  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${port}`;

  const client = newClient(redirectUri);
  const { codeVerifier, codeChallenge } =
    await client.generateCodeVerifierAsync();
  const state = randomBytes(16).toString('hex');
  const url = client.generateAuthUrl({
    access_type: 'offline',
    // Force consent so Google always returns a refresh token, even if the
    // user granted access before (e.g. after sign_out or a cache wipe).
    prompt: 'consent',
    scope: SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    // Omit entirely when unset: an empty login_hint still ends up in the URL.
    ...(process.env.GMAIL_ACCOUNT
      ? { login_hint: process.env.GMAIL_ACCOUNT }
      : {}),
  });

  // Every request carries a fresh pending object; handlers compare against it
  // so a superseded listener can never complete the flow.
  const pending = { url, expiresAt: Date.now() + AUTH_TIMEOUT_MS, server };
  pendingAuth = pending;

  const timer = setTimeout(() => {
    if (pendingAuth === pending) closePending();
    else server.close();
  }, AUTH_TIMEOUT_MS);
  timer.unref();
  server.on('close', () => clearTimeout(timer));

  server.on('request', async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', redirectUri);
    const send = (status: number, title: string, message: string) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(htmlPage(title, message));
    };

    if (reqUrl.pathname !== '/') return send(404, 'Not found', '');
    // Ignore anything not carrying our state (stray requests, CSRF).
    if (reqUrl.searchParams.get('state') !== state) {
      return send(400, 'Invalid request', 'State mismatch.');
    }

    const error = reqUrl.searchParams.get('error');
    const code = reqUrl.searchParams.get('code');
    try {
      if (error) throw new Error(`Google returned "${error}".`);
      if (!code) throw new Error('No authorization code in the redirect.');

      const { tokens } = await client.getToken({
        code,
        codeVerifier,
        redirect_uri: redirectUri,
      });
      if (!tokens.refresh_token) {
        throw new Error('Google did not return a refresh token.');
      }
      if (!tokens.scope?.split(' ').includes(SCOPES[0])) {
        throw new Error(
          'Gmail read access was not granted. Sign in again and tick the Gmail permission box.',
        );
      }
      client.setCredentials(tokens);
      const email = await fetchEmailAddress(client);

      const store = await getStore();
      await store.save({ email, refreshToken: tokens.refresh_token });
      authedClient = {
        email,
        client: newClientWithToken(tokens.refresh_token),
      };
      console.error(`Signed in as ${email}.`);
      send(
        200,
        'Signed in',
        `Gmail access granted for ${email}. You can close this tab and return to your assistant.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Sign-in did not complete: ${msg}`);
      send(400, 'Sign-in failed', `${msg} Ask your assistant to try again.`);
    } finally {
      if (pendingAuth === pending) pendingAuth = null;
      server.close();
    }
  });

  console.error(`Open this URL to sign in to Gmail: ${url}`);
  return url;
}

function newClientWithToken(refreshToken: string): OAuth2Client {
  const client = newClient();
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}

/**
 * Signs out: cancels any pending sign-in, revokes the refresh token at Google
 * (best effort), and deletes it from local storage. Returns the account that
 * was removed, or null if none was stored.
 */
export async function clearAuth(): Promise<{
  email: string | null;
  revoked: boolean;
}> {
  closePending();
  authedClient = null;

  const store = await getStore();
  const creds = await store.load();
  if (!creds) return { email: null, revoked: false };

  let revoked = false;
  try {
    await newClient().revokeToken(creds.refreshToken);
    revoked = true;
  } catch (err) {
    console.error(
      `Token revocation failed (removing it locally anyway): ${err instanceof Error ? err.message : err}`,
    );
  }
  await store.clear();
  return { email: creds.email, revoked };
}

/** Email of the signed-in account, or null when not authenticated. */
export async function getSignedInAccount(): Promise<string | null> {
  if (authedClient) return authedClient.email;
  const creds = await (await getStore()).load();
  return creds?.email ?? null;
}

function isInvalidGrant(err: unknown): boolean {
  const e = err as {
    message?: string;
    response?: { data?: { error?: string } };
  };
  return (
    e?.response?.data?.error === 'invalid_grant' ||
    /invalid_grant/.test(e?.message ?? '')
  );
}

/**
 * Returns an OAuth2 client with a valid access token. google-auth-library
 * caches the access token and refreshes it automatically before expiry.
 */
export async function getAuthClient(): Promise<OAuth2Client> {
  if (!authedClient) {
    const creds = await (await getStore()).load();
    if (!creds) {
      if (pendingAuth && Date.now() < pendingAuth.expiresAt) {
        throw new AuthRequiredError(
          `Sign-in is still pending. Open this URL to grant access: ${pendingAuth.url}\n` +
            'Retry this request after signing in.',
        );
      }
      throw new AuthRequiredError(
        'Not signed in to a Google account. Run the authenticate tool first, ' +
          'then retry this request.',
      );
    }
    authedClient = {
      email: creds.email,
      client: newClientWithToken(creds.refreshToken),
    };
  }

  const { email, client } = authedClient;
  try {
    await client.getAccessToken();
  } catch (err) {
    if (!isInvalidGrant(err)) throw err;
    // Refresh token expired or revoked: drop it so the next authenticate run
    // starts clean instead of looping on refresh failures.
    authedClient = null;
    await (await getStore()).clear();
    throw new AuthRequiredError(
      `The saved session for ${email} has expired or was revoked. ` +
        '(Apps whose OAuth consent screen is in "Testing" mode get refresh tokens ' +
        'that expire after 7 days.) Run the authenticate tool to sign in again, ' +
        'then retry this request.',
    );
  }
  return client;
}
