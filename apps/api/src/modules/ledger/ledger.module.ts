import { Module } from '@nestjs/common';
import { LedgerFacade } from './ledger.facade.js';
import { LedgerService } from './ledger.service.js';

@Module({
  providers: [LedgerService, LedgerFacade],
  exports: [LedgerFacade],
})
export class LedgerModule {}
