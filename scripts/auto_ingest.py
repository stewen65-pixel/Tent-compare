#!/usr/bin/env python3
"""
Unattended, 0-cost Auto-Ingestor for Tent-compare (runs in GitHub Actions).
Triggered on-demand by Cloudflare Worker's 5-minute Cron ONLY when pending submissions exist.

Flow:
  1. Fetch pending requests from tent-compare-api (/api/requests?status=pending).
  2. For each request, query Google AI Studio Free Tier Gemini API (gemini-4-helium
     with fallback to gemini-3.5-flash-lite -> gemini-flash-lite-latest) using free
     `tools: [{"url_context": {}}]` (auto-fallback to `responseMimeType: "application/json"`)
     plus Bing zh-TW RSS context to research official tent specs & dimensions.
  3. Download & validate official product photo and official dimension diagram(s)
     (filtering out favicon/ico/svg/logo, sending Referer, validating Magic Bytes,
     using compliant bot UA for Wikimedia, with proportional SVG blueprint fallback).
  4. Append into site/data/tents.json & site/data/tents.js (highest `order` -> #1 newest-first),
     and bump cache-busters & tent counts in site/index.html & site/add.html.
  5. Optionally sync 40-column table to Google Sheet via free Google Apps Script Web App.
  6. After git push succeeds, `mark-done-batch` marks processed requests as `done` in Worker KV.
"""
import argparse
import html as html_lib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(SCRIPT_DIR)
sys.path.insert(0, SCRIPT_DIR)

import sync as sync_mod

RESEARCH_DIR = os.path.join(ROOT, "research")
IMG_DIR = os.path.join(ROOT, "site", "images")
DATA_JSON = os.path.join(ROOT, "site", "data", "tents.json")
INDEX_HTML = os.path.join(ROOT, "site", "index.html")
ADD_HTML = os.path.join(ROOT, "site", "add.html")

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
BOT_UA = "tent-compare-bot/1.0 (https://github.com/stewen65-pixel/Tent-compare)"

VALID_CATEGORIES = ("一房一廳", "隧道帳", "圓頂帳", "錐形帳", "屋型柴爐帳", "單柱天幕帳")


def slugify_id(brand, name):
    raw = f"{brand}-{name}".lower()
    raw = re.sub(r"[^a-z0-9]+", "-", raw).strip("-")
    return raw[:52] or f"tent-{int(datetime.now().timestamp())}"


def normalize_url_key(url_str):
    try:
        u = urllib.parse.urlparse(str(url_str or "").strip())
        host = (u.netloc or "").lower().removeprefix("www.")
        path = (u.path or "").rstrip("/")
        return f"{host}{path}".lower()
    except Exception:
        return str(url_str or "").strip().lower()


def to_num(val):
    if val is None or val == "" or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return int(val) if float(val).is_integer() else round(float(val), 2)
    m = re.search(r"-?\d+(?:\.\d+)?", str(val).replace(",", ""))
    if not m:
        return None
    n = float(m.group(0))
    return int(n) if n.is_integer() else round(n, 2)


def extract_json_object(text):
    text = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", text)
    if fence:
        text = fence.group(1)
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start >= 0 and end > start:
            text = text[start : end + 1]
    return json.loads(text)


def is_junk_image_url(url):
    u = str(url or "").lower().strip()
    if not u or not re.match(r"^https?://", u):
        return True
    bad_tokens = (
        "favicon",
        ".ico",
        ".svg",
        "logo",
        "apple-touch-icon",
        "sprite",
        "icon-",
        "/icons/",
        "badge",
        "avatar",
        "loading",
        "spinner",
        "placeholder",
        "1x1",
        "pixel.gif",
    )
    return any(bad in u for bad in bad_tokens)


def detect_image_ext(raw_bytes):
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return ".webp"
    return None


def download_validated_image(url, basename_no_ext, referer_override=""):
    if is_junk_image_url(url):
        return None
    try:
        parsed = urllib.parse.urlparse(url)
        is_wiki = "wikimedia.org" in (parsed.netloc or "").lower()
        referer = referer_override or (f"{parsed.scheme}://{parsed.netloc}/" if parsed.netloc else "")
        headers = {
            "User-Agent": BOT_UA if is_wiki else UA,
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            "Accept-Language": "zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.7",
        }
        if referer and not is_wiki:
            headers["Referer"] = referer
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read(8 * 1024 * 1024)
        ext = detect_image_ext(raw)
        if not ext or len(raw) < 4000:
            return None
        fname = f"{basename_no_ext}{ext}"
        dest = os.path.join(IMG_DIR, fname)
        os.makedirs(IMG_DIR, exist_ok=True)
        with open(dest, "wb") as f:
            f.write(raw)
        print(f"  Saved image: site/images/{fname} ({len(raw)} bytes)")
        return f"images/{fname}"
    except Exception as e:
        print(f"  [warn] Image download failed ({url}): {e}")
        return None


