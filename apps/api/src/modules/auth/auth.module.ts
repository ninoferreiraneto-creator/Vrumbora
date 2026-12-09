import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../env/env.js';
import { GeoConfigModule } from '../config/index.js';
import { DriversModule } from '../drivers/index.js';
import { RidesModule } from '../rides/index.js';
import { AuthController, MeController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { ConsoleOtpProvider } from './otp/console-otp.provider.js';
import { OTP_PROVIDERS, type OtpProvider } from './otp/otp-provider.js';
import { OtpService } from './otp/otp.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';
import { UsersRepository } from './users.repository.js';

@Module({
  imports: [GeoConfigModule, DriversModule, RidesModule],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    AuthGuard,
    OtpService,
    SessionService,
    TokenService,
    UsersRepository,
    {
      // Register real SMS/WhatsApp adapters here as they are built (one per provider key).
      provide: OTP_PROVIDERS,
      inject: [ENV],
      useFactory: (env: Env): OtpProvider[] =>
        env.NODE_ENV === 'production' ? [] : [new ConsoleOtpProvider(env.NODE_ENV)],
    },
  ],
  exports: [AuthGuard, SessionService],
})
export class AuthModule {}
