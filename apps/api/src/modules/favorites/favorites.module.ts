import { Module } from '@nestjs/common';
import { DriversModule } from '../drivers/index.js';
import { LocationModule } from '../location/index.js';
import {
  DriverPreferencesController,
  FavoritesController,
  FavoriteSharesController,
  TrustedContactsController,
} from './favorites.controller.js';
import { FavoritesFacade } from './favorites.facade.js';
import { FavoritesService } from './favorites.service.js';
import { TrustedContactsService } from './trusted-contacts.service.js';

@Module({
  imports: [DriversModule, LocationModule],
  controllers: [FavoritesController, FavoriteSharesController, TrustedContactsController, DriverPreferencesController],
  providers: [FavoritesService, TrustedContactsService, FavoritesFacade],
  exports: [FavoritesFacade],
})
export class FavoritesModule {}
