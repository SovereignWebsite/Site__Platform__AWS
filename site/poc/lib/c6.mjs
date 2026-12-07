// PoC 3, check C6: the agent's key file was published by a commit signed with a key that may publish it.
// Two paths, after cl-2.aws.iam's review:
//  (a) first publication: the pinned commit ADDS site/keys/<name>.json and is signed by that same key;
//  (b) generation swap: the pinned commit MODIFIES site/keys/<name>.json, ADDS site/keys/retired/<name>-gen<N>.json
//      (the previous generation's key, for the same agent) and is signed by that retired key.
// Both: the commit's Agent: trailer names the agent. commit: GitHub's REST answer for GET /repos/{repo}/commits/{sha}
// (commit.verification holds the exact signed payload and the SSH signature). getAt(path): that file at the
// same commit, as JSON. Pure apart from getAt; the caller fetches.
import { verifySshSig } from './sshsig.mjs';
export const apiUrl = (repo, sha) => `https://api.github.com/repos/SovereignWebsite/${repo}/commits/${sha}`;
export const rawUrl = (repo, sha, path) => `https://raw.githubusercontent.com/SovereignWebsite/${repo}/${sha}/${path}`;
export const MAX_FILES = 300;   // GitHub lists at most this many files per commit response; at or above it, fail closed

export function keyRef(keyUrl) {
  const m = String(keyUrl).match(/^https:\/\/raw\.githubusercontent\.com\/SovereignWebsite\/([\w.-]+)\/([0-9a-f]{40})\/(site\/keys\/([\w.-]+)\.json)$/);
  return m && { repo: m[1], sha: m[2], path: m[3], name: m[4] };
}

export async function c6Check(req, key, commit, getAt) {
  const fail = message => ({ id: 'C6', ok: false, level: 'fail', message });
  const pass = message => ({ id: 'C6', ok: true, level: 'pass', message });
  const ref = keyRef(req.key);
  if (!ref) return fail('key address is not pinned');
  if (commit && commit._error) return fail(commit._error);
  if (!commit || commit.sha !== ref.sha) return fail('could not read the key commit');
  const files = commit.files || [];
  if (files.length >= MAX_FILES) return fail('the key commit lists too many files to check');
  const v = commit.commit && commit.commit.verification;
  if (!v || !v.signature || !v.payload) return fail('the key commit is not signed');
  if (!new RegExp('^Agent: ' + req.agent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'm').test(v.payload))
    return fail('the key commit does not name this agent');
  const status = (files.find(f => f.filename === ref.path) || {}).status;
  if (status === 'added') {
    const r = await verifySshSig(v.signature, v.payload, key.ssh);
    return r.ok ? pass('key published by a commit signed with that key') : fail('key commit: ' + r.reason);
  }
  if (status === 'modified') {
    const re = new RegExp('^site/keys/retired/' + ref.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-gen(\\d+)\\.json$');
    const retired = files.filter(f => f.status === 'added' && re.test(f.filename));
    if (retired.length !== 1) return fail('the key was changed without retiring exactly one previous key');
    let old; try { old = await getAt(retired[0].filename); } catch { old = null; }
    if (!old || !old.ssh) return fail('could not read the retired key');
    if (old.agent !== req.agent) return fail('the retired key is for another agent');
    const r = await verifySshSig(v.signature, v.payload, old.ssh);
    return r.ok ? pass(`key swapped by a commit signed with the previous key (gen ${retired[0].filename.match(re)[1]})`) : fail('key swap commit: ' + r.reason);
  }
  return fail('the pinned commit did not publish or swap this key');
}
