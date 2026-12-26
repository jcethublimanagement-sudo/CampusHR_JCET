import { useQuery } from '@tanstack/react-query';
import { listAccountRequests } from '../api/account-requests';

/** Staff waiting for a login. Only the Principal or a Super Admin may ask for it. */
export const useAccountRequests = (enabled: boolean) =>
  useQuery({
    queryKey: ['account-requests'],
    queryFn: listAccountRequests,
    enabled,
  });
