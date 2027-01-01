/**
 * A stand-in for Cognito that enforces the same rules the real one does, so tests can prove the
 * security properties without any network: the code exchange must present the PKCE verifier that
 * matches the challenge sent at the start, and the ID token carries the nonce we sent.
 */
import { pkceChallenge, type OidcClient, type VerifiedIdentity } from '../src/auth/oidc';

export interface FakeOidc extends OidcClient {
  /** Who the next person to finish signing in will be. */
  nextIdentity: VerifiedIdentity;
  /** Make the next code exchange fail, as if Cognito refused the code. */
  failExchange: boolean;
  revoked: string[];
}

export function createFakeOidc(): FakeOidc {
  let lastChallenge = '';
  let lastNonce = '';
  let lastRedirectUri = '';
  const fake: FakeOidc = {
    nextIdentity: { sub: 'sub-default', email: 'default@example.com', emailVerified: true },
    failExchange: false,
    revoked: [],

    authorizeUrl({ state, nonce, challenge, redirectUri, provider }) {
      lastChallenge = challenge;
      lastNonce = nonce;
      lastRedirectUri = redirectUri;
      const url = new URL('https://login.example.test/oauth2/authorize');
      url.search = new URLSearchParams({
        redirect_uri: redirectUri,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        ...(provider ? { identity_provider: provider } : {}),
      }).toString();
      return url.toString();
    },

    async exchange(_code, verifier, redirectUri) {
      if (fake.failExchange) throw new Error('invalid_grant');
      // Real Cognito also insists the redirect address is identical to the one used at the start.
      if (redirectUri !== lastRedirectUri) throw new Error('redirect_uri mismatch');
      // Real Cognito rejects a verifier that does not hash to the challenge it was given.
      if (pkceChallenge(verifier) !== lastChallenge) throw new Error('PKCE verifier mismatch');
      return { idToken: 'fake.id.token', refreshToken: 'fake-refresh' };
    },

    async verify(_idToken, expectedNonce) {
      if (expectedNonce !== lastNonce) throw new Error('nonce mismatch');
      return fake.nextIdentity;
    },

    async revoke(token) {
      fake.revoked.push(token);
    },

    logoutUrl: (origin) => `https://login.example.test/logout?logout_uri=${encodeURIComponent(origin + '/')}`,
  };
  return fake;
}
