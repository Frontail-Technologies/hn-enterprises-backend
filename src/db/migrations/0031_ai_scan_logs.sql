-- AI meter scan log (who scanned, result, tokens, cost). Safe to re-run.
CREATE TABLE IF NOT EXISTS "ai_scan_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "customer_id" uuid REFERENCES "customers"("id") ON DELETE SET NULL,
  "status" text NOT NULL,
  "models" text DEFAULT '' NOT NULL,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
  "result" jsonb,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "ai_scan_logs_created_at_idx" ON "ai_scan_logs" ("created_at");
CREATE INDEX IF NOT EXISTS "ai_scan_logs_user_idx" ON "ai_scan_logs" ("user_id");
