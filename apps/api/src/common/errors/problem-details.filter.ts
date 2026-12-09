import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ErrorCode, type ProblemDetails } from '@vrumbora/contracts';
import { translate } from '@vrumbora/i18n';
import type { Request, Response } from 'express';
import { AppError } from './app-error.js';

const TYPE_BASE = 'https://errors.vrumbora.com/';

function statusToCode(status: number): ErrorCode {
  switch (status) {
    case 400:
    case 422:
      return ErrorCode.VALIDATION_FAILED;
    case 401:
      return ErrorCode.UNAUTHENTICATED;
    case 403:
      return ErrorCode.FORBIDDEN;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 429:
      return ErrorCode.RATE_LIMITED;
    default:
      return ErrorCode.INTERNAL_ERROR;
  }
}

/** Renders every error as RFC 7807 problem+json with a localized `detail`. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') return;
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const locale = req.headers['accept-language']?.split(',')[0]?.trim();

    let status = 500;
    let code: ErrorCode = ErrorCode.INTERNAL_ERROR;
    let params: Record<string, unknown> | undefined;
    let issues: ProblemDetails['issues'];

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      params = exception.params;
      const maybeIssues = params?.issues;
      if (Array.isArray(maybeIssues)) {
        issues = maybeIssues as ProblemDetails['issues'];
        params = undefined;
      }
    } else if (exception instanceof ThrottlerException) {
      status = 429;
      code = ErrorCode.RATE_LIMITED;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = statusToCode(status);
    }

    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    const stringParams = Object.fromEntries(
      Object.entries(params ?? {}).map(([k, v]) => [k, typeof v === 'number' ? v : String(v)]),
    );
    const body: ProblemDetails = {
      type: TYPE_BASE + code.toLowerCase().replaceAll('_', '-'),
      code,
      status,
      title: code,
      detail: translate(locale, `errors.${code}`, stringParams),
      ...(params && Object.keys(params).length ? { params } : {}),
      ...(issues ? { issues } : {}),
    };
    res.status(status).type('application/problem+json').json(body);
  }
}
