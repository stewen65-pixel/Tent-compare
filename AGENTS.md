# Tent Compare — Project Guidelines (Cloud & Local)

This repository powers the public Tent Comparison Web App (`https://stewen65-pixel.github.io/Tent-compare/`) backed by GitHub Pages (`./site`) and a Cloudflare Worker + KV backend (`https://tent-compare-api.stewen65.workers.dev`).

## Core Rules
1. **Language**: Communicate with the user in Traditional Chinese (Taiwan camping terminology).
2. **Official Spec Verification**:
   - Every tent's specifications MUST be strictly verified against the official manufacturer product page (`official_url`).
   - If an official site uses Cloudflare / anti-bot protection (HTTP 403 / challenge), NEVER bypass it — cross-verify with `search_web` and authorized distributors / parent company stores (e.g., `aandfstore.com` for SABBATICAL, `truvii.com.tw` for TiiTENT, `kazemachitools.com` / `perigoods.com.tw` for POMOLY).
   - Never guess missing measurements; state `原廠未標示` when unavailable.
   - Always include an official product photo AND at least one official 2-view / 3-view dimension diagram saved under `site/images/` and visually inspected via `read_file` to confirm exact model match and clarity.
3. **Public Site Privacy & UI Constraints**:
   - NEVER expose private Google Sheet IDs/URLs or sync buttons in `site/`.
   - NEVER redirect friends to GitHub or require GitHub sign-in on `site/add.html`.
   - NEVER display "原廠查證修正紀錄" or original-sheet discrepancy callouts on the public site.
   - NEVER add back the floating bottom comparison dock on any page.
   - Catalog and vertical full spec list default to newest-added first (`b.order - a.order`).
   - Every tent must have a `recommended_by` field (use the submitter's nickname, default `Stewen`).
4. **Google Sheet Sync**:
   - Keep the original `工作表1` untouched; always sync structured specs to the `規格總表` tab via `python3 scripts/sync.py push`.

## Standard Cloud / Scheduled Ingest Workflow
When checking and ingesting pending tent submissions from friends:

1. **Check queue**:
   ```bash
   python3 scripts/sync.py inbox
   ```
   If there are 0 pending requests (`status=pending`), report concisely `"目前無待收錄的新增帳篷申請，本次略過。"` and stop without modifying files.

2. **For each pending request (`req_id`, `official_url`, `submitter`, `tw_price_note`, `pros`, `cons`)**:
   - Check `site/data/tents.json` for duplicates (if exact same model already exists, mark done and skip).
   - Fetch/research official specs using `python3 scripts/sync.py fetch-page "<url>" --out research/raw/page.html` and/or `search_web`.
   - Download official photo & dimension diagram(s):
     ```bash
     python3 scripts/sync.py download-image "<photo_url>" --out "<tent-id>_official_photo.jpg"
     python3 scripts/sync.py download-image "<dim_url>" --out "<tent-id>_official_dim1.jpg"
     ```
   - Inspect each downloaded image with `read_file` to verify model identity and diagram legibility.
   - Write the complete tent JSON object (matching existing records in `site/data/tents.json`, with `recommended_by` set to `submitter` or `"Stewen"`) to `research/raw/new_tent.json`, then append it cleanly:
     ```bash
     python3 scripts/sync.py add-tent research/raw/new_tent.json
     ```

3. **Verify dataset & images (cross-platform)**:
   ```bash
   python3 scripts/sync.py verify
   ```

4. **Sync Google Sheet `規格總表`** (requires `gsheets` plugin + `TENT_SPREADSHEET_ID` env var):
   - Read the `gsheets` skill first if available, then run:
     ```bash
     python3 scripts/sync.py push
     ```

5. **Commit & push to `main`** (triggers `.github/workflows/pages.yml` automatically):
   ```bash
   git add site/data/tents.json site/data/tents.js site/images/
   git commit -m "Add <Brand Model> to tent comparison list"
   git push origin main
   ```

6. **Mark request done in Cloudflare Worker** (requires `X-Admin-Token` Network Secret or `TENT_WORKER_ADMIN_TOKEN` env var):
   ```bash
   python3 scripts/sync.py mark-done <req_id> --tent-id <tent-id>
   ```

## Cloud Environment Variables / Secrets
- **Network Secret (recommended)**: Header `X-Admin-Token` scoped to host `tent-compare-api.stewen65.workers.dev` (or env var `TENT_WORKER_ADMIN_TOKEN`).
- **Environment Variable**: `TENT_SPREADSHEET_ID` (your Google Sheet ID) and optionally `TENT_SHEET_TAB=規格總表`.
- **Worker URL**: defaults to `https://tent-compare-api.stewen65.workers.dev` (override with `TENT_WORKER_URL` if ever changed).
