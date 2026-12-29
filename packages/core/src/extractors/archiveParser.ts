/**
 * 压缩归档目录只读解析与免依赖归档构造器：
 * - 支持直接解析 `.zip` 中央目录、`.rar`（RAR 4.x 与 RAR 5.0）文件头以及 `.tar` / `.tar.gz` 条目清单
 * - 不落盘解压即可为文件台提供压缩包内部文件树预览与全文检索词元
 * - 内置标准 CRC32 与无压缩 Store 模式 `.zip` / `.rar`(RAR5) 构造器，便于自动化测试与多格式样板生成
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { ArchiveEntrySummary } from "../schemas/index.js";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  // 使用预计算的 256 项查表替代逐位循环，降低大文件校验耗时
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decodeArchiveEntryName(raw: Buffer, isUtf8: boolean): string {
  if (isUtf8) {
    return raw.toString("utf8");
  }
  // 兼容 Windows 中文压缩包常见的 GBK 文件名，UTF-8 非法字节时回退 gbk 解码
  const utf8Text = raw.toString("utf8");
  if (!utf8Text.includes("\ufffd")) {
    return utf8Text;
  }
  try {
    return new TextDecoder("gbk").decode(raw);
  } catch {
    return utf8Text;
  }
}

/** 解析 ZIP 中央目录（0x06054b50 -> 0x02014b50），无需解压数据流 */
function parseZipEntries(buf: Buffer, maxEntries: number): { entries: ArchiveEntrySummary[]; total: number } {
  const minEocdSize = 22;
  const searchStart = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - minEocdSize; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return { entries: [], total: 0 };
  }

  const totalRecords = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries: ArchiveEntrySummary[] = [];

  let ptr = cdOffset;
  const cdEnd = Math.min(buf.length, cdOffset + cdSize);
  let count = 0;

  while (ptr + 46 <= cdEnd) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(ptr + 8);
    const uncompressedSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const nameStart = ptr + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) break;

    const isUtf8 = (flags & 0x0800) !== 0;
    const rawName = decodeArchiveEntryName(buf.subarray(nameStart, nameEnd), isUtf8).replace(/\\/g, "/");
    count += 1;
    if (entries.length < maxEntries && rawName) {
      entries.push({
        path: rawName,
        size: uncompressedSize,
        isDirectory: rawName.endsWith("/")
      });
    }
    ptr = nameEnd + extraLen + commentLen;
  }

  return { entries, total: Math.max(totalRecords, count) };
}

/** 读取 RAR 5.0 变长无符号整数（vint） */
function readRar5Vint(buf: Buffer, offset: number): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  let pos = offset;
  for (let i = 0; i < 10; i += 1) {
    if (pos >= buf.length) return null;
    const byte = buf[pos];
    pos += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
    shift += 7;
  }
  return null;
}

/** 解析 RAR 5.0（签名 `52 61 72 21 1A 07 01 00`）文件头清单 */
function parseRar5Entries(buf: Buffer, maxEntries: number): { entries: ArchiveEntrySummary[]; total: number } {
  const entries: ArchiveEntrySummary[] = [];
  let total = 0;
  let ptr = 8;

  while (ptr + 7 <= buf.length) {
    // Header CRC32 (4 bytes) + Header Size (vint)
    const hdrSizeVint = readRar5Vint(buf, ptr + 4);
    if (!hdrSizeVint || hdrSizeVint.value <= 0) break;
    const hdrStart = hdrSizeVint.next;
    const hdrEnd = hdrStart + hdrSizeVint.value;
    if (hdrEnd > buf.length) break;

    let cursor = hdrStart;
    const hdrType = readRar5Vint(buf, cursor);
    if (!hdrType) break;
    cursor = hdrType.next;

    const hdrFlags = readRar5Vint(buf, cursor);
    if (!hdrFlags) break;
    cursor = hdrFlags.next;

    let extraAreaSize = 0;
    let dataAreaSize = 0;
    if ((hdrFlags.value & 0x0001) !== 0) {
      const extra = readRar5Vint(buf, cursor);
      if (!extra) break;
      extraAreaSize = extra.value;
      cursor = extra.next;
    }
    if ((hdrFlags.value & 0x0002) !== 0) {
      const data = readRar5Vint(buf, cursor);
      if (!data) break;
      dataAreaSize = data.value;
      cursor = data.next;
    }

    // Header Type 2 = File header, Type 5 = End of archive
    if (hdrType.value === 5) break;
    if (hdrType.value === 2) {
      const fileFlags = readRar5Vint(buf, cursor);
      if (fileFlags) {
        cursor = fileFlags.next;
        const unpackedSize = readRar5Vint(buf, cursor);
        if (unpackedSize) {
          cursor = unpackedSize.next;
          const attrs = readRar5Vint(buf, cursor);
          if (attrs) {
            cursor = attrs.next;
            if ((fileFlags.value & 0x0002) !== 0) cursor += 4; // mtime uint32
            if ((fileFlags.value & 0x0004) !== 0) cursor += 4; // data CRC32
            const compInfo = readRar5Vint(buf, cursor);
            if (compInfo) {
              cursor = compInfo.next;
              const hostOs = readRar5Vint(buf, cursor);
              if (hostOs) {
                cursor = hostOs.next;
                const nameLen = readRar5Vint(buf, cursor);
                if (nameLen && cursor && nameLen.next + nameLen.value <= hdrEnd - extraAreaSize + extraAreaSize) {
                  const nStart = nameLen.next;
                  const nEnd = Math.min(hdrEnd, nStart + nameLen.value);
                  const entryPath = buf.subarray(nStart, nEnd).toString("utf8").replace(/\\/g, "/");
                  const isDir = (fileFlags.value & 0x0001) !== 0 || entryPath.endsWith("/");
                  total += 1;
                  if (entries.length < maxEntries && entryPath) {
                    entries.push({
                      path: entryPath,
                      size: unpackedSize.value,
                      isDirectory: isDir
                    });
                  }
                }
              }
            }
          }
        }
      }
    }

    ptr = hdrEnd + dataAreaSize;
  }

  return { entries, total };
}

