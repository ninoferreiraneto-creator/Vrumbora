CREATE TABLE "support_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ticket_id" uuid NOT NULL,
	"author_type" text NOT NULL,
	"author_user_id" uuid,
	"author_admin_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_messages_author_chk" CHECK (("support_messages"."author_type" = 'USER' AND "support_messages"."author_user_id" IS NOT NULL AND "support_messages"."author_admin_id" IS NULL)
      OR ("support_messages"."author_type" = 'ADMIN' AND "support_messages"."author_admin_id" IS NOT NULL AND "support_messages"."author_user_id" IS NULL)),
	CONSTRAINT "support_messages_body_chk" CHECK (char_length("support_messages"."body") BETWEEN 1 AND 2000)
);
--> statement-breakpoint
CREATE TABLE "support_tickets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"ride_id" uuid,
	"category" text NOT NULL,
	"subject" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"assigned_admin_id" uuid,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_tickets_role_chk" CHECK ("support_tickets"."role" IN ('PASSENGER','DRIVER')),
	CONSTRAINT "support_tickets_category_chk" CHECK ("support_tickets"."category" IN ('RIDE','PAYMENT','ACCOUNT','DRIVER_APPLICATION','LOST_ITEM','SAFETY','OTHER')),
	CONSTRAINT "support_tickets_status_chk" CHECK ("support_tickets"."status" IN ('OPEN','ANSWERED','RESOLVED')),
	CONSTRAINT "support_tickets_subject_chk" CHECK (char_length("support_tickets"."subject") BETWEEN 3 AND 120),
	CONSTRAINT "support_tickets_resolved_chk" CHECK (("support_tickets"."status" = 'RESOLVED') = ("support_tickets"."resolved_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "promo_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"country_id" uuid NOT NULL,
	"code" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"value" integer NOT NULL,
	"max_discount_minor" bigint,
	"min_fare_minor" bigint,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"max_redemptions" integer,
	"per_user_limit" integer DEFAULT 1 NOT NULL,
	"first_ride_only" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"redemption_count" integer DEFAULT 0 NOT NULL,
	"created_by_admin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promo_codes_code_chk" CHECK ("promo_codes"."code" ~ '^[A-Z0-9]{3,20}$'),
	CONSTRAINT "promo_codes_kind_chk" CHECK ("promo_codes"."kind" IN ('PERCENT','FIXED')),
	CONSTRAINT "promo_codes_value_chk" CHECK (("promo_codes"."kind" = 'PERCENT' AND "promo_codes"."value" BETWEEN 1 AND 10000) OR ("promo_codes"."kind" = 'FIXED' AND "promo_codes"."value" > 0)),
	CONSTRAINT "promo_codes_window_chk" CHECK ("promo_codes"."starts_at" < "promo_codes"."ends_at"),
	CONSTRAINT "promo_codes_limits_chk" CHECK (("promo_codes"."max_redemptions" IS NULL OR "promo_codes"."max_redemptions" > 0) AND "promo_codes"."per_user_limit" > 0),
	CONSTRAINT "promo_codes_count_chk" CHECK ("promo_codes"."redemption_count" >= 0 AND ("promo_codes"."max_redemptions" IS NULL OR "promo_codes"."redemption_count" <= "promo_codes"."max_redemptions")),
	CONSTRAINT "promo_codes_amounts_chk" CHECK (("promo_codes"."max_discount_minor" IS NULL OR "promo_codes"."max_discount_minor" > 0) AND ("promo_codes"."min_fare_minor" IS NULL OR "promo_codes"."min_fare_minor" >= 0))
);
--> statement-breakpoint
CREATE TABLE "promo_redemptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"promo_code_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"ride_id" uuid NOT NULL,
	"status" text DEFAULT 'RESERVED' NOT NULL,
	"discount_minor" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "promo_redemptions_ride_id_unique" UNIQUE("ride_id"),
	CONSTRAINT "promo_redemptions_status_chk" CHECK ("promo_redemptions"."status" IN ('RESERVED','APPLIED','RELEASED')),
	CONSTRAINT "promo_redemptions_applied_chk" CHECK (("promo_redemptions"."status" = 'APPLIED') = ("promo_redemptions"."discount_minor" IS NOT NULL)),
	CONSTRAINT "promo_redemptions_discount_chk" CHECK ("promo_redemptions"."discount_minor" IS NULL OR "promo_redemptions"."discount_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "rides" DROP CONSTRAINT "rides_settlement_chk";--> statement-breakpoint
ALTER TABLE "ledger_accounts" DROP CONSTRAINT "ledger_accounts_platform_code_chk";--> statement-breakpoint
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_kind_chk";--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN "promo_discount_minor" bigint;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_author_admin_id_admin_users_id_fk" FOREIGN KEY ("author_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_assigned_admin_id_admin_users_id_fk" FOREIGN KEY ("assigned_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_redemptions" ADD CONSTRAINT "promo_redemptions_promo_code_id_promo_codes_id_fk" FOREIGN KEY ("promo_code_id") REFERENCES "public"."promo_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_redemptions" ADD CONSTRAINT "promo_redemptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_redemptions" ADD CONSTRAINT "promo_redemptions_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_messages_ticket_idx" ON "support_messages" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_user_idx" ON "support_tickets" USING btree ("user_id","last_message_at");--> statement-breakpoint
CREATE INDEX "support_tickets_status_idx" ON "support_tickets" USING btree ("status","last_message_at");--> statement-breakpoint
CREATE UNIQUE INDEX "promo_codes_country_code_uq" ON "promo_codes" USING btree ("country_id","code");--> statement-breakpoint
CREATE INDEX "promo_redemptions_user_idx" ON "promo_redemptions" USING btree ("user_id","promo_code_id");--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_settlement_chk" CHECK (("rides"."credits_applied_minor" IS NULL) = ("rides"."cash_payable_minor" IS NULL)
        AND ("rides"."cash_payable_minor" IS NULL OR ("rides"."credits_applied_minor" >= 0 AND "rides"."cash_payable_minor" >= 0
          AND coalesce("rides"."promo_discount_minor", 0) >= 0
          AND "rides"."credits_applied_minor" + "rides"."cash_payable_minor" + coalesce("rides"."promo_discount_minor", 0) = "rides"."agreed_fare_minor")));--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_platform_code_chk" CHECK ("ledger_accounts"."platform_code" IS NULL OR "ledger_accounts"."platform_code" IN ('COMMISSION_REVENUE','TAX_PAYABLE','CASH_CLEARING','ADJUSTMENTS','PROMOTIONS'));--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_kind_chk" CHECK ("ledger_entries"."kind" IN ('COMMISSION','TAX_ON_COMMISSION','CREDITS_REDEEMED','CREDITS_REDEEMED_COMPENSATION','CHANGE_RECEIVED','CHANGE_ISSUED','DRIVER_PAYMENT','DRIVER_PAYOUT','ADJUSTMENT','REVERSAL','PROMO_DISCOUNT'));--> statement-breakpoint
-- What the company told a customer, and who used which promotion, are records: never deleted.
CREATE TRIGGER support_messages_append_only BEFORE UPDATE OR DELETE ON support_messages
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER support_tickets_no_delete BEFORE DELETE ON support_tickets
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER promo_redemptions_no_delete BEFORE DELETE ON promo_redemptions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER promo_codes_no_delete BEFORE DELETE ON promo_codes
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
