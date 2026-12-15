/* ===== js/external-fs-engine.js · 纯子文件夹检测与用户操作文件 (user-data.json) 持久化引擎 ===== */
(function () {
  'use strict';

  const IS_FILE_EPHEMERAL = (typeof location !== 'undefined' && location.protocol === 'file:');
  const HISTORY_LS_KEY = 'pg_history_v120';
  const PROFILE_ID_LS_KEY = 'dp_user_data_profile_id';
  const USER_DATA_RESET_LS_KEYS = [
    'pg_forge_v120', 'pg_history_v120', 'pg_saves_v120',
    'pg_deleted_saves_v120', 'pg_deleted_history_v120',
    'dp_user_data_v120', 'dp_user_data_v121',
    'dp_layout_order_v120', 'dp_layout_order_v121',
    'pg_custom_v1', 'pg_imp_stage_v25', 'pg_imp_stage_v23',
    'pg_theme', 'pg_logo_style', 'pg_sound_fx'
  ];

  function safeGetSavedProfileId() {
    try { return String(localStorage.getItem(PROFILE_ID_LS_KEY) || ''); } catch (e) { return ''; }
  }
  function saveUserDataProfileId(pid) {
    if (!pid) return;
    try { localStorage.setItem(PROFILE_ID_LS_KEY, String(pid)); } catch (e) {}
  }
  function clearStaleUserDataLocalStorage() {
    USER_DATA_RESET_LS_KEYS.forEach(k => {
      try { localStorage.removeItem(k); } catch (e) {}
    });
  }
  function reconcileUserDataProfileReset(uData) {
    if (!uData || typeof uData !== 'object') return false;
    const extPid = (typeof uData.profileId === 'string') ? uData.profileId.trim() : '';
    if (!extPid) return false;
    const savedPid = safeGetSavedProfileId();
    const shouldReset = (!!savedPid && savedPid !== extPid) || (!savedPid && uData.freshReset === true);
    if (shouldReset) {
      clearStaleUserDataLocalStorage();
      saveUserDataProfileId(extPid);
      return true;
    }
    if (!savedPid) {
      saveUserDataProfileId(extPid);
    }
    return false;
  }
  reconcileUserDataProfileReset(window.__EXT_USER_DATA__);
  if (IS_FILE_EPHEMERAL) {
    try {
      // 首次切换为纯 HTML 无状态模式时，先将旧存储中的历史记录迁移至独立 key，再清理除历史记录与存档外的所有本地残留
      if (localStorage.getItem(HISTORY_LS_KEY) === null) {
        let migratedHist = null;
        try {
          const rawF = localStorage.getItem('pg_forge_v120');
          if (rawF) {
            const pf = JSON.parse(rawF);
            if (pf && pf.settings && Array.isArray(pf.settings.history) && pf.settings.history.length) {
              migratedHist = pf.settings.history.slice(0, 40);
            }
          }
        } catch (e) {}
        if (!migratedHist) {
          try {
            const rawU = localStorage.getItem('dp_user_data_v120');
            if (rawU) {
              const pu = JSON.parse(rawU);
              if (pu && Array.isArray(pu.history) && pu.history.length) {
                migratedHist = pu.history.slice(0, 40);
              }
            }
          } catch (e) {}
        }
        if (migratedHist) {
          localStorage.setItem(HISTORY_LS_KEY, JSON.stringify(migratedHist));
        }
      }
      [
        'pg_forge_v120', 'dp_user_data_v120', 'dp_user_data_v121', 'dp_tag_tree_mirror_v120', 'dp_tag_tree_mirror_v121',
        'dp_char_tree_mirror_v120', 'dp_char_tree_mirror_v121', 'dp_layout_order_v120', 'dp_layout_order_v121',
        'pg_custom_v1', 'pg_imp_stage_v25', 'pg_imp_stage_v23', 'pg_theme', 'pg_logo_style', 'pg_sound_fx',
        'pg_glass_pack', 'pg_glass_strength',
        'pg_tr_mem_v1', 'pg_ai_cfg_v2', 'pg_ai_cfg_v1', 'pg_token_usage_v1'
      ].forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
    } catch (e) {}
  }

  function resolveSavedLogoStyle() {
    if (IS_FILE_EPHEMERAL) {
      const extS = window.__EXT_USER_DATA__ && window.__EXT_USER_DATA__.settings && window.__EXT_USER_DATA__.settings.logoStyle;
      return extS === 'dp' ? 'dp' : 'chibi';
    }
    try {
      const ls = localStorage.getItem('pg_logo_style');
      if (ls === 'dp' || ls === 'chibi') return ls;
      const rawForge = localStorage.getItem('pg_forge_v120');
      if (rawForge) {
        const pf = JSON.parse(rawForge);
        if (pf && pf.settings && (pf.settings.logoStyle === 'dp' || pf.settings.logoStyle === 'chibi')) {
          return pf.settings.logoStyle;
        }
      }
      if (window.__EXT_USER_DATA__ && window.__EXT_USER_DATA__.settings) {
        const uls = window.__EXT_USER_DATA__.settings.logoStyle;
        if (uls === 'dp' || uls === 'chibi') return uls;
      }
    } catch (e) {}
    return 'chibi';
  }

  function applyLogoIconStyle(styleKey) {
    const mode = (styleKey === 'dp') ? 'dp' : 'chibi';
    if (!IS_FILE_EPHEMERAL) { try { localStorage.setItem('pg_logo_style', mode); } catch (e) {} }
    const icoFile = (mode === 'dp') ? 'logo_dp.ico' : 'logo_chibi.ico';
    const fallbackUri = (mode === 'dp')
      ? (window.__DEFAULT_ICO_DATA_URI__ || '')
      : (window.__CHIBI_ICO_DATA_URI__ || window.__DEFAULT_ICO_DATA_URI__ || '');
    const brandImg = document.getElementById('brandLogoImg');
    const favEl = document.getElementById('pageFavicon');
    if (brandImg && fallbackUri) brandImg.src = fallbackUri;
    if (favEl) favEl.href = icoFile;
    const selEl = document.getElementById('setLogoStyle');
    if (selEl && selEl.value !== mode) selEl.value = mode;
    const probe = new Image();
    probe.onload = function () {
      if (brandImg) brandImg.src = icoFile;
    };
    probe.src = icoFile;
  }
  window.applyLogoIconStyle = applyLogoIconStyle;
  window.resolveSavedLogoStyle = resolveSavedLogoStyle;
  try {
    applyLogoIconStyle(resolveSavedLogoStyle());
  } catch (e) {}

  const LAYOUT_LS_KEY = 'dp_layout_order_v121';
  const USER_DATA_LS_KEY = 'dp_user_data_v121';
  const TAG_TREE_LS_KEY = 'dp_tag_tree_mirror_v121';
  const CHAR_TREE_LS_KEY = 'dp_char_tree_mirror_v121';
  try {
    if (!IS_FILE_EPHEMERAL && localStorage.getItem('dp_v121_clean_init') !== '1') {
      ['pg_forge_v1', 'pg_forge_v115', 'pg_forge_v116', 'pg_saves_v1', 'pg_saves_v116', 'dp_user_data_v114', 'dp_user_data_v115', 'dp_user_data_v116', 'dp_tag_tree_mirror_v114', 'dp_tag_tree_mirror_v115', 'dp_tag_tree_mirror_v116', 'dp_tag_tree_mirror_v120', 'pg_op_log_v1'].forEach(k => localStorage.removeItem(k));
      localStorage.setItem('dp_v121_clean_init', '1');
    }
  } catch (e) {}

  function cloneObj(t) {
    if (typeof structuredClone === 'function') {
      try {
        return structuredClone(t);
      } catch (e) {}
    }
    try {
      return JSON.parse(JSON.stringify(t || []));
    } catch (e) {
      return Array.isArray(t) ? [...t] : Object.assign({}, t);
    }
  }

  function safeId(s) {
    return String(s || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || ('cat_' + Date.now().toString(36));
  }

  const _inFlightScripts = new Map();

  function findExistingScriptEl(src) {
    if (typeof document === 'undefined') return null;
    const cleanTarget = String(src || '').split('?')[0].replace(/^\.\//, '');
    const scripts = document.querySelectorAll('script[src]');
    for (let i = 0; i < scripts.length; i++) {
      const attr = String(scripts[i].getAttribute('src') || '').split('?')[0].replace(/^\.\//, '');
      if (attr === cleanTarget) return scripts[i];
    }
    return null;
  }

  function loadExternalScript(src) {
    const cleanKey = String(src || '').split('?')[0].replace(/^\.\//, '');
    if (_inFlightScripts.has(cleanKey)) return _inFlightScripts.get(cleanKey);

    const p = new Promise(resolve => {
      const existing = findExistingScriptEl(cleanKey);
      if (existing) {
        if (existing.dataset && existing.dataset.dpLoaded === '1') {
          resolve(true);
          return;
        }
        const done = (ok) => {
          if (existing.dataset) existing.dataset.dpLoaded = ok ? '1' : '0';
          resolve(ok);
        };
        existing.addEventListener('load', () => done(true), { once: true });
        existing.addEventListener('error', () => done(false), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.async = true;
      const isHttp = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
      const isLargeOfflineDb = cleanKey.indexOf('tags/_offline_db_/') === 0;
      s.src = (isHttp && !isLargeOfflineDb) ? (src + (src.indexOf('?') >= 0 ? '&' : '?') + '_t=' + Date.now()) : src;
      s.onload = () => {
        if (s.dataset) s.dataset.dpLoaded = '1';
        resolve(true);
      };
      s.onerror = () => {
        _inFlightScripts.delete(cleanKey);
        resolve(false);
      };
      document.head.appendChild(s);
    });
    _inFlightScripts.set(cleanKey, p);
    return p;
  }

  function flattenTreeToPgTags(majors) {
    const flat = [];
    (majors || []).forEach(m => {
      (m.children || []).forEach(sub => {
        const lines = (sub.tags || []).map(t => (t.zh ? t.en + '|' + t.zh : t.en)).join('\n');
        flat.push({
          id: sub.id,
          name: sub.name,
          icon: sub.icon || '•',
          parentId: m.id,
          parentName: m.name,
          parentIcon: m.icon || '📁',
          file: sub.file || (m.id + '/' + m.id + '_' + sub.id + '.json'),
          tags: lines
        });
      });
    });
    return flat;
  }

  function flattenCharTreeToPgCharacters(charMajors) {
    const flat = [];
    (charMajors || []).forEach(m => {
      const mid = (m && m.id) || 'games';
      (m.children || []).forEach(sub => {
        const subId = (sub && sub.id) || '';
        const subName = (sub && sub.name) || '';
        (sub.characters || []).forEach(c => {
          if (c && (c.tag || c.name || c.charZh)) {
            if (!c.game && subName) c.game = subName;
            flat.push({
              ...c,
              key: c.key || '',
              desc: c.desc || '',
              majorId: c.majorId || mid,
              subId: c.subId || subId,
              subName: c.subName || subName
            });
          }
        });
      });
    });
    return flat;
  }

  function normTombstoneMap(raw) {
    const out = {};
    if (Array.isArray(raw)) {
      raw.forEach(k => { if (k) out[String(k)] = out[String(k)] || 1; });
    } else if (raw && typeof raw === 'object') {
      Object.keys(raw).forEach(k => {
        const v = Number(raw[k] || 0);
        if (k && v > 0) out[k] = v;
      });
    }
    return out;
  }

  function mergeTombstoneMaps(a, b, limit) {
    const ma = normTombstoneMap(a);
    const mb = normTombstoneMap(b);
    const merged = { ...ma };
    Object.keys(mb).forEach(k => {
      if (!merged[k] || mb[k] > merged[k]) merged[k] = mb[k];
    });
    const entries = Object.entries(merged).sort((x, y) => y[1] - x[1]);
    return Object.fromEntries(entries.slice(0, limit || 300));
  }

  const OFFLINE_DB_MANIFEST = {
    alias: { src: 'tags/_offline_db_/alias-loader.js', globalVar: '__EXT_ALIAS_MAP__' },
    fullDict: { src: 'tags/_offline_db_/full-dict-loader.js', globalVar: '__EXT_FULL_DICT__' },
    artist: { src: 'tags/_offline_db_/artist-loader.js', globalVar: '__EXT_ARTIST_DB__' },
    cooc: { src: 'tags/_offline_db_/cooc-loader.js', globalVar: '__EXT_COOC_TOP25__' }
  };

  function runWhenIdle(fn, timeoutMs) {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      return window.requestIdleCallback(() => fn(), { timeout: timeoutMs || 1800 });
    }
    return setTimeout(fn, Math.min(timeoutMs || 600, 600));
  }

  const engine = {
    mode: 'subfolder',
    serverBase: '',
    coreDataReady: Array.isArray(window.__EXT_TAG_TREE__) && window.__EXT_TAG_TREE__.length > 0,
    _offlineBgScheduled: false,
    _offlineDbListeners: [],
    majors: [],
    charMajors: [],
    layoutOrder: null,
    userData: null,
    helpMd: '',

    getServerBases() {
      const bases = [];
      const add = (u) => {
        if (!u) return;
        const norm = String(u).replace(/\/+$/, '');
        if (norm && bases.indexOf(norm) < 0) bases.push(norm);
      };
      if (this.serverBase) add(this.serverBase);
      if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
        add(location.origin);
      }
      if (window.__ACTIVE_SERVER_BASE__) {
        add(window.__ACTIVE_SERVER_BASE__);
      }
      add('http://127.0.0.1:18177');
      add('http://127.0.0.1:8177');
      return bases;
    },

    async fetchStaticTagTree() {
      try {
        const r = await fetch('tags/index.json', { cache: 'no-store' });
        if (!r.ok) return null;
        const idx = await r.json();
        if (!idx || !Array.isArray(idx.majors)) return null;
        const majors = [];
        for (const mMeta of idx.majors) {
          const mr = await fetch('tags/' + (mMeta.file || (mMeta.id + '/' + mMeta.id + '.json')), { cache: 'no-store' });
          if (!mr.ok) continue;
          const mData = await mr.json();
          const children = [];
          for (const sMeta of (mData.children || [])) {
            const sr = await fetch('tags/' + (sMeta.file || (mData.id + '/' + mData.id + '_' + sMeta.id + '.json')), { cache: 'no-store' });
            if (!sr.ok) continue;
            const sData = await sr.json();
            if (sData && sData.id) children.push(sData);
          }
          majors.push({ ...mData, children });
        }
        return majors;
      } catch (e) {
        return null;
      }
    },

    async fetchStaticCharTree() {
      try {
        const r = await fetch('tags/_characters_/index.json', { cache: 'no-store' });
        if (!r.ok) return null;
        const idx = await r.json();
        if (!idx || !Array.isArray(idx.majors)) return null;
        const majors = [];
        for (const mMeta of idx.majors) {
          const mr = await fetch('tags/_characters_/' + (mMeta.file || (mMeta.id + '.json')), { cache: 'no-store' });
          if (!mr.ok) continue;
          const mData = await mr.json();
          const children = [];
          for (const sMeta of (mData.children || [])) {
            const sr = await fetch('tags/_characters_/' + (sMeta.file || (mData.id + '/' + sMeta.id + '.json')), { cache: 'no-store' });
            if (!sr.ok) continue;
            const sData = await sr.json();
            if (sData && sData.id) children.push(sData);
          }
          majors.push({ ...mData, children });
        }
        return majors;
      } catch (e) {
        return null;
      }
    },

    /* (2.9 Req 3) 清理树结构与排序索引中的冗余/重复分类，并通知服务端删除 tags/ 下冗余分类文件夹 */
    cleanupRedundantInTree() {
      if (!Array.isArray(this.majors)) this.majors = [];
      const seenMajors = new Set();
      const cleanMajors = [];
      for (const m of this.majors) {
        if (!m || !m.id) continue;
        const mid = String(m.id).trim();
        if (!mid || seenMajors.has(mid)) continue;
        seenMajors.add(mid);
        const seenSubs = new Set();
        const cleanSubs = [];
        for (const s of (m.children || [])) {
          if (!s || !s.id) continue;
          const sid = String(s.id).trim();
          if (!sid || seenSubs.has(sid)) continue;
          seenSubs.add(sid);
          s.parentId = mid;
          s.file = `${mid}/${mid}_${sid.startsWith(mid + '_') && sid !== mid ? sid.slice(mid.length + 1) : sid}.json`;
          cleanSubs.push(s);
        }
        m.children = cleanSubs;
        m.file = `${mid}/${mid}.json`;
        m.subDir = mid;
        cleanMajors.push(m);
      }
      this.majors = cleanMajors;

      if (this.layoutOrder && typeof this.layoutOrder === 'object') {
        if (Array.isArray(this.layoutOrder.majorOrder)) {
          this.layoutOrder.majorOrder = this.layoutOrder.majorOrder.filter(id => seenMajors.has(id));
          this.majors.forEach(m => {
            if (this.layoutOrder.majorOrder.indexOf(m.id) < 0) this.layoutOrder.majorOrder.push(m.id);
          });
        }
        if (this.layoutOrder.subOrderByMajor && typeof this.layoutOrder.subOrderByMajor === 'object') {
          Object.keys(this.layoutOrder.subOrderByMajor).forEach(mid => {
            if (!seenMajors.has(mid)) {
              delete this.layoutOrder.subOrderByMajor[mid];
            } else {
              const mObj = this.majors.find(x => x.id === mid);
              const validSids = new Set((mObj && mObj.children || []).map(s => s.id));
              this.layoutOrder.subOrderByMajor[mid] = (this.layoutOrder.subOrderByMajor[mid] || []).filter(sid => validSids.has(sid));
              (mObj && mObj.children || []).forEach(s => {
                if (this.layoutOrder.subOrderByMajor[mid].indexOf(s.id) < 0) {
                  this.layoutOrder.subOrderByMajor[mid].push(s.id);
                }
              });
            }
          });
        }
      }
    },

    onOfflineDbLoaded(listener) {
      if (typeof listener === 'function' && this._offlineDbListeners.indexOf(listener) < 0) {
        this._offlineDbListeners.push(listener);
      }
    },

    ensureOfflineDbLoaded(names, onDone) {
      const list = Array.isArray(names) ? names : [names];
      const jobs = list.map(name => {
        const entry = OFFLINE_DB_MANIFEST[name];
        if (!entry) return Promise.resolve(false);
        if (window[entry.globalVar]) return Promise.resolve(true);
        return loadExternalScript(entry.src).then(ok => {
          const ready = !!(ok && window[entry.globalVar]);
          if (ready) {
            this._offlineDbListeners.forEach(fn => {
              try { fn(name); } catch (e) {}
            });
          }
          return ready;
        });
      });
      const all = Promise.all(jobs).then(results => results.every(Boolean));
      if (typeof onDone === 'function') {
        all.then(ok => { try { onDone(ok); } catch (e) {} });
      }
      return all;
    },

    scheduleOfflineDbBackgroundLoad(onEachLoaded) {
      if (typeof onEachLoaded === 'function') {
        this.onOfflineDbLoaded(onEachLoaded);
      }
      if (this._offlineBgScheduled) return;
      this._offlineBgScheduled = true;
      const isHttp = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
      // 串行空闲加载 46MB 离线扩展词库，避免同时抢占主线程；HTTP 服务模式下推荐接口由 SQLite 托管，artist/cooc 仅回退时按需加载
      const queue = isHttp ? ['alias', 'fullDict'] : ['alias', 'fullDict', 'artist', 'cooc'];
      let idx = 0;
      const step = () => {
        if (idx >= queue.length) return;
        const name = queue[idx++];
        const entry = OFFLINE_DB_MANIFEST[name];
        if (entry && window[entry.globalVar]) {
          step();
          return;
        }
        runWhenIdle(() => {
          this.ensureOfflineDbLoaded(name).then(() => {
            setTimeout(step, 350);
          });
        }, 1600);
      };
      setTimeout(step, 450);
    },

    async bootExternalData() {
      let loadedAny = false;
      const optLoad = (src, globalVar) => {
        if (window[globalVar]) return Promise.resolve(false);
        return loadExternalScript(src).then(ok => {
          if (ok) loadedAny = true;
          return ok;
        });
      };
      // 第三级加载：仅加载首屏核心标签树、角色库、角色图片与轻量配置，不阻塞等待 46MB 离线扩展词库
      const tasks = [
        optLoad('tags/aux-loader.js', 'PG_MODELS'),
        optLoad('tags/tags-loader.js', '__EXT_TAG_TREE__'),
        optLoad('tags/_characters_/chars-loader.js', '__EXT_CHAR_TREE__'),
        optLoad('img/img-loader.js', '__EXT_CHAR_IMGS__'),
        optLoad('js/help-loader.js', '__DEFAULT_HELP_MD__'),
        optLoad('js/changelog-loader.js', '__DEFAULT_CHANGELOG_MD__'),
        optLoad('materials/materials-loader.js', '__EXT_MATERIALS__'),
        optLoad('libraries/libraries-loader.js', '__EXT_LIBRARIES_LOADED__'),
        optLoad('js/user-data-loader.js', '__EXT_USER_DATA__')
      ];
      await Promise.all(tasks);
      if (!IS_FILE_EPHEMERAL) {
        if (!Array.isArray(window.__EXT_TAG_TREE__)) {
          const staticTags = await this.fetchStaticTagTree();
          if (Array.isArray(staticTags)) {
            window.__EXT_TAG_TREE__ = staticTags;
            loadedAny = true;
          }
        }
        if (!Array.isArray(window.__EXT_CHAR_TREE__)) {
          const staticChars = await this.fetchStaticCharTree();
          if (Array.isArray(staticChars)) {
            window.__EXT_CHAR_TREE__ = staticChars;
            loadedAny = true;
          }
        }
        if (!window.__EXT_USER_DATA__) {
          try {
            const ru = await fetch('user-data.json', { cache: 'no-store' });
            if (ru.ok) {
              const uo = await ru.json();
              if (uo && typeof uo === 'object') {
                const wasReset = reconcileUserDataProfileReset(uo);
                window.__EXT_USER_DATA__ = uo;
                if (wasReset) {
                  this.handleExternalUserDataReset(uo);
                }
                loadedAny = true;
              }
            }
          } catch (e) {}
        }
        try {
          const rl = await fetch('layout-order.json', { cache: 'no-store' });
          if (rl.ok) {
            const lo = await rl.json();
            if (lo && Array.isArray(lo.majorOrder)) this.saveLayoutLocalMirror(lo);
          }
        } catch (e) {}
      }
      this.coreDataReady = true;
      if (loadedAny || !Array.isArray(this.majors) || !this.majors.length) {
        this.initSync();
      }
      return { changed: loadedAny };
    },

    /* (2.9 跨电脑打包防丢补丁) 合并两棵标签树，确保外部文件与本地新增分类/小分类/Tag 双向零丢失 */
    mergeTagTrees(baseMajors, extraMajors) {
      const out = cloneObj(Array.isArray(baseMajors) ? baseMajors : []);
      const majorMap = new Map();
      const globalTagKeys = new Set();
      const normMergeKey = (raw, subId) => {
        const s = String(raw || '').trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
        if (!s) return '';
        if (subId === 'artist') return '@' + s.replace(/^@+/, '');
        return s;
      };
      out.forEach(m => {
        if (m && m.id) majorMap.set(m.id, m);
        (m && m.children || []).forEach(s => {
          (s && s.tags || []).forEach(t => {
            const k = normMergeKey(t && t.en, s && s.id);
            if (k) globalTagKeys.add(k);
          });
        });
      });

      (Array.isArray(extraMajors) ? extraMajors : []).forEach(em => {
        if (!em || !em.id) return;
        let tm = majorMap.get(em.id);
        if (!tm) {
          tm = cloneObj(em);
          out.push(tm);
          majorMap.set(tm.id, tm);
          (tm.children || []).forEach(s => {
            (s && s.tags || []).forEach(t => {
              const k = normMergeKey(t && t.en, s && s.id);
              if (k) globalTagKeys.add(k);
            });
          });
          return;
        }
        if (em.name && tm.name === tm.id) tm.name = em.name;
        tm.children = Array.isArray(tm.children) ? tm.children : [];
        const subMap = new Map();
        tm.children.forEach(s => { if (s && s.id) subMap.set(s.id, s); });

        (em.children || []).forEach(es => {
          if (!es || !es.id) return;
          let ts = subMap.get(es.id);
          if (!ts) {
            ts = cloneObj(es);
            tm.children.push(ts);
            subMap.set(ts.id, ts);
            (ts.tags || []).forEach(t => {
              const k = normMergeKey(t && t.en, ts.id);
              if (k) globalTagKeys.add(k);
            });
            return;
          }
          ts.tags = Array.isArray(ts.tags) ? ts.tags : [];
          const tagKeyMap = new Map();
          ts.tags.forEach((t, idx) => {
            const k = normMergeKey(t && t.en, ts.id);
            if (k) tagKeyMap.set(k, idx);
          });
          (es.tags || []).forEach(et => {
            if (!et || !et.en) return;
            const k = normMergeKey(et.en, es.id);
            if (!k) return;
            if (tagKeyMap.has(k)) {
              const exObj = ts.tags[tagKeyMap.get(k)];
              if (et.zh && !exObj.zh) exObj.zh = et.zh;
              if (et.desc && !exObj.desc) exObj.desc = et.desc;
              if (et.kw && !exObj.kw) exObj.kw = et.kw;
              if (et.count && !exObj.count) exObj.count = et.count;
              if (Array.isArray(et.topTags) && !exObj.topTags) exObj.topTags = et.topTags;
              if (!exObj.rating && et.rating) exObj.rating = et.rating;
              if (typeof exObj.nsfw !== 'boolean' && typeof et.nsfw === 'boolean') exObj.nsfw = et.nsfw;
              if (et.isNew) exObj.isNew = true;
            } else if (!globalTagKeys.has(k)) {
              globalTagKeys.add(k);
              tagKeyMap.set(k, ts.tags.length);
              ts.tags.push(cloneObj(et));
            }
          });
        });
      });
      return out;
    },

    initSync() {
      try {
        if (!IS_FILE_EPHEMERAL && localStorage.getItem('pg_v134_taxonomy_migrated') !== '1') {
          localStorage.removeItem(LAYOUT_LS_KEY);
          localStorage.removeItem(TAG_TREE_LS_KEY);
          localStorage.removeItem(CHAR_TREE_LS_KEY);
          localStorage.removeItem(USER_DATA_LS_KEY);
          const rawAppLs = localStorage.getItem('pg_forge_v120');
          if (rawAppLs) {
            const parsedApp = JSON.parse(rawAppLs);
            if (parsedApp && typeof parsedApp === 'object') {
              delete parsedApp.customTagCats;
              delete parsedApp.custom;
              delete parsedApp.ratingOverrides;
              delete parsedApp.nsfwCustomOn;
              delete parsedApp.nsfwCustomOff;
              delete parsedApp.randCfg;
              delete parsedApp.tagSortMode;
              parsedApp.recentTags = [];
              parsedApp.history = [];
              parsedApp.recentChars = [];
              parsedApp.recentCharTags = [];
              parsedApp.seenNewTags = [];
              localStorage.setItem('pg_forge_v120', JSON.stringify(parsedApp));
            }
          }
          localStorage.setItem('pg_v133_migrated', '1');
          localStorage.setItem('pg_v134_taxonomy_migrated', '1');
        }
        if (!IS_FILE_EPHEMERAL && localStorage.getItem('pg_v135_rand_calibrated') !== '1') {
          localStorage.removeItem(USER_DATA_LS_KEY);
          const rawAppLs2 = localStorage.getItem('pg_forge_v120');
          if (rawAppLs2) {
            const parsedApp2 = JSON.parse(rawAppLs2);
            if (parsedApp2 && typeof parsedApp2 === 'object') {
              delete parsedApp2.randCfg;
              if (parsedApp2.settings && typeof parsedApp2.settings === 'object') {
                delete parsedApp2.settings.randCfg;
              }
              localStorage.setItem('pg_forge_v120', JSON.stringify(parsedApp2));
            }
          }
          localStorage.setItem('pg_v135_rand_calibrated', '1');
        }
      } catch (e) {}
      const extTree = Array.isArray(window.__EXT_TAG_TREE__) ? cloneObj(window.__EXT_TAG_TREE__) : [];
      const extTs = String(window.__EXT_TAG_TREE_TS__ || '');
      let baseTree = extTree;

      if (!IS_FILE_EPHEMERAL && extTree.length > 0) {
        try {
          const rawMirror = localStorage.getItem(TAG_TREE_LS_KEY);
          if (rawMirror) {
            const parsedM = JSON.parse(rawMirror);
            if (parsedM && Array.isArray(parsedM.majors) && parsedM.majors.length > 0) {
              if (parsedM.unsynced) {
                // 若有未落盘的离线新增/导入标签，与外部 tags-loader.js 合并，绝不互相覆盖丢失
                baseTree = this.mergeTagTrees(extTree, parsedM.majors);
              } else if (extTs && parsedM.baseTreeTs && extTs !== parsedM.baseTreeTs) {
                // 外部文件夹的 tags-loader.js 已更新（如从另一台电脑打包发来的新文件夹），以外部文件夹为准并合并
                baseTree = this.mergeTagTrees(extTree, []);
              } else {
                baseTree = this.mergeTagTrees(extTree, parsedM.majors);
              }
            }
          }
        } catch (e) {}
      }

      // 若 user-data-loader.js / user-data.json 中带有 tagTreeBackup 冗余备份，一并合并进来（跨电脑双保险）
      const extU = window.__EXT_USER_DATA__;
      if (extU && Array.isArray(extU.tagTreeBackup) && extU.tagTreeBackup.length > 0) {
        baseTree = this.mergeTagTrees(baseTree, extU.tagTreeBackup);
      }

      this.majors = baseTree;
      if (this.coreDataReady || this.majors.length > 0) {
        if (!this.majors.some(m => m && m.id === 'negative')) {
          this.majors.push({
            id: 'negative',
            name: '负面提示词',
            icon: '⛔',
            level: 1,
            order: 99,
            file: 'negative/negative.json',
            subDir: 'negative',
            updatedAt: new Date().toISOString(),
            children: []
          });
        }
        this.cleanupRedundantInTree();
      }
      window.PG_TAGS = flattenTreeToPgTags(this.majors);

      let baseCharTree = Array.isArray(window.__EXT_CHAR_TREE__) ? cloneObj(window.__EXT_CHAR_TREE__) : [];
      if (!IS_FILE_EPHEMERAL && baseCharTree.length > 0) {
        try {
          const rawCM = localStorage.getItem(CHAR_TREE_LS_KEY);
          if (rawCM) {
            const parsedCM = JSON.parse(rawCM);
            if (parsedCM && Array.isArray(parsedCM.majors) && parsedCM.majors.length > 0 && parsedCM.unsynced) {
              baseCharTree = cloneObj(parsedCM.majors);
            }
          }
        } catch (e) {}
      }
      this.charMajors = baseCharTree;
      window.PG_CHARACTERS = flattenCharTreeToPgCharacters(this.charMajors);

      this.helpMd = window.__DEFAULT_HELP_MD__ || '';
      this.changelogMd = window.__DEFAULT_CHANGELOG_MD__ || '';

      let extUser = (window.__EXT_USER_DATA__ && typeof window.__EXT_USER_DATA__ === 'object') ? window.__EXT_USER_DATA__ : null;
      if (!IS_FILE_EPHEMERAL) try {
        const lsUser = localStorage.getItem(USER_DATA_LS_KEY);
        if (lsUser) {
          const parsedU = JSON.parse(lsUser);
          if (parsedU && typeof parsedU === 'object') {
            if (!extUser) {
              extUser = parsedU;
            } else {
              const delSaves = mergeTombstoneMaps(extUser.deletedSaveIds, parsedU.deletedSaveIds, 300);
              const delHist = mergeTombstoneMaps(extUser.deletedHistorySigs, parsedU.deletedHistorySigs, 300);
              const clearedAt = Math.max(Number(extUser.historyClearedAt || 0), Number(parsedU.historyClearedAt || 0));
              const mergeSaves = (a, b) => {
                const map = new Map();
                const pushS = s => {
                  if (!s || !s.id) return;
                  const sTs = Number(s.updatedAtMs || 0);
                  const dTs = Number(delSaves[s.id] || 0);
                  if (dTs && (!sTs || dTs >= sTs)) return;
                  const prev = map.get(s.id);
                  const pTs = prev ? Number(prev.updatedAtMs || 0) : 0;
                  if (!prev || sTs > pTs || (!sTs && !pTs && String(s.at || '') > String(prev.at || ''))) {
                    map.set(s.id, s);
                  }
                };
                (Array.isArray(a) ? a : []).forEach(pushS);
                (Array.isArray(b) ? b : []).forEach(pushS);
                return Array.from(map.values());
              };
              const mergeHist = (a, b) => {
                const map = new Map();
                const pushH = h => {
                  if (!h || !h.t || !Array.isArray(h.pos)) return;
                  const sig = h.pos.join('|') + '#' + (Array.isArray(h.neg) ? h.neg.join('|') : '');
                  const ht = Number(h.t || 0);
                  if (clearedAt && ht <= clearedAt) return;
                  const dt = Number(delHist[sig] || 0);
                  if (dt && ht <= dt) return;
                  const prev = map.get(sig);
                  if (!prev || ht > Number(prev.t)) map.set(sig, h);
                };
                (Array.isArray(a) ? a : []).forEach(pushH);
                (Array.isArray(b) ? b : []).forEach(pushH);
                return Array.from(map.values()).sort((x, y) => Number(y.t || 0) - Number(x.t || 0)).slice(0, 40);
              };
              if (parsedU.updatedAt && (!extUser.updatedAt || parsedU.updatedAt > extUser.updatedAt)) {
                extUser = {
                  ...extUser,
                  ...parsedU,
                  deletedSaveIds: delSaves,
                  deletedHistorySigs: delHist,
                  historyClearedAt: clearedAt,
                  saves: mergeSaves(extUser.saves, parsedU.saves),
                  history: mergeHist(extUser.history, parsedU.history),
                  customTagCats: (Array.isArray(extUser.customTagCats) && extUser.customTagCats.some(c => c.tags && c.tags.length))
                    ? extUser.customTagCats
                    : (parsedU.customTagCats || extUser.customTagCats || []),
                  custom: (Array.isArray(extUser.custom) && extUser.custom.length)
                    ? extUser.custom
                    : (parsedU.custom || [])
                };
              } else {
                extUser = {
                  ...extUser,
                  deletedSaveIds: delSaves,
                  deletedHistorySigs: delHist,
                  historyClearedAt: clearedAt,
                  saves: mergeSaves(parsedU.saves, extUser.saves),
                  history: mergeHist(parsedU.history, extUser.history)
                };
              }
            }
          }
        }
      } catch (e) {}
      this.userData = extUser;

      if (!IS_FILE_EPHEMERAL) try {
        const savedLayout = localStorage.getItem(LAYOUT_LS_KEY);
        if (savedLayout) {
          const parsedL = JSON.parse(savedLayout);
          if (parsedL && typeof parsedL === 'object') this.layoutOrder = parsedL;
        }
      } catch (e) {}
      if (!this.layoutOrder && extUser && extUser.layoutOrder) {
        this.layoutOrder = extUser.layoutOrder;
      }
      if (!this.layoutOrder) {
        this.layoutOrder = {
          majorOrder: this.majors.map(m => m.id),
          subOrderByMajor: Object.fromEntries(this.majors.map(m => [m.id, (m.children || []).map(s => s.id)])),
          allSubOrder: this.majors.flatMap(m => (m.children || []).map(s => s.id)),
          charSubOrderByMode: {}
        };
      }
      this.cleanupRedundantInTree();
      return this.majors;
    },

    saveLocalMirror(markUnsynced) {
      this.cleanupRedundantInTree();
      window.PG_TAGS = flattenTreeToPgTags(this.majors);
      if (IS_FILE_EPHEMERAL) return;
      // 重要：当尚未载入完整外部词库（仅含保底 negative 1 个分类）时，绝不覆盖 localStorage 镜像！
      if (this.majors.length <= 1 && (!this.majors[0] || this.majors[0].id === 'negative') && (!this.majors[0].children || !this.majors[0].children.length)) {
        return;
      }
      try {
        let unsynced = false;
        if (typeof markUnsynced === 'boolean') {
          unsynced = markUnsynced;
        } else {
          const prevRaw = localStorage.getItem(TAG_TREE_LS_KEY);
          if (prevRaw) {
            const prev = JSON.parse(prevRaw);
            unsynced = !!(prev && prev.unsynced);
          }
        }
        localStorage.setItem(TAG_TREE_LS_KEY, JSON.stringify({
          updatedAt: new Date().toISOString(),
          baseTreeTs: String(window.__EXT_TAG_TREE_TS__ || ''),
          unsynced,
          majors: this.majors
        }));
      } catch (e) {}
    },

    saveCharLocalMirror(markUnsynced) {
      window.PG_CHARACTERS = flattenCharTreeToPgCharacters(this.charMajors);
      if (IS_FILE_EPHEMERAL) return;
      if (!this.charMajors || !this.charMajors.length) return;
      try {
        localStorage.setItem(CHAR_TREE_LS_KEY, JSON.stringify({
          updatedAt: new Date().toISOString(),
          unsynced: !!markUnsynced,
          majors: this.charMajors
        }));
      } catch (e) {}
    },

    saveLayoutLocalMirror(layoutObj) {
      if (layoutObj) this.layoutOrder = layoutObj;
      if (IS_FILE_EPHEMERAL) return;
      try {
        localStorage.setItem(LAYOUT_LS_KEY, JSON.stringify(this.layoutOrder));
      } catch (e) {}
    },

    /* (2.9 跨电脑打包落盘保障) 支持通过浏览器 File System Access API 直接写入本地项目文件夹 tags/ 与 user-data.json */
    async writeTextViaDirHandle(relPath, content) {
      if (!this.dirHandle) return false;
      try {
        const parts = String(relPath).replace(/^\/+/, '').split('/').filter(Boolean);
        let curDir = this.dirHandle;
        for (let i = 0; i < parts.length - 1; i++) {
          curDir = await curDir.getDirectoryHandle(parts[i], { create: true });
        }
        const fileHandle = await curDir.getFileHandle(parts[parts.length - 1], { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      } catch (e) {
        return false;
      }
    },

    async syncTreeToBrowserDirHandle() {
      if (!this.dirHandle) return false;
      try {
        const ts = new Date().toISOString();
        window.__EXT_TAG_TREE_TS__ = ts;
        await this.writeTextViaDirHandle(
          'tags/tags-loader.js',
          '/* External Tag Library Loader (auto-synced with tags/<major>/<major>_<sub>.json) */\nwindow.__EXT_TAG_TREE_TS__ = ' + JSON.stringify(ts) + ';\nwindow.__EXT_TAG_TREE__ = ' + JSON.stringify(this.majors) + ';\n'
        );
        const manifest = {
          schema: 'danbooru-prompt-external-tags-v2',
          version: '1.3',
          type: 'tag_tree_manifest',
          updatedAt: ts,
          majors: this.majors.map((m, idx) => ({
            id: m.id,
            name: m.name,
            icon: m.icon || '📁',
            order: m.order || idx + 1,
            file: `${m.id}/${m.id}.json`,
            subDir: m.id,
            subCount: Array.isArray(m.children) ? m.children.length : 0,
            tagCount: (m.children || []).reduce((s, c) => s + ((c.tags && c.tags.length) || 0), 0)
          }))
        };
        await this.writeTextViaDirHandle('tags/index.json', JSON.stringify(manifest, null, 2) + '\n');
        for (let idx = 0; idx < this.majors.length; idx++) {
          const m = this.majors[idx];
          const mid = m.id;
          const childrenMeta = (m.children || []).map((c, cIdx) => {
            const sShort = c.id.startsWith(mid + '_') && c.id !== mid ? c.id.slice(mid.length + 1) : c.id;
            return {
              id: c.id,
              name: c.name || c.id,
              icon: c.icon || '•',
              order: c.order || cIdx + 1,
              file: `${mid}/${mid}_${sShort}.json`
            };
          });
          await this.writeTextViaDirHandle(`tags/${mid}/${mid}.json`, JSON.stringify({
            id: mid,
            name: m.name || mid,
            icon: m.icon || '📁',
            level: 1,
            order: m.order || idx + 1,
            file: `${mid}/${mid}.json`,
            subDir: mid,
            updatedAt: ts,
            children: childrenMeta
          }, null, 2) + '\n');
          for (let cIdx = 0; cIdx < (m.children || []).length; cIdx++) {
            const sub = m.children[cIdx];
            const sShort = sub.id.startsWith(mid + '_') && sub.id !== mid ? sub.id.slice(mid.length + 1) : sub.id;
            await this.writeTextViaDirHandle(`tags/${mid}/${mid}_${sShort}.json`, JSON.stringify({
              id: sub.id,
              name: sub.name || sub.id,
              icon: sub.icon || '•',
              parentId: mid,
              level: 2,
              order: sub.order || cIdx + 1,
              file: `${mid}/${mid}_${sShort}.json`,
              updatedAt: ts,
              children: [],
              tags: sub.tags || []
            }, null, 2) + '\n');
          }
        }
        return true;
      } catch (e) {
        return false;
      }
    },

    async syncCharTreeToBrowserDirHandle() {
      if (!this.dirHandle) return false;
      try {
        const ts = new Date().toISOString();
        const manifestMajors = [];
        const manifestV2Majors = [];
        for (let idx = 0; idx < (this.charMajors || []).length; idx++) {
          const m = this.charMajors[idx];
          if (!m || !m.id) continue;
          const mid = safeId(m.id);
          const childrenMeta = [];
          for (let sIdx = 0; sIdx < (m.children || []).length; sIdx++) {
            const s = m.children[sIdx];
            if (!s || !s.id) continue;
            const sid = safeId(s.id);
            const chars = Array.isArray(s.characters) ? s.characters : [];
            const sObj = {
              id: sid,
              name: s.name || sid,
              parentId: mid,
              order: sIdx + 1,
              file: `${mid}/${sid}.json`,
              characters: chars
            };
            await this.writeTextViaDirHandle(`tags/_characters_/${mid}/${sid}.json`, JSON.stringify(sObj, null, 2) + '\n');
            childrenMeta.push({ id: sid, name: sObj.name, order: sIdx + 1, count: chars.length, file: sObj.file });
          }
          const totalCount = childrenMeta.reduce((acc, c) => acc + c.count, 0);
          const mObj = {
            id: mid,
            name: m.name || mid,
            icon: m.icon || '🎮',
            order: idx + 1,
            file: `${mid}.json`,
            subDir: mid,
            children: childrenMeta,
            count: totalCount
          };
          await this.writeTextViaDirHandle(`tags/_characters_/${mid}.json`, JSON.stringify(mObj, null, 2) + '\n');
          manifestMajors.push({ id: mid, name: mObj.name, icon: mObj.icon, order: idx + 1, file: mObj.file });
          manifestV2Majors.push({ id: mid, name: mObj.name, icon: mObj.icon, order: idx + 1, file: mObj.file, subCount: childrenMeta.length, count: totalCount });
        }
        await this.writeTextViaDirHandle('tags/_characters_/index.json', JSON.stringify({
          app: 'Danbooru Prompt',
          version: '1.3',
          type: 'character_tree_manifest',
          majors: manifestMajors
        }, null, 2) + '\n');
        await this.writeTextViaDirHandle('tags/_characters_/manifest.json', JSON.stringify({
          schema: 'danbooru-prompt-external-characters-v2',
          version: '1.3',
          updatedAt: ts,
          majors: manifestV2Majors
        }, null, 2) + '\n');
        await this.writeTextViaDirHandle(
          'tags/_characters_/chars-loader.js',
          '/* Danbooru Prompt V1.3 · 外部角色文件夹 (tags/_characters_/) 同步加载器 */\nwindow.__EXT_CHAR_TREE__ = ' + JSON.stringify(this.charMajors || []) + ';\n'
        );
        return true;
      } catch (e) {
        return false;
      }
    },

    async mountBrowserDirectory() {
      if (typeof window.showDirectoryPicker !== 'function') {
        return { ok: false, error: '当前浏览器不支持目录直写，请运行「启动.bat」' };
      }
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        if (!handle) return { ok: false };
        this.dirHandle = handle;
        this.mode = 'browser-fs';
        await this.syncTreeToBrowserDirHandle();
        await this.syncCharTreeToBrowserDirHandle();
        if (this.userData) {
          await this.writeTextViaDirHandle('user-data.json', JSON.stringify(this.userData, null, 2) + '\n');
          await this.writeTextViaDirHandle('js/user-data-loader.js', '/* Danbooru Prompt · 用户操作数据外置加载器 */\nwindow.__EXT_USER_DATA__ = ' + JSON.stringify(this.userData) + ';\n');
        }
        this.saveLocalMirror(false);
        return { ok: true, mode: 'browser-fs', name: handle.name };
      } catch (e) {
        return { ok: false, error: String(e && e.message || e) };
      }
    },

    handleExternalUserDataReset(freshData) {
      const clean = (freshData && typeof freshData === 'object') ? cloneObj(freshData) : {};
      clearStaleUserDataLocalStorage();
      if (clean.profileId) saveUserDataProfileId(clean.profileId);
      this.userData = clean;
      window.__EXT_USER_DATA__ = clean;
      if (clean.layoutOrder && typeof clean.layoutOrder === 'object') {
        this.layoutOrder = cloneObj(clean.layoutOrder);
      }
      if (typeof window.__ON_USER_DATA_RESET__ === 'function') {
        try { window.__ON_USER_DATA_RESET__(clean); } catch (e) {}
      }
    },

    async persistUserData(uData) {
      if (!uData || typeof uData !== 'object') return;
      if (IS_FILE_EPHEMERAL && !this.dirHandle) return { ok: false, mode: 'ephemeral' };
      const curProfileId = (this.userData && typeof this.userData.profileId === 'string' && this.userData.profileId.trim())
        || (window.__EXT_USER_DATA__ && typeof window.__EXT_USER_DATA__.profileId === 'string' && window.__EXT_USER_DATA__.profileId.trim())
        || safeGetSavedProfileId();
      const payload = {
        ...uData,
        ...(curProfileId ? { profileId: curProfileId } : {}),
        freshReset: false,
        layoutOrder: this.layoutOrder,
        updatedAt: new Date().toISOString()
      };
      delete payload.undoStack;
      delete payload.redoStack;
      delete payload.tagTreeBackup;
      this.userData = payload;
      if (!IS_FILE_EPHEMERAL) {
        try {
          localStorage.setItem(USER_DATA_LS_KEY, JSON.stringify(payload));
        } catch (e) {}
      }
      if (this.dirHandle) {
        await this.writeTextViaDirHandle('user-data.json', JSON.stringify(payload, null, 2) + '\n');
        await this.writeTextViaDirHandle('js/user-data-loader.js', '/* Danbooru Prompt · 用户操作数据外置加载器 */\nwindow.__EXT_USER_DATA__ = ' + JSON.stringify(payload) + ';\n');
      }
      if (!IS_FILE_EPHEMERAL) {
        const bases = this.getServerBases();
        for (const base of bases) {
          try {
            const r = await fetch(base + '/api/userdata', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            if (r.ok) {
              const j = await r.json().catch(() => null);
              if (j && j.resetDetected && j.data) {
                this.mode = 'server-fs';
                this.serverBase = base;
                this.handleExternalUserDataReset(j.data);
                return { ok: false, resetDetected: true, mode: 'server-fs', data: j.data };
              }
              if (j && j.data && typeof j.data === 'object') {
                this.userData = j.data;
                window.__EXT_USER_DATA__ = j.data;
                if (j.data.profileId) saveUserDataProfileId(j.data.profileId);
              }
              this.mode = 'server-fs';
              this.serverBase = base;
              return { ok: true, mode: 'server-fs' };
            }
          } catch (e) {}
        }
      }
      return { ok: true, mode: this.dirHandle ? 'browser-fs' : 'local-mirror' };
    },

    async persistLayoutFile(layoutObj) {
      this.saveLayoutLocalMirror(layoutObj);
      if (IS_FILE_EPHEMERAL && !this.dirHandle) return { ok: false, mode: 'ephemeral' };
      if (this.dirHandle) {
        await this.writeTextViaDirHandle('layout-order.json', JSON.stringify(this.layoutOrder, null, 2) + '\n');
      }
      const bases = this.getServerBases();
      for (const base of bases) {
        try {
          const r = await fetch(base + '/api/layout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this.layoutOrder)
          });
          if (r.ok) {
            this.mode = 'server-fs';
            this.serverBase = base;
            return { ok: true, mode: 'server-fs' };
          }
        } catch (e) {}
      }
      return { ok: true, mode: this.dirHandle ? 'browser-fs' : 'local-mirror' };
    },

    async syncCharsFromFlatList(flatChars) {
      const gameIps = new Set(['明日方舟','原神','崩坏：星穹铁道','鸣潮','蔚蓝档案','王者荣耀','东方Project','崩坏3','碧蓝航线','妮姬','火焰纹章','绝区零','少女前线','公主连结','战双帕弥什','舰队Collection','其他游戏']);
      const vtuberIps = new Set(['hololive']);
      const stableSubSlug = (raw, fallbackName) => {
        const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
        if (cleaned) return cleaned;
        const src = String(fallbackName || raw || 'custom');
        let h = 2166136261;
        for (let i = 0; i < src.length; i++) {
          h ^= src.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return 'sub_' + (h >>> 0).toString(36);
      };
      const groups = [
        { id: 'games', name: '🎮 游戏', icon: '🎮', map: new Map() },
        { id: 'anime', name: '📺 番剧', icon: '📺', map: new Map() },
        { id: 'vtuber', name: '🎤 VTuber', icon: '🎤', map: new Map() },
        { id: 'custom', name: '⭐ 自定义角色', icon: '⭐', map: new Map() }
      ];
      const gById = Object.fromEntries(groups.map(g => [g.id, g]));
      (Array.isArray(this.charMajors) ? this.charMajors : []).forEach(em => {
        const grp = em && gById[em.id];
        if (!grp) return;
        (Array.isArray(em.children) ? em.children : []).forEach(es => {
          if (!es || !es.id) return;
          if (!es.characters || es.characters.length === 0) {
            grp.map.set(es.id, {
              id: es.id,
              name: es.name || es.id,
              parentId: grp.id,
              file: es.file || (grp.id + '/' + es.id + '.json'),
              characters: []
            });
          }
        });
      });
      (flatChars || []).forEach(c => {
        const gm = c.game || '自定义';
        let mid = c.majorId || 'custom';
        let subName = gm;
        let subId = stableSubSlug(c.subId || c.gameTag, gm);
        if (!c.majorId) {
          if (vtuberIps.has(gm)) { mid = 'vtuber'; }
          else if (gameIps.has(gm)) { mid = 'games'; }
          else if (!c.custom) { mid = 'anime'; subName = '热门番剧'; subId = 'hot_anime'; }
        }
        const grp = gById[mid] || gById.games;
        if (!grp.map.has(subId)) {
          grp.map.set(subId, {
            id: subId,
            name: subName,
            parentId: grp.id,
            file: grp.id + '/' + subId + '.json',
            characters: []
          });
        }
        const chPayload = {
          game: gm,
          gameTag: c.gameTag || subId,
          name: c.name,
          tag: c.tag || '',
          charZh: c.charZh || c.name,
          isNew: !!c.isNew,
          auto: Array.isArray(c.auto) ? c.auto.map(a => (a.zh ? a.en + '|' + a.zh : a.en)).join(';') : String(c.auto || '')
        };
        if (c.key) chPayload.key = c.key;
        if (c.desc) chPayload.desc = String(c.desc).trim();
        grp.map.get(subId).characters.push(chPayload);
      });
      this.charMajors = groups.map((g, idx) => ({
        id: g.id,
        name: g.name,
        icon: g.icon,
        order: idx + 1,
        file: g.id + '.json',
        subDir: g.id,
        children: Array.from(g.map.values())
      }));
      this.saveCharLocalMirror(true);
      if (IS_FILE_EPHEMERAL && !this.dirHandle) return { ok: false, mode: 'ephemeral' };
      const bases = this.getServerBases();
      for (const base of bases) {
        try {
          const r = await fetch(base + '/api/chars/op', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'sync_all', majors: this.charMajors })
          });
          if (r.ok) {
            this.mode = 'server-fs';
            this.serverBase = base;
            this.saveCharLocalMirror(false);
            return { ok: true, mode: 'server-fs' };
          }
        } catch (e) {}
      }
      if (this.dirHandle) {
        try {
          const okChar = await this.syncCharTreeToBrowserDirHandle();
          if (okChar) {
            this.saveCharLocalMirror(false);
            return { ok: true, mode: 'browser-fs' };
          }
        } catch (e) {}
      }
      return { ok: true, mode: 'local-mirror' };
    },

    async fetchHelpMd() {
      const candidates = [];
      for (const base of this.getServerBases()) {
        candidates.push(base + '/api/help');
        candidates.push(base + '/help.md');
      }
      for (const u of candidates) {
        try {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 900);
          const r = await fetch(u, { signal: ctl.signal, cache: 'no-store' });
          clearTimeout(timer);
          if (r.ok) {
            if (u.endsWith('/api/help')) {
              const d = await r.json();
              if (d && d.ok && d.md) {
                this.helpMd = d.md;
                return d.md;
              }
            } else {
              const txt = await r.text();
              if (txt && txt.trim()) {
                this.helpMd = txt;
                return txt;
              }
            }
          }
        } catch (e) {}
      }
      return this.helpMd || window.__DEFAULT_HELP_MD__ || '# Danbooru Prompt\n请确保项目目录下存在 `help.md` 文件。';
    },

    async fetchChangelogMd() {
      const candidates = [];
      for (const base of this.getServerBases()) {
        candidates.push(base + '/api/changelog');
        candidates.push(base + '/update.md');
      }
      for (const u of candidates) {
        try {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 900);
          const r = await fetch(u, { signal: ctl.signal, cache: 'no-store' });
          clearTimeout(timer);
          if (r.ok) {
            if (u.endsWith('/api/changelog')) {
              const d = await r.json();
              if (d && d.ok && d.md) {
                this.changelogMd = d.md;
                return d.md;
              }
            } else {
              const txt = await r.text();
              if (txt && txt.trim()) {
                this.changelogMd = txt;
                return txt;
              }
            }
          }
        } catch (e) {}
      }
      return this.changelogMd || window.__DEFAULT_CHANGELOG_MD__ || '# 更新日志\n请确保项目目录下存在 `update.md` 文件。';
    },

    async fetchLiveUserData() {
      const candidates = this.getServerBases();
      for (const base of candidates) {
        try {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 1400);
          const r = await fetch(base + '/api/userdata', { signal: ctl.signal, cache: 'no-store' });
          clearTimeout(timer);
          if (r.ok) {
            const d = await r.json();
            const uData = (d && d.data && typeof d.data === 'object') ? d.data : {};
            this.serverBase = base;
            const resetDetected = reconcileUserDataProfileReset(uData);
            if (resetDetected) {
              this.handleExternalUserDataReset(uData);
              return { ok: true, resetDetected: true, base, data: uData };
            }
            this.userData = uData;
            window.__EXT_USER_DATA__ = uData;
            return { ok: true, resetDetected: false, base, data: uData };
          }
        } catch (e) {}
      }
      return { ok: false, resetDetected: false, base: this.serverBase || '', data: this.userData || window.__EXT_USER_DATA__ || null };
    },

    async syncUserDataPatch(patchBuilder) {
      const live = await this.fetchLiveUserData();
      if (live && live.resetDetected) {
        return { ok: false, resetDetected: true, data: live.data };
      }
      const baseData = (live && live.data && typeof live.data === 'object')
        ? cloneObj(live.data)
        : cloneObj(this.userData || window.__EXT_USER_DATA__ || {});
      const merged = (typeof patchBuilder === 'function')
        ? patchBuilder(baseData)
        : { ...baseData, ...(patchBuilder || {}) };
      if (!merged || typeof merged !== 'object') return { ok: false };
      const curPid = (baseData && typeof baseData.profileId === 'string' && baseData.profileId.trim())
        || (merged.profileId && String(merged.profileId).trim())
        || safeGetSavedProfileId();
      if (curPid) merged.profileId = curPid;
      merged.freshReset = false;
      merged.updatedAt = new Date().toISOString();
      delete merged.undoStack;
      delete merged.redoStack;
      delete merged.tagTreeBackup;
      this.userData = merged;
      window.__EXT_USER_DATA__ = merged;
      if (!IS_FILE_EPHEMERAL) {
        try { localStorage.setItem(USER_DATA_LS_KEY, JSON.stringify(merged)); } catch (e) {}
      }
      if (this.dirHandle) {
        try {
          await this.writeTextViaDirHandle('user-data.json', JSON.stringify(merged, null, 2) + '\n');
          await this.writeTextViaDirHandle('js/user-data-loader.js', '/* Danbooru Prompt V1.3 · 用户操作数据外置加载器 */\nwindow.__EXT_USER_DATA__ = ' + JSON.stringify(merged) + ';\n');
        } catch (e) {}
      }
      const candidates = this.getServerBases();
      for (const base of candidates) {
        try {
          const r = await fetch(base + '/api/userdata', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(merged)
          });
          if (r.ok) {
            const j = await r.json().catch(() => null);
            if (j && j.resetDetected && j.data) {
              this.serverBase = base;
              this.handleExternalUserDataReset(j.data);
              return { ok: false, resetDetected: true, mode: 'server-fs', base, data: j.data };
            }
            const saved = (j && j.data && typeof j.data === 'object') ? j.data : merged;
            this.serverBase = base;
            if (IS_FILE_EPHEMERAL) this.mode = 'server-sync';
            this.userData = saved;
            window.__EXT_USER_DATA__ = saved;
            if (saved.profileId) saveUserDataProfileId(saved.profileId);
            return { ok: true, mode: 'server-fs', base, data: saved };
          }
        } catch (e) {}
      }
      return { ok: !!this.dirHandle, mode: this.dirHandle ? 'browser-fs' : 'offline', data: merged };
    },

    async connectExternalFiles() {
      if (IS_FILE_EPHEMERAL) {
        const live = await this.fetchLiveUserData();
        if (live && live.ok) {
          this.mode = 'server-sync';
          this.serverBase = live.base;
          return { ok: true, mode: 'ephemeral-server', base: live.base, userData: live.data, resetDetected: !!live.resetDetected };
        }
        return { ok: false, mode: 'ephemeral' };
      }
      const candidates = this.getServerBases();

      let unsyncedMirror = null;
      try {
        const rawM = localStorage.getItem(TAG_TREE_LS_KEY);
        if (rawM) {
          const pm = JSON.parse(rawM);
          if (pm && pm.unsynced && Array.isArray(pm.majors) && pm.majors.length > 0) {
            unsyncedMirror = pm.majors;
          }
        }
      } catch (e) {}

      for (const base of candidates) {
        try {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 1500);
          const r = await fetch(base + '/api/tags/tree', { signal: ctl.signal, cache: 'no-store' });
          clearTimeout(timer);
          if (r.ok) {
            const d = await r.json();
            if (d && d.ok && Array.isArray(d.majors)) {
              this.mode = 'server-fs';
              this.serverBase = base;
              let mergedTree = d.majors;
              if (unsyncedMirror) {
                mergedTree = this.mergeTagTrees(d.majors, unsyncedMirror);
                try {
                  const rs = await fetch(base + '/api/tags/op', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'sync_all', majors: mergedTree })
                  });
                  if (rs.ok) {
                    const ds = await rs.json();
                    if (ds && ds.ok && Array.isArray(ds.majors)) mergedTree = ds.majors;
                  }
                } catch (eSync) {}
              }
              this.majors = mergedTree;
              this.saveLocalMirror(false);
              try {
                const rc = await fetch(base + '/api/chars/tree', { cache: 'no-store' });
                if (rc.ok) {
                  const dc = await rc.json();
                  if (dc && dc.ok && Array.isArray(dc.majors)) {
                    this.charMajors = dc.majors;
                    this.saveCharLocalMirror(false);
                  }
                }
              } catch (e2) {}
              try {
                const rl = await fetch(base + '/api/layout', { cache: 'no-store' });
                if (rl.ok) {
                  const dl = await rl.json();
                  if (dl && dl.ok && dl.layout) {
                    this.saveLayoutLocalMirror(dl.layout);
                  }
                }
              } catch (e3) {}
              let resetDetected = false;
              try {
                const ru = await fetch(base + '/api/userdata', { cache: 'no-store' });
                if (ru.ok) {
                  const du = await ru.json();
                  if (du && du.ok && du.data) {
                    resetDetected = reconcileUserDataProfileReset(du.data);
                    if (resetDetected) {
                      this.handleExternalUserDataReset(du.data);
                    } else {
                      this.userData = du.data;
                      window.__EXT_USER_DATA__ = du.data;
                    }
                  }
                }
              } catch (e4) {}
              return { ok: true, mode: 'server-fs', base, resetDetected };
            }
          }
        } catch (e) { /* try next */ }
      }
      return { ok: false, mode: this.mode };
    },

    async persistOp(payload) {
      this.saveLocalMirror(true);
      if (IS_FILE_EPHEMERAL && !this.dirHandle) return { ok: false, mode: 'ephemeral' };
      const bases = this.getServerBases();

      for (const base of bases) {
        try {
          const r = await fetch(base + '/api/tags/op', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (r.ok) {
            const d = await r.json();
            this.mode = 'server-fs';
            this.serverBase = base;
            if (d && d.ok && Array.isArray(d.majors)) {
              this.majors = d.majors;
            }
            this.saveLocalMirror(false);
            return { ok: true, mode: 'server-fs' };
          }
        } catch (e) {}
      }

      // 若未启动 tag-server.mjs 本地服务，且已挂载浏览器目录句柄，则直接通过 File System Access API 写入项目文件夹
      if (this.dirHandle) {
        const ok = await this.syncTreeToBrowserDirHandle();
        if (ok) {
          this.saveLocalMirror(false);
          return { ok: true, mode: 'browser-fs' };
        }
      }
      return { ok: true, mode: 'local-mirror', unsyncedToDisk: true };
    }
  };

  engine.initSync();
  window.PG_TAG_FS = engine;
})();