/** 解析 RAR 4.x（签名 `52 61 72 21 1A 07 00`）文件头清单 */
function parseRar4Entries(buf: Buffer, maxEntries: number): { entries: ArchiveEntrySummary[]; total: number } {
  const entries: ArchiveEntrySummary[] = [];
  let total = 0;
  let ptr = 7;

  while (ptr + 7 <= buf.length) {
    const headType = buf[ptr + 2];
    const headFlags = buf.readUInt16LE(ptr + 3);
    const headSize = buf.readUInt16LE(ptr + 5);
    if (headSize < 7 || ptr + headSize > buf.length) break;

    let addSize = 0;
    if (headType === 0x74 && ptr + 32 <= buf.length) {
      // FILE_HEAD (0x74)
      const packSizeLow = buf.readUInt32LE(ptr + 7);
      const unpSizeLow = buf.readUInt32LE(ptr + 11);
      const nameSize = buf.readUInt16LE(ptr + 26);
      let headerCursor = ptr + 32;
      let packHigh = 0;
      let unpHigh = 0;
      if ((headFlags & 0x0100) !== 0 && headerCursor + 8 <= ptr + headSize) {
        packHigh = buf.readUInt32LE(headerCursor);
        unpHigh = buf.readUInt32LE(headerCursor + 4);
        headerCursor += 8;
      }
      addSize = packHigh * 0x100000000 + packSizeLow;
      const unpSize = unpHigh * 0x100000000 + unpSizeLow;
      const nameEnd = Math.min(ptr + headSize, headerCursor + nameSize);
      const rawNameBuf = buf.subarray(headerCursor, nameEnd);
      const zeroIdx = rawNameBuf.indexOf(0);
      const cleanNameBuf = zeroIdx >= 0 ? rawNameBuf.subarray(0, zeroIdx) : rawNameBuf;
      const entryPath = decodeArchiveEntryName(cleanNameBuf, (headFlags & 0x0200) !== 0).replace(/\\/g, "/");
      const isDir = (headFlags & 0x00e0) === 0x00e0 || entryPath.endsWith("/");
      total += 1;
      if (entries.length < maxEntries && entryPath) {
        entries.push({ path: entryPath, size: unpSize, isDirectory: isDir });
      }
    } else if ((headFlags & 0x8000) !== 0 && ptr + 11 <= buf.length) {
      addSize = buf.readUInt32LE(ptr + 7);
    } else if (headType === 0x7b) {
      break;
    }

    ptr += headSize + addSize;
  }

  return { entries, total };
}

/** 解析 TAR 512 字节块头条目 */
function parseTarBufferEntries(buf: Buffer, maxEntries: number): { entries: ArchiveEntrySummary[]; total: number } {
  const entries: ArchiveEntrySummary[] = [];
  let total = 0;
  let ptr = 0;

  while (ptr + 512 <= buf.length) {
    const header = buf.subarray(ptr, ptr + 512);
    if (header.every((b) => b === 0)) break;

    const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "").trim();
    const sizeOctal = header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeOctal || "0", 8) || 0;
    const typeFlag = String.fromCharCode(header[156]);
    if (rawName) {
      total += 1;
      if (entries.length < maxEntries) {
        entries.push({
          path: rawName.replace(/\\/g, "/"),
          size,
          isDirectory: typeFlag === "5" || rawName.endsWith("/")
        });
      }
    }
    const blocks = Math.ceil(size / 512);
    ptr += 512 + blocks * 512;
  }

  return { entries, total };
}

