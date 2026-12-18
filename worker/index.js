// Cloudflare Worker: tent-compare-api
// Handles server-side official tent URL verification, add-tent request queue,
// and real-time shared pros/cons notes stored in Cloudflare KV (env.TENT_KV).

const ALLOWED_ORIGINS = new Set([
  "https://stewen65-pixel.github.io",
  "http://127.0.0.1:8765",
  "http://localhost:8765",
  "http://127.0.0.1:8000",
  "http://localhost:8000",
  "null",
]);

const BLOCKED_DOMAINS = [
  { match: "youtube.com", reason: "YouTube 影片不是原廠商品頁，請改貼品牌官網的產品頁網址。" },
  { match: "youtu.be", reason: "YouTube 短網址不是原廠商品頁，請改貼品牌官網的產品頁網址。" },
  { match: "facebook.com", reason: "Facebook 貼文不是原廠商品頁，請改貼品牌官網的產品頁網址。" },
  { match: "fb.com", reason: "Facebook 連結不是原廠商品頁，請改貼品牌官網。" },
  { match: "instagram.com", reason: "Instagram 貼文不是原廠商品頁，請改貼品牌官網。" },
  { match: "threads.net", reason: "Threads 貼文不是原廠商品頁，請改貼品牌官網。" },
  { match: "tiktok.com", reason: "TikTok 影片不是原廠商品頁，請改貼品牌官網。" },
  { match: "shopee.tw", reason: "蝦皮為第三方電商賣場，容易有型號誤植，請改貼原廠官網商品頁。" },
  { match: "momoshop.com.tw", reason: "Momo 為電商賣場，請改貼品牌原廠官網商品頁。" },
  { match: "pchome.com.tw", reason: "PChome 為電商賣場，請改貼品牌原廠官網商品頁。" },
  { match: "ruten.com.tw", reason: "露天拍賣不是原廠官網，請改貼品牌原廠商品頁。" },
  { match: "yahoo.com", reason: "Yahoo 購物／拍賣不是原廠官網，請改貼品牌原廠商品頁。" },
  { match: "rakuten.co.jp", reason: "樂天市場為綜合電商，請改貼品牌原廠官網商品頁。" },
  { match: "rakuten.com.tw", reason: "樂天市場為綜合電商，請改貼品牌原廠官網商品頁。" },
  { match: "amazon.", reason: "Amazon 賣場常混列不同尺寸／版本，請改貼品牌原廠官網產品頁。" },
  { match: "mobile01.com", reason: "論壇文章不是原廠商品頁，請改貼原廠官網。" },
  { match: "ptt.cc", reason: "論壇文章不是原廠商品頁，請改貼原廠官網。" },
  { match: "dcard.tw", reason: "論壇文章不是原廠商品頁，請改貼原廠官網。" },
  { match: "pixnet.net", reason: "部落格文章不是原廠商品頁，請改貼原廠官網。" },
  { match: "blogspot.com", reason: "部落格文章不是原廠商品頁，請改貼原廠官網。" },
  { match: "bit.ly", reason: "不接受縮網址，請展開後貼上完整的原廠官網商品頁網址。" },
  { match: "reurl.cc", reason: "不接受縮網址，請展開後貼上完整的原廠官網商品頁網址。" },
  { match: "tinyurl.com", reason: "不接受縮網址，請展開後貼上完整的原廠官網商品頁網址。" },
  { match: "mabuvalley.com", reason: "馬布谷為台灣經銷商，請改貼原廠官網（例如 ZANE ARTS 請貼 zanearts.com/products/...）。" },
  { match: "whowhylife.com", reason: "WhoWhy 為代購網站，請改貼 SABBATICAL / A&F 原廠直營頁 aandfstore.com/products/...。" },
  { match: "vocecurativa.com", reason: "此為第三方代購賣場，請改貼原廠官網商品頁。" },
];

const BARE_PATHS = new Set([
  "",
  "/tw",
  "/jp",
  "/ja",
  "/en",
  "/index.html",
  "/home",
  "/products",
  "/product",
  "/shop",
  "/collections",
]);

