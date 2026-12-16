# `proto_carver`

**Zero-dependency structural carver for embedded `google.protobuf.FileDescriptorProto` schemas and custom binary framing in compiled binaries.**

When reverse engineering desktop IPC servers, Electron native addons, or hardware device bridges, private APIs often speak Protobuf with no `.proto` files in sight. Guessing field numbers from wire dumps is slow and error-prone—yet compiled C++/Go/Rust binaries frequently embed the exact `FileDescriptorProto` blobs in `.rdata` / `.rodata` for reflection or dynamic message registration.

`proto_carver` scans arbitrary binary buffers, **structurally validates** candidate slices against Protobuf wire-format and `descriptor.proto` rules (eliminating false positives from plain strings), detects boundaries between adjacent descriptors, and emits clean, human-readable `.proto` schemas (`proto2` and `proto3`).

> **Legal & Clean-Room Notice:** This repository contains **100% original code and synthetic test fixtures**. No proprietary binaries, third-party schemas, keys, or decompiled assets are included.

---

## Quick Start

Requires **Node.js >= 18** (zero external npm dependencies).

```bash
git clone https://github.com/marbycore/proto_carver.git
cd proto_carver

# Run unit tests (synthetic binary with decoys, adjacent descriptors, maps, oneofs, services)
npm test

# Run the built-in self-contained demo
npm run demo

# Carve schemas from any binary and write .proto files to ./out
node bin/cli.js path/to/target.bin --out ./out
```

---

## How Structural Carving Works

A naive `strings` + regex scan for `.proto` fails in two ways:
1. **False positives:** build paths, log lines, and debug strings containing `.proto` appear everywhere in `.rdata`.
2. **Truncated or merged blobs:** without knowing where one `FileDescriptorProto` ends and the next begins, naive parsers either cut off `service` / `syntax` fields or overrun into adjacent data.

`proto_carver` avoids both using a three-stage pipeline:

```mermaid
flowchart LR
    A["Raw Binary Buffer"] --> B["1. Anchor Search<br/>0x0A + varint(len) + '*.proto'"]
    B --> C["2. Boundary Walk<br/>Top-level FileDescriptorProto tags<br/>Stop on invalid wireType or repeated singleton"]
    C --> D["3. Recursive Validation<br/>Decode Message, Field, Enum, Oneof, Service<br/>Reject non-identifier names or invalid types"]
    D --> E["Reconstructed .proto<br/>proto2/proto3, map&lt;K,V&gt;, oneof, rpc"]
```

### Supported Protobuf Constructs
* **`proto2` and `proto3`** (including `required`, `optional`, `repeated`, `proto3_optional`, `default` values, `packed`, `deprecated`).
* **Nested types & enums** inside messages.
* **`oneof` groups** reconstructed cleanly from `oneof_index` + `oneof_decl`.
* **Synthetic `map<K, V>` desugaring** (detects `MessageOptions.map_entry = true` on `*Entry` nested messages and emits native `map<K, V>` syntax).
* **`service` / `rpc` definitions** including `client_streaming` and `server_streaming`.
* **SHA-256 deduplication** when identical descriptors appear in multiple binary sections.

---

## Case Study: Why This Matters in Real Reversing

### 1. Replacing Guesswork with Exact Wire Contracts
In a recent desktop reverse-engineering project decoupling a GPU rendering SDK from an Electron host:
* **Dead end:** Hooking `WriteFile` via IAT injection captured zero video frames—the IPC producer was passing **Direct3D 11 shared GPU texture handles** rather than writing frames to disk.
* **Breakthrough:** Tracing texture-readiness checks in the native binary revealed a Named Pipe handshake (`create` / `select` / `confirm` shared texture) backed by undocumented Protobuf messages.
* **Result:** Carving the embedded `FileDescriptorProto` blobs directly from the server binary recovered the exact field numbers, nested enums, and RPC envelopes—turning weeks of trial-and-error wire guessing into a clean, zero-copy `DuplicateHandle` + DirectComposition renderer.

### 2. Decoding Custom Binary Framing (`src/frame_decoder.js`)
Proprietary device protocols often wrap Protobuf inside a custom length/checksum envelope before hitting TCP. `src/frame_decoder.js` provides a clean reference implementation for a length-prefixed, XOR-guarded frame layout verified against live hardware traffic:

```text
Offset   Size   Field
0x00     4      magic (uint32 LE, 0x50435631)
0x04     4      innerLength (uint32 LE)
0x08     4      subHeader (uint32 LE, 0x0000005A)
0x0C     1      payloadLength (uint8)
0x0D     1      lengthXorGuard (0x5A ^ payloadLength)
0x0E     N      protobufPayload
0x0E+N   1      payloadXorChecksum (XOR of all payload bytes)
0x0F+N   1      trailer (0xED)
```

---

## Project Structure

* [`src/wire.js`](src/wire.js) — Zero-dependency `BigInt`-safe Protobuf wire reader/writer (`varint`, `fixed32`, `fixed64`, `length-delimited`).
* [`src/descriptor.js`](src/descriptor.js) — Strict recursive decoder and validator for `google.protobuf.FileDescriptorProto`.
* [`src/carver.js`](src/carver.js) — Binary scanner, boundary detector, and SHA-256 deduplicator.
* [`src/printer.js`](src/printer.js) — `.proto` source emitter (`map<K,V>`, `oneof`, `nested`, `service`).
* [`src/frame_decoder.js`](src/frame_decoder.js) — Custom TCP/XOR framing encoder/decoder with integrity checks.
* [`bin/cli.js`](bin/cli.js) — CLI entry point (`--demo`, `--out`, `--json`).
* [`test/carver.test.js`](test/carver.test.js) — Self-contained `node:test` suite with synthetic binary fixtures and decoy rejection tests.

---

## Known Limitations & Design Trade-offs

* **Field-1 anchor assumption:** Standard `protoc` outputs `FileDescriptorProto` with `field 1` (`name`) first. If a custom serializer reorders top-level fields so `syntax` or `package` precedes `name`, the carver will start at `field 1` and miss preceding fields.
* **Custom options & extensions:** Unknown extension fields on `MessageOptions` / `FieldOptions` are safely skipped during wire validation rather than emitted as custom `option (...)` declarations.
* **Encrypted or compressed `.rdata`:** If a binary packs or encrypts its descriptor table at rest, `proto_carver` should be run against a post-unpacking memory dump rather than the on-disk PE/ELF.
