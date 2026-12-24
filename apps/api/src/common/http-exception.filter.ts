import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
};

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Hata');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null && 'code' in body) {
        res.status(status).json(body);
        return;
      }
      const code = STATUS_CODES[status] ?? 'ERROR';
      res.status(status).json({ code, messageKey: `errors.${code.toLowerCase()}` });
      return;
    }
    // Denetim test-01: her beklenmeyen hataya kısa bir hata numarası verilir; kullanıcıya gösterilir, kayıtta aynı
    // numarayla aranır. Kayda yalnız yöntem ve yol yazılır (sorgu ve gövde yazılmaz: kişisel veri taşıyabilir).
    const errorId = randomBytes(4).toString('hex').toUpperCase();
    const req = host.switchToHttp().getRequest<Request | undefined>();
    const where = req ? `${req.method} ${String(req.originalUrl ?? req.url ?? '').split('?')[0]}` : '';
    this.logger.error(`[${errorId}] ${where}\n${exception instanceof Error ? exception.stack : String(exception)}`);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ code: 'INTERNAL', messageKey: 'errors.internal', errorId });
  }
}
