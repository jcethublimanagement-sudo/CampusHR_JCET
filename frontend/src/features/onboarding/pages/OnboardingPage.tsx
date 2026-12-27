import { campusDayFromNow } from '@/lib/campusDate';
import { generatePassword } from '@/lib/generatePassword';
import { usePendingAction } from '@/lib/usePendingAction';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { NumberOrSkeleton } from '@/components/shared/MetricCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { useEffect, useState } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  UserPlus,
  FileCheck2,
  ScrollText,
  CheckCircle2,
  Clock,
  Printer,
  Copy,
  Check,
  Pencil,
  Send,
  Eye,
  Search,
  CheckSquare,
  AlertCircle,
  X,
  FileBadge,
} from 'lucide-react';
import { useCan } from '@/features/auth/hooks/useCan';
import {
  listDepartments,
  listDesignations,
} from '@/features/departments/api/departments';
import {
  completeOnboarding,
  createCandidate,
  fetchCandidates,
  getCandidate,
  issueAppointmentLetter,
  updateCandidate,
  updateCandidateStatus,
  type AppointmentLetterData,
  type CandidateStatus,
  type OnboardingCandidate,
} from '../api/onboarding';
import { ApprovalDialog } from '../components/ApprovalDialog';

const STATUS_BADGES: Record<
  CandidateStatus,
  { label: string; bg: string; text: string; border: string }
> = {
  OFFER_PENDING: {
    label: 'Offer Pending',
    bg: 'bg-warning-surface',
    text: 'text-warning-ink',
    border: 'border-warning-ink/25',
  },
  OFFER_ISSUED: {
    label: 'Letter Issued',
    bg: 'bg-interactive-surface',
    text: 'text-interactive',
    border: 'border-interactive/25',
  },
  OFFER_ACCEPTED: {
    label: 'Offer Accepted',
    bg: 'bg-interactive-surface',
    text: 'text-interactive',
    border: 'border-interactive/25',
  },
  DOCUMENTS_SUBMITTED: {
    label: 'Docs Verified',
    bg: 'bg-interactive-surface',
    text: 'text-interactive',
    border: 'border-interactive/25',
  },
  ONBOARDED: {
    label: 'Onboarded',
    bg: 'bg-positive-surface',
    text: 'text-positive-ink',
    border: 'border-positive-ink/25',
  },
  REJECTED: {
    label: 'Offer Rejected',
    bg: 'bg-negative-surface',
    text: 'text-negative-ink',
    border: 'border-negative-ink/25',
  },
  WITHDRAWN: {
    label: 'Withdrawn',
    bg: 'bg-muted',
    text: 'text-foreground',
    border: 'border-border',
  },
};

// Shown instead of the offer stage until the HOD or Principal approves.
const APPROVAL_BADGES = {
  PENDING: { ...STATUS_BADGES.OFFER_PENDING, label: 'Waiting for approval' },
  REJECTED: { ...STATUS_BADGES.REJECTED, label: 'Not approved' },
};

const CLOSED_STATUSES: CandidateStatus[] = [
  'ONBOARDED',
  'REJECTED',
  'WITHDRAWN',
];

const SEARCH_DELAY_MS = 300;
const CANDIDATE_LIST_KEY = ['onboarding', 'candidates'];

/** 0 means not chosen yet; the form asks for both before it saves. */
const emptyForm = () => ({
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  departmentId: 0,
  designationId: 0,
  employmentType: 'PERMANENT',
  qualification: '',
  specialization: '',
  experienceYears: 0,
  expectedJoiningDate: new Date(Date.now() + 14 * 86400000)
    .toISOString()
    .slice(0, 10),
  probationMonths: 12,
  noticePeriodMonths: 3,
  notes: '',
});

/** Stages reached only through an issued letter. */
const LETTER_STAGES: CandidateStatus[] = [
  'OFFER_ISSUED',
  'OFFER_ACCEPTED',
  'DOCUMENTS_SUBMITTED',
];

