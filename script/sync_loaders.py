#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Danbooru Prompt V1.3 · 外部数据与 JS 加载器同步生成脚本 (script/sync_loaders.py)
负责扫描 tags/、tags/_characters_/、user-data.json、help.md、update.md 并同步生成对应的 JS 加载器文件。
"""

import json
import os
import re
import time
from datetime import datetime, timezone

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TAGS_DIR = os.path.join(ROOT_DIR, "tags")
CHARS_DIR = os.path.join(TAGS_DIR, "_characters_")
JS_DIR = os.path.join(ROOT_DIR, "js")


def safe_lib_file_id(raw_id):
    s = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw_id or "")).strip("_")
    return s or f"item_{int(time.time())}"


def write_json_pretty_if_changed(path, data):
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                existing = json.load(f)
            if isinstance(existing, dict) and isinstance(data, dict):
                cmp_old = dict(existing)
                cmp_new = dict(data)
                cmp_old.pop("updatedAt", None)
                cmp_new.pop("updatedAt", None)
                if cmp_old == cmp_new:
                    return False
        except Exception:
            pass
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return True


def write_text_if_changed(path, text):
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                if f.read() == text:
                    return False
        except Exception:
            pass
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    return True

def scan_char_tree(reconcile_indexes=True):
    if not os.path.exists(CHARS_DIR):
        return []
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    majors = []
    for fn in sorted(os.listdir(CHARS_DIR)):
        if not fn.endswith(".json") or fn in ("index.json", "manifest.json"):
            continue
        m_path = os.path.join(CHARS_DIR, fn)
        if not os.path.isfile(m_path):
            continue
        with open(m_path, "r", encoding="utf-8") as f:
            m_data = json.load(f)
        if not m_data or not m_data.get("id"):
            continue
        mid = m_data["id"]
        sub_rel = m_data.get("subDir") or mid
        sub_dir = os.path.join(CHARS_DIR, sub_rel)
        children = []
        if os.path.isdir(sub_dir):
            for sfn in sorted(os.listdir(sub_dir)):
                if not sfn.endswith(".json"):
                    continue
                s_path = os.path.join(sub_dir, sfn)
                if not os.path.isfile(s_path):
                    continue
                with open(s_path, "r", encoding="utf-8") as f:
                    s_data = json.load(f)
                if s_data and s_data.get("id"):
                    s_data["_diskFile"] = f"{sub_rel}/{sfn}"
                    children.append(s_data)
        children.sort(key=lambda x: (x.get("order", 999), x.get("id", "")))
        children_meta = []
        total_cnt = 0
        for idx, s in enumerate(children, 1):
            disk_file = s.pop("_diskFile", f"{sub_rel}/{s['id']}.json")
            c_len = len(s.get("characters", []))
            total_cnt += c_len
            children_meta.append({
                "id": s["id"],
                "name": s.get("name") or s["id"],
                "order": idx,
                "count": c_len,
                "file": disk_file,
            })
        if reconcile_indexes:
            updated_major = {
                "id": mid,
                "name": m_data.get("name") or mid,
                "icon": m_data.get("icon") or "🎮",
                "order": m_data.get("order", 99),
                "file": fn,
                "subDir": sub_rel,
                "children": children_meta,
                "count": total_cnt,
            }
            if m_data.get("children") != children_meta or m_data.get("count") != total_cnt:
                with open(m_path, "w", encoding="utf-8") as wf:
                    json.dump(updated_major, wf, ensure_ascii=False, indent=2)
                    wf.write("\n")
        m_copy = dict(m_data)
        m_copy["count"] = total_cnt
        m_copy["children"] = children
        majors.append(m_copy)
    majors.sort(key=lambda x: (x.get("order", 99), x.get("id", "")))
    if reconcile_indexes:
        index_majors = [
            {"id": m["id"], "name": m.get("name") or m["id"], "icon": m.get("icon") or "🎮", "order": i + 1, "file": m.get("file") or f"{m['id']}.json"}
            for i, m in enumerate(majors)
        ]
        manifest_majors = [
            {"id": m["id"], "name": m.get("name") or m["id"], "icon": m.get("icon") or "🎮", "order": i + 1, "file": m.get("file") or f"{m['id']}.json", "subCount": len(m.get("children", [])), "count": m.get("count", 0)}
            for i, m in enumerate(majors)
        ]
        write_json_pretty_if_changed(
            os.path.join(CHARS_DIR, "index.json"),
            {"app": "Danbooru Prompt", "version": "1.3", "type": "character_tree_manifest", "majors": index_majors},
        )
        write_json_pretty_if_changed(
            os.path.join(CHARS_DIR, "manifest.json"),
            {"schema": "danbooru-prompt-external-characters-v2", "version": "1.3", "updatedAt": now_iso, "majors": manifest_majors},
        )
    return majors

def sync_all_loaders():
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    layout_path = os.path.join(ROOT_DIR, "layout-order.json")
    layout = {}
    if os.path.isfile(layout_path):
        try:
            with open(layout_path, "r", encoding="utf-8") as f:
                layout = json.load(f) or {}
        except Exception:
            layout = {}

    major_order = layout.get("majorOrder", [])
    major_rank = {mid: idx for idx, mid in enumerate(major_order)}
    sub_order_by_major = layout.get("subOrderByMajor", {})

    disk_majors = []
    if os.path.isdir(TAGS_DIR):
        for mid in sorted(os.listdir(TAGS_DIR)):
            if mid.startswith("_") or mid == "characters":
                continue
            m_dir = os.path.join(TAGS_DIR, mid)
            m_file = os.path.join(m_dir, f"{mid}.json")
            if not (os.path.isdir(m_dir) and os.path.isfile(m_file)):
                continue
            try:
                with open(m_file, "r", encoding="utf-8") as f:
                    m_data = json.load(f)
            except Exception:
                continue
            if not isinstance(m_data, dict) or not m_data.get("id"):
                continue
            disk_majors.append((mid, m_dir, m_data))

    disk_majors.sort(key=lambda item: (
        0 if item[0] in major_rank else 1,
        major_rank.get(item[0], 999999),
        item[2].get("order", 999),
        item[0],
    ))

    majors_tree = []
    for m_idx, (mid, m_dir, m_data) in enumerate(disk_majors):
        cfg_sub_order = sub_order_by_major.get(mid) or [c.get("id") for c in m_data.get("children", []) if isinstance(c, dict) and c.get("id")]
        sub_rank = {sid: idx for idx, sid in enumerate(cfg_sub_order)}
        disk_subs = []
        for sfn in sorted(os.listdir(m_dir)):
            if not sfn.endswith(".json") or sfn == f"{mid}.json":
                continue
            s_file = os.path.join(m_dir, sfn)
            if not os.path.isfile(s_file):
                continue
            try:
                with open(s_file, "r", encoding="utf-8") as f:
                    s_data = json.load(f)
            except Exception:
                continue
            if not isinstance(s_data, dict) or not s_data.get("id"):
                continue
            disk_subs.append((sfn, s_data))
        disk_subs.sort(key=lambda item: (
            0 if item[1]["id"] in sub_rank else 1,
            sub_rank.get(item[1]["id"], 999999),
            item[1].get("order", 999),
            item[1]["id"],
        ))
        children = []
        for s_idx, (sfn, s_data) in enumerate(disk_subs):
            sid = s_data["id"]
            children.append({
                "id": sid,
                "name": s_data.get("name", sid),
                "icon": s_data.get("icon", "•"),
                "parentId": mid,
                "level": 2,
                "order": s_data.get("order") or (s_idx + 1),
                "file": f"{mid}/{sfn}",
                "updatedAt": s_data.get("updatedAt") or "",
                "children": s_data.get("children", []) if isinstance(s_data.get("children"), list) else [],
                "tags": s_data.get("tags", []) if isinstance(s_data.get("tags"), list) else [],
            })
        majors_tree.append({
            "id": mid,
            "name": m_data.get("name", mid),
            "icon": m_data.get("icon", "📁"),
            "level": 1,
            "order": m_data.get("order") or (m_idx + 1),
            "file": f"{mid}/{mid}.json",
            "subDir": mid,
            "updatedAt": m_data.get("updatedAt") or "",
            "children": children
        })

    manifest = {
        "schema": "danbooru-prompt-external-tags-v2",
        "version": "1.3",
        "type": "tag_tree_manifest",
        "updatedAt": now_iso,
        "majors": [
            {
                "id": m["id"],
                "name": m["name"],
                "icon": m["icon"],
                "order": m["order"],
                "file": m["file"],
                "subDir": m["subDir"],
                "subCount": len(m["children"]),
                "tagCount": sum(len(s["tags"]) for s in m["children"])
            }
            for m in majors_tree
        ]
    }
    legacy_manifest_path = os.path.join(TAGS_DIR, "manifest.json")
    if os.path.isfile(legacy_manifest_path):
        try:
            os.remove(legacy_manifest_path)
        except Exception:
            pass
    write_json_pretty_if_changed(os.path.join(TAGS_DIR, "index.json"), manifest)

    loader_path = os.path.join(TAGS_DIR, "tags-loader.js")
    tree_line = "window.__EXT_TAG_TREE__ = " + json.dumps(majors_tree, ensure_ascii=False, separators=(",", ":")) + ";"
    need_write_loader = True
    if os.path.isfile(loader_path):
        try:
            with open(loader_path, "r", encoding="utf-8") as f:
                cur_loader = f.read()
            idx = cur_loader.find("window.__EXT_TAG_TREE__ = ")
            if idx >= 0 and cur_loader[idx:].strip() == tree_line:
                need_write_loader = False
        except Exception:
            pass
    if need_write_loader:
        tags_js = (
            "/* External Tag Library Loader (auto-synced with tags/<major>/<major>_<sub>.json) */\n"
            f"window.__EXT_TAG_TREE_TS__ = {json.dumps(now_iso)};\n"
            f"{tree_line}\n"
        )
        write_text_if_changed(loader_path, tags_js)
    write_text_if_changed(
        os.path.join(JS_DIR, "tag-fs-data.js"),
        "/* Danbooru Prompt V1.3 · 外部标签树桥接器 (共享 tags/tags-loader.js 内存引用) */\nwindow.PG_TAG_FS_DATA = { version: 3, updatedAt: window.__EXT_TAG_TREE_TS__, majors: window.__EXT_TAG_TREE__ || [] };\n",
    )

    # Sync characters in tags/_characters_/
    char_majors = scan_char_tree()
    if os.path.exists(CHARS_DIR):
        chars_js = (
            "/* Danbooru Prompt V1.3 · 外部角色文件夹 (tags/_characters_/) 同步加载器 */\n"
            f"window.__EXT_CHAR_TREE__ = {json.dumps(char_majors, ensure_ascii=False)};\n"
        )
        write_text_if_changed(os.path.join(CHARS_DIR, "chars-loader.js"), chars_js)

    # Sync img/img-loader.js
    img_dir = os.path.join(ROOT_DIR, "img")
    os.makedirs(img_dir, exist_ok=True)
    img_map = {}
    for dp, _dn, fns in os.walk(img_dir):
        for fn in sorted(fns):
            ext = os.path.splitext(fn)[1].lower()
            if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                base = fn[:-len(ext)].lower()
                rel = os.path.relpath(os.path.join(dp, fn), ROOT_DIR).replace("\\", "/")
                if base not in img_map or ext == ".png":
                    img_map[base] = rel
    write_text_if_changed(
        os.path.join(img_dir, "img-loader.js"),
        "/* Character Image Folder Index (auto-synced with img/*) */\nwindow.__EXT_CHAR_IMGS__ = " + json.dumps(img_map, ensure_ascii=False, separators=(",", ":")) + ";\n",
    )

    # Sync user-data-loader.js (if user-data.json was deleted, regenerate clean default loader instead of keeping stale cache)
    ud_path = os.path.join(ROOT_DIR, "user-data.json")
    if os.path.exists(ud_path):
        with open(ud_path, "r", encoding="utf-8") as f:
            ud = json.load(f)
    else:
        ud = {
            "app": "Danbooru Prompt",
            "version": "1.3",
            "type": "user_operation_data",
            "note": "保存用户的收藏、最近使用、提示词历史、存档、自定义词条、NSFW红底标记、随机组合规则与排序布局",
            "profileId": f"ud_{int(time.time() * 1000):x}_clean",
            "freshReset": True,
            "updatedAt": now_iso,
            "nsfwCustomOn": [],
            "nsfwCustomOff": [],
            "favTags": [],
            "recentTags": [],
            "favChars": [],
            "recentChars": [],
            "recentCharTags": [],
            "history": [],
            "saves": [],
            "deletedSaveIds": {},
            "deletedHistorySigs": {},
            "historyClearedAt": 0,
            "custom": [],
            "customCharCats": [],
            "customTagCats": [],
            "customTpls": [],
            "deletedTplIds": [],
            "seenNewTags": [],
            "seenNewChars": [],
            "sel": [],
            "neg": [],
            "chars": [],
            "randCfg": {},
            "ratingOverrides": {},
            "customChars": [],
            "charCustomSubs": [],
            "charDeletedSubs": [],
            "_custTagCatsInited": False,
            "charDescMap": {},
            "impStage": {"groups": []},
            "settings": {
                "settingsVersion": 3.6,
                "theme": "dark",
                "logoStyle": "chibi",
                "syntax": "sd",
                "escape": True,
                "model": "anima",
                "modelPrefix": False,
                "stickySubHead": True,
                "randomN": 8,
                "randomNsfw": False,
                "outLock": False,
                "autosave": False,
                "autoTr": True,
                "soundFx": False,
                "showZh": True,
                "showNsfw": False,
                "autoOrder": True,
                "mossMode": False,
                "rightSidebarOpen": True,
                "online": True,
                "forceOnline": False,
            },
        }
        if isinstance(layout, dict) and layout:
            ud["layoutOrder"] = layout
    write_text_if_changed(
        os.path.join(JS_DIR, "user-data-loader.js"),
        "/* Danbooru Prompt V1.3 · 用户操作数据外置加载器 */\nwindow.__EXT_USER_DATA__ = " + json.dumps(ud, ensure_ascii=False) + ";\n",
    )

    # Sync help-loader.js and changelog-loader.js
    help_path = os.path.join(ROOT_DIR, "help.md")
    if os.path.exists(help_path):
        with open(help_path, "r", encoding="utf-8") as f:
            help_md = f.read()
        write_text_if_changed(
            os.path.join(JS_DIR, "help-loader.js"),
            "/* Danbooru Prompt V1.3 · 使用帮助文档 (help.md) 外置加载器 */\nwindow.__DEFAULT_HELP_MD__ = " + json.dumps(help_md, ensure_ascii=False) + ";\n",
        )

    cl_path = os.path.join(ROOT_DIR, "update.md")
    if os.path.exists(cl_path):
        with open(cl_path, "r", encoding="utf-8") as f:
            cl_md = f.read()
        write_text_if_changed(
            os.path.join(JS_DIR, "changelog-loader.js"),
            "/* Danbooru Prompt V1.3 · 更新日志 (update.md) 外置加载器 */\nwindow.__DEFAULT_CHANGELOG_MD__ = " + json.dumps(cl_md, ensure_ascii=False) + ";\n",
        )

    total_chars = sum(sum(len(s.get("characters", [])) for s in cm.get("children", [])) for cm in char_majors)
    
    # Sync unified libraries/ (random_schemes, templates, presets) -> libraries/libraries-loader.js
    lib_root = os.path.join(ROOT_DIR, "libraries")
    lib_results = {}
    for kind in ("random_schemes", "templates", "presets"):
        sub_dir = os.path.join(lib_root, kind)
        os.makedirs(sub_dir, exist_ok=True)
        items = []
        for fn in sorted(os.listdir(sub_dir)):
            if fn.endswith(".json") and fn != "index.json":
                try:
                    with open(os.path.join(sub_dir, fn), "r", encoding="utf-8") as f:
                        obj = json.load(f)
                    if isinstance(obj, dict) and (obj.get("id") or obj.get("key")):
                        items.append(obj)
                except Exception:
                    pass
        if kind == "presets":
            def _pk(x):
                k = str(x.get("key") or x.get("id") or "")
                return (0, int(k[1:])) if (k.startswith("p") and k[1:].isdigit()) else (1, k)
            items.sort(key=_pk)
        write_json_pretty_if_changed(os.path.join(sub_dir, "index.json"), {
            "version": "1.3",
            "kind": kind,
            "count": len(items),
            "items": [{"id": x.get("id") or x.get("key"), "name": x.get("name", ""), "file": safe_lib_file_id(x.get("id") or x.get("key")) + ".json"} for x in items]
        })
        lib_results[kind] = items
    lib_loader_txt = (
        "/* Danbooru Prompt V1.3 · Unified Libraries Loader (libraries/{random_schemes,templates,presets}) */\n"
        "window.__EXT_LIBRARIES_LOADED__ = true;\n"
        "window.__EXT_RANDOM_SCHEMES__ = " + json.dumps(lib_results["random_schemes"], ensure_ascii=False) + ";\n"
        "window.__EXT_TEMPLATES__ = " + json.dumps(lib_results["templates"], ensure_ascii=False) + ";\n"
        "window.__EXT_PRESETS__ = " + json.dumps(lib_results["presets"], ensure_ascii=False) + ";\n"
    )
    write_text_if_changed(os.path.join(lib_root, "libraries-loader.js"), lib_loader_txt)
    print(f"[sync_loaders] Synced {len(majors_tree)} tag majors and {len(char_majors)} character majors ({total_chars} characters).")

if __name__ == "__main__":
    sync_all_loaders()
