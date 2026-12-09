-- driver_profiles.active_vehicle_id → vehicles(id) (declared here to avoid a circular schema import).
ALTER TABLE driver_profiles
  ADD CONSTRAINT driver_profiles_active_vehicle_fk
  FOREIGN KEY (active_vehicle_id) REFERENCES vehicles(id);
--> statement-breakpoint
-- An approved driver must have an active vehicle.
ALTER TABLE driver_profiles
  ADD CONSTRAINT driver_profiles_active_vehicle_chk
  CHECK (status <> 'APPROVED' OR active_vehicle_id IS NOT NULL) NOT VALID;
--> statement-breakpoint
-- Global vehicle category catalogue (cities choose which ones they enable).
INSERT INTO vehicle_categories (id, code, kind, name_i18n, seats) VALUES
  ('01a2d000-0000-7000-8000-000000000001', 'ECONOMY', 'CAR', '{"en":"Economy","pt":"Económico"}', 4),
  ('01a2d000-0000-7000-8000-000000000002', 'COMFORT', 'CAR', '{"en":"Comfort","pt":"Conforto"}', 4),
  ('01a2d000-0000-7000-8000-000000000003', 'MOTO', 'MOTO', '{"en":"Moto","pt":"Moto"}', 1),
  ('01a2d000-0000-7000-8000-000000000004', 'XL', 'VAN', '{"en":"XL","pt":"XL"}', 6)
ON CONFLICT (code) DO NOTHING;
