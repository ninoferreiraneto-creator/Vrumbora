import { Global, Module } from '@nestjs/common';
import { JwtService } from './auth/jwt.service.js';
import { DomainEventBus } from './events/domain-events.js';

@Global()
@Module({
  providers: [JwtService, DomainEventBus],
  exports: [JwtService, DomainEventBus],
})
export class CommonModule {}
