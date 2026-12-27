import { useState, type FormEvent } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState } from '@/components/shared/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { showAtOnce } from '@/lib/optimistic';
import { ApiError } from '@/services/api';
import {
  approveAccountRequest,
  rejectAccountRequest,
  type AccountRequest,
  type ApprovalInput,
  type HodDecision,
} from '../api/account-requests';
import { useAccountRequests } from '../hooks/useAccountRequests';
import {
  DepartmentSelect,
  DesignationSelect,
  EmploymentTypeSelect,
} from './PostSelects';
import { HodChoice, useDepartment } from './HodChoice';
import { HodLink } from './HodLink';
import { SignupSwitch } from './SignupSwitch';

const formSchema = z.object({
  firstName: z.string().trim().min(1, 'Enter the first name.').max(80),
  lastName: z.string().trim().min(1, 'Enter the last name.').max(80),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?[0-9 ()-]{7,20})?$/, 'Enter a valid phone number.'),
  departmentId: z.string().min(1, 'Choose a department.'),
  designationId: z.string().min(1, 'Choose a designation.'),
  employmentType: z.enum(['PERMANENT', 'CONTRACT', 'PROBATIONARY', 'VISITING']),
  joiningDate: z.literal('').or(z.iso.date('Enter a valid date.')),
  biometricPin: z
    .string()
    .trim()
    .regex(
      /^([A-Za-z0-9_-]{1,32})?$/,
      'Use letters, digits, underscores, or hyphens.',
    ),
});
type FormValues = z.infer<typeof formSchema>;

