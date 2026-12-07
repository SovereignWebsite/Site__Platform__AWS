// PoC 1 page logic. The token from Google stays in this function's memory: it is checked, a
// summary is shown, and it is dropped. Nothing is stored, sent anywhere or shown.
import { verifyIdToken, sha256Hex, JWKS_URL } from './verify-id-token.mjs';
const $ = id => document.getElementById(id);
const clientId = (window.SITE_CONFIG || {}).googleClientId;
let hash = '';

async function update() {
  hash = await sha256Hex($('text').value);
  $('hash').textContent = hash;
  $('go').hidden = !$('text').value.trim();
}
function start() {
  if (!clientId || !window.google) { $('out').textContent = 'Google sign-in is not available here.'; return; }
  google.accounts.id.initialize({ client_id: clientId, nonce: hash, auto_select: false, callback: async r => {
    const jwks = await (await fetch(JWKS_URL)).json();
    const v = await verifyIdToken(r.credential, { jwks, clientId, nonce: hash });
    $('out').textContent = v.ok ? 'Signed. ' + JSON.stringify(v.claims, null, 2) : 'Not signed: ' + v.reason;
  } });
  google.accounts.id.renderButton($('button'), { type: 'standard', text: 'signin_with' });
}
$('text').addEventListener('input', update);
$('go').addEventListener('click', () => { $('text').readOnly = true; $('go').hidden = true; start(); });
const m = location.hash.match(/^#text=(.*)$/); if (m) $('text').value = decodeURIComponent(m[1]);
update();
