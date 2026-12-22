import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/** Converts Persian and Arabic digits to ASCII so users can type either. */
export function asciiDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

export const name = z.string().trim().min(2, 'نام باید حداقل ۲ حرف باشد').max(80, 'نام طولانی است');
export const email = z.string().trim().toLowerCase().pipe(z.email('ایمیل معتبر نیست'));
export const password = z.string().min(8, 'رمز باید حداقل ۸ نویسه باشد').max(128, 'رمز طولانی است');
export const mobile = z.string()
  .transform((v) => asciiDigits(v).replace(/[\s-]/g, '').replace(/^(\+98|0098)/, '0'))
  .pipe(z.string().regex(/^09\d{9}$/, 'شماره موبایل معتبر نیست'));
export const code = z.string().transform((v) => asciiDigits(v).trim())
  .pipe(z.string().regex(/^\d{5}$/, 'کد باید ۵ رقم باشد'));
export const uuid = z.uuid('شناسه معتبر نیست');

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) throw new BadRequestException(result.error.issues[0]?.message ?? 'ورودی نامعتبر است');
  return result.data;
}
