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
3. **Template.** Create the template in `RESPONDIO_TEMPLATES.md`, wait for Meta's approval, then click **Sync** in respond.io. Until it is approved, sends fail and show as "WhatsApp failed" in ops, with a "Send again" button.
4. **Webhook.** In **Workspace Settings > Integrations > Webhooks**, click **Connect**, then **Add Webhook**. Choose the event **New Incoming Message** and use this URL:
   `https://<your-app>/webhooks/respondio/<WEBHOOK_TOKEN>`
   Copy `WEBHOOK_TOKEN` from Render (**Environment** tab). This is how the tenant's button taps reach the app.
5. **Avoid double replies.** When a tenant taps a button, the app answers in WhatsApp itself. If a respond.io workflow or AI agent also auto-replies to new messages, exclude contacts tagged `movers-referral` from it.

### What gets sent

The app sends one WhatsApp template: `movers_tenant_referral`, to the tenant, right after an ambassador refers them (with consent ticked).

When the tenant taps a button, the app replies in free text. WhatsApp allows that within 24 hours of the tenant's last message, so no template is needed. Ambassadors and team members get no WhatsApp messages; they see updates in their apps.

You can switch the tenant message off in **Ops > Settings**. If respond.io isn't connected, nothing is sent automatically. Ambassadors and ops then get a "Send from your WhatsApp" button with the message filled in.

## How the money works

- **Two outcomes per referral.** In the ops console, open a referral and mark it **Booked** or **Declined**. Booked creates the payment straight away; Declined creates nothing. "Undo" moves it back to open until the payment is on a payout.
- **Who gets what when a referral is booked:**
  - Referred by an ambassador: the ambassador gets the ambassador reward (default AED 100), and the team member who invited them gets the team member reward (set in Settings) for the same booked move.
  - Referred directly by a team member (shown as **Mover direct**): the team member gets the direct referral reward (default AED 100).
- **Payouts on the 1st of each month (Dubai time),** for moves booked the month before. They are created automatically, or with **Create payouts now** for testing:
  - **Ambassadors** get one **payment work order** each (for example `WO-202612-0001`) with their bank details. **Export CSV**, pay them, then **Mark paid**.
  - **Team members** get one **salary bonus** line each: rewards for their ambassadors' booked moves plus their own direct referrals. **Export for payroll**, add it to their salary, then **Mark added**.
- **Fixed amounts.** A reward is fixed when the referral is booked, so changing amounts in Settings only affects later bookings.
- **IBANs while testing.** Any IBAN is accepted. Switch on **Check that IBANs are real** in Settings before go-live.

## Team members

- **Personal QR code.** Each team member's QR code and invite code are unique. Everyone who joins with it is added to their network. **Download QR code to print** saves it as an image. This is the only way to add ambassadors.
- **Refer a client** (Refer tab) sends the client the WhatsApp template, with the team member's name as the referrer. Team members and ambassadors don't see the message text.

## Deleting people

In **Ops > Network**, the bin button deletes a team member or ambassador. They can no longer log in. Their past referrals and paid payouts stay in the records under their name, and unpaid rewards for them are cancelled. When you delete a team member, you choose whether their ambassadors move to another team member or are deleted too.

## Clearing test data

- **One referral:** open it in **Ops > Referrals** and click **Delete referral**. A booked referral's payment is taken back. A referral already on a payout can't be deleted on its own.
- **Everything:** **Ops > Settings > Testing: clear records** (admins only, type DELETE to confirm) removes all referrals, work orders, salary bonuses, opt-outs and activity. Tick the box to also delete all team members and ambassadors. Ops staff accounts and settings stay.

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