const TRACKING_PARAMS = [
  "srsltid",
  "fbclid",
  "gclid",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "ref",
  "spm",
];

const KV_REQUESTS_KEY = "requests:list";
const KV_NOTES_KEY = "notes:all";
const KV_DIGEST_KEY = "digest:state";
const CRON_SCHEDULE_LABEL = "每 5 分鐘自動巡檢一次（有異動立即寫入與通知，無異動每小時更新心跳）";
const DEFAULT_GITHUB_REPO = "stewen65-pixel/Tent-compare";
const MAX_HTML_BYTES = 65536;
const MAX_REQUESTS = 120;
const MAX_NOTES_PER_TENT = 100;

function buildCorsHeaders(request) {
  const origin = request.headers.get("Origin");
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Token, X-Note-Token",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (!origin) {
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildCorsHeaders(request),
    },
  });
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function timingSafeStringEqual(provided, expected) {
  if (!provided || !expected) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(provided))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(expected))),
  ]);
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  const va = new Uint8Array(a);
  const vb = new Uint8Array(b);
  if (va.length !== vb.length) return false;
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

function generateSecureToken(byteLen = 16) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isDisallowedHost(hostname) {
  const h = hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "[::1]" ||
    !h.includes(".")
  ) {
    return true;
  }
  // Block raw IPv4 / IPv6 literals to prevent SSRF
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) {
    return true;
  }
  return false;
}

function normalizeUrlForCompare(urlStr) {
  try {
    const u = new URL(urlStr);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
  } catch {
    return String(urlStr || "").trim().toLowerCase();
  }
}

function validateOfficialUrl(raw) {
  if (!raw || typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "請先貼上原廠官網的帳篷產品頁網址。" };
  }
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: "網址格式不正確，請複製瀏覽器網址列的完整 https:// 網址。" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    return { ok: false, error: "網址必須以 https:// 或 http:// 開頭。" };
  }
  if (isDisallowedHost(u.hostname)) {
    return { ok: false, error: "不支援此網域格式，請輸入公開的品牌原廠官網產品頁網址。" };
  }

  for (const key of TRACKING_PARAMS) {
    u.searchParams.delete(key);
  }
  if (u.protocol === "http:") {
    u.protocol = "https:";
  }

  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  for (const b of BLOCKED_DOMAINS) {
    if (
      host === b.match ||
      host.endsWith("." + b.match) ||
      (b.match.endsWith(".") && host.includes(b.match))
    ) {
      return { ok: false, error: `無法接受此網域（${host}）：${b.reason}` };
    }
  }

  const pathClean = u.pathname.replace(/\/+$/, "").toLowerCase();
  if (BARE_PATHS.has(pathClean) && !u.search) {
    return {
      ok: false,
      error: `這是品牌首頁或分類頁（${u.href}），無法判定你要新增哪一頂帳篷。請點進該頂帳篷的「單一產品介紹頁」後再複製網址。`,
    };
  }

  return { ok: true, cleanUrl: u.href, host };
}

function decodeHtmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function extractMetaTag(html, attrName, attrValue) {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`,
      "i"
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["'][^>]*>`,
      "i"
    ),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) return decodeHtmlEntities(m[1]);
  }
  return "";
}

function extractCanonical(html, baseUrl) {
  const patterns = [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["'][^>]*>/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) {
      try {
        return new URL(decodeHtmlEntities(m[1]), baseUrl).href;
      } catch {
        return "";
      }
    }
  }
  return "";
}