/** 读取压缩归档内部文件列表（最大读取 64MB 以内安全解析，超大文件快速返回空列表） */
export function listArchiveEntries(
  filePath: string,
  maxEntries = 150
): { entries: ArchiveEntrySummary[]; total: number } {
  if (!fs.existsSync(filePath)) return { entries: [], total: 0 };
  const stat = fs.statSync(filePath);
  if (stat.size === 0 || stat.size > 64 * 1024 * 1024) {
    return { entries: [], total: 0 };
  }

  const ext = path.extname(filePath).toLowerCase();
  const buf = fs.readFileSync(filePath);

  if (ext === ".zip" || (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50)) {
    return parseZipEntries(buf, maxEntries);
  }

  // RAR5: 52 61 72 21 1A 07 01 00
  if (
    buf.length >= 8 &&
    buf[0] === 0x52 &&
    buf[1] === 0x61 &&
    buf[2] === 0x72 &&
    buf[3] === 0x21 &&
    buf[4] === 0x1a &&
    buf[5] === 0x07 &&
    buf[6] === 0x01 &&
    buf[7] === 0x00
  ) {
    return parseRar5Entries(buf, maxEntries);
  }

  // RAR4: 52 61 72 21 1A 07 00
  if (
    buf.length >= 7 &&
    buf[0] === 0x52 &&
    buf[1] === 0x61 &&
    buf[2] === 0x72 &&
    buf[3] === 0x21 &&
    buf[4] === 0x1a &&
    buf[5] === 0x07 &&
    buf[6] === 0x00
  ) {
    return parseRar4Entries(buf, maxEntries);
  }

  if (ext === ".tar") {
    return parseTarBufferEntries(buf, maxEntries);
  }

  if (ext === ".tgz" || (ext === ".gz" && filePath.toLowerCase().endsWith(".tar.gz"))) {
    try {
      const gunzipped = zlib.gunzipSync(buf, { maxOutputLength: 64 * 1024 * 1024 });
      return parseTarBufferEntries(gunzipped, maxEntries);
    } catch {
      return { entries: [], total: 0 };
    }
  }

  // 单文件 GZIP（RFC 1952 头 `1F 8B 08`）：读取原始文件名（FLG.FNAME）与末尾 4 字节未压缩大小 ISIZE
  if (ext === ".gz" && buf.length >= 18 && buf[0] === 0x1f && buf[1] === 0x8b) {
    const flg = buf[3];
    let pos = 10;
    if ((flg & 0x04) !== 0 && pos + 2 <= buf.length) {
      const xlen = buf.readUInt16LE(pos);
      pos += 2 + xlen;
    }
    let innerName = "";
    if ((flg & 0x08) !== 0 && pos < buf.length) {
      const zeroIdx = buf.indexOf(0, pos);
      if (zeroIdx > pos) {
        innerName = decodeArchiveEntryName(buf.subarray(pos, zeroIdx), false);
      }
    }
    if (!innerName) {
      innerName = path.basename(filePath, ".gz") || "content";
    }
    const isize = buf.readUInt32LE(buf.length - 4);
    return {
      entries: [{ path: innerName.replace(/\\/g, "/"), size: isize, isDirectory: false }],
      total: 1
    };
  }

  return { entries: [], total: 0 };
}

/** 从 ZIP 二进制按需读取条目（可传 nameFilter 仅解压匹配条目，默认读取全部条目） */
export function readZipEntriesMap(
  buf: Buffer,
  nameFilter?: (name: string) => boolean
): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  const minEocd = 22;
  if (buf.length < minEocd || buf.readUInt32LE(0) !== 0x04034b50) return map;

  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.length - 65557);
  for (let i = buf.length - minEocd; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return map;

  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const cdEnd = Math.min(buf.length, cdOffset + cdSize);

  let ptr = cdOffset;
  while (ptr + 46 <= cdEnd) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(ptr + 8);
    const compMethod = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    const rawNameBuf = buf.subarray(ptr + 46, ptr + 46 + nameLen);
    const name = decodeArchiveEntryName(rawNameBuf, (flags & 0x0800) !== 0);
    ptr += 46 + nameLen + extraLen + commentLen;

    // 命中过滤规则前直接跳过数据区定位与解压，避免为 word/media/* 等大条目分配内存
    if (nameFilter && !nameFilter(name)) continue;
    if (localHeaderOffset + 30 > buf.length) continue;
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;

    const slice = buf.subarray(dataStart, dataEnd);
    try {
      if (compMethod === 0) {
        map.set(name, slice);
      } else if (compMethod === 8) {
        map.set(name, zlib.inflateRawSync(slice));
      }
    } catch {
      // 跳过损坏的单条目
    }
  }
  return map;
}

