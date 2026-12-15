#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Danbooru Prompt V1.3 · 零根目录 HTML 动态入口壳生成器 (script/app_shell.py)
由 script/tag_server.py 在内存中动态拼装完整页面并返回给浏览器，集成离线全量词库、别名库、共现推荐与画师特征引擎。
"""

def build_app_entry_html(active_port: int = 18177) -> str:
    server_base_script = f'<script>window.__ACTIVE_SERVER_BASE__ = (typeof location !== \'undefined\' && /^https?:$/.test(location.protocol)) ? location.origin : "http://127.0.0.1:{active_port}";</script>'
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Danbooru Prompt V1.3</title>
<link id="pageFavicon" rel="icon" href="logo_chibi.ico">
<link rel="stylesheet" href="js/app-styles.css">
<link rel="stylesheet" href="materials/glass-theme.css">
<link rel="stylesheet" href="materials/pixel-toggle/pixel-toggle.css">
<link rel="stylesheet" href="materials/liquid-glass-button/liquid-glass-button.css">
<link rel="stylesheet" href="materials/liquid-glass-dropdown/liquid-glass-dropdown.css">
<link rel="stylesheet" href="materials/liquid-glass-switch/liquid-glass-switch.css">
</head>
<body>
<div id="appRoot"></div>
{server_base_script}
<script src="js/user-data-loader.js"></script>
<script src="js/app-layout.js"></script>
<script src="materials/sfx/ui-sound.js"></script>
<script src="materials/pixel-toggle/pixel-toggle.js"></script>
<script src="materials/liquid-glass-button/liquid-glass-button.js"></script>
<script>
(function(){{
  var root = document.getElementById('appRoot');
  if (root && !document.getElementById('catNav') && window.__APP_LAYOUT_HTML__) {{
    root.outerHTML = window.__APP_LAYOUT_HTML__;
  }}
  var initTheme = 'dark';
  try {{
    if (location.protocol !== 'file:') {{
      var savedLs = localStorage.getItem('pg_theme');
      if (savedLs === 'light' || savedLs === 'dark') initTheme = savedLs;
      else if (window.__EXT_USER_DATA__ && window.__EXT_USER_DATA__.settings && (window.__EXT_USER_DATA__.settings.theme === 'light' || window.__EXT_USER_DATA__.settings.theme === 'dark')) {{
        initTheme = window.__EXT_USER_DATA__.settings.theme;
      }}
    }} else if (window.__EXT_USER_DATA__ && window.__EXT_USER_DATA__.settings && (window.__EXT_USER_DATA__.settings.theme === 'light' || window.__EXT_USER_DATA__.settings.theme === 'dark')) {{
      initTheme = window.__EXT_USER_DATA__.settings.theme;
    }}
  }} catch (e) {{}}
  document.documentElement.setAttribute('data-theme', initTheme);
  if (document.body) document.body.classList.toggle('light', initTheme === 'light');
  var initSoundFx = false;
  try {{
    if (location.protocol !== 'file:') {{
      var savedSfx = localStorage.getItem('pg_sound_fx');
      if (savedSfx === '1' || savedSfx === '0') initSoundFx = savedSfx === '1';
      else if (window.__EXT_USER_DATA__ && window.__EXT_USER_DATA__.settings && typeof window.__EXT_USER_DATA__.settings.soundFx === 'boolean') {{
        initSoundFx = window.__EXT_USER_DATA__.settings.soundFx;
      }}
    }} else if (window.__EXT_USER_DATA__ && window.__EXT_USER_DATA__.settings && typeof window.__EXT_USER_DATA__.settings.soundFx === 'boolean') {{
      initSoundFx = window.__EXT_USER_DATA__.settings.soundFx;
    }}
  }} catch (e) {{}}
  if (window.DpSoundFx && typeof window.DpSoundFx.setEnabled === 'function') {{
    window.DpSoundFx.setEnabled(initSoundFx);
  }}
  var host = document.getElementById('btnThemeBulb');
  if (host && typeof window.mountPixelThemeToggle === 'function' && !window.__DP_PIXEL_THEME_TOGGLE__) {{
    window.__DP_PIXEL_THEME_TOGGLE__ = window.mountPixelThemeToggle(host, {{
      checked: initTheme === 'light',
      sound: initSoundFx,
      compact: true,
      width: 65,
      height: 34,
      haloPad: 12,
      ariaLabel: '切换夜间或白天模式',
      onCheckedChange: function(isLight) {{
        var next = isLight ? 'light' : 'dark';
        if (typeof window.applyTheme === 'function') {{
          window.applyTheme(next);
        }} else {{
          document.documentElement.setAttribute('data-theme', next);
          if (document.body) document.body.classList.toggle('light', isLight);
          try {{ if (location.protocol !== 'file:') localStorage.setItem('pg_theme', next); }} catch (e) {{}}
        }}
      }}
    }});
  }}
}})();
</script>
<script src="tags/aux-loader.js"></script>
<script src="js/help-loader.js"></script>
<script src="js/changelog-loader.js"></script>
<script src="materials/materials-loader.js"></script>
<script src="libraries/libraries-loader.js"></script>
<script src="js/tag-fs-data.js"></script>
<script src="js/external-fs-engine.js"></script>
<script src="js/ai.js"></script>
<script src="js/tomato-wasm.js"></script>
<script src="js/img-meta-wasm.js"></script>
<script src="js/dict-search-wasm.js"></script>
<script src="js/glass-menu-wasm.js"></script>
<script src="materials/liquid-glass-dropdown/liquid-glass-dropdown.js"></script>
<script src="js/glass-switch-wasm.js"></script>
<script src="materials/liquid-glass-switch/liquid-glass-switch.js"></script>
<script src="js/app.js"></script>
</body>
</html>
"""
