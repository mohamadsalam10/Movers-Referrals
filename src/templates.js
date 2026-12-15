/**
 * The one WhatsApp template this app sends through respond.io: the first message to a referred tenant.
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
  }
};

const WA_LANG = { en: 'en' };

module.exports = { TEMPLATES, WA_LANG };
