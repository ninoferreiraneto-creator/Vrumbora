import { Controller, Get, Query } from '@nestjs/common';
import {
  BootstrapQuerySchema,
  type BootstrapQuery,
  type BootstrapResponse,
  type ServedCityDto,
} from '@vrumbora/contracts';
import { Public } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { ConfigFacade } from './config.facade.js';

@Controller('config')
export class ConfigController {
  constructor(private readonly config: ConfigFacade) {}

  /** Public so the app can configure itself (currency, locale, phone code) before login. */
  @Public()
  @Get('bootstrap')
  bootstrap(@Query(new ZodPipe(BootstrapQuerySchema)) q: BootstrapQuery): Promise<BootstrapResponse> {
    return this.config.bootstrap(q.lat, q.lng);
  }

  @Public()
  @Get('cities')
  cities(): Promise<ServedCityDto[]> {
    return this.config.listServedCities();
  }
}
