import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { LedgerModule } from '../ledger/index.js';
import { AdminFinanceService } from './admin-finance.service.js';
import { AdminFinanceController, DriverWalletController, WalletController } from './wallet.controller.js';
import { WalletService } from './wallet.service.js';

@Module({
  imports: [AdminModule, LedgerModule],
  controllers: [WalletController, DriverWalletController, AdminFinanceController],
  providers: [WalletService, AdminFinanceService],
})
export class WalletModule {}
