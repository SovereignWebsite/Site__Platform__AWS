// S1: check a signed bundle in the browser. cl-2.aws.sign.
import { verifyBundle } from '../lib/sign-core.mjs';
if (window.top !== window.self) { document.body.textContent = 'This page will not run inside another page. Open it directly.'; throw new Error('framed'); }
const $ = id => document.getElementById(id);
const cfg = window.SITE_CONFIG || {};
const JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

async function check() {
  $('out').textContent = ''; $('result').hidden = true; $('banner').hidden = true;
  let bundle;
  try { bundle = JSON.parse($('bundle').value); } catch { $('out').textContent = 'That is not a signed bundle (not JSON).'; return; }
  let live = null, copy = null;
  try { const r = await fetch(JWKS); if (r.ok) live = await r.json(); } catch {}
  try { const r = await fetch('../google-keys.json'); if (r.ok) copy = await r.json(); } catch {}
  const v = await verifyBundle(bundle, { clientId: cfg.signClientId, live, copy });
  if (v.key.keysChanged) {
    $('banner').textContent = "Google's keys changed: our copy needs an update (new key " + v.key.missing.map(k => k.slice(0, 8)).join(', ') + '). Checking still works with the live keys.';
    $('banner').hidden = false;
  }
  if (!live) $('out').textContent = "Could not fetch Google's live keys; using our copy.";
  $('verdict').textContent = v.ok ? 'Valid signature' : 'Not valid: ' + v.reason;
  $('verdict').className = 'verdict ' + (v.ok ? 'ok' : 'bad');
  const s = v.signer || {};
  $('email').textContent = v.ok ? (s.email ? s.email + (s.email_verified ? ' (verified by Google)' : ' (not verified by Google)') : 'no email in the token') : '';
  $('when').textContent = s.signed_at || '';
  $('sub').textContent = s.sub_sha256 || '';
  $('hash').textContent = v.hash || '';
  $('key').textContent = v.key.source === 'live' ? "Google's current keys" : v.key.source === 'copy' ? "our copy of Google's keys (no longer in Google's current set)" : 'none';
  $('text').textContent = (bundle.envelope && typeof bundle.envelope.text === 'string') ? bundle.envelope.text : '';
  $('details').hidden = !v.ok;
  $('result').hidden = false;
}
$('check').addEventListener('click', check);
$('file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) { $('bundle').value = await f.text(); check(); } });