async function readBoundedHead(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let html = "";
  try {
    while (totalBytes < MAX_HTML_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
    html += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  return html;
}

async function handleVerify(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(request, { ok: false, error: "請求格式錯誤（需要 JSON）。" }, 400);
  }

  const check = validateOfficialUrl(body?.url);
  if (!check.ok) {
    return jsonResponse(request, { ok: false, error: check.error }, 400);
  }

  const result = {
    ok: true,
    cleanUrl: check.cleanUrl,
    canonicalUrl: check.cleanUrl,
    host: check.host,
    title: "",
    description: "",
    image: "",
    previewOk: false,
    statusCode: null,
  };

  try {
    const resp = await fetch(check.cleanUrl, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.7",
      },
      signal: AbortSignal.timeout(8000),
    });

    result.statusCode = resp.status;
    const finalUrl = resp.url || check.cleanUrl;
    const finalCheck = validateOfficialUrl(finalUrl);
    if (!finalCheck.ok) {
      await resp.body?.cancel().catch(() => {});
      return jsonResponse(
        request,
        { ok: false, error: `此網址重新導向至無法接受的頁面：${finalCheck.error}` },
        400
      );
    }

    const contentType = (resp.headers.get("Content-Type") || "").toLowerCase();
    if (resp.ok && (contentType.includes("text/html") || contentType.includes("application/xhtml"))) {
      const html = await readBoundedHead(resp);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const rawTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]) : "";
      const ogTitle = extractMetaTag(html, "property", "og:title");
      const title = ogTitle || rawTitle;

      const isBotWall =
        /just a moment|attention required|access denied|403 forbidden|404 not found|page not found|verify you are human/i.test(
          title
        );

      if (title && !isBotWall) {
        const desc =
          extractMetaTag(html, "property", "og:description") ||
          extractMetaTag(html, "name", "description");
        const rawImg =
          extractMetaTag(html, "property", "og:image") ||
          extractMetaTag(html, "name", "twitter:image");
        let image = "";
        if (rawImg) {
          try {
            image = new URL(rawImg, finalUrl).href;
          } catch {
            image = "";
          }
        }
        const canonical = extractCanonical(html, finalUrl);
        if (canonical) {
          const canCheck = validateOfficialUrl(canonical);
          result.canonicalUrl = canCheck.ok ? canCheck.cleanUrl : finalCheck.cleanUrl;
        } else {
          result.canonicalUrl = finalCheck.cleanUrl;
        }
        result.host = finalCheck.host;
        result.title = title.slice(0, 200);
        result.description = desc.slice(0, 400);
        result.image = image;
        result.previewOk = true;
      }
    } else {
      await resp.body?.cancel().catch(() => {});
    }
  } catch (err) {
    console.log(
      JSON.stringify({
        message: "verify_fetch_fallback",
        host: check.host,
        error: err instanceof Error ? err.message : String(err),
      })
    );
  }

  return jsonResponse(request, result, 200);
}

async function readRequests(env) {
  const list = await env.TENT_KV.get(KV_REQUESTS_KEY, "json");
  return Array.isArray(list) ? list : [];
}

async function handleGetRequests(request, env) {
  const url = new URL(request.url);
  const statusFilter = (url.searchParams.get("status") || "all").toLowerCase();
  let list = await readRequests(env);
  if (statusFilter === "pending" || statusFilter === "done" || statusFilter === "rejected") {
    list = list.filter((r) => r.status === statusFilter);
  }
  return jsonResponse(request, { ok: true, requests: list }, 200);
}

