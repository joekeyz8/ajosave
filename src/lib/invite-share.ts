/**
 * Helpers for sharing a circle invite link via WhatsApp, Telegram, or clipboard.
 * UTM parameters are appended so referrals can be attributed per channel.
 */

export type InviteShareChannel = "whatsapp" | "telegram" | "copy_link";

const UTM_MEDIUM = "referral";
const UTM_CAMPAIGN = "circle_invite";

/** Returns the invite URL with UTM params added. Existing params (e.g. `token`) are preserved. */
export function buildTrackedInviteUrl(inviteUrl: string, channel: InviteShareChannel): string {
  const url = new URL(inviteUrl);
  url.searchParams.set("utm_source", channel);
  url.searchParams.set("utm_medium", UTM_MEDIUM);
  url.searchParams.set("utm_campaign", UTM_CAMPAIGN);
  return url.toString();
}

/** Plain-text share message shared by all channels. */
export function buildInviteMessage(circleName: string): string {
  return `Join "${circleName}" on Ajosave — a savings circle.`;
}

/** WhatsApp deep link with the message and tracked URL pre-filled. */
export function buildWhatsAppShareUrl(trackedUrl: string, circleName: string): string {
  const text = `${buildInviteMessage(circleName)} ${trackedUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Telegram share link with the tracked URL and message pre-filled. */
export function buildTelegramShareUrl(trackedUrl: string, circleName: string): string {
  const params = new URLSearchParams({
    url: trackedUrl,
    text: buildInviteMessage(circleName),
  });
  return `https://t.me/share/url?${params.toString()}`;
}
