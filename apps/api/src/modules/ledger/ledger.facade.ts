import { Injectable } from '@nestjs/common';
import type { DbOrTx } from '../../infrastructure/database/database.module.js';
import {
  LedgerService,
  overDebtLimit,
  type AccountOwner,
  type CountryWallet,
  type PostJournalInput,
  type PostResult,
  type RideSettlement,
  type RideSettlementInput,
} from './ledger.service.js';

/** Public API of the ledger module (rides settlement, wallet, admin finance). */
@Injectable()
export class LedgerFacade {
  constructor(private readonly ledger: LedgerService) {}

  settleRide(tx: DbOrTx, input: RideSettlementInput): Promise<RideSettlement> {
    return this.ledger.settleRide(tx, input);
  }

  post(tx: DbOrTx, input: PostJournalInput): Promise<PostResult> {
    return this.ledger.post(tx, input);
  }

  account(tx: DbOrTx, owner: AccountOwner, currency: string, lock = false) {
    return this.ledger.account(tx, owner, currency, lock);
  }

  balance(owner: AccountOwner, currency: string, tx?: DbOrTx): Promise<number> {
    return this.ledger.balance(owner, currency, tx);
  }

  countryForCity(cityId: string, tx?: DbOrTx): Promise<CountryWallet | null> {
    return this.ledger.countryForCity(cityId, tx);
  }

  countryById(countryId: string, tx?: DbOrTx): Promise<CountryWallet | null> {
    return this.ledger.countryById(countryId, tx);
  }

  /** Is this driver over their country's debt limit (in the country's currency)? */
  async driverOverDebtLimit(driverProfileId: string, cityId: string): Promise<boolean> {
    const country = await this.ledger.countryForCity(cityId);
    if (!country) return false;
    const balance = await this.ledger.balance({ type: 'DRIVER', driverProfileId }, country.currency);
    return overDebtLimit(balance, country.driverDebtLimitMinor);
  }
}
