CREATE TYPE "public"."document_kind" AS ENUM('GOV_ID', 'SELFIE', 'ADDRESS_PROOF');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."vendor_source" AS ENUM('CENTER', 'APP');--> statement-breakpoint
CREATE TABLE "otp_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone" text NOT NULL,
	"purpose" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"used_at" timestamp with time zone,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lead_id" uuid,
	"read_at" timestamp with time zone,
	"push_status" text DEFAULT 'PENDING' NOT NULL,
	"sms_status" text DEFAULT 'NONE' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"kind" "document_kind" NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" "document_status" DEFAULT 'PENDING' NOT NULL,
	"review_note" text,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_push_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"token" text NOT NULL,
	"platform" text NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"client" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "actor_vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_events" ADD COLUMN "actor_vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "vendor_technician_id" uuid;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "source" "vendor_source" DEFAULT 'CENTER' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "language" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "last_login_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vendor_alerts" ADD CONSTRAINT "vendor_alerts_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_alerts" ADD CONSTRAINT "vendor_alerts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_documents" ADD CONSTRAINT "vendor_documents_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_documents" ADD CONSTRAINT "vendor_documents_reviewed_by_staff_id_staff_users_id_fk" FOREIGN KEY ("reviewed_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_push_tokens" ADD CONSTRAINT "vendor_push_tokens_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_sessions" ADD CONSTRAINT "vendor_sessions_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "otp_codes_phone_idx" ON "otp_codes" USING btree ("phone","purpose","created_at");--> statement-breakpoint
CREATE INDEX "vendor_alerts_vendor_idx" ON "vendor_alerts" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "vendor_alerts_pending_idx" ON "vendor_alerts" USING btree ("push_status","sms_status");--> statement-breakpoint
CREATE INDEX "vendor_alerts_lead_idx" ON "vendor_alerts" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_documents_vendor_kind_uq" ON "vendor_documents" USING btree ("vendor_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_push_tokens_token_uq" ON "vendor_push_tokens" USING btree ("token");--> statement-breakpoint
CREATE INDEX "vendor_push_tokens_vendor_idx" ON "vendor_push_tokens" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_sessions_token_uq" ON "vendor_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "vendor_sessions_vendor_idx" ON "vendor_sessions" USING btree ("vendor_id");--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_vendor_id_vendors_id_fk" FOREIGN KEY ("actor_vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_actor_vendor_id_vendors_id_fk" FOREIGN KEY ("actor_vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_vendor_technician_id_vendor_technicians_id_fk" FOREIGN KEY ("vendor_technician_id") REFERENCES "public"."vendor_technicians"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_vendor_tech_needs_vendor" CHECK ("leads"."vendor_technician_id" IS NULL OR "leads"."assigned_vendor_id" IS NOT NULL);