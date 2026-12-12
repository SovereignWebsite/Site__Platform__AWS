// Standalone lab adapter. Follow sign-core.mjs's JSON ordering, tagging each
// record as [domain, data]. Binary artefacts never pass through a text codec.
(function (root) {
  'use strict';
  const encoder = new TextEncoder();
  function json(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))
      return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + Array.from(value, json).join(',') + ']';
    if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
      return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + json(value[k])).join(',') + '}';
    throw new TypeError('Expected plain JSON data');
  }
  function canonical(domain, data) {
    if (typeof domain !== 'string' || !domain.trim()) throw new TypeError('Missing digest domain');
    return encoder.encode(json([domain, data]));
  }
  function raw(bytes) {
    if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
    if (bytes instanceof Uint8Array) return bytes;
    throw new TypeError('Expected raw bytes');
  }
  function toHex(bytes) {
    return Array.from(raw(bytes), x => x.toString(16).padStart(2, '0')).join('');
  }
  function fromHex(hex) {
    if (typeof hex !== 'string' || !/^(?:[a-f0-9]{2})+$/i.test(hex)) throw new TypeError('Invalid hex');
    return Uint8Array.from(hex.match(/../g), pair => parseInt(pair, 16));
  }
  async function sha256(bytes) {
    return toHex(await crypto.subtle.digest('SHA-256', raw(bytes)));
  }
  const digest = (domain, data) => sha256(canonical(domain, data));

  // Lambda's CodeSha256 is standard padded base64 of exactly 32 bytes.
  function hexToBase64(hex) {
    if (typeof hex !== 'string' || hex.length !== 64) throw new TypeError('Invalid SHA-256 digest');
    return btoa(String.fromCharCode(...fromHex(hex)));
  }
  function base64ToHex(value) {
    if (typeof value !== 'string' || value.length !== 44) throw new TypeError('Invalid CodeSha256');
    const hex = toHex(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
    if (hexToBase64(hex) !== value) throw new TypeError('Non-canonical CodeSha256');
    return hex;
  }
  root.SendBytes = Object.freeze({ canonical, sha256, digest, toHex, fromHex, hexToBase64, base64ToHex });
})(globalThis);
