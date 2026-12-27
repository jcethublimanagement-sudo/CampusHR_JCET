import { StatusBadge, type Status } from '@/components/shared/StatusBadge';
import { ATTENDANCE_STATUS_MAP, type DayStatusKey } from '../api/attendance';

const BADGE: Record<DayStatusKey, Status> = {
  PRESENT: 'Present',
  LATE: 'Late',
  HALF_DAY: 'Half Day',
  ON_LEAVE: 'On Leave',
  ABSENT: 'Absent',
  ON_DUTY: 'Present',
  NOT_PUNCHED: 'Pending',
};

export function AttendanceStatusBadge({ status }: { status: DayStatusKey }) {
  return (
    <StatusBadge status={BADGE[status]} label={ATTENDANCE_STATUS_MAP[status]} />
  );
}
