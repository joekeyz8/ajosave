import logger from "@/lib/logger";
import { query } from "@/lib/db";
import {
  sendPayoutReminderSms,
  sendPayoutProcessedSms,
  sendMissedContributionSms,
  sendContributionReminderSms,
  sendContributionReceivedSms,
  sendJoinRequestApprovedSms,
  sendJoinRequestRejectedSms,
  sendCircleCancelledSms,
  sendCircleCancelledNoRefundSms,
  sendCirclePausedSms,
  sendCircleResumedSms,
  sendWaitlistSpotOpenedSms,
} from "@/lib/sms";
import {
  sendPayoutReminderEmail,
  sendPayoutProcessedEmail,
  sendMissedContributionEmail,
  sendContributionReminderEmail,
  sendContributionReceivedEmail,
  sendJoinRequestApprovedEmail,
  sendJoinRequestRejectedEmail,
  sendCircleCancelledEmail,
  sendCirclePausedEmail,
  sendCircleResumedEmail,
  sendCircleCompletedEmail,
  sendInviteRedeemedEmail,
  sendContributionReceiptEmail,
} from "@/lib/email";

interface UserDetails {
  phone: string | null;
  email: string | null;
  displayName: string;
  smsNotificationsEnabled: boolean;
  emailNotificationsEnabled: boolean;
  pushNotificationsEnabled: boolean;
  payoutRemindersEnabled: boolean;
}

export type NotificationChannel = "sms" | "email" | "push";

export interface NotificationChannelPreferences {
  sms: boolean;
  email: boolean;
  push: boolean;
}

export interface EffectiveNotificationChannelPreferences extends NotificationChannelPreferences {
  /** Whether the user has a phone number on file (SMS can only be delivered if true). */
  smsAvailable: boolean;
  /** Whether the user has an email address on file (email can only be delivered if true). */
  emailAvailable: boolean;
}

/**
 * Channels that are enabled by default for a user who has never opted in or out.
 * Transactional notifications (payout alerts, contribution reminders) are always
 * delivered on the channels the user has available; opt-in channels default to off.
 */
export const DEFAULT_NOTIFICATION_CHANNELS: NotificationChannelPreferences = {
  sms: true,
  email: true,
  push: false,
};

async function getUserDetails(userId: string): Promise<UserDetails | null> {
  const { rows } = await query(
    "SELECT phone, email, display_name AS \"displayName\", sms_notifications_enabled AS \"smsNotificationsEnabled\", email_notifications_enabled AS \"emailNotificationsEnabled\", push_notifications_enabled AS \"pushNotificationsEnabled\", payout_reminders_enabled AS \"payoutRemindersEnabled\" FROM users WHERE id = $1",
    [userId]
  );
  return rows[0] || null;
}

interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface PushDeviceTokenRecord {
  token: string;
  platform: string;
}

/**
 * Deliver a push notification to all registered web push subscriptions and
 * Capacitor/FCM device tokens for a user. Failures are logged, never thrown.
 */
