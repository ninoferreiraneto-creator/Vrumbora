import { z } from 'zod';

export const CurrencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Must be an ISO 4217 currency code');

/** Money is always transported as integer minor units + ISO 4217 code. Never floats. */
export const MoneySchema = z.object({
  amountMinor: z.number().int().refine(Number.isSafeInteger, 'Amount out of range'),
  currency: CurrencyCodeSchema,
});
export type MoneyDto = z.infer<typeof MoneySchema>;
