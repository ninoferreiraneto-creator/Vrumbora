CREATE TABLE "change_transfers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ride_id" uuid NOT NULL,
	"driver_profile_id" uuid NOT NULL,
	"passenger_user_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"cash_payable_minor" bigint NOT NULL,
	"cash_received_minor" bigint NOT NULL,
	"change_amount_minor" bigint NOT NULL,
	"status" text DEFAULT 'PROPOSED' NOT NULL,
	"journal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_admin_id" uuid,
	"resolution_note" text,
	CONSTRAINT "change_transfers_ride_id_unique" UNIQUE("ride_id"),
	CONSTRAINT "change_transfers_status_chk" CHECK ("change_transfers"."status" IN ('PROPOSED','CONFIRMED','DISPUTED','EXPIRED','REJECTED')),
	CONSTRAINT "change_transfers_amount_chk" CHECK ("change_transfers"."change_amount_minor" > 0 AND "change_transfers"."cash_payable_minor" >= 0
        AND "change_transfers"."change_amount_minor" <= "change_transfers"."cash_received_minor" - "change_transfers"."cash_payable_minor"),
	CONSTRAINT "change_transfers_confirmed_chk" CHECK (("change_transfers"."status" = 'CONFIRMED') = ("change_transfers"."journal_id" IS NOT NULL)),
	CONSTRAINT "change_transfers_note_chk" CHECK ("change_transfers"."resolution_note" IS NULL OR char_length("change_transfers"."resolution_note") <= 500)
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_type" text NOT NULL,
	"user_id" uuid,
	"driver_profile_id" uuid,
	"platform_code" text,
	"currency" char(3) NOT NULL,
	"balance_minor" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_owner_chk" CHECK ("ledger_accounts"."owner_type" IN ('USER_CREDITS','DRIVER','PLATFORM')),
	CONSTRAINT "ledger_accounts_owner_ref_chk" CHECK (("ledger_accounts"."owner_type" = 'USER_CREDITS' AND "ledger_accounts"."user_id" IS NOT NULL AND "ledger_accounts"."driver_profile_id" IS NULL AND "ledger_accounts"."platform_code" IS NULL)
        OR ("ledger_accounts"."owner_type" = 'DRIVER' AND "ledger_accounts"."driver_profile_id" IS NOT NULL AND "ledger_accounts"."user_id" IS NULL AND "ledger_accounts"."platform_code" IS NULL)
        OR ("ledger_accounts"."owner_type" = 'PLATFORM' AND "ledger_accounts"."platform_code" IS NOT NULL AND "ledger_accounts"."user_id" IS NULL AND "ledger_accounts"."driver_profile_id" IS NULL)),
	CONSTRAINT "ledger_accounts_platform_code_chk" CHECK ("ledger_accounts"."platform_code" IS NULL OR "ledger_accounts"."platform_code" IN ('COMMISSION_REVENUE','TAX_PAYABLE','CASH_CLEARING','ADJUSTMENTS')),
	CONSTRAINT "ledger_accounts_credits_non_negative_chk" CHECK ("ledger_accounts"."owner_type" <> 'USER_CREDITS' OR "ledger_accounts"."balance_minor" >= 0),
	CONSTRAINT "ledger_accounts_status_chk" CHECK ("ledger_accounts"."status" IN ('ACTIVE','FROZEN'))
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"journal_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"balance_after_minor" bigint DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"ride_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_amount_chk" CHECK ("ledger_entries"."amount_minor" <> 0),
	CONSTRAINT "ledger_entries_kind_chk" CHECK ("ledger_entries"."kind" IN ('COMMISSION','TAX_ON_COMMISSION','CREDITS_REDEEMED','CREDITS_REDEEMED_COMPENSATION','CHANGE_RECEIVED','CHANGE_ISSUED','DRIVER_PAYMENT','DRIVER_PAYOUT','ADJUSTMENT','REVERSAL'))
);
--> statement-breakpoint
CREATE TABLE "ledger_journals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"currency" char(3) NOT NULL,
	"ride_id" uuid,
	"idempotency_key" text NOT NULL,
	"reverses_journal_id" uuid,
	"created_by_type" text NOT NULL,
	"created_by_id" uuid,
	"memo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_journals_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "ledger_journals_type_chk" CHECK ("ledger_journals"."type" IN ('RIDE_SETTLEMENT','CHANGE_AS_CREDITS','DRIVER_PAYMENT','DRIVER_PAYOUT','ADJUSTMENT','REVERSAL')),
	CONSTRAINT "ledger_journals_creator_chk" CHECK ("ledger_journals"."created_by_type" IN ('SYSTEM','USER','ADMIN')),
	CONSTRAINT "ledger_journals_memo_chk" CHECK ("ledger_journals"."memo" IS NULL OR char_length("ledger_journals"."memo") <= 500)
);
--> statement-breakpoint
ALTER TABLE "countries" ADD COLUMN "max_change_credit_minor" bigint;--> statement-breakpoint
ALTER TABLE "countries" ADD COLUMN "driver_debt_limit_minor" bigint;--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN "apply_credits" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN "credits_applied_minor" bigint;--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN "cash_payable_minor" bigint;--> statement-breakpoint
ALTER TABLE "change_transfers" ADD CONSTRAINT "change_transfers_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_transfers" ADD CONSTRAINT "change_transfers_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_transfers" ADD CONSTRAINT "change_transfers_passenger_user_id_users_id_fk" FOREIGN KEY ("passenger_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_transfers" ADD CONSTRAINT "change_transfers_journal_id_ledger_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_transfers" ADD CONSTRAINT "change_transfers_resolved_by_admin_id_admin_users_id_fk" FOREIGN KEY ("resolved_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_driver_profile_id_driver_profiles_id_fk" FOREIGN KEY ("driver_profile_id") REFERENCES "public"."driver_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_journal_id_ledger_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_ledger_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD CONSTRAINT "ledger_journals_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "change_transfers_passenger_idx" ON "change_transfers" USING btree ("passenger_user_id","status");--> statement-breakpoint
CREATE INDEX "change_transfers_driver_idx" ON "change_transfers" USING btree ("driver_profile_id","created_at");--> statement-breakpoint
CREATE INDEX "change_transfers_status_idx" ON "change_transfers" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_user_uq" ON "ledger_accounts" USING btree ("user_id","currency") WHERE "ledger_accounts"."owner_type" = 'USER_CREDITS';--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_driver_uq" ON "ledger_accounts" USING btree ("driver_profile_id","currency") WHERE "ledger_accounts"."owner_type" = 'DRIVER';--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_platform_uq" ON "ledger_accounts" USING btree ("platform_code","currency") WHERE "ledger_accounts"."owner_type" = 'PLATFORM';--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_journal_idx" ON "ledger_entries" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "ledger_journals_ride_idx" ON "ledger_journals" USING btree ("ride_id");--> statement-breakpoint
ALTER TABLE "countries" ADD CONSTRAINT "countries_max_change_chk" CHECK ("countries"."max_change_credit_minor" IS NULL OR "countries"."max_change_credit_minor" > 0);--> statement-breakpoint
ALTER TABLE "countries" ADD CONSTRAINT "countries_debt_limit_chk" CHECK ("countries"."driver_debt_limit_minor" IS NULL OR "countries"."driver_debt_limit_minor" >= 0);--> statement-breakpoint
ALTER TABLE "rides" ADD CONSTRAINT "rides_settlement_chk" CHECK (("rides"."credits_applied_minor" IS NULL) = ("rides"."cash_payable_minor" IS NULL)
        AND ("rides"."cash_payable_minor" IS NULL OR ("rides"."credits_applied_minor" >= 0 AND "rides"."cash_payable_minor" >= 0
          AND "rides"."credits_applied_minor" + "rides"."cash_payable_minor" = "rides"."agreed_fare_minor")));--> statement-breakpoint
-- Ledger integrity (Phase 7). The application posts journals; the database guarantees that
-- (1) entries and journals are never changed or deleted, (2) each entry moves its account's
-- cached balance in the same statement, so the cache can never drift, (3) the cached balance
-- cannot be edited by hand, and (4) every journal sums to zero when the transaction commits.
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER ledger_journals_append_only BEFORE UPDATE OR DELETE ON ledger_journals
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE TRIGGER ledger_accounts_no_delete BEFORE DELETE ON ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION forbid_change();--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_apply_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc_currency char(3);
  jr_currency char(3);
BEGIN
  SELECT currency INTO jr_currency FROM ledger_journals WHERE id = NEW.journal_id;
  PERFORM set_config('vrumbora.ledger_posting', 'on', true);
  UPDATE ledger_accounts SET balance_minor = balance_minor + NEW.amount_minor
    WHERE id = NEW.account_id
    RETURNING balance_minor, currency INTO NEW.balance_after_minor, acc_currency;
  PERFORM set_config('vrumbora.ledger_posting', '', true);
  IF acc_currency IS NULL THEN
    RAISE EXCEPTION 'ledger account % not found', NEW.account_id;
  END IF;
  IF acc_currency <> jr_currency THEN
    RAISE EXCEPTION 'ledger entry currency % does not match journal currency %', acc_currency, jr_currency;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER ledger_entries_apply BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_apply_entry();--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_guard_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.balance_minor IS DISTINCT FROM OLD.balance_minor
     AND coalesce(current_setting('vrumbora.ledger_posting', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ledger balances change only through ledger entries';
  END IF;
  IF NEW.currency <> OLD.currency OR NEW.owner_type <> OLD.owner_type
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.driver_profile_id IS DISTINCT FROM OLD.driver_profile_id
     OR NEW.platform_code IS DISTINCT FROM OLD.platform_code THEN
    RAISE EXCEPTION 'ledger account identity is immutable';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER ledger_accounts_guard BEFORE UPDATE ON ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION ledger_guard_balance();--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_check_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  total bigint;
BEGIN
  SELECT coalesce(sum(amount_minor), 0) INTO total FROM ledger_entries WHERE journal_id = NEW.journal_id;
  IF total <> 0 THEN
    RAISE EXCEPTION 'ledger journal % is unbalanced by %', NEW.journal_id, total;
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_check_journal_balanced();--> statement-breakpoint
CREATE TRIGGER change_transfers_no_delete BEFORE DELETE ON change_transfers
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