async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; data?: Record<string, unknown> }
): Promise<void> {
  const [subscriptionsResult, tokensResult] = await Promise.allSettled([
    query(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
      [userId]
    ),
    query(
      "SELECT token, platform FROM push_device_tokens WHERE user_id = $1",
      [userId]
    ),
  ]);

  const subscriptions: PushSubscriptionRecord[] =
    subscriptionsResult.status === "fulfilled" ? subscriptionsResult.value.rows : [];
  const deviceTokens: PushDeviceTokenRecord[] =
    tokensResult.status === "fulfilled" ? tokensResult.value.rows : [];

  if (subscriptionsResult.status === "rejected") {
    logger.error(`Failed to load web push subscriptions for ${userId}:`, subscriptionsResult.reason);
  }
  if (tokensResult.status === "rejected") {
    logger.error(`Failed to load push device tokens for ${userId}:`, tokensResult.reason);
  }

  const deliveries: Promise<void>[] = [];

  // Web push (service worker) subscriptions
  for (const subscription of subscriptions) {
    deliveries.push(
      (async () => {
        try {
          const { sendWebPush } = await import("@/lib/push");
          await sendWebPush(
            {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            payload
          );
        } catch (error) {
          logger.error(`Failed to send web push to ${userId}:`, error);
        }
      })()
    );
  }

  // Mobile (Capacitor / FCM) device tokens
  for (const device of deviceTokens) {
    deliveries.push(
      (async () => {
        try {
          const { sendDevicePush } = await import("@/lib/push");
          await sendDevicePush(device.token, device.platform, payload);
        } catch (error) {
          logger.error(`Failed to send device push to ${userId}:`, error);
        }
      })()
    );
  }

  if (deliveries.length > 0) {
    await Promise.allSettled(deliveries);
  }
}

/**
 * Send a push notification 24 hours before a scheduled payout.
 * Respects the user's push and payout-reminder preferences.
 */
export async function notifyPayoutReminderPush(
  userId: string,
  circleName: string,
  amount: string,
  hoursUntilPayout: number = 24
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;
  if (!userDetails.pushNotificationsEnabled || !userDetails.payoutRemindersEnabled) return;

  try {
    await sendPushToUser(userId, {
      title: "Payout coming up",
      body: `Your ${amount} USDC payout from "${circleName}" is scheduled in ${hoursUntilPayout} hours.`,
      data: {
        type: "payout_reminder",
        circleName,
        amount,
        hoursUntilPayout,
      },
    });
  } catch (error) {
    logger.error(`Failed to send payout reminder push to ${userId}:`, error);
  }
}

/**
 * Send a push notification to the payout recipient when a payout is processed.
 */
export async function notifyPayoutProcessedPush(
  recipientUserId: string,
  circleName: string,
  amount: string
): Promise<void> {
  const userDetails = await getUserDetails(recipientUserId);
  if (!userDetails) return;
  if (!userDetails.pushNotificationsEnabled) return;

  try {
    await sendPushToUser(recipientUserId, {
      title: "Payout processed",
      body: `Your ${amount} USDC payout from "${circleName}" has been processed.`,
      data: {
        type: "payout_processed",
        circleName,
        amount,
      },
    });
  } catch (error) {
    logger.error(`Failed to send payout processed push to ${recipientUserId}:`, error);
  }
}

/**
 * Read the per-channel notification preferences for a user.
 * Falls back to DEFAULT_NOTIFICATION_CHANNELS for any channel that has not been set.
 */
export async function getNotificationChannelPreferences(
  userId: string
): Promise<NotificationChannelPreferences> {
  const { rows } = await query(
    "SELECT sms_notifications_enabled AS \"sms\", email_notifications_enabled AS \"email\", push_notifications_enabled AS \"push\" FROM users WHERE id = $1",
    [userId]
  );
  const row = rows[0];
  if (!row) return { ...DEFAULT_NOTIFICATION_CHANNELS };

  return {
    sms: row.sms ?? DEFAULT_NOTIFICATION_CHANNELS.sms,
    email: row.email ?? DEFAULT_NOTIFICATION_CHANNELS.email,
    push: row.push ?? DEFAULT_NOTIFICATION_CHANNELS.push,
  };
}

/**
 * Resolve the effective channel preferences for a user, taking into account
 * whether the user has the contact details required to receive each channel.
 */
export async function getEffectiveNotificationChannelPreferences(
  userId: string
): Promise<EffectiveNotificationChannelPreferences> {
  const userDetails = await getUserDetails(userId);
  const prefs = await getNotificationChannelPreferences(userId);

  const smsAvailable = Boolean(userDetails?.phone);
  const emailAvailable = Boolean(userDetails?.email);

  return {
    sms: prefs.sms && smsAvailable,
    email: prefs.email && emailAvailable,
    push: prefs.push,
    smsAvailable,
    emailAvailable,
  };
}

/**
 * Update a single notification channel preference for a user.
 * Used by the settings page to persist toggles immediately.
 */
export async function updateNotificationChannelPreference(
  userId: string,
  channel: NotificationChannel,
  enabled: boolean
): Promise<void> {
  const column = {
    sms: "sms_notifications_enabled",
    email: "email_notifications_enabled",
    push: "push_notifications_enabled",
  }[channel];

  if (!column) {
    throw new Error(`Unknown notification channel: ${channel}`);
  }

  await query(`UPDATE users SET ${column} = $1 WHERE id = $2`, [enabled, userId]);
}

/**
 * Update all notification channel preferences for a user in a single query.
 */
export async function updateNotificationChannelPreferences(
  userId: string,
  prefs: Partial<NotificationChannelPreferences>
): Promise<void> {
  const updates: string[] = [];
  const values: unknown[] = [];

  if (prefs.sms !== undefined) {
    values.push(prefs.sms);
    updates.push(`sms_notifications_enabled = $${values.length}`);
  }
  if (prefs.email !== undefined) {
    values.push(prefs.email);
    updates.push(`email_notifications_enabled = $${values.length}`);
  }
  if (prefs.push !== undefined) {
    values.push(prefs.push);
    updates.push(`push_notifications_enabled = $${values.length}`);
  }

  if (updates.length === 0) return;

  values.push(userId);
  await query(
    `UPDATE users SET ${updates.join(", ")} WHERE id = $${values.length}`,
    values
  );
}

/**
 * Send payout reminder 24 hours before payout
 */
export async function notifyPayoutReminder(
  userId: string,
  circleName: string,
  amount: string,
  hoursUntilPayout: number = 24
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  let sent = false;

  // Try SMS first
  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      await sendPayoutReminderSms(userDetails.phone, circleName, amount, hoursUntilPayout);
      sent = true;
    } catch (error) {
      logger.error(`Failed to send payout reminder SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email, and either SMS failed or not sent
  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendPayoutReminderEmail(userDetails.email, userDetails.displayName, circleName, amount, hoursUntilPayout, userId);
    } catch (error) {
      logger.error(`Failed to send payout reminder email to ${userId}:`, error);
    }
  }

  // Try push notification if enabled
  if (userDetails.pushNotificationsEnabled && userDetails.payoutRemindersEnabled) {
    await notifyPayoutReminderPush(userId, circleName, amount, hoursUntilPayout);
  }
}

export type ReminderChannel = "sms" | "email";

export interface ContributionReminderChannels {
  sms: boolean;
  email: boolean;
}

export interface ContributionReminderResult {
  status: "sent" | "failed" | "skipped";
  channels: ReminderChannel[];
  failedChannels: ReminderChannel[];
  windowHours: number;
}

/**
 * Resolve the reminder window label used in message copy for the
 * 48h / 24h / 2h reminder schedule.
 */
export function getReminderWindowLabel(hoursLeft: number): string {
  if (hoursLeft <= 2) return "final";
  if (hoursLeft <= 24) return "24h";
  return "48h";
}

/**
 * Send a contribution reminder to a member before the cycle deadline.
 * Respects the resolved reminder channels (from reminder preferences) rather
 * than always attempting both SMS and email. Logs but does not throw if a
 * delivery fails, and returns a result so callers can record delivery
 * analytics.
 */
export async function notifyContributionReminder(
  userId: string,
  circleName: string,
  amount: string,
  hoursLeft: number,
  channels?: ContributionReminderChannels
): Promise<ContributionReminderResult> {
  const windowHours = hoursLeft;
  const result: ContributionReminderResult = {
    status: "skipped",
    channels: [],
    failedChannels: [],
    windowHours,
  };

  const userDetails = await getUserDetails(userId);
  if (!userDetails) return result;

  const allowSms = channels ? channels.sms : true;
  const allowEmail = channels ? channels.email : true;

  const canSms = allowSms && userDetails.smsNotificationsEnabled && !!userDetails.phone;
  const canEmail = allowEmail && userDetails.emailNotificationsEnabled && !!userDetails.email;

  if (!canSms && !canEmail) return result;

  const windowLabel = getReminderWindowLabel(hoursLeft);

  // Try SMS first
  if (canSms && userDetails.phone) {
    try {
      await sendContributionReminderSms(userDetails.phone, circleName, amount, hoursLeft);
      result.channels.push("sms");
    } catch (error) {
      result.failedChannels.push("sms");
      logger.error(`Failed to send contribution reminder SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email
  if (canEmail && userDetails.email) {
    try {
      const dueDate = new Date(Date.now() + hoursLeft * 60 * 60 * 1000);
      await sendContributionReminderEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        amount,
        "USDC",
        dueDate,
        userId,
        windowLabel
      );
      result.channels.push("email");
    } catch (error) {
      result.failedChannels.push("email");
      logger.error(`Failed to send contribution reminder email to ${userId}:`, error);
    }
  }

  if (result.channels.length > 0) {
    result.status = "sent";
  } else if (result.failedChannels.length > 0) {
    result.status = "failed";
  }

  return result;
}

/**
 * Notify all circle members when a payout is processed
 */
export async function notifyPayoutProcessed(
  memberUserIds: string[],
  circleName: string,
  amount: string,
  recipientName: string
): Promise<void> {
  const notifications = memberUserIds.map(async (userId) => {
    const userDetails = await getUserDetails(userId);
    if (!userDetails) return;

    let sent = false;

    // Try SMS first
    if (userDetails.smsNotificationsEnabled && userDetails.phone) {
      try {
        await sendPayoutProcessedSms(userDetails.phone, circleName, amount, recipientName);
        sent = true;
      } catch (error) {
        logger.error(`Failed to send payout processed SMS to ${userId}:`, error);
      }
    }

    // Try email if enabled, has email
    if (userDetails.emailNotificationsEnabled && userDetails.email) {
      try {
        await sendPayoutProcessedEmail(userDetails.email, userDetails.displayName, circleName, amount, recipientName, userId);
      } catch (error) {
        logger.error(`Failed to send payout processed email to ${userId}:`, error);
      }
    }

    // Try push notification if enabled
    if (userDetails.pushNotificationsEnabled) {
      await sendPushToUser(userId, {
        title: "Payout processed",
        body: `${recipientName} received a ${amount} USDC payout from "${circleName}".`,
        data: {
          type: "payout_processed",
          circleName,
          amount,
          recipientName,
        },
      });
    }
  });

  await Promise.allSettled(notifications);
}

/**
 * Notify member when they miss a contribution
 */
export async function notifyMissedContribution(
  userId: string,
  circleName: string,
  amount: string
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  let sent = false;

  // Try SMS first
  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      await sendMissedContributionSms(userDetails.phone, circleName, amount);
      sent = true;
    } catch (error) {
      logger.error(`Failed to send missed contribution SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email
  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendMissedContributionEmail(userDetails.email, userDetails.displayName, circleName, amount, userId);
    } catch (error) {
      logger.error(`Failed to send missed contribution email to ${userId}:`, error);
    }
  }
}

/**
 * Notify member when their contribution is confirmed
 */
export async function notifyContributionReceived(
  userId: string,
  circleName: string,
  amount: string,
  cycleNumber: number
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  let sent = false;

  // Try SMS first
  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      await sendContributionReceivedSms(userDetails.phone, circleName, amount, cycleNumber);
      sent = true;
    } catch (error) {
      logger.error(`Failed to send contribution received SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email
  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendContributionReceivedEmail(userDetails.email, userDetails.displayName, circleName, amount, cycleNumber, userId);
    } catch (error) {
      logger.error(`Failed to send contribution received email to ${userId}:`, error);
    }
  }
}

