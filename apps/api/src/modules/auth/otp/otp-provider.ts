/**
 * Strategy interface for sending one-time codes. Each country config names a provider
 * key; real SMS/WhatsApp adapters are registered per market without touching auth logic.
 */
export interface OtpProvider {
  readonly key: string;
  send(input: { phoneE164: string; code: string; locale: string; ttlSec: number }): Promise<void>;
}

/** Multi-provider injection token: every OtpProvider is registered under this array. */
export const OTP_PROVIDERS = Symbol('OTP_PROVIDERS');
