import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminAdjustmentSchema,
  AdminChangesQuerySchema,
  AdminCountryWalletSchema,
  AdminDriverBalancesQuerySchema,
  AdminDriverMoneySchema,
  AdminResolveChangeSchema,
  AdminRole,
  AppMode,
  DisputeChangeSchema,
  ProposeChangeSchema,
  WalletTransactionsQuerySchema,
  type AdminAdjustmentInput,
  type AdminChangesResponse,
  type AdminCountryWalletInput,
  type AdminCountryWalletSettings,
  type AdminDriverBalancesResponse,
  type AdminDriverMoneyInput,
  type AdminResolveChangeInput,
  type ChangeTransferDto,
  type DriverLedgerDto,
  type ProposeChangeInput,
  type ReconciliationReport,
  type WalletDto,
  type WalletTransactionsQuery,
  type WalletTransactionsResponse,
} from '@vrumbora/contracts';
import { z } from 'zod';
import { AdminOnly, CurrentAdmin, CurrentUser, RequireMode, type AdminPrincipal, type UserPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { AdminFinanceService } from './admin-finance.service.js';
import { WalletService } from './wallet.service.js';

/** Passenger wallet: credits balance, history and change confirmations. */
@RequireMode(AppMode.PASSENGER)
@Controller('wallet')
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  get(@CurrentUser() user: UserPrincipal): Promise<WalletDto> {
    return this.wallet.wallet(user.userId);
  }

  @Get('transactions')
  transactions(
    @CurrentUser() user: UserPrincipal,
    @Query(new ZodPipe(WalletTransactionsQuerySchema)) q: WalletTransactionsQuery,
  ): Promise<WalletTransactionsResponse> {
    return this.wallet.transactions({ type: 'USER_CREDITS', userId: user.userId }, q);
  }

  @Post('changes/:id/confirm')
  @HttpCode(200)
  confirm(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<ChangeTransferDto> {
    return this.wallet.confirm(user.userId, id);
  }

  @Post('changes/:id/dispute')
  @HttpCode(200)
  dispute(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(DisputeChangeSchema)) dto: z.infer<typeof DisputeChangeSchema>,
  ): Promise<ChangeTransferDto> {
    return this.wallet.dispute(user.userId, id, dto.reason);
  }
}

@RequireMode(AppMode.DRIVER)
@Controller('driver')
export class DriverWalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get('ledger')
  ledger(@CurrentUser() user: UserPrincipal): Promise<DriverLedgerDto> {
    return this.wallet.driverLedger(driverId(user));
  }

  @Get('ledger/transactions')
  transactions(
    @CurrentUser() user: UserPrincipal,
    @Query(new ZodPipe(WalletTransactionsQuerySchema)) q: WalletTransactionsQuery,
  ): Promise<WalletTransactionsResponse> {
    return this.wallet.transactions({ type: 'DRIVER', driverProfileId: driverId(user) }, q);
  }

  /** No coins for change: send it as credits; the passenger must confirm. */
  @Post('rides/:id/change')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  proposeChange(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(ProposeChangeSchema)) dto: ProposeChangeInput,
  ): Promise<ChangeTransferDto> {
    return this.wallet.proposeChange(driverId(user), id, dto);
  }
}

@AdminOnly(AdminRole.FINANCE)
@Controller('admin/finance')
export class AdminFinanceController {
  constructor(private readonly finance: AdminFinanceService) {}

  @Get('drivers')
  drivers(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(AdminDriverBalancesQuerySchema)) q: z.infer<typeof AdminDriverBalancesQuerySchema>,
  ): Promise<AdminDriverBalancesResponse> {
    return this.finance.driverBalances(admin, q);
  }

  @Post('drivers/:id/money')
  @HttpCode(200)
  driverMoney(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminDriverMoneySchema)) dto: AdminDriverMoneyInput,
  ) {
    return this.finance.driverMoney(admin, id, dto);
  }

  @Post('adjustments')
  @HttpCode(200)
  adjust(@CurrentAdmin() admin: AdminPrincipal, @Body(new ZodPipe(AdminAdjustmentSchema)) dto: AdminAdjustmentInput) {
    return this.finance.adjust(admin, dto);
  }

  @Get('changes')
  changes(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(AdminChangesQuerySchema)) q: z.infer<typeof AdminChangesQuerySchema>,
  ): Promise<AdminChangesResponse> {
    return this.finance.changes(admin, q);
  }

  @Post('changes/:id/resolve')
  @HttpCode(200)
  resolve(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminResolveChangeSchema)) dto: AdminResolveChangeInput,
  ): Promise<ChangeTransferDto> {
    return this.finance.resolveChange(admin, id, dto);
  }

  @Get('reconciliation')
  reconciliation(@CurrentAdmin() admin: AdminPrincipal): Promise<ReconciliationReport> {
    return this.finance.reconciliation(admin);
  }

  @Get('countries')
  countries(@CurrentAdmin() admin: AdminPrincipal): Promise<AdminCountryWalletSettings[]> {
    return this.finance.countrySettings(admin);
  }

  @Patch('countries/:id')
  updateCountry(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminCountryWalletSchema)) dto: AdminCountryWalletInput,
  ): Promise<AdminCountryWalletSettings> {
    return this.finance.updateCountry(admin, id, dto);
  }
}

function driverId(user: UserPrincipal): string {
  if (!user.driverProfileId) throw new Error('Driver route without a driver profile claim');
  return user.driverProfileId;
}
