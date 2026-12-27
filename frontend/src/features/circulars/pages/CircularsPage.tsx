import { usePendingAction } from '@/lib/usePendingAction';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { WorkflowDialog } from '@/components/shared/WorkflowDialog';
import { Badge } from '@/components/ui/badge';
import { DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  Search,
  Plus,
  Download,
  Calendar,
  Eye,
  Check,
  Pencil,
  Undo2,
  X,
} from 'lucide-react';
import { useCan } from '@/features/auth/hooks/useCan';
import { Button } from '@/components/ui/button';
import {
  acknowledgeCircular,
  exportComplianceCsv,
  fetchCircularById,
  fetchCircularCompliance,
  fetchCirculars,
  updateCircular,
  type Circular,
  type CircularCompliance,
} from '../api/circulars';
import { CircularForm } from '../components/CircularForm';

/** Why staff can no longer see a circular, or null while they can. */
function hiddenLabel(circular: Circular): 'Withdrawn' | 'Expired' | null {
  if (!circular.isPublished) return 'Withdrawn';
  if (!circular.expiresAt) return null;
  // It shows through its last day in India.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format();
  return circular.expiresAt.slice(0, 10) < today ? 'Expired' : null;
}

const CATEGORIES = [
  { key: '', label: 'All Notices' },
  { key: 'ACADEMIC', label: 'Academic' },
  { key: 'ADMINISTRATIVE', label: 'Administrative' },
  { key: 'VTU_NOTIFICATION', label: 'VTU Circulars' },
  { key: 'EXAMINATION', label: 'Exams' },
  { key: 'HOLIDAY', label: 'Holidays' },
  { key: 'EVENT', label: 'Events' },
  { key: 'URGENT', label: 'Urgent' },
];
const PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 300;
const CIRCULAR_LIST_KEY = ['circulars', 'list'];

