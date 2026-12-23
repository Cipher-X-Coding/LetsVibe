import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Query, UseGuards } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { stores, workspaces } from '../db/schema.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';
import { allowed, KINDS, SearchService, type Sight } from './search.service.js';
import { parseQuery } from './text.js';

/** Search looks across every store the user may see; what it finds follows their sections. */
@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid/search')
export class SearchController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(SearchService) private readonly finder: SearchService,
  ) {}

  @Get()
  async search(@Param('wid') wid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { q, kind } = parse(z.object({ q: z.string().max(100).default(''), kind: z.enum(KINDS).optional() }), query);
    const { list, sight, unit } = await this.scope(wid, user);
    const asked = parseQuery(q);
    // One letter matches nearly everything.
    if (asked.text.length < 2 && !/^\d/.test(asked.text)) return { groups: [] };
    return this.finder.search(list, asked, sight, kind ? 50 : 5, kind, list.length > 1 ? unit : undefined);
  }

  @Get('item')
  async item(@Param('wid') wid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { kind, store, id } = parse(z.object({ kind: z.enum(KINDS), store: uuid, id: z.string().min(1).max(600) }), query);
    const { list, sight, unit } = await this.scope(wid, user);
    if (!allowed(sight, kind)) throw new ForbiddenException('به این بخش دسترسی ندارید');
    const found = list.find((s) => s.id === store);
    const card = found && await this.finder.detail(found, kind, id, sight, list.length > 1 ? unit : undefined);
    if (!card) throw new NotFoundException('پیدا نشد');
    return card;
  }

  private async scope(wid: string, user: User) {
    const workspaceId = parse(uuid, wid);
    const viewer = await this.access.rights(workspaceId, user.id);
    const sight: Sight = {
      catalog: viewer.sections.includes('breakdown'), people: viewer.sections.includes('lookup'), amounts: !viewer.hideAmounts,
    };
    const ids = (await this.access.visibleStores(workspaceId, user.id)).map((s) => s.id);
    const list = ids.length ? await this.db.select().from(stores).where(inArray(stores.id, ids)).orderBy(stores.createdAt) : [];
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    return { list, sight, unit: workspace!.displayUnit };
  }
}
