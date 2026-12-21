import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy | Ajo Circle',
  description:
    'Learn how Ajo Circle collects, uses, stores, and protects your personal and financial information, and how to exercise your privacy rights.',
};

const LAST_UPDATED = 'January 1, 2025';

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 text-gray-800">
      <article className="prose prose-gray max-w-none">
        <h1>Privacy Policy</h1>
        <p>
          <strong>Last updated:</strong> {LAST_UPDATED}
        </p>

        <p>
          Ajo Circle (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) operates the Ajo Circle
          application and related services (the &ldquo;Service&rdquo;). This Privacy Policy explains
          what information we collect, how we use it, who we share it with, how long we keep it, and
          the rights you have over your information. We handle personal data in accordance with
          applicable data protection laws, including the General Data Protection Regulation (GDPR)
          and the Nigeria Data Protection Regulation (NDPR).
        </p>

        <h2>1. Information We Collect</h2>
        <ul>
          <li>
            <strong>Account information:</strong> your name, email address, phone number, and
            authentication credentials.
          </li>
          <li>
            <strong>Identity verification (KYC) information:</strong> government-issued
            identification details, date of birth, and address, where required to comply with
            anti-money-laundering and financial regulations.
          </li>
          <li>
            <strong>Financial information:</strong> bank account or payment details, transaction
            history, contribution records, and payout records associated with your circles.
          </li>
          <li>
            <strong>Circle activity:</strong> circle memberships, contribution schedules, payout
            order, and messages or notes you provide within a circle.
          </li>
          <li>
            <strong>Device and usage information:</strong> IP address, device type, operating
            system, app version, and interaction logs collected automatically when you use the
            Service.
          </li>
        </ul>

        <h2>2. How We Use Your Information</h2>
        <ul>
          <li>To create and manage your account and provide the Service.</li>
          <li>To process contributions, payouts, and other financial transactions.</li>
          <li>To verify your identity and meet legal and regulatory obligations.</li>
          <li>To prevent fraud, abuse, and unauthorized access, and to keep the Service secure.</li>
          <li>To communicate with you about your account, circles, and transactions.</li>
          <li>To improve the Service and develop new features.</li>
        </ul>

        <h2>3. Legal Basis for Processing</h2>
        <p>
          Where GDPR applies, we process personal data on the basis of: performance of a contract
          (providing the Service), compliance with legal obligations (such as KYC and financial
          recordkeeping), our legitimate interests (security, fraud prevention, and service
          improvement), and your consent where required.
        </p>

        <h2>4. Data Retention</h2>
        <p>
          We retain personal data for as long as your account is active and for as long as necessary
          to fulfill the purposes described in this policy. Financial and transaction records are
          retained for the period required by applicable financial and tax regulations. When data is
          no longer needed, we delete or anonymize it.
        </p>

        <h2>5. Sharing and Third Parties</h2>
        <p>We do not sell your personal data. We may share information with:</p>
        <ul>
          <li>
            <strong>Payment and banking partners:</strong> to process contributions and payouts.
          </li>
          <li>
            <strong>Identity verification providers:</strong> to perform KYC checks.
          </li>
          <li>
            <strong>Service providers:</strong> such as hosting, analytics, and communication
            providers who process data on our behalf under contractual obligations.
          </li>
          <li>
            <strong>Legal and regulatory authorities:</strong> where required by law or to protect
            our rights.
          </li>
        </ul>

        <h2>6. Your Rights</h2>
        <p>
          Depending on your jurisdiction, you may have the right to access, correct, delete, or
          restrict the processing of your personal data, to object to processing, to data
          portability, and to withdraw consent. To exercise these rights, contact us using the
          details below. You may also have the right to lodge a complaint with your local data
          protection authority.
        </p>

        <h2>7. Security</h2>
        <p>
          We use administrative, technical, and physical safeguards to protect your information.
          No method of transmission or storage is completely secure, and we cannot guarantee absolute
          security.
        </p>

        <h2>8. Children&rsquo;s Privacy</h2>
        <p>
          The Service is not intended for individuals under the age of 18, and we do not knowingly
          collect personal data from children.
        </p>

        <h2>9. Changes to This Policy</h2>
        <p>
          We may update this Privacy Policy from time to time. We will notify you of material
          changes and update the &ldquo;Last updated&rdquo; date above.
        </p>

        <h2>10. Contact Us</h2>
        <p>
          If you have questions about this Privacy Policy or your personal data, please contact us
          at privacy@ajocircle.example.
        </p>
      </article>

      <footer className="mt-12 border-t pt-6 text-sm text-gray-600">
        <nav aria-label="Legal" className="flex gap-4">
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="underline">
            Terms of Service
          </Link>
        </nav>
      </footer>
    </main>
  );
}