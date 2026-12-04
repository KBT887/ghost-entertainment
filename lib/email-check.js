import dns from 'node:dns/promises';

// Before anyone pays: the email's domain has to exist and accept mail, and it can't be a
// throwaway inbox. This can't prove the mailbox itself exists (only a code sent to it can), but it stops
// made-up domains, typos and burner addresses.
const DISPOSABLE = new Set(`mailinator.com guerrillamail.com guerrillamail.net guerrillamailblock.com sharklasers.com grr.la
  10minutemail.com 10minutemail.net temp-mail.org temp-mail.io tempmail.com tempmail.net tempmailo.com tempinbox.com tempr.email
  yopmail.com yopmail.fr yopmail.net trashmail.com trashmail.de trashmail.net getnada.com nada.email dispostable.com maildrop.cc
  throwawaymail.com fakeinbox.com fakemail.net emailfake.com mintemail.com mohmal.com emailondeck.com discard.email mailnesia.com
  spamgourmet.com burnermail.io mailcatch.com inboxkitten.com moakt.com throwam.com 1secmail.com 1secmail.net 1secmail.org
  mail.tm minuteinbox.com tmpmail.org tmpmail.net spambox.us wegwerfmail.de mytemp.email tempail.com mailpoof.com
  dropmail.me emltmp.com spam4.me getairmail.com mailsac.com harakirimail.com example.com example.org example.net test.com`.split(/\s+/));

const cache = new Map(); // domain -> { ok, at }
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);
const gone = (err) => ['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(err?.code);

// true = can receive mail, false = can't, null = DNS didn't answer (don't block a sale over a DNS hiccup)
async function domainTakesMail(domain) {
  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.ok;
  let ok;
  try {
    const mx = await withTimeout(dns.resolveMx(domain), 4000);
    ok = mx.some((r) => r.exchange && r.exchange !== '.'); // a lone "." MX means "this domain takes no mail"
  } catch (err) {
    if (!gone(err)) { console.warn('email check: MX lookup failed', domain, err.code); return null; }
    // No MX record: mail falls back to the domain's own address, if it has one.
    try { ok = (await withTimeout(dns.resolve4(domain), 4000)).length > 0; } catch (e) { if (!gone(e)) { console.warn('email check: A lookup failed', domain, e.code); return null; } ok = false; }
  }
  cache.set(domain, { ok, at: Date.now() });
  return ok;
}

export async function emailProblem(email) {
  const domain = email.split('@')[1];
  if (DISPOSABLE.has(domain)) return 'Use your real email, not a temporary one. Your tickets get sent there.';
  if ((await domainTakesMail(domain)) === false) return `${domain} can't receive email. Check the spelling of your email.`;
  return null;
}
