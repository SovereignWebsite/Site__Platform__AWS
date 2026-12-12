// S1: sign a text with Google sign-in (nonce = SHA-256 of the canonical envelope). cl-2.aws.sign.
import { textEnvelope, envelopeHash, verifyBundle, BUNDLE } from '../lib/sign-core.mjs';
if (window.top !== window.self) { document.body.textContent = 'This page will not run inside another page. Open it directly.'; throw new Error('framed'); }
const $ = id => document.getElementById(id);
const cfg = window.SITE_CONFIG || {};
const JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const say = m => { $('out').textContent = m; };
let pending = null;

$('text').addEventListener('input', () => {
  $('hash').textContent = $('text').value.trim() ? '(computed when you press Sign: the text plus the time of signing)' : '(type a statement)';
});

$('go').addEventListener('click', async () => {
  say('');
  if (!cfg.signClientId || cfg.signClientId === cfg.googleClientId) return say('The signing client is not set up (config.js signClientId).');
  if (!window.google) return say('Google sign-in is not available here.');
  let env;
  try { env = textEnvelope($('text').value); } catch (e) { return say(e.message); }
  const h = await envelopeHash(env);
  pending = { env, h };
  $('hash').textContent = h;
  $('text').readOnly = true; $('go').hidden = true;
  google.accounts.id.initialize({ client_id: cfg.signClientId, nonce: h, auto_select: false, callback: done });
  google.accounts.id.renderButton($('button'), { type: 'standard', text: 'signin_with' });
  say('Sign in with Google below to sign. The hash above is what Google signs.');
});

async function done(r) {
  const { env, h } = pending || {};
  if (!env) return;
  let live = null, copy = null;
  try { live = await (await fetch(JWKS)).json(); } catch {}
  try { copy = await (await fetch('../google-keys.json')).json(); } catch {}
  const bundle = { schema: BUNDLE, envelope: env, id_token: r.credential };
  const v = await verifyBundle(bundle, { clientId: cfg.signClientId, live, copy });
  if (!v.ok || v.hash !== h) return say('Not signed: ' + (v.reason || 'hash changed'));
  $('button').textContent = '';
  $('bundle').value = JSON.stringify(bundle, null, 1);
  $('done').hidden = false;
  say('Signed by ' + (v.signer.email || 'a Google account') + ' at ' + v.signer.signed_at + '.');
}
$('copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('bundle').value); $('copy').textContent = 'Copied'; } catch { $('bundle').select(); } });
$('save').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([$('bundle').value], { type: 'application/json' }));
  a.download = 'statement-' + (pending ? pending.h.slice(0, 8) : 'x') + '.signed.json';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
