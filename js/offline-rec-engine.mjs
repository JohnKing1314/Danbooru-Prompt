/**
 * Danbooru Prompt V1.2 · 全量离线共现与画师推荐 SQLite 引擎 (Node.js 原生 node:sqlite 实现)
 * 要求 Node.js >= 22.5 (本机已验证 Node 24 原生支持)；在旧版 Node 下自动安全降级，不抛出致命错误。
 */
import fs from 'node:fs';
import path from 'node:path';

const CAT_MAP = { 0: 'General', 1: 'Artist', 3: 'Copyright', 4: 'Character', 5: 'Meta' };
const NOISE_TAGS = new Set([
  '1girl', '1boy', 'solo', 'masterpiece', 'best_quality', 'high_quality',
  'highres', 'absurdres', 'incredibly_absurdres', 'very_aesthetic', 'aesthetic',
  'safe', 'nsfw', 'sensitive', 'questionable', 'explicit', 'general',
]);

function normUnder(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (s.startsWith('@')) s = s.slice(1).trim();
  return s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s+/g, '_');
}

function normSpace(raw) {
  return normUnder(raw).replace(/_/g, ' ');
}

export class OfflineRecEngine {
  constructor(sqlitePath, aliasGetter) {
    this.sqlitePath = sqlitePath;
    this.aliasGetter = typeof aliasGetter === 'function' ? aliasGetter : () => ({});
    this.db = null;
    this.dbMtime = 0;
    this.sqliteModule = null;
    this.sqliteChecked = false;
    this.sqliteError = '';
    this.stmts = null;
    this.metaCache = null;
  }

  async init() {
    if (!this.sqliteChecked) {
      this.sqliteChecked = true;
      try {
        this.sqliteModule = await import('node:sqlite');
      } catch (e) {
        this.sqliteModule = null;
        this.sqliteError = String(e && e.message || e);
      }
    }
    return this._ensureOpen();
  }

