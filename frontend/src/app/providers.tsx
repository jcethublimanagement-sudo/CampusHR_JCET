import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { motionTiming } from '@/lib/motion';
import { ApiError } from '@/services/api';
import { SessionProvider } from '@/features/auth/SessionProvider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';

const MAX_RETRIES = 2;
const isRefusal = (error: Error) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Asking again cannot change a refusal, such as 403 or 404.
      retry: (failures, error) => failures < MAX_RETRIES && !isRefusal(error),
    },
  },
});

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MotionConfig
          reducedMotion="user"
          transition={{ duration: motionTiming.duration, ease: 'easeOut' }}
        >
          <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
          <Toaster position="bottom-right" closeButton />
        </MotionConfig>
      </SessionProvider>
    </QueryClientProvider>
  );
}
