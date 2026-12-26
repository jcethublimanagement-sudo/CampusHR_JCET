import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { initialSettings, type AppSettings } from '@/data/mock/settings';
import {
  getInstitutionSettings,
  saveInstitutionSettings,
} from '../api/settings';
import { ApiError } from '@/services/api';
import {
  Building2,
  Clock,
  Bell,
  Save,
  Sun,
  Moon,
  LoaderCircle,
} from 'lucide-react';
import { toast } from 'sonner';

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['institution-settings'],
    queryFn: getInstitutionSettings,
  });
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const settings = draft ?? query.data?.data ?? initialSettings;
  const setSettings = (next: AppSettings) => setDraft(next);
  const [appearance, setAppearance] = useState<'light' | 'dark'>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );

  const saveMutation = useMutation({
    mutationFn: (next: AppSettings) => saveInstitutionSettings(next),
    onSuccess: (res) => {
      queryClient.setQueryData(['institution-settings'], res);
      setDraft(null);
      toast.success('Institutional settings saved to CampusHR.');
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiError
          ? err.message
          : 'Could not save institutional settings.',
      );
    },
  });

  function applyAppearance(next: 'light' | 'dark') {
    setAppearance(next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="color-scheme"]',
    );
    if (meta) meta.content = next;
    try {
      localStorage.setItem('campushr-color-scheme', next);
    } catch {
      // Ignore storage blocks
    }
  }

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    saveMutation.mutate(settings);
  }

  return (
    <PageTransition>
      <PageHeader
        title="Settings & Institutional Rules"
        description="Configure academic parameters, VTU workload thresholds, and system preferences."
      />

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {query.isError && !query.data && (
          <p role="alert" className="text-sm text-destructive">
            Could not load the saved settings. Reload the page before making
            changes.
          </p>
        )}
        {query.data?.updatedAt && (
          <p className="text-xs text-muted-foreground">
            Last saved: {new Date(query.data.updatedAt).toLocaleString('en-IN')}
          </p>
        )}
        {/* Section 0: Apple Appearance Mode */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              {appearance === 'dark' ? (
                <Moon className="h-4 w-4 text-primary" />
              ) : (
                <Sun className="h-4 w-4 text-primary" />
              )}
              <CardTitle className="text-base">Appearance</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Switch between Apple Light and Dark appearance modes for this
              browser.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant={appearance === 'light' ? 'default' : 'outline'}
              onClick={() => applyAppearance('light')}
            >
              <Sun className="h-4 w-4" />
              Light Appearance
            </Button>
            <Button
              type="button"
              variant={appearance === 'dark' ? 'default' : 'outline'}
              onClick={() => applyAppearance('dark')}
            >
              <Moon className="h-4 w-4" />
              Dark Appearance
            </Button>
          </CardContent>
        </Card>

        {/* Section 1: General Campus Configuration */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">
                General Institution Settings
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              Affiliation parameters and active academic calendar period.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="settings-field-1" className="text-xs">
                College Name
              </Label>
              <Input
                id="settings-field-1"
                value={settings.general.collegeName}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    general: {
                      ...settings.general,
                      collegeName: e.target.value,
                    },
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-field-2" className="text-xs">
                Campus Location
              </Label>
              <Input
                id="settings-field-2"
                value={settings.general.campusLocation}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    general: {
                      ...settings.general,
                      campusLocation: e.target.value,
                    },
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-field-3" className="text-xs">
                University Affiliation
              </Label>
              <Input
                id="settings-field-3"
                value={settings.general.affiliation}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    general: {
                      ...settings.general,
                      affiliation: e.target.value,
                    },
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-field-4" className="text-xs">
                Academic Year & Semester
              </Label>
              <Input
                id="settings-field-4"
                value={`${settings.general.academicYear} · ${settings.general.currentSemester}`}
                readOnly
                className="bg-muted/40 font-mono text-xs"
              />
            </div>
          </CardContent>
        </Card>

        {/* Section 2: HR Rules & Workload Limits */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">
                HR Rules & VTU Workload Thresholds
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              Weekly teaching hour maximums governing the Smart Substitution
              engine.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="settings-field-5" className="text-xs">
                Assistant Professor Cap
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="settings-field-5"
                  type="number"
                  value={settings.hrRules.workloadAssistantProf}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      hrRules: {
                        ...settings.hrRules,
                        workloadAssistantProf: Number(e.target.value),
                      },
                    })
                  }
                  className="font-mono text-xs"
                />
                <span className="text-xs text-muted-foreground">hrs/wk</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settings-field-6" className="text-xs">
                Associate Professor Cap
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="settings-field-6"
                  type="number"
                  value={settings.hrRules.workloadAssociateProf}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      hrRules: {
                        ...settings.hrRules,
                        workloadAssociateProf: Number(e.target.value),
                      },
                    })
                  }
                  className="font-mono text-xs"
                />
                <span className="text-xs text-muted-foreground">hrs/wk</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settings-field-7" className="text-xs">
                Professor & HOD Cap
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="settings-field-7"
                  type="number"
                  value={settings.hrRules.workloadProfessor}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      hrRules: {
                        ...settings.hrRules,
                        workloadProfessor: Number(e.target.value),
                      },
                    })
                  }
                  className="font-mono text-xs"
                />
                <span className="text-xs text-muted-foreground">hrs/wk</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Section 3: Notification Preferences */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">
                Notification Delivery Channels
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              Delivery preferences for leave requests, substitution allocations,
              and circulars.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label
                  className="text-xs font-semibold cursor-pointer"
                  htmlFor="email-notif"
                >
                  Email Notifications
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Email people about leave and on-duty requests and decisions,
                  substitute classes and urgent circulars.
                </p>
              </div>
              <Checkbox
                id="email-notif"
                checked={settings.notifications.emailAlerts}
                onCheckedChange={(checked) =>
                  setSettings({
                    ...settings,
                    notifications: {
                      ...settings.notifications,
                      emailAlerts: Boolean(checked),
                    },
                  })
                }
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label
                  className="text-xs font-semibold cursor-pointer"
                  htmlFor="inapp-notif"
                >
                  In-App Notification Alerts
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Display live badge updates and activity logs in the Topbar
                  bell dropdown and mobile inbox.
                </p>
              </div>
              <Checkbox
                id="inapp-notif"
                checked={settings.notifications.inAppNotifications}
                onCheckedChange={(checked) =>
                  setSettings({
                    ...settings,
                    notifications: {
                      ...settings.notifications,
                      inAppNotifications: Boolean(checked),
                    },
                  })
                }
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3 pt-2">
          <Button
            type="submit"
            disabled={saveMutation.isPending || !query.data}
            className="gap-2"
          >
            {saveMutation.isPending ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Save Institutional Settings
          </Button>
        </div>
      </form>
    </PageTransition>
  );
}
