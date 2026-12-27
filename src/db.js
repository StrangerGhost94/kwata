// Database layer: real PostgreSQL when DATABASE_URL is set (Railway),
// otherwise an embedded Postgres (PGlite) stored in ./data for local dev.
const fs = require('fs');
const path = require('path');

let client;
let kind;
let userCols = '*';

async function connect() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const ssl = /localhost|127\.0\.0\.1|railway\.internal/.test(process.env.DATABASE_URL)
      ? false
      : { rejectUnauthorized: false };
    client = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 10 });
    // A connection that breaks while idle (the database restarting) is replaced by the pool. Without this
    // listener Node treats it as a crash and the whole server stops.
    client.on('error', (e) => console.error('database connection lost:', e.message));
    kind = 'postgres';
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    const dir = path.join(process.cwd(), 'data', 'pglite');
    fs.mkdirSync(dir, { recursive: true });
    client = new PGlite(dir);
    kind = 'pglite';
  }
  await migrate();
  return kind;
}

async function query(sql, params = []) {
  const res = await client.query(sql, params);
  return { rows: res.rows, rowCount: res.rowCount ?? res.affectedRows ?? res.rows.length };
}

async function one(sql, params) {
  const { rows } = await query(sql, params);
  return rows[0] || null;
}

// Runs fn inside a transaction. fn receives a tx object with query/one.
async function tx(fn) {
  if (kind === 'postgres') {
    const c = await client.connect();
    try {
      await c.query('BEGIN');
      const t = {
        query: async (s, p = []) => { const r = await c.query(s, p); return { rows: r.rows, rowCount: r.rowCount }; },
        one: async (s, p = []) => (await c.query(s, p)).rows[0] || null,
      };
      const out = await fn(t);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});   // the connection itself may be gone; the first error is the one to report
      throw e;
    } finally {
      c.release();
    }
  }
  return client.transaction(async (c) => {
    const t = {
      query: async (s, p = []) => { const r = await c.query(s, p); return { rows: r.rows, rowCount: r.affectedRows }; },
      one: async (s, p = []) => (await c.query(s, p)).rows[0] || null,
    };
    return fn(t);
  });
}

