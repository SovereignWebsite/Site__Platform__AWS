// PoC 4 (Licence to Execute brief, 6.5): encrypt credentials to the agent's published encryption key, in the browser,
// in the format the agent's container can open with `sgit pki decrypt` (sgit-ai 0.27.0, PKI__Crypto.hybrid_encrypt):
// payload = base64(JSON {v: 2, w: RSA-OAEP(SHA-256, MGF1 SHA-256)(AES-256 key), i: 12-byte IV, c: AES-256-GCM ciphertext}).
// sgit uses no additional data, so the request hash travels inside the plaintext and is checked after decryption.
const b64 = u8 => btoa(String.fromCharCode(...u8));
const te = new TextEncoder();

export async function importEncryptKey(pem) {
  const body = String(pem).replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), c => c.charCodeAt(0));
  return crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
}

// credentials: { AccessKeyId, SecretAccessKey, SessionToken, Expiration }. Returns the envelope (JSON-able); the caller
// shows or copies only this, then drops its own references to the credentials.
// assumedRoleArn: STS's AssumedRoleUser.Arn, so the container can check whose credentials these are (PoC 5 condition).
export async function sealForAgent({ encryptPem, toFingerprint, requestSha256, credentials, assumedRoleArn }) {
  const plain = te.encode(JSON.stringify({ schema: 'licence-to-execute/credentials/0.1', request_sha256: requestSha256,
    expiration: credentials.Expiration, assumed_role_arn: assumedRoleArn || null, credentials }));
  const aes = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await crypto.subtle.importKey('raw', aes, 'AES-GCM', false, ['encrypt']);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain));
  const w = new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, await importEncryptKey(encryptPem), aes));
  aes.fill(0); plain.fill(0);
  const payload = btoa(JSON.stringify({ v: 2, w: b64(w), i: b64(iv), c: b64(c) }));
  return { schema: 'licence-to-execute/grant/0.1', request_sha256: requestSha256, to_key_fingerprint: toFingerprint,
    alg: 'sgit-v2: RSA-OAEP-256 + A256GCM', payload, expiration: credentials.Expiration };
}
