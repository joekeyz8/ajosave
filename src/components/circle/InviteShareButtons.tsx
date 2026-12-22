"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  buildInviteMessage,
  buildTelegramShareUrl,
  buildTrackedInviteUrl,
  buildWhatsAppShareUrl,
  type InviteShareChannel,
} from "@/lib/invite-share";

interface Props {
  circleId: string;
  circleName: string;
}

export function InviteShareButtons({ circleId, circleName }: Props) {
  const [busy, setBusy] = useState<InviteShareChannel | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInviteUrl = async (): Promise<string> => {
    const res = await fetch(`/api/circles/${circleId}/invite`);
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data.inviteUrl as string;
  };

  const handleShare = async (channel: InviteShareChannel) => {
    setBusy(channel);
    setError(null);
    try {
      const inviteUrl = await fetchInviteUrl();
      const trackedUrl = buildTrackedInviteUrl(inviteUrl, channel);

      if (channel === "copy_link") {
        await navigator.clipboard.writeText(trackedUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 3000);
        return;
      }

      // Web Share API on devices that support it (mobile); otherwise deep link.
      if (typeof navigator.share === "function") {
        await navigator.share({
          title: circleName,
          text: buildInviteMessage(circleName),
          url: trackedUrl,
        });
        return;
      }

      window.location.href =
        channel === "whatsapp"
          ? buildWhatsAppShareUrl(trackedUrl, circleName)
          : buildTelegramShareUrl(trackedUrl, circleName);
    } catch (err) {
      // User dismissing the native share sheet is not an error.
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to create invite link");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => handleShare("whatsapp")}
        disabled={busy !== null}
        loading={busy === "whatsapp"}
      >
        Share via WhatsApp
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => handleShare("telegram")}
        disabled={busy !== null}
        loading={busy === "telegram"}
      >
        Share via Telegram
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => handleShare("copy_link")}
        disabled={busy !== null}
        loading={busy === "copy_link"}
      >
        {copied ? "Link Copied!" : "Copy Invite Link"}
      </Button>
      {error && (
        <p style={{ width: "100%", fontSize: "var(--text-xs)", color: "var(--color-error)" }}>{error}</p>
      )}
    </>
  );
}