export default function CircularsPage() {
  const { pending: actionPending, run: runAction } = usePendingAction();
  const can = useCan();
  const canManage = can('circular.manage');

  const [selectedCategory, setSelectedCategory] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  const filters = {
    category: selectedCategory || undefined,
    search: debouncedSearch || undefined,
    page,
    pageSize: PAGE_SIZE,
  };
  const circularList = useQuery({
    queryKey: [...CIRCULAR_LIST_KEY, filters],
    queryFn: () => fetchCirculars(filters),
    enabled: searchQuery.trim() === debouncedSearch,
    retry: false,
  });
  const circulars = circularList.data?.data ?? [];
  const totalCount = circularList.data?.total ?? 0;
  const searching = searchQuery.trim() !== debouncedSearch;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const firstNotice = (page - 1) * PAGE_SIZE + 1;

  // Reader Modal State
  const [selectedCircular, setSelectedCircular] = useState<Circular | null>(
    null,
  );
  const [complianceData, setComplianceData] =
    useState<CircularCompliance | null>(null);
  const [loadingCompliance, setLoadingCompliance] = useState(false);

  // The form is open for a new circular, or to correct this one.
  const [formFor, setFormFor] = useState<Circular | 'new' | null>(null);
  const [confirmingWithdraw, setConfirmingWithdraw] = useState(false);

  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const markRead = (id: string) => {
    queryClient.setQueriesData<Awaited<ReturnType<typeof fetchCirculars>>>(
      { queryKey: CIRCULAR_LIST_KEY },
      (list) =>
        list && {
          ...list,
          data: list.data.map((entry) =>
            entry.id === id ? { ...entry, hasRead: true } : entry,
          ),
        },
    );
  };

  const handleOpenCircular = async (circ: Circular) => {
    setSelectedCircular(circ);
    setComplianceData(null);
    setConfirmingWithdraw(false);
    setActionError(null);
    try {
      // Fetch fresh circular data which automatically records read receipt
      const fresh = await fetchCircularById(circ.id);
      setSelectedCircular((current) =>
        current?.id === circ.id ? fresh : current,
      );
      // Update hasRead in list
      markRead(circ.id);
    } catch {
      // Fallback to already opened
    }
  };

  const handleAcknowledge = async (id: string) => {
    try {
      await acknowledgeCircular(id);
      setSelectedCircular((current) =>
        current?.id === id ? { ...current, hasRead: true } : current,
      );
      markRead(id);
      setActionSuccess(
        'Notice acknowledged and recorded in the audit register.',
      );
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to acknowledge notice.',
      );
    }
  };

  const handleLoadCompliance = async (id: string) => {
    setLoadingCompliance(true);
    try {
      const data = await fetchCircularCompliance(id);
      setComplianceData(data);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Failed to load compliance details.',
      );
    } finally {
      setLoadingCompliance(false);
    }
  };

  const handleExportComplianceCsv = async (id: string) => {
    try {
      const blob = await exportComplianceCsv(id);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `JCET-Circular-${id}-Read-Roster.csv`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to export CSV.',
      );
    }
  };

  const handleSaved = (saved: Circular) => {
    const isNew = formFor === 'new';
    setFormFor(null);
    setSelectedCircular(null);
    setActionError(null);
    setActionSuccess(
      `${saved.circularNumber} ${isNew ? 'was published' : 'was corrected'}.${hiddenLabel(saved) ? '' : ' The staff it is for have been told.'}`,
    );
    void queryClient.invalidateQueries({ queryKey: CIRCULAR_LIST_KEY });
  };

  const handleWithdraw = async (circular: Circular) => {
    setActionError(null);
    try {
      await updateCircular(circular.id, { isPublished: false });
      setSelectedCircular(null);
      setActionSuccess(
        `${circular.circularNumber} was withdrawn. Staff can no longer see it.`,
      );
      await queryClient.invalidateQueries({ queryKey: CIRCULAR_LIST_KEY });
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Couldn’t withdraw the circular. Try again.',
      );
    }
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <PageHeader
          title="Digital Circulars & Notice Board"
          description="Official JCET administrative circulars, VTU notifications, and read receipt compliance."
          action={
            canManage ? (
              <Button onClick={() => setFormFor('new')}>
                <Plus className="size-4" />
                Publish Circular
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

        {/* Filter and Search Bar */}
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <Button
                key={cat.key}
                type="button"
                size="sm"
                variant={selectedCategory === cat.key ? 'default' : 'outline'}
                aria-pressed={selectedCategory === cat.key}
                onClick={() => {
                  setSelectedCategory(cat.key);
                  setPage(1);
                }}
              >
                {cat.label}
              </Button>
            ))}
          </div>

          <div className="relative min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input
              type="text"
              aria-label="Search circulars"
              placeholder="Search circulars..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>
        </div>

        {/* Circular Cards Grid */}
        {searching || circularList.isPending ? (
          <div
            role="status"
            className="p-12 text-center text-sm text-muted-foreground"
          >
            Loading institutional notices and circulars...
          </div>
        ) : circularList.isError ? (
          <div className="p-12 text-center">
            <p role="alert" className="text-sm text-destructive">
              Could not load institutional notices.
            </p>
            <Button
              variant="outline"
              className="mt-2"
              onClick={() => void circularList.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : circulars.length === 0 ? (
          <div className="rounded-xl border bg-card p-12 text-center text-muted-foreground">
            <p className="text-base font-semibold text-foreground">
              No circulars found
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Check back later for new college announcements or clear filters.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {circulars.map((circ) => (
              <article
                key={circ.id}
                className="group relative flex flex-col justify-between rounded-xl border bg-card p-5 transition-colors hover:bg-muted/20"
              >
                <div>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded bg-muted px-2 py-0.5 font-mono text-xs font-medium text-muted-foreground">
                      {circ.circularNumber}
                    </span>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {hiddenLabel(circ) && (
                        <StatusBadge
                          status="Cancelled"
                          label={hiddenLabel(circ)!}
                        />
                      )}
                      {circ.priority === 'URGENT' && (
                        <StatusBadge status="Overloaded" label="Urgent" />
                      )}
                      {circ.hasRead ? (
                        <StatusBadge status="Approved" label="Read" />
                      ) : (
                        <StatusBadge status="Pending" label="Unread" />
                      )}
                    </div>
                  </div>

                  <h3 className="font-semibold text-foreground transition-colors group-hover:text-primary">
                    <button
                      type="button"
                      className="line-clamp-2 cursor-pointer text-left after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
                      onClick={() => void handleOpenCircular(circ)}
                    >
                      {circ.title}
                    </button>
                  </h3>

                  <p className="mt-2 line-clamp-3 text-xs text-muted-foreground">
                    {circ.content}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1 tabular-nums">
                    <Calendar className="size-3.5" />
                    <span>
                      {new Date(circ.publishedAt).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </div>

                  <Badge
                    variant="secondary"
                    className="text-[11px] font-normal"
                  >
                    {circ.category.replace('_', ' ')}
                  </Badge>
                </div>
              </article>
            ))}
          </div>
        )}
        {!searching &&
          circularList.isSuccess &&
          (page > 1 || totalPages > 1) && (
            <nav
              aria-label="Circular archive pages"
              className="flex flex-wrap items-center justify-end gap-2"
            >
              <p role="status" className="text-sm text-muted-foreground">
                {circulars.length > 0
                  ? `Showing ${firstNotice}–${firstNotice + circulars.length - 1} of ${totalCount} notices`
                  : `Page ${page} is empty`}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous page
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                Next page
              </Button>
            </nav>
          )}

        {/* Circular Reader Modal */}
        {selectedCircular && (
          <WorkflowDialog
            error={actionError}
            busy={actionPending}
            onDismiss={() => setSelectedCircular(null)}
            className="p-0 sm:max-w-2xl"
          >
            {/* Modal Header */}
            <div className="p-6 border-b flex items-start justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-xs">
                    {selectedCircular.circularNumber}
                  </Badge>
                  <Badge variant="secondary" className="text-xs font-normal">
                    {selectedCircular.category}
                  </Badge>
                  {selectedCircular.targetAudience !== 'ALL' && (
                    <Badge variant="outline" className="text-xs font-normal">
                      Audience:{' '}
                      {selectedCircular.targetAudience.replace('_', ' ')}
                    </Badge>
                  )}
                </div>
                <DialogTitle className="mt-2 text-xl font-semibold">
                  {selectedCircular.title}
                </DialogTitle>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    Published on{' '}
                    {new Date(selectedCircular.publishedAt).toLocaleString(
                      'en-IN',
                    )}
                  </span>
                  {selectedCircular.expiresAt && (
                    <span className="tabular-nums">
                      Shown until{' '}
                      {new Date(selectedCircular.expiresAt).toLocaleDateString(
                        'en-IN',
                        { timeZone: 'UTC' },
                      )}
                    </span>
                  )}
                  {hiddenLabel(selectedCircular) && (
                    <StatusBadge
                      status="Cancelled"
                      label={hiddenLabel(selectedCircular)!}
                    />
                  )}
                  {selectedCircular.hasRead && (
                    <StatusBadge status="Approved" label="Acknowledged" />
                  )}
                </div>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close circular"
                onClick={() => setSelectedCircular(null)}
              >
                <X className="size-4" />
              </Button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-4 text-sm text-slate-800 dark:text-slate-200 flex-1">
              <div className="whitespace-pre-wrap leading-relaxed font-sans bg-slate-50/50 dark:bg-slate-900/30 p-4 rounded-lg border">
                {selectedCircular.content}
              </div>

              {selectedCircular.attachmentUrl && (
                <div className="flex items-center justify-between rounded-lg border bg-muted/30 p-3">
                  <div className="flex items-center gap-2">
                    <FileText className="size-4 text-muted-foreground" />
                    <span className="text-xs font-medium text-foreground">
                      {selectedCircular.attachmentName ||
                        'Official Attached Document'}
                    </span>
                  </div>
                  <a
                    href={selectedCircular.attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <Download className="size-3.5" /> View / Download
                  </a>
                </div>
              )}

              {/* Compliance Section for Admins / HODs */}
              {selectedCircular.canSeeReads && (
                <div className="border-t pt-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Read Receipt Compliance Register
                    </span>
                    {!complianceData && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          handleLoadCompliance(selectedCircular.id)
                        }
                        disabled={loadingCompliance}
                      >
                        <Eye className="size-3.5" />
                        {loadingCompliance
                          ? 'Loading...'
                          : 'Check Reader Compliance'}
                      </Button>
                    )}
                  </div>

                  {complianceData && (
                    <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                      <div className="flex items-center justify-between text-xs tabular-nums">
                        <span>
                          <strong>{complianceData.readCount}</strong> of{' '}
                          <strong>{complianceData.eligibleCount}</strong> staff
                          acknowledged
                        </span>
                        <span className="font-semibold text-foreground">
                          {complianceData.compliancePercentage}% Compliance
                        </span>
                      </div>

                      {/* Progress bar */}
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-2 rounded-full bg-primary transition-all"
                          style={{
                            width: `${complianceData.compliancePercentage}%`,
                          }}
                        />
                      </div>

                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-muted-foreground">
                          Audited read receipt timestamps with client IP
                          verification
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            handleExportComplianceCsv(selectedCircular.id)
                          }
                        >
                          <Download className="size-3.5" /> Export Compliance
                          CSV
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {selectedCircular.canManage && selectedCircular.isPublished && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t p-4">
                {confirmingWithdraw ? (
                  <>
                    <p role="alert" className="mr-auto text-sm">
                      Withdraw this circular? Staff will no longer see it.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      autoFocus
                      disabled={actionPending}
                      onClick={() => setConfirmingWithdraw(false)}
                    >
                      Keep It
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={actionPending}
                      onClick={() =>
                        void runAction(() => handleWithdraw(selectedCircular))
                      }
                    >
                      Yes, Withdraw
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setFormFor(selectedCircular);
                        setSelectedCircular(null);
                      }}
                    >
                      <Pencil className="size-4" />
                      Correct
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => setConfirmingWithdraw(true)}
                    >
                      <Undo2 className="size-4" />
                      Withdraw
                    </Button>
                  </>
                )}
              </div>
            )}

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t bg-muted/20 p-4">
              <span className="text-xs text-muted-foreground">
                Official Document · JCET Hubballi
              </span>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelectedCircular(null)}
                >
                  Close
                </Button>
                {!selectedCircular.hasRead && (
                  <Button
                    type="button"
                    onClick={() => handleAcknowledge(selectedCircular.id)}
                  >
                    <Check className="size-4" />
                    Acknowledge Notice
                  </Button>
                )}
              </div>
            </div>
          </WorkflowDialog>
        )}

        {formFor && (
          <CircularForm
            circular={formFor === 'new' ? undefined : formFor}
            onClose={() => setFormFor(null)}
            onSaved={handleSaved}
          />
        )}
      </div>
    </PageTransition>
  );
}
