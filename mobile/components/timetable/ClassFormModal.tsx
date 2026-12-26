import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import { z } from 'zod';
import { Alert } from '../../lib/dialogs';
import { apiFetch, type AuthUser } from '../../lib/session';
import { theme } from '../../lib/theme';
import {
  getPeriods,
  type DayOfWeek,
  type TimetableEntryDto,
} from '../../lib/timetable-api';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Input } from '../ui/Input';

const DAYS: Record<DayOfWeek, string> = {
  MON: 'Monday',
  TUE: 'Tuesday',
  WED: 'Wednesday',
  THU: 'Thursday',
  FRI: 'Friday',
  SAT: 'Saturday',
};
const SEMESTERS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const SECTIONS = ['A', 'B', 'C', 'D'];

const listOf = async <T extends z.ZodType>(path: string, schema: T) =>
  z.object({ data: z.array(schema) }).parse(await (await apiFetch(path)).json())
    .data;
const departmentSchema = z.object({ id: z.number(), name: z.string() });
const subjectSchema = z.object({
  id: z.number(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(['THEORY', 'LAB']),
});
const roomSchema = z.object({
  id: z.number(),
  name: z.string(),
  kind: z.enum(['CLASSROOM', 'LAB']),
});

interface Option {
  value: string;
  label: string;
}

/** One labelled choice that opens its options in place. */
function Choice({
  label,
  value,
  options,
  placeholder = 'Choose',
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const shown =
    options.find((option) => option.value === value)?.label ?? placeholder;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Button
        variant="outline"
        fullWidth
        disabled={disabled || options.length === 0}
        accessibilityLabel={`${label}: ${shown}. ${open ? 'Hide' : 'Show'} options`}
        onPress={() => setOpen(!open)}
      >
        {shown}
      </Button>
      {open &&
        options.map((option) => (
          <Button
            key={option.value}
            variant={option.value === value ? 'secondary' : 'text'}
            fullWidth
            onPress={() => {
              onChange(option.value);
              setOpen(false);
            }}
          >
            {option.label}
          </Button>
        ))}
    </View>
  );
}

/** Adds, changes or removes one of the signed-in teacher's own classes. */
export function ClassFormModal({
  user,
  token,
  day: startDay,
  entry,
  onClose,
  onSaved,
}: {
  user: AuthUser;
  token: string | null;
  day: DayOfWeek;
  entry?: TimetableEntryDto;
  onClose: () => void;
  onSaved: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const [departmentId, setDepartmentId] = useState(
    String(entry?.department.id ?? user.departmentId ?? ''),
  );
  const [semester, setSemester] = useState(entry ? String(entry.semester) : '');
  const [section, setSection] = useState(entry?.section ?? '');
  const [subjectId, setSubjectId] = useState(
    entry ? String(entry.subject.id) : '',
  );
  const [roomId, setRoomId] = useState(entry ? String(entry.room.id) : '');
  const [batch, setBatch] = useState(entry?.batch ?? '');
  const [day, setDay] = useState<DayOfWeek>(entry?.day ?? startDay);
  const [start, setStart] = useState(String(entry?.startPeriod ?? 1));
  const [end, setEnd] = useState(String(entry?.endPeriod ?? 1));
  const [missing, setMissing] = useState(false);

  // An HOD changes only their own department's classes.
  const isOwnScope = user.permissions.includes('timetable.manage.own');
  const isAllScope = user.permissions.includes('timetable.manage.all');
  const departments = useQuery({
    queryKey: ['timetable-departments'],
    queryFn: () => listOf('/departments', departmentSchema),
  });
  const subjects = useQuery({
    queryKey: ['timetable-subjects', departmentId, semester],
    queryFn: () =>
      listOf(
        `/timetable/subjects?departmentId=${departmentId}&semester=${semester}`,
        subjectSchema,
      ),
    enabled: !!departmentId && !!semester,
  });
  const rooms = useQuery({
    queryKey: ['timetable-rooms'],
    queryFn: () => listOf('/timetable/rooms', roomSchema),
  });
  const periods = useQuery({
    queryKey: ['timetable-periods'],
    queryFn: () => getPeriods(token),
  });
  const lists = [departments, subjects, rooms, periods];
  const loadError = lists.find((query) => query.isError);

  const save = useMutation({
    mutationFn: () =>
      apiFetch(
        entry ? `/timetable/entries/${entry.id}` : '/timetable/entries',
        {
          method: entry ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            departmentId: Number(departmentId),
            semester: Number(semester),
            section,
            batch: batch.trim() || null,
            subjectId: Number(subjectId),
            facultyId: user.employeeId,
            roomId: Number(roomId),
            day,
            startPeriod: Number(start),
            endPeriod: Number(end),
          }),
        },
      ),
    onSuccess: onSaved,
  });
  const remove = useMutation({
    mutationFn: () =>
      apiFetch(`/timetable/entries/${entry!.id}`, { method: 'DELETE' }),
    onSuccess: onSaved,
  });
  const working = save.isPending || remove.isPending;
  const error = save.error ?? remove.error;

  const isLab =
    subjects.data?.find((row) => String(row.id) === subjectId)?.kind === 'LAB';
  const periodOptions = (periods.data ?? []).map((period) => ({
    value: String(period.number),
    label: `Period ${period.number} · ${period.startTime}–${period.endTime}`,
  }));
  const incomplete =
    !departmentId || !semester || !section || !subjectId || !roomId;

  return (
    <Modal
      visible
      presentationStyle="fullScreen"
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={() => {
        if (!working) onClose();
      }}
    >
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <SafeAreaView style={styles.screen}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.screen}
          >
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>
                {entry ? `Edit ${entry.subject.code}` : 'Add class'}
              </Text>
              <Button
                variant="text"
                accessibilityLabel="Close class form"
                disabled={working}
                onPress={onClose}
              >
                <Icon name="close" />
              </Button>
            </View>
            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.hint}>
                You are the teacher of this class.
              </Text>
              <Choice
                label="Department"
                value={departmentId}
                disabled={!isOwnScope && !isAllScope}
                options={(departments.data ?? []).map((row) => ({
                  value: String(row.id),
                  label: row.name,
                }))}
                onChange={(value) => {
                  setDepartmentId(value);
                  setSubjectId('');
                }}
              />
              <Choice
                label="Semester"
                value={semester}
                options={SEMESTERS.map((value) => ({
                  value,
                  label: `Semester ${value}`,
                }))}
                onChange={(value) => {
                  setSemester(value);
                  setSubjectId('');
                }}
              />
              <Choice
                label="Section"
                value={section}
                options={[
                  ...new Set([...SECTIONS, ...(entry ? [entry.section] : [])]),
                ].map((value) => ({ value, label: `Section ${value}` }))}
                onChange={setSection}
              />
              <Choice
                label="Subject"
                value={subjectId}
                placeholder={
                  !departmentId || !semester
                    ? 'Choose the semester first'
                    : subjects.isPending
                      ? 'Loading…'
                      : subjects.data?.length === 0
                        ? 'No subjects yet'
                        : 'Choose'
                }
                options={(subjects.data ?? []).map((row) => ({
                  value: String(row.id),
                  label: `${row.code} · ${row.name}${row.kind === 'LAB' ? ' (lab)' : ''}`,
                }))}
                onChange={setSubjectId}
              />
              <Choice
                label="Room"
                value={roomId}
                placeholder={rooms.isPending ? 'Loading…' : 'Choose'}
                options={(rooms.data ?? [])
                  .filter((room) => !isLab || room.kind === 'LAB')
                  .map((room) => ({
                    value: String(room.id),
                    label: `${room.name}${room.kind === 'LAB' ? ' (lab)' : ''}`,
                  }))}
                onChange={setRoomId}
              />
              <Text style={styles.hint}>
                Subject or room not listed? Ask your HOD or an admin to add it.
              </Text>
              <Input
                label="Lab batch (optional)"
                placeholder="e.g. A1"
                autoCapitalize="characters"
                maxLength={4}
                value={batch}
                onChangeText={setBatch}
              />
              <Choice
                label="Day"
                value={day}
                options={Object.entries(DAYS).map(([value, label]) => ({
                  value,
                  label,
                }))}
                onChange={(value) => setDay(value as DayOfWeek)}
              />
              <Choice
                label="From"
                value={start}
                options={periodOptions}
                onChange={(value) => {
                  setStart(value);
                  if (Number(end) < Number(value)) setEnd(value);
                }}
              />
              <Choice
                label="To"
                value={end}
                options={periodOptions.filter(
                  (option) => Number(option.value) >= Number(start),
                )}
                onChange={setEnd}
              />
              {!!loadError && (
                <View style={styles.field}>
                  <Text accessibilityRole="alert" style={styles.error}>
                    Could not load the choices.
                  </Text>
                  <Button
                    variant="outline"
                    onPress={() => {
                      for (const query of lists) {
                        if (query.isError) void query.refetch();
                      }
                    }}
                  >
                    Try again
                  </Button>
                </View>
              )}
              {missing && incomplete && (
                <Text accessibilityRole="alert" style={styles.error}>
                  Choose the department, semester, section, subject and room.
                </Text>
              )}
              {!!error && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {error.message}
                </Text>
              )}
              <Button
                fullWidth
                loading={save.isPending}
                disabled={working}
                onPress={() => {
                  if (incomplete) {
                    setMissing(true);
                    return;
                  }
                  remove.reset();
                  save.mutate();
                }}
              >
                {entry ? 'Save' : 'Add class'}
              </Button>
              {!!entry && (
                <Button
                  variant="danger"
                  fullWidth
                  loading={remove.isPending}
                  disabled={working}
                  onPress={() =>
                    Alert.alert(
                      'Remove this class?',
                      `${entry.subject.code} on ${DAYS[entry.day]} leaves your timetable.`,
                      [
                        { text: 'Keep class', style: 'cancel' },
                        {
                          text: 'Remove class',
                          style: 'destructive',
                          onPress: () => {
                            save.reset();
                            remove.mutate();
                          },
                        },
                      ],
                    )
                  }
                >
                  Remove class
                </Button>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.surface },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.page,
  },
  title: { fontSize: 20, fontWeight: '700', color: theme.colors.foreground },
  content: {
    width: '100%',
    maxWidth: theme.sizes.contentMax,
    alignSelf: 'center',
    padding: theme.spacing.page,
    paddingBottom: theme.spacing.xl,
    gap: theme.spacing.lg,
  },
  field: { gap: theme.spacing.sm },
  label: {
    fontSize: theme.typography.label,
    fontWeight: '600',
    color: theme.colors.foreground,
  },
  hint: { fontSize: 13, lineHeight: 18, color: theme.colors.mutedForeground },
  error: { fontSize: 14, lineHeight: 20, color: theme.colors.errorInk },
});