/**
 * Send a contribution payment receipt email to the member.
 * Includes amount in NGN and USDC, circle name, cycle number, timestamp and reference number.
 * Respects the user's email notification preference; failures are logged and never thrown.
 */
export async function notifyContributionReceipt(
  userId: string,
  circleName: string,
  amountUsdc: string,
  amountNgn: string,
  cycleNumber: number,
  referenceNumber: string,
  paidAt: Date = new Date()
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendContributionReceiptEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        amountUsdc,
        amountNgn,
        cycleNumber,
        referenceNumber,
        paidAt,
        userId
      );
    } catch (error) {
      logger.error(`Failed to send contribution receipt email to ${userId}:`, error);
    }
  }
}

/**
 * Notify member when their join request is approved
 */
export async function notifyJoinRequestApproved(
  userId: string,
  circleName: string
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  let sent = false;

  // Try SMS first
  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      await sendJoinRequestApprovedSms(userDetails.phone, circleName);
      sent = true;
    } catch (error) {
      logger.error(`Failed to send join request approved SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email
  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendJoinRequestApprovedEmail(userDetails.email, userDetails.displayName, circleName, userId);
    } catch (error) {
      logger.error(`Failed to send join request approved email to ${userId}:`, error);
    }
  }
}

/**
 * Notify member when their join request is rejected
 */
export async function notifyJoinRequestRejected(
  userId: string,
  circleName: string
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  let sent = false;

  // Try SMS first
  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      await sendJoinRequestRejectedSms(userDetails.phone, circleName);
      sent = true;
    } catch (error) {
      logger.error(`Failed to send join request rejected SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email
  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendJoinRequestRejectedEmail(userDetails.email, userDetails.displayName, circleName, userId);
    } catch (error) {
      logger.error(`Failed to send join request rejected email to ${userId}:`, error);
    }
  }
}

