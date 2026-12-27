import { apiFetch } from './session';

export type ClassSwapStatus =
  'PENDING_PEER' | 'PENDING_HOD' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ClassSwapEntrySummary {
  id: string;
  day: string;
  startPeriod: number;
  endPeriod: number;
  semester: number;
  section: string;
  subject: { code: string; name: string };
  room: { name: string };
}

export interface ClassSwapItem {
  id: string;
  departmentId: number;
  requesterEmployeeId: string;
  peerEmployeeId: string;
  requesterDate: string;
  peerDate: string;
  reason: string;
  status: ClassSwapStatus;
  peerNote: string | null;
  hodNote: string | null;
  requesterEmployee: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  };
  peerEmployee: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  };
  requesterEntry: ClassSwapEntrySummary;
  peerEntry: ClassSwapEntrySummary;
}

export interface DepartmentSlotOption {
  id: string;
  day: string;
  startPeriod: number;
  semester: number;
  section: string;
  subject: { code: string; name: string };
  faculty: { id: string; name: string };
}

export const CLASS_SWAP_STATUS_LABELS: Record<ClassSwapStatus, string> = {
  PENDING_PEER: 'Awaiting Colleague',
  PENDING_HOD: 'Awaiting Approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

async function parseJson<T>(res: Response, fallback: string): Promise<T> {
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    message?: string;
    error?: { message?: string };
  } | null;
  if (!res.ok) {
    throw new Error(body?.error?.message ?? body?.message ?? fallback);
  }
  return body?.data as T;
}

export async function listClassSwaps(): Promise<ClassSwapItem[]> {
  const res = await apiFetch('/substitution/swaps');
  return (
    (await parseJson<ClassSwapItem[]>(res, 'Could not load class swaps.')) ?? []
  );
}

export async function listDepartmentTimetableSlots(): Promise<
  DepartmentSlotOption[]
> {
  const res = await apiFetch('/timetable/swap-options');
  return (
    (await parseJson<DepartmentSlotOption[]>(
      res,
      'Could not load department timetable.',
    )) ?? []
  );
}

export async function proposeClassSwap(input: {
  requesterEntryId: string;
  peerEntryId: string;
  requesterDate: string;
  peerDate: string;
  reason: string;
}): Promise<ClassSwapItem> {
  const res = await apiFetch('/substitution/swaps', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJson<ClassSwapItem>(res, 'Could not send swap proposal.');
}

export async function respondClassSwapPeer(
  id: string,
  accept: boolean,
): Promise<ClassSwapItem> {
  const res = await apiFetch(`/substitution/swaps/${id}/peer`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accept }),
  });
  return parseJson<ClassSwapItem>(res, 'Could not record your response.');
}

export async function reviewClassSwapHod(
  id: string,
  approve: boolean,
): Promise<ClassSwapItem> {
  const res = await apiFetch(`/substitution/swaps/${id}/review`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approve }),
  });
  return parseJson<ClassSwapItem>(res, 'Could not save HOD decision.');
}

export async function cancelClassSwap(id: string): Promise<ClassSwapItem> {
  const res = await apiFetch(`/substitution/swaps/${id}/cancel`, {
    method: 'PATCH',
  });
  return parseJson<ClassSwapItem>(res, 'Could not cancel swap request.');
}
