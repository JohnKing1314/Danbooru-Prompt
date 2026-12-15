#!/usr/bin/env node
/**
 * 验证与压测脚本：在真实 336,171 条 full-dict-loader.js 上测试 js/dict-search-wasm.js
 * 的懒加载、首次建索引耗时、搜索结果准确性、内存释放自愈，以及与原版 JS 的真实加速比。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const DictSearchWasm = require('../../js/dict-search-wasm.js');

// 原版 JS 主搜索扫描参考实现 (对应 js/app.js renderGrid)
function jsScanMain(fdict, { qSpace, qUnder, qLow, tokens, isSingleAscii }) {
  const strong = [];
  const weak = [];
  for (const fk in fdict) {
    if (strong.length >= 300) break;
    const row = fdict[fk];
    const zhStr = row[0] || '';
    const zhLow = zhStr ? zhStr.toLowerCase() : '';
    const kwStr = row[4] || '';
    const kwLow = kwStr ? kwStr.toLowerCase() : '';
    const isStrongEn = Boolean(
      (qSpace && (fk === qSpace || fk.startsWith(qSpace + ' ') || fk.endsWith(' ' + qSpace) || (!isSingleAscii && fk.startsWith(qSpace)))) ||
      (qUnder && qUnder !== qSpace && (fk === qUnder || fk.startsWith(qUnder + '_') || fk.endsWith('_' + qUnder) || (!isSingleAscii && fk.startsWith(qUnder)))) ||
      (isSingleAscii && qUnder && (fk.startsWith(qUnder + '_') || fk.startsWith(qSpace + ' ')))
    );
    const isStrongZh = Boolean(zhLow && qLow && (zhLow === qLow || zhLow.startsWith(qLow)));
    if (isStrongEn || isStrongZh) {
      strong.push(fk);
      continue;
    }
    if (weak.length >= 250) continue;
    const matchEn = !isSingleAscii && Boolean((qSpace && fk.includes(qSpace)) || (qUnder && qUnder !== qSpace && fk.includes(qUnder)));
    const matchZh = Boolean(zhLow && qLow && zhLow.includes(qLow));
    const matchKw = Boolean(!isSingleAscii && kwLow && ((qLow && kwLow.includes(qLow)) || (qSpace && kwLow.includes(qSpace))));
    let matchMultiTok = false;
    if (!matchEn && !matchZh && !matchKw && tokens && tokens.length > 1) {
      const hay = fk + ' ' + zhLow + ' ' + kwLow;
      matchMultiTok = tokens.every(tok => hay.includes(tok));
    }
    if (matchEn || matchZh || matchKw || matchMultiTok) {
      weak.push(fk);
    }
  }
  return strong.concat(weak);
}

// 原版 JS 下拉联想扫描参考实现 (对应 js/app.js queryAc)
function jsScanAc(fdict, { qSpace, qUnder, qLow, isAscii }) {
  const cands = [];
  for (const fk in fdict) {
    const row = fdict[fk];
    const zhStr = row[0] || '';
    const zhLow = zhStr ? zhStr.toLowerCase() : '';
    const match = isAscii
      ? (
          fk === qSpace || fk === qUnder ||
          fk.startsWith(qSpace) || fk.startsWith(qUnder) ||
          fk.endsWith(' ' + qSpace) || fk.endsWith('_' + qUnder) ||
          (qSpace.length >= 3 && (fk.includes(qSpace) || (qUnder !== qSpace && fk.includes(qUnder))))
        )
      : (zhLow && zhLow.includes(qLow));
    if (match) {
      cands.push(fk);
      if (cands.length >= 1200) break;
    }
  }
  return cands;
}

async function main() {
  // 0. Verify lazy init
  assert.equal(DictSearchWasm.isReady(), false, 'DictSearchWasm must be lazy before first use');
  assert.equal(DictSearchWasm.isIndexed(), false, 'DictSearchWasm must not be indexed before first use');

  // Load actual 336,171-entry offline dictionary
  global.window = {};
  require('../../tags/_offline_db_/full-dict-loader.js');
  const fdict = global.window.__EXT_FULL_DICT__;
  assert.ok(fdict && Object.keys(fdict).length > 300000, 'Expected full offline dictionary with 300K+ entries');

  // 1. First-time index build
  const okIdx = DictSearchWasm.ensureIndexed(fdict);
  assert.equal(okIdx, true, 'ensureIndexed must succeed');
  const info = DictSearchWasm.getEngineInfo();
  console.log('Engine Info:', info);
  assert.equal(info.entryCount, Object.keys(fdict).length);

  // 2. Accuracy & sanity checks across realistic queries
  const testCases = [
    { label: 'English exact', q: 'long hair', expectTop: 'long hair' },
    { label: 'English prefix', q: 'twintail', expectAny: 'twintails' },
    { label: 'Chinese exact', q: '白丝', expectNonEmpty: true },
    { label: 'Chinese common', q: '制服', expectNonEmpty: true },
    { label: 'Multi-token EN', q: 'school uniform black', expectNonEmpty: true, expectAny: 'black vinegar middle school uniform' },
    { label: 'Multi-token ZH', q: '蓝 发', expectNonEmpty: true, expectAny: 'blue hair' },
    { label: 'Multi-token empty', q: 'blue eyes hair', expectEmpty: true },
    { label: 'Single ASCII', q: 'a', expectNonEmpty: true },
    { label: 'Broad CJK suffix (的)', q: '的', expectAny: 'frozen', skipAcExpect: true },
    { label: 'Non-ASCII Greek Δ', q: '超时空要塞Δ', expectAny: 'macross delta' },
    { label: 'Non-ASCII Fullwidth Ｚ', q: '龙珠Ｚ', expectAny: 'dragon ball z', skipAcExpect: true },
    { label: 'Non-existent', q: 'xyz_nonexistent_tag_999', expectEmpty: true },
  ];

  for (const tc of testCases) {
    const qLow = tc.q.toLowerCase();
    const qSpace = qLow;
    const qUnder = qLow.replace(/\s+/g, '_');
    const tokens = qLow.split(/\s+/).filter(Boolean);
    const isSingleAscii = tc.q.length === 1 && /^[\x00-\x7f]$/.test(tc.q);
    const isAscii = /^[\x00-\x7f]+$/.test(tc.q);

    const resMain = DictSearchWasm.searchMain(fdict, { qSpace, qUnder, qLow, tokens, isSingleAscii, maxResults: 420 });
    assert.ok(Array.isArray(resMain), `searchMain failed on ${tc.label}`);
    if (tc.expectEmpty) assert.equal(resMain.length, 0, `${tc.label} must return empty`);
    if (tc.expectNonEmpty) assert.ok(resMain.length > 0, `${tc.label} must return results`);
    if (tc.expectTop) assert.equal(resMain[0], tc.expectTop, `${tc.label} top result mismatch: got ${resMain[0]}`);
    if (tc.expectAny) assert.ok(resMain.includes(tc.expectAny), `${tc.label} missing expected ${tc.expectAny}`);

    // Verify every returned key exists in fdict
    for (const k of resMain) {
      assert.ok(Object.prototype.hasOwnProperty.call(fdict, k), `Invalid key returned: ${k}`);
    }

    const isMultiTok = tokens.length > 1;
    if (!isSingleAscii) {
      const resAc = DictSearchWasm.searchAc(fdict, { qSpace, qUnder, qLow, isAscii, maxResults: 120 });
      assert.ok(Array.isArray(resAc), `searchAc failed on ${tc.label}`);
      if (tc.expectEmpty) assert.equal(resAc.length, 0, `AC ${tc.label} must return empty`);
      if (tc.expectTop) assert.equal(resAc[0], tc.expectTop, `AC ${tc.label} top mismatch: got ${resAc[0]}`);
      if (tc.expectAny && !isMultiTok && !tc.skipAcExpect) assert.ok(resAc.includes(tc.expectAny), `AC ${tc.label} missing ${tc.expectAny}`);
    }
  }
  console.log(`[PASS] Accuracy & top-rank relevance verified on ${testCases.length} realistic query suites.`);

  // 3. releaseCache + warmIndexAsync incremental build + seamless sync takeover verification
  const refBefore = DictSearchWasm.searchMain(fdict, { qSpace: 'long hair', qUnder: 'long_hair', qLow: 'long hair', tokens: ['long', 'hair'], isSingleAscii: false, maxResults: 40 });
  DictSearchWasm.releaseCache();
  assert.equal(DictSearchWasm.isReady(), false, 'releaseCache must drop Wasm instance');
  assert.equal(DictSearchWasm.isIndexed(), false, 'releaseCache must clear index state');
  const warmOk = await DictSearchWasm.warmIndexAsync(fdict, { sliceMs: 6, minItems: 12000 });
  assert.equal(warmOk, true, 'warmIndexAsync must succeed');
  assert.equal(DictSearchWasm.isIndexed(), true, 'isIndexed must be true after warmIndexAsync');
  const refAfterWarm = DictSearchWasm.searchMain(fdict, { qSpace: 'long hair', qUnder: 'long_hair', qLow: 'long hair', tokens: ['long', 'hair'], isSingleAscii: false, maxResults: 40 });
  assert.deepEqual(refAfterWarm, refBefore, 'Results after warmIndexAsync must match synchronous index');

  // Verify synchronous search seamlessly finishes an in-flight warmIndexAsync
  DictSearchWasm.releaseCache();
  const warmPromise = DictSearchWasm.warmIndexAsync(fdict, { sliceMs: 4, minItems: 4000 });
  await new Promise(r => setTimeout(r, 20));
  const refMidTakeover = DictSearchWasm.searchMain(fdict, { qSpace: 'long hair', qUnder: 'long_hair', qLow: 'long hair', tokens: ['long', 'hair'], isSingleAscii: false, maxResults: 40 });
  assert.deepEqual(refMidTakeover, refBefore, 'Results after mid-warm sync takeover must be identical');
  assert.equal(await warmPromise, true, 'In-flight warmIndexAsync promise must resolve true after sync takeover');
  console.log('[PASS] releaseCache, incremental warmIndexAsync, and mid-warm sync takeover verified.');

  // 4. Real 336,171-entry performance benchmarks
  console.log('\n===== Performance Benchmark (336,171 entries: JS Original vs Rust Wasm) =====');
  const benchQueries = [
    { q: 'long hair', isAscii: true },
    { q: 'twintail', isAscii: true },
    { q: '白丝', isAscii: false },
    { q: '蓝 发', isAscii: false },
    { q: 'xyz_nonexistent_tag', isAscii: true },
  ];
  const iters = 5;

  for (const bq of benchQueries) {
    const qLow = bq.q.toLowerCase();
    const qSpace = qLow;
    const qUnder = qLow.replace(/\s+/g, '_');
    const tokens = qLow.split(/\s+/).filter(Boolean);

    // Main search benchmark
    let t0 = performance.now();
    for (let i = 0; i < iters; i++) jsScanMain(fdict, { qSpace, qUnder, qLow, tokens, isSingleAscii: false });
    const jsMainMs = (performance.now() - t0) / iters;

    t0 = performance.now();
    for (let i = 0; i < iters; i++) DictSearchWasm.searchMain(fdict, { qSpace, qUnder, qLow, tokens, isSingleAscii: false, maxResults: 420 });
    const wasmMainMs = (performance.now() - t0) / iters;

    // Autocomplete benchmark
    t0 = performance.now();
    for (let i = 0; i < iters; i++) jsScanAc(fdict, { qSpace, qUnder, qLow, isAscii: bq.isAscii });
    const jsAcMs = (performance.now() - t0) / iters;

    t0 = performance.now();
    for (let i = 0; i < iters; i++) DictSearchWasm.searchAc(fdict, { qSpace, qUnder, qLow, isAscii: bq.isAscii, maxResults: 120 });
    const wasmAcMs = (performance.now() - t0) / iters;

    console.log(
      `[${bq.q}] Main: JS=${jsMainMs.toFixed(1)}ms | Rust=${wasmMainMs.toFixed(1)}ms (${(jsMainMs / wasmMainMs).toFixed(1)}x) ` +
      `|| AC: JS=${jsAcMs.toFixed(1)}ms | Rust=${wasmAcMs.toFixed(1)}ms (${(jsAcMs / wasmAcMs).toFixed(1)}x)`
    );
  }

  DictSearchWasm.releaseCache();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
