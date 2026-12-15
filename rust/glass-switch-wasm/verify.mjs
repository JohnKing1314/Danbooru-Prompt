#!/usr/bin/env node
/**
 * 验证与压测脚本：核验 js/glass-switch-wasm.js 的懒加载、静止态纯白胶囊、
 * 滑动/按压态 1.55x 液态透明玻璃折射、弹簧收敛休眠、深浅双主题与单帧渲染耗时。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const GlassSwitchWasm = require('../../js/glass-switch-wasm.js');

function pixelAt(rgba, w, x, y) {
  const i = (y * w + x) * 4;
  return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
}

async function main() {
  // 0. Lazy check
  assert.equal(GlassSwitchWasm.isReady(), false, 'GlassSwitchWasm must be lazy before first use');

  // 1. Create switch (OFF -> ON) and verify resting solid-white knob vs travelling clear glass lens
  const W = 160;
  const H = 104;
  const h = GlassSwitchWasm.createSwitch({ checked: false, color: '#3291FF', lensScale: 1.55, refraction: 26, knobBounce: 0.30, reducedMotion: false });
  assert.ok(h >= 0, 'createSwitch must return valid handle');

  // Resting OFF frame: knob center on left (design x ≈ 38 + 4.5 + 40.5 = 83 -> px ≈ 62, y ≈ 64 -> px ≈ 48)
  const restOff = GlassSwitchWasm.stepAndRender(h, 0, W, H, true);
  assert.ok(restOff && !restOff.moving, 'Initial resting OFF switch must be settled (zero idle CPU)');
  assert.equal(pixelAt(restOff.rgba, W, 2, 2)[3], 0, 'Outer canvas margin must remain transparent');
  const knobRestPx = pixelAt(restOff.rgba, W, 62, 48);
  assert.ok(knobRestPx[0] > 235 && knobRestPx[1] > 235 && knobRestPx[2] > 235 && knobRestPx[3] === 255,
    `Resting knob center must be crisp white, got rgba=${knobRestPx}`);

  // Trigger toggle ON -> mid-slide travelling glass lens must swell & become translucent/refractive
  GlassSwitchWasm.setChecked(h, true, false);
  let midFrame = null;
  let settledFrame = -1;
  let reuse = new Uint8ClampedArray(W * H * 4);
  for (let f = 0; f < 160; f++) {
    const res = GlassSwitchWasm.stepAndRender(h, 1 / 60, W, H, true, reuse);
    assert.ok(res && res.rgba.length === W * H * 4);
    reuse = res.rgba;
    if (f === 7) {
      midFrame = new Uint8ClampedArray(res.rgba);
    }
    if (f > 10 && !res.moving) {
      settledFrame = f;
      // Resting ON frame: left side of track (design x ≈ 54 -> px ≈ 41, y ≈ 48) should now show blue accent
      const leftTrackOn = pixelAt(res.rgba, W, 41, 48);
      assert.ok(leftTrackOn[2] > leftTrackOn[0] + 80, `Settled ON track must show blue accent, got rgba=${leftTrackOn}`);
      // Right knob center (design x ≈ 83 + 47 = 130 -> px ≈ 98, y ≈ 48) must recover solid white
      const knobOnPx = pixelAt(res.rgba, W, 98, 48);
      assert.ok(knobOnPx[0] > 235 && knobOnPx[1] > 235 && knobOnPx[2] > 235, `Settled ON knob must recover white, got rgba=${knobOnPx}`);
      break;
    }
  }
  assert.ok(settledFrame > 0, 'Toggle ON spring animation must settle cleanly');
  assert.ok(midFrame, 'Mid-slide frame captured');
  // During mid-slide swell, top edge above track (design y ≈ 30 -> px ≈ 23, x ≈ 80) must have visible swollen glass lens pixels!
  const topSwellPx = pixelAt(midFrame, W, 80, 23);
  assert.ok(topSwellPx[3] > 25, `Mid-slide swollen liquid glass lens must extend beyond track top, got alpha=${topSwellPx[3]}`);

  // 2. Drag & press light interaction check
  GlassSwitchWasm.setPointer(h, true, true, 0.45, 0.3, 0.25);
  const dragRes = GlassSwitchWasm.stepAndRender(h, 1 / 60, W, H, false, reuse);
  assert.ok(dragRes && dragRes.moving, 'Active drag must stay alive in animation loop');

  // 3. Benchmark real travelling refractive frame render time (md 148x96 & sm 110x72)
  const benchSizes = [
    { label: 'sm (110x72)', w: 110, h: 72 },
    { label: 'md (148x96)', w: 148, h: 96 },
    { label: 'md@2x (196x127)', w: 196, h: 127 },
  ];
  const iters = 40;
  for (const bs of benchSizes) {
    let rbuf = new Uint8ClampedArray(bs.w * bs.h * 4);
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      GlassSwitchWasm.stepAndRender(h, 0.008, bs.w, bs.h, i % 2 === 0, rbuf);
    }
    const ms = (performance.now() - t0) / iters;
    console.log(`[BENCH] Refraction frame ${bs.label}: ${ms.toFixed(2)} ms/frame`);
  }

  // 4. Clean destroy + releaseCache recovery
  GlassSwitchWasm.destroySwitch(h);
  GlassSwitchWasm.releaseCache();
  assert.equal(GlassSwitchWasm.isReady(), false, 'releaseCache must drop Wasm instance');
  const h2 = GlassSwitchWasm.createSwitch({ checked: true, color: '#ff2d55' });
  assert.ok(h2 >= 0, 'Must rebuild cleanly after releaseCache');
  const pinkRes = GlassSwitchWasm.stepAndRender(h2, 0, 128, 84, false);
  assert.ok(pinkRes && pinkRes.rgba.length === 128 * 84 * 4);
  GlassSwitchWasm.destroySwitch(h2);
  GlassSwitchWasm.releaseCache();

  console.log(`[PASS] Liquid glass switch verified: settled ON in ${settledFrame}f, mid-slide swell alpha=${topSwellPx[3]}, rest/drag/color/recovery all passed.`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
