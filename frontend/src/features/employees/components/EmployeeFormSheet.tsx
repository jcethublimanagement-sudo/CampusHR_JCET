import { useEffect } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ApiError } from '@/services/api';
import { getEmployee, updateEmployee, type Employee } from '../api/employees';
import { campusToday } from '../utils/dates';
import {
  DepartmentSelect,
  DesignationSelect,
  EmploymentTypeSelect,
} from './PostSelects';

const optional = z.string().trim().max(200);
const formFields = z.object({
  firstName: z.string().trim().min(1, 'Enter the first name.').max(80),
  lastName: z.string().trim().min(1, 'Enter the last name.').max(80),
  email: z.email('Enter a valid email address.'),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?[0-9 ()-]{7,20})?$/, 'Enter a valid phone number.'),
  departmentId: z.string().min(1, 'Choose a department.'),
  employeeCode: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9-]{1,30}$/,
      'Use letters, digits and hyphens.',
    ),
  biometricPin: z
    .string()
    .trim()
    .regex(
      /^([A-Za-z0-9_-]{1,32})?$/,
      'Use letters, digits, underscores, or hyphens.',
    ),
  designationId: z.string().min(1, 'Choose a designation.'),
  employmentType: z.enum(
    ['PERMANENT', 'CONTRACT', 'PROBATIONARY', 'VISITING'],
    {
      error: 'Choose an employment type.',
    },
  ),
  joiningDate: z.iso.date('Enter the joining date.'),
  probationEndDate: z.string(),
  contractEndDate: z.string(),
  retirementDate: z.string(),
  qualification: optional,
  specialization: optional,
  experienceYears: z
    .string()
    .regex(/^([0-5]?\d|60)?$/, 'Enter whole years, 0–60.'),
  // Asked only when the department, designation or employment type changes.
  postChange: z.enum(['', 'posting', 'correction']),
  effectiveDate: z.string(),
  orderRef: z.string().trim().max(100),
});

/** HR Admins are reminded about these. */
const STAFF_DATES = [
  {
    name: 'probationEndDate',
    label: 'Probation ends (optional)',
    hint: 'Reminder 30 days before.',
  },
  {
    name: 'contractEndDate',
    label: 'Contract ends (optional)',
    hint: 'Reminder 60 days before.',
  },
  {
    name: 'retirementDate',
    label: 'Retires on (optional)',
    hint: 'Reminder 180 days before.',
  },
] as const;

const formSchema = formFields.superRefine((values, context) => {
  for (const { name } of STAFF_DATES) {
    if (values[name] && values[name] < values.joiningDate) {
      context.addIssue({
        code: 'custom',
        path: [name],
        message: 'This can’t be before the joining date.',
      });
    }
  }
});
type FormValues = z.infer<typeof formSchema>;

const blank = (value: string) => value.trim() || null;

function toValues(employee?: Employee): FormValues {
  return {
    firstName: employee?.firstName ?? '',
    lastName: employee?.lastName ?? '',
    email: employee?.email ?? '',
    phone: employee?.phone ?? '',
    departmentId: employee ? String(employee.department.id) : '',
    employeeCode: employee?.employeeCode ?? '',
    biometricPin: employee?.biometricPin ?? '',
    designationId: employee ? String(employee.designation.id) : '',
    employmentType: employee?.employmentType ?? ('' as 'PERMANENT'),
    joiningDate: employee?.joiningDate ?? '',
    probationEndDate: employee?.probationEndDate ?? '',
    contractEndDate: employee?.contractEndDate ?? '',
    retirementDate: employee?.retirementDate ?? '',
    qualification: employee?.qualification ?? '',
    specialization: employee?.specialization ?? '',
    experienceYears:
      employee?.experienceYears == null ? '' : String(employee.experienceYears),
    postChange: '',
    effectiveDate: campusToday(),
    orderRef: '',
  };
}

const POST_CHANGES = [
  {
    value: 'posting',
    label: 'New posting',
    hint: 'They moved to this post. The old one stays in their service history.',
  },
  {
    value: 'correction',
    label: 'Correction',
    hint: 'The record was wrong. This fixes the latest entry.',
  },
] as const;

