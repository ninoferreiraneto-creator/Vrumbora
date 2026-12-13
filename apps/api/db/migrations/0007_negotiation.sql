CREATE TABLE "ride_offers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid NOT NULL,
	"driver_profile_id" uuid,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"distance_to_pickup_m" integer,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "ride_offers_kind_chk" CHECK ("ride_offers"."kind" IN ('PASSENGER_OFFER','PASSENGER_RAISE','DRIVER_COUNTER')),
	CONSTRAINT "ride_offers_status_chk" CHECK ("ride_offers"."status" IN ('ACTIVE','ACCEPTED','DECLINED','EXPIRED','WITHDRAWN','SUPERSEDED')),
	CONSTRAINT "ride_offers_party_chk" CHECK (("ride_offers"."kind" = 'DRIVER_COUNTER') = ("ride_offers"."driver_profile_id" IS NOT NULL AND "ride_offers"."expires_at" IS NOT NULL)),
	CONSTRAINT "ride_offers_closed_chk" CHECK (("ride_offers"."status" = 'ACTIVE') = ("ride_offers"."closed_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "ride_dispatch_attempts" DROP CONSTRAINT "ride_dispatch_attempts_response_chk";--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD COLUMN "max_counter_offers_per_driver" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD COLUMN "counter_offer_ttl_sec" smallint DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "ride_offers" ADD CONSTRAINT "ride_offers_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ride_offers" ADD CONSTRAINT "ride_offers_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ride_offers_one_active_counter" ON "ride_offers" USING btree ("ride_id","driver_profile_id") WHERE "ride_offers"."status" = 'ACTIVE' AND "ride_offers"."kind" = 'DRIVER_COUNTER';--> statement-breakpoint
CREATE UNIQUE INDEX "ride_offers_one_active_passenger" ON "ride_offers" USING btree ("ride_id") WHERE "ride_offers"."status" = 'ACTIVE' AND "ride_offers"."kind" <> 'DRIVER_COUNTER';--> statement-breakpoint
CREATE INDEX "ride_offers_ride_idx" ON "ride_offers" USING btree ("ride_id","created_at");--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD CONSTRAINT "city_pricing_rules_negotiation_chk" CHECK ("city_pricing_rules"."max_counter_offers_per_driver" BETWEEN 0 AND 5 AND "city_pricing_rules"."counter_offer_ttl_sec" BETWEEN 10 AND 120);--> statement-breakpoint
ALTER TABLE "ride_dispatch_attempts" ADD CONSTRAINT "ride_dispatch_attempts_response_chk" CHECK ("ride_dispatch_attempts"."response" IS NULL OR "ride_dispatch_attempts"."response" IN ('ACCEPTED','COUNTERED','DECLINED','IGNORED','TOO_LATE','CANCELLED_BY_DRIVER'));--> statement-breakpoint
-- Every offer must sit inside the ride's fare bounds, and an offer's amount, kind and
-- owner never change once written (only its status moves on).
CREATE FUNCTION ride_offers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lo bigint;
  hi bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.amount_minor <> OLD.amount_minor OR NEW.kind <> OLD.kind OR NEW.ride_id <> OLD.ride_id
       OR NEW.driver_profile_id IS DISTINCT FROM OLD.driver_profile_id THEN
      RAISE EXCEPTION 'ride_offers: amount, kind and owner are immutable' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT minimum_floor_fare_minor, maximum_offer_fare_minor INTO lo, hi FROM rides WHERE id = NEW.ride_id;
  IF NEW.amount_minor < lo OR NEW.amount_minor > hi THEN
    RAISE EXCEPTION 'ride_offers: amount % outside [%, %]', NEW.amount_minor, lo, hi USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ride_offers_guard BEFORE INSERT OR UPDATE ON ride_offers FOR EACH ROW EXECUTE FUNCTION ride_offers_guard();
--> statement-breakpoint
CREATE TRIGGER ride_offers_no_delete BEFORE DELETE ON ride_offers FOR EACH ROW EXECUTE FUNCTION forbid_change();
--> statement-breakpoint
-- Record the opening offer of rides created before this migration.
INSERT INTO ride_offers (id, ride_id, kind, amount_minor, status, created_at, closed_at)
SELECT gen_random_uuid(), id, 'PASSENGER_OFFER', passenger_offer_minor,
       CASE WHEN status = 'SEARCHING' THEN 'ACTIVE' WHEN assigned_via = 'PUBLIC_ACCEPT' THEN 'ACCEPTED' ELSE 'EXPIRED' END,
       requested_at, CASE WHEN status = 'SEARCHING' THEN NULL ELSE requested_at END
FROM rides;
