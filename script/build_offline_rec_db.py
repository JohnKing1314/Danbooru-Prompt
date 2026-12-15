#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Danbooru Prompt V1.3 · 离线全量推荐数据库与静态兜底包构建脚本 (script/build_offline_rec_db.py)

从 DanbooruSearchOnline 的 origin_database 原始表构建两套离线产物：
1. tags/_offline_db_/offline-rec.sqlite
   供本地 Node.js (node:sqlite) 与 Python (sqlite3) 服务毫秒级查询的完整共现与画师数据库。
2. tags/_offline_db_/cooc-loader.js、artist-loader.js、offline-meta.json
   供直接双击 danbooru_prompt.html 静态打开时使用的增强版离线兜底包（优先全覆盖本地分类词与角色库）。
"""

import argparse
import glob
import json
import math
import os
import sqlite3
import sys
import time
import pandas as pd

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TAGS_DIR = os.path.join(ROOT_DIR, "tags")
CHARS_DIR = os.path.join(TAGS_DIR, "_characters_")
OFFLINE_DIR = os.path.join(TAGS_DIR, "_offline_db_")

DEFAULT_SQLITE_OUT = os.path.join(OFFLINE_DIR, "offline-rec.sqlite")
DEFAULT_COOC_JS_OUT = os.path.join(OFFLINE_DIR, "cooc-loader.js")
DEFAULT_ARTIST_JS_OUT = os.path.join(OFFLINE_DIR, "artist-loader.js")
DEFAULT_META_OUT = os.path.join(OFFLINE_DIR, "offline-meta.json")


def norm_under(raw: str) -> str:
    s = str(raw or "").strip().lower()
    if s.startswith("@"):
        s = s[1:].strip()
    s = " ".join(s.replace("_", " ").split())
    return s.replace(" ", "_")


def norm_space(raw: str) -> str:
    return norm_under(raw).replace("_", " ")


def read_csv_robust(path: str) -> pd.DataFrame:
    for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk", "latin1"):
        try:
            return pd.read_csv(path, encoding=enc)
        except Exception:
            continue
    raise RuntimeError(f"无法读取 CSV 文件: {path}")


def collect_local_project_vocab():
    """扫描本地精选分类标签、画师词条与 2,322 名角色库，收集高优先级词表与中文释义。"""
    cat_tags = set()
    local_zh = {}
    local_artists = set()

    for fp in glob.glob(os.path.join(TAGS_DIR, "*", "*.json")):
        if "_offline_db_" in fp or "_characters_" in fp:
            continue
        try:
            with open(fp, "r", encoding="utf-8") as f:
                data = json.load(f)
            items = data if isinstance(data, list) else (data.get("tags") or [])
            is_artist_file = os.path.basename(fp) == "style_group_artist.json"
            for it in items:
                if not isinstance(it, dict) or not it.get("en"):
                    continue
                raw_en = str(it["en"]).strip()
                key = norm_under(raw_en)
                if not key:
                    continue
                zh = str(it.get("zh") or "").strip()
                if is_artist_file or raw_en.startswith("@"):
                    local_artists.add(key)
                    if zh and key not in local_zh:
                        local_zh[key] = zh
                else:
                    cat_tags.add(key)
                    if zh and key not in local_zh:
                        local_zh[key] = zh
        except Exception:
            continue

    char_tags = set()
    for fp in glob.glob(os.path.join(CHARS_DIR, "*", "*.json")):
        try:
            with open(fp, "r", encoding="utf-8") as f:
                data = json.load(f)
            items = data if isinstance(data, list) else (data.get("characters") or data.get("items") or [])
            for it in items:
                if not isinstance(it, dict):
                    continue
                if it.get("tag"):
                    ck = norm_under(it["tag"])
                    if ck:
                        char_tags.add(ck)
                        czh = str(it.get("charZh") or it.get("name") or "").strip()
                        if czh and ck not in local_zh:
                            local_zh[ck] = czh
                auto_str = str(it.get("auto") or "")
                for part in auto_str.split(";"):
                    part = part.strip()
                    if not part:
                        continue
                    segs = part.split("|")
                    ak = norm_under(segs[0])
                    if ak:
                        cat_tags.add(ak)
                        if len(segs) > 1 and segs[1].strip() and ak not in local_zh:
                            local_zh[ak] = segs[1].strip()
        except Exception:
            continue

    return cat_tags, char_tags, local_artists, local_zh


def compute_npmi(cnt: float, count_a: float, count_b: float, total_posts: float) -> float:
    cooc = min(float(cnt), float(count_a), float(count_b))
    if cooc <= 0.0 or count_a <= 0.0 or count_b <= 0.0:
        return 0.0
    numerator = (cooc * total_posts) / (count_a * count_b)
    if numerator <= 1.0:
        return 0.0
    pmi = math.log(numerator)
    p_ab = cooc / total_posts
    if p_ab >= 1.0:
        return 1.0
    val = pmi / -math.log(p_ab)
    if math.isnan(val) or math.isinf(val) or val <= 0.0:
        return 0.0
    return min(val, 1.0)


def short_cn(cn_full: str) -> str:
    if not cn_full:
        return ""
    s = str(cn_full).strip()
    if s.lower() == "nan":
        return ""
    parts = [p.strip() for p in s.split(",") if p.strip()]
    return parts[0] if parts else s


def build_databases(src_dir: str, sqlite_out: str, cooc_js_out: str, artist_js_out: str, meta_out: str,
                    fallback_cooc_top: int = 20, fallback_artist_top: int = 25, fallback_only: bool = False):
    t0 = time.time()
    tags_csv = os.path.join(src_dir, "tags_enhanced.csv")
    cooc_pq = os.path.join(src_dir, "cooccurrence_clean.parquet")
    art_pq = os.path.join(src_dir, "tag_artist_cooc.parquet")
    groups_json = os.path.join(src_dir, "tag_groups.json")

    for p in (tags_csv, cooc_pq, art_pq, groups_json):
        if not os.path.isfile(p):
            raise FileNotFoundError(f"缺少源文件: {p}")

    print("[1/6] 扫描本地词库与角色库...")
    cat_tags, char_tags, local_artists, local_zh = collect_local_project_vocab()
    priority_tags = cat_tags | char_tags
    print(f"      本地分类词 {len(cat_tags):,} 条, 角色词 {len(char_tags):,} 条, 精选画师 {len(local_artists):,} 位")

    print("[2/6] 读取 DanbooruSearchOnline tags_enhanced.csv ...")
    df_tags = read_csv_robust(tags_csv)
    df_tags["name"] = df_tags["name"].astype(str).str.strip().str.lower()
    df_tags["post_count"] = pd.to_numeric(df_tags["post_count"], errors="coerce").fillna(0).astype(int)
    df_tags["category"] = pd.to_numeric(df_tags["category"], errors="coerce").fillna(0).astype(int)
    df_tags["nsfw"] = pd.to_numeric(df_tags["nsfw"], errors="coerce").fillna(0).astype(int)
    df_tags["cn_name"] = df_tags["cn_name"].fillna("").astype(str)
    df_tags["wiki"] = df_tags["wiki"].fillna("").astype(str)
    df_tags = df_tags.drop_duplicates(subset=["name"], keep="first").reset_index(drop=True)

    total_posts = float(max(int(df_tags["post_count"].max()), 7_000_000))
    print(f"      标签总数 {len(df_tags):,}, total_posts={int(total_posts):,}")

    tag_name_to_id = {}
    tag_id_to_name = {}
    tag_post_count = {}
    tag_cn_short = {}
    tag_nsfw = {}
    tag_cat = {}
    tag_rows = []

    for idx, row in enumerate(df_tags.itertuples(index=False), 1):
        name = row.name
        if not name:
            continue
        cn_s = short_cn(row.cn_name)
        if not cn_s and name in local_zh:
            cn_s = local_zh[name]
        wiki_s = row.wiki.strip()
        if wiki_s.lower() == "nan":
            wiki_s = ""
        if len(wiki_s) > 260:
            wiki_s = wiki_s[:257] + "..."
        pc = int(row.post_count)
        cat = int(row.category)
        ns = 1 if int(row.nsfw) == 1 else 0
        tag_name_to_id[name] = idx
        tag_id_to_name[idx] = name
        tag_post_count[idx] = pc
        tag_cn_short[idx] = cn_s
        tag_nsfw[idx] = ns
        tag_cat[idx] = cat
        tag_rows.append((idx, name, cn_s, cat, pc, ns, wiki_s))

    print("[3/6] 处理标签共现表 cooccurrence_clean.parquet ...")
    df_cooc = pd.read_parquet(cooc_pq)
    cooc_rows = []
    # Also collect top neighbors for fallback cooc-loader.js
    fallback_cooc_buckets = {}
    skipped_cooc = 0
    for row in df_cooc.itertuples(index=False):
        a = str(row.tag_a).strip().lower()
        b = str(row.tag_b).strip().lower()
        cnt = int(row.count)
        ida = tag_name_to_id.get(a)
        idb = tag_name_to_id.get(b)
        if ida is None or idb is None or ida == idb or cnt <= 0:
            skipped_cooc += 1
            continue
        npmi = compute_npmi(cnt, tag_post_count[ida], tag_post_count[idb], total_posts)
        if npmi <= 0.0:
            skipped_cooc += 1
            continue
        npmi_i = max(1, min(10000, int(round(npmi * 10000))))
        cooc_rows.append((ida, idb, npmi_i, cnt))
        cooc_rows.append((idb, ida, npmi_i, cnt))
        if a in priority_tags:
            fallback_cooc_buckets.setdefault(a, []).append((b, round(npmi, 3), cnt))
        if b in priority_tags:
            fallback_cooc_buckets.setdefault(b, []).append((a, round(npmi, 3), cnt))

    cooc_seed_ids = {r[0] for r in cooc_rows}
    print(f"      有效有向共现边 {len(cooc_rows):,} 条, 覆盖 {len(cooc_seed_ids):,} 个标签 (跳过 {skipped_cooc:,} 对)")

    print("[4/6] 处理标签-画师共现表 tag_artist_cooc.parquet ...")
    df_art = pd.read_parquet(art_pq)
    artist_name_to_id = {}
    artist_post_count = {}
    artist_top_raw = {}
    tag_artist_rows = []
    fallback_t2a_raw = {}
    skipped_art = 0

    for row in df_art.itertuples(index=False):
        tag = str(row.tag).strip().lower()
        artist = str(row.artist).strip().lower()
        cooc = int(row.cooc_count)
        apc = int(row.artist_post_count)
        tid = tag_name_to_id.get(tag)
        if tid is None or not artist or cooc <= 0 or apc <= 0:
            skipped_art += 1
            continue
        npmi = compute_npmi(cooc, tag_post_count[tid], apc, total_posts)
        if npmi <= 0.0:
            skipped_art += 1
            continue
        aid = artist_name_to_id.get(artist)
        if aid is None:
            aid = len(artist_name_to_id) + 1
            artist_name_to_id[artist] = aid
            artist_post_count[aid] = apc
        elif apc > artist_post_count[aid]:
            artist_post_count[aid] = apc

        npmi_i = max(1, min(10000, int(round(npmi * 10000))))
        tag_artist_rows.append((tid, aid, npmi_i, cooc))
        artist_top_raw.setdefault(aid, []).append((tid, npmi, cooc))

        if tag in priority_tags:
            fallback_t2a_raw.setdefault(tag, []).append((artist, round(npmi, 4), cooc, apc))

    # Build artist rows with compact top_tags JSON (top 12, including nsfw flag & cn_short)
    artist_id_to_name = {aid: name for name, aid in artist_name_to_id.items()}
    artist_rows = []
    artist_top_compact = {}
    for aid, name in artist_id_to_name.items():
        entries = artist_top_raw.get(aid, [])
        entries.sort(key=lambda x: (-x[1], -x[2]))
        top_list = []
        for tid, npmi_v, cooc_v in entries[:12]:
            top_list.append([
                tag_id_to_name[tid].replace("_", " "),
                round(npmi_v, 4),
                int(cooc_v),
                int(tag_nsfw[tid]),
                tag_cn_short[tid],
            ])
        artist_top_compact[name] = top_list
        artist_rows.append((aid, name, int(artist_post_count[aid]), json.dumps(top_list, ensure_ascii=False, separators=(",", ":"))))

    print(f"      有效标签-画师边 {len(tag_artist_rows):,} 条, 画师 {len(artist_rows):,} 位, 覆盖 {len({r[0] for r in tag_artist_rows}):,} 个标签 (跳过 {skipped_art:,} 行)")

    print("[5/6] 处理同类标签分组 tag_groups.json 并写入 SQLite ...")
    with open(groups_json, "r", encoding="utf-8") as f:
        tg_data = json.load(f)
    raw_t2g = tg_data.get("tag_to_groups") or {}
    group_cn_map = tg_data.get("group_cn_names") or {}

    group_name_to_id = {}
    group_rows = []
    tag_group_rows = []
    group_tag_rows = []
    seen_tg = set()
    for tag_name, groups in raw_t2g.items():
        tid = tag_name_to_id.get(str(tag_name).strip().lower())
        if tid is None:
            continue
        pc = tag_post_count[tid]
        for g in groups:
            g = str(g).strip()
            if not g:
                continue
            gid = group_name_to_id.get(g)
            if gid is None:
                gid = len(group_name_to_id) + 1
                group_name_to_id[g] = gid
                gcn = str(group_cn_map.get(g) or g.replace("tag_group:", "").replace("_", " ")).strip()
                group_rows.append((gid, g, gcn))
            pair = (tid, gid)
            if pair not in seen_tg:
                seen_tg.add(pair)
                tag_group_rows.append(pair)
                group_tag_rows.append((gid, tid, pc))

    if not fallback_only:
        os.makedirs(os.path.dirname(sqlite_out), exist_ok=True)
        tmp_sqlite = sqlite_out + ".tmp"
        if os.path.exists(tmp_sqlite):
            os.remove(tmp_sqlite)

        conn = sqlite3.connect(tmp_sqlite)
        try:
            cur = conn.cursor()
            cur.execute("PRAGMA journal_mode = OFF")
            cur.execute("PRAGMA synchronous = OFF")
            cur.execute("PRAGMA page_size = 4096")
            cur.execute("PRAGMA temp_store = MEMORY")

            cur.executescript("""
                CREATE TABLE meta (
                    k TEXT PRIMARY KEY,
                    v TEXT NOT NULL
                ) WITHOUT ROWID;

                CREATE TABLE tags (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    cn TEXT NOT NULL,
                    cat INTEGER NOT NULL,
                    post_count INTEGER NOT NULL,
                    nsfw INTEGER NOT NULL,
                    wiki TEXT NOT NULL
                );

                CREATE TABLE cooc (
                    src INTEGER NOT NULL,
                    dst INTEGER NOT NULL,
                    npmi INTEGER NOT NULL,
                    cnt INTEGER NOT NULL,
                    PRIMARY KEY (src, npmi DESC, dst)
                ) WITHOUT ROWID;

                CREATE TABLE artists (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    post_count INTEGER NOT NULL,
                    top_tags TEXT NOT NULL
                );

                CREATE TABLE tag_artists (
                    tag_id INTEGER NOT NULL,
                    artist_id INTEGER NOT NULL,
                    npmi INTEGER NOT NULL,
                    cooc INTEGER NOT NULL,
                    PRIMARY KEY (tag_id, npmi DESC, artist_id)
                ) WITHOUT ROWID;

                CREATE TABLE groups (
                    id INTEGER PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    cn TEXT NOT NULL
                );

                CREATE TABLE tag_groups (
                    tag_id INTEGER NOT NULL,
                    group_id INTEGER NOT NULL,
                    PRIMARY KEY (tag_id, group_id)
                ) WITHOUT ROWID;

                CREATE TABLE group_tags (
                    group_id INTEGER NOT NULL,
                    tag_id INTEGER NOT NULL,
                    post_count INTEGER NOT NULL,
                    PRIMARY KEY (group_id, post_count DESC, tag_id)
                ) WITHOUT ROWID;
            """)

            cur.executemany("INSERT INTO tags VALUES (?,?,?,?,?,?,?)", tag_rows)
            cur.executemany("INSERT OR IGNORE INTO cooc VALUES (?,?,?,?)", cooc_rows)
            cur.executemany("INSERT INTO artists VALUES (?,?,?,?)", artist_rows)
            cur.executemany("INSERT OR IGNORE INTO tag_artists VALUES (?,?,?,?)", tag_artist_rows)
            cur.executemany("INSERT INTO groups VALUES (?,?,?)", group_rows)
            cur.executemany("INSERT OR IGNORE INTO tag_groups VALUES (?,?)", tag_group_rows)
            cur.executemany("INSERT OR IGNORE INTO group_tags VALUES (?,?,?)", group_tag_rows)

            meta_items = [
                ("schema_version", "2"),
                ("source", "DanbooruSearchOnline"),
                ("built_at", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())),
                ("total_posts", str(int(total_posts))),
                ("tag_count", str(len(tag_rows))),
                ("cooc_seed_count", str(len(cooc_seed_ids))),
                ("cooc_edge_count", str(len(cooc_rows))),
                ("artist_count", str(len(artist_rows))),
                ("artist_tag_count", str(len({r[0] for r in tag_artist_rows}))),
                ("tag_artist_edge_count", str(len(tag_artist_rows))),
                ("group_count", str(len(group_rows))),
            ]
            cur.executemany("INSERT INTO meta VALUES (?,?)", meta_items)
            conn.commit()
            cur.execute("ANALYZE")
            conn.commit()
            cur.execute("VACUUM")
            conn.commit()
        finally:
            conn.close()

        os.replace(tmp_sqlite, sqlite_out)
    sqlite_mb = (os.path.getsize(sqlite_out) / 1024 / 1024) if os.path.isfile(sqlite_out) else 0.0
    print(f"      SQLite 状态: {sqlite_out} ({sqlite_mb:.2f} MB)")

    print("[6/6] 生成增强版静态兜底加载器 (cooc-loader.js / artist-loader.js / offline-meta.json) ...")
    # 1) cooc-loader.js: keep top fallback_cooc_top neighbors for every local categorized tag & character tag
    fallback_cooc = {}
    for tag_u, nbs in fallback_cooc_buckets.items():
        nbs.sort(key=lambda x: (-x[1], -x[2]))
        key_sp = tag_u.replace("_", " ")
        fallback_cooc[key_sp] = [[nb.replace("_", " "), npmi_v, cnt_v] for nb, npmi_v, cnt_v in nbs[:fallback_cooc_top]]

    cooc_js_tmp = cooc_js_out + ".tmp"
    with open(cooc_js_tmp, "w", encoding="utf-8") as f:
        f.write(f"/* Danbooru Prompt V1.3 · 离线增强兜底共现库 (含精选分类词与角色库，Top {fallback_cooc_top} NPMI 邻居) */\n")
        f.write("window.__EXT_COOC_TOP25__ = ")
        json.dump(fallback_cooc, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    os.replace(cooc_js_tmp, cooc_js_out)
    cooc_mb = os.path.getsize(cooc_js_out) / 1024 / 1024

    # 2) artist-loader.js: compact tuple format to keep static fallback fast and small while preserving full local coverage
    fallback_t2a = {}
    referenced_artists = set(local_artists)
    for tag_u, cands in fallback_t2a_raw.items():
        cands.sort(key=lambda x: (-x[1], -x[2]))
        top_cands = cands[:fallback_artist_top]
        key_sp = tag_u.replace("_", " ")
        fallback_t2a[key_sp] = [[a.replace("_", " "), round(npmi_v, 3), cooc_v, apc_v] for a, npmi_v, cooc_v, apc_v in top_cands]
        for a, _, _, _ in top_cands:
            referenced_artists.add(a)

    fallback_profiles = {}
    for a_u in sorted(referenced_artists):
        aid = artist_name_to_id.get(a_u)
        if aid is None:
            continue
        a_sp = a_u.replace("_", " ")
        raw_top = artist_top_compact.get(a_u, [])[:6]
        # Compact tuple: [en, zh, nsfwInt]
        top_arr = [[x[0], x[4], x[3]] for x in raw_top]
        prof = {"count": int(artist_post_count[aid]), "top": top_arr}
        zh_v = local_zh.get(a_u, "")
        if zh_v:
            prof["zh"] = zh_v
        fallback_profiles[a_sp] = prof

    artist_js_tmp = artist_js_out + ".tmp"
    with open(artist_js_tmp, "w", encoding="utf-8") as f:
        f.write("/* Danbooru Prompt V1.3 · 离线增强兜底画师共现库 (覆盖全部分类词与角色库，紧凑元组含 NSFW 标记) */\n")
        f.write("window.__EXT_ARTIST_DB__ = ")
        json.dump({"profiles": fallback_profiles, "tagToArtists": fallback_t2a}, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    os.replace(artist_js_tmp, artist_js_out)
    artist_mb = os.path.getsize(artist_js_out) / 1024 / 1024

    # 3) Update offline-meta.json (preserve existing fields, update counts & add full sqlite stats)
    old_meta = {}
    if os.path.isfile(meta_out):
        try:
            with open(meta_out, "r", encoding="utf-8") as f:
                old_meta = json.load(f) or {}
        except Exception:
            old_meta = {}

    new_meta = dict(old_meta)
    new_meta.update({
        "version": old_meta.get("version", "1.3"),
        "coocSeedCount": len(fallback_cooc),
        "artistProfileCount": len(fallback_profiles),
        "artistTagCount": len(fallback_t2a),
        "sqliteFull": {
            "file": "tags/_offline_db_/offline-rec.sqlite",
            "sizeMB": round(sqlite_mb, 2),
            "tagCount": len(tag_rows),
            "coocSeedCount": len(cooc_seed_ids),
            "coocEdgeCount": len(cooc_rows),
            "artistCount": len(artist_rows),
            "artistTagCount": len({r[0] for r in tag_artist_rows}),
            "tagArtistEdgeCount": len(tag_artist_rows),
            "groupCount": len(group_rows),
        },
    })
    with open(meta_out, "w", encoding="utf-8") as f:
        json.dump(new_meta, f, ensure_ascii=False, indent=2)
        f.write("\n")

    char_cooc_hits = len({k.replace(" ", "_") for k in fallback_cooc} & char_tags)
    char_art_hits = len({k.replace(" ", "_") for k in fallback_t2a} & char_tags)
    print(f"      cooc-loader.js: {len(fallback_cooc):,} 种子 (含角色 {char_cooc_hits:,}/{len(char_tags):,}), {cooc_mb:.2f} MB")
    print(f"      artist-loader.js: {len(fallback_profiles):,} 画师档案, {len(fallback_t2a):,} 标签键 (含角色 {char_art_hits:,}/{len(char_tags):,}), {artist_mb:.2f} MB")
    print(f"[DONE] 全部构建完成，总耗时 {time.time() - t0:.2f}s")


def main():
    parser = argparse.ArgumentParser(description="构建 Danbooru Prompt 全量 SQLite 与静态兜底离线推荐库")
    parser.add_argument("--src", required=True, help="DanbooruSearchOnline 的 origin_database 目录路径")
    parser.add_argument("--sqlite-out", default=DEFAULT_SQLITE_OUT)
    parser.add_argument("--cooc-js-out", default=DEFAULT_COOC_JS_OUT)
    parser.add_argument("--artist-js-out", default=DEFAULT_ARTIST_JS_OUT)
    parser.add_argument("--meta-out", default=DEFAULT_META_OUT)
    parser.add_argument("--fallback-cooc-top", type=int, default=20)
    parser.add_argument("--fallback-artist-top", type=int, default=25)
    parser.add_argument("--fallback-only", action="store_true", help="仅重新生成静态兜底 JS 与 meta，跳过重建 SQLite")
    args = parser.parse_args()
    build_databases(
        args.src,
        args.sqlite_out,
        args.cooc_js_out,
        args.artist_js_out,
        args.meta_out,
        fallback_cooc_top=args.fallback_cooc_top,
        fallback_artist_top=args.fallback_artist_top,
        fallback_only=args.fallback_only,
    )


if __name__ == "__main__":
    main()
