import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Standart hata gövdesi: { code, messageKey, fields?, meta? }.
 * messageKey çeviri anahtarıdır; istemci kullanıcının dilinde gösterir.
 */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: string,
    extra: { fields?: Record<string, string>; meta?: Record<string, unknown> } = {},
  ) {
    super({ code, messageKey: `errors.${code.toLowerCase()}`, ...extra }, status);
  }
}

export const Errors = {
  unauthorized: () => new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED'),
  forbidden: () => new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN'),
  notFound: () => new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND'),
  conflict: (code: string) => new AppError(HttpStatus.CONFLICT, code),
  badRequest: (code: string, meta?: Record<string, unknown>) =>
    new AppError(HttpStatus.BAD_REQUEST, code, { meta }),
  versionConflict: () => new AppError(HttpStatus.CONFLICT, 'VERSION_CONFLICT'),
};
