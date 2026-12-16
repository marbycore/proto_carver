'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { carveFileDescriptors } = require('../src/carver');
const { encodeFrame, decodeFrame } = require('../src/frame_decoder');
const { buildSyntheticBinary } = require('./sample_fixture');

test('carves adjacent proto3 and proto2 FileDescriptorProtos and rejects decoy strings', () => {
  const bin = buildSyntheticBinary();
  const carved = carveFileDescriptors(bin);

  assert.equal(carved.length, 2);

  const p3 = carved[0];
  assert.equal(p3.name, 'acme/ipc/v1/stream_control.proto');
  assert.equal(p3.package, 'acme.ipc.v1');
  assert.equal(p3.syntax, 'proto3');
  assert.match(p3.protoText, /syntax = "proto3";/);
  assert.match(p3.protoText, /map<string, int32> metadata = 3;/);
  assert.doesNotMatch(p3.protoText, /MetadataEntry/);
  assert.match(p3.protoText, /oneof target \{[\s\S]*Resolution resolution = 4;[\s\S]*int32 preset_id = 5;[\s\S]*\}/);
  assert.match(p3.protoText, /enum TelemetryMode \{/);
  assert.match(p3.protoText, /rpc ConfigureStream \(StreamRequest\) returns \(stream StreamResponse\);/);

  const p2 = carved[1];
  assert.equal(p2.name, 'acme/ipc/v1/legacy_ping.proto');
  assert.equal(p2.syntax, 'proto2');
  assert.match(p2.protoText, /required uint32 seq = 1;/);
  assert.match(p2.protoText, /optional string label = 2 \[default = "alive"\];/);
});

test('deduplicates identical FileDescriptorProtos occurring at multiple offsets', () => {
  const bin = buildSyntheticBinary();
  const doubled = Buffer.concat([bin, Buffer.alloc(32, 0x00), bin]);
  const carved = carveFileDescriptors(doubled);
  assert.equal(carved.length, 2);
});

test('frame_decoder round-trips and catches corrupted checksum/guard bytes', () => {
  const payload = Buffer.from([0x08, 0x02, 0x10, 0x01, 0x28, 0x17, 0x32, 0x02, 0x08, 0x04]);
  const frame = encodeFrame(payload);
  assert.equal(frame.length, 26);

  const ok = decodeFrame(frame);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.payload, payload);

  const badXor = Buffer.from(frame);
  badXor[badXor.length - 2] ^= 0xff;
  assert.equal(decodeFrame(badXor).error, 'checksum_mismatch');

  const badGuard = Buffer.from(frame);
  badGuard[13] ^= 0x01;
  assert.equal(decodeFrame(badGuard).error, 'bad_length_guard');
});
