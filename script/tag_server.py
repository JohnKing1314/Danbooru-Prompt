#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Danbooru Prompt V1.3 · 本地同步服务 Python 标准库实现 (script/tag_server.py)
零外部依赖，支持：
1. 动态渲染模块化页面外壳 (通过 script/app_shell.py)
2. 托管 tags/、tags/_characters_/、img/、js/、materials/、help.md、update.md、layout-order.json、user-data.json
3. 提供全部双向持久化 API (/api/tags/tree, /api/tags/op, /api/tags/cleanup, /api/chars/tree, /api/chars/op,
   /api/char-img/*, /api/layout, /api/userdata, /api/help, /api/changelog, /api/translate)
4. 端口区间 (18100 ~ 18999) 随机抽取与占用自动避让重抽
"""

import base64
import json
import os
import random
import re
import shutil
import socket
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WRITE_LOCK = threading.RLock()
MAX_BODY_BYTES = 35 * 1024 * 1024

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(SCRIPT_DIR)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from app_shell import build_app_entry_html
from anima_tag_optimizer import format_anima_tag
from offline_rec_engine import create_offline_rec_engine

TAGS_DIR = os.path.join(ROOT_DIR, "tags")
CHARS_DIR = os.path.join(TAGS_DIR, "_characters_")
IMG_DIR = os.path.join(ROOT_DIR, "img")
LAYOUT_FILE = os.path.join(ROOT_DIR, "layout-order.json")
HELP_FILE = os.path.join(ROOT_DIR, "help.md")
HELP_LOADER_FILE = os.path.join(ROOT_DIR, "js", "help-loader.js")
CHANGELOG_FILE = os.path.join(ROOT_DIR, "update.md")
CHANGELOG_LOADER_FILE = os.path.join(ROOT_DIR, "js", "changelog-loader.js")
USER_DATA_FILE = os.path.join(ROOT_DIR, "user-data.json")
USER_DATA_LOADER_FILE = os.path.join(ROOT_DIR, "js", "user-data-loader.js")

os.makedirs(IMG_DIR, exist_ok=True)
os.makedirs(CHARS_DIR, exist_ok=True)

MIME_MAP = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".mp3": "audio/mpeg",
    ".wasm": "application/wasm",
}

WINDOWS_RESERVED_RE = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])$", re.I)
LOCAL_HOST_RE = re.compile(r"^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$", re.I)
LOCAL_ORIGIN_RE = re.compile(r"^https?://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$", re.I)
ALLOWED_STATIC_ROOT_FILES = {
    "favicon.ico", "logo.ico", "logo_chibi.ico", "logo_dp.ico",
    "help.md", "update.md", "layout-order.json",
}
ALLOWED_STATIC_DIRS = {"js", "materials", "tags", "img", "libraries", "characters", "docs"}
BLOCKED_STATIC_EXTS = {".sqlite", ".sqlite3", ".db", ".mjs", ".py", ".pyc", ".bat", ".cmd", ".sh", ".bak", ".tmp"}

def is_windows_reserved_name(name):
    base = str(name or "").strip().split(".")[0].strip()
    return bool(base and WINDOWS_RESERVED_RE.match(base))

def safe_id(val):
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", str(val or "").strip())
    if not cleaned or is_windows_reserved_name(cleaned):
        return ""
    return cleaned

def clean_sub_short_id(mid, sid):
    m = safe_id(mid)
    s = safe_id(sid)
    if s != m and s.startswith(m + "_"):
        s = s[len(m) + 1:]
    if not s or is_windows_reserved_name(s):
        return "base"
    return s

def get_sub_file_name(mid, sid):
    m = safe_id(mid)
    s = clean_sub_short_id(m, sid)
    return f"{m}_{s}.json"

def get_major_rel_file(mid):
    m = safe_id(mid)
    return f"{m}/{m}.json"

def safe_img_base_name(name):
    s = str(name or "").strip()
    s = re.sub(r"\.\.+", "_", s)
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    if not s or s in (".", "..") or is_windows_reserved_name(s):
        return ""
    return s

def detect_raster_image_ext(buf):
    if not isinstance(buf, (bytes, bytearray)) or len(buf) < 12:
        return ""
    if buf[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if buf[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if buf[:4] == b"RIFF" and buf[8:12] == b"WEBP":
        return ".webp"
    if buf[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    return ""

def is_allowed_static_path(pathname):
    raw = str(pathname or "").lstrip("/")
    if not raw or "\\" in raw or "\x00" in raw:
        return False
    segments = [seg for seg in raw.split("/") if seg]
    if not segments:
        return False
    for seg in segments:
        if seg in (".", "..") or seg.startswith(".") or is_windows_reserved_name(seg):
            return False
    if len(segments) == 1:
        return segments[0].lower() in ALLOWED_STATIC_ROOT_FILES
    if segments[0].lower() not in ALLOWED_STATIC_DIRS:
        return False
    ext = os.path.splitext(segments[-1])[1].lower()
    if ext in BLOCKED_STATIC_EXTS:
        return False
    return True

def is_inside_dir(base_dir, target_path):
    try:
        real_base = os.path.realpath(base_dir)
        real_target = os.path.realpath(target_path)
        return os.path.commonpath([real_base, real_target]) == real_base and real_target != real_base
    except Exception:
        return False

def atomic_write_text(file_path, text):
    parent = os.path.dirname(os.path.abspath(file_path))
    os.makedirs(parent, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp_path, file_path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
        raise

def atomic_write_bytes(file_path, data):
    parent = os.path.dirname(os.path.abspath(file_path))
    os.makedirs(parent, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_", dir=parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp_path, file_path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
        raise

def read_json_safe(path):
    try:
        if not os.path.exists(path):
            return None
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None

def write_json_pretty(path, data):
    with WRITE_LOCK:
        atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")

def write_json_pretty_if_changed(path, data):
    with WRITE_LOCK:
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
        atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        return True

def get_img_subdir_rel(base_name):
    parts = str(base_name or "").lower().split("_")
    if len(parts) >= 2 and parts[0] in ("game", "anime", "vtuber", "custom"):
        l1 = re.sub(r"\.\.+", "_", parts[0])
        l1 = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", l1).strip()
        l2 = re.sub(r"\.\.+", "_", parts[1])
        l2 = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", l2).strip() or "other"
        return os.path.join(l1, l2)
    return "other"

def scan_char_images():
    os.makedirs(IMG_DIR, exist_ok=True)
    valid_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
    img_map = {}
    for rdir, dirs, files in os.walk(IMG_DIR):
        dirs.sort()
        for fn in sorted(files):
            ext = os.path.splitext(fn)[1].lower()
            if ext not in valid_exts:
                continue
            full = os.path.join(rdir, fn)
            rel = os.path.relpath(full, IMG_DIR).replace(os.sep, "/")
            base = fn[:-len(ext)].lower()
            if base not in img_map or ext == ".png":
                img_map[base] = f"img/{rel}"
    try:
        with WRITE_LOCK:
            atomic_write_text(
                os.path.join(IMG_DIR, "img-loader.js"),
                "/* Character Image Folder Index (auto-synced with img/*) */\nwindow.__EXT_CHAR_IMGS__ = " + json.dumps(img_map, ensure_ascii=False) + ";\n"
            )
    except Exception:
        pass
    return img_map

def is_reserved_tag_dir(name):
    s = safe_id(name)
    return (not s) or s in ("_characters_", "characters", "index", "manifest") or s.startswith("_")

def cleanup_redundant_tag_folders(valid_major_ids_opt=None):
    os.makedirs(TAGS_DIR, exist_ok=True)
    removed_dirs = []
    removed_files = []
    with WRITE_LOCK:
        legacy_manifest = os.path.join(TAGS_DIR, "manifest.json")
        if os.path.isfile(legacy_manifest):
            try:
                os.remove(legacy_manifest)
                removed_files.append("manifest.json")
            except Exception:
                pass
        for name in sorted(os.listdir(TAGS_DIR)):
            if is_reserved_tag_dir(name):
                continue
            full = os.path.join(TAGS_DIR, name)
            if os.path.isdir(full) and "__backup_" in name:
                try:
                    shutil.rmtree(full, ignore_errors=True)
                    removed_dirs.append(name)
                except Exception:
                    pass
    return {"removedDirs": removed_dirs, "removedFiles": removed_files}

def scan_tag_tree():
    os.makedirs(TAGS_DIR, exist_ok=True)
    manifest = read_json_safe(os.path.join(TAGS_DIR, "index.json")) or read_json_safe(os.path.join(TAGS_DIR, "manifest.json")) or {"majors": []}
    major_order_map = {m.get("id"): (m.get("order") or idx + 1) for idx, m in enumerate(manifest.get("majors", []))}

    majors = []
    for mid in sorted(os.listdir(TAGS_DIR)):
        if is_reserved_tag_dir(mid):
            continue
        sub_dir = os.path.join(TAGS_DIR, mid)
        if not os.path.isdir(sub_dir):
            continue
        m_path = os.path.join(sub_dir, f"{mid}.json")
        m_data = read_json_safe(m_path)
        if not m_data or not m_data.get("id"):
            continue
        sub_order_map = {c.get("id"): (c.get("order") or idx + 1) for idx, c in enumerate(m_data.get("children", []))}
        children = []
        for sfn in sorted(os.listdir(sub_dir)):
            if not sfn.endswith(".json") or sfn == f"{mid}.json":
                continue
            s_data = read_json_safe(os.path.join(sub_dir, sfn))
            if not s_data or not s_data.get("id"):
                continue
            children.append({
                "id": s_data["id"],
                "name": s_data.get("name") or s_data["id"],
                "icon": s_data.get("icon") or "•",
                "parentId": mid,
                "level": 2,
                "order": s_data.get("order") or sub_order_map.get(s_data["id"], 999),
                "file": f"{mid}/{sfn}",
                "updatedAt": s_data.get("updatedAt") or "",
                "children": s_data.get("children", []),
                "tags": s_data.get("tags", []),
            })
        children.sort(key=lambda x: (x["order"], x["id"]))
        majors.append({
            "id": mid,
            "name": m_data.get("name") or mid,
            "icon": m_data.get("icon") or "📁",
            "level": 1,
            "order": m_data.get("order") or major_order_map.get(mid, 999),
            "file": get_major_rel_file(mid),
            "subDir": mid,
            "updatedAt": m_data.get("updatedAt") or "",
            "children": children,
        })
    majors.sort(key=lambda x: (x["order"], x["id"]))
    return majors

