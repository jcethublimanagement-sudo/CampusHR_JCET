import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  LoaderCircle,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { z } from 'zod';
import { passwordIsValid, passwordProblem } from '@campushr/password-policy';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/services/api';
import {
  requestSignup,
  signupOptions,
  verifySignup,
  type SignupInput,
} from '../api/signup';
import { CampusStory } from '../components/CampusStory';
import { PasswordRequirements } from '../components/PasswordRequirements';

const formSchema = z.object({
  firstName: z.string().trim().min(1, 'Enter your first name.').max(80),
  lastName: z.string().trim().min(1, 'Enter your last name.').max(80),
  email: z.email('Enter a valid email address.').max(254),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number.'),
  departmentId: z.string().min(1, 'Choose your department.'),
  designationId: z.string(),
  password: z.string().superRefine((password, context) => {
    if (!passwordIsValid(password))
      context.addIssue({ code: 'custom', message: passwordProblem(password) });
  }),
});
// HODs are not asked for a designation. The approver chooses it.
const staffFormSchema = formSchema.extend({
  designationId: z.string().min(1, 'Choose your designation.'),
});
type FormValues = z.infer<typeof formSchema>;

const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Something went wrong. Try again.';

export default function CreateAccountPage() {
  const { hash } = useLocation();
  // Present, even if cut short, when they opened the link sent to HODs.
  const hodToken = new URLSearchParams(hash.slice(1)).get('hod') ?? undefined;
  const isHod = hodToken !== undefined;
  const options = useQuery({
    queryKey: ['signup', 'options', hodToken],
    queryFn: () => signupOptions(hodToken),
  });
  const linkRefused =
    isHod &&
    options.error instanceof ApiError &&
    [400, 410].includes(options.error.status);
  const [sent, setSent] = useState<{
    details: SignupInput;
    requestId: string;
    resendAfter: number;
  } | null>(null);
  const [step, setStep] = useState<'details' | 'code' | 'done'>('details');

  return (
    <main className="login-page" data-form="long">
      <CampusStory />
      <section className="login-form-panel" aria-label="Create an account">
        <div className="login-form-content">
          <div className="flex items-center justify-between gap-3">
            <div className="login-brand">
              <span className="brand-symbol" aria-hidden="true">
                <ShieldCheck />
              </span>
              <span>
                Campus<span className="brand-hr">HR</span>
              </span>
            </div>
            <Link
              to="/login"
              className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Sign in
            </Link>
          </div>
          {options.data && (options.data.enabled || step !== 'details') && (
            <Steps current={STEPS.findIndex(({ id }) => id === step)} />
          )}

          {options.isPending ? (
            <div
              role="status"
              aria-label="Loading the form"
              className="flex flex-col gap-4"
            >
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="h-11 w-full" />
              ))}
            </div>
          ) : options.isLoadingError && linkRefused ? (
            <Notice title="This HOD link doesn’t work">
              <p>
                It has expired, was turned off, or was not copied fully. Ask the
                Super Admin for a new one.
              </p>
            </Notice>
          ) : options.isLoadingError ? (
            <Notice title="Couldn’t load the form">
              <p>{errorText(options.error)}</p>
              <Button variant="outline" onClick={() => void options.refetch()}>
                Try again
              </Button>
            </Notice>
          ) : !options.data.enabled && step === 'details' ? (
            <Notice title="Not open right now">
              <p>
                Creating your own account is not available right now. Contact
                the college office at 0836-2002117 or contactus@jcethbl.edu.in.
              </p>
            </Notice>
          ) : step === 'done' ? (
            <Done email={sent?.details.email ?? ''} />
          ) : (
            <>
              {/* Stays mounted, so going back keeps what was typed. */}
              <div hidden={step !== 'details'}>
                <DetailsForm
                  options={options.data}
                  hodToken={hodToken}
                  onSent={(next) => {
                    setSent(next);
                    setStep('code');
                  }}
                />
              </div>
              {step === 'code' && sent && (
                <CodeForm
                  key={sent.requestId}
                  sent={sent}
                  onResent={setSent}
                  onBack={() => setStep('details')}
                  onDone={() => setStep('done')}
                />
              )}
            </>
          )}
        </div>
        <footer className="login-form-footer">
          Jain College of Engineering and Technology, Hubballi
          <br />
          <span>CampusHR</span> ·{' '}
          <Link
            to="/privacy"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            Privacy policy
          </Link>
        </footer>
      </section>
    </main>
  );
}