/** 构造 ZIP 归档的单个条目：普通条目提供 `data`；未改动条目可直传原始压缩流与目录元数据 */
export interface ZipBuildEntry {
  name: string;
  /** 未压缩数据（Store 模式写入） */
  data?: Buffer;
  /** 已压缩原始字节流（直通复用，跳过解压与 CRC32 重算） */
  compressedData?: Buffer;
  compMethod?: number;
  crc32?: number;
  compSize?: number;
  uncompSize?: number;
}

/** 构造标准 UTF-8 ZIP 归档字节流（用于 `.zip` 与 `.docx` 生成） */
export function buildZipBuffer(entries: ZipBuildEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBuf = Buffer.from(cleanName, "utf8");
    // 直通模式：复用未改动条目的原始压缩流、压缩方式与 CRC/大小，避免重复解压与哈希
    const passthrough =
      entry.compressedData !== undefined &&
      entry.crc32 !== undefined &&
      entry.compSize !== undefined &&
      entry.uncompSize !== undefined;
    const payload = passthrough ? (entry.compressedData as Buffer) : entry.data;
    if (!payload) {
      throw new Error(`ZIP entry "${cleanName}" is missing data`);
    }
    const compMethod = passthrough ? entry.compMethod ?? 0 : 0;
    const crc = passthrough ? (entry.crc32 as number) : computeCrc32(payload);
    const compSize = payload.length;
    const uncompSize = passthrough ? (entry.uncompSize as number) : payload.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(compMethod, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compSize, 18);
    localHeader.writeUInt32LE(uncompSize, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(compMethod, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compSize, 20);
    centralHeader.writeUInt32LE(uncompSize, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, payload);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

function encodeRar5Vint(value: number): Buffer {
  const bytes: number[] = [];
  let rem = Math.max(0, Math.floor(value));
  do {
    let byte = rem & 0x7f;
    rem = Math.floor(rem / 128);
    if (rem > 0) byte |= 0x80;
    bytes.push(byte);
  } while (rem > 0);
  return Buffer.from(bytes);
}

function wrapRar5Block(headerBody: Buffer, dataArea?: Buffer): Buffer {
  const sizeVint = encodeRar5Vint(headerBody.length);
  const crcTarget = Buffer.concat([sizeVint, headerBody]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32LE(computeCrc32(crcTarget), 0);
  return dataArea ? Buffer.concat([crcBuf, crcTarget, dataArea]) : Buffer.concat([crcBuf, crcTarget]);
}

/**
 * 构造符合 RARLAB RAR 5.0 公开规范的无压缩（Store method=0）归档字节流，
 * 支持 UTF-8 文件名与标准 CRC32 校验，便于生成真实 `.rar` 样板与自动化测试。
 */
export function buildRar5StoreBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const signature = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
  // Main Archive Header: Type=1, Flags=0, ArchiveFlags=0
  const mainHeader = wrapRar5Block(
    Buffer.concat([encodeRar5Vint(1), encodeRar5Vint(0), encodeRar5Vint(0)])
  );

  const fileBlocks: Buffer[] = [];
  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBuf = Buffer.from(cleanName, "utf8");
    const dataCrc = Buffer.alloc(4);
    dataCrc.writeUInt32LE(computeCrc32(entry.data), 0);

    // Header Type=2 (File), HeaderFlags=0x0002 (Data area present), DataSize=entry.data.length
    // FileFlags=0x0004 (CRC32 present), UnpackedSize, Attributes=0x20, DataCRC32, CompInfo=0 (Store v50), HostOS=0 (Windows), NameLen, Name
    const body = Buffer.concat([
      encodeRar5Vint(2),
      encodeRar5Vint(0x0002),
      encodeRar5Vint(entry.data.length),
      encodeRar5Vint(0x0004),
      encodeRar5Vint(entry.data.length),
      encodeRar5Vint(0x20),
      dataCrc,
      encodeRar5Vint(0),
      encodeRar5Vint(0),
      encodeRar5Vint(nameBuf.length),
      nameBuf
    ]);
    fileBlocks.push(wrapRar5Block(body, entry.data));
  }

  // End of Archive Header: Type=5, Flags=0, EndFlags=0
  const endHeader = wrapRar5Block(
    Buffer.concat([encodeRar5Vint(5), encodeRar5Vint(0), encodeRar5Vint(0)])
  );

  return Buffer.concat([signature, mainHeader, ...fileBlocks, endHeader]);
}