CACHED_TAG_COUNT = 0

def sync_manifest(majors):
    global CACHED_TAG_COUNT
    now_iso = datetime.now(timezone.utc).isoformat()
    CACHED_TAG_COUNT = sum(len(s.get("tags", [])) for m in (majors or []) for s in m.get("children", []))
    with WRITE_LOCK:
        try:
            loader_path = os.path.join(TAGS_DIR, "tags-loader.js")
            tree_line = "window.__EXT_TAG_TREE__ = " + json.dumps(majors, ensure_ascii=False, separators=(",", ":")) + ";"
            need_write_loader = True
            if os.path.isfile(loader_path):
                try:
                    with open(loader_path, "r", encoding="utf-8") as f:
                        cur = f.read()
                    idx = cur.find("window.__EXT_TAG_TREE__ = ")
                    if idx >= 0 and cur[idx:].strip() == tree_line:
                        need_write_loader = False
                except Exception:
                    pass
            if need_write_loader:
                js_txt = (
                    "/* External Tag Library Loader (auto-synced with tags/<major>/<major>_<sub>.json) */\n"
                    f"window.__EXT_TAG_TREE_TS__ = {json.dumps(now_iso)};\n"
                    f"{tree_line}\n"
                )
                atomic_write_text(loader_path, js_txt)
            bridge_path = os.path.join(ROOT_DIR, "js", "tag-fs-data.js")
            bridge_txt = "/* Danbooru Prompt V1.3 · 外部标签树桥接器 (共享 tags/tags-loader.js 内存引用) */\nwindow.PG_TAG_FS_DATA = { version: 3, updatedAt: window.__EXT_TAG_TREE_TS__, majors: window.__EXT_TAG_TREE__ || [] };\n"
            cur_bridge = ""
            if os.path.isfile(bridge_path):
                try:
                    with open(bridge_path, "r", encoding="utf-8") as f:
                        cur_bridge = f.read()
                except Exception:
                    pass
            if cur_bridge.replace("\r\n", "\n") != bridge_txt:
                atomic_write_text(bridge_path, bridge_txt)
        except Exception:
            pass
        manifest = {
            "schema": "danbooru-prompt-external-tags-v2",
            "version": "1.3",
            "type": "tag_tree_manifest",
            "updatedAt": now_iso,
            "majors": [
                {
                    "id": m["id"],
                    "name": m["name"],
                    "icon": m.get("icon", "📁"),
                    "order": m.get("order", idx + 1),
                    "file": get_major_rel_file(m["id"]),
                    "subDir": m["id"],
                    "subCount": len(m.get("children", [])),
                    "tagCount": sum(len(s.get("tags", [])) for s in m.get("children", [])),
                }
                for idx, m in enumerate(majors)
            ],
        }
        write_json_pretty_if_changed(os.path.join(TAGS_DIR, "index.json"), manifest)
        legacy_manifest = os.path.join(TAGS_DIR, "manifest.json")
        if os.path.isfile(legacy_manifest):
            try:
                os.remove(legacy_manifest)
            except Exception:
                pass

def _safe_int(val, default=0):
    try:
        return int(float(val))
    except Exception:
        return default

def write_sub_file(major_id, sub):
    mid = safe_id(major_id)
    sid = safe_id(sub.get("id"))
    if is_reserved_tag_dir(mid) or not sid:
        raise ValueError("Invalid majorId or sub.id")
    sub_dir = os.path.join(TAGS_DIR, mid)
    os.makedirs(sub_dir, exist_ok=True)
    sub_fn = get_sub_file_name(mid, sid)
    rel_file = f"{mid}/{sub_fn}"
    is_nsfw_major = (mid == "nsfw_group")
    tags_out = []
    for t in sub.get("tags", []):
        if isinstance(t, str):
            parts = t.split("|", 1)
            en = format_anima_tag(parts[0])
            zh = parts[1].strip() if len(parts) > 1 else ""
            if en:
                tags_out.append({"en": en, "zh": zh, "rating": "e" if is_nsfw_major else "g", "nsfw": is_nsfw_major})
        elif isinstance(t, dict) and t.get("en"):
            en = format_anima_tag(t.get("en"))
            if not en:
                continue
            r = t.get("rating", "")
            if r not in ("g", "s", "q", "e"):
                r = "e" if (t.get("nsfw") is True or (is_nsfw_major and t.get("nsfw") is not False)) else "g"
            item = {
                "en": en,
                "zh": str(t.get("zh") or "").strip(),
                "rating": r,
                "nsfw": (r == "q" or r == "e"),
            }
            if t.get("desc"):
                item["desc"] = str(t["desc"]).strip()
            if t.get("kw"):
                item["kw"] = str(t["kw"]).strip()
            if t.get("count") is not None and t.get("count") != "":
                cnt_val = _safe_int(t.get("count"), 0)
                if cnt_val:
                    item["count"] = cnt_val
            if isinstance(t.get("topTags"), list) and t["topTags"]:
                item["topTags"] = t["topTags"]
            if t.get("gore"):
                item["gore"] = True
            if t.get("isPhrase"):
                item["isPhrase"] = True
            if t.get("isNew"):
                item["isNew"] = True
            tags_out.append(item)
    payload = {
        "id": sid,
        "name": sub.get("name") or sid,
        "icon": sub.get("icon") or "•",
        "parentId": mid,
        "level": 2,
        "order": sub.get("order") or 999,
        "file": rel_file,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "children": sub.get("children") if isinstance(sub.get("children"), list) else [],
        "tags": tags_out,
    }
    with WRITE_LOCK:
        write_json_pretty_if_changed(os.path.join(sub_dir, sub_fn), payload)
        legacy_path = os.path.join(sub_dir, f"{sid}.json")
        if sub_fn != f"{sid}.json" and f"{sid}.json" != f"{mid}.json" and os.path.exists(legacy_path):
            try:
                os.remove(legacy_path)
            except Exception:
                pass

def write_major_file(major, include_children=False):
    mid = safe_id(major.get("id"))
    if is_reserved_tag_dir(mid):
        raise ValueError("Invalid or reserved major.id")
    sub_dir = os.path.join(TAGS_DIR, mid)
    os.makedirs(sub_dir, exist_ok=True)
    children_list = major.get("children", [])
    payload = {
        "id": mid,
        "name": major.get("name") or mid,
        "icon": major.get("icon") or "📁",
        "level": 1,
        "order": major.get("order") or 999,
        "file": get_major_rel_file(mid),
        "subDir": mid,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "children": [
            {
                "id": safe_id(c.get("id")),
                "name": c.get("name") or c.get("id"),
                "icon": c.get("icon") or "•",
                "order": c.get("order") or idx + 1,
                "file": f"{mid}/{get_sub_file_name(mid, c.get('id'))}",
            }
            for idx, c in enumerate(children_list)
            if isinstance(c, dict) and safe_id(c.get("id"))
        ],
    }
    with WRITE_LOCK:
        write_json_pretty_if_changed(os.path.join(sub_dir, f"{mid}.json"), payload)
        legacy_top_major = os.path.join(TAGS_DIR, f"{mid}.json")
        if os.path.exists(legacy_top_major):
            try:
                os.remove(legacy_top_major)
            except Exception:
                pass
        if isinstance(children_list, list):
            valid_files = {f"{mid}.json"}
            for idx, sub in enumerate(children_list):
                if not isinstance(sub, dict):
                    continue
                sid = safe_id(sub.get("id"))
                if not sid:
                    continue
                valid_files.add(get_sub_file_name(mid, sid))
                if include_children or isinstance(sub.get("tags"), list):
                    s_copy = dict(sub)
                    s_copy["order"] = sub.get("order") or idx + 1
                    write_sub_file(mid, s_copy)
            for existing_fn in os.listdir(sub_dir):
                ep = os.path.join(sub_dir, existing_fn)
                if os.path.isfile(ep) and existing_fn.endswith(".json") and existing_fn not in valid_files:
                    try:
                        os.remove(ep)
                    except Exception:
                        pass

def reconcile_all_tag_files(majors):
    os.makedirs(TAGS_DIR, exist_ok=True)
    with WRITE_LOCK:
        valid_majors = [m for m in (majors or []) if isinstance(m, dict) and not is_reserved_tag_dir(m.get("id"))]
        if not valid_majors:
            raise ValueError("Refusing sync_all with empty majors list")
        active_ids = {safe_id(m.get("id")) for m in valid_majors}
        for idx, m in enumerate(valid_majors):
            m_copy = dict(m)
            m_copy["order"] = m.get("order") or idx + 1
            write_major_file(m_copy, True)
        for name in os.listdir(TAGS_DIR):
            if is_reserved_tag_dir(name):
                continue
            full = os.path.join(TAGS_DIR, name)
            if os.path.isdir(full) and name not in active_ids:
                shutil.rmtree(full, ignore_errors=True)
            elif os.path.isfile(full) and name.endswith(".json") and name != "index.json":
                try:
                    os.remove(full)
                except Exception:
                    pass
        scanned = scan_tag_tree()
        sync_manifest(scanned)
        return scanned

