import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Plus, ShieldCheck } from 'lucide-react';
import { EmptyState } from '@/components/shared/EmptyState';
import { SectionHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  getDutyMappings,
  listLeaveAdjustments,
  listLeavePolicies,
  type LeavePolicyDto,
} from '../api/leave';
import { NEXT_YEAR, THIS_YEAR } from '../utils/leave';
import { EditPolicyDialog } from './EditPolicyDialog';
import { NewAdjustmentDialog } from './NewAdjustmentDialog';
import { PolicyList } from './PolicyList';

type SubView = 'policies' | 'adjustments' | 'duty-mappings';

/** Warns before HR adds a policy by hand and so stops the December copy. */
function yearlyCopyNotice(policies: LeavePolicyDto[]): string | null {
  const count = (year: string) =>
    policies.filter((p) => p.policyYear === year).length;
  const next = count(NEXT_YEAR);
  const current = count(THIS_YEAR);
  if (next === 0) {
    return `${NEXT_YEAR} has no policies yet. In December they are copied from ${THIS_YEAR} automatically. Adding one by hand stops that copy.`;
  }
  if (next < current / 2) {
    return `${NEXT_YEAR} has only ${next} of the ${current} policies in ${THIS_YEAR}. Adding a policy by hand stops the automatic copy, so add the rest by hand too.`;
  }
  return null;
}

/** Keeps a leave's teaching and non-teaching policies together, in one order. */
const byCodeThenStaff = (a: LeavePolicyDto, b: LeavePolicyDto) =>
  a.code.localeCompare(b.code) ||
  b.employeeCategory.localeCompare(a.employeeCategory) ||
  a.name.localeCompare(b.name);

