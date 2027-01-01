import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { retentionCutoffDate } from "./retention-window";

const testDatabaseUrl = process.env.RETENTION_TEST_DATABASE_URL;

test("tenant retention isolates businesses and never changes card data", {
  skip: !testDatabaseUrl,
}, async () => {
  const connection = new URL(testDatabaseUrl!);
  if (!["localhost", "127.0.0.1", "::1"].includes(connection.hostname)) {
    throw new Error("RETENTION_TEST_DATABASE_URL must point to a local isolated database.");
  }
  process.env.DATABASE_URL = testDatabaseUrl!;
  process.env.DATABASE_URL_1 = testDatabaseUrl!;
  process.env.DATABASE_URL_2 = testDatabaseUrl!;
  process.env.DATABASE_URL_3 = testDatabaseUrl!;
  process.env.NEON_DB3_DIRECT_URL = testDatabaseUrl!;
  process.env.DATABASE_FAILOVER_COORDINATOR_BACKEND = "database_url_3";
  process.env.VERCEL = "";
  delete process.env.DATABASE_STORAGE_MODE;
  delete process.env.NEON_DB1_DIRECT_URL;
  delete process.env.NEON_SOURCE_DIRECT_URL;

  const [{ pool }, { cleanupExpiredHistory, previewExpiredHistoryForBusiness }] = await Promise.all([
    import("@workspace/db"), import("./retention"),
  ]);
  const setupPool = pool;
  const businessA = "11111111-1111-4111-8111-111111111111";
  const businessB = "22222222-2222-4222-8222-222222222222";

  try {
    await setupPool.query(`
      DROP TABLE IF EXISTS public.card_usage_history, public.card_top_ups, public.service_sessions,
        public.attendance, public.personal_sessions, public.treatment_cards, public.businesses CASCADE;
      CREATE TABLE public.businesses (
        id uuid PRIMARY KEY, active boolean NOT NULL DEFAULT true,
        time_zone text NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'
      );
      CREATE TABLE public.treatment_cards (id integer PRIMARY KEY, total_minutes integer NOT NULL);
      CREATE TABLE public.card_top_ups (id integer PRIMARY KEY, card_id integer NOT NULL, minutes integer NOT NULL, amount integer NOT NULL);
      CREATE TABLE public.service_sessions (
        id serial PRIMARY KEY, business_id text NOT NULL, card_id integer, member_id integer,
        employee_name text NOT NULL, customer_name text NOT NULL DEFAULT '', service_type text NOT NULL,
        service_type_id integer, work_date date NOT NULL, minutes integer NOT NULL,
        customer_hourly_rate integer NOT NULL DEFAULT 0, customer_charge integer NOT NULL DEFAULT 0,
        hourly_rate integer NOT NULL, earnings integer NOT NULL, is_night_shift boolean NOT NULL DEFAULT false,
        note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.attendance (id serial PRIMARY KEY, business_id text NOT NULL, work_date date NOT NULL);
      CREATE TABLE public.personal_sessions (id serial PRIMARY KEY, work_date date NOT NULL);
    `);
    await setupPool.query("INSERT INTO public.businesses (id, time_zone) VALUES ($1, 'Asia/Ho_Chi_Minh'), ($2, 'America/Los_Angeles')", [businessA, businessB]);

    const migrationPath = resolve(process.cwd(), "../../lib/db/drizzle/0011_card_usage_history.sql");
    const migration = await readFile(migrationPath, "utf8");
    for (const statement of migration.split("--> statement-breakpoint").filter((part) => part.trim())) await setupPool.query(statement);
    await setupPool.query("ALTER TABLE public.card_usage_history ADD COLUMN IF NOT EXISTS is_night_shift boolean NOT NULL DEFAULT false");
    await setupPool.query("INSERT INTO public.treatment_cards (id, total_minutes) VALUES (1, 120)");
    await setupPool.query("INSERT INTO public.card_top_ups (id, card_id, minutes, amount) VALUES (1, 1, 60, 100000)");

    const oldDate = new Date(Date.now() - 6 * 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const insertSession = async (businessId: string, cardId: number | null, minutes: number) => {
      await setupPool.query(`
        INSERT INTO public.service_sessions (business_id, card_id, member_id, employee_name, customer_name, service_type,
          work_date, minutes, hourly_rate, earnings)
        VALUES ($1, $2, 7, 'Technician', 'Customer', 'Massage', $3, $4, 30000, 15000)
      `, [businessId, cardId, oldDate, minutes]);
    };
    await insertSession(businessA, 1, 30);
    await insertSession(businessA, null, 20);
    await insertSession(businessB, 1, 15);
    await insertSession(businessB, null, 10);
    await setupPool.query("INSERT INTO public.attendance (business_id, work_date) VALUES ($1, $3), ($2, $3)", [businessA, businessB, oldDate]);
    await setupPool.query("INSERT INTO public.personal_sessions (work_date) VALUES ($1)", [oldDate]);

    const previewA = await previewExpiredHistoryForBusiness(businessA);
    const previewB = await previewExpiredHistoryForBusiness(businessB);
    assert.equal(previewA.businessId, businessA);
    assert.equal(previewB.businessId, businessB);
    assert.equal(previewA.timeZone, "Asia/Ho_Chi_Minh");
    assert.equal(previewB.timeZone, "America/Los_Angeles");
    assert.equal(previewA.protectedCardSessionCount, 1);
    assert.equal(previewB.protectedCardSessionCount, 1);

    await setupPool.query(`
      CREATE FUNCTION public.fail_one_tenant_retention() RETURNS trigger AS $$
      BEGIN
        IF OLD.business_id = '${businessA}' THEN RAISE EXCEPTION 'intentional tenant-only failure'; END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_one_tenant_retention BEFORE DELETE ON public.service_sessions
        FOR EACH ROW EXECUTE FUNCTION public.fail_one_tenant_retention();
    `);
    const partial = await cleanupExpiredHistory();
    assert.equal(partial.processedBusinesses, 2);
    assert.equal(partial.failedBusinesses, 1);
    assert.equal(partial.results.find((row: { businessId: string }) => row.businessId === businessA)?.success, false);
    assert.equal(partial.results.find((row: { businessId: string }) => row.businessId === businessB)?.success, true);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.service_sessions WHERE business_id = $1", [businessA])).rows[0].count), 2);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.service_sessions WHERE business_id = $1", [businessB])).rows[0].count), 1);

    await setupPool.query("DROP TRIGGER fail_one_tenant_retention ON public.service_sessions; DROP FUNCTION public.fail_one_tenant_retention();");
    const retry = await cleanupExpiredHistory();
    assert.equal(retry.failedBusinesses, 0);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.service_sessions WHERE business_id = $1", [businessA])).rows[0].count), 1);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.service_sessions WHERE card_id IS NOT NULL")).rows[0].count), 2);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.card_usage_history")).rows[0].count), 0);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.card_top_ups")).rows[0].count), 1);
    assert.equal(Number((await setupPool.query("SELECT total_minutes FROM public.treatment_cards WHERE id = 1")).rows[0].total_minutes), 120);
    assert.equal(Number((await setupPool.query("SELECT count(*) AS count FROM public.personal_sessions")).rows[0].count), 1);
    assert.ok(retry.results.some((row: { businessId: string; cutoffDate?: string }) => row.businessId === businessA && Boolean(row.cutoffDate)));
    assert.ok(retry.results.some((row: { businessId: string; cutoffDate?: string }) => row.businessId === businessB && Boolean(row.cutoffDate)));
  } finally {
    await pool.end();
  }
});
