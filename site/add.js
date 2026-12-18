(() => {
  "use strict";

  const API_BASE = "https://tent-compare-api.stewen65.workers.dev";
  const STORAGE_NICKNAME = "tent_user_nickname_v1";

  // Recognized official tent brand & official regional store domains
  const OFFICIAL_BRANDS = [
    { name: "Snow Peak (日本)", domain: "ec.snowpeak.co.jp", url: "https://ec.snowpeak.co.jp/" },
    { name: "Snow Peak (台灣)", domain: "ec.snowpeak.com.tw", url: "https://ec.snowpeak.com.tw/" },
    { name: "Snow Peak (Global)", domain: "snowpeak.co.jp", url: "https://www.snowpeak.co.jp/" },
    { name: "ZANE ARTS", domain: "zanearts.com", url: "https://zanearts.com/products" },
    { name: "SABBATICAL / A&F 直營", domain: "aandfstore.com", url: "https://aandfstore.com/" },
    { name: "SABBATICAL 品牌官網", domain: "sabbatical.jp", url: "https://sabbatical.jp/" },
    { name: "RATEL WORKS", domain: "ratelworks.jp", url: "https://ratelworks.jp/" },
    { name: "TiiTENT（台灣直營）", domain: "truvii.com.tw", url: "https://www.truvii.com.tw/" },
    { name: "TiiTENT（官網）", domain: "tiitent.com", url: "https://tiitent.com/" },
    { name: "tent-Mark DESIGNS", domain: "tent-mark.com", url: "https://www.tent-mark.com/" },
    { name: "VISIONPEAKS (台灣)", domain: "visionpeaks.com.tw", url: "https://www.visionpeaks.com.tw/" },
    { name: "Alpen / VISIONPEAKS (日本)", domain: "store.alpen-group.jp", url: "https://store.alpen-group.jp/" },
    { name: "DOD (日本)", domain: "dod.camp", url: "https://www.dod.camp/" },
    { name: "ogawa (小川)", domain: "store-campal.co.jp", url: "https://www.store-campal.co.jp/" },
    { name: "Coleman (日本)", domain: "ec.coleman.co.jp", url: "https://ec.coleman.co.jp/" },
    { name: "Coleman (台灣)", domain: "coleman.com.tw", url: "https://www.coleman.com.tw/" },
    { name: "TOKYO CRAFTS", domain: "tokyocrafts.jp", url: "https://tokyocrafts.jp/" },
    { name: "MURACO", domain: "muracodesigns.com", url: "https://muracodesigns.com/" },
    { name: "WAQ", domain: "waq-online.com", url: "https://waq-online.com/" },
    { name: "VENTLAX", domain: "ventlax.co.jp", url: "https://ventlax.co.jp/" },
    { name: "Nordisk", domain: "nordisk.eu", url: "https://nordisk.eu/" },
    { name: "MSR", domain: "msrgear.com", url: "https://www.msrgear.com/" },
    { name: "Hilleberg", domain: "hilleberg.com", url: "https://hilleberg.com/" },
    { name: "Helinox", domain: "helinox.com", url: "https://helinox.com/" },
    { name: "Minimal Works", domain: "minimalworks.co.kr", url: "https://www.minimalworks.co.kr/" },
    { name: "POMOLY", domain: "pomoly.com", url: "https://www.pomoly.com/" },
    { name: "POMOLY (日本)", domain: "pomolygears.com", url: "https://www.pomolygears.com/" },
    { name: "LOGOS", domain: "logos.ne.jp", url: "https://www.logos.ne.jp/" },
    { name: "mont-bell", domain: "montbell.jp", url: "https://webshop.montbell.jp/" },
    { name: "CAPTAIN STAG", domain: "captainstag.net", url: "https://www.captainstag.net/" },
    { name: "Naturehike", domain: "naturehike.com", url: "https://www.naturehike.com/" },
    { name: "NEMO", domain: "nemoequipment.com", url: "https://www.nemoequipment.com/" },
    { name: "Big Agnes", domain: "bigagnes.com", url: "https://www.bigagnes.com/" },
    { name: "Kodiak Canvas", domain: "kodiakcanvas.com", url: "https://kodiakcanvas.com/" },
    { name: "Springbar", domain: "springbar.com", url: "https://springbar.com/" },
    { name: "Locus Gear", domain: "locusgear.com", url: "https://locusgear.com/" },
    { name: "Seek Outside", domain: "seekoutside.com", url: "https://seekoutside.com/" },
    { name: "Helsport", domain: "helsport.com", url: "https://www.helsport.com/" },
    { name: "Robens", domain: "robens.de", url: "https://www.robens.de/" },
    { name: "Heimplanet", domain: "heimplanet.com", url: "https://en.heimplanet.com/" },
    { name: "Decathlon (迪卡儂)", domain: "decathlon.tw", url: "https://www.decathlon.tw/" },
  ];

  // Strictly blocked non-official domains (social media, video, marketplaces, blogs, shortlinks, third-party dealers)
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
    { match: "amazon.", reason: "Amazon 賣場常混列不同尺寸／版本，請改貼品牌原廠官網產品頁（若該品牌官網完全封鎖，請聯絡版主手動收錄）。" },
    { match: "mobile01.com", reason: "論壇文章不是原廠商品頁，請改貼原廠官網。" },
    { match: "ptt.cc", reason: "論壇文章不是原廠商品頁，請改貼原廠官網。" },
    { match: "dcard.tw", reason: "論壇文章不是原廠商品頁，請改貼原廠官網。" },
    { match: "pixnet.net", reason: "部落格文章不是原廠商品頁，請改貼原廠官網。" },
    { match: "blogspot.com", reason: "部落格文章不是原廠商品頁，請改貼原廠官網。" },
    { match: "bit.ly", reason: "不接受縮網址，請展開後貼上完整的原廠官網商品頁網址。" },
    { match: "reurl.cc", reason: "不接受縮網址，請展開後貼上完整的原廠官網商品頁網址。" },
    { match: "tinyurl.com", reason: "不接受縮網址，請展開後貼上完整的原廠官網商品頁網址。" },
    { match: "mabuvalley.com", reason: "馬布谷為台灣經銷商，請改貼原廠官網（例如 ZANE ARTS 請貼 zanearts.com/products/...）。" },
    { match: "whowhylife.com", reason: "WhoWhy 為代購網站（先前曾出現停售舊款或尺寸差異），請改貼 SABBATICAL / A&F 原廠直營頁 aandfstore.com/products/...。" },
    { match: "vocecurativa.com", reason: "此為第三方代購賣場，請改貼原廠官網商品頁。" },
  ];

  const $ = (s) => document.querySelector(s);

  const state = {
    tents: [],
    verified: null,
    submitting: false,
  };

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showAlert(el, type, html) {
    el.className = `alert-box show alert-${type}`;
    el.innerHTML = html;
  }

  function clearAlert(el) {
    el.className = "alert-box";
    el.innerHTML = "";
  }

  function normalizeForCompare(urlStr) {
    try {
      const u = new URL(urlStr);
      return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase();
    } catch {
      return String(urlStr || "").trim().toLowerCase();
    }
  }

  function cleanUrl(raw) {
    const u = new URL(raw.trim());
    if (!["http:", "https:"].includes(u.protocol)) {
      throw new Error("網址必須以 https:// 或 http:// 開頭。");
    }
    const tracking = ["srsltid", "fbclid", "gclid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref", "spm"];
    tracking.forEach((k) => u.searchParams.delete(k));
    if (u.protocol === "http:") u.protocol = "https:";
    return u;
  }

  function matchBrand(host) {
    return OFFICIAL_BRANDS.find((b) => host === b.domain || host.endsWith("." + b.domain)) || null;
  }

  function validateOfficialUrl(raw) {
    if (!raw || !raw.trim()) {
      return { ok: false, error: "請先貼上原廠官網的帳篷產品頁網址。" };
    }
    let u;
    try {
      u = cleanUrl(raw);
    } catch {
      return { ok: false, error: "網址格式不正確，請複製瀏覽器網址列的完整 https:// 網址。" };
    }

    const host = u.hostname.toLowerCase().replace(/^www\./, "");

    for (const b of BLOCKED_DOMAINS) {
      if (host === b.match || host.endsWith("." + b.match) || (b.match.endsWith(".") && host.includes(b.match))) {
        return { ok: false, error: `<strong>無法接受此網域（${esc(host)}）</strong>：${esc(b.reason)}` };
      }
    }

    const pathClean = u.pathname.replace(/\/+$/, "");
    const barePaths = ["", "/tw", "/jp", "/ja", "/en", "/index.html", "/home", "/products", "/product", "/shop", "/collections"];
    if (barePaths.includes(pathClean.toLowerCase()) && !u.search) {
      return {
        ok: false,
        error: `<strong>這是品牌首頁或分類頁（${esc(u.href)}）</strong>，無法判定你要新增哪一頂帳篷。請點進該頂帳篷的「單一產品介紹頁」後再複製網址。`,
      };
    }

    const brandMatch = matchBrand(host);

    let extraHint = "";
    if (host === "sabbatical.jp" || host.endsWith(".sabbatical.jp")) {
      extraHint = "提示：sabbatical.jp 常啟用驗證而無法自動抓取縮圖，你也可以直接貼原廠母公司 A&F 直營商品頁（aandfstore.com/products/...），驗證會更完整！";
    }

    return {
      ok: true,
      urlObj: u,
      cleanUrl: u.href,
      host,
      brandMatch,
      extraHint,
    };
  }

  function findDuplicate(urlStr, pageTitle) {
    const norm = normalizeForCompare(urlStr);
    const titleLow = (pageTitle || "").toLowerCase();
    for (const t of state.tents) {
      if (t.official_url && normalizeForCompare(t.official_url) === norm) return t;
      if (t.ref_url && normalizeForCompare(t.ref_url) === norm) return t;
      const code = (t.model_code || "").split("（")[0].trim().toLowerCase();
      if (code.length >= 5 && (norm.includes(code) || (titleLow && titleLow.includes(code)))) {
        return t;
      }
    }
    return null;
  }

  function setLocked(stepId, locked) {
    $(`#${stepId}`).classList.toggle("is-locked", locked);
  }

  function resetAfterStep1() {
    state.verified = null;
    $("#confirm-official-cb").checked = false;
    $("#confirm-official-cb").disabled = true;
    $("#confirm-label").classList.remove("checked");
    $("#submit-request-btn").disabled = true;
    $("#copy-request-btn").disabled = true;
    setLocked("step-2", true);
    setLocked("step-3", true);
    clearAlert($("#dup-alert"));
    clearAlert($("#submit-feedback"));
  }

  async function fetchPreviewFromWorker(cleanUrlStr) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(`${API_BASE}/api/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: cleanUrlStr }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { rejected: true, error: data?.error || `驗證失敗（HTTP ${res.status}）` };
      }
      return { rejected: false, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchPreviewFromMicrolink(cleanUrlStr) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(cleanUrlStr)}`, {
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = await res.json();
      if (json.status === "success" && json.data && json.data.title) {
        const title = String(json.data.title).trim();
        const isBotWall = /just a moment|attention required|access denied|403 forbidden|404 not found|page not found/i.test(title);
        if (!isBotWall) {
          return {
            title,
            description: json.data.description || "",
            image: json.data.image?.url || json.data.logo?.url || "",
            canonicalUrl: json.data.url || cleanUrlStr,
            previewOk: true,
          };
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleVerify() {
    resetAfterStep1();
    clearAlert($("#submit-result-banner"));
    const raw = $("#official-url-input").value;
    const check = validateOfficialUrl(raw);
    const alertEl = $("#url-alert");

    if (!check.ok) {
      showAlert(alertEl, "error", check.error);
      return;
    }

    $("#official-url-input").value = check.cleanUrl;
    if (check.extraHint) {
      showAlert(alertEl, "warn", check.extraHint);
    } else {
      clearAlert(alertEl);
    }

    const btn = $("#verify-url-btn");
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "讀取原廠頁面中...";

    let meta = {
      title: "",
      description: "",
      image: "",
      canonicalUrl: check.cleanUrl,
      host: check.host,
      previewOk: false,
    };

    try {
      const wRes = await fetchPreviewFromWorker(check.cleanUrl);
      if (wRes.rejected) {
        showAlert(alertEl, "error", esc(wRes.error));
        return;
      }
      if (wRes.data && wRes.data.ok) {
        meta = {
          title: wRes.data.title || "",
          description: wRes.data.description || "",
          image: wRes.data.image || "",
          canonicalUrl: wRes.data.canonicalUrl || check.cleanUrl,
          host: wRes.data.host || check.host,
          previewOk: !!wRes.data.previewOk,
        };
      }
      if (!meta.previewOk) {
        const fb = await fetchPreviewFromMicrolink(check.cleanUrl);
        if (fb && fb.previewOk) {
          meta = { ...meta, ...fb };
        }
      }
    } catch {
      const fb = await fetchPreviewFromMicrolink(check.cleanUrl);
      if (fb && fb.previewOk) {
        meta = { ...meta, ...fb };
      }
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }

    const dup = findDuplicate(meta.canonicalUrl, meta.title);
    const finalBrand = matchBrand(meta.host) || check.brandMatch;
    state.verified = {
      cleanUrl: check.cleanUrl,
      canonicalUrl: meta.canonicalUrl,
      host: meta.host,
      brandMatch: finalBrand,
      title: meta.title,
      description: meta.description,
      image: meta.image,
      previewOk: meta.previewOk,
      duplicateTent: dup,
    };

    renderPreview();
  }

  function renderPreview() {
    const v = state.verified;
    if (!v) return;

    setLocked("step-2", false);

    const domainBadge = v.brandMatch
      ? `<span class="badge badge-active">✓ 已辨識為原廠官網：${esc(v.brandMatch.name)}</span>`
      : `<span class="badge badge-warn">⚠️ 未在常用品牌清單中，請確認「${esc(v.host)}」確實為品牌原廠官網</span>`;

    const thumbHtml = v.image
      ? `<img class="official-preview-thumb" src="${esc(v.image)}" alt="原廠頁面縮圖" onerror="this.style.display='none'" />`
      : `<div class="official-preview-placeholder">無法自動載入縮圖<br/>請點右側連結確認原廠頁面</div>`;

    const titleHtml = v.previewOk
      ? `<div style="font-size:1.05rem;font-weight:700;color:var(--ink);margin-top:6px;">${esc(v.title)}</div>`
      : `<div style="font-size:0.92rem;font-weight:600;color:var(--amber);margin-top:6px;">原廠網站開啟防爬蟲保護，無法自動抓取標題</div>
         <div style="font-size:0.82rem;color:var(--ink-secondary);margin-top:4px;">請點下方連結親自開一次確認這是正確的單一商品頁；收錄時會直接依你提供的這個原廠網址查證。</div>`;

    $("#preview-wrap").innerHTML = `
      <div class="official-preview-card">
        ${thumbHtml}
        <div style="min-width:0;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${domainBadge}
            <span class="badge badge-neutral mono">${esc(v.host)}</span>
          </div>
          ${titleHtml}
          ${v.description ? `<p style="margin:6px 0 0;font-size:0.82rem;color:var(--ink-secondary);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">${esc(v.description)}</p>` : ""}
          <div style="margin-top:10px;font-size:0.8rem;word-break:break-all;">
            <strong>判定依據網址：</strong>
            <a href="${esc(v.canonicalUrl)}" target="_blank" rel="noopener">${esc(v.canonicalUrl)} ↗</a>
          </div>
        </div>
      </div>`;

    if (v.duplicateTent) {
      showAlert(
        $("#dup-alert"),
        "warn",
        `<strong>這頂帳篷已經在清單中囉！</strong> 對應項目：<strong>${esc(v.duplicateTent.brand)} — ${esc(v.duplicateTent.display_name)}</strong>。
         你可以直接回 <a href="index.html">首頁清單</a> 查看規格與尺寸圖；若這是不同尺寸／新款版本，仍可勾選下方確認送出並於備註說明差異。`
      );
    } else {
      clearAlert($("#dup-alert"));
    }

    $("#confirm-official-cb").disabled = false;
  }

  function requireNickname() {
    const nick = $("#submitter-input").value.trim();
    if (!nick) {
      showAlert($("#submit-feedback"), "error", "請先填寫<strong>推薦人暱稱（必填）</strong>，再送出申請。");
      $("#submitter-input").focus();
      return null;
    }
    return nick;
  }

  function buildRequestData() {
    const v = state.verified;
    const submitter = $("#submitter-input").value.trim();
    const twPrice = $("#tw-price-input").value.trim();
    const pros = $("#pros-input").value.trim();
    const cons = $("#cons-input").value.trim();
    const detectedTitle = v.previewOk ? v.title : `（防爬蟲保護，待人工確認：${v.host}）`;
    const brandName = v.brandMatch ? v.brandMatch.name : v.host;

    const apiPayload = {
      official_url: v.canonicalUrl,
      official_title: v.title || "",
      official_image: v.image || "",
      host: v.host,
      brand_hint: brandName,
      submitter,
      confirmed: true,
      tw_price_note: twPrice,
      pros,
      cons,
    };

    const plainText = [
      "【新增帳篷申請（已通過原廠官網驗證）】",
      `• 原廠產品頁：${v.canonicalUrl}`,
      `• 原廠頁面標題：${detectedTitle}`,
      `• 推薦人：${submitter}`,
      twPrice ? `• 台灣參考價：${twPrice}` : null,
      pros ? `• 優點／原因：${pros}` : null,
      cons ? `• 缺點／疑問：${cons}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    return { apiPayload, plainText };
  }

  async function handleSubmitRequest() {
    if (state.submitting || !state.verified || !$("#confirm-official-cb").checked) return;
    const nick = requireNickname();
    if (!nick) return;

    clearAlert($("#submit-feedback"));
    clearAlert($("#submit-result-banner"));

    const { apiPayload } = buildRequestData();
    const btn = $("#submit-request-btn");
    const origHtml = btn.innerHTML;
    state.submitting = true;
    btn.disabled = true;
    btn.textContent = "送出申請中...";

    try {
      const res = await fetch(`${API_BASE}/api/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(apiPayload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409) {
        showAlert($("#submit-feedback"), "warn", `<strong>${esc(data.error || "這頂帳篷已在待收錄清單中！")}</strong>`);
        return;
      }
      if (!res.ok || !data.ok) {
        showAlert($("#submit-feedback"), "error", esc(data.error || `送出失敗（HTTP ${res.status}），請稍後再試。`));
        return;
      }

      try {
        localStorage.setItem(STORAGE_NICKNAME, nick);
      } catch (_) {}

      const submittedTitle = apiPayload.official_title || apiPayload.official_url;
      $("#official-url-input").value = "";
      $("#tw-price-input").value = "";
      $("#pros-input").value = "";
      $("#cons-input").value = "";
      $("#preview-wrap").innerHTML = `<p style="margin:0;font-size:0.86rem;color:var(--ink-muted);">完成步驟 1 驗證後，這裡會顯示原廠官網的頁面標題、縮圖與網域驗證結果。</p>`;
      clearAlert($("#url-alert"));
      resetAfterStep1();

      showAlert(
        $("#submit-result-banner"),
        "ok",
        `<strong>✓ 已成功送出新增申請！</strong><br/>
         已將 <strong>${esc(submittedTitle)}</strong>（推薦人：<strong>${esc(nick)}</strong>）加入待收錄清單。版主依原廠頁面查證規格與尺寸圖後，就會自動上線到首頁最上方！`
      );
      $("#submit-result-banner").scrollIntoView({ behavior: "smooth", block: "nearest" });
      await loadPendingRequests();
    } catch {
      showAlert(
        $("#submit-feedback"),
        "error",
        "暫時無法連線至雲端伺服器，請檢查網路後重試，或先使用右側「複製已驗證申請卡文字」。"
      );
    } finally {
      state.submitting = false;
      btn.innerHTML = origHtml;
      btn.disabled = !(state.verified && $("#confirm-official-cb").checked);
    }
  }

  async function loadPendingRequests() {
    const wrap = $("#pending-requests");
    wrap.innerHTML = `<p style="margin:0;font-size:0.84rem;color:var(--ink-muted);">讀取待收錄清單中...</p>`;
    try {
      const res = await fetch(`${API_BASE}/api/requests?t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const items = Array.isArray(data.requests) ? data.requests : [];
      if (!items.length) {
        wrap.innerHTML = `<p style="margin:0;font-size:0.84rem;color:var(--ink-muted);">目前尚無待收錄的新增申請，歡迎貼上原廠官網產品頁提交第一筆！</p>`;
        return;
      }
      wrap.innerHTML = items
        .map((it) => {
          const badgeCls =
            it.status === "done"
              ? "badge-active"
              : it.status === "rejected"
              ? "badge-neutral"
              : "badge-warn";
          const badgeTxt =
            it.status === "done"
              ? "✓ 已收錄上線"
              : it.status === "rejected"
              ? "已略過"
              : "⏳ 待查證收錄";
          const dateStr = (it.submitted_at || "").slice(0, 10);
          const title = it.official_title || `${it.brand_hint || it.host || "原廠頁面"}`;
          const noteLine = [
            it.tw_price_note ? `參考價：${it.tw_price_note}` : "",
            it.pros ? `優點：${it.pros}` : "",
            it.cons ? `疑問：${it.cons}` : "",
          ]
            .filter(Boolean)
            .join("｜");
          return `
            <div class="request-item">
              ${
                it.official_image
                  ? `<img src="${esc(it.official_image)}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;flex-shrink:0;border:1px solid var(--border);" onerror="this.style.display='none'" />`
                  : ""
              }
              <div style="min-width:0;flex:1;">
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
                  <span class="badge ${badgeCls}">${badgeTxt}</span>
                  <span class="badge badge-recommender">推薦人：${esc(it.submitter || "匿名")}</span>
                  <span style="font-size:0.76rem;color:var(--ink-muted);">${esc(dateStr)}</span>
                </div>
                <div style="font-weight:700;font-size:0.92rem;">${esc(title)}</div>
                ${
                  it.official_url
                    ? `<div style="font-size:0.79rem;margin-top:3px;word-break:break-all;"><a href="${esc(it.official_url)}" target="_blank" rel="noopener">${esc(it.official_url)} ↗</a></div>`
                    : ""
                }
                ${
                  noteLine
                    ? `<div style="font-size:0.78rem;color:var(--ink-secondary);margin-top:4px;">${esc(noteLine)}</div>`
                    : ""
                }
              </div>
              ${
                it.official_url
                  ? `<a class="btn btn-sm" href="${esc(it.official_url)}" target="_blank" rel="noopener">查看官網 ↗</a>`
                  : ""
              }
            </div>`;
        })
        .join("");
    } catch (e) {
      wrap.innerHTML = `<p style="margin:0;font-size:0.84rem;color:var(--ink-muted);">暫時無法讀取待收錄清單（${esc(e.message)}）。</p>`;
    }
  }

  function init() {
    if (window.TENT_DATA && Array.isArray(window.TENT_DATA.tents)) {
      state.tents = window.TENT_DATA.tents;
    }

    try {
      const savedNick = localStorage.getItem(STORAGE_NICKNAME);
      if (savedNick) $("#submitter-input").value = savedNick;
    } catch (_) {}

    $("#brand-directory").innerHTML = OFFICIAL_BRANDS.slice(0, 26)
      .map((b) => `<a class="brand-chip" href="${esc(b.url)}" target="_blank" rel="noopener">${esc(b.name)} ↗</a>`)
      .join("");

    $("#verify-url-btn").addEventListener("click", handleVerify);
    $("#official-url-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleVerify();
      }
    });
    $("#official-url-input").addEventListener("input", () => {
      if (state.verified && $("#official-url-input").value.trim() !== state.verified.cleanUrl) {
        resetAfterStep1();
      }
    });

    $("#confirm-official-cb").addEventListener("change", (e) => {
      const checked = e.target.checked && !!state.verified;
      $("#confirm-label").classList.toggle("checked", checked);
      setLocked("step-3", !checked);
      $("#submit-request-btn").disabled = !checked;
      $("#copy-request-btn").disabled = !checked;
    });

    $("#submit-request-btn").addEventListener("click", handleSubmitRequest);

    $("#copy-request-btn").addEventListener("click", () => {
      if (!state.verified || !$("#confirm-official-cb").checked) return;
      if (!requireNickname()) return;
      const { plainText } = buildRequestData();
      navigator.clipboard.writeText(plainText).then(() => {
        showAlert(
          $("#submit-feedback"),
          "ok",
          `<strong>✓ 已複製「原廠驗證申請卡」到剪貼簿！</strong> 可直接貼到 LINE 分享給朋友參考。`
        );
      });
    });

    $("#refresh-requests-btn").addEventListener("click", loadPendingRequests);
    loadPendingRequests();
  }

  init();
})();
