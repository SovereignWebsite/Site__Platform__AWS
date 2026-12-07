// PoC 3, check C6: the agent's key file was published by a commit signed with a key entitled to publish it.
// C6 proves possession of a key along an unbroken chain, not authority: who may act is the licence (C3, C4).
// Paths (after cl-2.aws.iam's and cl-2.security gen 4's reviews):
//  (a) first publication: the commit ADDS site/keys/<name>.json and nothing else, and is signed by that key;
//  (b) generation swap: the commit MODIFIES site/keys/<name>.json and ADDS exactly one
//      site/keys/retired/<name>-gen<N>.json, nothing else. The previous key is taken from site/keys/<name>.json at
//      the commit's PARENT (never from the retired file the same commit adds); the retired copy must equal it; the
//      commit must be signed by it; and that previous key must itself pass C6 at the commit that last set it,
//      recursively back to (a), at most MAX_DEPTH steps, failing closed.
// Every commit in the chain: its Agent: trailer names the agent. Fetchers (the caller's, so this stays pure):
//   gh.commit(sha) -> GitHub's GET /repos/{repo}/commits/{sha}, or { _error } on 403/429/other;
//   gh.file(sha, path) -> that file at that commit, as JSON (null if missing);
//   gh.lastCommit(path, sha) -> the sha of the newest commit at or before sha that touched path (null if none;
//   { _error } if GitHub would not answer).
import { verifySshSig } from './sshsig.mjs';
export const apiUrl = (repo, sha) => `https://api.github.com/repos/SovereignWebsite/${repo}/commits/${sha}`;
export const historyUrl = (repo, path, sha) => `https://api.github.com/repos/SovereignWebsite/${repo}/commits?path=${encodeURIComponent(path)}&sha=${sha}&per_page=1`;
export const rawUrl = (repo, sha, path) => `https://raw.githubusercontent.com/SovereignWebsite/${repo}/${sha}/${path}`;
export const MAX_FILES = 300;   // GitHub lists at most this many files per commit; at or above it, fail closed
export const MAX_DEPTH = 20;

export function keyRef(keyUrl) {
  const m = String(keyUrl).match(/^https:\/\/raw\.githubusercontent\.com\/SovereignWebsite\/([\w.-]+)\/([0-9a-f]{40})\/(site\/keys\/([\w.-]+)\.json)$/);
  return m && { repo: m[1], sha: m[2], path: m[3], name: m[4] };
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Is `key` (the key file's JSON) published at commit `sha` by a valid chain? Returns { ok, message, steps }.
async function chain(agent, path, name, sha, key, gh, depth) {
  const no = m => ({ ok: false, message: m });
  if (depth > MAX_DEPTH) return no('key history longer than ' + MAX_DEPTH + ' steps');
  const commit = await gh.commit(sha);
  if (!commit || commit._error) return no((commit && commit._error) || 'could not read the key commit');
  if (commit.sha !== sha) return no('could not read the key commit');
  const files = commit.files || [];
  if (files.length >= MAX_FILES) return no('a key commit lists too many files to check');
  const v = commit.commit && commit.commit.verification;
  if (!v || !v.signature || !v.payload) return no('a key commit is not signed');
  if (!new RegExp('^Agent: ' + esc(agent) + '$', 'm').test(v.payload)) return no('a key commit does not name this agent');
  const status = (files.find(f => f.filename === path) || {}).status;
  if (status === 'added') {
    if (files.length !== 1) return no('the first key commit changes more than the key file');
    // A first publication only if the path has no earlier history: a delete and re-add breaks the chain (cl-2.security gen 4).
    const parent = commit.parents && commit.parents[0] && commit.parents[0].sha;
    if (parent) {
      const earlier = await gh.lastCommit(path, parent);
      if (earlier === undefined || (earlier && earlier._error)) return no('could not read the key history');
      if (earlier) return no('key re-added after deletion; chain broken');
    }
    const r = await verifySshSig(v.signature, v.payload, key.ssh);
    return r.ok ? { ok: true, steps: depth } : no('first key commit: ' + r.reason);
  }
  if (status === 'modified') {
    const re = new RegExp('^site/keys/retired/' + esc(name) + '-gen(\\d+)\\.json$');
    const retired = files.filter(f => f.status === 'added' && re.test(f.filename));
    if (retired.length !== 1 || files.length !== 2) return no('a key swap must change only the key file and add one retired key');
    const parent = commit.parents && commit.parents[0] && commit.parents[0].sha;
    if (!/^[0-9a-f]{40}$/.test(parent || '')) return no('a key swap commit has no parent');
    const [prev, ret] = await Promise.all([gh.file(parent, path), gh.file(sha, retired[0].filename)]);
    if (!prev || !prev.ssh || prev.agent !== agent) return no('could not read the previous key at the parent');
    if (!ret || ret.ssh !== prev.ssh) return no('the retired copy does not match the previous key');
    const r = await verifySshSig(v.signature, v.payload, prev.ssh);
    if (!r.ok) return no('key swap not signed by the previous key: ' + r.reason);
    const prevSha = await gh.lastCommit(path, parent);
    if (!/^[0-9a-f]{40}$/.test(prevSha || '')) return no('could not find where the previous key was published');
    const atPrev = await gh.file(prevSha, path);   // the commit found must really hold the previous key (merge histories)
    if (!atPrev || atPrev.ssh !== prev.ssh) return no('the previous key is not the one that commit published');
    return chain(agent, path, name, prevSha, prev, gh, depth + 1);
  }
  return no('the pinned commit did not publish or swap this key');
}

export async function c6Check(req, key, gh) {
  const ref = keyRef(req.key);
  if (!ref) return { id: 'C6', ok: false, level: 'fail', message: 'key address is not pinned' };
  const r = await chain(req.agent, ref.path, ref.name, ref.sha, key || {}, gh, 0);
  return r.ok
    ? { id: 'C6', ok: true, level: 'pass', message: r.steps ? `key chain verified: ${r.steps} swap(s) back to its first self-signed publication` : 'key published by a commit signed with that key' }
    : { id: 'C6', ok: false, level: 'fail', message: r.message };
}
