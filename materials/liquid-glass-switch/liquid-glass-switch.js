/* ==========================================================================
   Danbooru Prompt · Liquid Glass Switch Runtime
   Connects the Rust WebAssembly analytical refraction & spring physics kernel
   (window.GlassSwitchWasm) with progressive enhancement for native checkboxes
   and .dp-switch toggles. Supports click, pointer press swell, smooth drag,
   flick velocity snap, keyboard toggle, and full Canvas2D/JS fallback.
   ========================================================================== */
(function (globalScope) {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (globalScope.LiquidGlassSwitch) return;

  var METRICS = (globalScope.GlassSwitchWasm && globalScope.GlassSwitchWasm.METRICS) || {
    TRACK_W: 137,
    TRACK_H: 60,
    KNOB_W: 81,
    KNOB_H: 51,
    PAD: 4.5,
    TRAVEL: 47,
    MARGIN_X: 38,
    MARGIN_TOP: 34,
    MARGIN_BOT: 44,
    DESIGN_W: 213,
    DESIGN_H: 138
  };

  var SIZE_HEIGHTS = {
    xs: 18,
    sm: 20,
    md: 26,
    lg: 34
  };

  var FLICK_SPEED_PX_MS = 0.11;
  var FLICK_WINDOW_MS = 80;
  var DRAG_START_PX = 3;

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

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function parseHexRgb(hex) {
    var s = String(hex || '#3291FF').trim();
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var n = parseInt(h.slice(0, 6), 16);
      if (isFinite(n)) return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    return [50, 145, 255];
  }

  /* ==================== JS + Canvas2D Fallback (mirrors rust/glass-switch-wasm) ==================== */
  function makeSpring(v) { return { x: v || 0, v: 0, target: v || 0 }; }
  function stepSpring(s, w, z, dt) {
    var a = w * w * (s.target - s.x) - 2 * z * w * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
  }
  function settledSpring(s, ex, ev) {
    return Math.abs(s.target - s.x) < ex && Math.abs(s.v) < ev;
  }

  function createJsFallback(checked, color, lensScale, knobBounce) {
    var p0 = checked ? 1 : 0;
    return {
      checked: !!checked,
      pressed: false,
      dragging: false,
      dragPos: p0,
      rgb: parseHexRgb(color),
      lensScale: lensScale || 1.55,
      knobBounce: typeof knobBounce === 'number' ? knobBounce : 0.30,
      pos: makeSpring(p0),
      press: makeSpring(0)
    };
  }

  function stepJsFallback(sim, dtRaw) {
    var target = sim.dragging ? sim.dragPos : (sim.checked ? 1 : 0);
    sim.pos.target = target;
    if (isReducedMotion()) {
      sim.pos.x = target; sim.pos.v = 0;
      sim.press.x = 0; sim.press.v = 0; sim.press.target = 0;
      return false;
    }
    var dtTotal = clamp(dtRaw || 0, 0, 0.05);
    if (dtTotal > 0) {
      var steps = clamp(Math.ceil(dtTotal / 0.0083333), 1, 6);
      var dt = dtTotal / steps;
      var zeta = clamp(1 - sim.knobBounce, 0.45, 1);
      for (var i = 0; i < steps; i++) {
        if (sim.dragging) stepSpring(sim.pos, 40, 1, dt);
        else stepSpring(sim.pos, 15, zeta, dt);
        var travelling = !sim.dragging && Math.abs(sim.pos.x - target) > 0.08;
        sim.press.target = (sim.pressed || sim.dragging || travelling) ? 1 : 0;
        stepSpring(sim.press, 16, 0.6, dt);
      }
    }
    var moving = sim.pressed || sim.dragging || !settledSpring(sim.pos, 0.0012, 0.0035) || !settledSpring(sim.press, 0.0012, 0.0035);
    if (!moving) {
      sim.pos.x = sim.pos.target; sim.pos.v = 0;
      sim.press.x = 0; sim.press.v = 0;
    }
    return moving;
  }

  function drawPill(ctx, x, y, w, h) {
    var r = Math.min(w, h) * 0.5;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
  }

  function drawJsFallbackCanvas(ctx, sim, w, h, dark) {
    ctx.clearRect(0, 0, w, h);
    var sx = w / METRICS.DESIGN_W;
    var sy = h / METRICS.DESIGN_H;
    var t = clamp((sim.pos.x - 0.06) / 0.88, 0, 1);
    var offRgb = dark ? [52, 53, 59] : [198, 197, 201];
    var tr = Math.round(lerp(offRgb[0], sim.rgb[0], t));
    var tg = Math.round(lerp(offRgb[1], sim.rgb[1], t));
    var tb = Math.round(lerp(offRgb[2], sim.rgb[2], t));

    ctx.save();
    ctx.scale(sx, sy);
    // Track
    drawPill(ctx, METRICS.MARGIN_X, METRICS.MARGIN_TOP, METRICS.TRACK_W, METRICS.TRACK_H);
    ctx.fillStyle = 'rgb(' + tr + ',' + tg + ',' + tb + ')';
    ctx.fill();

    // Swollen glass / resting white pill knob
    var pSize = clamp(sim.press.x, -0.12, 1.15);
    var clear = clamp(sim.press.x, 0, 1);
    var sc = 1 + (sim.lensScale - 1) * pSize;
    var kw = METRICS.KNOB_W * sc;
    var kh = METRICS.KNOB_H * sc;
    var cx = METRICS.MARGIN_X + METRICS.PAD + METRICS.KNOB_W * 0.5 + clamp(sim.pos.x, -0.08, 1.08) * METRICS.TRAVEL;
    var cy = METRICS.MARGIN_TOP + METRICS.TRACK_H * 0.5;

    ctx.shadowColor = dark ? ('rgba(0,0,0,' + (0.20 + 0.25 * clear).toFixed(2) + ')') : ('rgba(15,23,42,' + (0.10 + 0.14 * clear).toFixed(2) + ')');
    ctx.shadowBlur = 4 + 14 * clear;
    ctx.shadowOffsetY = 2 + 8 * clear;

    drawPill(ctx, cx - kw * 0.5, cy - kh * 0.5, kw, kh);
    if (clear > 0.05) {
      var g = ctx.createLinearGradient(cx, cy - kh * 0.5, cx, cy + kh * 0.5);
      var whiteA = 1 - clear * 0.72;
      g.addColorStop(0, 'rgba(255,255,255,' + Math.min(1, whiteA + 0.22).toFixed(3) + ')');
      g.addColorStop(0.5, 'rgba(240,247,255,' + (whiteA * 0.65).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,255,255,' + Math.min(1, whiteA + 0.14).toFixed(3) + ')');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 + 0.35 * clear).toFixed(3) + ')';
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    ctx.restore();
  }

  /* ==================== Shared RAF Scheduler (Zero Idle CPU) ==================== */
  var activeSwitches = new Set();
  var allSwitches = new Set();
  var enhancedInputs = new WeakMap();
  var rafId = 0;
  var lastTs = 0;

  function wakeSwitch(ctrl) {
    activeSwitches.add(ctrl);
    if (!rafId) {
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tickSwitches);
    }
  }

  function tickSwitches(now) {
    rafId = 0;
    var dt = clamp((now - lastTs) / 1000, 0.001, 0.05);
    lastTs = now;
    activeSwitches.forEach(function (ctrl) {
      if (!ctrl.onTick(dt)) {
        activeSwitches.delete(ctrl);
      }
    });
    if (activeSwitches.size > 0) {
      rafId = window.requestAnimationFrame(tickSwitches);
    }
  }

  var nativeCheckedDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');

  /* ==================== Progressive Checkbox -> Liquid Glass Switch Enhancer ==================== */
  function enhanceCheckbox(inputEl, opts) {
    if (!inputEl || inputEl.tagName !== 'INPUT' || inputEl.type !== 'checkbox') return null;
    if (enhancedInputs.has(inputEl)) return enhancedInputs.get(inputEl);

    var o = opts || {};
    var sizeKey = o.size || 'md';
    var trackH = SIZE_HEIGHTS[sizeKey] || SIZE_HEIGHTS.md;
    var unit = trackH / METRICS.TRACK_H;
    var trackW = METRICS.TRACK_W * unit;
    var canvasCssW = METRICS.DESIGN_W * unit;
    var canvasCssH = METRICS.DESIGN_H * unit;
    var offLeft = -METRICS.MARGIN_X * unit;
    var offTop = -METRICS.MARGIN_TOP * unit;
    var travelCss = METRICS.TRAVEL * unit;

    var color = o.color || '#3291FF';
    var lensScale = typeof o.lensScale === 'number' ? o.lensScale : 1.55;
    var refraction = typeof o.refraction === 'number' ? o.refraction : 26;
    var knobBounce = typeof o.knobBounce === 'number' ? o.knobBounce : 0.30;

    // Render pixel resolution capped cleanly for sub-millisecond Rust refraction
    var dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    var pxW = Math.max(48, Math.min(260, Math.round(canvasCssW * dpr)));
    var pxH = Math.max(32, Math.min(180, Math.round(canvasCssH * dpr)));

    var ctrlEl = document.createElement('span');
    ctrlEl.className = 'lgs-control lgs-size-' + sizeKey + (inputEl.disabled ? ' is-disabled' : '');
    ctrlEl.setAttribute('role', 'switch');
    ctrlEl.setAttribute('tabindex', inputEl.disabled ? '-1' : '0');
    ctrlEl.setAttribute('aria-checked', inputEl.checked ? 'true' : 'false');
    if (inputEl.id) ctrlEl.setAttribute('data-lgs-for', inputEl.id);
    ctrlEl.style.width = trackW.toFixed(2) + 'px';
    ctrlEl.style.height = trackH.toFixed(2) + 'px';

    var canvas = document.createElement('canvas');
    canvas.className = 'lgs-canvas';
    canvas.width = pxW;
    canvas.height = pxH;
    canvas.style.width = canvasCssW.toFixed(2) + 'px';
    canvas.style.height = canvasCssH.toFixed(2) + 'px';
    canvas.style.left = offLeft.toFixed(2) + 'px';
    canvas.style.top = offTop.toFixed(2) + 'px';
    canvas.setAttribute('aria-hidden', 'true');
    ctrlEl.appendChild(canvas);

    // Mount beside native checkbox without breaking <label> or .dp-switch structure
    var dpParent = inputEl.closest ? inputEl.closest('.dp-switch') : null;
    if (dpParent) {
      dpParent.classList.add('lgs-replaces-dp');
      dpParent.appendChild(ctrlEl);
    } else {
      inputEl.parentNode.insertBefore(ctrlEl, inputEl.nextSibling);
      var lbl = inputEl.closest ? inputEl.closest('label') : null;
      if (lbl) lbl.classList.add('lgs-host-label');
    }

    inputEl.classList.add('lgs-native-hidden');
    inputEl.setAttribute('aria-hidden', 'true');
    inputEl.tabIndex = -1;

    var ctx2d = canvas.getContext('2d');
    var reuseRgba = new Uint8ClampedArray(pxW * pxH * 4);
    var imgData = ctx2d ? ctx2d.createImageData(pxW, pxH) : null;
    var jsSim = createJsFallback(inputEl.checked, color, lensScale, knobBounce);
    var wasmHandle = -1;
    var wasmGen = -1;
    var usingWasm = false;
    var suppressNativeChange = false;

    function ensureWasm() {
      var wasm = globalScope.GlassSwitchWasm;
      if (!wasm || typeof wasm.createSwitch !== 'function') {
        wasmHandle = -1;
        usingWasm = false;
        return false;
      }
      var curGen = typeof wasm.getGeneration === 'function' ? wasm.getGeneration() : 0;
      if (wasmHandle >= 0 && wasmGen === curGen) {
        usingWasm = true;
        return true;
      }
      wasmHandle = wasm.createSwitch({
        checked: inputEl.checked,
        color: color,
        lensScale: lensScale,
        refraction: refraction,
        knobBounce: knobBounce,
        reducedMotion: isReducedMotion()
      });
      if (wasmHandle >= 0) {
        wasmGen = typeof wasm.getGeneration === 'function' ? wasm.getGeneration() : 0;
        usingWasm = true;
        return true;
      }
      usingWasm = false;
      return false;
    }

    function syncSimChecked(val, immediate) {
      jsSim.checked = !!val;
      jsSim.dragging = false;
      if (immediate) {
        jsSim.pos.x = val ? 1 : 0; jsSim.pos.v = 0; jsSim.pos.target = jsSim.pos.x;
        jsSim.press.x = 0; jsSim.press.v = 0; jsSim.press.target = 0;
      }
      if (ensureWasm()) {
        if (!globalScope.GlassSwitchWasm.setChecked(wasmHandle, val, immediate)) {
          wasmHandle = -1;
          usingWasm = false;
        }
      }
    }

    function syncSimPointer(pressed, dragging, dragPos, lnx, lny) {
      jsSim.pressed = !!pressed;
      jsSim.dragging = !!dragging;
      jsSim.dragPos = clamp(dragPos, 0, 1);
      if (ensureWasm()) {
        if (!globalScope.GlassSwitchWasm.setPointer(wasmHandle, pressed, dragging, dragPos, lnx, lny)) {
          wasmHandle = -1;
          usingWasm = false;
        }
      }
    }

    function renderFrame(dt) {
      if (!ctx2d) return false;
      var dark = isDarkTheme();
      if (ensureWasm()) {
        var res = globalScope.GlassSwitchWasm.stepAndRender(wasmHandle, dt, pxW, pxH, dark, reuseRgba);
        if (res && res.rgba && imgData) {
          reuseRgba = res.rgba;
          imgData.data.set(res.rgba);
          ctx2d.putImageData(imgData, 0, 0);
          canvas.setAttribute('data-lgs-engine', 'rust-wasm');
          ctrlEl.classList.toggle('is-active', res.moving);
          return res.moving;
        }
        wasmHandle = -1;
        usingWasm = false;
      }
      var moving = stepJsFallback(jsSim, dt);
      drawJsFallbackCanvas(ctx2d, jsSim, pxW, pxH, dark);
      canvas.setAttribute('data-lgs-engine', 'js-fallback');
      ctrlEl.classList.toggle('is-active', moving);
      return moving;
    }

    function commitChecked(nextVal, triggerEvents) {
      var next = !!nextVal;
      var prev = !!inputEl.checked;
      if (nativeCheckedDesc && nativeCheckedDesc.set) {
        nativeCheckedDesc.set.call(inputEl, next);
      } else {
        inputEl.checked = next;
      }
      ctrlEl.setAttribute('aria-checked', next ? 'true' : 'false');
      syncSimChecked(next, false);
      wakeSwitch(ctrl);

      if (triggerEvents && next !== prev) {
        suppressNativeChange = true;
        try {
          inputEl.dispatchEvent(new Event('input', { bubbles: true }));
          inputEl.dispatchEvent(new Event('change', { bubbles: true }));
        } finally {
          suppressNativeChange = false;
        }
        var muteHost = inputEl.closest ? inputEl.closest('[data-sfx="mute-toggle"]') : null;
        if (!muteHost && globalScope.DpSoundFx && typeof globalScope.DpSoundFx.playClick === 'function') {
          try { globalScope.DpSoundFx.playClick(); } catch (e) {}
        }
      }
    }

    // Pointer press, drag & flick velocity tracking (exact LeiBox Switch.tsx mechanics)
    var dragState = null;

    function normPointer(ev) {
      var r = ctrlEl.getBoundingClientRect();
      var nx = r.width > 0 ? clamp((ev.clientX - r.left) / r.width, 0, 1) : 0.5;
      var ny = r.height > 0 ? clamp((ev.clientY - r.top) / r.height, 0, 1) : 0.35;
      return [nx, ny];
    }

    ctrlEl.addEventListener('pointerdown', function (ev) {
      if (inputEl.disabled || ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      try { ctrlEl.setPointerCapture(ev.pointerId); } catch (e) {}
      var np = normPointer(ev);
      var startPos = inputEl.checked ? 1 : 0;
      dragState = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startPos: startPos,
        curPos: startPos,
        moved: false,
        trail: [{ t: performance.now(), x: ev.clientX }]
      };
      syncSimPointer(true, false, startPos, np[0], np[1]);
      wakeSwitch(ctrl);
    });

    ctrlEl.addEventListener('pointermove', function (ev) {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      var dx = ev.clientX - dragState.startX;
      var now = performance.now();
      dragState.trail.push({ t: now, x: ev.clientX });
      while (dragState.trail.length > 2 && now - dragState.trail[0].t > FLICK_WINDOW_MS * 2) {
        dragState.trail.shift();
      }
      if (!dragState.moved && Math.abs(dx) >= DRAG_START_PX) {
        dragState.moved = true;
      }
      var np = normPointer(ev);
      if (dragState.moved) {
        dragState.curPos = clamp(dragState.startPos + dx / Math.max(8, travelCss), 0, 1);
        syncSimPointer(true, true, dragState.curPos, np[0], np[1]);
      } else {
        syncSimPointer(true, false, dragState.startPos, np[0], np[1]);
      }
      wakeSwitch(ctrl);
    });

    function finishPointer(ev, cancelled) {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      var d = dragState;
      dragState = null;
      try { ctrlEl.releasePointerCapture(ev.pointerId); } catch (e) {}
      var np = normPointer(ev);
      syncSimPointer(false, false, d.curPos, np[0], np[1]);

      if (cancelled) {
        syncSimChecked(inputEl.checked, false);
        wakeSwitch(ctrl);
        return;
      }

      var nextChecked;
      if (!d.moved) {
        nextChecked = !inputEl.checked;
      } else {
        // Compute flick velocity over sliding 80ms trail
        var now = performance.now();
        var ref = d.trail[0];
        for (var i = d.trail.length - 1; i >= 0; i--) {
          if (now - d.trail[i].t >= FLICK_WINDOW_MS) {
            ref = d.trail[i];
            break;
          }
        }
        var last = d.trail[d.trail.length - 1];
        var dtMs = last.t - ref.t;
        var speed = dtMs > 4 ? (last.x - ref.x) / dtMs : 0;
        if (Math.abs(speed) >= FLICK_SPEED_PX_MS) {
          nextChecked = speed > 0;
        } else {
          nextChecked = d.curPos > 0.5;
        }
      }
      commitChecked(nextChecked, true);
    }

    ctrlEl.addEventListener('pointerup', function (ev) { finishPointer(ev, false); });
    ctrlEl.addEventListener('pointercancel', function (ev) { finishPointer(ev, true); });

    // Prevent wrapping <label> from triggering a duplicate toggle when clicking switch directly
    ctrlEl.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    });

    ctrlEl.addEventListener('keydown', function (ev) {
      if (inputEl.disabled) return;
      if (ev.key === ' ' || ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        commitChecked(!inputEl.checked, true);
      }
    });

    // Listen for clicks on the wrapping <label> text or external change events
    inputEl.addEventListener('change', function () {
      if (suppressNativeChange) return;
      var val = !!inputEl.checked;
      ctrlEl.setAttribute('aria-checked', val ? 'true' : 'false');
      syncSimChecked(val, false);
      wakeSwitch(ctrl);
    });

    // Two-way programmatic inputEl.checked interception
    try {
      if (nativeCheckedDesc && nativeCheckedDesc.get && nativeCheckedDesc.set) {
        Object.defineProperty(inputEl, 'checked', {
          configurable: true,
          get: function () { return nativeCheckedDesc.get.call(this); },
          set: function (v) {
            var next = !!v;
            var prev = !!nativeCheckedDesc.get.call(this);
            nativeCheckedDesc.set.call(this, next);
            ctrlEl.setAttribute('aria-checked', next ? 'true' : 'false');
            if (next !== prev || jsSim.checked !== next) {
              var visible = ctrlEl.offsetParent !== null;
              syncSimChecked(next, !visible);
              if (visible) wakeSwitch(ctrl);
              else renderFrame(0);
            }
          }
        });
      }
    } catch (e) {}

    // Observe disabled attribute changes
    var attrMo = new MutationObserver(function () {
      var dis = !!inputEl.disabled;
      ctrlEl.classList.toggle('is-disabled', dis);
      ctrlEl.setAttribute('tabindex', dis ? '-1' : '0');
    });
    attrMo.observe(inputEl, { attributes: true, attributeFilter: ['disabled'] });

    var ctrl = {
      inputEl: inputEl,
      el: ctrlEl,
      canvas: canvas,
      isUsingWasm: function () { return usingWasm; },
      repaint: function () { renderFrame(0); },
      onTick: function (dt) { return renderFrame(dt); },
      destroy: function () {
        activeSwitches.delete(ctrl);
        allSwitches.delete(ctrl);
        attrMo.disconnect();
        if (wasmHandle >= 0 && globalScope.GlassSwitchWasm) {
          globalScope.GlassSwitchWasm.destroySwitch(wasmHandle);
          wasmHandle = -1;
        }
      }
    };

    enhancedInputs.set(inputEl, ctrl);
    allSwitches.add(ctrl);
    renderFrame(0);
    return ctrl;
  }

  /* ==================== Theme Change Reactivity ==================== */
  var themeMo = new MutationObserver(function () {
    allSwitches.forEach(function (c) { c.repaint(); });
  });
  themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* ==================== Curated Semantic Switch Targets ==================== */
  var PILOT_SWITCHES = [
    // Settings modal core switches (md = 26px height, LeiBox signature proportions)
    { id: 'chkZh',                      size: 'md', color: '#3291FF' },
    { id: 'chkShowNsfw',                size: 'md', color: '#ff2d55' },
    { id: 'setSoundFx',                 size: 'md', color: '#34c759' },
    { id: 'setAutoTr',                  size: 'md', color: '#3291FF' },
    // Main right sidebar always-visible mode toggles (sm = 20px height)
    { id: 'chkOrder',                   size: 'sm', color: '#3291FF' },
    { id: 'chkMossMode',                size: 'sm', color: '#ff9500' },
    // High-frequency feature modals (AI / Translate / Parse / Random Settings)
    { id: 'aiOnline',                   size: 'sm', color: '#34c759' },
    { id: 'transOnline',                size: 'sm', color: '#3291FF' },
    { id: 'transForce',                 size: 'sm', color: '#ff9500' },
    { id: 'parseShowZh',                size: 'sm', color: '#3291FF' },
    { id: 'parseAutoTr',                size: 'sm', color: '#34c759' },
    { id: 'rsCharStripOutfitOnNsfwChk', size: 'sm', color: '#ff2d55' },
    { id: 'rsRandWeightChk',            size: 'sm', color: '#ff9500' }
  ];

  function pickDynamicColor(inputEl) {
    var txt = (inputEl.parentNode && inputEl.parentNode.textContent) ? inputEl.parentNode.textContent.toLowerCase() : '';
    if (txt.indexOf('nsfw') >= 0 || txt.indexOf('限制') >= 0) return '#ff2d55';
    if (txt.indexOf('角色') >= 0 || txt.indexOf('画质') >= 0) return '#3291FF';
    if (txt.indexOf('风格') >= 0 || txt.indexOf('画师') >= 0) return '#ff9500';
    return '#34c759';
  }

  function enhanceDynamicContainers() {
    // Cleanup detached controls from previously re-rendered dynamic containers
    allSwitches.forEach(function (c) {
      if (!document.contains(c.inputEl)) c.destroy();
    });
    var randBar = document.getElementById('randSwitchBar');
    if (randBar) {
      var randInputs = randBar.querySelectorAll('input[type="checkbox"][data-rand-sw]');
      for (var i = 0; i < randInputs.length; i++) {
        enhanceCheckbox(randInputs[i], { size: 'xs', color: pickDynamicColor(randInputs[i]) });
      }
    }
    var rsBody = document.getElementById('rsSwitchesBody');
    if (rsBody) {
      var rsInputs = rsBody.querySelectorAll('input[type="checkbox"][data-rs-sw-field="enabled"]');
      for (var j = 0; j < rsInputs.length; j++) {
        enhanceCheckbox(rsInputs[j], { size: 'xs', color: pickDynamicColor(rsInputs[j]) });
      }
    }
  }

  var observedDynamic = new WeakSet();
  function watchDynamicContainers() {
    var ids = ['randSwitchBar', 'rsSwitchesBody'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (!el || observedDynamic.has(el)) continue;
      observedDynamic.add(el);
      var mo = new MutationObserver(enhanceDynamicContainers);
      mo.observe(el, { childList: true, subtree: true });
    }
  }

  function enhancePilotTargets() {
    var count = 0;
    for (var i = 0; i < PILOT_SWITCHES.length; i++) {
      var cfg = PILOT_SWITCHES[i];
      var el = document.getElementById(cfg.id);
      if (el && el.tagName === 'INPUT' && el.type === 'checkbox') {
        enhanceCheckbox(el, cfg);
        count++;
      }
    }
    watchDynamicContainers();
    enhanceDynamicContainers();
    return count;
  }

  function boot() {
    enhancePilotTargets();
    setTimeout(enhancePilotTargets, 0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  globalScope.LiquidGlassSwitch = {
    enhanceCheckbox: enhanceCheckbox,
    enhancePilotTargets: enhancePilotTargets,
    getStats: function () {
      var wasmCount = 0;
      allSwitches.forEach(function (c) { if (c.isUsingWasm()) wasmCount++; });
      var wasmApi = globalScope.GlassSwitchWasm;
      return {
        enhancedSwitches: allSwitches.size,
        activeWasmSwitches: wasmCount,
        wasmInfo: wasmApi && typeof wasmApi.getEngineInfo === 'function' ? wasmApi.getEngineInfo() : null
      };
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
