#!/usr/bin/env node
/**
 * 全面验证 js/img-meta-wasm.js (Rust Wasm) 与原版 JS 图片解析的逐字段一致性，
 * 并对比压缩 PNG (zTXt/iTXt)、大 PNG、JPEG EXIF 与 WebP EXIF 的真实解析耗时。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const require = createRequire(import.meta.url);
const ImgMetaWasm = require('../../js/img-meta-wasm.js');

// ===== 原版 JS 参考实现 (完整对应 js/app.js) =====
const NUL = String.fromCharCode(0);
const NUL_RE = new RegExp(NUL + '+$');
const bytesToText = u8 => new TextDecoder('utf-8').decode(u8);
const utf16be = u8 => new TextDecoder('utf-16be').decode(u8);
const tidyText = s => String(s || '').replace(NUL_RE, '').trim();

function jsPngRawChunks(buf) {
  const dv = new DataView(buf);
  if (buf.byteLength < 8 || dv.getUint32(0) !== 0x89504e47) return null;
  const out = [];
  let off = 8;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getUint32(off);
    const type = bytesToText(new Uint8Array(buf, off + 4, 4));
    const start = off + 8;
    const end = start + len;
    if (end > buf.byteLength) break;
    if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') out.push({ type, u8: new Uint8Array(buf, start, len) });
    if (type === 'IEND') break;
    off = end + 4;
  }
  return out;
}

async function jsInflateZlibBytes(u8) {
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      const w1 = writer.write(u8).catch(() => {});
      const w2 = writer.close().catch(() => {});
      const ab = await new Response(ds.readable).arrayBuffer();
      await Promise.all([w1, w2]);
      return new Uint8Array(ab);
    } catch (e) {}
  }
  return null;
}

async function jsParsePngMetaAsync(buf) {
  const chunks = jsPngRawChunks(buf);
  if (!chunks || !chunks.length) return null;
  const pairs = [];
  for (const c of chunks) {
    const u8 = c.u8;
    const z = u8.indexOf(0);
    if (z <= 0) continue;
    const key = bytesToText(u8.subarray(0, z));
    if (c.type === 'tEXt') {
      pairs.push({ key, val: bytesToText(u8.subarray(z + 1)) });
      continue;
    }
    if (c.type === 'zTXt') {
      if (z + 2 >= u8.length) continue;
      const raw = await jsInflateZlibBytes(u8.subarray(z + 2));
      if (raw) pairs.push({ key, val: bytesToText(raw) });
      continue;
    }
    let p = z + 1;
    if (p + 2 > u8.length) continue;
    const flag = u8[p];
    p += 2;
    let bad = false;
    for (let i = 0; i < 2; i++) {
      const n = u8.indexOf(0, p);
      if (n < 0) { bad = true; break; }
      p = n + 1;
    }
    if (bad) continue;
    if (flag === 1) {
      const raw = await jsInflateZlibBytes(u8.subarray(p));
      if (raw) pairs.push({ key, val: bytesToText(raw) });
    } else {
      pairs.push({ key, val: bytesToText(u8.subarray(p)) });
    }
  }
  return pairs.length ? pairs : null;
}

function jsExifText(u8) {
  if (u8.length > 8) {
    const head = bytesToText(u8.subarray(0, 8));
    if (head.indexOf('UNICODE') === 0) return tidyText(utf16be(u8.subarray(8)));
    if (head.indexOf('ASCII') === 0 || head.indexOf('JIS') === 0) return tidyText(bytesToText(u8.subarray(8)));
  }
  return tidyText(bytesToText(u8));
}

function jsReadTiff(buf, base) {
  if (base + 8 > buf.byteLength) return null;
  const dv = new DataView(buf);
  const bo = bytesToText(new Uint8Array(buf, base, 2));
  if (bo !== 'II' && bo !== 'MM') return null;
  const le = bo === 'II';
  const u16 = o => dv.getUint16(o, le);
  const u32 = o => dv.getUint32(o, le);
  if (u16(base + 2) !== 0x002a) return null;
  const cells = {};
  const visited = new Set();
  const scanIfd = (ifdOff) => {
    if (ifdOff < base || ifdOff + 2 > buf.byteLength || visited.has(ifdOff)) return;
    visited.add(ifdOff);
    const n = u16(ifdOff);
    for (let i = 0; i < n; i++) {
      const e = ifdOff + 2 + i * 12;
      if (e + 12 > buf.byteLength) break;
      const tag = u16(e);
      const type = u16(e + 2);
      const cnt = u32(e + 4);
      if (tag === 0x8769) {
        scanIfd(base + u32(e + 8));
        continue;
      }
      if (tag !== 0x9286 && tag !== 0x010e) continue;
      const size = (type === 2 || type === 7 || type === 1) ? cnt : 0;
      if (!size) continue;
      const p = size <= 4 ? e + 8 : base + u32(e + 8);
      if (p < base || p + size > buf.byteLength) continue;
      cells[tag] = jsExifText(new Uint8Array(buf, p, size));
    }
  };
  scanIfd(base + u32(base + 4));
  const text = cells[0x9286] || cells[0x010e] || '';
  return text ? { engine: 'EXIF', text } : null;
}

function jsReadJpegExif(buf) {
  const dv = new DataView(buf);
  if (dv.getUint16(0) !== 0xffd8) return null;
  let off = 2;
  while (off + 4 <= buf.byteLength) {
    if (dv.getUint8(off) !== 0xff) { off++; continue; }
    const marker = dv.getUint8(off + 1);
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
    if (marker === 0xda) break;
    const len = dv.getUint16(off + 2);
    if (marker === 0xe1 && off + 8 < buf.byteLength) {
      const head = bytesToText(new Uint8Array(buf, off + 4, 4));
      if (head === 'Exif') {
        const r = jsReadTiff(buf, off + 10);
        if (r) return r;
      }
    }
    off += 2 + len;
  }
  return null;
}

function jsReadWebpExif(buf) {
  if (bytesToText(new Uint8Array(buf, 0, 4)) !== 'RIFF') return null;
  const dv = new DataView(buf);
  let off = 12;
  while (off + 8 <= buf.byteLength) {
    const four = bytesToText(new Uint8Array(buf, off, 4));
    const size = dv.getUint32(off + 4, true);
    if (four === 'EXIF') {
      let p = off + 8;
      if (p + 6 <= buf.byteLength && bytesToText(new Uint8Array(buf, p, 4)) === 'Exif') p += 6;
      return jsReadTiff(buf, p);
    }
    off += 8 + size + (size % 2);
  }
  return null;
}

// ===== 测试用二进制构造工具 =====
function makePngChunk(type, payload) {
  const buf = Buffer.alloc(12 + payload.length);
  buf.writeUInt32BE(payload.length, 0);
  buf.write(type, 4, 4, 'ascii');
  payload.copy(buf, 8);
  // CRC placeholder (parser does not verify CRC)
  buf.writeUInt32BE(0, 8 + payload.length);
  return buf;
}

function makePng(chunks) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makePngChunk('IHDR', Buffer.alloc(13));
  const iend = makePngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdr, ...chunks, iend]);
}

function buildTiffWithUserComment(littleEndian, prefixStr, textPayloadBuf, useSubIfd = true) {
  // Minimal valid TIFF: Header(8) + IFD0(2 + 12 + 4 = 18) + [SubIFD(18)] + payload
  const headerSize = 8;
  const ifd0Off = headerSize;
  const ifd0Size = 2 + 12 + 4;
  const subIfdOff = ifd0Off + ifd0Size;
  const subIfdSize = useSubIfd ? (2 + 12 + 4) : 0;
  const dataOff = subIfdOff + subIfdSize;
  const fullData = Buffer.concat([Buffer.from(prefixStr, 'ascii'), textPayloadBuf]);
  const buf = Buffer.alloc(dataOff + fullData.length);
  buf.write(littleEndian ? 'II' : 'MM', 0, 2, 'ascii');
  const w16 = (v, o) => (littleEndian ? buf.writeUInt16LE(v, o) : buf.writeUInt16BE(v, o));
  const w32 = (v, o) => (littleEndian ? buf.writeUInt32LE(v, o) : buf.writeUInt32BE(v, o));
  w16(0x002a, 2);
  w32(ifd0Off, 4);

  if (useSubIfd) {
    // IFD0 points to Exif SubIFD (0x8769)
    w16(1, ifd0Off);
    w16(0x8769, ifd0Off + 2);
    w16(4, ifd0Off + 4); // LONG
    w32(1, ifd0Off + 6);
    w32(subIfdOff, ifd0Off + 10);
    w32(0, ifd0Off + 14);
    // SubIFD holds UserComment (0x9286)
    w16(1, subIfdOff);
    w16(0x9286, subIfdOff + 2);
    w16(7, subIfdOff + 4); // UNDEFINED
    w32(fullData.length, subIfdOff + 6);
    w32(dataOff, subIfdOff + 10);
    w32(0, subIfdOff + 14);
  } else {
    // IFD0 directly holds ImageDescription (0x010E)
    w16(1, ifd0Off);
    w16(0x010e, ifd0Off + 2);
    w16(2, ifd0Off + 4); // ASCII
    w32(fullData.length, ifd0Off + 6);
    w32(dataOff, ifd0Off + 10);
    w32(0, ifd0Off + 14);
  }
  fullData.copy(buf, dataOff);
  return buf;
}

function makeJpegWithExif(tiffBuf, extraApp0 = true) {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = extraApp0 ? Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')]) : Buffer.alloc(0);
  const exifHdr = Buffer.from('Exif\0\0', 'ascii');
  const app1Payload = Buffer.concat([exifHdr, tiffBuf]);
  const app1Head = Buffer.alloc(4);
  app1Head[0] = 0xff;
  app1Head[1] = 0xe1;
  app1Head.writeUInt16BE(app1Payload.length + 2, 2);
  const sosAndEnd = Buffer.from([0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9]);
  return Buffer.concat([soi, app0, app1Head, app1Payload, sosAndEnd]);
}

function makeWebpWithExif(tiffBuf, withExifPrefix = true, oddPadding = true) {
  const vp8Data = Buffer.alloc(oddPadding ? 11 : 12, 0xab);
  const vp8Head = Buffer.alloc(8);
  vp8Head.write('VP8 ', 0, 4, 'ascii');
  vp8Head.writeUInt32LE(vp8Data.length, 4);
  const vp8Pad = oddPadding ? Buffer.from([0x00]) : Buffer.alloc(0);

  const exifPayload = withExifPrefix ? Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiffBuf]) : tiffBuf;
  const exifHead = Buffer.alloc(8);
  exifHead.write('EXIF', 0, 4, 'ascii');
  exifHead.writeUInt32LE(exifPayload.length, 4);

  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), vp8Head, vp8Data, vp8Pad, exifHead, exifPayload]);
  const riffHead = Buffer.alloc(8);
  riffHead.write('RIFF', 0, 4, 'ascii');
  riffHead.writeUInt32LE(body.length, 4);
  return Buffer.concat([riffHead, body]);
}

function encodeUtf16Be(str) {
  const out = Buffer.alloc(str.length * 2);
  for (let i = 0; i < str.length; i++) out.writeUInt16BE(str.charCodeAt(i), i * 2);
  return out;
}

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

async function main() {
  assert.equal(ImgMetaWasm.isReady(), false, 'ImgMetaWasm must be lazy-initialized');
  assert.equal(await ImgMetaWasm.ready(), true, 'ImgMetaWasm must initialize on demand');
  console.log('Engine Info:', ImgMetaWasm.getEngineInfo());

  // 1. Inflate exhaustive test (level 0 stored, level 1/6/9 fixed & dynamic Huffman, raw deflate)
  const sampleWorkflow = JSON.stringify({
    nodes: Array.from({ length: 120 }, (_, i) => ({
      id: i + 1,
      type: i % 3 === 0 ? 'CLIPTextEncode' : 'KSampler',
      title: `节点_${i}_二次元提示词测试`,
      widgets_values: [`masterpiece, best quality, 1girl, solo, long hair, blue eyes, tag_${i % 17}`],
    })),
  });
  const randBytes = Buffer.alloc(65536);
  let seed = 0x9e3779b9;
  for (let i = 0; i < randBytes.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    randBytes[i] = (seed >>> 24) & 0xff;
  }
  const inflateInputs = [
    Buffer.from('hello world'),
    Buffer.from('A'.repeat(20000) + 'B'.repeat(5000) + 'ABC'.repeat(4000)),
    Buffer.from(sampleWorkflow, 'utf8'),
    randBytes,
  ];
  for (const raw of inflateInputs) {
    for (const level of [0, 1, 6, 9]) {
      const z = zlib.deflateSync(raw, { level });
      const outZ = ImgMetaWasm.inflateBytes(z);
      assert.ok(outZ && Buffer.compare(Buffer.from(outZ), raw) === 0, `zlib level ${level} mismatch`);
      const r = zlib.deflateRawSync(raw, { level });
      const outR = ImgMetaWasm.inflateBytes(r);
      assert.ok(outR && Buffer.compare(Buffer.from(outR), raw) === 0, `raw deflate level ${level} mismatch`);
    }
  }
  console.log('[PASS] RFC 1950 zlib & RFC 1951 raw-deflate verified bit-exact across levels 0/1/6/9.');

  // 1b. Corrupted zlib stream & bad Adler-32 must be rejected (no raw-deflate mojibake fallback)
  const validZlib = zlib.deflateSync(Buffer.from(sampleWorkflow, 'utf8'));
  const badAdler = Buffer.from(validZlib);
  badAdler[badAdler.length - 1] ^= 0x01;
  assert.equal(ImgMetaWasm.inflateBytes(badAdler), null, 'Corrupted Adler-32 must return null');
  const badBody = Buffer.from(validZlib);
  badBody[Math.floor(badBody.length / 2)] ^= 0xFF;
  assert.equal(ImgMetaWasm.inflateBytes(badBody), null, 'Corrupted zlib body must return null (not mojibake)');
  const corruptZtxtPng = makePng([
    makePngChunk('zTXt', Buffer.concat([Buffer.from('bad\0\0', 'ascii'), badAdler])),
    makePngChunk('tEXt', Buffer.from('ok\0good_value', 'ascii')),
  ]);
  const corruptPairs = ImgMetaWasm.parsePngTextChunks(toArrayBuffer(corruptZtxtPng));
  assert.deepEqual(corruptPairs, [{ key: 'ok', val: 'good_value' }], 'Corrupted zTXt must be safely skipped');
  console.log('[PASS] Corrupted zlib body & Adler-32 rejection verified.');

  // 2. PNG tEXt + iTXt (uncompressed + compressed) + zTXt (zlib + raw)
  const webuiText = 'masterpiece, best quality, 1girl, silver hair\nNegative prompt: lowres, bad anatomy\nSteps: 28, Sampler: Euler a, CFG scale: 7, Seed: 123456, Model: anima_v1';
  const ztxtZlib = zlib.deflateSync(Buffer.from(sampleWorkflow, 'utf8'));
  const ztxtRaw = zlib.deflateRawSync(Buffer.from('{"prompt":"1girl, sunset","uc":"worst quality"}', 'utf8'));
  const itxtCompressed = zlib.deflateSync(Buffer.from('中文工作流参数：画质极佳，星光少女 ' + sampleWorkflow.slice(0, 2000), 'utf8'));
  const latin1Raw = Buffer.concat([Buffer.from('latinKey\0', 'ascii'), Buffer.from([0x63, 0x61, 0x66, 0xe9])]); // "café" in ISO-8859-1

  const richPng = makePng([
    makePngChunk('tEXt', Buffer.concat([Buffer.from('parameters\0', 'ascii'), Buffer.from(webuiText, 'utf8')])),
    makePngChunk('zTXt', Buffer.concat([Buffer.from('workflow\0\0', 'ascii'), ztxtZlib])),
    makePngChunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'ascii'), ztxtRaw])),
    makePngChunk('iTXt', Buffer.concat([Buffer.from('desc\0\0\0zh\0描述\0', 'utf8'), Buffer.from('纯文本中文描述测试', 'utf8')])),
    makePngChunk('iTXt', Buffer.concat([Buffer.from('comp_itxt\0\x01\0en\0\0', 'ascii'), itxtCompressed])),
    makePngChunk('tEXt', latin1Raw),
  ]);

  const richAb = toArrayBuffer(richPng);
  const jsPairs = await jsParsePngMetaAsync(richAb);
  const wasmPairsLossy = ImgMetaWasm.parsePngTextChunks(richAb, { smartLatin1: false });
  assert.deepEqual(wasmPairsLossy, jsPairs, 'PNG pairs (lossy UTF-8 mode) must exactly match JS');

  const wasmPairsSmart = ImgMetaWasm.parsePngTextChunks(richAb, { smartLatin1: true });
  const latinEntry = wasmPairsSmart.find(p => p.key === 'latinKey');
  assert.equal(latinEntry && latinEntry.val, 'café', 'smartLatin1 mode must decode ISO-8859-1 accurately');
  console.log(`[PASS] PNG tEXt / iTXt (raw & compressed) / zTXt (zlib & raw) + Latin-1 verified (${wasmPairsLossy.length} chunks).`);

  // 3. JPEG EXIF (II + MM + UNICODE UTF-16BE + ASCII + ImageDescription + raw APP1 slice)
  const unicodePrompt = 'masterpiece, 1girl, 樱花, 星海\nNegative prompt: blurry\nSteps: 25, Seed: 42\0\0';
  const jpegLeUnicode = makeJpegWithExif(buildTiffWithUserComment(true, 'UNICODE\0', encodeUtf16Be(unicodePrompt), true));
  const jpegBeAscii = makeJpegWithExif(buildTiffWithUserComment(false, 'ASCII\0\0\0', Buffer.from(webuiText + '\0', 'ascii'), true));
  const jpegImgDesc = makeJpegWithExif(buildTiffWithUserComment(true, '', Buffer.from('simple desc prompt\0', 'ascii'), false));

  for (const [label, buf] of [['JPEG LE UNICODE', jpegLeUnicode], ['JPEG BE ASCII', jpegBeAscii], ['JPEG ImageDesc', jpegImgDesc]]) {
    const ab = toArrayBuffer(buf);
    const jsRes = jsReadJpegExif(ab);
    const wasmRes = ImgMetaWasm.parseExifText(ab);
    assert.deepEqual(wasmRes, jsRes, `${label} mismatch`);
    const seg = ImgMetaWasm.extractJpegExifSegment(buf);
    assert.ok(seg && seg[0] === 0xff && seg[1] === 0xe1 && seg.subarray(4, 8).toString('ascii') === 'Exif', `${label} APP1 slice invalid`);
  }
  console.log('[PASS] JPEG EXIF (II/MM, SubIFD, UNICODE UTF-16BE, ASCII, ImageDescription, APP1 slice) verified.');

  // 4. WebP EXIF (with/without Exif prefix, odd VP8 chunk padding)
  const webp1 = makeWebpWithExif(buildTiffWithUserComment(true, 'UNICODE\0', encodeUtf16Be(unicodePrompt), true), true, true);
  const webp2 = makeWebpWithExif(buildTiffWithUserComment(false, 'ASCII\0\0\0', Buffer.from(webuiText, 'ascii'), true), false, false);
  for (const [label, buf] of [['WebP odd-pad Exif prefix', webp1], ['WebP raw TIFF', webp2]]) {
    const ab = toArrayBuffer(buf);
    assert.deepEqual(ImgMetaWasm.parseExifText(ab), jsReadWebpExif(ab), `${label} mismatch`);
  }
  console.log('[PASS] WebP EXIF (RIFF odd-byte padding, with/without Exif prefix) verified.');

  // 5. Malformed / self-loop TIFF resilience test (must not hang or throw)
  const badTiff = Buffer.from('II*\0\x08\0\0\0\x01\0\x69\x87\x04\0\x01\0\0\0\x08\0\0\0\0\0\0\0', 'latin1');
  const badJpeg = makeJpegWithExif(badTiff, false);
  assert.equal(ImgMetaWasm.parseExifText(toArrayBuffer(badJpeg)), null, 'Self-loop SubIFD must safely return null');
  console.log('[PASS] Malformed self-loop EXIF safety verified.');

  // 6. Real workspace images spot-check
  const realFiles = [];
  for (const dir of [path.join(ROOT_DIR, 'docs', 'images'), path.join(ROOT_DIR, 'img')]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (/\.(png|jpe?g|webp)$/i.test(f)) {
        realFiles.push(path.join(dir, f));
        if (realFiles.length >= 25) break;
      }
    }
  }
  for (const fp of realFiles) {
    const buf = fs.readFileSync(fp);
    const ab = toArrayBuffer(buf);
    if (buf[0] === 0x89 && buf[1] === 0x50) {
      const jsR = await jsParsePngMetaAsync(ab);
      const wPairs = ImgMetaWasm.parsePngTextChunks(ab, { smartLatin1: false });
      const wR = wPairs.length ? wPairs : null;
      assert.deepEqual(wR, jsR, `Real PNG mismatch: ${fp}`);
    } else if (buf[0] === 0xff && buf[1] === 0xd8) {
      assert.deepEqual(ImgMetaWasm.parseExifText(ab), jsReadJpegExif(ab), `Real JPEG mismatch: ${fp}`);
    } else if (buf.subarray(0, 4).toString('ascii') === 'RIFF') {
      assert.deepEqual(ImgMetaWasm.parseExifText(ab), jsReadWebpExif(ab), `Real WebP mismatch: ${fp}`);
    }
  }
  console.log(`[PASS] Real workspace images cross-check verified on ${realFiles.length} files.`);

  // 7. Benchmarks
  console.log('\n===== Performance Benchmark (JS Original vs Rust Wasm) =====');

  // Case A: Compressed PNG with ComfyUI zTXt + compressed iTXt (typical ~1.5 MB image)
  const bigIdat = makePngChunk('IDAT', Buffer.alloc(1500 * 1024, 0x55));
  const benchCompressedPng = toArrayBuffer(makePng([
    makePngChunk('tEXt', Buffer.concat([Buffer.from('parameters\0', 'ascii'), Buffer.from(webuiText, 'utf8')])),
    makePngChunk('zTXt', Buffer.concat([Buffer.from('workflow\0\0', 'ascii'), ztxtZlib])),
    makePngChunk('iTXt', Buffer.concat([Buffer.from('prompt_zh\0\x01\0zh\0\0', 'utf8'), itxtCompressed])),
    bigIdat,
  ]));
  // Warmup
  await jsParsePngMetaAsync(benchCompressedPng);
  ImgMetaWasm.parsePngTextChunks(benchCompressedPng);
  const itersA = 30;
  let t0 = performance.now();
  for (let i = 0; i < itersA; i++) await jsParsePngMetaAsync(benchCompressedPng);
  const jsCompMs = (performance.now() - t0) / itersA;

  t0 = performance.now();
  for (let i = 0; i < itersA; i++) ImgMetaWasm.parsePngTextChunks(benchCompressedPng);
  const wasmCompMs = (performance.now() - t0) / itersA;
  console.log(`PNG 1.5MB (tEXt + zTXt + comp iTXt): JS async=${jsCompMs.toFixed(2)}ms | Rust sync=${wasmCompMs.toFixed(2)}ms (${(jsCompMs / wasmCompMs).toFixed(1)}x)`);

  // Case B: Pure zlib inflate of 25KB ComfyUI workflow JSON
  const itersB = 100;
  t0 = performance.now();
  for (let i = 0; i < itersB; i++) await jsInflateZlibBytes(ztxtZlib);
  const jsInfMs = (performance.now() - t0) / itersB;
  t0 = performance.now();
  for (let i = 0; i < itersB; i++) ImgMetaWasm.inflateBytes(ztxtZlib);
  const wasmInfMs = (performance.now() - t0) / itersB;
  console.log(`Inflate ComfyUI workflow (${sampleWorkflow.length}B): JS DecompressionStream=${jsInfMs.toFixed(2)}ms | Rust sync=${wasmInfMs.toFixed(2)}ms (${(jsInfMs / wasmInfMs).toFixed(1)}x)`);

  // Case C: Large 6 MB PNG with uncompressed tEXt (checks IDAT copy overhead)
  const hugeIdat = makePngChunk('IDAT', Buffer.alloc(6 * 1024 * 1024, 0x33));
  const benchHugePng = toArrayBuffer(makePng([
    makePngChunk('tEXt', Buffer.concat([Buffer.from('parameters\0', 'ascii'), Buffer.from(webuiText, 'utf8')])),
    hugeIdat,
  ]));
  await jsParsePngMetaAsync(benchHugePng);
  ImgMetaWasm.parsePngTextChunks(benchHugePng);
  const itersC = 20;
  t0 = performance.now();
  for (let i = 0; i < itersC; i++) await jsParsePngMetaAsync(benchHugePng);
  const jsHugeMs = (performance.now() - t0) / itersC;
  t0 = performance.now();
  for (let i = 0; i < itersC; i++) ImgMetaWasm.parsePngTextChunks(benchHugePng);
  const wasmHugeMs = (performance.now() - t0) / itersC;
  console.log(`PNG 6MB (uncompressed tEXt only): JS=${jsHugeMs.toFixed(2)}ms | Rust=${wasmHugeMs.toFixed(2)}ms (${(jsHugeMs / wasmHugeMs).toFixed(1)}x)`);

  // Case D: JPEG EXIF UTF-16BE UserComment
  const jpegAb = toArrayBuffer(jpegLeUnicode);
  const itersD = 500;
  t0 = performance.now();
  for (let i = 0; i < itersD; i++) jsReadJpegExif(jpegAb);
  const jsJpegMs = (performance.now() - t0) / itersD;
  t0 = performance.now();
  for (let i = 0; i < itersD; i++) ImgMetaWasm.parseExifText(jpegAb);
  const wasmJpegMs = (performance.now() - t0) / itersD;
  console.log(`JPEG EXIF (UTF-16BE SubIFD): JS=${jsJpegMs.toFixed(3)}ms | Rust=${wasmJpegMs.toFixed(3)}ms (${(jsJpegMs / wasmJpegMs).toFixed(1)}x)`);

  ImgMetaWasm.releaseCache();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
