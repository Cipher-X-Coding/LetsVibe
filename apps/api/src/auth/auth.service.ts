import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { invites, passwordResets, sessions, users, workspaces } from '../db/schema.js';
import { acceptInvite, usable } from '../workspaces/invites.js';
import { newToken, sha256 } from './crypto.js';
import type { User } from './session.js';

const isUniqueViolation = (e: unknown) =>
  (e as { code?: string }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505';

@Injectable()
export class AuthService {
  // Verified against when the email is unknown, so response time does not reveal which emails exist.
  private readonly dummyHash = hash('unused-password-for-timing');

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Every new user gets their own workspace. An invite link also makes them a member right away.
   * With `gated`, only the very first account and invite holders get through.
   */
  async create(
    values: { name: string; email?: string; mobile?: string; password?: string },
    options: { gated?: boolean; invite?: string } = {},
  ): Promise<User & { joined?: string }> {
    const passwordHash = values.password ? await hash(values.password) : null;
    try {
      return await this.db.transaction(async (tx) => {
        if (options.gated && !options.invite) {
          // Two people must not both become "the first".
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ravand-first-user'))`);
          if ((await tx.select({ id: users.id }).from(users).limit(1)).length) {
            throw new ForbiddenException('ثبت‌نام بسته است؛ از مالک لینک دعوت بگیرید');
          }
        }
        const [user] = await tx.insert(users)
          .values({ name: values.name, email: values.email, mobile: values.mobile, passwordHash })
          .returning();
        await tx.insert(workspaces).values({ name: `فضای کاری ${values.name}`, ownerId: user!.id });
        const joined = options.invite ? await acceptInvite(tx, options.invite, user!.id) : undefined;
        return { ...user!, joined };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('با این مشخصات قبلاً ثبت‌نام شده است');
      throw e;
    }
  }

  async hasUsers(): Promise<boolean> {
    return (await this.db.select({ id: users.id }).from(users).limit(1)).length > 0;
  }

  /** The first account belongs to whoever installed the server. */
  async isAdmin(userId: string): Promise<boolean> {
    const [first] = await this.db.select({ id: users.id }).from(users).orderBy(users.createdAt, users.id).limit(1);
    return first?.id === userId;
  }

  /** A link that works once, for a day. */
  async resetToken(userId: string): Promise<string> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new NotFoundException('پیدا نشد');
    if (!user.email) throw new ConflictException('این حساب ورود با ایمیل ندارد');
    const token = newToken();
    await this.db.delete(passwordResets).where(eq(passwordResets.userId, userId));
    await this.db.insert(passwordResets)
      .values({ tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + 24 * 3_600_000) });
    return token;
  }

  /** Sets the new password and signs the account out everywhere. */
  async resetPassword(token: string, password: string): Promise<void> {
    const passwordHash = await hash(password);
    await this.db.transaction(async (tx) => {
      const [reset] = await tx.delete(passwordResets)
        .where(and(eq(passwordResets.tokenHash, sha256(token)), gt(passwordResets.expiresAt, new Date()))).returning();
      if (!reset) throw new NotFoundException('لینک بازیابی معتبر نیست یا منقضی شده است');
      await tx.update(users).set({ passwordHash }).where(eq(users.id, reset.userId));
      await tx.delete(sessions).where(eq(sessions.userId, reset.userId));
    });
  }

  /** Needs the current password, so an unlocked device alone cannot take the account over. */
  async changePassword(user: User, current: string, password: string): Promise<void> {
    // 400 rather than 401: the session is fine, only the typed password is wrong.
    if (!user.passwordHash || !(await verify(user.passwordHash, current))) throw new BadRequestException('رمز فعلی نادرست است');
    const passwordHash = await hash(password);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, user.id));
      // A reset link made earlier must not undo this.
      await tx.delete(passwordResets).where(eq(passwordResets.userId, user.id));
    });
  }

  /** The shared user for AUTH_DISABLED. It has no password, so it cannot be signed into. */
  async demo(): Promise<User> {
    const email = 'demo@ravand.invalid';
    const find = async () => (await this.db.select().from(users).where(eq(users.email, email)))[0];
    const existing = await find();
    if (existing) return existing;
    try {
      return await this.create({ name: 'کاربر آزمایشی', email });
    } catch (e) {
      // Parallel first requests: another one created it.
      if (e instanceof ConflictException) return (await find())!;
      throw e;
    }
  }

  /** Whether an invite link can still be used. */
  async invited(token: string): Promise<boolean> {
    return (await this.db.select({ id: invites.workspaceId }).from(invites).where(usable(token))).length > 0;
  }

  async byPassword(email: string, password: string): Promise<User> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email));
    const ok = await verify(user?.passwordHash ?? await this.dummyHash, password);
    if (!user?.passwordHash || !ok) throw new UnauthorizedException('ایمیل یا رمز عبور نادرست است');
    return user;
  }

  async byMobile(mobile: string): Promise<User | undefined> {
    const [user] = await this.db.select().from(users).where(eq(users.mobile, mobile));
    return user;
  }

  async addEmail(user: User, email: string, password: string): Promise<void> {
    if (user.email) throw new ConflictException('ایمیل قبلاً ثبت شده است');
    await this.update(user.id, { email, passwordHash: await hash(password) }, 'این ایمیل متعلق به حساب دیگری است');
  }

  async addMobile(user: User, mobile: string): Promise<void> {
    if (user.mobile) throw new ConflictException('موبایل قبلاً ثبت شده است');
    await this.update(user.id, { mobile }, 'این شماره متعلق به حساب دیگری است');
  }

  private async update(id: string, values: Partial<User>, conflict: string): Promise<void> {
    try {
      await this.db.update(users).set(values).where(eq(users.id, id));
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(conflict);
      throw e;
    }
  }
}
