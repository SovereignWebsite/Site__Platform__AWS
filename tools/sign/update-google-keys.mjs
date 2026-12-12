// Update our copy of Google's public sign-in keys (site/poc/sign/google-keys.json). Public keys only.
// Run: node tools/sign/update-google-keys.mjs  then review the diff and commit it (an agent commits; no schedule).
import { readFileSync, writeFileSync } from 'node:fs';
import { mergeKeys } from '../../site/poc/sign/lib/sign-core.mjs';
const FILE = new URL('../../site/poc/sign/google-keys.json', import.meta.url);
const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
if (!res.ok) { console.error('Google answered ' + res.status); process.exit(1); }
const live = await res.json();
const copy = JSON.parse(readFileSync(FILE, 'utf8'));
const { copy: next, added } = mergeKeys(copy, live, new Date().toISOString().slice(0, 16) + 'Z');
writeFileSync(FILE, JSON.stringify(next, null, 1) + '\n');
console.log(added.length ? 'added: ' + added.join(', ') : 'no new keys; last_seen updated');
