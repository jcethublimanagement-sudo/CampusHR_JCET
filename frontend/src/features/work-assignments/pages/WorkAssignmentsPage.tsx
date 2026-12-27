import { usePendingAction } from '@/lib/usePendingAction';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { MetricCard } from '@/components/shared/MetricCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { Pager } from '@/components/shared/Pager';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Plus,
  Clock,
  FileText,
  User,
  Send,
  Eye,
  Check,
  RotateCcw,
} from 'lucide-react';
import { useCan } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { campusDateTime } from '@/features/attendance/api/attendance-summary';
import { campusDayFromNow, showCampusTime } from '@/lib/campusDate';
import { cn } from '@/lib/utils';
import { listEmployees } from '@/features/employees/api/employees';
import {
  cancelWorkAssignment,
  createWorkAssignments,
  fetchWorkAssignments,
  getWorkAssignment,
  reviewWorkAssignment,
  updateWorkStatus,
  type WorkAssignment,
} from '../api/workAssignments';

const CATEGORIES = [
  { key: 'ACADEMIC', label: 'Academic' },
  { key: 'NBA_NAAC', label: 'NBA / NAAC Accreditation' },
  { key: 'EXAMINATION', label: 'Exam Cell' },
  { key: 'STUDENT_AFFAIR', label: 'Student Affairs' },
  { key: 'EVENT', label: 'Campus Event' },
  { key: 'ADMINISTRATIVE', label: 'Administrative' },
  { key: 'OTHER', label: 'General / Other' },
];
const FACULTY_PAGE_SIZE = 100;
const WORK_PAGE_SIZE = 50;
type WorkView = 'assigned-to-me' | 'assigned-by-me';

/** End of the college day, three days from today. */
const defaultDueDate = () => `${campusDayFromNow(3)}T17:00`;

