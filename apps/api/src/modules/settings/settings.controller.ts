import { Body, Controller, Get, HttpCode, Param, Patch, Req } from '@nestjs/common';
import {
  AdminRole,
  AdminUpdateCityCategorySchema,
  AdminUpdateCitySchema,
  AdminUpdateCountrySchema,
  AdminUpdateDocumentTypeSchema,
  type AdminCitySettingsDto,
  type AdminCountrySettingsDto,
  type AdminDocumentTypeDto,
  type AdminUpdateCityCategoryInput,
  type AdminUpdateCityInput,
  type AdminUpdateCountryInput,
  type AdminUpdateDocumentTypeInput,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { SettingsService } from './settings.service.js';

@AdminOnly(AdminRole.OPS_MANAGER)
@Controller('admin/settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('countries')
  countries(@CurrentAdmin() admin: AdminPrincipal): Promise<AdminCountrySettingsDto[]> {
    return this.settings.listCountries(admin);
  }

  /** Commission, tax and whether the country is open: super admins only (checked in the service). */
  @AdminOnly(AdminRole.SUPER_ADMIN)
  @Patch('countries/:id')
  updateCountry(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminUpdateCountrySchema)) dto: AdminUpdateCountryInput,
    @Req() req: Request,
  ): Promise<AdminCountrySettingsDto> {
    return this.settings.updateCountry(admin, id, dto, req.ip);
  }

  @Get('cities')
  cities(@CurrentAdmin() admin: AdminPrincipal): Promise<AdminCitySettingsDto[]> {
    return this.settings.listCities(admin);
  }

  @Patch('cities/:id')
  @HttpCode(204)
  async updateCity(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminUpdateCitySchema)) dto: AdminUpdateCityInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.settings.updateCity(admin, id, dto, req.ip);
  }

  @Patch('cities/:id/categories/:categoryId')
  @HttpCode(204)
  async updateCityCategory(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Param('categoryId', UuidParam) categoryId: string,
    @Body(new ZodPipe(AdminUpdateCityCategorySchema)) dto: AdminUpdateCityCategoryInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.settings.updateCityCategory(admin, id, categoryId, dto, req.ip);
  }

  @Get('document-types')
  documentTypes(@CurrentAdmin() admin: AdminPrincipal): Promise<AdminDocumentTypeDto[]> {
    return this.settings.listDocumentTypes(admin);
  }

  @Patch('document-types/:id')
  updateDocumentType(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminUpdateDocumentTypeSchema)) dto: AdminUpdateDocumentTypeInput,
    @Req() req: Request,
  ): Promise<AdminDocumentTypeDto> {
    return this.settings.updateDocumentType(admin, id, dto, req.ip);
  }
}
