CREATE TABLE "city_pricing_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"city_id" uuid NOT NULL,
	"vehicle_category_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"currency" char(3) NOT NULL,
	"base_fare_minor" bigint NOT NULL,
	"per_km_minor" bigint NOT NULL,
	"per_minute_minor" bigint NOT NULL,
	"booking_fee_minor" bigint DEFAULT 0 NOT NULL,
	"minimum_fare_minor" bigint NOT NULL,
	"floor_ratio_bps" integer NOT NULL,
	"regulatory_floor_minor" bigint DEFAULT 0 NOT NULL,
	"max_offer_ratio_bps" integer NOT NULL,
	"rounding_increment_minor" integer NOT NULL,
	"time_multipliers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dispatch_radii_m" integer[] NOT NULL,
	"ring_timeout_sec" smallint NOT NULL,
	"max_candidates_per_ring" smallint NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"notes" text,
	"created_by_admin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	CONSTRAINT "city_pricing_rules_status_chk" CHECK ("city_pricing_rules"."status" IN ('DRAFT','ACTIVE','RETIRED')),
	CONSTRAINT "city_pricing_rules_amounts_chk" CHECK ("city_pricing_rules"."base_fare_minor" >= 0 AND "city_pricing_rules"."per_km_minor" >= 0 AND "city_pricing_rules"."per_minute_minor" >= 0
        AND "city_pricing_rules"."booking_fee_minor" >= 0 AND "city_pricing_rules"."minimum_fare_minor" > 0 AND "city_pricing_rules"."regulatory_floor_minor" >= 0),
	CONSTRAINT "city_pricing_rules_ratios_chk" CHECK ("city_pricing_rules"."floor_ratio_bps" BETWEEN 1000 AND 10000 AND "city_pricing_rules"."max_offer_ratio_bps" BETWEEN 10000 AND 50000),
	CONSTRAINT "city_pricing_rules_rounding_chk" CHECK ("city_pricing_rules"."rounding_increment_minor" > 0),
	CONSTRAINT "city_pricing_rules_dispatch_chk" CHECK (cardinality("city_pricing_rules"."dispatch_radii_m") BETWEEN 1 AND 6 AND "city_pricing_rules"."ring_timeout_sec" BETWEEN 5 AND 300
        AND "city_pricing_rules"."max_candidates_per_ring" BETWEEN 1 AND 50),
	CONSTRAINT "city_pricing_rules_lifecycle_chk" CHECK (("city_pricing_rules"."status" = 'DRAFT' AND "city_pricing_rules"."activated_at" IS NULL)
        OR ("city_pricing_rules"."status" = 'ACTIVE' AND "city_pricing_rules"."activated_at" IS NOT NULL AND "city_pricing_rules"."retired_at" IS NULL)
        OR ("city_pricing_rules"."status" = 'RETIRED' AND "city_pricing_rules"."retired_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "fare_quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"passenger_user_id" uuid NOT NULL,
	"city_id" uuid NOT NULL,
	"vehicle_category_id" uuid NOT NULL,
	"pricing_rule_id" uuid NOT NULL,
	"pickup" geography(Point,4326) NOT NULL,
	"dropoff" geography(Point,4326) NOT NULL,
	"pickup_address" text,
	"dropoff_address" text,
	"distance_m" integer NOT NULL,
	"duration_s" integer NOT NULL,
	"route_polyline" text,
	"route_provider" text NOT NULL,
	"currency" char(3) NOT NULL,
	"suggested_fare_minor" bigint NOT NULL,
	"minimum_floor_fare_minor" bigint NOT NULL,
	"maximum_offer_fare_minor" bigint NOT NULL,
	"breakdown" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fare_quotes_bounds_chk" CHECK (0 < "fare_quotes"."minimum_floor_fare_minor" AND "fare_quotes"."minimum_floor_fare_minor" <= "fare_quotes"."suggested_fare_minor"
        AND "fare_quotes"."suggested_fare_minor" <= "fare_quotes"."maximum_offer_fare_minor"),
	CONSTRAINT "fare_quotes_route_chk" CHECK ("fare_quotes"."distance_m" >= 0 AND "fare_quotes"."duration_s" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ride_dispatch_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid NOT NULL,
	"driver_profile_id" uuid NOT NULL,
	"phase" text NOT NULL,
	"ring" smallint NOT NULL,
	"radius_m" integer NOT NULL,
	"distance_m" integer NOT NULL,
	"notified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"response" text,
	"responded_at" timestamp with time zone,
	CONSTRAINT "ride_dispatch_attempts_response_chk" CHECK ("ride_dispatch_attempts"."response" IS NULL OR "ride_dispatch_attempts"."response" IN ('ACCEPTED','DECLINED','IGNORED','TOO_LATE','CANCELLED_BY_DRIVER'))
);
--> statement-breakpoint
CREATE TABLE "ride_status_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ride_status_history_actor_chk" CHECK ("ride_status_history"."actor_type" IN ('PASSENGER','DRIVER','SYSTEM','ADMIN'))
);
--> statement-breakpoint
CREATE TABLE "rides" (
	"id" uuid PRIMARY KEY NOT NULL,
	"passenger_user_id" uuid NOT NULL,
	"driver_profile_id" uuid,
	"vehicle_id" uuid,
	"city_id" uuid NOT NULL,
	"vehicle_category_id" uuid NOT NULL,
	"fare_quote_id" uuid NOT NULL,
	"pricing_rule_id" uuid NOT NULL,
	"status" text NOT NULL,
	"dispatch_phase" text,
	"dispatch_ring" smallint DEFAULT 0 NOT NULL,
	"dispatch_deadline_at" timestamp with time zone,
	"search_expires_at" timestamp with time zone,
	"pickup" geography(Point,4326) NOT NULL,
	"dropoff" geography(Point,4326) NOT NULL,
	"pickup_address" text,
	"dropoff_address" text,
	"distance_m" integer NOT NULL,
	"duration_s" integer NOT NULL,
	"route_polyline" text,
	"currency" char(3) NOT NULL,
	"suggested_fare_minor" bigint NOT NULL,
	"minimum_floor_fare_minor" bigint NOT NULL,
	"maximum_offer_fare_minor" bigint NOT NULL,
	"passenger_offer_minor" bigint NOT NULL,
	"agreed_fare_minor" bigint,
	"payment_method" text DEFAULT 'CASH' NOT NULL,
	"assigned_via" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assigned_at" timestamp with time zone,
	"arrived_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancellation_reason" text,
	"actual_distance_m" integer,
	"actual_duration_s" integer,
	"route_trace" geography(LineString,4326),
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "rides_fare_quote_id_unique" UNIQUE("fare_quote_id"),
	CONSTRAINT "rides_status_chk" CHECK ("rides"."status" IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS','COMPLETED','CANCELLED','NO_DRIVERS_FOUND')),
	CONSTRAINT "rides_payment_chk" CHECK ("rides"."payment_method" IN ('CASH')),
	CONSTRAINT "rides_bounds_chk" CHECK (0 < "rides"."minimum_floor_fare_minor" AND "rides"."minimum_floor_fare_minor" <= "rides"."suggested_fare_minor"
        AND "rides"."suggested_fare_minor" <= "rides"."maximum_offer_fare_minor"),
	CONSTRAINT "rides_offer_chk" CHECK ("rides"."passenger_offer_minor" BETWEEN "rides"."minimum_floor_fare_minor" AND "rides"."maximum_offer_fare_minor"),
	CONSTRAINT "rides_agreed_chk" CHECK ("rides"."agreed_fare_minor" IS NULL OR "rides"."agreed_fare_minor" BETWEEN "rides"."minimum_floor_fare_minor" AND "rides"."maximum_offer_fare_minor"),
	CONSTRAINT "rides_driver_chk" CHECK (("rides"."status" IN ('DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS','COMPLETED'))
        = ("rides"."driver_profile_id" IS NOT NULL AND "rides"."agreed_fare_minor" IS NOT NULL AND "rides"."assigned_at" IS NOT NULL)
        OR "rides"."status" = 'CANCELLED'),
	CONSTRAINT "rides_cancel_chk" CHECK (("rides"."status" = 'CANCELLED') = ("rides"."cancelled_at" IS NOT NULL AND "rides"."cancelled_by" IS NOT NULL)),
	CONSTRAINT "rides_cancelled_by_chk" CHECK ("rides"."cancelled_by" IS NULL OR "rides"."cancelled_by" IN ('PASSENGER','DRIVER','SYSTEM','ADMIN')),
	CONSTRAINT "rides_completed_chk" CHECK ("rides"."status" <> 'COMPLETED' OR ("rides"."started_at" IS NOT NULL AND "rides"."completed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD CONSTRAINT "city_pricing_rules_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD CONSTRAINT "city_pricing_rules_vehicle_category_id_vehicle_categories_id_fk" FOREIGN KEY ("vehicle_category_id") REFERENCES "public"."vehicle_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fare_quotes" ADD CONSTRAINT "fare_quotes_passenger_user_id_users_id_fk" FOREIGN KEY ("passenger_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fare_quotes" ADD CONSTRAINT "fare_quotes_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fare_quotes" ADD CONSTRAINT "fare_quotes_vehicle_category_id_vehicle_categories_id_fk" FOREIGN KEY ("vehicle_category_id") REFERENCES "public"."vehicle_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fare_quotes" ADD CONSTRAINT "fare_quotes_pricing_rule_id_city_pricing_rules_id_fk" FOREIGN KEY ("pricing_rule_id") REFERENCES "public"."city_pricing_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ride_dispatch_attempts" ADD CONSTRAINT "ride_dispatch_attempts_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ride_dispatch_attempts" ADD CONSTRAINT "ride_dispatch_attempts_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ride_status_history" ADD CONSTRAINT "ride_status_history_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_passenger_user_id_users_id_fk" FOREIGN KEY ("passenger_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_vehicle_category_id_vehicle_categories_id_fk" FOREIGN KEY ("vehicle_category_id") REFERENCES "public"."vehicle_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_fare_quote_id_fare_quotes_id_fk" FOREIGN KEY ("fare_quote_id") REFERENCES "public"."fare_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_pricing_rule_id_city_pricing_rules_id_fk" FOREIGN KEY ("pricing_rule_id") REFERENCES "public"."city_pricing_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "city_pricing_rules_version_uq" ON "city_pricing_rules" USING btree ("city_id","vehicle_category_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "city_pricing_rules_active_uq" ON "city_pricing_rules" USING btree ("city_id","vehicle_category_id") WHERE "city_pricing_rules"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "fare_quotes_passenger_idx" ON "fare_quotes" USING btree ("passenger_user_id","created_at");--> statement-breakpoint
CREATE INDEX "fare_quotes_expires_idx" ON "fare_quotes" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ride_dispatch_attempts_uq" ON "ride_dispatch_attempts" USING btree ("ride_id","driver_profile_id");--> statement-breakpoint
CREATE INDEX "ride_dispatch_attempts_driver_idx" ON "ride_dispatch_attempts" USING btree ("driver_profile_id","notified_at");--> statement-breakpoint
CREATE INDEX "ride_status_history_ride_idx" ON "ride_status_history" USING btree ("ride_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rides_one_active_per_passenger" ON "rides" USING btree ("passenger_user_id") WHERE "rides"."status" IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS');--> statement-breakpoint
CREATE UNIQUE INDEX "rides_one_active_per_driver" ON "rides" USING btree ("driver_profile_id") WHERE "rides"."status" IN ('DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS');--> statement-breakpoint
CREATE INDEX "rides_passenger_idx" ON "rides" USING btree ("passenger_user_id","requested_at");--> statement-breakpoint
CREATE INDEX "rides_driver_idx" ON "rides" USING btree ("driver_profile_id","requested_at");--> statement-breakpoint
CREATE INDEX "rides_city_status_idx" ON "rides" USING btree ("city_id","status","requested_at");--> statement-breakpoint
CREATE INDEX "rides_pickup_gix" ON "rides" USING gist ("pickup");--> statement-breakpoint
-- A live or retired price list is history: rides point at it. Only a draft may change;
-- an active rule may only be retired. Changing prices = creating a new version.
CREATE FUNCTION city_pricing_rules_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'pricing rule % is %, it cannot be deleted', OLD.id, OLD.status USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'ACTIVE' AND NEW.status = 'RETIRED'
     AND (to_jsonb(NEW) - 'status' - 'retired_at') = (to_jsonb(OLD) - 'status' - 'retired_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'pricing rule % is %, it cannot be changed', OLD.id, OLD.status USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER city_pricing_rules_immutable_trg BEFORE UPDATE OR DELETE ON city_pricing_rules
  FOR EACH ROW EXECUTE FUNCTION city_pricing_rules_immutable();
--> statement-breakpoint
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ride_status_history_append_only BEFORE UPDATE OR DELETE ON ride_status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
