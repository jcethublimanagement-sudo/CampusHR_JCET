import type { ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { LeavePolicyDto } from '../api/leave';
import { getLeaveTheme } from '../utils/leave';

/** Shown only where attendance says something other than "on leave". */
const ATTENDANCE_LABEL: Record<string, string> = {
  ON_DUTY: 'official duty',
  RESTRICTED_HOLIDAY: 'restricted holiday',
  VACATION_LEAVE: 'vacation leave',
};

const count = (days: number, unit: string) =>
  `${days} ${unit}${days === 1 ? '' : 's'}`;

function daysAYear({ annualEntitlement, entitlementUnit }: LeavePolicyDto) {
  if (annualEntitlement === null) return 'No fixed quota';
  return count(
    annualEntitlement,
    entitlementUnit === 'CALENDAR_DAYS' ? 'calendar day' : 'day',
  );
}

function longestLeave({ maximumConsecutiveDays: max }: LeavePolicyDto) {
  if (max === null) return 'Any number of days at a time';
  return max === 0 ? 'No days allowed' : `Up to ${count(max, 'day')} at a time`;
}

function noticeAndHalfDays(policy: LeavePolicyDto) {
  const notice =
    policy.minimumNoticeDays > 0
      ? `Apply ${count(policy.minimumNoticeDays, 'working day')} before`
      : 'No notice needed';
  return `${notice} · ${policy.halfDayAllowed ? 'half days allowed' : 'no half days'}`;
}

const staffLabel = (policy: LeavePolicyDto) =>
  policy.appliesToAllCategories
    ? 'All staff'
    : policy.employeeCategory === 'TEACHING'
      ? 'Teaching'
      : 'Non-teaching';

function Rules({ policy }: { policy: LeavePolicyDto }) {
  const attendance = ATTENDANCE_LABEL[policy.attendanceStatus];
  return (
    <>
      {longestLeave(policy)}
      <Detail>{noticeAndHalfDays(policy)}</Detail>
      {attendance && <Detail>Attendance shows {attendance}</Detail>}
    </>
  );
}

function UnusedDays({ policy }: { policy: LeavePolicyDto }) {
  // Without a quota there is no balance, so nothing carries over or lapses.
  if (policy.annualEntitlement === null) return null;
  if (!policy.carryForwardAllowed) return <Detail>Unused days lapse</Detail>;
  return policy.carryForwardLimit === null ? (
    <Detail className="text-warning-ink">Carry-over limit not set</Detail>
  ) : (
    <Detail>
      Up to {count(policy.carryForwardLimit, 'unused day')} carry over
    </Detail>
  );
}

function Detail({
  children,
  className = 'text-muted-foreground',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <span className={`block text-xs ${className}`}>{children}</span>;
}

function CodeBadge({ code }: { code: string }) {
  const theme = getLeaveTheme(code);
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${theme.bg} ${theme.text}`}
    >
      {code}
    </span>
  );
}

function PolicyStatus({ policy }: { policy: LeavePolicyDto }) {
  return (
    <>
      <StatusBadge status={policy.active ? 'Active' : 'Inactive'} />
      {policy.approvalStatus === 'AWAITING_APPROVAL' ? (
        <StatusBadge status="Pending" label="Awaiting approval" />
      ) : (
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {policy.approvalStatus === 'APPROVED' ? 'Approved by JCET' : 'Draft'}
        </span>
      )}
    </>
  );
}

function ConfigureButton({
  policy,
  onConfigure,
}: {
  policy: LeavePolicyDto;
  onConfigure: (policy: LeavePolicyDto) => void;
}) {
  return (
    <Button
      variant="outline"
      className="sm:self-start"
      aria-label={`Configure ${policy.name}`}
      onClick={() => onConfigure(policy)}
    >
      <Pencil />
      Configure
    </Button>
  );
}

/** One row per policy: a table on wide screens, stacked rows on narrow ones. */
export function PolicyList({
  policies,
  onConfigure,
}: {
  policies: LeavePolicyDto[];
  onConfigure: (policy: LeavePolicyDto) => void;
}) {
  return (
    <>
      <ul className="divide-y border-t xl:hidden">
        {policies.map((policy) => (
          <li key={policy.id} className="flex flex-col gap-3 px-4 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <CodeBadge code={policy.code} />
                <PolicyStatus policy={policy} />
              </div>
              <h3 className="mt-2 font-medium text-balance">{policy.name}</h3>
              {policy.description && <Detail>{policy.description}</Detail>}
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
              <Fact label="Days a year">
                {daysAYear(policy)}
                <UnusedDays policy={policy} />
              </Fact>
              <Fact label="Rules" className="row-span-2">
                <Rules policy={policy} />
              </Fact>
              <Fact label="Staff">{staffLabel(policy)}</Fact>
            </dl>
            <ConfigureButton policy={policy} onConfigure={onConfigure} />
          </li>
        ))}
      </ul>

      <div className="hidden xl:block">
        <Table className="min-w-[58rem] [&_td]:py-3 [&_td]:whitespace-normal">
          <TableCaption className="sr-only">Leave policies</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className="pl-4">
                Code
              </TableHead>
              <TableHead scope="col">Policy</TableHead>
              <TableHead scope="col">Staff</TableHead>
              <TableHead scope="col">Days a year</TableHead>
              <TableHead scope="col">Rules</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col" className="sticky right-0 bg-card pr-4">
                <span className="sr-only">Configure</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {policies.map((policy) => (
              // No hover tint: it would stop at the pinned last column.
              <TableRow key={policy.id} className="hover:bg-transparent">
                <TableCell className="pl-4">
                  <CodeBadge code={policy.code} />
                </TableCell>
                <TableCell className="min-w-44 pr-4">
                  <span className="block font-medium">{policy.name}</span>
                  {policy.description && (
                    <span className="line-clamp-2 max-w-prose text-xs text-muted-foreground">
                      {policy.description}
                    </span>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap!">
                  {staffLabel(policy)}
                </TableCell>
                <TableCell className="min-w-32 tabular-nums">
                  <span
                    className={
                      policy.annualEntitlement === null ? '' : 'font-semibold'
                    }
                  >
                    {daysAYear(policy)}
                  </span>
                  <UnusedDays policy={policy} />
                </TableCell>
                <TableCell className="min-w-40">
                  <Rules policy={policy} />
                </TableCell>
                <TableCell>
                  <div className="flex flex-col items-start gap-1.5">
                    <PolicyStatus policy={policy} />
                  </div>
                </TableCell>
                <TableCell className="sticky right-0 bg-card pr-4 text-right">
                  <ConfigureButton policy={policy} onConfigure={onConfigure} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function Fact({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