export function LeaveTypesPanel() {
  const [subView, setSubView] = useState<SubView>('policies');
  const [categoryFilter, setCategoryFilter] = useState<
    'ALL' | 'TEACHING' | 'NON_TEACHING'
  >('ALL');
  const [year, setYear] = useState(THIS_YEAR);
  const [editingPolicy, setEditingPolicy] = useState<
    LeavePolicyDto | 'new' | null
  >(null);
  const [newAdjustmentOpen, setNewAdjustmentOpen] = useState(false);

  const policiesQuery = useQuery({
    queryKey: ['leave-policies', 'all'],
    queryFn: () => listLeavePolicies(),
  });

  const adjustmentsQuery = useQuery({
    queryKey: ['leave-adjustments'],
    queryFn: () => listLeaveAdjustments(),
    enabled: subView === 'adjustments',
  });

  const dutyMappingsQuery = useQuery({
    queryKey: ['duty-mappings'],
    queryFn: getDutyMappings,
    enabled: subView === 'duty-mappings',
  });

  const policies = policiesQuery.data ?? [];
  const years = [
    ...new Set([THIS_YEAR, NEXT_YEAR, ...policies.map((p) => p.policyYear)]),
  ].sort();
  const copyNotice = policiesQuery.isSuccess
    ? yearlyCopyNotice(policies)
    : null;
  const yearPolicies = policies.filter((p) => p.policyYear === year);
  const awaiting = yearPolicies.filter(
    (p) => p.approvalStatus === 'AWAITING_APPROVAL',
  ).length;
  const filteredPolicies = yearPolicies
    .filter(
      (p) =>
        categoryFilter === 'ALL' ||
        p.employeeCategory === categoryFilter ||
        p.appliesToAllCategories,
    )
    .sort(byCodeThenStaff);

  return (
    <Card className="border-border/60 shadow-sm">
      <CardHeader>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <SectionHeader
            title="Leave policies"
            description="How many days staff get for each kind of leave, and the rules for taking it."
          />
          <div className="flex items-center gap-2">
            {subView === 'policies' && (
              <Button onClick={() => setEditingPolicy('new')} size="sm">
                <Plus className="size-4 mr-1.5" />
                Add policy
              </Button>
            )}
            {subView === 'adjustments' && (
              <Button onClick={() => setNewAdjustmentOpen(true)} size="sm">
                <Plus className="size-4 mr-1.5" />
                New adjustment
              </Button>
            )}
          </div>
        </div>

        <div className="mt-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <Tabs
            value={subView}
            onValueChange={(val) => setSubView(val as SubView)}
          >
            <TabsList className="max-md:grid max-md:w-full max-md:grid-cols-3 max-md:[&>*]:whitespace-normal">
              <TabsTrigger value="policies">Policies</TabsTrigger>
              <TabsTrigger value="adjustments">Balance adjustments</TabsTrigger>
              <TabsTrigger value="duty-mappings">Duty mappings</TabsTrigger>
            </TabsList>
          </Tabs>

          {subView === 'policies' && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="policy-year-filter"
                  className="text-sm text-muted-foreground"
                >
                  Year:
                </label>
                <Select value={year} onValueChange={setYear}>
                  <SelectTrigger id="policy-year-filter" className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {years.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="policy-workforce-filter"
                  className="text-sm text-muted-foreground"
                >
                  Staff:
                </label>
                <Select
                  value={categoryFilter}
                  onValueChange={(val) =>
                    setCategoryFilter(
                      val as 'ALL' | 'TEACHING' | 'NON_TEACHING',
                    )
                  }
                >
                  <SelectTrigger id="policy-workforce-filter" className="w-48">
                    <SelectValue placeholder="All staff" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All staff</SelectItem>
                    <SelectItem value="TEACHING">Teaching faculty</SelectItem>
                    <SelectItem value="NON_TEACHING">
                      Non-teaching staff
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="px-0">
        {subView === 'policies' && (
          <div>
            {awaiting > 0 && (
              <div className="mx-4 mb-4 flex items-start gap-2.5 rounded-lg bg-warning-surface p-3 text-sm text-warning-ink">
                <AlertCircle
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <p className="text-pretty">
                  <strong className="font-semibold">
                    {awaiting} of {yearPolicies.length} policies for {year}{' '}
                    {awaiting === 1 ? 'is' : 'are'} awaiting approval.
                  </strong>{' '}
                  Active ones already work. When the college confirms a policy,
                  open Configure and set Institutional Approval to “Approved by
                  JCET”.
                </p>
              </div>
            )}

            {copyNotice && year === NEXT_YEAR && (
              <p className="mx-4 mb-4 rounded-lg border bg-muted/40 p-3 text-sm text-foreground">
                {copyNotice}
              </p>
            )}

            {policiesQuery.isPending ? (
              <div className="flex flex-col gap-2 px-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : policiesQuery.isError ? (
              <EmptyState
                title="Couldn't load leave policies"
                description={policiesQuery.error.message}
                actionLabel="Try again"
                onAction={() => void policiesQuery.refetch()}
              />
            ) : filteredPolicies.length === 0 ? (
              <EmptyState
                title="No policies found"
                description="No policies match this year and staff. Choose another year, select all staff, or add a policy."
              />
            ) : (
              <PolicyList
                policies={filteredPolicies}
                onConfigure={setEditingPolicy}
              />
            )}
          </div>
        )}

        {subView === 'adjustments' && (
          <div className="px-6 py-2">
            {adjustmentsQuery.isPending ? (
              <div className="flex flex-col gap-2 py-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : adjustmentsQuery.isError ? (
              <EmptyState
                title="Couldn't load adjustments"
                description={adjustmentsQuery.error.message}
                actionLabel="Try again"
                onAction={() => void adjustmentsQuery.refetch()}
              />
            ) : (adjustmentsQuery.data ?? []).length === 0 ? (
              <EmptyState
                title="No balance adjustments on record"
                description="Audit ledger is clean. Use “New adjustment” to record opening corrections or emergency credits."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Leave Code</TableHead>
                    <TableHead>Year</TableHead>
                    <TableHead>Adjustment Type</TableHead>
                    <TableHead className="text-right">Days</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead className="text-right">Recorded At</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {adjustmentsQuery.data.map((adj) => (
                    <TableRow key={adj.id}>
                      <TableCell className="font-medium">
                        {adj.employee
                          ? `${adj.employee.firstName} ${adj.employee.lastName} (${adj.employee.employeeCode})`
                          : adj.employeeId}
                      </TableCell>
                      <TableCell className="font-mono uppercase font-semibold">
                        {adj.leaveCode}
                      </TableCell>
                      <TableCell>{adj.policyYear}</TableCell>
                      <TableCell>
                        <span
                          className={`rounded px-2 py-0.5 text-xs font-semibold ${
                            adj.adjustmentType === 'CREDIT'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : adj.adjustmentType === 'DEBIT'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {adj.adjustmentType.replaceAll('_', ' ')}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-semibold">
                        {adj.adjustmentType === 'DEBIT'
                          ? `-${adj.days}`
                          : `+${adj.days}`}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {adj.reason}
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {new Date(adj.createdAt).toLocaleDateString()}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}

        {subView === 'duty-mappings' && (
          <div className="px-6 py-2">
            {dutyMappingsQuery.isPending ? (
              <div className="flex flex-col gap-2 py-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : dutyMappingsQuery.isError ? (
              <EmptyState
                title="Couldn't load duty mappings"
                description={dutyMappingsQuery.error.message}
                actionLabel="Try again"
                onAction={() => void dutyMappingsQuery.refetch()}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Duty Category</TableHead>
                    <TableHead>Leave Target</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Attendance Classification</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dutyMappingsQuery.data.map((map) => (
                    <TableRow key={map.id}>
                      <TableCell className="font-medium text-foreground">
                        {map.title}
                        <span className="block text-xs font-mono text-muted-foreground">
                          {map.dutyCategory}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded px-2.5 py-0.5 text-xs font-semibold ${
                            map.targetLeaveCode === 'ODE'
                              ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300'
                              : 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                          }`}
                        >
                          {map.targetLeaveCode === 'ODE'
                            ? 'ODE (Examination Duty)'
                            : 'OOD (Official Duty)'}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {map.description ??
                          'Official institutional duty assignment'}
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                          <ShieldCheck className="size-3" />
                          Official Duty (Never Absent)
                        </span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={map.active ? 'Active' : 'Inactive'}
                          label={map.active ? 'Active' : 'Disabled'}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}
      </CardContent>

      {editingPolicy && (
        <EditPolicyDialog
          policy={editingPolicy === 'new' ? undefined : editingPolicy}
          initialYear={year}
          years={years}
          copyNotice={copyNotice}
          copiedToNextYear={
            editingPolicy !== 'new' &&
            editingPolicy.policyYear === THIS_YEAR &&
            policies.some(
              (p) =>
                p.policyYear === NEXT_YEAR &&
                p.code === editingPolicy.code &&
                p.employeeCategory === editingPolicy.employeeCategory,
            )
          }
          onClose={() => setEditingPolicy(null)}
        />
      )}

      {newAdjustmentOpen && (
        <NewAdjustmentDialog
          years={years.filter((item) =>
            policies.some((p) => p.policyYear === item),
          )}
          onClose={() => setNewAdjustmentOpen(false)}
        />
      )}
    </Card>
  );
}
