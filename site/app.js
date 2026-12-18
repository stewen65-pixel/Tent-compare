(() => {
  "use strict";

  const STORAGE_COMPARE = "tent_compare_selected_v2";
  const STORAGE_USER_NOTES = "tent_user_notes_v1";
  const STORAGE_NOTE_TOKENS = "tent_note_delete_tokens_v1";
  const STORAGE_NICKNAME = "tent_user_nickname_v1";
  const NOTES_API_BASE = "https://tent-compare-api.stewen65.workers.dev";

  const state = {
    meta: {},
    tents: [],
    activeView: "catalog",
    search: "",
    category: "全部",
    filters: {
      tc: false,
      inner: false,
      stove: false,
      activeOnly: false,
      globalDim: false,
    },
    sortBy: "newest",
    cardMediaMode: {}, // id -> 'photo' | 'dim'
    openNotesCards: {}, // tentId -> boolean (keeps accordion open across re-renders)
    noteDraftType: {}, // tentId -> 'pro' | 'con'
    userNotes: {}, // tentId -> [{ id, type: 'pro'|'con', author, text, created_at, synced }]
    noteTokens: {}, // noteId -> deleteToken (allows deleting own cloud notes)
    notesCloudStatus: "loading", // 'loading' | 'online' | 'offline'
    nickname: "",
    compareIds: [],
    compareDimIdx: {}, // id -> index in dim_diagrams
    diffOnly: false,
    matrixSortBy: "newest",
    lightbox: { items: [], idx: 0 },
    detailId: null,
    detailImgIdx: 0,
  };

  // ---------- Helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function nl2br(str) {
    return esc(str).replace(/\n/g, "<br>");
  }

  function statusBadge(t) {
    const cls =
      t.status_code === "discontinued"
        ? "badge-discontinued"
        : t.status_code === "updated"
        ? "badge-updated"
        : "badge-active";
    return `<span class="badge ${cls}">${esc(t.status)}</span>`;
  }

  function getTent(id) {
    return state.tents.find((t) => t.id === id);
  }

  function getAllImagesForTent(t) {
    const items = [];
    (t.images?.dim_diagrams || []).forEach((d) => {
      items.push({ src: d.src, label: `${t.display_name}｜${d.label}`, shortLabel: "尺寸圖", isDim: true });
    });
    if (t.images?.photo) {
      items.push({ src: t.images.photo, label: `${t.display_name}｜官方外觀圖`, shortLabel: "官方外觀", isDim: false });
    }
    if (t.images?.field_photo && t.images.field_photo !== t.images.photo) {
      items.push({ src: t.images.field_photo, label: `${t.display_name}｜實拍參考圖`, shortLabel: "實拍參考", isDim: false });
    }
    return items;
  }

  function fmtDims(t) {
    if (t.length_cm && t.width_cm && t.height_cm) {
      return `${t.length_cm} × ${t.width_cm} × ${t.height_cm} cm`;
    }
    return t.size_setup || "—";
  }

  function fmtWeight(t) {
    return t.weight_kg != null ? `${t.weight_kg} kg` : t.weight_total || "—";
  }

  function fmtWaterproof(t) {
    if (t.waterproof_mm) return `${t.waterproof_mm.toLocaleString()} mm`;
    if (t.is_tc) {
      const m = String(t.waterproof || "").match(/\d+[–\-~～]\d+\s*mm/i);
      return m ? `TC ${m[0]}` : "TC 撥水加工";
    }
    return t.waterproof || "—";
  }

  function saveCompareIds() {
    try {
      localStorage.setItem(STORAGE_COMPARE, JSON.stringify(state.compareIds));
    } catch (_) {}
  }

  // ---------- Collapsible Online Pros/Cons Notes Service ----------
  function loadLocalNotes() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_USER_NOTES) || "{}");
      if (raw && typeof raw === "object") state.userNotes = raw;
      const toks = JSON.parse(localStorage.getItem(STORAGE_NOTE_TOKENS) || "{}");
      if (toks && typeof toks === "object") state.noteTokens = toks;
      state.nickname = localStorage.getItem(STORAGE_NICKNAME) || "";
    } catch (_) {}
  }

  function saveLocalNotes() {
    try {
      localStorage.setItem(STORAGE_USER_NOTES, JSON.stringify(state.userNotes));
      localStorage.setItem(STORAGE_NOTE_TOKENS, JSON.stringify(state.noteTokens));
      if (state.nickname) localStorage.setItem(STORAGE_NICKNAME, state.nickname);
    } catch (_) {}
  }

  async function fetchPendingCount() {
    const el = $("#header-pending-badge");
    if (!el || !NOTES_API_BASE) return;
    try {
      const res = await fetch(`${NOTES_API_BASE}/api/requests?status=pending&t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const count = Array.isArray(data.requests) ? data.requests.length : 0;
      el.classList.toggle("has-pending", count > 0);
      el.textContent = count > 0 ? `⏳ 待加入 ${count} 頂` : "待加入 0 頂";
    } catch (_) {
      el.classList.remove("has-pending");
      el.textContent = "待加入 0 頂";
    }
  }

  async function fetchCloudNotes() {
    if (!NOTES_API_BASE) {
      state.notesCloudStatus = "offline";
      return;
    }
    try {
      const res = await fetch(`${NOTES_API_BASE}/api/notes?t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const cloudMap = data && data.notes && typeof data.notes === "object" ? data.notes : {};
      const merged = {};
      const allIds = new Set([...Object.keys(cloudMap), ...Object.keys(state.userNotes)]);
      allIds.forEach((tid) => {
        const cloudList = Array.isArray(cloudMap[tid])
          ? cloudMap[tid].map((n) => ({ ...n, synced: true }))
          : [];
        const cloudIds = new Set(cloudList.map((n) => n.id));
        const localUnsynced = (state.userNotes[tid] || []).filter(
          (n) => n.synced === false && !cloudIds.has(n.id)
        );
        const combined = [...cloudList, ...localUnsynced];
        if (combined.length) merged[tid] = combined;
      });
      state.userNotes = merged;
      state.notesCloudStatus = "online";
      saveLocalNotes();
      renderCatalog();
      if (state.activeView === "compare") renderCompare();
      if (state.detailId) openDetail(state.detailId);
    } catch (_) {
      state.notesCloudStatus = "offline";
      renderCatalog();
      if (state.detailId) openDetail(state.detailId);
    }
  }

  function parseBaseNotes(text, author) {
    if (!text || !text.trim()) return [];
    return text
      .split(/\n+/)
      .map((line) => line.replace(/^\d+\.\s*/, "").trim())
      .filter(Boolean)
      .map((line) => ({ author: author || "Stewen", text: line, isBase: true }));
  }

  function getCombinedNotes(t) {
    const baseAuthor = t.recommended_by || "Stewen";
    const basePros = parseBaseNotes(t.user_pros, baseAuthor);
    const baseCons = parseBaseNotes(t.user_cons, baseAuthor);
    const extras = state.userNotes[t.id] || [];
    const extraPros = extras.filter((n) => n.type === "pro");
    const extraCons = extras.filter((n) => n.type === "con");
    return {
      pros: [...basePros, ...extraPros],
      cons: [...baseCons, ...extraCons],
      extraCount: extras.length,
    };
  }

  function formatNotesPlain(items) {
    if (!items.length) return "（尚無筆記）";
    return items.map((n, i) => `${i + 1}. [${n.author}] ${n.text}`).join("\n");
  }

  function canDeleteNote(note) {
    if (note.isBase) return false;
    return note.synced === false || Boolean(state.noteTokens[note.id]);
  }

  function renderNotesAccordion(t, { twoCol = false, defaultOpen = false, scope = "card" } = {}) {
    const { pros, cons } = getCombinedNotes(t);
    const isOpen = scope === "detail" ? defaultOpen : !!state.openNotesCards[t.id];
    const draftType = state.noteDraftType[t.id] || "pro";
    const summaryCounts = `優點 ${pros.length}・缺點 ${cons.length}`;

    const renderList = (items, emptyTxt) => {
      if (!items.length) return `<li style="color:var(--ink-muted);font-size:0.76rem;">${emptyTxt}</li>`;
      return items
        .map(
          (it) => `
          <li class="note-entry">
            <span><span class="note-author-tag">${esc(it.author)}</span>${esc(it.text)}</span>
            ${canDeleteNote(it) ? `<button type="button" class="note-del-btn" data-del-note="${esc(t.id)}:${esc(it.id)}" title="刪除我送出的筆記">×</button>` : ""}
          </li>`
        )
        .join("");
    };

    const cloudHint =
      state.notesCloudStatus === "online"
        ? "✓ 已連線雲端，送出後所有人即時同步可見"
        : state.notesCloudStatus === "loading"
        ? "連線雲端同步筆記中..."
        : "目前暫時離線，筆記先暫存於你的瀏覽器";

    return `
      <details class="notes-accordion" data-notes-acc="${esc(t.id)}" data-notes-scope="${scope}" ${isOpen ? "open" : ""}>
        <summary>
          <span>📝 優缺點筆記 <span style="font-weight:400;color:var(--ink-muted);">（${summaryCounts}）</span></span>
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <span style="font-size:0.72rem;color:var(--pine);font-weight:600;">＋ 線上填寫</span>
            <span class="acc-chevron">▼</span>
          </span>
        </summary>
        <div class="notes-body">
          <div class="notes-cols ${twoCol ? "two-col" : ""}">
            <div class="notes-lane pros">
              <div class="notes-lane-title"><span>👍 優點（${pros.length}）</span></div>
              <ul class="notes-items">${renderList(pros, "尚無優點筆記，歡迎補充")}</ul>
            </div>
            <div class="notes-lane cons">
              <div class="notes-lane-title"><span>👎 缺點（${cons.length}）</span></div>
              <ul class="notes-items">${renderList(cons, "尚無缺點筆記，歡迎補充")}</ul>
            </div>
          </div>

          <form class="note-form" data-note-form="${esc(t.id)}" data-note-scope="${scope}">
            <div class="note-form-top">
              <div class="note-type-seg">
                <button type="button" class="${draftType === "pro" ? "active-pro" : ""}" data-note-type="${esc(t.id)}:pro">👍 優點</button>
                <button type="button" class="${draftType === "con" ? "active-con" : ""}" data-note-type="${esc(t.id)}:con">👎 缺點</button>
              </div>
              <input
                type="text"
                name="author"
                class="note-input-sm"
                style="width:118px;"
                placeholder="你的暱稱 *"
                maxlength="24"
                value="${esc(state.nickname)}"
                required
              />
            </div>
            <div class="note-form-row">
              <input
                type="text"
                name="text"
                class="note-input-sm"
                style="flex:1;"
                placeholder="${draftType === "pro" ? "補充這頂帳篷的優點..." : "補充這頂帳篷的缺點或注意事項..."}"
                maxlength="200"
                required
              />
              <button type="submit" class="btn btn-sm btn-primary">送出</button>
            </div>
            <div class="note-form-hint">
              <span>${cloudHint}</span>
            </div>
          </form>
        </div>
      </details>`;
  }

  async function addNoteForTent(tentId, type, author, text, scope) {
    const cleanAuthor = author.trim();
    const cleanText = text.trim();
    if (!cleanAuthor || !cleanText) return;
    state.nickname = cleanAuthor;
    const item = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      author: cleanAuthor,
      text: cleanText,
      created_at: new Date().toISOString(),
      synced: false,
    };
    if (!state.userNotes[tentId]) state.userNotes[tentId] = [];
    state.userNotes[tentId].push(item);
    state.openNotesCards[tentId] = true;
    saveLocalNotes();

    renderCatalog();
    if (state.activeView === "compare") renderCompare();
    if (scope === "detail" && state.detailId === tentId) {
      openDetail(tentId);
    }

    if (NOTES_API_BASE) {
      try {
        const res = await fetch(`${NOTES_API_BASE}/api/notes/${encodeURIComponent(tentId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, author: cleanAuthor, text: cleanText }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok && data.note) {
            item.id = data.note.id;
            item.created_at = data.note.created_at;
            item.synced = true;
            if (data.deleteToken) {
              state.noteTokens[data.note.id] = data.deleteToken;
            }
            state.notesCloudStatus = "online";
            saveLocalNotes();
            renderCatalog();
            if (state.activeView === "compare") renderCompare();
            if (scope === "detail" && state.detailId === tentId) {
              openDetail(tentId);
            }
          }
        }
      } catch (_) {}
    }
  }

  async function deleteUserNote(tentId, noteId) {
    const arr = state.userNotes[tentId];
    if (!arr) return;
    const target = arr.find((n) => n.id === noteId);
    if (!target) return;

    const delToken = state.noteTokens[noteId];
    if (target.synced && NOTES_API_BASE && delToken) {
      try {
        const res = await fetch(
          `${NOTES_API_BASE}/api/notes/${encodeURIComponent(tentId)}/${encodeURIComponent(noteId)}`,
          {
            method: "DELETE",
            headers: { "X-Note-Token": delToken },
          }
        );
        if (!res.ok && res.status !== 404) {
          alert("刪除雲端筆記失敗，請稍後再試。");
          return;
        }
      } catch (_) {
        alert("目前無法連線雲端，暫時無法刪除此筆記。");
        return;
      }
    }

    state.userNotes[tentId] = arr.filter((n) => n.id !== noteId);
    delete state.noteTokens[noteId];
    saveLocalNotes();
    renderCatalog();
    if (state.activeView === "compare") renderCompare();
    if (state.detailId === tentId) openDetail(tentId);
  }

  // ---------- Lightbox ----------
  function openLightbox(items, startIdx = 0) {
    if (!items || !items.length) return;
    state.lightbox = { items, idx: Math.max(0, Math.min(startIdx, items.length - 1)) };
    renderLightbox();
    $("#lightbox").classList.add("open");
    $("#lightbox").setAttribute("aria-hidden", "false");
  }

  function closeLightbox() {
    $("#lightbox").classList.remove("open");
    $("#lightbox").setAttribute("aria-hidden", "true");
  }

  function renderLightbox() {
    const { items, idx } = state.lightbox;
    const cur = items[idx];
    if (!cur) return;
    $("#lightbox-img").src = cur.src;
    $("#lightbox-img").alt = cur.label;
    $("#lightbox-caption").textContent = `${cur.label}（${idx + 1} / ${items.length}）`;
    $("#lightbox-controls").style.display = items.length > 1 ? "flex" : "none";
  }

  // ---------- View Switching ----------
  function switchView(view) {
    state.activeView = view;
    if (view === "compare" && state.compareIds.length < 2) {
      const defaults = (state.meta.default_compare_ids || state.tents.slice(0, 3).map((t) => t.id)).filter((id) => getTent(id));
      const merged = [...state.compareIds];
      defaults.forEach((id) => {
        if (merged.length < 3 && !merged.includes(id)) merged.push(id);
      });
      state.compareIds = merged;
      saveCompareIds();
      updateCounts();
      renderCatalog();
    }
    $$(".nav-tab").forEach((btn) => {
      const on = btn.dataset.view === view;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    $$(".view-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `view-${view}`);
    });
    if (view === "compare") renderCompare();
    if (view === "matrix") renderMatrix();
  }

  // ---------- Compare Selection ----------
  function toggleCompare(id) {
    const idx = state.compareIds.indexOf(id);
    if (idx >= 0) {
      state.compareIds.splice(idx, 1);
    } else {
      if (state.compareIds.length >= 4) {
        alert("並列比較最多支援同時比較 4 頂帳篷，請先移除其中一頂。");
        return;
      }
      state.compareIds.push(id);
    }
    saveCompareIds();
    updateCounts();
    renderCatalog();
    if (state.activeView === "compare") renderCompare();
    if (state.activeView === "matrix") renderMatrix();
    if (state.detailId === id) updateDetailCompareBtn();
  }

  function updateCounts() {
    $("#count-catalog").textContent = state.tents.length;
    const cc = $("#count-compare");
    cc.textContent = state.compareIds.length;
    cc.style.display = state.compareIds.length > 0 ? "" : "none";
  }

  // ---------- Header & Category Pills ----------
  function renderHeader() {
    const m = state.meta;
    $("#header-meta").textContent = `共 ${state.tents.length} 頂候選帳篷・最後更新：${m.updated_at || "—"}`;

    const cats = ["全部", ...Array.from(new Set(state.tents.map((t) => t.category)))];
    $("#category-pills").innerHTML = cats
      .map((c) => `<button class="pill ${state.category === c ? "active" : ""}" data-cat="${esc(c)}" type="button">${esc(c)}</button>`)
      .join("");
  }

  // ---------- Filtered & Sorted List ----------
  function getFilteredTents() {
    const q = state.search.trim().toLowerCase();
    let list = state.tents.filter((t) => {
      if (state.category !== "全部" && t.category !== state.category) return false;
      if (state.filters.tc && !t.is_tc) return false;
      if (state.filters.inner && !t.inner_included) return false;
      if (state.filters.stove && t.stove_hole_bool !== true) return false;
      if (state.filters.activeOnly && t.status_code === "discontinued") return false;
      if (q) {
        const extraTxt = (state.userNotes[t.id] || []).map((n) => `${n.author} ${n.text}`).join(" ");
        const hay = [
          t.brand, t.brand_full, t.display_name, t.model, t.model_code,
          t.category, t.tc_label, t.material_fly, t.user_pros, t.user_cons, t.notes,
          t.recommended_by, extraTxt,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sortMap = {
      newest: (a, b) => b.order - a.order,
      order: (a, b) => a.order - b.order,
      "weight-asc": (a, b) => (a.weight_kg ?? 999) - (b.weight_kg ?? 999),
      "weight-desc": (a, b) => (b.weight_kg ?? -1) - (a.weight_kg ?? -1),
      "length-asc": (a, b) => (a.length_cm ?? 9999) - (b.length_cm ?? 9999),
      "height-desc": (a, b) => (b.height_cm ?? -1) - (a.height_cm ?? -1),
      "price-asc": (a, b) => (a.price_twd_sort ?? 999999) - (b.price_twd_sort ?? 999999),
    };
    list.sort(sortMap[state.sortBy] || sortMap.newest);
    return list;
  }

  // ---------- View 1: Catalog ----------
  function renderCatalog() {
    const list = getFilteredTents();
    $("#filter-summary").textContent = `顯示 ${list.length} / ${state.tents.length} 頂帳篷`;

    if (!list.length) {
      $("#catalog-grid").innerHTML = `<div class="empty-state" style="grid-column:1/-1;">找不到符合篩選條件的帳篷，請調整關鍵字或條件。</div>`;
      return;
    }

    const maxOrder = Math.max(...state.tents.map((t) => t.order || 0), 0);

    $("#catalog-grid").innerHTML = list
      .map((t) => {
        const mode = state.cardMediaMode[t.id] || (state.filters.globalDim ? "dim" : "photo");
        const dimSrc = t.images?.dim_diagrams?.[0]?.src || t.images.photo;
        const imgSrc = mode === "dim" ? dimSrc : t.images.photo;
        const isComp = state.compareIds.includes(t.id);
        const isNewest = t.order === maxOrder && maxOrder > 0;
        const dimCount = (t.images?.dim_diagrams || []).length;

        return `
          <article class="tent-card ${isComp ? "is-compared" : ""}">
            <div class="card-media" data-zoom-tent="${esc(t.id)}" data-zoom-mode="${mode}">
              <div class="media-status">
                ${isNewest ? `<span class="badge badge-newest">NEW 最新加入</span>` : ""}
                ${statusBadge(t)}
              </div>
              <div class="media-toggle" onclick="event.stopPropagation()">
                <button type="button" class="${mode === "photo" ? "active" : ""}" data-card-mode="${esc(t.id)}:photo">外觀</button>
                <button type="button" class="${mode === "dim" ? "active" : ""}" data-card-mode="${esc(t.id)}:dim">尺寸圖${dimCount > 1 ? `(${dimCount})` : ""}</button>
              </div>
              <img src="${esc(imgSrc)}" alt="${esc(t.display_name)}" loading="lazy" />
              <span class="media-zoom-hint">${mode === "dim" ? "點圖放大尺寸圖" : "點圖放大檢視"}</span>
            </div>

            <div class="card-body">
              <div class="card-kicker">
                <span class="card-brand">${esc(t.brand)}</span>
                <span style="display:inline-flex;align-items:center;gap:6px;">
                  <span class="badge badge-recommender">推薦人：${esc(t.recommended_by || "Stewen")}</span>
                  <span class="mono">${esc(t.model_code.split("（")[0])}</span>
                </span>
              </div>
              <h2 class="card-title">${esc(t.display_name)}</h2>

              <div class="card-tags">
                <span class="badge badge-neutral">${esc(t.category)}</span>
                <span class="badge ${t.is_tc ? "badge-tc" : "badge-neutral"}">${esc(t.tc_label)}</span>
                ${t.inner_included ? `<span class="badge badge-active">標配內帳</span>` : `<span class="badge badge-neutral">內帳另購/無</span>`}
                ${t.stove_hole_bool === true ? `<span class="badge badge-stove">🔥 柴爐孔</span>` : ""}
              </div>

              <div class="spec-mini-grid">
                <div class="spec-mini-item">
                  <span class="spec-mini-label">展開尺寸（長×寬×高）</span>
                  <span class="spec-mini-val mono">${esc(fmtDims(t))}</span>
                </div>
                <div class="spec-mini-item">
                  <span class="spec-mini-label">總重量（含內帳計）</span>
                  <span class="spec-mini-val mono">${esc(fmtWeight(t))}</span>
                </div>
                <div class="spec-mini-item">
                  <span class="spec-mini-label">耐水壓／防護</span>
                  <span class="spec-mini-val mono">${esc(fmtWaterproof(t))}</span>
                </div>
                <div class="spec-mini-item">
                  <span class="spec-mini-label">原廠／參考價格</span>
                  <span class="spec-mini-val" title="${esc(t.price_tw_short)}">${esc(t.price_official_short)}</span>
                </div>
              </div>

              ${renderNotesAccordion(t, { twoCol: false, scope: "card" })}

              <div class="card-footer">
                <button class="btn btn-sm" type="button" data-open-detail="${esc(t.id)}">完整規格與尺寸圖</button>
                <button class="btn btn-sm ${isComp ? "btn-primary" : ""}" type="button" data-toggle-compare="${esc(t.id)}">
                  ${isComp ? "✓ 已加入比較" : "＋ 加入比較"}
                </button>
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  // ---------- View 2: Side-by-Side Comparison ----------
  function renderCompare() {
    const selected = state.compareIds.map(getTent).filter(Boolean);

    // Slots
    const slotsEl = $("#compare-slots");
    slotsEl.innerHTML = selected
      .map((t, i) => {
        const opts = state.tents
          .map((opt) => {
            const disabled = opt.id !== t.id && state.compareIds.includes(opt.id) ? "disabled" : "";
            return `<option value="${esc(opt.id)}" ${opt.id === t.id ? "selected" : ""} ${disabled}>${esc(opt.brand)} — ${esc(opt.display_name)}</option>`;
          })
          .join("");
        return `
          <div class="compare-slot">
            <span class="slot-num">${i + 1}</span>
            <select data-slot-index="${i}" aria-label="選擇比較帳篷 ${i + 1}">${opts}</select>
            ${selected.length > 2 ? `<button class="slot-remove" data-remove-slot="${i}" type="button" title="移除此欄">×</button>` : ""}
          </div>`;
      })
      .join("");

    $("#add-slot-btn").disabled = selected.length >= 4 || selected.length >= state.tents.length;

    if (selected.length < 2) {
      $("#compare-scale-wrap").innerHTML = "";
      $("#compare-table-wrap").innerHTML = `<div class="empty-state">請至少選擇 2 頂帳篷進行並列比較，或點選上方「快速比較組合」。</div>`;
      return;
    }

    // Visual Scale Comparison Bars
    const metrics = [
      { key: "length_cm", label: "展開長度 (cm)", unit: "cm", best: "min", bestLabel: "最短好搭" },
      { key: "width_cm", label: "展開寬度 (cm)", unit: "cm", best: "max", bestLabel: "最寬敞" },
      { key: "height_cm", label: "最高高度 (cm)", unit: "cm", best: "max", bestLabel: "最高挑" },
      { key: "weight_kg", label: "總重量 (kg)", unit: "kg", best: "min", bestLabel: "最輕" },
    ];

    $("#compare-scale-wrap").innerHTML = `
      <div class="scale-card">
        <h3>
          <span>尺寸與重量比例直觀對照</span>
          <span style="font-size:0.78rem;font-weight:400;color:var(--ink-muted);">所有數值皆已依原廠規格與尺寸圖校正</span>
        </h3>
        <div class="scale-grid">
          ${metrics
            .map((m) => {
              const vals = selected.map((t) => t[m.key]).filter((v) => typeof v === "number");
              const maxV = Math.max(...vals, 1);
              const bestV = vals.length ? (m.best === "min" ? Math.min(...vals) : Math.max(...vals)) : null;
              return `
                <div class="scale-metric">
                  <div class="scale-metric-title">
                    <span>${m.label}</span>
                  </div>
                  ${selected
                    .map((t, idx) => {
                      const v = t[m.key];
                      const pct = typeof v === "number" ? Math.max(8, Math.round((v / maxV) * 100)) : 0;
                      const isBest = typeof v === "number" && v === bestV && vals.length > 1;
                      return `
                        <div class="scale-bar-row">
                          <div class="scale-bar-label">
                            <span class="scale-bar-name">${esc(t.display_name.split("（")[0])}${isBest ? `<span class="best-pill">${m.bestLabel}</span>` : ""}</span>
                            <span class="mono">${v != null ? `${v} ${m.unit}` : "—"}</span>
                          </div>
                          <div class="scale-bar-track">
                            <div class="scale-bar-fill c${(idx % 4) + 1}" style="width:${pct}%"></div>
                          </div>
                        </div>`;
                    })
                    .join("")}
                </div>`;
            })
            .join("")}
        </div>
      </div>`;

    // Comparison Table Rows
    const sections = [
      {
        title: "一、尺寸圖與空間規格",
        rows: [
          {
            label: "原廠尺寸圖（二/三視圖）",
            alwaysShow: true,
            render: (t) => {
              const dims = t.images?.dim_diagrams || [];
              if (!dims.length) return "—";
              const idx = Math.min(state.compareDimIdx[t.id] || 0, dims.length - 1);
              const cur = dims[idx];
              const tabs =
                dims.length > 1
                  ? `<div class="compare-dim-tabs">${dims
                      .map(
                        (d, di) =>
                          `<button type="button" class="${di === idx ? "active" : ""}" data-comp-dim="${esc(t.id)}:${di}">圖 ${di + 1}</button>`
                      )
                      .join("")}</div>`
                  : "";
              return `
                <div class="compare-dim-box">
                  <img class="compare-dim-img" src="${esc(cur.src)}" alt="${esc(cur.label)}" data-zoom-tent="${esc(t.id)}" data-zoom-idx="${idx}" />
                  <div style="font-size:0.75rem;color:var(--ink-muted);">${esc(cur.label)}</div>
                  ${tabs}
                </div>`;
            },
          },
          { label: "展開尺寸", key: "size_setup", mono: true },
          { label: "展開長 × 寬 × 高", value: (t) => fmtDims(t), mono: true },
          { label: "搭帳總長（含拉繩筆記）", key: "user_length_note" },
          { label: "開口 / 前門高度", key: "door_height" },
          { label: "內帳配置與尺寸", value: (t) => `${t.inner_tent}\n尺寸：${t.size_inner}` },
          { label: "收納尺寸", key: "size_packed", mono: true },
        ],
      },
      {
        title: "二、基本定位與售價",
        rows: [
          { label: "品牌 / 型號代碼", value: (t) => `${t.brand}\n${t.model_code}` },
          { label: "推薦人", value: (t) => t.recommended_by || "Stewen" },
          { label: "販售狀態", render: (t) => statusBadge(t), rawVal: (t) => t.status },
          { label: "帳篷形式", key: "type_detail" },
          { label: "官方建議人數", key: "capacity" },
          { label: "原廠定價", key: "price_official" },
          { label: "台灣參考售價", key: "price_tw" },
        ],
      },
      {
        title: "三、重量、材質與配件",
        rows: [
          {
            label: "總重量（含內帳比較基準）",
            value: (t) => fmtWeight(t),
            mono: true,
            highlightBest: "minNum",
            numVal: (t) => t.weight_kg,
          },
          { label: "原廠重量明細", value: (t) => t.weight_breakdown || t.weight_total },
          { label: "布料類型（TC / 化纖）", key: "tc_label" },
          { label: "外帳材質與加工", key: "material_fly" },
          { label: "內帳與底布材質", key: "material_inner_floor" },
          {
            label: "耐水壓",
            key: "waterproof",
            highlightBest: "maxNum",
            numVal: (t) => t.waterproof_mm,
          },
          { label: "營柱材質與規格", key: "material_pole" },
          { label: "營釘數量", key: "pegs" },
          { label: "配件內容", key: "accessories" },
          { label: "柴爐煙囪孔", key: "stove_hole" },
        ],
      },
      {
        title: "四、心得筆記與官方連結",
        rows: [
          { label: "優點筆記", value: (t) => formatNotesPlain(getCombinedNotes(t).pros) },
          { label: "缺點筆記", value: (t) => formatNotesPlain(getCombinedNotes(t).cons) },
          {
            label: "官方頁面連結",
            alwaysShow: true,
            render: (t) =>
              `<div style="display:flex;flex-direction:column;gap:6px;">
                <a class="btn btn-sm" href="${esc(t.official_url)}" target="_blank" rel="noopener">開啟原廠官網 ↗</a>
                <button class="btn btn-sm btn-ghost" type="button" data-open-detail="${esc(t.id)}">開啟完整規格表</button>
              </div>`,
          },
        ],
      },
    ];

    const thead = `
      <thead>
        <tr>
          <th class="row-label">規格項目</th>
          ${selected
            .map(
              (t, idx) => `
            <th>
              <div class="compare-head-card">
                <img class="compare-head-photo" src="${esc(t.images.photo)}" alt="${esc(t.display_name)}" data-zoom-tent="${esc(t.id)}" data-zoom-mode="photo" />
                <div>
                  <div class="card-kicker">
                    <span class="card-brand">${esc(t.brand)}</span>
                    <span class="slot-num" style="width:19px;height:19px;font-size:0.7rem;">${idx + 1}</span>
                  </div>
                  <div style="font-size:0.95rem;font-weight:700;margin-top:2px;">${esc(t.display_name)}</div>
                </div>
              </div>
            </th>`
            )
            .join("")}
        </tr>
      </thead>`;

    let tbody = "<tbody>";
    sections.forEach((sec) => {
      const renderedRows = [];
      sec.rows.forEach((row) => {
        const rawVals = selected.map((t) => {
          if (row.rawVal) return row.rawVal(t);
          if (row.value) return row.value(t);
          if (row.key) return t[row.key] ?? "";
          return "";
        });
        const uniqueVals = new Set(rawVals.map((v) => String(v).trim()));
        const isDiff = uniqueVals.size > 1;
        if (state.diffOnly && !row.alwaysShow && !isDiff) return;

        let bestNum = null;
        if (row.highlightBest && row.numVal) {
          const nums = selected.map(row.numVal).filter((n) => typeof n === "number");
          if (nums.length > 1) {
            bestNum = row.highlightBest === "minNum" ? Math.min(...nums) : Math.max(...nums);
          }
        }

        renderedRows.push(`
          <tr class="${isDiff && !row.alwaysShow ? "diff-row" : ""}">
            <td class="row-label">${esc(row.label)}</td>
            ${selected
              .map((t, i) => {
                const isBest = bestNum !== null && row.numVal(t) === bestNum;
                const content = row.render ? row.render(t) : nl2br(rawVals[i] || "—");
                return `<td class="${row.mono ? "mono" : ""} ${isBest ? "cell-highlight" : ""}">${content}</td>`;
              })
              .join("")}
          </tr>`);
      });

      if (renderedRows.length) {
        tbody += `<tr class="section-row"><td colspan="${selected.length + 1}">${esc(sec.title)}</td></tr>`;
        tbody += renderedRows.join("");
      }
    });
    tbody += "</tbody>";

    $("#compare-table-wrap").innerHTML = `<table class="compare-table">${thead}${tbody}</table>`;
  }

  // ---------- View 3: Vertical Full Spec List ----------
  function renderMatrix() {
    const sortMap = {
      newest: (a, b) => b.order - a.order,
      order: (a, b) => a.order - b.order,
      "weight-asc": (a, b) => (a.weight_kg ?? 999) - (b.weight_kg ?? 999),
      "length-asc": (a, b) => (a.length_cm ?? 9999) - (b.length_cm ?? 9999),
      "height-desc": (a, b) => (b.height_cm ?? -1) - (a.height_cm ?? -1),
      "price-asc": (a, b) => (a.price_twd_sort ?? 999999) - (b.price_twd_sort ?? 999999),
    };
    const list = [...state.tents].sort(sortMap[state.matrixSortBy] || sortMap.newest);
    const maxOrder = Math.max(...state.tents.map((t) => t.order || 0), 0);

    $("#matrix-list").innerHTML = list
      .map((t) => {
        const isComp = state.compareIds.includes(t.id);
        const isNewest = t.order === maxOrder && maxOrder > 0;
        const dims = t.images?.dim_diagrams || [];
        const rows = [
          ["帳篷形式", t.type_detail],
          ["建議人數", t.capacity],
          ["展開尺寸", t.size_setup, true],
          ["開口／門高", t.door_height],
          ["內帳配置", `${t.inner_tent}｜尺寸：${t.size_inner}`],
          ["收納尺寸", t.size_packed, true],
          ["總重量", t.weight_total],
          ["外帳材質", t.material_fly],
          ["內帳與底布", t.material_inner_floor],
          ["耐水壓", t.waterproof],
          ["營柱規格", t.material_pole],
          ["營釘與配件", `${t.pegs}；${t.accessories}`],
          ["柴爐煙囪孔", t.stove_hole],
          ["原廠定價", t.price_official],
          ["台灣參考價", t.price_tw],
        ];

        return `
          <article class="vspec-card">
            <div class="vspec-head">
              <div>
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
                  <span class="card-brand">${esc(t.brand)}</span>
                  <span class="mono" style="font-size:0.76rem;color:var(--ink-muted);">${esc(t.model_code.split("（")[0])}</span>
                  ${isNewest ? `<span class="badge badge-newest">NEW 最新加入</span>` : ""}
                  ${statusBadge(t)}
                  <span class="badge badge-recommender">推薦人：${esc(t.recommended_by || "Stewen")}</span>
                </div>
                <h3 style="margin:0;font-size:1.06rem;">${esc(t.display_name)}</h3>
              </div>
              <div class="vspec-head-actions">
                ${t.official_url ? `<a class="btn btn-sm" href="${esc(t.official_url)}" target="_blank" rel="noopener">原廠官網 ↗</a>` : ""}
                <button class="btn btn-sm ${isComp ? "btn-primary" : ""}" type="button" data-toggle-compare="${esc(t.id)}">${isComp ? "✓ 已加入比較" : "＋ 加入比較"}</button>
              </div>
            </div>

            <div class="vspec-media-strip">
              ${dims
                .map(
                  (d, di) => `
                <div class="vspec-thumb-box" data-zoom-tent="${esc(t.id)}" data-zoom-idx="${di}">
                  <img class="vspec-thumb" src="${esc(d.src)}" alt="${esc(d.label)}" loading="lazy" />
                  <span class="vspec-thumb-cap">📐 尺寸圖 ${dims.length > 1 ? di + 1 : ""}</span>
                </div>`
                )
                .join("")}
              <div class="vspec-thumb-box" data-zoom-tent="${esc(t.id)}" data-zoom-mode="photo">
                <img class="vspec-thumb" src="${esc(t.images.photo)}" alt="${esc(t.display_name)}" loading="lazy" />
                <span class="vspec-thumb-cap">⛺ 官方外觀</span>
              </div>
            </div>

            <table class="vspec-table">
              <tbody>
                ${rows
                  .map(
                    ([label, val, isMono]) => `
                  <tr>
                    <th>${esc(label)}</th>
                    <td class="${isMono ? "mono" : ""}">${nl2br(val || "—")}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </article>`;
      })
      .join("");
  }

  // ---------- Detail Modal ----------
  function updateDetailCompareBtn() {
    const btn = $("#detail-compare-btn");
    const isComp = state.compareIds.includes(state.detailId);
    btn.textContent = isComp ? "✓ 已在比較清單" : "＋ 加入比較";
    btn.classList.toggle("btn-clay", isComp);
    btn.classList.toggle("btn-primary", !isComp);
  }

  function openDetail(id) {
    const t = getTent(id);
    if (!t) return;
    state.detailId = id;
    state.detailImgIdx = 0;

    $("#detail-kicker").innerHTML = `<span class="card-brand">${esc(t.brand_full)}</span> <span class="mono">${esc(t.model_code)}</span> <span class="badge badge-recommender">推薦人：${esc(t.recommended_by || "Stewen")}</span> ${statusBadge(t)}`;
    $("#detail-title").textContent = t.display_name;
    updateDetailCompareBtn();

    const imgs = getAllImagesForTent(t);
    const curImg = imgs[0];

    $("#detail-body").innerHTML = `
      <div class="detail-gallery">
        <div class="gallery-stage" id="detail-stage">
          <img id="detail-main-img" src="${esc(curImg?.src || "")}" alt="${esc(curImg?.label || "")}" />
        </div>
        <div class="gallery-caption">
          <span id="detail-img-caption">${esc(curImg?.label || "")}</span>
          <span>點圖全螢幕放大檢視</span>
        </div>
        <div class="gallery-tabs" id="detail-gallery-tabs">
          ${imgs
            .map(
              (im, idx) =>
                `<button type="button" class="pill ${idx === 0 ? "active" : ""}" data-detail-img="${idx}">${im.isDim ? `📐 尺寸圖 ${idx + 1}` : `⛺ ${im.shortLabel}`}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="detail-spec-grid">
        <div class="spec-group">
          <h4>尺寸與空間</h4>
          <dl class="spec-dl">
            <dt>展開尺寸</dt><dd class="mono">${esc(t.size_setup)}</dd>
            <dt>搭帳長備註</dt><dd>${esc(t.user_length_note)}</dd>
            <dt>開口／門高</dt><dd>${esc(t.door_height)}</dd>
            <dt>內帳配置</dt><dd>${esc(t.inner_tent)}</dd>
            <dt>內帳尺寸</dt><dd>${esc(t.size_inner)}</dd>
            ${t.size_vestibule ? `<dt>前庭／前門</dt><dd>${esc(t.size_vestibule)}</dd>` : ""}
            <dt>收納尺寸</dt><dd class="mono">${esc(t.size_packed)}</dd>
          </dl>
        </div>

        <div class="spec-group">
          <h4>重量、售價與定位</h4>
          <dl class="spec-dl">
            <dt>帳篷形式</dt><dd>${esc(t.type_detail)}</dd>
            <dt>建議人數</dt><dd>${esc(t.capacity)}</dd>
            <dt>總重量</dt><dd>${esc(t.weight_total)}</dd>
            ${t.weight_breakdown ? `<dt>重量拆分</dt><dd>${esc(t.weight_breakdown)}</dd>` : ""}
            <dt>原廠定價</dt><dd>${esc(t.price_official)}</dd>
            <dt>台灣參考價</dt><dd>${esc(t.price_tw)}</dd>
          </dl>
        </div>

        <div class="spec-group">
          <h4>布料材質與防護</h4>
          <dl class="spec-dl">
            <dt>布料分類</dt><dd>${esc(t.tc_label)}</dd>
            <dt>外帳材質</dt><dd>${esc(t.material_fly)}</dd>
            <dt>內帳材質</dt><dd>${esc(t.material_inner)}</dd>
            <dt>底布材質</dt><dd>${esc(t.material_floor)}</dd>
            <dt>耐水壓</dt><dd>${esc(t.waterproof)}</dd>
            <dt>柴爐煙囪孔</dt><dd>${esc(t.stove_hole)}</dd>
          </dl>
        </div>

        <div class="spec-group">
          <h4>營柱與配件</h4>
          <dl class="spec-dl">
            <dt>營柱規格</dt><dd>${esc(t.material_pole)}</dd>
            <dt>附屬營釘</dt><dd>${esc(t.pegs)}</dd>
            <dt>完整配件</dt><dd>${esc(t.accessories)}</dd>
          </dl>
        </div>
      </div>

      ${renderNotesAccordion(t, { twoCol: true, defaultOpen: true, scope: "detail" })}

      ${
        t.features?.length
          ? `<div class="spec-group">
              <h4>原廠主要特色</h4>
              <ul style="margin:0;padding-left:18px;font-size:0.85rem;display:flex;flex-direction:column;gap:4px;">
                ${t.features.map((f) => `<li>${esc(f)}</li>`).join("")}
              </ul>
            </div>`
          : ""
      }

      ${t.notes ? `<div class="spec-group"><h4>補充說明</h4><p style="margin:0;font-size:0.84rem;color:var(--ink-secondary);">${esc(t.notes)}</p></div>` : ""}

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${t.official_url ? `<a class="btn btn-primary btn-sm" href="${esc(t.official_url)}" target="_blank" rel="noopener">前往原廠官網 ↗</a>` : ""}
        ${t.ref_url && t.ref_url !== t.official_url ? `<a class="btn btn-sm" href="${esc(t.ref_url)}" target="_blank" rel="noopener">台灣參考頁面 ↗</a>` : ""}
      </div>
    `;

    $("#detail-modal").classList.add("open");
    $("#detail-modal").setAttribute("aria-hidden", "false");
  }

  function closeDetail() {
    $("#detail-modal").classList.remove("open");
    $("#detail-modal").setAttribute("aria-hidden", "true");
    state.detailId = null;
  }

  // ---------- Exports & Markdown Copy ----------
  function copyMarkdownComparison() {
    const selected = state.compareIds.map(getTent).filter(Boolean);
    if (selected.length < 2) return;
    const rows = [
      ["項目", ...selected.map((t) => `${t.brand} ${t.display_name}`)],
      ["---", ...selected.map(() => "---")],
      ["狀態", ...selected.map((t) => t.status)],
      ["推薦人", ...selected.map((t) => t.recommended_by || "Stewen")],
      ["形式", ...selected.map((t) => t.category)],
      ["人數", ...selected.map((t) => t.capacity.split("（")[0])],
      ["展開尺寸", ...selected.map((t) => fmtDims(t))],
      ["總重量", ...selected.map((t) => fmtWeight(t))],
      ["布料類型", ...selected.map((t) => t.tc_label)],
      ["耐水壓", ...selected.map((t) => fmtWaterproof(t))],
      ["內帳", ...selected.map((t) => t.inner_tent)],
      ["收納尺寸", ...selected.map((t) => t.size_packed)],
      ["原廠定價", ...selected.map((t) => t.price_official_short)],
      ["台灣參考價", ...selected.map((t) => t.price_tw_short)],
      ["原廠連結", ...selected.map((t) => t.official_url || "—")],
    ];
    const md = rows.map((r) => `| ${r.map((c) => String(c).replace(/\|/g, "／").replace(/\n/g, " ")).join(" | ")} |`).join("\n");
    navigator.clipboard.writeText(md).then(() => {
      const btn = $("#copy-md-btn");
      const orig = btn.textContent;
      btn.textContent = "✓ 已複製 Markdown！";
      setTimeout(() => (btn.textContent = orig), 1800);
    });
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function exportCSV() {
    const headers = [
      "id", "品牌", "型號名稱", "型號代碼", "推薦人", "狀態", "形式", "建議人數",
      "展開長度cm", "展開寬度cm", "最高高度cm", "展開尺寸", "開口高度",
      "內帳配置", "內帳尺寸", "收納尺寸", "總重量kg", "重量明細",
      "布料類型", "外帳材質", "內帳底布材質", "耐水壓", "營柱規格",
      "營釘", "柴爐孔", "原廠定價", "台灣參考價", "優點", "缺點", "原廠連結",
    ];
    const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.map(csvCell).join(",")];
    state.tents.forEach((t) => {
      const notes = getCombinedNotes(t);
      lines.push(
        [
          t.id, t.brand, t.display_name, t.model_code, t.recommended_by || "Stewen", t.status, t.category, t.capacity,
          t.length_cm, t.width_cm, t.height_cm, t.size_setup, t.door_height,
          t.inner_tent, t.size_inner, t.size_packed, t.weight_kg, t.weight_total,
          t.tc_label, t.material_fly, t.material_inner_floor, t.waterproof, t.material_pole,
          t.pegs, t.stove_hole, t.price_official, t.price_tw,
          formatNotesPlain(notes.pros), formatNotesPlain(notes.cons), t.official_url,
        ]
          .map(csvCell)
          .join(",")
      );
    });
    downloadFile("tent-specs.csv", "\uFEFF" + lines.join("\n"), "text/csv;charset=utf-8");
  }

  // ---------- Event Delegation ----------
  function bindEvents() {
    // Tabs
    $$(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Search & Sort
    $("#search-input").addEventListener("input", (e) => {
      state.search = e.target.value;
      renderCatalog();
    });
    $("#sort-select").addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderCatalog();
    });
    $("#matrix-sort-select").addEventListener("change", (e) => {
      state.matrixSortBy = e.target.value;
      renderMatrix();
    });

    // Feature toggles
    $("#feature-toggles").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter]");
      if (!btn) return;
      const key = btn.dataset.filter;
      state.filters[key] = !state.filters[key];
      btn.classList.toggle("toggle-active", state.filters[key]);
      if (key === "globalDim") state.cardMediaMode = {};
      renderCatalog();
    });

    // Category pills
    $("#category-pills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cat]");
      if (!btn) return;
      state.category = btn.dataset.cat;
      $$("#category-pills .pill").forEach((p) => p.classList.toggle("active", p.dataset.cat === state.category));
      renderCatalog();
    });

    // Global clicks (cards, detail buttons, compare buttons, zoom, matrix sort, dock)
    document.addEventListener("click", (e) => {
      const modeBtn = e.target.closest("[data-card-mode]");
      if (modeBtn) {
        const [id, mode] = modeBtn.dataset.cardMode.split(":");
        state.cardMediaMode[id] = mode;
        renderCatalog();
        return;
      }

      const compBtn = e.target.closest("[data-toggle-compare]");
      if (compBtn) {
        toggleCompare(compBtn.dataset.toggleCompare);
        return;
      }

      const detailBtn = e.target.closest("[data-open-detail]");
      if (detailBtn) {
        openDetail(detailBtn.dataset.openDetail);
        return;
      }

      const zoomEl = e.target.closest("[data-zoom-tent]");
      if (zoomEl) {
        const t = getTent(zoomEl.dataset.zoomTent);
        if (!t) return;
        const items = getAllImagesForTent(t);
        let idx = 0;
        if (zoomEl.dataset.zoomIdx != null) {
          idx = parseInt(zoomEl.dataset.zoomIdx, 10) || 0;
        } else if (zoomEl.dataset.zoomMode === "photo") {
          const pi = items.findIndex((i) => !i.isDim);
          idx = pi >= 0 ? pi : 0;
        }
        openLightbox(items, idx);
        return;
      }

      const compDimBtn = e.target.closest("[data-comp-dim]");
      if (compDimBtn) {
        const [id, idx] = compDimBtn.dataset.compDim.split(":");
        state.compareDimIdx[id] = parseInt(idx, 10) || 0;
        renderCompare();
        return;
      }

      const rmSlot = e.target.closest("[data-remove-slot]");
      if (rmSlot) {
        state.compareIds.splice(parseInt(rmSlot.dataset.removeSlot, 10), 1);
        saveCompareIds();
        updateCounts();
        renderCompare();
        renderCatalog();
        return;
      }

      const presetBtn = e.target.closest("[data-preset]");
      if (presetBtn) {
        const ids = presetBtn.dataset.preset.split(",").filter((id) => getTent(id));
        if (ids.length >= 2) {
          state.compareIds = ids;
          saveCompareIds();
          updateCounts();
          renderCompare();
          renderCatalog();
        }
        return;
      }

      const dImg = e.target.closest("[data-detail-img]");
      if (dImg && state.detailId) {
        const t = getTent(state.detailId);
        const imgs = getAllImagesForTent(t);
        const idx = parseInt(dImg.dataset.detailImg, 10) || 0;
        state.detailImgIdx = idx;
        $("#detail-main-img").src = imgs[idx].src;
        $("#detail-img-caption").textContent = imgs[idx].label;
        $$("#detail-gallery-tabs .pill").forEach((p, pi) => p.classList.toggle("active", pi === idx));
        return;
      }

      if (e.target.closest("#detail-stage") && state.detailId) {
        const t = getTent(state.detailId);
        openLightbox(getAllImagesForTent(t), state.detailImgIdx);
        return;
      }

      const typeBtn = e.target.closest("[data-note-type]");
      if (typeBtn) {
        const [tid, ntype] = typeBtn.dataset.noteType.split(":");
        state.noteDraftType[tid] = ntype;
        const form = typeBtn.closest("form");
        if (form) {
          form.querySelectorAll("[data-note-type]").forEach((b) => {
            const bt = b.dataset.noteType.split(":")[1];
            b.className = bt === ntype ? (ntype === "pro" ? "active-pro" : "active-con") : "";
          });
          const txtIn = form.querySelector('input[name="text"]');
          if (txtIn) txtIn.placeholder = ntype === "pro" ? "補充這頂帳篷的優點..." : "補充這頂帳篷的缺點或注意事項...";
        }
        return;
      }

      const delNoteBtn = e.target.closest("[data-del-note]");
      if (delNoteBtn) {
        const [tid, nid] = delNoteBtn.dataset.delNote.split(":");
        deleteUserNote(tid, nid);
        return;
      }
    });

    // Track collapsible accordion open/close state on cards
    document.addEventListener("toggle", (e) => {
      const det = e.target;
      if (det && det.matches && det.matches("details[data-notes-acc]") && det.dataset.notesScope === "card") {
        state.openNotesCards[det.dataset.notesAcc] = det.open;
      }
    }, true);

    // Handle inline pros/cons note submission
    document.addEventListener("submit", (e) => {
      const form = e.target.closest("form[data-note-form]");
      if (!form) return;
      e.preventDefault();
      const tid = form.dataset.noteForm;
      const scope = form.dataset.noteScope || "card";
      const type = state.noteDraftType[tid] || "pro";
      const author = form.querySelector('input[name="author"]')?.value || "";
      const text = form.querySelector('input[name="text"]')?.value || "";
      addNoteForTent(tid, type, author, text, scope);
    });

    // Compare slot change
    $("#compare-slots").addEventListener("change", (e) => {
      const sel = e.target.closest("[data-slot-index]");
      if (!sel) return;
      const idx = parseInt(sel.dataset.slotIndex, 10);
      state.compareIds[idx] = sel.value;
      saveCompareIds();
      renderCompare();
      renderCatalog();
    });

    $("#add-slot-btn").addEventListener("click", () => {
      if (state.compareIds.length >= 4) return;
      const next = state.tents.find((t) => !state.compareIds.includes(t.id));
      if (next) {
        state.compareIds.push(next.id);
        saveCompareIds();
        updateCounts();
        renderCompare();
        renderCatalog();
      }
    });

    $("#diff-only-toggle").addEventListener("change", (e) => {
      state.diffOnly = e.target.checked;
      renderCompare();
    });

    $("#copy-md-btn").addEventListener("click", copyMarkdownComparison);
    $("#export-csv-btn").addEventListener("click", exportCSV);
    $("#export-json-btn").addEventListener("click", () => {
      downloadFile("tents.json", JSON.stringify({ meta: state.meta, tents: state.tents }, null, 2), "application/json");
    });

    // Detail modal
    $("#detail-close").addEventListener("click", closeDetail);
    $("#detail-modal").addEventListener("click", (e) => {
      if (e.target === $("#detail-modal")) closeDetail();
    });
    $("#detail-compare-btn").addEventListener("click", () => {
      if (state.detailId) toggleCompare(state.detailId);
    });

    // Header quick compare button
    $("#header-go-compare").addEventListener("click", () => switchView("compare"));

    // Lightbox
    $("#lightbox-close").addEventListener("click", closeLightbox);
    $("#lightbox").addEventListener("click", (e) => {
      if (e.target === $("#lightbox")) closeLightbox();
    });
    $("#lightbox-prev").addEventListener("click", () => {
      const n = state.lightbox.items.length;
      state.lightbox.idx = (state.lightbox.idx - 1 + n) % n;
      renderLightbox();
    });
    $("#lightbox-next").addEventListener("click", () => {
      const n = state.lightbox.items.length;
      state.lightbox.idx = (state.lightbox.idx + 1) % n;
      renderLightbox();
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if ($("#lightbox").classList.contains("open")) {
        if (e.key === "Escape") closeLightbox();
        if (e.key === "ArrowLeft") $("#lightbox-prev").click();
        if (e.key === "ArrowRight") $("#lightbox-next").click();
      } else if ($("#detail-modal").classList.contains("open") && e.key === "Escape") {
        closeDetail();
      }
    });
  }

  function renderAll() {
    renderHeader();
    updateCounts();
    renderCatalog();
    if (state.activeView === "compare") renderCompare();
    if (state.activeView === "matrix") renderMatrix();
  }

  // ---------- Bootstrap ----------
  async function init() {
    let data = window.TENT_DATA || null;
    try {
      if (location.protocol.startsWith("http")) {
        const res = await fetch(`data/tents.json?t=${Date.now()}`);
        if (res.ok) data = await res.json();
      }
    } catch (_) {}

    if (!data || !data.tents) {
      $("#catalog-grid").innerHTML = `<div class="empty-state">無法載入帳篷資料（data/tents.js）。</div>`;
      return;
    }

    state.meta = data.meta || {};
    state.tents = data.tents;
    loadLocalNotes();

    // Restore user's previously saved comparison list, but keep dock hidden on initial entry
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_COMPARE) || "null");
    } catch (_) {}

    if (Array.isArray(saved) && saved.length > 0) {
      state.compareIds = saved.filter((id) => getTent(id)).slice(0, 4);
    } else {
      state.compareIds = [];
    }

    bindEvents();
    renderAll();
    fetchCloudNotes();
    fetchPendingCount();
  }

  init();
})();