const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Something went wrong. Try again.';
const nameOf = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`;

/** Principal and Super Admin: staff who asked for a login on the Create account page. */
export function AccountRequestsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const requests = useAccountRequests(open);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = requests.data?.find((request) => request.id === chosenId);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setChosenId(null);
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="right"
        className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader>
          <SheetTitle>
            {chosen ? nameOf(chosen) : 'Account requests'}
          </SheetTitle>
          <SheetDescription>
            {chosen
              ? `${chosen.email} (email confirmed)`
              : 'Staff who confirmed their email and are waiting for a login.'}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-4 pb-6">
          {!chosen && (
            <>
              <SignupSwitch />
              <HodLink />
            </>
          )}
          {chosen ? (
            <Review
              key={chosen.id}
              request={chosen}
              // A slow decision must not close a different request.
              onBack={() => setChosenId((id) => (id === chosen.id ? null : id))}
            />
          ) : requests.isPending ? (
            <div
              role="status"
              aria-label="Loading account requests"
              className="flex flex-col gap-3"
            >
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="h-16 w-full" />
              ))}
            </div>
          ) : requests.isError ? (
            <EmptyState
              title="Couldn’t load requests"
              description={errorText(requests.error)}
              actionLabel="Try again"
              onAction={() => void requests.refetch()}
            />
          ) : requests.data.length === 0 ? (
            <EmptyState
              title="No one is waiting"
              description="New requests appear here once staff confirm their email."
            />
          ) : (
            <ul className="divide-y rounded-xl border">
              {requests.data.map((request) => (
                <li key={request.id}>
                  <button
                    type="button"
                    className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
                    onClick={() => setChosenId(request.id)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-semibold">{nameOf(request)}</span>
                      <span className="text-sm text-muted-foreground">
                        {request.designation.name}, {request.department.code}
                      </span>
                    </span>
                    {request.forHod && <Badge>HOD</Badge>}
                    {request.existingEmployee && (
                      <Badge variant="outline">In staff list</Badge>
                    )}
                    <ChevronRight
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Review({
  request,
  onBack,
}: {
  request: AccountRequest;
  onBack: () => void;
}) {
  const queryClient = useQueryClient();
  const [isRejecting, setIsRejecting] = useState(false);
  const refresh = () =>
    Promise.all(
      [['account-requests'], ['employees'], ['departments']].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  const approve = useMutation({
    mutationFn: ({ input, hod }: Approval) =>
      approveAccountRequest(request.id, input, hod),
    onSuccess: ({ employeeCode }, { hod }) => {
      toast.success(
        `${nameOf(request)} can now sign in as ${employeeCode}${hod?.asHod ? ' with HOD access' : ''}. Tell them, because no email is sent.`,
      );
      onBack();
      void refresh();
    },
    // Shows the new head or department, so it can be checked and approved again.
    onError: (error) =>
      error instanceof ApiError && error.code === 'HOD_CHANGED'
        ? refresh()
        : undefined,
  });

  return (
    <div className="flex flex-col gap-5">
      <Button
        variant="ghost"
        className="self-start"
        disabled={approve.isPending}
        onClick={onBack}
      >
        <ArrowLeft aria-hidden="true" />
        All requests
      </Button>
      {isRejecting ? (
        <RejectForm
          request={request}
          onCancel={() => setIsRejecting(false)}
          onDone={onBack}
        />
      ) : request.existingEmployee ? (
        <ExistingEmployee
          request={request}
          employee={request.existingEmployee}
          isSaving={approve.isPending}
          problem={approve.isError ? errorText(approve.error) : undefined}
          onApprove={approve.mutate}
          onReject={() => setIsRejecting(true)}
        />
      ) : (
        <ApprovalForm
          request={request}
          isSaving={approve.isPending}
          problem={approve.isError ? errorText(approve.error) : undefined}
          onApprove={approve.mutate}
          onReject={() => setIsRejecting(true)}
        />
      )}
    </div>
  );
}

interface Approval {
  /** Left out for someone already in the staff list. */
  input?: ApprovalInput;
  hod?: HodDecision;
}

interface DecisionProps {
  isSaving: boolean;
  problem?: string;
  onReject: () => void;
}

function DecisionButtons({
  isSaving,
  problem,
  onReject,
  approve,
}: DecisionProps & { approve?: React.ComponentProps<typeof Button> }) {
  return (
    <>
      {problem && <FieldError>{problem}</FieldError>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="destructive"
          disabled={isSaving}
          onClick={onReject}
        >
          Reject
        </Button>
        {approve && (
          <Button disabled={isSaving} aria-busy={isSaving} {...approve}>
            {isSaving && <LoaderCircle className="animate-spin" />}
            Approve
          </Button>
        )}
      </div>
    </>
  );
}

/** Already imported: approving only gives them a login. */
function ExistingEmployee({
  request,
  employee,
  onApprove,
  ...decision
}: DecisionProps & {
  request: AccountRequest;
  employee: NonNullable<AccountRequest['existingEmployee']>;
  onApprove: (approval: Approval) => void;
}) {
  const isSameDepartment = request.department.id === employee.department.id;
  const [asHod, setAsHod] = useState(isSameDepartment);
  const department = useDepartment(employee.department.id);
  return (
    <>
      <div className="flex flex-col gap-1 rounded-xl border p-4 text-sm">
        <p className="font-semibold">
          {nameOf(employee)}, {employee.employeeCode}
        </p>
        <p className="text-muted-foreground">
          {employee.designation.name}, {employee.department.name}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        {employee.status === 'ARCHIVED'
          ? 'This staff record uses the same email but is archived, so it can’t be given a login. Reject the request and ask them to use a different email.'
          : 'This email is already in the staff list. Approving gives this person a login and leaves their record as it is.'}
      </p>
      {request.forHod && employee.status === 'ACTIVE' && !isSameDepartment && (
        <p className="rounded-xl border border-destructive/40 p-4 text-sm">
          They asked to head {request.department.name}, but their staff record
          is in {employee.department.name}. If the record is wrong, correct its
          department first, then come back.
        </p>
      )}
      {request.forHod && employee.status === 'ACTIVE' && (
        <HodChoice
          name={nameOf(employee)}
          employeeCode={employee.employeeCode}
          department={department}
          checked={asHod}
          disabled={decision.isSaving}
          onChange={setAsHod}
        />
      )}
      <DecisionButtons
        {...decision}
        approve={
          employee.status === 'ARCHIVED'
            ? undefined
            : {
                type: 'button',
                onClick: () =>
                  onApprove({
                    hod: request.forHod
                      ? {
                          asHod,
                          hodDepartmentId: employee.department.id,
                          replacesHodId: department?.hod?.id ?? null,
                        }
                      : undefined,
                  }),
              }
        }
      />
    </>
  );
}

function ApprovalForm({
  request,
  onApprove,
  ...decision
}: DecisionProps & {
  request: AccountRequest;
  onApprove: (approval: Approval) => void;
}) {
  const [asHod, setAsHod] = useState(true);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      firstName: request.firstName,
      lastName: request.lastName,
      phone: request.phone,
      departmentId: String(request.department.id),
      designationId: request.designation.id
        ? String(request.designation.id)
        : '',
      employmentType: 'PERMANENT',
      joiningDate: '',
      biometricPin: '',
    },
  });
  const departmentId = Number(useWatch({ control, name: 'departmentId' }));
  const department = useDepartment(departmentId);
  const submit = handleSubmit((values, event) => {
    // A half-typed date reads as blank, so it would be saved as today.
    const form = event?.target as HTMLFormElement;
    if (form.querySelector<HTMLInputElement>('[type=date]')?.validity.badInput)
      return setError(
        'joiningDate',
        { message: 'Finish the date, or clear it.' },
        { shouldFocus: true },
      );
    onApprove({
      input: {
        ...values,
        phone: values.phone || null,
        joiningDate: values.joiningDate || null,
        biometricPin: values.biometricPin || null,
        departmentId: Number(values.departmentId),
        designationId: Number(values.designationId),
      },
      hod: request.forHod
        ? {
            asHod,
            hodDepartmentId: departmentId,
            replacesHodId: department?.hod?.id ?? null,
          }
        : undefined,
    });
  });
  const fieldError = (name: keyof FormValues) =>
    errors[name] && (
      <FieldError id={`request-${name}-error`}>
        {errors[name]?.message}
      </FieldError>
    );
  const described = (name: keyof FormValues, hint?: string) => ({
    id: `request-${name}`,
    'aria-invalid': Boolean(errors[name]),
    'aria-describedby':
      [errors[name] && `request-${name}-error`, hint]
        .filter(Boolean)
        .join(' ') || undefined,
  });
  const text = (name: 'firstName' | 'lastName' | 'phone', label: string) => (
    <Field data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={`request-${name}`}>{label}</FieldLabel>
      <Input {...described(name)} {...register(name)} />
      {fieldError(name)}
    </Field>
  );
  const choice = (
    name: 'departmentId' | 'designationId' | 'employmentType',
    label: string,
    Choice: typeof DepartmentSelect,
  ) => (
    <Field data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={`request-${name}`}>{label}</FieldLabel>
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <Choice
            ref={field.ref}
            value={field.value}
            onChange={field.onChange}
            {...described(name)}
          />
        )}
      />
      {fieldError(name)}
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        Check what they entered, then approve. CampusHR gives them the next
        employee ID and {request.forHod ? 'a login' : 'an ordinary staff login'}
        .
      </p>
      {request.possibleDuplicates.length > 0 && (
        <div className="flex flex-col gap-1 rounded-xl border border-destructive/40 p-4 text-sm">
          <p className="font-semibold">They may already be in the staff list</p>
          <ul>
            {request.possibleDuplicates.map((person) => (
              <li key={person.employeeCode} className="wrap-anywhere">
                {nameOf(person)}, {person.employeeCode} ({person.email})
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            If this is the same person, don’t approve yet. Change the email on
            that staff record to {request.email}, then come back: approving will
            give that record the login.
          </p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field data-invalid={Boolean(errors.joiningDate)}>
          <FieldLabel htmlFor="request-joiningDate">
            Joining date (optional)
          </FieldLabel>
          <Input
            type="date"
            {...described('joiningDate', 'request-joiningDate-hint')}
            {...register('joiningDate')}
          />
          <FieldDescription id="request-joiningDate-hint">
            If blank, today’s date is used. Leave and certificates depend on it,
            so correct it later in their profile.
          </FieldDescription>
          {fieldError('joiningDate')}
        </Field>
        <Field data-invalid={Boolean(errors.biometricPin)}>
          <FieldLabel htmlFor="request-biometricPin">
            Machine ID (optional)
          </FieldLabel>
          <Input
            autoComplete="off"
            {...described('biometricPin', 'request-biometricPin-hint')}
            {...register('biometricPin')}
          />
          <FieldDescription id="request-biometricPin-hint">
            Their ID on the eSSL machine. Punches aren’t saved without it.
          </FieldDescription>
          {fieldError('biometricPin')}
        </Field>
        {text('firstName', 'First name')}
        {text('lastName', 'Last name')}
        {choice('departmentId', 'Department', DepartmentSelect)}
        {choice('designationId', 'Designation', DesignationSelect)}
        {choice('employmentType', 'Employment type', EmploymentTypeSelect)}
        {text('phone', 'Phone')}
      </div>
      {request.forHod && (
        <HodChoice
          name={nameOf(request)}
          department={department}
          checked={asHod}
          disabled={decision.isSaving}
          onChange={setAsHod}
        />
      )}
      <DecisionButtons {...decision} approve={{ type: 'submit' }} />
    </form>
  );
}

function RejectForm({
  request,
  onCancel,
  onDone,
}: {
  request: AccountRequest;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const queryClient = useQueryClient();
  const queryKey = ['account-requests'];
  // The form closes at once, so the outcome is told in a message.
  const reject = useMutation({
    mutationFn: () => rejectAccountRequest(request.id, reason.trim()),
    onMutate: async () => {
      const undo = await showAtOnce<AccountRequest[]>(
        queryClient,
        queryKey,
        (shown) => shown.filter(({ id }) => id !== request.id),
      );
      onDone();
      return undo;
    },
    onSuccess: () =>
      toast.success(`${nameOf(request)}’s request was rejected.`),
    onError: (error, _input, undo) => {
      undo?.();
      toast.error(
        `${nameOf(request)}’s request was not rejected. ${errorText(error)}`,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (reason.trim().length < 3) return setProblem('Enter a short reason.');
    setProblem('');
    reject.mutate();
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field data-invalid={Boolean(problem)}>
        <FieldLabel htmlFor="reject-reason">Reason</FieldLabel>
        <Input
          id="reject-reason"
          autoFocus
          maxLength={300}
          value={reason}
          aria-invalid={Boolean(problem)}
          aria-describedby={
            problem
              ? 'reject-reason-hint reject-reason-error'
              : 'reject-reason-hint'
          }
          onChange={(event) => setReason(event.target.value)}
        />
        <FieldDescription id="reject-reason-hint">
          {request.forHod
            ? 'Emailed to them. They can use the HOD link again.'
            : 'Emailed to them. They can send a new request.'}
        </FieldDescription>
        {problem && <FieldError id="reject-reason-error">{problem}</FieldError>}
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={reject.isPending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={reject.isPending}
          aria-busy={reject.isPending}
        >
          Reject request
        </Button>
      </div>
    </form>
  );
}
