import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description:
    'Terms of Service for our platform, covering eligibility, circle rules, fees, dispute resolution, and limitation of liability.',
};

const LAST_UPDATED = 'January 1, 2025';

export default function TermsOfServicePage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="prose prose-slate max-w-none dark:prose-invert">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Terms of Service
        </h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Last updated: {LAST_UPDATED}
        </p>

        <p className="mt-6">
          These Terms of Service (&ldquo;Terms&rdquo;) govern your access to and use of our
          platform, including any websites, mobile applications, and services we provide
          (collectively, the &ldquo;Service&rdquo;). By creating an account or using the Service,
          you agree to be bound by these Terms. If you do not agree, you must not use the Service.
        </p>

        <h2 className="mt-10 text-2xl font-semibold">1. Eligibility</h2>
        <p>
          You must be at least 18 years old and legally capable of entering into binding contracts
          to use the Service. By using the Service, you represent and warrant that you meet these
          requirements and that all information you provide is accurate, current, and complete.
          You are responsible for maintaining the confidentiality of your account credentials and
          for all activity that occurs under your account.
        </p>

        <h2 className="mt-10 text-2xl font-semibold">2. Circle Rules</h2>
        <p>
          The Service enables users to participate in savings and contribution circles
          (&ldquo;Circles&rdquo;). When you join or create a Circle, you agree to:
        </p>
        <ul className="mt-4 list-disc space-y-2 pl-6">
          <li>
            Make all contributions on time and in the amounts and schedule set out in the Circle
            terms.
          </li>
          <li>
            Comply with the rules, payout order, and any additional terms established for the
            Circle.
          </li>
          <li>
            Provide accurate payment and identity information and keep it up to date.
          </li>
          <li>
            Not use the Service for fraudulent, unlawful, or abusive purposes, including
            misrepresenting your identity or attempting to manipulate Circle payouts.
          </li>
          <li>
            Understand that Circle participation is voluntary and that failure to meet your
            obligations may result in removal from a Circle, suspension of your account, or other
            remedies permitted by these Terms and applicable law.
          </li>
        </ul>

        <h2 className="mt-10 text-2xl font-semibold">3. Fees</h2>
        <p>
          Certain features of the Service may be subject to fees, which will be disclosed to you
          before you incur them. You are responsible for all fees associated with your use of the
          Service, as well as any taxes that may apply. Payment processing may be handled by
          third-party providers, and their terms may also apply to your transactions. Fees are
          generally non-refundable unless otherwise required by applicable law or expressly stated
          in these Terms.
        </p>

        <h2 className="mt-10 text-2xl font-semibold">4. Dispute Resolution</h2>
        <p>
          If you have a dispute with us or with another user, we encourage you to first contact us
          so we can attempt to resolve the matter informally. You agree to make a good-faith effort
          to resolve any dispute through informal negotiation before pursuing formal proceedings.
          If a dispute cannot be resolved informally, it will be resolved in accordance with the
          dispute resolution procedures described in these Terms and applicable law. Nothing in
          these Terms prevents you from exercising any rights you may have under applicable
          consumer protection laws.
        </p>

        <h2 className="mt-10 text-2xl font-semibold">5. Limitation of Liability</h2>
        <p>
          To the maximum extent permitted by applicable law, the Service is provided on an
          &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis, without warranties of any kind,
          whether express or implied. We do not warrant that the Service will be uninterrupted,
          error-free, or secure, or that any Circle will meet its stated objectives. To the maximum
          extent permitted by law, we will not be liable for any indirect, incidental, special,
          consequential, or punitive damages, or for any loss of profits, revenue, data, or
          goodwill, arising out of or related to your use of the Service. Our total liability for
          any claim arising out of or relating to these Terms or the Service will not exceed the
          amount you paid to us for the Service in the twelve (12) months preceding the event
          giving rise to the claim.
        </p>

        <h2 className="mt-10 text-2xl font-semibold">6. Changes to These Terms</h2>
        <p>
          We may update these Terms from time to time. If we make material changes, we will notify
          you through the Service or by other reasonable means. Your continued use of the Service
          after the changes take effect constitutes your acceptance of the updated Terms.
        </p>

        <h2 className="mt-10 text-2xl font-semibold">7. Contact Us</h2>
        <p>
          If you have any questions about these Terms, please contact us through the support
          channels provided in the Service. For information about how we handle your personal data,
          please see our{' '}
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </main>
  );
}