async function handlePostRequest(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(request, { ok: false, error: "請求格式錯誤（需要 JSON）。" }, 400);
  }

  if (body?.confirmed !== true) {
    return jsonResponse(
      request,
      { ok: false, error: "送出前必須先勾選確認原廠頁面與目標帳篷一致。" },
      400
    );
  }

  const submitter = String(body?.submitter || "").trim().slice(0, 40);
  if (!submitter) {
    return jsonResponse(request, { ok: false, error: "請填寫推薦人暱稱（必填）。" }, 400);
  }

  const check = validateOfficialUrl(body?.official_url);
  if (!check.ok) {
    return jsonResponse(request, { ok: false, error: check.error }, 400);
  }

  const list = await readRequests(env);
  const norm = normalizeUrlForCompare(check.cleanUrl);
  const existing = list.find(
    (r) => r.status === "pending" && normalizeUrlForCompare(r.official_url) === norm
  );
  if (existing) {
    return jsonResponse(
      request,
      {
        ok: false,
        error: `此原廠產品頁已在待收錄清單中（由 ${existing.submitter} 提交），不需重複送出！`,
        existing,
      },
      409
    );
  }

  const record = {
    id: `req_${crypto.randomUUID().slice(0, 12)}`,
    status: "pending",
    official_url: check.cleanUrl,
    official_title: String(body?.official_title || "").trim().slice(0, 200) || null,
    official_image: String(body?.official_image || "").trim().slice(0, 500) || null,
    host: check.host,
    brand_hint: String(body?.brand_hint || check.host).trim().slice(0, 80),
    submitter,
    tw_price_note: String(body?.tw_price_note || "").trim().slice(0, 80) || "",
    pros: String(body?.pros || "").trim().slice(0, 500) || "",
    cons: String(body?.cons || "").trim().slice(0, 500) || "",
    submitted_at: new Date().toISOString(),
  };

  const next = [record, ...list].slice(0, MAX_REQUESTS);
  await env.TENT_KV.put(KV_REQUESTS_KEY, JSON.stringify(next));

  console.log(
    JSON.stringify({
      message: "tent_request_created",
      id: record.id,
      host: record.host,
      submitter: record.submitter,
    })
  );

  return jsonResponse(request, { ok: true, request: record }, 201);
}

async function isAdmin(request, env) {
  const token = request.headers.get("X-Admin-Token") || "";
  return timingSafeStringEqual(token, env.ADMIN_TOKEN || "");
}

async function handlePatchRequest(request, env, reqId) {
  if (!(await isAdmin(request, env))) {
    return jsonResponse(request, { ok: false, error: "Unauthorized" }, 401);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(request, { ok: false, error: "Invalid JSON" }, 400);
  }

  const list = await readRequests(env);
  const idx = list.findIndex((r) => r.id === reqId);
  if (idx < 0) {
    return jsonResponse(request, { ok: false, error: "Request not found" }, 404);
  }

  const allowedStatuses = new Set(["pending", "done", "rejected"]);
  if (body.status && allowedStatuses.has(body.status)) {
    list[idx].status = body.status;
  }
  if (typeof body.tent_id === "string") {
    list[idx].tent_id = body.tent_id.trim().slice(0, 80);
  }
  if (typeof body.admin_note === "string") {
    list[idx].admin_note = body.admin_note.trim().slice(0, 200);
  }
  list[idx].updated_at = new Date().toISOString();

  await env.TENT_KV.put(KV_REQUESTS_KEY, JSON.stringify(list));
  return jsonResponse(request, { ok: true, request: list[idx] }, 200);
}

async function handleDeleteRequest(request, env, reqId) {
  if (!(await isAdmin(request, env))) {
    return jsonResponse(request, { ok: false, error: "Unauthorized" }, 401);
  }
  const list = await readRequests(env);
  const next = list.filter((r) => r.id !== reqId);
  if (next.length === list.length) {
    return jsonResponse(request, { ok: false, error: "Request not found" }, 404);
  }
  await env.TENT_KV.put(KV_REQUESTS_KEY, JSON.stringify(next));
  return jsonResponse(request, { ok: true, deleted: reqId }, 200);
}

