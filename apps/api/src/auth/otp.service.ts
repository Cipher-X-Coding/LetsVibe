import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException, HttpException, Inject, Injectable, ServiceUnavailableException,
} from '@nestjs/common';
import { and, count, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import { CONFIG, DB, type Db } from '../db/db.js';
import { otpCodes } from '../db/schema.js';
import { hashCode, newCode } from './crypto.js';

export type OtpPurpose = 'login' | 'link';
const TTL_MS = 2 * 60_000;
const RESEND_MS = 60_000;
const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly config: Config) {}

  async send(mobile: string, purpose: OtpPurpose): Promise<{ devCode?: string }> {
    // No SMS provider has been chosen yet; only the development echo can deliver codes.
    if (!this.config.otpDevEcho) {
      throw new ServiceUnavailableException('سرویس پیامک هنوز تنظیم نشده است');
    }
    const value = newCode();
    await this.db.transaction(async (tx) => {
      // Serialises concurrent requests for one number so the limits cannot be raced.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${mobile}))`);
      const since = (ms: number) => and(eq(otpCodes.mobile, mobile), gt(otpCodes.createdAt, new Date(Date.now() - ms)));
      const [recent] = await tx.select({ n: count() }).from(otpCodes).where(since(RESEND_MS));
      if (recent!.n > 0) throw new HttpException('برای ارسال دوباره یک دقیقه صبر کنید', 429);
      const [hour] = await tx.select({ n: count() }).from(otpCodes).where(since(3_600_000));
      if (hour!.n >= MAX_PER_HOUR) throw new HttpException('تعداد درخواست کد زیاد است؛ بعداً تلاش کنید', 429);
      await tx.insert(otpCodes).values({
        mobile, purpose,
        codeHash: hashCode(this.config.appSecret, mobile, value),
        expiresAt: new Date(Date.now() + TTL_MS),
      });
    });
    return { devCode: value };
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
