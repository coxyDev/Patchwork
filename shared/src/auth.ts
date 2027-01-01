/**
 * Sign-up and sign-in input rules, shared so the form can show the same errors the server would
 * give, before the request is sent. The server re-validates everything; the client check is only
 * for speed.
 */
import { z } from 'zod';

export const PASSWORD_MIN = 10;
// Upper bound keeps password hashing from being used as a CPU/memory DoS lever.
export const PASSWORD_MAX = 128;

// Trim and lower-case first, so "Ada@Example.com " and "ada@example.com" are the same account.
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Enter a valid email address' }));

export const SignupSchema = z.object({
  email,
  password: z
    .string()
    .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
    .max(PASSWORD_MAX, `Password must be at most ${PASSWORD_MAX} characters`),
  displayName: z.string().trim().min(1, 'Enter a display name').max(50),
});

export const LoginSchema = z.object({
  email,
  // No length rules on login: never reveal the password policy to a guesser.
  password: z.string().min(1, 'Enter your password').max(PASSWORD_MAX),
});

export type SignupInput = z.infer<typeof SignupSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;

/** What the API tells the client about the signed-in user. */
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

/** Which ways to sign in this server offers, so the page only shows buttons that will work. */
export interface ProvidersResponse {
  /** Email codes and passwords through Cognito's hosted login page. */
  cognito: boolean;
  google: boolean;
}

/** Sign-out answer. `logoutUrl` is set when the person must also be signed out of Cognito's own page. */
export interface LogoutResponse {
  logoutUrl: string | null;
}

/** `user` is null when nobody is signed in. */
export interface MeResponse {
  user: AuthUser | null;
}
