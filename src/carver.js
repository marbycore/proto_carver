'use strict';

const crypto = require('crypto');
const { WIRE, readVarint, readTag, skipField } = require('./wire');
const { PROTO_PATH_RE, decodeFileDescriptorProto } = require('./descriptor');
const { printProtoFile } = require('./printer');

const FILE_DESC_WIRE_TYPES = new Map([
  [1, WIRE.LEN],    // name
  [2, WIRE.LEN],    // package
  [3, WIRE.LEN],    // dependency
  [4, WIRE.LEN],    // message_type
  [5, WIRE.LEN],    // enum_type
  [6, WIRE.LEN],    // service
  [7, WIRE.LEN],    // extension
  [8, WIRE.LEN],    // options
  [9, WIRE.LEN],    // source_code_info
  [10, WIRE.VARINT], // public_dependency
  [11, WIRE.VARINT], // weak_dependency
  [12, WIRE.LEN],   // syntax
  [14, WIRE.VARINT], // edition
]);

const SINGLETON_FIELDS = new Set([1, 2, 8, 9, 12, 14]);

/**
 * Walks consecutive top-level FileDescriptorProto fields starting at `startOffset`
 * and returns the furthest valid end offset before garbage or the next descriptor.
 */
function findDescriptorEnd(buf, startOffset) {
  let pos = startOffset;
  const seenSingleton = new Set();
  let lastGoodEnd = -1;

  while (pos < buf.length) {
    const t = readTag(buf, pos, buf.length);
    if (!t) break;

    const expectedWire = FILE_DESC_WIRE_TYPES.get(t.fieldNumber);
    if (expectedWire === undefined || t.wireType !== expectedWire) {
      break;
    }
    if (SINGLETON_FIELDS.has(t.fieldNumber)) {
      if (seenSingleton.has(t.fieldNumber)) {
        // Likely the start of an adjacent concatenated FileDescriptorProto
        break;
      }
      seenSingleton.add(t.fieldNumber);
    }

    const next = skipField(buf, t.nextOffset, t.wireType, buf.length);
    if (next < 0) break;

    pos = next;
    lastGoodEnd = pos;
  }

  return lastGoodEnd;
}

/**
 * Scans an arbitrary binary buffer for embedded google.protobuf.FileDescriptorProto blobs.
 * Returns deduplicated, structurally validated descriptors and rendered .proto text.
 */
function carveFileDescriptors(buf) {
  const results = [];
  const seenHashes = new Set();
  const needle = Buffer.from('.proto', 'ascii');

  let searchFrom = 0;
  while (searchFrom < buf.length) {
    const hit = buf.indexOf(needle, searchFrom);
    if (hit < 0) break;
    searchFrom = hit + 1;

    const nameEnd = hit + needle.length;
    const minAnchor = Math.max(0, hit - 240);

    for (let anchor = hit - 1; anchor >= minAnchor; anchor--) {
      if (buf[anchor] !== 0x0a) continue; // field 1 (name), wire type 2 (LEN)

      const lenInfo = readVarint(buf, anchor + 1, nameEnd);
      if (!lenInfo) continue;

      const strLen = Number(lenInfo.value);
      if (lenInfo.nextOffset + strLen !== nameEnd) continue;

      const candidateName = buf.subarray(lenInfo.nextOffset, nameEnd).toString('ascii');
      if (!PROTO_PATH_RE.test(candidateName)) continue;

      const endOffset = findDescriptorEnd(buf, anchor);
      if (endOffset <= nameEnd) continue;

      const slice = buf.subarray(anchor, endOffset);
      const descriptor = decodeFileDescriptorProto(slice);
      if (!descriptor) continue;

      const protoText = printProtoFile(descriptor);
      const hash = crypto.createHash('sha256').update(protoText).digest('hex');
      if (seenHashes.has(hash)) continue;
      seenHashes.add(hash);

      results.push({
        offset: anchor,
        byteLength: slice.length,
        name: descriptor.name,
        package: descriptor.package,
        syntax: descriptor.syntax || 'proto2',
        messages: descriptor.messageTypes.length,
        enums: descriptor.enumTypes.length,
        services: descriptor.services.length,
        sha256: hash,
        descriptor,
        protoText,
      });
      break;
    }
  }

  return results;
}

module.exports = {
  carveFileDescriptors,
};
