import { z } from 'zod';

export const PASSWORD_MIN = 10;
// Upper bound keeps password hashing from being used as a CPU/memory DoS lever.
export const PASSWORD_MAX = 128;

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

export interface MeResponse {
  user: AuthUser | null;
}
