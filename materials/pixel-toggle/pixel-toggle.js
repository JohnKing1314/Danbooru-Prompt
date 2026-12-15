/* ==========================================================================
   Pixel Day/Night Theme Toggle Engine (LeiBox Pixel Toggle Adapted)
   Supports WebGL2 transparent frosted-glass refraction shader + Canvas 2D fallback,
   pixel moon/sun particle scatter-reform physics, orbiting light ribbon,
   pointer drag/fling, hover particle repulsion, keyboard switch & Web Audio.
   Compatible with both HTTP server and offline file:// protocol.
   ========================================================================== */
(function (global) {
  'use strict';

  var TRACK_WIDTH = 520;
  var TRACK_HEIGHT = 272;
  var KNOB_SIZE = 240;
  var INSET = 16;
  var TRAVEL = 248;
  var RADIUS = 69;
  var TURN = Math.PI * 2;
  var DAY_ANGLE = 0.5;
  var SLIDE_STIFFNESS = 224;
  var SLIDE_DAMPING = 15.5;
  var SHAPE_STIFFNESS = 420;
  var SHAPE_DAMPING = 24;

  function clamp(value, min, max) {
    if (min === undefined) min = 0;
    if (max === undefined) max = 1;
    return Math.min(max, Math.max(min, value));
  }

  function mix(from, to, fraction) {
    return from + (to - from) * fraction;
  }

  function wrap(value, period) {
    return ((value % period) + period) % period;
  }

  function restAngle(checked) {
    return checked ? DAY_ANGLE : 0;
  }

  function smooth(progress) {
    return progress * progress * (3 - 2 * progress);
  }

  function easeOut(progress) {
    return 1 - Math.pow(1 - progress, 3);
  }

  function parseColor(hex) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16)
    ];
  }

  function blend(a, b, time) {
    return [
      Math.round(mix(a[0], b[0], time)),
      Math.round(mix(a[1], b[1], time)),
      Math.round(mix(a[2], b[2], time))
    ];
  }

  function rgba(color, alpha) {
    if (alpha === undefined) alpha = 1;
    return 'rgba(' + color[0] + ',' + color[1] + ',' + color[2] + ',' + alpha + ')';
  }

  var PALETTE = {
    focus: ['9ec5ff', '5d3609'],
    'track-top': ['090d16', 'dededd'],
    'track-bottom': ['0e1524', 'ebebea'],
    'track-inset': ['02050c', 'bdbdba'],
    'track-light': ['1e2c44', 'ffffff'],
    'track-edge': ['2c3e5e', 'd6d2ca'],
    'track-shadow': ['020612', '8f8c86'],
    'knob-top': ['4c566d', 'ffffff'],
    'knob-bottom': ['242b3d', 'eeede9'],
    'knob-rim': ['dbeafe', 'ffffff'],
    'knob-shadow': ['020612', '7c7b77']
  };
  var PALETTE_ALPHA = {
    'knob-top': [0.56, 0.94],
    'knob-bottom': [0.46, 0.88],
    'knob-rim': [0.30, 0.68],
    'knob-shadow': [0.48, 0.34]
  };
  var SCENE_COLORS = Object.keys(PALETTE).map(function (name) {
    return {
      name: name,
      night: parseColor(PALETTE[name][0]),
      day: parseColor(PALETTE[name][1])
    };
  });

  var MOON_LIGHT = [111, 134, 255];
  var SUN_LIGHT = [255, 168, 46];

  /* Compact optical pixel grids: crisp, unmistakable moon & sun at 65x34px navbar scale */
  function makeCompactMoon() {
    var pixels = [];
    for (var row = -5; row <= 5; row++) {
      for (var col = -5; col <= 5; col++) {
        if (Math.hypot(col, row) > 5.05) continue;
        var cut = Math.hypot(col - 2.55, row + 1.85);
        if (cut > 4.05) {
          pixels.push([col, row, 1]);
        } else if ((col + row) % 2 === 0) {
          pixels.push([col, row, 0.16]);
        }
      }
    }
    return pixels.concat([
      [5, -5, 1],
      [4, -5, 0.48],
      [6, -5, 0.48],
      [5, -6, 0.48],
      [5, -4, 0.48]
    ]);
  }

  function makeCompactSun() {
    var pixels = [];
    for (var row = -2; row <= 2; row++) {
      for (var col = -2; col <= 2; col++) {
        if (Math.hypot(col, row) <= 2.35) {
          pixels.push([col, row, 1]);
        }
      }
    }
    var rays = [
      [0, -4], [0, -5],
      [0, 4], [0, 5],
      [-4, 0], [-5, 0],
      [4, 0], [5, 0],
      [-3, -3], [-4, -4],
      [3, -3], [4, -4],
      [-3, 3], [-4, 4],
      [3, 3], [4, 4]
    ];
    for (var i = 0; i < rays.length; i++) {
      pixels.push([rays[i][0], rays[i][1], 1]);
    }
    return pixels;
  }

  /* Original full-scale LeiBox pixel grids for stage / larger sizes */
  function makeStageMoon() {
    var pixels = [];
    for (var row = -8; row <= 8; row++) {
      for (var col = -8; col <= 8; col++) {
        if (Math.hypot(col, row) > 6.6) continue;
        var cut = Math.hypot(col - 3.3, row + 2.4);
        if (cut > 5.4) pixels.push([col, row, 1]);
        else if ((col + row) % 2 === 0) pixels.push([col, row, 0.15]);
      }
    }
    return pixels.concat([[7, -7, 1], [6, -7, 0.45], [8, -7, 0.45], [7, -8, 0.45], [7, -6, 0.45]]);
  }

  function makeStageSun() {
    var pixels = [];
    for (var row = -3; row <= 3; row++) {
      for (var col = -3; col <= 3; col++) {
        if (Math.hypot(col, row) <= 3.7) pixels.push([col, row, 1]);
      }
    }
    for (var ray = 0; ray < 8; ray++) {
      var angle = ray * Math.PI / 4;
      var distances = ray % 2 ? [5.9, 7.2] : [5.6, 6.6, 7.6];
      for (var d = 0; d < distances.length; d++) {
        pixels.push([Math.round(Math.cos(angle) * distances[d]), Math.round(Math.sin(angle) * distances[d]), 1]);
      }
    }
    return pixels;
  }

  function createPixelParticles(compact) {
    var glyphs = compact
      ? [{ pixels: makeCompactMoon(), size: 12.6, fillRatio: 0.86 }, { pixels: makeCompactSun(), size: 12.6, fillRatio: 0.86 }]
      : [{ pixels: makeStageMoon(), size: 6.85, fillRatio: 0.82 }, { pixels: makeStageSun(), size: 6.85, fillRatio: 0.82 }];
    var particleCount = Math.max(glyphs[0].pixels.length, glyphs[1].pixels.length) + 18;
    var glyphIndex = 0;
    var scatterRadius = compact ? 82 : 74;

    var dots = [];
    for (var k = 0; k < particleCount; k++) {
      var angle = Math.random() * TURN;
      var distance = Math.sqrt(Math.random()) * scatterRadius;
      dots.push({
        scatterX: Math.cos(angle) * distance,
        scatterY: Math.sin(angle) * distance * 0.86,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        tx: 0,
        ty: 0,
        opacity: 0,
        targetOpacity: 0,
        phase: Math.random() * TURN
      });
    }

    function assign(index, immediate) {
      glyphIndex = index;
      var g = glyphs[index];
      var targets = g.pixels.slice();
      for (var i = targets.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = targets[i];
        targets[i] = targets[j];
        targets[j] = tmp;
      }
      for (var idx = 0; idx < dots.length; idx++) {
        var dot = dots[idx];
        var target = targets[idx];
        dot.tx = target ? target[0] * g.size : dot.scatterX;
        dot.ty = target ? target[1] * g.size : dot.scatterY;
        dot.targetOpacity = target ? target[2] : 0;
        if (immediate) {
          dot.x = dot.tx;
          dot.y = dot.ty;
          dot.opacity = dot.targetOpacity;
          dot.vx = 0;
          dot.vy = 0;
        }
      }
    }

    function burst(strength) {
      for (var i = 0; i < dots.length; i++) {
        var dot = dots[i];
        var angle = Math.random() * TURN;
        var spd = (60 + Math.random() * 200) * strength;
        dot.vx += Math.cos(angle) * spd;
        dot.vy += Math.sin(angle) * spd;
      }
    }

    function advance(theme, agitation, pointer, center, dt) {
      var nextGlyph = theme > 0.5 ? 1 : 0;
      if (nextGlyph !== glyphIndex) assign(nextGlyph, false);
      var scatter = Math.max(agitation, clamp(1 - Math.abs(2 * theme - 1) * 1.6));
      var moving = false;
      var repelRadius = compact ? 64 : 49;
      for (var i = 0; i < dots.length; i++) {
        var dot = dots[i];
        dot.phase += dt * 2;
        var tx = mix(dot.tx, dot.scatterX, scatter) + Math.sin(dot.phase) * scatter * 6;
        var ty = mix(dot.ty, dot.scatterY, scatter) + Math.cos(dot.phase * 0.82) * scatter * 6;
        dot.vx += ((tx - dot.x) * 340 - dot.vx * 27) * dt;
        dot.vy += ((ty - dot.y) * 340 - dot.vy * 27) * dt;
        if (pointer) {
          var dx = dot.x - (pointer.x - center.x);
          var dy = dot.y - (pointer.y - center.y);
          var dist = Math.hypot(dx, dy);
          if (dist > 0 && dist < repelRadius) {
            var ratio = dist / repelRadius;
            var force = (1 - ratio * ratio) * 2800 * dt / dist;
            dot.vx += dx * force;
            dot.vy += dy * force;
          }
        }
        dot.x += dot.vx * dt;
        dot.y += dot.vy * dt;
        var op = Math.max(dot.targetOpacity * (1 - scatter * 0.25), scatter * 0.55);
        dot.opacity = mix(dot.opacity, op, Math.min(1, dt * (op > dot.opacity ? 9 : 12)));
        if (!moving) {
          if (
            Math.abs(tx - dot.x) + Math.abs(ty - dot.y) > 0.15 ||
            Math.abs(dot.vx) + Math.abs(dot.vy) > 0.8 ||
            Math.abs(op - dot.opacity) > 0.005
          ) {
            moving = true;
          }
        }
      }
      return { scatter: scatter, moving: moving };
    }

    function draw(ctx, center, theme, scatter, mask) {
      var g = glyphs[glyphIndex];
      var color = mask ? [255, 255, 255] : blend([255, 245, 233], [37, 34, 31], theme);
      if (!mask) ctx.shadowColor = '#fff0d9';
      for (var i = 0; i < dots.length; i++) {
        var dot = dots[i];
        if (dot.opacity < 0.02) continue;
        var spd = clamp(Math.hypot(dot.vx, dot.vy) / 420);
        var h = g.size * g.fillRatio * (1 - spd * 0.32) * (1 - scatter * 0.30);
        if (!mask) ctx.shadowBlur = dot.targetOpacity > 0.9 ? Math.max(0, (1 - 2 * theme) * 4) : 0;
        ctx.fillStyle = rgba(color, dot.opacity * (1 - spd * 0.18));
        ctx.fillRect(center.x + dot.x - h / 2, center.y + dot.y - h / 2, h, h);
      }
    }

    return { assign: assign, advance: advance, draw: draw, burst: burst };
  }

  /* WebGL2 Transparent Frosted-Glass Refraction & Orbiting LED Shader */
  var VERTEX_SHADER = [
    '#version 300 es',
    'void main() {',
    '  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);',
    '  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAGMENT_SHADER = [
    '#version 300 es',
    'precision highp float;',
    'out vec4 color;',
    'uniform vec2 resolution, sceneSize, trackHalf, knobCenter, knobHalf;',
    'uniform float switchScale, theme, angle, impulse, compact, aaWidth;',
    'uniform sampler2D glyph;',
    '',
    'float roundedDistance(vec2 p, vec2 halfSize, float radius) {',
    '  vec2 q = abs(p) - halfSize + radius;',
    '  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;',
    '}',
    '',
    'vec2 roundedNormal(vec2 p, vec2 halfSize, float radius) {',
    '  vec2 q = abs(p) - halfSize + radius;',
    '  vec2 n = max(q, 0.0);',
    '  if (n.x + n.y < 0.001) n = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);',
    '  return normalize(n) * sign(p);',
    '}',
    '',
    'float ledDistance(vec2 p, float radius) {',
    '  vec2 q = p - knobCenter;',
    '  float offset = atan(q.y, q.x) - angle;',
    '  float around = abs(atan(sin(offset), cos(offset)));',
    '  float beyondTip = max(0.0, around - 0.92) * 122.0;',
    '  float across = roundedDistance(q, knobHalf, radius) - mix(7.8, 7.6, compact);',
    '  return length(vec2(beyondTip, across)) - mix(1.8, 4.4, compact);',
    '}',
    '',
    'vec3 illuminate(vec3 base, vec3 hue, float light) {',
    '  vec3 add = base + hue * light;',
    '  vec3 tint = mix(base, hue + 0.035, 1.0 - exp(-light * 1.18));',
    '  return mix(add, tint, theme);',
    '}',
    '',
    'float mask(vec2 relative) {',
    '  vec2 uv = relative / 256.0 + 0.5;',
    '  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;',
    '  return texture(glyph, uv).a;',
    '}',
    '',
    'float frostedMask(vec2 p, float haze, float blurStep) {',
    '  float soft = (mask(p + vec2(blurStep, 0.0)) + mask(p - vec2(blurStep, 0.0))',
    '              + mask(p + vec2(0.0, blurStep)) + mask(p - vec2(0.0, blurStep))) * 0.25;',
    '  return mix(mask(p), soft, haze);',
    '}',
    '',
    'void main() {',
    '  vec2 uv = vec2(gl_FragCoord.x, resolution.y - gl_FragCoord.y) / resolution;',
    '  vec2 p = (uv - 0.5) * sceneSize / switchScale + trackHalf;',
    '  vec2 onTrack = p - trackHalf;',
    '  vec2 onKnob = p - knobCenter;',
    '  float radius = min(69.0, min(knobHalf.x, knobHalf.y) - 1.0);',
    '  float aa = max(0.75, aaWidth);',
    '  vec3 hue = mix(vec3(0.435, 0.525, 1.0), vec3(1.0, 0.659, 0.180), theme);',
    '  float strength = (1.0 + 0.38 * impulse) * mix(1.0, 1.12, compact);',
    '  float led = ledDistance(p, radius);',
    '  float distanceToLight = max(led, 0.0);',
    '  float spill = (0.43 * exp(-distanceToLight / 21.0) + 0.33 * exp(-distanceToLight / 85.0)) * strength;',
    '  float track = roundedDistance(onTrack, trackHalf, 86.0);',
    '  float trackMask = 1.0 - smoothstep(-aa, aa, track);',
    '',
    '  /* Radial soft fade based on track SDF so outer glow is perfectly rounded and never shows canvas edge */',
    '  float maxHaloLogic = 72.0;',
    '  float haloFade = 1.0 - smoothstep(12.0, maxHaloLogic, max(track, 0.0));',
    '  haloFade *= haloFade;',
    '',
    '  /* Outside-track transparent composite: contact shadow + ambient LED halo */',
    '  float shadow = 1.0 - smoothstep(-10.0, 40.0, roundedDistance(onTrack - vec2(0.0, 12.0), trackHalf, 86.0));',
    '  shadow *= mix(0.42, 0.14, theme) * haloFade;',
    '  float sceneLight = max(0.0, spill - 0.025) * mix(0.84, 0.58, theme) * haloFade;',
    '  float glowAlpha = clamp(1.0 - exp(-sceneLight * mix(0.78, 1.02, theme)), 0.0, 0.85);',
    '  vec3 glowPremul = hue * clamp(sceneLight * mix(1.02, 0.88, theme), 0.0, 1.0);',
    '  float outAlpha = clamp(shadow + glowAlpha * (1.0 - shadow), 0.0, 1.0);',
    '  vec3 outPremul = glowPremul;',
    '',
    '  /* Track interior + frosted glass knob */',
    '  vec3 inside = vec3(0.0);',
    '  if (track < aa * 1.4) {',
    '    float floorY = onTrack.y / trackHalf.y;',
    '    float trackWall = smoothstep(-22.0, 0.0, roundedDistance(onTrack - vec2(0.0, 8.0), trackHalf, 86.0));',
    '    vec3 nightFloor = vec3(0.036, 0.052, 0.088) + floorY * 0.011 - trackWall * 0.024;',
    '    vec3 dayFloor = vec3(0.908, 0.908, 0.904) + floorY * 0.006 - trackWall * 0.105;',
    '    vec3 floorColor = mix(nightFloor, dayFloor, theme);',
    '    floorColor = illuminate(floorColor, hue, spill * 0.56);',
    '    float knobShadow = 1.0 - smoothstep(-8.0, 26.0, roundedDistance(onKnob - vec2(0.0, 11.0), knobHalf, radius));',
    '    floorColor *= 1.0 - knobShadow * mix(0.52, 0.14, theme);',
    '    float rimBand = mix(1.5, 6.2, compact);',
    '    float rim = 1.0 - smoothstep(0.0, rimBand, abs(track + mix(0.8, 3.0, compact)));',
    '    vec3 nightRim = vec3(0.11, 0.16, 0.25) * (0.75 + floorY * 0.35);',
    '    vec3 dayRim = mix(vec3(-0.18, -0.19, -0.21), vec3(-0.12, -0.13, -0.15), floorY * 0.5 + 0.5);',
    '    floorColor += rim * mix(nightRim, dayRim, theme);',
    '    inside = floorColor;',
    '',
    '    float knob = roundedDistance(onKnob, knobHalf, radius);',
    '    if (knob < aa * 1.4) {',
    '      float depth = max(-knob, 0.0);',
    '      vec2 normal = roundedNormal(onKnob, knobHalf, radius);',
    '      float bevel = pow(1.0 - clamp(depth / 31.0, 0.0, 1.0), 2.6);',
    '      vec2 throughGlass = onKnob * 0.945 - normal * bevel * mix(47.0, 32.0, compact);',
    '      vec2 fringe = normal * bevel * mix(3.8, 3.0, compact) + onKnob * 0.004;',
    '      float haze = mix(0.06, 0.02, compact) + mix(0.74, 0.62, compact) * bevel;',
    '      float blurStep = mix(4.0, 2.6, compact);',
    '      vec3 pixels = vec3(',
    '        frostedMask(throughGlass - fringe, haze, blurStep),',
    '        frostedMask(throughGlass, haze, blurStep),',
    '        frostedMask(throughGlass + fringe, haze, blurStep)',
    '      );',
    '      float height = onKnob.y / knobHalf.y * 0.5 + 0.5;',
    '      vec3 nightGlass = vec3(0.185, 0.205, 0.255) - height * 0.068;',
    '      vec3 dayGlass = vec3(0.962, 0.960, 0.954) - height * 0.018;',
    '      vec3 glass = mix(nightGlass, dayGlass, theme);',
    '      vec3 ink = mix(vec3(1.0, 0.958, 0.910), vec3(0.145, 0.134, 0.123), theme);',
    '      glass = mix(glass, ink, pixels);',
    '      glass += vec3(1.0, 0.80, 0.58) * frostedMask(throughGlass, 1.0, blurStep) * 0.14 * (1.0 - theme);',
    '      float internal = (exp(-distanceToLight / 28.0) * 0.79 + exp(-distanceToLight / 73.0) * 0.22) * strength;',
    '      float bevelLight = exp(-depth / mix(2.8, 4.8, compact)) * exp(-distanceToLight / 47.0);',
    '      glass = illuminate(glass, hue, internal * mix(1.22, 1.05, theme) + bevelLight * mix(0.96, 0.66, theme));',
    '      float topReflection = max(0.0, dot(normal, normalize(vec2(-0.35, -1.0))));',
    '      glass += topReflection * topReflection * exp(-depth / mix(1.55, 4.0, compact)) * mix(0.48, 0.68, theme);',
    '      glass += topReflection * bevel * mix(0.07, 0.12, theme);',
    '      glass -= max(0.0, -normal.y) * bevel * mix(0.035, 0.018, theme);',
    '      inside = mix(inside, glass, 1.0 - smoothstep(-aa, aa, knob));',
    '    }',
    '',
    '    float nearLed = exp(-distanceToLight / mix(5.5, 8.0, compact)) * 0.36;',
    '    inside = illuminate(inside, hue, nearLed * strength);',
    '    float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
    '    inside += grain * 0.018;',
    '  }',
    '',
    '  float ledMask = 1.0 - smoothstep(-aa * 0.9, aa * 0.9, led);',
    '  vec3 ledCol = mix(hue, vec3(1.0), mix(0.68, 0.42, theme));',
    '',
    '  vec3 finalPremul = mix(outPremul, clamp(inside, 0.0, 1.0), trackMask);',
    '  float finalAlpha = mix(outAlpha, 1.0, trackMask);',
    '  finalPremul = mix(finalPremul, ledCol, ledMask);',
    '  finalAlpha = max(finalAlpha, ledMask);',
    '  color = vec4(clamp(finalPremul, 0.0, 1.0), clamp(finalAlpha, 0.0, 1.0));',
    '}'
  ].join('\n');

  function compileShader(gl, kind, source) {
    var shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    gl.deleteShader(shader);
    return null;
  }

  function createGlassRenderer(canvas, config) {
    var doc = canvas.ownerDocument;
    var maskSize = config.compact ? 128 : 256;
    var maskCanvas = doc.createElement('canvas');
    maskCanvas.width = maskSize;
    maskCanvas.height = maskSize;
    var maskCtx = maskCanvas.getContext('2d');
    var maskScale = maskSize / 256;
    var gl = maskCtx && canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false
    });
    if (!gl) return null;

    var vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    var fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    var program = gl.createProgram();
    if (program && vertex && fragment) {
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
    }
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (program) gl.deleteProgram(program);
      return null;
    }

    var glyphTex = gl.createTexture();
    if (!glyphTex) {
      gl.deleteProgram(program);
      return null;
    }

    var names = [
      'resolution', 'sceneSize', 'trackHalf', 'knobCenter', 'knobHalf',
      'switchScale', 'theme', 'angle', 'impulse', 'compact', 'aaWidth', 'glyph'
    ];
    var uniform = {};
    for (var i = 0; i < names.length; i++) {
      uniform[names[i]] = gl.getUniformLocation(program, names[i]);
    }

    gl.useProgram(program);
    gl.uniform2f(uniform.trackHalf, config.width / 2, config.height / 2);
    gl.uniform1f(uniform.compact, config.compact ? 1 : 0);
    gl.uniform1i(uniform.glyph, 0);
    gl.bindTexture(gl.TEXTURE_2D, glyphTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, maskSize, maskSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    var curSwitchScale = config.scale;
    var maskDirty = true;

    return {
      invalidateMask: function () {
        maskDirty = true;
      },
      resize: function (sceneWidth, sceneHeight, switchScale) {
        if (switchScale) curSwitchScale = switchScale;
        var ratio = Math.min(config.dpr, Math.sqrt(1200000 / Math.max(1, sceneWidth * sceneHeight)));
        canvas.width = Math.max(1, Math.round(sceneWidth * ratio));
        canvas.height = Math.max(1, Math.round(sceneHeight * ratio));
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(uniform.resolution, canvas.width, canvas.height);
        gl.uniform2f(uniform.sceneSize, sceneWidth, sceneHeight);
        gl.uniform1f(uniform.switchScale, curSwitchScale);
        gl.uniform1f(uniform.aaWidth, Math.max(0.75, 1.05 / Math.max(0.01, curSwitchScale * ratio)));
      },
      draw: function (box, theme, phase, impulse, particles, scatter, particlesMoving) {
        if (maskDirty || particlesMoving) {
          maskCtx.setTransform(1, 0, 0, 1, 0, 0);
          maskCtx.clearRect(0, 0, maskSize, maskSize);
          maskCtx.setTransform(maskScale, 0, 0, maskScale, 0, 0);
          particles.draw(maskCtx, { x: 128, y: 128 }, theme, scatter, true);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
          maskDirty = Boolean(particlesMoving);
        }
        gl.uniform2f(uniform.knobCenter, box.x + box.width / 2, box.y + box.height / 2);
        gl.uniform2f(uniform.knobHalf, box.width / 2, box.height / 2);
        gl.uniform1f(uniform.theme, theme);
        gl.uniform1f(uniform.angle, Math.PI / 2 - (phase % 1) * TURN);
        gl.uniform1f(uniform.impulse, impulse);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      destroy: function () {
        gl.deleteTexture(glyphTex);
        gl.deleteProgram(program);
        if (!gl.isContextLost()) {
          var ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        }
      }
    };
  }

  /* Canvas 2D Fallback Ribbon Helpers */
  function roundedOutline(box, radius) {
    var x = box.x, y = box.y, width = box.width, height = box.height;
    var right = x + width, bottom = y + height, cx = x + width / 2, cy = y + height / 2;
    var r = Math.min(radius, width / 2, height / 2);
    var corner = Math.PI * r / 2;
    var horizontal = width - 2 * r;
    var vertical = height - 2 * r;
    var perimeter = 2 * (horizontal + vertical) + 4 * corner;
    var quarter = horizontal / 2 + corner + vertical / 2;
    var opposite = horizontal + 2 * corner + vertical;
    var segments = [];
    var end = 0;

    function line(sx, sy, tx, ty) {
      var len = Math.hypot(tx - sx, ty - sy);
      if (len) {
        end += len;
        segments.push({
          end: end,
          length: len,
          point: function (t) { return [mix(sx, tx, t), mix(sy, ty, t)]; }
        });
      }
    }

    function curve(ox, oy, start) {
      end += corner;
      segments.push({
        end: end,
        length: corner,
        point: function (t) {
          var a = start + t * Math.PI / 2;
          return [ox + Math.cos(a) * r, oy + Math.sin(a) * r];
        }
      });
    }

    line(cx, y, right - r, y);
    curve(right - r, y + r, -Math.PI / 2);
    line(right, y + r, right, bottom - r);
    curve(right - r, bottom - r, 0);
    line(right - r, bottom, x + r, bottom);
    curve(x + r, bottom - r, Math.PI / 2);
    line(x, bottom - r, x, y + r);
    curve(x + r, y + r, Math.PI);
    line(x + r, y, cx, y);

    function point(distance) {
      var at = wrap(distance, perimeter);
      var seg = segments[segments.length - 1];
      for (var i = 0; i < segments.length; i++) {
        if (at <= segments[i].end) {
          seg = segments[i];
          break;
        }
      }
      return seg.point(1 - (seg.end - at) / seg.length);
    }

    function phaseDistance(phase) {
      var turn = wrap(phase, 1) * 4;
      var side = Math.floor(turn);
      var sides = [opposite, quarter, 0, quarter + opposite, opposite];
      return mix(side === 2 ? perimeter : sides[side], sides[side + 1], turn - side);
    }

    return { point: point, phaseDistance: phaseDistance, perimeter: perimeter, center: { x: cx, y: cy } };
  }

  function sampleRibbon(outline, distance, length) {
    var out = [];
    for (var i = 0; i < 49; i++) {
      var fraction = i / 48;
      var at = distance + (fraction - 0.5) * length;
      var pt = outline.point(at);
      var a = outline.point(at - 1);
      var b = outline.point(at + 1);
      var span = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      out.push({
        x: pt[0],
        y: pt[1],
        nx: (b[1] - a[1]) / span,
        ny: (a[0] - b[0]) / span,
        taper: Math.sin(Math.PI * fraction)
      });
    }
    return out;
  }

  function paintRibbon(ctx, samples, opts) {
    var width = opts.width;
    var exponent = opts.exponent;
    var offset = opts.offset || 0;
    var color = opts.color;
    var opacity = opts.opacity === undefined ? 1 : opts.opacity;
    var blur = opts.blur || 0;
    var shape = new Path2D();

    function edgePt(pt, side) {
      var spread = offset + side * width / 2 * Math.pow(pt.taper, exponent);
      return [pt.x + pt.nx * spread, pt.y + pt.ny * spread];
    }

    var start = edgePt(samples[0], 1);
    shape.moveTo(start[0], start[1]);
    for (var i = 0; i < samples.length; i++) {
      var p1 = edgePt(samples[i], 1);
      shape.lineTo(p1[0], p1[1]);
    }
    for (var j = samples.length - 1; j >= 0; j--) {
      var p2 = edgePt(samples[j], -1);
      shape.lineTo(p2[0], p2[1]);
    }
    shape.closePath();

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = rgba(color);
    if (blur) {
      var safeBlur = Math.min(blur, 8);
      ctx.shadowBlur = safeBlur * 1.6;
      ctx.shadowColor = ctx.fillStyle;
    }
    ctx.fill(shape);
    ctx.restore();
  }

  function knobGeometry(position, stretch, press) {
    var overshoot = Math.max(-position, position - 1, 0);
    var impact = Math.min(0.16, overshoot * 1.12);
    var squeeze = 1 - press * 0.055;
    var width = KNOB_SIZE * clamp((1 + stretch - impact) * squeeze, 0.82, 1.19);
    var height = KNOB_SIZE * clamp((1 - stretch * 0.45 + impact * 0.42) * squeeze, 0.85, 1.08);
    var center = INSET + KNOB_SIZE / 2 + clamp(position) * TRAVEL;
    var x = position > 1
      ? TRACK_WIDTH - INSET - width
      : position < 0
        ? INSET
        : clamp(center - width / 2, INSET, TRACK_WIDTH - INSET - width);
    return { x: x, y: (TRACK_HEIGHT - height) / 2, width: width, height: height };
  }

  function mountPixelThemeToggle(host, initialOptions) {
    if (!host) return null;
    var options = Object.assign({
      checked: false,
      sound: true,
      compact: true,
      width: 65,
      height: 34,
      haloPad: 12,
      ariaLabel: '切换浅色或深色主题',
      onCheckedChange: null,
      onTransitionStart: null,
      onTransitionProgress: null,
      onTransitionEnd: null
    }, initialOptions || {});

    var owner = host.ownerDocument;
    var browser = owner.defaultView || global;
    var listeners = [];
    var cleanups = [];
    var destroyed = false;

    function on(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      listeners.push({ target: target, type: type, fn: fn, opts: opts });
    }

    var reducedQuery = browser.matchMedia ? browser.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function reduced() {
      if (typeof options.reducedMotion === 'boolean') return options.reducedMotion;
      return Boolean(reducedQuery && reducedQuery.matches);
    }

    var trackW = Number(options.width) || 65;
    var trackH = Number(options.height) || 34;
    var haloPad = Number(options.haloPad);
    if (!Number.isFinite(haloPad) || haloPad < 0) haloPad = 12;
    var switchScale = trackH / TRACK_HEIGHT;
    var sceneW = trackW + haloPad * 2;
    var sceneH = trackH + haloPad * 2;

    host.innerHTML = '';
    host.classList.add('dp-pixel-toggle-host');
    host.style.setProperty('--pt-w', trackW + 'px');
    host.style.setProperty('--pt-h', trackH + 'px');
    host.style.setProperty('--pt-pad', haloPad + 'px');
    host.style.setProperty('--pt-radius', (86 * switchScale).toFixed(2) + 'px');

    var control = owner.createElement('button');
    control.type = 'button';
    control.className = 'dp-pixel-switch';
    control.setAttribute('role', 'switch');
    control.setAttribute('aria-label', options.ariaLabel);

    var knob = owner.createElement('span');
    knob.className = 'dp-pixel-knob';
    knob.setAttribute('aria-hidden', 'true');

    var canvas2d = owner.createElement('canvas');
    canvas2d.className = 'dp-pixel-effects';
    canvas2d.setAttribute('aria-hidden', 'true');

    control.appendChild(knob);
    control.appendChild(canvas2d);
    host.appendChild(control);

    var dpr = Math.min(3, Math.max(2, (browser.devicePixelRatio || 1) * 1.5));
    var ctx2d = canvas2d.getContext('2d');
    canvas2d.width = Math.round(sceneW * dpr);
    canvas2d.height = Math.round(sceneH * dpr);

    var glassCanvas = owner.createElement('canvas');
    glassCanvas.className = 'dp-pixel-glass';
    glassCanvas.setAttribute('aria-hidden', 'true');

    var glass = createGlassRenderer(glassCanvas, {
      width: TRACK_WIDTH,
      height: TRACK_HEIGHT,
      scale: switchScale,
      dpr: dpr,
      compact: Boolean(options.compact)
    });
    var usingGlass = Boolean(glass);
    var lastFrameArgs = null;
    var previousTheme;

    if (glass) {
      host.prepend(glassCanvas);
      canvas2d.hidden = true;
      host.dataset.glassRenderer = 'webgl2';
      glass.resize(sceneW, sceneH, switchScale);
      on(glassCanvas, 'webglcontextlost', function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        usingGlass = false;
        delete host.dataset.glassRenderer;
        glassCanvas.hidden = true;
        canvas2d.hidden = false;
        if (lastFrameArgs) paint.apply(null, lastFrameArgs);
        lastFrameArgs = null;
      });
      cleanups.push(function () { glass.destroy(); });
    }

    function syncSize() {
      var cw = control.clientWidth;
      var ch = control.clientHeight;
      if (!cw || !ch) return;
      if (Math.abs(cw - trackW) < 0.5 && Math.abs(ch - trackH) < 0.5) return;
      trackW = cw;
      trackH = ch;
      switchScale = Math.min(trackW / TRACK_WIDTH, trackH / TRACK_HEIGHT);
      sceneW = trackW + haloPad * 2;
      sceneH = trackH + haloPad * 2;
      host.style.setProperty('--pt-radius', (86 * switchScale).toFixed(2) + 'px');
      canvas2d.width = Math.round(sceneW * dpr);
      canvas2d.height = Math.round(sceneH * dpr);
      if (usingGlass && glass) {
        glass.resize(sceneW, sceneH, switchScale);
      }
      render();
    }

    if (typeof browser.ResizeObserver === 'function') {
      var ro = new browser.ResizeObserver(syncSize);
      ro.observe(control);
      cleanups.push(function () { ro.disconnect(); });
    }

    var particles = createPixelParticles(Boolean(options.compact));
    var checked = Boolean(options.checked);
    var position = checked ? 1 : 0;
    var theme = position;
    var phase = restAngle(checked);
    var speed = 0, stretch = 0, stretchSpeed = 0, press = 0, agitation = 0;
    var colorMove, lightMove, drag, pointer;
    var scrub = null;
    var frameId = 0, lastTime = 0, audio = null, audioWarmTimer = 0, suppressClickUntil = 0, vtPointerDownHit = false;

    function beginScrub(fromChecked, toChecked, mode) {
      if (reduced() || owner.hidden) return;
      if (scrub) return;
      scrub = {
        fromChecked: Boolean(fromChecked),
        toChecked: Boolean(toChecked),
        lastProgress: -1
      };
      if (typeof options.onTransitionStart === 'function') {
        var started = true;
        try {
          started = options.onTransitionStart({
            fromChecked: scrub.fromChecked,
            toChecked: scrub.toChecked,
            mode: mode || 'click'
          });
        } catch (e) {
          started = false;
        }
        if (started === false) {
          scrub = null;
        }
      }
    }

    function emitScrubProgress() {
      if (!scrub) return;
      var p = scrub.fromChecked ? (1 - clamp(position, 0, 1)) : clamp(position, 0, 1);
      if (Math.abs(p - scrub.lastProgress) > 0.0005) {
        scrub.lastProgress = p;
        if (typeof options.onTransitionProgress === 'function') {
          try { options.onTransitionProgress(p); } catch (e) {}
        }
      }
    }

    function endScrub(finalChecked) {
      if (!scrub) return;
      var info = scrub;
      scrub = null;
      var committed = Boolean(finalChecked) === info.toChecked;
      var endP = committed ? 1 : 0;
      if (typeof options.onTransitionProgress === 'function' && Math.abs(endP - info.lastProgress) > 0.0005) {
        try { options.onTransitionProgress(endP); } catch (e) {}
      }
      if (typeof options.onTransitionEnd === 'function') {
        try {
          options.onTransitionEnd({
            checked: Boolean(finalChecked),
            fromChecked: info.fromChecked,
            toChecked: info.toChecked,
            committed: committed
          });
        } catch (e) {}
      }
    }

    function paint(box, curTheme, curPhase, transit, dots, scatter, particlesMoving) {
      if (usingGlass) {
        lastFrameArgs = [box, curTheme, curPhase, transit, dots, scatter, true];
        glass.draw(box, curTheme, curPhase, transit, dots, scatter, particlesMoving);
        return;
      }

      if (curTheme !== previousTheme) {
        for (var i = 0; i < SCENE_COLORS.length; i++) {
          var item = SCENE_COLORS[i];
          var aPair = PALETTE_ALPHA[item.name];
          var aVal = aPair ? mix(aPair[0], aPair[1], curTheme) : 1;
          host.style.setProperty('--pt-' + item.name, rgba(blend(item.night, item.day, curTheme), aVal));
        }
        previousTheme = curTheme;
      }

      knob.style.width = (box.width * switchScale).toFixed(2) + 'px';
      knob.style.height = (box.height * switchScale).toFixed(2) + 'px';
      knob.style.borderRadius = (Math.min(RADIUS, box.width / 2, box.height / 2) * switchScale).toFixed(2) + 'px';
      knob.style.transform = 'translate3d(' + (box.x * switchScale).toFixed(2) + 'px,' + (box.y * switchScale).toFixed(2) + 'px,0)';

      if (!ctx2d) return;
      ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
      ctx2d.setTransform(dpr * switchScale, 0, 0, dpr * switchScale, dpr * haloPad, dpr * haloPad);

      var padding = 8;
      var outside = roundedOutline({
        x: box.x - padding,
        y: box.y - padding,
        width: box.width + 2 * padding,
        height: box.height + 2 * padding
      }, RADIUS + padding);
      var inside = roundedOutline(box, RADIUS);
      var arcFraction = mix(0.31, 0.34, curTheme) * (1 - 0.12 * Math.sin(TURN * wrap(curPhase, 0.5)));
      var outer = sampleRibbon(outside, outside.phaseDistance(curPhase), outside.perimeter * arcFraction);
      var inner = sampleRibbon(inside, inside.phaseDistance(curPhase), inside.perimeter * arcFraction * 1.25);
      var wash = blend(MOON_LIGHT, SUN_LIGHT, curTheme);
      var bright = blend(wash, [255, 255, 255], 0.72);
      var body = blend(wash, bright, 0.48);
      var isNight = curTheme < 0.55;
      var wScale = options.compact ? 1.55 : 1;

      ctx2d.globalCompositeOperation = isNight ? 'lighter' : 'source-over';
      paintRibbon(ctx2d, outer, { width: 62 * wScale, exponent: 0.5, offset: 16, color: wash, blur: 20, opacity: mix(0.84, 0.52, curTheme) });
      paintRibbon(ctx2d, outer, { width: 20 * wScale, exponent: 0.6, offset: 4, color: wash, blur: 7, opacity: 0.78 });
      paintRibbon(ctx2d, outer, { width: 11 * wScale, exponent: 0.75, color: body, blur: 2, opacity: 0.95 });
      paintRibbon(ctx2d, outer, { width: 5 * wScale, exponent: 0.6, color: bright, blur: 0.4 });
      ctx2d.globalCompositeOperation = 'source-over';

      var clip = new Path2D();
      if (typeof clip.roundRect === 'function') {
        clip.roundRect(box.x, box.y, box.width, box.height, RADIUS);
      } else {
        clip.rect(box.x, box.y, box.width, box.height);
      }
      ctx2d.save();
      ctx2d.clip(clip);

      var edge = inner[24];
      var depth = KNOB_SIZE * mix(0.57, 0.7, curTheme) * (1 + transit * 0.3);
      ctx2d.save();
      ctx2d.translate(edge.x, edge.y);
      ctx2d.rotate(Math.atan2(edge.nx, -edge.ny));
      ctx2d.scale(KNOB_SIZE * 0.84, depth * 0.62);
      var oriented = ctx2d.createRadialGradient(0, 0, 0, 0, 0, 1);
      oriented.addColorStop(0, rgba(bright, mix(0.91, 0.84, curTheme)));
      oriented.addColorStop(0.23, rgba(wash, mix(0.9, 0.52, curTheme)));
      oriented.addColorStop(0.56, rgba(wash, mix(0.46, 0.23, curTheme)));
      oriented.addColorStop(1, rgba(wash, 0));
      ctx2d.fillStyle = oriented;
      ctx2d.fillRect(-1, -1, 2, 2);
      ctx2d.restore();

      paintRibbon(ctx2d, inner, { width: 24 * wScale, exponent: 0.5, color: isNight ? bright : body, blur: 7, opacity: 0.76 - transit * 0.35 });
      paintRibbon(ctx2d, inner, { width: 9 * wScale, exponent: 0.6, color: bright, blur: 1.5, opacity: 0.92 });
      dots.draw(ctx2d, inside.center, curTheme, scatter, false);
      ctx2d.restore();
    }

    function render(box, scatter, transit, particlesMoving) {
      paint(
        box || knobGeometry(position, stretch, press),
        clamp(theme),
        phase,
        transit || 0,
        particles,
        scatter || 0,
        particlesMoving === undefined ? true : Boolean(particlesMoving)
      );
    }

    function stop() {
      if (frameId) browser.cancelAnimationFrame(frameId);
      frameId = 0;
      lastTime = 0;
    }

    function snap() {
      stop();
      position = checked ? 1 : 0;
      theme = position;
      phase = restAngle(checked);
      speed = 0;
      stretch = 0;
      stretchSpeed = 0;
      press = 0;
      agitation = 0;
      colorMove = undefined;
      lightMove = undefined;
      particles.assign(position, true);
      if (usingGlass && glass) glass.invalidateMask();
      render(undefined, 0, 0, true);
      endScrub(checked);
    }

    function requestFrame() {
      if (!frameId && !destroyed && !owner.hidden && !reduced()) {
        frameId = browser.requestAnimationFrame(tick);
      }
    }

    function tick(now) {
      frameId = 0;
      if (destroyed) return;
      var dt = lastTime ? clamp((now - lastTime) / 1000, 0.001, 0.033) : 1 / 60;
      lastTime = now;
      var substep = dt / 4;
      var transit = 0;
      var targetVal = checked ? 1 : 0;

      if (drag && drag.active) {
        var posTheme = 1 / (1 + Math.exp(-(position - 0.5) / 0.07));
        theme = mix(theme, posTheme, 1 - Math.exp(-dt * 14));
        phase = mix(phase, drag.base + clamp(position) * DAY_ANGLE, 1 - Math.exp(-dt * 18));
        speed *= Math.exp(-dt * 16);
        transit = 0.5;
      } else {
        if (colorMove) {
          var cp = clamp((now - colorMove.start) / colorMove.duration);
          theme = mix(colorMove.from, targetVal, smooth(cp));
          if (cp === 1) colorMove = undefined;
        }
        if (lightMove) {
          var lp = clamp((now - lightMove.start) / lightMove.duration);
          phase = mix(lightMove.from, lightMove.to, easeOut(lp));
          transit = Math.min(1, lp * 8) * Math.pow(1 - lp, 2.2);
          if (lp === 1) lightMove = undefined;
        }
        for (var i = 0; i < 4; i++) {
          speed += ((targetVal - position) * SLIDE_STIFFNESS - speed * SLIDE_DAMPING) * substep;
          position += speed * substep;
        }
        if (Math.abs(position - targetVal) < 0.0001 && Math.abs(speed) < 0.001) {
          position = targetVal;
          speed = 0;
        }
      }

      var stretchGoal = Math.min(0.18, Math.abs(speed) * 0.024);
      for (var s = 0; s < 4; s++) {
        stretchSpeed += ((stretchGoal - stretch) * SHAPE_STIFFNESS - stretchSpeed * SHAPE_DAMPING) * substep;
        stretch += stretchSpeed * substep;
      }
      if (!stretchGoal && Math.abs(stretch) < 0.0001 && Math.abs(stretchSpeed) < 0.001) {
        stretch = 0;
        stretchSpeed = 0;
      }

      var pressTarget = drag ? 1 : 0;
      press = mix(press, pressTarget, 1 - Math.exp(-dt * (drag ? 30 : 21)));
      if (Math.abs(press - pressTarget) < 0.001) press = pressTarget;
      agitation = Math.max(drag && !drag.active ? 0.3 : 0, agitation - dt * 7);

      var box = knobGeometry(position, stretch, press);
      var center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      var livePointer = (pointer && now - pointer.at < 160) ? pointer : undefined;
      var stepRes = particles.advance(clamp(theme), agitation, livePointer, center, dt);
      render(box, stepRes.scatter, transit, stepRes.moving);

      if (scrub) {
        emitScrubProgress();
        var reachedEnd = targetVal === 1 ? (position >= 0.99) : (position <= 0.01);
        if (!(drag && drag.active) && reachedEnd) {
          endScrub(checked);
        }
      }

      if (
        stepRes.moving || agitation || position !== targetVal || stretch ||
        press !== pressTarget || colorMove || lightMove || (drag && drag.active) || scrub
      ) {
        requestFrame();
      } else {
        lastTime = 0;
      }
    }

    function getPlayableAudio(createIfMissing) {
      if (browser.DpSoundFx && typeof browser.DpSoundFx.getAudioContext === 'function') {
        return browser.DpSoundFx.getAudioContext(createIfMissing);
      }
      if (audio && audio.state !== 'closed') return audio;
      if (!createIfMissing) return null;
      var AudioCtx = browser.AudioContext || browser.webkitAudioContext;
      if (!AudioCtx || destroyed) return null;
      try { audio = new AudioCtx({ latencyHint: 'interactive' }); } catch (e) {
        try { audio = new AudioCtx(); } catch (_e) {}
      }
      return audio;
    }

    function warmAudio() {
      if (!options.sound || destroyed) return;
      if (browser.DpSoundFx && typeof browser.DpSoundFx.warmKeepAlive === 'function') {
        browser.DpSoundFx.warmKeepAlive();
      }
    }

    function scheduleWarmAudio(delayMs) {
      if (!options.sound || audioWarmTimer || destroyed) return;
      if (!getPlayableAudio(false)) return;
      audioWarmTimer = browser.setTimeout(function () {
        audioWarmTimer = 0;
        if (destroyed) return;
        warmAudio();
      }, delayMs || 40);
    }

    function emitThemeTone(ctx, isDay) {
      if (!ctx || destroyed) return;
      try {
        var tone = ctx.createOscillator();
        var volume = ctx.createGain();
        var start = ctx.currentTime;
        tone.type = 'triangle';
        tone.frequency.setValueAtTime(isDay ? 1500 : 900, start);
        tone.frequency.exponentialRampToValueAtTime(isDay ? 2300 : 480, start + 0.058);
        volume.gain.setValueAtTime(0.0001, start);
        volume.gain.exponentialRampToValueAtTime(0.09, start + 0.002);
        volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.092);
        tone.connect(volume).connect(ctx.destination);
        tone.onended = function () {
          try { tone.disconnect(); volume.disconnect(); } catch (e) {}
        };
        tone.start(start);
        tone.stop(start + 0.10);
      } catch (e) {}
    }

    function playClick() {
      if (!options.sound) return;
      if (browser.DpSoundFx && typeof browser.DpSoundFx.playThemeToggle === 'function') {
        browser.DpSoundFx.playThemeToggle(checked);
        return;
      }
      var ctx = getPlayableAudio(true);
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        try {
          var p = ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
      emitThemeTone(ctx, checked);
    }

    function change(next, trigger, trusted) {
      var prevChecked = checked;
      var changed = Boolean(next) !== prevChecked;
      checked = Boolean(next);
      control.setAttribute('aria-checked', String(checked));
      host.setAttribute('data-state', checked ? 'day' : 'night');

      if (reduced() || owner.hidden) {
        snap();
      } else {
        if (changed && (trigger === 'drag' || (options.scrubOnClick && (trigger === 'click' || trigger === 'update')))) {
          beginScrub(prevChecked, checked, trigger);
        }
        var now = browser.performance.now();
        var clicking = trigger === 'click';
        var rest = restAngle(checked);
        var finalPhase = clicking ? Math.ceil(phase + 0.1 - rest) + rest : Math.round(phase - rest) + rest;
        colorMove = { from: theme, start: now, duration: clicking ? (checked ? 100 : 70) : 140 };
        lightMove = { from: phase, to: finalPhase, start: now + (clicking ? 10 : 0), duration: clicking ? 900 : 700 };
        if (clicking) {
          press = Math.max(press, 0.65);
          agitation = 0.8;
          particles.burst(1.1);
        }
        requestFrame();
      }

      if (changed && trigger !== 'update' && trigger !== 'cancel') {
        if (trusted) playClick();
        if (typeof options.onCheckedChange === 'function') {
          options.onCheckedChange(checked);
        }
      }
    }

    function localPoint(event) {
      var rect = control.getBoundingClientRect();
      var s = (rect.width || trackW) / TRACK_WIDTH;
      return {
        x: (event.clientX - rect.left) / s,
        y: (event.clientY - rect.top) / s
      };
    }

    function isPointInControl(event) {
      if (typeof event.clientX !== 'number' || typeof event.clientY !== 'number') return false;
      var rect = control.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      return (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      );
    }

    function handlePointerDown(event) {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      var local = localPoint(event);
      drag = {
        id: event.pointerId,
        startX: local.x,
        startPosition: position,
        x: local.x,
        at: browser.performance.now(),
        velocity: 0,
        active: false,
        base: 0
      };
      suppressClickUntil = 0;
      if (!reduced()) {
        agitation = 0.3;
        particles.burst(0.35);
        requestFrame();
      }
    }

    on(control, 'pointerenter', function () {
      scheduleWarmAudio(90);
    });

    on(control, 'pointerdown', function (event) {
      vtPointerDownHit = false;
      if (options.sound && event.isTrusted) {
        var ctx = getPlayableAudio(true);
        if (ctx && ctx.state === 'suspended') {
          try { var p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
        }
      }
      handlePointerDown(event);
    });

    // During an active View Transition, Blink hit-tests against <html> instead of inner controls.
    // Capture pointerdown on window when the pointer lands inside the toggle rect so rapid
    // mid-flight clicks and drags keep working seamlessly.
    on(browser, 'pointerdown', function (event) {
      if (!scrub || drag) return;
      if (event.target === control || control.contains(event.target)) return;
      if (!isPointInControl(event)) return;
      vtPointerDownHit = true;
      handlePointerDown(event);
    }, true);

    on(control, 'pointermove', function (event) {
      if (drag) return;
      var local = localPoint(event);
      pointer = event.pointerType === 'touch'
        ? undefined
        : { x: local.x, y: local.y, at: browser.performance.now() };
      requestFrame();
    });

    on(browser, 'pointermove', function (event) {
      if (!drag || event.pointerId !== drag.id) return;
      var local = localPoint(event);
      pointer = { x: local.x, y: local.y, at: browser.performance.now() };
      var delta = local.x - drag.startX;
      if (!drag.active && Math.abs(delta) * switchScale > 4.5) {
        drag.active = true;
        drag.base = Math.round(phase - position * DAY_ANGLE);
        control.dataset.dragging = '';
        colorMove = undefined;
        lightMove = undefined;
      }
      if (drag.active) {
        var raw = drag.startPosition + delta / TRAVEL;
        var next = raw < 0
          ? -Math.pow(-raw, 0.6) * 0.05
          : raw > 1
            ? 1 + Math.pow(raw - 1, 0.6) * 0.05
            : raw;
        var now = browser.performance.now();
        var elapsed = Math.max(1, now - drag.at);
        drag.velocity = mix(drag.velocity, (local.x - drag.x) / elapsed, 0.5);
        speed = mix(speed, (next - position) * 1000 / elapsed, 0.5);
        drag.x = local.x;
        drag.at = now;
        position = next;
        if (!scrub && ((checked && position < 0.995) || (!checked && position > 0.005))) {
          beginScrub(checked, !checked, 'drag');
        }
        agitation = Math.max(agitation, clamp(Math.abs(drag.velocity) * 1.6) * 0.9);
        if (reduced()) {
          theme = next >= 0.5 ? 1 : 0;
          phase = drag.base + clamp(next) * DAY_ANGLE;
          particles.assign(theme, true);
          render();
        }
      }
      requestFrame();
    });

    on(control, 'pointerleave', function () {
      if (drag) return;
      pointer = undefined;
      requestFrame();
    });

    function finishDrag(event) {
      if (!drag || event.pointerId !== drag.id) return;
      var completed = event.type === 'pointerup';
      var wasActive = drag.active;
      var velocity = drag.velocity;
      var at = drag.at;
      drag = undefined;
      if (event.pointerType === 'touch' || !completed) pointer = undefined;
      delete control.dataset.dragging;
      if (!wasActive) return;
      suppressClickUntil = browser.performance.now() + 80;
      var fling = (browser.performance.now() - at <= 120) && (Math.abs(velocity) > 0.6);
      var next = completed ? (fling ? velocity > 0 : position >= 0.5) : checked;
      change(next, completed ? 'drag' : 'cancel', event.isTrusted);
    }

    on(browser, 'pointerup', finishDrag);
    on(browser, 'pointercancel', finishDrag);
    on(browser, 'blur', function () {
      if (!drag) return;
      finishDrag({ type: 'pointercancel', pointerId: drag.id, pointerType: 'mouse', isTrusted: false });
    });

    function handleControlClick(event) {
      var now = browser.performance.now();
      if (event.detail && now < suppressClickUntil) {
        suppressClickUntil = 0;
        return;
      }
      suppressClickUntil = 0;
      change(!checked, 'click', event.isTrusted);
    }

    on(control, 'click', function (event) {
      vtPointerDownHit = false;
      handleControlClick(event);
    });

    on(browser, 'click', function (event) {
      var wasVtDown = vtPointerDownHit;
      vtPointerDownHit = false;
      if (!scrub && !wasVtDown) return;
      if (event.target === control || control.contains(event.target)) return;
      if (!isPointInControl(event)) return;
      event.preventDefault();
      event.stopPropagation();
      handleControlClick(event);
    }, true);

    on(owner, 'visibilitychange', function () {
      if (!owner.hidden) return;
      drag = undefined;
      pointer = undefined;
      delete control.dataset.dragging;
      snap();
    });

    if (reducedQuery && typeof reducedQuery.addEventListener === 'function') {
      on(reducedQuery, 'change', function () {
        if (reduced()) snap();
      });
    }

    cleanups.push(function () {
      if (audioWarmTimer) {
        browser.clearTimeout(audioWarmTimer);
        audioWarmTimer = 0;
      }
      if (audio && typeof audio.close === 'function') {
        try {
          var p = audio.close();
          if (p && p.catch) p.catch(function () {});
        } catch (e) {}
      }
    });

    control.setAttribute('aria-checked', String(checked));
    host.setAttribute('data-state', checked ? 'day' : 'night');
    snap();

    return {
      element: host,
      control: control,
      isChecked: function () { return checked; },
      endTransition: function () {
        if (scrub) endScrub(checked);
      },
      update: function (nextOpts) {
        if (destroyed || !nextOpts) return;
        var immediate = Boolean(nextOpts.immediate);
        var cleanOpts = Object.assign({}, nextOpts);
        delete cleanOpts.immediate;
        options = Object.assign(options, cleanOpts);
        if (typeof nextOpts.checked === 'boolean' && nextOpts.checked !== checked) {
          if (drag) {
            suppressClickUntil = browser.performance.now() + 80;
          }
          drag = undefined;
          pointer = undefined;
          delete control.dataset.dragging;
          if (immediate) {
            checked = Boolean(nextOpts.checked);
            control.setAttribute('aria-checked', String(checked));
            host.setAttribute('data-state', checked ? 'day' : 'night');
            snap();
          } else {
            change(nextOpts.checked, 'update', false);
          }
        } else if ((immediate || reduced()) && !drag) {
          snap();
        }
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        stop();
        endScrub(checked);
        for (var i = 0; i < listeners.length; i++) {
          var l = listeners[i];
          l.target.removeEventListener(l.type, l.fn, l.opts);
        }
        listeners = [];
        for (var j = cleanups.length - 1; j >= 0; j--) {
          try { cleanups[j](); } catch (e) {}
        }
        cleanups = [];
        host.innerHTML = '';
      }
    };
  }

  global.mountPixelThemeToggle = mountPixelThemeToggle;
})(typeof window !== 'undefined' ? window : this);
