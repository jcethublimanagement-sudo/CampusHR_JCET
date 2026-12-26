import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarDays,
  Clock,
  Wrench,
  FlaskConical,
  Plus,
  Send,
  MonitorCheck,
  ArrowUpRight,
  ClipboardCheck,
  Check,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog';
import { PunchCard } from '@/features/attendance/components/PunchCard';
import { TodayAtJcet } from './TodayAtJcet';
import { queueDetail } from './queueDetail';
import { useAssignedWorkSummary } from './useAssignedWorkSummary';
import { useLeaveWaiting } from '@/features/leave/hooks/useLeaveWaiting';
import { useCan } from '@/features/auth/hooks/useCan';
import { NotificationsPreview } from './NotificationsPreview';

interface MaintenanceTicket {
  id: string;
  lab: string;
  item: string;
  issue: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'PENDING' | 'IN_PROGRESS' | 'RESOLVED';
  loggedAt: string;
}

export function NonTeachingDashboard() {
  const can = useCan();
  const work = useAssignedWorkSummary();
  const waiting = useLeaveWaiting();

  // State for interactive lab readiness checklist
  const [checklist, setChecklist] = useState({
    upsMains: false,
    lanSwitch: false,
    workstationsBoot: false,
    projectorMic: false,
    softwareLicenses: false,
    fireExtinguisher: false,
    doorLocks: false,
  });

  // State for maintenance tickets
  const [tickets, setTickets] = useState<MaintenanceTicket[]>([]);
  const [ticketModalOpen, setTicketModalOpen] = useState(false);
  const [newLab, setNewLab] = useState('');
  const [newItem, setNewItem] = useState('');
  const [newIssue, setNewIssue] = useState('');
  const [newPriority, setNewPriority] = useState<'HIGH' | 'MEDIUM' | 'LOW'>(
    'MEDIUM',
  );

  function toggleCheck(key: keyof typeof checklist) {
    setChecklist((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      toast.success(
        next[key]
          ? 'Marked complete in this session.'
          : 'Marked pending in this session.',
      );
      return next;
    });
  }

  function handleLogTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!newLab.trim() || !newItem.trim() || !newIssue.trim()) {
      toast.error('Enter the laboratory, equipment name and issue.');
      return;
    }

    const created: MaintenanceTicket = {
      id: `TKT-${crypto.randomUUID().slice(0, 8)}`,
      lab: newLab.trim(),
      item: newItem.trim(),
      issue: newIssue.trim(),
      priority: newPriority,
      status: 'PENDING',
      loggedAt: 'Just now',
    };

    setTickets((prev) => [created, ...prev]);
    toast.success(
      `Maintenance ticket ${created.id} added to this session’s drafts.`,
    );
    setNewLab('');
    setNewItem('');
    setNewIssue('');
    setNewPriority('MEDIUM');
    setTicketModalOpen(false);
  }

  const verifiedTasksCount = Object.values(checklist).filter(Boolean).length;
  const totalTasks = Object.keys(checklist).length;

  return (
    <div className="space-y-6">
      <TodayAtJcet
        context="Staff services · JCET Hubballi"
        items={[
          {
            label: 'Assigned responsibilities',
            detail: queueDetail(
              work.count,
              work.isPending,
              work.isError,
              'to complete',
            ),
            href: '/work-assignments',
            permission: 'work_assignment.read',
            primary: true,
          },
          {
            label: 'Leave to decide as Acting HOD',
            detail: queueDetail(
              waiting.data?.length,
              waiting.isPending,
              waiting.isError,
              'waiting',
            ),
            href: '/leave',
            permission: 'leave.approve',
          },
          {
            label: 'Your attendance',
            detail: 'Record or review your attendance',
            href: '/attendance',
            permission: 'attendance.read',
          },
          {
            label: 'Campus announcements',
            detail: 'Read published circulars and notices',
            href: '/circulars',
            permission: 'circular.read',
          },
          {
            label: 'Your leave',
            detail: 'Review balances and requests',
            href: '/leave?tab=mine',
            permission: 'leave.read',
          },
        ]}
      />

      {/* 2. Web Attendance Punch Card */}
      <PunchCard />

      {/* 4. Core Middle Section: Lab Duties vs Lab Readiness Protocol */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Lab duty schedule */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <Card className="flex flex-col h-full shadow-xs">
            <CardHeader className="pb-3 border-b border-border/40">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <FlaskConical className="h-4 w-4 text-primary" />
                    <h3 className="font-semibold text-foreground text-base">
                      Lab duty schedule
                    </h3>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Laboratory practical sessions, machine setup & faculty
                    support allocations
                  </p>
                </div>
                <Badge variant="outline" className="font-medium text-xs">
                  Schedule unavailable
                </Badge>
              </div>
            </CardHeader>

            <CardContent>
              <p className="text-sm text-muted-foreground">
                Lab schedules are unavailable in CampusHR.
              </p>
              {can('work_assignment.read') && (
                <Button asChild variant="link" className="px-0">
                  <Link to="/work-assignments">
                    Open assigned responsibilities
                  </Link>
                </Button>
              )}
            </CardContent>

            <CardFooter className="mt-auto pt-3 border-t border-border/40 flex items-center justify-between">
              <Button asChild variant="link" className="px-0 text-xs">
                <Link to="/attendance">
                  Verify Attendance Logs
                  <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                </Link>
              </Button>
            </CardFooter>
          </Card>
        </div>

        {/* Right Column: Lab Readiness & Maintenance Tracker */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          {/* Daily Attender Protocol Card */}
          <Card className="shadow-xs">
            <CardHeader className="pb-3 border-b border-border/40">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <ClipboardCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="font-semibold text-foreground text-sm">
                      Daily Lab Readiness Protocol
                    </h3>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Mandatory equipment & safety checklist
                  </p>
                </div>
                <Badge
                  variant={
                    verifiedTasksCount === totalTasks ? 'default' : 'secondary'
                  }
                  className="text-xs font-semibold"
                >
                  {verifiedTasksCount} / {totalTasks} completed in this session
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="pt-3 space-y-2.5">
              {[
                {
                  key: 'upsMains',
                  title: 'UPS Inverter & Electrical Mains',
                  desc: 'Main distribution breaker verified with stable input voltage',
                },
                {
                  key: 'lanSwitch',
                  title: 'LAN Rack Switch & Fiber Gateway',
                  desc: 'Cisco 48-port switch online, DHCP link operational',
                },
                {
                  key: 'workstationsBoot',
                  title: '36 Workstation Terminals Boot Check',
                  desc: 'Dual-boot GRUB / Ubuntu 22.04 LTS verified on student nodes',
                },
                {
                  key: 'projectorMic',
                  title: 'Ceiling Projector & Wireless Audio Mic',
                  desc: 'HDMI projection tested, audio system battery charged',
                },
                {
                  key: 'softwareLicenses',
                  title: 'Software & Compiler Tools Readiness',
                  desc: 'GCC, Python 3.12, VS Code & Oracle VM installed',
                },
                {
                  key: 'fireExtinguisher',
                  title: 'CO2 Fire Extinguisher & First-Aid',
                  desc: 'Safety inspection seal intact at entrance corridor',
                },
                {
                  key: 'doorLocks',
                  title: 'Evening Terminal Lock & Room Security',
                  desc: 'Confirm all student pods logged out and windows secured',
                },
              ].map((item) => {
                const checked = checklist[item.key as keyof typeof checklist];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      toggleCheck(item.key as keyof typeof checklist)
                    }
                    className={`w-full text-left p-2.5 rounded-lg border transition-all flex items-start gap-3 ${
                      checked
                        ? 'bg-emerald-500/5 border-emerald-500/20 text-foreground'
                        : 'bg-muted/30 border-border hover:bg-muted/60 text-muted-foreground'
                    }`}
                  >
                    <div
                      className={`mt-0.5 h-4 w-4 rounded flex items-center justify-center shrink-0 transition-colors ${
                        checked
                          ? 'bg-emerald-600 text-white'
                          : 'border border-muted-foreground/40'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3 stroke-[3]" />}
                    </div>
                    <div className="space-y-0.5 flex-1 min-w-0">
                      <p
                        className={`text-xs font-semibold ${
                          checked ? 'text-foreground' : 'text-foreground/80'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {item.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {/* Maintenance & Repair Log Card */}
          <Card className="shadow-xs">
            <CardHeader className="pb-3 border-b border-border/40">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Wrench className="h-4 w-4 text-primary" />
                    <h3 className="font-semibold text-foreground text-sm">
                      Lab Equipment Maintenance
                    </h3>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Report hardware breakdowns and track technician repairs
                  </p>
                </div>
                <Dialog
                  open={ticketModalOpen}
                  onOpenChange={setTicketModalOpen}
                >
                  <DialogTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Log Issue
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-md">
                    <form onSubmit={handleLogTicket}>
                      <DialogHeader>
                        <DialogTitle>
                          Log Equipment / Lab Maintenance Ticket
                        </DialogTitle>
                        <DialogDescription>
                          Save an equipment issue as a draft for this session.
                        </DialogDescription>
                      </DialogHeader>

                      <div className="space-y-4 py-4">
                        <div className="space-y-1.5">
                          <Label htmlFor="ticket-lab">Laboratory Venue</Label>
                          <Input
                            id="ticket-lab"
                            value={newLab}
                            onChange={(event) => setNewLab(event.target.value)}
                            required
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="ticket-item">
                            Equipment / Asset Tag
                          </Label>
                          <Input
                            id="ticket-item"
                            placeholder="e.g. Node-22 PC, Projector HDMI, Switch Port 18"
                            value={newItem}
                            onChange={(e) => setNewItem(e.target.value)}
                            required
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="ticket-priority">
                            Urgency / Impact
                          </Label>
                          <Select
                            value={newPriority}
                            onValueChange={(val) =>
                              setNewPriority(val as 'HIGH' | 'MEDIUM' | 'LOW')
                            }
                          >
                            <SelectTrigger id="ticket-priority">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="HIGH">
                                High (Blocks Student Practical)
                              </SelectItem>
                              <SelectItem value="MEDIUM">
                                Medium (Degraded Function)
                              </SelectItem>
                              <SelectItem value="LOW">
                                Low (Minor / Preventive)
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="ticket-issue">
                            Issue Description
                          </Label>
                          <Input
                            id="ticket-issue"
                            placeholder="Describe symptoms, error beep, or damaged part..."
                            value={newIssue}
                            onChange={(e) => setNewIssue(e.target.value)}
                            required
                          />
                        </div>
                      </div>

                      <DialogFooter>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setTicketModalOpen(false)}
                        >
                          Cancel
                        </Button>
                        <Button type="submit" variant="accent">
                          <Send className="mr-1.5 h-3.5 w-3.5" />
                          Save draft
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>

            <CardContent className="pt-3 space-y-3">
              {tickets.map((ticket) => (
                <div
                  key={ticket.id}
                  className="p-3 rounded-lg border bg-card/60 shadow-2xs space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-foreground flex items-center gap-1.5">
                      <MonitorCheck className="h-3.5 w-3.5 text-muted-foreground" />
                      {ticket.item} · {ticket.lab}
                    </span>
                    <Badge
                      variant={
                        ticket.status === 'RESOLVED'
                          ? 'secondary'
                          : ticket.priority === 'HIGH'
                            ? 'destructive'
                            : 'outline'
                      }
                      className="text-[10px] font-semibold"
                    >
                      {ticket.status === 'RESOLVED'
                        ? 'Resolved'
                        : ticket.status === 'IN_PROGRESS'
                          ? 'In Repair'
                          : 'Pending'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {ticket.issue}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground/80 pt-1">
                    <span>Ticket: {ticket.id}</span>
                    <span>{ticket.loggedAt}</span>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 5. Lower Section: Quick Services & Notifications */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <Card className="h-full shadow-xs">
            <CardHeader className="pb-3 border-b border-border/40">
              <h3 className="font-semibold text-foreground text-sm">
                Staff Quick Actions & Self-Service
              </h3>
              <p className="text-xs text-muted-foreground">
                Direct shortcuts for leave requests, document submissions, and
                campus services
              </p>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Button
                asChild
                variant="outline"
                className="h-auto p-3 flex-col items-start gap-1"
              >
                <Link to="/leave">
                  <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
                    <CalendarDays className="h-4 w-4 text-primary" />
                    Apply for Leave
                  </div>
                  <span className="text-[11px] text-muted-foreground font-normal">
                    Submit casual or medical leave for HOD sign-off
                  </span>
                </Link>
              </Button>

              <Button
                asChild
                variant="outline"
                className="h-auto p-3 flex-col items-start gap-1"
              >
                <Link to="/attendance">
                  <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
                    <Clock className="h-4 w-4 text-emerald-600" />
                    Attendance Correction
                  </div>
                  <span className="text-[11px] text-muted-foreground font-normal">
                    Request punch correction or regularize miss
                  </span>
                </Link>
              </Button>

              <Button
                variant="outline"
                className="h-auto p-3 flex-col items-start gap-1"
                onClick={() => setTicketModalOpen(true)}
              >
                <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
                  <Wrench className="h-4 w-4 text-amber-600" />
                  Report Equipment Fault
                </div>
                <span className="text-[11px] text-muted-foreground font-normal">
                  Log hardware or facility maintenance ticket
                </span>
              </Button>
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-6">
          <NotificationsPreview />
        </div>
      </div>
    </div>
  );
}
