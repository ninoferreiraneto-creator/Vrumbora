import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CommonModule } from './common/common.module.js';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter.js';
import { ENV, type Env } from './env/env.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import type { Redis } from 'ioredis';
import { REDIS, RedisModule } from './infrastructure/redis/redis.module.js';
import { RedisThrottlerStorage } from './infrastructure/redis/redis-throttler.storage.js';
import { RoutingModule } from './infrastructure/routing/routing.js';
import { StorageModule } from './infrastructure/storage/object-storage.js';
import { AdminModule } from './modules/admin/index.js';
import { AuthGuard, AuthModule } from './modules/auth/index.js';
import { GeoConfigModule } from './modules/config/index.js';
import { DriversModule } from './modules/drivers/index.js';
import { HealthModule } from './modules/health/index.js';
import { RealtimeModule } from './modules/realtime/index.js';
import { RidesModule } from './modules/rides/index.js';
import { FavoritesModule } from './modules/favorites/index.js';
import { NotificationsModule } from './modules/notifications/index.js';
import { SafetyModule } from './modules/safety/index.js';
import { WalletModule } from './modules/wallet/index.js';
import { PromotionsModule } from './modules/promotions/index.js';
import { SupportModule } from './modules/support/index.js';
import { ReportsModule } from './modules/reports/index.js';
import { PrivacyModule } from './modules/privacy/index.js';
import { DemoModule } from './modules/demo/index.js';
import { SettingsModule } from './modules/settings/index.js';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        { module: EnvModule, global: true, providers: [{ provide: ENV, useValue: env }], exports: [ENV] },
        CommonModule,
        DatabaseModule,
        RedisModule,
        StorageModule,
        RoutingModule,
        ThrottlerModule.forRootAsync({
          inject: [REDIS],
          useFactory: (redis: Redis) => ({
            throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
            storage: new RedisThrottlerStorage(redis),
          }),
        }),
        GeoConfigModule,
        DriversModule,
        FavoritesModule,
        RidesModule,
        NotificationsModule,
        SafetyModule,
        WalletModule,
        PromotionsModule,
        SupportModule,
        ReportsModule,
        PrivacyModule,
        DemoModule,
        SettingsModule,
        AuthModule,
        AdminModule,
        RealtimeModule,
        HealthModule,
      ],
      providers: [
        // Guard order matters: rate limiting runs before authentication.
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useExisting: AuthGuard },
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
      ],
    };
  }
}

@Module({})
class EnvModule {}
