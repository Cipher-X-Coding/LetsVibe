import { timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException, BadRequestException, HttpException, Inject, Injectable, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { and, count, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { smsEnabled, type Config } from '../config.js';
import { CONFIG, DB, type Db } from '../db/db.js';
import { otpCodes } from '../db/schema.js';
import { hashCode, newCode } from './crypto.js';
import { sendCode, type SmsError } from './sms.js';

export type OtpPurpose = 'login' | 'link';
const TTL_MS = 2 * 60_000;
const RESEND_MS = 60_000;
const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly config: Config) {}

  /**
   * With `deliver` false the request is counted like any other but nothing is sent: the caller does not
   * want to pay for, or reveal anything about, a number that has no business here.
   */
  async send(mobile: string, purpose: OtpPurpose, deliver = true): Promise<{ devCode?: string }> {
    if (!smsEnabled(this.config)) throw new ServiceUnavailableException('سرویس پیامک تنظیم نشده است');
    const value = newCode();
    const id = await this.db.transaction(async (tx) => {
      // Serialises concurrent requests for one number so the limits cannot be raced.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${mobile}))`);
      const since = (ms: number) => and(eq(otpCodes.mobile, mobile), gt(otpCodes.createdAt, new Date(Date.now() - ms)));
      const [recent] = await tx.select({ n: count() }).from(otpCodes).where(since(RESEND_MS));
      if (recent!.n > 0) throw new HttpException('برای ارسال دوباره یک دقیقه صبر کنید', 429);
      const [hour] = await tx.select({ n: count() }).from(otpCodes).where(since(3_600_000));
      if (hour!.n >= MAX_PER_HOUR) throw new HttpException('تعداد درخواست کد زیاد است؛ بعداً تلاش کنید', 429);
      const [row] = await tx.insert(otpCodes).values({
        mobile, purpose,
        codeHash: hashCode(this.config.appSecret, mobile, value),
        expiresAt: new Date(Date.now() + TTL_MS),
      }).returning({ id: otpCodes.id });
      return row!.id;
    });
    if (!deliver) return {};
    if (this.config.otpDevEcho) return { devCode: value };
    try {
      await sendCode(this.config.sms!, mobile, value);
    } catch (e) {
      // The reason is for the server's log; it never carries the key or the code.
      new Logger('SMS').warn((e as Error).message);
      // Nothing went out, so it should not count against trying again.
      if ((e as SmsError).rejected) await this.db.delete(otpCodes).where(eq(otpCodes.id, id));
      throw new BadGatewayException('ارسال پیامک انجام نشد؛ کمی بعد دوباره تلاش کنید');
    }
    return {};
  }

  /** Checks the latest code. The returned `consume` must be called once the code has been used. */
  async check(mobile: string, purpose: OtpPurpose, value: string): Promise<{ consume: () => Promise<void> }> {
    const invalid = () => new BadRequestException('کد نادرست یا منقضی است');
    const [latest] = await this.db.select({ id: otpCodes.id }).from(otpCodes)
      .where(and(eq(otpCodes.mobile, mobile), eq(otpCodes.purpose, purpose)))
      .orderBy(desc(otpCodes.createdAt)).limit(1);
    if (!latest) throw invalid();
    const [row] = await this.db.update(otpCodes).set({ attempts: sql`${otpCodes.attempts} + 1` })
      .where(and(
        eq(otpCodes.id, latest.id), isNull(otpCodes.consumedAt),
        gt(otpCodes.expiresAt, new Date()), lt(otpCodes.attempts, MAX_ATTEMPTS),
      )).returning();
    if (!row) throw invalid();
    const actual = hashCode(this.config.appSecret, mobile, value);
    if (!timingSafeEqual(Buffer.from(actual), Buffer.from(row.codeHash))) throw invalid();
    return {
      consume: async () => {
        const used = await this.db.update(otpCodes).set({ consumedAt: new Date() })
          .where(and(eq(otpCodes.id, row.id), isNull(otpCodes.consumedAt))).returning({ id: otpCodes.id });
        if (!used.length) throw invalid();
      },
    };
  }
}
