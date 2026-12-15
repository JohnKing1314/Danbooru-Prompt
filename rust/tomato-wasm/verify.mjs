#!/usr/bin/env node
/**
 * 验证脚本：严格校验 js/tomato-wasm.js (Rust Wasm) 与原版 JS 小番茄算法的逐字节一致性，
 * 并测试真实 AI 绘图分辨率下的冷启动与缓存命中性能对比。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const TomatoWasm = require('../../js/tomato-wasm.js');

// ===== 原版 JS 参考实现 (完整对应 js/app.js 原逻辑) =====
function jsGenerate2d(x, y, ax, ay, bx, by, coordinates) {
  const w = Math.abs(ax + ay);
  const h = Math.abs(bx + by);
  const dax = Math.sign(ax), day = Math.sign(ay);
  const dbx = Math.sign(bx), dby = Math.sign(by);
  if (h === 1) {
    for (let i = 0; i < w; i++) {
      coordinates.push([x, y]);
      x += dax;
      y += day;
    }
    return;
  }
  if (w === 1) {
    for (let i = 0; i < h; i++) {
      coordinates.push([x, y]);
      x += dbx;
      y += dby;
    }
    return;
  }
  let ax2 = Math.floor(ax / 2), ay2 = Math.floor(ay / 2);
  let bx2 = Math.floor(bx / 2), by2 = Math.floor(by / 2);
  const w2 = Math.abs(ax2 + ay2);
  const h2 = Math.abs(bx2 + by2);
  if (2 * w > 3 * h) {
    if ((w2 % 2) && (w > 2)) { ax2 += dax; ay2 += day; }
    jsGenerate2d(x, y, ax2, ay2, bx, by, coordinates);
    jsGenerate2d(x + ax2, y + ay2, ax - ax2, ay - ay2, bx, by, coordinates);
  } else {
    if ((h2 % 2) && (h > 2)) { bx2 += dbx; by2 += dby; }
    jsGenerate2d(x, y, bx2, by2, ax2, ay2, coordinates);
    jsGenerate2d(x + bx2, y + by2, ax, ay, bx - bx2, by - by2, coordinates);
    jsGenerate2d(
      x + (ax - dax) + (bx2 - dbx),
      y + (ay - day) + (by2 - dby),
      -bx2, -by2, -(ax - ax2), -(ay - ay2), coordinates
    );
  }
}

function jsGilbert2d(width, height) {
  const coordinates = [];
  if (width >= height) jsGenerate2d(0, 0, width, 0, 0, height, coordinates);
  else jsGenerate2d(0, 0, 0, height, width, 0, coordinates);
  return coordinates;
}

function jsTransformRgba(srcData, width, height, mode) {
  const out = new Uint8ClampedArray(width * height * 4);
  const curve = jsGilbert2d(width, height);
  const totalPx = width * height;
  const offset = Math.round((Math.sqrt(5) - 1) / 2 * totalPx);
  if (mode === 'encrypt') {
    for (let i = 0; i < totalPx; i++) {
      const oldPos = curve[i];
      const newPos = curve[(i + offset) % totalPx];
      const oldP = 4 * (oldPos[0] + oldPos[1] * width);
      const newP = 4 * (newPos[0] + newPos[1] * width);
      out.set(srcData.subarray(oldP, oldP + 4), newP);
    }
  } else {
    for (let i = 0; i < totalPx; i++) {
      const oldPos = curve[i];
      const newPos = curve[(i + offset) % totalPx];
      const oldP = 4 * (oldPos[0] + oldPos[1] * width);
      const newP = 4 * (newPos[0] + newPos[1] * width);
      out.set(srcData.subarray(newP, newP + 4), oldP);
    }
  }
  return out;
}

function jsCalculateCRC(data) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    crc = crc ^ data[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function makePatternRgba(width, height) {
  const totalBytes = width * height * 4;
  const buf = new Uint8ClampedArray(totalBytes);
  let x = 0x12345678;
  for (let i = 0; i < totalBytes; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    buf[i] = x & 0xFF;
  }
  return buf;
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function main() {
  // 0. Lazy init check: must NOT eagerly compile before first use
  assert.equal(TomatoWasm.isReady(), false, 'TomatoWasm must be lazy-initialized');
  const ready = await TomatoWasm.ready();
  assert.equal(ready, true, 'TomatoWasm must initialize on demand');
  console.log('Engine Info:', TomatoWasm.getEngineInfo());

  // 0b. OOM / ceiling failure + releaseCache memory drop + clean self-healing recovery
  const smallBefore = makePatternRgba(32, 32);
  const encBefore = TomatoWasm.encryptRgba(smallBefore, 32, 32);
  assert.ok(encBefore && equalBytes(jsTransformRgba(smallBefore, 32, 32, 'encrypt'), encBefore));
  // Exceed MAX_TOTAL_PIXELS ceiling (must cleanly return null without trapping/poisoning)
  assert.equal(TomatoWasm.encryptRgba(smallBefore, 10000, 10000), null, 'Oversized request must return null safely');
  // Release cache must drop instance so browser GC can reclaim WebAssembly.Memory
  TomatoWasm.releaseCache();
  assert.equal(TomatoWasm.isReady(), false, 'releaseCache must drop instance to free Wasm memory');
  // Subsequent call must transparently re-instantiate and produce exact output
  const encAfter = TomatoWasm.encryptRgba(smallBefore, 32, 32);
  assert.ok(encAfter && equalBytes(encBefore, encAfter), 'Subsequent encrypt after drop must recover cleanly');
  const crcSample = new TextEncoder().encode('recovery-crc-check');
  assert.equal(TomatoWasm.crc32(crcSample), jsCalculateCRC(crcSample), 'CRC32 after recovery must match');
  console.log('[PASS] Lazy init, OOM guard, memory-drop releaseCache, and recovery verified.');

  // 1. Bit-exact pixel correctness across 20 diverse dimensions
  const dims = [
    [1, 1], [1, 17], [17, 1], [2, 2], [2, 3], [3, 2], [3, 5], [7, 4],
    [8, 8], [13, 17], [31, 32], [63, 65], [100, 101], [128, 192],
    [256, 256], [257, 131], [512, 768], [768, 512], [832, 1216], [1024, 1024],
  ];

  for (const [w, h] of dims) {
    const orig = makePatternRgba(w, h);
    const jsEnc = jsTransformRgba(orig, w, h, 'encrypt');
    const wasmEnc = TomatoWasm.encryptRgba(orig, w, h);
    assert.ok(wasmEnc && equalBytes(jsEnc, wasmEnc), `encrypt mismatch at ${w}x${h}`);

    const jsDec = jsTransformRgba(orig, w, h, 'decrypt');
    const wasmDec = TomatoWasm.decryptRgba(orig, w, h);
    assert.ok(wasmDec && equalBytes(jsDec, wasmDec), `decrypt mismatch at ${w}x${h}`);

    // Cross-compatibility: JS encrypt -> Rust decrypt, and Rust encrypt -> JS decrypt
    const rustRecovered = TomatoWasm.decryptRgba(jsEnc, w, h);
    assert.ok(equalBytes(orig, rustRecovered), `JS->Rust roundtrip failed at ${w}x${h}`);
    const jsRecovered = jsTransformRgba(wasmEnc, w, h, 'decrypt');
    assert.ok(equalBytes(orig, jsRecovered), `Rust->JS roundtrip failed at ${w}x${h}`);
  }
  console.log(`[PASS] Bit-exact encrypt/decrypt + cross-compat verified on all ${dims.length} dimensions.`);

  // 2. CRC32 correctness
  const encoder = new TextEncoder();
  const crcSamples = [
    new Uint8Array(0),
    encoder.encode('tEXtparameters\0masterpiece, best quality, 1girl'),
    encoder.encode('iTXtprompt\0\0\0\0\0中文标签测试_小番茄混淆_Rust_Wasm_123456'),
    makePatternRgba(256, 256), // 256 KB random bytes
  ];
  for (let i = 0; i < crcSamples.length; i++) {
    const sample = crcSamples[i];
    const expected = jsCalculateCRC(sample);
    const actual = TomatoWasm.crc32(sample);
    assert.equal(actual, expected, `CRC32 mismatch on sample #${i}`);
  }
  console.log(`[PASS] CRC32 verified bit-exact on ${crcSamples.length} samples.`);

  // 3. Benchmarks on realistic AI illustration resolutions
  const benchDims = [
    [832, 1216],
    [1024, 1024],
    [2048, 2048],
    [3840, 2160],
  ];

  console.log('\n===== Performance Benchmark (JS Original vs Rust Wasm) =====');
  for (const [w, h] of benchDims) {
    const img = makePatternRgba(w, h);
    const dst = new Uint8ClampedArray(w * h * 4);
    const iters = w * h >= 4_000_000 ? 3 : 5;

    // Warmup 1 pass
    jsTransformRgba(img, w, h, 'encrypt');
    TomatoWasm.encryptRgba(img, w, h, dst);

    // JS average
    let jsTotal = 0;
    for (let k = 0; k < iters; k++) {
      const t0 = performance.now();
      jsTransformRgba(img, w, h, 'encrypt');
      jsTotal += performance.now() - t0;
    }
    const jsAvg = jsTotal / iters;

    // Rust Wasm cold (no curve cache: releaseCache each time)
    let wasmColdTotal = 0;
    for (let k = 0; k < iters; k++) {
      TomatoWasm.releaseCache();
      const t0 = performance.now();
      TomatoWasm.encryptRgba(img, w, h, dst);
      wasmColdTotal += performance.now() - t0;
    }
    const wasmColdAvg = wasmColdTotal / iters;

    // Rust Wasm warm (same dimension curve cache hit)
    TomatoWasm.encryptRgba(img, w, h, dst);
    let wasmWarmTotal = 0;
    for (let k = 0; k < iters; k++) {
      const t0 = performance.now();
      TomatoWasm.encryptRgba(img, w, h, dst);
      wasmWarmTotal += performance.now() - t0;
    }
    const wasmWarmAvg = wasmWarmTotal / iters;

    console.log(
      `${w}x${h} (${((w * h) / 1e6).toFixed(2)} MP): ` +
      `JS=${jsAvg.toFixed(1)}ms | ` +
      `Rust Cold=${wasmColdAvg.toFixed(1)}ms (${(jsAvg / wasmColdAvg).toFixed(1)}x) | ` +
      `Rust Cached=${wasmWarmAvg.toFixed(1)}ms (${(jsAvg / wasmWarmAvg).toFixed(1)}x)`
    );
  }

  // CRC32 benchmark on 1 MiB
  const bigBuf = new Uint8Array(1024 * 1024);
  for (let i = 0; i < bigBuf.length; i++) bigBuf[i] = i & 0xFF;
  const crcIters = 20;
  let t0 = performance.now();
  for (let k = 0; k < crcIters; k++) jsCalculateCRC(bigBuf);
  const jsCrcAvg = (performance.now() - t0) / crcIters;

  t0 = performance.now();
  for (let k = 0; k < crcIters; k++) TomatoWasm.crc32(bigBuf);
  const wasmCrcAvg = (performance.now() - t0) / crcIters;
  console.log(
    `CRC32 (1 MiB): JS=${jsCrcAvg.toFixed(2)}ms | Rust=${wasmCrcAvg.toFixed(2)}ms (${(jsCrcAvg / wasmCrcAvg).toFixed(1)}x)`
  );

  TomatoWasm.releaseCache();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