/**
 * Toggle SMS notifications for a user
 */
export async function toggleSmsNotifications(
  userId: string,
  enabled: boolean
): Promise<void> {
  await query(
    "UPDATE users SET sms_notifications_enabled = $1 WHERE id = $2",
    [enabled, userId]
  );
}

/**
 * Toggle push notifications for a user
 */
export async function togglePushNotifications(
  userId: string,
  enabled: boolean
): Promise<void> {
  await query(
    "UPDATE users SET push_notifications_enabled = $1 WHERE id = $2",
    [enabled, userId]
  );
}

/**
 * Toggle payout reminder notifications for a user
 */
export async function togglePayoutReminders(
  userId: string,
  enabled: boolean
): Promise<void> {
  await query(
    "UPDATE users SET payout_reminders_enabled = $1 WHERE id = $2",
    [enabled, userId]
  );
}

/**
 * Notify circle creator (admin) that a member defaulted and a penalty was recorded.
 */
export async function notifyAdminOfDefault(
  adminUserId: string,
  defaulterUserId: string,
  circleName: string,
  penaltyAmount: string
): Promise<void> {
  if (!(await canSendSms(adminUserId))) return;
  const phone = await getUserPhone(adminUserId);
  if (!phone) return;

  try {
    const message = `Ajosave: A member defaulted in "${circleName}". Penalty of ${penaltyAmount} USDC recorded.`;
    await sendSms(phone, message);
  } catch (error) {
    logger.error(`Failed to notify admin ${adminUserId} about default:`, error);
  }
}

