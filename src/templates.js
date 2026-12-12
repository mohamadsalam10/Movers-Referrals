/**
 * WhatsApp message templates used through respond.io.
 *
 * Create each template in respond.io (Settings > Channels > WhatsApp > Templates) with EXACTLY
 * the name, language, body and buttons below, wait for Meta to approve it, then sync templates.
 * respond.io's API needs the approved body text in each request so the message shows in the
 * respond.io inbox, which is why the text lives here too. If you edit a template in respond.io,
 * edit it here as well.
 *
 * Names can be overridden with environment variables if yours differ.
 */
const TEMPLATES = {
  tenant_referral: {
    name: process.env.RIO_TPL_TENANT_REFERRAL || 'movers_tenant_referral',
    category: 'Marketing',
    to: 'Tenant, right after an ambassador refers them',
    variables: ['Tenant first name', 'Ambassador name'],
    samples: ['Sara', 'Abdul Rahman'],
    languages: {
      en: {
        body: 'Hello {{1}}, {{2}} referred you to movers.ae for your upcoming move.\n\nWe help with packing, moving and storage across Dubai. How would you like us to help?',
        footer: 'movers.ae, Dubai',
        buttons: ['Call me', 'Send me a quote', 'Not interested']
      }
    }
  },
  ambassador_update: {
    name: process.env.RIO_TPL_AMBASSADOR_UPDATE || 'movers_ambassador_update',
    category: 'Utility',
    to: 'Ambassador, when their referral is contacted, booked or finished',
    variables: ['Ambassador first name', 'Tenant first name', 'New status'],
    samples: ['Abdul', 'Sara', 'Move booked'],
    languages: {
      en: { body: 'Hello {{1}}, here is an update on {{2}}, the tenant you referred: {{3}}.\n\nOpen the movers.ae app to see your earnings.' }
    }
  },
  reward_paid: {
    name: process.env.RIO_TPL_REWARD_PAID || 'movers_reward_paid',
    category: 'Utility',
    to: 'Ambassador, when ops marks their reward as paid',
    variables: ['Ambassador first name', 'Amount in AED', 'Last 4 digits of IBAN', 'Number of finished moves'],
    samples: ['Abdul', '200', '3456', '2'],
    languages: {
      en: { body: 'Hello {{1}}, we have sent AED {{2}} to your bank account ending {{3}} for {{4}} finished move(s).\n\nThank you for referring tenants to movers.ae.' }
    }
  },
  network_joined: {
    name: process.env.RIO_TPL_NETWORK_JOINED || 'movers_network_joined',
    category: 'Utility',
    to: 'Team member, when someone joins with their invite',
    variables: ['Team member first name', 'Ambassador name', 'Ambassadors in their network'],
    samples: ['Ravi', 'Abdul Rahman', '6'],
    languages: {
      en: { body: 'Hello {{1}}, {{2}} joined movers.ae with your invite. You now have {{3}} ambassadors in your network.' }
    }
  },
  bonus_paid: {
    name: process.env.RIO_TPL_BONUS_PAID || 'movers_bonus_paid',
    category: 'Utility',
    to: 'Team member, when ops marks their bonus as paid',
    variables: ['Team member first name', 'Amount in AED', 'Finished moves in their network'],
    samples: ['Ravi', '250', '5'],
    languages: {
      en: { body: 'Hello {{1}}, your referral bonus of AED {{2}} has been paid. Ambassadors in your network have finished {{3}} moves so far.\n\nThank you for growing movers.ae.' }
    }
  }
};

// App language -> WhatsApp template language code.
const WA_LANG = { en: 'en', ar: 'ar', hi: 'hi', ur: 'ur', bn: 'bn', ml: 'ml', tl: 'fil', ne: 'ne' };

module.exports = { TEMPLATES, WA_LANG };
