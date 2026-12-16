'use strict';

const {
  encodeBytesField,
  encodeStringField,
  encodeVarintField,
} = require('../src/wire');

function buildField(opts) {
  return Buffer.concat([
    encodeStringField(1, opts.name),
    encodeVarintField(3, opts.number, true),
    encodeVarintField(4, opts.label, true),
    encodeVarintField(5, opts.type, true),
    encodeStringField(6, opts.typeName || ''),
    encodeStringField(7, opts.defaultValue || ''),
    opts.oneofIndex !== undefined ? encodeVarintField(9, opts.oneofIndex, true) : Buffer.alloc(0),
    opts.proto3Optional ? encodeVarintField(17, 1, true) : Buffer.alloc(0),
  ]);
}

function buildEnum(name, values) {
  return Buffer.concat([
    encodeStringField(1, name),
    ...values.map(([vName, vNum]) =>
      encodeBytesField(2, Buffer.concat([encodeStringField(1, vName), encodeVarintField(2, vNum, true)]))
    ),
  ]);
}

function buildMessageOptions(mapEntry) {
  return encodeVarintField(7, mapEntry ? 1 : 0);
}

function buildMessage(opts) {
  return Buffer.concat([
    encodeStringField(1, opts.name),
    ...(opts.fields || []).map((f) => encodeBytesField(2, buildField(f))),
    ...(opts.nested || []).map((n) => encodeBytesField(3, buildMessage(n))),
    ...(opts.enums || []).map((e) => encodeBytesField(4, buildEnum(e.name, e.values))),
    opts.mapEntry ? encodeBytesField(7, buildMessageOptions(true)) : Buffer.alloc(0),
    ...(opts.oneofs || []).map((o) => encodeBytesField(8, encodeStringField(1, o))),
  ]);
}

function buildMethod(m) {
  return Buffer.concat([
    encodeStringField(1, m.name),
    encodeStringField(2, m.input),
    encodeStringField(3, m.output),
    m.clientStreaming ? encodeVarintField(5, 1) : Buffer.alloc(0),
    m.serverStreaming ? encodeVarintField(6, 1) : Buffer.alloc(0),
  ]);
}

function buildService(name, methods) {
  return Buffer.concat([
    encodeStringField(1, name),
    ...methods.map((m) => encodeBytesField(2, buildMethod(m))),
  ]);
}

function buildSyntheticBinary() {
  // 1. False positive decoy: valid-looking 0x0A + length + "decoy/fake.proto", followed by garbage
  const decoyName = Buffer.from('decoy/fake.proto', 'ascii');
  const decoy = Buffer.concat([
    Buffer.from([0x0a, decoyName.length]),
    decoyName,
    Buffer.from([0xff, 0xff, 0x00, 0x13, 0x37]),
  ]);

  // 2. Real proto3 descriptor with enum, nested message, map<string, int32>, oneof, and service
  const mapEntry = buildMessage({
    name: 'MetadataEntry',
    mapEntry: true,
    fields: [
      { name: 'key', number: 1, label: 1, type: 9 },
      { name: 'value', number: 2, label: 1, type: 5 },
    ],
  });

  const nestedMeta = buildMessage({
    name: 'Resolution',
    fields: [
      { name: 'width', number: 1, label: 1, type: 13 },
      { name: 'height', number: 2, label: 1, type: 13 },
    ],
  });

  const frameReq = Buffer.concat([
    encodeStringField(1, 'StreamRequest'),
    encodeBytesField(2, buildField({ name: 'session_id', number: 1, label: 1, type: 9 })),
    encodeBytesField(2, buildField({ name: 'mode', number: 2, label: 1, type: 14, typeName: '.acme.ipc.v1.TelemetryMode' })),
    encodeBytesField(2, buildField({ name: 'metadata', number: 3, label: 3, type: 11, typeName: '.acme.ipc.v1.StreamRequest.MetadataEntry' })),
    encodeBytesField(2, buildField({ name: 'resolution', number: 4, label: 1, type: 11, typeName: '.acme.ipc.v1.StreamRequest.Resolution', oneofIndex: 0 })),
    encodeBytesField(2, buildField({ name: 'preset_id', number: 5, label: 1, type: 5, oneofIndex: 0 })),
    encodeBytesField(3, mapEntry),
    encodeBytesField(3, nestedMeta),
    encodeBytesField(8, encodeStringField(1, 'target')),
  ]);

  const frameResp = buildMessage({
    name: 'StreamResponse',
    fields: [
      { name: 'status_code', number: 1, label: 1, type: 5 },
      { name: 'handle_id', number: 2, label: 1, type: 4 },
    ],
  });

  const proto3Desc = Buffer.concat([
    encodeStringField(1, 'acme/ipc/v1/stream_control.proto'),
    encodeStringField(2, 'acme.ipc.v1'),
    encodeBytesField(4, frameReq),
    encodeBytesField(4, frameResp),
    encodeBytesField(
      5,
      buildEnum('TelemetryMode', [
        ['MODE_UNSPECIFIED', 0],
        ['MODE_BATCH', 1],
        ['MODE_REALTIME', 2],
      ])
    ),
    encodeBytesField(
      6,
      buildService('StreamControl', [
        {
          name: 'ConfigureStream',
          input: '.acme.ipc.v1.StreamRequest',
          output: '.acme.ipc.v1.StreamResponse',
          serverStreaming: true,
        },
      ])
    ),
    encodeStringField(12, 'proto3'),
  ]);

  // 3. Adjacent proto2 descriptor concatenated immediately after proto3Desc (tests boundary detection)
  const proto2Desc = Buffer.concat([
    encodeStringField(1, 'acme/ipc/v1/legacy_ping.proto'),
    encodeStringField(2, 'acme.ipc.v1'),
    encodeBytesField(
      4,
      buildMessage({
        name: 'PingPacket',
        fields: [
          { name: 'seq', number: 1, label: 2, type: 13 },
          { name: 'label', number: 2, label: 1, type: 9, defaultValue: 'alive' },
        ],
      })
    ),
  ]);

  // Wrap inside deterministic binary padding (simulating .rdata / .rodata)
  const padA = Buffer.alloc(128, 0xcc);
  const padB = Buffer.alloc(64, 0x00);
  const padC = Buffer.alloc(96, 0x90);

  return Buffer.concat([padA, decoy, padB, proto3Desc, proto2Desc, padC]);
}

module.exports = {
  buildSyntheticBinary,
};
