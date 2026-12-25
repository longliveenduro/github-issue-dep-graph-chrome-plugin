"use strict";

const zlib = require("zlib");
const { isSafeRelativePath } = require("./manifest-validator");

const LOCAL_FILE_SIG = 0x04034b50;
const CENTRAL_DIR_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const VERSION_MADE_BY_UNIX = 0x0314;
const VERSION_NEEDED = 20;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const DOS_TIME_FIXED = 0x0000;
const DOS_DATE_FIXED = 0x0021;
const UNIX_FILE_ATTRS = (0o100644 << 16) >>> 0;
const EOCD_MIN_SIZE = 22;
const EOCD_MAX_COMMENT = 65535;

function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrc32Table();

function crc32(buffer) {
  let value = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    value = CRC32_TABLE[(value ^ buffer[i]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function compareCodePoints(left, right) {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  return Buffer.from(String(data), "utf8");
}

function compressEntryData(data) {
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  if (deflated.length < data.length) {
    return { method: METHOD_DEFLATE, payload: deflated };
  }
  return { method: METHOD_STORE, payload: data };
}

function normalizeEntry(entry, seen) {
  if (!entry || !isSafeRelativePath(entry.name)) {
    throw new Error(`Invalid ZIP entry path: ${String(entry && entry.name)}`);
  }
  if (seen.has(entry.name)) {
    throw new Error(`Duplicate ZIP entry path: ${entry.name}`);
  }
  seen.add(entry.name);
  const raw = toBuffer(entry.data);
  const { method, payload } = compressEntryData(raw);
  return {
    name: entry.name,
    nameBuf: Buffer.from(entry.name, "utf8"),
    method,
    crc: crc32(raw),
    payload,
    uncompressedSize: raw.length
  };
}

function buildLocalHeader(record) {
  const header = Buffer.alloc(30 + record.nameBuf.length);
  header.writeUInt32LE(LOCAL_FILE_SIG, 0);
  header.writeUInt16LE(VERSION_NEEDED, 4);
  header.writeUInt16LE(FLAG_UTF8, 6);
  header.writeUInt16LE(record.method, 8);
  header.writeUInt16LE(DOS_TIME_FIXED, 10);
  header.writeUInt16LE(DOS_DATE_FIXED, 12);
  header.writeUInt32LE(record.crc, 14);
  header.writeUInt32LE(record.payload.length, 18);
  header.writeUInt32LE(record.uncompressedSize, 22);
  header.writeUInt16LE(record.nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  record.nameBuf.copy(header, 30);
  return header;
}

function buildCentralHeader(record, offset) {
  const header = Buffer.alloc(46 + record.nameBuf.length);
  header.writeUInt32LE(CENTRAL_DIR_SIG, 0);
  header.writeUInt16LE(VERSION_MADE_BY_UNIX, 4);
  header.writeUInt16LE(VERSION_NEEDED, 6);
  header.writeUInt16LE(FLAG_UTF8, 8);
  header.writeUInt16LE(record.method, 10);
  header.writeUInt16LE(DOS_TIME_FIXED, 12);
  header.writeUInt16LE(DOS_DATE_FIXED, 14);
  header.writeUInt32LE(record.crc, 16);
  header.writeUInt32LE(record.payload.length, 20);
  header.writeUInt32LE(record.uncompressedSize, 24);
  header.writeUInt16LE(record.nameBuf.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(UNIX_FILE_ATTRS, 38);
  header.writeUInt32LE(offset, 42);
  record.nameBuf.copy(header, 46);
  return header;
}

function buildEocd(entryCount, centralSize, centralOffset) {
  const eocd = Buffer.alloc(EOCD_MIN_SIZE);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

function createZipBuffer(entries) {
  if (!Array.isArray(entries)) throw new Error("ZIP entries must be an array");
  const seen = new Set();
  const records = entries
    .map((entry) => normalizeEntry(entry, seen))
    .sort((left, right) => compareCodePoints(left.name, right.name));
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const record of records) {
    const localHeader = buildLocalHeader(record);
    localParts.push(localHeader, record.payload);
    centralParts.push(buildCentralHeader(record, offset));
    offset += localHeader.length + record.payload.length;
  }
  const centralBuffer = Buffer.concat(centralParts);
  return Buffer.concat([...localParts, centralBuffer, buildEocd(records.length, centralBuffer.length, offset)]);
}

function findEocdOffset(zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < EOCD_MIN_SIZE) {
    throw new Error("Buffer is too small to be a valid ZIP archive");
  }
  const minOffset = Math.max(0, zipBuffer.length - EOCD_MIN_SIZE - EOCD_MAX_COMMENT);
  for (let offset = zipBuffer.length - EOCD_MIN_SIZE; offset >= minOffset; offset -= 1) {
    if (zipBuffer.readUInt32LE(offset) === EOCD_SIG) return offset;
  }
  throw new Error("ZIP end-of-central-directory record not found");
}

function parseCentralHeader(zipBuffer, offset, centralEnd) {
  if (offset + 46 > centralEnd) throw new Error("Truncated ZIP central directory header");
  if (zipBuffer.readUInt32LE(offset) !== CENTRAL_DIR_SIG) {
    throw new Error(`Invalid ZIP central directory signature at offset ${offset}`);
  }
  const nameLen = zipBuffer.readUInt16LE(offset + 28);
  const extraLen = zipBuffer.readUInt16LE(offset + 30);
  const commentLen = zipBuffer.readUInt16LE(offset + 32);
  const nextOffset = offset + 46 + nameLen + extraLen + commentLen;
  if (nextOffset > centralEnd) throw new Error("Truncated ZIP central directory entry");
  return {
    name: zipBuffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8"),
    method: zipBuffer.readUInt16LE(offset + 10),
    crc32: zipBuffer.readUInt32LE(offset + 16),
    compressedSize: zipBuffer.readUInt32LE(offset + 20),
    uncompressedSize: zipBuffer.readUInt32LE(offset + 24),
    localOffset: zipBuffer.readUInt32LE(offset + 42),
    nextOffset
  };
}

function decompressEntryData(payload, method, name) {
  if (method === METHOD_STORE) return Buffer.from(payload);
  if (method === METHOD_DEFLATE) return zlib.inflateRawSync(payload);
  throw new Error(`Unsupported compression method ${method} for "${name}"`);
}

function readLocalPayload(zipBuffer, entry, centralOffset) {
  const start = entry.localOffset;
  if (start + 30 > centralOffset || zipBuffer.readUInt32LE(start) !== LOCAL_FILE_SIG) {
    throw new Error(`Invalid local file header for "${entry.name}"`);
  }
  const nameLen = zipBuffer.readUInt16LE(start + 26);
  const extraLen = zipBuffer.readUInt16LE(start + 28);
  const dataStart = start + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > centralOffset) throw new Error(`Truncated payload for "${entry.name}"`);
  const localName = zipBuffer.subarray(start + 30, start + 30 + nameLen).toString("utf8");
  if (localName !== entry.name) {
    throw new Error(`Local header name "${localName}" does not match central directory "${entry.name}"`);
  }
  return zipBuffer.subarray(dataStart, dataEnd);
}

function validateExtractedData(entry, data) {
  if (data.length !== entry.uncompressedSize) {
    throw new Error(`Size mismatch for "${entry.name}": expected ${entry.uncompressedSize}, got ${data.length}`);
  }
  const actualCrc = crc32(data);
  if (actualCrc !== entry.crc32) {
    throw new Error(`CRC-32 mismatch for "${entry.name}"`);
  }
}

function parseCentralDirectory(zipBuffer) {
  const eocdOffset = findEocdOffset(zipBuffer);
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const centralOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  const centralEnd = centralOffset + centralSize;
  if (centralEnd > eocdOffset) throw new Error("ZIP central directory extends past EOCD");
  const entries = [];
  let offset = centralOffset;
  for (let i = 0; i < entryCount; i += 1) {
    const entry = parseCentralHeader(zipBuffer, offset, centralEnd);
    entries.push(entry);
    offset = entry.nextOffset;
  }
  if (offset !== centralEnd) throw new Error("Unexpected trailing bytes in ZIP central directory");
  return { entries, centralOffset };
}

function listZipEntries(zipBuffer) {
  const { entries } = parseCentralDirectory(zipBuffer);
  return entries
    .map((entry) => ({
      name: entry.name,
      method: entry.method,
      crc32: entry.crc32,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize
    }))
    .sort((left, right) => compareCodePoints(left.name, right.name));
}

function verifyZipBuffer(zipBuffer) {
  const { entries, centralOffset } = parseCentralDirectory(zipBuffer);
  const verified = entries.map((entry) => {
    const payload = readLocalPayload(zipBuffer, entry, centralOffset);
    const data = decompressEntryData(payload, entry.method, entry.name);
    validateExtractedData(entry, data);
    return {
      name: entry.name,
      method: entry.method,
      crc32: entry.crc32,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
      data
    };
  });
  return verified.sort((left, right) => compareCodePoints(left.name, right.name));
}

module.exports = {
  crc32,
  compareCodePoints,
  createZipBuffer,
  listZipEntries,
  verifyZipBuffer
};
