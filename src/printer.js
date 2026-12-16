'use strict';

const { FIELD_TYPES, FIELD_LABELS } = require('./descriptor');

function formatTypeName(typeName, currentPackage) {
  if (!typeName) return '';
  let clean = typeName.startsWith('.') ? typeName.slice(1) : typeName;
  if (currentPackage && clean.startsWith(currentPackage + '.')) {
    clean = clean.slice(currentPackage.length + 1);
  }
  return clean;
}

function resolveFieldType(field, currentPackage, mapEntryByName) {
  if (field.type === 11 && field.label === 3 && field.typeName) {
    const shortName = field.typeName.split('.').pop();
    const mapEntry = mapEntryByName.get(shortName);
    if (mapEntry) {
      const k = mapEntry.fields.find((x) => x.number === 1);
      const v = mapEntry.fields.find((x) => x.number === 2);
      if (k && v) {
        const kt = resolveScalarOrRef(k, currentPackage);
        const vt = resolveScalarOrRef(v, currentPackage);
        return { isMap: true, text: `map<${kt}, ${vt}>` };
      }
    }
  }
  return { isMap: false, text: resolveScalarOrRef(field, currentPackage) };
}

function resolveScalarOrRef(field, currentPackage) {
  if (field.type === 11 || field.type === 14 || field.type === 10) {
    return formatTypeName(field.typeName, currentPackage) || 'bytes';
  }
  return FIELD_TYPES[field.type] || 'bytes';
}

function formatDefault(field) {
  if (!field.defaultValue) return null;
  if (field.type === 9) {
    const escaped = field.defaultValue.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `default = "${escaped}"`;
  }
  return `default = ${field.defaultValue}`;
}

function printEnum(en, indent) {
  const pad = '  '.repeat(indent);
  const lines = [`${pad}enum ${en.name} {`];
  for (const v of en.values) {
    lines.push(`${pad}  ${v.name} = ${v.number};`);
  }
  lines.push(`${pad}}`);
  return lines.join('\n');
}

function printField(field, indent, isProto3, currentPackage, mapEntryByName, inOneof) {
  const pad = '  '.repeat(indent);
  const resolved = resolveFieldType(field, currentPackage, mapEntryByName);

  let prefix = '';
  if (!inOneof && !resolved.isMap) {
    if (field.label === 3) {
      prefix = 'repeated ';
    } else if (field.label === 2) {
      prefix = 'required ';
    } else if (!isProto3 || field.proto3Optional) {
      prefix = 'optional ';
    }
  }

  const opts = [];
  if (!isProto3) {
    const def = formatDefault(field);
    if (def) opts.push(def);
  }
  if (field.options?.packed !== null && field.options?.packed !== undefined) {
    opts.push(`packed = ${field.options.packed}`);
  }
  if (field.options?.deprecated) {
    opts.push('deprecated = true');
  }

  const optSuffix = opts.length > 0 ? ` [${opts.join(', ')}]` : '';
  return `${pad}${prefix}${resolved.text} ${field.name} = ${field.number}${optSuffix};`;
}

function printMessage(msg, indent, isProto3, currentPackage) {
  const pad = '  '.repeat(indent);
  const lines = [`${pad}message ${msg.name} {`];

  const mapEntryByName = new Map();
  const realNested = [];
  for (const nested of msg.nestedTypes) {
    if (nested.options?.mapEntry) {
      mapEntryByName.set(nested.name, nested);
    } else {
      realNested.push(nested);
    }
  }

  for (const en of msg.enumTypes) {
    lines.push(printEnum(en, indent + 1));
  }
  for (const nested of realNested) {
    lines.push(printMessage(nested, indent + 1, isProto3, currentPackage));
  }

  const oneofGroups = new Map();
  const regularFields = [];

  for (const f of msg.fields) {
    if (f.oneofIndex !== null && !f.proto3Optional && f.oneofIndex < msg.oneofDecls.length) {
      if (!oneofGroups.has(f.oneofIndex)) oneofGroups.set(f.oneofIndex, []);
      oneofGroups.get(f.oneofIndex).push(f);
    } else {
      regularFields.push(f);
    }
  }

  for (const f of regularFields) {
    lines.push(printField(f, indent + 1, isProto3, currentPackage, mapEntryByName, false));
  }

  for (const [idx, fields] of oneofGroups.entries()) {
    const ooName = msg.oneofDecls[idx]?.name || `oneof_${idx}`;
    lines.push(`${pad}  oneof ${ooName} {`);
    for (const f of fields) {
      lines.push(printField(f, indent + 2, isProto3, currentPackage, mapEntryByName, true));
    }
    lines.push(`${pad}  }`);
  }

  lines.push(`${pad}}`);
  return lines.join('\n');
}

function printService(svc, currentPackage) {
  const lines = [`service ${svc.name} {`];
  for (const m of svc.methods) {
    const reqStream = m.clientStreaming ? 'stream ' : '';
    const resStream = m.serverStreaming ? 'stream ' : '';
    const req = formatTypeName(m.inputType, currentPackage);
    const res = formatTypeName(m.outputType, currentPackage);
    lines.push(`  rpc ${m.name} (${reqStream}${req}) returns (${resStream}${res});`);
  }
  lines.push('}');
  return lines.join('\n');
}

/**
 * Renders a decoded FileDescriptorProto back into a compilable .proto source string.
 */
function printProtoFile(file) {
  const isProto3 = file.syntax === 'proto3';
  const lines = [];

  lines.push(`// Reconstructed from embedded FileDescriptorProto: ${file.name}`);
  lines.push(`syntax = "${isProto3 ? 'proto3' : 'proto2'}";`);
  if (file.package) {
    lines.push('');
    lines.push(`package ${file.package};`);
  }

  if (file.dependencies.length > 0) {
    lines.push('');
    file.dependencies.forEach((dep, idx) => {
      const pub = file.publicDependencies.includes(idx) ? 'public ' : '';
      lines.push(`import ${pub}"${dep}";`);
    });
  }

  for (const en of file.enumTypes) {
    lines.push('');
    lines.push(printEnum(en, 0));
  }

  for (const msg of file.messageTypes) {
    lines.push('');
    lines.push(printMessage(msg, 0, isProto3, file.package));
  }

  for (const svc of file.services) {
    lines.push('');
    lines.push(printService(svc, file.package));
  }

  lines.push('');
  return lines.join('\n');
}

module.exports = {
  printProtoFile,
};
