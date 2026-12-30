ALTER TYPE "public"."payment_method" ADD VALUE 'AMC_COVERED';--> statement-breakpoint
CREATE TABLE "amc_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"plan_name" text NOT NULL,
	"service_id" uuid NOT NULL,
	"price_paise" integer NOT NULL,
	"visits_per_year" integer NOT NULL,
	"duration_months" integer NOT NULL,
	"vendor_fee_paise" integer NOT NULL,
	"area_id" uuid NOT NULL,
	"address_line" text NOT NULL,
	"device_note" text NOT NULL,
	"status" text DEFAULT 'PENDING_PAYMENT' NOT NULL,
	"start_date" date,
	"end_date" date,
	"paid_at" timestamp with time zone,
	"paid_how" text,
	"payment_reference" text,
	"cancel_reason" text,
	"created_by_staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_contracts_active_has_dates" CHECK ("amc_contracts"."status" <> 'ACTIVE' OR ("amc_contracts"."start_date" IS NOT NULL AND "amc_contracts"."end_date" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "amc_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"service_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"price_paise" integer NOT NULL,
	"visits_per_year" integer NOT NULL,
	"duration_months" integer DEFAULT 12 NOT NULL,
	"vendor_fee_paise" integer DEFAULT 0 NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_plans_price_positive" CHECK ("amc_plans"."price_paise" > 0),
	CONSTRAINT "amc_plans_visits_positive" CHECK ("amc_plans"."visits_per_year" > 0),
	CONSTRAINT "amc_plans_fee_non_negative" CHECK ("amc_plans"."vendor_fee_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "store_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_paise" integer NOT NULL,
	"quantity" integer NOT NULL,
	"line_total_paise" integer NOT NULL,
	"part_quality" "part_quality",
	"warranty_days" integer DEFAULT 0 NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_order_items_qty" CHECK ("store_order_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "store_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING_PAYMENT' NOT NULL,
	"items_total_paise" integer NOT NULL,
	"shipping_paise" integer NOT NULL,
	"total_paise" integer NOT NULL,
	"ship_name" text NOT NULL,
	"ship_phone" text NOT NULL,
	"address_line" text NOT NULL,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"pincode" text NOT NULL,
	"courier_name" text,
	"tracking_number" text,
	"tracking_url" text,
	"payment_reference" text,
	"cancel_reason" text,
	"paid_at" timestamp with time zone,
	"packed_at" timestamp with time zone,
	"shipped_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_orders_total" CHECK ("store_orders"."total_paise" = "store_orders"."items_total_paise" + "store_orders"."shipping_paise")
);
--> statement-breakpoint
CREATE TABLE "store_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"service_id" uuid,
	"description" text NOT NULL,
	"price_paise" integer NOT NULL,
	"mrp_paise" integer,
	"part_quality" "part_quality",
	"warranty_days" integer DEFAULT 0 NOT NULL,
	"stock_qty" integer DEFAULT 0 NOT NULL,
	"image_key" text,
	"image_type" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_products_price_positive" CHECK ("store_products"."price_paise" > 0),
	CONSTRAINT "store_products_stock_non_negative" CHECK ("store_products"."stock_qty" >= 0),
	CONSTRAINT "store_products_mrp" CHECK ("store_products"."mrp_paise" IS NULL OR "store_products"."mrp_paise" >= "store_products"."price_paise")
);
--> statement-breakpoint
ALTER TABLE "payment_orders" ALTER COLUMN "lead_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_orders" ALTER COLUMN "bill_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bills" ADD COLUMN "amc_vendor_fee_paise" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "amc_contract_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD COLUMN "amc_contract_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD COLUMN "store_order_id" uuid;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_plan_id_amc_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."amc_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_created_by_staff_id_staff_users_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_plans" ADD CONSTRAINT "amc_plans_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_order_items" ADD CONSTRAINT "store_order_items_order_id_store_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."store_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_order_items" ADD CONSTRAINT "store_order_items_product_id_store_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."store_products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_products" ADD CONSTRAINT "store_products_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "amc_contracts_customer_idx" ON "amc_contracts" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "store_order_items_order_idx" ON "store_order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "store_orders_customer_idx" ON "store_orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "store_orders_status_idx" ON "store_orders" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_store_order_id_store_orders_id_fk" FOREIGN KEY ("store_order_id") REFERENCES "public"."store_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_orders_store_idx" ON "payment_orders" USING btree ("store_order_id");--> statement-breakpoint
CREATE INDEX "payment_orders_amc_idx" ON "payment_orders" USING btree ("amc_contract_id");--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_one_target" CHECK ((CASE WHEN "payment_orders"."bill_id" IS NOT NULL AND "payment_orders"."lead_id" IS NOT NULL THEN 1 ELSE 0 END) + (CASE WHEN "payment_orders"."amc_contract_id" IS NOT NULL THEN 1 ELSE 0 END) + (CASE WHEN "payment_orders"."store_order_id" IS NOT NULL THEN 1 ELSE 0 END) = 1);