  _ensureOpen() {
    if (!this.sqliteModule || !this.sqliteModule.DatabaseSync) return false;
    if (!fs.existsSync(this.sqlitePath)) {
      this.close();
      return false;
    }
    try {
      const st = fs.statSync(this.sqlitePath);
      if (this.db && this.dbMtime === st.mtimeMs) return true;
      this.close();
      const { DatabaseSync } = this.sqliteModule;
      this.db = new DatabaseSync(this.sqlitePath, { readOnly: true });
      this.dbMtime = st.mtimeMs;
      this.stmts = {
        metaAll: this.db.prepare('SELECT k, v FROM meta'),
        tagByName: this.db.prepare('SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE name = ?'),
        tagById: this.db.prepare('SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE id = ?'),
        coocBySrc: this.db.prepare('SELECT dst, npmi, cnt FROM cooc WHERE src = ? LIMIT 1500'),
        hasTagArtists: this.db.prepare('SELECT 1 AS ok FROM tag_artists WHERE tag_id = ? LIMIT 1'),
        tagArtistsByTag: this.db.prepare('SELECT artist_id, npmi, cooc FROM tag_artists WHERE tag_id = ? AND cooc >= ?'),
        artistById: this.db.prepare('SELECT id, name, post_count, top_tags FROM artists WHERE id = ?'),
        artistByName: this.db.prepare('SELECT id, name, post_count, top_tags FROM artists WHERE name = ?'),
        groupsByTag: this.db.prepare(
          'SELECT g.id, g.name, g.cn FROM tag_groups tg JOIN groups g ON g.id = tg.group_id WHERE tg.tag_id = ?'
        ),
        tagsByGroup: this.db.prepare(
          'SELECT t.id, t.name, t.cn, t.cat, t.post_count, t.nsfw, t.wiki ' +
          'FROM group_tags gt JOIN tags t ON t.id = gt.tag_id ' +
          'WHERE gt.group_id = ? ORDER BY gt.post_count DESC LIMIT 60'
        ),
      };
      const meta = {};
      for (const r of this.stmts.metaAll.all()) {
        meta[r.k] = r.v;
      }
      this.metaCache = meta;
      return true;
    } catch (e) {
      this.sqliteError = String(e && e.message || e);
      this.close();
      return false;
    }
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch (_) {}
    }
    this.db = null;
    this.dbMtime = 0;
    this.stmts = null;
    this.metaCache = null;
  }

  isReady() {
    return this._ensureOpen();
  }

  getStatus() {
    const ready = this._ensureOpen();
    return {
      engine: ready ? 'sqlite-full' : 'js-fallback',
      sqliteAvailable: ready,
      sqliteError: ready ? '' : this.sqliteError,
      stats: ready ? (this.metaCache || {}) : {},
    };
  }

  _resolveAliasUnder(kUs) {
    const amap = this.aliasGetter() || {};
    const kSp = kUs.replace(/_/g, ' ');
    const hit = amap[kUs] || amap[kSp];
    if (!hit) return '';
    return normUnder(hit);
  }

  _resolveTagRow(raw, allowHeadFallback = false) {
    const kUs = normUnder(raw);
    if (!kUs) return null;
    const origSp = kUs.replace(/_/g, ' ');

    let row = this.stmts.tagByName.get(kUs);
    if (row) return { row, label: origSp, mult: 1.0 };

    const alUs = this._resolveAliasUnder(kUs);
    if (alUs && alUs !== kUs) {
      row = this.stmts.tagByName.get(alUs);
      if (row) return { row, label: origSp, mult: 0.95 };
    }

    if (!kUs.endsWith('s')) {
      row = this.stmts.tagByName.get(kUs + 's');
      if (row) return { row, label: origSp, mult: 0.95 };
    } else if (kUs.length > 3) {
      row = this.stmts.tagByName.get(kUs.slice(0, -1));
      if (row) return { row, label: origSp, mult: 0.95 };
    }

    if (allowHeadFallback && kUs.includes('_')) {
      const parts = kUs.split('_');
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        if (!p || p.length < 3 || NOISE_TAGS.has(p)) continue;
        const cand = this.stmts.tagByName.get(p);
        if (cand && this.stmts.hasTagArtists.get(cand.id)) {
          return { row: cand, label: `${origSp}→${p}`, mult: 0.65 };
        }
      }
    }
    return null;
  }

  _fetchTagsByIds(ids) {
    const out = new Map();
    if (!ids || !ids.length) return out;
    const chunkSize = 400;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.db.prepare(
        `SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE id IN (${placeholders})`
      ).all(...chunk);
      for (const r of rows) out.set(r.id, r);
    }
    return out;
  }

  _fetchArtistsByIds(ids) {
    const out = new Map();
    if (!ids || !ids.length) return out;
    const chunkSize = 400;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.db.prepare(
        `SELECT id, name, post_count, top_tags FROM artists WHERE id IN (${placeholders})`
      ).all(...chunk);
      for (const r of rows) out.set(r.id, r);
    }
    return out;
  }

  _fetchGroupsByTagIds(seedIds) {
    const out = new Map();
    if (!seedIds || !seedIds.length) return out;
    const chunkSize = 400;
    for (let i = 0; i < seedIds.length; i += chunkSize) {
      const chunk = seedIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.db.prepare(
        `SELECT tg.tag_id, g.id, g.name, g.cn FROM tag_groups tg JOIN groups g ON g.id = tg.group_id WHERE tg.tag_id IN (${placeholders})`
      ).all(...chunk);
      for (const r of rows) {
        let list = out.get(r.tag_id);
        if (!list) {
          list = [];
          out.set(r.tag_id, list);
        }
        list.push(r);
      }
    }
    return out;
  }

  recommendRelated({ tags = [], topK = 50, showNsfw = true, categories = null, includeGroups = true } = {}) {
    if (!this._ensureOpen()) return null;
    const limit = Math.min(120, Math.max(1, Number(topK) || 50));
    const catSet = Array.isArray(categories) && categories.length
      ? new Set(categories.map(c => String(c || '').trim()))
      : null;

    const rawList = Array.isArray(tags) ? tags : [];
    const seeds = [];
    const seenSeedIds = new Set();
    const excludeIds = new Set();

    for (const item of rawList) {
      const rawStr = typeof item === 'object' && item ? item.tag : item;
      const trimmed = String(rawStr || '').trim();
      if (!trimmed || trimmed.startsWith('@')) continue;
      const resolved = this._resolveTagRow(trimmed, false);
      if (!resolved) continue;
      excludeIds.add(resolved.row.id);
      if (!seenSeedIds.has(resolved.row.id)) {
        seenSeedIds.add(resolved.row.id);
        seeds.push({ id: resolved.row.id, label: resolved.label });
      }
    }

    if (!seeds.length) {
      return { ok: true, engine: 'sqlite-full', totalCandidates: 0, recommendations: [], groups: [] };
    }

    const scoreMap = new Map();
    for (const sd of seeds) {
      const rows = this.stmts.coocBySrc.all(sd.id);
      for (const r of rows) {
        const dst = r.dst;
        if (excludeIds.has(dst)) continue;
        let entry = scoreMap.get(dst);
        if (!entry) {
          entry = { id: dst, raw: 0, coocCount: 0, hits: 0, sources: [] };
          scoreMap.set(dst, entry);
        }
        entry.raw += r.npmi / 10000.0;
        entry.coocCount += r.cnt;
        entry.hits += 1;
        if (entry.sources.length < 4 && !entry.sources.includes(sd.label)) {
          entry.sources.push(sd.label);
        }
      }
    }

    const ranked = [];
    for (const entry of scoreMap.values()) {
      const finalScore = entry.raw * (1 + 0.25 * (entry.hits - 1));
      ranked.push({ ...entry, finalScore });
    }
    ranked.sort((a, b) => b.finalScore - a.finalScore);

    const recommendations = [];
    const categoryCounts = { General: 0, Character: 0, Copyright: 0 };
    let maxScore = 0;
    const scanCap = Math.min(ranked.length, 400);
    const batchSize = 400;
    for (let offset = 0; offset < ranked.length; offset += batchSize) {
      if (recommendations.length >= limit && offset >= scanCap) break;
      const sliceEnd = Math.min(ranked.length, offset + batchSize);
      const batchIds = [];
      for (let j = offset; j < sliceEnd; j++) batchIds.push(ranked[j].id);
      const tagRowMap = this._fetchTagsByIds(batchIds);
      for (let i = offset; i < sliceEnd; i++) {
        const needMoreRecs = recommendations.length < limit;
        if (!needMoreRecs && i >= scanCap) break;
        const cand = ranked[i];
        const t = tagRowMap.get(cand.id);
        if (!t) continue;
        if (!showNsfw && t.nsfw === 1) continue;
        const catName = CAT_MAP[t.cat] || 'Other';
        if (i < scanCap && Object.prototype.hasOwnProperty.call(categoryCounts, catName)) {
          categoryCounts[catName] += 1;
        }
        if (!needMoreRecs) continue;
        if (catSet && !catSet.has(catName)) continue;
        if (maxScore <= 0) maxScore = cand.finalScore || 0.45;
        const denom = Math.max(maxScore, 0.45);
        recommendations.push({
          tag: t.name.replace(/_/g, ' '),
          cn: t.cn || '',
          category: catName,
          nsfw: t.nsfw === 1,
          score: Number(cand.finalScore.toFixed(4)),
          normScore: Number(Math.min(1.0, cand.finalScore / denom).toFixed(4)),
          coocCount: cand.coocCount,
          postCount: t.post_count,
          hits: cand.hits,
          sources: cand.sources,
          wiki: t.wiki || '',
        });
      }
    }

    const groups = [];
    if (includeGroups) {
      const groupMap = new Map();
      const groupsBySeed = this._fetchGroupsByTagIds(seeds.map(sd => sd.id));
      for (const sd of seeds) {
        const gRows = groupsBySeed.get(sd.id) || [];
        for (const g of gRows) {
          let rec = groupMap.get(g.id);
          if (!rec) {
            rec = { id: g.id, group: g.name, cn: g.cn, hitCount: 0, sources: [] };
            groupMap.set(g.id, rec);
          }
          if (!rec.sources.includes(sd.label)) {
            rec.sources.push(sd.label);
            rec.hitCount += 1;
          }
        }
      }
      const sortedGroups = Array.from(groupMap.values())
        .sort((a, b) => b.hitCount - a.hitCount)
        .slice(0, 10);
      for (const g of sortedGroups) {
        const members = [];
        for (const t of this.stmts.tagsByGroup.all(g.id)) {
          if (excludeIds.has(t.id)) continue;
          if (!showNsfw && t.nsfw === 1) continue;
          const catName = CAT_MAP[t.cat] || 'Other';
          members.push({
            tag: t.name.replace(/_/g, ' '),
            cn: t.cn || '',
            category: catName,
            nsfw: t.nsfw === 1,
            postCount: t.post_count,
            wiki: t.wiki || '',
          });
          if (members.length >= 30) break;
        }
        if (members.length) {
          groups.push({
            group: g.group,
            cn: g.cn,
            hitCount: g.hitCount,
            sources: g.sources,
            tags: members,
          });
        }
      }
    }

    return {
      ok: true,
      engine: 'sqlite-full',
      totalCandidates: ranked.length,
      categoryCounts,
      recommendations,
      groups,
    };
  }

  recommendArtists({ tags = [], topK = 60, minCooc = 3, showNsfw = true } = {}) {
    if (!this._ensureOpen()) return null;
    const limit = Math.min(100, Math.max(1, Number(topK) || 60));
    const coocFloor = Math.min(100, Math.max(1, Number(minCooc) || 3));
    const rawList = Array.isArray(tags) ? tags : [];

    const seeds = [];
    const seenSeedKeys = new Set();
    for (const item of rawList) {
      const rawStr = typeof item === 'object' && item ? item.tag : item;
      const weight = typeof item === 'object' && item && Number(item.weight) > 0 ? Number(item.weight) : 1.0;
      const trimmed = String(rawStr || '').trim();
      if (!trimmed || trimmed.startsWith('@')) continue;
      const kUs = normUnder(trimmed);
      if (!kUs || NOISE_TAGS.has(kUs) || seenSeedKeys.has(kUs)) continue;
      seenSeedKeys.add(kUs);
      seeds.push({ raw: trimmed, kUs, weight });
    }

    if (!seeds.length) {
      return { ok: true, engine: 'sqlite-full', totalArtists: 0, artists: [] };
    }

    const dedupResolved = new Map();
    for (const sd of seeds) {
      const resolved = this._resolveTagRow(sd.raw, true);
      if (!resolved) continue;
      const effWeight = sd.weight * resolved.mult;
      const tid = resolved.row.id;
      const prev = dedupResolved.get(tid);
      if (!prev || effWeight > prev.effWeight) {
        dedupResolved.set(tid, { id: tid, label: resolved.label, effWeight });
      }
    }

    const artistMap = new Map();
    for (const sd of dedupResolved.values()) {
      const rows = this.stmts.tagArtistsByTag.all(sd.id, coocFloor);
      for (const r of rows) {
        let rec = artistMap.get(r.artist_id);
        if (!rec) {
          rec = { id: r.artist_id, raw: 0, coocCount: 0, hits: 0, matchedTags: [] };
          artistMap.set(r.artist_id, rec);
        }
        rec.raw += (r.npmi / 10000.0) * sd.effWeight;
        rec.coocCount += r.cooc;
        if (!rec.matchedTags.includes(sd.label)) {
          rec.hits += 1;
          rec.matchedTags.push(sd.label);
        }
      }
    }

    const ranked = [];
    for (const rec of artistMap.values()) {
      const finalScore = rec.raw * (1.0 + 0.3 * Math.max(0, rec.hits - 1));
      ranked.push({ ...rec, finalScore });
    }
    ranked.sort((a, b) => b.finalScore - a.finalScore);

    const topSlice = ranked.slice(0, limit);
    const artistRowMap = this._fetchArtistsByIds(topSlice.map(c => c.id));
    const artists = [];
    const maxArtistScore = ranked.length ? Math.max(ranked[0].finalScore || 0, 0.45) : 0.45;
    for (const cand of topSlice) {
      const aRow = artistRowMap.get(cand.id);
      if (!aRow) continue;
      const artSp = aRow.name.replace(/_/g, ' ');
      let rawTop = [];
      try { rawTop = JSON.parse(aRow.top_tags || '[]'); } catch (_) { rawTop = []; }
      const topTags = [];
      for (const x of rawTop) {
        if (!Array.isArray(x) || x.length < 4) continue;
        if (!showNsfw && Number(x[3]) === 1) continue;
        topTags.push({
          en: String(x[0] || ''),
          zh: String(x[4] || ''),
          npmi: Number(x[1] || 0),
          cooc: Number(x[2] || 0),
        });
        if (topTags.length >= 8) break;
      }
      const pct = Math.min(1.0, cand.finalScore / maxArtistScore);
      artists.push({
        artist: '@' + artSp,
        zh: '',
        posts: aRow.post_count,
        coocCount: cand.coocCount,
        score: Number(cand.finalScore.toFixed(4)),
        pct: Number(pct.toFixed(4)),
        hits: cand.hits,
        matchedTags: cand.matchedTags,
        topTags,
      });
    }

    return {
      ok: true,
      engine: 'sqlite-full',
      totalArtists: ranked.length,
      artists,
    };
  }

  getArtistProfile(rawName, showNsfw = true) {
    if (!this._ensureOpen()) return null;
    const kUs = normUnder(rawName);
    if (!kUs) return null;
    const aRow = this.stmts.artistByName.get(kUs);
    if (!aRow) return null;
    let rawTop = [];
    try { rawTop = JSON.parse(aRow.top_tags || '[]'); } catch (_) { rawTop = []; }
    const topTags = [];
    for (const x of rawTop) {
      if (!Array.isArray(x) || x.length < 4) continue;
      if (!showNsfw && Number(x[3]) === 1) continue;
      topTags.push({ en: String(x[0] || ''), zh: String(x[4] || ''), npmi: Number(x[1] || 0), cooc: Number(x[2] || 0) });
      if (topTags.length >= 10) break;
    }
    return {
      artist: '@' + aRow.name.replace(/_/g, ' '),
      posts: aRow.post_count,
      topTags,
    };
  }
}

export function createOfflineRecEngine(rootDir, aliasGetter) {
  const sqlitePath = path.join(rootDir, 'tags', '_offline_db_', 'offline-rec.sqlite');
  return new OfflineRecEngine(sqlitePath, aliasGetter);
}
