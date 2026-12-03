// AwsEventStream: reads AWS's event stream encoding (application/vnd.amazon.eventstream), the binary framing of
// Bedrock's ConverseStream reply. The layout is AWS's, from the Amazon Transcribe Developer Guide, "Event stream
// encoding" (https://docs.aws.amazon.com/transcribe/latest/dg/streaming-setting-up.html#streaming-event-stream):
//   prelude      4 bytes total length (big-endian, the whole message), 4 bytes headers length
//   prelude CRC  4 bytes, CRC32 (as gzip) of the 8 prelude bytes
//   headers      name length (1 byte), name (UTF-8), value type (1 byte), value
//   payload      the rest
//   message CRC  4 bytes, CRC32 of everything before it
// Header value types: 0 true, 1 false, 2 byte, 3 short, 4 integer, 5 long, 6 byte array (2-byte length),
// 7 string (2-byte length), 8 timestamp (8 bytes, ms), 9 UUID (16 bytes).
// A message with a bad CRC or a bad length is refused: the stream is not trusted past it.
//
//   var d = AwsEventStream.decoder();
//   d.push(uint8array) -> [message]     as many whole messages as the bytes so far hold
//   d.end()                             throws if a partial message is left over
//   message = { headers: { ":event-type": "...", ... }, payload: Uint8Array, type, event, exception, json() }
// Pure, no network: the same code is tested in Node and run in the page.
(function (root) {
  "use strict";
  var TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes, from, to) {
    var c = 0xffffffff;
    for (var i = from || 0, e = to === undefined ? bytes.length : to; i < e; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function bad(m) { var e = new Error("Event stream: " + m); e.code = "EventStreamError"; return e; }
  var utf8 = new TextDecoder("utf-8", { fatal: false });
  function hex(b) { return Array.prototype.map.call(b, function (x) { return (x < 16 ? "0" : "") + x.toString(16); }).join(""); }
  function headers(b, from, to) {
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out = {}, i = from;
    while (i < to) {
      var nl = b[i++], name = utf8.decode(b.subarray(i, i + nl)); i += nl;
      var type = b[i++], v, len;
      if (i > to) throw bad("a header runs past its section");
      switch (type) {
        case 0: v = true; break;
        case 1: v = false; break;
        case 2: v = dv.getInt8(i); i += 1; break;
        case 3: v = dv.getInt16(i); i += 2; break;
        case 4: v = dv.getInt32(i); i += 4; break;
        case 5: v = Number(dv.getBigInt64(i)); i += 8; break;
        case 6: len = dv.getUint16(i); i += 2; v = b.slice(i, i + len); i += len; break;
        case 7: len = dv.getUint16(i); i += 2; v = utf8.decode(b.subarray(i, i + len)); i += len; break;
        case 8: v = new Date(Number(dv.getBigInt64(i))); i += 8; break;
        case 9: v = hex(b.subarray(i, i + 16)); i += 16; break;
        default: throw bad("unknown header value type " + type);
      }
      if (i > to) throw bad("a header runs past its section");
      out[name] = v;
    }
    return out;
  }
  // One whole message from bytes (exactly one message long).
  function decode(b) {
    if (b.length < 16) throw bad("a message is shorter than 16 bytes");
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), total = dv.getUint32(0), hl = dv.getUint32(4);
    if (total !== b.length) throw bad("the length says " + total + " bytes, the message has " + b.length);
    if (dv.getUint32(8) !== crc32(b, 0, 8)) throw bad("the prelude CRC does not match");
    if (dv.getUint32(total - 4) !== crc32(b, 0, total - 4)) throw bad("the message CRC does not match");
    if (12 + hl > total - 4) throw bad("the headers run past the message");
    var h = headers(b, 12, 12 + hl), payload = b.slice(12 + hl, total - 4);
    return { headers: h, payload: payload, type: h[":message-type"] || null, event: h[":event-type"] || null, exception: h[":exception-type"] || null,
      json: function () { return JSON.parse(utf8.decode(payload) || "{}"); }, text: function () { return utf8.decode(payload); } };
  }
  function decoder() {
    var buf = new Uint8Array(0);
    return {
      push: function (chunk) {
        if (chunk && chunk.length) { var n = new Uint8Array(buf.length + chunk.length); n.set(buf); n.set(chunk, buf.length); buf = n; }
        var out = [];
        while (buf.length >= 12) {
          var total = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0);
          if (total < 16 || total > 16 * 1024 * 1024) throw bad("a message length of " + total + " bytes");
          if (buf.length < total) break;
          out.push(decode(buf.slice(0, total))); buf = buf.slice(total);
        }
        return out;
      },
      end: function () { if (buf.length) throw bad(buf.length + " bytes left over: the stream stopped inside a message"); }
    };
  }
  root.AwsEventStream = { decoder: decoder, decode: decode, crc32: crc32 };
})(typeof window !== "undefined" ? window : globalThis);
