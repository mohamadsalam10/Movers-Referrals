# movers.ae referral network

One Node.js app with four interfaces, backed by Postgres and connected to WhatsApp through respond.io:

| Path | Who | What |
|---|---|---|
| `/team` | Moving and storage crews | Register, show a QR invite, track ambassadors and bonuses |
| `/amb` and `/j/<code>` | Watchmen and building staff | Join from an invite in 8 languages, refer tenants, see earnings, add bank details |
| `/t/<token>` | Tenants | Choose call, quote or not interested (linked from WhatsApp) |
| `/ops` | movers.ae operations | Pipeline, tenant replies, payouts, bank file export, people, settings, staff |

## Test for free on Render

`render.yaml` creates two free things on Render: a web service and a Postgres database. Use this for testing only.

- **Render deletes the free database** 30 days after it's created, after a 14-day grace period, along with all its data.
- **The web service sleeps** after 15 minutes without visits, and the next visit takes about a minute to load.
- **One per workspace:** Render allows one free database per workspace.

### Steps

1. Put this folder in a GitHub or GitLab repository.
2. In Render, choose **New > Blueprint** and pick the repository. Render shows the web service and the database, both on the Free plan.
3. Fill in the values Render asks for:
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD` (10+ characters): your ops login.
   - `RESPONDIO_API_KEY`, `RESPONDIO_CHANNEL_ID` and `APP_URL`: leave them blank. Don't type placeholder text.
4. Click **Deploy Blueprint**. When it's live, open `https://<your-app>.onrender.com/ops` and log in.
5. Open `https://<your-app>.onrender.com/team` to register a test crew member, then use their QR link to join as an ambassador.

`DATABASE_URL`, `SESSION_SECRET`, `ENCRYPTION_KEY` and `WEBHOOK_TOKEN` are filled in by Render.

If Render asks for a card, it's a check that the account is real. It takes a $1 hold and gives it back. Everything here is on the Free plan, so nothing is charged.

## Deploy on your own server

Any machine with Node.js 20+ and Postgres works:

```bash
npm ci --omit=dev
export NODE_ENV=production
export DATABASE_URL=postgres://user:password@localhost:5432/movers
export SESSION_SECRET=<long random string>
export ENCRYPTION_KEY=<another long random string, never change it later>
export WEBHOOK_TOKEN=<random string>
export ADMIN_EMAIL=ops@movers.ae ADMIN_PASSWORD=<10+ characters>
export APP_URL=https://refer.movers.ae
export PORT=3000
npm start
```

The app creates its tables on first start. Put it behind HTTPS, for example nginx or Caddy, and keep it running with systemd, pm2 or Docker. Generate random strings with `openssl rand -base64 32`.

To move test data from Render to your server, use `pg_dump` with the database's **External Database URL** from Render, then `psql` into your own Postgres. Do this before the free database expires.

## Connect respond.io

1. **API key.** In respond.io go to **Workspace Settings > Integrations > Developer API**, create a token and put it in Render as `RESPONDIO_API_KEY`. The Developer API and webhooks are only on respond.io's higher plans (webhooks need Advanced or above), so check your plan first.
2. **Channel id.** In **Workspace Settings > Channels**, open your WhatsApp channel. The number in its address bar (or channel details) is the id. Put it in Render as `RESPONDIO_CHANNEL_ID`.
3. **Templates.** Create the five templates in `RESPONDIO_TEMPLATES.md`, wait for Meta's approval, then click **Sync** in respond.io. Until a template is approved, sends with it fail and show as "WhatsApp failed" in ops, with a "Send again" button.
4. **Webhook.** In **Workspace Settings > Integrations > Webhooks**, click **Connect**, then **Add Webhook**. Choose the event **New Incoming Message** and use this URL:
   `https://<your-app>/webhooks/respondio/<WEBHOOK_TOKEN>`
   Copy `WEBHOOK_TOKEN` from Render (**Environment** tab). This is how the tenant's button taps reach the app.
5. **Avoid double replies.** When a tenant taps a button, the app answers in WhatsApp itself. If a respond.io workflow or AI agent also auto-replies to new messages, exclude contacts tagged `movers-referral` from it.

### What gets sent

| When | Who | Template |
|---|---|---|
| An ambassador refers a tenant (with consent ticked) | Tenant | `movers_tenant_referral` |
| Tenant taps a button | Tenant | Free-text follow-up (inside WhatsApp's 24-hour window) |
| Ops marks a referral Contacted, Job booked or Job finished | Ambassador | `movers_ambassador_update` |
| Ops marks a reward paid | Ambassador | `movers_reward_paid` |
| Someone joins with a crew member's invite | Team member | `movers_network_joined` |
| Ops marks a bonus paid | Team member | `movers_bonus_paid` |

Each group can be switched off in **Ops > Settings**. If respond.io is not connected, nothing is sent automatically. Ambassadors and ops then get a "Send from your WhatsApp" button with the message filled in.

**Ambassador languages.** Templates go out in English by default. To message ambassadors in their own language, add language versions of `movers_ambassador_update` and `movers_reward_paid` under the same template names in respond.io. Then list the approved languages in `AMB_TEMPLATE_LANGS`, for example `en,ar,hi,ur`. Filipino uses WhatsApp code `fil`. Nepali is only used if WhatsApp offers it for your account.

## How the money works

- **Ambassador rewards.** A referral's reward is locked in at today's amount when ops marks it **Job finished**. Changing the reward later does not change jobs already finished.
- **Client payment rule.** If **Reward becomes payable when** is set to "The client has paid in full", ops must also tick **Client paid in full** on the referral.
- **Team member bonuses.** Each finished job counts once toward the team member's bonus. Every *N*th job creates a bonus at that day's bonus amount. Changing *N* only affects future bonuses.
- **Payout runs.** Each person is paid in their own database transaction. A run can't pay anything twice, even if it is retried or interrupted.
- **Bank file.** **Export bank file** downloads a CSV with full IBANs for everyone ready to pay. People without bank details, or who fail the name check, are held back.

## Security

- **Logins.** PINs and passwords are hashed with bcrypt. Logins lock for 15 minutes after 5 wrong attempts. Resetting a PIN logs that person out everywhere.
- **Bank details.** IBANs are validated with the IBAN checksum and encrypted at rest with AES-256-GCM. Only the bank file export decrypts them.
- **Permissions.** All money and status changes happen on the server, checked by role. Ambassadors can only create referrals and edit their own bank details. Only ops staff can change status, job numbers or payouts. Only admins can change settings or add staff.
- **Tenant links** use random tokens, not record ids.
- **Opt-outs.** "Not interested" adds the number to an opt-out list. That number can't be referred again.
- **Webhook.** It only accepts requests that carry the secret token in the URL.

## Run locally

```bash
cp .env.example .env        # then edit it
createdb movers             # or any Postgres you have
npm install
set -a && source .env && set +a && npm start
```

The database tables are created automatically on start.

## Not included yet

- **Login by WhatsApp code.** Crews and ambassadors still use a 4-digit PIN.
- **Job system sync.** There's no automatic sync with your booking or CRM system. Ops still sets Job finished and job numbers by hand.
- **Team member bank details.** The bank file marks team member bonuses "Pay with salary".
- **Tenant page languages.** The tenant page is English only.