async function readNotesMap(env) {
  const data = await env.TENT_KV.get(KV_NOTES_KEY, "json");
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

function sanitizeNote(note) {
  return {
    id: note.id,
    type: note.type,
    author: note.author,
    text: note.text,
    created_at: note.created_at,
  };
}

async function handleGetNotes(request, env) {
  const raw = await readNotesMap(env);
  const sanitized = {};
  for (const [tentId, arr] of Object.entries(raw)) {
    if (Array.isArray(arr) && arr.length > 0) {
      sanitized[tentId] = arr.map(sanitizeNote);
    }
  }
  return jsonResponse(request, { ok: true, notes: sanitized }, 200);
}

async function handlePostNote(request, env, tentId) {
  if (!/^[a-z0-9-]{2,64}$/i.test(tentId)) {
    return jsonResponse(request, { ok: false, error: "Invalid tent ID" }, 400);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(request, { ok: false, error: "請求格式錯誤（需要 JSON）。" }, 400);
  }

  const type = body?.type === "con" ? "con" : body?.type === "pro" ? "pro" : null;
  const author = String(body?.author || "").trim().slice(0, 24);
  const text = String(body?.text || "").trim().slice(0, 200);

  if (!type || !author || !text) {
    return jsonResponse(
      request,
      { ok: false, error: "請填寫分類（優點/缺點）、暱稱與筆記內容。" },
      400
    );
  }

  const allNotes = await readNotesMap(env);
  if (!Array.isArray(allNotes[tentId])) {
    allNotes[tentId] = [];
  }

  const deleteToken = generateSecureToken(16);
  const deleteTokenHash = await sha256Hex(deleteToken);

  const stored = {
    id: `n_${crypto.randomUUID().slice(0, 12)}`,
    type,
    author,
    text,
    created_at: new Date().toISOString(),
    delete_token_hash: deleteTokenHash,
  };

  allNotes[tentId].push(stored);
  if (allNotes[tentId].length > MAX_NOTES_PER_TENT) {
    allNotes[tentId] = allNotes[tentId].slice(-MAX_NOTES_PER_TENT);
  }

  await env.TENT_KV.put(KV_NOTES_KEY, JSON.stringify(allNotes));

  console.log(
    JSON.stringify({
      message: "tent_note_created",
      tentId,
      noteId: stored.id,
      type,
      author,
    })
  );

  return jsonResponse(
    request,
    { ok: true, note: sanitizeNote(stored), deleteToken },
    201
  );
}

async function handleDeleteNote(request, env, tentId, noteId) {
  const allNotes = await readNotesMap(env);
  const list = Array.isArray(allNotes[tentId]) ? allNotes[tentId] : [];
  const target = list.find((n) => n.id === noteId);
  if (!target) {
    return jsonResponse(request, { ok: false, error: "Note not found" }, 404);
  }

  const adminOk = await isAdmin(request, env);
  let ownerOk = false;
  if (!adminOk && target.delete_token_hash) {
    const providedToken = request.headers.get("X-Note-Token") || "";
    if (providedToken) {
      const providedHash = await sha256Hex(providedToken);
      ownerOk = await timingSafeStringEqual(providedHash, target.delete_token_hash);
    }
  }

  if (!adminOk && !ownerOk) {
    return jsonResponse(request, { ok: false, error: "只能刪除自己送出的筆記。" }, 403);
  }

  allNotes[tentId] = list.filter((n) => n.id !== noteId);
  if (allNotes[tentId].length === 0) {
    delete allNotes[tentId];
  }
  await env.TENT_KV.put(KV_NOTES_KEY, JSON.stringify(allNotes));

  return jsonResponse(request, { ok: true, deleted: noteId }, 200);
}

// ---------- 24/7 Scheduled Patrol (Cloudflare Cron Trigger) ----------
async function readDigestState(env) {
  const data = await env.TENT_KV.get(KV_DIGEST_KEY, "json");
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return {
      last_checked_at: data.last_checked_at || null,
      last_trigger: data.last_trigger || null,
      last_pending_count: Number(data.last_pending_count || 0),
      last_notes_count: Number(data.last_notes_count || 0),
      last_pending_sig: String(data.last_pending_sig || ""),
      last_notes_sig: String(data.last_notes_sig || ""),
      last_new_requests: Number(data.last_new_requests || 0),
      last_new_notes: Number(data.last_new_notes || 0),
      notified_request_ids: Array.isArray(data.notified_request_ids) ? data.notified_request_ids : [],
      notified_note_ids: Array.isArray(data.notified_note_ids) ? data.notified_note_ids : [],
      last_notify_channels: Array.isArray(data.last_notify_channels) ? data.last_notify_channels : [],
    };
  }
  return {
    last_checked_at: null,
    last_trigger: null,
    last_pending_count: 0,
    last_notes_count: 0,
    last_pending_sig: "",
    last_notes_sig: "",
    last_new_requests: 0,
    last_new_notes: 0,
    notified_request_ids: [],
    notified_note_ids: [],
    last_notify_channels: [],
  };
}

