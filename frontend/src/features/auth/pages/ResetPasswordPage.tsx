import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { passwordIsValid, passwordProblem } from '@campushr/password-policy';
import {
  ArrowLeft,
  CheckCircle2,
  LoaderCircle,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/services/api';
import {
  confirmPasswordReset,
  passwordResetOptions,
  requestPasswordReset,
} from '../api/auth';
import { PasswordRequirements } from '../components/PasswordRequirements';

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    let active = true;
    void passwordResetOptions()
      .then((res) => {
        if (active) setEnabled(res.enabled);
      })
      .catch(() => {
        if (active) {
          setCheckFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [checkAttempt]);

  async function handleRequest(e: FormEvent) {
    e.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@')) {
      setError('Enter your registered college email address.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await requestPasswordReset(cleaned);
      setEmail(cleaned);
      setChallengeId(res.challengeId);
      setInfo(res.message);
      setStep('code');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not send reset code. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    const problem = passwordProblem(newPassword);
    if (problem) {
      setError(problem);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await confirmPasswordReset({
        challengeId,
        code: code.trim(),
        newPassword,
      });
      setStep('done');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not reset password. Check the code and try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-dvh flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-sm flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <div className="login-brand text-lg">
            <span className="brand-symbol size-9" aria-hidden="true">
              <ShieldCheck />
            </span>
            <span>
              Campus<span className="brand-hr">HR</span>
            </span>
          </div>
          <Link
            to="/login"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to sign in
          </Link>
        </div>

        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold text-foreground">
            Reset your password
          </h1>
          <p className="text-sm text-muted-foreground">
            Verify your college email with a 6-digit code to set a new password.
          </p>
        </header>

        {checkFailed ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-sm text-destructive">
              Could not check whether password reset is available. Check your
              connection and try again.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setCheckFailed(false);
                setCheckAttempt((count) => count + 1);
              }}
            >
              Try again
            </Button>
          </div>
        ) : enabled === null ? (
          <p className="text-sm text-muted-foreground">
            Checking password reset availability…
          </p>
        ) : enabled === false ? (
          <div className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
            Email password reset is currently unavailable on this server.
            Contact the JCET college office at 0836-2002117 or
            contactus@jcethbl.edu.in for account recovery.
          </div>
        ) : step === 'done' ? (
          <div className="flex flex-col gap-4">
            <div className="rounded-lg border bg-muted/30 p-4 text-sm text-foreground flex items-start gap-2.5">
              <CheckCircle2 className="size-5 shrink-0 mt-0.5 text-primary" />
              <div>
                <p className="font-semibold">Password updated</p>
                <p className="mt-0.5 text-xs">
                  Your password for <strong>{email}</strong> has been reset and
                  older sessions were signed out.
                </p>
              </div>
            </div>
            <Button onClick={() => navigate('/login', { replace: true })}>
              Return to Sign In
            </Button>
          </div>
        ) : step === 'email' ? (
          <form onSubmit={handleRequest} className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="reset-email">College Email</FieldLabel>
              <Input
                id="reset-email"
                type="email"
                autoComplete="email"
                placeholder="name@jcethbl.edu.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
              />
            </Field>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Mail className="size-4" />
              )}
              Send 6-digit code
            </Button>
          </form>
        ) : (
          <form onSubmit={handleConfirm} className="flex flex-col gap-4">
            {info && (
              <p className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                {info}
              </p>
            )}
            <Field>
              <FieldLabel htmlFor="reset-code">6-Digit Code</FieldLabel>
              <Input
                id="reset-code"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                disabled={busy}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reset-new-password">New Password</FieldLabel>
              <Input
                id="reset-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={busy}
              />
              <PasswordRequirements
                id="reset-password-requirements"
                password={newPassword}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reset-confirm-password">
                Confirm New Password
              </FieldLabel>
              <Input
                id="reset-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={busy}
              />
            </Field>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setStep('email');
                  setError('');
                }}
              >
                Change email
              </Button>
              <Button
                type="submit"
                className="flex-1"
                disabled={
                  busy ||
                  !/^\d{6}$/.test(code) ||
                  !passwordIsValid(newPassword) ||
                  newPassword !== confirmPassword
                }
              >
                {busy && <LoaderCircle className="size-4 animate-spin" />}
                Reset Password
              </Button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
