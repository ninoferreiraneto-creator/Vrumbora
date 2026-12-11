import { Logger } from '@nestjs/common';
import type { Env } from '../../env/env.js';

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  /** SOS and ride requests: deliver now even if the phone is idle. */
  urgent?: boolean;
}

/** Delivers push notifications. Returns the tokens the provider says are no longer valid. */
export interface PushSender {
  send(messages: PushMessage[]): Promise<{ invalidTokens: string[] }>;
}

/** Plain text messages to phone numbers (SOS alerts to people without the app). */
export interface SmsSender {
  send(phoneE164: string, text: string): Promise<boolean>;
}

/** Development and tests: writes pushes to the log. */
export class LogPushSender implements PushSender {
  private readonly logger = new Logger('Push');
  async send(messages: PushMessage[]): Promise<{ invalidTokens: string[] }> {
    for (const m of messages) this.logger.log(`[DEV ONLY] push to …${m.to.slice(-6)}: ${m.title} — ${m.body}`);
    return { invalidTokens: [] };
  }
}

/**
 * Expo push service (https://docs.expo.dev/push-notifications/sending-notifications/): one
 * API for Android (FCM) and iOS (APNs). Sends in batches of 100, the service's limit.
 */
export class ExpoPushSender implements PushSender {
  private readonly logger = new Logger('ExpoPush');
  constructor(private readonly accessToken: string | undefined) {}

  async send(messages: PushMessage[]): Promise<{ invalidTokens: string[] }> {
    const invalidTokens: string[] = [];
    for (let i = 0; i < messages.length; i += 100) {
      const batch = messages.slice(i, i + 100);
      try {
        const res = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
          },
          body: JSON.stringify(
            batch.map((m) => ({
              to: m.to,
              title: m.title,
              body: m.body,
              data: m.data,
              sound: 'default',
              priority: m.urgent ? 'high' : 'default',
              channelId: m.urgent ? 'urgent' : 'default',
            })),
          ),
          signal: AbortSignal.timeout(10_000),
        });
        const json = (await res.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
        json?.data?.forEach((r, k) => {
          if (r.status === 'error' && r.details?.error === 'DeviceNotRegistered') invalidTokens.push(batch[k]!.to);
        });
        if (!res.ok) this.logger.warn(`Expo push returned ${res.status}`);
      } catch (e) {
        this.logger.error(`Expo push failed: ${(e as Error).message}`);
      }
    }
    return { invalidTokens };
  }
}

/** Development only: writes the SMS to the log. Refused in production by env validation. */
export class ConsoleSmsSender implements SmsSender {
  private readonly logger = new Logger('ConsoleSms');
  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') throw new Error('ConsoleSmsSender must never be used in production');
  }
  async send(phoneE164: string, text: string): Promise<boolean> {
    this.logger.warn(`[DEV ONLY] SMS to ${phoneE164}: ${text}`);
    return true;
  }
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');
export const SMS_SENDER = Symbol('SMS_SENDER');

export const pushSenderFor = (env: Env): PushSender =>
  env.PUSH_PROVIDER === 'expo' ? new ExpoPushSender(env.EXPO_ACCESS_TOKEN) : new LogPushSender();

export const smsSenderFor = (env: Env): SmsSender => new ConsoleSmsSender(env.NODE_ENV);