function flattenNotes(notesMap) {
  const flat = [];
  for (const [tentId, arr] of Object.entries(notesMap || {})) {
    if (!Array.isArray(arr)) continue;
    for (const n of arr) {
      flat.push({
        id: n.id,
        tent_id: tentId,
        type: n.type,
        author: n.author,
        text: n.text,
        created_at: n.created_at,
      });
    }
  }
  return flat;
}

async function createGithubIssueForRequest(env, reqItem) {
  const token = String(env.GITHUB_TOKEN || "").trim();
  if (!token) return { sent: false, reason: "no_token" };

  const repo = String(env.GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
  const title = `[新增帳篷] ${(reqItem.official_title || reqItem.brand_hint || reqItem.official_url || reqItem.id).slice(0, 72)}`;
  const body = [
    "### 24 小時雲端巡檢偵測到新帳篷申請",
    `- **申請編號**：\`${reqItem.id}\``,
    `- **推薦人**：${reqItem.submitter || "匿名"}`,
    `- **原廠產品頁網址**：${reqItem.official_url || "—"}`,
    `- **官方標題**：${reqItem.official_title || "—"}`,
    reqItem.tw_price_note ? `- **台灣參考售價**：${reqItem.tw_price_note}` : null,
    reqItem.pros ? `- **優點／想比較原因**：${reqItem.pros}` : null,
    reqItem.cons ? `- **疑問／擔心缺點**：${reqItem.cons}` : null,
    `- **提交時間**：${reqItem.submitted_at || "—"}`,
    "",
    "打開 Antigravity 雲端專案「帳篷候選清單」說一聲「幫我收錄待加入帳篷」，即可依原廠官網查證規格與尺寸圖並同步更新 Google Sheet 與網頁。",
  ]
    .filter(Boolean)
    .join("\n");

  const resp = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "tent-compare-api-worker",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({
      title,
      body,
      labels: ["tent-request"],
    }),
    signal: AbortSignal.timeout(8000),
  });
  return { sent: resp.ok, status: resp.status };
}

async function sendWebhookAlert(env, summaryText, details) {
  const webhookUrl = String(env.NOTIFY_WEBHOOK_URL || "").trim();
  if (!webhookUrl || !/^https:\/\//i.test(webhookUrl)) {
    return { sent: false, reason: "no_webhook" };
  }

  let headers = { "Content-Type": "application/json" };
  let body;
  if (/discord(?:app)?\.com\/api\/webhooks\//i.test(webhookUrl)) {
    body = JSON.stringify({ content: summaryText.slice(0, 1900) });
  } else if (/hooks\.slack\.com\//i.test(webhookUrl)) {
    body = JSON.stringify({ text: summaryText.slice(0, 3000) });
  } else if (/ntfy\.sh\//i.test(webhookUrl)) {
    headers = {
      "Content-Type": "text/plain; charset=utf-8",
      Title: "Tent-compare: New candidate data",
      Tags: "tent,bell",
    };
    body = summaryText;
  } else {
    body = JSON.stringify({ text: summaryText, ...details });
  }

  const resp = await fetch(webhookUrl, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(8000),
  });
  return { sent: resp.ok, status: resp.status };
}

