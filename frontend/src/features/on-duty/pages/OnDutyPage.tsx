import { usePendingAction } from '@/lib/usePendingAction';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { NumberOrSkeleton } from '@/components/shared/MetricCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { Pager } from '@/components/shared/Pager';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Briefcase,
  Plus,
  Clock,
  CheckCircle2,
  AlertCircle,
  Check,
  X,
  Send,
  FileCheck,
  FileText,
  MapPin,
  ExternalLink,
  Upload,
} from 'lucide-react';
import { useCan, useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { campusDayFromNow } from '@/lib/campusDate';
import { cn } from '@/lib/utils';
import {
  applyOnDuty,
  cancelOnDuty,
  fetchOnDutyRequests,
  getOnDutyRequest,
  reviewOnDuty,
  uploadOnDutyCertificate,
  type OnDutyCategory,
  type OnDutyMetrics,
  type OnDutyRequest,
  type OnDutyStatus,
} from '../api/onDuty';

const CATEGORY_MAP: Record<OnDutyCategory, { label: string; icon: string }> = {
  UNIVERSITY_VALUATION: {
    label: 'VTU Central Valuation',
    icon: '📝',
  },
  EXTERNAL_EXAMINER: {
    label: 'External Lab Examiner',
    icon: '🔬',
  },
  CONFERENCE_SEMINAR: {
    label: 'Conference / Seminar',
    icon: '🎤',
  },
  FDP_WORKSHOP: {
    label: 'FDP / ATAL Workshop',
    icon: '💻',
  },
  BOS_BOE_MEETING: {
    label: 'BoS / BoE Meeting',
    icon: '🏛️',
  },
  OFFICIAL_COLLEGE_DUTY: {
    label: 'Official College Duty',
    icon: '🏫',
  },
  OTHER: {
    label: 'Other External Duty',
    icon: '📌',
  },
};

const STATUS_BADGES: Record<
  OnDutyStatus,
  { label: string; bg: string; text: string; border: string }
> = {
  PENDING: {
    label: 'Pending HOD Scrutiny',
    bg: 'bg-warning-surface',
    text: 'text-warning-ink',
    border: 'border-warning-ink/25',
  },
  RECOMMENDED: {
    label: 'Recommended for Principal',
    bg: 'bg-interactive-surface',
    text: 'text-interactive',
    border: 'border-interactive/25',
  },
  APPROVED: {
    label: 'Approved & Credited',
    bg: 'bg-positive-surface',
    text: 'text-positive-ink',
    border: 'border-positive-ink/25',
  },
  REJECTED: {
    label: 'Rejected',
    bg: 'bg-negative-surface',
    text: 'text-negative-ink',
    border: 'border-negative-ink/25',
  },
  CANCELLED: {
    label: 'Cancelled',
    bg: 'bg-muted',
    text: 'text-foreground',
    border: 'border-border',
  },
};
const EMPTY_METRICS: OnDutyMetrics = {
  total: 0,
  pending: 0,
  recommended: 0,
  approved: 0,
  rejected: 0,
};

const PAGE_SIZE = 50;
const TABS = {
  'my-requests': 'My On-Duty Applications',
  'approvals-queue': 'Approvals & Scrutiny Queue',
  all: 'All requests',
} as const;
type Tab = keyof typeof TABS;

export default function OnDutyPage() {
  const { pending: actionPending, run: runAction } = usePendingAction();
  const can = useCan();
  const canApprove = can('on_duty.approve');
  const canApply = can('on_duty.apply');

  // Cancelling and adding a certificate are checked under `on_duty.apply`, as
  // the server does.
  const actsForAnyone = useScope()('on_duty.apply') === 'all';
  const session = useSession();
  const myEmployeeId =
    session.status === 'signedIn' ? session.user.employeeId : null;
  // The server refuses On-Duty for non-teaching staff; they use comp off.
  const canStart =
    canApply &&
    !(
      session.status === 'signedIn' &&
      session.user.role === 'Non-Teaching Staff'
    );
  const canActFor = (request: OnDutyRequest) =>
    canApply && (actsForAnyone || request.employeeId === myEmployeeId);
  const queryClient = useQueryClient();
  const tabs: Tab[] = [
    ...(canApply ? (['my-requests'] as const) : []),
    ...(canApprove ? (['approvals-queue', 'all'] as const) : []),
  ];

  // Notifications link to /on-duty?request=<id>.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedId = searchParams.get('request');
  const linked = useQuery({
    queryKey: ['on-duty', 'request', linkedId],
    queryFn: async () => (await getOnDutyRequest(linkedId!)).data,
    enabled: Boolean(linkedId),
  });
  const linkedTab: Tab | undefined =
    linkedId && linked.data
      ? linked.data.employeeId === myEmployeeId
        ? 'my-requests'
        : linked.data.reviewAs
          ? 'approvals-queue'
          : 'all'
      : undefined;
  const activeTab: Tab =
    tabs.find((tab) => tab === (searchParams.get('tab') ?? linkedTab)) ??
    (canApprove ? 'approvals-queue' : 'my-requests');
  // A new link starts again from the first page, where its request is shown.
  const [paging, setPaging] = useState({ page: 1, linkedId });
  const page = paging.linkedId === linkedId ? paging.page : 1;
  const setPage = (next: number) => setPaging({ page: next, linkedId });
  // Also lets go of the linked request, so tabs and filters show only matches.
  const setActiveTab = (tab: Tab) => {
    setSearchParams({ tab }, { replace: true });
    setPaging({ page: 1, linkedId: null });
  };

  // Filters
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const filters: Parameters<typeof fetchOnDutyRequests>[0] = {
    view: activeTab,
    category: selectedCategory || undefined,
    status: selectedStatus || undefined,
    page,
    pageSize: PAGE_SIZE,
  };
  const onDuty = useQuery({
    queryKey: ['on-duty', 'requests', filters],
    queryFn: () => fetchOnDutyRequests(filters),
    // The linked request decides the tab.
    enabled: !linkedId || !linked.isPending,
  });
  const listed = onDuty.data?.data ?? [];
  // The linked request is always shown, even when it is on another page.
  const requests =
    linkedId && linked.data && page === 1
      ? [linked.data, ...listed.filter(({ id }) => id !== linkedId)]
      : listed;
  const total = onDuty.data?.meta.total ?? 0;
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['on-duty'] });
  const metrics = onDuty.data?.metrics ?? EMPTY_METRICS;
  const loading = onDuty.isPending;

  // Modals
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showCertModal, setShowCertModal] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<OnDutyRequest | null>(
    null,
  );

  // Apply Form
  const [applyForm, setApplyForm] = useState(() => ({
    category: 'UNIVERSITY_VALUATION' as OnDutyCategory,
    title: '',
    description: '',
    venue: '',
    startDate: campusDayFromNow(1),
    endDate: campusDayFromNow(3),
    attachmentUrl: '',
    attachmentName: '',
  }));

  // Review Form
  const [reviewForm, setReviewForm] = useState({
    decision: 'APPROVE' as 'RECOMMEND' | 'APPROVE' | 'REJECT',
    note: '',
  });

  // Certificate Form
  const [certForm, setCertForm] = useState({
    attendanceCertificateUrl: '',
  });

  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Live working days computation (skipping Sundays)
  const computeLiveDays = (startStr: string, endStr: string) => {
    try {
      const s = new Date(`${startStr}T00:00:00Z`);
      const e = new Date(`${endStr}T00:00:00Z`);
      if (s > e) return 0;
      let count = 0;
      const cur = new Date(s);
      while (cur <= e) {
        if (cur.getUTCDay() !== 0) count++;
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      return count;
    } catch {
      return 0;
    }
  };

  const liveWorkingDays = computeLiveDays(
    applyForm.startDate,
    applyForm.endDate,
  );

  const pageError =
    actionError ??
    onDuty.error?.message ??
    (linkedId && linked.isError
      ? `The linked request could not be opened. ${linked.error.message}`
      : undefined);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    if (liveWorkingDays <= 0) {
      setActionError('The selected dates contain zero working days.');
      return;
    }
    try {
      await applyOnDuty({
        ...applyForm,
        attachmentUrl: applyForm.attachmentUrl || null,
        attachmentName: applyForm.attachmentName || null,
      });
      setShowApplyModal(false);
      setActionSuccess(
        'On-Duty application submitted! Your reviewer has been notified.',
      );
      refresh();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to submit application.',
      );
    }
  };

  const openReviewModal = (req: OnDutyRequest) => {
    setSelectedRequest(req);
    setReviewForm({
      decision: req.reviewAs ?? 'APPROVE',
      note: '',
    });
    setShowReviewModal(true);
  };

  const handleReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    setActionError(null);
    try {
      await reviewOnDuty(selectedRequest.id, {
        decision: reviewForm.decision,
        note: reviewForm.note || null,
      });
      setShowReviewModal(false);
      setActionSuccess(
        reviewForm.decision === 'APPROVE'
          ? 'On-Duty approved! Attendance records have been credited automatically with status ON_DUTY.'
          : reviewForm.decision === 'RECOMMEND'
            ? 'On-Duty recommended to Principal for final sign-off.'
            : 'On-Duty request rejected.',
      );
      // Stay on this tab: a decided link would otherwise move to another.
      if (linkedId) setActiveTab(activeTab);
      refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to process review.',
      );
    }
  };

  const openCertModal = (req: OnDutyRequest) => {
    setSelectedRequest(req);
    setCertForm({
      attendanceCertificateUrl: req.attendanceCertificateUrl || '',
    });
    setShowCertModal(true);
  };

  const handleSaveCert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    setActionError(null);
    try {
      await uploadOnDutyCertificate(selectedRequest.id, certForm);
      setShowCertModal(false);
      setActionSuccess('Attendance proof certificate submitted successfully!');
      refresh();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to upload certificate.',
      );
    }
  };

  const handleCancel = async (id: string) => {
    if (!confirm('Are you sure you want to cancel this On-Duty request?'))
      return;
    setActionError(null);
    try {
      await cancelOnDuty(id);
      setActionSuccess('On-Duty request cancelled.');
      refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to cancel request.',
      );
    }
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <PageHeader
          title="Official On-Duty (OD) & Valuation Management"
          description="VTU Central Valuation, External Lab Examiner duties, conferences, and automated attendance credits."
          action={
            canStart ? (
              <Button onClick={() => setShowApplyModal(true)}>
                <Plus className="size-4" />
                Apply for On-Duty
              </Button>
            ) : undefined
          }
        />

        {/* Notifications */}
        {actionSuccess && (
          <div className="flex items-center justify-between rounded-lg border border-positive-ink/25 bg-positive-surface px-4 py-3 text-sm text-positive-ink">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-positive-ink" />
              <span>{actionSuccess}</span>
            </div>
            <button
              aria-label="Dismiss confirmation"
              onClick={() => setActionSuccess(null)}
              className="text-positive-ink hover:text-positive-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {pageError && (
          <div className="flex items-center justify-between rounded-lg border border-negative-ink/25 bg-negative-surface px-4 py-3 text-sm text-negative-ink">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-negative-ink" />
              <span>{pageError}</span>
            </div>
            <button
              aria-label="Dismiss error"
              onClick={() => setActionError(null)}
              className="text-negative-ink hover:text-negative-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Metric Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-border/80 bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium uppercase tracking-wider">
                Total Applications
              </span>
              <FileText className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="mt-2 text-2xl font-bold text-foreground">
              <NumberOrSkeleton loading={loading}>
                {metrics.total}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-muted-foreground">
              Total requests
            </span>
          </div>

          <div className="rounded-xl border border-warning-ink/25 bg-warning-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-warning-ink">
              <span className="text-xs font-medium uppercase tracking-wider">
                Pending Scrutiny
              </span>
              <Clock className="h-4 w-4 text-warning-ink" />
            </div>
            <div className="mt-2 text-2xl font-bold text-warning-ink">
              <NumberOrSkeleton loading={loading}>
                {metrics.pending}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-warning-ink">Awaiting HOD check</span>
          </div>

          <div className="rounded-xl border border-interactive/25 bg-interactive-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-interactive">
              <span className="text-xs font-medium uppercase tracking-wider">
                Recommended
              </span>
              <Send className="h-4 w-4 text-interactive" />
            </div>
            <div className="mt-2 text-2xl font-bold text-interactive">
              <NumberOrSkeleton loading={loading}>
                {metrics.recommended}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-interactive">With Principal</span>
          </div>

          <div className="rounded-xl border border-positive-ink/25 bg-positive-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-positive-ink">
              <span className="text-xs font-medium uppercase tracking-wider">
                Approved & Credited
              </span>
              <FileCheck className="h-4 w-4 text-positive-ink" />
            </div>
            <div className="mt-2 text-2xl font-bold text-positive-ink">
              <NumberOrSkeleton loading={loading}>
                {metrics.approved}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-positive-ink">Attendance active</span>
          </div>
        </div>

        {/* Tabs & Filters */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex rounded-lg border border-border bg-muted/80 p-1">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={activeTab === tab}
                onClick={() => setActiveTab(tab)}
                className={cn(
                  'rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors',
                  activeTab === tab
                    ? 'bg-card text-interactive shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {TABS[tab]}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <label htmlFor="onduty-category-filter" className="sr-only">
              Duty category
            </label>
            <select
              id="onduty-category-filter"
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value);
                setActiveTab(activeTab);
              }}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
            >
              <option value="">All Categories</option>
              {Object.entries(CATEGORY_MAP).map(([key, cat]) => (
                <option key={key} value={key}>
                  {cat.icon} {cat.label}
                </option>
              ))}
            </select>

            <label htmlFor="onduty-status-filter" className="sr-only">
              Request status
            </label>
            <select
              id="onduty-status-filter"
              value={selectedStatus}
              onChange={(e) => {
                setSelectedStatus(e.target.value);
                setActiveTab(activeTab);
              }}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
            >
              <option value="">All Statuses</option>
              <option value="PENDING">Pending HOD</option>
              <option value="RECOMMENDED">Recommended</option>
              <option value="APPROVED">Approved & Credited</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
          {loading ? (
            <div className="p-4">
              <LoadingRows label="Loading requests…" className="h-14" />
            </div>
          ) : requests.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <Briefcase className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium text-foreground">
                No On-Duty applications found
              </p>
              <p className="text-xs text-muted-foreground">
                {activeTab === 'my-requests'
                  ? 'You have not submitted any On-Duty requests yet.'
                  : activeTab === 'approvals-queue'
                    ? 'No requests are waiting for you.'
                    : 'No requests match these filters.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-muted-foreground">
                <thead className="border-b border-border bg-muted/75 text-xs font-semibold text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Faculty / Staff</th>
                    <th className="px-4 py-3">Duty Category & Title</th>
                    <th className="px-4 py-3">Venue / Location</th>
                    <th className="px-4 py-3">Dates & Days</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Proof Documents</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {requests.map((r) => {
                    const badge = STATUS_BADGES[r.status];
                    const cat = CATEGORY_MAP[r.category];

                    return (
                      <tr
                        key={r.id}
                        aria-current={r.id === linkedId || undefined}
                        className={cn(
                          'transition-colors hover:bg-muted/60',
                          r.id === linkedId && 'bg-interactive-surface/50',
                        )}
                      >
                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-foreground">
                            {r.employee.firstName} {r.employee.lastName}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {r.employee.department.code} •{' '}
                            {r.employee.designation.name}
                          </div>
                          <div className="font-mono text-[10px] text-interactive">
                            {r.employee.employeeCode}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="inline-flex items-center gap-1.5 rounded bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                            <span>{cat.icon}</span>
                            <span>{cat.label}</span>
                          </div>
                          <div className="mt-1 font-semibold text-foreground">
                            {r.title}
                          </div>
                          <p className="line-clamp-1 text-xs text-muted-foreground">
                            {r.description}
                          </p>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1 text-xs font-medium text-foreground">
                            <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>{r.venue}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="text-xs font-medium text-foreground">
                            {new Date(r.startDate).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                            })}{' '}
                            –{' '}
                            {new Date(r.endDate).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </div>
                          <div className="mt-0.5 font-semibold text-interactive text-xs">
                            {r.totalDays} working{' '}
                            {r.totalDays === 1 ? 'day' : 'days'}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.bg} ${badge.text} ${badge.border}`}
                          >
                            {badge.label}
                          </span>
                          {r.hodNote && (
                            <div className="mt-1 text-[11px] text-muted-foreground">
                              HOD: {r.hodNote}
                            </div>
                          )}
                          {r.finalNote && (
                            <div className="mt-0.5 text-[11px] font-medium text-positive-ink">
                              Principal: {r.finalNote}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="space-y-1">
                            {r.attachmentUrl ? (
                              <a
                                href={r.attachmentUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-interactive hover:text-interactive"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>
                                  {r.attachmentName || 'Appointment Order'}
                                </span>
                              </a>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                No order attached
                              </span>
                            )}

                            {r.status === 'APPROVED' && (
                              <div>
                                {r.attendanceCertificateUrl && (
                                  <a
                                    href={r.attendanceCertificateUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-positive-ink hover:text-positive-ink"
                                  >
                                    <Check className="h-3 w-3" />
                                    <span>Attendance Proof</span>
                                  </a>
                                )}
                                {canActFor(r) && (
                                  <button
                                    onClick={() => openCertModal(r)}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-warning-ink hover:text-warning-ink"
                                  >
                                    <Upload className="h-3 w-3" />
                                    <span>
                                      {r.attendanceCertificateUrl
                                        ? 'Change link'
                                        : 'Upload Certificate'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {r.reviewAs && (
                              <button
                                onClick={() => openReviewModal(r)}
                                className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                              >
                                <span>Scrutinize</span>
                              </button>
                            )}

                            {(r.status === 'PENDING' ||
                              r.status === 'RECOMMENDED') &&
                              canActFor(r) && (
                                <button
                                  aria-label="Cancel request"
                                  onClick={() => handleCancel(r.id)}
                                  className="rounded p-1 text-muted-foreground hover:text-negative-ink"
                                  title="Cancel Request"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Pager
          page={page}
          totalPages={Math.ceil(total / PAGE_SIZE)}
          total={total}
          noun="requests"
          onPageChange={setPage}
        />

        {/* Modal 1: Apply for On-Duty */}
        {showApplyModal && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowApplyModal(false)}
            className="p-6 sm:max-w-lg"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <div className="rounded-lg bg-interactive-surface p-1.5 text-interactive">
                  <Briefcase className="h-5 w-5" />
                </div>
                <div>
                  <DialogTitle className="text-base font-bold">
                    Apply for Official On-Duty (OD)
                  </DialogTitle>
                  <p className="text-xs text-muted-foreground">
                    Sanctions external university & academic duties with
                    attendance credit.
                  </p>
                </div>
              </div>
              <button
                aria-label="Close"
                onClick={() => setShowApplyModal(false)}
                className="text-muted-foreground hover:text-muted-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleApply(event));
              }}
              className="mt-4 space-y-3.5"
            >
              <div>
                <label
                  htmlFor="on-duty-field-1"
                  className="text-xs font-medium text-foreground"
                >
                  Duty Category *
                </label>
                <select
                  id="on-duty-field-1"
                  value={applyForm.category}
                  onChange={(e) =>
                    setApplyForm({
                      ...applyForm,
                      category: e.target.value as OnDutyCategory,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs font-medium"
                >
                  {Object.entries(CATEGORY_MAP).map(([key, cat]) => (
                    <option key={key} value={key}>
                      {cat.icon} {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="on-duty-field-2"
                  className="text-xs font-medium text-foreground"
                >
                  Subject / Duty Title *
                </label>
                <input
                  id="on-duty-field-2"
                  type="text"
                  required
                  placeholder="e.g. VTU Central Valuation - Design of Machine Elements (18ME52)"
                  value={applyForm.title}
                  onChange={(e) =>
                    setApplyForm({ ...applyForm, title: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                />
              </div>

              <div>
                <label
                  htmlFor="on-duty-field-3"
                  className="text-xs font-medium text-foreground"
                >
                  Venue / Organization / Center *
                </label>
                <input
                  id="on-duty-field-3"
                  type="text"
                  required
                  placeholder="e.g. VTU Regional Evaluation Center, Belagavi"
                  value={applyForm.venue}
                  onChange={(e) =>
                    setApplyForm({ ...applyForm, venue: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="on-duty-field-4"
                    className="text-xs font-medium text-foreground"
                  >
                    Start Date *
                  </label>
                  <input
                    id="on-duty-field-4"
                    type="date"
                    required
                    value={applyForm.startDate}
                    onChange={(e) =>
                      setApplyForm({ ...applyForm, startDate: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="on-duty-field-5"
                    className="text-xs font-medium text-foreground"
                  >
                    End Date *
                  </label>
                  <input
                    id="on-duty-field-5"
                    type="date"
                    required
                    value={applyForm.endDate}
                    onChange={(e) =>
                      setApplyForm({ ...applyForm, endDate: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-interactive/25 bg-interactive-surface/50 p-2.5 text-xs text-interactive flex items-center justify-between gap-3">
                <span>
                  Working days, without Sundays. Public holidays are also left
                  out when you submit.
                </span>
                <span className="font-bold text-sm">
                  {liveWorkingDays} {liveWorkingDays === 1 ? 'Day' : 'Days'}
                </span>
              </div>

              <div>
                <label
                  htmlFor="on-duty-field-6"
                  className="text-xs font-medium text-foreground"
                >
                  Brief Purpose & Syllabus Arrangement Note *
                </label>
                <textarea
                  id="on-duty-field-6"
                  rows={2}
                  required
                  placeholder="Explain the purpose of external duty and how missed lectures will be compensated/substituted."
                  value={applyForm.description}
                  onChange={(e) =>
                    setApplyForm({
                      ...applyForm,
                      description: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="on-duty-field-7"
                    className="text-xs font-medium text-foreground"
                  >
                    University Relieving / Order URL
                  </label>
                  <input
                    id="on-duty-field-7"
                    type="url"
                    placeholder="https://example.com/order.pdf"
                    value={applyForm.attachmentUrl}
                    onChange={(e) =>
                      setApplyForm({
                        ...applyForm,
                        attachmentUrl: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="on-duty-field-8"
                    className="text-xs font-medium text-foreground"
                  >
                    Attachment Name
                  </label>
                  <input
                    id="on-duty-field-8"
                    type="text"
                    placeholder="VTU_Valuation_Order.pdf"
                    value={applyForm.attachmentName}
                    onChange={(e) =>
                      setApplyForm({
                        ...applyForm,
                        attachmentName: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setShowApplyModal(false)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Submit Application
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Modal 2: Review & Decision Drawer */}
        {showReviewModal && selectedRequest && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowReviewModal(false)}
            className="p-6 sm:max-w-lg"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <DialogTitle className="text-base font-bold">
                  Scrutinize On-Duty Application
                </DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {selectedRequest.employee.firstName}{' '}
                  {selectedRequest.employee.lastName} (
                  {selectedRequest.employee.department.code})
                </p>
              </div>
              <button
                aria-label="Close"
                onClick={() => setShowReviewModal(false)}
                className="text-muted-foreground hover:text-muted-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleReview(event));
              }}
              className="mt-4 space-y-4"
            >
              <div className="rounded-lg border border-border bg-muted p-3 text-xs space-y-1.5 text-foreground">
                <div className="font-semibold text-foreground">
                  {selectedRequest.title}
                </div>
                <div>Venue: {selectedRequest.venue}</div>
                <div>
                  Duration:{' '}
                  {new Date(selectedRequest.startDate).toLocaleDateString(
                    'en-IN',
                    { day: 'numeric', month: 'short' },
                  )}{' '}
                  to{' '}
                  {new Date(selectedRequest.endDate).toLocaleDateString(
                    'en-IN',
                    {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    },
                  )}{' '}
                  ({selectedRequest.totalDays} working days)
                </div>
                <div className="text-muted-foreground">
                  {selectedRequest.description}
                </div>
                {selectedRequest.attachmentUrl && (
                  <div className="pt-1">
                    <a
                      href={selectedRequest.attachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-interactive hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>View Attached Order / Letter</span>
                    </a>
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-foreground">
                  Decision *
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {selectedRequest.reviewAs === 'RECOMMEND' ? (
                    <label
                      className={`flex cursor-pointer items-center justify-center rounded-lg border p-2 text-xs font-semibold ${
                        reviewForm.decision === 'RECOMMEND'
                          ? 'border-blue-600 bg-interactive-surface text-interactive'
                          : 'border-border text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      <input
                        type="radio"
                        name="decision"
                        value="RECOMMEND"
                        checked={reviewForm.decision === 'RECOMMEND'}
                        onChange={() =>
                          setReviewForm({
                            ...reviewForm,
                            decision: 'RECOMMEND',
                          })
                        }
                        className="sr-only"
                      />
                      <span>Recommend</span>
                    </label>
                  ) : (
                    <label
                      className={`flex cursor-pointer items-center justify-center rounded-lg border p-2 text-xs font-semibold ${
                        reviewForm.decision === 'APPROVE'
                          ? 'border-emerald-600 bg-positive-surface text-positive-ink'
                          : 'border-border text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      <input
                        type="radio"
                        name="decision"
                        value="APPROVE"
                        checked={reviewForm.decision === 'APPROVE'}
                        onChange={() =>
                          setReviewForm({ ...reviewForm, decision: 'APPROVE' })
                        }
                        className="sr-only"
                      />
                      <span>Approve & Credit</span>
                    </label>
                  )}

                  <label
                    className={`flex cursor-pointer items-center justify-center rounded-lg border p-2 text-xs font-semibold ${
                      reviewForm.decision === 'REJECT'
                        ? 'border-rose-600 bg-negative-surface text-negative-ink'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    <input
                      type="radio"
                      name="decision"
                      value="REJECT"
                      checked={reviewForm.decision === 'REJECT'}
                      onChange={() =>
                        setReviewForm({ ...reviewForm, decision: 'REJECT' })
                      }
                      className="sr-only"
                    />
                    <span>Reject</span>
                  </label>
                </div>
              </div>

              <div>
                <label
                  htmlFor="on-duty-field-11"
                  className="text-xs font-medium text-foreground"
                >
                  Reviewer Remarks / Condition Note
                </label>
                <textarea
                  id="on-duty-field-11"
                  rows={2}
                  placeholder="e.g. Syllabus status verified. Recommended for sanction."
                  value={reviewForm.note}
                  onChange={(e) =>
                    setReviewForm({ ...reviewForm, note: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setShowReviewModal(false)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Submit Decision
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Modal 3: Upload Certificate */}
        {showCertModal && selectedRequest && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowCertModal(false)}
            className="p-6 sm:max-w-md"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <DialogTitle className="text-base font-bold">
                Submit Attendance Proof Certificate
              </DialogTitle>
              <button
                aria-label="Close"
                onClick={() => setShowCertModal(false)}
                className="text-muted-foreground hover:text-muted-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleSaveCert(event));
              }}
              className="mt-4 space-y-3"
            >
              <p className="text-xs text-muted-foreground">
                Please provide the link to the official certificate of
                attendance issued by the university evaluation center or host
                institution.
              </p>
              <div>
                <label
                  htmlFor="on-duty-field-12"
                  className="text-xs font-medium text-foreground"
                >
                  Certificate Document URL *
                </label>
                <input
                  id="on-duty-field-12"
                  type="url"
                  required
                  placeholder="https://example.com/attendance-certificate.pdf"
                  value={certForm.attendanceCertificateUrl}
                  onChange={(e) =>
                    setCertForm({
                      ...certForm,
                      attendanceCertificateUrl: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setShowCertModal(false)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Save Certificate
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}
      </div>
    </PageTransition>
  );
}
