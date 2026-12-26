import { apiFetch } from './session';

export type CircularCategory =
  | 'ACADEMIC'
  | 'ADMINISTRATIVE'
  | 'HOLIDAY'
  | 'VTU_NOTIFICATION'
  | 'EXAMINATION'
  | 'EVENT'
  | 'URGENT';

export type CircularPriority = 'NORMAL' | 'HIGH' | 'URGENT';

export type CircularAudience =
  'ALL' | 'TEACHING_ONLY' | 'NON_TEACHING_ONLY' | 'DEPARTMENT';

export interface MobileCircular {
  id: string;
  circularNumber: string;
  title: string;
  content: string;
  category: CircularCategory;
  priority: CircularPriority;
  targetAudience: CircularAudience;
  targetDepartmentId?: number | null;
  targetDepartment?: { id: number; code: string; name: string } | null;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  isPublished: boolean;
  publishedAt: string;
  expiresAt?: string | null;
  createdById: string;
  createdBy?: {
    id: string;
    email: string;
    employee?: {
      firstName: string;
      lastName: string;
    };
  };
  hasRead?: boolean;
  readAt?: string | null;
  /** Whether this person may correct or withdraw it. */
  canManage?: boolean;
}

export interface MobileCircularCompliance {
  circular: MobileCircular;
  eligibleCount: number;
  readCount: number;
  compliancePercentage: number;
  receipts: Array<{
    id: string;
    userId: string;
    readAt: string;
    user: {
      id: string;
      email: string;
      employee?: {
        id: string;
        employeeCode: string;
        firstName: string;
        lastName: string;
        department?: { id: number; code: string; name: string };
        designation?: { id: number; name: string };
      } | null;
    };
  }>;
}

/** The server's own message for people, or `fallback`. */
async function failure(response: Response, fallback: string): Promise<Error> {
  const body = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return new Error(body?.error?.message ?? fallback);
}

/** Today in India, where the college is, as YYYY-MM-DD. */
export const campusToday = (): string =>
  new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** Why staff can no longer see a circular, or null while they can. */
export function hiddenLabel(
  circular: Pick<MobileCircular, 'isPublished' | 'expiresAt'>,
): 'Withdrawn' | 'Expired' | null {
  if (!circular.isPublished) return 'Withdrawn';
  if (!circular.expiresAt) return null;
  // It shows through its last day.
  return circular.expiresAt.slice(0, 10) < campusToday() ? 'Expired' : null;
}

export async function fetchCirculars(params?: {
  category?: string;
  priority?: string;
  targetAudience?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: MobileCircular[]; total: number }> {
  const searchParams = new URLSearchParams();
  if (params?.category) searchParams.set('category', params.category);
  if (params?.priority) searchParams.set('priority', params.priority);
  if (params?.targetAudience)
    searchParams.set('targetAudience', params.targetAudience);
  if (params?.search) searchParams.set('search', params.search);
  if (params?.page) searchParams.set('page', String(params.page));
  if (params?.pageSize) searchParams.set('pageSize', String(params.pageSize));

  const query = searchParams.toString() ? `?${searchParams.toString()}` : '';
  const response = await apiFetch(`/circulars${query}`);
  if (!response.ok) throw await failure(response, 'Could not load circulars.');
  return response.json();
}

export async function fetchCircularById(id: string): Promise<MobileCircular> {
  const response = await apiFetch(`/circulars/${id}`);
  if (!response.ok) throw await failure(response, 'Could not fetch circular.');
  const result = await response.json();
  return result.data;
}

export async function acknowledgeCircular(
  id: string,
): Promise<{ acknowledged: boolean }> {
  const response = await apiFetch(`/circulars/${id}/acknowledge`, {
    method: 'POST',
  });
  if (!response.ok)
    throw await failure(response, 'Could not acknowledge circular.');
  const result = await response.json();
  return result.data;
}

export interface CircularInput {
  title: string;
  content: string;
  category: CircularCategory;
  priority: CircularPriority;
  targetAudience: CircularAudience;
  targetDepartmentId: number | null;
  expiresAt: string | null;
}

async function saveCircular(
  path: string,
  method: 'POST' | 'PATCH',
  data: object,
): Promise<MobileCircular> {
  const response = await apiFetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok)
    throw await failure(response, 'Could not save the circular.');
  const result = await response.json();
  return result.data;
}

export function createCircular(data: CircularInput): Promise<MobileCircular> {
  return saveCircular('/circulars', 'POST', data);
}

export function updateCircular(
  id: string,
  data: Partial<CircularInput & { isPublished: boolean }>,
): Promise<MobileCircular> {
  return saveCircular(`/circulars/${id}`, 'PATCH', data);
}

export async function fetchDepartments(): Promise<
  Array<{ id: number; code: string; name: string }>
> {
  const response = await apiFetch('/departments');
  if (!response.ok)
    throw await failure(response, 'Could not load the departments.');
  const result = await response.json();
  return result.data;
}

export async function fetchCircularCompliance(
  id: string,
): Promise<MobileCircularCompliance> {
  const response = await apiFetch(`/circulars/${id}/compliance`);
  if (!response.ok)
    throw await failure(response, 'Could not fetch compliance.');
  const result = await response.json();
  return result.data;
}
