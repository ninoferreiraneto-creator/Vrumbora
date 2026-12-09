import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AddVehicleSchema,
  CompleteDocumentUploadSchema,
  RequestDocumentUploadSchema,
  StartDriverApplicationSchema,
  type AddVehicleDto,
  type CompleteDocumentUploadDto,
  type DocumentUploadTicket,
  type DriverApplicationDto,
  type DriverDocumentDto,
  type RequestDocumentUploadDto,
  type StartDriverApplicationDto,
  type VehicleDto,
} from '@vrumbora/contracts';
import { z } from 'zod';
import { CurrentUser, type UserPrincipal } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { DriverApplicationService } from './driver-application.service.js';

export const UuidParam = new ZodPipe(z.uuid());

/**
 * "Become a driver". Open to any signed-in user in either mode: applying does not
 * require Driver Mode (which only approved drivers can enter).
 */
@Controller('driver-application')
export class DriverApplicationController {
  constructor(private readonly applications: DriverApplicationService) {}

  @Get()
  get(@CurrentUser() user: UserPrincipal): Promise<DriverApplicationDto> {
    return this.applications.get(user.userId);
  }

  @Post()
  @HttpCode(200)
  start(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(StartDriverApplicationSchema)) dto: StartDriverApplicationDto,
  ): Promise<DriverApplicationDto> {
    return this.applications.start(user.userId, dto.cityId);
  }

  @Post('vehicles')
  addVehicle(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(AddVehicleSchema)) dto: AddVehicleDto,
  ): Promise<VehicleDto> {
    return this.applications.addVehicle(user.userId, dto);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('documents/upload-url')
  requestUpload(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(RequestDocumentUploadSchema)) dto: RequestDocumentUploadDto,
  ): Promise<DocumentUploadTicket> {
    return this.applications.requestUpload(user.userId, dto);
  }

  @Post('documents/:id/complete')
  @HttpCode(200)
  complete(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(CompleteDocumentUploadSchema)) dto: CompleteDocumentUploadDto,
  ): Promise<DriverDocumentDto> {
    return this.applications.completeUpload(user.userId, id, dto);
  }

  @Post('submit')
  @HttpCode(200)
  submit(@CurrentUser() user: UserPrincipal): Promise<DriverApplicationDto> {
    return this.applications.submit(user.userId);
  }
}
