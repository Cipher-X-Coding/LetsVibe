import {
  type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { and, eq, gt, ne } from 'drizzle-orm';
import type { CookieOptions, Request, Response } from 'express';
import type { Config } from '../config.js';
import { CONFIG, DB, type Db } from '../db/db.js';
import { sessions, users } from '../db/schema.js';
import { AuthService } from './auth.service.js';
import { newToken, sha256 } from './crypto.js';

export type User = typeof users.$inferSelect;
export type AuthedRequest = Request & { user: User };
const COOKIE = 'ravand_session';
const TTL_MS = 30 * 24 * 3_600_000;

@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly config: Config) {}

  private cookieOptions(): CookieOptions {
    const cross = this.config.crossSiteCookie;
    return {
      httpOnly: true, path: '/',
      secure: cross || this.config.production,
      sameSite: cross ? 'none' : 'lax',
      partitioned: cross,
    };
  }

  async start(res: Response, userId: string): Promise<void> {
    const token = newToken();
    await this.db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + TTL_MS) });
    res.cookie(COOKIE, token, { ...this.cookieOptions(), maxAge: TTL_MS });
  }

  async end(req: Request, res: Response): Promise<void> {
    const token: unknown = req.cookies?.[COOKIE];
    if (typeof token === 'string') await this.db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
    res.clearCookie(COOKIE, this.cookieOptions());
  }

  /** Signs the account out everywhere except the device making this request. */
  async endOthers(req: Request, userId: string): Promise<void> {
    const token: unknown = req.cookies?.[COOKIE];
    await this.db.delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, sha256(typeof token === 'string' ? token : ''))));
  }

  async user(req: Request): Promise<User | undefined> {
    const token: unknown = req.cookies?.[COOKIE];
    if (typeof token !== 'string') return undefined;
    const [row] = await this.db.select({ user: users }).from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
    return row?.user;
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = this.config.authDisabled ? await this.auth.demo() : await this.sessions.user(req);
    if (!user) throw new UnauthorizedException('ابتدا وارد شوید');
    req.user = user;
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<AuthedRequest>().user,
);
