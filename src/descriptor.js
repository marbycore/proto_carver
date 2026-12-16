'use strict';

const { WIRE, walkMessage } = require('./wire');

const FIELD_TYPES = {
  1: 'double',
  2: 'float',
  3: 'int64',
  4: 'uint64',
  5: 'int32',
  6: 'fixed64',
  7: 'fixed32',
  8: 'bool',
  9: 'string',
  10: 'group',
  11: 'message',
  12: 'bytes',
  13: 'uint32',
  14: 'enum',
  15: 'sfixed32',
  16: 'sfixed64',
  17: 'sint32',
  18: 'sint64',
};

const FIELD_LABELS = {
  1: 'optional',
  2: 'required',
  3: 'repeated',
};

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PROTO_PATH_RE = /^[A-Za-z0-9_./-]+\.proto$/;
const PACKAGE_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

function isPrintableAscii(buf) {
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b < 0x20 || b > 0x7e) return false;
  }
  return true;
}

function decodeUtf8(buf) {
  return buf.toString('utf8');
}

function decodeFieldOptions(buf) {
  const opts = { packed: null, deprecated: false };
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    if (fn === 2 && wt === WIRE.VARINT) opts.packed = val !== 0n;
    else if (fn === 3 && wt === WIRE.VARINT) opts.deprecated = val !== 0n;
  });
  return ok ? opts : null;
}

function decodeMessageOptions(buf) {
  const opts = { mapEntry: false, deprecated: false };
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    if (fn === 3 && wt === WIRE.VARINT) opts.deprecated = val !== 0n;
    else if (fn === 7 && wt === WIRE.VARINT) opts.mapEntry = val !== 0n;
  });
  return ok ? opts : null;
}

function decodeFieldDescriptor(buf) {
  const f = {
    name: '',
    number: 0,
    label: 0,
    type: 0,
    typeName: '',
    extendee: '',
    defaultValue: '',
    oneofIndex: null,
    jsonName: '',
    proto3Optional: false,
    options: null,
  };

  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    switch (fn) {
      case 1:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        f.name = decodeUtf8(val);
        break;
      case 2:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        f.extendee = decodeUtf8(val);
        break;
      case 3:
        if (wt !== WIRE.VARINT) return false;
        f.number = Number(val);
        break;
      case 4:
        if (wt !== WIRE.VARINT) return false;
        f.label = Number(val);
        break;
      case 5:
        if (wt !== WIRE.VARINT) return false;
        f.type = Number(val);
        break;
      case 6:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        f.typeName = decodeUtf8(val);
        break;
      case 7:
        if (wt !== WIRE.LEN) return false;
        f.defaultValue = decodeUtf8(val);
        break;
      case 8:
        if (wt !== WIRE.LEN) return false;
        f.options = decodeFieldOptions(val);
        if (!f.options) return false;
        break;
      case 9:
        if (wt !== WIRE.VARINT) return false;
        f.oneofIndex = Number(val);
        break;
      case 10:
        if (wt !== WIRE.LEN) return false;
        f.jsonName = decodeUtf8(val);
        break;
      case 17:
        if (wt !== WIRE.VARINT) return false;
        f.proto3Optional = val !== 0n;
        break;
      default:
        break;
    }
  });

  if (!ok) return null;
  if (!IDENT_RE.test(f.name)) return null;
  if (f.number <= 0 || f.number > 536870911) return null;
  if (f.label < 1 || f.label > 3) return null;
  if (!FIELD_TYPES[f.type]) return null;
  return f;
}

function decodeEnumValueDescriptor(buf) {
  const ev = { name: '', number: 0 };
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    if (fn === 1) {
      if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
      ev.name = decodeUtf8(val);
    } else if (fn === 2) {
      if (wt !== WIRE.VARINT) return false;
      ev.number = Number(BigInt.asIntN(32, val));
    }
  });
  if (!ok || !IDENT_RE.test(ev.name)) return null;
  return ev;
}

function decodeEnumDescriptor(buf) {
  const en = { name: '', values: [] };
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    if (fn === 1) {
      if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
      en.name = decodeUtf8(val);
    } else if (fn === 2) {
      if (wt !== WIRE.LEN) return false;
      const ev = decodeEnumValueDescriptor(val);
      if (!ev) return false;
      en.values.push(ev);
    }
  });
  if (!ok || !IDENT_RE.test(en.name) || en.values.length === 0) return null;
  return en;
}

function decodeOneofDescriptor(buf) {
  let name = '';
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    if (fn === 1) {
      if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
      name = decodeUtf8(val);
    }
  });
  if (!ok || !IDENT_RE.test(name)) return null;
  return { name };
}

