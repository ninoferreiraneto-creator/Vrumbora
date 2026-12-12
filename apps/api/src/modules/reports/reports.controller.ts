import { Controller, Get, Header, Query } from '@nestjs/common';
import { AdminRole, ReportQuerySchema, type ReportQuery, type ReportSummary } from '@vrumbora/contracts';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { ReportsService } from './reports.service.js';

@AdminOnly(AdminRole.ANALYST, AdminRole.OPS_MANAGER, AdminRole.FINANCE)
@Controller('admin/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  summary(@CurrentAdmin() admin: AdminPrincipal, @Query(new ZodPipe(ReportQuerySchema)) q: ReportQuery): Promise<ReportSummary> {
    return this.reports.summary(admin, q);
  }

  @Get('rides.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  ridesCsv(@CurrentAdmin() admin: AdminPrincipal, @Query(new ZodPipe(ReportQuerySchema)) q: ReportQuery): Promise<string> {
    return this.reports.ridesCsv(admin, q);
  }
}
