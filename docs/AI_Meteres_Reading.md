# Product Requirements Document (PRD): AI Batch Meter Reading Import

## 1. Overview
This feature adds an optional **AI-assisted meter reading import** to the existing monthly entry workflow ([BatchEntry.tsx](file:///c:/Users/orenb/OneDrive/Desktop/water_reading/src/pages/BatchEntry.tsx)). Users can upload a batch of meter photos (up to ~160 meters/month), have Gemini Vision extract each meter's unique `meter_number` and cumulative `reading`, review only flagged/uncertain items in a staging modal, and apply approved readings directly into the existing `BatchEntry` table.

**Core Principle:** Existing manual workflows (typing readings, search, sticky missing filter, deviations check, auto-save, CSV export, and month sealing) remain **100% unchanged**. AI mode is strictly opt-in.

---

## 2. Goals & Non-Goals

### Goals
- Reduce manual data entry time for ~160 monthly water/electricity meters by automating OCR + meter matching.
- Preserve full user control: AI results are staged for review before touching `readings` state or Firestore.
- Support both desktop (transferred photos) and mobile (gallery upload) workflows.
- Handle real-world field issues gracefully (rate limits, blurry photos, decimal digits, duplicate photos, meter swaps).

### Non-Goals (Out of Scope for v1)
- **No image persistence:** Photos are processed in-memory and discarded after confirmation (not saved to Firestore or Firebase Storage).
- **No live in-app camera walk mode:** Users capture photos with their phone's native camera app and upload in batch (Approach A).
- **No changes to Firestore schema:** Uses existing `Consumer` (`readings`, `consumptions`, `meter_number`, `type`) and `saveBatchReadings` in [db.ts](file:///c:/Users/orenb/OneDrive/Desktop/water_reading/src/services/db.ts).

---

## 3. User Flow (Dual-Mode UX)

1. **Manual Mode (Unchanged):** User opens `BatchEntry`, selects `month` / `year` and `activeTab` (`מים` / `חשמל`), and enters readings manually as before.
2. **AI Mode (Opt-In):**
   - User clicks the **"AI סריקת מונים"** button in the `BatchEntry` header toolbar.
   - Modal opens showing the active month (`targetKey`) and meter type (`activeTab`).
   - User selects/drops `X` meter photos (e.g., 10–160 images).
   - Client compresses images and sends them in paced batches to Gemini Vision.
   - Progress bar shows `processed / total` with Pause/Cancel support.
   - Results are sorted into **3 review buckets**:
     - **Ready (Green):** Exact `meter_number` match, `reading >= prevReading`, normal consumption, high confidence.
     - **Needs Review (Yellow):** Low confidence, `reading < prevReading`, high consumption spike, fuzzy meter match, duplicate photo conflict, or would overwrite an existing reading.
     - **Unmatched / Failed (Red):** Unreadable photo or `meter_number` not found in DB.
   - User reviews Yellow/Red items side-by-side with their photo thumbnail, edits or assigns consumers as needed, and clicks **Apply Approved Readings**.
   - Approved values populate `readings[consumerId]` and mark those IDs in `dirty` inside `BatchEntry.tsx`, where existing consumption calculation, deviations modal, and auto-save take over.

---

## 4. Functional Requirements

### FR-1: Entry Point & Guards
- Add an **"AI סריקת מונים"** button in the `BatchEntry.tsx` toolbar.
- Disable the button (with tooltip) when `isSealed === true`.
- Fail fast with a clear Hebrew error if `VITE_GEMINI_API_KEY` is missing.

### FR-2: Client-Side Image Compression
- Accept `image/*` files (JPEG, PNG, HEIC where browser-supported, WebP).
- Resize images in-browser via `<canvas>` to max `1280px` on the longest edge, JPEG quality `0.75` (~100–180 KB each) before base64 encoding.
- Keep lightweight thumbnail URLs (`URL.createObjectURL` or small base64 previews) only for the modal's lifetime, revoking object URLs on close.

### FR-3: Batched Gemini Vision Extraction (`geminiService.ts`)
- Reuse `@google/generative-ai` and model fallback list in [geminiService.ts](file:///c:/Users/orenb/OneDrive/Desktop/water_reading/src/services/geminiService.ts).
- Use Structured JSON Output (`responseMimeType: "application/json"`) returning an array of `{ imageIndex, meter_number, reading, confidence: "high" | "medium" | "low", notes }`.
- Batch **3–5 images per API request** with controlled concurrency (e.g., 2 concurrent requests) and exponential backoff on `429` rate-limit errors.
- Checkpoint extracted results in `sessionStorage` keyed by `${targetKey}_${activeTab}` so a network drop or accidental refresh mid-batch doesn't lose already-processed results.

### FR-4: Domain-Specific OCR Rules
- Extract the **cumulative meter reading** (`קריאה`), not monthly consumption.
- Prompt must explicitly instruct Gemini to:
  - Ignore **red / fractional decimal digits** on mechanical water meters (return integer cubic meters only).
  - Distinguish the **meter serial/ID number** from model numbers, manufacturing years, or flow-rate markings.
  - Flag `confidence: "low"` for glare, fog, mud, cut-off digits, or half-turned mechanical drums.

### FR-5: Matching & Validation Engine
- Normalize `meter_number` (trim whitespace, strip dashes/spaces/leading zeros, handle common OCR lookalikes like `O/0`, `I/1` as fallback fuzzy match).
- Match against `consumers` filtered by `activeTab` (`'water'` or `'electricity'`).
- **Cross-tab warning:** If an extracted `meter_number` matches a consumer in the *other* tab (`type !== activeTab`), flag it clearly instead of silently failing.
- **Anomaly checks:**
  - `reading < prevReading` (possible meter replacement or misread).
  - Consumption spike (e.g., `> 2.5x` previous month's consumption or `> 2.5x` same month last year).
  - **Duplicate photo:** Same `consumerId` extracted from multiple photos in the batch (auto-merge if readings match; flag if they differ).
  - **Overwrite guard:** If `readings[consumerId]` already has a value in `BatchEntry`, show `Existing → AI` and require explicit checkbox/confirmation to overwrite.

### FR-6: 3-Bucket Staging & Review UI
- Summary bar showing counts: `Ready`, `Needs Review`, `Unmatched`.
- **Ready tab/section:** Bulk **"החל הכל" (Apply All)** action; user can still inspect or uncheck rows.
- **Needs Review & Unmatched:** Each row displays:
  - Click-to-zoom photo thumbnail.
  - Editable `reading` input + `prevReading` reference + calculated consumption preview.
  - Consumer selector dropdown (searchable by name, house number, serial, or meter number) for unmatched/misidentified meters.
  - Skip/Ignore toggle.

### FR-7: State Integration
- On Apply, invoke a callback `onApplyAiReadings(entries: Record<string, number>)` in `BatchEntry.tsx`.
- `BatchEntry.tsx` merges these into `readings` and adds the affected `consumerId`s to `dirty`, triggering the existing auto-save and `saveBatchReadings` pipeline.

---

## 5. Non-Functional Requirements
- **Cost & Quota:** Batched requests (~35–55 calls for 160 photos) must stay within Gemini Free Tier RPM/TPM limits or cost pennies on Paid Tier.
- **UI Consistency:** RTL Hebrew layout matching existing Tailwind styles in `BatchEntry.tsx` and `ProtocolSummary.tsx`.
- **Memory Cleanup:** Revoke all `URL.createObjectURL` references when the modal closes.

---

## 6. Phased Implementation Plan

### Phase 1: Core AI & Matching Pipeline
- Create `src/utils/imageCompression.ts` (canvas resize/compress + object URL cleanup helpers).
- Add `extractMeterReadingsBatch` to `src/services/geminiService.ts` (structured JSON schema, batching, retry/backoff for `429`).
- Create `src/utils/meterMatching.ts` (normalization, exact/fuzzy matching, cross-tab check, anomaly/duplicate/overwrite classification into `ready | review | unmatched`).

### Phase 2: Staging & Review Modal UI
- Create `src/components/AiMeterImportModal.tsx`:
  - Multi-file upload dropzone + file list preview.
  - Batch processing progress bar, pause/cancel, and `sessionStorage` resume support.
  - 3-bucket review tabs (`מוכן להזנה`, `דורש בדיקה`, `לא זוהה`) with click-to-zoom photo thumbnails, inline reading editor, and searchable consumer picker.

### Phase 3: `BatchEntry.tsx` Integration & Verification
- Add **"AI סריקת מונים"** button to the `BatchEntry.tsx` toolbar (respecting `isSealed`).
- Wire `onApplyAiReadings` to update `readings` and `dirty` states cleanly.
- Test with sample water/electricity meter photos, verify consumption calculation, auto-save, `429` retry handling, and build (`npm run build`).