def fetch_official_page_images(page_url):
    """Best-effort HTML scan for product & dimension diagram URLs. Never bypasses Cloudflare/403."""
    if not page_url or not re.match(r"^https?://", str(page_url)):
        return [], []
    try:
        req = urllib.request.Request(
            page_url,
            headers={
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.7",
            },
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            if resp.status != 200:
                return [], []
            raw = resp.read(256 * 1024)
        text = raw.decode("utf-8", errors="replace")
        if re.search(r"just a moment|attention required|verify you are human", text[:4000], re.I):
            return [], []

        found = re.findall(
            r'https?://[^\s"\'<>\\]+?\.(?:jpg|jpeg|png|webp)(?:\?[^\s"\'<>\\]*)?',
            text,
            re.I,
        )
        dim_urls = []
        photo_urls = []
        seen = set()
        dim_kw = ("size", "dim", "spec", "blueprint", "plan", "floor", "layout", "diagram", "measure", "sizing", "_a020", "尺寸", "サイズ")
        for u in found:
            u = html_lib.unescape(u)
            if u in seen or is_junk_image_url(u):
                continue
            seen.add(u)
            low = u.lower()
            if any(k in low for k in dim_kw):
                dim_urls.append(u)
            else:
                photo_urls.append(u)
        return photo_urls[:12], dim_urls[:8]
    except Exception as e:
        print(f"  [info] Official HTML image scan skipped ({e})")
        return [], []


def fetch_microlink_image(page_url):
    if not page_url:
        return ""
    try:
        u = f"https://api.microlink.io/?url={urllib.parse.quote(page_url, safe='')}"
        req = urllib.request.Request(u, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=15) as resp:
            j = json.loads(resp.read().decode("utf-8"))
        img = ((j.get("data") or {}).get("image") or {}).get("url") or ""
        return img if img.startswith("http") and not is_junk_image_url(img) else ""
    except Exception:
        return ""


def fetch_wikimedia_tent_image(brand, display_name):
    clean = re.sub(r"[^A-Za-z0-9 ]+", " ", f"{brand} {display_name}").strip()
    tokens = [t for t in clean.split() if t]
    queries = []
    if tokens:
        queries.append(f"{' '.join(tokens[:3])} tent")
        queries.append(f"{' '.join(tokens[:2])} camping tent")
    bad_words = ("logo", "emblem", "icon", "map", "flag", "diagram")
    for query in queries:
        try:
            u = (
                "https://commons.wikimedia.org/w/api.php?action=query&generator=search"
                "&gsrnamespace=6&gsrsearch=" + urllib.parse.quote(query)
                + "&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1200&format=json"
            )
            req = urllib.request.Request(u, headers={"User-Agent": BOT_UA})
            with urllib.request.urlopen(req, timeout=15) as resp:
                j = json.loads(resp.read().decode("utf-8"))
            for p in (j.get("query") or {}).get("pages", {}).values():
                title = (p.get("title") or "").lower()
                if any(bad in title for bad in bad_words):
                    continue
                ii = (p.get("imageinfo") or [{}])[0]
                mime = ii.get("mime") or ""
                w = ii.get("width") or 0
                h = ii.get("height") or 0
                if mime in ("image/jpeg", "image/png", "image/webp") and w >= 700 and w >= h:
                    return ii.get("thumburl") or ii.get("url") or ""
        except Exception as e:
            print(f"  [warn] Wikimedia lookup failed ({query}): {e}")
    return ""


def make_tent_dim_svg(tent):
    """Generate a clean proportional SVG dimension blueprint when no official dim diagram can be downloaded."""
    esc = lambda s: html_lib.escape(str(s or "—"))
    brand = esc(tent.get("brand") or "")
    name = esc(tent.get("display_name") or "")
    l_cm = tent.get("length_cm")
    w_cm = tent.get("width_cm")
    h_cm = tent.get("height_cm")
    door_cm = tent.get("door_height_cm")
    weight = tent.get("weight_kg")
    packed = esc(tent.get("size_packed") or "原廠未標示")
    tc_label = esc(tent.get("tc_label") or "—")
    waterproof = esc(tent.get("waterproof") or "原廠未標示")

    l_txt = f"{l_cm} cm" if l_cm else "原廠未標示"
    w_txt = f"{w_cm} cm" if w_cm else "原廠未標示"
    h_txt = f"{h_cm} cm" if h_cm else "原廠未標示"
    d_txt = f"門高 {door_cm} cm" if door_cm else "門高：原廠未標示"
    wt_txt = f"{weight} kg" if weight is not None else "原廠未標示"

    # Proportional box for top view (right panel) and side silhouette (left panel)
    l_val = float(l_cm or 450)
    w_val = float(w_cm or 300)
    h_val = float(h_cm or 210)
    scale_side = min(310.0 / max(l_val, 150.0), 185.0 / max(h_val, 100.0))
    sw = max(140.0, min(310.0, l_val * scale_side))
    sh = max(85.0, min(185.0, h_val * scale_side))
    sx = 220.0 - sw / 2.0
    sy = 265.0 - sh

    scale_top = min(240.0 / max(l_val, 150.0), 175.0 / max(w_val, 120.0))
    tw = max(120.0, min(240.0, l_val * scale_top))
    th = max(85.0, min(175.0, w_val * scale_top))
    tx = 610.0 - tw / 2.0
    ty = 175.0 - th / 2.0

    cat = str(tent.get("category") or "")
    if "錐形" in cat or "單柱" in cat:
        side_shape = f'<polygon points="{sx:.1f},265 {sx + sw/2:.1f},{sy:.1f} {sx + sw:.1f},265" fill="#e6efe9" stroke="#244236" stroke-width="2.5"/>'
    elif "圓頂" in cat or "隧道" in cat:
        side_shape = f'<path d="M {sx:.1f} 265 Q {sx + sw/2:.1f} {sy - sh*0.35:.1f} {sx + sw:.1f} 265 Z" fill="#e6efe9" stroke="#244236" stroke-width="2.5"/>'
    else:
        side_shape = f'<polygon points="{sx:.1f},265 {sx + sw*0.18:.1f},{sy:.1f} {sx + sw*0.82:.1f},{sy:.1f} {sx + sw:.1f},265" fill="#e6efe9" stroke="#244236" stroke-width="2.5"/>'

    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
  <rect width="800" height="450" fill="#f7f5f0"/>
  <rect x="16" y="16" width="768" height="418" rx="14" fill="#ffffff" stroke="#d8d2c5" stroke-width="1.5"/>
  <text x="36" y="52" font-family="Noto Sans TC, sans-serif" font-size="14" font-weight="700" fill="#8b5e3c">{brand}｜規格比例示意圖</text>
  <text x="36" y="78" font-family="Noto Sans TC, sans-serif" font-size="21" font-weight="700" fill="#1e2d26">{name}</text>

  <text x="36" y="112" font-family="Noto Sans TC, sans-serif" font-size="12" font-weight="600" fill="#5c6b63">側視比例（展開長 × 最高高）</text>
  <line x1="40" y1="265" x2="405" y2="265" stroke="#9aa79f" stroke-width="1.2" stroke-dasharray="4 4"/>
  {side_shape}
  <line x1="{sx:.1f}" y1="286" x2="{sx + sw:.1f}" y2="286" stroke="#244236" stroke-width="1.5"/>
  <text x="{sx + sw/2:.1f}" y="305" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600" fill="#244236">長 {l_txt}</text>
  <line x1="{sx - 18:.1f}" y1="{sy:.1f}" x2="{sx - 18:.1f}" y2="265" stroke="#b85d3b" stroke-width="1.5"/>
  <text x="{sx - 24:.1f}" y="{(sy + 265)/2:.1f}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="12" font-weight="600" fill="#b85d3b">高 {h_txt}</text>

  <line x1="430" y1="100" x2="430" y2="320" stroke="#e4dfd4" stroke-width="1"/>
  <text x="456" y="112" font-family="Noto Sans TC, sans-serif" font-size="12" font-weight="600" fill="#5c6b63">俯視佔地（長 × 寬）</text>
  <rect x="{tx:.1f}" y="{ty:.1f}" width="{tw:.1f}" height="{th:.1f}" rx="8" fill="#efe9dc" stroke="#244236" stroke-width="2.2"/>
  <text x="{tx + tw/2:.1f}" y="{ty + th/2 + 5:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600" fill="#244236">{l_txt} × {w_txt}</text>
  <text x="{tx + tw/2:.1f}" y="{ty + th + 24:.1f}" text-anchor="middle" font-family="Noto Sans TC, sans-serif" font-size="12" fill="#5c6b63">{d_txt}</text>

  <rect x="36" y="338" width="728" height="76" rx="10" fill="#f3f0e8"/>
  <text x="56" y="365" font-family="Noto Sans TC, sans-serif" font-size="12" fill="#5c6b63">總重量：<tspan font-weight="700" fill="#1e2d26">{wt_txt}</tspan>　｜　收納尺寸：<tspan font-weight="700" fill="#1e2d26">{packed}</tspan></text>
  <text x="56" y="393" font-family="Noto Sans TC, sans-serif" font-size="12" fill="#5c6b63">外帳布料：<tspan font-weight="700" fill="#1e2d26">{tc_label}</tspan>　｜　耐水壓：<tspan font-weight="700" fill="#1e2d26">{waterproof[:38]}</tspan></text>
</svg>
'''


def fetch_bing_tw_context(query, limit=5):
    try:
        u = "https://www.bing.com/search?format=rss&mkt=zh-TW&setlang=zh-Hant&q=" + urllib.parse.quote(query)
        req = urllib.request.Request(u, headers={"User-Agent": BOT_UA})
        with urllib.request.urlopen(req, timeout=12) as resp:
            raw = resp.read(80000)
        import xml.etree.ElementTree as ET
        root = ET.fromstring(raw)
        out = []
        for item in root.findall(".//item")[:limit]:
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            desc = (item.findtext("description") or "").strip()
            if title or desc:
                out.append(f"- {title}\n  URL: {link}\n  摘要: {desc[:260]}")
        return "\n".join(out)
    except Exception as e:
        print(f"  [warn] Bing RSS lookup skipped: {e}")
        return ""


def call_gemini_research(req_item, page_photos, page_dims):
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY environment variable")

    preferred = os.environ.get("GEMINI_MODEL", "gemini-4-helium").strip()
    models = [preferred]
    for fb in ("gemini-4-helium", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"):
        if fb not in models:
            models.append(fb)

    search_hint = " ".join(
        p for p in [
            req_item.get("brand_hint") or "",
            req_item.get("official_title") or "",
        ] if p
    ).strip()
    search_hint = re.sub(r"[|>].*$", "", search_hint).strip()[:80] or (req_item.get("official_url") or "")
    ctx_1 = fetch_bing_tw_context(f"{search_hint} 帳篷 規格 展開尺寸 重量 耐水壓", limit=5)
    ctx_2 = fetch_bing_tw_context(f"{search_hint} tent spec dimensions weight waterproof price", limit=4)
    web_context = "\n".join(x for x in [ctx_1, ctx_2] if x) or "（無額外檢索摘要，請直接透過 url_context 讀取原廠官方網址整理規格）"

    img_hint_lines = []
    if page_photos:
        img_hint_lines.append("原廠頁面偵測候選外觀圖：\n" + "\n".join(f"  - {u}" for u in page_photos[:6]))
    if page_dims:
        img_hint_lines.append("原廠頁面偵測候選尺寸圖：\n" + "\n".join(f"  - {u}" for u in page_dims[:5]))
    img_hints = "\n".join(img_hint_lines) or "（若能從原廠頁面讀取到清晰的外觀圖與尺寸圖 URL，請填入 official_photo_url 與 official_dim_url）"

    prompt = f"""你是台灣露營帳篷原廠規格查證專家。請讀取以下原廠官方產品頁網址與檢索摘要，整理該頂帳篷的「原廠完整官方規格與尺寸」，使用台灣露營習慣的繁體中文，並只輸出單一合法 JSON 物件（不要任何額外解釋文字）：

【待查證申請】
- 原廠產品頁網址：{req_item.get('official_url', '')}
- 偵測官方標題：{req_item.get('official_title') or req_item.get('brand_hint') or ''}
- 推薦人：{req_item.get('submitter') or 'Stewen'}
- 推薦人台灣參考價備註：{req_item.get('tw_price_note') or '無'}
- 推薦人優點筆記：{req_item.get('pros') or '無'}
- 推薦人疑問／缺點：{req_item.get('cons') or '無'}

【網路檢索參考摘要（可透過 url_context 讀取原廠網址）】
{web_context}

【候選圖片參考】
{img_hints}

【嚴格規定】
1. 規格必須以原廠官網為準，嚴禁編造或猜測數據；原廠未標示的文字欄位請寫「原廠未標示」，數值欄位請填 null。
2. 展開長寬高 `length_cm`、`width_cm`、`height_cm`、`door_height_cm` 單位一律為公分 (cm) 純數字；重量 `weight_kg` 單位為公斤 (kg) 純數字；耐水壓 `waterproof_mm` 為純數字 (mm)。
3. `category` 只能是以下六者之一：一房一廳、隧道帳、圓頂帳、錐形帳、屋型柴爐帳、單柱天幕帳。
4. `status_code` 只能是 "active"（販售中）、"updated"（升級版取代）或 "discontinued"（已停產／完售）。
5. `price_twd_sort` 為用於排序的台幣約略數字（有台灣售價填台灣價，否則依原廠定價粗估台幣整數；未知填 null）。
6. `official_photo_url` 與 `official_dim_url` 請優先挑選清晰的原廠產品外觀圖與尺寸圖（JPG/PNG/WEBP，不要 favicon/svg/logo）；不確定填 ""。

【必須輸出的 JSON 欄位結構】
{{
  "id": "brand-model-kebab-slug",
  "brand": "品牌簡稱（例如 Snow Peak、ZANE ARTS、POMOLY）",
  "brand_full": "品牌全稱與簡介",
  "display_name": "顯示用帳篷名稱（不含重複品牌）",
  "model": "原廠官方型號名稱",
  "model_zh": "中文譯名（若無填 null）",
  "model_code": "原廠產品型號代碼（若無填 原廠未標示）",
  "category": "一房一廳",
  "type_detail": "帳篷結構類型詳細說明",
  "status": "販售中",
  "status_code": "active",
  "capacity": "原廠適用人數說明",
  "price_official": "原廠定價完整說明（含幣別、稅與是否含內帳）",
  "price_official_short": "精簡原廠定價（例如 ¥89,980 含稅）",
  "price_tw": "台灣官方或代理商參考售價說明（若無寫 無台灣代理）",
  "price_tw_short": "精簡台灣參考價（例如 NT$21,800）",
  "price_twd_sort": 21800,
  "size_setup": "展開尺寸文字（例如 520×300×210(h) cm）",
  "length_cm": 520,
  "width_cm": 300,
  "height_cm": 210,
  "door_height": "前門／開口高度說明（若無寫 原廠未標示）",
  "door_height_cm": null,
  "size_inner": "內帳尺寸（若無內帳或未標示請註明）",
  "size_vestibule": "前庭／客廳空間說明（若無填 null）",
  "size_packed": "收納尺寸 (cm)",
  "weight_kg": 13.5,
  "weight_total": "總重量與包含內容說明",
  "weight_breakdown": "重量明細（若無填 null）",
  "is_tc": false,
  "tc_label": "TC 科技棉 或 化纖 (75D 聚酯) 等簡短標籤",
  "material_fly": "外帳材質與加工明細",
  "material_inner": "內帳材質（若無寫 無內帳／選購）",
  "material_floor": "底布材質（若無寫 原廠未標示）",
  "material_inner_floor": "內帳與底布材質彙整",
  "material_pole": "營柱材質與管徑規格",
  "waterproof": "耐水壓完整說明（外帳／底布）",
  "waterproof_mm": 2000,
  "inner_included": true,
  "inner_tent": "內帳配置說明（標配／選購／無）",
  "stove_hole_bool": false,
  "stove_hole": "柴爐煙囪孔說明（無或標配位置）",
  "pegs": "營釘數量與材質規格（若不附請註明）",
  "accessories": "標配配件完整清單",
  "features": ["特色1", "特色2", "特色3", "特色4"],
  "notes": "原廠規格重點與選購注意事項",
  "official_url": "原廠官網產品頁網址",
  "ref_url": "台灣官方／代理或補充參考連結（無則填原廠網址）",
  "official_photo_url": "",
  "fallback_photo_urls": [],
  "official_dim_url": "",
  "official_dim2_url": "",
  "fallback_dim_urls": []
}}"""

    body_with_url = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "tools": [{"url_context": {}}],
        "generationConfig": {"temperature": 0.1},
    }
    body_plain = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
    }

    last_err = None
    for model in models:
        endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        for mode, payload in (("url_context", body_with_url), ("plain_json", body_plain)):
            req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": api_key,
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                parts = (((data.get("candidates") or [{}])[0]).get("content") or {}).get("parts") or []
                raw_text = "\n".join(p.get("text", "") for p in parts if isinstance(p, dict))
                if not raw_text.strip():
                    raise RuntimeError(f"Empty Gemini response from {model}/{mode}")
                return extract_json_object(raw_text), f"{model} ({mode})"
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="replace")[:400]
                last_err = f"{model}/{mode} HTTP {e.code}: {err_body}"
                print(f"[warn] {last_err}")
                if e.code in (400, 404, 429, 503):
                    if e.code in (404, 503):
                        break  # try next model
                    continue  # try plain_json fallback on same model
                raise RuntimeError(last_err)
            except Exception as e:
                last_err = f"{model}/{mode} error: {e}"
                print(f"[warn] {last_err}")
                continue
    raise RuntimeError(f"All Gemini models failed: {last_err}")


def normalize_tent_record(raw, req_item, model_used, page_photos, page_dims):
    brand = str(raw.get("brand") or req_item.get("brand_hint") or "Unknown").strip()
    display_name = str(raw.get("display_name") or req_item.get("official_title") or "未命名帳篷").strip()
    tid = slugify_id(brand, raw.get("id") or display_name)
    if raw.get("id") and re.match(r"^[a-z0-9-]{4,56}$", str(raw["id"])):
        tid = str(raw["id"])

    category = str(raw.get("category") or "一房一廳").strip()
    if category not in VALID_CATEGORIES:
        category = "一房一廳"

    status = str(raw.get("status") or "販售中").strip()
    status_code = str(raw.get("status_code") or "").strip().lower()
    if status_code not in ("active", "updated", "discontinued"):
        if any(k in status for k in ("停產", "停售", "完售", "下架")):
            status_code = "discontinued"
        elif any(k in status for k in ("升級", "取代", "改款", "plus")):
            status_code = "updated"
        else:
            status_code = "active"

    length_cm = to_num(raw.get("length_cm"))
    width_cm = to_num(raw.get("width_cm"))
    height_cm = to_num(raw.get("height_cm"))
    door_height_cm = to_num(raw.get("door_height_cm"))
    weight_kg = to_num(raw.get("weight_kg"))
    waterproof_mm = to_num(raw.get("waterproof_mm"))
    price_twd_sort = to_num(raw.get("price_twd_sort"))

    req_url = str(req_item.get("official_url") or "").strip()
    off_url = str(raw.get("official_url") or req_url).strip() or req_url
    ref_url = str(raw.get("ref_url") or req_url).strip() or req_url

    # Build candidate URL lists for photo & dimension diagrams
    photo_candidates = []
    for u in [
        raw.get("official_photo_url"),
        *(raw.get("fallback_photo_urls") or []),
        req_item.get("official_image"),
        *page_photos,
    ]:
        u = str(u or "").strip()
        if u and not is_junk_image_url(u) and u not in photo_candidates:
            photo_candidates.append(u)

    dim_candidates = []
    for u in [
        raw.get("official_dim_url"),
        raw.get("official_dim2_url"),
        *(raw.get("fallback_dim_urls") or []),
        *page_dims,
    ]:
        u = str(u or "").strip()
        if u and not is_junk_image_url(u) and u not in dim_candidates:
            dim_candidates.append(u)

    local_photo = None
    used_photo_url = ""
    for cand in photo_candidates:
        local_photo = download_validated_image(cand, f"{tid}_official_photo", referer_override=off_url)
        if local_photo:
            used_photo_url = cand
            break
    if not local_photo:
        ml_img = fetch_microlink_image(off_url)
        if ml_img:
            local_photo = download_validated_image(ml_img, f"{tid}_official_photo", referer_override=off_url)
            if local_photo:
                used_photo_url = ml_img
    if not local_photo:
        wm_img = fetch_wikimedia_tent_image(brand, display_name)
        if wm_img:
            local_photo = download_validated_image(wm_img, f"{tid}_official_photo")
            if local_photo:
                used_photo_url = wm_img

    dim_diagrams = []
    used_dim1_url = ""
    used_dim2_url = ""
    dim_idx = 1
    for cand in dim_candidates:
        if dim_idx > 2:
            break
        saved = download_validated_image(cand, f"{tid}_official_dim{dim_idx}", referer_override=off_url)
        if saved:
            label = "原廠尺寸圖" if dim_idx == 1 else "原廠補充尺寸圖"
            dim_diagrams.append({"src": saved, "label": label})
            if dim_idx == 1:
                used_dim1_url = cand
            else:
                used_dim2_url = cand
            dim_idx += 1

    size_setup = str(raw.get("size_setup") or "").strip()
    if not size_setup:
        if length_cm and width_cm and height_cm:
            size_setup = f"{length_cm}×{width_cm}×{height_cm}(h) cm"
        else:
            size_setup = "原廠未標示"

    tw_price_note = str(req_item.get("tw_price_note") or "").strip()
    price_tw = str(raw.get("price_tw") or "").strip() or (tw_price_note or "原廠未標示")
    price_tw_short = str(raw.get("price_tw_short") or "").strip() or (tw_price_note or "—")

    tent = {
        "order": 1,
        "id": tid,
        "brand": brand,
        "brand_full": str(raw.get("brand_full") or brand).strip(),
        "display_name": display_name,
        "model": str(raw.get("model") or display_name).strip(),
        "model_zh": raw.get("model_zh") if raw.get("model_zh") else None,
        "model_code": str(raw.get("model_code") or "原廠未標示").strip(),
        "recommended_by": str(req_item.get("submitter") or "Stewen").strip() or "Stewen",
        "category": category,
        "type_detail": str(raw.get("type_detail") or category).strip(),
        "status": status,
        "status_code": status_code,
        "capacity": str(raw.get("capacity") or "原廠未標示").strip(),
        "price_official": str(raw.get("price_official") or "原廠未標示").strip(),
        "price_official_short": str(raw.get("price_official_short") or "—").strip(),
        "price_tw": price_tw,
        "price_tw_short": price_tw_short,
        "price_twd_sort": price_twd_sort,
        "size_setup": size_setup,
        "length_cm": length_cm,
        "width_cm": width_cm,
        "height_cm": height_cm,
        "door_height": str(raw.get("door_height") or "原廠未標示").strip(),
        "door_height_cm": door_height_cm,
        "size_inner": str(raw.get("size_inner") or "原廠未標示").strip(),
        "size_vestibule": raw.get("size_vestibule") if raw.get("size_vestibule") else None,
        "size_packed": str(raw.get("size_packed") or "原廠未標示").strip(),
        "weight_kg": weight_kg,
        "weight_total": str(raw.get("weight_total") or (f"{weight_kg} kg" if weight_kg is not None else "原廠未標示")).strip(),
        "weight_breakdown": raw.get("weight_breakdown") if raw.get("weight_breakdown") else None,
        "is_tc": bool(raw.get("is_tc")),
        "tc_label": str(raw.get("tc_label") or ("TC 科技棉" if raw.get("is_tc") else "化纖")).strip(),
        "material_fly": str(raw.get("material_fly") or "原廠未標示").strip(),
        "material_inner": str(raw.get("material_inner") or "原廠未標示").strip(),
        "material_floor": str(raw.get("material_floor") or "原廠未標示").strip(),
        "material_inner_floor": str(raw.get("material_inner_floor") or "原廠未標示").strip(),
        "material_pole": str(raw.get("material_pole") or "原廠未標示").strip(),
        "waterproof": str(raw.get("waterproof") or "原廠未標示").strip(),
        "waterproof_mm": waterproof_mm,
        "inner_included": bool(raw.get("inner_included")),
        "inner_tent": str(raw.get("inner_tent") or ("標配內帳" if raw.get("inner_included") else "原廠未標示")).strip(),
        "stove_hole_bool": bool(raw.get("stove_hole_bool")),
        "stove_hole": str(raw.get("stove_hole") or ("有柴爐煙囪孔" if raw.get("stove_hole_bool") else "無煙囪孔（原廠未標示）")).strip(),
        "pegs": str(raw.get("pegs") or "原廠未標示").strip(),
        "accessories": str(raw.get("accessories") or "原廠未標示").strip(),
        "features": raw.get("features") if isinstance(raw.get("features"), list) and raw["features"] else [f"由 {req_item.get('submitter') or '訪客'} 提交並自動查證收錄"],
        "user_length_note": f"{length_cm} cm" if length_cm else "",
        "user_price_note": tw_price_note,
        "user_pros": str(req_item.get("pros") or "").strip(),
        "user_cons": str(req_item.get("cons") or "").strip(),
        "discrepancies": [],
        "notes": str(raw.get("notes") or f"由雲端自動收錄引擎（{model_used}）依原廠資料查證收錄。").strip(),
        "official_url": off_url,
        "ref_url": ref_url,
        "sources": [
            {"url": req_url, "used_for": f"使用者提交之原廠產品頁來源（雲端自動查證：{model_used}）"},
        ],
        "images": {},
    }

    # Ensure at least one dimension diagram exists (fallback to proportional SVG blueprint)
    blueprint_rel = ""
    if not dim_diagrams or not local_photo:
        svg_fname = f"{tid}_dim_blueprint.svg"
        os.makedirs(IMG_DIR, exist_ok=True)
        with open(os.path.join(IMG_DIR, svg_fname), "w", encoding="utf-8") as f:
            f.write(make_tent_dim_svg(tent))
        blueprint_rel = f"images/{svg_fname}"
        print(f"  Generated fallback blueprint: site/{blueprint_rel}")
    if not dim_diagrams:
        dim_diagrams.append({"src": blueprint_rel, "label": f"原廠規格比例示意圖（{size_setup}）"})

    tent["images"] = {
        "photo": local_photo or blueprint_rel,
        "field_photo": "",
        "official_photo_url": used_photo_url,
        "official_dim_url": used_dim1_url,
        "official_dim2_url": used_dim2_url,
        "dim_diagrams": dim_diagrams,
    }
    return tent


def bump_html_version_and_count(total_tents):
    tz_tw = timezone(timedelta(hours=8))
    ver = datetime.now(tz_tw).strftime("%Y%m%d-%H%M")
    for path in (INDEX_HTML, ADD_HTML):
        if not os.path.exists(path):
            continue
        txt = open(path, "r", encoding="utf-8").read()
        txt = re.sub(
            r'((?:href|src)="(?:styles\.css|data/tents\.js|app\.js|add\.js))(?:\?v=[0-9A-Za-z-]+)?(")',
            rf"\g<1>?v={ver}\g<2>",
            txt,
        )
        if path == INDEX_HTML:
            txt = re.sub(r'(<span class="tab-count" id="count-catalog">)\d+(</span>)', rf"\g<1>{total_tents}\g<2>", txt)
            txt = re.sub(r'(<span id="filter-summary">顯示全部 )\d+( 頂帳篷</span>)', rf"\g<1>{total_tents}\g<2>", txt)
        with open(path, "w", encoding="utf-8") as f:
            f.write(txt)


def sync_google_sheet_via_webhook():
    webhook_url = os.environ.get("SHEET_WEBHOOK_URL", "").strip()
    if not webhook_url:
        print("SHEET_WEBHOOK_URL not set; skipping automatic Google Sheet sync.")
        return
    secret = os.environ.get("SHEET_WEBHOOK_SECRET", "").strip()
    with open(DATA_JSON, "r", encoding="utf-8") as f:
        tents = json.load(f).get("tents") or []
    rows = [sync_mod.HEADERS]
    for i, t in enumerate(tents, start=2):
        rows.append(sync_mod.tent_to_row(t, i))
    payload = {
        "secret": secret,
        "tab": os.environ.get("TENT_SHEET_TAB", "規格總表"),
        "rows": rows,
    }
    req = urllib.request.Request(
        webhook_url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = resp.read().decode("utf-8", errors="replace")[:300]
        print(f"Google Sheet webhook sync HTTP {resp.status}: {body}")


def cmd_run(max_items=3, dry_run=False, out_manifest="/tmp/ingested_requests.json"):
    data = sync_mod.worker_api("GET", "/api/requests?status=pending")
    pending = data.get("requests") or []
    if not pending:
        print("No pending tent requests found. Exiting cleanly.")
        with open(out_manifest, "w", encoding="utf-8") as f:
            json.dump([], f)
        return

    print(f"Found {len(pending)} pending tent request(s); processing up to {max_items}...")
    existing_tents = json.load(open(DATA_JSON, "r", encoding="utf-8")).get("tents") or []
    existing_by_url = {normalize_url_key(t.get("official_url")): t.get("id") for t in existing_tents if t.get("official_url")}

    ingested = []
    added_any = False
    os.makedirs(RESEARCH_DIR, exist_ok=True)

    for req_item in pending[:max_items]:
        rid = req_item.get("id")
        req_url = req_item.get("official_url") or ""
        print(f"\n--> Processing [{rid}] {req_item.get('official_title') or req_url}")
        if dry_run:
            print("  [dry-run] Skipping Gemini API call and writes.")
            continue

        dup_id = existing_by_url.get(normalize_url_key(req_url))
        if dup_id:
            print(f"  [skip] Official URL already exists in catalog as '{dup_id}'; will mark done.")
            ingested.append({"req_id": rid, "tent_id": dup_id, "title": f"duplicate:{dup_id}"})
            continue

        try:
            page_photos, page_dims = fetch_official_page_images(req_url)
            raw_tent, model_used = call_gemini_research(req_item, page_photos, page_dims)
            tent = normalize_tent_record(raw_tent, req_item, model_used, page_photos, page_dims)
            res_path = os.path.join(RESEARCH_DIR, f"{tent['id']}.json")
            with open(res_path, "w", encoding="utf-8") as f:
                json.dump(tent, f, ensure_ascii=False, indent=2)
            sync_mod.add_tent_from_json(res_path)
            existing_by_url[normalize_url_key(req_url)] = tent["id"]
            added_any = True
            ingested.append({"req_id": rid, "tent_id": tent["id"], "title": f"{tent['brand']} {tent['display_name']}"})
            print(f"  ✓ Ingested {tent['brand']} {tent['display_name']} ({tent['size_setup']}, {tent['weight_kg']}kg)")
        except Exception as e:
            print(f"  ✗ Failed to ingest {rid}: {e}", file=sys.stderr)

    with open(out_manifest, "w", encoding="utf-8") as f:
        json.dump(ingested, f, ensure_ascii=False, indent=2)

    if not dry_run and pending and not ingested:
        print("All pending requests failed to ingest; exiting with error so CI reports failure.", file=sys.stderr)
        sys.exit(1)

    if added_any:
        with open(DATA_JSON, "r", encoding="utf-8") as f:
            total = len(json.load(f).get("tents") or [])
        bump_html_version_and_count(total)
        sync_mod.verify_site_data()
        try:
            sync_google_sheet_via_webhook()
        except Exception as e:
            print(f"  [warn] Google Sheet webhook sync failed (web update will still proceed): {e}", file=sys.stderr)


def cmd_mark_done_batch(manifest_path):
    if not os.path.exists(manifest_path):
        print("No manifest file found; nothing to mark done.")
        return
    items = json.load(open(manifest_path, "r", encoding="utf-8"))
    for it in items:
        sync_mod.mark_request_status(it["req_id"], status="done", tent_id=it["tent_id"])


def main():
    parser = argparse.ArgumentParser(description="Unattended Gemini Free Tier auto-ingestor for Tent-compare")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_run = sub.add_parser("run", help="Fetch pending requests, research via Gemini, update repo & Sheet")
    p_run.add_argument("--max", type=int, default=3, help="Max requests per run")
    p_run.add_argument("--dry-run", action="store_true", help="Only inspect pending queue without calling Gemini")
    p_run.add_argument("--manifest", default="/tmp/ingested_requests.json", help="Output JSON manifest of ingested items")

    p_done = sub.add_parser("mark-done-batch", help="Mark ingested requests as done after git push")
    p_done.add_argument("manifest", help="Path to ingested manifest JSON")

    args = parser.parse_args()
    if args.cmd == "run":
        cmd_run(max_items=args.max, dry_run=args.dry_run, out_manifest=args.manifest)
    elif args.cmd == "mark-done-batch":
        cmd_mark_done_batch(args.manifest)


if __name__ == "__main__":
    main()