async function migrate() {
  const statements = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    email TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'rider',
    wallet_balance INTEGER NOT NULL DEFAULT 0,
    rating_sum INTEGER NOT NULL DEFAULT 0,
    rating_count INTEGER NOT NULL DEFAULT 0,
    emergency_contact TEXT,
    blocked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS drivers (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    vehicle_type TEXT NOT NULL,
    services TEXT NOT NULL,
    plate TEXT NOT NULL,
    vehicle_make TEXT,
    vehicle_color TEXT,
    license_no TEXT,
    momo_number TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    earnings_balance INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS trips (
    id SERIAL PRIMARY KEY,
    rider_id INTEGER NOT NULL REFERENCES users(id),
    driver_id INTEGER REFERENCES users(id),
    service TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested',
    pickup_lat DOUBLE PRECISION NOT NULL,
    pickup_lng DOUBLE PRECISION NOT NULL,
    pickup_address TEXT,
    drop_lat DOUBLE PRECISION NOT NULL,
    drop_lng DOUBLE PRECISION NOT NULL,
    drop_address TEXT,
    distance_km DOUBLE PRECISION NOT NULL,
    duration_min DOUBLE PRECISION NOT NULL,
    fare INTEGER NOT NULL,
    commission INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'cash',
    payment_status TEXT NOT NULL DEFAULT 'pending',
    pin TEXT NOT NULL,
    share_token TEXT NOT NULL,
    parcel TEXT,
    notes TEXT,
    rider_rating INTEGER,
    driver_rating INTEGER,
    cancelled_by TEXT,
    cancel_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    accepted_at TIMESTAMPTZ,
    arrived_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS trips_rider_idx ON trips(rider_id);
  CREATE INDEX IF NOT EXISTS trips_driver_idx ON trips(driver_id);
  CREATE INDEX IF NOT EXISTS trips_status_idx ON trips(status);
  CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    trip_id INTEGER,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS payments (
    tx_ref TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    purpose TEXT NOT NULL,
    trip_id INTEGER,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    provider_ref TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS withdrawals (
    id SERIAL PRIMARY KEY,
    driver_id INTEGER NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL,
    momo_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ
  );
  CREATE TABLE IF NOT EXISTS sos_alerts (
    id SERIAL PRIMARY KEY,
    trip_id INTEGER,
    user_id INTEGER NOT NULL REFERENCES users(id),
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE users ADD COLUMN IF NOT EXISTS saved_places TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_pref TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_phone TEXT;
  CREATE TABLE IF NOT EXISTS driver_docs (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    mime TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, kind)
  );
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS discount INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS promo_code TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS promo_label TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS tip INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS tip_method TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS passenger TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS drop_code TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS points_earned INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by INTEGER;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_rewarded BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS points INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS lifetime_points INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code ON users(referral_code);
  CREATE TABLE IF NOT EXISTS promos (
    code TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'percent',
    value INTEGER NOT NULL,
    max_discount INTEGER,
    min_fare INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER,
    per_user INTEGER NOT NULL DEFAULT 1,
    first_ride_only BOOLEAN NOT NULL DEFAULT FALSE,
    services TEXT,
    expires_at TIMESTAMPTZ,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS otp_codes (
    phone TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    sent_at BIGINT NOT NULL,
    hour_start BIGINT NOT NULL,
    sends_hour INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS app_keys (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS push_user_idx ON push_subscriptions(user_id);
  CREATE TABLE IF NOT EXISTS native_push_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    platform TEXT NOT NULL,
    app TEXT NOT NULL DEFAULT 'rider',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS native_push_user_idx ON native_push_tokens(user_id);
  CREATE TABLE IF NOT EXISTS live_activity_tokens (
    trip_id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS wallet_devices (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id TEXT UNIQUE NOT NULL,
    secret_hash TEXT NOT NULL,
    device TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ
  );
  CREATE TABLE IF NOT EXISTS driver_events (
    id SERIAL PRIMARY KEY,
    driver_id INTEGER NOT NULL,
    trip_id INTEGER,
    kind TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS driver_events_idx ON driver_events(driver_id, created_at);
  CREATE TABLE IF NOT EXISTS bonus_payouts (
    driver_id INTEGER NOT NULL,
    bonus_id TEXT NOT NULL,
    period_key TEXT NOT NULL,
    amount INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (driver_id, bonus_id, period_key)
  );
  ALTER TABLE driver_docs ADD COLUMN IF NOT EXISTS expires_on DATE;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS cancel_fee INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS woman_driver BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS stops TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS payer_name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS photo TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS errand TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS pass_saving INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE IF NOT EXISTS passes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    price INTEGER NOT NULL,
    paid_via TEXT,
    auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS passes_user_idx ON passes(user_id, status, ends_at);
  CREATE TABLE IF NOT EXISTS companies (
    id SERIAL PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'business',
    name TEXT NOT NULL,
    slug TEXT UNIQUE,
    email TEXT,
    phone TEXT,
    shop_address TEXT,
    shop_lat DOUBLE PRECISION,
    shop_lng DOUBLE PRECISION,
    balance_due INTEGER NOT NULL DEFAULT 0,
    credit_limit INTEGER NOT NULL DEFAULT 300000,
    status TEXT NOT NULL DEFAULT 'active',
    created_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS company_members (
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'staff',
    monthly_budget INTEGER NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS company_ledger (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL,
    trip_id INTEGER,
    user_id INTEGER,
    amount INTEGER NOT NULL,
    kind TEXT NOT NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS company_ledger_idx ON company_ledger(company_id, created_at);
  CREATE TABLE IF NOT EXISTS delivery_requests (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    trip_id INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS company_id INTEGER;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS merchant BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS company_id INTEGER;
  ALTER TABLE companies ADD COLUMN IF NOT EXISTS wallet_balance INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE companies ADD COLUMN IF NOT EXISTS allowed_services TEXT;
  ALTER TABLE companies ADD COLUMN IF NOT EXISTS require_reason BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE companies ADD COLUMN IF NOT EXISTS low_alert_at TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS trip_reason TEXT;
  CREATE TABLE IF NOT EXISTS company_invites (
    company_id INTEGER NOT NULL,
    phone TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'staff',
    monthly_budget INTEGER NOT NULL DEFAULT 0,
    invited_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, phone)
  );
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_internal TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS phone TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS message TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS provider_ref TEXT;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS provider_internal TEXT;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS message TEXT;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS sent_by TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee INTEGER;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS note TEXT;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS fee INTEGER;
  ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS driver_fee INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
  UPDATE drivers SET approved_at = created_at WHERE status = 'approved' AND approved_at IS NULL;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS school_ok BOOLEAN NOT NULL DEFAULT FALSE;
  CREATE TABLE IF NOT EXISTS ride_plans (
    id SERIAL PRIMARY KEY,
    parent_id INTEGER NOT NULL,
    child_name TEXT NOT NULL,
    home_address TEXT NOT NULL, home_lat DOUBLE PRECISION NOT NULL, home_lng DOUBLE PRECISION NOT NULL,
    school_address TEXT NOT NULL, school_lat DOUBLE PRECISION NOT NULL, school_lng DOUBLE PRECISION NOT NULL,
    school_contact_name TEXT, school_contact_phone TEXT,
    days TEXT NOT NULL DEFAULT '1,2,3,4,5',
    morning TEXT,
    afternoon TEXT,
    payment_method TEXT NOT NULL DEFAULT 'cash',
    preferred_driver_id INTEGER,
    handover_code TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS plan_id INTEGER;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS plan_leg TEXT;
  -- Each school ride is booked once. Rides cancelled because the parent changed the plan do not count, so
  -- the new version can be booked. A ride the parent cancelled themselves does count, so it stays cancelled.
  DROP INDEX IF EXISTS trips_plan_leg_idx;
  CREATE UNIQUE INDEX IF NOT EXISTS trips_plan_ride_idx ON trips(plan_id, plan_leg, scheduled_for) WHERE plan_id IS NOT NULL AND cancel_reason IS DISTINCT FROM 'School run changed';
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS goods_total INTEGER;
  CREATE TABLE IF NOT EXISTS errand_receipts (
    trip_id INTEGER PRIMARY KEY,
    mime TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE users ADD COLUMN IF NOT EXISTS ride_prefs TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS night_share TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS signed_out_before TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS night_shared BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS night_share_status TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS night_share_reason TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS night_share_at TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS night_share_opened_at TIMESTAMPTZ;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    device TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked BOOLEAN NOT NULL DEFAULT FALSE
  );
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id, revoked);
  CREATE TABLE IF NOT EXISTS app_feedback (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    stars INTEGER NOT NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE app_feedback ALTER COLUMN stars DROP NOT NULL;
  ALTER TABLE app_feedback ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'rating';
  CREATE TABLE IF NOT EXISTS fare_splits (
    trip_id INTEGER PRIMARY KEY,
    rider_id INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE,
    people INTEGER NOT NULL,
    share INTEGER NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS woman BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS reject_note TEXT;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS home_lat DOUBLE PRECISION;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS home_lng DOUBLE PRECISION;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS home_address TEXT;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS home_uses_day TEXT;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS home_uses INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS no_show_fee INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE IF NOT EXISTS driver_changes (
    id SERIAL PRIMARY KEY,
    driver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS driver_changes_idx ON driver_changes(status, driver_id);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_lock BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_pin_hash TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_pin_fails INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_pin_locked_until TIMESTAMPTZ;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_pin_set_at TIMESTAMPTZ;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS email_receipts BOOLEAN NOT NULL DEFAULT TRUE;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS receipt_sent_at TIMESTAMPTZ;
  CREATE TABLE IF NOT EXISTS email_codes (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    sent_at BIGINT NOT NULL,
    hour_start BIGINT NOT NULL,
    sends_hour INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS passkeys (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cred_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    counter BIGINT NOT NULL DEFAULT 0,
    transports TEXT,
    device TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS passkeys_user_idx ON passkeys(user_id);
  CREATE TABLE IF NOT EXISTS trip_issues (
    id SERIAL PRIMARY KEY,
    trip_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    kind TEXT NOT NULL,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    reply TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS trip_issues_idx ON trip_issues(status, trip_id);
  CREATE TABLE IF NOT EXISTS driver_reports (
    id SERIAL PRIMARY KEY,
    trip_id INTEGER NOT NULL,
    driver_id INTEGER NOT NULL,
    rider_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    note TEXT,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    dismissed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (trip_id, rider_id, kind)
  );
  CREATE INDEX IF NOT EXISTS driver_reports_idx ON driver_reports(driver_id, created_at);
  CREATE TABLE IF NOT EXISTS places (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    riders INTEGER NOT NULL DEFAULT 0,
    last_used TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS places_key_idx ON places(name_key);
  -- Lookups that grow with use: wallet history, cash outs, payment checks, business trips,
  -- share links and referrals, so they stay quick with many riders.
  CREATE INDEX IF NOT EXISTS transactions_user_idx ON transactions(user_id, id);
  CREATE INDEX IF NOT EXISTS withdrawals_driver_idx ON withdrawals(driver_id, id);
  CREATE INDEX IF NOT EXISTS withdrawals_status_idx ON withdrawals(status);
  CREATE INDEX IF NOT EXISTS payments_status_idx ON payments(status, created_at);
  CREATE INDEX IF NOT EXISTS trips_company_idx ON trips(company_id) WHERE company_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS trips_share_idx ON trips(share_token);
  CREATE INDEX IF NOT EXISTS trips_created_idx ON trips(created_at);
  CREATE INDEX IF NOT EXISTS company_members_user_idx ON company_members(user_id);
  CREATE INDEX IF NOT EXISTS delivery_requests_company_idx ON delivery_requests(company_id);
  CREATE INDEX IF NOT EXISTS users_referred_idx ON users(referred_by) WHERE referred_by IS NOT NULL;
  CREATE TABLE IF NOT EXISTS place_riders (
    place_id INTEGER NOT NULL,
    rider_id INTEGER NOT NULL,
    PRIMARY KEY (place_id, rider_id)
  );
  ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_role TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_on BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS backup_codes TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_added_by INTEGER;
  UPDATE users SET staff_role = 'super' WHERE role = 'admin' AND staff_role IS NULL;
  CREATE TABLE IF NOT EXISTS staff_invites (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS staff_invites_user_idx ON staff_invites(user_id);
  CREATE TABLE IF NOT EXISTS admin_audit (
    id SERIAL PRIMARY KEY,
    staff_id INTEGER,
    staff_name TEXT,
    staff_role TEXT,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    ip TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit(created_at);
  CREATE INDEX IF NOT EXISTS admin_audit_staff_idx ON admin_audit(staff_id, id);
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS refunded INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS search_started_at TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS notify_until TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS pay_reminded_at TIMESTAMPTZ;
  CREATE INDEX IF NOT EXISTS trips_created_idx ON trips(created_at);
  CREATE INDEX IF NOT EXISTS trips_completed_idx ON trips(completed_at);
  CREATE INDEX IF NOT EXISTS payments_trip_idx ON payments(trip_id) WHERE trip_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS trips_waiting_idx ON trips(notify_until) WHERE notify_until IS NOT NULL;
  CREATE INDEX IF NOT EXISTS trips_unpaid_idx ON trips(rider_id) WHERE status = 'completed' AND payment_status = 'pending';
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS online BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS last_lat DOUBLE PRECISION;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS last_lng DOUBLE PRECISION;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
  ALTER TABLE drivers ADD COLUMN IF NOT EXISTS debt_reminded_on TEXT;
  CREATE TABLE IF NOT EXISTS trip_messages (
    id SERIAL PRIMARY KEY,
    trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    sender TEXT NOT NULL,
    name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE trip_messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text';
  ALTER TABLE trip_messages ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
  ALTER TABLE trip_messages ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS pickup_orig_lat DOUBLE PRECISION;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS pickup_orig_lng DOUBLE PRECISION;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS cash_state TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS cash_claimed_at TIMESTAMPTZ;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS prepaid INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS prepaid_back INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX IF NOT EXISTS trips_prepaid_idx ON trips(status) WHERE prepaid > 0;
  CREATE INDEX IF NOT EXISTS trips_awaiting_idx ON trips(rider_id) WHERE status = 'awaiting_payment';
  CREATE INDEX IF NOT EXISTS trip_messages_trip_idx ON trip_messages(trip_id, id);
  CREATE INDEX IF NOT EXISTS payments_user_idx ON payments(user_id, created_at);
  ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS sid TEXT;
  ALTER TABLE native_push_tokens ADD COLUMN IF NOT EXISTS sid TEXT;
  CREATE INDEX IF NOT EXISTS trips_driver_done_idx ON trips(driver_id, completed_at) WHERE status = 'completed';
  CREATE INDEX IF NOT EXISTS trips_rider_done_idx ON trips(rider_id) WHERE status = 'completed';
  CREATE INDEX IF NOT EXISTS trips_promo_idx ON trips(promo_code) WHERE promo_code IS NOT NULL;
  CREATE TABLE IF NOT EXISTS company_accounts (
    id SERIAL PRIMARY KEY,
    label TEXT NOT NULL,
    phone TEXT NOT NULL,
    holder TEXT,
    added_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    usable_at TIMESTAMPTZ NOT NULL,
    removed_at TIMESTAMPTZ
  );
  CREATE TABLE IF NOT EXISTS company_withdrawals (
    id SERIAL PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'momo',
    account_id INTEGER,
    label TEXT NOT NULL,
    phone TEXT,
    amount INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting',
    created_by INTEGER NOT NULL,
    created_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    send_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    provider_ref TEXT,
    provider_internal TEXT,
    message TEXT,
    fee INTEGER,
    sent_at TIMESTAMPTZ,
    checked_at TIMESTAMPTZ,
    processed_at TIMESTAMPTZ,
    ended_by TEXT
  );
  CREATE INDEX IF NOT EXISTS company_withdrawals_open_idx ON company_withdrawals(status) WHERE status IN ('waiting','sending');
  CREATE TABLE IF NOT EXISTS company_state (
    id INTEGER PRIMARY KEY,
    daily_limit INTEGER NOT NULL DEFAULT 5000000,
    next_limit INTEGER,
    next_limit_at TIMESTAMPTZ,
    frozen_at TIMESTAMPTZ,
    frozen_by TEXT
  );
  INSERT INTO company_state(id) VALUES (1) ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS staff_keys (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    cred_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    counter BIGINT NOT NULL DEFAULT 0,
    transports TEXT,
    device TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    money_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ,
    removed_at TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS staff_keys_user_idx ON staff_keys(user_id);
  CREATE TABLE IF NOT EXISTS staff_alerts (
    id SERIAL PRIMARY KEY,
    text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS audit_head (
    id INTEGER PRIMARY KEY,
    first_id INTEGER,
    last_id INTEGER,
    lines INTEGER NOT NULL DEFAULT 0,
    hash TEXT NOT NULL DEFAULT ''
  );
  INSERT INTO audit_head(id) VALUES (1) ON CONFLICT DO NOTHING;
  ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS hash TEXT;
  ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip TEXT;
  ALTER TABLE transactions ADD COLUMN IF NOT EXISTS by_staff INTEGER`;
  for (const s of statements.split(';').map((x) => x.trim()).filter(Boolean)) {
    await query(s);
  }
  // Every signed-in request reads the person's row. Their profile photo (up to 120 KB) is left out of that.
  const { rows } = await query("SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'users' AND table_schema = current_schema() AND column_name <> 'photo' ORDER BY ordinal_position");
  userCols = rows.map((r) => r.c).join(', ');
}

module.exports = { connect, query, one, tx, get kind() { return kind; }, get userCols() { return userCols; } };
