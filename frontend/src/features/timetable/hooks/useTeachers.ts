import { useQuery } from '@tanstack/react-query';
import { listEmployees } from '@/features/employees/api/employees';

/** Active teaching staff of one department. */
export function useTeachers(departmentId: number | undefined, enabled = true) {
  return useQuery({
    queryKey: ['employees', { departmentId, category: 'TEACHING' }],
    queryFn: () =>
      listEmployees({
        departmentId,
        category: 'TEACHING',
        status: 'ACTIVE',
        page: 1,
        pageSize: 100,
      }),
    enabled: enabled && departmentId !== undefined,
  });
}
