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
import { AccessService } from './workspaces/access.js';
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
      controllers: [AuthController, WorkspacesController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DB, useValue: db },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        AuthService, OtpService, SessionService, AuthGuard, AccessService,
      ],
    };
  }
}

export async function createApp(config: Config, db: Db, options = { rateLimit: true, log: true }) {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(config, db, options.rateLimit),
    { logger: options.log ? ['log', 'warn', 'error'] : false },
  );
  app.set('trust proxy', 1);
  app.use(helmet(), cookieParser());
  // CSRF defence: a custom header cannot be sent cross-site without a CORS preflight, and CORS is off.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('x-ravand') === '1') return next();
    res.status(403).json({ message: 'درخواست نامعتبر است' });
  });
  return app;
}
