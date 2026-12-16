#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { carveFileDescriptors } = require('../src/carver');
const { buildSyntheticBinary } = require('../test/sample_fixture');

function printHelp() {
  console.log(`proto-carver — Extract embedded FileDescriptorProto schemas from binaries

Usage:
  proto-carver <binary-path> [--out <dir>] [--json]
  proto-carver --demo [--out <dir>] [--json]

Options:
  --out <dir>   Write reconstructed .proto files to <dir>
  --json        Print machine-readable JSON summary
  --demo        Run against a self-contained synthetic fixture (no external files)
  -h, --help    Show this help
`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    printHelp();
    process.exit(0);
  }

  let outDir = null;
  let asJson = false;
  let demo = false;
  let targetPath = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') {
      outDir = args[++i];
    } else if (a === '--json') {
      asJson = true;
    } else if (a === '--demo') {
      demo = true;
    } else if (!a.startsWith('-')) {
      targetPath = a;
    }
  }

  if (!demo && !targetPath) {
    console.error('Error: provide a <binary-path> or --demo');
    process.exit(1);
  }

  const buf = demo ? buildSyntheticBinary() : fs.readFileSync(targetPath);
  const found = carveFileDescriptors(buf);

  if (outDir) {
    for (const item of found) {
      const dest = path.join(outDir, item.name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, item.protoText, 'utf8');
    }
  }

  if (asJson) {
    console.log(
      JSON.stringify(
        found.map(({ descriptor, protoText, ...meta }) => meta),
        null,
        2
      )
    );
    return;
  }

  console.log(`Scanned ${buf.length} bytes -> carved ${found.length} FileDescriptorProto schema(s):\n`);
  for (const item of found) {
    console.log(
      `- ${item.name} [offset=0x${item.offset.toString(16)}, len=${item.byteLength}, syntax=${item.syntax}, pkg=${item.package || '-'}, msgs=${item.messages}, enums=${item.enums}, svcs=${item.services}]`
    );
  }
  if (!outDir && found.length > 0) {
    console.log('\n--- Preview of first reconstructed schema ---\n');
    console.log(found[0].protoText);
  } else if (outDir) {
    console.log(`\nWrote ${found.length} .proto file(s) to ${outDir}`);
  }
}

main();
