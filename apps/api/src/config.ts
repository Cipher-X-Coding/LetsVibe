import type { SmsConfig } from './auth/sms.js';

export interface Config {
  production: boolean;
  port: number;
  databaseUrl: string;
  appSecret: string;
  /** Needed when the dashboard is shown inside a cross-site iframe (e.g. a hosted preview). */
  crossSiteCookie: boolean;
  /** Development only: return the OTP code in the API response instead of sending SMS. */
  otpDevEcho: boolean;
  /** Development only: skip sign-in and treat every request as one shared demo user. */
  authDisabled: boolean;
  /** Anyone may create an account. Otherwise only the first one, and people with an invite link. */
  openSignup: boolean;
  /** Where the backup service leaves its files; empty when there is none. */
  backupDir: string;
  /** Set once an SMS.ir key and template are configured; see deploy/sms.sh. */
  sms?: SmsConfig;
}

/** Whether codes can reach anyone, so whether sign-in with a mobile is offered. */
export const smsEnabled = (config: Config) => config.otpDevEcho || !!config.sms;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const databaseUrl = env.DATABASE_URL ?? (production ? '' : 'postgres://ravand:ravand@127.0.0.1:5433/ravand');
  const appSecret = env.APP_SECRET ?? (production ? '' : 'development-only-secret-do-not-use-in-prod');
  const otpDevEcho = env.OTP_DEV_ECHO === 'true';
  const authDisabled = env.AUTH_DISABLED === 'true';
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  if (appSecret.length < 32) throw new Error('APP_SECRET must be at least 32 characters');
  if (production && otpDevEcho) throw new Error('OTP_DEV_ECHO is not allowed in production');
  if (production && authDisabled) throw new Error('AUTH_DISABLED is not allowed in production');
  const templateId = Number(env.SMSIR_TEMPLATE_ID);
  const sms = env.SMSIR_API_KEY && Number.isSafeInteger(templateId) && templateId > 0
    ? { apiKey: env.SMSIR_API_KEY, templateId, parameter: env.SMSIR_PARAMETER || 'CODE', url: env.SMSIR_URL || 'https://api.sms.ir' }
    : undefined;
  return {
    sms,
    production,
    port: Number(env.PORT ?? 3001),
    databaseUrl,
    appSecret,
    crossSiteCookie: env.COOKIE_CROSS_SITE === 'true',
    otpDevEcho,
    authDisabled,
    openSignup: env.OPEN_SIGNUP ? env.OPEN_SIGNUP === 'true' : !production,
    backupDir: env.BACKUP_DIR ?? '',
  };
}
