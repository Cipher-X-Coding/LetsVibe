import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { users, workspaces } from '../db/schema.js';
import type { User } from './session.js';

const isUniqueViolation = (e: unknown) =>
  (e as { code?: string }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505';

@Injectable()
export class AuthService {
  // Verified against when the email is unknown, so response time does not reveal which emails exist.
  private readonly dummyHash = hash('unused-password-for-timing');

  constructor(@Inject(DB) private readonly db: Db) {}

  /** Every new user gets their own workspace. */
  async create(values: { name: string; email?: string; mobile?: string; password?: string }): Promise<User> {
    const passwordHash = values.password ? await hash(values.password) : null;
    try {
      return await this.db.transaction(async (tx) => {
        const [user] = await tx.insert(users)
          .values({ name: values.name, email: values.email, mobile: values.mobile, passwordHash })
          .returning();
        await tx.insert(workspaces).values({ name: `فضای کاری ${values.name}`, ownerId: user!.id });
        return user!;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('با این مشخصات قبلاً ثبت‌نام شده است');
      throw e;
    }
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
