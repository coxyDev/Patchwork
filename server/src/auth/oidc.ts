/**
 * Talking to Amazon Cognito. Patchwork uses Cognito's hosted login page ("managed login") for the
 * actual sign-in (email code, password, Google) and only does the server half of the OAuth
 * "authorization code + PKCE" dance itself:
 *
 *   1. we send the browser to Cognito with a one-time `state`, a `nonce` and a PKCE challenge;
 *   2. the person signs in there; Cognito sends the browser back to us with a one-time `code`;
 *   3. we swap the code for tokens (proving who we are with the client secret and the PKCE verifier);
 *   4. we check the ID token's signature and claims, then start our own session cookie.
 *
 * This module is the only place that knows Cognito's URLs and token format. Routes use the
 * `OidcClient` interface, so tests can supply a fake and never touch the network.
 */
import { createHash, randomBytes } from 'node:crypto';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { OidcConfig } from '../config';

/** What we need to know about a person once their sign-in has been verified. */
export interface VerifiedIdentity {
  /** Cognito's stable id for this sign-in identity. The same person via Google and via email code has two of these. */
  sub: string;
  email: string;
  /** Has the identity provider confirmed this person controls the email address? */
  emailVerified: boolean;
  name?: string;
}

export interface OidcClient {
  /** Where to send the browser to start signing in. `provider` skips Cognito's method picker. */
  authorizeUrl(input: { state: string; nonce: string; challenge: string; redirectUri: string; provider?: 'Google' }): string;
  /** Swap the one-time code for tokens. `redirectUri` must be the one used at the start. Throws if Cognito refuses it. */
  exchange(code: string, verifier: string, redirectUri: string): Promise<{ idToken: string; refreshToken?: string }>;
  /** Check an ID token's signature and claims (issuer, audience, expiry, nonce). Throws if anything is off. */
  verify(idToken: string, expectedNonce: string): Promise<VerifiedIdentity>;
  /** Tell Cognito we are done with a refresh token, so it cannot be used later. Never throws. */
  revoke(refreshToken: string): Promise<void>;
  /** Where to send the browser to end the person's Cognito session (so "sign in" asks again after sign-out). */
  logoutUrl(origin: string): string;
}

/** A fresh random value, URL-safe. 32 bytes = 256 bits, far beyond guessing. */
export const randomToken = () => randomBytes(32).toString('base64url');

/** PKCE: the challenge is the SHA-256 of the secret verifier, so only we can finish the exchange. */
export const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** A network call that never hangs a request forever. */
const TIMEOUT_MS = 10_000;

export function createCognitoClient(cfg: OidcConfig): OidcClient {
  // Verifies signatures against the pool's public keys (fetched once, then cached) and checks the
  // issuer, the audience (our client id), that it is an ID token, and that it has not expired.
  const verifier = CognitoJwtVerifier.create({
    userPoolId: cfg.userPoolId,
    clientId: cfg.clientId,
    tokenUse: 'id',
  });
  const basicAuth = `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64')}`;

  return {
    authorizeUrl({ state, nonce, challenge, redirectUri, provider }) {
      const url = new URL(`${cfg.domainUrl}/oauth2/authorize`);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: cfg.clientId,
        redirect_uri: redirectUri,
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        ...(provider ? { identity_provider: provider } : {}),
      }).toString();
      return url.toString();
    },

    async exchange(code, codeVerifier, redirectUri) {
      const res = await fetch(`${cfg.domainUrl}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basicAuth },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: cfg.clientId,
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        // Cognito's error body names the reason (invalid_grant, invalid_client...). It holds nothing secret.
        const reason = await res.text().catch(() => '');
        throw new Error(`Cognito token exchange failed (${res.status}): ${reason.slice(0, 200)}`);
      }
      const body = (await res.json()) as { id_token?: string; refresh_token?: string };
      if (!body.id_token) throw new Error('Cognito token response had no id_token');
      return { idToken: body.id_token, refreshToken: body.refresh_token };
    },

    async verify(idToken, expectedNonce) {
      const claims = await verifier.verify(idToken);
      // The nonce ties this token to the sign-in *we* started, so a token obtained some other way cannot be replayed here.
      if (claims.nonce !== expectedNonce) throw new Error('ID token nonce does not match');
      const email = claims.email;
      if (typeof email !== 'string' || !email) throw new Error('ID token has no email');
      return {
        sub: claims.sub,
        email: email.toLowerCase(),
        // Compared as text so both the boolean true and the string "true" (seen with some federated sign-ins) count.
        emailVerified: String(claims.email_verified) === 'true',
        name: typeof claims.name === 'string' ? claims.name : undefined,
      };
    },

    async revoke(refreshToken) {
      try {
        await fetch(`${cfg.domainUrl}/oauth2/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basicAuth },
          body: new URLSearchParams({ token: refreshToken, client_id: cfg.clientId }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // Best effort: the token expires in an hour anyway and we never stored it.
      }
    },

    logoutUrl(origin) {
      const url = new URL(`${cfg.domainUrl}/logout`);
      url.search = new URLSearchParams({ client_id: cfg.clientId, logout_uri: `${origin}/` }).toString();
      return url.toString();
    },
  };
}