export default function OnboardingPage() {
  const { pending: actionPending, run: runAction } = usePendingAction();
  const can = useCan();
  const canManage = can('recruitment.manage');
  const canApprove = can('recruitment.approve');

  const queryClient = useQueryClient();

  // Filters
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [selectedDept, setSelectedDept] = useState<string>('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(
      () => setDebouncedSearch(search.trim()),
      SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);

  const filters = {
    status: selectedStatus || undefined,
    departmentId: selectedDept ? Number(selectedDept) : undefined,
    search: debouncedSearch || undefined,
    pageSize: 50,
  };
  const candidateList = useQuery({
    queryKey: [...CANDIDATE_LIST_KEY, filters],
    queryFn: () => fetchCandidates(filters),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const candidates = candidateList.data?.data ?? [];
  const metrics = candidateList.data?.meta;
  // Rows kept from the last search are not shown under a new one.
  const loading =
    candidateList.isPending ||
    candidateList.isPlaceholderData ||
    search.trim() !== debouncedSearch;

  // Dropdown data
  const departmentList = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
  });
  const designationList = useQuery({
    queryKey: ['designations'],
    queryFn: listDesignations,
  });
  const departments = departmentList.data ?? [];
  const designations = designationList.data ?? [];

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showLetterModal, setShowLetterModal] = useState(false);
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [reviewing, setReviewing] = useState<OnboardingCandidate | null>(null);
  // The candidate the form edits; null while adding a new one.
  const [editing, setEditing] = useState<OnboardingCandidate | null>(null);

  const [selectedCandidate, setSelectedCandidate] =
    useState<OnboardingCandidate | null>(null);
  const [letterData, setLetterData] = useState<AppointmentLetterData | null>(
    null,
  );

  // Forms
  const [addForm, setAddForm] = useState(emptyForm);

  const [checklistForm, setChecklistForm] = useState({
    degreeCertificate: false,
    pgMarksheet: false,
    experienceCertificate: false,
    relievingOrder: false,
    aadhaarPan: false,
    addressProof: false,
    status: 'OFFER_ACCEPTED' as CandidateStatus,
  });

  const [completeForm, setCompleteForm] = useState({
    createLoginAccount: true,
    temporaryPassword: '',
    joiningDate: campusDayFromNow(),
  });

  const [copiedLetter, setCopiedLetter] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadCandidates = () =>
    queryClient.invalidateQueries({ queryKey: CANDIDATE_LIST_KEY });

  const retryLists = () => {
    if (departmentList.isError) void departmentList.refetch();
    if (designationList.isError) void designationList.refetch();
  };

  const openAddModal = () => {
    setEditing(null);
    setAddForm(emptyForm());
    setActionError(null);
    setShowAddModal(true);
  };

  const openEditModal = (candidate: OnboardingCandidate) => {
    setEditing(candidate);
    setAddForm({
      firstName: candidate.firstName,
      lastName: candidate.lastName,
      email: candidate.email,
      phone: candidate.phone,
      departmentId: candidate.departmentId,
      designationId: candidate.designationId,
      employmentType: candidate.employmentType,
      qualification: candidate.qualification,
      specialization: candidate.specialization ?? '',
      experienceYears: candidate.experienceYears,
      expectedJoiningDate: candidate.expectedJoiningDate.slice(0, 10),
      probationMonths: candidate.probationMonths,
      noticePeriodMonths: candidate.noticePeriodMonths,
      notes: candidate.notes ?? '',
    });
    setActionError(null);
    setShowAddModal(true);
  };

  const handleSaveCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      const saved = editing
        ? await updateCandidate(editing.id, addForm)
        : await createCandidate(addForm);
      setShowAddModal(false);
      setActionSuccess(
        saved.data.approvalStatus === 'PENDING'
          ? 'Saved. The HOD or Principal can now approve this hire.'
          : 'Candidate details saved.',
      );
      void loadCandidates();
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to save candidate.');
    }
  };

  const handleViewLetter = async (candidate: OnboardingCandidate) => {
    try {
      const res = await getCandidate(candidate.id);
      if (!res.data.letter) {
        setActionError(
          'This hire needs a new approval before the letter opens.',
        );
        void loadCandidates();
        return;
      }
      setSelectedCandidate(res.data);
      setLetterData(res.data.letter);
      setShowLetterModal(true);
    } catch (err: unknown) {
      setActionError(
        (err as Error).message || 'Failed to load appointment letter.',
      );
    }
  };

  const handleIssueLetter = async (id: string) => {
    setActionError(null);
    try {
      const res = await issueAppointmentLetter(id);
      setSelectedCandidate(res.data);
      setLetterData(res.data.letter);
      setShowLetterModal(true);
      setActionSuccess('Official Appointment Letter generated and issued!');
      void loadCandidates();
    } catch (err: unknown) {
      setActionError(
        (err as Error).message || 'Failed to issue appointment letter.',
      );
    }
  };

  const openChecklistModal = (candidate: OnboardingCandidate) => {
    setSelectedCandidate(candidate);
    setChecklistForm({
      degreeCertificate:
        candidate.documentsChecklist?.degreeCertificate || false,
      pgMarksheet: candidate.documentsChecklist?.pgMarksheet || false,
      experienceCertificate:
        candidate.documentsChecklist?.experienceCertificate || false,
      relievingOrder: candidate.documentsChecklist?.relievingOrder || false,
      aadhaarPan: candidate.documentsChecklist?.aadhaarPan || false,
      addressProof: candidate.documentsChecklist?.addressProof || false,
      status: candidate.status,
    });
    setShowChecklistModal(true);
  };

  // The server refuses these stages too; saying so first keeps the ticks and
  // the stage together.
  const stageBlocked =
    selectedCandidate?.approvalStatus !== 'APPROVED'
      ? 'The HOD or Principal must approve this hire before it can move on.'
      : !LETTER_STAGES.includes(selectedCandidate.status)
        ? 'Issue the appointment letter before moving this hire on.'
        : null;

  const handleSaveChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    try {
      await updateCandidate(selectedCandidate.id, {
        documentsChecklist: {
          degreeCertificate: checklistForm.degreeCertificate,
          pgMarksheet: checklistForm.pgMarksheet,
          experienceCertificate: checklistForm.experienceCertificate,
          relievingOrder: checklistForm.relievingOrder,
          aadhaarPan: checklistForm.aadhaarPan,
          addressProof: checklistForm.addressProof,
        },
      });

      if (checklistForm.status !== selectedCandidate.status) {
        await updateCandidateStatus(selectedCandidate.id, {
          status: checklistForm.status,
        });
      }

      setShowChecklistModal(false);
      setActionSuccess('Document checklist and candidate status updated.');
      void loadCandidates();
    } catch (err: unknown) {
      setActionError((err as Error).message || 'Failed to update checklist.');
    }
  };

  const openCompleteModal = (candidate: OnboardingCandidate) => {
    setSelectedCandidate(candidate);
    setCompleteForm({
      createLoginAccount: true,
      temporaryPassword: generatePassword(),
      joiningDate: candidate.expectedJoiningDate.slice(0, 10),
    });
    setShowCompleteModal(true);
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    try {
      const res = await completeOnboarding(selectedCandidate.id, {
        ...completeForm,
        temporaryPassword: completeForm.createLoginAccount
          ? completeForm.temporaryPassword
          : undefined,
      });
      setShowCompleteModal(false);
      setActionSuccess(
        `Onboarding complete. Employee code: ${res.data.employee.employeeCode}.${
          completeForm.createLoginAccount
            ? ` Temporary password: ${completeForm.temporaryPassword} (copy it now, it is not shown again).`
            : ''
        }`,
      );
      void loadCandidates();
    } catch (err: unknown) {
      setActionError(
        (err as Error).message || 'Failed to complete onboarding.',
      );
    }
  };

  const copyLetterText = async () => {
    if (!letterData) return;
    const { institution } = letterData;
    const text = `
${institution.name.toUpperCase()}
${institution.address}
${institution.affiliation}

REF: ${letterData.refNo}
DATE: ${letterData.issueDate}

To:
${letterData.candidateName}
Email: ${letterData.email}
Phone: ${letterData.phone}

SUBJECT: OFFER OF APPOINTMENT AS ${letterData.designation.toUpperCase()} IN THE DEPARTMENT OF ${letterData.department.toUpperCase()}

Dear ${letterData.candidateName},

The Management of ${institution.name} is pleased to offer you the post of ${letterData.designation} in the Department of ${letterData.department} on the following terms and conditions:

1. Nature of Appointment: ${letterData.employmentType}
2. Designation: ${letterData.designation}
3. Department: ${letterData.department}
4. Reporting Officer: Head of Department (${letterData.department})
5. Probation Period: ${letterData.probationMonths} months
6. Notice Period: ${letterData.noticePeriodMonths} months

TERMS & CONDITIONS:
${letterData.termsAndConditions.join('\n')}

Expected Date of Reporting: ${letterData.expectedJoiningDate}

Please return the signed duplicate copy of this letter as confirmation of your acceptance.

For ${institution.name},

[Authorized Signatory]
${institution.authorizedSignatory}
    `.trim();

    try {
      await navigator.clipboard.writeText(text);
      setCopiedLetter(true);
      setTimeout(() => setCopiedLetter(false), 2000);
    } catch {
      setActionError(
        'Could not copy the letter. Try again or use Print Letter.',
      );
    }
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <PageHeader
          title="Employee Onboarding & Appointment Letters"
          description="Recruit pipeline, official appointment letters, document verification, and faculty code allocation."
          action={
            canManage ? (
              <Button onClick={openAddModal}>
                <UserPlus className="size-4" />
                Add Selected Candidate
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

        {actionError && (
          <div className="flex items-center justify-between rounded-lg border border-negative-ink/25 bg-negative-surface px-4 py-3 text-sm text-negative-ink">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-negative-ink" />
              <span>{actionError}</span>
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
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-border/80 bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium uppercase tracking-wider">
                Total Pipeline
              </span>
              <ScrollText className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="mt-2 text-2xl font-bold text-foreground">
              <NumberOrSkeleton loading={candidateList.isPending}>
                {metrics?.total ?? '—'}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-muted-foreground">
              Selected recruits
            </span>
          </div>

          <div className="rounded-xl border border-warning-ink/25 bg-warning-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-warning-ink">
              <span className="text-xs font-medium uppercase tracking-wider">
                Offer Pending
              </span>
              <Clock className="h-4 w-4 text-warning-ink" />
            </div>
            <div className="mt-2 text-2xl font-bold text-warning-ink">
              <NumberOrSkeleton loading={candidateList.isPending}>
                {metrics?.pending ?? '—'}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-warning-ink">
              Letters to generate
            </span>
          </div>

          <div className="rounded-xl border border-interactive/25 bg-interactive-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-interactive">
              <span className="text-xs font-medium uppercase tracking-wider">
                Letter Issued
              </span>
              <FileBadge className="h-4 w-4 text-interactive" />
            </div>
            <div className="mt-2 text-2xl font-bold text-interactive">
              <NumberOrSkeleton loading={candidateList.isPending}>
                {metrics?.issued ?? '—'}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-interactive">Awaiting candidate</span>
          </div>

          <div className="rounded-xl border border-interactive/25 bg-interactive-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-interactive">
              <span className="text-xs font-medium uppercase tracking-wider">
                Accepted / Verifying
              </span>
              <FileCheck2 className="h-4 w-4 text-interactive" />
            </div>
            <div className="mt-2 text-2xl font-bold text-interactive">
              <NumberOrSkeleton loading={candidateList.isPending}>
                {metrics?.accepted ?? '—'}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-interactive">Doc verification</span>
          </div>

          <div className="rounded-xl border border-positive-ink/25 bg-positive-surface/40 p-4 shadow-sm">
            <div className="flex items-center justify-between text-positive-ink">
              <span className="text-xs font-medium uppercase tracking-wider">
                Onboarded
              </span>
              <CheckCircle2 className="h-4 w-4 text-positive-ink" />
            </div>
            <div className="mt-2 text-2xl font-bold text-positive-ink">
              <NumberOrSkeleton loading={candidateList.isPending}>
                {metrics?.onboarded ?? '—'}
              </NumberOrSkeleton>
            </div>
            <span className="text-xs text-positive-ink">Active employees</span>
          </div>
        </div>

        {/* Filter and Search Bar */}
        <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-3 shadow-sm sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              aria-label="Search candidates"
              placeholder="Search by candidate name, email, or ref no..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-border bg-muted/50 py-2 pl-9 pr-3 text-sm text-foreground placeholder-slate-400 focus:border-teal-500 focus:bg-card focus:outline-none focus:ring-1 focus:ring-teal-500"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <label htmlFor="candidate-department-filter" className="sr-only">
              Department
            </label>
            <select
              id="candidate-department-filter"
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground focus:border-teal-500 focus:outline-none"
            >
              <option value="">All Departments</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name} ({dept.code})
                </option>
              ))}
            </select>

            <label htmlFor="candidate-status-filter" className="sr-only">
              Pipeline stage
            </label>
            <select
              id="candidate-status-filter"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground focus:border-teal-500 focus:outline-none"
            >
              <option value="">All Pipeline Stages</option>
              <option value="OFFER_PENDING">Offer Pending</option>
              <option value="OFFER_ISSUED">Letter Issued</option>
              <option value="OFFER_ACCEPTED">Offer Accepted</option>
              <option value="DOCUMENTS_SUBMITTED">Documents Submitted</option>
              <option value="ONBOARDED">Onboarded</option>
              <option value="REJECTED">Rejected</option>
              <option value="WITHDRAWN">Withdrawn</option>
            </select>
          </div>
        </div>

        {/* Candidate Table */}
        <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
          {loading ? (
            <div className="p-4">
              <LoadingRows label="Loading candidates…" className="h-14" />
            </div>
          ) : candidateList.isError ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 p-12 text-sm font-medium text-foreground"
            >
              Couldn’t load the candidates.
              <Button
                variant="outline"
                onClick={() => void candidateList.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : candidates.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <UserPlus className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium text-foreground">
                No onboarding candidates found
              </p>
              <p className="text-xs text-muted-foreground">
                Add candidates who have cleared selection interviews.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-muted-foreground">
                <thead className="border-b border-border bg-muted/75 text-xs font-semibold text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Candidate</th>
                    <th className="px-4 py-3">Department & Role</th>
                    <th className="px-4 py-3">Service Terms</th>
                    <th className="px-4 py-3">Expected Joining</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Doc Checklist</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {candidates.map((c) => {
                    const isOpen = !CLOSED_STATUSES.includes(c.status);
                    const isApproved = c.approvalStatus === 'APPROVED';
                    const badge =
                      isOpen && c.approvalStatus !== 'APPROVED'
                        ? APPROVAL_BADGES[c.approvalStatus]
                        : STATUS_BADGES[c.status];
                    const checklist = c.documentsChecklist;
                    const verifiedCount = checklist
                      ? Object.values(checklist).filter(Boolean).length
                      : 0;

                    return (
                      <tr
                        key={c.id}
                        className="transition-colors hover:bg-muted/60"
                      >
                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-foreground">
                            {c.firstName} {c.lastName}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {c.email}
                          </div>
                          <div className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-positive-ink">
                            <span>{c.appointmentRefNo}</span>
                          </div>
                          {canApprove &&
                            isOpen &&
                            c.approvalStatus === 'PENDING' && (
                              <Button
                                className="mt-2 min-h-11"
                                onClick={() => setReviewing(c)}
                              >
                                Review
                              </Button>
                            )}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-medium text-foreground">
                            {c.designation.name}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {c.department.name}
                          </div>
                          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            {c.employmentType}
                          </span>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-foreground">
                            {c.probationMonths} mo probation
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {c.noticePeriodMonths} mo notice
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="text-xs font-medium text-foreground">
                            {new Date(c.expectedJoiningDate).toLocaleDateString(
                              'en-IN',
                              {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              },
                            )}
                          </div>
                          {c.joinedAt && (
                            <div className="text-[10px] text-positive-ink">
                              Joined:{' '}
                              {new Date(c.joinedAt).toLocaleDateString(
                                'en-IN',
                                {
                                  day: 'numeric',
                                  month: 'short',
                                },
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.bg} ${badge.text} ${badge.border}`}
                          >
                            {badge.label}
                          </span>
                          {isOpen && c.approvalNote && (
                            <p className="mt-1 max-w-48 text-xs text-muted-foreground">
                              {c.approvalNote}
                            </p>
                          )}
                          {c.employee && (
                            <div className="mt-1 font-mono text-[11px] font-bold text-positive-ink">
                              {c.employee.employeeCode}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          {canManage ? (
                            <button
                              onClick={() => openChecklistModal(c)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1 text-xs text-foreground hover:bg-muted"
                            >
                              <CheckSquare className="h-3.5 w-3.5 text-positive-ink" />
                              <span>{verifiedCount} / 6 Verified</span>
                            </button>
                          ) : (
                            <span className="text-xs text-foreground">
                              {verifiedCount} / 6 Verified
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {canManage && isOpen && (
                              <Button
                                variant="ghost"
                                className="size-11"
                                aria-label={`Edit ${c.firstName} ${c.lastName}`}
                                onClick={() => openEditModal(c)}
                              >
                                <Pencil className="size-4" />
                              </Button>
                            )}

                            {/* View Letter */}
                            {isApproved && (
                              <button
                                onClick={() => handleViewLetter(c)}
                                title="View / Print Appointment Letter"
                                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                            )}

                            {/* Issue letter */}
                            {canManage &&
                              isApproved &&
                              c.status === 'OFFER_PENDING' && (
                                <button
                                  onClick={() => handleIssueLetter(c.id)}
                                  className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-700"
                                >
                                  <Send className="h-3 w-3" />
                                  <span>Issue Letter</span>
                                </button>
                              )}

                            {/* Complete Onboarding */}
                            {canManage && isApproved && isOpen && (
                              <button
                                onClick={() => openCompleteModal(c)}
                                className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Onboard</span>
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

        {reviewing && (
          <ApprovalDialog
            candidate={reviewing}
            onDismiss={() => {
              setReviewing(null);
              // Refresh in case the hire changed while the dialog was open.
              void loadCandidates();
            }}
            onDecided={(message) => {
              setReviewing(null);
              setActionSuccess(message);
              void loadCandidates();
            }}
          />
        )}

        {/* Modal 1: Add or Edit Candidate */}
        {showAddModal && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowAddModal(false)}
            className="p-6 sm:max-w-2xl"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <DialogTitle className="text-lg font-bold">
                  {editing ? 'Edit Candidate' : 'Add Selected Candidate'}
                </DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {editing
                    ? 'Changing the name, department, designation or employment type needs a new approval and withdraws any letter already issued.'
                    : 'The HOD or Principal must approve before you can issue the appointment letter.'}
                </p>
              </div>
              <button
                aria-label="Close"
                onClick={() => setShowAddModal(false)}
                className="text-muted-foreground hover:text-muted-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleSaveCandidate(event));
              }}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="onboarding-field-1"
                    className="text-xs font-medium text-foreground"
                  >
                    First Name *
                  </label>
                  <input
                    id="onboarding-field-1"
                    type="text"
                    required
                    value={addForm.firstName}
                    onChange={(e) =>
                      setAddForm({ ...addForm, firstName: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="onboarding-field-2"
                    className="text-xs font-medium text-foreground"
                  >
                    Last Name *
                  </label>
                  <input
                    id="onboarding-field-2"
                    type="text"
                    required
                    value={addForm.lastName}
                    onChange={(e) =>
                      setAddForm({ ...addForm, lastName: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="onboarding-field-3"
                    className="text-xs font-medium text-foreground"
                  >
                    Email Address *
                  </label>
                  <input
                    id="onboarding-field-3"
                    type="email"
                    required
                    value={addForm.email}
                    onChange={(e) =>
                      setAddForm({ ...addForm, email: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="onboarding-field-4"
                    className="text-xs font-medium text-foreground"
                  >
                    Contact Phone *
                  </label>
                  <input
                    id="onboarding-field-4"
                    type="tel"
                    required
                    value={addForm.phone}
                    onChange={(e) =>
                      setAddForm({ ...addForm, phone: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="onboarding-field-5"
                    className="text-xs font-medium text-foreground"
                  >
                    Department *
                  </label>
                  <select
                    id="onboarding-field-5"
                    required
                    value={addForm.departmentId || ''}
                    onChange={(e) =>
                      setAddForm({
                        ...addForm,
                        departmentId: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  >
                    <option value="">Choose...</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="onboarding-field-6"
                    className="text-xs font-medium text-foreground"
                  >
                    Designation *
                  </label>
                  <select
                    id="onboarding-field-6"
                    required
                    value={addForm.designationId || ''}
                    onChange={(e) =>
                      setAddForm({
                        ...addForm,
                        designationId: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  >
                    <option value="">Choose...</option>
                    {designations.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.category})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {(departmentList.isError || designationList.isError) && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-negative-ink/25 bg-negative-surface px-4 py-3 text-sm text-negative-ink"
                >
                  <span>Couldn’t load the departments or designations.</span>
                  <Button type="button" variant="outline" onClick={retryLists}>
                    Try again
                  </Button>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="onboarding-field-7"
                    className="text-xs font-medium text-foreground"
                  >
                    Employment Type
                  </label>
                  <select
                    id="onboarding-field-7"
                    value={addForm.employmentType}
                    onChange={(e) =>
                      setAddForm({ ...addForm, employmentType: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  >
                    <option value="PERMANENT">Permanent</option>
                    <option value="PROBATIONARY">Probationary</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="VISITING">Visiting</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="onboarding-field-8"
                    className="text-xs font-medium text-foreground"
                  >
                    Highest Qualification *
                  </label>
                  <input
                    id="onboarding-field-8"
                    type="text"
                    required
                    placeholder="M.Tech, Ph.D"
                    value={addForm.qualification}
                    onChange={(e) =>
                      setAddForm({ ...addForm, qualification: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="onboarding-field-9"
                    className="text-xs font-medium text-foreground"
                  >
                    Expected Joining Date *
                  </label>
                  <input
                    id="onboarding-field-9"
                    type="date"
                    required
                    value={addForm.expectedJoiningDate}
                    onChange={(e) =>
                      setAddForm({
                        ...addForm,
                        expectedJoiningDate: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border p-2 text-sm"
                  />
                </div>
              </div>

              {/* Service Terms Box */}
              <div className="rounded-xl border border-border bg-muted/50 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Employment Service Terms
                </h3>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="onboarding-field-10"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Probation Period (Months)
                    </label>
                    <input
                      id="onboarding-field-10"
                      type="number"
                      required
                      min={1}
                      max={120}
                      value={addForm.probationMonths}
                      onChange={(e) =>
                        setAddForm({
                          ...addForm,
                          probationMonths: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full rounded-md border border-border p-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onboarding-field-11"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Notice Period (Months)
                    </label>
                    <input
                      id="onboarding-field-11"
                      type="number"
                      required
                      min={0}
                      value={addForm.noticePeriodMonths}
                      onChange={(e) =>
                        setAddForm({
                          ...addForm,
                          noticePeriodMonths: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full rounded-md border border-border p-1.5 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
                >
                  Save Candidate
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Modal 2: Official Appointment Letter View / Print */}
        {showLetterModal && letterData && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowLetterModal(false)}
            className="report-print p-4 sm:max-w-3xl sm:p-8"
          >
            <DialogTitle className="sr-only">Appointment letter</DialogTitle>
            {/* Action Bar */}
            <div
              data-report-controls
              className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4"
            >
              <div className="flex items-center gap-2">
                <FileBadge className="h-5 w-5 text-positive-ink" />
                <span className="font-mono text-xs font-bold text-foreground">
                  REF: {letterData.refNo}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={copyLetterText}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  {copiedLetter ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-positive-ink" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Text</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print Letter</span>
                </button>
                <button
                  aria-label="Close"
                  onClick={() => setShowLetterModal(false)}
                  className="text-muted-foreground hover:text-muted-foreground"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Official Letterhead */}
            <div className="mt-6 border border-border bg-card p-8 shadow-sm">
              <div className="border-b-2 border-slate-900 pb-4 text-center">
                <h1 className="text-xl font-extrabold uppercase tracking-wide text-foreground">
                  {letterData.institution.name}
                </h1>
                <p className="text-xs text-muted-foreground">
                  {letterData.institution.address}
                </p>
                <p className="text-[11px] font-medium text-muted-foreground">
                  {letterData.institution.affiliation}
                </p>
              </div>

              {/* Reference & Date */}
              <div className="mt-6 flex justify-between text-xs font-semibold text-foreground">
                <span>Ref: {letterData.refNo}</span>
                <span>Date: {letterData.issueDate}</span>
              </div>

              {/* Addressee */}
              <div className="mt-4 text-xs text-foreground">
                <div className="font-bold">To,</div>
                <div className="text-sm font-bold text-foreground">
                  {letterData.candidateName}
                </div>
                <div>Email: {letterData.email}</div>
                <div>Phone: {letterData.phone}</div>
              </div>

              {/* Subject */}
              <div className="mt-6 rounded bg-muted p-2.5 text-xs font-bold text-foreground">
                SUBJECT: APPOINTMENT ORDER FOR THE POST OF{' '}
                {letterData.designation.toUpperCase()} IN THE DEPARTMENT OF{' '}
                {letterData.department.toUpperCase()}
              </div>

              {/* Salutation & Body */}
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-foreground">
                <p>Dear {letterData.candidateName},</p>
                <p>
                  With reference to your interview and recommendation of the
                  Staff Selection Committee, the Management is pleased to offer
                  you the post of{' '}
                  <span className="font-bold">{letterData.designation}</span> in
                  the Department of{' '}
                  <span className="font-bold">{letterData.department}</span> at{' '}
                  {letterData.institution.name}.
                </p>

                {/* Employment Appointment Summary */}
                <div className="my-4 overflow-hidden rounded-lg border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted font-semibold text-foreground">
                      <tr>
                        <th className="p-2">Employment Detail</th>
                        <th className="p-2">Official Record</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Designation
                        </td>
                        <td className="p-2 font-semibold text-foreground">
                          {letterData.designation}
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Department
                        </td>
                        <td className="p-2 font-semibold text-foreground">
                          {letterData.department}
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Nature of Appointment
                        </td>
                        <td className="p-2 text-foreground">
                          {letterData.employmentType}
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Reporting Officer
                        </td>
                        <td className="p-2 text-foreground">
                          Head of Department ({letterData.department})
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Expected Reporting Date
                        </td>
                        <td className="p-2 font-semibold text-positive-ink">
                          {letterData.expectedJoiningDate}
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Probation Period
                        </td>
                        <td className="p-2 text-foreground">
                          {letterData.probationMonths} Months
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 font-medium text-muted-foreground">
                          Notice Period
                        </td>
                        <td className="p-2 text-foreground">
                          {letterData.noticePeriodMonths} Months
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Terms */}
                <div>
                  <h4 className="font-bold uppercase text-foreground">
                    Terms and Conditions:
                  </h4>
                  <ul className="mt-1 space-y-1 pl-4">
                    {letterData.termsAndConditions.map((term, i) => (
                      <li key={i} className="list-disc">
                        {term}
                      </li>
                    ))}
                  </ul>
                </div>

                <p className="mt-4">
                  You are requested to report for duty on or before{' '}
                  <span className="font-bold text-foreground">
                    {letterData.expectedJoiningDate}
                  </span>{' '}
                  with all original certificates, relieving order from your
                  previous employer, and 4 passport size photographs.
                </p>

                {/* Signatory */}
                <div className="mt-10 flex justify-between border-t border-border pt-6">
                  <div>
                    <div className="text-[11px] text-muted-foreground">
                      Candidate Acceptance:
                    </div>
                    <div className="mt-8 text-xs font-semibold">
                      Signature of Candidate
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="inline-block rounded border border-positive-ink/25 bg-positive-surface px-2 py-0.5 text-[10px] font-bold uppercase text-positive-ink">
                      Digitally Verified by JCET Executive
                    </div>
                    <div className="mt-6 text-xs font-bold text-foreground">
                      {letterData.institution.authorizedSignatory}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Jain College of Engineering & Technology
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </WorkflowDialog>
        )}

        {/* Modal 3: Document Verification Checklist */}
        {showChecklistModal && selectedCandidate && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowChecklistModal(false)}
            className="p-6 sm:max-w-lg"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <DialogTitle className="text-base font-bold">
                  Document Verification Checklist
                </DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {selectedCandidate.firstName} {selectedCandidate.lastName} (
                  {selectedCandidate.appointmentRefNo})
                </p>
              </div>
              <button
                aria-label="Close"
                onClick={() => setShowChecklistModal(false)}
                className="text-muted-foreground hover:text-muted-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleSaveChecklist(event));
              }}
              className="mt-4 space-y-4"
            >
              <div className="space-y-2.5">
                {[
                  {
                    key: 'degreeCertificate',
                    label: 'UG / B.E. Degree Certificate & Marksheets',
                  },
                  {
                    key: 'pgMarksheet',
                    label: 'Post-Graduate / M.Tech / Ph.D Degree Certificate',
                  },
                  {
                    key: 'experienceCertificate',
                    label: 'Previous Teaching / Industry Experience Letters',
                  },
                  {
                    key: 'relievingOrder',
                    label:
                      'Official Relieving Order & No-Objection Certificate',
                  },
                  {
                    key: 'aadhaarPan',
                    label: 'Aadhaar Card & PAN Card Copies',
                  },
                  {
                    key: 'addressProof',
                    label: 'Permanent Address Proof / Domicile Certificate',
                  },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/80 p-2.5 hover:bg-muted"
                  >
                    <input
                      type="checkbox"
                      checked={
                        checklistForm[
                          item.key as keyof typeof checklistForm
                        ] as boolean
                      }
                      onChange={(e) =>
                        setChecklistForm({
                          ...checklistForm,
                          [item.key]: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded text-positive-ink focus:ring-teal-500"
                    />
                    <span className="text-xs font-medium text-foreground">
                      {item.label}
                    </span>
                  </label>
                ))}
              </div>

              <div>
                <label
                  htmlFor="onboarding-field-12"
                  className="text-xs font-medium text-foreground"
                >
                  Update Candidate Stage
                </label>
                <select
                  id="onboarding-field-12"
                  value={checklistForm.status}
                  onChange={(e) =>
                    setChecklistForm({
                      ...checklistForm,
                      status: e.target.value as CandidateStatus,
                    })
                  }
                  aria-describedby={
                    stageBlocked ? 'onboarding-stage-help' : undefined
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                >
                  <option value="OFFER_ISSUED" disabled={Boolean(stageBlocked)}>
                    Letter Issued
                  </option>
                  <option
                    value="OFFER_ACCEPTED"
                    disabled={Boolean(stageBlocked)}
                  >
                    Offer Accepted
                  </option>
                  <option
                    value="DOCUMENTS_SUBMITTED"
                    disabled={Boolean(stageBlocked)}
                  >
                    Documents Submitted & Verified
                  </option>
                  <option value="OFFER_PENDING">Offer Pending</option>
                  <option value="REJECTED">Offer Rejected</option>
                  <option value="WITHDRAWN">Candidate Withdrawn</option>
                </select>
                {stageBlocked && (
                  <p
                    id="onboarding-stage-help"
                    className="mt-1 text-xs text-muted-foreground"
                  >
                    {stageBlocked}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setShowChecklistModal(false)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Save Verification
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}

        {/* Modal 4: Complete Onboarding & Allocate Employee Code */}
        {showCompleteModal && selectedCandidate && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setShowCompleteModal(false)}
            className="p-6 sm:max-w-md"
          >
            <div className="flex items-center gap-3 border-b border-border pb-3">
              <div className="rounded-lg bg-positive-surface p-2 text-positive-ink">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold">
                  Complete Faculty Onboarding
                </DialogTitle>
                <p className="text-xs text-muted-foreground">
                  Confirm joining and generate JCET employee credentials.
                </p>
              </div>
            </div>

            <form
              aria-busy={actionPending}
              onSubmit={(event) => {
                event.preventDefault();
                void runAction(() => handleCompleteOnboarding(event));
              }}
              className="mt-4 space-y-4"
            >
              <div className="rounded-lg border border-border bg-muted p-3 text-xs text-foreground">
                <div className="font-semibold text-foreground">
                  {selectedCandidate.firstName} {selectedCandidate.lastName}
                </div>
                <div>Department: {selectedCandidate.department.name}</div>
                <div>Designation: {selectedCandidate.designation.name}</div>
                <div className="mt-1 font-mono text-positive-ink">
                  Next sequential code: JCET-{selectedCandidate.department.code}
                  - ***
                </div>
              </div>

              <div>
                <label
                  htmlFor="onboarding-field-13"
                  className="text-xs font-medium text-foreground"
                >
                  Actual Date of Joining
                </label>
                <input
                  id="onboarding-field-13"
                  type="date"
                  required
                  value={completeForm.joiningDate}
                  onChange={(e) =>
                    setCompleteForm({
                      ...completeForm,
                      joiningDate: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-border p-2 text-xs"
                />
              </div>

              <div className="rounded-lg border border-border p-3">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={completeForm.createLoginAccount}
                    onChange={(e) =>
                      setCompleteForm({
                        ...completeForm,
                        createLoginAccount: e.target.checked,
                      })
                    }
                    className="h-4 w-4 rounded text-positive-ink focus:ring-teal-500"
                  />
                  <span className="text-xs font-semibold text-foreground">
                    Create Portal Login Account
                  </span>
                </label>

                {completeForm.createLoginAccount && (
                  <div className="mt-2.5">
                    <label
                      htmlFor="onboarding-field-14"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Temporary Password (for first login)
                    </label>
                    <input
                      id="onboarding-field-14"
                      type="text"
                      value={completeForm.temporaryPassword}
                      onChange={(e) =>
                        setCompleteForm({
                          ...completeForm,
                          temporaryPassword: e.target.value,
                        })
                      }
                      className="mt-1 w-full rounded border border-border p-1.5 font-mono text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setShowCompleteModal(false)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionPending}
                  className="rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Confirm & Allocate Code
                </button>
              </div>
            </form>
          </WorkflowDialog>
        )}
      </div>
    </PageTransition>
  );
}
