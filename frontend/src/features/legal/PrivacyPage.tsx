import {
  ContactDetails,
  LegalLink,
  LegalPage,
  LegalSection,
  RecordsKeptFor,
} from './LegalPage';

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro="CampusHR is the staff system of Jain College of Engineering and Technology (JCET), Hubballi. This policy covers the CampusHR Android app and website. The college runs both and is responsible for your information."
    >
      <LegalSection title="What we collect">
        <ul>
          <li>
            <strong>Your account:</strong> name, email address, phone number,
            employee ID and password. The password is stored only in a scrambled
            form that nobody can read back.
          </li>
          <li>
            <strong>Your work:</strong> department, designation, joining and
            leaving dates, qualifications, publications, training, timetable,
            exam duties and tasks. Appraisals include your own review, scores
            and confidential remarks by reviewers.
          </li>
          <li>
            <strong>Your attendance:</strong> check-in and check-out times. If
            the college’s fingerprint machine is connected, CampusHR receives
            your number on that machine and the time. It never receives your
            fingerprint.
          </li>
          <li>
            <strong>Your leave and on-duty requests:</strong> dates, type and
            the reason you write. A reason may mention your health if you choose
            to write it.
          </li>
          <li>
            <strong>Personal details for staff records:</strong> gender, date of
            birth, address, emergency contact, blood group, social category,
            religious community, disability and academic ID numbers. You can add
            your address, emergency contact, blood group, ORCID iD and Scopus ID
            on the website. HR adds the rest. The Android app does not ask for
            them.
          </li>
          <li>
            <strong>If you leave:</strong> the type of exit, the reason,
            decisions and notes, and no-dues clearances.
          </li>
          <li>
            <strong>If you are a job candidate:</strong> name, email, phone
            number, qualification, experience, document checklist and notes
            about the offer.
          </li>
          <li>
            <strong>Messages:</strong> helpdesk tickets, comments and notes on
            requests.
          </li>
          <li>
            <strong>Technical information:</strong> your internet address and
            browser or device type when you sign in or read a circular, a record
            of important changes, and a notification token if you turn on
            alerts.
          </li>
        </ul>
        <p>
          The app does not collect your location, contacts, photos or files. It
          has no advertisements.
        </p>
      </LegalSection>

      <LegalSection title="How we use it">
        <p>
          We use it to run staff administration: attendance, leave, timetables,
          exam duties, circulars, staff records and the reports the college must
          give to education authorities. We also use it to keep accounts secure.
          We do not sell it or use it for advertising.
        </p>
      </LegalSection>

      <LegalSection title="Who can see it">
        <p>
          You can see your own records, except confidential appraisal remarks
          and internal notes on helpdesk tickets. Your HOD sees the work records
          of the department, but not personal details. When someone is Acting
          HOD, they see the leave, on-duty and attendance correction requests of
          the department for those dates. A colleague who covers or swaps your
          class or exam duty sees your name and the date. HR, the Principal and
          the Super Admin can see all staff records. The college may include
          staff information in reports that education authorities or the law
          require.
        </p>
        <p>
          These companies process information for us so the service can work:
        </p>
        <ul>
          <li>
            <strong>Vercel</strong> runs the website and server in Singapore.
          </li>
          <li>
            <strong>Railway</strong> runs the database in Singapore.
          </li>
          <li>
            <strong>Google or Resend</strong> sends our emails. Emails about
            requests, appraisals, hiring and exits can include a name, employee
            ID, dates and the note written by the person who decided.
          </li>
          <li>
            <strong>Expo and Google</strong> deliver phone alerts, if you turn
            them on.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="How we protect it">
        <p>
          The app and website send information over an encrypted connection.
          Each person sees only what their role allows, and the system records
          who changed important records.
        </p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <ul>
          <li>
            Staff records, including leave, attendance, service history and
            which circulars you opened, stay while you work here and for{' '}
            <RecordsKeptFor /> after you leave. We keep the details of
            candidates who were not hired for the same time.
          </li>
          <li>
            Sign-in records are removed 30 days after the session ends. Requests
            for an account are removed when the college decides on them.
          </li>
          <li>
            The record of important changes and our backup copies can hold older
            details for longer. Only administrators can open them.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Your choices">
        <p>
          You can see your details in the app or on the website and ask HR to
          correct them. You can turn phone alerts off in Settings. You can also{' '}
          <LegalLink to="/delete-account">
            ask us to delete your account
          </LegalLink>
          .
        </p>
        <p>CampusHR is for college staff aged 18 or over.</p>
      </LegalSection>

      <LegalSection title="Questions or complaints">
        <ContactDetails />
        <p>
          If we change this policy, we will publish the new version on this page
          with a new date.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