def scan_char_tree():
    os.makedirs(CHARS_DIR, exist_ok=True)
    majors = []
    for fn in sorted(os.listdir(CHARS_DIR)):
        if not fn.endswith(".json") or fn in ("index.json", "manifest.json"):
            continue
        m_path = os.path.join(CHARS_DIR, fn)
        if not os.path.isfile(m_path):
            continue
        m_data = read_json_safe(m_path)
        if not m_data or not m_data.get("id"):
            continue
        mid = safe_id(m_data["id"])
        if not mid or mid.startswith("_"):
            continue
        raw_sub_rel = safe_id(m_data.get("subDir") or mid)
        sub_rel = raw_sub_rel if (raw_sub_rel and not raw_sub_rel.startswith("_")) else mid
        sub_dir = os.path.join(CHARS_DIR, sub_rel)
        children = []
        if is_inside_dir(CHARS_DIR, sub_dir) and os.path.isdir(sub_dir):
            for sfn in sorted(os.listdir(sub_dir)):
                if not sfn.endswith(".json"):
                    continue
                s_data = read_json_safe(os.path.join(sub_dir, sfn))
                if s_data and s_data.get("id"):
                    s_data["_diskFile"] = f"{sub_rel}/{sfn}"
                    children.append(s_data)
        children.sort(key=lambda x: (x.get("order", 999), str(x.get("id", ""))))
        children_meta = []
        for s_idx, s in enumerate(children):
            disk_file = s.pop("_diskFile", f"{sub_rel}/{s['id']}.json")
            children_meta.append({
                "id": s["id"],
                "name": s.get("name") or s["id"],
                "order": s_idx + 1,
                "count": len(s.get("characters", [])),
                "file": disk_file,
            })
        total_cnt = sum(c["count"] for c in children_meta)
        if m_data.get("children") != children_meta or m_data.get("count") != total_cnt:
            try:
                write_json_pretty(m_path, {
                    "id": mid,
                    "name": m_data.get("name") or mid,
                    "icon": m_data.get("icon") or "🎮",
                    "order": m_data.get("order", 99),
                    "file": fn,
                    "subDir": sub_rel,
                    "children": children_meta,
                    "count": total_cnt,
                })
            except Exception:
                pass
        m_copy = dict(m_data)
        m_copy["count"] = total_cnt
        m_copy["children"] = children
        majors.append(m_copy)
    majors.sort(key=lambda x: x.get("order", 99))
    return majors

def write_char_tree_all(majors):
    os.makedirs(CHARS_DIR, exist_ok=True)
    valid_input = [
        m for m in (majors or [])
        if isinstance(m, dict)
        and safe_id(m.get("id"))
        and not safe_id(m.get("id")).startswith("_")
        and safe_id(m.get("id")) not in ("index", "manifest")
    ]
    if not valid_input:
        raise ValueError("Refusing chars sync_all with empty majors list")
    now_iso = datetime.now(timezone.utc).isoformat()
    with WRITE_LOCK:
        manifest_majors = []
        manifest_v2_majors = []
        active_mids = set()
        for idx, m in enumerate(valid_input):
            mid = safe_id(m.get("id"))
            active_mids.add(mid)
            sub_dir = os.path.join(CHARS_DIR, mid)
            os.makedirs(sub_dir, exist_ok=True)
            children_meta = []
            for s_idx, s in enumerate(m.get("children", [])):
                if not isinstance(s, dict):
                    continue
                sid = safe_id(s.get("id"))
                if not sid:
                    continue
                chars = s.get("characters", []) if isinstance(s.get("characters"), list) else []
                s_obj = {
                    "id": sid,
                    "name": s.get("name") or sid,
                    "parentId": mid,
                    "order": s_idx + 1,
                    "file": f"{mid}/{sid}.json",
                    "characters": chars,
                }
                write_json_pretty_if_changed(os.path.join(sub_dir, f"{sid}.json"), s_obj)
                children_meta.append({
                    "id": sid,
                    "name": s_obj["name"],
                    "order": s_idx + 1,
                    "count": len(chars),
                    "file": s_obj["file"],
                })
            valid_sub_files = {f"{c['id']}.json" for c in children_meta}
            for sfn in os.listdir(sub_dir):
                if sfn.endswith(".json") and sfn not in valid_sub_files:
                    try:
                        os.remove(os.path.join(sub_dir, sfn))
                    except Exception:
                        pass
            total_cnt = sum(c["count"] for c in children_meta)
            m_obj = {
                "id": mid,
                "name": m.get("name") or mid,
                "icon": m.get("icon") or "🎮",
                "order": idx + 1,
                "file": f"{mid}.json",
                "subDir": mid,
                "children": children_meta,
                "count": total_cnt,
            }
            write_json_pretty_if_changed(os.path.join(CHARS_DIR, f"{mid}.json"), m_obj)
            manifest_majors.append({"id": mid, "name": m_obj["name"], "icon": m_obj["icon"], "order": idx + 1, "file": m_obj["file"]})
            manifest_v2_majors.append({"id": mid, "name": m_obj["name"], "icon": m_obj["icon"], "order": idx + 1, "file": m_obj["file"], "subCount": len(children_meta), "count": total_cnt})
        for entry in os.listdir(CHARS_DIR):
            full = os.path.join(CHARS_DIR, entry)
            if os.path.isdir(full) and not entry.startswith("_") and entry not in active_mids:
                shutil.rmtree(full, ignore_errors=True)
            elif os.path.isfile(full) and entry.endswith(".json") and entry not in ("index.json", "manifest.json"):
                if entry[:-5] not in active_mids:
                    try:
                        os.remove(full)
                    except Exception:
                        pass
        try:
            atomic_write_text(
                os.path.join(CHARS_DIR, "chars-loader.js"),
                "/* Danbooru Prompt V1.3 · 外部角色文件夹 (tags/_characters_/) 同步加载器 */\nwindow.__EXT_CHAR_TREE__ = " + json.dumps(scan_char_tree(), ensure_ascii=False) + ";\n"
            )
        except Exception:
            pass
        write_json_pretty_if_changed(os.path.join(CHARS_DIR, "index.json"), {
            "app": "Danbooru Prompt",
            "version": "1.3",
            "type": "character_tree_manifest",
            "majors": manifest_majors,
        })
        write_json_pretty_if_changed(os.path.join(CHARS_DIR, "manifest.json"), {
            "schema": "danbooru-prompt-external-characters-v2",
            "version": "1.3",
            "updatedAt": now_iso,
            "majors": manifest_v2_majors,
        })

def generate_user_data_profile_id():
    ts = int(time.time() * 1000)
    rand_hex = f"{random.getrandbits(32):08x}"
    return f"ud_{ts:x}_{rand_hex}"

def build_default_user_data():
    layout_obj = read_json_safe(LAYOUT_FILE)
    u_obj = {
        "app": "Danbooru Prompt",
        "version": "1.3",
        "type": "user_operation_data",
        "note": "保存用户的收藏、最近使用、提示词历史、存档、自定义词条、NSFW红底标记、随机组合规则与排序布局",
        "profileId": generate_user_data_profile_id(),
        "freshReset": True,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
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
    if isinstance(layout_obj, dict):
        u_obj["layoutOrder"] = layout_obj
    return u_obj

def write_user_data_loader_file(u_obj):
    try:
        next_txt = "/* Danbooru Prompt · 用户操作数据外置加载器 */\nwindow.__EXT_USER_DATA__ = " + json.dumps(u_obj, ensure_ascii=False) + ";\n"
        cur_txt = ""
        if os.path.isfile(USER_DATA_LOADER_FILE):
            with open(USER_DATA_LOADER_FILE, "r", encoding="utf-8") as f:
                cur_txt = f.read()
        if cur_txt != next_txt:
            atomic_write_text(USER_DATA_LOADER_FILE, next_txt)
    except Exception:
        pass

def ensure_user_data_on_disk():
    with WRITE_LOCK:
        udata = read_json_safe(USER_DATA_FILE)
        created_fresh = False
        if not isinstance(udata, dict):
            udata = build_default_user_data()
            created_fresh = True
            try:
                write_json_pretty(USER_DATA_FILE, udata)
            except Exception:
                pass
        elif not isinstance(udata.get("profileId"), str) or not udata.get("profileId").strip():
            udata["profileId"] = generate_user_data_profile_id()
            try:
                write_json_pretty(USER_DATA_FILE, udata)
            except Exception:
                pass
        write_user_data_loader_file(udata)
        return udata, created_fresh

def sync_user_data_loader_from_disk():
    udata, _ = ensure_user_data_on_disk()
    return udata

ACTIVE_PORT = 18177


LIBRARIES_DIR = os.path.join(ROOT_DIR, "libraries")
VALID_LIB_KINDS = {"random_schemes", "templates", "presets"}

def safe_lib_file_id(raw_id):
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw_id or "")).strip("_")
    if not cleaned or cleaned.lower() == "index" or is_windows_reserved_name(cleaned):
        return ""
    return cleaned

def sync_libraries_loader():
    with WRITE_LOCK:
        results = {}
        for kind in ("random_schemes", "templates", "presets"):
            sub_dir = os.path.join(LIBRARIES_DIR, kind)
            os.makedirs(sub_dir, exist_ok=True)
            items = []
            for fn in sorted(os.listdir(sub_dir)):
                if not fn.endswith(".json") or fn == "index.json":
                    continue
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
                "items": [{"id": x.get("id") or x.get("key"), "name": x.get("name", ""), "file": (safe_lib_file_id(x.get("id") or x.get("key")) or "item") + ".json"} for x in items]
            })
            results[kind] = items
        loader_txt = (
            "/* Danbooru Prompt V1.3 · Unified Libraries Loader (libraries/{random_schemes,templates,presets}) */\n"
            "window.__EXT_LIBRARIES_LOADED__ = true;\n"
            "window.__EXT_RANDOM_SCHEMES__ = " + json.dumps(results["random_schemes"], ensure_ascii=False) + ";\n"
            "window.__EXT_TEMPLATES__ = " + json.dumps(results["templates"], ensure_ascii=False) + ";\n"
            "window.__EXT_PRESETS__ = " + json.dumps(results["presets"], ensure_ascii=False) + ";\n"
        )
        atomic_write_text(os.path.join(LIBRARIES_DIR, "libraries-loader.js"), loader_txt)
        return results

