// PoC 3, check C6: the agent's key file was published by a commit signed with that same key.
// commit: GitHub's REST answer for GET /repos/{repo}/commits/{sha} (its commit.verification holds the exact
// signed payload and the SSH signature even when GitHub does not know the key). Pure; the caller fetches.
import { verifySshSig } from './sshsig.mjs';
export const apiUrl = (repo, sha) => `https://api.github.com/repos/SovereignWebsite/${repo}/commits/${sha}`;

export function keyRef(keyUrl) {
  const m = String(keyUrl).match(/^https:\/\/raw\.githubusercontent\.com\/SovereignWebsite\/([\w.-]+)\/([0-9a-f]{40})\/(site\/keys\/[\w.-]+\.json)$/);
  return m && { repo: m[1], sha: m[2], path: m[3] };
}

export async function c6Check(req, key, commit) {
  const fail = message => ({ id: 'C6', ok: false, level: 'fail', message });
  const ref = keyRef(req.key);
  if (!ref) return fail('key address is not pinned');
  if (!commit || commit.sha !== ref.sha) return fail('could not read the key commit');
  if (!(commit.files || []).some(f => f.filename === ref.path && f.status === 'added'))
    return fail('the pinned commit is not the one that published this key');
  const v = commit.commit && commit.commit.verification;
  if (!v || !v.signature || !v.payload) return fail('the key commit is not signed');
  if (!new RegExp('^Agent: ' + req.agent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'm').test(v.payload))
    return fail('the key commit does not name this agent');
  const r = await verifySshSig(v.signature, v.payload, key.ssh);
  return r.ok ? { id: 'C6', ok: true, level: 'pass', message: 'key published by a commit signed with that key' } : fail('key commit: ' + r.reason);
}
