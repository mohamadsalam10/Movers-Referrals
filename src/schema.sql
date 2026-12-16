-- movers.ae referral network schema. Safe to run on every boot.

CREATE TABLE IF NOT EXISTS settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ops_users (
  id             serial PRIMARY KEY,
  email          text UNIQUE NOT NULL,
  name           text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL DEFAULT 'staff',      -- 'admin' | 'staff'
  active         boolean NOT NULL DEFAULT true,
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  pw_changed_at  timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS members (
  id             serial PRIMARY KEY,
  name           text NOT NULL,
  phone          text UNIQUE NOT NULL,                -- 971XXXXXXXXX
  team           text NOT NULL DEFAULT 'moving',      -- 'moving' | 'storage'
  code           text UNIQUE NOT NULL,                -- invite code, e.g. ravi4821
  pin_hash       text NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  pin_changed_at timestamptz NOT NULL DEFAULT now(),
  jobs_counted   int NOT NULL DEFAULT 0,              -- finished jobs in network, counted once each
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ambassadors (
  id             serial PRIMARY KEY,
  member_id      int NOT NULL REFERENCES members(id),
  name           text NOT NULL,
  phone          text UNIQUE NOT NULL,
  role           int NOT NULL DEFAULT 0,
  lang           text NOT NULL DEFAULT 'en',
  pin_hash       text NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  pin_changed_at timestamptz NOT NULL DEFAULT now(),
  bank_holder    text,
  bank_name      text,
  iban_enc       text,                                -- AES-256-GCM encrypted
  iban_last4     text,
  bank_updated_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ambassadors_member_idx ON ambassadors(member_id);

CREATE TABLE IF NOT EXISTS payout_runs (
  id          serial PRIMARY KEY,
  period      text NOT NULL,                          -- 'YYYY-MM', the month the payout covers
  cutoff      timestamptz NOT NULL,                   -- jobs booked before this are included
  auto        boolean NOT NULL DEFAULT false,         -- created automatically on the 1st
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payout_runs_auto_period ON payout_runs(period) WHERE auto;

-- One row per person per payout run.
-- kind 'amb'    = payment work order for an ambassador (status open -> paid)
-- kind 'member' = bonus added to a team member's salary (status open -> added)
CREATE TABLE IF NOT EXISTS payouts (
  id          serial PRIMARY KEY,
  kind        text NOT NULL,
  payee_id    int NOT NULL,
  amount      int NOT NULL,
  count       int NOT NULL,
  paid_by     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS referrals (
  id             serial PRIMARY KEY,
  token          text UNIQUE NOT NULL,                -- unguessable id used in the tenant link
  ambassador_id  int REFERENCES ambassadors(id) ON DELETE SET NULL,   -- null for direct referrals by a team member
  member_id      int REFERENCES members(id) ON DELETE SET NULL,
  tenant_name    text NOT NULL,
  tenant_phone   text NOT NULL,
  status         text NOT NULL DEFAULT 'new',         -- new | booked | declined | paid
  job_no         text NOT NULL DEFAULT '',
  client_paid    boolean NOT NULL DEFAULT false,
  reward_amount  int,                                 -- created when the job is booked
  job_counted    boolean NOT NULL DEFAULT false,
  done_at        timestamptz,
  payout_id      int REFERENCES payouts(id) ON DELETE SET NULL,
  reply          jsonb,
  wa_status      text,                                -- queued | sent | failed | manual | off
  wa_error       text,
  wa_message_id  text,
  consent_at     timestamptz,
  notes          jsonb NOT NULL DEFAULT '[]',
  history        jsonb NOT NULL DEFAULT '[]',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referrals_phone_idx ON referrals(tenant_phone);
CREATE INDEX IF NOT EXISTS referrals_amb_idx ON referrals(ambassador_id);
CREATE INDEX IF NOT EXISTS referrals_status_idx ON referrals(status);

CREATE TABLE IF NOT EXISTS member_bonuses (
  id          serial PRIMARY KEY,
  member_id   int NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  amount      int NOT NULL,                           -- locked in when earned
  earned_at   timestamptz NOT NULL DEFAULT now(),
  payout_id   int REFERENCES payouts(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS member_bonuses_member_idx ON member_bonuses(member_id);

CREATE TABLE IF NOT EXISTS optouts (
  phone       text PRIMARY KEY,
  source      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS events (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_created_idx ON events(created_at DESC);

-- ---------------------------------------------------------------------------
-- Upgrades for databases created by earlier versions. Every statement is safe to repeat.
-- ---------------------------------------------------------------------------
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS payee_name text;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS period text;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS run_id int REFERENCES payout_runs(id) ON DELETE SET NULL;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS wo_number text;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS detail jsonb NOT NULL DEFAULT '{}';
UPDATE payouts SET status = 'paid', paid_at = coalesce(paid_at, created_at), period = to_char(created_at AT TIME ZONE 'Asia/Dubai', 'YYYY-MM')
  WHERE period IS NULL;
UPDATE payouts p SET payee_name = a.name FROM ambassadors a WHERE p.kind = 'amb' AND p.payee_id = a.id AND p.payee_name IS NULL;
UPDATE payouts p SET payee_name = m.name FROM members m WHERE p.kind = 'member' AND p.payee_id = m.id AND p.payee_name IS NULL;
CREATE INDEX IF NOT EXISTS payouts_status_idx ON payouts(kind, status);

ALTER TABLE referrals ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'ambassador';   -- 'ambassador' | 'team'
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS referrer_name text;                         -- kept if the person is deleted
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS member_name text;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS booked_at timestamptz;
ALTER TABLE referrals ALTER COLUMN ambassador_id DROP NOT NULL;
ALTER TABLE referrals ALTER COLUMN member_id DROP NOT NULL;
ALTER TABLE referrals DROP CONSTRAINT IF EXISTS referrals_ambassador_id_fkey;
ALTER TABLE referrals ADD CONSTRAINT referrals_ambassador_id_fkey FOREIGN KEY (ambassador_id) REFERENCES ambassadors(id) ON DELETE SET NULL;
ALTER TABLE referrals DROP CONSTRAINT IF EXISTS referrals_member_id_fkey;
ALTER TABLE referrals ADD CONSTRAINT referrals_member_id_fkey FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE referrals DROP CONSTRAINT IF EXISTS referrals_payout_id_fkey;
ALTER TABLE referrals ADD CONSTRAINT referrals_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES payouts(id) ON DELETE SET NULL;
ALTER TABLE member_bonuses DROP CONSTRAINT IF EXISTS member_bonuses_member_id_fkey;
ALTER TABLE member_bonuses ADD CONSTRAINT member_bonuses_member_id_fkey FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE member_bonuses DROP CONSTRAINT IF EXISTS member_bonuses_payout_id_fkey;
ALTER TABLE member_bonuses ADD CONSTRAINT member_bonuses_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES payouts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS referrals_member_idx ON referrals(member_id);

-- Old statuses -> booked / declined
UPDATE referrals SET status = 'booked', booked_at = coalesce(booked_at, done_at, updated_at) WHERE status = 'done';
UPDATE referrals SET status = 'new' WHERE status = 'called' OR (status = 'booked' AND reward_amount IS NULL);
UPDATE referrals SET status = 'declined' WHERE status = 'lost';
UPDATE referrals r SET referrer_name = a.name FROM ambassadors a WHERE r.ambassador_id = a.id AND r.referrer_name IS NULL;
UPDATE referrals r SET member_name = m.name FROM members m WHERE r.member_id = m.id AND r.member_name IS NULL;
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS wa_attempts int NOT NULL DEFAULT 0;
