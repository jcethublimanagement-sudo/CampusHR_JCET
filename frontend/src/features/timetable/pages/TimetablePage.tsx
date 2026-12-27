import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  DoorOpen,
  Plus,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { EmptyState } from '@/components/shared/EmptyState';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { showDate } from '@/features/employees/utils/dates';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { listDepartments } from '@/features/departments/api/departments';
import { fetchCalendarOverview } from '@/features/academic-calendar/api/academicCalendar';
import {
  getLeaveClasses,
  listApprovedLeave,
  listGivenClasses,
  listMyClasses,
} from '@/features/substitution/api/substitution';
import {
  listEntries,
  listPeriods,
  SECTIONS,
  SEMESTERS,
  type Day,
  type Entry,
} from '../api/timetable';
import { EntryDialog, type EntryTarget } from '../components/EntryDialog';
import { RoomsDialog, SubjectsDialog } from '../components/ReferenceDialogs';
import {
  TimetableGrid,
  type EntrySubstitution,
} from '../components/TimetableGrid';
import { useTeachers } from '../hooks/useTeachers';

const WHOLE_CLASS = 'CLASS';

export default function TimetablePage() {
  const scopeOf = useScope();
  const session = useSession();
  const user = session.status === 'signedIn' ? session.user : undefined;
  const readScope = scopeOf('timetable.read');
  const manageScope = scopeOf('timetable.manage');
  const subScope = scopeOf('substitution.read');
  // Faculty see their own classes across sections; others pick a class.
  const ownView = readScope === 'own';

  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
  });
  const periods = useQuery({
    queryKey: ['timetable', 'periods'],
    queryFn: listPeriods,
  });
  const calendarOverview = useQuery({
    queryKey: ['academic-calendar', 'overview'],
    queryFn: fetchCalendarOverview,
  });
  const [chosenDepartment, setChosenDepartment] = useState<number>();
  const [semester, setSemester] = useState(1);
  const [section, setSection] = useState('A');
  const [chosenTeacher, setChosenTeacher] = useState(WHOLE_CLASS);
  const [target, setTarget] = useState<EntryTarget | null>(null);
  const [reference, setReference] = useState<'subjects' | 'rooms' | null>(null);

  const departmentChoices =
    readScope === 'all'
      ? (departments.data ?? [])
      : (departments.data ?? []).filter((row) => row.id === user?.departmentId);
  const departmentId =
    chosenDepartment ?? user?.departmentId ?? departmentChoices[0]?.id;
  const department = departments.data?.find((row) => row.id === departmentId);
  const canManage =
    manageScope === 'all' ||
    (manageScope === 'department' && departmentId === user?.departmentId) ||
    (manageScope === 'own' && !!user?.employeeId);
  const canAddReferences = canManage && manageScope !== 'own';

  const teachers = useTeachers(departmentId, !ownView);
  const chosen = teachers.data?.data.find((row) => row.id === chosenTeacher);
  // One person's week across sections, instead of one section's week.
  const teacher =
    ownView && user?.employeeId
      ? { id: user.employeeId, name: 'You' }
      : chosen && {
          id: chosen.id,
          name: `${chosen.firstName} ${chosen.lastName}`,
        };

  const filters = ownView
    ? {}
    : teacher
      ? { facultyId: teacher.id }
      : { departmentId, semester, section };
  const entries = useQuery({
    queryKey: ['timetable', 'entries', filters],
    queryFn: () => listEntries(filters),
    enabled: ownView || departmentId !== undefined,
  });
  const myDuties = useQuery({
    queryKey: ['substitution', 'mine'],
    queryFn: listMyClasses,
    enabled: ownView && subScope !== undefined,
  });
  const givenClasses = useQuery({
    queryKey: ['substitution', 'mine', 'given'],
    queryFn: listGivenClasses,
    enabled: ownView && subScope !== undefined,
  });
  const givenByEntry: Record<string, EntrySubstitution[]> = {};
  for (const { entryId, date, takenBy } of givenClasses.data ?? [])
    (givenByEntry[entryId] ??= []).push({
      date,
      kind: 'SUBSTITUTE',
      label: `Swapped: ${takenBy.name}`,
    });
  const deptSubstitutions = useQuery({
    queryKey: ['substitution', 'timetable-coverage', departmentId],
    enabled:
      !ownView &&
      subScope !== undefined &&
      subScope !== 'own' &&
      departmentId !== undefined,
    queryFn: async () => {
      const leaves = await listApprovedLeave();
      const details = await Promise.all(
        leaves
          .filter((item) => item.leave.department.id === departmentId)
          .map((item) => getLeaveClasses(item.leave.id)),
      );
      const map: Record<string, EntrySubstitution[]> = {};
      for (const detail of details) {
        for (const cls of detail.classes) {
          if (!cls.coverage) continue;
          const list = (map[cls.entry.id] ??= []);
          list.push({
            date: cls.date,
            kind: cls.coverage.kind,
            label:
              cls.coverage.kind === 'SUBSTITUTE' && cls.coverage.substitute
                ? `Sub: ${cls.coverage.substitute.name}`
                : 'No sub needed',
          });
        }
      }
      return map;
    },
  });

  function open(day: Day, period: number, entry?: Entry) {
    setTarget({
      departmentId,
      ...(teacher ? { teacher } : { semester, section }),
      day,
      period,
      entry,
    });
  }

  const loading =
    periods.isPending || (entries.isPending && entries.fetchStatus !== 'idle');
  const failed = periods.isError ? periods : entries.isError ? entries : null;

  return (
    <PageTransition>
      <PageHeader
        title={ownView ? 'My timetable' : 'Timetable'}
        description={
          ownView
            ? 'Your classes this week, across all sections.'
            : 'Weekly classes by department, semester and section.'
        }
        action={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              {canAddReferences && (
                <>
                  {!teacher && (
                    <Button
                      variant="outline"
                      onClick={() => setReference('subjects')}
                    >
                      <BookOpen />
                      Subjects
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => setReference('rooms')}
                  >
                    <DoorOpen />
                    Rooms
                  </Button>
                </>
              )}
              <Button
                onClick={() => open('MON', 1)}
                disabled={!periods.data || departmentId === undefined}
              >
                <Plus />
                Add class
              </Button>
            </div>
          ) : undefined
        }
      />

      {calendarOverview.isPending && (
        <Skeleton className="mb-4 h-24 w-full rounded-xl sm:h-10" />
      )}
      {calendarOverview.data?.currentSemester && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-primary shrink-0" />
            <span className="font-semibold text-primary">
              Academic Calendar:
            </span>
            <span className="text-foreground">
              {calendarOverview.data.currentAcademicYear?.name ?? ''} —{' '}
              {calendarOverview.data.currentSemester.name}
            </span>
          </div>
          <div className="flex items-center gap-4 text-muted-foreground">
            <span>
              <strong>{calendarOverview.data.semesterWorkingDays}</strong>{' '}
              Working Days
            </span>
            {calendarOverview.data.upcomingHolidays.length > 0 && (
              <span>
                Upcoming:{' '}
                <strong>
                  {calendarOverview.data.upcomingHolidays[0].title}
                </strong>{' '}
                (
                {showDate(
                  calendarOverview.data.upcomingHolidays[0].date.slice(0, 10),
                )}
                )
              </span>
            )}
          </div>
        </div>
      )}

      {!ownView && (
        <div className="mb-4 grid grid-cols-2 gap-3 rounded-xl border bg-card p-4 shadow-xs lg:flex lg:flex-wrap">
          <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
            <Label htmlFor="timetable-department">Department</Label>
            <Select
              value={departmentId ? String(departmentId) : ''}
              onValueChange={(value) => {
                setChosenDepartment(Number(value));
                setChosenTeacher(WHOLE_CLASS);
              }}
              disabled={departmentChoices.length < 2}
            >
              <SelectTrigger
                id="timetable-department"
                className="w-full lg:w-72"
              >
                <SelectValue
                  placeholder={departments.isPending ? 'Loading…' : 'Choose'}
                />
              </SelectTrigger>
              <SelectContent>
                {departmentChoices.map((row) => (
                  <SelectItem key={row.id} value={String(row.id)}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
            <Label htmlFor="timetable-teacher">Show</Label>
            <Select value={chosenTeacher} onValueChange={setChosenTeacher}>
              <SelectTrigger id="timetable-teacher" className="w-full lg:w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={WHOLE_CLASS}>A class section</SelectItem>
                {teachers.data?.data.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.firstName} {row.lastName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!teacher && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="timetable-semester">Semester</Label>
                <Select
                  value={String(semester)}
                  onValueChange={(value) => setSemester(Number(value))}
                >
                  <SelectTrigger
                    id="timetable-semester"
                    className="w-full lg:w-36"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SEMESTERS.map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        Semester {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="timetable-section">Section</Label>
                <Select value={section} onValueChange={setSection}>
                  <SelectTrigger
                    id="timetable-section"
                    className="w-full lg:w-32"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SECTIONS.map((value) => (
                      <SelectItem key={value} value={value}>
                        Section {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
        </div>
      )}

      {loading ? (
        <div
          role="status"
          aria-label="Loading timetable"
          className="flex flex-col gap-2"
        >
          {Array.from({ length: 7 }, (_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : failed ? (
        <div className="rounded-xl border bg-card p-8">
          <EmptyState
            title="Couldn’t load the timetable"
            description={failed.error?.message ?? 'Try again.'}
            actionLabel="Try again"
            onAction={() => void failed.refetch()}
          />
        </div>
      ) : !ownView && departmentId === undefined ? (
        <div className="rounded-xl border bg-card p-8">
          <EmptyState
            title="Choose a department"
            description="Pick a department to see its timetable."
          />
        </div>
      ) : (
        <>
          <p role="status" className="mb-3 text-sm text-muted-foreground">
            {entries.data?.length
              ? `${entries.data.length} ${entries.data.length === 1 ? 'class' : 'classes'} a week`
              : ownView
                ? canManage
                  ? 'You have no classes yet. Use “Add class” to add one.'
                  : 'No classes are assigned to you yet.'
                : teacher
                  ? `No classes for ${teacher.name} yet.`
                  : canManage
                    ? `No classes for ${department?.code} ${semester}${section} yet. Use + in a slot to add one.`
                    : `No classes for ${department?.code} ${semester}${section} yet.`}
          </p>
          <TimetableGrid
            periods={periods.data ?? []}
            entries={entries.data ?? []}
            showClass={!!teacher}
            canManage={canManage}
            substitutions={ownView ? givenByEntry : deptSubstitutions.data}
            coveredDuties={myDuties.data}
            onAdd={(day, period) => open(day, period)}
            onOpen={(entry) => open(entry.day, entry.startPeriod, entry)}
          />
          {subScope !== undefined && (
            <Button asChild variant="outline" className="mt-4">
              <Link to="/substitution#class-swaps">
                <ArrowLeftRight />
                Swap classes with a colleague
              </Link>
            </Button>
          )}
        </>
      )}

      {target && periods.data && (
        <EntryDialog
          key={target.entry?.id ?? `${target.day}-${target.period}`}
          target={target}
          periods={periods.data}
          departments={ownView ? (departments.data ?? []) : departmentChoices}
          canAddReferences={canAddReferences}
          onClose={() => setTarget(null)}
        />
      )}
      {reference === 'subjects' && department && (
        <SubjectsDialog
          departmentId={department.id}
          departmentCode={department.code}
          semester={semester}
          onClose={() => setReference(null)}
        />
      )}
      {reference === 'rooms' && (
        <RoomsDialog onClose={() => setReference(null)} />
      )}
    </PageTransition>
  );
}
