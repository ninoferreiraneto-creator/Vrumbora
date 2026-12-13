CREATE TABLE "favorite_drivers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"passenger_user_id" uuid NOT NULL,
	"driver_profile_id" uuid NOT NULL,
	"source_ride_id" uuid,
	"source" text NOT NULL,
	"shared_from_favorite_id" uuid,
	"nickname" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "favorite_drivers_source_chk" CHECK ("favorite_drivers"."source" IN ('OWN_RIDE','SHARED_BY_CONTACT')),
	CONSTRAINT "favorite_drivers_origin_chk" CHECK (("favorite_drivers"."source" = 'OWN_RIDE' AND "favorite_drivers"."source_ride_id" IS NOT NULL)
        OR ("favorite_drivers"."source" = 'SHARED_BY_CONTACT' AND "favorite_drivers"."shared_from_favorite_id" IS NOT NULL)),
	CONSTRAINT "favorite_drivers_nickname_chk" CHECK ("favorite_drivers"."nickname" IS NULL OR char_length("favorite_drivers"."nickname") <= 40)
);
--> statement-breakpoint
CREATE TABLE "favorite_shares" (
	"id" uuid PRIMARY KEY NOT NULL,
	"favorite_driver_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	CONSTRAINT "favorite_shares_status_chk" CHECK ("favorite_shares"."status" IN ('PENDING','ACCEPTED','DECLINED','REVOKED')),
	CONSTRAINT "favorite_shares_not_self_chk" CHECK ("favorite_shares"."from_user_id" <> "favorite_shares"."to_user_id")
);
--> statement-breakpoint
CREATE TABLE "trusted_contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"contact_user_id" uuid,
	"contact_phone_e164" text NOT NULL,
	"display_name" text NOT NULL,
	"relationship" text NOT NULL,
	"can_receive_sos" boolean DEFAULT true NOT NULL,
	"can_receive_trip_shares" boolean DEFAULT true NOT NULL,
	"can_receive_favorite_shares" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	CONSTRAINT "trusted_contacts_relationship_chk" CHECK ("trusted_contacts"."relationship" IN ('FAMILY','FRIEND','OTHER')),
	CONSTRAINT "trusted_contacts_status_chk" CHECK ("trusted_contacts"."status" IN ('PENDING','ACCEPTED','DECLINED')),
	CONSTRAINT "trusted_contacts_linked_chk" CHECK ("trusted_contacts"."status" <> 'ACCEPTED' OR "trusted_contacts"."contact_user_id" IS NOT NULL),
	CONSTRAINT "trusted_contacts_not_self_chk" CHECK ("trusted_contacts"."contact_user_id" IS NULL OR "trusted_contacts"."contact_user_id" <> "trusted_contacts"."owner_user_id"),
	CONSTRAINT "trusted_contacts_name_chk" CHECK (char_length("trusted_contacts"."display_name") BETWEEN 1 AND 60)
);
--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD COLUMN "favorite_priority_window_sec" smallint DEFAULT 25 NOT NULL;--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD COLUMN "favorite_max_pickup_m" integer DEFAULT 5000 NOT NULL;--> statement-breakpoint
ALTER TABLE "favorite_drivers" ADD CONSTRAINT "favorite_drivers_passenger_user_id_users_id_fk" FOREIGN KEY ("passenger_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite_drivers" ADD CONSTRAINT "favorite_drivers_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite_drivers" ADD CONSTRAINT "favorite_drivers_source_ride_id_rides_id_fk" FOREIGN KEY ("source_ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite_shares" ADD CONSTRAINT "favorite_shares_favorite_driver_id_favorite_drivers_id_fk" FOREIGN KEY ("favorite_driver_id") REFERENCES "public"."favorite_drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite_shares" ADD CONSTRAINT "favorite_shares_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite_shares" ADD CONSTRAINT "favorite_shares_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_contacts" ADD CONSTRAINT "trusted_contacts_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_contacts" ADD CONSTRAINT "trusted_contacts_contact_user_id_users_id_fk" FOREIGN KEY ("contact_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "favorite_drivers_uq" ON "favorite_drivers" USING btree ("passenger_user_id","driver_profile_id");--> statement-breakpoint
CREATE INDEX "favorite_drivers_driver_idx" ON "favorite_drivers" USING btree ("driver_profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "favorite_shares_one_pending" ON "favorite_shares" USING btree ("favorite_driver_id","to_user_id") WHERE "favorite_shares"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "favorite_shares_to_idx" ON "favorite_shares" USING btree ("to_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "trusted_contacts_uq" ON "trusted_contacts" USING btree ("owner_user_id","contact_phone_e164");--> statement-breakpoint
CREATE INDEX "trusted_contacts_phone_idx" ON "trusted_contacts" USING btree ("contact_phone_e164");--> statement-breakpoint
CREATE INDEX "trusted_contacts_contact_idx" ON "trusted_contacts" USING btree ("contact_user_id");--> statement-breakpoint
ALTER TABLE "city_pricing_rules" ADD CONSTRAINT "city_pricing_rules_favorites_chk" CHECK ("city_pricing_rules"."favorite_priority_window_sec" BETWEEN 10 AND 60 AND "city_pricing_rules"."favorite_max_pickup_m" BETWEEN 500 AND 20000);--> statement-breakpoint
ALTER TABLE "favorite_drivers" ADD CONSTRAINT "favorite_drivers_shared_from_fk" FOREIGN KEY ("shared_from_favorite_id") REFERENCES "public"."favorite_drivers"("id");
--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_dispatch_phase_chk" CHECK ("dispatch_phase" IS NULL OR "dispatch_phase" IN ('PRIORITY_FAVORITES','PUBLIC_DISPATCH'));
--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_assigned_via_chk" CHECK ("assigned_via" IS NULL OR "assigned_via" IN ('FAVORITE_PRIORITY','PUBLIC_ACCEPT','COUNTER_OFFER'));
