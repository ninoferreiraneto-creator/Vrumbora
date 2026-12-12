CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title_key" text NOT NULL,
	"body_key" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"entity_type" text,
	"entity_id" uuid,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_type_chk" CHECK (char_length("notifications"."type") BETWEEN 1 AND 60)
);
--> statement-breakpoint
CREATE TABLE "ratings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid NOT NULL,
	"rater_user_id" uuid NOT NULL,
	"ratee_user_id" uuid NOT NULL,
	"rater_role" text NOT NULL,
	"stars" smallint NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ratings_role_chk" CHECK ("ratings"."rater_role" IN ('PASSENGER','DRIVER')),
	CONSTRAINT "ratings_stars_chk" CHECK ("ratings"."stars" BETWEEN 1 AND 5),
	CONSTRAINT "ratings_comment_chk" CHECK ("ratings"."comment" IS NULL OR char_length("ratings"."comment") <= 500),
	CONSTRAINT "ratings_not_self_chk" CHECK ("ratings"."rater_user_id" <> "ratings"."ratee_user_id")
);
--> statement-breakpoint
CREATE TABLE "safety_incident_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"incident_id" uuid NOT NULL,
	"action" text NOT NULL,
	"admin_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "safety_incident_events_action_chk" CHECK ("safety_incident_events"."action" IN ('CREATED','CONTACTS_NOTIFIED','LOCATION_UPDATED','ACKNOWLEDGED','ESCALATED','RESOLVED','NOTE','CANCELLED_BY_USER')),
	CONSTRAINT "safety_incident_events_note_chk" CHECK ("safety_incident_events"."note" IS NULL OR char_length("safety_incident_events"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "safety_incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid,
	"reporter_user_id" uuid NOT NULL,
	"reporter_role" text NOT NULL,
	"type" text NOT NULL,
	"severity" text NOT NULL,
	"location" geography(Point,4326),
	"description" text,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"assigned_admin_id" uuid,
	"contacts_notified" smallint DEFAULT 0 NOT NULL,
	"contacts_notified_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "safety_incidents_role_chk" CHECK ("safety_incidents"."reporter_role" IN ('PASSENGER','DRIVER')),
	CONSTRAINT "safety_incidents_type_chk" CHECK ("safety_incidents"."type" IN ('SOS','ACCIDENT','HARASSMENT','ROUTE_DEVIATION','UNSAFE_DRIVING','PIN_FAILURES','OTHER')),
	CONSTRAINT "safety_incidents_severity_chk" CHECK ("safety_incidents"."severity" IN ('CRITICAL','HIGH','MEDIUM','LOW')),
	CONSTRAINT "safety_incidents_status_chk" CHECK ("safety_incidents"."status" IN ('OPEN','ACKNOWLEDGED','ESCALATED','RESOLVED')),
	CONSTRAINT "safety_incidents_sos_chk" CHECK ("safety_incidents"."type" <> 'SOS' OR "safety_incidents"."severity" = 'CRITICAL'),
	CONSTRAINT "safety_incidents_description_chk" CHECK ("safety_incidents"."description" IS NULL OR char_length("safety_incidents"."description") <= 2000),
	CONSTRAINT "safety_incidents_resolved_chk" CHECK (("safety_incidents"."status" = 'RESOLVED') = ("safety_incidents"."resolved_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "trip_shares" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid NOT NULL,
	"shared_by_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"incident_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trip_shares_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "rating_avg" numeric(3, 2);--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "rating_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN "start_pin" text;--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN "pin_failed_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_rater_user_id_users_id_fk" FOREIGN KEY ("rater_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_ratee_user_id_users_id_fk" FOREIGN KEY ("ratee_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_incident_events" ADD CONSTRAINT "safety_incident_events_incident_id_safety_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."safety_incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_incident_events" ADD CONSTRAINT "safety_incident_events_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_incidents" ADD CONSTRAINT "safety_incidents_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_incidents" ADD CONSTRAINT "safety_incidents_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_incidents" ADD CONSTRAINT "safety_incidents_assigned_admin_id_admin_users_id_fk" FOREIGN KEY ("assigned_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_shares" ADD CONSTRAINT "trip_shares_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_shares" ADD CONSTRAINT "trip_shares_shared_by_user_id_users_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_shares" ADD CONSTRAINT "trip_shares_incident_id_safety_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."safety_incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("user_id") WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ratings_ride_role_uq" ON "ratings" USING btree ("ride_id","rater_role");--> statement-breakpoint
CREATE INDEX "ratings_ratee_idx" ON "ratings" USING btree ("ratee_user_id","created_at");--> statement-breakpoint
CREATE INDEX "safety_incident_events_incident_idx" ON "safety_incident_events" USING btree ("incident_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "safety_incidents_one_open_sos" ON "safety_incidents" USING btree ("reporter_user_id") WHERE "safety_incidents"."type" = 'SOS' AND "safety_incidents"."status" <> 'RESOLVED';--> statement-breakpoint
CREATE INDEX "safety_incidents_status_idx" ON "safety_incidents" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "safety_incidents_ride_idx" ON "safety_incidents" USING btree ("ride_id");--> statement-breakpoint
CREATE INDEX "trip_shares_ride_idx" ON "trip_shares" USING btree ("ride_id");--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_start_pin_chk" CHECK ("rides"."start_pin" IS NULL OR "rides"."start_pin" ~ '^[0-9]{4}$');--> statement-breakpoint
-- Ratings, incident timelines and the incidents themselves are evidence: never deleted.
CREATE TRIGGER ratings_append_only BEFORE UPDATE OR DELETE ON ratings
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER safety_incident_events_append_only BEFORE UPDATE OR DELETE ON safety_incident_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER safety_incidents_no_delete BEFORE DELETE ON safety_incidents
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER trip_shares_no_delete BEFORE DELETE ON trip_shares
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
ALTER TABLE driver_profiles ADD CONSTRAINT driver_profiles_rating_chk
  CHECK (rating_avg IS NULL OR rating_avg BETWEEN 1 AND 5);--> statement-breakpoint
ALTER TABLE passenger_profiles ADD CONSTRAINT passenger_profiles_rating_chk
  CHECK (rating_avg IS NULL OR rating_avg BETWEEN 1 AND 5);
