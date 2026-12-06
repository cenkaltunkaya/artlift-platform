import { HttpStatus, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { AppError } from './errors.js';

/** Gövde/sorgu doğrulaması. Hata alanları { "alan.yolu": "errors.anahtar" } olarak döner. */
export class ZodPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message.startsWith('errors.') ? issue.message : 'errors.invalid';
    }
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields });
  }
}