/** Edit an employee (HR). New hires are added through Onboarding. */
export function EmployeeFormSheet({
  open,
  onOpenChange,
  employee,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee?: Employee;
}) {
  const queryClient = useQueryClient();
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toValues(employee),
  });

  useEffect(() => {
    if (open) reset(toValues(employee));
  }, [open, employee, reset]);

  // Replaces the opened copy when someone else changed the record.
  const loadLatest = useMutation({
    mutationFn: getEmployee,
    onSuccess: (latest) => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      reset(toValues(latest));
      // reset() forgets the fields until they render again.
      requestAnimationFrame(() => setFocus('firstName'));
      toast.success('Latest details loaded. Make your changes again.');
    },
    onError: (error) =>
      toast.error(
        error instanceof ApiError
          ? error.message
          : 'Could not load. Try again.',
      ),
  });
  const current = loadLatest.data ?? employee;
  const close = () => {
    loadLatest.reset();
    onOpenChange(false);
  };

  const [departmentId, designationId, employmentType, postChange] = useWatch({
    control,
    name: ['departmentId', 'designationId', 'employmentType', 'postChange'],
  });
  const hasNewPost =
    current !== undefined &&
    (departmentId !== String(current.department.id) ||
      designationId !== String(current.designation.id) ||
      employmentType !== current.employmentType);

  const save = useMutation({
    mutationFn: (values: FormValues) => {
      const input = {
        firstName: values.firstName,
        lastName: values.lastName,
        email: values.email,
        phone: blank(values.phone),
        departmentId: Number(values.departmentId),
        employeeCode: values.employeeCode,
        biometricPin: blank(values.biometricPin),
        designationId: Number(values.designationId),
        employmentType: values.employmentType,
        joiningDate: values.joiningDate,
        probationEndDate: blank(values.probationEndDate),
        contractEndDate: blank(values.contractEndDate),
        retirementDate: blank(values.retirementDate),
        qualification: blank(values.qualification),
        specialization: blank(values.specialization),
        experienceYears:
          values.experienceYears === '' ? null : Number(values.experienceYears),
        updatedAt: current?.updatedAt,
        ...(hasNewPost &&
          (values.postChange === 'correction'
            ? { correction: true }
            : {
                effectiveDate: values.effectiveDate,
                orderRef: blank(values.orderRef),
              })),
      };
      if (!employee) throw new Error('No employee selected.');
      return updateEmployee(employee.id, input);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
      toast.success(
        `Saved ${saved.firstName} ${saved.lastName} (${saved.employeeCode}).`,
      );
      close();
    },
  });

  const submit = handleSubmit(async (values) => {
    if (hasNewPost && !values.postChange) {
      setError('postChange', { message: 'Choose new posting or correction.' });
      // setError can't focus a radio group; setFocus can.
      setFocus('postChange');
      return;
    }
    if (
      hasNewPost &&
      values.postChange === 'posting' &&
      !values.effectiveDate
    ) {
      setError(
        'effectiveDate',
        { message: 'Enter the date the new posting starts.' },
        { shouldFocus: true },
      );
      return;
    }
    try {
      await save.mutateAsync(values);
    } catch (error) {
      setError('root', {
        type: error instanceof ApiError ? error.code : undefined,
        message:
          error instanceof ApiError
            ? error.message
            : 'Something went wrong. Try again.',
      });
    }
  });

  const fieldError = (name: keyof FormValues) =>
    errors[name] && (
      <FieldError id={`${name}-error`}>{errors[name]?.message}</FieldError>
    );
  const described = (name: keyof FormValues) => ({
    'aria-invalid': Boolean(errors[name]),
    'aria-describedby': errors[name] ? `${name}-error` : undefined,
  });

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Edit employee</SheetTitle>
          <SheetDescription>
            Changes are recorded in the audit log.
          </SheetDescription>
        </SheetHeader>
        <form
          id="employee-form"
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-6 px-4"
        >
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.firstName)}>
                <FieldLabel htmlFor="firstName">First name</FieldLabel>
                <Input
                  id="firstName"
                  {...described('firstName')}
                  {...register('firstName')}
                />
                {fieldError('firstName')}
              </Field>
              <Field data-invalid={Boolean(errors.lastName)}>
                <FieldLabel htmlFor="lastName">Last name</FieldLabel>
                <Input
                  id="lastName"
                  {...described('lastName')}
                  {...register('lastName')}
                />
                {fieldError('lastName')}
              </Field>
            </div>
            <Field data-invalid={Boolean(errors.email)}>
              <FieldLabel htmlFor="email">College email</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="off"
                {...described('email')}
                aria-describedby={
                  errors.email ? 'email-error email-hint' : 'email-hint'
                }
                {...register('email')}
              />
              <FieldDescription id="email-hint">
                If they have a login, changing this also changes their sign-in
                email and signs them out.
              </FieldDescription>
              {fieldError('email')}
            </Field>
            <Field data-invalid={Boolean(errors.phone)}>
              <FieldLabel htmlFor="phone">Phone (optional)</FieldLabel>
              <Input
                id="phone"
                type="tel"
                {...described('phone')}
                {...register('phone')}
              />
              {fieldError('phone')}
            </Field>
            <Field data-invalid={Boolean(errors.departmentId)}>
              <FieldLabel htmlFor="departmentId">Department</FieldLabel>
              <Controller
                control={control}
                name="departmentId"
                render={({ field }) => (
                  <DepartmentSelect
                    id="departmentId"
                    value={field.value}
                    onChange={field.onChange}
                    {...described('departmentId')}
                  />
                )}
              />
              {fieldError('departmentId')}
            </Field>
            <Field data-invalid={Boolean(errors.employeeCode)}>
              <FieldLabel htmlFor="employeeCode">Employee ID</FieldLabel>
              <Input
                id="employeeCode"
                autoComplete="off"
                autoCapitalize="characters"
                className="font-mono uppercase"
                {...described('employeeCode')}
                {...register('employeeCode')}
              />
              {fieldError('employeeCode')}
            </Field>
            <Field data-invalid={Boolean(errors.biometricPin)}>
              <FieldLabel htmlFor="biometricPin">
                Biometric machine PIN (optional)
              </FieldLabel>
              <Input
                id="biometricPin"
                autoComplete="off"
                placeholder="e.g. 104"
                className="font-mono"
                {...described('biometricPin')}
                {...register('biometricPin')}
              />
              <FieldDescription>
                User ID enrolled on the campus eSSL terminal. Leave blank if
                identical to the Employee ID.
              </FieldDescription>
              {fieldError('biometricPin')}
            </Field>
            <Field data-invalid={Boolean(errors.designationId)}>
              <FieldLabel htmlFor="designationId">Designation</FieldLabel>
              <Controller
                control={control}
                name="designationId"
                render={({ field }) => (
                  <DesignationSelect
                    id="designationId"
                    value={field.value}
                    onChange={field.onChange}
                    {...described('designationId')}
                  />
                )}
              />
              {fieldError('designationId')}
            </Field>
            <Field data-invalid={Boolean(errors.employmentType)}>
              <FieldLabel htmlFor="employmentType">Employment type</FieldLabel>
              <Controller
                control={control}
                name="employmentType"
                render={({ field }) => (
                  <EmploymentTypeSelect
                    id="employmentType"
                    value={field.value}
                    onChange={field.onChange}
                    {...described('employmentType')}
                  />
                )}
              />
              {fieldError('employmentType')}
            </Field>
            {hasNewPost && (
              <FieldSet
                className="rounded-lg border p-4"
                aria-describedby={
                  errors.postChange ? 'postChange-error' : undefined
                }
              >
                <FieldLegend variant="label" className="px-1">
                  Is this a new posting or a correction?
                </FieldLegend>
                <div className="flex flex-col gap-1">
                  {POST_CHANGES.map(({ value, label, hint }) => (
                    <label
                      key={value}
                      className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5"
                    >
                      <input
                        type="radio"
                        value={value}
                        className="mt-0.5 size-4 shrink-0 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        {...register('postChange')}
                      />
                      <span className="flex flex-col gap-0.5 text-sm">
                        <span className="font-medium">{label}</span>
                        <span className="text-muted-foreground">{hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
                {fieldError('postChange')}
                {postChange === 'posting' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field data-invalid={Boolean(errors.effectiveDate)}>
                      <FieldLabel htmlFor="effectiveDate">Starts on</FieldLabel>
                      <Input
                        id="effectiveDate"
                        type="date"
                        max={campusToday()}
                        {...described('effectiveDate')}
                        {...register('effectiveDate')}
                      />
                      {fieldError('effectiveDate')}
                    </Field>
                    <Field data-invalid={Boolean(errors.orderRef)}>
                      <FieldLabel htmlFor="orderRef">
                        Office order number (optional)
                      </FieldLabel>
                      <Input
                        id="orderRef"
                        autoComplete="off"
                        maxLength={100}
                        {...described('orderRef')}
                        {...register('orderRef')}
                      />
                      {fieldError('orderRef')}
                    </Field>
                  </div>
                )}
              </FieldSet>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.joiningDate)}>
                <FieldLabel htmlFor="joiningDate">Joining date</FieldLabel>
                <Input
                  id="joiningDate"
                  type="date"
                  {...described('joiningDate')}
                  {...register('joiningDate')}
                />
                {fieldError('joiningDate')}
              </Field>
              <Field data-invalid={Boolean(errors.experienceYears)}>
                <FieldLabel htmlFor="experienceYears">
                  Experience in years (optional)
                </FieldLabel>
                <Input
                  id="experienceYears"
                  inputMode="numeric"
                  {...described('experienceYears')}
                  {...register('experienceYears')}
                />
                {fieldError('experienceYears')}
              </Field>
            </div>
            <FieldSet className="rounded-lg border p-4">
              <FieldLegend variant="label" className="px-1">
                Dates HR is reminded about
              </FieldLegend>
              <FieldDescription>
                Every HR Admin gets one notice in CampusHR. Clear a date that no
                longer applies.
              </FieldDescription>
              <div className="grid gap-4 sm:grid-cols-2">
                {STAFF_DATES.map(({ name, label, hint }) => (
                  <Field key={name} data-invalid={Boolean(errors[name])}>
                    <FieldLabel htmlFor={name}>{label}</FieldLabel>
                    <Input
                      id={name}
                      type="date"
                      aria-invalid={Boolean(errors[name])}
                      aria-describedby={
                        errors[name]
                          ? `${name}-hint ${name}-error`
                          : `${name}-hint`
                      }
                      {...register(name)}
                    />
                    <FieldDescription id={`${name}-hint`}>
                      {hint}
                    </FieldDescription>
                    {fieldError(name)}
                  </Field>
                ))}
              </div>
            </FieldSet>
            <Field data-invalid={Boolean(errors.qualification)}>
              <FieldLabel htmlFor="qualification">
                Highest qualification (optional)
              </FieldLabel>
              <Input
                id="qualification"
                placeholder="e.g. M.Tech in Computer Science & Engineering"
                {...described('qualification')}
                {...register('qualification')}
              />
              {fieldError('qualification')}
            </Field>
            <Field data-invalid={Boolean(errors.specialization)}>
              <FieldLabel htmlFor="specialization">
                Specialization (optional)
              </FieldLabel>
              <Input
                id="specialization"
                {...described('specialization')}
                {...register('specialization')}
              />
              {fieldError('specialization')}
            </Field>
          </FieldGroup>
          {errors.root && errors.root.type !== 'RECORD_CHANGED' && (
            <FieldError id="employee-form-error">
              {errors.root.message}
            </FieldError>
          )}
          {errors.root?.type === 'RECORD_CHANGED' && employee && (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 p-4">
              <FieldError id="employee-form-error">
                Someone changed this record after you opened it, so nothing was
                saved. Loading the latest details replaces what you typed here.
              </FieldError>
              <Button
                type="button"
                variant="outline"
                disabled={loadLatest.isPending}
                onClick={() => loadLatest.mutate(employee.id)}
              >
                {loadLatest.isPending && (
                  <LoaderCircle className="animate-spin" />
                )}
                Load latest
              </Button>
            </div>
          )}
        </form>
        <SheetFooter className="flex-row justify-end gap-2">
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="employee-form" disabled={isSubmitting}>
            {isSubmitting && <LoaderCircle className="animate-spin" />}
            Save changes
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
