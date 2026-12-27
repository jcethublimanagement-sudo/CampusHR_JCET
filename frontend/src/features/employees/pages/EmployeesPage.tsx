import { useEffect, useState } from 'react';
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  FilterX,
  Search,
  Upload,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { MetricCard } from '@/components/shared/MetricCard';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { EmptyState } from '@/components/shared/EmptyState';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useCan, useScope } from '@/features/auth/hooks/useCan';
import { useSession } from '@/features/auth/hooks/useSession';
import { listDepartments } from '@/features/departments/api/departments';
import {
  EMPLOYMENT_TYPES,
  getEmployee,
  listEmployees,
  type Employee,
  type EmployeeFilters,
} from '../api/employees';
import { AccountRequestsSheet } from '../components/AccountRequestsSheet';
import { useAccountRequests } from '../hooks/useAccountRequests';
import { BulkImportEmployeesDialog } from '../components/BulkImportEmployeesDialog';
import { EmployeeFormSheet } from '../components/EmployeeFormSheet';
import { EmployeeProfileDrawer } from '../components/EmployeeProfileDrawer';
import { initialsOf } from '../utils/initials';

const PAGE_SIZE = 25;
const SEARCH_DELAY_MS = 300;
const ALL = 'ALL';

export default function EmployeesPage() {
  const can = useCan();
  const scopeOf = useScope();
  const session = useSession();
  const user = session.status === 'signedIn' ? session.user : undefined;
  const readScope = scopeOf('employee.read');
  const isDeptScoped = readScope !== 'all';
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedEmployeeId = readScope ? searchParams.get('employee') : null;
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [chosenDepartmentId, setChosenDepartmentId] = useState(ALL);
  const departmentId =
    isDeptScoped && user?.departmentId
      ? String(user.departmentId)
      : chosenDepartmentId;
  const [category, setCategory] = useState(ALL);
  const [status, setStatus] = useState<EmployeeFilters['status']>('ACTIVE');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Employee | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  // The server allows only these two, whatever the page shows.
  const decidesAccounts =
    user?.role === 'Super Admin' || user?.role === 'Principal';
  const accountRequests = useAccountRequests(decidesAccounts);
  const waiting = accountRequests.data?.length ?? 0;
  // Kept in the address, so the notification link works from this page too.
  const requestsOpen = searchParams.get('requests') === 'open';
  const setRequestsOpen = (open: boolean) => {
    const next = new URLSearchParams(searchParams);
    if (open) next.set('requests', 'open');
    else next.delete('requests');
    setSearchParams(next, { replace: true });
  };
  const [form, setForm] = useState<{ open: boolean; employee?: Employee }>({
    open: false,
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const filters: EmployeeFilters = {
    search: debouncedSearch || undefined,
    departmentId: departmentId === ALL ? undefined : Number(departmentId),
    category:
      category === ALL ? undefined : (category as EmployeeFilters['category']),
    status,
    page,
    pageSize: PAGE_SIZE,
  };
  const employees = useQuery({
    queryKey: ['employees', filters],
    queryFn: () => listEmployees(filters),
    placeholderData: keepPreviousData,
  });
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
  });
  const linkedEmployee = useQuery({
    queryKey: ['employees', 'detail', linkedEmployeeId],
    queryFn: linkedEmployeeId ? () => getEmployee(linkedEmployeeId) : skipToken,
    retry: false,
  });

  const departmentChoices =
    readScope === 'all'
      ? (departments.data ?? [])
      : (departments.data ?? []).filter((d) => d.id === user?.departmentId);

  // Keep the open drawer in step with the latest data.
  const current =
    (linkedEmployeeId && linkedEmployee.data) ||
    (selected && employees.data?.data.find((row) => row.id === selected.id)) ||
    selected;
  const meta = employees.data?.meta;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.pageSize)) : 1;
  const filtered =
    Boolean(search) ||
    departmentId !== ALL ||
    category !== ALL ||
    status !== 'ACTIVE';

  function open(employee: Employee) {
    setSelected(employee);
    setDrawerOpen(true);
    clearLinkedEmployee();
  }
  function clearLinkedEmployee() {
    if (!linkedEmployeeId) return;
    const remaining = new URLSearchParams(searchParams);
    remaining.delete('employee');
    setSearchParams(remaining, { replace: true });
  }
  function closeDrawer() {
    clearLinkedEmployee();
    setDrawerOpen(false);
  }
  function resetFilters() {
    setSearch('');
    setChosenDepartmentId(ALL);
    setCategory(ALL);
    setStatus('ACTIVE');
    setPage(1);
  }
  const change = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setPage(1);
  };

  return (
    <PageTransition>
      <PageHeader
        title="Employee Directory"
        description="Faculty and staff records across JCET departments."
        action={
          can('employee.create') ? (
            <div className="flex flex-wrap items-center gap-2">
              {decidesAccounts && (
                <Button variant="outline" onClick={() => setRequestsOpen(true)}>
                  <UserCheck />
                  Account requests
                  {waiting > 0 && (
                    <Badge>
                      {waiting}
                      <span className="sr-only"> waiting</span>
                    </Badge>
                  )}
                </Button>
              )}
              <Button variant="outline" onClick={() => setBulkImportOpen(true)}>
                <Upload />
                Bulk Import CSV
              </Button>
              {/* New hires go through Onboarding, where they are approved. */}
              <Button asChild>
                <Link to="/onboarding">
                  <UserPlus />
                  Add new hire
                </Link>
              </Button>
            </div>
          ) : undefined
        }
      />
      {linkedEmployeeId && linkedEmployee.isPending && (
        <p role="status" className="mb-4 text-sm text-muted-foreground">
          Loading employee profile…
        </p>
      )}
      {linkedEmployeeId && linkedEmployee.isError && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            Could not open this employee profile.
          </p>
          <Button
            variant="outline"
            onClick={() => void linkedEmployee.refetch()}
          >
            Retry
          </Button>
          <Button variant="ghost" onClick={clearLinkedEmployee}>
            Dismiss
          </Button>
        </div>
      )}

      <section
        aria-label="Employee summary"
        className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        <MetricCard
          loading={employees.isPending}
          label={status === 'ACTIVE' ? 'Employees' : 'Archived'}
          value={meta?.total ?? '—'}
          detail={filtered ? 'Matching your filters' : 'In your directory'}
        />
        <MetricCard
          loading={employees.isPending}
          label="Teaching"
          value={meta?.teaching ?? '—'}
          detail="Professors and lecturers"
        />
        <MetricCard
          loading={employees.isPending}
          label="Non-teaching"
          value={meta?.nonTeaching ?? '—'}
          detail="Technical and administrative"
        />
        <MetricCard
          loading={departments.isPending}
          label="Departments"
          value={departments.data?.length ?? '—'}
          detail="Including Administration"
        />
      </section>

      <div className="mb-4 rounded-xl border bg-card p-4 shadow-xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="employee-search">Search</Label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="employee-search"
                type="search"
                placeholder="Name, email or employee ID"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:flex">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-department">Department</Label>
              <Select
                value={departmentId}
                onValueChange={change(setChosenDepartmentId)}
                disabled={departmentChoices.length < 2}
              >
                <SelectTrigger id="filter-department" className="lg:w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {readScope === 'all' && (
                    <SelectItem value={ALL}>All departments</SelectItem>
                  )}
                  {departmentChoices.map((department) => (
                    <SelectItem
                      key={department.id}
                      value={String(department.id)}
                    >
                      {department.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-category">Staff</Label>
              <Select value={category} onValueChange={change(setCategory)}>
                <SelectTrigger id="filter-category" className="lg:w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All staff</SelectItem>
                  <SelectItem value="TEACHING">Teaching</SelectItem>
                  <SelectItem value="NON_TEACHING">Non-teaching</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-status">Status</Label>
              <Select
                value={status}
                onValueChange={change((value) =>
                  setStatus(value as EmployeeFilters['status']),
                )}
              >
                <SelectTrigger id="filter-status" className="lg:w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ACTIVE">Active</SelectItem>
                  <SelectItem value="ARCHIVED">Archived</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {filtered && (
            <Button
              variant="ghost"
              onClick={resetFilters}
              className="self-start lg:self-end"
            >
              <FilterX />
              Reset
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        {employees.isPending ? (
          <div
            role="status"
            aria-label="Loading employees"
            className="flex flex-col gap-3 p-4"
          >
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-11 w-full" />
            ))}
          </div>
        ) : employees.isError ? (
          <div className="p-8">
            <EmptyState
              title="Couldn’t load employees"
              description={employees.error.message}
              actionLabel="Try again"
              onAction={() => void employees.refetch()}
            />
          </div>
        ) : employees.data.data.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title={filtered ? 'No employees match' : 'No employees yet'}
              description={
                filtered
                  ? 'Try another name, department or status.'
                  : can('employee.create')
                    ? 'Import existing staff, or add a new hire in Onboarding.'
                    : 'Employees appear here once HR adds them.'
              }
              actionLabel={filtered ? 'Reset filters' : undefined}
              onAction={filtered ? resetFilters : undefined}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Employees</caption>
              <thead className="border-b bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Employee
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Employee ID
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Department
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Designation
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Type
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {employees.data.data.map((employee) => (
                  <tr
                    key={employee.id}
                    className="cursor-pointer transition-colors hover:bg-muted/40"
                    onClick={() => open(employee)}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar className="size-9 border">
                          <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
                            {initialsOf(employee)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex flex-col">
                          <button
                            type="button"
                            className="min-h-11 text-left font-semibold text-foreground underline-offset-4 hover:underline"
                            onClick={(event) => {
                              event.stopPropagation();
                              open(employee);
                            }}
                          >
                            {employee.firstName} {employee.lastName}
                            {employee.isHod && (
                              <Badge
                                variant="outline"
                                className="ml-2 align-middle"
                              >
                                HOD
                              </Badge>
                            )}
                          </button>
                          <span className="text-xs text-muted-foreground">
                            {employee.accountDeleted
                              ? 'Account deleted'
                              : employee.email}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {employee.employeeCode}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline">
                        {employee.department.code}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {employee.designation.name}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {EMPLOYMENT_TYPES[employee.employmentType]}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        status={
                          employee.status === 'ACTIVE' ? 'Active' : 'Inactive'
                        }
                        label={
                          employee.status === 'ACTIVE' ? 'Active' : 'Archived'
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {meta && meta.total > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-muted-foreground">
            <span role="status">
              {meta.total} {meta.total === 1 ? 'employee' : 'employees'}
              {pages > 1 && ` · page ${page} of ${pages}`}
            </span>
            {pages > 1 && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Previous page"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Next page"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <EmployeeProfileDrawer
        employee={current}
        open={linkedEmployeeId ? Boolean(linkedEmployee.data) : drawerOpen}
        onOpenChange={(next) => {
          if (!next) closeDrawer();
        }}
        onEdit={() => {
          closeDrawer();
          setForm({ open: true, employee: current ?? undefined });
        }}
      />
      <EmployeeFormSheet
        open={form.open}
        employee={form.employee}
        onOpenChange={(next) => setForm((state) => ({ ...state, open: next }))}
      />
      {decidesAccounts && (
        <AccountRequestsSheet
          open={requestsOpen}
          onOpenChange={setRequestsOpen}
        />
      )}
      <BulkImportEmployeesDialog
        open={bulkImportOpen}
        onOpenChange={setBulkImportOpen}
      />
    </PageTransition>
  );
}