function decodeDescriptor(buf) {
  const msg = {
    name: '',
    fields: [],
    nestedTypes: [],
    enumTypes: [],
    oneofDecls: [],
    options: null,
  };

  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    switch (fn) {
      case 1:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        msg.name = decodeUtf8(val);
        break;
      case 2: {
        if (wt !== WIRE.LEN) return false;
        const f = decodeFieldDescriptor(val);
        if (!f) return false;
        msg.fields.push(f);
        break;
      }
      case 3: {
        if (wt !== WIRE.LEN) return false;
        const nested = decodeDescriptor(val);
        if (!nested) return false;
        msg.nestedTypes.push(nested);
        break;
      }
      case 4: {
        if (wt !== WIRE.LEN) return false;
        const en = decodeEnumDescriptor(val);
        if (!en) return false;
        msg.enumTypes.push(en);
        break;
      }
      case 7:
        if (wt !== WIRE.LEN) return false;
        msg.options = decodeMessageOptions(val);
        if (!msg.options) return false;
        break;
      case 8: {
        if (wt !== WIRE.LEN) return false;
        const oo = decodeOneofDescriptor(val);
        if (!oo) return false;
        msg.oneofDecls.push(oo);
        break;
      }
      default:
        break;
    }
  });

  if (!ok || !IDENT_RE.test(msg.name)) return null;
  return msg;
}

function decodeMethodDescriptor(buf) {
  const m = {
    name: '',
    inputType: '',
    outputType: '',
    clientStreaming: false,
    serverStreaming: false,
  };
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    switch (fn) {
      case 1:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        m.name = decodeUtf8(val);
        break;
      case 2:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        m.inputType = decodeUtf8(val);
        break;
      case 3:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        m.outputType = decodeUtf8(val);
        break;
      case 5:
        if (wt !== WIRE.VARINT) return false;
        m.clientStreaming = val !== 0n;
        break;
      case 6:
        if (wt !== WIRE.VARINT) return false;
        m.serverStreaming = val !== 0n;
        break;
      default:
        break;
    }
  });
  if (!ok || !IDENT_RE.test(m.name) || !m.inputType || !m.outputType) return null;
  return m;
}

function decodeServiceDescriptor(buf) {
  const svc = { name: '', methods: [] };
  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    if (fn === 1) {
      if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
      svc.name = decodeUtf8(val);
    } else if (fn === 2) {
      if (wt !== WIRE.LEN) return false;
      const m = decodeMethodDescriptor(val);
      if (!m) return false;
      svc.methods.push(m);
    }
  });
  if (!ok || !IDENT_RE.test(svc.name)) return null;
  return svc;
}

/**
 * Decodes a complete FileDescriptorProto slice [0, buf.length).
 * Returns null if structural validation fails.
 */
function decodeFileDescriptorProto(buf) {
  const file = {
    name: '',
    package: '',
    dependencies: [],
    publicDependencies: [],
    messageTypes: [],
    enumTypes: [],
    services: [],
    syntax: '',
  };

  const ok = walkMessage(buf, 0, buf.length, (fn, wt, val) => {
    switch (fn) {
      case 1:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        file.name = decodeUtf8(val);
        if (!PROTO_PATH_RE.test(file.name)) return false;
        break;
      case 2:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        file.package = decodeUtf8(val);
        if (file.package && !PACKAGE_RE.test(file.package)) return false;
        break;
      case 3:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        file.dependencies.push(decodeUtf8(val));
        break;
      case 4: {
        if (wt !== WIRE.LEN) return false;
        const msg = decodeDescriptor(val);
        if (!msg) return false;
        file.messageTypes.push(msg);
        break;
      }
      case 5: {
        if (wt !== WIRE.LEN) return false;
        const en = decodeEnumDescriptor(val);
        if (!en) return false;
        file.enumTypes.push(en);
        break;
      }
      case 6: {
        if (wt !== WIRE.LEN) return false;
        const svc = decodeServiceDescriptor(val);
        if (!svc) return false;
        file.services.push(svc);
        break;
      }
      case 10:
        if (wt !== WIRE.VARINT) return false;
        file.publicDependencies.push(Number(val));
        break;
      case 12:
        if (wt !== WIRE.LEN || !isPrintableAscii(val)) return false;
        file.syntax = decodeUtf8(val);
        if (file.syntax !== 'proto2' && file.syntax !== 'proto3' && file.syntax !== '') return false;
        break;
      case 7:
      case 8:
      case 9:
      case 11:
      case 14:
        // extension, options, source_code_info, weak_dependency, edition
        if (wt !== WIRE.LEN && wt !== WIRE.VARINT) return false;
        break;
      default:
        return false; // Unknown field on FileDescriptorProto -> reject candidate/boundary
    }
  });

  if (!ok || !file.name) return null;
  const hasDefinitions =
    file.messageTypes.length > 0 || file.enumTypes.length > 0 || file.services.length > 0;
  if (!hasDefinitions) return null;

  return file;
}

module.exports = {
  FIELD_TYPES,
  FIELD_LABELS,
  PROTO_PATH_RE,
  decodeFileDescriptorProto,
};