const STEPS = [
  { id: 'details', label: 'Your details' },
  { id: 'code', label: 'Email code' },
  { id: 'done', label: 'Approval' },
] as const;

function Steps({ current }: { current: number }) {
  return (
    <ol aria-label="Steps" className="grid grid-cols-3 gap-2">
      {STEPS.map(({ id, label }, index) => (
        <li
          key={id}
          aria-current={index === current ? 'step' : undefined}
          className={cn(
            'border-t-3 pt-2 text-sm transition-colors',
            index <= current
              ? 'border-interactive font-medium text-foreground'
              : 'text-muted-foreground',
          )}
        >
          {label}
        </li>
      ))}
    </ol>
  );
}

function Notice({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 text-sm text-muted-foreground">
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      {children}
    </div>
  );
}

type Sent = { details: SignupInput; requestId: string; resendAfter: number };

function DetailsForm({
  options,
  hodToken,
  onSent,
}: {
  options: Awaited<ReturnType<typeof signupOptions>>;
  hodToken?: string;
  onSent: (sent: Sent) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(hodToken ? formSchema : staffFormSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      departmentId: '',
      designationId: '',
      password: '',
    },
  });
  const password = useWatch({ control, name: 'password' });

  const submit = handleSubmit(async (values) => {
    const details: SignupInput = {
      ...values,
      email: values.email.toLowerCase(),
      departmentId: Number(values.departmentId),
      designationId: hodToken ? undefined : Number(values.designationId),
      hodToken,
    };
    try {
      onSent({ details, ...(await requestSignup(details)) });
    } catch (error) {
      setError('root', { message: errorText(error) });
    }
  });

  const fieldError = (name: keyof FormValues) =>
    errors[name] && (
      <FieldError id={`${name}-error`}>{errors[name]?.message}</FieldError>
    );
  const described = (name: keyof FormValues, hint?: string) => ({
    id: name,
    'aria-invalid': Boolean(errors[name]),
    'aria-describedby':
      [errors[name] && `${name}-error`, hint].filter(Boolean).join(' ') ||
      undefined,
  });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-primary">
          {hodToken ? 'Create your HOD account' : 'Create your account'}
        </h1>
        <p className="text-base text-muted-foreground">
          {hodToken
            ? 'For JCET heads of department. Choose the department you head. The Super Admin checks your details before giving you HOD access.'
            : 'For JCET faculty and staff. HODs need the link from the Super Admin, and the Principal gets an account from them.'}
        </p>
      </header>
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.firstName)}>
            <FieldLabel htmlFor="firstName">First name</FieldLabel>
            <Input
              autoComplete="given-name"
              {...described('firstName')}
              {...register('firstName')}
            />
            {fieldError('firstName')}
          </Field>
          <Field data-invalid={Boolean(errors.lastName)}>
            <FieldLabel htmlFor="lastName">Last name</FieldLabel>
            <Input
              autoComplete="family-name"
              {...described('lastName')}
              {...register('lastName')}
            />
            {fieldError('lastName')}
          </Field>
          <Field data-invalid={Boolean(errors.email)}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              {...described('email', 'email-hint')}
              {...register('email')}
            />
            <FieldDescription id="email-hint">
              We’ll email a code here.
            </FieldDescription>
            {fieldError('email')}
          </Field>
          <Field data-invalid={Boolean(errors.phone)}>
            <FieldLabel htmlFor="phone">Phone</FieldLabel>
            <Input
              type="tel"
              autoComplete="tel"
              {...described('phone')}
              {...register('phone')}
            />
            {fieldError('phone')}
          </Field>
          <Field
            className="sm:col-span-2"
            data-invalid={Boolean(errors.departmentId)}
          >
            <FieldLabel htmlFor="departmentId">Department</FieldLabel>
            <Controller
              control={control}
              name="departmentId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    ref={field.ref}
                    className="w-full"
                    {...described('departmentId')}
                  >
                    <SelectValue placeholder="Choose your department" />
                  </SelectTrigger>
                  <SelectContent>
                    {options.departments.map(({ id, name }) => (
                      <SelectItem key={id} value={String(id)}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {fieldError('departmentId')}
          </Field>
          {!hodToken && (
            <Field
              className="sm:col-span-2"
              data-invalid={Boolean(errors.designationId)}
            >
              <FieldLabel htmlFor="designationId">Designation</FieldLabel>
              <Controller
                control={control}
                name="designationId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger
                      ref={field.ref}
                      className="w-full"
                      {...described('designationId')}
                    >
                      <SelectValue placeholder="Choose your designation" />
                    </SelectTrigger>
                    <SelectContent>
                      {(['TEACHING', 'NON_TEACHING'] as const).map(
                        (category) => (
                          <SelectGroup key={category}>
                            <SelectLabel>
                              {category === 'TEACHING'
                                ? 'Teaching'
                                : 'Non-teaching'}
                            </SelectLabel>
                            {options.designations
                              .filter((row) => row.category === category)
                              .map(({ id, name }) => (
                                <SelectItem key={id} value={String(id)}>
                                  {name}
                                </SelectItem>
                              ))}
                          </SelectGroup>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                )}
              />
              {fieldError('designationId')}
            </Field>
          )}
        </div>
        <Field data-invalid={Boolean(errors.password)}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <InputGroup>
            <InputGroupInput
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              maxLength={72}
              {...described('password', 'password-rules')}
              {...register('password')}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                size="icon-sm"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff /> : <Eye />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {fieldError('password')}
          <PasswordRequirements id="password-rules" password={password} />
        </Field>
        {errors.root && <FieldError>{errors.root.message}</FieldError>}
        <Button
          type="submit"
          variant="accent"
          disabled={isSubmitting}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Mail aria-hidden="true" />
          )}
          {isSubmitting ? 'Sending the code…' : 'Email me a code'}
        </Button>
      </form>
    </div>
  );
}