/**
 * Notify all circle members when the circle completes (all payouts done)
 */
export async function notifyCircleCompleted(
  memberUserIds: string[],
  circleName: string
): Promise<void> {
  const notifications = memberUserIds.map(async (userId) => {
    const userDetails = await getUserDetails(userId);
    if (!userDetails) return;

    let sent = false;

    // Try SMS first
    if (userDetails.smsNotificationsEnabled && userDetails.phone) {
      try {
        await sendPayoutProcessedSms(userDetails.phone, circleName, "0", "everyone — the circle is complete!");
        sent = true;
      } catch (error) {
        logger.error(`Failed to send circle completed SMS to ${userId}:`, error);
      }
    }

    // Try email if enabled, has email
    if (userDetails.emailNotificationsEnabled && userDetails.email) {
      try {
        await sendCircleCompletedEmail(userDetails.email, userDetails.displayName, circleName, userId);
      } catch (error) {
        logger.error(`Failed to send circle completed email to ${userId}:`, error);
      }
    }
  });

  await Promise.allSettled(notifications);
}

/**
 * Notify a member that their circle was cancelled.
 * If a refund was issued, include the amount; otherwise send a no-refund variant.
 */
export async function notifyCircleCancelled(
  userId: string,
  circleName: string,
  refundAmountUsdc: string | null
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  let sent = false;

  // Try SMS first
  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      if (refundAmountUsdc) {
        await sendCircleCancelledSms(userDetails.phone, circleName, refundAmountUsdc);
      } else {
        await sendCircleCancelledNoRefundSms(userDetails.phone, circleName);
      }
      sent = true;
    } catch (error) {
      logger.error(`Failed to send circle cancelled SMS to ${userId}:`, error);
    }
  }

  // Try email if enabled, has email
  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendCircleCancelledEmail(userDetails.email, userDetails.displayName, circleName, refundAmountUsdc, userId);
    } catch (error) {
      logger.error(`Failed to send circle cancelled email to ${userId}:`, error);
    }
  }
}

