#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Danbooru Prompt V1.3 · 全量离线共现与画师推荐 SQLite 引擎 (Python 标准库 sqlite3 实现)
与 js/offline-rec-engine.mjs 保持输入输出结构及排序算法完全一致。
"""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import queue
import re
import sqlite3
import threading

CAT_MAP = {0: "General", 1: "Artist", 3: "Copyright", 4: "Character", 5: "Meta"}
NOISE_TAGS = {
    "1girl", "1boy", "solo", "masterpiece", "best_quality", "high_quality",
    "highres", "absurdres", "incredibly_absurdres", "very_aesthetic", "aesthetic",
    "safe", "nsfw", "sensitive", "questionable", "explicit", "general",
}


def norm_under(raw: str) -> str:
    s = str(raw or "").strip().lower()
    if s.startswith("@"):
        s = s[1:].strip()
    s = re.sub(r"\s+", " ", s.replace("_", " ")).strip()
    return s.replace(" ", "_")


class OfflineRecEngine:
    def __init__(self, sqlite_path: str, alias_getter=None, pool_size: int = 8):
        self.sqlite_path = sqlite_path
        self.alias_getter = alias_getter if callable(alias_getter) else (lambda: {})
        self._pool_size = max(1, int(pool_size or 8))
        self._pool = queue.LifoQueue(maxsize=self._pool_size)
        self._pool_lock = threading.Lock()
        self._pool_mtime = 0.0
        self._meta_cache = None
        self._meta_mtime = 0.0
        self._last_error = ""

    def _build_ro_uri(self) -> str:
        return Path(os.path.abspath(self.sqlite_path)).as_uri() + "?mode=ro"

    def _drain_pool(self):
        while True:
            try:
                conn, _ = self._pool.get_nowait()
            except queue.Empty:
                break
            try:
                conn.close()
            except Exception:
                pass

    def close(self):
        with self._pool_lock:
            self._drain_pool()
            self._pool_mtime = 0.0
            self._meta_cache = None
            self._meta_mtime = 0.0

    def _acquire_conn(self):
        if not os.path.isfile(self.sqlite_path):
            self.close()
            return None, 0.0
        try:
            mtime = os.path.getmtime(self.sqlite_path)
            with self._pool_lock:
                if self._pool_mtime != mtime:
                    self._drain_pool()
                    self._pool_mtime = mtime
                    self._meta_cache = None
                    self._meta_mtime = 0.0
            conn = None
            while True:
                try:
                    cand, cand_mtime = self._pool.get_nowait()
                except queue.Empty:
                    break
                if cand_mtime == mtime:
                    conn = cand
                    break
                try:
                    cand.close()
                except Exception:
                    pass
            if conn is None:
                uri = self._build_ro_uri()
                conn = sqlite3.connect(uri, uri=True, check_same_thread=False)
                conn.row_factory = sqlite3.Row
            with self._pool_lock:
                if self._meta_mtime != mtime or self._meta_cache is None:
                    self._meta_cache = {r["k"]: r["v"] for r in conn.execute("SELECT k, v FROM meta")}
                    self._meta_mtime = mtime
            self._last_error = ""
            return conn, mtime
        except Exception as e:
            self._last_error = str(e)
            return None, 0.0

    def _release_conn(self, conn, mtime: float):
        if conn is None:
            return
        keep = False
        with self._pool_lock:
            if self._pool_mtime == mtime:
                try:
                    self._pool.put_nowait((conn, mtime))
                    keep = True
                except queue.Full:
                    keep = False
        if not keep:
            try:
                conn.close()
            except Exception:
                pass

    @contextmanager
    def _lease_conn(self):
        conn, mtime = self._acquire_conn()
        try:
            yield conn
        finally:
            self._release_conn(conn, mtime)

    def is_ready(self) -> bool:
        with self._lease_conn() as conn:
            return conn is not None

    def get_status(self) -> dict:
        with self._lease_conn() as conn:
            ready = conn is not None
            return {
                "engine": "sqlite-full" if ready else "js-fallback",
                "sqliteAvailable": ready,
                "sqliteError": "" if ready else self._last_error,
                "stats": dict(self._meta_cache or {}) if ready else {},
            }

    def _resolve_alias_under(self, k_us: str) -> str:
        amap = self.alias_getter() or {}
        k_sp = k_us.replace("_", " ")
        hit = amap.get(k_us) or amap.get(k_sp)
        return norm_under(hit) if hit else ""

    def _resolve_tag_row(self, conn, raw: str, allow_head_fallback: bool = False):
        k_us = norm_under(raw)
        if not k_us:
            return None
        orig_sp = k_us.replace("_", " ")

        row = conn.execute(
            "SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE name = ?", (k_us,)
        ).fetchone()
        if row:
            return row, orig_sp, 1.0

        al_us = self._resolve_alias_under(k_us)
        if al_us and al_us != k_us:
            row = conn.execute(
                "SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE name = ?", (al_us,)
            ).fetchone()
            if row:
                return row, orig_sp, 0.95

        if not k_us.endswith("s"):
            row = conn.execute(
                "SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE name = ?", (k_us + "s",)
            ).fetchone()
            if row:
                return row, orig_sp, 0.95
        elif len(k_us) > 3:
            row = conn.execute(
                "SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE name = ?", (k_us[:-1],)
            ).fetchone()
            if row:
                return row, orig_sp, 0.95

        if allow_head_fallback and "_" in k_us:
            parts = k_us.split("_")
            for p in reversed(parts):
                if not p or len(p) < 3 or p in NOISE_TAGS:
                    continue
                cand = conn.execute(
                    "SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE name = ?", (p,)
                ).fetchone()
                if cand:
                    has_a = conn.execute(
                        "SELECT 1 FROM tag_artists WHERE tag_id = ? LIMIT 1", (cand["id"],)
                    ).fetchone()
                    if has_a:
                        return cand, f"{orig_sp}→{p}", 0.65
        return None

    def _fetch_tags_by_ids(self, conn, ids):
        out = {}
        if not ids:
            return out
        chunk_size = 400
        for i in range(0, len(ids), chunk_size):
            chunk = ids[i:i + chunk_size]
            placeholders = ",".join("?" for _ in chunk)
            for r in conn.execute(
                f"SELECT id, name, cn, cat, post_count, nsfw, wiki FROM tags WHERE id IN ({placeholders})",
                chunk,
            ):
                out[r["id"]] = r
        return out

    def _fetch_artists_by_ids(self, conn, ids):
        out = {}
        if not ids:
            return out
        chunk_size = 400
        for i in range(0, len(ids), chunk_size):
            chunk = ids[i:i + chunk_size]
            placeholders = ",".join("?" for _ in chunk)
            for r in conn.execute(
                f"SELECT id, name, post_count, top_tags FROM artists WHERE id IN ({placeholders})",
                chunk,
            ):
                out[r["id"]] = r
        return out

    def _fetch_groups_by_tag_ids(self, conn, seed_ids):
        out = {}
        if not seed_ids:
            return out
        chunk_size = 400
        for i in range(0, len(seed_ids), chunk_size):
            chunk = seed_ids[i:i + chunk_size]
            placeholders = ",".join("?" for _ in chunk)
            for r in conn.execute(
                f"SELECT tg.tag_id, g.id, g.name, g.cn FROM tag_groups tg JOIN groups g ON g.id = tg.group_id WHERE tg.tag_id IN ({placeholders})",
                chunk,
            ):
                out.setdefault(r["tag_id"], []).append(r)
        return out

    def recommend_related(self, tags=None, top_k=50, show_nsfw=True, categories=None, include_groups=True):
        with self._lease_conn() as conn:
            if conn is None:
                return None
            limit = min(120, max(1, int(top_k or 50)))
            cat_set = {str(c).strip() for c in categories if str(c).strip()} if isinstance(categories, list) and categories else None

            raw_list = tags if isinstance(tags, list) else []
            seeds = []
            seen_seed_ids = set()
            exclude_ids = set()
            for item in raw_list:
                raw_str = item.get("tag") if isinstance(item, dict) else item
                trimmed = str(raw_str or "").strip()
                if not trimmed or trimmed.startswith("@"):
                    continue
                resolved = self._resolve_tag_row(conn, trimmed, allow_head_fallback=False)
                if not resolved:
                    continue
                row, label, _ = resolved
                tid = row["id"]
                exclude_ids.add(tid)
                if tid not in seen_seed_ids:
                    seen_seed_ids.add(tid)
                    seeds.append((tid, label))

            if not seeds:
                return {"ok": True, "engine": "sqlite-full", "totalCandidates": 0, "recommendations": [], "groups": []}

            score_map = {}
            for sid, slabel in seeds:
                for r in conn.execute("SELECT dst, npmi, cnt FROM cooc WHERE src = ? LIMIT 1500", (sid,)):
                    dst = r["dst"]
                    if dst in exclude_ids:
                        continue
                    entry = score_map.get(dst)
                    if entry is None:
                        entry = {"id": dst, "raw": 0.0, "coocCount": 0, "hits": 0, "sources": []}
                        score_map[dst] = entry
                    entry["raw"] += r["npmi"] / 10000.0
                    entry["coocCount"] += r["cnt"]
                    entry["hits"] += 1
                    if len(entry["sources"]) < 4 and slabel not in entry["sources"]:
                        entry["sources"].append(slabel)

            ranked = []
            for entry in score_map.values():
                final_score = entry["raw"] * (1.0 + 0.25 * (entry["hits"] - 1))
                ranked.append((final_score, entry))
            ranked.sort(key=lambda x: x[0], reverse=True)

            recommendations = []
            category_counts = {"General": 0, "Character": 0, "Copyright": 0}
            max_score = 0.0
            scan_cap = min(len(ranked), 400)
            batch_size = 400
            for offset in range(0, len(ranked), batch_size):
                if len(recommendations) >= limit and offset >= scan_cap:
                    break
                slice_end = min(len(ranked), offset + batch_size)
                batch_ids = [ranked[j][1]["id"] for j in range(offset, slice_end)]
                tag_row_map = self._fetch_tags_by_ids(conn, batch_ids)
                for i in range(offset, slice_end):
                    need_more_recs = len(recommendations) < limit
                    if not need_more_recs and i >= scan_cap:
                        break
                    final_score, cand = ranked[i]
                    t = tag_row_map.get(cand["id"])
                    if not t:
                        continue
                    if not show_nsfw and t["nsfw"] == 1:
                        continue
                    cat_name = CAT_MAP.get(t["cat"], "Other")
                    if i < scan_cap and cat_name in category_counts:
                        category_counts[cat_name] += 1
                    if not need_more_recs:
                        continue
                    if cat_set is not None and cat_name not in cat_set:
                        continue
                    if max_score <= 0.0:
                        max_score = final_score or 0.45
                    denom = max(max_score, 0.45)
                    recommendations.append({
                        "tag": t["name"].replace("_", " "),
                        "cn": t["cn"] or "",
                        "category": cat_name,
                        "nsfw": t["nsfw"] == 1,
                        "score": round(final_score, 4),
                        "normScore": round(min(1.0, final_score / denom), 4),
                        "coocCount": cand["coocCount"],
                        "postCount": t["post_count"],
                        "hits": cand["hits"],
                        "sources": cand["sources"],
                        "wiki": t["wiki"] or "",
                    })

            groups = []
            if include_groups:
                group_map = {}
                groups_by_seed = self._fetch_groups_by_tag_ids(conn, [sid for sid, _ in seeds])
                for sid, slabel in seeds:
                    for g in groups_by_seed.get(sid, ()):
                        rec = group_map.get(g["id"])
                        if rec is None:
                            rec = {"id": g["id"], "group": g["name"], "cn": g["cn"], "hitCount": 0, "sources": []}
                            group_map[g["id"]] = rec
                        if slabel not in rec["sources"]:
                            rec["sources"].append(slabel)
                            rec["hitCount"] += 1
                sorted_groups = sorted(group_map.values(), key=lambda x: x["hitCount"], reverse=True)[:10]
                for g in sorted_groups:
                    members = []
                    for t in conn.execute(
                        "SELECT t.id, t.name, t.cn, t.cat, t.post_count, t.nsfw, t.wiki "
                        "FROM group_tags gt JOIN tags t ON t.id = gt.tag_id "
                        "WHERE gt.group_id = ? ORDER BY gt.post_count DESC LIMIT 60",
                        (g["id"],),
                    ):
                        if t["id"] in exclude_ids:
                            continue
                        if not show_nsfw and t["nsfw"] == 1:
                            continue
                        cat_name = CAT_MAP.get(t["cat"], "Other")
                        members.append({
                            "tag": t["name"].replace("_", " "),
                            "cn": t["cn"] or "",
                            "category": cat_name,
                            "nsfw": t["nsfw"] == 1,
                            "postCount": t["post_count"],
                            "wiki": t["wiki"] or "",
                        })
                        if len(members) >= 30:
                            break
                    if members:
                        groups.append({
                            "group": g["group"],
                            "cn": g["cn"],
                            "hitCount": g["hitCount"],
                            "sources": g["sources"],
                            "tags": members,
                        })

            return {
                "ok": True,
                "engine": "sqlite-full",
                "totalCandidates": len(ranked),
                "categoryCounts": category_counts,
                "recommendations": recommendations,
                "groups": groups,
            }

    def recommend_artists(self, tags=None, top_k=60, min_cooc=3, show_nsfw=True):
        with self._lease_conn() as conn:
            if conn is None:
                return None
            limit = min(100, max(1, int(top_k or 60)))
            cooc_floor = min(100, max(1, int(min_cooc or 3)))
            raw_list = tags if isinstance(tags, list) else []

            seeds = []
            seen_keys = set()
            for item in raw_list:
                if isinstance(item, dict):
                    raw_str = item.get("tag")
                    try:
                        weight = float(item.get("weight") or 1.0)
                    except Exception:
                        weight = 1.0
                    if weight <= 0:
                        weight = 1.0
                else:
                    raw_str = item
                    weight = 1.0
                trimmed = str(raw_str or "").strip()
                if not trimmed or trimmed.startswith("@"):
                    continue
                k_us = norm_under(trimmed)
                if not k_us or k_us in NOISE_TAGS or k_us in seen_keys:
                    continue
                seen_keys.add(k_us)
                seeds.append((trimmed, weight))

            if not seeds:
                return {"ok": True, "engine": "sqlite-full", "totalArtists": 0, "artists": []}

            dedup_resolved = {}
            for raw_str, weight in seeds:
                resolved = self._resolve_tag_row(conn, raw_str, allow_head_fallback=True)
                if not resolved:
                    continue
                row, label, mult = resolved
                eff_weight = weight * mult
                tid = row["id"]
                prev = dedup_resolved.get(tid)
                if prev is None or eff_weight > prev[2]:
                    dedup_resolved[tid] = (tid, label, eff_weight)

            artist_map = {}
            for tid, label, eff_weight in dedup_resolved.values():
                for r in conn.execute(
                    "SELECT artist_id, npmi, cooc FROM tag_artists WHERE tag_id = ? AND cooc >= ?",
                    (tid, cooc_floor),
                ):
                    aid = r["artist_id"]
                    rec = artist_map.get(aid)
                    if rec is None:
                        rec = {"id": aid, "raw": 0.0, "coocCount": 0, "hits": 0, "matchedTags": []}
                        artist_map[aid] = rec
                    rec["raw"] += (r["npmi"] / 10000.0) * eff_weight
                    rec["coocCount"] += r["cooc"]
                    if label not in rec["matchedTags"]:
                        rec["hits"] += 1
                        rec["matchedTags"].append(label)

            ranked = []
            for rec in artist_map.values():
                final_score = rec["raw"] * (1.0 + 0.3 * max(0, rec["hits"] - 1))
                ranked.append((final_score, rec))
            ranked.sort(key=lambda x: x[0], reverse=True)

            top_slice = ranked[:limit]
            artist_row_map = self._fetch_artists_by_ids(conn, [cand["id"] for _, cand in top_slice])
            artists = []
            max_artist_score = max(ranked[0][0], 0.45) if ranked else 0.45
            for final_score, cand in top_slice:
                a_row = artist_row_map.get(cand["id"])
                if not a_row:
                    continue
                art_sp = a_row["name"].replace("_", " ")
                try:
                    raw_top = json.loads(a_row["top_tags"] or "[]")
                except Exception:
                    raw_top = []
                top_tags = []
                for x in raw_top:
                    if not isinstance(x, list) or len(x) < 4:
                        continue
                    if not show_nsfw and int(x[3]) == 1:
                        continue
                    top_tags.append({
                        "en": str(x[0] or ""),
                        "zh": str(x[4] or ""),
                        "npmi": float(x[1] or 0),
                        "cooc": int(x[2] or 0),
                    })
                    if len(top_tags) >= 8:
                        break
                pct = min(1.0, final_score / max_artist_score)
                artists.append({
                    "artist": "@" + art_sp,
                    "zh": "",
                    "posts": a_row["post_count"],
                    "coocCount": cand["coocCount"],
                    "score": round(final_score, 4),
                    "pct": round(pct, 4),
                    "hits": cand["hits"],
                    "matchedTags": cand["matchedTags"],
                    "topTags": top_tags,
                })

            return {
                "ok": True,
                "engine": "sqlite-full",
                "totalArtists": len(ranked),
                "artists": artists,
            }

    def get_artist_profile(self, raw_name: str, show_nsfw: bool = True):
        with self._lease_conn() as conn:
            if conn is None:
                return None
            k_us = norm_under(raw_name)
            if not k_us:
                return None
            a_row = conn.execute(
                "SELECT id, name, post_count, top_tags FROM artists WHERE name = ?", (k_us,)
            ).fetchone()
            if not a_row:
                return None
            try:
                raw_top = json.loads(a_row["top_tags"] or "[]")
            except Exception:
                raw_top = []
            top_tags = []
            for x in raw_top:
                if not isinstance(x, list) or len(x) < 4:
                    continue
                if not show_nsfw and int(x[3]) == 1:
                    continue
                top_tags.append({"en": str(x[0] or ""), "zh": str(x[4] or ""), "npmi": float(x[1] or 0), "cooc": int(x[2] or 0)})
                if len(top_tags) >= 10:
                    break
            return {
                "artist": "@" + a_row["name"].replace("_", " "),
                "posts": a_row["post_count"],
                "topTags": top_tags,
            }


def create_offline_rec_engine(root_dir: str, alias_getter=None) -> OfflineRecEngine:
    sqlite_path = os.path.join(root_dir, "tags", "_offline_db_", "offline-rec.sqlite")
    return OfflineRecEngine(sqlite_path, alias_getter=alias_getter)
