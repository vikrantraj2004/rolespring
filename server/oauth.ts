import crypto from 'node:crypto';
import type { FetchLike } from './aiClient.ts';
import { isValidEmail, normalizeEmail } from './auth.js';

export type OAuthProvider = 'google' | 'github';

export const OAUTH_STATE_COOKIE_NAME = 'rs_oauth_state';
export const OAUTH_STATE_TTL_MINUTES = 10;
export const OAUTH_STATE_TTL_MS = OAUTH_STATE_TTL_MINUTES * 60 * 1000;

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';

const GITHUB_AUTH_ENDPOINT = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_ENDPOINT = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_ENDPOINT = 'https://api.github.com/user';
const GITHUB_USER_EMAILS_ENDPOINT = 'https://api.github.com/user/emails';

const OAUTH_HTTP_TIMEOUT_MS = 12_000;
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;

export interface OAuthProviderCredentials {
  clientId: string;
  clientSecret: string;
}

export interface OAuthConfig {
  google?: OAuthProviderCredentials | null;
  github?: OAuthProviderCredentials | null;
}

export interface OAuthVerifiedProfile {
  provider: OAuthProvider;
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
}

export type OAuthErrorCode =
  | 'cancelled'
  | 'provider_not_configured'
  | 'invalid_state'
  | 'invalid_credentials'
  | 'unverified_email'
  | 'account_conflict'
  | 'server_misconfigured'
  | 'oauth_failed';

export class OAuthExchangeError extends Error {
  readonly code: OAuthErrorCode;

  constructor(code: OAuthErrorCode, message: string) {
    super(message);
    this.name = 'OAuthExchangeError';
    this.code = code;
  }
}

export function isSupportedOAuthProvider(raw: unknown): raw is OAuthProvider {
  return raw === 'google' || raw === 'github';
}

function readCredentialPair(
  idKey: string,
  secretKey: string
): OAuthProviderCredentials | null {
  const clientId = process.env[idKey]?.trim() ?? '';
  const clientSecret = process.env[secretKey]?.trim() ?? '';
  if (!clientId || !clientSecret) {
    return null;
  }
  return { clientId, clientSecret };
}

export function resolveOAuthConfig(override?: OAuthConfig): {
  google: OAuthProviderCredentials | null;
  github: OAuthProviderCredentials | null;
} {
  return {
    google:
      override && 'google' in override
        ? override.google ?? null
        : readCredentialPair('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'),
    github:
      override && 'github' in override
        ? override.github ?? null
        : readCredentialPair('GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'),
  };
}

export function generateOAuthRandomToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashOAuthToken(rawValue: string): string {
  return crypto.createHash('sha256').update(rawValue, 'utf8').digest('hex');
}

