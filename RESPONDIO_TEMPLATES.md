# WhatsApp templates for respond.io

Create these in respond.io: **Settings > Channels > your WhatsApp channel > Templates > Create**. Use the exact name, category, language and text below, then submit. After Meta approves them, click **Sync** so respond.io and this app see the same templates.

Rules that keep approval quick: keep the wording exactly as written, add the sample values when respond.io asks for them, and do not start or end the body with a variable.

---

## movers_tenant_referral

- **Category:** Marketing
- **Language:** English (en)
- **Sent to:** Tenant, right after an ambassador refers them

**Body**

```
Hello {{1}}, {{2}} referred you to movers.ae for your upcoming move.

We help with packing, moving and storage across Dubai. How would you like us to help?
```

**Variables and sample values**

- {{1}} Tenant first name: Sara
- {{2}} Ambassador name: Abdul Rahman

**Footer:** movers.ae, Dubai

**Buttons (Quick reply):** `Call me`, `Send me a quote`, `Not interested`

Keep these button labels exactly as written. The app reads the tenant's tap through the respond.io webhook and matches on this text.

---

## movers_ambassador_update

- **Category:** Utility
- **Language:** English (en)
- **Sent to:** Ambassador, when their referral is contacted, booked or finished

**Body**

```
Hello {{1}}, here is an update on {{2}}, the tenant you referred: {{3}}.

Open the movers.ae app to see your earnings.
```

**Variables and sample values**

- {{1}} Ambassador first name: Abdul
- {{2}} Tenant first name: Sara
- {{3}} New status: Move booked

---

## movers_reward_paid

- **Category:** Utility
- **Language:** English (en)
- **Sent to:** Ambassador, when ops marks their reward as paid

**Body**

```
Hello {{1}}, we have sent AED {{2}} to your bank account ending {{3}} for {{4}} finished move(s).

Thank you for referring tenants to movers.ae.
```

**Variables and sample values**

- {{1}} Ambassador first name: Abdul
- {{2}} Amount in AED: 200
- {{3}} Last 4 digits of IBAN: 3456
- {{4}} Number of finished moves: 2

---

## movers_network_joined

- **Category:** Utility
- **Language:** English (en)
- **Sent to:** Team member, when someone joins with their invite

**Body**

```
Hello {{1}}, {{2}} joined movers.ae with your invite. You now have {{3}} ambassadors in your network.
```

**Variables and sample values**

- {{1}} Team member first name: Ravi
- {{2}} Ambassador name: Abdul Rahman
- {{3}} Ambassadors in their network: 6

---

## movers_bonus_paid

- **Category:** Utility
- **Language:** English (en)
- **Sent to:** Team member, when ops marks their bonus as paid

**Body**

```
Hello {{1}}, your referral bonus of AED {{2}} has been paid. Ambassadors in your network have finished {{3}} moves so far.

Thank you for growing movers.ae.
```

**Variables and sample values**

- {{1}} Team member first name: Ravi
- {{2}} Amount in AED: 250
- {{3}} Finished moves in their network: 5

