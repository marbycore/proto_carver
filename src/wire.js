'use strict';

/**
 * Minimal, zero-dependency Protobuf wire-format reader/writer.
 * Uses BigInt for varints so 64-bit tags/values never overflow 32-bit JS bitwise ops.
 */

const WIRE = {
  VARINT: 0,
  FIXED64: 1,
  LEN: 2,
  START_GROUP: 3,
  END_GROUP: 4,
  FIXED32: 5,
};

function readVarint(buf, offset, limit = buf.length) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;

  while (pos < limit) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7n;
    if (shift > 63n) {
      return null; // Malformed or non-protobuf varint (>10 bytes)
    }
  }
  return null; // Truncated
}

function readTag(buf, offset, limit = buf.length) {
  const v = readVarint(buf, offset, limit);
  if (!v) return null;
  const raw = v.value;
  if (raw <= 0n || raw > 0xffffffffn) return null;
  const num = Number(raw);
  const fieldNumber = num >>> 3;
  const wireType = num & 0x07;
  if (fieldNumber === 0) return null;
  return { fieldNumber, wireType, nextOffset: v.nextOffset };
}

function skipField(buf, offset, wireType, limit = buf.length) {
  switch (wireType) {
    case WIRE.VARINT: {
      const v = readVarint(buf, offset, limit);
      return v ? v.nextOffset : -1;
    }
    case WIRE.FIXED64:
      return offset + 8 <= limit ? offset + 8 : -1;
    case WIRE.LEN: {
      const len = readVarint(buf, offset, limit);
      if (!len) return -1;
      const n = Number(len.value);
      if (!Number.isSafeInteger(n) || n < 0 || len.nextOffset + n > limit) return -1;
      return len.nextOffset + n;
    }
    case WIRE.FIXED32:
      return offset + 4 <= limit ? offset + 4 : -1;
    default:
      return -1; // Deprecated groups (3,4) or invalid wire types (6,7)
  }
}

/**
 * Iterates fields in a length-delimited Protobuf message slice [start, end).
 * Returns false immediately if any tag, varint, or length prefix is malformed.
 */
function walkMessage(buf, start, end, onField) {
  let pos = start;
  while (pos < end) {
    const t = readTag(buf, pos, end);
    if (!t) return false;
    pos = t.nextOffset;

    if (t.wireType === WIRE.VARINT) {
      const v = readVarint(buf, pos, end);
      if (!v) return false;
      pos = v.nextOffset;
      if (onField(t.fieldNumber, t.wireType, v.value, pos) === false) return false;
    } else if (t.wireType === WIRE.FIXED64) {
      if (pos + 8 > end) return false;
      const slice = buf.subarray(pos, pos + 8);
      pos += 8;
      if (onField(t.fieldNumber, t.wireType, slice, pos) === false) return false;
    } else if (t.wireType === WIRE.LEN) {
      const len = readVarint(buf, pos, end);
      if (!len) return false;
      const n = Number(len.value);
      if (!Number.isSafeInteger(n) || n < 0 || len.nextOffset + n > end) return false;
      const slice = buf.subarray(len.nextOffset, len.nextOffset + n);
      pos = len.nextOffset + n;
      if (onField(t.fieldNumber, t.wireType, slice, pos) === false) return false;
    } else if (t.wireType === WIRE.FIXED32) {
      if (pos + 4 > end) return false;
      const slice = buf.subarray(pos, pos + 4);
      pos += 4;
      if (onField(t.fieldNumber, t.wireType, slice, pos) === false) return false;
    } else {
      return false;
    }
  }
  return pos === end;
}

function encodeVarint(n) {
  let v = BigInt(n);
  if (v < 0n) {
    v = BigInt.asUintN(64, v);
  }
  const out = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function encodeTag(fieldNumber, wireType) {
  return encodeVarint((BigInt(fieldNumber) << 3n) | BigInt(wireType));
}

function encodeBytesField(fieldNumber, buf) {
  if (!buf || buf.length === 0) return Buffer.alloc(0);
  return Buffer.concat([encodeTag(fieldNumber, WIRE.LEN), encodeVarint(buf.length), buf]);
}

function encodeStringField(fieldNumber, str) {
  if (!str) return Buffer.alloc(0);
  return encodeBytesField(fieldNumber, Buffer.from(str, 'utf8'));
}

function encodeVarintField(fieldNumber, value, includeZero = false) {
  if (value === undefined || value === null) return Buffer.alloc(0);
  if (!includeZero && Number(value) === 0) return Buffer.alloc(0);
  return Buffer.concat([encodeTag(fieldNumber, WIRE.VARINT), encodeVarint(value)]);
}

module.exports = {
  WIRE,
  readVarint,
  readTag,
  skipField,
  walkMessage,
  encodeVarint,
  encodeTag,
  encodeBytesField,
  encodeStringField,
  encodeVarintField,
};