/**
 * Notify all circle members when the circle is paused
 */
export async function notifyCirclePaused(
  memberUserIds: string[],
  circleName: string,
  reason?: string | null
): Promise<void> {
  const notifications = memberUserIds.map(async (userId) => {
    const userDetails = await getUserDetails(userId);
    if (!userDetails) return;

    let sent = false;

    // Try SMS first
    if (userDetails.smsNotificationsEnabled && userDetails.phone) {
      try {
        await sendCirclePausedSms(userDetails.phone, circleName, reason ?? undefined);
        sent = true;
      } catch (error) {
        logger.error(`Failed to send circle paused SMS to ${userId}:`, error);
      }
    }

    // Try email if enabled, has email
    if (userDetails.emailNotificationsEnabled && userDetails.email) {
      try {
        await sendCirclePausedEmail(userDetails.email, userDetails.displayName, circleName, userId, reason ?? undefined);
      } catch (error) {
        logger.error(`Failed to send circle paused email to ${userId}:`, error);
      }
    }
  });

  await Promise.allSettled(notifications);
}

/**
 * Notify all circle members when the circle is resumed
 */
export async function notifyCircleResumed(
  memberUserIds: string[],
  circleName: string,
  reason?: string | null
): Promise<void> {
  const notifications = memberUserIds.map(async (userId) => {
    const userDetails = await getUserDetails(userId);
    if (!userDetails) return;

    let sent = false;

    // Try SMS first
    if (userDetails.smsNotificationsEnabled && userDetails.phone) {
      try {
        await sendCircleResumedSms(userDetails.phone, circleName, reason ?? undefined);
        sent = true;
      } catch (error) {
        logger.error(`Failed to send circle resumed SMS to ${userId}:`, error);
      }
    }

    // Try email if enabled, has email
    if (userDetails.emailNotificationsEnabled && userDetails.email) {
      try {
        await sendCircleResumedEmail(userDetails.email, userDetails.displayName, circleName, userId, reason ?? undefined);
      } catch (error) {
        logger.error(`Failed to send circle resumed email to ${userId}:`, error);
      }
    }
  });

  await Promise.allSettled(notifications);
}

/**
 * Notify a circle creator that one of their invite links was redeemed.
 * Invite links are single-use, so this confirms the invite has been consumed.
 * Notification failures are logged and never thrown.
 */
export async function notifyInviteRedeemed(
  issuerId: string,
  circleName: string,
  _redeemerId: string
): Promise<void> {
  const userDetails = await getUserDetails(issuerId);
  if (!userDetails) return;

  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendInviteRedeemedEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        issuerId
      );
    } catch (error) {
      logger.error(`Failed to send invite redeemed email to ${issuerId}:`, error);
    }
  }
}

/**
 * Notify a user that a spot has opened in a circle's waitlist
 */
export async function notifyWaitlistSpotOpened(
  userId: string,
  circleName: string,
  joinLink: string
): Promise<void> {
  const user = await getUserDetails(userId);
  if (!user?.smsNotificationsEnabled || !user.phone) return;
  try {
    await sendWaitlistSpotOpenedSms(user.phone, circleName, joinLink);
  } catch (error) {
    logger.error(`Failed to send waitlist notification to ${userId}:`, error);
  }
}

/**
 * Notify circle admins that a member has submitted an early exit request
 * that requires their approval.
 */
