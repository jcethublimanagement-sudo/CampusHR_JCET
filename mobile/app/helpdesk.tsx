import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DetailScreen } from '../components/ui/DetailScreen';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Alert } from '../lib/dialogs';
import { theme } from '../lib/theme';
import { codeLabel } from '../lib/format';
import {
  addHelpdeskComment,
  createHelpdeskTicket,
  getHelpdeskTicket,
  HELPDESK_CATEGORY_LABELS,
  HELPDESK_STATUS_LABELS,
  listHelpdeskTickets,
  type HelpdeskCategory,
  type HelpdeskPriority,
} from '../lib/helpdesk-api';

const CATEGORIES: HelpdeskCategory[] = [
  'HR',
  'ATTENDANCE',
  'IT',
  'ID_CARD',
  'DOCUMENT',
  'OTHER',
];

const PRIORITIES: HelpdeskPriority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

export default function HelpdeskScreen() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<HelpdeskCategory>('HR');
  const [priority, setPriority] = useState<HelpdeskPriority>('NORMAL');
  const [formError, setFormError] = useState('');
  const [replyText, setReplyText] = useState('');

  const ticketsQuery = useQuery({
    queryKey: ['mobile-helpdesk', 'list'],
    queryFn: listHelpdeskTickets,
  });

  const detailQuery = useQuery({
    queryKey: ['mobile-helpdesk', 'detail', selectedId],
    queryFn: () => getHelpdeskTicket(selectedId!),
    enabled: Boolean(selectedId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createHelpdeskTicket({
        subject: subject.trim(),
        description: description.trim(),
        category,
        priority,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-helpdesk'] });
      setSubject('');
      setDescription('');
      setCategory('HR');
      setPriority('NORMAL');
      setFormError('');
      setShowForm(false);
      setSelectedId(created.id);
    },
    onError: (err) => {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Could not submit ticket. Please try again.',
      );
    },
  });

  const replyMutation = useMutation({
    mutationFn: () => addHelpdeskComment(selectedId!, replyText.trim()),
    onSuccess: () => {
      setReplyText('');
      void queryClient.invalidateQueries({ queryKey: ['mobile-helpdesk'] });
    },
    onError: () =>
      Alert.alert('Reply not sent', 'Check your connection and try again.'),
  });

  function submitTicket() {
    if (subject.trim().length < 3) {
      setFormError('Subject must be at least 3 characters.');
      return;
    }
    if (description.trim().length < 10) {
      setFormError('Please describe the issue in at least 10 characters.');
      return;
    }
    setFormError('');
    createMutation.mutate();
  }

  const tickets = ticketsQuery.data ?? [];

  return (
    <DetailScreen
      title="HR Helpdesk"
      refreshControl={
        <RefreshControl
          refreshing={ticketsQuery.isRefetching}
          onRefresh={() => void ticketsQuery.refetch()}
        />
      }
    >
      <View style={styles.headerRow}>
        <Text style={styles.subtitle}>
          Submit and track support tickets with the JCET HR office.
        </Text>
        <Button
          variant={showForm ? 'secondary' : 'primary'}
          onPress={() => {
            setShowForm((prev) => !prev);
            setSelectedId(null);
            setFormError('');
          }}
        >
          {showForm ? 'Cancel' : 'New Ticket'}
        </Button>
      </View>

      {showForm && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Create Support Ticket</Text>
          <Input
            label="Subject"
            placeholder="Brief summary of your request"
            value={subject}
            onChangeText={setSubject}
          />
          <Text style={styles.fieldLabel}>Category</Text>
          <View style={styles.chipRow}>
            {CATEGORIES.map((item) => {
              const active = category === item;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setCategory(item)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                  >
                    {HELPDESK_CATEGORY_LABELS[item]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.fieldLabel}>Priority</Text>
          <View style={styles.chipRow}>
            {PRIORITIES.map((item) => {
              const active = priority === item;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setPriority(item)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                  >
                    {item}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Input
            label="Description"
            placeholder="Describe your request in detail"
            value={description}
            onChangeText={setDescription}
            multiline
          />
          {!!formError && (
            <Text accessibilityRole="alert" style={styles.error}>
              {formError}
            </Text>
          )}
          <Button
            fullWidth
            disabled={createMutation.isPending}
            onPress={submitTicket}
          >
            {createMutation.isPending ? 'Submitting…' : 'Submit Ticket'}
          </Button>
        </View>
      )}

      {selectedId && (
        <View style={styles.card}>
          <View style={styles.detailHeader}>
            <Text style={styles.sectionTitle}>
              {detailQuery.data?.ticketNumber ?? 'Ticket Detail'}
            </Text>
            <Button variant="text" onPress={() => setSelectedId(null)}>
              Close
            </Button>
          </View>
          {detailQuery.isLoading ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : detailQuery.data ? (
            <>
              <Text style={styles.ticketSubject}>
                {detailQuery.data.subject}
              </Text>
              <Text style={styles.meta}>
                {HELPDESK_STATUS_LABELS[detailQuery.data.status]} ·{' '}
                {HELPDESK_CATEGORY_LABELS[detailQuery.data.category]} ·{' '}
                {codeLabel(detailQuery.data.priority)}
              </Text>
              <Text style={styles.body}>{detailQuery.data.description}</Text>
              {!!detailQuery.data.resolutionNote && (
                <View style={styles.resolutionBox}>
                  <Text style={styles.resolutionTitle}>Resolution</Text>
                  <Text style={styles.body}>
                    {detailQuery.data.resolutionNote}
                  </Text>
                </View>
              )}
              <Text style={styles.fieldLabel}>
                Comments ({detailQuery.data.comments?.length ?? 0})
              </Text>
              {(detailQuery.data.comments ?? []).map((comment) => (
                <View key={comment.id} style={styles.commentBox}>
                  <Text style={styles.commentAuthor}>
                    {comment.author.name}
                  </Text>
                  <Text style={styles.body}>{comment.body}</Text>
                </View>
              ))}
              {detailQuery.data.status !== 'CLOSED' && (
                <View style={styles.replyBlock}>
                  <Input
                    label="Add Reply"
                    placeholder="Write a follow-up message…"
                    value={replyText}
                    onChangeText={setReplyText}
                    multiline
                  />
                  <Button
                    fullWidth
                    disabled={!replyText.trim() || replyMutation.isPending}
                    onPress={() => replyMutation.mutate()}
                  >
                    {replyMutation.isPending ? 'Sending…' : 'Send Reply'}
                  </Button>
                </View>
              )}
            </>
          ) : (
            <Text style={styles.error}>Could not load ticket details.</Text>
          )}
        </View>
      )}

      {ticketsQuery.isLoading ? (
        <ActivityIndicator color={theme.colors.primary} />
      ) : ticketsQuery.isError ? (
        <View style={styles.card}>
          <Text accessibilityRole="alert" style={styles.error}>
            Could not load helpdesk tickets. Pull down to retry.
          </Text>
        </View>
      ) : tickets.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>No tickets yet</Text>
          <Text style={styles.subtitle}>
            Tap “New Ticket” above to reach the JCET HR office.
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {tickets.map((ticket) => (
            <Pressable
              key={ticket.id}
              accessibilityRole="button"
              onPress={() => {
                setShowForm(false);
                setSelectedId(ticket.id);
              }}
              style={styles.card}
            >
              <View style={styles.detailHeader}>
                <Text style={styles.ticketNumber}>{ticket.ticketNumber}</Text>
                <Text style={styles.statusPill}>
                  {HELPDESK_STATUS_LABELS[ticket.status]}
                </Text>
              </View>
              <Text style={styles.ticketSubject}>{ticket.subject}</Text>
              <Text style={styles.meta}>
                {HELPDESK_CATEGORY_LABELS[ticket.category]} ·{' '}
                {codeLabel(ticket.priority)} · {ticket.commentCount}{' '}
                {ticket.commentCount === 1 ? 'comment' : 'comments'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </DetailScreen>
  );
}

const styles = StyleSheet.create({
  headerRow: { gap: theme.spacing.sm },
  subtitle: {
    color: theme.colors.mutedForeground,
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    lineHeight: theme.typography.secondaryLineHeight,
  },
  list: { gap: theme.spacing.md },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.section,
    gap: theme.spacing.sm,
    ...theme.shadows.card,
  },
  sectionTitle: {
    color: theme.colors.foreground,
    fontFamily: theme.typography.headingFamily,
    fontSize: theme.typography.body,
    fontWeight: '600',
  },
  fieldLabel: {
    color: theme.colors.mutedForeground,
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.caption,
    fontWeight: '600',
    marginTop: theme.spacing.xs,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs },
  chip: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  chipText: {
    color: theme.colors.foreground,
    fontSize: theme.typography.caption,
    fontWeight: '500',
  },
  chipTextActive: { color: theme.colors.onAction },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  ticketNumber: {
    color: theme.colors.mutedForeground,
    fontSize: theme.typography.caption,
    fontWeight: '600',
  },
  statusPill: {
    color: theme.colors.primary,
    fontSize: theme.typography.caption,
    fontWeight: '600',
  },
  ticketSubject: {
    color: theme.colors.foreground,
    fontSize: theme.typography.body,
    fontWeight: '600',
  },
  meta: {
    color: theme.colors.mutedForeground,
    fontSize: theme.typography.caption,
  },
  body: {
    color: theme.colors.foreground,
    fontSize: theme.typography.secondary,
    lineHeight: theme.typography.secondaryLineHeight,
  },
  resolutionBox: {
    backgroundColor: theme.colors.mintContainer,
    borderRadius: theme.radius.control,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  resolutionTitle: {
    color: theme.colors.mintInk,
    fontSize: theme.typography.caption,
    fontWeight: '700',
  },
  commentBox: {
    backgroundColor: theme.colors.background,
    borderRadius: theme.radius.control,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  commentAuthor: {
    color: theme.colors.mutedForeground,
    fontSize: theme.typography.caption,
    fontWeight: '600',
  },
  replyBlock: { gap: theme.spacing.sm, marginTop: theme.spacing.sm },
  error: {
    color: theme.colors.errorInk,
    fontSize: theme.typography.secondary,
  },
});
