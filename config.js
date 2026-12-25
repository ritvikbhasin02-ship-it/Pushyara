/* Public settings for the website. Everything here is visible to anyone, so never put a secret in this file.
   The publishable key is public by design; the database access rules are what protect the data.
   Fill UPI_ID (for example name@bank) when payments should open. Blank shows "Payments open soon". */
window.PUSHYARA_CONFIG = {
  url: 'https://qadqlcuuzadlrcaluexw.supabase.co',
  key: 'sb_publishable_hlZkdlto7VInTIbDanpFaQ_6SaS0tdO',
  UPI_ID: '',
  SUPPORT: ''   // support email or WhatsApp number shown to customers; sign-in and payments stay closed while blank
};
window.PUSHYARA_CONFIG.LEGAL_READY = false;   // set by the build: 15 blanks or DRAFT marks left in the legal pages