export default function WorkAssignmentsPage() {
  const { pending: actionPending, run: runAction } = usePendingAction();
  const can = useCan();
  const canAssign = can('work_assignment.assign');
  const session = useSession();
  const myEmployeeId =
    session.status === 'signedIn' ? session.user.employeeId : null;
  const myUserId = session.status === 'signedIn' ? session.user.id : null;

  // Notifications link to /work-assignments?assignment=<id>.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedId = searchParams.get('assignment');
  const linked = useQuery({
    queryKey: ['work-assignments', 'one', linkedId],
    queryFn: () => getWorkAssignment(linkedId!),
    enabled: Boolean(linkedId),
  });
  const fallbackView: WorkView =
    canAssign && linked.data?.assignedToId !== myEmployeeId
      ? 'assigned-by-me'
      : 'assigned-to-me';
  const chosenView = searchParams.get('view');
  const activeView: WorkView =
    chosenView === 'assigned-to-me' ||
    (chosenView === 'assigned-by-me' && canAssign)
      ? chosenView
      : fallbackView;
  // A new link or view starts again from the first page.
  const [paging, setPaging] = useState({ page: 1, activeView, linkedId });
  const page =
    paging.activeView === activeView && paging.linkedId === linkedId
      ? paging.page
      : 1;
  const setPage = (next: number) =>
    setPaging({ page: next, activeView, linkedId });
  const setActiveView = (view: WorkView) => {
    setSearchParams({ view }, { replace: true });
    setPaging({ page: 1, activeView: view, linkedId: null });
  };

  const queryClient = useQueryClient();
  const work = useQuery({
    queryKey: ['work-assignments', activeView, page],
    queryFn: () =>
      fetchWorkAssignments({
        view: activeView,
        page,
        pageSize: WORK_PAGE_SIZE,
      }),
    // Turning a page keeps the old one until the new one is here; changing
    // the view does not.
    placeholderData: (previous, query) =>
      query?.queryKey[1] === activeView ? previous : undefined,
    // The linked assignment decides the view.
    enabled: !linkedId || !linked.isPending,
  });
  const listed = work.data?.data ?? [];
  // The linked assignment opens the first page, wherever it is in the list.
  const assignments =
    page === 1 && linkedId && linked.data
      ? [linked.data, ...listed.filter(({ id }) => id !== linkedId)]
      : listed;
  const metrics = work.data?.metrics;
  // Modals state
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [selectedTask, setSelectedTask] = useState<WorkAssignment | null>(null);

  const staff = useInfiniteQuery({
    queryKey: ['employees', 'work-assignees'],
    queryFn: ({ pageParam }) =>
      listEmployees({
        status: 'ACTIVE',
        page: pageParam,
        pageSize: FACULTY_PAGE_SIZE,
      }),
    initialPageParam: 1,
    getNextPageParam: ({ meta }) =>
      meta.page * meta.pageSize < meta.total ? meta.page + 1 : undefined,
    enabled: canAssign && showAssignModal,
    retry: false,
  });
  const employees = staff.data?.pages.flatMap(({ data }) => data) ?? [];

  // Form states
  const [assignForm, setAssignForm] = useState(() => ({
    title: '',
    description: '',
    category: 'ADMINISTRATIVE',
    priority: 'NORMAL',
    assignedToIds: [] as string[],
    dueDate: defaultDueDate(),
    attachmentUrl: '',
    attachmentName: '',
  }));

  const [submitForm, setSubmitForm] = useState({
    submissionNotes: '',
    submissionAttachmentUrl: '',
  });

  const [reviewForm, setReviewForm] = useState({
    feedback: '',
  });

  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadData = () =>
    queryClient.invalidateQueries({ queryKey: ['work-assignments'] });

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    if (assignForm.assignedToIds.length === 0) {
      setActionError('Please select at least one faculty member.');
      return;
    }
    try {
      await createWorkAssignments({
        ...assignForm,
        dueDate: campusDateTime(
          ...(assignForm.dueDate.split('T') as [string, string]),
        ),
      });
      setShowAssignModal(false);
      setAssignForm({
        title: '',
        description: '',
        category: 'ADMINISTRATIVE',
        priority: 'NORMAL',
        assignedToIds: [],
        dueDate: defaultDueDate(),
        attachmentUrl: '',
        attachmentName: '',
      });
      setActionSuccess('Work assigned successfully.');
      await loadData();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to assign work.',
      );
    }
  };

  const handleStartWork = async (id: string) => {
    try {
      await updateWorkStatus(id, { status: 'IN_PROGRESS' });
      setActionSuccess('Task marked as In Progress.');
      await loadData();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to update task.',
      );
    }
  };

  const handleSubmitWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask) return;
    setActionError(null);
    try {
      await updateWorkStatus(selectedTask.id, {
        status: 'SUBMITTED',
        submissionNotes: submitForm.submissionNotes,
        submissionAttachmentUrl:
          submitForm.submissionAttachmentUrl || undefined,
      });
      setShowSubmitModal(false);
      setSelectedTask(null);
      setSubmitForm({ submissionNotes: '', submissionAttachmentUrl: '' });
      setActionSuccess('Work submitted for review. Assigner notified.');
      await loadData();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to submit work.',
      );
    }
  };

  const handleReviewDecision = async (
    decision: 'APPROVE' | 'REQUEST_REVISION',
  ) => {
    if (!selectedTask) return;
    setActionError(null);
    try {
      await reviewWorkAssignment(selectedTask.id, {
        decision,
        feedback: reviewForm.feedback,
      });
      setShowReviewModal(false);
      setSelectedTask(null);
      setReviewForm({ feedback: '' });
      setActionSuccess(
        decision === 'APPROVE'
          ? 'Work accepted and marked as completed.'
          : 'Revision requested. Faculty notified.',
      );
      await loadData();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to submit review.',
      );
    }
  };

  const handleCancelWork = async () => {
    if (!selectedTask) return;
    setActionError(null);
    try {
      await cancelWorkAssignment(selectedTask.id);
      setShowCancelModal(false);
      setSelectedTask(null);
      setActionSuccess('Work cancelled.');
      await loadData();
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to cancel work.',
      );
    }
  };

  const toggleAssignee = (id: string) => {
    setAssignForm((prev) => {
      const exists = prev.assignedToIds.includes(id);
      return {
        ...prev,
        assignedToIds: exists
          ? prev.assignedToIds.filter((item) => item !== id)
          : [...prev.assignedToIds, id],
      };
    });
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <PageHeader
          title="Official Work & Task Delegation"
          description="Institutional task assignments, proof submissions, and HOD/Principal review."
          action={
            canAssign ? (
              <Button onClick={() => setShowAssignModal(true)}>
                <Plus className="size-4" />
                Assign Work
              </Button>
            ) : undefined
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
        {actionError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 p-3.5 text-sm text-destructive"
          >
            {actionError}
          </div>
        )}

        {/* Metrics Row */}
        <section
          aria-label="Work assignment summary"
          className="grid grid-cols-2 gap-4 md:grid-cols-4"
        >
          <MetricCard
            loading={work.isPending}
            label="Assigned / New"
            value={metrics?.assigned ?? '—'}
            detail="Awaiting start"
          />
          <MetricCard
            loading={work.isPending}
            label="In Progress"
            value={metrics?.inProgress ?? '—'}
            detail="Currently being worked on"
          />
          <MetricCard
            loading={work.isPending}
            label="Submitted for Review"
            value={metrics?.submitted ?? '—'}
            detail="Ready for sign-off"
          />
          <MetricCard
            loading={work.isPending}
            label="Completed"
            value={metrics?.completed ?? '—'}
            detail="Approved & archived"
          />
        </section>

        {/* View Switcher Tabs */}
        <div className="flex border-b border-border">
          <button
            type="button"
            onClick={() => setActiveView('assigned-to-me')}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              activeView === 'assigned-to-me'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            My Assigned Work
          </button>

          {canAssign && (
            <button
              type="button"
              onClick={() => setActiveView('assigned-by-me')}
              className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                activeView === 'assigned-by-me'
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              Work Delegated by Me
            </button>
          )}
        </div>

        {linkedId && linked.isError && (
          <p role="alert" className="text-sm text-destructive">
            The linked assignment could not be opened. {linked.error.message}
          </p>
        )}
        {work.isError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-sm text-destructive"
          >
            <p>
              {work.data
                ? 'Showing previously loaded assignments. Refresh failed.'
                : 'Assignments could not be loaded.'}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void work.refetch()}
            >
              Retry assignments
            </Button>
          </div>
        )}
        {/* Task Cards List */}
        {work.isPending ? (
          <LoadingRows label="Loading assigned work…" className="h-28" />
        ) : !work.data ? null : assignments.length === 0 ? (
          <div className="rounded-xl border bg-card p-12 text-center text-muted-foreground">
            <p className="text-base font-semibold text-foreground">
              No work assignments found
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {activeView === 'assigned-to-me'
                ? 'You have no pending tasks assigned at this moment.'
                : 'You have not delegated any tasks yet. Click "Assign Work" above.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {assignments.map((task) => (
              <div
                key={task.id}
                aria-current={task.id === linkedId || undefined}
                className={cn(
                  'flex flex-col justify-between gap-4 rounded-xl border bg-card p-5 transition-colors hover:bg-muted/20 md:flex-row md:items-center',
                  task.id === linkedId &&
                    'border-interactive bg-interactive-surface/40',
                )}
              >
                <div className="flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="text-xs font-normal">
                      {task.category.replace('_', ' ')}
                    </Badge>

                    {task.priority === 'URGENT' && (
                      <StatusBadge status="Overloaded" label="Urgent" />
                    )}
                    {task.priority === 'HIGH' && (
                      <StatusBadge status="Pending" label="High Priority" />
                    )}

                    {task.status === 'ASSIGNED' && (
                      <StatusBadge status="Normal" label="Assigned" />
                    )}
                    {task.status === 'IN_PROGRESS' && (
                      <StatusBadge status="Pending" label="In Progress" />
                    )}
                    {task.status === 'SUBMITTED' && (
                      <StatusBadge
                        status="Pending"
                        label="Submitted for Review"
                      />
                    )}
                    {task.status === 'COMPLETED' && (
                      <StatusBadge status="Approved" label="Completed" />
                    )}
                    {task.status === 'CANCELLED' && (
                      <StatusBadge status="Cancelled" />
                    )}
                  </div>

                  <h3 className="text-base font-semibold text-foreground">
                    {task.title}
                  </h3>

                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {task.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1 tabular-nums">
                      <Clock className="size-3.5" />
                      <span>Due: {showCampusTime(task.dueDate)}</span>
                    </div>

                    <div className="flex items-center gap-1">
                      <User className="size-3.5" />
                      {activeView === 'assigned-by-me' ? (
                        <span>
                          Assigned to:{' '}
                          <strong className="text-foreground">
                            {task.assignedTo?.firstName}{' '}
                            {task.assignedTo?.lastName} (
                            {task.assignedTo?.employeeCode})
                          </strong>
                        </span>
                      ) : (
                        <span>
                          Assigned by:{' '}
                          <strong className="text-foreground">
                            {task.assignedBy?.employee
                              ? `${task.assignedBy.employee.firstName} ${task.assignedBy.employee.lastName}`
                              : task.assignedBy?.email}
                          </strong>
                        </span>
                      )}
                    </div>

                    {task.attachmentUrl && (
                      <a
                        href={task.attachmentUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        <FileText className="size-3.5" />
                        Attachment
                      </a>
                    )}
                  </div>

                  {task.submissionNotes && (
                    <div className="mt-2 rounded border bg-muted/30 p-2.5 text-xs text-foreground">
                      <strong>Submission Note:</strong> {task.submissionNotes}
                      {task.submissionAttachmentUrl && (
                        <div className="mt-1">
                          <a
                            href={task.submissionAttachmentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-primary hover:underline"
                          >
                            View Submitted Proof / Document ↗
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {task.reviewFeedback && (
                    <div className="mt-1 rounded border bg-muted/40 p-2.5 text-xs text-foreground">
                      <strong>Reviewer Feedback:</strong> {task.reviewFeedback}
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex shrink-0 items-center gap-2">
                  {/* Faculty Actions */}
                  {activeView === 'assigned-to-me' && (
                    <>
                      {task.status === 'ASSIGNED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleStartWork(task.id)}
                        >
                          Start Work
                        </Button>
                      )}
                      {task.status === 'IN_PROGRESS' && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedTask(task);
                            setShowSubmitModal(true);
                          }}
                        >
                          <Send className="size-3.5" />
                          Submit Work
                        </Button>
                      )}
                    </>
                  )}

                  {/* Assigner Actions */}
                  {activeView === 'assigned-by-me' &&
                    task.assignedById === myUserId &&
                    task.status !== 'COMPLETED' &&
                    task.status !== 'CANCELLED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActionError(null);
                          setSelectedTask(task);
                          setShowCancelModal(true);
                        }}
                      >
                        Cancel work
                      </Button>
                    )}
                  {activeView === 'assigned-by-me' &&
                    task.status === 'SUBMITTED' &&
                    task.assignedToId !== myEmployeeId && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setSelectedTask(task);
                          setShowReviewModal(true);
                        }}
                      >
                        <Eye className="size-3.5" />
                        Review Submission
                      </Button>
                    )}
                </div>
              </div>
            ))}
          </div>
        )}
        {work.data && (
          <Pager
            page={page}
            totalPages={Math.ceil(work.data.total / WORK_PAGE_SIZE)}
            total={work.data.total}
            noun="assignments"
            onPageChange={setPage}
          />
        )}

        {/* Assign Work Modal */}
        {showAssignModal && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowAssignModal(false)}
            className="p-6 sm:max-w-xl"
          >
            <DialogTitle className="text-lg font-semibold">
              Delegate Work to Faculty
            </DialogTitle>
            {staff.isError && (
              <div role="alert" className="text-sm">
                Employee list could not be loaded.{' '}
                <button
                  type="button"
                  className="min-h-11 underline"
                  onClick={() => void staff.refetch()}
                >
                  Retry employee list
                </button>
              </div>
            )}

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleCreateAssignment(event));
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="work-assignments-field-1"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Task Title
                </label>
                <input
                  id="work-assignments-field-1"
                  type="text"
                  placeholder="e.g. Prepare NBA Criterion 3 Documentation"
                  value={assignForm.title}
                  onChange={(e) =>
                    setAssignForm({ ...assignForm, title: e.target.value })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="work-assignments-field-2"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Category
                  </label>
                  <select
                    id="work-assignments-field-2"
                    value={assignForm.category}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, category: e.target.value })
                    }
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="work-assignments-field-3"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Priority
                  </label>
                  <select
                    id="work-assignments-field-3"
                    value={assignForm.priority}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, priority: e.target.value })
                    }
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="HIGH">High Priority</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="work-assignments-field-4"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Detailed Instructions / Work Brief
                </label>
                <textarea
                  id="work-assignments-field-4"
                  placeholder="Describe the requirements, expected deliverables, and guidelines..."
                  rows={4}
                  value={assignForm.description}
                  onChange={(e) =>
                    setAssignForm({
                      ...assignForm,
                      description: e.target.value,
                    })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <fieldset className="min-w-0">
                <legend className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Select Faculty Member(s)
                </legend>
                <div
                  className="max-h-40 space-y-1 overflow-y-auto rounded-lg border bg-muted/30 p-2"
                  aria-busy={staff.isFetching}
                >
                  {staff.isPending && (
                    <p role="status" className="text-xs text-muted-foreground">
                      Loading faculty…
                    </p>
                  )}
                  {staff.isSuccess && employees.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No active staff are available to assign.
                    </p>
                  )}
                  {employees.map((emp) => (
                    <label
                      key={emp.id}
                      className="flex cursor-pointer items-center gap-2 rounded p-1.5 text-xs hover:bg-muted"
                    >
                      <input
                        type="checkbox"
                        checked={assignForm.assignedToIds.includes(emp.id)}
                        onChange={() => toggleAssignee(emp.id)}
                        className="rounded text-interactive"
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {emp.firstName} {emp.lastName}
                      </span>
                      <span className="text-muted-foreground">
                        ({emp.employeeCode} · {emp.department?.code ?? '—'})
                      </span>
                    </label>
                  ))}
                </div>
                {staff.isError ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <p role="alert" className="text-xs text-destructive">
                      Could not load{' '}
                      {staff.isFetchNextPageError ? 'more faculty' : 'faculty'}.
                    </p>
                    <button
                      type="button"
                      disabled={staff.isFetching}
                      className="min-h-11 text-xs font-semibold underline"
                      onClick={() => {
                        if (staff.isFetchNextPageError)
                          void staff.fetchNextPage();
                        else void staff.refetch();
                      }}
                    >
                      Retry faculty lookup
                    </button>
                  </div>
                ) : (
                  staff.hasNextPage && (
                    <button
                      type="button"
                      disabled={staff.isFetching}
                      className="min-h-11 text-xs font-semibold underline"
                      onClick={() => void staff.fetchNextPage()}
                    >
                      {staff.isFetchingNextPage
                        ? 'Loading more faculty…'
                        : 'Load more faculty'}
                    </button>
                  )
                )}
              </fieldset>

              <div>
                <label
                  htmlFor="work-assignments-field-6"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Submission Deadline
                </label>
                <input
                  id="work-assignments-field-6"
                  type="datetime-local"
                  min={`${campusDayFromNow()}T00:00`}
                  value={assignForm.dueDate}
                  onChange={(e) =>
                    setAssignForm({ ...assignForm, dueDate: e.target.value })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div>
                <label
                  htmlFor="work-assignments-field-7"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Reference Document URL (Optional)
                </label>
                <input
                  id="work-assignments-field-7"
                  type="text"
                  placeholder="https://drive.google.com/... or guideline PDF link"
                  value={assignForm.attachmentUrl}
                  onChange={(e) =>
                    setAssignForm({
                      ...assignForm,
                      attachmentUrl: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowAssignModal(false)}
                  className="rounded-md border border-border px-3.5 py-2 text-sm hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Dispatch Work Assignment
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Submit Work Modal */}
        {showSubmitModal && selectedTask && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowSubmitModal(false)}
            className="p-6 sm:max-w-md"
          >
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Send className="w-5 h-5 text-interactive" />
              Submit Completed Work
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Task: <strong>{selectedTask.title}</strong>
            </p>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleSubmitWork(event));
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="work-assignments-field-8"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Completion Summary / Notes
                </label>
                <textarea
                  id="work-assignments-field-8"
                  placeholder="Summarize what was completed..."
                  rows={4}
                  value={submitForm.submissionNotes}
                  onChange={(e) =>
                    setSubmitForm({
                      ...submitForm,
                      submissionNotes: e.target.value,
                    })
                  }
                  required
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div>
                <label
                  htmlFor="work-assignments-field-9"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Proof / File URL (Optional)
                </label>
                <input
                  id="work-assignments-field-9"
                  type="text"
                  placeholder="https://drive.google.com/... or uploaded document link"
                  value={submitForm.submissionAttachmentUrl}
                  onChange={(e) =>
                    setSubmitForm({
                      ...submitForm,
                      submissionAttachmentUrl: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowSubmitModal(false)}
                  className="rounded-md border border-border px-3.5 py-2 text-sm hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Submit for Approval
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Cancel Work Modal */}
        {showCancelModal && selectedTask && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowCancelModal(false)}
            className="p-6 sm:max-w-md"
          >
            <DialogTitle className="text-lg font-semibold">
              Cancel this work?
            </DialogTitle>
            <p className="mt-2 text-sm text-muted-foreground">
              “{selectedTask.title}” will be cancelled and{' '}
              {selectedTask.assignedTo?.firstName}{' '}
              {selectedTask.assignedTo?.lastName} will be told. This cannot be
              undone.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={actionPending}
                onClick={() => setShowCancelModal(false)}
              >
                Keep work
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={actionPending}
                onClick={() => void runAction(handleCancelWork)}
              >
                Cancel work
              </Button>
            </div>
          </WorkflowDialog>
        )}

        {/* Review Submission Modal */}
        {showReviewModal && selectedTask && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowReviewModal(false)}
            className="p-6 sm:max-w-md"
          >
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Eye className="w-5 h-5 text-purple-600" />
              Review Work Submission
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Task: <strong>{selectedTask.title}</strong> by{' '}
              {selectedTask.assignedTo?.firstName}{' '}
              {selectedTask.assignedTo?.lastName}
            </p>

            <div className="mt-3 rounded border bg-muted/30 p-3 text-xs text-foreground">
              <strong>Submission Notes:</strong>
              <p className="mt-1">
                {selectedTask.submissionNotes || 'No notes provided.'}
              </p>
              {selectedTask.submissionAttachmentUrl && (
                <div className="mt-2">
                  <a
                    href={selectedTask.submissionAttachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-interactive hover:underline font-semibold"
                  >
                    View Submitted Document / Link ↗
                  </a>
                </div>
              )}
            </div>

            <div className="mt-4">
              <label
                htmlFor="work-assignments-field-10"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Reviewer Feedback / Comments
              </label>
              <textarea
                id="work-assignments-field-10"
                placeholder="Optional feedback for the faculty member..."
                rows={3}
                value={reviewForm.feedback}
                onChange={(e) =>
                  setReviewForm({ ...reviewForm, feedback: e.target.value })
                }
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t mt-4">
              <button
                type="button"
                onClick={() => setShowReviewModal(false)}
                className="rounded-md border border-border px-3.5 py-2 text-sm hover:bg-muted"
              >
                Close
              </button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void runAction(() => handleReviewDecision('REQUEST_REVISION'))
                }
                disabled={actionPending}
              >
                <RotateCcw className="size-3.5" />
                Request Revision
              </Button>
              <Button
                type="button"
                onClick={() =>
                  void runAction(() => handleReviewDecision('APPROVE'))
                }
                disabled={actionPending}
              >
                <Check className="size-3.5" />
                Approve & Complete
              </Button>
            </div>
          </WorkflowDialog>
        )}
      </div>
    </PageTransition>
  );
}