async function runScheduledCheck(env, { trigger = "cron", force = false } = {}) {
  const [requests, notesMap, prevState] = await Promise.all([
    readRequests(env),
    readNotesMap(env),
    readDigestState(env),
  ]);

  const pending = requests.filter((r) => r.status === "pending");
  const allNotes = flattenNotes(notesMap);
  const notifiedReqSet = new Set(prevState.notified_request_ids);
  const notifiedNoteSet = new Set(prevState.notified_note_ids);

  const newRequests = pending.filter((r) => !notifiedReqSet.has(r.id));
  const newNotes = allNotes.filter((n) => !notifiedNoteSet.has(n.id));
  const channelsUsed = [];

  const shouldNotify = newRequests.length > 0 || newNotes.length > 0 || (force && pending.length > 0);
  if (shouldNotify) {
    const reqsToReport = newRequests.length > 0 ? newRequests : pending;

    if (env.GITHUB_TOKEN && newRequests.length > 0) {
      let ghOkCount = 0;
      for (const reqItem of newRequests.slice(0, 5)) {
        try {
          const r = await createGithubIssueForRequest(env, reqItem);
          if (r.sent) {
            ghOkCount += 1;
            notifiedReqSet.add(reqItem.id);
          }
        } catch (_) {}
      }
      if (ghOkCount > 0) channelsUsed.push(`github_issue(${ghOkCount})`);
    }

    if (env.NOTIFY_WEBHOOK_URL) {
      const lines = [
        `🏕️ 帳篷候選清單定時巡檢：目前共 ${pending.length} 筆待收錄帳篷（本次新增 ${newRequests.length} 筆申請、${newNotes.length} 則筆記）`,
      ];
      for (const r of reqsToReport.slice(0, 5)) {
        lines.push(`• [待收錄] ${r.official_title || r.brand_hint || r.host}（推薦人：${r.submitter || "匿名"}）${r.official_url}`);
      }
      for (const n of newNotes.slice(0, 5)) {
        lines.push(`• [${n.type === "pro" ? "優點" : "缺點"}筆記] ${n.tent_id}｜${n.author}：${n.text}`);
      }
      lines.push("👉 查看待收錄清單：https://stewen65-pixel.github.io/Tent-compare/add.html#pending-section");

      try {
        const wRes = await sendWebhookAlert(env, lines.join("\n"), {
          pending_count: pending.length,
          new_requests: newRequests,
          new_notes: newNotes,
        });
        if (wRes.sent) {
          channelsUsed.push("webhook");
          newRequests.forEach((r) => notifiedReqSet.add(r.id));
          newNotes.forEach((n) => notifiedNoteSet.add(n.id));
        }
      } catch (_) {}
    }
  }

  const pendingSig = pending.map((r) => r.id).join(",");
  const notesSig = `${allNotes.length}:${allNotes.map((n) => n.id).sort().join(",")}`;
  const prevMs = prevState.last_checked_at ? Date.parse(prevState.last_checked_at) : 0;
  const elapsedMs = Number.isFinite(prevMs) && prevMs > 0 ? Date.now() - prevMs : Infinity;
  const heartbeatDue = elapsedMs >= 55 * 60 * 1000;
  const stateChanged =
    !prevState.last_checked_at ||
    pending.length !== prevState.last_pending_count ||
    allNotes.length !== prevState.last_notes_count ||
    pendingSig !== (prevState.last_pending_sig || "") ||
    notesSig !== (prevState.last_notes_sig || "") ||
    channelsUsed.length > 0;
  const shouldPersist = force || trigger === "manual" || stateChanged || heartbeatDue;

  const nextState = {
    last_checked_at: shouldPersist ? new Date().toISOString() : prevState.last_checked_at,
    last_trigger: shouldPersist ? trigger : prevState.last_trigger,
    last_pending_count: pending.length,
    last_notes_count: allNotes.length,
    last_pending_sig: pendingSig,
    last_notes_sig: notesSig,
    last_new_requests: newRequests.length,
    last_new_notes: newNotes.length,
    notified_request_ids: Array.from(notifiedReqSet).slice(-300),
    notified_note_ids: Array.from(notifiedNoteSet).slice(-300),
    last_notify_channels: channelsUsed.length > 0 ? channelsUsed : prevState.last_notify_channels,
  };

  if (shouldPersist) {
    await env.TENT_KV.put(KV_DIGEST_KEY, JSON.stringify(nextState));
  }

  console.log(
    JSON.stringify({
      message: "scheduled_patrol_complete",
      trigger,
      persisted: shouldPersist,
      pending_count: pending.length,
      total_notes_count: allNotes.length,
      new_requests: newRequests.length,
      new_notes: newNotes.length,
      channels: channelsUsed,
    })
  );

  return {
    ok: true,
    persisted: shouldPersist,
    pending_count: pending.length,
    total_notes_count: allNotes.length,
    new_requests_count: newRequests.length,
    new_notes_count: newNotes.length,
    notified_channels: channelsUsed,
    digest: nextState,
  };
}

