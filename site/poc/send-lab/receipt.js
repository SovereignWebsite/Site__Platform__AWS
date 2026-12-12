// Integrity of one simulated export. The reviewer must obtain the tab's pin
// separately. This cannot attest to an AWS call, an identity or the latest export.
(function (root) {
  'use strict';
  const { canonical, digest, sha256, toHex, fromHex } = root.SendBytes;
  const schema = 'send-lab/receipt/0.1';
  const algorithm = 'ECDSA-P256-SHA256-raw-rs';
  const curve = { name: 'ECDSA', namedCurve: 'P-256' };
  const signing = { name: 'ECDSA', hash: 'SHA-256' };
  const record = obj => obj && typeof obj === 'object' && Object.getPrototypeOf(obj) === Object.prototype;
  const exact = (obj, keys) => record(obj) && Object.keys(obj).length === keys.length &&
    keys.every(key => Object.hasOwn(obj, key));
  const hex = (text, length) => typeof text === 'string' && text.length === length && /^[a-f0-9]+$/.test(text);

  function valid(data) {
    const fields = ['time', 'scope', 'message'];
    return exact(data, ['simulated', 'events', 'plans', 'requests', 'reports']) && data.simulated === true &&
      ['plans', 'requests', 'reports'].every(k => Array.isArray(data[k]) && data[k].every(record)) &&
      Array.isArray(data.events) && data.events.every(event => exact(event, fields) &&
        fields.every(k => typeof event[k] === 'string') && Number.isFinite(Date.parse(event.time)));
  }

  async function chain(events) {
    let previous = null;
    for (const [index, event] of events.entries())
      previous = await digest('send-lab/event/0.1', [index, previous, event]);
    return previous;
  }

  async function create() {
    const keys = await crypto.subtle.generateKey(curve, false, ['sign', 'verify']);
    const raw = await crypto.subtle.exportKey('raw', keys.publicKey);
    const pin = await sha256(raw); // SEC1 uncompressed public point, 65 bytes
    async function seal(input) {
      const data = structuredClone(input); // snapshot before the first await
      if (!valid(data)) throw new Error('Expected a simulated evidence journal');
      const header = { schema, algorithm, public_key: toHex(raw), head: await chain(data.events) };
      const bytes = canonical(schema, { data, header });
      const signature = toHex(await crypto.subtle.sign(signing, keys.privateKey, bytes));
      return { ...data, receipt: { ...header, signature } };
    }
    return Object.freeze({ pin, seal });
  }

  async function verify(input, trustedPin) {
    try {
      const { receipt, ...data } = structuredClone(input);
      if (!hex(trustedPin, 64) || !valid(data) ||
          !exact(receipt, ['schema', 'algorithm', 'public_key', 'head', 'signature'])) return false;
      const { signature, ...header } = receipt;
      if (header.schema !== schema || header.algorithm !== algorithm || !hex(signature, 128) ||
          !hex(header.public_key, 130) || !header.public_key.startsWith('04')) return false;
      const raw = fromHex(header.public_key);
      if (await sha256(raw) !== trustedPin) return false;
      const key = await crypto.subtle.importKey('raw', raw, curve, false, ['verify']);
      const bytes = canonical(schema, { data, header });
      return await crypto.subtle.verify(signing, key, fromHex(signature), bytes) &&
        header.head === await chain(data.events);
    } catch { return false; }
  }

  root.SendReceipt = Object.freeze({ create, verify });
})(globalThis);
