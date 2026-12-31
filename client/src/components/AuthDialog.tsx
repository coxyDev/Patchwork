import { useEffect, useRef, useState } from 'react';
import { LoginSchema, PASSWORD_MIN, SignupSchema } from '@patchwork/shared';
import { ApiError } from '../api';
import { useAuth } from '../authStore';

type Errors = Partial<Record<'displayName' | 'email' | 'password', string>>;

export function AuthDialog() {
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
          <button type="button" className="btn btn--ghost" onClick={closeDialog} aria-label="Close">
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
