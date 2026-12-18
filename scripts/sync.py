#!/usr/bin/env python3
"""
Two-way sync between Google Sheets ('規格總表') and the local Tent Comparison Web App.

Usage:
  python3 scripts/sync.py pull   # Pull latest rows from Google Sheet '規格總表' -> update web app & download new images
  python3 scripts/sync.py push   # Push local site/data/tents.json -> Google Sheet '規格總表' (with formatting & =IMAGE())
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request
from datetime import datetime, timezone, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_JSON = os.path.join(ROOT, "site", "data", "tents.json")
DATA_JS = os.path.join(ROOT, "site", "data", "tents.js")
IMG_DIR = os.path.join(ROOT, "site", "images")

DEFAULT_WORKER_URL = "https://tent-compare-api.stewen65.workers.dev"
CONFIG_PATH = os.path.join(ROOT, ".sheet-config.json")
WORKER_CONFIG_PATH = os.path.join(ROOT, ".worker-config.json")


def load_sheet_config():
    sid = os.environ.get("TENT_SPREADSHEET_ID", "").strip()
    tab = os.environ.get("TENT_SHEET_TAB", "規格總表").strip() or "規格總表"
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            cfg = json.load(f)
            sid = sid or cfg.get("spreadsheet_id", "")
            tab = cfg.get("sheet_tab", tab)
    if not sid:
        raise RuntimeError("Missing TENT_SPREADSHEET_ID env var (or local .sheet-config.json)")
    return sid, tab


def load_worker_config():
    url = os.environ.get("TENT_WORKER_URL", "").strip().rstrip("/")
    token = os.environ.get("TENT_WORKER_ADMIN_TOKEN", "").strip()
    if os.path.exists(WORKER_CONFIG_PATH):
        with open(WORKER_CONFIG_PATH, "r", encoding="utf-8") as f:
            cfg = json.load(f)
            url = url or cfg.get("worker_url", "").rstrip("/")
            token = token or cfg.get("admin_token", "")
    url = url or DEFAULT_WORKER_URL
    return url, token


def worker_api(method, path, body=None, admin=False):
    base, token = load_worker_config()
    headers = {"User-Agent": "tent-compare-sync/1.0"}
    # Note: In Antigravity Cloud, X-Admin-Token may be injected automatically by a Network Secret proxy
    # even when TENT_WORKER_ADMIN_TOKEN is not exposed as a shell env var.
    if admin and token:
        headers["X-Admin-Token"] = token
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}

HEADERS = [
    "id",                    # A (0)
    "品牌",                  # B (1)
    "型號名稱",              # C (2)
    "型號代碼",              # D (3)
    "販售狀態",              # E (4)
    "帳篷形式",              # F (5)
    "建議人數",              # G (6)
    "推薦人",                # H (7)
    "外觀圖預覽",            # I (8)  -> =IF(AL2<>"",IMAGE(AL2),"")
    "原廠尺寸圖預覽",        # J (9)  -> =IF(AM2<>"",IMAGE(AM2),"")
    "額外尺寸圖預覽",        # K (10) -> =IF(AN2<>"",IMAGE(AN2),"")
    "原廠定價",              # K (10)
    "台灣參考售價",          # L (11)
    "展開尺寸 (cm)",         # M (12)
    "展開長度 (cm)",         # N (13)
    "展開寬度 (cm)",         # O (14)
    "最高高度 (cm)",         # P (15)
    "開口/前門高度",         # Q (16)
    "內帳配置",              # R (17)
    "內帳尺寸",              # S (18)
    "收納尺寸 (cm)",         # T (19)
    "總重量 (kg)",           # U (20)
    "重量明細",              # V (21)
    "TC棉外帳",              # W (22)
    "布料類型",              # X (23)
    "外帳材質與加工",        # Y (24)
    "內帳與底布材質",        # Z (25)
    "耐水壓",                # AA (26)
    "營柱材質與規格",        # AB (27)
    "營釘數量",              # AC (28)
    "配件內容",              # AD (29)
    "柴爐煙囪孔",            # AE (30)
    "我的優點筆記",          # AF (31)
    "我的缺點筆記",          # AG (32)
    "原廠查證與原表修正",    # AH (33)
    "原廠官網連結",          # AI (34)
    "台灣/參考連結",         # AJ (35)
    "外觀圖網址",            # AL (37)
    "尺寸圖網址",            # AM (38)
    "尺寸圖2網址",           # AN (39)
]


def run_gsheets(args):
    cmd = ["gsheets"] + args
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(f"gsheets failed ({res.returncode}): {' '.join(cmd)}\n")
        sys.stderr.write(res.stdout + "\n" + res.stderr + "\n")
        sys.exit(res.returncode)
    return res.stdout


def get_sheets_map(spreadsheet_id):
    out = run_gsheets(["readonly", "list-sheets", spreadsheet_id, "--json"])
    data = json.loads(out)
    # Handle either list of dicts or dict with sheets key
    sheets = data if isinstance(data, list) else data.get("sheets", [])
    result = {}
    for s in sheets:
        title = s.get("title") or s.get("properties", {}).get("title")
        sid = s.get("id") if "id" in s else (s.get("sheetId") if "sheetId" in s else s.get("sheet_id", s.get("properties", {}).get("sheetId")))
        if title is not None:
            result[title] = sid
    return result


def tent_to_row(t, row_num):
    imgs = t.get("images", {})
    disc = "\n".join(f"• {d}" for d in (t.get("discrepancies") or []))
    return [
        t.get("id", ""),
        t.get("brand", ""),
        t.get("display_name", ""),
        t.get("model_code", ""),
        t.get("status", ""),
        t.get("category", ""),
        t.get("capacity", ""),
        t.get("recommended_by", "Stewen"),
        f'=IF(AL{row_num}<>"",IMAGE(AL{row_num}),"")',
        f'=IF(AM{row_num}<>"",IMAGE(AM{row_num}),"")',
        f'=IF(AN{row_num}<>"",IMAGE(AN{row_num}),"")',
        t.get("price_official", ""),
        t.get("price_tw", ""),
        t.get("size_setup", ""),
        "" if t.get("length_cm") is None else t.get("length_cm"),
        "" if t.get("width_cm") is None else t.get("width_cm"),
        "" if t.get("height_cm") is None else t.get("height_cm"),
        t.get("door_height", ""),
        t.get("inner_tent", ""),
        t.get("size_inner", ""),
        t.get("size_packed", ""),
        "" if t.get("weight_kg") is None else t.get("weight_kg"),
        t.get("weight_total", ""),
        "是" if t.get("is_tc") else "否",
        t.get("tc_label", ""),
        t.get("material_fly", ""),
        t.get("material_inner_floor", ""),
        t.get("waterproof", ""),
        t.get("material_pole", ""),
        t.get("pegs", ""),
        t.get("accessories", ""),
        t.get("stove_hole", ""),
        t.get("user_pros", ""),
        t.get("user_cons", ""),
        disc,
        t.get("official_url", ""),
        t.get("ref_url", ""),
        imgs.get("official_photo_url", ""),
        imgs.get("official_dim_url", ""),
        imgs.get("official_dim2_url", ""),
    ]


def push_to_sheet():
    spreadsheet_id, sheet_tab = load_sheet_config()
    with open(DATA_JSON, "r", encoding="utf-8") as f:
        payload = json.load(f)
    tents = payload["tents"]

    sheets = get_sheets_map(spreadsheet_id)
    if sheet_tab not in sheets:
        print(f"Creating sheet tab '{sheet_tab}'...")
        run_gsheets(["mutate", "add-sheet", spreadsheet_id, "--title", sheet_tab])
        sheets = get_sheets_map(spreadsheet_id)
    sheet_id = sheets[sheet_tab]
    print(f"Target sheet '{sheet_tab}' (sheetId={sheet_id}), writing {len(tents)} tents...")

    rows = [HEADERS]
    for i, t in enumerate(tents, start=2):
        rows.append(tent_to_row(t, i))

    # Ensure grid has enough columns (>= 42) and rows (>= len(rows) + 30)
    resize_req = [
        {
            "updateSheetProperties": {
                "properties": {
                    "sheetId": sheet_id,
                    "gridProperties": {
                        "rowCount": max(60, len(rows) + 30),
                        "columnCount": max(42, len(HEADERS) + 3),
                        "frozenRowCount": 1,
                        "frozenColumnCount": 3,
                    },
                },
                "fields": "gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount,gridProperties.frozenColumnCount",
            }
        }
    ]
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
        json.dump({"requests": resize_req}, tf, ensure_ascii=False)
        resize_path = tf.name
    try:
        run_gsheets(["mutate", "raw-batch", spreadsheet_id, "-f", resize_path])
    finally:
        os.unlink(resize_path)

    # Write values with batch op
    batch_ops = [
        {"op": "write", "range": f"'{sheet_tab}'!A1", "data": rows}
    ]
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
        json.dump(batch_ops, tf, ensure_ascii=False)
        batch_path = tf.name
    try:
        run_gsheets(["mutate", "batch", spreadsheet_id, "-f", batch_path])
    finally:
        os.unlink(batch_path)

    # Format header, wrap text, row heights for =IMAGE() previews, and column widths
    col_widths = [
        150, 125, 220, 140, 130, 105, 145, 100,  # A..H
        175, 220, 190,                            # I..K image previews
        210, 220, 175, 85, 85, 85, 165,           # L..R
        195, 210, 160, 85, 210, 75, 155,          # S..Y
        250, 240, 165, 230, 145, 260, 160,        # Z..AF
        240, 220, 320, 240, 240,                  # AG..AK
        200, 200, 200,                            # AL..AN image URLs
    ]
    num_rows = len(rows)
    num_cols = len(HEADERS)

    fmt_reqs = [
        # Header style: deep pine background, white bold text, centered vertically
        {
            "repeatCell": {
                "range": {"sheetId": sheet_id, "startRowIndex": 0, "endRowIndex": 1, "startColumnIndex": 0, "endColumnIndex": num_cols},
                "cell": {
                    "userEnteredFormat": {
                        "backgroundColor": {"red": 0.141, "green": 0.259, "blue": 0.212},
                        "horizontalAlignment": "CENTER",
                        "verticalAlignment": "MIDDLE",
                        "wrapStrategy": "WRAP",
                        "textFormat": {"foregroundColor": {"red": 1, "green": 1, "blue": 1}, "bold": True, "fontSize": 10},
                    }
                },
                "fields": "userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,wrapStrategy,textFormat)",
            }
        },
        # Data rows: wrap text, top-align, clean font
        {
            "repeatCell": {
                "range": {"sheetId": sheet_id, "startRowIndex": 1, "endRowIndex": num_rows, "startColumnIndex": 0, "endColumnIndex": num_cols},
                "cell": {
                    "userEnteredFormat": {
                        "verticalAlignment": "TOP",
                        "wrapStrategy": "WRAP",
                        "textFormat": {"fontSize": 10},
                    }
                },
                "fields": "userEnteredFormat(verticalAlignment,wrapStrategy,textFormat)",
            }
        },
        # Image columns I..K centered
        {
            "repeatCell": {
                "range": {"sheetId": sheet_id, "startRowIndex": 1, "endRowIndex": num_rows, "startColumnIndex": 8, "endColumnIndex": 11},
                "cell": {
                    "userEnteredFormat": {
                        "horizontalAlignment": "CENTER",
                        "verticalAlignment": "MIDDLE",
                        "backgroundColor": {"red": 1, "green": 1, "blue": 1},
                    }
                },
                "fields": "userEnteredFormat(horizontalAlignment,verticalAlignment,backgroundColor)",
            }
        },
        # Header row height 40px
        {
            "updateDimensionProperties": {
                "range": {"sheetId": sheet_id, "dimension": "ROWS", "startIndex": 0, "endIndex": 1},
                "properties": {"pixelSize": 42},
                "fields": "pixelSize",
            }
        },
        # Data rows height 150px so =IMAGE() diagrams are crisp and legible
        {
            "updateDimensionProperties": {
                "range": {"sheetId": sheet_id, "dimension": "ROWS", "startIndex": 1, "endIndex": num_rows},
                "properties": {"pixelSize": 150},
                "fields": "pixelSize",
            }
        },
        # Soft borders around table
        {
            "updateBorders": {
                "range": {"sheetId": sheet_id, "startRowIndex": 0, "endRowIndex": num_rows, "startColumnIndex": 0, "endColumnIndex": num_cols},
                "top": {"style": "SOLID", "color": {"red": 0.85, "green": 0.83, "blue": 0.79}},
                "bottom": {"style": "SOLID", "color": {"red": 0.85, "green": 0.83, "blue": 0.79}},
                "left": {"style": "SOLID", "color": {"red": 0.85, "green": 0.83, "blue": 0.79}},
                "right": {"style": "SOLID", "color": {"red": 0.85, "green": 0.83, "blue": 0.79}},
                "innerHorizontal": {"style": "SOLID", "color": {"red": 0.88, "green": 0.86, "blue": 0.82}},
                "innerVertical": {"style": "SOLID", "color": {"red": 0.90, "green": 0.89, "blue": 0.86}},
            }
        },
    ]

    # Alternating subtle warm tint on even data rows (excluding image preview columns)
    for r_idx in range(1, num_rows):
        if r_idx % 2 == 0:
            fmt_reqs.append({
                "repeatCell": {
                    "range": {"sheetId": sheet_id, "startRowIndex": r_idx, "endRowIndex": r_idx + 1, "startColumnIndex": 0, "endColumnIndex": 8},
                    "cell": {"userEnteredFormat": {"backgroundColor": {"red": 0.976, "green": 0.969, "blue": 0.949}}},
                    "fields": "userEnteredFormat.backgroundColor",
                }
            })
            fmt_reqs.append({
                "repeatCell": {
                    "range": {"sheetId": sheet_id, "startRowIndex": r_idx, "endRowIndex": r_idx + 1, "startColumnIndex": 11, "endColumnIndex": num_cols},
                    "cell": {"userEnteredFormat": {"backgroundColor": {"red": 0.976, "green": 0.969, "blue": 0.949}}},
                    "fields": "userEnteredFormat.backgroundColor",
                }
            })

    for col_i, px in enumerate(col_widths):
        fmt_reqs.append({
            "updateDimensionProperties": {
                "range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": col_i, "endIndex": col_i + 1},
                "properties": {"pixelSize": px},
                "fields": "pixelSize",
            }
        })

    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
        json.dump({"requests": fmt_reqs}, tf, ensure_ascii=False)
        fmt_path = tf.name
    try:
        run_gsheets(["mutate", "raw-batch", spreadsheet_id, "-f", fmt_path])
    finally:
        os.unlink(fmt_path)

    print(f"Successfully pushed {len(tents)} tents to Google Sheet tab '{sheet_tab}'!")


def download_image_if_needed(url, prefix):
    if not url or not url.startswith("http"):
        return None
    ext = ".jpg"
    m = re.search(r"\.(png|jpg|jpeg|webp)(?:\?|$)", url, re.I)
    if m:
        ext = "." + m.group(1).lower().replace("jpeg", "jpg")
    h = hashlib.md5(url.encode("utf-8")).hexdigest()[:8]
    fname = f"{prefix}_{h}{ext}"
    fpath = os.path.join(IMG_DIR, fname)
    if os.path.exists(fpath) and os.path.getsize(fpath) > 500:
        return f"images/{fname}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read()
        if len(data) > 500:
            with open(fpath, "wb") as f:
                f.write(data)
            print(f"  Downloaded new image -> images/{fname}")
            return f"images/{fname}"
    except Exception as e:
        print(f"  Warning: could not download {url}: {e}")
    return url  # Fallback to direct URL if offline


def to_num(val):
    if val is None or val == "":
        return None
    m = re.search(r"[\d.]+", str(val).replace(",", ""))
    if not m:
        return None
    n = float(m.group(0))
    return int(n) if n.is_integer() else n


def slugify(text, idx):
    s = re.sub(r"[^a-zA-Z0-9]+", "-", str(text).lower()).strip("-")
    return s or f"tent-{idx}"


def pull_from_sheet(download_images=True):
    spreadsheet_id, sheet_tab = load_sheet_config()
    existing_map = {}
    existing_meta = {}
    if os.path.exists(DATA_JSON):
        with open(DATA_JSON, "r", encoding="utf-8") as f:
            old = json.load(f)
            existing_meta = old.get("meta", {})
            for t in old.get("tents", []):
                existing_map[t["id"]] = t

    out = run_gsheets(["readonly", "read", spreadsheet_id, f"'{sheet_tab}'!A1:AN200", "--json"])
    rows = json.loads(out)
    if not rows or len(rows) < 2:
        print(f"No data rows found in '{SHEET_TAB}'.")
        return

    head = [str(c).strip() for c in rows[0]]
    idx_map = {h: i for i, h in enumerate(head)}

    def cell(r, col_name):
        i = idx_map.get(col_name)
        if i is None or i >= len(r):
            return ""
        return str(r[i]).strip()

    tents = []
    for row_i, r in enumerate(rows[1:], start=1):
        if not any(str(c).strip() for c in r):
            continue
        brand = cell(r, "品牌")
        name = cell(r, "型號名稱")
        if not name and not brand:
            continue

        tid = cell(r, "id") or slugify(f"{brand}-{name}", row_i)
        old = existing_map.get(tid, {})

        status = cell(r, "販售狀態") or old.get("status", "販售中")
        if any(k in status for k in ["停產", "完售", "下架"]):
            status_code = "discontinued"
        elif "升級" in status or "取代" in status:
            status_code = "updated"
        else:
            status_code = "active"

        photo_url = cell(r, "外觀圖網址") or old.get("images", {}).get("official_photo_url", "")
        dim1_url = cell(r, "尺寸圖網址") or old.get("images", {}).get("official_dim_url", "")
        dim2_url = cell(r, "尺寸圖2網址") or old.get("images", {}).get("official_dim2_url", "")

        # Keep existing local high-res images if URLs didn't change; download newly added URLs
        old_imgs = old.get("images", {})
        if photo_url and photo_url == old_imgs.get("official_photo_url") and old_imgs.get("photo"):
            local_photo = old_imgs["photo"]
        elif photo_url and download_images:
            local_photo = download_image_if_needed(photo_url, f"{tid}_photo") or photo_url
        else:
            local_photo = old_imgs.get("photo") or photo_url

        if dim1_url == old_imgs.get("official_dim_url") and dim2_url == old_imgs.get("official_dim2_url") and old_imgs.get("dim_diagrams"):
            dim_diagrams = old_imgs["dim_diagrams"]
        else:
            dim_diagrams = []
            if dim1_url:
                src1 = download_image_if_needed(dim1_url, f"{tid}_dim1") if download_images else dim1_url
                dim_diagrams.append({"src": src1 or dim1_url, "label": "原廠尺寸圖"})
            if dim2_url:
                src2 = download_image_if_needed(dim2_url, f"{tid}_dim2") if download_images else dim2_url
                dim_diagrams.append({"src": src2 or dim2_url, "label": "原廠尺寸圖 2"})

        disc_raw = cell(r, "原廠查證與原表修正")
        discrepancies = [re.sub(r"^[•・\-]\s*", "", line).strip() for line in disc_raw.splitlines() if line.strip()] if disc_raw else []

        tc_val = cell(r, "TC棉外帳")
        is_tc = tc_val in ("是", "TRUE", "true", "Yes", "yes")
        wp_text = cell(r, "耐水壓")
        if is_tc:
            wp_mm = None
        else:
            wp_mm = to_num(wp_text) if "mm" in wp_text.lower() else old.get("waterproof_mm")
        inner_cfg = cell(r, "內帳配置")
        inner_inc = ("標配" in inner_cfg) or (old.get("inner_included", False) if not inner_cfg else False)
        stove_txt = cell(r, "柴爐煙囪孔")
        stove_bool = True if ("true" in stove_txt.lower() or stove_txt.startswith("有") or "標配" in stove_txt) else (False if ("false" in stove_txt.lower() or stove_txt.startswith("無")) else None)

        entry = {
            **old,
            "order": row_i,
            "id": tid,
            "brand": brand or old.get("brand", "—"),
            "brand_full": old.get("brand_full") or brand or "—",
            "display_name": name or old.get("display_name", tid),
            "model_code": cell(r, "型號代碼") or "—",
            "recommended_by": cell(r, "推薦人") or old.get("recommended_by", "Stewen"),
            "status": status,
            "status_code": status_code,
            "category": cell(r, "帳篷形式") or old.get("category", "其他"),
            "type_detail": old.get("type_detail") or cell(r, "帳篷形式") or "—",
            "capacity": cell(r, "建議人數") or "—",
            "price_official": cell(r, "原廠定價") or "—",
            "price_official_short": old.get("price_official_short") or cell(r, "原廠定價") or "—",
            "price_tw": cell(r, "台灣參考售價") or "—",
            "price_tw_short": old.get("price_tw_short") or cell(r, "台灣參考售價") or "—",
            "price_twd_sort": old.get("price_twd_sort") or to_num(cell(r, "台灣參考售價")) or 999999,
            "size_setup": cell(r, "展開尺寸 (cm)") or "—",
            "length_cm": to_num(cell(r, "展開長度 (cm)")),
            "width_cm": to_num(cell(r, "展開寬度 (cm)")),
            "height_cm": to_num(cell(r, "最高高度 (cm)")),
            "door_height": cell(r, "開口/前門高度") or "原廠未標示",
            "inner_tent": inner_cfg or "—",
            "inner_included": inner_inc,
            "size_inner": cell(r, "內帳尺寸") or "—",
            "size_packed": cell(r, "收納尺寸 (cm)") or "—",
            "weight_kg": to_num(cell(r, "總重量 (kg)")),
            "weight_total": cell(r, "重量明細") or "—",
            "is_tc": is_tc,
            "tc_label": cell(r, "布料類型") or ("TC 棉混紡" if is_tc else "化纖"),
            "material_fly": cell(r, "外帳材質與加工") or "—",
            "material_inner_floor": cell(r, "內帳與底布材質") or "—",
            "waterproof": wp_text or "—",
            "waterproof_mm": wp_mm,
            "material_pole": cell(r, "營柱材質與規格") or "—",
            "pegs": cell(r, "營釘數量") or "—",
            "accessories": cell(r, "配件內容") or "—",
            "stove_hole": stove_txt or "無",
            "stove_hole_bool": stove_bool,
            "user_pros": cell(r, "我的優點筆記"),
            "user_cons": cell(r, "我的缺點筆記"),
            "discrepancies": discrepancies,
            "official_url": cell(r, "原廠官網連結"),
            "ref_url": cell(r, "台灣/參考連結"),
            "images": {
                **old_imgs,
                "photo": local_photo,
                "official_photo_url": photo_url,
                "official_dim_url": dim1_url,
                "official_dim2_url": dim2_url,
                "dim_diagrams": dim_diagrams,
            },
        }
        tents.append(entry)

    # Also check if user added any brand-new tent column in original 工作表1
    try:
        raw_tab1 = json.loads(run_gsheets(["readonly", "read", spreadsheet_id, "'工作表1'!A1:Z1", "--json"]))
        if raw_tab1 and raw_tab1[0]:
            tab1_names = [c.strip() for c in raw_tab1[0][1:] if str(c).strip()]
            if len(tab1_names) > len(tents):
                print(f"⚠️  偵測到「工作表1」共有 {len(tab1_names)} 頂帳篷，而「{sheet_tab}」目前有 {len(tents)} 頂。新增的帳篷：{tab1_names[len(tents):]}")
    except Exception:
        pass

    tz_tw = timezone(timedelta(hours=8))
    public_meta = {k: v for k, v in existing_meta.items() if k not in ("spreadsheet_id", "spreadsheet_url", "sheet_tab")}
    payload = {
        "meta": {
            **public_meta,
            "title": "帳篷候選清單｜原廠規格查證與比較",
            "updated_at": datetime.now(tz_tw).strftime("%Y-%m-%d %H:%M"),
            "count": len(tents),
        },
        "tents": tents,
    }

    with open(DATA_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    with open(DATA_JS, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by scripts/sync.py\nwindow.TENT_DATA = ")
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write(";\n")

    print(f"Pulled {len(tents)} tents from Google Sheet '{sheet_tab}' -> updated site/data/tents.json & tents.js!")


def list_inbox_requests(status="pending"):
    data = worker_api("GET", f"/api/requests?status={status}")
    items = data.get("requests") or []
    if not items:
        print(f"目前沒有 status={status} 的新增帳篷申請。")
        return
    print(f"找到 {len(items)} 筆（status={status}）帳篷申請：")
    for it in items:
        title = it.get("official_title") or it.get("brand_hint") or it.get("host") or "(未抓取標題)"
        print(f"  [{it.get('id')}] ({it.get('status')}) {title}")
        print(f"    原廠網址: {it.get('official_url', '')}")
        print(f"    推薦人: {it.get('submitter', '—')} | 時間: {(it.get('submitted_at') or '')[:16]}")
        if it.get("tw_price_note") or it.get("pros") or it.get("cons"):
            print(f"    備註: 價={it.get('tw_price_note', '')} | 優={it.get('pros', '')} | 缺={it.get('cons', '')}")


def mark_request_status(req_id, status="done", tent_id=""):
    payload = {"status": status}
    if tent_id:
        payload["tent_id"] = tent_id
    res = worker_api("PATCH", f"/api/requests/{req_id}", body=payload, admin=True)
    print(f"已更新申請 {req_id} -> {res.get('request', {}).get('status')}")


def list_cloud_notes():
    data = worker_api("GET", "/api/notes")
    notes_map = data.get("notes") or {}
    if not notes_map:
        print("目前雲端尚無訪客新增的優缺點筆記。")
        return
    total = sum(len(v) for v in notes_map.values())
    print(f"目前雲端共有 {total} 則訪客優缺點筆記（涵蓋 {len(notes_map)} 頂帳篷）：")
    for tid, arr in notes_map.items():
        print(f"  [{tid}]")
        for n in arr:
            tag = "優點" if n.get("type") == "pro" else "缺點"
            print(f"    - ({n.get('id')}) [{tag}] {n.get('author')}: {n.get('text')}")


def fetch_page_summary(url, out_path=""):
    ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    req = urllib.request.Request(url, headers={"User-Agent": ua})
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read()
        html = raw.decode("utf-8", errors="replace")
    if out_path:
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(html)
    title_m = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    title = re.sub(r"\s+", " ", title_m.group(1)).strip() if title_m else ""
    imgs = sorted(set(re.findall(r'https?://[^\s"\'<>\\]+?\.(?:jpg|jpeg|png|webp)(?:\?[^\s"\'<>\\]*)?', html, re.I)))
    print(f"HTTP 200 | bytes={len(raw)} | title={title}")
    if out_path:
        print(f"Saved HTML -> {out_path}")
    print(f"Found {len(imgs)} image URLs (showing up to 30):")
    for u in imgs[:30]:
        print(f"  {u}")


def download_official_image(url, filename):
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise ValueError("filename must be a single basename under site/images/")
    ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    req = urllib.request.Request(url, headers={"User-Agent": ua})
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = resp.read()
    if len(data) < 500:
        raise RuntimeError(f"Downloaded image too small ({len(data)} bytes)")
    dest = os.path.join(IMG_DIR, filename)
    with open(dest, "wb") as f:
        f.write(data)
    print(f"Saved {dest} ({len(data)} bytes)")


def add_tent_from_json(json_path):
    with open(json_path, "r", encoding="utf-8") as f:
        new_tent = json.load(f)
    if not isinstance(new_tent, dict) or not new_tent.get("id") or not new_tent.get("display_name"):
        raise ValueError("Tent JSON must contain 'id' and 'display_name'")
    with open(DATA_JSON, "r", encoding="utf-8") as f:
        payload = json.load(f)
    tents = [t for t in payload["tents"] if t.get("id") != new_tent["id"]]
    next_order = max((t.get("order", 0) for t in tents), default=0) + 1
    new_tent["order"] = next_order
    new_tent.setdefault("recommended_by", "Stewen")
    new_tent.setdefault("discrepancies", [])
    # Verify local images exist
    imgs = new_tent.get("images") or {}
    for k in ("photo", "field_photo"):
        p = imgs.get(k)
        if p and not p.startswith("http"):
            full = os.path.join(ROOT, "site", p)
            if not os.path.isfile(full):
                raise FileNotFoundError(f"Missing image file: {full}")
    for d in imgs.get("dim_diagrams") or []:
        p = d.get("src", "")
        if p and not p.startswith("http"):
            full = os.path.join(ROOT, "site", p)
            if not os.path.isfile(full):
                raise FileNotFoundError(f"Missing dim diagram file: {full}")
    tents.append(new_tent)
    tz_tw = timezone(timedelta(hours=8))
    public_meta = {k: v for k, v in (payload.get("meta") or {}).items() if k not in ("spreadsheet_id", "spreadsheet_url", "sheet_tab")}
    payload["meta"] = {
        **public_meta,
        "count": len(tents),
        "updated_at": datetime.now(tz_tw).strftime("%Y-%m-%d %H:%M"),
    }
    payload["tents"] = tents
    with open(DATA_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    with open(DATA_JS, "w", encoding="utf-8") as f:
        f.write("// Auto-generated by scripts/sync.py\nwindow.TENT_DATA = ")
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write(";\n")
    print(f"Added tent '{new_tent['id']}' (order={next_order}), total={len(tents)}")


def verify_site_data():
    with open(DATA_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    tents = data.get("tents")
    if not isinstance(tents, list) or not tents:
        raise RuntimeError("site/data/tents.json has no tents")
    # Verify tents.js matches JSON payload cleanly
    with open(DATA_JS, "r", encoding="utf-8") as f:
        js_txt = f.read()
    prefix = "window.TENT_DATA = "
    idx = js_txt.find(prefix)
    if idx < 0:
        raise RuntimeError("site/data/tents.js missing window.TENT_DATA assignment")
    parsed_js = json.loads(js_txt[idx + len(prefix):].rstrip(";\n\r "))
    if len(parsed_js.get("tents") or []) != len(tents):
        raise RuntimeError("site/data/tents.js tent count out of sync with tents.json")
    # Verify images and privacy rules
    seen_ids = set()
    for t in tents:
        tid = t.get("id")
        if not tid or tid in seen_ids:
            raise RuntimeError(f"Duplicate or missing tent id: {tid}")
        seen_ids.add(tid)
        imgs = t.get("images") or {}
        for k in ("photo", "field_photo"):
            p = imgs.get(k)
            if p and not p.startswith("http"):
                full = os.path.join(ROOT, "site", p)
                if not os.path.isfile(full):
                    raise FileNotFoundError(f"Missing image for {tid}: {p}")
        dims = imgs.get("dim_diagrams") or []
        if not dims:
            raise RuntimeError(f"Tent {tid} is missing official dim_diagrams")
        for d in dims:
            p = d.get("src", "")
            if p and not p.startswith("http"):
                full = os.path.join(ROOT, "site", p)
                if not os.path.isfile(full):
                    raise FileNotFoundError(f"Missing dim diagram for {tid}: {p}")
    for rel in ("site/index.html", "site/add.html", "site/add.js", "site/app.js", "site/data/tents.json"):
        txt = open(os.path.join(ROOT, rel), "r", encoding="utf-8").read()
        if "docs.google.com/spreadsheets" in txt:
            raise RuntimeError(f"Private Google Sheet URL leaked in {rel}")
        if "compare-dock" in txt:
            raise RuntimeError(f"Disallowed floating dock found in {rel}")
    print(f"VERIFY_OK: {len(tents)} tents, all images & tents.js synced, zero leaks.")


def delete_cloud_note(tent_id, note_id):
    worker_api("DELETE", f"/api/notes/{tent_id}/{note_id}", admin=True)
    print(f"已刪除雲端筆記 {tent_id}/{note_id}")


def show_worker_digest():
    data = worker_api("GET", "/api/digest")
    dig = data.get("digest") or {}
    pending = data.get("recent_pending") or []
    print(f"服務：{data.get('service', 'tent-compare-api')}")
    print(f"排程：{data.get('cron_schedule', '—')}")
    print(
        f"狀態：待收錄 {data.get('pending_count', 0)} 筆（歷史總計 {data.get('total_requests_count', 0)} 筆）"
        f"｜雲端筆記 {data.get('total_notes_count', 0)} 則"
    )
    print(f"最後紀錄時間：{dig.get('last_checked_at') or '尚未執行'}（來源：{dig.get('last_trigger') or '—'}）")
    if pending:
        print("最近待收錄項目：")
        for r in pending:
            price = f" | 參考價={r.get('tw_price_note')}" if r.get("tw_price_note") else ""
            print(f"  [{r.get('id')}] {r.get('title', '—')}（推薦人：{r.get('submitter', '—')}{price}）")
            print(f"    {r.get('official_url', '')}")


def trigger_worker_cron(force=False):
    res = worker_api("POST", "/api/cron/run", body={"force": bool(force)}, admin=True)
    dig = res.get("digest") or {}
    print(
        f"手動巡檢完成：persisted={res.get('persisted')} | "
        f"pending={res.get('pending_count', 0)} | notes={res.get('total_notes_count', 0)} | "
        f"last_checked_at={dig.get('last_checked_at')}"
    )


def main():
    parser = argparse.ArgumentParser(description="Sync Tent Comparison Web App with Google Sheet & Cloudflare Worker")
    parser.add_argument(
        "action",
        choices=["pull", "push", "inbox", "digest", "cron-run", "mark-done", "notes", "delete-note", "fetch-page", "download-image", "add-tent", "verify"],
        help="pull: Sheet->Web; push: Web->Sheet; inbox: list Worker requests; digest: show Worker 24/7 patrol digest; cron-run: trigger Worker patrol (admin); mark-done: mark request done; notes: list cloud notes; delete-note: admin delete note; fetch-page: fetch official page; download-image: save image to site/images; add-tent: append tent JSON; verify: validate data and images",
    )
    parser.add_argument("args", nargs="*", help="Optional positional args")
    parser.add_argument("--no-download", action="store_true", help="Skip downloading new remote images during pull")
    parser.add_argument("--all", action="store_true", help="Show all requests (not only pending) in inbox")
    parser.add_argument("--force", action="store_true", help="Force notification/persist when running cron-run")
    parser.add_argument("--tent-id", default="", help="Associated tent ID when marking a request done")
    parser.add_argument("--out", default="", help="Output file path or image basename")
    parsed = parser.parse_args()
    if parsed.action == "push":
        push_to_sheet()
    elif parsed.action == "inbox":
        list_inbox_requests(status="all" if parsed.all else "pending")
    elif parsed.action == "digest":
        show_worker_digest()
    elif parsed.action == "cron-run":
        trigger_worker_cron(force=parsed.force)
    elif parsed.action == "mark-done":
        if not parsed.args:
            parser.error("mark-done requires <req_id>")
        mark_request_status(parsed.args[0], status="done", tent_id=parsed.tent_id)
    elif parsed.action == "notes":
        list_cloud_notes()
    elif parsed.action == "delete-note":
        if len(parsed.args) < 2:
            parser.error("delete-note requires <tent_id> <note_id>")
        delete_cloud_note(parsed.args[0], parsed.args[1])
    elif parsed.action == "fetch-page":
        if not parsed.args:
            parser.error("fetch-page requires <url>")
        fetch_page_summary(parsed.args[0], out_path=parsed.out)
    elif parsed.action == "download-image":
        if not parsed.args or not parsed.out:
            parser.error("download-image requires <url> --out <filename>")
        download_official_image(parsed.args[0], parsed.out)
    elif parsed.action == "add-tent":
        if not parsed.args:
            parser.error("add-tent requires <json_path>")
        add_tent_from_json(parsed.args[0])
    elif parsed.action == "verify":
        verify_site_data()
    else:
        pull_from_sheet(download_images=not parsed.no_download)


if __name__ == "__main__":
    main()
