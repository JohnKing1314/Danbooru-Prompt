/* Danbooru Prompt V2.2 · Optical Material Pack & Uniform Frosted Glass Controller */
(function () {
  'use strict';

  var PACK_KEY = 'pg_glass_pack';
  var STRENGTH_KEY = 'pg_glass_strength';
  var VALID_PACKS = { glacial: true, washi: true, prism: true };
  var VALID_STRENGTHS = { balanced: true, solid: true };
  var IS_FILE_EPHEMERAL = (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:');

  function readStorage(key, fallback) {
    if (IS_FILE_EPHEMERAL) return fallback;
    try {
      var v = localStorage.getItem(key);
      return v || fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeStorage(key, val) {
    if (IS_FILE_EPHEMERAL) return;
    try {
      localStorage.setItem(key, val);
    } catch (e) {}
  }

  function normalizePack(p) {
    return VALID_PACKS[p] ? p : 'glacial';
  }

  function normalizeStrength(s) {
    return VALID_STRENGTHS[s] ? s : 'balanced';
  }

  function syncPackUI(pack) {
    var sel = document.getElementById('setGlassPack');
    if (sel && sel.value !== pack) sel.value = pack;
    var cards = document.querySelectorAll('.glass-pack-card[data-pack]');
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('active', cards[i].getAttribute('data-pack') === pack);
    }
  }

  function syncStrengthUI(strength) {
    var sel = document.getElementById('setGlassStrength');
    if (sel && sel.value !== strength) sel.value = strength;
  }

  function applyGlassPack(pack, skipPersist) {
    var v = normalizePack(pack);
    document.documentElement.setAttribute('data-glass-pack', v);
    writeStorage(PACK_KEY, v);
    syncPackUI(v);
    if (!skipPersist && typeof window.persistStateAndSettingsNow === 'function') {
      window.persistStateAndSettingsNow();
    }
    return v;
  }

  function applyGlassStrength(strength, skipPersist) {
    var v = normalizeStrength(strength);
    document.documentElement.setAttribute('data-glass-strength', v);
    writeStorage(STRENGTH_KEY, v);
    syncStrengthUI(v);
    if (!skipPersist && typeof window.persistStateAndSettingsNow === 'function') {
      window.persistStateAndSettingsNow();
    }
    return v;
  }

  window.applyGlassPack = applyGlassPack;
  window.applyGlassStrength = applyGlassStrength;
  window.syncGlassPackUI = function (pack) { syncPackUI(normalizePack(pack || window.getCurrentGlassPack())); };
  window.getCurrentGlassPack = function () {
    return normalizePack(document.documentElement.getAttribute('data-glass-pack') || readStorage(PACK_KEY, 'glacial'));
  };
  window.getCurrentGlassStrength = function () {
    return normalizeStrength(document.documentElement.getAttribute('data-glass-strength') || readStorage(STRENGTH_KEY, 'balanced'));
  };

  // Apply immediately to prevent theme flash on load
  applyGlassPack(readStorage(PACK_KEY, 'glacial'), true);
  applyGlassStrength(readStorage(STRENGTH_KEY, 'balanced'), true);

  function bindControls() {
    syncPackUI(window.getCurrentGlassPack());
    syncStrengthUI(window.getCurrentGlassStrength());

    var selPack = document.getElementById('setGlassPack');
    if (selPack && !selPack._glassBound) {
      selPack._glassBound = true;
      selPack.addEventListener('change', function (e) {
        applyGlassPack(e.target.value, false);
      });
    }

    var selStr = document.getElementById('setGlassStrength');
    if (selStr && !selStr._glassBound) {
      selStr._glassBound = true;
      selStr.addEventListener('change', function (e) {
        applyGlassStrength(e.target.value, false);
      });
    }

    var swatchWrap = document.getElementById('glassPackSwatches');
    if (swatchWrap && !swatchWrap._glassBound) {
      swatchWrap._glassBound = true;
      swatchWrap.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.glass-pack-card[data-pack]') : null;
        if (!btn) return;
        applyGlassPack(btn.getAttribute('data-pack'), false);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls);
  } else {
    bindControls();
  }
})();
