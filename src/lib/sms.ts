import { serverConfig } from "@/server/config";
import { generateOtp } from "@/lib/otp-code";
import { outboundPolicy, safeFetch } from "@/lib/ssrf";

/** SSRF policy for Termii SMS — allow only the official API hostname. */
const termiiPolicy = outboundPolicy({ allowedHosts: ["api.ng.termii.com"] });

const TERMII_BASE = "https://api.ng.termii.com/api";

export async function sendOtp(phone: string): Promise<string> {
  const otp = generateOtp();
  const response = await safeFetch(
    `${TERMII_BASE}/sms/send`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: phone,
        from: serverConfig.termii.senderId,
        sms: `Your STELLAR verification code is: ${otp}. Valid for 10 minutes.`,
        type: "plain",
        channel: "generic",
        api_key: serverConfig.termii.apiKey,
      }),
    },
    termiiPolicy
  );
  if (!response.ok) {
    throw new Error(`Termii SMS failed with status ${response.status}`);
  }
  return otp;
}

/** Send a plain-text SMS via Termii. */
export async function sendSms(phone: string, message: string): Promise<void> {
  await client.post("/sms/send", {
    to: phone,
    from: serverConfig.termii.senderId,
    sms: message,
    type: "plain",
    channel: "generic",
    api_key: serverConfig.termii.apiKey,
  });
}

export async function sendWaitlistSpotOpenedSms(
  phone: string,
  circleName: string,
  joinLink: string
): Promise<void> {
  await client.post("/sms/send", {
    to: phone,
    from: serverConfig.termii.senderId,
    sms: `A spot opened in "${circleName}"! Join now: ${joinLink}`,
    type: "plain",
    channel: "generic",
    api_key: serverConfig.termii.apiKey,
  });
}

/** Notify a member that their grace period has started after a missed contribution. */
export async function sendGracePeriodStartedSms(
  phone: string,
  circleName: string,
  expiresAt: Date
): Promise<void> {
  await client.post("/sms/send", {
    to: phone,
    from: serverConfig.termii.senderId,
    sms: `You missed a contribution in "${circleName}". Your grace period ends ${formatExpiry(expiresAt)}. Please contribute to avoid suspension.`,
    type: "plain",
    channel: "generic",
    api_key: serverConfig.termii.apiKey,
  });
}

/** Remind a member that their grace period is about to expire. */
export async function sendGracePeriodExpiringSms(
  phone: string,
  circleName: string,
  expiresAt: Date
): Promise<void> {
  await client.post("/sms/send", {
    to: phone,
    from: serverConfig.termii.senderId,
    sms: `Reminder: your grace period in "${circleName}" expires ${formatExpiry(expiresAt)}. Contribute now to avoid suspension.`,
    type: "plain",
    channel: "generic",
    api_key: serverConfig.termii.apiKey,
  });
}

/** Deliver an activity statement download link once the export is ready. */
export async function sendStatementReadySms(
  phone: string,
  downloadLink: string,
  dateRange: { from: string; to: string }
): Promise<void> {
  await client.post("/sms/send", {
    to: phone,
    from: serverConfig.termii.senderId,
    sms: `Your activity statement (${dateRange.from} to ${dateRange.to}) is ready. Download: ${downloadLink}`,
    type: "plain",
    channel: "generic",
    api_key: serverConfig.termii.apiKey,
  });
}

function formatExpiry(expiresAt: Date): string {
  return expiresAt.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
