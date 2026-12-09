ALTER TABLE "city_vehicle_categories" ADD COLUMN "max_vehicle_age_years" smallint;--> statement-breakpoint
ALTER TABLE "city_vehicle_categories" ADD COLUMN "allowed_colors" text[];--> statement-breakpoint
ALTER TABLE "city_vehicle_categories" ADD COLUMN "allowed_makes" text[];--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "content_types" text[];--> statement-breakpoint
ALTER TABLE "city_vehicle_categories" DROP COLUMN "min_vehicle_year";--> statement-breakpoint
ALTER TABLE "city_vehicle_categories" ADD CONSTRAINT "city_vehicle_categories_age_chk" CHECK ("city_vehicle_categories"."max_vehicle_age_years" IS NULL OR "city_vehicle_categories"."max_vehicle_age_years" BETWEEN 0 AND 50);--> statement-breakpoint
-- Premium category. Cities enable it (with stricter rules) when they have the supply.
INSERT INTO vehicle_categories (id, code, kind, name_i18n, seats) VALUES
  ('01a2d000-0000-7000-8000-000000000005', 'BLACK', 'CAR', '{"en":"Black","pt":"Black"}', 4)
ON CONFLICT (code) DO NOTHING;
