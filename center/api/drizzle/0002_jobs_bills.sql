CREATE TYPE "public"."bill_item_kind" AS ENUM('PART', 'LABOUR');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('SCHEDULED', 'IN_WORKSHOP', 'REPAIRED', 'NOT_REPAIRED', 'COMPLETED');--> statement-breakpoint
CREATE TYPE "public"."part_quality" AS ENUM('ORIGINAL', 'COMPATIBLE', 'REFURBISHED');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('IN_APP', 'DIRECT_TO_VENDOR', 'DIRECT_TO_GIZMOCARE');--> statement-breakpoint
CREATE TABLE "bill_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" "bill_item_kind" NOT NULL,
	"description" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_paise" integer NOT NULL,
	"part_quality" "part_quality",
	"line_total_paise" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_items_part_has_quality" CHECK ("bill_items"."kind" <> 'PART' OR "bill_items"."part_quality" IS NOT NULL),
	CONSTRAINT "bill_items_positive" CHECK ("bill_items"."quantity" > 0 AND "bill_items"."unit_price_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"vendor_id" uuid,
	"in_house_tech_id" uuid,
	"repaired" boolean NOT NULL,
	"visit_charge_paise" integer NOT NULL,
	"items_total_paise" integer NOT NULL,
	"total_paise" integer NOT NULL,
	"warranty_days" integer,
	"warranty_note" text,
	"payment_method" "payment_method",
	"payment_reference" text,
	"paid_at" timestamp with time zone,
	"commission_bps" integer,
	"commission_paise" integer,
	"created_by_staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bills_totals_non_negative" CHECK ("bills"."items_total_paise" >= 0 AND "bills"."total_paise" >= 0 AND "bills"."visit_charge_paise" >= 0),
	CONSTRAINT "bills_paid_has_method" CHECK (("bills"."paid_at" IS NULL) = ("bills"."payment_method" IS NULL)),
	CONSTRAINT "bills_repaired_has_warranty" CHECK (NOT "bills"."repaired" OR "bills"."warranty_days" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "job_status" "job_status";--> statement-breakpoint
-- leads assigned before jobs existed start at "visit pending"
UPDATE "leads" SET "job_status" = 'SCHEDULED' WHERE "status" IN ('TRANSFERRED', 'IN_HOUSE');--> statement-breakpoint
ALTER TABLE "bill_items" ADD CONSTRAINT "bill_items_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_in_house_tech_id_in_house_technicians_id_fk" FOREIGN KEY ("in_house_tech_id") REFERENCES "public"."in_house_technicians"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_created_by_staff_id_staff_users_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_items_bill_idx" ON "bill_items" USING btree ("bill_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "bills_lead_uq" ON "bills" USING btree ("lead_id");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_job_only_when_assigned" CHECK (("leads"."job_status" IS NULL) = ("leads"."status" NOT IN ('TRANSFERRED', 'IN_HOUSE')));