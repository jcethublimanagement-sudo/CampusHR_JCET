import { Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  ContactDetails,
  LegalLink,
  LegalPage,
  LegalSection,
  RecordsKeptFor,
} from './LegalPage';
import policy from './policy.json';

const mailto = `mailto:${policy.contactEmail}?subject=${encodeURIComponent(
  'Delete my CampusHR account',
)}&body=${encodeURIComponent(
  'Please delete my CampusHR account.\n\nMy name:\nMy employee ID:\n',
)}`;

export default function DeleteAccountPage() {
  return (
    <LegalPage
      title="Delete your CampusHR account"
      intro="You can ask Jain College of Engineering and Technology (JCET), Hubballi to delete your CampusHR account at any time. You do not need the app to do this."
    >
      <LegalSection title="How to ask">
        <ul>
          <li>
            <strong>By email:</strong> write from the email address you use for
            CampusHR, so we know the request is yours.
          </li>
          <li>
            <strong>In the Android app:</strong> open Profile, then Settings &
            notifications, then Delete my account.
          </li>
        </ul>
        <Button asChild size="lg" className="min-h-11 self-start">
          <a href={mailto}>
            <Mail data-icon="inline-start" />
            Email a deletion request
          </a>
        </Button>
      </LegalSection>

      <LegalSection title="What happens next">
        <p>
          The college checks that the request is yours. If you have left, it
          deletes the account within 30 days. If you still work here, you need
          the account for attendance and leave, so the college deletes it within
          30 days after your last working day.
        </p>
      </LegalSection>

      <LegalSection title="What we delete">
        <ul>
          <li>Your login, email address, password and phone number</li>
          <li>
            Your personal details, such as address, date of birth, emergency
            contact and blood group
          </li>
          <li>Your alerts, sign-in records and fingerprint machine number</li>
        </ul>
        <p>
          If you asked for an account and it is not approved yet, we delete the
          whole request.
        </p>
      </LegalSection>

      <LegalSection title="What we keep">
        <p>
          The college keeps your name, employee ID, helpdesk messages and
          employment records, such as leave, attendance, appraisals and service
          history. We keep them for <RecordsKeptFor /> after you leave, because
          the college needs them as an employer.
        </p>
        <p>
          The record of important changes and our backup copies can hold older
          details for longer. The{' '}
          <LegalLink to="/privacy">privacy policy</LegalLink> explains this.
        </p>
      </LegalSection>

      <LegalSection title="Need help?">
        <ContactDetails />
      </LegalSection>
    </LegalPage>
  );
}