def save_library_item(kind, item):
    if kind not in VALID_LIB_KINDS:
        raise ValueError(f"Invalid library kind: {kind}")
    if not isinstance(item, dict):
        raise ValueError("Invalid item payload")
    fid = safe_lib_file_id(item.get("id") or item.get("key"))
    if not fid:
        raise ValueError("Invalid or reserved item id/key")
    with WRITE_LOCK:
        sub_dir = os.path.join(LIBRARIES_DIR, kind)
        os.makedirs(sub_dir, exist_ok=True)
        fp = os.path.join(sub_dir, fid + ".json")
        if not is_inside_dir(sub_dir, fp):
            raise ValueError("Invalid item path")
        write_json_pretty(fp, item)
        return sync_libraries_loader()

def delete_library_item(kind, raw_id):
    if kind not in VALID_LIB_KINDS:
        raise ValueError(f"Invalid library kind: {kind}")
    fid = safe_lib_file_id(raw_id)
    if not fid:
        raise ValueError("Invalid or reserved item id/key")
    with WRITE_LOCK:
        sub_dir = os.path.join(LIBRARIES_DIR, kind)
        fp = os.path.join(sub_dir, fid + ".json")
        if not is_inside_dir(sub_dir, fp):
            raise ValueError("Invalid item path")
        if os.path.exists(fp):
            os.remove(fp)
        return sync_libraries_loader()


_OFFLINE_CACHE = {"alias": None, "cooc": None, "artist": None}
_OFFLINE_MTIME = {"alias": 0.0, "cooc": 0.0, "artist": 0.0}

def _load_js_global_json(rel_path, cache_key=None):
    p = os.path.join(ROOT_DIR, rel_path)
    if not os.path.isfile(p):
        return None
    try:
        st_mtime = os.path.getmtime(p)
        if cache_key and _OFFLINE_CACHE.get(cache_key) is not None and _OFFLINE_MTIME.get(cache_key) == st_mtime:
            return _OFFLINE_CACHE[cache_key]
        with open(p, "r", encoding="utf-8") as f:
            raw = f.read()
        eq = raw.find("=")
        if eq < 0:
            return None
        jp = raw[eq + 1:].strip()
        if jp.endswith(";"):
            jp = jp[:-1].strip()
        data = json.loads(jp)
        if cache_key:
            _OFFLINE_CACHE[cache_key] = data
            _OFFLINE_MTIME[cache_key] = st_mtime
        return data
    except Exception:
        return _OFFLINE_CACHE.get(cache_key) if cache_key else None

def get_offline_alias_map():
    return _load_js_global_json("tags/_offline_db_/alias-loader.js", "alias") or {}

def get_offline_cooc_map():
    return _load_js_global_json("tags/_offline_db_/cooc-loader.js", "cooc") or {}

def get_offline_artist_db():
    return _load_js_global_json("tags/_offline_db_/artist-loader.js", "artist") or {"profiles": {}, "artists": {}, "tagToArtists": {}}

_FALLBACK_TAG_META_CACHE = None
_FALLBACK_TAG_META_MTIME = 0.0

def get_fallback_tag_meta_map():
    global _FALLBACK_TAG_META_CACHE, _FALLBACK_TAG_META_MTIME
    tag_idx = os.path.join(TAGS_DIR, "index.json")
    char_idx = os.path.join(CHARS_DIR, "index.json")
    mtime = (os.path.getmtime(tag_idx) if os.path.isfile(tag_idx) else 0.0) + (
        os.path.getmtime(char_idx) if os.path.isfile(char_idx) else 0.0
    )
    if _FALLBACK_TAG_META_CACHE is not None and _FALLBACK_TAG_META_MTIME == mtime:
        return _FALLBACK_TAG_META_CACHE
    meta = {}
    try:
        for m in scan_tag_tree():
            for s in (m.get("children") or []):
                sid = str(s.get("id") or "")
                is_artist = (sid == "artist" or sid.endswith("_artist"))
                for t in (s.get("tags") or []):
                    if not isinstance(t, dict):
                        continue
                    en = re.sub(r"\s+", " ", str(t.get("en") or "").strip().lower().lstrip("@").replace("_", " ")).strip()
                    if not en:
                        continue
                    nsfw = bool(t.get("nsfw") or t.get("rating") in ("q", "e"))
                    meta[en] = {
                        "cn": str(t.get("zh") or ""),
                        "category": "Artist" if is_artist else "General",
                        "nsfw": nsfw,
                    }
    except Exception:
        pass
    try:
        for m in scan_char_tree():
            for s in (m.get("children") or []):
                for c in (s.get("characters") or []):
                    if not isinstance(c, dict):
                        continue
                    ct = re.sub(r"\s+", " ", str(c.get("tag") or "").strip().lower().replace("_", " ")).strip()
                    if not ct:
                        continue
                    meta[ct] = {
                        "cn": str(c.get("name") or c.get("charZh") or ""),
                        "category": "Character",
                        "nsfw": False,
                    }
    except Exception:
        pass
    _FALLBACK_TAG_META_CACHE = meta
    _FALLBACK_TAG_META_MTIME = mtime
    return meta

OFFLINE_REC_ENGINE = create_offline_rec_engine(ROOT_DIR, alias_getter=get_offline_alias_map)

