# WhatsApp template for respond.io

The app sends one template: the first message to a referred tenant.

Create it in respond.io under **Workspace Settings > Channels > your WhatsApp channel > Templates > Create template**. When Meta approves it, click **Sync** on the channel's **Manage** page.

## movers_tenant_referral

- **Name:** `movers_tenant_referral`
- **Category:** Marketing
- **Language:** English
- **Header:** none

**Body**

```
Hello {{1}}, {{2}} referred you to movers.ae for your upcoming move.

We help with packing, moving and storage across Dubai. How would you like us to help?
```

**Sample values**

- {{1}} Tenant first name: `Sara`
- {{2}} Ambassador name: `Abdul Rahman`

**Footer:** `movers.ae, Dubai`

**Buttons (Quick reply):** `Call me` · `Send me a quote` · `Not interested`

Keep the button labels exactly as written. The app reads the tenant's tap through the respond.io webhook and matches on this text.
