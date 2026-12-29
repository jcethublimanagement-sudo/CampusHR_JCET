import { useRef } from 'react';
import { Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { WEBSITE_URL } from '../../lib/api-config';
import { Alert } from '../../lib/dialogs';
import { createHelpdeskTicket } from '../../lib/helpdesk-api';
import { ProfileListRow } from './ProfileListRow';

export const DELETE_REQUEST_SUBJECT = 'Delete my CampusHR account';

export function openWebsite(path: string) {
  const url = `${WEBSITE_URL}${path}`;
  return Linking.openURL(url).catch(() =>
    Alert.alert('Could not open your browser', `Go to ${url}`),
  );
}

/** The privacy policy, and asking the college to delete the account. */
export function PrivacyRows() {
  const router = useRouter();
  const isSending = useRef(false);

  async function sendRequest() {
    if (isSending.current) return;
    isSending.current = true;
    try {
      const ticket = await createHelpdeskTicket({
        subject: DELETE_REQUEST_SUBJECT,
        description:
          'Please delete my CampusHR account and personal details. Sent from the app’s Settings.',
        category: 'OTHER',
        priority: 'NORMAL',
      });
      Alert.alert(
        'Request sent',
        `The college will reply on helpdesk ticket ${ticket.ticketNumber}.`,
        [
          { text: 'OK', style: 'cancel' },
          { text: 'View ticket', onPress: () => router.push('/helpdesk') },
        ],
      );
    } catch (error) {
      Alert.alert(
        'Request not sent',
        error instanceof Error ? error.message : 'Try again.',
      );
    } finally {
      isSending.current = false;
    }
  }

  function confirmRequest() {
    Alert.alert(
      'Ask to delete your account?',
      'You need this account while you work at the college. The college deletes your login and personal details within 30 days after your last working day. It keeps your name and employment records, such as leave and attendance.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Learn more',
          onPress: () => void openWebsite('/delete-account'),
        },
        {
          text: 'Send request',
          style: 'destructive',
          onPress: () => void sendRequest(),
        },
      ],
    );
  }

  return (
    <>
      <ProfileListRow
        label="Privacy policy"
        detail="Opens in your browser"
        icon="document"
        onPress={() => void openWebsite('/privacy')}
      />
      <ProfileListRow
        label="Delete my account"
        detail="Sends a request to the college"
        icon="personRemove"
        destructive
        last
        onPress={confirmRequest}
      />
    </>
  );
}