function CodeForm({
  sent,
  onResent,
  onBack,
  onDone,
}: {
  sent: Sent;
  onResent: (sent: Sent) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [seconds, setSeconds] = useState(sent.resendAfter);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const verify = useMutation({
    mutationFn: () => verifySignup({ requestId: sent.requestId, code }),
    onSuccess: onDone,
    onError: (error) => {
      setProblem(errorText(error));
      input.current?.focus();
    },
  });
  const resend = useMutation({
    mutationFn: () => requestSignup(sent.details),
    onSuccess: (next) => onResent({ details: sent.details, ...next }),
    onError: (error) => setProblem(errorText(error)),
  });
  const busy = verify.isPending || resend.isPending;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code)) {
      setProblem('Enter the six-digit code.');
      input.current?.focus();
      return;
    }
    setProblem('');
    verify.mutate();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-primary">
          Check your email
        </h1>
        <p className="text-sm text-muted-foreground">
          We sent a six-digit code to{' '}
          <strong className="wrap-anywhere text-foreground">
            {sent.details.email}
          </strong>
          . It works for 10 minutes. Look in your spam folder too.
        </p>
      </header>
      <Field data-invalid={Boolean(problem)}>
        <FieldLabel htmlFor="signup-code">Code</FieldLabel>
        <Input
          ref={input}
          id="signup-code"
          className="font-mono tracking-widest"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? 'signup-code-error' : undefined}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
            setProblem('');
          }}
        />
        {problem && <FieldError id="signup-code-error">{problem}</FieldError>}
      </Field>
      <Button type="submit" variant="accent" disabled={busy} aria-busy={busy}>
        {verify.isPending && <LoaderCircle className="animate-spin" />}
        Confirm and send for approval
      </Button>
      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={busy || seconds > 0}
          onClick={() => {
            setProblem('');
            resend.mutate();
          }}
        >
          {seconds > 0 ? `Send a new code in ${seconds}s` : 'Send a new code'}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onBack}>
          Change my details
        </Button>
      </div>
    </form>
  );
}

function Done({ email }: { email: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex flex-col items-start gap-4">
      <CheckCircle2 className="size-9 text-primary" aria-hidden="true" />
      <div className="flex flex-col gap-2">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl font-semibold text-primary outline-none"
        >
          Waiting for approval
        </h1>
        <p className="text-sm text-muted-foreground">
          The Super Admin will check your details. You can’t sign in until then.
          We won’t send an email when you’re approved, so try signing in later
          with{' '}
          <strong className="wrap-anywhere text-foreground">{email}</strong> and
          the password you chose.
        </p>
      </div>
      <Button asChild variant="outline">
        <Link to="/login">Back to sign in</Link>
      </Button>
    </div>
  );
}
