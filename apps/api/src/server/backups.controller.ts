import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, StreamableFile, UseGuards } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import type { Config } from '../config.js';
import { CONFIG } from '../db/db.js';

/** The files the backup service writes (deploy/backup.sh). */
const NAME = /^ravand-\d{4}-\d{2}-\d{2}-\d{6}\.dump$/;

/** A backup holds every account and store, so only the server's administrator gets one. */
@UseGuards(AuthGuard)
@Controller('api/backups')
export class BackupsController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(CONFIG) private readonly config: Config) {}

  @Get()
  async list(@CurrentUser() user: User) {
    await this.requireAdmin(user);
    const names = this.config.backupDir ? await readdir(this.config.backupDir).catch(() => []) : [];
    const files = await Promise.all(names.filter((n) => NAME.test(n)).sort().reverse().map(async (name) => {
      const info = await stat(join(this.config.backupDir, name));
      return { name, size: info.size, createdAt: info.mtime };
    }));
    return { enabled: !!this.config.backupDir, files };
  }

  @Get(':name')
  async download(@Param('name') name: string, @CurrentUser() user: User) {
    await this.requireAdmin(user);
    const path = join(this.config.backupDir, name);
    const info = this.config.backupDir && NAME.test(name) ? await stat(path).catch(() => undefined) : undefined;
    if (!info) throw new NotFoundException('پیدا نشد');
    return new StreamableFile(createReadStream(path), {
      type: 'application/octet-stream', length: info.size, disposition: `attachment; filename="${name}"`,
    });
  }

  private async requireAdmin(user: User): Promise<void> {
    if (!(await this.auth.isAdmin(user.id))) throw new ForbiddenException('فقط مدیر سرور به پشتیبان‌ها دسترسی دارد');
  }
}
