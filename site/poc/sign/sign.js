// PoC 1 page logic. The token from Google stays in this function's memory: it is checked, a
// summary is shown, and it is dropped. Nothing is stored, sent anywhere or shown.
import { verifyIdToken, sha256Hex, JWKS_URL } from './verify-id-token.mjs';
// Refuse to run inside another page's frame (cl-2.security: an overlay could draw the one click;
// GitHub Pages cannot send frame-ancestors as a header, so the page checks for itself).
if (window.top !== window.self) { document.body.textContent = 'This page will not run inside another page. Open it directly.'; throw new Error('framed'); }
const $ = id => document.getElementById(id);
const clientId = (window.SITE_CONFIG || {}).googleClientId;
let hash = '';

async function update() {
  const h = await sha256Hex($('text').value);
  if ($('text').readOnly) return;   // after the click, only the click's hash is shown
  hash = h; $('hash').textContent = h;
  $('go').hidden = !$('text').value.trim();
}
function start(signing) {
  if (!clientId || !window.google) { $('out').textContent = 'Google sign-in is not available here.'; return; }
  $('signing').textContent = 'Signing SHA-256 ' + signing;
  // Route 1 (Dinis, 7 Dec 2026): one deliberate click on "Sign this statement", then Google signs in
  // quietly with the account already signed in here (auto_select, as the platform's own sign-in does).
  // If Google cannot do it quietly, its button is shown as a fallback.
  google.accounts.id.initialize({ client_id: clientId, nonce: signing, auto_select: true, use_fedcm_for_prompt: true,
    cancel_on_tap_outside: false, callback: async r => {
    let jwks;
    try { const res = await fetch(JWKS_URL); if (!res.ok) throw new Error(); jwks = await res.json(); }
    catch { $('out').textContent = "Not signed: could not fetch Google's keys"; return; }
    const v = await verifyIdToken(r.credential, { jwks, clientId, nonce: signing });
    $('out').textContent = v.ok ? 'Signed. ' + JSON.stringify(v.claims, null, 2) : 'Not signed: ' + v.reason;
  } });
  google.accounts.id.prompt();
  google.accounts.id.renderButton($('button'), { type: 'standard', text: 'signin_with' });
}
// cl-2.aws.iam's review: freeze the text, then wait for its hash, then sign (no race with typing).
// cl-2.aws.iam's review: freeze the text, hash it here (not from a keystroke's update), sign that hash.
$('go').addEventListener('click', async () => {
  $('text').readOnly = true; $('go').hidden = true;
  const signing = await sha256Hex($('text').value);
  $('hash').textContent = signing;
  start(signing);
});
// A link may pre-write the statement (cl-2.security: flag it clearly; a bad encoding is refused).
const m = location.hash.match(/^#text=(.*)$/);
if (m) { try { $('text').value = decodeURIComponent(m[1]); $('prefill').hidden = false; } catch { $('out').textContent = 'The link holds a badly encoded statement; nothing was filled in.'; } }
update();