export function computePkceCodeChallenge(codeVerifier: string): string {
  return crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export function constantTimeSha256Match(rawValue: string, expectedHexHash: string): boolean {
  if (!rawValue || !expectedHexHash || expectedHexHash.length !== 64) {
    return false;
  }
  try {
    const actualBuf = Buffer.from(hashOAuthToken(rawValue), 'hex');
    const expectedBuf = Buffer.from(expectedHexHash, 'hex');
    if (actualBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function constantTimeStringMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function formatOAuthStateCookieHeader(
  rawBinding: string,
  maxAgeSeconds: number,
  options: { secure?: boolean } = {}
): string {
  const parts = [
    `${OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(rawBinding)}`,
    'Path=/api/auth/oauth',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearOAuthStateCookieHeader(options: { secure?: boolean } = {}): string {
  const parts = [
    `${OAUTH_STATE_COOKIE_NAME}=`,
    'Path=/api/auth/oauth',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildGoogleAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export function buildGitHubAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GITHUB_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', 'read:user user:email');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

function safeHttpsAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString().slice(0, 500);
  } catch {
    return null;
  }
}

export interface GoogleJwk {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

let cachedGoogleJwks: { keys: GoogleJwk[]; fetchedAtMs: number } | null = null;

export function clearGoogleJwksCacheForTests(): void {
  cachedGoogleJwks = null;
}

async function fetchGoogleJwks(
  fetchImpl: FetchLike,
  forceRefresh = false
): Promise<GoogleJwk[]> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleJwks && now - cachedGoogleJwks.fetchedAtMs < JWKS_CACHE_TTL_MS) {
    return cachedGoogleJwks.keys;
  }

  const res = await fetchImpl(GOOGLE_JWKS_ENDPOINT, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new OAuthExchangeError('oauth_failed', 'Unable to retrieve Google signing keys.');
  }
  const body = (await res.json()) as { keys?: unknown };
  if (!body || !Array.isArray(body.keys)) {
    throw new OAuthExchangeError('oauth_failed', 'Google JWKS response was malformed.');
  }
  const keys = body.keys.filter(
    (k): k is GoogleJwk =>
      typeof k === 'object' &&
      k !== null &&
      typeof (k as GoogleJwk).kid === 'string' &&
      typeof (k as GoogleJwk).kty === 'string'
  );
  cachedGoogleJwks = { keys, fetchedAtMs: now };
  return keys;
}

function decodeJwtJsonPart<T>(b64Url: string): T {
  const json = Buffer.from(b64Url, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

export async function verifyGoogleIdToken(options: {
  idToken: string;
  clientId: string;
  expectedNonce: string;
  nowSec?: number;
  fetchImpl?: FetchLike;
  jwksKeys?: GoogleJwk[];
}): Promise<OAuthVerifiedProfile> {
  const parts = options.idToken.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new OAuthExchangeError('oauth_failed', 'Malformed Google ID token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = decodeJwtJsonPart(headerB64);
    payload = decodeJwtJsonPart(payloadB64);
  } catch {
    throw new OAuthExchangeError('oauth_failed', 'Invalid Google ID token encoding.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new OAuthExchangeError('oauth_failed', 'Unsupported Google ID token algorithm.');
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let keys = options.jwksKeys ?? (await fetchGoogleJwks(fetchImpl, false));
  let matchingJwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');

  if (!matchingJwk && !options.jwksKeys) {
    keys = await fetchGoogleJwks(fetchImpl, true);
    matchingJwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  }

  if (!matchingJwk) {
    throw new OAuthExchangeError('oauth_failed', 'Google signing key not found for ID token.');
  }

  let signatureValid = false;
  try {
    const publicKey = crypto.createPublicKey({
      key: matchingJwk as unknown as crypto.JsonWebKey,
      format: 'jwk',
    });
    signatureValid = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'ascii'),
      publicKey,
      Buffer.from(signatureB64, 'base64url')
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new OAuthExchangeError('oauth_failed', 'Google ID token signature verification failed.');
  }

  const iss = payload.iss;
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw new OAuthExchangeError('oauth_failed', 'Invalid Google ID token issuer.');
  }

  const aud = payload.aud;
  const audValid =
    aud === options.clientId ||
    (Array.isArray(aud) &&
      aud.includes(options.clientId) &&
      payload.azp === options.clientId);
  if (!audValid) {
    throw new OAuthExchangeError('invalid_credentials', 'Google ID token audience mismatch.');
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw new OAuthExchangeError('oauth_failed', 'Google ID token has expired.');
  }

  if (
    typeof payload.nonce !== 'string' ||
    !constantTimeStringMatch(payload.nonce, options.expectedNonce)
  ) {
    throw new OAuthExchangeError('invalid_state', 'Google ID token nonce validation failed.');
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
    throw new OAuthExchangeError('oauth_failed', 'Google ID token missing subject identifier.');
  }

  if (payload.email_verified !== true || typeof payload.email !== 'string') {
    throw new OAuthExchangeError(
      'unverified_email',
      'Your Google email address is not verified.'
    );
  }

  const normalizedEmail = normalizeEmail(payload.email);
  if (!isValidEmail(normalizedEmail)) {
    throw new OAuthExchangeError('unverified_email', 'Google returned an invalid email address.');
  }

  const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';
  const fallbackName = normalizedEmail.split('@')[0] || 'RoleSpring User';

  return {
    provider: 'google',
    providerAccountId: payload.sub.trim(),
    email: normalizedEmail,
    emailVerified: true,
    name: (rawName || fallbackName).slice(0, 100),
    avatarUrl: safeHttpsAvatarUrl(payload.picture),
  };
}

export async function exchangeAndVerifyGoogleCode(options: {
  code: string;
  codeVerifier: string;
  expectedNonce: string;
  redirectUri: string;
  credentials: OAuthProviderCredentials;
  fetchImpl?: FetchLike;
  nowSec?: number;
  jwksKeys?: GoogleJwk[];
}): Promise<OAuthVerifiedProfile> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: options.code,
    client_id: options.credentials.clientId,
    client_secret: options.credentials.clientSecret,
    redirect_uri: options.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: options.codeVerifier,
  });

  const tokenRes = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });

  let tokenPayload: Record<string, unknown> = {};
  try {
    tokenPayload = (await tokenRes.json()) as Record<string, unknown>;
  } catch {
    tokenPayload = {};
  }

  if (!tokenRes.ok) {
    const errType = String(tokenPayload.error ?? '');
    if (errType === 'invalid_client' || errType === 'unauthorized_client') {
      throw new OAuthExchangeError(
        'invalid_credentials',
        'Google OAuth client credentials are invalid.'
      );
    }
    throw new OAuthExchangeError(
      'oauth_failed',
      'Google authorization code exchange failed.'
    );
  }

  const idToken = tokenPayload.id_token;
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new OAuthExchangeError('oauth_failed', 'Google token response omitted id_token.');
  }

  return verifyGoogleIdToken({
    idToken,
    clientId: options.credentials.clientId,
    expectedNonce: options.expectedNonce,
    nowSec: options.nowSec,
    fetchImpl,
    jwksKeys: options.jwksKeys,
  });
}

interface GitHubEmailRecord {
  email?: unknown;
  primary?: unknown;
  verified?: unknown;
}

export async function exchangeAndVerifyGitHubCode(options: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  credentials: OAuthProviderCredentials;
  fetchImpl?: FetchLike;
}): Promise<OAuthVerifiedProfile> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: options.credentials.clientId,
    client_secret: options.credentials.clientSecret,
    code: options.code,
    redirect_uri: options.redirectUri,
    code_verifier: options.codeVerifier,
  });

  const tokenRes = await fetchImpl(GITHUB_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });

  let tokenPayload: Record<string, unknown> = {};
  try {
    tokenPayload = (await tokenRes.json()) as Record<string, unknown>;
  } catch {
    tokenPayload = {};
  }

  if (!tokenRes.ok || tokenPayload.error) {
    const errType = String(tokenPayload.error ?? '');
    if (errType === 'incorrect_client_credentials') {
      throw new OAuthExchangeError(
        'invalid_credentials',
        'GitHub OAuth client credentials are invalid.'
      );
    }
    if (errType === 'access_denied') {
      throw new OAuthExchangeError('cancelled', 'GitHub sign-in was cancelled.');
    }
    throw new OAuthExchangeError(
      'oauth_failed',
      'GitHub authorization code exchange failed.'
    );
  }

  const accessToken = tokenPayload.access_token;
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    throw new OAuthExchangeError('oauth_failed', 'GitHub did not return an access token.');
  }

  const apiHeaders = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RoleSpring-OAuth',
  };

  const userRes = await fetchImpl(GITHUB_USER_ENDPOINT, {
    method: 'GET',
    headers: apiHeaders,
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });
  if (!userRes.ok) {
    throw new OAuthExchangeError('oauth_failed', 'Unable to fetch GitHub user profile.');
  }
  const userProfile = (await userRes.json()) as {
    id?: unknown;
    login?: unknown;
    name?: unknown;
    avatar_url?: unknown;
  };
  if (
    (typeof userProfile.id !== 'number' && typeof userProfile.id !== 'string') ||
    !String(userProfile.id).trim()
  ) {
    throw new OAuthExchangeError('oauth_failed', 'GitHub user profile omitted account ID.');
  }

  // Always check /user/emails so private-email accounts work and email ownership is verified.
  const emailsRes = await fetchImpl(GITHUB_USER_EMAILS_ENDPOINT, {
    method: 'GET',
    headers: apiHeaders,
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });
  if (!emailsRes.ok) {
    throw new OAuthExchangeError(
      'unverified_email',
      'Unable to read your verified GitHub email address.'
    );
  }

  const emailsPayload = (await emailsRes.json()) as unknown;
  const emailList = Array.isArray(emailsPayload)
    ? (emailsPayload as GitHubEmailRecord[])
    : [];

  const verifiedPrimary = emailList.find(
    (item) =>
      item?.verified === true &&
      item?.primary === true &&
      typeof item.email === 'string' &&
      isValidEmail(normalizeEmail(item.email))
  );
  const verifiedAny = emailList.find(
    (item) =>
      item?.verified === true &&
      typeof item.email === 'string' &&
      isValidEmail(normalizeEmail(item.email))
  );
  const selectedEmail = verifiedPrimary ?? verifiedAny;

  if (!selectedEmail || typeof selectedEmail.email !== 'string') {
    throw new OAuthExchangeError(
      'unverified_email',
      'Your GitHub account does not have a verified email address.'
    );
  }

  const normalizedEmail = normalizeEmail(selectedEmail.email);
  const displayName =
    (typeof userProfile.name === 'string' && userProfile.name.trim()) ||
    (typeof userProfile.login === 'string' && userProfile.login.trim()) ||
    normalizedEmail.split('@')[0] ||
    'RoleSpring User';

  return {
    provider: 'github',
    providerAccountId: String(userProfile.id).trim(),
    email: normalizedEmail,
    emailVerified: true,
    name: displayName.slice(0, 100),
    avatarUrl: safeHttpsAvatarUrl(userProfile.avatar_url),
  };
}
