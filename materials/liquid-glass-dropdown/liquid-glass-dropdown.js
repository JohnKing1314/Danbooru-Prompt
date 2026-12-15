/* ==========================================================================
   Danbooru Prompt · Liquid Glass Dropdown Menu Runtime
   Connects the Rust WebAssembly physics & SDF optical bezel kernel
   (window.GlassMenuWasm) with progressive enhancement for native <select>
   controls and the global #ctxMenu right-click menu.
   Includes complete JS fallback when WebAssembly is disabled or absent.
   ========================================================================== */
(function (globalScope) {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (globalScope.LiquidGlassDropdown) return;

  var reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function isReducedMotion() {
    return !!(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function isDarkTheme() {
    return document.documentElement.getAttribute('data-theme') !== 'light';
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function smoothstep(e0, e1, x) {
    if (e1 <= e0) return x >= e1 ? 1 : 0;
    var t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* ==================== JS Fallback Physics Kernel (mirrors rust/glass-menu-wasm) ==================== */
  function makeSpring(val) {
    return { x: val || 0, v: 0, target: val || 0 };
  }
  function stepSpring(s, omega, zeta, dt) {
    var a = omega * omega * (s.target - s.x) - 2 * zeta * omega * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
  }
  function springSettled(s, ex, ev) {
    return Math.abs(s.target - s.x) < ex && Math.abs(s.v) < ev;
  }
  function snapSpring(s) {
    s.x = s.target;
    s.v = 0;
  }

  function createJsFallbackSim(mode, quick) {
    var frame = new Float32Array(120);
    return {
      isOpen: false,
      mode: mode ? 1 : 0,
      quick: !!quick,
      itemCount: 0,
      detached: false,
      dirSign: 1,
      triggerW: 120,
      panelW: 180,
      sideOffset: 10,
      itemsClock: 0,
      openP: makeSpring(0),
      recoil: makeSpring(0),
      trigPress: makeSpring(0),
      trigHx: makeSpring(1),
      trigHy: makeSpring(1),
      trigSag: makeSpring(0),
      pillY: makeSpring(6),
      pillH: makeSpring(36),
      pillOp: makeSpring(0),
      pillDanger: makeSpring(0),
      pillAccent: makeSpring(0),
      pillHasPos: false,
      frame: frame
    };
  }

  function jsSimSetOpen(sim, open, itemCount, dirSign, triggerW, panelW, sideOffset) {
    var wasOpen = sim.isOpen;
    sim.isOpen = !!open;
    sim.itemCount = Math.min(48, Math.max(0, itemCount | 0));
    sim.dirSign = dirSign < 0 ? -1 : 1;
    sim.triggerW = clamp(triggerW || 120, 24, 480);
    sim.panelW = clamp(panelW || 180, 80, 560);
    sim.sideOffset = clamp(sideOffset || 10, 2, 32);
    sim.openP.target = open ? 1 : 0;
    if (open && !wasOpen) {
      sim.detached = false;
      sim.itemsClock = 0;
      sim.pillHasPos = false;
      sim.pillOp.x = 0; sim.pillOp.v = 0; sim.pillOp.target = 0;
      sim.trigSag.target = sim.mode === 0 ? 4.2 : 0;
      sim.trigPress.v += 2.6;
      sim.openP.v += sim.mode === 0 ? 1.4 : 2.1;
    } else if (!open && wasOpen) {
      sim.trigSag.target = 0;
      sim.pillOp.target = 0;
      sim.recoil.target = 0;
    }
    if (isReducedMotion()) {
      snapSpring(sim.openP);
      sim.recoil.target = 0; snapSpring(sim.recoil);
      sim.trigSag.target = 0; snapSpring(sim.trigSag);
      sim.itemsClock = open ? 4 : 0;
    }
  }

  function jsSimSetTrig(sim, hovered, pressed) {
    if (pressed) {
      sim.trigPress.target = 1; sim.trigHx.target = 1.042; sim.trigHy.target = 0.968;
    } else if (hovered) {
      sim.trigPress.target = 0.28; sim.trigHx.target = 1.024; sim.trigHy.target = 1.024;
    } else {
      sim.trigPress.target = 0; sim.trigHx.target = 1; sim.trigHy.target = 1;
    }
    if (isReducedMotion()) {
      snapSpring(sim.trigPress); snapSpring(sim.trigHx); snapSpring(sim.trigHy);
    }
  }

  function jsSimSetPill(sim, visible, y, h, tone) {
    if (!visible) {
      sim.pillOp.target = 0;
      if (isReducedMotion()) snapSpring(sim.pillOp);
      return;
    }
    var cy = clamp(y || 0, 0, 2000);
    var ch = clamp(h || 36, 16, 160);
    var d = tone === 1 ? 1 : 0;
    var a = tone === 2 ? 1 : 0;
    if (!sim.pillHasPos || isReducedMotion()) {
      sim.pillY.x = cy; sim.pillY.v = 0;
      sim.pillH.x = ch; sim.pillH.v = 0;
      sim.pillDanger.x = d; sim.pillDanger.v = 0;
      sim.pillAccent.x = a; sim.pillAccent.v = 0;
      sim.pillHasPos = true;
    }
    sim.pillY.target = cy;
    sim.pillH.target = ch;
    sim.pillOp.target = 1;
    sim.pillDanger.target = d;
    sim.pillAccent.target = a;
    if (isReducedMotion()) snapSpring(sim.pillOp);
  }

  function jsSimStep(sim, dtRaw) {
    var dtTotal = clamp(dtRaw || 0.016, 0, 0.05);
    var speedMul = sim.quick ? 1.72 : 1.0;
    var reduced = isReducedMotion();
    if (!reduced && dtTotal > 0) {
      var steps = clamp(Math.ceil(dtTotal / 0.0083333), 1, 6);
      var dt = dtTotal / steps;
      var ow = sim.isOpen ? ((sim.mode === 0 ? 12.2 : 13.8) * speedMul) : ((sim.mode === 0 ? 23.5 : 25.0) * speedMul);
      var oz = sim.isOpen ? (sim.mode === 0 ? 0.80 : 0.78) : 0.96;
      for (var s = 0; s < steps; s++) {
        stepSpring(sim.openP, ow, oz, dt);
        if (sim.isOpen && !sim.detached && sim.openP.x >= 0.16) {
          sim.detached = true;
          sim.trigSag.target = 0;
          sim.recoil.v += sim.mode === 0 ? 58 : 24;
        }
        stepSpring(sim.recoil, 11.5, 0.72, dt);
        stepSpring(sim.trigPress, 16, 0.60, dt);
        stepSpring(sim.trigHx, 17, 0.42, dt);
        stepSpring(sim.trigHy, 12, 0.34, dt);
        stepSpring(sim.trigSag, 15.5, 0.62, dt);
        stepSpring(sim.pillY, 29, 0.78, dt);
        stepSpring(sim.pillH, 29, 0.80, dt);
        stepSpring(sim.pillOp, 24, 0.90, dt);
        stepSpring(sim.pillDanger, 22, 0.92, dt);
        stepSpring(sim.pillAccent, 22, 0.92, dt);
        if (sim.isOpen) {
          if (sim.openP.x >= 0.22) sim.itemsClock = Math.min(5, sim.itemsClock + dt * speedMul);
        } else {
          sim.itemsClock = Math.max(0, sim.itemsClock - dt * 6.5);
        }
      }
    }
    var staggerDone = sim.isOpen ? (sim.itemsClock >= sim.itemCount * 0.042 + 0.26) : (sim.itemsClock <= 0.001);
    var settled =
      springSettled(sim.openP, 0.0008, 0.0025) &&
      springSettled(sim.recoil, 0.03, 0.15) &&
      springSettled(sim.trigPress, 0.001, 0.003) &&
      springSettled(sim.trigHx, 0.0006, 0.002) &&
      springSettled(sim.trigHy, 0.0006, 0.002) &&
      springSettled(sim.trigSag, 0.03, 0.12) &&
      springSettled(sim.pillY, 0.08, 0.35) &&
      springSettled(sim.pillH, 0.08, 0.35) &&
      springSettled(sim.pillOp, 0.002, 0.006) &&
      springSettled(sim.pillDanger, 0.002, 0.006) &&
      springSettled(sim.pillAccent, 0.002, 0.006) &&
      staggerDone;

    if (settled) {
      snapSpring(sim.openP); snapSpring(sim.recoil); snapSpring(sim.trigPress);
      snapSpring(sim.trigHx); snapSpring(sim.trigHy); snapSpring(sim.trigSag);
      snapSpring(sim.pillY); snapSpring(sim.pillH); snapSpring(sim.pillOp);
      snapSpring(sim.pillDanger); snapSpring(sim.pillAccent);
    }

    var pRaw = sim.openP.x;
    var p = clamp(pRaw, 0, 1);
    var ov = clamp(pRaw - 1, -0.08, 0.08);
    var lead = 1 - Math.pow(1 - p, 1.6);
    var follow = Math.pow(p, 1.4);
    var fr = sim.frame;

    var sx, sy, ty, op, blur, rad;
    if (sim.mode === 0) {
      sx = clamp(0.72 + 0.28 * lead + ov * 0.22, 0.65, 1.08);
      sy = clamp(0.48 + 0.52 * follow + ov * 0.34, 0.40, 1.10);
      ty = ((1 - lead) * (-sim.sideOffset - 6) + sim.recoil.x * 0.65) * sim.dirSign;
      op = smoothstep(0.02, 0.34, p);
      blur = (1 - smoothstep(0.28, 0.85, p)) * 4.5;
      rad = 24 - 4 * p;
    } else {
      sx = clamp(0.86 + 0.14 * lead + ov * 0.18, 0.80, 1.06);
      sy = clamp(0.78 + 0.22 * follow + ov * 0.24, 0.72, 1.08);
      ty = ((1 - lead) * -8 + sim.recoil.x * 0.35) * sim.dirSign;
      op = smoothstep(0, 0.26, p);
      blur = (1 - smoothstep(0.20, 0.78, p)) * 3.8;
      rad = 22 - 2 * p;
    }

    var pillVelNorm = clamp(Math.abs(sim.pillY.v) / 900, 0, 1);
    var neckA = 0, nTop = 0, nMid = 0, nBot = 0, nH = 0;
    if (sim.mode === 0) {
      neckA = (1 - smoothstep(0.14, 0.64, p)) * smoothstep(0.01, 0.10, p);
      var pinch = 1 - smoothstep(0.08, 0.56, p) * 0.82;
      var bhw = clamp(Math.min(sim.triggerW * 0.30, sim.panelW * 0.28), 14, 56);
      nTop = bhw * (0.72 + 0.28 * pinch);
      nMid = Math.max(2, bhw * 0.44 * pinch);
      nBot = bhw * (0.85 + 0.15 * pinch);
      nH = sim.sideOffset + 6;
    }

    fr[0] = settled ? 0 : 1;
    fr[1] = pRaw; fr[2] = op; fr[3] = sx; fr[4] = sy; fr[5] = ty; fr[6] = blur; fr[7] = rad;
    fr[8] = clamp(sim.trigHx.x, 0.90, 1.12);
    fr[9] = clamp(sim.trigHy.x, 0.90, 1.12);
    fr[10] = clamp(sim.trigSag.x * sim.dirSign, -8, 8);
    fr[11] = clamp(p * 180, 0, 180);
    fr[12] = sim.pillY.x; fr[13] = sim.pillH.x; fr[14] = clamp(sim.pillOp.x, 0, 1);
    fr[15] = 1 - pillVelNorm * 0.028; fr[16] = 1 + pillVelNorm * 0.11;
    fr[17] = clamp(sim.pillDanger.x, 0, 1);
    fr[18] = neckA; fr[19] = nTop; fr[20] = nMid; fr[21] = nBot; fr[22] = nH;
    fr[23] = (sim.isOpen || p > 0.012) ? 1 : 0;

    for (var i = 0; i < sim.itemCount; i++) {
      var iIn = reduced ? (sim.isOpen ? 1 : 0)
        : (sim.isOpen ? smoothstep(0, 1, (sim.itemsClock - i * 0.042) / 0.21) : smoothstep(0.05, 0.55, p));
      fr[24 + i * 2] = iIn;
      fr[24 + i * 2 + 1] = (1 - iIn) * 6 * sim.dirSign;
    }
    return { moving: !settled, frame: fr, pillAccent: clamp(sim.pillAccent.x, 0, 1) };
  }

  /* ==================== Unified Physics Adapter (Rust Wasm First, JS Fallback) ==================== */
  function createSimAdapter(mode, quick) {
    var wasm = globalScope.GlassMenuWasm;
    var handle = -1;
    var gen = -1;
    var jsSim = createJsFallbackSim(mode, quick);
    return {
      mode: mode ? 1 : 0,
      quick: !!quick,
      usingWasm: false,
      ensureWasm: function () {
        wasm = globalScope.GlassMenuWasm;
        if (!wasm || typeof wasm.createMenu !== 'function') {
          handle = -1;
          this.usingWasm = false;
          return false;
        }
        var curGen = typeof wasm.getGeneration === 'function' ? wasm.getGeneration() : 0;
        if (handle >= 0 && gen === curGen) {
          this.usingWasm = true;
          return true;
        }
        handle = wasm.createMenu(this.mode, this.quick, isReducedMotion());
        if (handle >= 0) {
          gen = typeof wasm.getGeneration === 'function' ? wasm.getGeneration() : 0;
          this.usingWasm = true;
          return true;
        }
        this.usingWasm = false;
        return false;
      },
      setOpen: function (open, itemCount, dirSign, triggerW, panelW, sideOffset) {
        jsSimSetOpen(jsSim, open, itemCount, dirSign, triggerW, panelW, sideOffset);
        if (this.ensureWasm()) {
          if (!wasm.setOpen(handle, open, itemCount, dirSign, triggerW, panelW, sideOffset)) {
            handle = -1;
            this.usingWasm = false;
          }
        }
      },
      setTriggerPointer: function (hovered, pressed) {
        jsSimSetTrig(jsSim, hovered, pressed);
        if (this.ensureWasm()) {
          if (!wasm.setTriggerPointer(handle, hovered, pressed)) {
            handle = -1;
            this.usingWasm = false;
          }
        }
      },
      setPillTarget: function (visible, y, h, tone) {
        jsSimSetPill(jsSim, visible, y, h, tone);
        if (this.ensureWasm()) {
          if (!wasm.setPillTarget(handle, visible, y, h, tone)) {
            handle = -1;
            this.usingWasm = false;
          }
        }
      },
      step: function (dt) {
        if (this.usingWasm && wasm && handle >= 0) {
          var res = wasm.stepMenu(handle, dt);
          if (res && res.frame) return res;
          handle = -1;
          this.usingWasm = false;
        }
        return jsSimStep(jsSim, dt);
      },
      destroy: function () {
        if (handle >= 0 && wasm && typeof wasm.destroyMenu === 'function') {
          wasm.destroyMenu(handle);
        }
        handle = -1;
        this.usingWasm = false;
      }
    };
  }

  /* ==================== Rust SDF Optical Bezel Texture Cache ==================== */
  var opticsCache = new Map();
  var MAX_OPTICS_CACHE = 24;

  function drawOpticsOnCanvas(canvas, width, height, radiusPx) {
    if (!canvas || width < 16 || height < 16) return;
    var w = Math.max(16, Math.min(512, Math.round(width)));
    var h = Math.max(16, Math.min(640, Math.round(height)));
    var r = Math.max(8, Math.min(28, Math.round(radiusPx || 20)));
    var dark = isDarkTheme();
    var cacheKey = w + 'x' + h + 'x' + r + 'x' + (dark ? 'd' : 'l');
    if (canvas._lgmOpticsKey === cacheKey) return;

    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var imgData = opticsCache.get(cacheKey);
    if (!imgData) {
      var wasm = globalScope.GlassMenuWasm;
      if (wasm && typeof wasm.renderGlassOptics === 'function') {
        var tex = wasm.renderGlassOptics(w, h, r, 18, dark, 0.26, 0.14);
        if (tex && tex.rgba && tex.width === w && tex.height === h) {
          try {
            imgData = new ImageData(tex.rgba, w, h);
          } catch (e) {
            imgData = ctx.createImageData(w, h);
            imgData.data.set(tex.rgba);
          }
          if (opticsCache.size >= MAX_OPTICS_CACHE) {
            var firstKey = opticsCache.keys().next().value;
            if (firstKey) opticsCache.delete(firstKey);
          }
          opticsCache.set(cacheKey, imgData);
        }
      }
    }

    ctx.clearRect(0, 0, w, h);
    if (imgData) {
      ctx.putImageData(imgData, 0, 0);
      canvas._lgmOpticsKey = cacheKey;
      canvas.setAttribute('data-lgm-optics', 'rust-wasm');
    } else {
      // Lightweight pure-2D fallback rim when Wasm unavailable
      ctx.save();
      var grad = ctx.createLinearGradient(0, 0, w * 0.65, h);
      if (dark) {
        grad.addColorStop(0, 'rgba(224,242,254,0.44)');
        grad.addColorStop(0.45, 'rgba(148,197,255,0.14)');
        grad.addColorStop(1, 'rgba(186,230,255,0.26)');
      } else {
        grad.addColorStop(0, 'rgba(255,255,255,0.92)');
        grad.addColorStop(0.5, 'rgba(15,23,42,0.08)');
        grad.addColorStop(1, 'rgba(255,255,255,0.72)');
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(0.75, 0.75, w - 1.5, h - 1.5, r);
      } else {
        ctx.rect(0.75, 0.75, w - 1.5, h - 1.5);
      }
      ctx.stroke();
      ctx.restore();
      canvas._lgmOpticsKey = cacheKey;
      canvas.setAttribute('data-lgm-optics', 'js-fallback');
    }
  }

  /* ==================== Shared RAF Scheduler (Zero Idle CPU) ==================== */
  var activeControllers = new Set();
  var rafId = 0;
  var lastTs = 0;

  function wakeController(ctrl) {
    activeControllers.add(ctrl);
    if (!rafId) {
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tickAll);
    }
  }

  function tickAll(now) {
    rafId = 0;
    var dt = clamp((now - lastTs) / 1000, 0.001, 0.05);
    lastTs = now;
    activeControllers.forEach(function (ctrl) {
      var keepGoing = ctrl.onTick(dt);
      if (!keepGoing) activeControllers.delete(ctrl);
    });
    if (activeControllers.size > 0) {
      rafId = window.requestAnimationFrame(tickAll);
    }
  }

  /* ==================== Helper: Pill Color Interpolation ==================== */
  function stylePillColor(pillEl, dangerMix, accentMix) {
    if (!pillEl) return;
    var dark = isDarkTheme();
    var d = clamp(dangerMix || 0, 0, 1);
    var a = clamp(accentMix || 0, 0, 1);
    if (d > 0.02) {
      if (dark) {
        pillEl.style.background = 'rgba(' + Math.round(255 - 7 * d) + ',' + Math.round(255 - 142 * d) + ',' + Math.round(255 - 142 * d) + ',' + (0.115 + 0.115 * d).toFixed(3) + ')';
      } else {
        pillEl.style.background = 'rgba(' + Math.round(15 + 205 * d) + ',' + Math.round(23 + 15 * d) + ',' + Math.round(42 - 4 * d) + ',' + (0.072 + 0.068 * d).toFixed(3) + ')';
      }
    } else if (a > 0.02) {
      if (dark) {
        pillEl.style.background = 'rgba(' + Math.round(255 - 131 * a) + ',' + Math.round(255 - 163 * a) + ',255,' + (0.115 + 0.105 * a).toFixed(3) + ')';
      } else {
        pillEl.style.background = 'rgba(' + Math.round(15 + 84 * a) + ',' + Math.round(23 + 79 * a) + ',' + Math.round(42 + 199 * a) + ',' + (0.072 + 0.068 * a).toFixed(3) + ')';
      }
    } else {
      pillEl.style.background = '';
    }
  }

  /* ==================== Native <select> Progressive Enhancer ==================== */
  var enhancedSelects = new WeakMap();
  var allSelectControllers = new Set();
  var openSelectCtrl = null;

  var nativeValDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  var nativeIdxDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

  var CHEVRON_SVG = '<svg class="lgm-caret" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.25 6.25L8 10L11.75 6.25" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CHECK_SVG = '<svg class="lgm-check" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.5L6.5 11.5L12.75 4.75" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function enhanceSelect(selectEl, opts) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return null;
    if (enhancedSelects.has(selectEl)) return enhancedSelects.get(selectEl);

    var o = opts || {};
    var size = o.size || 'md';
    var shape = o.shape || 'rounded';
    var align = o.align || 'start';
    var sideOffset = typeof o.sideOffset === 'number' ? o.sideOffset : 8;

    // Build wrapper & trigger pill right beside native select
    var wrap = document.createElement('span');
    wrap.className = 'lgm-wrap lgm-size-' + size + ' lgm-shape-' + shape + (o.fill ? ' lgm-fill' : '');
    if (selectEl.id) wrap.setAttribute('data-lgm-for', selectEl.id);

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'lgm-trigger';
    trigger.setAttribute('data-lg-skip', 'true');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (selectEl.title) trigger.title = selectEl.title;
    if (selectEl.disabled) trigger.disabled = true;

    var labelSpan = document.createElement('span');
    labelSpan.className = 'lgm-label';
    trigger.appendChild(labelSpan);
    trigger.insertAdjacentHTML('beforeend', CHEVRON_SVG);

    // Portal menu card
    var portal = document.createElement('div');
    portal.className = 'lgm-portal';
    portal.hidden = true;

    var neckSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    neckSvg.setAttribute('class', 'lgm-neck');
    neckSvg.setAttribute('aria-hidden', 'true');
    var neckPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    neckSvg.appendChild(neckPath);

    var panel = document.createElement('div');
    panel.className = 'lgm-panel';
    panel.setAttribute('role', 'listbox');

    var opticsCanvas = document.createElement('canvas');
    opticsCanvas.className = 'lgm-optics';
    opticsCanvas.setAttribute('aria-hidden', 'true');

    var listEl = document.createElement('div');
    listEl.className = 'lgm-list';

    var pillEl = document.createElement('div');
    pillEl.className = 'lgm-pill';
    pillEl.setAttribute('aria-hidden', 'true');
    listEl.appendChild(pillEl);

    panel.appendChild(listEl);
    panel.appendChild(opticsCanvas);
    portal.appendChild(neckSvg);
    portal.appendChild(panel);
    document.body.appendChild(portal);

    // Mount wrapper around native select
    selectEl.parentNode.insertBefore(wrap, selectEl);
    wrap.appendChild(selectEl);
    wrap.appendChild(trigger);
    selectEl.classList.add('lgm-native-hidden');
    selectEl.setAttribute('aria-hidden', 'true');
    selectEl.tabIndex = -1;

    var sim = createSimAdapter(0, true);
    var itemButtons = [];
    var isOpen = false;
    var activeIdx = -1;
    var dirSign = 1;

    function syncLabel() {
      var selOpt = selectEl.options[selectEl.selectedIndex];
      labelSpan.textContent = selOpt ? selOpt.textContent.trim() : '';
      trigger.disabled = !!selectEl.disabled;
      if (selectEl.title) trigger.title = selectEl.title;
      // Update checkmarks if currently built
      for (var i = 0; i < itemButtons.length; i++) {
        var isSel = i === selectEl.selectedIndex;
        itemButtons[i].classList.toggle('is-selected', isSel);
        itemButtons[i].setAttribute('aria-selected', isSel ? 'true' : 'false');
      }
    }

    function movePillToIndex(idx) {
      activeIdx = idx;
      if (idx < 0 || idx >= itemButtons.length) {
        sim.setPillTarget(false, 0, 36, 0);
        wakeController(ctrl);
        return;
      }
      var btn = itemButtons[idx];
      var tone = btn.classList.contains('is-danger') ? 1 : 0;
      sim.setPillTarget(true, btn.offsetTop, btn.offsetHeight, tone);
      wakeController(ctrl);
    }

    function rebuildItems() {
      // Remove previous items while keeping pillEl
      while (listEl.lastChild && listEl.lastChild !== pillEl) {
        listEl.removeChild(listEl.lastChild);
      }
      itemButtons = [];
      var optsList = selectEl.options;
      for (var i = 0; i < optsList.length; i++) {
        (function (optIndex, opt) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('data-lg-skip', 'true');
          btn.className = 'lgm-item' + (opt.disabled ? ' is-disabled' : '') + (optIndex === selectEl.selectedIndex ? ' is-selected' : '');
          btn.setAttribute('role', 'option');
          btn.setAttribute('aria-selected', optIndex === selectEl.selectedIndex ? 'true' : 'false');
          btn.disabled = !!opt.disabled;

          var txt = document.createElement('span');
          txt.className = 'lgm-item-text';
          txt.textContent = opt.textContent.trim();
          btn.appendChild(txt);
          btn.insertAdjacentHTML('beforeend', CHECK_SVG);

          btn.addEventListener('pointerenter', function () {
            if (!btn.disabled) movePillToIndex(optIndex);
          });
          btn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (btn.disabled) return;
            selectIndex(optIndex);
          });

          listEl.appendChild(btn);
          itemButtons.push(btn);
        })(i, optsList[i]);
      }
      syncLabel();
    }

    function selectIndex(idx) {
      if (idx < 0 || idx >= selectEl.options.length) return;
      var changed = selectEl.selectedIndex !== idx;
      if (nativeIdxDesc && nativeIdxDesc.set) {
        nativeIdxDesc.set.call(selectEl, idx);
      } else {
        selectEl.selectedIndex = idx;
      }
      syncLabel();
      closeMenu(true);
      if (globalScope.DpSoundFx && typeof globalScope.DpSoundFx.playClick === 'function') {
        try { globalScope.DpSoundFx.playClick(); } catch (e) {}
      }
      if (changed) {
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    function positionPortal() {
      var rect = trigger.getBoundingClientRect();
      var minW = Math.max(rect.width, 168);
      panel.style.minWidth = Math.round(minW) + 'px';

      // Measure unscaled panel size
      portal.hidden = false;
      panel.style.transform = 'none';
      var pRect = panel.getBoundingClientRect();
      var pw = Math.max(minW, pRect.width || minW);
      var ph = Math.max(44, pRect.height || 140);

      var spaceBelow = window.innerHeight - rect.bottom - 12;
      var spaceAbove = rect.top - 12;
      dirSign = (spaceBelow < ph + sideOffset && spaceAbove > spaceBelow) ? -1 : 1;

      var top = dirSign > 0
        ? (rect.bottom + sideOffset)
        : (rect.top - ph - sideOffset);
      top = clamp(top, 8, Math.max(8, window.innerHeight - ph - 8));

      var left;
      if (align === 'end') left = rect.right - pw;
      else if (align === 'center') left = rect.left + (rect.width - pw) * 0.5;
      else left = rect.left;
      left = clamp(left, 8, Math.max(8, window.innerWidth - pw - 8));

      portal.style.left = Math.round(left) + 'px';
      portal.style.top = Math.round(top) + 'px';

      var originX = clamp(rect.left + rect.width * 0.5 - left, 24, pw - 24);
      panel.style.transformOrigin = Math.round(originX) + 'px ' + (dirSign > 0 ? 'top' : 'bottom');

      // Position gooey neck bridge between trigger and panel
      var neckSpan = sideOffset + 8;
      neckSvg.style.left = Math.round(originX) + 'px';
      neckSvg.setAttribute('width', String(Math.round(pw)));
      neckSvg.setAttribute('height', String(Math.round(neckSpan)));
      neckSvg.style.width = Math.round(pw) + 'px';
      neckSvg.style.height = Math.round(neckSpan) + 'px';
      if (dirSign > 0) {
        neckSvg.style.top = (-sideOffset - 4) + 'px';
        neckSvg.style.bottom = 'auto';
      } else {
        neckSvg.style.top = 'auto';
        neckSvg.style.bottom = (-sideOffset - 4) + 'px';
      }

      drawOpticsOnCanvas(opticsCanvas, pw, ph, 20);
      return { tw: rect.width, pw: pw };
    }

    function openMenu() {
      if (selectEl.disabled || isOpen) return;
      if (openSelectCtrl && openSelectCtrl !== ctrl) {
        openSelectCtrl.close(false);
      }
      isOpen = true;
      openSelectCtrl = ctrl;
      trigger.setAttribute('aria-expanded', 'true');
      rebuildItems();
      var dims = positionPortal();
      sim.setOpen(true, itemButtons.length, dirSign, dims.tw, dims.pw, sideOffset);
      if (selectEl.selectedIndex >= 0 && selectEl.selectedIndex < itemButtons.length) {
        movePillToIndex(selectEl.selectedIndex);
      }
      wakeController(ctrl);
    }

    function closeMenu(returnFocus) {
      if (!isOpen) return;
      isOpen = false;
      if (openSelectCtrl === ctrl) openSelectCtrl = null;
      trigger.setAttribute('aria-expanded', 'false');
      sim.setOpen(false, itemButtons.length, dirSign, trigger.offsetWidth || 120, panel.offsetWidth || 180, sideOffset);
      wakeController(ctrl);
      if (returnFocus) {
        try { trigger.focus({ preventScroll: true }); } catch (e) {}
      }
    }

    function toggleMenu() {
      if (isOpen) closeMenu(false);
      else openMenu();
    }

    // Trigger pointer & keyboard handlers
    trigger.addEventListener('pointerenter', function () {
      if (trigger.disabled) return;
      sim.setTriggerPointer(true, false);
      wakeController(ctrl);
    });
    trigger.addEventListener('pointerleave', function () {
      sim.setTriggerPointer(false, false);
      wakeController(ctrl);
    });
    trigger.addEventListener('pointerdown', function (ev) {
      if (trigger.disabled || ev.button !== 0) return;
      sim.setTriggerPointer(true, true);
      wakeController(ctrl);
    });
    trigger.addEventListener('pointerup', function () {
      sim.setTriggerPointer(true, false);
      wakeController(ctrl);
    });
    trigger.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleMenu();
    });
    trigger.addEventListener('keydown', function (ev) {
      if (trigger.disabled) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (!isOpen) {
          openMenu();
        } else if (ev.key === 'Enter' || ev.key === ' ') {
          if (activeIdx >= 0) selectIndex(activeIdx);
          else closeMenu(true);
        } else {
          stepKeyboard(ev.key === 'ArrowDown' ? 1 : -1);
        }
      } else if (ev.key === 'Escape' && isOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu(true);
      } else if (ev.key === 'Home' && isOpen) {
        ev.preventDefault();
        movePillToIndex(0);
      } else if (ev.key === 'End' && isOpen) {
        ev.preventDefault();
        movePillToIndex(itemButtons.length - 1);
      } else if (ev.key === 'Tab' && isOpen) {
        closeMenu(false);
      }
    });

    function stepKeyboard(delta) {
      if (!itemButtons.length) return;
      var start = activeIdx >= 0 ? activeIdx : (selectEl.selectedIndex >= 0 ? selectEl.selectedIndex : 0);
      for (var tries = 0; tries < itemButtons.length; tries++) {
        var next = (start + delta * (tries + 1) + itemButtons.length * 4) % itemButtons.length;
        if (!itemButtons[next].disabled) {
          movePillToIndex(next);
          break;
        }
      }
    }

    listEl.addEventListener('pointerleave', function () {
      if (selectEl.selectedIndex >= 0 && selectEl.selectedIndex < itemButtons.length) {
        movePillToIndex(selectEl.selectedIndex);
      } else {
        movePillToIndex(-1);
      }
    });

    // Two-way programmatic .value / .selectedIndex interception on native <select>
    try {
      if (nativeValDesc && nativeValDesc.get && nativeValDesc.set) {
        Object.defineProperty(selectEl, 'value', {
          configurable: true,
          get: function () { return nativeValDesc.get.call(this); },
          set: function (v) {
            nativeValDesc.set.call(this, v);
            syncLabel();
          }
        });
      }
      if (nativeIdxDesc && nativeIdxDesc.get && nativeIdxDesc.set) {
        Object.defineProperty(selectEl, 'selectedIndex', {
          configurable: true,
          get: function () { return nativeIdxDesc.get.call(this); },
          set: function (v) {
            nativeIdxDesc.set.call(this, v);
            syncLabel();
          }
        });
      }
    } catch (e) {}

    selectEl.addEventListener('change', syncLabel);

    var optMo = new MutationObserver(function () {
      if (isOpen) rebuildItems();
      else syncLabel();
    });
    optMo.observe(selectEl, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'title'] });

    var ctrl = {
      selectEl: selectEl,
      wrap: wrap,
      trigger: trigger,
      portal: portal,
      panel: panel,
      isOpen: function () { return isOpen; },
      open: openMenu,
      close: closeMenu,
      sync: syncLabel,
      refreshOptics: function () {
        opticsCanvas._lgmOpticsKey = '';
        if (!portal.hidden) {
          drawOpticsOnCanvas(opticsCanvas, panel.offsetWidth, panel.offsetHeight, 20);
        }
      },
      isUsingWasm: function () { return sim.usingWasm; },
      onTick: function (dt) {
        var res = sim.step(dt);
        var fr = res.frame;

        // Apply trigger spring transforms
        trigger.style.setProperty('--lgm-trig-sx', fr[8].toFixed(4));
        trigger.style.setProperty('--lgm-trig-sy', fr[9].toFixed(4));
        trigger.style.setProperty('--lgm-trig-ty', fr[10].toFixed(2) + 'px');
        trigger.style.setProperty('--lgm-caret-deg', fr[11].toFixed(1) + 'deg');

        // Apply panel stretch / opacity / blur
        var visible = fr[23] > 0.5;
        if (!visible) {
          portal.hidden = true;
          neckSvg.style.opacity = '0';
        } else {
          portal.hidden = false;
          panel.style.opacity = fr[2].toFixed(3);
          panel.style.transform =
            'translate3d(0,' + fr[5].toFixed(2) + 'px,0) scale(' + fr[3].toFixed(4) + ',' + fr[4].toFixed(4) + ')';
          panel.style.borderRadius = fr[7].toFixed(1) + 'px';
          if (fr[6] > 0.15) {
            listEl.style.filter = 'blur(' + fr[6].toFixed(2) + 'px)';
          } else {
            listEl.style.filter = '';
          }

          // Gooey liquid neck SVG curve (only shown while opening to avoid crisp artifact on close)
          var neckAlpha = isOpen ? fr[18] : 0;
          if (neckAlpha > 0.02) {
            var svgW = Number(neckSvg.getAttribute('width')) || 180;
            var svgH = Number(neckSvg.getAttribute('height')) || 16;
            var cx = svgW * 0.5;
            var topHw = fr[19];
            var midHw = fr[20];
            var botHw = fr[21];
            var y0 = dirSign > 0 ? 0 : svgH;
            var y1 = dirSign > 0 ? svgH : 0;
            var ym = svgH * 0.5;
            var dPath =
              'M ' + (cx - topHw).toFixed(1) + ' ' + y0.toFixed(1) +
              ' C ' + (cx - midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx - midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx - botHw).toFixed(1) + ' ' + y1.toFixed(1) +
              ' L ' + (cx + botHw).toFixed(1) + ' ' + y1.toFixed(1) +
              ' C ' + (cx + midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx + midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx + topHw).toFixed(1) + ' ' + y0.toFixed(1) +
              ' Z';
            neckPath.setAttribute('d', dPath);
            neckSvg.style.opacity = neckAlpha.toFixed(3);
          } else {
            neckSvg.style.opacity = '0';
          }

          // Gliding highlight pill
          pillEl.style.opacity = fr[14].toFixed(3);
          pillEl.style.height = fr[13].toFixed(1) + 'px';
          pillEl.style.transform =
            'translate3d(0,' + fr[12].toFixed(2) + 'px,0) scale(' + fr[15].toFixed(4) + ',' + fr[16].toFixed(4) + ')';
          stylePillColor(pillEl, fr[17], res.pillAccent);

          // Staggered item entrance
          var maxItems = Math.min(itemButtons.length, 48);
          for (var i = 0; i < maxItems; i++) {
            var itemOp = fr[24 + i * 2];
            var itemTy = fr[24 + i * 2 + 1];
            var ib = itemButtons[i];
            if (!ib.disabled) ib.style.opacity = itemOp.toFixed(3);
            ib.style.transform = itemTy > 0.05 || itemTy < -0.05 ? ('translate3d(0,' + itemTy.toFixed(2) + 'px,0)') : '';
          }
        }
        return res.moving;
      }
    };

    syncLabel();
    enhancedSelects.set(selectEl, ctrl);
    allSelectControllers.add(ctrl);
    return ctrl;
  }

  /* ==================== Global Right-Click Context Menu (#ctxMenu) Enhancer ==================== */
  var ctxController = null;

  function enhanceContextMenu(ctxEl) {
    if (!ctxEl || ctxEl._lgmCtxEnhanced) return ctxController;
    ctxEl._lgmCtxEnhanced = true;
    ctxEl.classList.add('lgm-ctx-host');

    var sim = createSimAdapter(1, true);
    var opticsCanvas = document.createElement('canvas');
    opticsCanvas.className = 'lgm-optics';
    opticsCanvas.setAttribute('aria-hidden', 'true');

    var pillEl = document.createElement('div');
    pillEl.className = 'lgm-ctx-pill';
    pillEl.setAttribute('aria-hidden', 'true');

    var mutatingSelf = false;
    var items = [];

    function ensureLayers() {
      mutatingSelf = true;
      try {
        if (pillEl.parentNode !== ctxEl) ctxEl.insertBefore(pillEl, ctxEl.firstChild);
        if (opticsCanvas.parentNode !== ctxEl) ctxEl.appendChild(opticsCanvas);
      } finally {
        if (ctxMo && typeof ctxMo.takeRecords === 'function') ctxMo.takeRecords();
        mutatingSelf = false;
      }
    }

    function onCtxOpened() {
      if (ctxEl.hidden) return;
      var hoverTip = document.getElementById('tagHoverTooltip');
      if (hoverTip && !hoverTip.hidden) hoverTip.hidden = true;
      ensureLayers();
      items = [];
      for (var ci = 0; ci < ctxEl.children.length; ci++) {
        var ch = ctxEl.children[ci];
        if (ch && ch.tagName === 'BUTTON') items.push(ch);
      }
      ctxEl.style.transform = '';
      ctxEl.style.opacity = '';
      var rect = ctxEl.getBoundingClientRect();
      var w = Math.max(120, Math.round(rect.width || ctxEl.offsetWidth || 200));
      var h = Math.max(48, Math.round(rect.height || ctxEl.offsetHeight || 160));

      // Reset optical canvas key because #ctxMenu content height varies per target
      opticsCanvas._lgmOpticsKey = '';
      drawOpticsOnCanvas(opticsCanvas, w, h, 20);
      ctxEl.style.transformOrigin = 'top left';

      sim.destroy();
      sim = createSimAdapter(1, true);
      sim.setOpen(true, items.length, 1, 80, w, 6);
      sim.setPillTarget(false, 0, 34, 0);
      ctrl.onTick(0.016);
      wakeController(ctrl);
    }

    ctxEl.addEventListener('pointerover', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn || btn.parentNode !== ctxEl) return;
      var tone = btn.classList.contains('danger') ? 1 : (btn.classList.contains('accent') ? 2 : 0);
      sim.setPillTarget(true, btn.offsetTop, btn.offsetHeight, tone);
      wakeController(ctrl);
    });

    ctxEl.addEventListener('pointerleave', function () {
      sim.setPillTarget(false, 0, 34, 0);
      wakeController(ctrl);
    });

    var ctxMo = new MutationObserver(function () {
      if (mutatingSelf) return;
      if (!ctxEl.hidden) {
        onCtxOpened();
      } else {
        sim.setOpen(false, 0, 1, 80, 180, 6);
        ctxEl.style.transform = '';
        ctxEl.style.opacity = '';
      }
    });
    ctxMo.observe(ctxEl, { attributes: true, attributeFilter: ['hidden'], childList: true });

    var ctrl = {
      el: ctxEl,
      refreshOptics: function () {
        opticsCanvas._lgmOpticsKey = '';
        if (!ctxEl.hidden) {
          drawOpticsOnCanvas(opticsCanvas, ctxEl.offsetWidth, ctxEl.offsetHeight, 20);
        }
      },
      isUsingWasm: function () { return sim.usingWasm; },
      onTick: function (dt) {
        if (ctxEl.hidden) return false;
        var res = sim.step(dt);
        var fr = res.frame;

        ctxEl.style.opacity = fr[2].toFixed(3);
        ctxEl.style.transform =
          'translate3d(0,' + fr[5].toFixed(2) + 'px,0) scale(' + fr[3].toFixed(4) + ',' + fr[4].toFixed(4) + ')';

        pillEl.style.opacity = fr[14].toFixed(3);
        pillEl.style.height = fr[13].toFixed(1) + 'px';
        pillEl.style.transform =
          'translate3d(0,' + fr[12].toFixed(2) + 'px,0) scale(' + fr[15].toFixed(4) + ',' + fr[16].toFixed(4) + ')';
        stylePillColor(pillEl, fr[17], res.pillAccent);

        var maxItems = Math.min(items.length, 48);
        for (var i = 0; i < maxItems; i++) {
          var op = fr[24 + i * 2];
          var ty = fr[24 + i * 2 + 1];
          items[i].style.opacity = op.toFixed(3);
          items[i].style.transform = ty > 0.05 || ty < -0.05 ? ('translate3d(0,' + ty.toFixed(2) + 'px,0)') : '';
        }
        return res.moving;
      }
    };

    ctxController = ctrl;
    return ctrl;
  }

  /* ==================== Reusable Stretch Liquid Glass Action Menu ==================== */
  var actionMenus = new WeakMap();

  function attachActionMenu(triggerEl, opts) {
    if (!triggerEl) return null;
    if (actionMenus.has(triggerEl)) return actionMenus.get(triggerEl);

    var o = opts || {};
    var itemsCfg = Array.isArray(o.items) ? o.items : [];
    var align = o.align || 'center';
    var forceSide = o.forceSide || 'bottom'; // 'bottom' | 'top' | 'auto'
    var sideOffset = typeof o.sideOffset === 'number' ? o.sideOffset : 10;
    var onSelect = typeof o.onSelect === 'function' ? o.onSelect : null;

    var wrap = (triggerEl.closest && triggerEl.closest('.lgm-wrap')) || triggerEl;
    triggerEl.setAttribute('data-lg-skip', 'true');
    triggerEl.setAttribute('aria-haspopup', 'menu');
    triggerEl.setAttribute('aria-expanded', 'false');

    var portal = document.createElement('div');
    portal.className = 'lgm-portal';
    portal.hidden = true;

    var neckSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    neckSvg.setAttribute('class', 'lgm-neck');
    neckSvg.setAttribute('aria-hidden', 'true');
    var neckPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    neckSvg.appendChild(neckPath);

    var panel = document.createElement('div');
    panel.className = 'lgm-panel';
    panel.setAttribute('role', 'menu');

    var opticsCanvas = document.createElement('canvas');
    opticsCanvas.className = 'lgm-optics';
    opticsCanvas.setAttribute('aria-hidden', 'true');

    var listEl = document.createElement('div');
    listEl.className = 'lgm-list';

    var pillEl = document.createElement('div');
    pillEl.className = 'lgm-pill';
    pillEl.setAttribute('aria-hidden', 'true');
    listEl.appendChild(pillEl);

    panel.appendChild(listEl);
    panel.appendChild(opticsCanvas);
    portal.appendChild(neckSvg);
    portal.appendChild(panel);
    document.body.appendChild(portal);

    var sim = createSimAdapter(0, true); // LeiBox stretch/gooey dropdown mode
    var itemButtons = [];
    var isOpen = false;
    var activeIdx = -1;
    var dirSign = forceSide === 'top' ? -1 : 1;

    function movePillToIndex(idx) {
      activeIdx = idx;
      if (idx < 0 || idx >= itemButtons.length) {
        sim.setPillTarget(false, 0, 36, 0);
        wakeController(ctrl);
        return;
      }
      var btn = itemButtons[idx];
      var tone = btn.classList.contains('is-danger') ? 1 : (btn.classList.contains('is-accent') ? 2 : 0);
      sim.setPillTarget(true, btn.offsetTop, btn.offsetHeight, tone);
      wakeController(ctrl);
    }

    function buildItems() {
      while (listEl.lastChild && listEl.lastChild !== pillEl) {
        listEl.removeChild(listEl.lastChild);
      }
      itemButtons = [];
      for (var i = 0; i < itemsCfg.length; i++) {
        var it = itemsCfg[i];
        if (!it) continue;
        if (it.separator) {
          var sep = document.createElement('div');
          sep.className = 'lgm-sep';
          listEl.appendChild(sep);
          continue;
        }
        (function (cfg, btnIdx) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('data-lg-skip', 'true');
          btn.setAttribute('role', 'menuitem');
          btn.className = 'lgm-item' + (cfg.danger ? ' is-danger' : '') + (cfg.accent ? ' is-accent' : '') + (cfg.disabled ? ' is-disabled' : '');
          btn.disabled = !!cfg.disabled;
          if (cfg.value !== undefined) btn.setAttribute('data-action-value', String(cfg.value));

          var txt = document.createElement('span');
          txt.className = 'lgm-item-text';
          txt.textContent = String(cfg.label || '');
          btn.appendChild(txt);

          btn.addEventListener('pointerenter', function () {
            if (!btn.disabled) movePillToIndex(btnIdx);
          });
          btn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (btn.disabled) return;
            closeMenu(true);
            if (globalScope.DpSoundFx && typeof globalScope.DpSoundFx.playClick === 'function') {
              try { globalScope.DpSoundFx.playClick(); } catch (e) {}
            }
            if (onSelect) onSelect(cfg.value, cfg);
          });
          listEl.appendChild(btn);
          itemButtons.push(btn);
        })(it, itemButtons.length);
      }
    }

    function positionPortal() {
      var rect = triggerEl.getBoundingClientRect();
      var minW = Math.max(rect.width, o.minWidth || 152);
      panel.style.minWidth = Math.round(minW) + 'px';

      portal.hidden = false;
      panel.style.transform = 'none';
      var pRect = panel.getBoundingClientRect();
      var pw = Math.max(minW, pRect.width || minW);
      var ph = Math.max(44, pRect.height || 156);

      if (forceSide === 'bottom') {
        dirSign = 1;
      } else if (forceSide === 'top') {
        dirSign = -1;
      } else {
        var spaceBelow = window.innerHeight - rect.bottom - 12;
        var spaceAbove = rect.top - 12;
        dirSign = (spaceBelow < ph + sideOffset && spaceAbove > spaceBelow) ? -1 : 1;
      }

      var top = dirSign > 0
        ? (rect.bottom + sideOffset)
        : (rect.top - ph - sideOffset);
      top = clamp(top, 8, Math.max(8, window.innerHeight - ph - 8));

      var left;
      if (align === 'end') left = rect.right - pw;
      else if (align === 'start') left = rect.left;
      else left = rect.left + (rect.width - pw) * 0.5;
      left = clamp(left, 8, Math.max(8, window.innerWidth - pw - 8));

      portal.style.left = Math.round(left) + 'px';
      portal.style.top = Math.round(top) + 'px';

      var originX = clamp(rect.left + rect.width * 0.5 - left, 24, pw - 24);
      panel.style.transformOrigin = Math.round(originX) + 'px ' + (dirSign > 0 ? 'top' : 'bottom');

      var neckSpan = sideOffset + 8;
      neckSvg.style.left = Math.round(originX) + 'px';
      neckSvg.setAttribute('width', String(Math.round(pw)));
      neckSvg.setAttribute('height', String(Math.round(neckSpan)));
      neckSvg.style.width = Math.round(pw) + 'px';
      neckSvg.style.height = Math.round(neckSpan) + 'px';
      if (dirSign > 0) {
        neckSvg.style.top = (-sideOffset - 4) + 'px';
        neckSvg.style.bottom = 'auto';
      } else {
        neckSvg.style.top = 'auto';
        neckSvg.style.bottom = (-sideOffset - 4) + 'px';
      }

      drawOpticsOnCanvas(opticsCanvas, pw, ph, 20);
      return { tw: rect.width, pw: pw };
    }

    function openMenu() {
      if (triggerEl.disabled || isOpen) return;
      if (openSelectCtrl && openSelectCtrl !== ctrl) {
        openSelectCtrl.close(false);
      }
      isOpen = true;
      openSelectCtrl = ctrl;
      triggerEl.setAttribute('aria-expanded', 'true');
      buildItems();
      var dims = positionPortal();
      sim.setOpen(true, itemButtons.length, dirSign, dims.tw, dims.pw, sideOffset);
      movePillToIndex(-1);
      wakeController(ctrl);
    }

    function closeMenu(returnFocus) {
      if (!isOpen) return;
      isOpen = false;
      if (openSelectCtrl === ctrl) openSelectCtrl = null;
      triggerEl.setAttribute('aria-expanded', 'false');
      sim.setOpen(false, itemButtons.length, dirSign, triggerEl.offsetWidth || 84, panel.offsetWidth || 160, sideOffset);
      wakeController(ctrl);
      if (returnFocus) {
        try { triggerEl.focus({ preventScroll: true }); } catch (e) {}
      }
    }

    triggerEl.addEventListener('pointerenter', function () {
      if (triggerEl.disabled) return;
      sim.setTriggerPointer(true, false);
      wakeController(ctrl);
    });
    triggerEl.addEventListener('pointerleave', function () {
      sim.setTriggerPointer(false, false);
      wakeController(ctrl);
    });
    triggerEl.addEventListener('pointerdown', function (ev) {
      if (triggerEl.disabled || ev.button !== 0) return;
      sim.setTriggerPointer(true, true);
      wakeController(ctrl);
    });
    triggerEl.addEventListener('pointerup', function () {
      sim.setTriggerPointer(true, false);
      wakeController(ctrl);
    });
    triggerEl.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (isOpen) closeMenu(false);
      else openMenu();
    });
    triggerEl.addEventListener('keydown', function (ev) {
      if (triggerEl.disabled) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (!isOpen) {
          openMenu();
          movePillToIndex(0);
        } else if (ev.key === 'Enter' || ev.key === ' ') {
          if (activeIdx >= 0 && itemButtons[activeIdx]) itemButtons[activeIdx].click();
          else closeMenu(true);
        } else if (itemButtons.length) {
          var delta = ev.key === 'ArrowDown' ? 1 : -1;
          var next = activeIdx < 0 ? 0 : (activeIdx + delta + itemButtons.length) % itemButtons.length;
          movePillToIndex(next);
        }
      } else if (ev.key === 'Escape' && isOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu(true);
      } else if (ev.key === 'Tab' && isOpen) {
        closeMenu(false);
      }
    });

    listEl.addEventListener('pointerleave', function () {
      movePillToIndex(-1);
    });

    var ctrl = {
      wrap: wrap,
      trigger: triggerEl,
      portal: portal,
      panel: panel,
      isOpen: function () { return isOpen; },
      open: openMenu,
      close: closeMenu,
      refreshOptics: function () {
        opticsCanvas._lgmOpticsKey = '';
        if (!portal.hidden) {
          drawOpticsOnCanvas(opticsCanvas, panel.offsetWidth, panel.offsetHeight, 20);
        }
      },
      isUsingWasm: function () { return sim.usingWasm; },
      onTick: function (dt) {
        var res = sim.step(dt);
        var fr = res.frame;

        triggerEl.style.setProperty('--lgm-trig-sx', fr[8].toFixed(4));
        triggerEl.style.setProperty('--lgm-trig-sy', fr[9].toFixed(4));
        triggerEl.style.setProperty('--lgm-trig-ty', fr[10].toFixed(2) + 'px');
        triggerEl.style.setProperty('--lgm-caret-deg', fr[11].toFixed(1) + 'deg');

        var visible = fr[23] > 0.5;
        if (!visible) {
          portal.hidden = true;
          neckSvg.style.opacity = '0';
        } else {
          portal.hidden = false;
          panel.style.opacity = fr[2].toFixed(3);
          panel.style.transform =
            'translate3d(0,' + fr[5].toFixed(2) + 'px,0) scale(' + fr[3].toFixed(4) + ',' + fr[4].toFixed(4) + ')';
          panel.style.borderRadius = fr[7].toFixed(1) + 'px';
          if (fr[6] > 0.15) listEl.style.filter = 'blur(' + fr[6].toFixed(2) + 'px)';
          else listEl.style.filter = '';

          var neckAlpha = isOpen ? fr[18] : 0;
          if (neckAlpha > 0.02) {
            var svgW = Number(neckSvg.getAttribute('width')) || 160;
            var svgH = Number(neckSvg.getAttribute('height')) || 18;
            var cx = svgW * 0.5;
            var topHw = fr[19], midHw = fr[20], botHw = fr[21];
            var y0 = dirSign > 0 ? 0 : svgH;
            var y1 = dirSign > 0 ? svgH : 0;
            var ym = svgH * 0.5;
            var dPath =
              'M ' + (cx - topHw).toFixed(1) + ' ' + y0.toFixed(1) +
              ' C ' + (cx - midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx - midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx - botHw).toFixed(1) + ' ' + y1.toFixed(1) +
              ' L ' + (cx + botHw).toFixed(1) + ' ' + y1.toFixed(1) +
              ' C ' + (cx + midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx + midHw).toFixed(1) + ' ' + ym.toFixed(1) + ', ' + (cx + topHw).toFixed(1) + ' ' + y0.toFixed(1) +
              ' Z';
            neckPath.setAttribute('d', dPath);
            neckSvg.style.opacity = neckAlpha.toFixed(3);
          } else {
            neckSvg.style.opacity = '0';
          }

          pillEl.style.opacity = fr[14].toFixed(3);
          pillEl.style.height = fr[13].toFixed(1) + 'px';
          pillEl.style.transform =
            'translate3d(0,' + fr[12].toFixed(2) + 'px,0) scale(' + fr[15].toFixed(4) + ',' + fr[16].toFixed(4) + ')';
          stylePillColor(pillEl, fr[17], res.pillAccent);

          var maxItems = Math.min(itemButtons.length, 48);
          for (var i = 0; i < maxItems; i++) {
            var itemOp = fr[24 + i * 2];
            var itemTy = fr[24 + i * 2 + 1];
            var ib = itemButtons[i];
            if (!ib.disabled) ib.style.opacity = itemOp.toFixed(3);
            ib.style.transform = itemTy > 0.05 || itemTy < -0.05 ? ('translate3d(0,' + itemTy.toFixed(2) + 'px,0)') : '';
          }
        }
        return res.moving;
      }
    };

    actionMenus.set(triggerEl, ctrl);
    allSelectControllers.add(ctrl);
    return ctrl;
  }

  /* ==================== Global Dismiss, Scroll & Theme Listeners ==================== */
  document.addEventListener('pointerdown', function (ev) {
    if (!openSelectCtrl) return;
    if (openSelectCtrl.wrap.contains(ev.target) || openSelectCtrl.portal.contains(ev.target)) return;
    openSelectCtrl.close(false);
  }, true);

  window.addEventListener('resize', function () {
    if (openSelectCtrl) openSelectCtrl.close(false);
  });

  window.addEventListener('scroll', function (ev) {
    if (!openSelectCtrl) return;
    if (openSelectCtrl.portal.contains(ev.target)) return;
    openSelectCtrl.close(false);
  }, true);

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && openSelectCtrl) {
      openSelectCtrl.close(true);
    }
  });

  // Invalidate SDF optical bezel cache whenever user toggles Dark / Light theme
  var themeMo = new MutationObserver(function () {
    opticsCache.clear();
    allSelectControllers.forEach(function (c) { c.refreshOptics(); });
    if (ctxController) ctxController.refreshOptics();
  });
  themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* ==================== Auto-Enhance Curated Pilot Dropdown Targets ==================== */
  var PILOT_SELECTS = [
    { id: 'selTagSort',   size: 'sm', shape: 'pill',    align: 'start', sideOffset: 8 },
    { id: 'setTheme',     size: 'md', shape: 'rounded', align: 'end',   sideOffset: 8 },
    { id: 'setLogoStyle', size: 'md', shape: 'rounded', align: 'end',   sideOffset: 8 },
    { id: 'setSyntax',    size: 'md', shape: 'rounded', align: 'end',   sideOffset: 8 },
    { id: 'laySize',      size: 'sm', shape: 'rounded', align: 'start', sideOffset: 8 },
    { id: 'layTpl',       size: 'sm', shape: 'rounded', align: 'start', sideOffset: 8 },
    { id: 'teLayTpl',     size: 'md', shape: 'rounded', align: 'start', sideOffset: 8, fill: true },
    { id: 'teLaySize',    size: 'md', shape: 'rounded', align: 'start', sideOffset: 8, fill: true }
  ];

  function enhancePilotTargets() {
    var count = 0;
    for (var i = 0; i < PILOT_SELECTS.length; i++) {
      var cfg = PILOT_SELECTS[i];
      var el = document.getElementById(cfg.id);
      if (el && el.tagName === 'SELECT') {
        enhanceSelect(el, cfg);
        count++;
      }
    }
    var ctx = document.getElementById('ctxMenu');
    if (ctx) {
      enhanceContextMenu(ctx);
      count++;
    }
    return count;
  }

  function boot() {
    enhancePilotTargets();
    // Retry once after DOM ready in case layout shell injects synchronously slightly later
    setTimeout(enhancePilotTargets, 0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  globalScope.LiquidGlassDropdown = {
    enhanceSelect: enhanceSelect,
    attachActionMenu: attachActionMenu,
    enhanceContextMenu: enhanceContextMenu,
    enhancePilotTargets: enhancePilotTargets,
    closeAll: function () { if (openSelectCtrl) openSelectCtrl.close(false); },
    getStats: function () {
      var wasmCount = 0;
      allSelectControllers.forEach(function (c) { if (c.isUsingWasm()) wasmCount++; });
      var wasmApi = globalScope.GlassMenuWasm;
      return {
        enhancedSelects: allSelectControllers.size,
        contextMenuEnhanced: !!ctxController,
        activeWasmSims: wasmCount + (ctxController && ctxController.isUsingWasm() ? 1 : 0),
        wasmInfo: wasmApi && typeof wasmApi.getEngineInfo === 'function' ? wasmApi.getEngineInfo() : null
      };
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
