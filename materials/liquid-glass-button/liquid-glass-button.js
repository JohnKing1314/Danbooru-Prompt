/* ==========================================================================
   Danbooru Prompt · Liquid Glass Button Physics & Specular Core
   Single shared damped-spring + rubber-band pull + pointer light engine.
   Zero idle CPU cost: animation loop sleeps completely when springs settle.
   Parameters inspired by LeiBox / liquid-glass (MIT).
   ========================================================================== */
(function (globalScope) {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (globalScope.LiquidGlassButton) return;

  var SPRINGS = {
    press:  { omega: 16, zeta: 0.60 },
    hoverX: { omega: 17, zeta: 0.42 },
    hoverY: { omega: 12, zeta: 0.34 },
    pull:   { omega: 15, zeta: 0.44 }
  };

  var HOVER_SCALE = 1.04;
  var PRESS_SCALE = 1.08;
  var MAX_GROW_PX = 6;
  var PULSE_SEC = 0.16;
  var PULL_RESISTANCE = 0.55;

  var reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function isReducedMotion() {
    return !!(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function makeSpring(val) {
    return { x: val || 0, v: 0, target: val || 0 };
  }

  function stepSpring(s, cfg, dt) {
    var f = cfg.omega * cfg.omega * (s.target - s.x) - 2 * cfg.zeta * cfg.omega * s.v;
    s.v += f * dt;
    s.x += s.v * dt;
  }

  function springSettled(s) {
    return Math.abs(s.target - s.x) < 0.0008 && Math.abs(s.v) < 0.002;
  }

  function rubberBand(offset, limit, resistance) {
    var abs = Math.abs(offset);
    if (abs === 0 || limit <= 0) return 0;
    var r = resistance || PULL_RESISTANCE;
    var damped = (abs * r * limit) / (abs * r + limit);
    return offset < 0 ? -damped : damped;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  var stateMap = new WeakMap();
  var activeSet = new Set();
  var rafId = 0;
  var lastTs = 0;
  var pressedEl = null;
  var totalEnhanced = 0;

  function getBtnHost(target) {
    if (!target || typeof target.closest !== 'function') return null;
    return target.closest('[data-lg-btn]');
  }

  function isDisabled(el) {
    return !!(el.disabled || el.getAttribute('aria-disabled') === 'true');
  }

  function getOrCreateState(el) {
    var st = stateMap.get(el);
    if (st) return st;
    st = {
      el: el,
      hovered: false,
      pressed: false,
      pulseUntil: 0,
      pointerId: null,
      downX: 0,
      downY: 0,
      width: 0,
      height: 0,
      px: 50,
      py: 35,
      lightMix: 0,
      lightTarget: 0,
      glow: 0,
      glowTarget: 0,
      press: makeSpring(0),
      hoverX: makeSpring(1),
      hoverY: makeSpring(1),
      pullX: makeSpring(0),
      pullY: makeSpring(0),
      stretchX: 1,
      stretchY: 1
    };
    stateMap.set(el, st);
    totalEnhanced++;
    return st;
  }

  function measureSize(st) {
    var rect = st.el.getBoundingClientRect();
    st.width = Math.max(16, rect.width || 64);
    st.height = Math.max(16, rect.height || 36);
    return rect;
  }

  function computeScaleTargets(st, nowSec) {
    var pulsing = nowSec < st.pulseUntil;
    var activePress = st.pressed || pulsing;
    var w = st.width || 80;
    var h = st.height || 36;
    var maxSx = 1 + Math.min(MAX_GROW_PX / w, PRESS_SCALE - 1);
    var maxSy = 1 + Math.min(MAX_GROW_PX / h, PRESS_SCALE - 1);
    var hoverSx = 1 + Math.min((MAX_GROW_PX * 0.65) / w, HOVER_SCALE - 1);
    var hoverSy = 1 + Math.min((MAX_GROW_PX * 0.65) / h, HOVER_SCALE - 1);

    if (activePress) {
      st.press.target = 1;
      st.hoverX.target = maxSx;
      st.hoverY.target = maxSy;
    } else if (st.hovered) {
      st.press.target = 0.25;
      st.hoverX.target = hoverSx;
      st.hoverY.target = hoverSy;
    } else {
      st.press.target = 0;
      st.hoverX.target = 1;
      st.hoverY.target = 1;
    }
  }

  function applyVars(st) {
    var style = st.el.style;
    var sx = st.hoverX.x * st.stretchX;
    var sy = st.hoverY.x * st.stretchY;
    style.setProperty('--lg-tx', st.pullX.x.toFixed(2) + 'px');
    style.setProperty('--lg-ty', st.pullY.x.toFixed(2) + 'px');
    style.setProperty('--lg-sx', sx.toFixed(4));
    style.setProperty('--lg-sy', sy.toFixed(4));
    style.setProperty('--lg-px', st.px.toFixed(1) + '%');
    style.setProperty('--lg-py', st.py.toFixed(1) + '%');
    style.setProperty('--lg-light-mix', st.lightMix.toFixed(3));
    style.setProperty('--lg-press', clamp(st.press.x, 0, 1.3).toFixed(3));
    style.setProperty('--lg-glow', clamp(st.glow, 0, 1.5).toFixed(3));
  }

  function resetVars(st) {
    var style = st.el.style;
    style.setProperty('--lg-tx', '0px');
    style.setProperty('--lg-ty', '0px');
    style.setProperty('--lg-sx', '1');
    style.setProperty('--lg-sy', '1');
    style.setProperty('--lg-light-mix', '0');
    style.setProperty('--lg-press', '0');
    style.setProperty('--lg-glow', '0');
  }

  var TOAST_SPRINGS = {
    lift:   { omega: 19, zeta: 0.68 },
    scaleX: { omega: 20, zeta: 0.56 },
    scaleY: { omega: 16, zeta: 0.52 }
  };

  var toastMap = new WeakMap();
  var activeToasts = new Set();

  function getOrCreateToastState(el) {
    var st = toastMap.get(el);
    if (st) return st;
    st = {
      el: el,
      visible: false,
      lift: makeSpring(16),
      scaleX: makeSpring(0.94),
      scaleY: makeSpring(0.94),
      px: 20,
      py: 26,
      shimmerEnd: 0,
      shimmerStart: 0,
      lightMix: 0,
      lightTarget: 0,
      glow: 0,
      glowTarget: 0
    };
    toastMap.set(el, st);
    return st;
  }

  function applyToastVars(st) {
    var style = st.el.style;
    style.setProperty('--lg-tx', '0px');
    style.setProperty('--lg-ty', st.lift.x.toFixed(2) + 'px');
    style.setProperty('--lg-sx', clamp(st.scaleX.x, 0.82, 1.12).toFixed(4));
    style.setProperty('--lg-sy', clamp(st.scaleY.x, 0.82, 1.12).toFixed(4));
    style.setProperty('--lg-px', st.px.toFixed(1) + '%');
    style.setProperty('--lg-py', st.py.toFixed(1) + '%');
    style.setProperty('--lg-light-mix', clamp(st.lightMix, 0, 1.2).toFixed(3));
    style.setProperty('--lg-glow', clamp(st.glow, 0, 1.4).toFixed(3));
  }

  function wakeToast(st) {
    if (isReducedMotion()) {
      st.lift.x = 0; st.lift.v = 0; st.lift.target = 0;
      st.scaleX.x = 1; st.scaleX.v = 0; st.scaleX.target = 1;
      st.scaleY.x = 1; st.scaleY.v = 0; st.scaleY.target = 1;
      st.lightMix = st.visible ? 0.5 : 0;
      st.glow = 0;
      applyToastVars(st);
      return;
    }
    activeToasts.add(st);
    if (!rafId) {
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function pulseToast(el, wasVisible) {
    if (!el) return;
    var st = getOrCreateToastState(el);
    var nowSec = performance.now() / 1000;
    st.visible = true;
    st.lift.target = 0;
    st.scaleX.target = 1;
    st.scaleY.target = 1;
    st.lightTarget = 0.65;
    st.glow = 1.0;
    st.glowTarget = 0;
    st.shimmerStart = nowSec;
    st.shimmerEnd = nowSec + 0.58;
    st.px = 14;
    if (wasVisible) {
      // Elastic liquid nudge when consecutive notifications update the same pill
      st.scaleX.v += 1.35;
      st.scaleY.v -= 0.72;
      st.lift.v -= 48;
    } else {
      st.lift.x = 18;
      st.lift.v = -24;
      st.scaleX.x = 0.90;
      st.scaleX.v = 0.85;
      st.scaleY.x = 0.88;
      st.scaleY.v = 0.65;
    }
    applyToastVars(st);
    wakeToast(st);
  }

  function hideToast(el) {
    if (!el) return;
    var st = toastMap.get(el);
    if (!st) return;
    st.visible = false;
    st.lift.target = 14;
    st.scaleX.target = 0.95;
    st.scaleY.target = 0.94;
    st.lightTarget = 0;
    st.glowTarget = 0;
    wakeToast(st);
  }

  function wake(st) {
    if (isReducedMotion()) {
      resetVars(st);
      return;
    }
    activeSet.add(st);
    if (!rafId) {
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function tick(ts) {
    rafId = 0;
    var rawDt = (ts - lastTs) / 1000;
    lastTs = ts;
    var dt = clamp(rawDt, 0.001, 0.04);
    var nowSec = ts / 1000;

    activeSet.forEach(function (st) {
      if (!st.el.isConnected) {
        activeSet.delete(st);
        return;
      }

      computeScaleTargets(st, nowSec);

      // Sub-step physics if frame delta is slightly large for spring stability
      var steps = dt > 0.018 ? 2 : 1;
      var subDt = dt / steps;
      for (var i = 0; i < steps; i++) {
        stepSpring(st.press, SPRINGS.press, subDt);
        stepSpring(st.hoverX, SPRINGS.hoverX, subDt);
        stepSpring(st.hoverY, SPRINGS.hoverY, subDt);
        stepSpring(st.pullX, SPRINGS.pull, subDt);
        stepSpring(st.pullY, SPRINGS.pull, subDt);
      }

      // Compute volume-preserving gel stretch along pull vector
      var dx = st.pullX.x;
      var dy = st.pullY.x;
      var dist = Math.hypot(dx, dy);
      if (dist > 0.25) {
        var maxStretch = Math.max(st.width, st.height) <= 72 ? 0.16 : 0.10;
        var amount = clamp(dist * 0.012, 0, maxStretch);
        var ax = Math.abs(dx) / dist;
        var ay = Math.abs(dy) / dist;
        var sx = 1 + amount * (ax - ay * 0.5);
        var sy = 1 + amount * (ay - ax * 0.5);
        var area = Math.sqrt(Math.max(0.5, sx * sy));
        st.stretchX = sx / area;
        st.stretchY = sy / area;
      } else {
        st.stretchX = 1;
        st.stretchY = 1;
      }

      // Smooth specular light mix & press glow fade
      var lightSpeed = st.lightTarget > st.lightMix ? 14 : 8;
      st.lightMix += (st.lightTarget - st.lightMix) * Math.min(1, lightSpeed * dt);

      var glowTarget = (st.pressed || nowSec < st.pulseUntil) ? 1 : 0;
      var glowSpeed = glowTarget > st.glow ? 32 : 5.5;
      st.glow += (glowTarget - st.glow) * Math.min(1, glowSpeed * dt);

      applyVars(st);

      var settled = !st.hovered &&
        !st.pressed &&
        nowSec >= st.pulseUntil &&
        springSettled(st.press) &&
        springSettled(st.hoverX) &&
        springSettled(st.hoverY) &&
        springSettled(st.pullX) &&
        springSettled(st.pullY) &&
        Math.abs(st.lightTarget - st.lightMix) < 0.005 &&
        st.glow < 0.005;

      if (settled) {
        st.press.x = 0; st.press.v = 0;
        st.hoverX.x = 1; st.hoverX.v = 0;
        st.hoverY.x = 1; st.hoverY.v = 0;
        st.pullX.x = 0; st.pullX.v = 0;
        st.pullY.x = 0; st.pullY.v = 0;
        st.stretchX = 1; st.stretchY = 1;
        st.lightMix = 0; st.glow = 0;
        resetVars(st);
        activeSet.delete(st);
      }
    });

    activeToasts.forEach(function (tst) {
      if (!tst.el.isConnected) {
        activeToasts.delete(tst);
        return;
      }
      var tSteps = dt > 0.018 ? 2 : 1;
      var tSubDt = dt / tSteps;
      for (var ti = 0; ti < tSteps; ti++) {
        stepSpring(tst.lift, TOAST_SPRINGS.lift, tSubDt);
        stepSpring(tst.scaleX, TOAST_SPRINGS.scaleX, tSubDt);
        stepSpring(tst.scaleY, TOAST_SPRINGS.scaleY, tSubDt);
      }

      if (nowSec < tst.shimmerEnd && tst.shimmerEnd > tst.shimmerStart) {
        var u = clamp((nowSec - tst.shimmerStart) / (tst.shimmerEnd - tst.shimmerStart), 0, 1);
        var eased = 1 - Math.pow(1 - u, 3);
        tst.px = 14 + eased * 72;
      }

      var lSpd = tst.lightTarget > tst.lightMix ? 10 : 6;
      tst.lightMix += (tst.lightTarget - tst.lightMix) * Math.min(1, lSpd * dt);
      tst.glow += (tst.glowTarget - tst.glow) * Math.min(1, 5.2 * dt);

      applyToastVars(tst);

      var tSettled = nowSec >= tst.shimmerEnd &&
        springSettled(tst.lift) &&
        springSettled(tst.scaleX) &&
        springSettled(tst.scaleY) &&
        Math.abs(tst.lightTarget - tst.lightMix) < 0.005 &&
        tst.glow < 0.005;

      if (tSettled) {
        tst.lift.x = tst.lift.target; tst.lift.v = 0;
        tst.scaleX.x = tst.scaleX.target; tst.scaleX.v = 0;
        tst.scaleY.x = tst.scaleY.target; tst.scaleY.v = 0;
        tst.lightMix = tst.lightTarget;
        tst.glow = 0;
        applyToastVars(tst);
        activeToasts.delete(tst);
      }
    });

    if (activeSet.size > 0 || activeToasts.size > 0) {
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function updatePointerCoords(st, clientX, clientY) {
    var rect = measureSize(st);
    st.px = clamp(((clientX - rect.left) / st.width) * 100, 0, 100);
    st.py = clamp(((clientY - rect.top) / st.height) * 100, 0, 100);
  }

  // ===== Global delegated pointer listeners (passive, never blocks native label/file inputs) =====
  document.addEventListener('pointerover', function (e) {
    var el = getBtnHost(e.target);
    if (!el || isDisabled(el)) return;
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;
    var st = getOrCreateState(el);
    st.hovered = true;
    st.lightTarget = 1;
    updatePointerCoords(st, e.clientX, e.clientY);
    wake(st);
  }, { passive: true });

  document.addEventListener('pointerout', function (e) {
    var el = getBtnHost(e.target);
    if (!el) return;
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;
    var st = stateMap.get(el);
    if (!st) return;
    st.hovered = false;
    if (!st.pressed) {
      st.lightTarget = 0;
    }
    wake(st);
  }, { passive: true });

  document.addEventListener('pointermove', function (e) {
    if (pressedEl) {
      var pst = stateMap.get(pressedEl);
      if (pst && pst.pressed && (pst.pointerId === null || pst.pointerId === e.pointerId)) {
        updatePointerCoords(pst, e.clientX, e.clientY);
        var allowPull = pressedEl.getAttribute('data-lg-pull') !== 'false';
        if (allowPull) {
          var maxDim = Math.max(pst.width || 64, pst.height || 36);
          var reach = maxDim <= 72
            ? (4 + maxDim * 0.08)
            : Math.min(10, 3 + maxDim * 0.04);
          var dx = e.clientX - pst.downX;
          var dy = e.clientY - pst.downY;
          pst.pullX.target = rubberBand(dx, reach, PULL_RESISTANCE);
          pst.pullY.target = rubberBand(dy, reach, PULL_RESISTANCE);
        }
        wake(pst);
      }
    }

    var el = getBtnHost(e.target);
    if (!el || el === pressedEl || isDisabled(el)) return;
    var st = getOrCreateState(el);
    if (!st.hovered) {
      st.hovered = true;
      st.lightTarget = 1;
    }
    updatePointerCoords(st, e.clientX, e.clientY);
    wake(st);
  }, { passive: true });

  document.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    var el = getBtnHost(e.target);
    if (!el || isDisabled(el)) return;
    var st = getOrCreateState(el);
    st.pressed = true;
    st.hovered = true;
    st.pointerId = e.pointerId;
    st.downX = e.clientX;
    st.downY = e.clientY;
    st.lightTarget = 1;
    st.pulseUntil = (performance.now() / 1000) + PULSE_SEC;
    st.hoverX.v += 0.35;
    st.hoverY.v += 0.25;
    updatePointerCoords(st, e.clientX, e.clientY);
    pressedEl = el;
    wake(st);
  }, { passive: true });

  function releasePressed() {
    if (!pressedEl) return;
    var st = stateMap.get(pressedEl);
    pressedEl = null;
    if (!st) return;
    st.pressed = false;
    st.pointerId = null;
    st.pullX.target = 0;
    st.pullY.target = 0;
    if (!st.hovered) {
      st.lightTarget = 0;
    }
    wake(st);
  }

  window.addEventListener('pointerup', releasePressed, { passive: true });
  window.addEventListener('pointercancel', releasePressed, { passive: true });
  window.addEventListener('blur', releasePressed, { passive: true });

  function enhance(el, opts) {
    if (!el || !el.setAttribute) return el;
    var cfg = opts || {};
    var material = cfg.material === 'tinted' ? 'tinted' : 'clear';
    el.setAttribute('data-lg-btn', material);
    el.setAttribute('data-lg-material', material);
    if (cfg.tone) el.setAttribute('data-lg-tone', String(cfg.tone));
    if (cfg.size) el.setAttribute('data-lg-size', String(cfg.size));
    if (cfg.shape) el.setAttribute('data-lg-shape', String(cfg.shape));
    if (cfg.pull === false) el.setAttribute('data-lg-pull', 'false');
    return el;
  }

  function enhanceAll(selectorOrRoot, opts) {
    var nodes = [];
    if (typeof selectorOrRoot === 'string') {
      nodes = document.querySelectorAll(selectorOrRoot);
    } else if (selectorOrRoot && selectorOrRoot.querySelectorAll) {
      nodes = selectorOrRoot.querySelectorAll('button, .btn');
    }
    for (var i = 0; i < nodes.length; i++) enhance(nodes[i], opts);
    return nodes.length;
  }

  // ===== Automatic unified enhancement for all toolbar-triggered modals (static & dynamic buttons) =====
  var TOOLBAR_MODAL_IDS = [
    'modalTagDedup',
    'modalChangelog',
    'modalSettings',
    'modalAI',
    'modalTrans',
    'modalParse',
    'modalTomato',
    'modalImg',
    'modalRandom',
    'modalRandomSettings',
    'modalTpl',
    'modalPreset',
    'modalHistory',
    'modalSaves',
    'modalHelp'
  ];

  function shouldSkipAutoEnhance(btn) {
    if (!btn || btn.tagName !== 'BUTTON') return true;
    if (btn.hasAttribute('data-lg-btn') || btn.hasAttribute('data-lg-skip')) return true;
    var cl = btn.classList;
    if (cl.contains('dp-pixel-switch') || cl.contains('gt-clear-btn') || cl.contains('chip') || cl.contains('tag-chip')) {
      return true;
    }
    return false;
  }

  function classifyAndEnhanceButton(btn) {
    if (shouldSkipAutoEnhance(btn)) return;
    var cl = btn.classList;
    if (cl.contains('close') && cl.contains('icon')) {
      enhance(btn, { material: 'clear', pull: false });
      return;
    }
    if (cl.contains('danger')) {
      enhance(btn, { material: 'tinted', tone: 'rose', size: cl.contains('mini') ? 'sm' : '' });
      return;
    }
    if (cl.contains('primary') || cl.contains('primary-act')) {
      enhance(btn, { material: 'tinted', tone: 'sky', size: cl.contains('mini') ? 'sm' : '' });
      return;
    }
    if (cl.contains('gt-swap-btn')) {
      enhance(btn, { material: 'clear', pull: false });
      return;
    }
    if (cl.contains('mini')) {
      enhance(btn, { material: 'clear', size: 'sm' });
      return;
    }
    enhance(btn, { material: 'clear' });
  }

  function enhanceModalTree(rootEl) {
    if (!rootEl || !rootEl.querySelectorAll) return;
    if (rootEl.tagName === 'BUTTON') {
      classifyAndEnhanceButton(rootEl);
      return;
    }
    var btns = rootEl.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      classifyAndEnhanceButton(btns[i]);
    }
  }

  var observedModals = new WeakSet();
  function attachToolbarModalEnhancers() {
    for (var i = 0; i < TOOLBAR_MODAL_IDS.length; i++) {
      var modal = document.getElementById(TOOLBAR_MODAL_IDS[i]);
      if (!modal) continue;
      enhanceModalTree(modal);
      if (observedModals.has(modal) || typeof MutationObserver !== 'function') continue;
      observedModals.add(modal);
      (function (targetModal) {
        var obs = new MutationObserver(function (mutations) {
          for (var m = 0; m < mutations.length; m++) {
            var added = mutations[m].addedNodes;
            for (var k = 0; k < added.length; k++) {
              var node = added[k];
              if (node && node.nodeType === 1) enhanceModalTree(node);
            }
          }
        });
        obs.observe(targetModal, { childList: true, subtree: true });
      })(modal);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachToolbarModalEnhancers);
  } else {
    attachToolbarModalEnhancers();
  }
  window.addEventListener('load', attachToolbarModalEnhancers);

  globalScope.LiquidGlassButton = {
    enhance: enhance,
    enhanceAll: enhanceAll,
    enhanceToolbarModals: attachToolbarModalEnhancers,
    pulseToast: pulseToast,
    hideToast: hideToast,
    getStats: function () {
      return {
        engine: 'liquid-glass-spring-js',
        activeAnimations: activeSet.size + activeToasts.size,
        interactedCount: totalEnhanced,
        reducedMotion: isReducedMotion()
      };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
