import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { smsEnabled, type Config } from '../config.js';
import { CONFIG, DB, type Db } from '../db/db.js';
import { members, workspaces } from '../db/schema.js';
import * as v from '../validation.js';
import { SECTIONS } from '../workspaces/sections.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';
import { AuthGuard, CurrentUser, SessionService, type User } from './session.js';

const invite = z.string().min(20).max(100).optional();

/** Stricter per-IP limit for endpoints that accept or send credentials. */
const Strict = () => Throttle({ default: { limit: 10, ttl: 60_000 } });

@Controller('api')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Get('health')
  health() {
    return { ok: true };
  }

  /** What the sign-in page needs to know before anyone is signed in. */
  @Get('config')
  async publicConfig() {
    const first = !(await this.auth.hasUsers());
    return { signup: this.config.openSignup || first, first, sms: smsEnabled(this.config) };
  }

  @Strict() @Post('auth/register')
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { invite: token, ...input } = v.parse(
      z.object({ name: v.name, email: v.email, password: v.password, invite }), body);
    const user = await this.auth.create(input, { gated: !this.config.openSignup, invite: token });
    await this.sessions.start(res, user.id);
    return { ok: true, workspaceId: user.joined };
  }

  @Strict() @Post('auth/login') @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = v.parse(z.object({ email: v.email, password: z.string().min(1).max(128) }), body);
    const user = await this.auth.byPassword(input.email, input.password);
    await this.sessions.start(res, user.id);
    return { ok: true };
  }

  @Strict() @Post('auth/otp/request') @HttpCode(200)
  async requestOtp(@Body() body: unknown) {
    const input = v.parse(z.object({ mobile: v.mobile, invite }), body);
    // While sign-up is closed, a code only goes to an account's number or to someone holding an invite.
    const welcome = this.config.openSignup || !!(await this.auth.byMobile(input.mobile))
      || !(await this.auth.hasUsers()) || (!!input.invite && await this.auth.invited(input.invite));
    return this.otp.send(input.mobile, 'login', welcome);
  }

  @Strict() @Post('auth/otp/verify') @HttpCode(200)
  async verifyOtp(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = v.parse(z.object({ mobile: v.mobile, code: v.code, name: v.name.optional(), invite }), body);
    const checked = await this.otp.check(input.mobile, 'login', input.code);
    let user = await this.auth.byMobile(input.mobile);
    // New number: ask for a name first and keep the code usable for that second step.
    if (!user && !input.name) return { needsName: true };
    let workspaceId: string | undefined;
    if (!user) {
      const made = await this.auth.create({ name: input.name!, mobile: input.mobile }, { gated: !this.config.openSignup, invite: input.invite });
      user = made;
      workspaceId = made.joined;
    }
    await checked.consume();
    await this.sessions.start(res, user.id);
    return { ok: true, workspaceId };
  }

  // The token travels in the body so it does not end up in access logs.
  @Strict() @Post('auth/reset') @HttpCode(200)
  async reset(@Body() body: unknown) {
    const input = v.parse(z.object({ token: z.string().min(20).max(100), password: v.password }), body);
    await this.auth.resetPassword(input.token, input.password);
    return { ok: true };
  }

  /** Only the server's administrator: a password reset opens everything that account can see. */
  @UseGuards(AuthGuard) @Post('users/:uid/reset-link') @HttpCode(200)
  async resetLink(@Param('uid') uid: string, @CurrentUser() user: User) {
    if (!(await this.auth.isAdmin(user.id))) throw new ForbiddenException('فقط مدیر سرور می‌تواند لینک بازیابی بسازد');
    return { token: await this.auth.resetToken(v.parse(v.uuid, uid)) };
  }

  @Post('auth/logout') @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.end(req, res);
    return { ok: true };
  }

  @UseGuards(AuthGuard) @Get('auth/me')
  async me(@CurrentUser() user: User) {
    const owned = await this.db.select().from(workspaces)
      .where(eq(workspaces.ownerId, user.id)).orderBy(workspaces.createdAt);
    const joined = await this.db.select({ workspace: workspaces, member: members }).from(members)
      .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
      .where(eq(members.userId, user.id)).orderBy(members.createdAt);
    return {
      authDisabled: this.config.authDisabled,
      isAdmin: await this.auth.isAdmin(user.id),
      sms: smsEnabled(this.config),
      user: { id: user.id, name: user.name, email: user.email, mobile: user.mobile },
      workspaces: [
        ...owned.map((w) => ({ id: w.id, name: w.name, role: 'owner', sections: [...SECTIONS], hideAmounts: false })),
        ...joined.map(({ workspace, member }) => ({
          id: workspace.id, name: workspace.name, role: 'member', sections: member.sections, hideAmounts: member.hideAmounts,
        })),
      ],
    };
  }

  @Strict() @UseGuards(AuthGuard) @Post('me/password') @HttpCode(200)
  async changePassword(@CurrentUser() user: User, @Body() body: unknown, @Req() req: Request) {
    const input = v.parse(z.object({ current: z.string().min(1).max(128), password: v.password }), body);
    await this.auth.changePassword(user, input.current, input.password);
    await this.sessions.endOthers(req, user.id);
    return { ok: true };
  }

  @Strict() @UseGuards(AuthGuard) @Post('me/sessions/end-others') @HttpCode(200)
  async endOtherSessions(@CurrentUser() user: User, @Req() req: Request) {
    await this.sessions.endOthers(req, user.id);
    return { ok: true };
  }

  @Strict() @UseGuards(AuthGuard) @Post('me/email') @HttpCode(200)
  async addEmail(@CurrentUser() user: User, @Body() body: unknown) {
    const input = v.parse(z.object({ email: v.email, password: v.password }), body);
    await this.auth.addEmail(user, input.email, input.password);
    return { ok: true };
  }

  @Strict() @UseGuards(AuthGuard) @Post('me/mobile/request') @HttpCode(200)
  requestMobile(@Body() body: unknown) {
    const input = v.parse(z.object({ mobile: v.mobile }), body);
    return this.otp.send(input.mobile, 'link');
  }

  @Strict() @UseGuards(AuthGuard) @Post('me/mobile/verify') @HttpCode(200)
  async verifyMobile(@CurrentUser() user: User, @Body() body: unknown) {
    const input = v.parse(z.object({ mobile: v.mobile, code: v.code }), body);
    const checked = await this.otp.check(input.mobile, 'link', input.code);
    await checked.consume();
    await this.auth.addMobile(user, input.mobile);
    return { ok: true };
  }
}
