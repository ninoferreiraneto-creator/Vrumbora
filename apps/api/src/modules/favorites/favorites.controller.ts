import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AppMode,
  CreateTrustedContactSchema,
  DriverPreferencesSchema,
  RespondSchema,
  ShareFavoriteSchema,
  UpdateFavoriteSchema,
  UpdateTrustedContactSchema,
  type CreateTrustedContactInput,
  type DriverPreferencesDto,
  type DriverPreferencesInput,
  type FavoriteDriverDto,
  type FavoriteShareDto,
  type RespondInput,
  type ShareFavoriteInput,
  type TrustedCircleResponse,
  type TrustedContactDto,
  type UpdateFavoriteInput,
  type UpdateTrustedContactInput,
} from '@vrumbora/contracts';
import { CurrentUser, RequireMode, type UserPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { FavoritesService } from './favorites.service.js';
import { TrustedContactsService } from './trusted-contacts.service.js';

/** Trusted drivers (Passenger Mode). Saving one happens from a completed ride: POST /v1/rides/:id/favorite. */
@RequireMode(AppMode.PASSENGER)
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  list(@CurrentUser() user: UserPrincipal): Promise<FavoriteDriverDto[]> {
    return this.favorites.list(user.userId);
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(UpdateFavoriteSchema)) dto: UpdateFavoriteInput,
  ): Promise<FavoriteDriverDto> {
    return this.favorites.rename(user.userId, id, dto.nickname);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<void> {
    await this.favorites.remove(user.userId, id);
  }

  /** Recommend this driver to someone in your trusted circle. */
  @Post(':id/shares')
  @HttpCode(204)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async share(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(ShareFavoriteSchema)) dto: ShareFavoriteInput,
  ): Promise<void> {
    await this.favorites.share(user.userId, id, dto.trustedContactId);
  }
}

/** Recommendations received from your circle (any mode: it is about your account). */
@Controller('favorite-shares')
export class FavoriteSharesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  incoming(@CurrentUser() user: UserPrincipal): Promise<FavoriteShareDto[]> {
    return this.favorites.incomingShares(user.userId);
  }

  @Post(':id/respond')
  @HttpCode(204)
  async respond(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(RespondSchema)) dto: RespondInput,
  ): Promise<void> {
    await this.favorites.respondShare(user.userId, id, dto.accept);
  }
}

/** Your trusted circle, and invitations to join other people's (any mode). */
@Controller('trusted-contacts')
export class TrustedContactsController {
  constructor(private readonly contacts: TrustedContactsService) {}

  @Get()
  circle(@CurrentUser() user: UserPrincipal): Promise<TrustedCircleResponse> {
    return this.contacts.circle(user.userId);
  }

  @Post()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  add(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(CreateTrustedContactSchema)) dto: CreateTrustedContactInput): Promise<TrustedContactDto> {
    return this.contacts.add(user.userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(UpdateTrustedContactSchema)) dto: UpdateTrustedContactInput,
  ): Promise<TrustedContactDto> {
    return this.contacts.update(user.userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<void> {
    await this.contacts.remove(user.userId, id);
  }

  @Post(':id/respond')
  @HttpCode(204)
  async respond(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(RespondSchema)) dto: RespondInput,
  ): Promise<void> {
    await this.contacts.respond(user.userId, id, dto.accept);
  }
}

/** Driver Mode: whether passengers may trust and recommend you. */
@RequireMode(AppMode.DRIVER)
@Controller('driver/preferences')
export class DriverPreferencesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  get(@CurrentUser() user: UserPrincipal): Promise<DriverPreferencesDto> {
    return this.favorites.preferences(driverId(user));
  }

  @Patch()
  update(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(DriverPreferencesSchema)) dto: DriverPreferencesInput): Promise<DriverPreferencesDto> {
    return this.favorites.setPreferences(driverId(user), dto);
  }
}

function driverId(user: UserPrincipal): string {
  if (!user.driverProfileId) throw new Error('Driver route without a driver profile claim');
  return user.driverProfileId;
}
