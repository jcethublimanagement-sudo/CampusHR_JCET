import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  createPath,
  Link,
  Navigate,
  useLocation,
  useNavigate,
  type Path,
} from 'react-router-dom';
import {
  ArrowRight,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { PasswordResetDialog } from '../components/PasswordResetDialog';
import { FullPageLoader } from '@/components/shared/FullPageLoader';
import { ApiError } from '@/services/api';
import { useSession } from '../hooks/useSession';

const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Enter your employee ID or college email.'),
  password: z.string().min(1, 'Enter your password.'),
  remember: z.boolean(),
});
type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: Partial<Path> } | null)?.from;
  const destination =
    from?.pathname && from.pathname !== '/login'
      ? createPath(from)
      : '/dashboard';
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    setValue,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '', remember: false },
  });
  if (session.status === 'loading') {
    return <FullPageLoader label="Checking your sign-in…" />;
  }
  if (session.status === 'signedIn') {
    return <Navigate to={destination} replace />;
  }
  const submit = handleSubmit(async (values) => {
    try {
      await session.login(values);
      navigate(destination, { replace: true });
    } catch (error) {
      setError('root', {
        message:
          error instanceof ApiError
            ? error.message
            : 'Something went wrong. Try again.',
      });
    }
  });
  return (
    <main className="login-page">
      <section className="login-story" aria-label="JCET campus">
        <div className="login-institution">
          <img
            src="/assets/jcet-logo.png"
            alt="JGI — JCET institutional logo"
            width="56"
            height="56"
          />
          <div>
            <p>
              Jain College of Engineering
              <br />
              and Technology
            </p>
            <span>Hubballi, Karnataka</span>
          </div>
        </div>
        <div className="login-story-copy">
          <h2>
            People at the heart
            <br />
            of our campus.
          </h2>
          <p>
            A connected workspace for the people
            <br className="hidden xl:block" /> who make academic excellence
            possible.
          </p>
        </div>
        <div className="login-campus">
          <picture>
            <source media="(width >= 768px)" srcSet="/assets/jcet-campus.png" />
            <img
              src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
              alt="JCET Hubballi campus architectural visual"
              width="656"
              height="305"
            />
          </picture>
          <div>
            <span>OUR CAMPUS. OUR PEOPLE.</span>
            <p>One institution. One connected team.</p>
          </div>
        </div>
        <div className="login-story-footer">
          <span>JCET HUBBALLI</span>
          <span>Established 2017 · CET E265</span>
        </div>
      </section>
      <section className="login-form-panel" aria-label="CampusHR login">
        <div className="login-mobile-brand">
          <img
            src="/assets/jcet-logo.png"
            width="44"
            height="44"
            alt="JCET institutional logo"
          />
          <span>JCET Hubballi</span>
        </div>
        <div className="login-form-content">
          <div className="login-brand">
            <span className="brand-symbol" aria-hidden="true">
              <ShieldCheck />
            </span>
            <span>
              Campus<span className="brand-hr">HR</span>
            </span>
          </div>
          <header className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold text-primary">
              Welcome back
            </h1>
            <p className="text-base text-muted-foreground">
              Sign in to your campus workspace.
            </p>
          </header>
          <form onSubmit={submit} noValidate className="flex flex-col gap-5">
            <FieldGroup>
              <Field data-invalid={Boolean(errors.identifier)}>
                <FieldLabel htmlFor="identifier">
                  Employee ID or college email
                </FieldLabel>
                <Input
                  id="identifier"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="JCET-CSE-021 or name@jcethbl.edu.in"
                  aria-invalid={Boolean(errors.identifier)}
                  aria-describedby={
                    errors.identifier ? 'identifier-error' : undefined
                  }
                  {...register('identifier')}
                />
                {errors.identifier && (
                  <FieldError id="identifier-error">
                    {errors.identifier.message}
                  </FieldError>
                )}
              </Field>
              <Field data-invalid={Boolean(errors.password)}>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={
                      errors.password ? 'password-error' : undefined
                    }
                    {...register('password')}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      aria-pressed={showPassword}
                      size="icon-sm"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? <EyeOff /> : <Eye />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {errors.password && (
                  <FieldError id="password-error">
                    {errors.password.message}
                  </FieldError>
                )}
              </Field>
            </FieldGroup>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="remember-control" htmlFor="remember">
                <input
                  id="remember"
                  type="checkbox"
                  {...register('remember')}
                />
                Remember me
              </label>
              <PasswordResetDialog
                onComplete={(email) => {
                  setValue('identifier', email);
                  setValue('password', '');
                }}
              />
            </div>
            {errors.root && (
              <FieldError id="login-error">{errors.root.message}</FieldError>
            )}
            <Button
              type="submit"
              variant="accent"
              disabled={isSubmitting}
              className="w-full"
              aria-busy={isSubmitting}
            >
              {isSubmitting ? (
                <LoaderCircle
                  className="animate-spin"
                  data-icon="inline-start"
                />
              ) : (
                <LockKeyhole data-icon="inline-start" />
              )}
              {isSubmitting ? 'Opening your workspace…' : 'Login'}
              {!isSubmitting && <ArrowRight data-icon="inline-end" />}
            </Button>
          </form>
          <p className="text-center text-sm text-muted-foreground">
            New to CampusHR?{' '}
            <Link
              to="/create-account"
              className="inline-flex min-h-11 items-center font-medium text-interactive underline-offset-4 hover:underline"
            >
              Create an account
            </Link>
          </p>
        </div>
        <footer className="login-form-footer">
          Jain College of Engineering and Technology, Hubballi
          <br />
          <span>CampusHR</span>
        </footer>
      </section>
    </main>
  );
}
