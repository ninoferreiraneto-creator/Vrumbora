/**
 * Demo environments only: where the last sign-in codes are kept so the presenter can
 * read them in the admin console instead of receiving a real SMS. Never in production:
 * the provider refuses to be built there and env validation refuses DEMO_MODE.
 */
export const DEMO_OTP_INDEX = 'demo:otp:index';
export const demoOtpKey = (phoneE164: string) => `demo:otp:${phoneE164}`;
export const DEMO_OTP_KEEP = 50;
