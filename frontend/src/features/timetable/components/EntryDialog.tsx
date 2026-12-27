import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Department } from '@/features/departments/api/departments';
import { ApiError } from '@/services/api';
import {
  DAYS,
  SECTIONS,
  SEMESTERS,
  deleteEntry,
  listRooms,
  listSubjects,
  saveEntry,
  type Day,
  type Entry,
  type Period,
} from '../api/timetable';
import { useTeachers } from '../hooks/useTeachers';

export interface EntryTarget {
  departmentId?: number;
  /** Left out when a teacher's week is open: the form asks for the class. */
  semester?: number;
  section?: string;
  /** Whose week is open; the class can't be given to anyone else. */
  teacher?: { id: string; name: string };
  day: Day;
  period: number;
  entry?: Entry;
}

const message = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Something went wrong. Try again.';

/** Add a class to an empty slot, or edit / delete an existing one. */
export function EntryDialog({
  target,
  periods,
  departments,
  canAddReferences,
  onClose,
}: {
  target: EntryTarget;
  periods: Period[];
  /** The departments whose classes the user may change. */
  departments: Department[];
  /** Whether the user may add subjects and rooms. */
  canAddReferences: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { entry, teacher } = target;
  const [departmentId, setDepartmentId] = useState(
    entry?.department.id ?? target.departmentId,
  );
  const [semester, setSemester] = useState(entry?.semester ?? target.semester);
  const [section, setSection] = useState(entry?.section ?? target.section);
  const [teacherDepartmentId, setTeacherDepartmentId] = useState(
    target.departmentId,
  );
  const [subjectId, setSubjectId] = useState(
    entry ? String(entry.subject.id) : '',
  );
  const [facultyId, setFacultyId] = useState(
    teacher?.id ?? entry?.faculty.id ?? '',
  );
  const [roomId, setRoomId] = useState(entry ? String(entry.room.id) : '');
  const [day, setDay] = useState<Day>(entry?.day ?? target.day);
  const [startPeriod, setStartPeriod] = useState(
    entry?.startPeriod ?? target.period,
  );
  const [endPeriod, setEndPeriod] = useState(entry?.endPeriod ?? target.period);
  const [batch, setBatch] = useState(entry?.batch ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [missing, setMissing] = useState(false);

  const subjects = useQuery({
    queryKey: ['timetable', 'subjects', departmentId, semester],
    queryFn: () => listSubjects(departmentId!, semester!),
    enabled: departmentId !== undefined && semester !== undefined,
  });
  const rooms = useQuery({
    queryKey: ['timetable', 'rooms'],
    queryFn: listRooms,
  });
  const faculty = useTeachers(teacherDepartmentId, !teacher);

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['timetable', 'entries'] });
  const save = useMutation({
    mutationFn: () =>
      saveEntry(entry?.id, {
        departmentId: departmentId!,
        semester: semester!,
        section: section!,
        batch: batch.trim() || null,
        subjectId: Number(subjectId),
        facultyId,
        roomId: Number(roomId),
        day,
        startPeriod,
        endPeriod,
      }),
    onSuccess: (saved) => {
      refresh();
      toast.success(
        `${entry ? 'Updated' : 'Added'} ${saved.subject.code} on ${DAYS[saved.day]}.`,
      );
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteEntry(entry!.id),
    onSuccess: () => {
      refresh();
      toast.success(`Removed ${entry!.subject.code} from ${DAYS[entry!.day]}.`);
      onClose();
    },
  });

  const subject = subjects.data?.find((row) => String(row.id) === subjectId);
  const roomChoices = rooms.data?.filter(
    (room) => subject?.kind !== 'LAB' || room.kind === 'LAB',
  );
  const department = departments.find((row) => row.id === departmentId);
  const label = teacher
    ? teacher.name
    : `${department?.code ?? ''} ${semester}${section}`;
  // The class's own teacher may belong to another department's list.
  const teacherChoices = [
    ...(entry &&
    !faculty.data?.data.some((person) => person.id === entry.faculty.id)
      ? [entry.faculty]
      : []),
    ...(faculty.data?.data ?? []).map((person) => ({
      id: person.id,
      employeeCode: person.employeeCode,
      name: `${person.firstName} ${person.lastName}`,
    })),
  ];
  const incomplete =
    !departmentId ||
    !semester ||
    !section ||
    !subjectId ||
    !facultyId ||
    !roomId;
  const canChooseSubject = departmentId !== undefined && semester !== undefined;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {entry ? `Edit ${entry.subject.code}` : 'Add class'} · {label}
          </DialogTitle>
          <DialogDescription>
            CampusHR refuses a class that clashes with the teacher’s, the room’s
            or the section’s other classes.
          </DialogDescription>
        </DialogHeader>
        <form
          id="entry-form"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (incomplete) {
              setMissing(true);
              return;
            }
            save.mutate();
          }}
        >
          {teacher && (
            <>
              <Field
                className="sm:col-span-2"
                data-invalid={missing && !departmentId}
              >
                <FieldLabel htmlFor="entry-department">Department</FieldLabel>
                <Select
                  value={departmentId ? String(departmentId) : ''}
                  onValueChange={(value) => {
                    setDepartmentId(Number(value));
                    setSubjectId('');
                  }}
                >
                  <SelectTrigger id="entry-department">
                    <SelectValue placeholder="Choose a department" />
                  </SelectTrigger>
                  <SelectContent>
                    {departments.map((row) => (
                      <SelectItem key={row.id} value={String(row.id)}>
                        {row.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  The department of the class being taught.
                </FieldDescription>
              </Field>
              <Field data-invalid={missing && !semester}>
                <FieldLabel htmlFor="entry-semester">Semester</FieldLabel>
                <Select
                  value={semester ? String(semester) : ''}
                  onValueChange={(value) => {
                    setSemester(Number(value));
                    setSubjectId('');
                  }}
                >
                  <SelectTrigger id="entry-semester">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {SEMESTERS.map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        Semester {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field data-invalid={missing && !section}>
                <FieldLabel htmlFor="entry-section">Section</FieldLabel>
                <Select value={section ?? ''} onValueChange={setSection}>
                  <SelectTrigger id="entry-section">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {[
                      ...new Set([
                        ...SECTIONS,
                        ...(entry ? [entry.section] : []),
                      ]),
                    ].map((value) => (
                      <SelectItem key={value} value={value}>
                        Section {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </>
          )}
          <Field className="sm:col-span-2" data-invalid={missing && !subjectId}>
            <FieldLabel htmlFor="entry-subject">Subject</FieldLabel>
            <Select
              value={subjectId}
              onValueChange={setSubjectId}
              disabled={!canChooseSubject}
            >
              <SelectTrigger id="entry-subject">
                <SelectValue
                  placeholder={
                    !canChooseSubject
                      ? 'Choose the department and semester first'
                      : subjects.isPending
                        ? 'Loading…'
                        : subjects.isError
                          ? 'Could not load subjects'
                          : 'Choose a subject'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {subjects.data?.map((row) => (
                  <SelectItem key={row.id} value={String(row.id)}>
                    {row.code} · {row.name}
                    {row.kind === 'LAB' ? ' (lab)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canAddReferences && subjects.data?.length === 0 && (
              <FieldDescription>
                No subjects for semester {semester} yet. Add them with
                “Subjects” on the timetable page.
              </FieldDescription>
            )}
          </Field>
          {teacher ? (
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="entry-teacher">Teacher</FieldLabel>
              <Input id="entry-teacher" value={teacher.name} readOnly />
            </Field>
          ) : (
            <>
              {departments.length > 1 && (
                <Field>
                  <FieldLabel htmlFor="entry-teacher-department">
                    Teacher’s department
                  </FieldLabel>
                  <Select
                    value={String(teacherDepartmentId ?? '')}
                    onValueChange={(value) => {
                      setTeacherDepartmentId(Number(value));
                      setFacultyId('');
                    }}
                  >
                    <SelectTrigger id="entry-teacher-department">
                      <SelectValue placeholder="Choose" />
                    </SelectTrigger>
                    <SelectContent>
                      {departments.map((row) => (
                        <SelectItem key={row.id} value={String(row.id)}>
                          {row.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field
                className={departments.length > 1 ? undefined : 'sm:col-span-2'}
                data-invalid={missing && !facultyId}
              >
                <FieldLabel htmlFor="entry-faculty">Teacher</FieldLabel>
                <Select value={facultyId} onValueChange={setFacultyId}>
                  <SelectTrigger id="entry-faculty">
                    <SelectValue
                      placeholder={
                        faculty.isPending
                          ? 'Loading…'
                          : faculty.isError
                            ? 'Could not load teachers'
                            : 'Choose a teacher'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {teacherChoices.map((person) => (
                      <SelectItem key={person.id} value={person.id}>
                        {person.name} · {person.employeeCode}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </>
          )}
          <Field data-invalid={missing && !roomId}>
            <FieldLabel htmlFor="entry-room">Room</FieldLabel>
            <Select value={roomId} onValueChange={setRoomId}>
              <SelectTrigger id="entry-room">
                <SelectValue
                  placeholder={
                    rooms.isPending
                      ? 'Loading…'
                      : rooms.isError
                        ? 'Could not load rooms'
                        : 'Choose a room'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {roomChoices?.map((room) => (
                  <SelectItem key={room.id} value={String(room.id)}>
                    {room.name}
                    {room.kind === 'LAB' ? ' (lab)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="entry-batch">Lab batch (optional)</FieldLabel>
            <Input
              id="entry-batch"
              placeholder="e.g. A1"
              className="uppercase"
              value={batch}
              onChange={(event) => setBatch(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="entry-day">Day</FieldLabel>
            <Select value={day} onValueChange={(value) => setDay(value as Day)}>
              <SelectTrigger id="entry-day">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(DAYS).map(([value, name]) => (
                  <SelectItem key={value} value={value}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                [
                  'entry-start',
                  'From period',
                  startPeriod,
                  (value: number) => {
                    setStartPeriod(value);
                    if (endPeriod < value) setEndPeriod(value);
                  },
                ],
                ['entry-end', 'To period', endPeriod, setEndPeriod],
              ] as const
            ).map(([id, text, value, onChange]) => (
              <Field key={id}>
                <FieldLabel htmlFor={id}>{text}</FieldLabel>
                <Select
                  value={String(value)}
                  onValueChange={(next) => onChange(Number(next))}
                >
                  <SelectTrigger id={id}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {periods.map((period) => (
                      <SelectItem
                        key={period.number}
                        value={String(period.number)}
                      >
                        {period.number} · {period.startTime}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ))}
          </div>
          {!canAddReferences && (
            <FieldDescription className="sm:col-span-2">
              Subject or room not listed? Ask your HOD or an admin to add it.
            </FieldDescription>
          )}
          {missing && incomplete && (
            <FieldError className="sm:col-span-2">
              {teacher
                ? 'Choose the department, semester, section, subject and room.'
                : 'Choose a subject, teacher and room.'}
            </FieldError>
          )}
          {save.isError && (
            <FieldError className="sm:col-span-2">
              {message(save.error)}
            </FieldError>
          )}
          {remove.isError && (
            <FieldError className="sm:col-span-2">
              {message(remove.error)}
            </FieldError>
          )}
        </form>
        <DialogFooter className="gap-2 sm:justify-between">
          {entry ? (
            <Button
              type="button"
              variant={confirmDelete ? 'destructive' : 'outline'}
              disabled={remove.isPending}
              onClick={() =>
                confirmDelete ? remove.mutate() : setConfirmDelete(true)
              }
            >
              {remove.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Trash2 />
              )}
              {confirmDelete ? 'Confirm remove' : 'Remove class'}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="entry-form" disabled={save.isPending}>
              {save.isPending && <LoaderCircle className="animate-spin" />}
              {entry ? 'Save' : 'Add class'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
