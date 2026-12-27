import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  Edit2,
  Plus,
  RefreshCw,
  Scale,
  ShieldCheck,
} from 'lucide-react';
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
  TableCaption,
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
import { getLeaveTheme, NEXT_YEAR, THIS_YEAR } from '../utils/leave';
import { EditPolicyDialog } from './EditPolicyDialog';
import { NewAdjustmentDialog } from './NewAdjustmentDialog';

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
  const filteredPolicies = policies.filter((p) => {
    if (p.policyYear !== year) return false;
    if (categoryFilter === 'ALL') return true;
    return p.employeeCategory === categoryFilter || p.appliesToAllCategories;
  });

  return (
    <Card className="border-border/60 shadow-sm">
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <SectionHeader
            title="Configurable Leave Policy Engine"
            description="Institution-level Leave Policy source of truth: Dual workforce rules, annual quotas, carry-forward limits, attendance mapping, and duty classifications for JCET Hubballi."
          />
          <div className="flex items-center gap-2">
            {subView === 'policies' && (
              <Button onClick={() => setEditingPolicy('new')} size="sm">
                <Plus className="size-4 mr-1.5" />
                Add Policy
              </Button>
            )}
            {subView === 'adjustments' && (
              <Button onClick={() => setNewAdjustmentOpen(true)} size="sm">
                <Plus className="size-4 mr-1.5" />
                New Adjustment
              </Button>
            )}
          </div>
        </div>

        <div className="mt-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between border-b pb-3">
          <Tabs
            value={subView}
            onValueChange={(val) => setSubView(val as SubView)}
          >
            <TabsList>
              <TabsTrigger value="policies" className="gap-1.5">
                <Scale className="size-3.5" />
                Policies & Entitlements
              </TabsTrigger>
              <TabsTrigger value="adjustments" className="gap-1.5">
                <RefreshCw className="size-3.5" />
                Balance Adjustments
              </TabsTrigger>
              <TabsTrigger value="duty-mappings" className="gap-1.5">
                <Briefcase className="size-3.5" />
                OOD / ODE Duty Mappings
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {subView === 'policies' && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="policy-year-filter"
                  className="text-xs text-muted-foreground font-medium"
                >
                  Year:
                </label>
                <Select value={year} onValueChange={setYear}>
                  <SelectTrigger
                    id="policy-year-filter"
                    className="h-8 w-28 text-xs"
                  >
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
                  className="text-xs text-muted-foreground font-medium"
                >
                  Workforce:
                </label>
                <Select
                  value={categoryFilter}
                  onValueChange={(val) =>
                    setCategoryFilter(
                      val as 'ALL' | 'TEACHING' | 'NON_TEACHING',
                    )
                  }
                >
                  <SelectTrigger
                    id="policy-workforce-filter"
                    className="h-8 w-44 text-xs"
                  >
                    <SelectValue placeholder="All Categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Staff Categories</SelectItem>
                    <SelectItem value="TEACHING">
                      Teaching Faculty Only
                    </SelectItem>
                    <SelectItem value="NON_TEACHING">
                      Non-Teaching Staff Only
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
            <div className="mx-6 my-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300 flex items-start gap-2.5">
              <AlertCircle className="size-4 shrink-0 text-amber-700 dark:text-amber-400 mt-0.5" />
              <div>
                <span className="font-semibold block text-amber-950 dark:text-amber-200">
                  Institutional Policy Baseline (JCET Hubballi)
                </span>
                The entitlements and settings below reflect initial operational
                baselines. Unconfirmed rules (including carry-forward caps,
                medical certificate thresholds, break combinations, and staff
                vacation eligibility) remain labeled as{' '}
                <strong>Awaiting Approval</strong> or{' '}
                <strong>Not Configured</strong> until formally approved by JCET
                administration.
              </div>
            </div>

            {copyNotice && year === NEXT_YEAR && (
              <p className="mx-6 my-2 rounded-lg border bg-muted/40 p-3 text-xs text-foreground">
                {copyNotice}
              </p>
            )}

            {policiesQuery.isPending ? (
              <div className="flex flex-col gap-2 px-6 py-4">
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
                description="No policies match this year and workforce. Choose another year, select all categories, or add a policy."
              />
            ) : (
              <div className="overflow-x-auto">
                <Table className="min-w-[58rem] [&_td]:whitespace-normal">
                  <TableCaption className="sr-only">
                    JCET Leave Policies and Rules
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col" className="pl-6">
                        Code & Policy
                      </TableHead>
                      <TableHead scope="col">Status</TableHead>
                      <TableHead scope="col">Workforce</TableHead>
                      <TableHead scope="col" className="text-right">
                        Entitlement
                      </TableHead>
                      <TableHead scope="col">Carry Forward</TableHead>
                      <TableHead scope="col">Half-Day</TableHead>
                      <TableHead scope="col">Notice / Max</TableHead>
                      <TableHead scope="col">Coverage Type</TableHead>
                      <TableHead scope="col">Attendance</TableHead>
                      <TableHead
                        scope="col"
                        className="bg-card pr-6 text-right md:sticky md:right-0"
                      >
                        Action
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPolicies.map((pol) => {
                      const theme = getLeaveTheme(pol.code);
                      const isTeaching = pol.employeeCategory === 'TEACHING';

                      return (
                        <TableRow key={pol.id}>
                          <TableCell className="min-w-56 pl-6">
                            <div className="flex items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${theme.bg} ${theme.text}`}
                              >
                                {pol.code}
                              </span>
                              <div>
                                <span className="font-medium text-foreground block">
                                  {pol.name}
                                </span>
                                {pol.description && (
                                  <span className="line-clamp-2 text-xs text-muted-foreground">
                                    {pol.description}
                                  </span>
                                )}
                              </div>
                            </div>
                          </TableCell>

                          <TableCell>
                            <div className="flex flex-col gap-1">
                              <StatusBadge
                                status={pol.active ? 'Active' : 'Inactive'}
                                label={pol.active ? 'Active' : 'Inactive'}
                              />
                              {pol.approvalStatus === 'AWAITING_APPROVAL' && (
                                <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300 w-fit">
                                  Awaiting Approval
                                </span>
                              )}
                            </div>
                          </TableCell>

                          <TableCell>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${
                                isTeaching
                                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {isTeaching ? (
                                <BookOpen className="size-3" />
                              ) : (
                                <Briefcase className="size-3" />
                              )}
                              {isTeaching ? 'Teaching Faculty' : 'Non-Teaching'}
                            </span>
                          </TableCell>

                          <TableCell className="text-right tabular-nums font-semibold">
                            {pol.annualEntitlement !== null ? (
                              `${pol.annualEntitlement} ${pol.entitlementUnit.toLowerCase().replaceAll('_', ' ')}`
                            ) : (
                              <span className="text-xs text-muted-foreground font-normal">
                                As per policy
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="text-xs">
                            {pol.carryForwardAllowed ? (
                              pol.carryForwardLimit !== null &&
                              pol.carryForwardLimit !== undefined ? (
                                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                  Capped at {pol.carryForwardLimit}d
                                </span>
                              ) : (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  Not Configured
                                </span>
                              )
                            ) : (
                              <span className="text-muted-foreground">
                                Lapses at year-end
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="text-xs">
                            {pol.halfDayAllowed ? 'Allowed' : 'Disabled'}
                          </TableCell>

                          <TableCell className="text-xs text-muted-foreground">
                            {pol.minimumNoticeDays} working{' '}
                            {pol.minimumNoticeDays === 1 ? 'day' : 'days'}{' '}
                            notice
                            {pol.maximumConsecutiveDays
                              ? ` · max ${pol.maximumConsecutiveDays}d`
                              : ''}
                          </TableCell>

                          <TableCell className="text-xs">
                            {isTeaching ? (
                              <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                                Academic Coverage (Timetable)
                              </span>
                            ) : (
                              <span className="text-teal-600 dark:text-teal-400 font-medium">
                                Operational Duty
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="text-xs font-medium">
                            {pol.attendanceStatus === 'ON_DUTY' ? (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                <ShieldCheck className="size-3" />
                                Official Duty
                              </span>
                            ) : pol.attendanceStatus ===
                              'RESTRICTED_HOLIDAY' ? (
                              <span className="text-amber-600 dark:text-amber-400">
                                Restricted Holiday
                              </span>
                            ) : pol.attendanceStatus === 'VACATION_LEAVE' ? (
                              <span className="text-sky-600 dark:text-sky-400">
                                Vacation Leave
                              </span>
                            ) : (
                              <span className="text-foreground">On Leave</span>
                            )}
                          </TableCell>

                          <TableCell className="bg-card pr-6 text-right md:sticky md:right-0">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingPolicy(pol)}
                            >
                              <Edit2 className="size-3.5 mr-1" />
                              Configure
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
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
                description="Audit ledger is clean. Use 'New Adjustment' to record opening corrections or emergency credits."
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
