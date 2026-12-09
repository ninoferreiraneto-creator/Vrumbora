CREATE TABLE "city_vehicle_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"city_id" uuid NOT NULL,
	"vehicle_category_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"min_vehicle_year" smallint
);
--> statement-breakpoint
CREATE TABLE "document_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"country_id" uuid NOT NULL,
	"code" text NOT NULL,
	"applies_to" text NOT NULL,
	"name_i18n" jsonb NOT NULL,
	"description_i18n" jsonb,
	"required" boolean DEFAULT true NOT NULL,
	"requires_expiry" boolean DEFAULT false NOT NULL,
	"vehicle_category_ids" uuid[],
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_types_applies_chk" CHECK ("document_types"."applies_to" IN ('DRIVER','VEHICLE'))
);
--> statement-breakpoint
CREATE TABLE "driver_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"driver_profile_id" uuid NOT NULL,
	"vehicle_id" uuid,
	"document_type_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" text DEFAULT 'PENDING_UPLOAD' NOT NULL,
	"expires_on" date,
	"uploaded_at" timestamp with time zone,
	"reviewed_by_admin_id" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_documents_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "driver_documents_status_chk" CHECK ("driver_documents"."status" IN ('PENDING_UPLOAD','PENDING_REVIEW','APPROVED','REJECTED','EXPIRED','SUPERSEDED')),
	CONSTRAINT "driver_documents_size_chk" CHECK ("driver_documents"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "vehicle_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"name_i18n" jsonb NOT NULL,
	"seats" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_categories_code_unique" UNIQUE("code"),
	CONSTRAINT "vehicle_categories_kind_chk" CHECK ("vehicle_categories"."kind" IN ('CAR','MOTO','VAN'))
);
--> statement-breakpoint
CREATE TABLE "vehicles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"driver_profile_id" uuid NOT NULL,
	"vehicle_category_id" uuid NOT NULL,
	"make" text NOT NULL,
	"model" text NOT NULL,
	"year" smallint NOT NULL,
	"color" text NOT NULL,
	"plate_number" text NOT NULL,
	"plate_country_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING_REVIEW' NOT NULL,
	"reviewed_by_admin_id" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicles_status_chk" CHECK ("vehicles"."status" IN ('PENDING_REVIEW','APPROVED','REJECTED','INACTIVE')),
	CONSTRAINT "vehicles_year_chk" CHECK ("vehicles"."year" BETWEEN 1950 AND 2100)
);
--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "decision_reason" text;--> statement-breakpoint
ALTER TABLE "driver_profiles" ADD COLUMN "active_vehicle_id" uuid;--> statement-breakpoint
ALTER TABLE "city_vehicle_categories" ADD CONSTRAINT "city_vehicle_categories_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_vehicle_categories" ADD CONSTRAINT "city_vehicle_categories_vehicle_category_id_vehicle_categories_id_fk" FOREIGN KEY ("vehicle_category_id") REFERENCES "public"."vehicle_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_document_type_id_document_types_id_fk" FOREIGN KEY ("document_type_id") REFERENCES "public"."document_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_vehicle_category_id_vehicle_categories_id_fk" FOREIGN KEY ("vehicle_category_id") REFERENCES "public"."vehicle_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_plate_country_id_countries_id_fk" FOREIGN KEY ("plate_country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "city_vehicle_categories_uq" ON "city_vehicle_categories" USING btree ("city_id","vehicle_category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_types_country_code_uq" ON "document_types" USING btree ("country_id","code");--> statement-breakpoint
CREATE INDEX "driver_documents_driver_idx" ON "driver_documents" USING btree ("driver_profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_documents_pending_uq" ON "driver_documents" USING btree ("driver_profile_id",coalesce("vehicle_id", '00000000-0000-0000-0000-000000000000'::uuid),"document_type_id") WHERE "driver_documents"."status" = 'PENDING_REVIEW';--> statement-breakpoint
CREATE UNIQUE INDEX "driver_documents_approved_uq" ON "driver_documents" USING btree ("driver_profile_id",coalesce("vehicle_id", '00000000-0000-0000-0000-000000000000'::uuid),"document_type_id") WHERE "driver_documents"."status" = 'APPROVED';--> statement-breakpoint
CREATE UNIQUE INDEX "vehicles_plate_uq" ON "vehicles" USING btree ("plate_country_id","plate_number") WHERE "vehicles"."status" IN ('PENDING_REVIEW','APPROVED');--> statement-breakpoint
CREATE INDEX "vehicles_driver_idx" ON "vehicles" USING btree ("driver_profile_id");