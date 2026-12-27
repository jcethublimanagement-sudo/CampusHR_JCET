import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button';
import { DateField } from '../../components/ui/DateField';
import { DetailScreen } from '../../components/ui/DetailScreen';
import { Input } from '../../components/ui/Input';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  EMPLOYMENT_TYPES,
  approveAccountRequest,
  rejectAccountRequest,
  type AccountRequest,
  type EmploymentType,
} from '../../lib/account-requests-api';
import { Alert } from '../../lib/dialogs';
import { theme } from '../../lib/theme';
import { useAccountRequests } from '../../lib/use-account-requests';

const MACHINE_ID = /^([A-Za-z0-9_-]{1,32})?$/;
const MIN_REASON = 3;
const MAX_REASON = 300;

const nameOf = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`;

export default function AccountRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { allowed, query } = useAccountRequests();
  const request = query.data?.find((item) => item.id === id);

  return (
    <DetailScreen
      title={request ? nameOf(request) : 'Account request'}
      subtitle={request ? `${request.email} (email confirmed)` : undefined}
      fallback="/(tabs)/approvals"
    >
      {!allowed ? (
        <Text style={styles.detail}>
          Only the Principal or a Super Admin can decide account requests.
        </Text>
      ) : request ? (
        <Review request={request} />
      ) : query.isPending ? (
        <Skeleton label="Loading this request" />
      ) : query.isError ? (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {query.error.message}
          </Text>
          <Button variant="secondary" onPress={() => void query.refetch()}>
            Try again
          </Button>
        </>
      ) : (
        <Text style={styles.detail}>
          This request is no longer waiting. Someone may have decided it
          already.
        </Text>
      )}
    </DetailScreen>
  );
}

function Review({ request }: { request: AccountRequest }) {
  const router = useRouter();
  const navigation = useNavigation();
  const client = useQueryClient();
  const [employmentType, setEmploymentType] =
    useState<EmploymentType>('PERMANENT');
  const [joiningDate, setJoiningDate] = useState('');
  const [biometricPin, setBiometricPin] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  // Two quick taps must not send two decisions.
  const busy = useRef(false);
  const name = nameOf(request);
  const existing = request.existingEmployee;

  async function decide(send: () => Promise<string>) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setProblem('');
    try {
      const outcome = await send();
      // They may have gone back and opened someone else while this was saving.
      if (navigation.isFocused()) router.dismissTo('/account-requests');
      Alert.alert('Done', outcome);
    } catch (error) {
      setProblem(
        error instanceof Error && error.name !== 'ZodError'
          ? error.message
          : 'The result could not be read. Go back and check the list.',
      );
    } finally {
      busy.current = false;
      setSaving(false);
      void client.invalidateQueries({ queryKey: ['account-requests'] });
    }
  }

  function approve() {
    if (!MACHINE_ID.test(biometricPin.trim()))
      return setFieldError('Use letters, digits, underscores, or hyphens.');
    setFieldError('');
    Alert.alert(
      `Approve ${name}?`,
      existing
        ? `This gives ${existing.employeeCode} a staff login.`
        : 'This adds them to the staff list and gives them a staff login.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve',
          onPress: () =>
            void decide(async () => {
              const { employeeCode } = await approveAccountRequest(request, {
                employmentType,
                joiningDate,
                biometricPin,
              });
              return `${name} can now sign in as ${employeeCode}. Tell them, because no email is sent.`;
            }),
        },
      ],
    );
  }

  function reject() {
    if (reason.trim().length < MIN_REASON)
      return setFieldError('Enter a short reason.');
    setFieldError('');
    void decide(async () => {
      await rejectAccountRequest(request.id, reason);
      return `${name}’s request was rejected.`;
    });
  }

  if (isRejecting)
    return (
      <>
        <Input
          label="Reason"
          helperText={
            request.forHod
              ? 'Emailed to them. They can use the HOD link again.'
              : 'Emailed to them. They can send a new request.'
          }
          value={reason}
          onChangeText={(value) => {
            setReason(value);
            setFieldError('');
          }}
          error={fieldError}
          maxLength={MAX_REASON}
          multiline
          autoCapitalize="sentences"
          disabled={saving}
        />
        {!!problem && (
          <Text accessibilityRole="alert" style={styles.error}>
            {problem}
          </Text>
        )}
        <View style={styles.actions}>
          <Button
            variant="outline"
            style={styles.action}
            disabled={saving}
            onPress={() => {
              setIsRejecting(false);
              setFieldError('');
              setProblem('');
            }}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            style={styles.action}
            loading={saving}
            onPress={reject}
          >
            Reject request
          </Button>
        </View>
      </>
    );

  return (
    <>
      {request.forHod && existing?.status !== 'ARCHIVED' && (
        <View style={styles.warning}>
          <Text style={styles.heading}>They used the HOD link</Text>
          <Text style={styles.body}>
            Approve this request on the website. There you see who heads the
            department now and choose whether to make this person HOD.
          </Text>
        </View>
      )}
      {existing ? (
        <>
          <Facts
            rows={[
              ['Staff record', `${nameOf(existing)}, ${existing.employeeCode}`],
              ['Designation', existing.designation.name],
              ['Department', existing.department.name],
            ]}
          />
          <Text style={styles.detail}>
            {existing.status === 'ARCHIVED'
              ? 'This staff record uses the same email but is archived, so it can’t be given a login. Reject the request and ask them to use a different email.'
              : 'This email is already in the staff list. Approving gives this person a login and leaves their record as it is.'}
          </Text>
        </>
      ) : (
        <>
          <Facts
            rows={[
              ['Designation', request.designation.name],
              ['Department', request.department.name],
              ['Phone', request.phone],
            ]}
          />
          {!request.forHod && (
            <Text style={styles.detail}>
              If the name, department or designation is wrong, approve on the
              website instead. You can correct it there.
            </Text>
          )}
          {request.possibleDuplicates.length > 0 && (
            <View style={styles.warning}>
              <Text style={styles.heading}>
                They may already be in the staff list
              </Text>
              {request.possibleDuplicates.map((person) => (
                <Text key={person.employeeCode} style={styles.body}>
                  {nameOf(person)}, {person.employeeCode} ({person.email})
                </Text>
              ))}
              <Text style={styles.body}>
                If this is the same person, don’t approve yet. On the website,
                change the email on that staff record to {request.email}, then
                come back.
              </Text>
            </View>
          )}
          {!request.forHod && (
            <>
              <View style={styles.field}>
                <Text style={styles.heading}>Employment type</Text>
                <SegmentedControl
                  label="Employment type"
                  options={EMPLOYMENT_TYPES}
                  value={employmentType}
                  onChange={setEmploymentType}
                />
              </View>
              <View style={styles.field}>
                <DateField
                  label="Joining date (optional)"
                  value={joiningDate}
                  onChangeText={setJoiningDate}
                  disabled={saving}
                />
                <Text style={styles.detail}>
                  If blank, today’s date is used. Leave and certificates depend
                  on it.
                </Text>
                {!!joiningDate && (
                  <Button
                    variant="text"
                    style={styles.clear}
                    onPress={() => setJoiningDate('')}
                  >
                    Clear date
                  </Button>
                )}
              </View>
              <Input
                label="Machine ID (optional)"
                helperText="Their ID on the eSSL machine. Punches aren’t saved without it."
                value={biometricPin}
                onChangeText={(value) => {
                  setBiometricPin(value);
                  setFieldError('');
                }}
                error={fieldError}
                maxLength={32}
                disabled={saving}
              />
            </>
          )}
        </>
      )}
      {!!problem && (
        <Text accessibilityRole="alert" style={styles.error}>
          {problem}
        </Text>
      )}
      <View style={styles.actions}>
        <Button
          variant="outline"
          style={styles.action}
          disabled={saving}
          onPress={() => {
            setIsRejecting(true);
            setFieldError('');
            setProblem('');
          }}
        >
          Reject
        </Button>
        {!request.forHod && existing?.status !== 'ARCHIVED' && (
          <Button style={styles.action} loading={saving} onPress={approve}>
            Approve
          </Button>
        )}
      </View>
    </>
  );
}

function Facts({ rows }: { rows: [label: string, value: string][] }) {
  return (
    <View style={styles.facts}>
      {rows.map(([label, value]) => (
        <View key={label}>
          <Text style={styles.detail}>{label}</Text>
          <Text style={styles.body}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  facts: {
    gap: theme.spacing.md,
    padding: theme.spacing.section,
    borderRadius: theme.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  warning: {
    gap: theme.spacing.sm,
    padding: theme.spacing.section,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.error,
    backgroundColor: theme.colors.surface,
  },
  field: { gap: theme.spacing.sm },
  clear: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  actions: { flexDirection: 'row', gap: theme.spacing.md },
  action: { flex: 1 },
  heading: {
    fontFamily: theme.typography.headingFamily,
    fontSize: theme.typography.secondary,
    fontWeight: '600',
    color: theme.colors.foreground,
  },
  body: {
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.body,
    lineHeight: theme.typography.body + theme.spacing.sm,
    color: theme.colors.foreground,
  },
  detail: {
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    lineHeight: theme.typography.secondary + theme.spacing.sm,
    color: theme.colors.mutedForeground,
  },
  error: {
    fontFamily: theme.typography.bodyFamily,
    fontSize: theme.typography.secondary,
    color: theme.colors.errorInk,
  },
});
