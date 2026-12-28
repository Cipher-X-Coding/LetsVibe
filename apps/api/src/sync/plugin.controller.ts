import {
  Body, Controller, HttpCode, Inject, NotFoundException, Post, type RawBodyRequest, Req, UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { and, eq, gt } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { newToken, sha256 } from '../auth/crypto.js';
import type { Config } from '../config.js';
import { CONFIG, DB, type Db } from '../db/db.js';
import { connectCodes, stores } from '../db/schema.js';
import { parse } from '../validation.js';
import { siteUrl, stockBody, storeInfo, syncBody, cartsBody } from './payload.js';
import { open, sameSignature, seal, signature } from './secrets.js';
import { SyncService } from './sync.service.js';
import { PushService } from '../push/push.service.js';

const MAX_CLOCK_SKEW_S = 300;

@Controller('api/plugin')
export class PluginController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(SyncService) private readonly sync: SyncService,
    @Inject(PushService) private readonly push: PushService,
  ) {}

  /** Exchanges a one-time code from the dashboard for the store's signing key. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('connect') @HttpCode(200)
  async connect(@Body() body: unknown) {
    const input = parse(storeInfo.extend({ code: z.string().min(10).max(60), url: siteUrl }), body);
    const secret = newToken();
    return this.db.transaction(async (tx) => {
      const [code] = await tx.delete(connectCodes).where(and(
        eq(connectCodes.codeHash, sha256(input.code.trim())), gt(connectCodes.expiresAt, new Date()),
      )).returning();
      if (!code) throw new NotFoundException('کد اتصال نادرست یا منقضی است');
      const { code: _, ...info } = input;
      const values = { ...info, secret: seal(this.config.appSecret, secret) };
      // Reconnecting the same site keeps its earlier data.
      const [store] = await tx.insert(stores).values({ ...values, workspaceId: code.workspaceId })
        .onConflictDoUpdate({ target: [stores.workspaceId, stores.url], set: values })
        .returning({ id: stores.id });
      return { storeId: store!.id, secret };
    });
  }

  @Throttle({ default: { limit: 600, ttl: 60_000 } }) @Post('sync') @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>, @Body() body: unknown) {
    const storeId = await this.authenticate(req);
    const purchases = await this.sync.apply(storeId, parse(syncBody, body));
    if (purchases.length) {
      try { await this.push.purchase(storeId, purchases); }
      catch (error) { console.error(`Purchase notifications: ${(error as Error).message}`); }
    }
    return { ok: true };
  }

  @Throttle({ default: { limit: 600, ttl: 60_000 } }) @Post('stock') @HttpCode(200)
  async stock(@Req() req: RawBodyRequest<Request>, @Body() body: unknown) {
    const storeId = await this.authenticate(req);
    await this.sync.applyStock(storeId, parse(stockBody, body));
    return { ok: true };
  }

  @Throttle({ default: { limit: 600, ttl: 60_000 } }) @Post('carts') @HttpCode(200)
  async carts(@Req() req: RawBodyRequest<Request>, @Body() body: unknown) {
    const storeId = await this.authenticate(req);
    await this.sync.applyCarts(storeId, parse(cartsBody, body));
    return { ok: true };
  }

  @Post('disconnect') @HttpCode(200)
  async disconnect(@Req() req: RawBodyRequest<Request>) {
    const storeId = await this.authenticate(req);
    await this.db.update(stores).set({ secret: null }).where(eq(stores.id, storeId));
    return { ok: true };
  }

  private async authenticate(req: RawBodyRequest<Request>): Promise<string> {
    const fail = () => new UnauthorizedException('امضای درخواست معتبر نیست');
    const storeId = z.uuid().safeParse(req.get('x-ravand-store'));
    const timestamp = req.get('x-ravand-time') ?? '';
    const given = req.get('x-ravand-signature') ?? '';
    if (!storeId.success || !/^\d{1,12}$/.test(timestamp) || !req.rawBody) throw fail();
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_CLOCK_SKEW_S) {
      throw new UnauthorizedException('ساعت سرور فروشگاه تنظیم نیست');
    }
    const [store] = await this.db.select({ secret: stores.secret }).from(stores).where(eq(stores.id, storeId.data));
    if (!store?.secret) throw fail();
    const expected = signature(open(this.config.appSecret, store.secret), timestamp, req.path, req.rawBody);
    if (!sameSignature(expected, given)) throw fail();
    return storeId.data;
  }
}
