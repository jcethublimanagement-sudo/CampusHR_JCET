import {
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { showAtOnce } from '@/lib/optimistic';
import { ApiError } from '@/services/api';
import {
  markAllRead,
  markRead,
  type Notification,
  type NotificationPage,
} from '../api/notifications';

const failed = (
  error: unknown,
  _input: unknown,
  undo: (() => void) | undefined,
) => {
  undo?.();
  toast.error(
    error instanceof ApiError
      ? error.message
      : 'Couldn’t update notifications.',
  );
};

/** Shows one notification, or every one, as read. Returns the undo. */
async function showRead(queryClient: QueryClient, id?: string) {
  const readAt = new Date().toISOString();
  const page = (shown: NotificationPage): NotificationPage => ({
    ...shown,
    data: shown.data.map((item) =>
      id === undefined || item.id === id
        ? { ...item, readAt: item.readAt ?? readAt }
        : item,
    ),
  });
  const undos = await Promise.all([
    showAtOnce<number>(queryClient, ['notifications', 'unread'], (count) =>
      id === undefined ? 0 : Math.max(0, count - 1),
    ),
    showAtOnce(queryClient, ['notifications', 'latest'], page),
    showAtOnce<InfiniteData<NotificationPage>>(
      queryClient,
      ['notifications', 'all'],
      (shown) => ({ ...shown, pages: shown.pages.map(page) }),
    ),
  ]);
  return () => undos.forEach((undo) => undo());
}

/** Open a notification (marking it read) or mark everything read. */
export function useNotificationActions() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const read = useMutation({
    mutationFn: markRead,
    onMutate: (id) => showRead(queryClient, id),
    onError: failed,
    onSettled: refresh,
  });
  const readAll = useMutation({
    mutationFn: markAllRead,
    onMutate: () => showRead(queryClient),
    onError: failed,
    onSettled: refresh,
  });

  return {
    open(notification: Notification) {
      if (!notification.readAt) read.mutate(notification.id);
      if (notification.link) navigate(notification.link);
    },
    readAll: () => readAll.mutate(),
    readingAll: readAll.isPending,
  };
}
