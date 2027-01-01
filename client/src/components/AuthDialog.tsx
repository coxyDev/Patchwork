/**
 * The sign-in dialog. With Cognito set up on the server (the normal case) it is a short choice screen:
 * Google, or email. Cognito's hosted page then handles the code, the password and account creation, so
 * we never see a password. Without Cognito (local development) it falls back to the built-in
 * email-and-password form below, so the app still works on a laptop with no AWS.
 */
import { useEffect, useRef, useState } from 'react';
import { LoginSchema, PASSWORD_MIN, SignupSchema } from '@patchwork/shared';
import { ApiError } from '../api';
import { useAuth } from '../authStore';

type Errors = Partial<Record<'displayName' | 'email' | 'password', string>>;

export function AuthDialog() {
  const cognito = useAuth((s) => s.providers.cognito);
  return cognito ? <ChooseMethod /> : <PasswordForm />;
}

/** The standard four-colour Google "G", as Google's branding guidelines ask for on a sign-in button. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function ChooseMethod() {
  const dialog = useAuth((s) => s.dialog)!;
  const google = useAuth((s) => s.providers.google);
  const { signInWith, closeDialog } = useAuth.getState();
  // Leaving the page takes a moment; lock the buttons so a double click does not start two sign-ins.
  const [leaving, setLeaving] = useState(false);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeDialog();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeDialog]);

  const go = (provider: 'google' | 'email') => {
    setLeaving(true);
    signInWith(provider);
  };

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && closeDialog()}>
      <div className="dialog dialog--auth" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <div className="dialog__head">
          <h2 id="auth-title">Sign in to Patchwork</h2>
          <button type="button" className="btn btn--ghost btn--icon" onClick={closeDialog} aria-label="Close">
            ×
          </button>
        </div>

        <div className="form signin">
          <p className="signin__lede">{dialog.reason ?? 'Save your patches and open them from anywhere.'}</p>
          {dialog.error && (
            <p className="form__error" role="alert">
              {dialog.error}
            </p>
          )}

          {google && (
            <>
              <button ref={first} type="button" className="btn btn--provider" disabled={leaving} onClick={() => go('google')}>
                <GoogleMark />
                {leaving ? 'Taking you there…' : 'Continue with Google'}
              </button>
              <div className="signin__or" aria-hidden="true">
                <span>or</span>
              </div>
            </>
          )}
          <button ref={google ? undefined : first} type="button" className="btn btn--primary" disabled={leaving} onClick={() => go('email')}>
            {leaving ? 'Taking you there…' : 'Continue with email'}
          </button>

          <p className="signin__note">
            We email you a one-time code, or you can use a password. New here? You can create your account on the next screen.
          </p>
        </div>
      </div>
    </div>
  );
}

/** The built-in email-and-password form. Used only when Cognito is not configured. */
function PasswordForm() {
  const dialog = useAuth((s) => s.dialog)!;
  const { login, signup, closeDialog, switchMode } = useAuth.getState();
  const isSignup = dialog.mode === 'signup';

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);

  // Reset feedback when flipping between the two forms; keep what was typed.
  useEffect(() => {
    setErrors({});
    setFormError(null);
    firstField.current?.focus();
  }, [dialog.mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeDialog();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeDialog]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setFormError(null);

    const parsed = isSignup
      ? SignupSchema.safeParse({ email, password, displayName })
      : LoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const next: Errors = {};
      // Keep only the first message per field.
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof Errors;
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});

    setBusy(true);
    try {
      if (isSignup) await signup(parsed.data as Parameters<typeof signup>[0]);
      else await login(parsed.data);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && closeDialog()}>
      <form
        className="dialog dialog--auth"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        onSubmit={submit}
        noValidate
      >
        <div className="dialog__head">
          <h2 id="auth-title">{isSignup ? 'Create your account' : 'Sign in'}</h2>
          <button type="button" className="btn btn--ghost btn--icon" onClick={closeDialog} aria-label="Close">
            ×
          </button>
        </div>

        <div className="form">
          {dialog.reason && <p className="form__reason">{dialog.reason}</p>}

          {isSignup && (
            <Field label="Display name" error={errors.displayName}>
              <input
                ref={firstField}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="nickname"
                maxLength={50}
                aria-invalid={!!errors.displayName}
              />
            </Field>
          )}

          <Field label="Email" error={errors.email}>
            <input
              ref={isSignup ? undefined : firstField}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
              aria-invalid={!!errors.email}
            />
          </Field>

          <Field
            label="Password"
            error={errors.password}
            hint={isSignup ? `At least ${PASSWORD_MIN} characters. A few random words work well.` : undefined}
          >
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              aria-invalid={!!errors.password}
            />
          </Field>

          {formError && (
            <p className="form__error" role="alert">
              {formError}
            </p>
          )}

          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}
          </button>

          <p className="form__switch">
            {isSignup ? 'Already have an account?' : 'New to Patchwork?'}{' '}
            <button type="button" className="link" onClick={() => switchMode(isSignup ? 'login' : 'signup')}>
              {isSignup ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {error ? <span className="field__error">{error}</span> : hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}
