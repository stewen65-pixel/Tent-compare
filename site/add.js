(() => {
  "use strict";

  const REPO_OWNER = "stewen65-pixel";
  const REPO_NAME = "Tent-compare";
  const ISSUE_LABEL = "tent-request";

  // Recognized official tent brand & official regional store domains
  const OFFICIAL_BRANDS = [
    { name: "Snow Peak (日本)", domain: "ec.snowpeak.co.jp", url: "https://ec.snowpeak.co.jp/" },
    { name: "Snow Peak (台灣)", domain: "ec.snowpeak.com.tw", url: "https://ec.snowpeak.com.tw/" },
    { name: "Snow Peak (Global)", domain: "snowpeak.co.jp", url: "https://www.snowpeak.co.jp/" },
    { name: "ZANE ARTS", domain: "zanearts.com", url: "https://zanearts.com/products" },
    { name: "SABBATICAL / A&F 直營", domain: "aandfstore.com", url: "https://aandfstore.com/" },
    { name: "SABBATICAL 品牌官網", domain: "sabbatical.jp", url: "https://sabbatical.jp/" },
    { name: "RATEL WORKS", domain: "ratelworks.jp", url: "https://ratelworks.jp/" },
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
    { match: "rakuten.com.tw", reason: "樂天市場為綜合電商，請改貼品牌原廠商品頁。" },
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
    verified: null, // { cleanUrl, canonicalUrl, host, brandMatch, title, description, image, previewOk, duplicateTent }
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
    // Strip common tracking query params while preserving meaningful product ID params
    const tracking = ["srsltid", "fbclid", "gclid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref", "spm"];
    tracking.forEach((k) => u.searchParams.delete(k));
    if (u.protocol === "http:") u.protocol = "https:";
    return u;
  }

  function validateOfficialUrl(raw) {
    if (!raw || !raw.trim()) {
      return { ok: false, error: "請先貼上原廠官網的帳篷產品頁網址。" };
    }
    let u;
    try {
      u = cleanUrl(raw);
    } catch (e) {
      return { ok: false, error: "網址格式不正確，請複製瀏覽器網址列的完整 https:// 網址。" };
    }

    const host = u.hostname.toLowerCase().replace(/^www\./, "");

    // Check blocked non-official domains
    for (const b of BLOCKED_DOMAINS) {
      if (host === b.match || host.endsWith("." + b.match) || (b.match.endsWith(".") && host.includes(b.match))) {
        return { ok: false, error: `<strong>無法接受此網域（${esc(host)}）</strong>：${esc(b.reason)}` };
      }
    }

    // Reject bare homepage URLs (must point to a specific product page)
    const pathClean = u.pathname.replace(/\/+$/, "");
    const barePaths = ["", "/tw", "/jp", "/ja", "/en", "/index.html", "/home", "/products", "/product", "/shop", "/collections"];
    if (barePaths.includes(pathClean.toLowerCase()) && !u.search) {
      return {
        ok: false,
        error: `<strong>這是品牌首頁或分類頁（${esc(u.href)}）</strong>，無法判定你要新增哪一頂帳篷。請點進該頂帳篷的「單一產品介紹頁」後再複製網址。`,
      };
    }

    // Check recognized official brand domains
    const brandMatch = OFFICIAL_BRANDS.find((b) => host === b.domain || host.endsWith("." + b.domain));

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
    $("#submit-github-btn").disabled = true;
    $("#copy-request-btn").disabled = true;
    setLocked("step-2", true);
    setLocked("step-3", true);
    clearAlert($("#dup-alert"));
    clearAlert($("#submit-feedback"));
  }

  async function handleVerify() {
    resetAfterStep1();
    const raw = $("#official-url-input").value;
    const check = validateOfficialUrl(raw);
    const alertEl = $("#url-alert");

    if (!check.ok) {
      showAlert(alertEl, "error", check.error);
      return;
    }

    // Write back cleaned URL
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

    let meta = { title: "", description: "", image: "", canonicalUrl: check.cleanUrl, previewOk: false };
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(check.cleanUrl)}`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        if (json.status === "success" && json.data && json.data.title) {
          const title = String(json.data.title).trim();
          const isBotWall = /just a moment|attention required|access denied|403 forbidden|404 not found|page not found/i.test(title);
          if (!isBotWall) {
            meta = {
              title,
              description: json.data.description || "",
              image: json.data.image?.url || json.data.logo?.url || "",
              canonicalUrl: json.data.url || check.cleanUrl,
              previewOk: true,
            };
          }
        }
      }
    } catch (_) {
      // Graceful fallback when brand site blocks automated preview
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }

    const dup = findDuplicate(meta.canonicalUrl, meta.title);
    state.verified = {
      cleanUrl: check.cleanUrl,
      canonicalUrl: meta.canonicalUrl,
      host: check.host,
      brandMatch: check.brandMatch,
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
         <div style="font-size:0.82rem;color:var(--ink-secondary);margin-top:4px;">請點下方連結親自開一次確認這是正確的單一商品頁；版主收錄時會直接依你提供的這個原廠網址查證。</div>`;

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

  function buildRequestPayload() {
    const v = state.verified;
    const submitter = $("#submitter-input").value.trim();
    const twPrice = $("#tw-price-input").value.trim() || "未提供";
    const pros = $("#pros-input").value.trim() || "未填寫";
    const cons = $("#cons-input").value.trim() || "未填寫";
    const detectedTitle = v.previewOk ? v.title : `（防爬蟲保護，待人工開啟確認：${v.host}）`;
    const brandName = v.brandMatch ? v.brandMatch.name : v.host;

    const issueTitle = `[新增帳篷] ${v.previewOk ? v.title.slice(0, 72) : v.canonicalUrl.slice(0, 72)}`;
    const body = [
      "### 原廠官網判定依據（唯一基準）",
      `- **原廠產品頁網址**：${v.canonicalUrl}`,
      `- **原廠頁面標題**：${detectedTitle}`,
      `- **辨識品牌／網域**：${brandName}（\`${v.host}\`）`,
      `- **提交者確認**：已親自核對原廠頁面，確認型號與版本無誤`,
      "",
      "### 使用者補充備註（僅供參考，最終規格以原廠頁面為準）",
      `- **推薦人**：${submitter}`,
      `- **台灣參考價**：${twPrice}`,
      `- **優點／想比較原因**：`,
      pros,
      `- **擔心缺點／想確認事項**：`,
      cons,
      "",
      "<!-- TENT_REQUEST_JSON",
      JSON.stringify(
        {
          official_url: v.canonicalUrl,
          official_title: v.title || null,
          host: v.host,
          brand_hint: brandName,
          submitter,
          tw_price_note: twPrice,
          pros,
          cons,
          submitted_at: new Date().toISOString(),
        },
        null,
        2
      ),
      "-->",
    ].join("\n");

    const plainText = [
      "【新增帳篷申請（已通過原廠官網驗證）】",
      `• 原廠產品頁：${v.canonicalUrl}`,
      `• 原廠頁面標題：${detectedTitle}`,
      `• 推薦人：${submitter}`,
      twPrice !== "未提供" ? `• 台灣參考價：${twPrice}` : null,
      pros !== "未填寫" ? `• 優點／原因：${pros}` : null,
      cons !== "未填寫" ? `• 缺點／疑問：${cons}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    return { issueTitle, body, plainText };
  }

  async function loadPendingRequests() {
    const wrap = $("#pending-requests");
    wrap.innerHTML = `<p style="margin:0;font-size:0.84rem;color:var(--ink-muted);">讀取待收錄清單中...</p>`;
    try {
      const res = await fetch(
        `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/issues?labels=${ISSUE_LABEL}&state=all&per_page=15`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const issues = await res.json();
      if (!Array.isArray(issues) || issues.length === 0) {
        wrap.innerHTML = `<p style="margin:0;font-size:0.84rem;color:var(--ink-muted);">目前尚無待收錄的新增申請，歡迎貼上原廠官網產品頁提交第一筆！</p>`;
        return;
      }
      wrap.innerHTML = issues
        .map((it) => {
          const isOpen = it.state === "open";
          const urlMatch = (it.body || "").match(/原廠產品頁網址[：:\s*]+(https?:\/\/[^\s)]+)/);
          const offUrl = urlMatch ? urlMatch[1] : "";
          const dateStr = (it.created_at || "").slice(0, 10);
          return `
            <div class="request-item">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
                  <span class="badge ${isOpen ? "badge-warn" : "badge-active"}">${isOpen ? "⏳ 待查證收錄" : "✓ 已收錄上線"}</span>
                  <span style="font-size:0.76rem;color:var(--ink-muted);">#${it.number} · ${esc(dateStr)}</span>
                </div>
                <div style="font-weight:700;font-size:0.92rem;">${esc(it.title.replace(/^\[新增帳篷\]\s*/, ""))}</div>
                ${offUrl ? `<div style="font-size:0.8rem;margin-top:3px;word-break:break-all;"><a href="${esc(offUrl)}" target="_blank" rel="noopener">${esc(offUrl)} ↗</a></div>` : ""}
              </div>
              <a class="btn btn-sm" href="${esc(it.html_url)}" target="_blank" rel="noopener">查看進度 ↗</a>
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

    // Render quick official brand directory
    $("#brand-directory").innerHTML = OFFICIAL_BRANDS.slice(0, 24)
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
      $("#submit-github-btn").disabled = !checked;
      $("#copy-request-btn").disabled = !checked;
    });

    $("#submit-github-btn").addEventListener("click", () => {
      if (!state.verified || !$("#confirm-official-cb").checked) return;
      if (!requireNickname()) return;
      const { issueTitle, body } = buildRequestPayload();
      const params = new URLSearchParams({
        labels: ISSUE_LABEL,
        title: issueTitle,
        body,
      });
      const url = `https://github.com/${REPO_OWNER}/${REPO_NAME}/issues/new?${params.toString()}`;
      window.open(url, "_blank", "noopener");
      showAlert(
        $("#submit-feedback"),
        "ok",
        `已為你開啟預填好的新增申請表單，請在開啟的新分頁按下綠色 <strong>Create / Submit new issue</strong> 即可送出！送出後按下方「重新整理」即可看到排隊進度。`
      );
    });

    $("#copy-request-btn").addEventListener("click", () => {
      if (!state.verified || !$("#confirm-official-cb").checked) return;
      if (!requireNickname()) return;
      const { plainText } = buildRequestPayload();
      navigator.clipboard.writeText(plainText).then(() => {
        showAlert(
          $("#submit-feedback"),
          "ok",
          `<strong>✓ 已複製「原廠驗證申請卡」到剪貼簿！</strong> 直接貼到 LINE 或訊息傳給版主即可，保證不會對錯帳篷型號。`
        );
      });
    });

    $("#refresh-requests-btn").addEventListener("click", loadPendingRequests);
    loadPendingRequests();
  }

  init();
})();
