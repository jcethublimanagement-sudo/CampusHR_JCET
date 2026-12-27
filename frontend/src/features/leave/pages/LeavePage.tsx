import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { CalendarClock } from 'lucide-react';
import { useScope } from '@/features/auth/hooks/useCan';
import { useLeaveWaiting } from '../hooks/useLeaveWaiting';
import { LeaveCalendar } from '../components/LeaveCalendar';
import { thisMonth } from '../utils/leave';
import { LeaveRequestDrawer } from '../components/LeaveRequestDrawer';
import { LeaveTypesPanel } from '../components/LeaveTypesPanel';
import { MyLeave } from '../components/MyLeave';
import { RequestsPanel, type RequestsView } from '../components/RequestsPanel';
import { LeaveRolloverModal } from '../components/LeaveRolloverModal';

type Tab = 'mine' | 'requests' | 'calendar' | 'types';

export default function LeavePage() {
  const scopeOf = useScope();
  const [params, setParams] = useSearchParams();
  const [rolloverOpen, setRolloverOpen] = useState(false);
  const canApply = scopeOf('leave.apply') !== undefined;
  const canDecide = scopeOf('leave.approve') !== undefined;
  const readScope = scopeOf('leave.read');
  const canSeeOthers =
    canDecide || readScope === 'all' || readScope === 'department';
  const canManageTypes = scopeOf('leave_type.manage') !== undefined;

  const waiting = useLeaveWaiting();
  const tabs = [
    ...(canApply ? (['mine'] as const) : []),
    ...(canSeeOthers ? (['requests'] as const) : []),
    ...(readScope ? (['calendar'] as const) : []),
    ...(canManageTypes ? (['types'] as const) : []),
  ];
  // Approvers land on requests; everyone else on their own leave.
  const fallback: Tab = canSeeOthers ? 'requests' : (tabs[0] ?? 'mine');
  const tab = tabs.find((item) => item === params.get('tab')) ?? fallback;
  const view =
    (params.get('show') as RequestsView | null) ??
    (canDecide ? 'MINE_TO_DECIDE' : 'PENDING');
  const openId = params.get('request');
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '')
    ? params.get('month')!
    : thisMonth();

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  const open = (request: { id: string }) => update({ request: request.id });

  return (
    <PageTransition>
      <PageHeader
        title="Leave management"
        description="Apply for leave, follow each approval step, and decide requests waiting for you."
        action={
          canSeeOthers && (
            <Button
              variant="outline"
              onClick={() => setRolloverOpen(true)}
              className="border-violet-600/30 text-violet-700 hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-950/40"
            >
              <CalendarClock className="mr-2 h-4 w-4 text-violet-600" />
              Year-End Rollover
            </Button>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={(value) => update({ tab: value, apply: null })}
      >
        {tabs.length > 1 && (
          <TabsList className="leave-tabs mb-4">
            {canApply && <TabsTrigger value="mine">My leave</TabsTrigger>}
            {canSeeOthers && (
              <TabsTrigger value="requests">
                Requests
                {waiting.data?.length ? (
                  <span className="ml-1.5 rounded-full bg-primary px-1.5 text-xs text-primary-foreground tabular-nums">
                    {waiting.data.length}
                    <span className="sr-only"> waiting for you</span>
                  </span>
                ) : null}
              </TabsTrigger>
            )}
            {readScope && <TabsTrigger value="calendar">Calendar</TabsTrigger>}
            {canManageTypes && (
              <TabsTrigger value="types">Leave types</TabsTrigger>
            )}
          </TabsList>
        )}
        {canApply && (
          <TabsContent value="mine">
            <MyLeave
              onOpen={open}
              applying={params.get('apply') === '1'}
              onApplyChange={(next) => update({ apply: next ? '1' : null })}
            />
          </TabsContent>
        )}
        {canSeeOthers && (
          <TabsContent value="requests">
            <RequestsPanel
              view={view}
              onViewChange={(next) => update({ show: next })}
              canDecide={canDecide}
              onOpen={open}
            />
          </TabsContent>
        )}
        {readScope && (
          <TabsContent value="calendar">
            <LeaveCalendar
              month={month}
              onMonthChange={(next) => update({ month: next })}
              onOpen={open}
            />
          </TabsContent>
        )}
        {canManageTypes && (
          <TabsContent value="types">
            <LeaveTypesPanel />
          </TabsContent>
        )}
      </Tabs>
      <LeaveRequestDrawer
        requestId={openId}
        onClose={() => update({ request: null })}
      />
      {canSeeOthers && (
        <LeaveRolloverModal
          open={rolloverOpen}
          onOpenChange={setRolloverOpen}
          canFinalize={scopeOf('leave_type.manage') === 'all'}
        />
      )}
    </PageTransition>
  );
}
