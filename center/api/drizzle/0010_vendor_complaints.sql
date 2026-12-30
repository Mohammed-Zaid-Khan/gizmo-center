CREATE TYPE "public"."complaint_reason" AS ENUM('LATE', 'POOR_QUALITY', 'WRONG_PART', 'OVERCHARGED', 'RUDE', 'OTHER');--> statement-breakpoint
CREATE TABLE "vendor_complaints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"reason" "complaint_reason" NOT NULL,
	"note" text NOT NULL,
	"status" "flag_status" DEFAULT 'OPEN' NOT NULL,
	"review_note" text,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_staff_id" uuid,
	"created_by_staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendor_complaints" ADD CONSTRAINT "vendor_complaints_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_complaints" ADD CONSTRAINT "vendor_complaints_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_complaints" ADD CONSTRAINT "vendor_complaints_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_complaints" ADD CONSTRAINT "vendor_complaints_reviewed_by_staff_id_staff_users_id_fk" FOREIGN KEY ("reviewed_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_complaints" ADD CONSTRAINT "vendor_complaints_created_by_staff_id_staff_users_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_complaints_status_idx" ON "vendor_complaints" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "vendor_complaints_vendor_idx" ON "vendor_complaints" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_complaints_lead_uq" ON "vendor_complaints" USING btree ("lead_id");