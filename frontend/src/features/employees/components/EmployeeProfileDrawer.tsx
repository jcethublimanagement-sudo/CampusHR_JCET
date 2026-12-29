import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, DoorOpen, LoaderCircle, Pencil, Phone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { ExitFormDialog } from '@/features/exits/components/ExitFormDialog';
import { TrainingRecords } from '@/features/training/components/TrainingRecords';
import { ApiError } from '@/services/api';
import {
  archiveEmployee,
  EMPLOYMENT_TYPES,
  STAFF_CATEGORIES,
  updateEmployee,
  type Employee,
} from '../api/employees';
import { showDate } from '../utils/dates';
import { initialsOf } from '../utils/initials';
import { Detail } from './Detail';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { LoginSection } from './LoginSection';
import { PersonalDetailsSection } from './PersonalDetailsSection';
import { ServiceHistorySection } from './ServiceHistorySection';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t pt-4">
      <h3 className="text-sm font-semibold text-primary">{title}</h3>
      <dl className="grid gap-4 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

export function EmployeeProfileDrawer({
  employee,
  open,
  onOpenChange,
  onEdit,
}: {
  employee: Employee | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: () => void;
}) {
  const scopeOf = useScope();
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [isRecordingExit, setIsRecordingExit] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState('');

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['employees'] });
    void queryClient.invalidateQueries({ queryKey: ['departments'] });
  };
  const archive = useMutation({
    mutationFn: (id: string) => archiveEmployee(id),
    onSuccess: (archived) => {
      refresh();
      setConfirmArchive(false);
      onOpenChange(false);
      toast.success(
        `Archived ${archived.firstName} ${archived.lastName}. Their CampusHR login is disabled.`,
      );
    },
    onError: (error) =>
      toast.error(
        error instanceof ApiError ? error.message : 'Could not archive.',
      ),
  });
  const savePhone = useMutation({
    mutationFn: ({ id, value }: { id: string; value: string }) =>
      updateEmployee(id, { phone: value.trim() || null }),
    onSuccess: () => {
      refresh();
      setPhone(null);
      toast.success('Phone number updated.');
    },
    onError: (error) =>
      setPhoneError(
        error instanceof ApiError
          ? error.message
          : 'Could not save. Try again.',
      ),
  });

  if (!employee) return null;
  const active = employee.status === 'ACTIVE';
  const isSelf =
    session.status === 'signedIn' && session.user.employeeId === employee.id;
  const canEditAll = active && scopeOf('employee.update') === 'all';
  const canEditPhone =
    active && !canEditAll && isSelf && scopeOf('employee.update') === 'own';
  const canArchive = active && scopeOf('employee.archive') === 'all';
  const canDeleteAccount =
    !active &&
    !employee.accountDeleted &&
    scopeOf('employee.archive') === 'all';
  const canRecordExit = active && !isSelf && scopeOf('exit.manage') === 'all';
  const personalScope = scopeOf('employee.read_sensitive');
  const canSeePersonal =
    personalScope === 'all' || (personalScope === 'own' && isSelf);
  // HR can still complete the details of someone who left, for AISHE.
  const editPersonal = employee.accountDeleted
    ? undefined
    : scopeOf('employee.update') === 'all' && personalScope === 'all'
      ? 'all'
      : active && isSelf && scopeOf('employee.update')
        ? 'own'
        : undefined;
  const name = `${employee.firstName} ${employee.lastName}`;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setPhone(null);
          onOpenChange(next);
        }}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto sm:max-w-xl"
        >
          <SheetHeader>
            <div className="flex items-center gap-4">
              <Avatar className="size-14 border">
                <AvatarFallback className="bg-primary/10 text-base font-semibold text-primary">
                  {initialsOf(employee)}
                </AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-col gap-1 break-words">
                <SheetTitle className="text-xl">{name}</SheetTitle>
                <SheetDescription>
                  {employee.designation.name} · {employee.department.name}
                </SheetDescription>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">
                    {employee.employeeCode}
                  </span>
                  <StatusBadge
                    status={active ? 'Active' : 'Inactive'}
                    label={active ? 'Active' : 'Archived'}
                  />
                  {employee.isHod && <Badge variant="outline">HOD</Badge>}
                </div>
              </div>
            </div>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-4 pb-6">
            {(canEditAll ||
              canArchive ||
              canEditPhone ||
              canRecordExit ||
              canDeleteAccount) && (
              <div className="flex flex-wrap gap-2">
                {canEditAll && (
                  <Button onClick={onEdit}>
                    <Pencil />
                    Edit
                  </Button>
                )}
                {canEditPhone && phone === null && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setPhoneError('');
                      setPhone(employee.phone ?? '');
                    }}
                  >
                    <Phone />
                    Update phone
                  </Button>
                )}
                {canRecordExit && (
                  <Button
                    variant="outline"
                    onClick={() => setIsRecordingExit(true)}
                  >
                    <DoorOpen />
                    Record exit
                  </Button>
                )}
                {canArchive && (
                  <Button
                    variant="outline"
                    onClick={() => setConfirmArchive(true)}
                  >
                    <Archive />
                    Archive
                  </Button>
                )}
                {canDeleteAccount && (
                  <DeleteAccountDialog
                    employeeId={employee.id}
                    name={name}
                    onDeleted={() => onOpenChange(false)}
                  />
                )}
              </div>
            )}

            {phone !== null && (
              <form
                className="flex flex-col gap-3 rounded-lg border p-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    phone.trim() &&
                    !/^\+?[0-9 ()-]{7,20}$/.test(phone.trim())
                  ) {
                    setPhoneError('Enter a valid phone number.');
                    return;
                  }
                  savePhone.mutate({ id: employee.id, value: phone });
                }}
              >
                <Field data-invalid={Boolean(phoneError)}>
                  <FieldLabel htmlFor="own-phone">Phone number</FieldLabel>
                  <Input
                    id="own-phone"
                    type="tel"
                    autoFocus
                    value={phone}
                    aria-invalid={Boolean(phoneError)}
                    aria-describedby={
                      phoneError ? 'own-phone-error' : undefined
                    }
                    onChange={(event) => setPhone(event.target.value)}
                  />
                  {phoneError && (
                    <FieldError id="own-phone-error">{phoneError}</FieldError>
                  )}
                </Field>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPhone(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={savePhone.isPending}>
                    {savePhone.isPending && (
                      <LoaderCircle className="animate-spin" />
                    )}
                    Save phone
                  </Button>
                </div>
              </form>
            )}

            <Section title="Employment">
              <Detail label="Employee ID">
                <span className="font-mono">{employee.employeeCode}</span>
              </Detail>
              <Detail label="Biometric PIN">
                {employee.biometricPin ? (
                  <span className="font-mono">{employee.biometricPin}</span>
                ) : null}
              </Detail>
              <Detail label="Department">{employee.department.name}</Detail>
              <Detail label="Designation">{employee.designation.name}</Detail>
              <Detail label="Staff category">
                {STAFF_CATEGORIES[employee.designation.category]}
              </Detail>
              <Detail label="Employment type">
                {EMPLOYMENT_TYPES[employee.employmentType]}
              </Detail>
              <Detail label="Joined">{showDate(employee.joiningDate)}</Detail>
              {employee.probationEndDate && (
                <Detail label="Probation ends">
                  {showDate(employee.probationEndDate)}
                </Detail>
              )}
              {employee.contractEndDate && (
                <Detail label="Contract ends">
                  {showDate(employee.contractEndDate)}
                </Detail>
              )}
              {employee.retirementDate && (
                <Detail label="Retires on">
                  {showDate(employee.retirementDate)}
                </Detail>
              )}
            </Section>
            <Section title="Contact">
              <Detail label="Email">
                {employee.accountDeleted ? (
                  'Account deleted'
                ) : (
                  <a
                    className="underline-offset-4 hover:underline"
                    href={`mailto:${employee.email}`}
                  >
                    {employee.email}
                  </a>
                )}
              </Detail>
              <Detail label="Phone">{employee.phone}</Detail>
            </Section>
            <Section title="Academic">
              <Detail label="Highest qualification">
                {employee.qualification}
              </Detail>
              <Detail label="Specialization">{employee.specialization}</Detail>
              <Detail label="Experience">
                {employee.experienceYears == null
                  ? null
                  : `${employee.experienceYears} ${employee.experienceYears === 1 ? 'year' : 'years'}`}
              </Detail>
            </Section>
            <div className="border-t pt-4">
              <TrainingRecords
                key={`training-${employee.id}`}
                employeeId={employee.id}
              />
            </div>
            {canSeePersonal && (
              <PersonalDetailsSection
                key={`personal-${employee.id}`}
                employee={employee}
                isSelf={isSelf}
                edit={editPersonal}
              />
            )}
            <ServiceHistorySection
              key={`history-${employee.id}`}
              employee={employee}
              canEdit={scopeOf('employee.update') === 'all'}
            />
            {scopeOf('user.manage') && !employee.accountDeleted && (
              <LoginSection
                key={employee.id}
                employeeId={employee.id}
                name={name}
                active={active}
                isSelf={isSelf}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>

      {isRecordingExit && (
        <ExitFormDialog
          form={{ mode: 'record', employee: { id: employee.id, name } }}
          onClose={() => setIsRecordingExit(false)}
          onSaved={(id) => void navigate(`/exits?exit=${id}`)}
        />
      )}

      <Dialog open={confirmArchive} onOpenChange={setConfirmArchive}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Archive {name}?</DialogTitle>
            <DialogDescription>
              Use this only for a record added by mistake. For someone leaving,
              record an exit. Archiving disables their CampusHR login and clears
              any HOD post they hold. The record and its history are kept.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmArchive(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={archive.isPending}
              onClick={() => archive.mutate(employee.id)}
            >
              {archive.isPending && <LoaderCircle className="animate-spin" />}
              Archive employee
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
