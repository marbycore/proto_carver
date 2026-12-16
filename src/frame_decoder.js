'use strict';

/**
 * Reference parser/encoder for length-prefixed, XOR-checksummed binary frames
 * wrapping a Protobuf payload—a common pattern in proprietary IPC / device TCP protocols.
 *
 * Frame layout:
 *   [0..3]   uint32 LE  magic (0x50435631)
 *   [4..7]   uint32 LE  innerLength
 *   [8..11]  uint32 LE  subHeader (0x0000005A)
 *   [12]     uint8      payloadLength
 *   [13]     uint8      lengthXorGuard (0x5A ^ payloadLength)
 *   [14..]   bytes      protobufPayload (payloadLength bytes)
 *   [end-2]  uint8      payloadXorChecksum
 *   [end-1]  uint8      trailer (0xED)
 */

const MAGIC = 0x50435631;
const SUB_HEADER = 0x0000005a;
const GUARD_KEY = 0x5a;
const TRAILER = 0xed;

function xorBytes(buf) {
  let acc = 0;
  for (let i = 0; i < buf.length; i++) acc ^= buf[i];
  return acc & 0xff;
}

function encodeFrame(payload) {
  if (!Buffer.isBuffer(payload) || payload.length > 255) {
    throw new RangeError('Payload must be a Buffer of <= 255 bytes');
  }
  const innerLen = 4 + 2 + payload.length + 2;
  const out = Buffer.allocUnsafe(8 + innerLen);
  out.writeUInt32LE(MAGIC, 0);
  out.writeUInt32LE(innerLen, 4);
  out.writeUInt32LE(SUB_HEADER, 8);
  out[12] = payload.length;
  out[13] = GUARD_KEY ^ payload.length;
  payload.copy(out, 14);
  out[14 + payload.length] = xorBytes(payload);
  out[15 + payload.length] = TRAILER;
  return out;
}

function decodeFrame(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    return { ok: false, error: 'frame_too_short' };
  }
  const magic = buf.readUInt32LE(0);
  const innerLen = buf.readUInt32LE(4);
  if (buf.length < 8 + innerLen) {
    return { ok: false, error: 'truncated_frame' };
  }
  const subHeader = buf.readUInt32LE(8);
  if (subHeader !== SUB_HEADER) {
    return { ok: false, error: 'bad_subheader' };
  }
  const payloadLen = buf[12];
  const guard = buf[13];
  if ((GUARD_KEY ^ payloadLen) !== guard) {
    return { ok: false, error: 'bad_length_guard' };
  }
  if (8 + innerLen !== 16 + payloadLen) {
    return { ok: false, error: 'length_mismatch' };
  }
  const payload = buf.subarray(14, 14 + payloadLen);
  const checksum = buf[14 + payloadLen];
  const trailer = buf[15 + payloadLen];
  if (trailer !== TRAILER) {
    return { ok: false, error: 'bad_trailer' };
  }
  if (xorBytes(payload) !== checksum) {
    return { ok: false, error: 'checksum_mismatch' };
  }
  return {
    ok: true,
    magic,
    payload,
    bytesConsumed: 8 + innerLen,
  };
}

module.exports = {
  encodeFrame,
  decodeFrame,
};
