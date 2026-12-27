import { usePendingAction } from '@/lib/usePendingAction';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { MetricCard } from '@/components/shared/MetricCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Sparkles, Clock, Check, X } from 'lucide-react';
import { useCan, useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { listRooms } from '@/features/timetable/api/timetable';
import { campusDayFromNow } from '@/lib/campusDate';
import {
  autoAllotExamDuties,
  createExamSession,
  decideDutySwap,
  exportExamDutyCsv,
  fetchExamDuties,
  fetchExamSessions,
  fetchSwapColleagues,
  requestDutySwap,
  type ExamDuty,
  type ExamSession,
} from '../api/examDuty';

/** When staff report for each session, unless another time is typed. */
const REPORTING_TIME = { MORNING: '09:00 AM', AFTERNOON: '01:30 PM' } as const;

export default function ExamDutyPage() {
  const { pending: actionPending, run: runAction } = usePendingAction();
  const session = useSession();
  const user = session.status === 'signedIn' ? session.user : null;
  const can = useCan();
  const canManage = can('exam_duty.manage');
  // An HOD manages one department; the college office manages every one.
  const managesAll = useScope()('exam_duty.manage') === 'all';

  const [chosenSessionId, setChosenSessionId] = useState('');
  const [activeTab, setActiveTab] = useState<'roster' | 'my-duties'>('roster');
  const queryClient = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: ['exam-duty', 'sessions'],
    queryFn: fetchExamSessions,
  });
  const sessions = sessionsQuery.data ?? [];
  // People are told about a duty without its exam, so open the exam it is in.
  // Whoever allots duties goes back to the current exam once theirs is over.
  const looksForOwn = Boolean(user?.employeeId);
  const ownDuties = useQuery({
    queryKey: ['exam-duty', 'duties', 'own', user?.employeeId],
    queryFn: () => fetchExamDuties({ facultyId: user!.employeeId! }),
    enabled: looksForOwn,
  });
  const ownDuty =
    ownDuties.data?.find(
      ({ date }) => date.slice(0, 10) >= campusDayFromNow(),
    ) ?? (canManage ? undefined : ownDuties.data?.at(-1));
  const selectedSessionId =
    chosenSessionId ||
    ownDuty?.sessionId ||
    (sessions.find((session) => session.status === 'ACTIVE') ?? sessions[0])
      ?.id ||
    '';
  const dutiesQuery = useQuery({
    queryKey: ['exam-duty', 'duties', selectedSessionId],
    queryFn: () => fetchExamDuties({ sessionId: selectedSessionId }),
    enabled:
      Boolean(selectedSessionId) && !(looksForOwn && ownDuties.isPending),
  });
  const duties = dutiesQuery.data ?? [];
  const loading =
    sessionsQuery.isPending ||
    (Boolean(selectedSessionId) && dutiesQuery.isPending);

  // Modals state
  const [showAutoAllotModal, setShowAutoAllotModal] = useState(false);
  const [showNewSessionModal, setShowNewSessionModal] = useState(false);
  const [showSwapModal, setShowSwapModal] = useState(false);
  const [selectedDutyForSwap, setSelectedDutyForSwap] =
    useState<ExamDuty | null>(null);

  // Form states
  const [newSessionForm, setNewSessionForm] = useState(() => ({
    name: '',
    academicYear: '2026-27',
    examType: 'VTU_SEMESTER' as ExamSession['examType'],
    startDate: campusDayFromNow(),
    endDate: campusDayFromNow(15),
    notes: '',
  }));

  const [autoAllotForm, setAutoAllotForm] = useState(() => ({
    date: '',
    sessionTime: 'MORNING' as ExamDuty['sessionTime'],
    reportingTime: REPORTING_TIME.MORNING as string,
    roomIds: [] as number[],
  }));
  const rooms = useQuery({
    queryKey: ['timetable', 'rooms'],
    queryFn: listRooms,
    enabled: canManage && showAutoAllotModal,
  });
  const selectedExam = sessions.find(({ id }) => id === selectedSessionId);
  const firstExamDay = selectedExam?.startDate.slice(0, 10);
  const lastExamDay = selectedExam?.endDate.slice(0, 10);
  const openAutoAllot = () => {
    setAutoAllotForm((form) => ({
      ...form,
      date:
        firstExamDay &&
        lastExamDay &&
        !(form.date >= firstExamDay && form.date <= lastExamDay)
          ? firstExamDay
          : form.date,
    }));
    setShowAutoAllotModal(true);
  };
  const toggleRoom = (id: number) =>
    setAutoAllotForm((form) => ({
      ...form,
      roomIds: form.roomIds.includes(id)
        ? form.roomIds.filter((roomId) => roomId !== id)
        : [...form.roomIds, id],
    }));
  const colleagues = useQuery({
    queryKey: ['exam-duty', 'swap-colleagues'],
    queryFn: fetchSwapColleagues,
    enabled: showSwapModal,
  });

  // Someone may be busy with another exam at that time, so look at every exam.
  const swapDay = selectedDutyForSwap?.date.slice(0, 10);
  const dutiesThatDay = useQuery({
    queryKey: ['exam-duty', 'duties', 'day', swapDay],
    queryFn: () => fetchExamDuties({ date: swapDay! }),
    enabled: showSwapModal && Boolean(swapDay),
  });

  const [swapForm, setSwapForm] = useState({
    swapWithFacultyId: '',
    reason: '',
  });

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const pageError =
    actionError ?? sessionsQuery.error?.message ?? dutiesQuery.error?.message;
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['exam-duty'] });

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      const created = await createExamSession(newSessionForm);
      setShowNewSessionModal(false);
      setChosenSessionId(created.id);
      setActionSuccess('Exam session successfully created.');
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to create exam session.',
      );
    }
  };

  const handleAutoAllot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId) return;
    setActionError(null);
    try {
      const { roomIds } = autoAllotForm;
      if (roomIds.length === 0) {
        setActionError('Choose at least one room.');
        return;
      }

      const res = await autoAllotExamDuties({
        sessionId: selectedSessionId,
        date: autoAllotForm.date,
        sessionTime: autoAllotForm.sessionTime,
        reportingTime: autoAllotForm.reportingTime,
        roomIds,
      });

      const unstaffed = res.unallocatedRoomIds.map(
        (id) => rooms.data?.find((room) => room.id === id)?.name ?? `#${id}`,
      );
      setShowAutoAllotModal(false);
      setActionSuccess(
        unstaffed.length === 0
          ? `${res.allottedCount} faculty assigned. Every room you chose has staff.`
          : `${res.allottedCount} faculty assigned. Rooms still without staff: ${unstaffed.join(', ')}.`,
      );
      setAutoAllotForm((form) => ({ ...form, roomIds: [] }));
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to run auto-allotment.',
      );
    }
  };

  const openSwap = (duty: ExamDuty) => {
    setActionError(null);
    setSwapForm({ swapWithFacultyId: '', reason: '' });
    setSelectedDutyForSwap(duty);
    setShowSwapModal(true);
  };

  const handleRequestSwap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDutyForSwap) return;
    setActionError(null);
    try {
      await requestDutySwap(selectedDutyForSwap.id, {
        swapWithFacultyId: swapForm.swapWithFacultyId,
        reason: swapForm.reason,
      });
      setShowSwapModal(false);
      setSelectedDutyForSwap(null);
      setSwapForm({ swapWithFacultyId: '', reason: '' });
      setActionSuccess(`Swap request submitted. ${swapApprovalStep}`);
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to request duty swap.',
      );
    }
  };

  const handleDecideSwap = async (
    dutyId: string,
    decision: 'APPROVED' | 'REJECTED',
  ) => {
    setActionError(null);
    try {
      await decideDutySwap(dutyId, {
        decision,
        remarks:
          decision === 'APPROVED' ? 'Approved by Examination Cell' : 'Rejected',
      });
      setActionSuccess(`Swap request ${decision.toLowerCase()} successfully.`);
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to process swap decision.',
      );
    }
  };

  const handleExportCsv = async () => {
    try {
      const blob = await exportExamDutyCsv(selectedSessionId);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `JCET-Exam-Duty-Roster-${campusDayFromNow()}.csv`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to export CSV.',
      );
    }
  };

  // Filter for 'my-duties'
  const myEmployeeId = user?.employeeId;
  const myDuties = duties.filter((d) => d.facultyId === myEmployeeId);
  const displayDuties = activeTab === 'my-duties' ? myDuties : duties;

  // The server refuses the duty's owner and anyone on duty at the same time.
  const busyThen = new Set(
    dutiesThatDay.data
      ?.filter((d) => d.sessionTime === selectedDutyForSwap?.sessionTime)
      .map((d) => d.facultyId),
  );
  const swapColleagues = colleagues.data?.filter(
    ({ id }) => id !== selectedDutyForSwap?.facultyId && !busyThen.has(id),
  );
  // An HOD approves only a swap inside the department that they are not in.
  const isOwnSwap = selectedDutyForSwap?.facultyId === myEmployeeId;
  const swapColleague = swapColleagues?.find(
    ({ id }) => id === swapForm.swapWithFacultyId,
  );
  const staysInDepartment =
    !swapColleague ||
    swapColleague.department.code ===
      selectedDutyForSwap?.faculty?.department?.code;
  const swapApprovalStep =
    canManage && !isOwnSwap && (managesAll || staysInDepartment)
      ? 'The duty moves only when the swap is approved. To approve it, use the tick button beside the duty in the roster.'
      : !canManage && staysInDepartment
        ? 'The duty moves only when the HOD, the Principal or HR Admin approves the swap.'
        : 'The duty moves only when the Principal or HR Admin approves the swap.';

  return (
    <PageTransition>
      <div className="space-y-6">
        <PageHeader
          title="Exam Duty & Invigilation Allotment"
          description="VTU semester and internal examination duty scheduling, fair auto-allotment, and duty swaps."
          action={
            <div className="flex flex-wrap items-center gap-2">
              {sessions.length > 0 && (
                <select
                  aria-label="Exam session"
                  value={selectedSessionId}
                  onChange={(e) => setChosenSessionId(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm font-medium text-foreground"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.academicYear})
                    </option>
                  ))}
                </select>
              )}

              {canManage && (
                <>
                  {managesAll && (
                    <Button
                      variant="outline"
                      onClick={() => setShowNewSessionModal(true)}
                    >
                      <Plus className="size-4" />
                      New Exam
                    </Button>
                  )}

                  <Button onClick={openAutoAllot}>
                    <Sparkles className="size-4" />
                    Fair Auto-Allot
                  </Button>
                </>
              )}

              <Button variant="outline" onClick={handleExportCsv}>
                <Download className="size-4" />
                Export CSV
              </Button>
            </div>
          }
        />

        {/* Alerts */}
        {actionSuccess && (
          <div
            role="status"
            className="rounded-lg border bg-card p-3.5 text-sm text-foreground"
          >
            {actionSuccess}
          </div>
        )}
        {pageError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 p-3.5 text-sm text-destructive"
          >
            {pageError}
          </div>
        )}

        {/* Metric Cards */}
        <section
          aria-label="Exam duty summary"
          className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4"
        >
          <MetricCard
            loading={loading}
            label="Total Duties Allotted"
            value={duties.length}
            detail="Current exam schedule"
          />
          <MetricCard
            loading={loading}
            label="My Assigned Duties"
            value={myDuties.length}
            detail="Duties requiring your attendance"
          />
          <MetricCard
            loading={loading}
            label="Pending Swap Requests"
            value={duties.filter((d) => d.status === 'SWAP_REQUESTED').length}
            detail="Requires HOD / Admin approval"
          />
          <MetricCard
            loading={loading}
            label="Examination Halls"
            value={new Set(duties.map((d) => d.roomId).filter(Boolean)).size}
            detail="Active rooms mapped"
          />
        </section>

        {/* Tabs */}
        <div className="flex border-b border-border">
          <button
            type="button"
            onClick={() => setActiveTab('roster')}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'roster'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Allotment Roster{!loading && ` (${duties.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('my-duties')}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'my-duties'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            My Exam Duties{!loading && ` (${myDuties.length})`}
          </button>
        </div>

        {/* Table Section */}
        <div className="overflow-hidden rounded-xl border bg-card">
          {loading ? (
            <div className="p-4">
              <LoadingRows
                label="Loading the exam duty roster…"
                className="h-14"
              />
            </div>
          ) : displayDuties.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <p className="text-base font-semibold text-foreground">
                No exam duties found for this view
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {canManage
                  ? 'Click "Fair Auto-Allot" above to automatically distribute invigilation duties.'
                  : 'You have no exam duties scheduled in this session.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-3">Date & Session</th>
                    <th className="px-4 py-3">Room / Hall</th>
                    <th className="px-4 py-3">Faculty Member</th>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {displayDuties.map((d) => (
                    <tr
                      key={d.id}
                      className="transition-colors hover:bg-muted/30"
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-medium tabular-nums text-foreground">
                          {new Date(d.date).toLocaleDateString('en-IN', {
                            weekday: 'short',
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                          <Clock className="size-3.5" />
                          <span>
                            {d.sessionTime === 'MORNING'
                              ? '09:30 AM – 12:30 PM'
                              : '02:00 PM – 05:00 PM'}{' '}
                            (Report by {d.reportingTime})
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 font-medium text-foreground">
                        {d.room
                          ? d.room.name
                          : `Hall ${d.roomId ?? 'Unassigned'}`}
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="font-medium text-foreground">
                          {d.faculty?.firstName} {d.faculty?.lastName}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          <span className="font-mono">
                            {d.faculty?.employeeCode}
                          </span>{' '}
                          · {d.faculty?.designation?.name}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-muted-foreground">
                        {d.faculty?.department?.code ?? '—'}
                      </td>

                      <td className="px-4 py-3.5">
                        <Badge
                          variant="secondary"
                          className="text-xs font-normal"
                        >
                          {d.role.replace('_', ' ')}
                        </Badge>
                      </td>

                      <td className="px-4 py-3.5">
                        {d.status === 'ASSIGNED' && (
                          <StatusBadge status="Normal" label="Assigned" />
                        )}
                        {d.status === 'SWAP_REQUESTED' && (
                          <StatusBadge
                            status="Pending"
                            label="Swap Requested"
                          />
                        )}
                        {d.status === 'SWAP_REQUESTED' && (
                          <div className="mt-1.5 max-w-64 text-xs text-muted-foreground">
                            {d.swapWithFaculty && (
                              <p>
                                Take over:{' '}
                                <span className="font-medium text-foreground">
                                  {d.swapWithFaculty.firstName}{' '}
                                  {d.swapWithFaculty.lastName} (
                                  {d.swapWithFaculty.employeeCode})
                                </span>
                              </p>
                            )}
                            {d.swapReason && <p>Reason: {d.swapReason}</p>}
                          </div>
                        )}
                        {d.status === 'SWAPPED' && (
                          <StatusBadge status="Approved" label="Swapped" />
                        )}
                        {d.status === 'CONFIRMED' && (
                          <StatusBadge status="Active" label="Confirmed" />
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        {/* For the person on duty, and whoever manages duties */}
                        {(canManage || d.facultyId === myEmployeeId) &&
                          d.status === 'ASSIGNED' &&
                          d.date.slice(0, 10) >= campusDayFromNow() && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="min-h-11"
                              aria-label={`Request Swap for ${d.faculty?.firstName ?? ''} ${d.faculty?.lastName ?? ''}`.trim()}
                              onClick={() => openSwap(d)}
                            >
                              Request Swap
                            </Button>
                          )}

                        {/* Actions for HOD/Admin: Approve/Reject Swap */}
                        {canManage &&
                          d.status === 'SWAP_REQUESTED' &&
                          d.facultyId !== myEmployeeId &&
                          d.swapWithFacultyId !== myEmployeeId && (
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="min-h-11 min-w-11"
                                onClick={() =>
                                  handleDecideSwap(d.id, 'APPROVED')
                                }
                                aria-label="Approve Swap"
                                title="Approve Swap"
                              >
                                <Check className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label="Reject Swap"
                                className="min-h-11 min-w-11 text-destructive hover:text-destructive"
                                onClick={() =>
                                  handleDecideSwap(d.id, 'REJECTED')
                                }
                                title="Reject Swap"
                              >
                                <X className="size-3.5" />
                              </Button>
                            </div>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Auto-Allot Modal */}
        {showAutoAllotModal && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowAutoAllotModal(false)}
            className="p-6 sm:max-w-md"
          >
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-interactive" />
              Fair Auto-Allotment Engine
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Choose the date, session time and rooms. The algorithm prioritizes
              faculty with lowest previous duties and excludes faculty on leave
              or official duty.
            </p>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleAutoAllot(event));
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="exam-duty-field-1"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Exam Date
                </label>
                <input
                  id="exam-duty-field-1"
                  type="date"
                  min={firstExamDay}
                  max={lastExamDay}
                  value={autoAllotForm.date}
                  onChange={(e) =>
                    setAutoAllotForm({ ...autoAllotForm, date: e.target.value })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="exam-duty-field-2"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Session Time
                  </label>
                  <select
                    id="exam-duty-field-2"
                    value={autoAllotForm.sessionTime}
                    onChange={(e) => {
                      const sessionTime = e.target
                        .value as ExamDuty['sessionTime'];
                      setAutoAllotForm({
                        ...autoAllotForm,
                        sessionTime,
                        // A time someone typed stays.
                        reportingTime:
                          autoAllotForm.reportingTime ===
                          REPORTING_TIME[autoAllotForm.sessionTime]
                            ? REPORTING_TIME[sessionTime]
                            : autoAllotForm.reportingTime,
                      });
                    }}
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  >
                    <option value="MORNING">Morning (09:30 AM)</option>
                    <option value="AFTERNOON">Afternoon (02:00 PM)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="exam-duty-field-3"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Reporting Time
                  </label>
                  <input
                    id="exam-duty-field-3"
                    type="text"
                    value={autoAllotForm.reportingTime}
                    onChange={(e) =>
                      setAutoAllotForm({
                        ...autoAllotForm,
                        reportingTime: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <fieldset className="min-w-0">
                <legend className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Exam rooms
                </legend>
                <div
                  className="max-h-40 space-y-1 overflow-y-auto rounded-lg border bg-muted/30 p-2"
                  aria-busy={rooms.isFetching}
                >
                  {rooms.isPending && (
                    <p role="status" className="text-xs text-muted-foreground">
                      Loading rooms…
                    </p>
                  )}
                  {rooms.isError && !rooms.data && (
                    <div className="flex flex-wrap items-center gap-2">
                      <p role="alert" className="text-xs text-destructive">
                        Rooms could not be loaded.
                      </p>
                      <button
                        type="button"
                        className="min-h-11 text-xs font-semibold underline"
                        onClick={() => void rooms.refetch()}
                      >
                        Try again
                      </button>
                    </div>
                  )}
                  {rooms.data?.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No rooms yet. Add them on the Timetable page.
                    </p>
                  )}
                  {rooms.data?.map((room) => (
                    <label
                      key={room.id}
                      className="flex cursor-pointer items-center gap-2 rounded p-1.5 text-sm hover:bg-muted"
                    >
                      <input
                        type="checkbox"
                        checked={autoAllotForm.roomIds.includes(room.id)}
                        onChange={() => toggleRoom(room.id)}
                      />
                      {room.name}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowAutoAllotModal(false)}
                  className="rounded-md border border-border px-3.5 py-2 text-sm hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Run Allotment
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* New Session Modal */}
        {showNewSessionModal && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowNewSessionModal(false)}
            className="p-6 sm:max-w-md"
          >
            <DialogTitle className="text-lg font-bold">
              Create New Examination Schedule
            </DialogTitle>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleCreateSession(event));
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="exam-duty-field-5"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Exam Title
                </label>
                <input
                  id="exam-duty-field-5"
                  type="text"
                  placeholder="e.g. VTU Dec 2026 Semester Examinations"
                  value={newSessionForm.name}
                  onChange={(e) =>
                    setNewSessionForm({
                      ...newSessionForm,
                      name: e.target.value,
                    })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="exam-duty-field-6"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Academic Year
                  </label>
                  <input
                    id="exam-duty-field-6"
                    type="text"
                    placeholder="2026-27"
                    value={newSessionForm.academicYear}
                    onChange={(e) =>
                      setNewSessionForm({
                        ...newSessionForm,
                        academicYear: e.target.value,
                      })
                    }
                    required
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>

                <div>
                  <label
                    htmlFor="exam-duty-field-7"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Exam Type
                  </label>
                  <select
                    id="exam-duty-field-7"
                    value={newSessionForm.examType}
                    onChange={(e) =>
                      setNewSessionForm({
                        ...newSessionForm,
                        examType: e.target.value as ExamSession['examType'],
                      })
                    }
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  >
                    <option value="VTU_SEMESTER">VTU Semester</option>
                    <option value="INTERNAL_ASSESSMENT">
                      Internal Assessment (IA)
                    </option>
                    <option value="LAB_EXAM">Lab Examination</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="exam-duty-field-8"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Start Date
                  </label>
                  <input
                    id="exam-duty-field-8"
                    type="date"
                    value={newSessionForm.startDate}
                    onChange={(e) =>
                      setNewSessionForm({
                        ...newSessionForm,
                        startDate: e.target.value,
                      })
                    }
                    required
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>

                <div>
                  <label
                    htmlFor="exam-duty-field-9"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    End Date
                  </label>
                  <input
                    id="exam-duty-field-9"
                    type="date"
                    min={newSessionForm.startDate}
                    value={newSessionForm.endDate}
                    onChange={(e) =>
                      setNewSessionForm({
                        ...newSessionForm,
                        endDate: e.target.value,
                      })
                    }
                    required
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowNewSessionModal(false)}
                  className="rounded-md border border-border px-3.5 py-2 text-sm hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Create Schedule
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Duty Swap Modal */}
        {showSwapModal && selectedDutyForSwap && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowSwapModal(false)}
            className="p-6 sm:max-w-md"
          >
            <DialogTitle className="text-lg font-semibold">
              Request Invigilation Duty Swap
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-1">
              {selectedDutyForSwap.faculty?.firstName}{' '}
              {selectedDutyForSwap.faculty?.lastName}’s duty on{' '}
              {new Date(selectedDutyForSwap.date).toLocaleDateString('en-IN')} (
              {selectedDutyForSwap.sessionTime}) in{' '}
              {selectedDutyForSwap.room?.name ?? 'a room not yet set'}.
            </p>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleRequestSwap(event));
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="exam-duty-field-10"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Colleague to take this duty
                </label>
                <select
                  id="exam-duty-field-10"
                  value={swapForm.swapWithFacultyId}
                  onChange={(e) =>
                    setSwapForm({
                      ...swapForm,
                      swapWithFacultyId: e.target.value,
                    })
                  }
                  required
                  disabled={!swapColleagues || dutiesThatDay.isPending}
                  aria-describedby="exam-duty-swap-approval"
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value="">
                    {colleagues.isPending || dutiesThatDay.isPending
                      ? 'Loading colleagues…'
                      : 'Choose a colleague'}
                  </option>
                  {swapColleagues?.map((colleague) => (
                    <option key={colleague.id} value={colleague.id}>
                      {colleague.name} ({colleague.employeeCode} ·{' '}
                      {colleague.department.code})
                    </option>
                  ))}
                </select>
                {colleagues.isError && !colleagues.data && (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <p role="alert" className="text-xs text-destructive">
                      Colleagues could not be loaded.
                    </p>
                    <button
                      type="button"
                      className="min-h-11 text-xs font-semibold underline"
                      onClick={() => void colleagues.refetch()}
                    >
                      Try again
                    </button>
                  </div>
                )}
                {swapColleagues?.length === 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    No colleague is available for a swap.
                    {!canManage && ' Ask your HOD.'}
                  </p>
                )}
                <p
                  id="exam-duty-swap-approval"
                  aria-live="polite"
                  className="mt-2 text-xs text-muted-foreground"
                >
                  {swapApprovalStep}
                </p>
              </div>

              <div>
                <label
                  htmlFor="exam-duty-field-11"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Reason for Swap
                </label>
                <textarea
                  id="exam-duty-field-11"
                  placeholder="e.g. Personal emergency, University committee meeting"
                  rows={3}
                  minLength={5}
                  maxLength={300}
                  value={swapForm.reason}
                  onChange={(e) =>
                    setSwapForm({ ...swapForm, reason: e.target.value })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowSwapModal(false)}
                  className="min-h-11 rounded-md border border-border px-3.5 py-2 text-sm hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending || !swapForm.swapWithFacultyId}
                  className="min-h-11 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  Submit Swap Request
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}
      </div>
    </PageTransition>
  );
}
