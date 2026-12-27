import { useState, type FormEvent } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { LoaderCircle, MessageSquare, Plus, Search, Send } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/shared/EmptyState';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { MetricCard } from '@/components/shared/MetricCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { StatusBadge, type Status } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/features/auth/hooks/useCan';
import { ApiError } from '@/services/api';
import {
  addHelpdeskComment,
  createHelpdeskTicket,
  getHelpdeskTicket,
  HELPDESK_CATEGORY_LABEL,
  HELPDESK_PRIORITY_LABEL,
  HELPDESK_STATUS_LABEL,
  listHelpdeskTickets,
  updateHelpdeskTicket,
  type HelpdeskCategory,
  type HelpdeskPriority,
  type HelpdeskStatus,
  type HelpdeskTicket,
} from '../api/helpdesk';

const STATUS_TONE: Record<HelpdeskStatus, Status> = {
  OPEN: 'Pending',
  IN_PROGRESS: 'Near Limit',
  RESOLVED: 'Approved',
  CLOSED: 'Inactive',
};

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function HelpdeskPage() {
  const can = useCan();
  const canManage = can('helpdesk.manage');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: [
      'helpdesk',
      'tickets',
      { statusFilter, categoryFilter, search, mineOnly },
    ],
    queryFn: () =>
      listHelpdeskTickets({
        status:
          statusFilter !== 'ALL' ? (statusFilter as HelpdeskStatus) : undefined,
        category:
          categoryFilter !== 'ALL'
            ? (categoryFilter as HelpdeskCategory)
            : undefined,
        search: search || undefined,
        mineOnly: canManage ? mineOnly : undefined,
      }),
    placeholderData: keepPreviousData,
  });

  const summary = query.data?.summary;
  const tickets = query.data?.data ?? [];

  return (
    <PageTransition>
      <PageHeader
        title="HR Helpdesk"
        description={
          canManage
            ? 'Track and resolve employee HR, attendance, IT, ID card, and document requests.'
            : 'Raise support requests to the JCET office and follow ticket updates.'
        }
        action={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus />
            New ticket
          </Button>
        }
      />

      <section
        aria-label="Helpdesk summary"
        className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        <MetricCard
          loading={query.isPending}
          label="Open"
          value={summary?.open ?? '—'}
          detail="Awaiting first response"
        />
        <MetricCard
          loading={query.isPending}
          label="In progress"
          value={summary?.inProgress ?? '—'}
          detail="Being worked on by HR"
        />
        <MetricCard
          loading={query.isPending}
          label="Resolved"
          value={summary?.resolved ?? '—'}
          detail="Completed requests"
        />
        <MetricCard
          loading={query.isPending}
          label="Total tickets"
          value={summary?.total ?? '—'}
          detail={canManage ? 'Across institution' : 'Your submissions'}
        />
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-52">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search helpdesk tickets"
            placeholder="Search by ticket number or subject…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40" aria-label="Filter by status">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            {(Object.keys(HELPDESK_STATUS_LABEL) as HelpdeskStatus[]).map(
              (key) => (
                <SelectItem key={key} value={key}>
                  {HELPDESK_STATUS_LABEL[key]}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-44" aria-label="Filter by category">
            <SelectValue placeholder="All categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All categories</SelectItem>
            {(Object.keys(HELPDESK_CATEGORY_LABEL) as HelpdeskCategory[]).map(
              (key) => (
                <SelectItem key={key} value={key}>
                  {HELPDESK_CATEGORY_LABEL[key]}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
        {canManage && (
          <Button
            type="button"
            variant={mineOnly ? 'default' : 'outline'}
            onClick={() => setMineOnly((v) => !v)}
          >
            {mineOnly ? 'Showing My Tickets' : 'My Tickets Only'}
          </Button>
        )}
      </div>

      {/* Ticket List */}
      {query.isLoading ? (
        <LoadingRows label="Loading tickets…" className="h-20" />
      ) : query.isError ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          Could not load helpdesk tickets. Please try again.
        </div>
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No helpdesk tickets found"
          description="Need help with HR records, attendance, IT, ID cards, or documents? Create a ticket to reach the JCET office."
          actionLabel="New Ticket"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="flex flex-col divide-y rounded-xl border bg-card">
          {tickets.map((ticket) => (
            <button
              key={ticket.id}
              type="button"
              onClick={() => setSelectedId(ticket.id)}
              className="flex flex-col gap-2 p-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">
                    {ticket.ticketNumber}
                  </span>
                  <StatusBadge
                    status={STATUS_TONE[ticket.status]}
                    label={HELPDESK_STATUS_LABEL[ticket.status]}
                  />
                  <Badge variant="outline">
                    {HELPDESK_PRIORITY_LABEL[ticket.priority]}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {HELPDESK_CATEGORY_LABEL[ticket.category]}
                  </span>
                </div>
                <p className="mt-1 truncate text-sm font-semibold text-foreground">
                  {ticket.subject}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Raised by {ticket.createdBy.name}
                  {ticket.createdBy.departmentCode
                    ? ` (${ticket.createdBy.departmentCode})`
                    : ''}{' '}
                  · {formatDateTime(ticket.createdAt)}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="size-3.5" />
                  {ticket.commentCount}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      <CreateTicketDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(t) => setSelectedId(t.id)}
      />

      <TicketDetailDrawer
        ticketId={selectedId}
        canManage={canManage}
        onClose={() => setSelectedId(null)}
      />
    </PageTransition>
  );
}

function CreateTicketDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (ticket: HelpdeskTicket) => void;
}) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<HelpdeskCategory>('HR');
  const [priority, setPriority] = useState<HelpdeskPriority>('NORMAL');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const create = useMutation({
    mutationFn: () =>
      createHelpdeskTicket({
        subject: subject.trim(),
        description: description.trim(),
        category,
        priority,
      }),
    onSuccess: (ticket) => {
      void queryClient.invalidateQueries({ queryKey: ['helpdesk'] });
      toast.success(`Ticket ${ticket.ticketNumber} created.`);
      setSubject('');
      setDescription('');
      setCategory('HR');
      setPriority('NORMAL');
      setError('');
      onOpenChange(false);
      onCreated(ticket);
    },
    onError: (err) => {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not create ticket. Check the fields and try again.',
      );
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (subject.trim().length < 3) {
      setError('Enter a short subject (at least 3 characters).');
      return;
    }
    if (description.trim().length < 10) {
      setError('Describe your request in at least 10 characters.');
      return;
    }
    setError('');
    create.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>New Helpdesk Ticket</DialogTitle>
          <DialogDescription>
            Submit an HR, attendance, IT, ID card, or document request to the
            JCET office.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Field>
            <FieldLabel htmlFor="hd-subject">Subject</FieldLabel>
            <Input
              id="hd-subject"
              placeholder="e.g., Biometric card not scanning at main block"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={160}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="hd-category">Category</FieldLabel>
              <Select
                value={category}
                onValueChange={(v) => setCategory(v as HelpdeskCategory)}
              >
                <SelectTrigger id="hd-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    Object.keys(HELPDESK_CATEGORY_LABEL) as HelpdeskCategory[]
                  ).map((key) => (
                    <SelectItem key={key} value={key}>
                      {HELPDESK_CATEGORY_LABEL[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="hd-priority">Priority</FieldLabel>
              <Select
                value={priority}
                onValueChange={(v) => setPriority(v as HelpdeskPriority)}
              >
                <SelectTrigger id="hd-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    Object.keys(HELPDESK_PRIORITY_LABEL) as HelpdeskPriority[]
                  ).map((key) => (
                    <SelectItem key={key} value={key}>
                      {HELPDESK_PRIORITY_LABEL[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="hd-description">Description</FieldLabel>
            <Textarea
              id="hd-description"
              rows={4}
              placeholder="Include relevant dates, room/terminal details, or document names…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={2000}
            />
          </Field>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && (
                <LoaderCircle className="size-4 animate-spin" />
              )}
              Submit Ticket
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TicketDetailDrawer({
  ticketId,
  canManage,
  onClose,
}: {
  ticketId: string | null;
  canManage: boolean;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ['helpdesk', 'ticket', ticketId],
    queryFn: () => getHelpdeskTicket(ticketId!),
    enabled: Boolean(ticketId),
  });

  return (
    <Sheet open={Boolean(ticketId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>
            {query.data?.ticketNumber ?? 'Helpdesk Ticket'}
          </SheetTitle>
          <SheetDescription>
            {query.data?.subject ?? 'Loading ticket details…'}
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {query.isLoading ? (
            <div className="mt-4 flex flex-col gap-3">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : query.data ? (
            <TicketDetailBody
              key={query.data.id}
              ticket={query.data}
              canManage={canManage}
            />
          ) : (
            <p role="alert" className="mt-4 text-sm text-destructive">
              Ticket could not be loaded.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function TicketDetailBody({
  ticket,
  canManage,
}: {
  ticket: HelpdeskTicket;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<HelpdeskStatus>(ticket.status);
  const [priority, setPriority] = useState<HelpdeskPriority>(ticket.priority);
  const [resolutionNote, setResolutionNote] = useState(
    ticket.resolutionNote ?? '',
  );
  const [commentBody, setCommentBody] = useState('');
  const [isInternal, setIsInternal] = useState(false);

  const update = useMutation({
    mutationFn: () =>
      updateHelpdeskTicket(ticket.id, {
        status,
        priority,
        resolutionNote: resolutionNote.trim() || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['helpdesk'] });
      toast.success('Ticket updated.');
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiError ? err.message : 'Could not update ticket.',
      );
    },
  });

  const postComment = useMutation({
    mutationFn: () =>
      addHelpdeskComment(ticket.id, {
        body: commentBody.trim(),
        isInternal: canManage ? isInternal : false,
      }),
    onSuccess: () => {
      setCommentBody('');
      setIsInternal(false);
      void queryClient.invalidateQueries({ queryKey: ['helpdesk'] });
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiError ? err.message : 'Could not post comment.',
      );
    },
  });

  return (
    <div className="mt-4 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge
          status={STATUS_TONE[ticket.status]}
          label={HELPDESK_STATUS_LABEL[ticket.status]}
        />
        <Badge variant="outline">
          {HELPDESK_PRIORITY_LABEL[ticket.priority]}
        </Badge>
        <Badge variant="outline">
          {HELPDESK_CATEGORY_LABEL[ticket.category]}
        </Badge>
      </div>

      <div className="rounded-lg border bg-muted/20 p-4 text-sm">
        <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Raised by{' '}
            <strong className="text-foreground">{ticket.createdBy.name}</strong>
          </span>
          <span>{formatDateTime(ticket.createdAt)}</span>
        </div>
        <p className="whitespace-pre-wrap text-foreground">
          {ticket.description}
        </p>
      </div>

      {ticket.resolutionNote && (
        <div className="rounded-lg border bg-muted/30 p-4 text-sm">
          <p className="mb-1 text-xs font-semibold text-foreground">
            Resolution note
          </p>
          <p className="whitespace-pre-wrap text-muted-foreground">
            {ticket.resolutionNote}
          </p>
        </div>
      )}

      {canManage && (
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            HR Triage & Resolution
          </h4>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="hd-edit-status">Status</FieldLabel>
              <Select
                value={status}
                onValueChange={(v) => setStatus(v as HelpdeskStatus)}
              >
                <SelectTrigger id="hd-edit-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(HELPDESK_STATUS_LABEL) as HelpdeskStatus[]).map(
                    (key) => (
                      <SelectItem key={key} value={key}>
                        {HELPDESK_STATUS_LABEL[key]}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="hd-edit-priority">Priority</FieldLabel>
              <Select
                value={priority}
                onValueChange={(v) => setPriority(v as HelpdeskPriority)}
              >
                <SelectTrigger id="hd-edit-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    Object.keys(HELPDESK_PRIORITY_LABEL) as HelpdeskPriority[]
                  ).map((key) => (
                    <SelectItem key={key} value={key}>
                      {HELPDESK_PRIORITY_LABEL[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="hd-resolution-note">
              Resolution Note
            </FieldLabel>
            <Textarea
              id="hd-resolution-note"
              rows={2}
              placeholder="Summary of action taken (visible to the requester)…"
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
            />
          </Field>
          <Button
            type="button"
            size="sm"
            disabled={update.isPending}
            onClick={() => update.mutate()}
          >
            {update.isPending && (
              <LoaderCircle className="size-4 animate-spin" />
            )}
            Save Changes
          </Button>
        </div>
      )}

      {/* Comments Thread */}
      <div className="flex flex-col gap-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Activity & Comments ({ticket.comments?.length ?? 0})
        </h4>
        {(ticket.comments ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No comments yet. Add a reply below.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {(ticket.comments ?? []).map((comment) => (
              <div
                key={comment.id}
                className={`rounded-lg border p-3 text-sm ${
                  comment.isInternal ? 'bg-muted/40' : 'bg-background'
                }`}
              >
                <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {comment.author.name}
                  </span>
                  <div className="flex items-center gap-2">
                    {comment.isInternal && (
                      <Badge variant="outline" className="text-[11px]">
                        Internal
                      </Badge>
                    )}
                    <span>{formatDateTime(comment.createdAt)}</span>
                  </div>
                </div>
                <p className="whitespace-pre-wrap text-foreground">
                  {comment.body}
                </p>
              </div>
            ))}
          </div>
        )}

        {(ticket.status !== 'CLOSED' || canManage) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!commentBody.trim()) return;
              postComment.mutate();
            }}
            className="flex flex-col gap-2"
          >
            <Textarea
              aria-label="Add a comment"
              rows={2}
              placeholder="Write a reply…"
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
            />
            <div className="flex items-center justify-between">
              {canManage ? (
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <Checkbox
                    checked={isInternal}
                    onCheckedChange={(checked) =>
                      setIsInternal(Boolean(checked))
                    }
                  />
                  Internal HR note (hidden from requester)
                </label>
              ) : (
                <span />
              )}
              <Button
                type="submit"
                size="sm"
                disabled={!commentBody.trim() || postComment.isPending}
              >
                {postComment.isPending ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <Send className="size-4" />
                )}
                Reply
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