class TagServerHandler(BaseHTTPRequestHandler):
    def log_message(self, format_str, *args):
        pass

    def _is_allowed_host(self):
        host = (self.headers.get("Host") or "").strip()
        return (not host) or bool(LOCAL_HOST_RE.match(host))

    def _is_allowed_origin(self):
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return True
        return bool(LOCAL_ORIGIN_RE.match(origin))

    def _get_cors_origin(self):
        origin = (self.headers.get("Origin") or "").strip()
        if origin and LOCAL_ORIGIN_RE.match(origin):
            return origin
        return ""

    def _send_cors_headers(self):
        allow = self._get_cors_origin()
        if allow:
            self.send_header("Access-Control-Allow-Origin", allow)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._send_cors_headers()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_body_json(self):
        raw_len = self.headers.get("Content-Length")
        if raw_len is None or str(raw_len).strip() == "":
            return {}
        try:
            length = int(raw_len)
        except Exception:
            raise ValueError("Invalid Content-Length")
        if length < 0:
            raise ValueError("Invalid Content-Length")
        if length > MAX_BODY_BYTES:
            raise ValueError("Request body too large")
        if length == 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        if not raw:
            return {}
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object")
        return data

    def do_OPTIONS(self):
        if not self._is_allowed_host():
            return self._send_json(403, {"ok": False, "error": "Forbidden host"})
        if not self._is_allowed_origin():
            self.send_response(403)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Forbidden origin")
            return
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_HEAD(self):
        if not self._is_allowed_host():
            self.send_response(403)
            self.end_headers()
            return
        try:
            parsed = urllib.parse.urlparse(self.path)
            pathname = urllib.parse.unquote(parsed.path)
        except Exception:
            self.send_response(400)
            self.end_headers()
            return
        if pathname in ("/", "/index.html", "/danbooru_prompt.html"):
            html_bytes = build_app_entry_html(ACTIVE_PORT).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self._send_cors_headers()
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(html_bytes)))
            self.end_headers()
            return
        if not is_allowed_static_path(pathname):
            self.send_response(403)
            self.end_headers()
            return
        rel = pathname.lstrip("/")
        if rel.startswith("characters/"):
            rel = "tags/_characters_/" + rel[len("characters/"):]
        file_path = os.path.normpath(os.path.join(ROOT_DIR, rel))
        if not is_inside_dir(ROOT_DIR, file_path) or not os.path.isfile(file_path):
            self.send_response(404)
            self.end_headers()
            return
        ext = os.path.splitext(file_path)[1].lower()
        self.send_response(200)
        self.send_header("Content-Type", MIME_MAP.get(ext, "application/octet-stream"))
        self._send_cors_headers()
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(os.path.getsize(file_path)))
        self.end_headers()

    def do_GET(self):
        if not self._is_allowed_host():
            return self._send_json(403, {"ok": False, "error": "Forbidden host"})
        try:
            parsed = urllib.parse.urlparse(self.path)
            pathname = urllib.parse.unquote(parsed.path)
        except Exception:
            return self._send_json(400, {"ok": False, "error": "Invalid URL"})

        if pathname == "/api/libraries/list":
            return self._send_json(200, {"ok": True, "libraries": sync_libraries_loader()})
        if pathname == "/api/health":
            has_key = bool(os.environ.get("DEEPSEEK_API_KEY") or os.environ.get("OPENAI_API_KEY") or os.environ.get("LLM_API_KEY"))
            model_name = os.environ.get("LLM_MODEL") or "deepseek-chat"
            return self._send_json(200, {
                "ok": True,
                "version": "1.3",
                "port": ACTIVE_PORT,
                "tags": CACHED_TAG_COUNT,
                "model": model_name,
                "hasKey": has_key,
            })

        if pathname == "/api/offline/meta":
            meta = read_json_safe(os.path.join(TAGS_DIR, "_offline_db_", "offline-meta.json")) or {}
            return self._send_json(200, {"ok": True, "version": "1.3", "meta": meta, "recEngine": OFFLINE_REC_ENGINE.get_status()})

        if pathname == "/api/offline/status":
            st = OFFLINE_REC_ENGINE.get_status()
            return self._send_json(200, {"ok": True, **st})

        if pathname == "/api/offline/artist-profile":
            qs = urllib.parse.parse_qs(parsed.query)
            name = (qs.get("name") or [""])[0].strip()
            show_nsfw = (qs.get("showNsfw") or ["1"])[0].lower() not in ("0", "false")
            prof = OFFLINE_REC_ENGINE.get_artist_profile(name, show_nsfw=show_nsfw)
            return self._send_json(200, {"ok": bool(prof), "profile": prof})

        if pathname == "/api/tags/tree":
            cleaned = cleanup_redundant_tag_folders()
            majors = scan_tag_tree()
            sync_manifest(majors)
            return self._send_json(200, {"ok": True, "mode": "server-fs", "tagsDir": TAGS_DIR, "majors": majors, "cleaned": cleaned})

        if pathname == "/api/chars/tree":
            return self._send_json(200, {"ok": True, "majors": scan_char_tree()})

        if pathname == "/api/char-img/list":
            return self._send_json(200, {"ok": True, "map": scan_char_images()})

        if pathname == "/api/layout":
            layout = read_json_safe(LAYOUT_FILE)
            return self._send_json(200, {"ok": bool(layout), "layout": layout})

        if pathname in ("/api/userdata", "/api/user-data"):
            udata, created_fresh = ensure_user_data_on_disk()
            return self._send_json(200, {"ok": bool(udata), "createdFresh": created_fresh, "data": udata})

        if pathname == "/api/help":
            md = ""
            if os.path.exists(HELP_FILE):
                with open(HELP_FILE, "r", encoding="utf-8") as f:
                    md = f.read()
                if md:
                    try:
                        with WRITE_LOCK:
                            atomic_write_text(HELP_LOADER_FILE, "/* External Help Markdown Loader (synced with help.md) */\nwindow.__DEFAULT_HELP_MD__ = " + json.dumps(md, ensure_ascii=False) + ";\n")
                    except Exception:
                        pass
            return self._send_json(200, {"ok": True, "md": md})

        if pathname == "/api/changelog":
            md = ""
            if os.path.exists(CHANGELOG_FILE):
                with open(CHANGELOG_FILE, "r", encoding="utf-8") as f:
                    md = f.read()
                if md:
                    try:
                        with WRITE_LOCK:
                            atomic_write_text(CHANGELOG_LOADER_FILE, "/* External Changelog Markdown Loader (synced with update.md) */\nwindow.__DEFAULT_CHANGELOG_MD__ = " + json.dumps(md, ensure_ascii=False) + ";\n")
                    except Exception:
                        pass
            return self._send_json(200, {"ok": True, "md": md})

        if pathname.startswith("/api/"):
            return self._send_json(404, {"ok": False, "error": "Unknown API endpoint"})

        if pathname in ("/", "/index.html", "/danbooru_prompt.html"):
            ensure_user_data_on_disk()
            html_bytes = build_app_entry_html(ACTIVE_PORT).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self._send_cors_headers()
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(html_bytes)))
            self.end_headers()
            self.wfile.write(html_bytes)
            return

        if not is_allowed_static_path(pathname):
            return self._send_json(403, {"ok": False, "error": "Forbidden"})

        if pathname == "/js/user-data-loader.js":
            ensure_user_data_on_disk()

        # Serve static files from ROOT_DIR (also redirecting legacy /characters/ requests to /tags/_characters_/)
        rel = pathname.lstrip("/")
        if rel.startswith("characters/"):
            rel = "tags/_characters_/" + rel[len("characters/"):]
        file_path = os.path.normpath(os.path.join(ROOT_DIR, rel))
        if not is_inside_dir(ROOT_DIR, file_path):
            return self._send_json(403, {"ok": False, "error": "Forbidden"})
        if not os.path.isfile(file_path):
            return self._send_json(404, {"ok": False, "error": "Not found"})

        ext = os.path.splitext(file_path)[1].lower()
        mime = MIME_MAP.get(ext, "application/octet-stream")
        with open(file_path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self._send_cors_headers()
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if not self._is_allowed_host():
            return self._send_json(403, {"ok": False, "error": "Forbidden host"})
        if not self._is_allowed_origin():
            return self._send_json(403, {"ok": False, "error": "Forbidden origin"})
        try:
            parsed = urllib.parse.urlparse(self.path)
            pathname = urllib.parse.unquote(parsed.path)
        except Exception:
            return self._send_json(400, {"ok": False, "error": "Invalid URL"})
        if not pathname.startswith("/api/"):
            self.send_response(405)
            self.send_header("Allow", "GET, HEAD, OPTIONS")
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Method Not Allowed")
            return
        try:
            body = self._read_body_json()
        except Exception as e:
            return self._send_json(400, {"ok": False, "error": str(e)})

        if pathname == "/api/translate":
            q = str(body.get("q") or "").strip()
            sl = str(body.get("from") or "auto").strip() or "auto"
            tl = str(body.get("to") or "en").strip() or "en"
            if not q:
                return self._send_json(200, {"ok": True, "text": ""})
            eff_from = ("zh-CN" if re.search(r"[\u4e00-\u9fff]", q) else "en") if sl == "auto" else sl
            # 1. 优先使用国内直连免 VPN 的有道翻译接口 (fanyi.youdao.com / aidemo.youdao.com)
            try:
                yd_from = "zh-CHS" if eff_from == "zh-CN" else eff_from
                yd_to = "zh-CHS" if tl == "zh-CN" else tl
                ad_data = urllib.parse.urlencode({"q": q, "from": yd_from, "to": yd_to}).encode("utf-8")
                ad_req = urllib.request.Request(
                    "https://aidemo.youdao.com/trans",
                    data=ad_data,
                    headers={"User-Agent": "Mozilla/5.0", "Content-Type": "application/x-www-form-urlencoded"}
                )
                with urllib.request.urlopen(ad_req, timeout=6) as resp:
                    aj = json.loads(resp.read().decode("utf-8"))
                    if aj and str(aj.get("errorCode")) == "0" and isinstance(aj.get("translation"), list) and aj["translation"]:
                        txt = "\n".join(str(x) for x in aj["translation"]).strip()
                        if txt:
                            return self._send_json(200, {"ok": True, "text": txt, "engine": "有道翻译"})
            except Exception:
                pass
            try:
                type_map = {
                    ("zh-CN", "en"): "ZH_CN2EN",
                    ("en", "zh-CN"): "EN2ZH_CN",
                    ("zh-CN", "ja"): "ZH_CN2JA",
                    ("ja", "zh-CN"): "JA2ZH_CN",
                }
                yd_type = type_map.get((eff_from, tl), "AUTO")
                y_url = f"http://fanyi.youdao.com/translate?&doctype=json&type={yd_type}&i={urllib.parse.quote(q)}"
                req = urllib.request.Request(y_url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=6) as resp:
                    yj = json.loads(resp.read().decode("utf-8"))
                    if yj and yj.get("errorCode") == 0 and isinstance(yj.get("translateResult"), list):
                        lines_out = []
                        for para in yj["translateResult"]:
                            if isinstance(para, list):
                                lines_out.append("".join(str(seg.get("tgt") or "") for seg in para if isinstance(seg, dict)))
                        txt = "\n".join(lines_out).strip()
                        if txt:
                            return self._send_json(200, {"ok": True, "text": txt, "engine": "有道翻译"})
            except Exception:
                pass
            # 2. 备用免 VPN MyMemory 接口
            try:
                m_url = f"https://api.mymemory.translated.net/get?q={urllib.parse.quote(q)}&langpair={urllib.parse.quote(eff_from + '|' + tl)}"
                req = urllib.request.Request(m_url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=7) as resp:
                    mj = json.loads(resp.read().decode("utf-8"))
                    mt = (mj.get("responseData") or {}).get("translatedText")
                    if mt and not re.search(r"MYMEMORY WARNING|QUERY LENGTH LIMIT", str(mt), re.I):
                        return self._send_json(200, {"ok": True, "text": str(mt).strip(), "engine": "MyMemory"})
            except Exception:
                pass
            return self._send_json(502, {"ok": False, "error": "Translation failed"})

        if pathname == "/api/tags/cleanup":
            valid_ids = body.get("validMajorIds") if isinstance(body.get("validMajorIds"), list) else None
            cleaned = cleanup_redundant_tag_folders(valid_ids)
            majors = scan_tag_tree()
            sync_manifest(majors)
            return self._send_json(200, {"ok": True, "cleaned": cleaned, "majors": majors})

        if pathname == "/api/tags/op":
            action = body.get("action")
            try:
                with WRITE_LOCK:
                    if action == "sync_all":
                        if not isinstance(body.get("majors"), list):
                            return self._send_json(400, {"ok": False, "error": "majors 必须是数组"})
                        majors = reconcile_all_tag_files(body["majors"])
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "save_sub":
                        major_id = safe_id(body.get("majorId"))
                        sub = body.get("sub")
                        major = body.get("major")
                        if is_reserved_tag_dir(major_id) or not isinstance(sub, dict) or not safe_id(sub.get("id")):
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid majorId or sub.id"})
                        write_sub_file(major_id, sub)
                        if isinstance(major, dict) and not is_reserved_tag_dir(major.get("id")):
                            write_major_file(major, False)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "save_major":
                        major = body.get("major")
                        if not isinstance(major, dict) or is_reserved_tag_dir(major.get("id")):
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid major.id"})
                        write_major_file(major, bool(body.get("includeChildren")))
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "rename_major":
                        o_id = safe_id(body.get("oldId"))
                        n_id = safe_id(body.get("newId") or body.get("oldId"))
                        major = body.get("major")
                        if is_reserved_tag_dir(o_id) or is_reserved_tag_dir(n_id) or not isinstance(major, dict):
                            return self._send_json(400, {"ok": False, "error": "Invalid oldId, newId, or major"})
                        old_dir = os.path.join(TAGS_DIR, o_id)
                        temp_backup = None
                        if o_id != n_id and os.path.exists(old_dir):
                            temp_backup = f"{old_dir}__backup_{int(time.time() * 1000)}"
                            os.rename(old_dir, temp_backup)
                        try:
                            m_copy = dict(major)
                            m_copy["id"] = n_id
                            m_copy["name"] = body.get("name") or major.get("name") or n_id
                            m_copy["icon"] = body.get("icon") or major.get("icon") or "📁"
                            write_major_file(m_copy, True)
                            if temp_backup and os.path.exists(temp_backup):
                                shutil.rmtree(temp_backup, ignore_errors=True)
                        except Exception as write_err:
                            if temp_backup and os.path.exists(temp_backup):
                                try:
                                    os.rename(temp_backup, old_dir)
                                except Exception:
                                    pass
                            return self._send_json(500, {"ok": False, "error": str(write_err)})
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "rename_sub":
                        mid = safe_id(body.get("majorId"))
                        o_sid = safe_id(body.get("oldSubId"))
                        sub = body.get("sub")
                        major = body.get("major")
                        if is_reserved_tag_dir(mid) or not isinstance(sub, dict) or not safe_id(sub.get("id")):
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid majorId or sub.id"})
                        n_sid = safe_id(sub.get("id"))
                        write_sub_file(mid, sub)
                        if o_sid and o_sid != n_sid:
                            old_path = os.path.join(TAGS_DIR, mid, get_sub_file_name(mid, o_sid))
                            new_path = os.path.join(TAGS_DIR, mid, get_sub_file_name(mid, n_sid))
                            if old_path != new_path and os.path.exists(old_path):
                                os.remove(old_path)
                        if isinstance(major, dict) and not is_reserved_tag_dir(major.get("id")):
                            write_major_file(major, False)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "delete_sub":
                        mid = safe_id(body.get("majorId"))
                        sid = safe_id(body.get("subId"))
                        if is_reserved_tag_dir(mid) or not sid:
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid majorId or subId"})
                        s_path = os.path.join(TAGS_DIR, mid, get_sub_file_name(mid, sid))
                        if os.path.exists(s_path):
                            os.remove(s_path)
                        if isinstance(body.get("major"), dict) and not is_reserved_tag_dir(body["major"].get("id")):
                            write_major_file(body["major"], False)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "move_sub":
                        from_mid = safe_id(body.get("fromMajorId"))
                        to_mid = safe_id(body.get("toMajorId"))
                        sid = safe_id(body.get("subId"))
                        sub_obj = body.get("sub")
                        if is_reserved_tag_dir(from_mid) or is_reserved_tag_dir(to_mid) or not sid:
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid move_sub parameters"})
                        if not isinstance(sub_obj, dict) or not safe_id(sub_obj.get("id")):
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid target sub payload"})
                        old_sub_path = os.path.join(TAGS_DIR, from_mid, get_sub_file_name(from_mid, sid))
                        new_sub_path = os.path.join(TAGS_DIR, to_mid, get_sub_file_name(to_mid, sub_obj.get("id")))
                        write_sub_file(to_mid, sub_obj)
                        if isinstance(body.get("toMajor"), dict) and not is_reserved_tag_dir(body["toMajor"].get("id")):
                            write_major_file(body["toMajor"], False)
                        if old_sub_path != new_sub_path and os.path.exists(old_sub_path):
                            os.remove(old_sub_path)
                        if isinstance(body.get("fromMajor"), dict) and not is_reserved_tag_dir(body["fromMajor"].get("id")):
                            write_major_file(body["fromMajor"], False)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "promote_sub_to_major":
                        old_mid = safe_id(body.get("oldMajorId"))
                        sid = safe_id(body.get("subId"))
                        new_major = body.get("newMajor")
                        if not isinstance(new_major, dict) or is_reserved_tag_dir(new_major.get("id")):
                            return self._send_json(400, {"ok": False, "error": "Invalid newMajor.id"})
                        write_major_file(new_major, True)
                        if old_mid and sid and not is_reserved_tag_dir(old_mid):
                            old_sub_path = os.path.join(TAGS_DIR, old_mid, get_sub_file_name(old_mid, sid))
                            if os.path.exists(old_sub_path):
                                os.remove(old_sub_path)
                        if isinstance(body.get("updatedOldMajor"), dict) and not is_reserved_tag_dir(body["updatedOldMajor"].get("id")):
                            write_major_file(body["updatedOldMajor"], False)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "demote_major_to_sub":
                        o_mid = safe_id(body.get("oldMajorId"))
                        target_major = body.get("targetMajor")
                        if is_reserved_tag_dir(o_mid):
                            return self._send_json(400, {"ok": False, "error": "Invalid or reserved oldMajorId"})
                        if not isinstance(target_major, dict) or is_reserved_tag_dir(target_major.get("id")) or safe_id(target_major.get("id")) == o_mid:
                            return self._send_json(400, {"ok": False, "error": "Missing or invalid targetMajor"})
                        write_major_file(target_major, True)
                        old_legacy = os.path.join(TAGS_DIR, f"{o_mid}.json")
                        if os.path.exists(old_legacy):
                            os.remove(old_legacy)
                        shutil.rmtree(os.path.join(TAGS_DIR, o_mid), ignore_errors=True)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "move_tag":
                        f_mid = safe_id(body.get("fromMajorId"))
                        t_mid = safe_id(body.get("toMajorId"))
                        if t_mid and not is_reserved_tag_dir(t_mid) and isinstance(body.get("toSub"), dict):
                            write_sub_file(t_mid, body["toSub"])
                        if f_mid and not is_reserved_tag_dir(f_mid) and isinstance(body.get("fromSub"), dict):
                            write_sub_file(f_mid, body["fromSub"])
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    if action == "delete_major":
                        mid = safe_id(body.get("majorId"))
                        if is_reserved_tag_dir(mid):
                            return self._send_json(400, {"ok": False, "error": "Invalid or reserved majorId"})
                        legacy_file = os.path.join(TAGS_DIR, f"{mid}.json")
                        if os.path.exists(legacy_file):
                            os.remove(legacy_file)
                        shutil.rmtree(os.path.join(TAGS_DIR, mid), ignore_errors=True)
                        majors = scan_tag_tree()
                        sync_manifest(majors)
                        return self._send_json(200, {"ok": True, "majors": majors})
                    return self._send_json(400, {"ok": False, "error": f"未知操作: {action}"})
            except ValueError as ve:
                return self._send_json(400, {"ok": False, "error": str(ve)})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        if pathname == "/api/chars/op":
            if not isinstance(body.get("majors"), list) or not body["majors"]:
                return self._send_json(400, {"ok": False, "error": "majors 必须是非空数组"})
            try:
                write_char_tree_all(body["majors"])
            except ValueError as ve:
                return self._send_json(400, {"ok": False, "error": str(ve)})
            return self._send_json(200, {"ok": True, "majors": scan_char_tree()})

        if pathname == "/api/layout":
            layout_obj = {
                "app": "Danbooru Prompt",
                "version": "1.3",
                "type": "layout_order",
                "note": "仅影响页面大分类与小分类展示排序，不修改标签库数据文件",
                "updatedAt": datetime.now(timezone.utc).isoformat(),
                "majorOrder": body.get("majorOrder") if isinstance(body.get("majorOrder"), list) else [],
                "subOrderByMajor": body.get("subOrderByMajor") if isinstance(body.get("subOrderByMajor"), dict) else {},
                "allSubOrder": body.get("allSubOrder") if isinstance(body.get("allSubOrder"), list) else [],
                "charSubOrderByMode": body.get("charSubOrderByMode") if isinstance(body.get("charSubOrderByMode"), dict) else {},
            }
            write_json_pretty(LAYOUT_FILE, layout_obj)
            return self._send_json(200, {"ok": True, "layout": layout_obj})

        if pathname in ("/api/userdata", "/api/user-data"):
            with WRITE_LOCK:
                existing = read_json_safe(USER_DATA_FILE)
                incoming_pid = ""
                if isinstance(body, dict) and isinstance(body.get("profileId"), str):
                    incoming_pid = body.get("profileId").strip()
                if not isinstance(existing, dict):
                    fresh = build_default_user_data()
                    write_json_pretty(USER_DATA_FILE, fresh)
                    write_user_data_loader_file(fresh)
                    return self._send_json(200, {"ok": False, "resetDetected": True, "data": fresh})
                existing_pid = existing.get("profileId").strip() if isinstance(existing.get("profileId"), str) else ""
                if existing_pid and incoming_pid and incoming_pid != existing_pid:
                    write_user_data_loader_file(existing)
                    return self._send_json(200, {"ok": False, "resetDetected": True, "data": existing})
                u_obj = {
                    "app": "Danbooru Prompt",
                    "version": "1.3",
                    "type": "user_operation_data",
                    "note": "保存用户的收藏、最近使用、提示词历史、存档、自定义词条、NSFW红底标记、随机组合规则与排序布局",
                }
                if isinstance(body, dict):
                    u_obj.update(body)
                u_obj["profileId"] = existing_pid or incoming_pid or generate_user_data_profile_id()
                u_obj["freshReset"] = False
                u_obj["updatedAt"] = datetime.now(timezone.utc).isoformat()
                for k in ("undoStack", "redoStack", "tagTreeBackup"):
                    u_obj.pop(k, None)
                write_json_pretty(USER_DATA_FILE, u_obj)
                write_user_data_loader_file(u_obj)
            return self._send_json(200, {"ok": True, "data": u_obj})

        if pathname == "/api/char-img":
            act = str(body.get("action") or "upload").lower()
            valid_img_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
            if act == "rename":
                old_base = safe_img_base_name(body.get("oldBaseName"))
                new_base = safe_img_base_name(body.get("newBaseName"))
                if not old_base or not new_base:
                    return self._send_json(400, {"ok": False, "error": "Missing oldBaseName or newBaseName"})
                if old_base.lower() == new_base.lower():
                    return self._send_json(200, {"ok": True, "renamed": False, "map": scan_char_images()})
                with WRITE_LOCK:
                    src_path = ""
                    src_ext = ".png"
                    for rdir, _, files in os.walk(IMG_DIR):
                        for fn in sorted(files):
                            b, ext = os.path.splitext(fn)
                            if ext.lower() in valid_img_exts and b.lower() == old_base.lower():
                                src_path = os.path.join(rdir, fn)
                                src_ext = ext.lower()
                                break
                        if src_path:
                            break
                    if not src_path or not is_inside_dir(IMG_DIR, src_path):
                        return self._send_json(200, {"ok": True, "renamed": False, "map": scan_char_images()})
                    sub_rel = get_img_subdir_rel(new_base)
                    tdir = os.path.join(IMG_DIR, sub_rel)
                    dst_path = os.path.join(tdir, f"{new_base}{src_ext}")
                    if not is_inside_dir(IMG_DIR, dst_path):
                        return self._send_json(400, {"ok": False, "error": "Invalid target path"})
                    os.makedirs(tdir, exist_ok=True)
                    for rdir, _, files in os.walk(IMG_DIR):
                        for fn in list(files):
                            b, ext = os.path.splitext(fn)
                            full = os.path.join(rdir, fn)
                            if ext.lower() in valid_img_exts and b.lower() == new_base.lower() and os.path.realpath(full) != os.path.realpath(src_path):
                                try:
                                    os.remove(full)
                                except Exception:
                                    pass
                    shutil.move(src_path, dst_path)
                    rel_posix = sub_rel.replace(os.sep, "/") + f"/{new_base}{src_ext}"
                    return self._send_json(200, {"ok": True, "renamed": True, "path": f"img/{rel_posix}", "baseName": new_base, "map": scan_char_images()})

            base_name = safe_img_base_name(body.get("baseName"))
            if not base_name:
                return self._send_json(400, {"ok": False, "error": "Missing baseName"})
            if act == "delete":
                with WRITE_LOCK:
                    for rdir, _, files in os.walk(IMG_DIR):
                        for fn in list(files):
                            b, ext = os.path.splitext(fn)
                            if ext.lower() in valid_img_exts and b.lower() == base_name.lower():
                                try:
                                    os.remove(os.path.join(rdir, fn))
                                except Exception:
                                    pass
                    return self._send_json(200, {"ok": True, "deleted": True, "map": scan_char_images()})
            data_url = str(body.get("dataUrl") or "")
            m = re.match(r"^data:image/([a-zA-Z0-9+.-]+);base64,(.+)$", data_url, re.S)
            if not m:
                return self._send_json(400, {"ok": False, "error": "Invalid dataUrl"})
            subtype = m.group(1).lower()
            if subtype not in ("png", "jpeg", "jpg", "webp", "gif"):
                return self._send_json(400, {"ok": False, "error": "Only PNG/JPG/WebP/GIF raster images are allowed"})
            try:
                raw_bytes = base64.b64decode(m.group(2), validate=True)
            except Exception:
                return self._send_json(400, {"ok": False, "error": "Invalid base64 image payload"})
            detected_ext = detect_raster_image_ext(raw_bytes)
            if not detected_ext:
                return self._send_json(400, {"ok": False, "error": "Invalid raster image content"})
            ext = ".png" if (body.get("preferPng") and detected_ext == ".png") else detected_ext
            sub_rel = get_img_subdir_rel(base_name)
            tdir = os.path.join(IMG_DIR, sub_rel)
            out_path = os.path.join(tdir, f"{base_name}{ext}")
            if not is_inside_dir(IMG_DIR, out_path):
                return self._send_json(400, {"ok": False, "error": "Invalid target path"})
            with WRITE_LOCK:
                os.makedirs(tdir, exist_ok=True)
                atomic_write_bytes(out_path, raw_bytes)
                real_out = os.path.realpath(out_path)
                for rdir, _, files in os.walk(IMG_DIR):
                    for fn in list(files):
                        b, oext = os.path.splitext(fn)
                        full = os.path.join(rdir, fn)
                        if oext.lower() in valid_img_exts and b.lower() == base_name.lower() and os.path.realpath(full) != real_out:
                            try:
                                os.remove(full)
                            except Exception:
                                pass
                rel_posix = sub_rel.replace(os.sep, "/") + f"/{base_name}{ext}"
                return self._send_json(200, {"ok": True, "path": f"img/{rel_posix}", "baseName": base_name, "map": scan_char_images()})
        if pathname == "/api/char-img/upload":
            base_name = safe_img_base_name(body.get("baseName"))
            data_url = str(body.get("dataUrl") or "")
            m = re.match(r"^data:image/(png|jpeg|jpg|webp|gif);base64,(.+)$", data_url, re.I | re.S)
            if not base_name or not m:
                return self._send_json(400, {"ok": False, "error": "Invalid image payload"})
            try:
                raw_bytes = base64.b64decode(m.group(2), validate=True)
            except Exception:
                return self._send_json(400, {"ok": False, "error": "Invalid base64 image payload"})
            detected_ext = detect_raster_image_ext(raw_bytes)
            if not detected_ext:
                return self._send_json(400, {"ok": False, "error": "Invalid raster image content"})
            ext = ".png" if (body.get("preferPng") and detected_ext == ".png") else detected_ext
            sub_rel = get_img_subdir_rel(base_name)
            tdir = os.path.join(IMG_DIR, sub_rel)
            out_file = os.path.join(tdir, base_name + ext)
            if not is_inside_dir(IMG_DIR, out_file):
                return self._send_json(400, {"ok": False, "error": "Invalid target path"})
            valid_img_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
            with WRITE_LOCK:
                os.makedirs(tdir, exist_ok=True)
                atomic_write_bytes(out_file, raw_bytes)
                real_out = os.path.realpath(out_file)
                for rdir, _, files in os.walk(IMG_DIR):
                    for fn in list(files):
                        b, oext = os.path.splitext(fn)
                        full = os.path.join(rdir, fn)
                        if oext.lower() in valid_img_exts and b.lower() == base_name.lower() and os.path.realpath(full) != real_out:
                            try:
                                os.remove(full)
                            except Exception:
                                pass
                img_map = scan_char_images()
                rel_posix = sub_rel.replace(os.sep, "/") + f"/{base_name}{ext}"
                return self._send_json(200, {"ok": True, "path": f"img/{rel_posix}", "baseName": base_name, "map": img_map})

        if pathname == "/api/char-img/delete":
            base_name = safe_img_base_name(body.get("baseName")).lower()
            if not base_name:
                return self._send_json(400, {"ok": False, "error": "Missing baseName"})
            valid_img_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
            with WRITE_LOCK:
                for rdir, _, files in os.walk(IMG_DIR):
                    for fn in list(files):
                        b, ext = os.path.splitext(fn)
                        if ext.lower() in valid_img_exts and b.lower() == base_name:
                            try:
                                os.remove(os.path.join(rdir, fn))
                            except Exception:
                                pass
                return self._send_json(200, {"ok": True, "deleted": True, "map": scan_char_images()})

        if pathname == "/api/offline/resolve-alias":
            amap = get_offline_alias_map()
            raw_list = body.get("tags") if isinstance(body.get("tags"), list) else ([body.get("tag")] if body.get("tag") else [])
            results = []
            for raw in raw_list:
                k_sp = re.sub(r"\s+", " ", str(raw or "").strip().lower().replace("_", " ")).strip()
                k_us = k_sp.replace(" ", "_")
                target = amap.get(k_sp) or amap.get(k_us) or k_sp
                canon = str(target).replace("_", " ")
                results.append({"input": raw, "canonical": canon, "aliased": canon != k_sp})
            return self._send_json(200, {"ok": True, "results": results})

        if pathname == "/api/offline/recommend":
            seeds = body.get("tags") if isinstance(body.get("tags"), list) else []
            top_k = min(120, max(1, _safe_int(body.get("topK"), 50)))
            show_nsfw = body.get("showNsfw") is not False
            categories = body.get("categories") if isinstance(body.get("categories"), list) else None
            include_groups = body.get("includeGroups") is not False

            sqlite_res = OFFLINE_REC_ENGINE.recommend_related(
                tags=seeds,
                top_k=top_k,
                show_nsfw=show_nsfw,
                categories=categories,
                include_groups=include_groups,
            )
            if sqlite_res is not None:
                return self._send_json(200, sqlite_res)

            cooc = get_offline_cooc_map()
            cat_set = {str(c).strip() for c in categories if str(c).strip()} if isinstance(categories, list) and categories else None
            meta_map = get_fallback_tag_meta_map()
            seed_space_set = set()
            for s in seeds:
                raw = s.get("tag") if isinstance(s, dict) else s
                sp = re.sub(r"\s+", " ", str(raw or "").strip().lower().lstrip("@").replace("_", " ")).strip()
                if sp:
                    seed_space_set.add(sp)
            scores = {}
            for s_sp in seed_space_set:
                s_us = s_sp.replace(" ", "_")
                nbs = cooc.get(s_sp) or cooc.get(s_us) or []
                for pair in nbs:
                    if not isinstance(pair, list) or len(pair) < 2:
                        continue
                    nb_raw, npmi = pair[0], float(pair[1] or 0)
                    cnt_raw = int(pair[2]) if len(pair) >= 3 and pair[2] else 0
                    nb_sp = re.sub(r"\s+", " ", str(nb_raw).strip().lower().replace("_", " ")).strip()
                    if not nb_sp or nb_sp in seed_space_set:
                        continue
                    rec = scores.get(nb_sp)
                    if rec is None:
                        rec = {"tag": nb_sp, "raw": 0.0, "coocCount": 0, "hits": 0, "sources": []}
                        scores[nb_sp] = rec
                    rec["raw"] += npmi
                    rec["coocCount"] += cnt_raw
                    rec["hits"] += 1
                    if len(rec["sources"]) < 4 and s_sp not in rec["sources"]:
                        rec["sources"].append(s_sp)
            ranked = [
                (x["raw"] * (1 + 0.25 * (x["hits"] - 1)), x)
                for x in scores.values()
            ]
            ranked.sort(key=lambda pair: pair[0], reverse=True)
            category_counts = {"General": 0, "Character": 0, "Copyright": 0}
            scan_cap = min(len(ranked), 400)
            recs = []
            max_sc = 0.0
            for i, (sc, x) in enumerate(ranked):
                need_more = len(recs) < top_k
                if not need_more and i >= scan_cap:
                    break
                meta = meta_map.get(x["tag"]) or {"cn": "", "category": "General", "nsfw": False}
                if not show_nsfw and meta["nsfw"]:
                    continue
                if i < scan_cap and meta["category"] in category_counts:
                    category_counts[meta["category"]] += 1
                if not need_more:
                    continue
                if cat_set is not None and meta["category"] not in cat_set:
                    continue
                if max_sc <= 0.0:
                    max_sc = sc or 0.45
                denom = max(max_sc, 0.45)
                recs.append({
                    "tag": x["tag"],
                    "cn": meta["cn"],
                    "category": meta["category"],
                    "nsfw": meta["nsfw"],
                    "score": round(sc, 4),
                    "normScore": round(min(1.0, sc / denom), 4),
                    "coocCount": x["coocCount"],
                    "postCount": 0,
                    "hits": x["hits"],
                    "sources": x["sources"],
                    "wiki": "",
                })
            return self._send_json(200, {"ok": True, "engine": "js-fallback", "totalCandidates": len(ranked), "categoryCounts": category_counts, "recommendations": recs, "groups": []})

        if pathname == "/api/offline/recommend-artists":
            seeds = body.get("tags") if isinstance(body.get("tags"), list) else []
            top_k = min(100, max(1, _safe_int(body.get("topK"), 60)))
            min_cooc = min(100, max(1, _safe_int(body.get("minCooc"), 3)))
            show_nsfw = body.get("showNsfw") is not False

            sqlite_res = OFFLINE_REC_ENGINE.recommend_artists(
                tags=seeds,
                top_k=top_k,
                min_cooc=min_cooc,
                show_nsfw=show_nsfw,
            )
            if sqlite_res is not None:
                return self._send_json(200, sqlite_res)

            adb = get_offline_artist_db()
            t2a = adb.get("tagToArtists") or {}
            profiles = adb.get("profiles") or adb.get("artists") or {}
            am = {}
            seen_seed = set()
            for item in seeds:
                raw = item.get("tag") if isinstance(item, dict) else item
                try:
                    w = float(item.get("weight") or 1.0) if isinstance(item, dict) else 1.0
                except Exception:
                    w = 1.0
                if not raw or str(raw).strip().startswith("@"):
                    continue
                tk_sp = re.sub(r"\s+", " ", str(raw or "").strip().lower().replace("_", " ")).strip()
                if not tk_sp or tk_sp in seen_seed:
                    continue
                seen_seed.add(tk_sp)
                tk_us = tk_sp.replace(" ", "_")
                cands = t2a.get(tk_sp) or t2a.get(tk_us) or []
                for pair in cands:
                    if not isinstance(pair, list) or len(pair) < 2:
                        continue
                    aname, sc = str(pair[0]), float(pair[1] or 0)
                    cooc_cnt = int(pair[2]) if len(pair) >= 3 and pair[2] else 0
                    if cooc_cnt > 0 and cooc_cnt < min_cooc:
                        continue
                    aname_sp = aname.replace("_", " ").strip()
                    prev = am.get(aname_sp)
                    if prev is None:
                        prev = {"rawKey": aname, "artist": "@" + aname_sp, "raw": 0.0, "coocCount": 0, "hits": 0, "matchedTags": []}
                        am[aname_sp] = prev
                    prev["raw"] += sc * w
                    prev["coocCount"] += cooc_cnt
                    if tk_sp not in prev["matchedTags"]:
                        prev["hits"] += 1
                        prev["matchedTags"].append(tk_sp)
            ranked = [
                (r["raw"] * (1 + 0.3 * max(0, r["hits"] - 1)), aname_sp, r)
                for aname_sp, r in am.items()
            ]
            ranked.sort(key=lambda x: x[0], reverse=True)
            out = []
            max_art_sc = max(ranked[0][0], 0.45) if ranked else 0.45
            for final_sc, aname_sp, r in ranked[:top_k]:
                key_us = aname_sp.replace(" ", "_")
                prof = profiles.get(r["rawKey"]) or profiles.get(aname_sp) or profiles.get(key_us) or {}
                raw_top = prof.get("topTags") if isinstance(prof.get("topTags"), list) else (prof.get("top") if isinstance(prof.get("top"), list) else [])
                top_tags = []
                for x in raw_top:
                    if isinstance(x, list) and len(x) >= 1:
                        if not show_nsfw and len(x) >= 3 and int(x[2] or 0) == 1:
                            continue
                        top_tags.append({"en": str(x[0] or ""), "zh": str(x[1] or "") if len(x) >= 2 else ""})
                    elif isinstance(x, dict):
                        if not show_nsfw and x.get("nsfw"):
                            continue
                        top_tags.append({"en": str(x.get("en") or ""), "zh": str(x.get("zh") or "")})
                    elif x:
                        top_tags.append({"en": str(x), "zh": ""})
                out.append({
                    "artist": r["artist"],
                    "zh": prof.get("zh", ""),
                    "posts": prof.get("count", prof.get("posts", 0)),
                    "coocCount": r["coocCount"],
                    "topTags": top_tags,
                    "score": round(final_sc, 4),
                    "pct": round(min(1.0, final_sc / max_art_sc), 4),
                    "hits": r["hits"],
                    "matchedTags": r["matchedTags"],
                })
            return self._send_json(200, {"ok": True, "engine": "js-fallback", "totalArtists": len(ranked), "artists": out})

        if pathname == "/api/libraries/save":
            try:
                res_all = save_library_item(body.get("kind"), body.get("item"))
                return self._send_json(200, {"ok": True, "count": len(res_all.get(body.get("kind"), []))})
            except Exception as e:
                return self._send_json(400, {"ok": False, "error": str(e)})
        if pathname == "/api/libraries/delete":
            try:
                res_all = delete_library_item(body.get("kind"), body.get("id"))
                return self._send_json(200, {"ok": True, "count": len(res_all.get(body.get("kind"), []))})
            except Exception as e:
                return self._send_json(400, {"ok": False, "error": str(e)})
        if pathname == "/api/random-schemes/save":
            try:
                res_all = save_library_item("random_schemes", body.get("scheme") or body.get("item"))
                return self._send_json(200, {"ok": True, "count": len(res_all.get("random_schemes", []))})
            except Exception as e:
                return self._send_json(400, {"ok": False, "error": str(e)})
        if pathname == "/api/random-schemes/delete":
            try:
                res_all = delete_library_item("random_schemes", body.get("id"))
                return self._send_json(200, {"ok": True, "count": len(res_all.get("random_schemes", []))})
            except Exception as e:
                return self._send_json(400, {"ok": False, "error": str(e)})
        return self._send_json(404, {"ok": False, "error": "Unknown endpoint"})

def find_available_port(p_min, p_max, preferred):
    tried = set()
    candidates = [preferred] + [random.randint(p_min, p_max) for _ in range(40)]
    for p in candidates:
        if p in tried:
            continue
        tried.add(p)
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    return preferred

def main():
    global ACTIVE_PORT
    scan_char_images()
    cleanup_redundant_tag_folders()
    sync_manifest(scan_tag_tree())
    sync_user_data_loader_from_disk()

    p_min = int(os.environ.get("PORT_MIN") or 18100)
    p_max = int(os.environ.get("PORT_MAX") or 18999)
    pref = int(os.environ.get("PORT") or 18177)
    ACTIVE_PORT = find_available_port(p_min, p_max, pref)

    try:
        atomic_write_text(
            os.path.join(ROOT_DIR, "js", "server-port.js"),
            f'window.__ACTIVE_SERVER_BASE__ = "http://127.0.0.1:{ACTIVE_PORT}";\n'
        )
    except Exception:
        pass

    server = ThreadingHTTPServer(("127.0.0.1", ACTIVE_PORT), TagServerHandler)
    url = f"http://127.0.0.1:{ACTIVE_PORT}/"
    print(f"[Danbooru Prompt V1.3 Python 本地模块化服务] 已启动: {url}")
    rec_st = OFFLINE_REC_ENGINE.get_status()
    if rec_st.get("sqliteAvailable"):
        sts = rec_st.get("stats") or {}
        print(f"[离线推荐引擎]: SQLite 全量库 ({sts.get('tag_count', 0)} 标签 / {sts.get('artist_count', 0)} 画师 / {sts.get('group_count', 0)} 分组)")
    else:
        print("[离线推荐引擎]: JS 轻量兜底库")
    if os.environ.get("AUTO_OPEN_BROWSER") == "1":
        try:
            webbrowser.open(url)
        except Exception:
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass

if __name__ == "__main__":
    main()
