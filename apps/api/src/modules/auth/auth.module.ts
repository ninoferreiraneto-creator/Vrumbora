import { Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../../env/env.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { AdminModule } from '../admin/index.js';
import { GeoConfigModule } from '../config/index.js';
import { DriversModule } from '../drivers/index.js';
import { RidesModule } from '../rides/index.js';
import { AuthController, MeController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { ConsoleOtpProvider } from './otp/console-otp.provider.js';
import { DemoInboxOtpProvider } from './otp/demo-inbox-otp.provider.js';
import { OTP_PROVIDERS, type OtpProvider } from './otp/otp-provider.js';
import { OtpService } from './otp/otp.service.js';
import { ReviewAccessService } from './otp/review-access.service.js';
import { ReviewAccessController } from './review-access.controller.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';
import { UsersRepository } from './users.repository.js';

@Module({
  imports: [AdminModule, GeoConfigModule, DriversModule, RidesModule],
  controllers: [AuthController, MeController, ReviewAccessController],
  providers: [
    AuthService,
    AuthGuard,
    OtpService,
    ReviewAccessService,
    SessionService,
    TokenService,
    UsersRepository,
    {
      // Register real SMS/WhatsApp adapters here as they are built (one per provider key).
      provide: OTP_PROVIDERS,
      inject: [ENV, REDIS],
      useFactory: (env: Env, redis: Redis): OtpProvider[] =>
        env.NODE_ENV === 'production' ? [] : [new ConsoleOtpProvider(env.NODE_ENV), new DemoInboxOtpProvider(env.NODE_ENV, redis)],
    },
  ],
  exports: [AuthGuard, SessionService, OtpService],
})
export class AuthModule {}