export async function notifyAdminOfEarlyExitRequest(
  adminUserIds: string[],
  memberName: string,
  circleName: string,
  expiresAt: Date
): Promise<void> {
  const notifications = adminUserIds.map(async (adminUserId) => {
    const userDetails = await getUserDetails(adminUserId);
    if (!userDetails) return;

    const expiresLabel = expiresAt.toISOString();

    if (userDetails.smsNotificationsEnabled && userDetails.phone) {
      try {
        const message = `Ajosave: ${memberName} requested an early exit from "${circleName}". Review the request before ${expiresLabel}.`;
        await sendSms(userDetails.phone, message);
      } catch (error) {
        logger.error(`Failed to send early exit request SMS to admin ${adminUserId}:`, error);
      }
    }

    if (userDetails.emailNotificationsEnabled && userDetails.email) {
      try {
        await sendContributionReminderEmail(
          userDetails.email,
          userDetails.displayName,
          circleName,
          "early exit request",
          "USDC",
          expiresAt,
          adminUserId
        );
      } catch (error) {
        logger.error(`Failed to send early exit request email to admin ${adminUserId}:`, error);
      }
    }
  });

  await Promise.allSettled(notifications);
}

/**
 * Notify a member that their early exit request was approved and the exit
 * (including any penalty) has been processed.
 */
export async function notifyEarlyExitApproved(
  userId: string,
  circleName: string,
  penaltyAmount: string | null
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      const message = penaltyAmount
        ? `Ajosave: Your early exit from "${circleName}" was approved. A penalty of ${penaltyAmount} USDC was applied.`
        : `Ajosave: Your early exit from "${circleName}" was approved.`;
      await sendSms(userDetails.phone, message);
    } catch (error) {
      logger.error(`Failed to send early exit approved SMS to ${userId}:`, error);
    }
  }

  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendContributionReceivedEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        penaltyAmount ? `${penaltyAmount} (penalty)` : "0",
        0,
        userId
      );
    } catch (error) {
      logger.error(`Failed to send early exit approved email to ${userId}:`, error);
    }
  }
}

/**
 * Notify a member that their early exit request was denied and they remain
 * an active member of the circle.
 */
export async function notifyEarlyExitDenied(
  userId: string,
  circleName: string
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      const message = `Ajosave: Your early exit request for "${circleName}" was denied. You remain an active member.`;
      await sendSms(userDetails.phone, message);
    } catch (error) {
      logger.error(`Failed to send early exit denied SMS to ${userId}:`, error);
    }
  }

  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendJoinRequestRejectedEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        userId
      );
    } catch (error) {
      logger.error(`Failed to send early exit denied email to ${userId}:`, error);
    }
  }
}

/**
 * Notify a member that their pending early exit request was cancelled.
 * `expired` distinguishes an automatic 48h expiry from a member-initiated cancel.
 */
export async function notifyEarlyExitCancelled(
  userId: string,
  circleName: string,
  expired: boolean = false
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      const message = expired
        ? `Ajosave: Your early exit request for "${circleName}" expired after 48 hours and was cancelled.`
        : `Ajosave: Your early exit request for "${circleName}" was cancelled.`;
      await sendSms(userDetails.phone, message);
    } catch (error) {
      logger.error(`Failed to send early exit cancelled SMS to ${userId}:`, error);
    }
  }

  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendCircleCancelledEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        null,
        userId
      );
    } catch (error) {
      logger.error(`Failed to send early exit cancelled email to ${userId}:`, error);
    }
  }
}

/**
 * Notify a member that a partial contribution left an outstanding balance
 * that is now due.
 */
export async function notifyPartialContributionBalanceDue(
  userId: string,
  circleName: string,
  balanceAmount: string,
  dueDate?: Date
): Promise<void> {
  const userDetails = await getUserDetails(userId);
  if (!userDetails) return;

  if (userDetails.smsNotificationsEnabled && userDetails.phone) {
    try {
      const message = `Ajosave: You have an outstanding balance of ${balanceAmount} USDC in "${circleName}". Please complete your contribution.`;
      await sendSms(userDetails.phone, message);
    } catch (error) {
      logger.error(`Failed to send partial balance due SMS to ${userId}:`, error);
    }
  }

  if (userDetails.emailNotificationsEnabled && userDetails.email) {
    try {
      await sendContributionReminderEmail(
        userDetails.email,
        userDetails.displayName,
        circleName,
        balanceAmount,
        "USDC",
        dueDate ?? new Date(),
        userId
      );
    } catch (error) {
      logger.error(`Failed to send partial balance due email to ${userId}:`, error);
    }
  }
}