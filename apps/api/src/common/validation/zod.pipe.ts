import { type PipeTransform } from '@nestjs/common';
import { ErrorCode } from '@vrumbora/contracts';
import { z } from 'zod';
import { AppError } from '../errors/app-error.js';

/**
 * Validates a request part against a shared Zod contract from @vrumbora/contracts.
 * Usage: `@Body(new ZodPipe(OtpRequestSchema)) dto: OtpRequestDto`
 */
export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Validation failed', {
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

/** Path parameter that must be a UUID: `@Param('id', UuidParam) id: string`. */
export const UuidParam = new ZodPipe(z.uuid());
