// PoC 3: check an SSH signature (git's "sshsig", ecdsa-sha2-nistp256) in the browser, so the page can see
// for itself that an agent's key file was committed with that very key (check C6 of the brief).
// Format: OpenSSH PROTOCOL.sshsig. WebCrypto only; no network here (the caller fetches the commit).
const te = new TextEncoder();
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const cat = (...parts) => { const n = parts.reduce((t, p) => t + p.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
const u32 = n => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const str = b => cat(u32(b.length), b);

function reader(buf) {
  let i = 0;
  const take = n => { if (i + n > buf.length) throw new Error('truncated'); const s = buf.subarray(i, i + n); i += n; return s; };
  return {
    bytes: take,
    u32: () => { const b = take(4); return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0; },
    string() { return take(this.u32()); },
    text() { return new TextDecoder().decode(this.string()); },
    done: () => i === buf.length,
  };
}

// The 32-byte big-endian form of an SSH mpint (strip the sign byte, left-pad).
function fixed32(mp) {
  let b = mp; while (b.length > 32 && b[0] === 0) b = b.subarray(1);
  if (b.length > 32) throw new Error('integer too long');
  return cat(new Uint8Array(32 - b.length), b);
}

// armored: "-----BEGIN SSH SIGNATURE----- ... -----END SSH SIGNATURE-----"; payload: the exact signed bytes (string);
// sshPublicKey: "ecdsa-sha2-nistp256 AAAA..." as published in the agent's key file. Returns { ok, reason? }.
export async function verifySshSig(armored, payload, sshPublicKey, namespace = 'git') {
  try {
    const m = String(armored).match(/-----BEGIN SSH SIGNATURE-----([\s\S]+?)-----END SSH SIGNATURE-----/);
    if (!m) return { ok: false, reason: 'no SSH signature' };
    const r = reader(b64(m[1].replace(/\s+/g, '')));
    if (new TextDecoder().decode(r.bytes(6)) !== 'SSHSIG') return { ok: false, reason: 'not an SSHSIG' };
    if (r.u32() !== 1) return { ok: false, reason: 'unknown SSHSIG version' };
    const pub = r.string(), ns = r.text(), reserved = r.string(), hashAlg = r.text(), sig = r.string();
    if (!r.done()) return { ok: false, reason: 'trailing bytes' };
    if (ns !== namespace) return { ok: false, reason: 'signature namespace is not ' + namespace };
    const parts = String(sshPublicKey).trim().split(/\s+/);
    if (parts[0] !== 'ecdsa-sha2-nistp256') return { ok: false, reason: 'published key is not ecdsa-sha2-nistp256' };
    if (!eq(pub, b64(parts[1]))) return { ok: false, reason: 'signed by another key' };
    const pk = reader(pub);
    if (pk.text() !== 'ecdsa-sha2-nistp256' || pk.text() !== 'nistp256') return { ok: false, reason: 'key type' };
    const point = pk.string();
    const sr = reader(sig);
    if (sr.text() !== 'ecdsa-sha2-nistp256') return { ok: false, reason: 'signature type' };
    const rs = reader(sr.string());
    const raw = cat(fixed32(rs.string()), fixed32(rs.string()));
    const H = { sha256: 'SHA-256', sha512: 'SHA-512' }[hashAlg];
    if (!H) return { ok: false, reason: 'unknown hash ' + hashAlg };
    const digest = new Uint8Array(await crypto.subtle.digest(H, te.encode(payload)));
    const signed = cat(te.encode('SSHSIG'), str(te.encode(ns)), str(reserved), str(te.encode(hashAlg)), str(digest));
    const key = await crypto.subtle.importKey('raw', point, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, signed);
    return ok ? { ok: true } : { ok: false, reason: 'signature does not verify' };
  } catch (e) { return { ok: false, reason: 'check threw: ' + (e && e.message) }; }
}
