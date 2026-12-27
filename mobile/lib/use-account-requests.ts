import { useQuery } from '@tanstack/react-query';
import { listAccountRequests } from './account-requests-api';
import { useAuth } from './auth-context';
import { canDecideAccountRequests } from './roles';

/** Staff waiting for a login. The server refuses anyone else who asks. */
export function useAccountRequests() {
  const { user, accessToken } = useAuth();
  const allowed =
    canDecideAccountRequests(user) &&
    !!accessToken &&
    !accessToken.startsWith('demo-');
  const query = useQuery({
    queryKey: ['account-requests', user?.id],
    queryFn: listAccountRequests,
    enabled: allowed,
    retry: false,
  });
  return { allowed, query };
}
