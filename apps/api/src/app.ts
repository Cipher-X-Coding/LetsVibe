import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { OtpService } from './auth/otp.service.js';
import { AuthGuard, SessionService } from './auth/session.js';
import type { Config } from './config.js';
import { CONFIG, DB, type Db } from './db/db.js';
import { ExportService } from './reports/export.service.js';
import { CustomerService } from './reports/customers.service.js';
import { OrderInsightService } from './reports/orders.service.js';
import { AlertService } from './reports/alerts.service.js';
import { ClearanceService } from './reports/clearance.service.js';
import { StockService } from './reports/stock.service.js';
import { CashController } from './cash/cash.controller.js';
import { CashService } from './cash/cash.service.js';
import { ArrivalService } from './reports/arrivals.service.js';
import { ProfitService } from './reports/profit.service.js';
import { BreakdownService } from './reports/breakdown.service.js';
import { TimeService } from './reports/time.service.js';
import { ReportsController } from './reports/reports.controller.js';
import { FollowupController } from './followups/followups.controller.js';
import { FollowupService } from './followups/followups.service.js';
import { SearchController } from './search/search.controller.js';
import { SearchService } from './search/search.service.js';
import { ReportService } from './reports/report.service.js';
import { DashboardService } from './reports/dashboard.service.js';
import { StoresController } from './stores/stores.controller.js';
import { PluginController } from './sync/plugin.controller.js';
import { SyncService } from './sync/sync.service.js';
import { AccessService } from './workspaces/access.js';
import { PushController, PushDeviceController } from './push/push.controller.js';
import { PushService } from './push/push.service.js';
import { SourceService } from './reports/sources.service.js';
import { BackupsController } from './server/backups.controller.js';
import { WorkspacesController } from './workspaces/workspaces.controller.js';

@Module({})
class AppModule {
  static register(config: Config, db: Db, rateLimit: boolean): DynamicModule {
    return {
      module: AppModule,
      imports: [ThrottlerModule.forRoot({
        throttlers: [{ limit: 120, ttl: 60_000 }],
        skipIf: () => !rateLimit,
        errorMessage: 'تعداد درخواست‌ها زیاد است؛ کمی صبر کنید',
      })],
      controllers: [AuthController, WorkspacesController, StoresController, PluginController, ReportsController, SearchController, FollowupController, CashController, BackupsController, PushController, PushDeviceController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DB, useValue: db },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        AuthService, OtpService, SessionService, AuthGuard, AccessService, SyncService, ReportService, DashboardService, BreakdownService, TimeService, ExportService, CustomerService, OrderInsightService, ProfitService, StockService, ArrivalService, CashService, AlertService, ClearanceService, SearchService, FollowupService, SourceService, PushService,
      ],
    };
  }
}

export async function createApp(config: Config, db: Db, options = { rateLimit: true, log: true }) {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(config, db, options.rateLimit),
    { logger: options.log ? ['log', 'warn', 'error'] : false, rawBody: true },
  );
  app.set('trust proxy', 1);
  app.useBodyParser('json', { limit: '5mb' });
  app.use(helmet(), cookieParser());
  // CSRF defence: a custom header cannot be sent cross-site without a CORS preflight, and CORS is off.
  // Plugin endpoints carry no cookie; they authenticate with a one-time code or a signature.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('x-ravand') === '1') return next();
    if (req.path.startsWith('/api/plugin/')) return next();
    res.status(403).json({ message: 'درخواست نامعتبر است' });
  });
  return app;
}
