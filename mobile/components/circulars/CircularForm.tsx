import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth-context';
import {
  campusToday,
  createCircular,
  fetchDepartments,
  updateCircular,
  type CircularAudience,
  type CircularCategory,
  type CircularPriority,
  type MobileCircular,
} from '../../lib/circulars-api';
import { useSheetTopInset } from '../ui/useSheetTopInset';
import { theme } from '../../lib/theme';
import { Button } from '../ui/Button';
import { DateField } from '../ui/DateField';
import { Icon } from '../ui/Icon';

const CATEGORIES: Array<{ value: CircularCategory; label: string }> = [
  { value: 'ADMINISTRATIVE', label: 'Administrative' },
  { value: 'ACADEMIC', label: 'Academic' },
  { value: 'VTU_NOTIFICATION', label: 'VTU' },
  { value: 'EXAMINATION', label: 'Examination' },
  { value: 'HOLIDAY', label: 'Holiday' },
  { value: 'EVENT', label: 'Event' },
  { value: 'URGENT', label: 'Urgent' },
];
const PRIORITIES: Array<{ value: CircularPriority; label: string }> = [
  { value: 'NORMAL', label: 'Normal' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent (also emailed)' },
];
const AUDIENCES: Array<{ value: CircularAudience; label: string }> = [
  { value: 'ALL', label: 'Everyone' },
  { value: 'TEACHING_ONLY', label: 'Teaching staff' },
  { value: 'NON_TEACHING_ONLY', label: 'Non-teaching staff' },
  { value: 'DEPARTMENT', label: 'One department' },
];

function Choices<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={styles.chipRow}
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(option.value)}
              style={[styles.chip, selected && styles.chipActive]}
            >
              <Text
                style={[styles.chipText, selected && styles.chipTextActive]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

/** Publishes a new circular, or corrects `circular` when one is given. */
export function CircularForm({
  circular,
  onClose,
  onSaved,
}: {
  circular?: MobileCircular;
  onClose: () => void;
  onSaved: (saved: MobileCircular) => void;
}) {
  const sheetTop = useSheetTopInset();
  const { user } = useAuth();
  const isWholeCollege =
    user?.permissions.includes('circular.manage.all') ?? false;
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: fetchDepartments,
  });

  const [title, setTitle] = useState(circular?.title ?? '');
  const [content, setContent] = useState(circular?.content ?? '');
  const [category, setCategory] = useState<CircularCategory>(
    circular?.category ?? 'ADMINISTRATIVE',
  );
  const [priority, setPriority] = useState<CircularPriority>(
    circular?.priority ?? 'NORMAL',
  );
  const [audience, setAudience] = useState<CircularAudience>(
    isWholeCollege ? (circular?.targetAudience ?? 'ALL') : 'DEPARTMENT',
  );
  const [departmentId, setDepartmentId] = useState<number | null>(
    isWholeCollege
      ? (circular?.targetDepartmentId ?? null)
      : (user?.departmentId ?? null),
  );
  const [lastDay, setLastDay] = useState(
    circular?.expiresAt?.slice(0, 10) ?? '',
  );
  const [problem, setProblem] = useState('');

  const save = useMutation({
    mutationFn: () => {
      const input = {
        title: title.trim(),
        content: content.trim(),
        category,
        priority,
        targetAudience: audience,
        targetDepartmentId: audience === 'DEPARTMENT' ? departmentId : null,
        expiresAt: lastDay || null,
      };
      return circular
        ? updateCircular(circular.id, input)
        : createCircular(input);
    },
    onSuccess: onSaved,
    onError: (error) => setProblem(error.message),
  });

  const submit = () => {
    const missing =
      title.trim().length < 3
        ? 'Give the circular a title.'
        : content.trim().length < 10
          ? 'Write at least 10 letters in the notice.'
          : audience === 'DEPARTMENT' && departmentId === null
            ? isWholeCollege
              ? 'Choose a department.'
              : 'Your login is not linked to a department. Ask HR to link it.'
            : '';
    setProblem(missing);
    if (!missing) save.mutate();
  };
  const ownDepartment = departments.data?.find(({ id }) => id === departmentId);
  const close = () => {
    if (!save.isPending) onClose();
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        accessibilityViewIsModal
      >
        <View style={[styles.header, { paddingTop: 16 + sheetTop }]}>
          <View style={styles.grow}>
            <Text accessibilityRole="header" style={styles.title}>
              {circular ? 'Correct Circular' : 'Publish Digital Circular'}
            </Text>
            <Text style={styles.hint}>
              {circular
                ? 'Everyone it is for will be told it was corrected.'
                : 'Official JCET Institutional Notice'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={close}
            style={styles.closeButton}
          >
            <Icon name="close" color={theme.colors.foreground} size={20} />
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.body}
        >
          <Text style={styles.label}>Circular Title *</Text>
          <TextInput
            accessibilityLabel="Circular title"
            style={styles.input}
            placeholder="e.g. Schedule for VTU Theory Examinations"
            placeholderTextColor={theme.colors.mutedForeground}
            maxLength={200}
            value={title}
            onChangeText={setTitle}
          />

          <Choices
            label="Category"
            options={CATEGORIES}
            value={category}
            onChange={setCategory}
          />
          <Choices
            label="Priority"
            options={PRIORITIES}
            value={priority}
            onChange={setPriority}
          />

          {isWholeCollege ? (
            <Choices
              label="Target Audience"
              options={AUDIENCES}
              value={audience}
              onChange={setAudience}
            />
          ) : (
            <>
              <Text style={styles.label}>Target Audience</Text>
              <Text style={styles.fixedAudience}>
                {`Everyone in ${ownDepartment?.name ?? 'your department'}`}
              </Text>
            </>
          )}

          {isWholeCollege &&
            audience === 'DEPARTMENT' &&
            (departments.data ? (
              <Choices
                label="Department *"
                options={departments.data.map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
                value={departmentId}
                onChange={setDepartmentId}
              />
            ) : departments.isError ? (
              <View style={styles.retry}>
                <Text accessibilityRole="alert" style={styles.problem}>
                  Could not load the departments.
                </Text>
                <Button
                  variant="secondary"
                  onPress={() => void departments.refetch()}
                >
                  Try again
                </Button>
              </View>
            ) : (
              <Text style={styles.hint}>Loading departments...</Text>
            ))}

          <Text style={styles.label}>Notice Content *</Text>
          <TextInput
            accessibilityLabel="Circular content"
            style={[styles.input, styles.textArea]}
            placeholder="Enter full notice directives, guidelines or dates..."
            placeholderTextColor={theme.colors.mutedForeground}
            multiline
            numberOfLines={6}
            value={content}
            onChangeText={setContent}
          />

          <Choices
            label="How long staff see it"
            options={[
              { value: 'open', label: 'No end date' },
              { value: 'dated', label: 'Until a last day' },
            ]}
            value={lastDay ? 'dated' : 'open'}
            onChange={(choice) =>
              setLastDay(choice === 'open' ? '' : lastDay || campusToday())
            }
          />
          {!!lastDay && (
            <View style={styles.dateField}>
              <DateField
                label="Last day"
                value={lastDay}
                onChangeText={setLastDay}
              />
            </View>
          )}

          {!!problem && (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={styles.problem}
            >
              {problem}
            </Text>
          )}
          <Button
            variant="accent"
            style={styles.submit}
            loading={save.isPending}
            disabled={save.isPending}
            onPress={submit}
          >
            {circular ? 'Save Correction' : 'Publish Circular'}
          </Button>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  grow: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  title: {
    fontFamily: theme.typography.headingFamily,
    fontSize: theme.typography.title,
    fontWeight: '700',
    color: theme.colors.foreground,
  },
  hint: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    fontFamily: theme.typography.bodyFamily,
    marginTop: 2,
  },
  closeButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { padding: 16 },
  label: {
    fontFamily: theme.typography.headingFamily,
    fontSize: theme.typography.secondary,
    fontWeight: '600',
    color: theme.colors.foreground,
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.control,
    padding: 12,
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.body,
    color: theme.colors.foreground,
  },
  textArea: { height: 120, textAlignVertical: 'top' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  chipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  chipText: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    fontFamily: theme.typography.bodyFamily,
  },
  chipTextActive: { color: theme.colors.onAction, fontWeight: '600' },
  fixedAudience: {
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.body,
    color: theme.colors.foreground,
  },
  dateField: { marginTop: 12 },
  retry: { marginTop: 12, gap: 8 },
  problem: {
    marginTop: 16,
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    color: theme.colors.coralInk,
  },
  submit: { marginTop: 20 },
});
