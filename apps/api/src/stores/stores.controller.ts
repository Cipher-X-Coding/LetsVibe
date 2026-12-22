import { randomBytes } from 'node:crypto';
import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, UseGuards,
} from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import { sha256 } from '../auth/crypto.js';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { connectCodes, stores } from '../db/schema.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';

const CODE_TTL_MS = 15 * 60_000;

@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid')
export class StoresController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(AccessService) private readonly access: AccessService) {}

  @Get('stores')
  list(@Param('wid') wid: string, @CurrentUser() user: User) {
    return this.access.visibleStores(parse(uuid, wid), user.id);
  }

  @Post('connect-codes')
  async createCode(@Param('wid') wid: string, @CurrentUser() user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    const code = randomBytes(15).toString('base64url');
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await this.db.delete(connectCodes).where(lt(connectCodes.expiresAt, new Date()));
    await this.db.insert(connectCodes).values({ codeHash: sha256(code), workspaceId: wid, expiresAt });
    return { code, expiresAt };
  }

  /** Stops accepting data from the store. Data already received is kept. */
  @Post('stores/:sid/disconnect') @HttpCode(200)
  async disconnect(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    await this.find(wid, sid, user);
    await this.db.update(stores).set({ secret: null }).where(eq(stores.id, sid));
    return { ok: true };
  }

  /** Permanently deletes the store and its data; the owner must repeat its name. */
  @Delete('stores/:sid')
  async remove(
    @Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Body() body: unknown,
  ) {
    const store = await this.find(wid, sid, user);
    const { confirmName } = parse(z.object({ confirmName: z.string() }), body);
    if (confirmName.trim() !== store.name.trim()) throw new BadRequestException('نام فروشگاه مطابقت ندارد');
    await this.db.delete(stores).where(eq(stores.id, sid));
    return { ok: true };
  }

  private async find(wid: string, sid: string, user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    const [store] = await this.db.select().from(stores)
      .where(and(eq(stores.workspaceId, wid), eq(stores.id, parse(uuid, sid))));
    if (!store) throw new NotFoundException('پیدا نشد');
    return store;
  }
}
