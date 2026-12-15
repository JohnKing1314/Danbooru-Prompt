#!/usr/bin/env node
/**
 * 验证与压测脚本：核验 js/glass-menu-wasm.js 的懒加载、耦合弹簧收敛与零空闲休眠、
 * 液态颈几何、悬浮胶囊滑动、SDF 光学倒角边缘渲染与性能表现。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const GlassMenuWasm = require('../../js/glass-menu-wasm.js');

async function main() {
  // 0. Lazy compilation check
  assert.equal(GlassMenuWasm.isReady(), false, 'GlassMenuWasm must be lazy before first use');

  // 1. Create stretch dropdown menu (mode=0) & verify spring trajectory + settlement
  const h = GlassMenuWasm.createMenu(0, true, false);
  assert.ok(h >= 0, 'createMenu must return valid handle');
  assert.equal(GlassMenuWasm.isReady(), true);

  GlassMenuWasm.setTriggerPointer(h, true, true);
  GlassMenuWasm.setOpen(h, true, 5, 1, 136, 196, 10);

  let maxNeckAlpha = 0;
  let maxPillVelocityStretch = 1;
  let settledFrame = -1;

  for (let f = 0; f < 180; f++) {
    if (f === 4) GlassMenuWasm.setTriggerPointer(h, true, false);
    if (f === 8) GlassMenuWasm.setPillTarget(h, true, 6, 36, 0);
    if (f === 22) GlassMenuWasm.setPillTarget(h, true, 120, 36, 1); // glide to destructive item
    const res = GlassMenuWasm.stepMenu(h, 1 / 60);
    assert.ok(res && res.frame && res.frame.length === 120, 'stepMenu must return 120-float frame');
    const fr = res.frame;
    if (fr[18] > maxNeckAlpha) maxNeckAlpha = fr[18];
    if (fr[16] > maxPillVelocityStretch) maxPillVelocityStretch = fr[16];
    if (f > 30 && !res.moving) {
      settledFrame = f;
      assert.ok(Math.abs(fr[1] - 1.0) < 0.01, `open_p must settle at 1.0, got ${fr[1]}`);
      assert.ok(Math.abs(fr[12] - 120) < 0.2, `pill_y must settle at 120, got ${fr[12]}`);
      assert.ok(Math.abs(fr[17] - 1.0) < 0.01, `pill_danger must settle at 1.0, got ${fr[17]}`);
      // Verify all 5 staggered items reached full opacity
      for (let i = 0; i < 5; i++) {
        assert.ok(fr[24 + i * 2] > 0.99, `item ${i} opacity must settle at 1`);
      }
      break;
    }
  }
  assert.ok(settledFrame > 0, 'Open animation must settle cleanly to zero-CPU idle');
  assert.ok(maxNeckAlpha > 0.4, `Expected liquid neck bridge during stretch open, got maxAlpha=${maxNeckAlpha}`);
  assert.ok(maxPillVelocityStretch > 1.03, `Expected velocity-coupled pill stretch, got ${maxPillVelocityStretch}`);

  // 2. Verify clean close trajectory & visible_flag -> 0
  GlassMenuWasm.setOpen(h, false, 5, 1, 136, 196, 10);
  GlassMenuWasm.setTriggerPointer(h, false, false);
  let closedFrame = -1;
  for (let f = 0; f < 120; f++) {
    const res = GlassMenuWasm.stepMenu(h, 1 / 60);
    if (!res.moving) {
      closedFrame = f;
      assert.equal(res.frame[23], 0, 'visible_flag must become 0 when closed');
      break;
    }
  }
  assert.ok(closedFrame > 0, 'Close animation must settle cleanly');
  GlassMenuWasm.destroyMenu(h);
  console.log(`[PASS] Spring kinematics verified: open settled in ${settledFrame}f, close in ${closedFrame}f, maxNeckAlpha=${maxNeckAlpha.toFixed(2)}, maxPillStretch=${maxPillVelocityStretch.toFixed(3)}.`);

  // 3. Verify SDF optical bezel renderer (Dark & Light)
  for (const isDark of [true, false]) {
    const tex = GlassMenuWasm.renderGlassOptics(220, 190, 20, 18, isDark, 0.25, 0.14);
    assert.ok(tex && tex.rgba.length === 220 * 190 * 4, 'renderGlassOptics must output valid RGBA buffer');
    // Outer top-left corner (0,0) outside rounded rect must be fully transparent
    assert.equal(tex.rgba[3], 0, 'Corner outside rounded SDF must have alpha=0');
    // Top rim edge midpoint (110, 1) must have luminous optical bezel alpha > 0
    const rimAlpha = tex.rgba[(1 * 220 + 110) * 4 + 3];
    // Deep optical center (110, 120) must be crystal-clear (low alpha)
    const centerAlpha = tex.rgba[(120 * 220 + 110) * 4 + 3];
    assert.ok(rimAlpha > centerAlpha * 2, `Rim alpha (${rimAlpha}) must be significantly brighter than clear center (${centerAlpha})`);
    console.log(`[PASS] SDF Optics (${isDark ? 'Dark' : 'Light'} 220x190): rimAlpha=${rimAlpha}, centerAlpha=${centerAlpha}`);
  }

  // 4. Performance benchmarks
  const bh = GlassMenuWasm.createMenu(0, true, false);
  GlassMenuWasm.setOpen(bh, true, 12, 1, 130, 210, 10);
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    GlassMenuWasm.stepMenu(bh, 0.008);
  }
  const physicsUsPerFrame = ((performance.now() - t0) / 1000) * 1000;
  GlassMenuWasm.destroyMenu(bh);

  const t1 = performance.now();
  const texIters = 20;
  for (let i = 0; i < texIters; i++) {
    GlassMenuWasm.renderGlassOptics(220, 200, 20, 18, i % 2 === 0, 0.25, 0.15);
  }
  const opticsMs = (performance.now() - t1) / texIters;
  console.log(`[BENCH] Physics step: ${physicsUsPerFrame.toFixed(1)} us/frame | SDF Optics (220x200): ${opticsMs.toFixed(2)} ms/render`);

  // 5. releaseCache & transparent recovery
  GlassMenuWasm.releaseCache();
  assert.equal(GlassMenuWasm.isReady(), false, 'releaseCache must drop instance');
  const h2 = GlassMenuWasm.createMenu(1, true, false);
  assert.ok(h2 >= 0, 'Must transparently rebuild after releaseCache');
  GlassMenuWasm.destroyMenu(h2);
  GlassMenuWasm.releaseCache();
  console.log('[PASS] releaseCache & transparent rebuild verified.');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
