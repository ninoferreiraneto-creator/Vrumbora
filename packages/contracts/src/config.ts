import { z } from 'zod';

export const BootstrapQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});
export type BootstrapQuery = z.infer<typeof BootstrapQuerySchema>;

export interface CountryDto {
  id: string;
  iso2: string;
  name: Record<string, string>;
  defaultCurrency: string;
  currencyMinorUnit: number;
  defaultLocale: string;
  supportedLocales: string[];
  phoneCallingCode: string;
  distanceUnit: 'km' | 'mi';
}

export interface CityDto {
  id: string;
  countryId: string;
  name: Record<string, string>;
  timezone: string;
  center: { lat: number; lng: number };
}

export interface BootstrapResponse {
  served: boolean;
  country: CountryDto | null;
  city: CityDto | null;
  features: { creditsEnabled: boolean; audioRecordingAllowed: boolean };
  minAppVersion: string;
}