async function handleGetDigest(request, env) {
  const [requests, notesMap, digestState] = await Promise.all([
    readRequests(env),
    readNotesMap(env),
    readDigestState(env),
  ]);
  const pending = requests.filter((r) => r.status === "pending");
  const allNotes = flattenNotes(notesMap);
  return jsonResponse(
    request,
    {
      ok: true,
      service: "tent-compare-api",
      cron_schedule: CRON_SCHEDULE_LABEL,
      pending_count: pending.length,
      total_requests_count: requests.length,
      total_notes_count: allNotes.length,
      recent_pending: pending.slice(0, 10).map((r) => ({
        id: r.id,
        title: r.official_title || r.brand_hint || r.host,
        official_url: r.official_url,
        submitter: r.submitter,
        tw_price_note: r.tw_price_note || "",
        submitted_at: r.submitted_at,
      })),
      channels_configured: {
        github_issue_alert: Boolean(env.GITHUB_TOKEN),
        webhook_alert: Boolean(env.NOTIFY_WEBHOOK_URL),
      },
      digest: {
        last_checked_at: digestState.last_checked_at,
        last_trigger: digestState.last_trigger,
        last_pending_count: digestState.last_pending_count,
        last_notes_count: digestState.last_notes_count,
        last_new_requests: digestState.last_new_requests,
        last_new_notes: digestState.last_new_notes,
        last_notify_channels: digestState.last_notify_channels,
      },
    },
    200
  );
}

async function handleManualCronRun(request, env) {
  if (!(await isAdmin(request, env))) {
    return jsonResponse(request, { ok: false, error: "Unauthorized" }, 401);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {}
  const result = await runScheduledCheck(env, { trigger: "manual", force: Boolean(body?.force) });
  return jsonResponse(request, result, 200);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (request.method === "GET" && (path === "/" || path === "/api/health")) {
        return jsonResponse(request, { ok: true, service: "tent-compare-api", cron_schedule: CRON_SCHEDULE_LABEL }, 200);
      }

      if (request.method === "GET" && path === "/api/digest") {
        return await handleGetDigest(request, env);
      }

      if (request.method === "POST" && path === "/api/cron/run") {
        return await handleManualCronRun(request, env);
      }

      if (request.method === "POST" && path === "/api/verify") {
        return await handleVerify(request);
      }

      if (request.method === "GET" && path === "/api/requests") {
        return await handleGetRequests(request, env);
      }

      if (request.method === "POST" && path === "/api/requests") {
        return await handlePostRequest(request, env);
      }

      const reqMatch = path.match(/^\/api\/requests\/([a-zA-Z0-9_-]+)$/);
      if (reqMatch) {
        if (request.method === "PATCH") {
          return await handlePatchRequest(request, env, reqMatch[1]);
        }
        if (request.method === "DELETE") {
          return await handleDeleteRequest(request, env, reqMatch[1]);
        }
      }

      if (request.method === "GET" && path === "/api/notes") {
        return await handleGetNotes(request, env);
      }

      const notePostMatch = path.match(/^\/api\/notes\/([a-zA-Z0-9_-]+)$/);
      if (notePostMatch && request.method === "POST") {
        return await handlePostNote(request, env, decodeURIComponent(notePostMatch[1]));
      }

      const noteDelMatch = path.match(/^\/api\/notes\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)$/);
      if (noteDelMatch && request.method === "DELETE") {
        return await handleDeleteNote(
          request,
          env,
          decodeURIComponent(noteDelMatch[1]),
          decodeURIComponent(noteDelMatch[2])
        );
      }

      return jsonResponse(request, { ok: false, error: "Not found" }, 404);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "unhandled_error",
          path,
          method: request.method,
          error: error instanceof Error ? error.message : String(error),
        })
      );
      return jsonResponse(request, { ok: false, error: "伺服器發生暫時性錯誤，請稍後再試。" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledCheck(env, { trigger: event?.cron || "cron", force: false }));
  },
};
