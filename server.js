require("dotenv").config();
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { GoogleGenAI, Type } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 3000;
const SEED_BRAND_KITS_PATH = path.join(__dirname, "data", "brand-kits.json");
const TMP_BRAND_KITS_PATH = path.join(os.tmpdir(), "editorialforge-brand-kits.json");

app.use(cors());
app.use(express.json({ limit: "6mb" }));
app.use(express.static(path.join(__dirname, "public")));

function resolveWritableKitsPath() {
  if (process.env.VERCEL || process.env.NOW_REGION) {
    if (!fs.existsSync(TMP_BRAND_KITS_PATH)) {
      try {
        if (fs.existsSync(SEED_BRAND_KITS_PATH)) {
          fs.copyFileSync(SEED_BRAND_KITS_PATH, TMP_BRAND_KITS_PATH);
        } else {
          fs.writeFileSync(TMP_BRAND_KITS_PATH, "[]", "utf8");
        }
      } catch {}
    }
    return TMP_BRAND_KITS_PATH;
  }
  try {
    if (!fs.existsSync(path.dirname(SEED_BRAND_KITS_PATH))) {
      fs.mkdirSync(path.dirname(SEED_BRAND_KITS_PATH), { recursive: true });
    }
    if (!fs.existsSync(SEED_BRAND_KITS_PATH)) {
      fs.writeFileSync(SEED_BRAND_KITS_PATH, "[]", "utf8");
    }
    return SEED_BRAND_KITS_PATH;
  } catch {
    return TMP_BRAND_KITS_PATH;
  }
}

function readBrandKits() {
  try {
    const p = resolveWritableKitsPath();
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
    if (fs.existsSync(SEED_BRAND_KITS_PATH)) return JSON.parse(fs.readFileSync(SEED_BRAND_KITS_PATH, "utf8"));
  } catch {}
  return [];
}

function writeBrandKits(kits) {
  const payload = JSON.stringify(kits, null, 2);
  try {
    fs.writeFileSync(resolveWritableKitsPath(), payload, "utf8");
  } catch {
    fs.writeFileSync(TMP_BRAND_KITS_PATH, payload, "utf8");
  }
}

function getEffectiveKeys(req) {
  const envGemini = process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "your_gemini_api_key_here" ? process.env.GEMINI_API_KEY : "";
  const envUnsplash = process.env.UNSPLASH_ACCESS_KEY || "";
  const envPexels = process.env.PEXELS_API_KEY || "";

  const headerGemini = String((req && req.headers["x-gemini-key"]) || "").trim();
  const headerUnsplash = String((req && req.headers["x-unsplash-key"]) || "").trim();
  const headerPexels = String((req && req.headers["x-pexels-key"]) || "").trim();

  return {
    geminiKey: headerGemini || envGemini,
    unsplashKey: headerUnsplash || envUnsplash,
    pexelsKey: headerPexels || envPexels,
    sourceGemini: headerGemini ? "browser" : envGemini ? "server" : "none"
  };
}

// Health & Capability Status
app.get("/api/status", (req, res) => {
  const keys = getEffectiveKeys(req);
  res.json({
    geminiEnabled: Boolean(keys.geminiKey),
    unsplashEnabled: Boolean(keys.unsplashKey),
    pexelsEnabled: Boolean(keys.pexelsKey),
    openverseEnabled: true
  });
});

// Brand Kits CRUD
app.get("/api/brand-kits", (_req, res) => {
  res.json({ kits: readBrandKits() });
});

app.post("/api/brand-kits", (req, res) => {
  const { name, accent, surface, ink, fontPairing, showBrandFooter, brandName, brandUrl } = req.body || {};
  if (!name || !accent || !surface || !ink) {
    return res.status(400).json({ error: "Missing required brand kit fields (name, accent, surface, ink)." });
  }
  const kits = readBrandKits();
  const newKit = {
    id: "kit-" + Date.now(),
    name: String(name).trim().slice(0, 48),
    accent,
    surface,
    ink,
    fontPairing: fontPairing || "clean-sans",
    showBrandFooter: Boolean(showBrandFooter),
    brandName: String(brandName || "").slice(0, 60),
    brandUrl: String(brandUrl || "").slice(0, 80)
  };
  kits.push(newKit);
  try {
    writeBrandKits(kits);
  } catch (e) {
    return res.status(500).json({ error: "Could not persist brand kit: " + e.message });
  }
  res.status(201).json({ kit: newKit, kits });
});

app.put("/api/brand-kits/:id", (req, res) => {
  const { name, accent, surface, ink, fontPairing, showBrandFooter, brandName, brandUrl } = req.body || {};
  const kits = readBrandKits();
  const idx = kits.findIndex((k) => k.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: "Brand kit not found." });
  }
  const prev = kits[idx];
  kits[idx] = {
    ...prev,
    name: name !== undefined ? String(name).trim().slice(0, 48) : prev.name,
    accent: accent || prev.accent,
    surface: surface || prev.surface,
    ink: ink || prev.ink,
    fontPairing: fontPairing || prev.fontPairing,
    showBrandFooter: showBrandFooter !== undefined ? Boolean(showBrandFooter) : prev.showBrandFooter,
    brandName: brandName !== undefined ? String(brandName).slice(0, 60) : prev.brandName,
    brandUrl: brandUrl !== undefined ? String(brandUrl).slice(0, 80) : prev.brandUrl
  };
  writeBrandKits(kits);
  res.json({ kit: kits[idx], kits });
});

app.delete("/api/brand-kits/:id", (req, res) => {
  const kits = readBrandKits().filter((k) => k.id !== req.params.id);
  writeBrandKits(kits);
  res.json({ kits });
});

const VALID_LAYOUTS = {
  banner: ["split-editorial", "photo-editorial", "swiss-grid", "editorial-framed", "duotone-poster"],
  stats: ["kpi-strip", "highlight-split", "bar-chart", "big-type-grid", "spec-datasheet"],
  process: ["horizontal-stepper", "bento-grid", "vertical-timeline", "cycle-loop"],
  comparison: ["editorial-table", "contrast-cards", "shift-ribbons", "dark-light-split"],
  checklist: ["two-col-checklist", "audit-list", "pillar-columns", "pocket-guide"],
  quote: ["magazine-quote", "dark-thesis"],
  timeline: ["milestone-track", "editorial-chronology", "vertical-evolution"],
  pillars: ["architectural-pillars", "editorial-quadrant", "pyramid-layers"],
  custom: ["ai-bespoke"]
};

const VALID_HEADER_STYLES = ["dark-executive", "editorial-ruled", "blueprint-spec", "swiss-split", "minimal-floating"];
const VALID_MOTIFS = ["dots", "blueprint", "ruled", "diagonal", "clean"];
const VALID_FONTS = ["clean-sans", "editorial-serif", "technical-mono"];

function pickLayout(type, requested, fallback) {
  const allowed = VALID_LAYOUTS[type] || [];
  return allowed.includes(requested) ? requested : fallback;
}

function normalizeHex(val, fallback) {
  const s = String(val || "").trim();
  return /^#[0-9A-Fa-f]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function sanitizeSvgBody(raw) {
  if (!raw) return "";
  let s = String(raw).trim();
  s = s.replace(/^```(?:xml|svg|html)?\s*/i, "").replace(/\s*```$/i, "").trim();
  s = s.replace(/<\?xml[^>]*\?>/gi, "").replace(/<!DOCTYPE[^>]*>/gi, "").trim();
  s = s.replace(/<svg\b[^>]*>/i, "").replace(/<\/svg>\s*$/i, "").trim();
  // Remove unsafe constructs
  s = s.replace(/<(script|foreignObject|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/<(script|foreignObject|iframe|object|embed)[^>]*\/?>/gi, "");
  s = s.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  s = s.replace(/javascript:/gi, "");
  // Escape unescaped ampersands
  s = s.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;");
  // Escape raw '<' inside <text>...</text> or <tspan>...</tspan> content so XML parser never crashes on expressions like "< 5ms"
  s = s.replace(/(<(?:text|tspan)\b[^>]*>)([\s\S]*?)(<\/(?:text|tspan)>)/gi, (_m, open, inner, close) => {
    const fixedInner = inner.replace(/<(?!\/?tspan\b)/gi, "&lt;");
    return open + fixedInner + close;
  });
  return s;
}

function wrapStandaloneSvg(svgBody, width = 1200, height = 630, bgHex = "#0F172A") {
  const clean = sanitizeSvgBody(svgBody);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${bgHex}" />${clean}</svg>`;
}

// Resilient Multi-Model Gemini Caller (automatically handles 503 demand spikes and retries)
const TEXT_MODEL_CASCADE = [
  "gemini-2.5-flash",
  "gemini-3-flash-preview",
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite-preview"
];

async function generateTextWithFallback(apiKey, contents, config = {}, models = TEXT_MODEL_CASCADE) {
  const ai = new GoogleGenAI({ apiKey });
  let lastErr = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await ai.models.generateContent({ model, contents, config });
        return { response: res, model };
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || "");
        const isTransient = /\b(503|500|429|UNAVAILABLE|overloaded|high demand)\b/i.test(msg);
        const isNotFound = /\b(404|NOT_FOUND)\b/i.test(msg);
        if (isNotFound) break; // Try next model immediately
        if (isTransient && attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
          continue;
        }
        break; // Move to next fallback model
      }
    }
  }
  throw lastErr || new Error("All Gemini text models failed.");
}

// Unrestricted Flexible Article Analysis Schema
const FLEXIBLE_ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    topicLabel: { type: Type.STRING, description: "Short 2-4 word domain label matching the exact topic." },
    photoSearchQuery: { type: Type.STRING, description: "3-5 concrete keywords for clean editorial stock photography (e.g. 'offshore oil pipeline steel valves', 'commercial glass facade architecture'). No abstract fluff." },
    imagePrompt: { type: Type.STRING, description: "Detailed visual scene description for generating custom editorial artwork or photo matching the article." },
    detectedKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
    designSystem: {
      type: Type.OBJECT,
      description: "Bespoke 60-30-10 visual design system crafted specifically for this article's domain, industry tone, and subject matter.",
      properties: {
        themeName: { type: Type.STRING, description: "2-3 word aesthetic direction name (e.g. 'Refinery Spec Sheet', 'Swiss MedTech', 'Editorial Broadsheet')." },
        rationale: { type: Type.STRING },
        accent: { type: Type.STRING, description: "Rich primary 6-digit hex color fitting the topic (#RRGGBB, dark/saturated enough to contrast clearly against white text)." },
        surface: { type: Type.STRING, description: "Light clean canvas surface 6-digit hex (#FFFFFF, #FAF8F5, #F8FAFC, #F6FAF7, etc.)." },
        ink: { type: Type.STRING, description: "Deep dark ink 6-digit hex (#0F172A, #1C1917, #0B132B, #111827, etc.)." },
        fontPairing: { type: Type.STRING, description: "One of: clean-sans, editorial-serif, technical-mono" },
        headerStyle: { type: Type.STRING, description: "One of: dark-executive, editorial-ruled, blueprint-spec, swiss-split, minimal-floating" },
        canvasMotif: { type: Type.STRING, description: "One of: dots, blueprint, ruled, diagonal, clean" }
      },
      required: ["themeName", "accent", "surface", "ink", "fontPairing", "headerStyle", "canvasMotif"]
    },
    opportunities: {
      type: Type.ARRAY,
      description: "Unlimited list of genuinely content-grounded visual opportunities extracted directly from the article. Can contain multiple visuals of different or similar types (including multiple bespoke custom diagrams/matrices/curves/schematics) matching every substantial visualizable section in the text.",
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, description: "One of: banner, stats, process, comparison, checklist, timeline, pillars, quote, custom" },
          layout: { type: Type.STRING, description: "Fitting layout name for the visual type." },
          placement: { type: Type.STRING },
          rationale: { type: Type.STRING },
          kicker: { type: Type.STRING },
          headline: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          // Type-specific structured data fields
          statsItems: {
            type: Type.ARRAY,
            nullable: true,
            items: {
              type: Type.OBJECT,
              properties: {
                value: { type: Type.STRING },
                label: { type: Type.STRING },
                detail: { type: Type.STRING }
              },
              required: ["value", "label", "detail"]
            }
          },
          processItems: {
            type: Type.ARRAY,
            nullable: true,
            items: {
              type: Type.OBJECT,
              properties: {
                step: { type: Type.STRING },
                title: { type: Type.STRING },
                desc: { type: Type.STRING }
              },
              required: ["step", "title", "desc"]
            }
          },
          colA: { type: Type.STRING, nullable: true },
          colB: { type: Type.STRING, nullable: true },
          comparisonRows: {
            type: Type.ARRAY,
            nullable: true,
            items: {
              type: Type.OBJECT,
              properties: {
                dimension: { type: Type.STRING },
                left: { type: Type.STRING },
                right: { type: Type.STRING }
              },
              required: ["dimension", "left", "right"]
            }
          },
          checklistItems: {
            type: Type.ARRAY,
            nullable: true,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                detail: { type: Type.STRING }
              },
              required: ["detail"]
            }
          },
          timelineItems: {
            type: Type.ARRAY,
            nullable: true,
            items: {
              type: Type.OBJECT,
              properties: {
                date: { type: Type.STRING },
                title: { type: Type.STRING },
                desc: { type: Type.STRING }
              },
              required: ["date", "title", "desc"]
            }
          },
          pillarItems: {
            type: Type.ARRAY,
            nullable: true,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                desc: { type: Type.STRING }
              },
              required: ["title", "desc"]
            }
          },
          diagramConcept: { type: Type.STRING, nullable: true },
          svgBody: {
            type: Type.STRING,
            nullable: true,
            description: "Required ONLY when type=='custom'. Valid inner SVG elements ONLY (no outer <svg> tag) fitting cleanly within x: 70..1130, y: 185..635 on a 1200x720 canvas. Use theme tokens {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} plus #FFFFFF."
          }
        },
        required: ["type", "layout", "placement", "rationale", "kicker", "headline", "subtitle"]
      }
    }
  },
  required: ["topicLabel", "photoSearchQuery", "imagePrompt", "detectedKeywords", "designSystem", "opportunities"]
};

// POST /api/analyze — Unrestricted Gemini AI article analysis with automatic heuristic fallback
app.post("/api/analyze", async (req, res) => {
  const { title = "", category = "", body = "", focusInstruction = "" } = req.body || {};
  if (!body.trim() && !title.trim()) {
    return res.status(400).json({ error: "Please provide an article title or body text." });
  }

  const wordCount = body.trim() ? body.trim().split(/\s+/).length : 0;
  const readTime = Math.max(1, Math.round(wordCount / 200)) + " MIN READ";

  const keys = getEffectiveKeys(req);
  if (!keys.geminiKey) {
    return res.json({ mode: "local-fallback", readTime, analysis: null });
  }

  try {
    const prompt = `You are an elite B2B editorial art director, information architect, and visual designer.
Analyze the article below deeply and craft BOTH:
A) A bespoke, content-driven 'designSystem' (custom colors, headerStyle, canvasMotif, typography) tailored to THIS article's exact domain, mood, and technical depth—never use a cookie-cutter default!
   - Example: Oil & gas / heavy industry -> 'blueprint-spec' header, 'blueprint' grid motif, steel/amber accent, technical-mono font.
   - Example: B2B strategy / essay / journalism -> 'editorial-ruled' or 'swiss-split' header, 'ruled' or 'clean' paper motif, editorial-serif font, burgundy/ochre/forest accent.
   - Example: SaaS / AI / Cloud -> 'minimal-floating' or 'dark-executive' header, 'dots' motif, cobalt/indigo/emerald accent.
B) An unrestricted list of 'opportunities' directly grounded in what the article ACTUALLY discusses!
   Rules for 'opportunities':
   1. CONTENT FIDELITY: Include EVERY genuinely visualizable concept in the article without artificial caps—short focused posts might warrant 2-3 visuals; rich long technical articles might warrant 5-8 visuals (you may even generate multiple 'custom', 'stats', or 'comparison' visuals if distinct sections justify them!). Conversely, never invent fake data or force templates that aren't in the text.
   2. Always include ONE 'banner' at index 0 as the hero cover image. Choose its layout thoughtfully from: split-editorial, photo-editorial, swiss-grid, editorial-framed, duotone-poster.
   3. Use structured types ('stats', 'process', 'comparison', 'checklist', 'timeline', 'pillars', 'quote') whenever matching facts exist, AND aggressively use 'custom' to design bespoke one-of-a-kind diagrams that standard boxes cannot express (e.g., Operating Envelope Curves, 2x2 Tradeoff Matrices, Piping/System Topology Schematics, Layer Stacks, Flywheel Loops, Architecture Flowcharts, Anatomy Cutaways, Decision Trees, Cost Breakdowns)!
   4. For 'stats', choose best layout among: kpi-strip, highlight-split, bar-chart, big-type-grid, spec-datasheet. Put items in 'statsItems' (exact numbers & units from text, e.g. '>10,000 psi', '42%').
   5. For 'process', choose among: horizontal-stepper, bento-grid, vertical-timeline, cycle-loop. Put stages in 'processItems'.
   6. For 'comparison', choose among: editorial-table, contrast-cards, shift-ribbons, dark-light-split. Populate 'colA', 'colB', 'comparisonRows'.
   7. For 'checklist', choose among: two-col-checklist, audit-list, pillar-columns, pocket-guide. Populate 'checklistItems'.
   8. For 'timeline', choose among: milestone-track, editorial-chronology, vertical-evolution. Populate 'timelineItems'.
   9. For 'pillars', choose among: architectural-pillars, editorial-quadrant, pyramid-layers. Populate 'pillarItems'.
   10. For 'quote', choose between: magazine-quote, dark-thesis.
   11. For every 'custom' opportunity, author clean, vivid, non-overlapping inner SVG elements in 'svgBody' (no <svg> wrapper, double quotes only, strictly inside x: 70..1130 and y: 185..635 on a 1200x720 canvas, using theme tokens {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} and #FFFFFF).
   12. Crisp scannable copy: titles <= 42 chars, card descriptions <= 115 chars.
${focusInstruction ? `\nUSER SPECIFIC FOCUS / INSTRUCTION:\n${focusInstruction}\nMake sure your opportunities and designs directly fulfill this instruction!` : ""}

ARTICLE TITLE: ${title}
CATEGORY: ${category}
ARTICLE BODY:
${body.slice(0, 18000)}`;

    const { response, model } = await generateTextWithFallback(keys.geminiKey, prompt, {
      responseMimeType: "application/json",
      responseSchema: FLEXIBLE_ANALYSIS_SCHEMA,
      temperature: 0.45
    });

    const parsed = JSON.parse(response.text);
    const rawOpps = Array.isArray(parsed.opportunities) ? parsed.opportunities : [];
    const visuals = [];
    const typeCounts = {};

    for (const op of rawOpps) {
      const t = String(op.type || "").toLowerCase();
      if (!VALID_LAYOUTS[t]) continue;
      typeCounts[t] = (typeCounts[t] || 0) + 1;
      const uid = `vis-${t}-${typeCounts[t]}`;

      if (t === "banner") {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-banner" : uid,
          type: "banner",
          enabled: true,
          layout: pickLayout("banner", op.layout, "split-editorial"),
          placement: op.placement || "Top of Article (Hero)",
          rationale: op.rationale,
          kicker: (op.kicker || category || "EDITORIAL").toUpperCase(),
          headline: op.headline || title,
          subtitle: op.subtitle || "",
          meta: readTime
        });
      } else if (t === "stats" && Array.isArray(op.statsItems) && op.statsItems.length >= 1) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-stats" : uid,
          type: "stats",
          enabled: true,
          layout: pickLayout("stats", op.layout, "kpi-strip"),
          placement: op.placement || "Key Benchmarks",
          rationale: op.rationale,
          kicker: (op.kicker || "KEY BENCHMARKS").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle,
          items: op.statsItems.slice(0, 4)
        });
      } else if (t === "process" && Array.isArray(op.processItems) && op.processItems.length >= 2) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-process" : uid,
          type: "process",
          enabled: true,
          layout: pickLayout("process", op.layout, "horizontal-stepper"),
          placement: op.placement || "Workflow Section",
          rationale: op.rationale,
          kicker: (op.kicker || "PROCESS ARCHITECTURE").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle,
          items: op.processItems.slice(0, 5).map((it, i) => ({
            step: String(it.step || i + 1).padStart(2, "0"),
            title: it.title,
            desc: it.desc
          }))
        });
      } else if (t === "comparison" && Array.isArray(op.comparisonRows) && op.comparisonRows.length >= 2) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-comparison" : uid,
          type: "comparison",
          enabled: true,
          layout: pickLayout("comparison", op.layout, "editorial-table"),
          placement: op.placement || "Comparison Section",
          rationale: op.rationale,
          kicker: (op.kicker || "SIDE-BY-SIDE COMPARISON").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle,
          colA: op.colA || "Baseline Approach",
          colB: op.colB || "Recommended Approach",
          rows: op.comparisonRows.slice(0, 5)
        });
      } else if (t === "checklist" && Array.isArray(op.checklistItems) && op.checklistItems.length >= 2) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-checklist" : uid,
          type: "checklist",
          enabled: true,
          layout: pickLayout("checklist", op.layout, "two-col-checklist"),
          placement: op.placement || "Takeaways",
          rationale: op.rationale,
          kicker: (op.kicker || "ACTIONABLE CHECKLIST").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle,
          items: op.checklistItems.slice(0, 6).map((it) => {
            const ct = String(it.title || "").trim();
            const d = String(it.detail || "").trim();
            const combined = ct && d && !d.toLowerCase().startsWith(ct.toLowerCase()) ? `${ct}: ${d}` : (d || ct);
            return { detail: combined };
          })
        });
      } else if (t === "timeline" && Array.isArray(op.timelineItems) && op.timelineItems.length >= 2) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-timeline" : uid,
          type: "timeline",
          enabled: true,
          layout: pickLayout("timeline", op.layout, "milestone-track"),
          placement: op.placement || "Chronology / Roadmap",
          rationale: op.rationale,
          kicker: (op.kicker || "TIMELINE & EVOLUTION").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle,
          items: op.timelineItems.slice(0, 5).map((it, i) => ({
            date: String(it.date || `PHASE ${i + 1}`).trim(),
            title: String(it.title || "").trim(),
            desc: String(it.desc || "").trim()
          }))
        });
      } else if (t === "pillars" && Array.isArray(op.pillarItems) && op.pillarItems.length >= 2) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-pillars" : uid,
          type: "pillars",
          enabled: true,
          layout: pickLayout("pillars", op.layout, "architectural-pillars"),
          placement: op.placement || "Core Framework",
          rationale: op.rationale,
          kicker: (op.kicker || "CORE FRAMEWORK").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle,
          items: op.pillarItems.slice(0, 4).map((it, i) => ({
            num: String(i + 1).padStart(2, "0"),
            title: String(it.title || "").trim(),
            desc: String(it.desc || "").trim()
          }))
        });
      } else if (t === "quote" && op.headline) {
        visuals.push({
          id: typeCounts[t] === 1 ? "vis-quote" : uid,
          type: "quote",
          enabled: true,
          layout: pickLayout("quote", op.layout, "magazine-quote"),
          placement: op.placement || "Featured Callout",
          rationale: op.rationale,
          kicker: (op.kicker || "EDITORIAL INSIGHT").toUpperCase(),
          headline: op.headline,
          subtitle: op.subtitle || title
        });
      } else if (t === "custom" && op.svgBody) {
        const cleanSvg = sanitizeSvgBody(op.svgBody);
        if (cleanSvg) {
          visuals.push({
            id: typeCounts[t] === 1 ? "vis-custom" : uid,
            type: "custom",
            enabled: true,
            layout: "ai-bespoke",
            placement: op.placement || "Core Concept Section",
            rationale: op.rationale,
            kicker: (op.kicker || "BESPOKE VISUAL").toUpperCase(),
            headline: op.headline,
            subtitle: op.subtitle,
            diagramConcept: op.diagramConcept || op.headline,
            svgBody: cleanSvg
          });
        }
      }
    }

    const ds = parsed.designSystem || {};
    const designSystem = {
      themeName: ds.themeName || parsed.topicLabel || "Content Adaptive",
      rationale: ds.rationale || "",
      accent: normalizeHex(ds.accent, "#C91D35"),
      surface: normalizeHex(ds.surface, "#FFFFFF"),
      ink: normalizeHex(ds.ink, "#0F172A"),
      fontPairing: VALID_FONTS.includes(ds.fontPairing) ? ds.fontPairing : "clean-sans",
      headerStyle: VALID_HEADER_STYLES.includes(ds.headerStyle) ? ds.headerStyle : "dark-executive",
      canvasMotif: VALID_MOTIFS.includes(ds.canvasMotif) ? ds.canvasMotif : "dots"
    };

    res.json({
      mode: "gemini-ai",
      model,
      readTime,
      topic: {
        label: parsed.topicLabel || "Editorial",
        query: parsed.photoSearchQuery || title,
        imagePrompt: parsed.imagePrompt || `${parsed.topicLabel || ""} ${title}`.trim(),
        hits: parsed.detectedKeywords || []
      },
      designSystem,
      visuals
    });
  } catch (err) {
    console.error("Gemini analysis error:", err.message);
    res.json({ mode: "local-fallback", readTime, error: err.message, analysis: null });
  }
});

// POST /api/redesign-visual — AI Custom Content-Driven Layout Synthesizer for ANY visual card
app.post("/api/redesign-visual", async (req, res) => {
  const { visual, articleTitle = "", articleBody = "", instruction = "" } = req.body || {};
  const keys = getEffectiveKeys(req);
  if (!keys.geminiKey) {
    return res.status(400).json({ error: "Gemini API key is required for AI Custom Layout synthesis. Add one in .env or API Settings." });
  }
  if (!visual) {
    return res.status(400).json({ error: "Visual payload is required." });
  }

  const dims = visual.type === "stats" ? { w: 1200, h: 640 }
    : visual.type === "banner" ? { w: 1200, h: 630 }
    : visual.type === "quote" ? { w: 1200, h: 560 }
    : { w: 1200, h: 720 };

  const schema = {
    type: Type.OBJECT,
    properties: {
      designConcept: { type: Type.STRING, description: "Short name of the custom visual architecture created (e.g. 'Asymmetric Radar & Spec Dashboard', 'Radial Hub Matrix')." },
      svgBody: { type: Type.STRING, description: "Valid inner SVG elements ONLY (no outer <svg> tag) cleanly occupying the main canvas below y=175 down to y=" + (dims.h - 70) + " and x: 60..1140." }
    },
    required: ["designConcept", "svgBody"]
  };

  try {
    const isBanner = visual.type === "banner";
    const prompt = isBanner
      ? `You are a senior editorial art director designing a **Hero Blog Banner** (1200 x 630).
Re-imagine this Hero Banner into a fresh, publication-grade cover composition (e.g. asymmetric editorial split, bold Swiss typography cover, dark executive masthead, or minimal framed cover).
CRITICAL: This is a HERO BANNER, NOT an infographic, NOT a flowchart, NOT a process diagram, and NOT a data chart!
Display ONLY the banner's kicker (${visual.kicker || "EDITORIAL"}), headline ("${visual.headline}"), subtitle ("${visual.subtitle || ""}"), and tasteful geometric/editorial visual framing.
Place ALL inner SVG elements strictly inside x: 0..1200, y: 0..575 (brand footer sits at y: 578..630).

Article Context: ${articleTitle} — ${(articleBody || "").slice(0, 800)}
${instruction ? `USER DESIGN DIRECTION: ${instruction}` : ""}

STRICT SVG RULES:
1. Output ONLY valid XML inner SVG tags (<rect>, <circle>, <ellipse>, <line>, <path>, <polygon>, <text>, <tspan>, <g>, <defs>, <linearGradient>, <radialGradient>). NO outer <svg> tag, NO <script>, NO <foreignObject>.
2. Use double quotes on every attribute, close all tags, escape &, <, > in text.
3. Use ONLY theme placeholder tokens for colors & typography:
   {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} (and #FFFFFF on dark/accent fills).
4. Zero text overlap, generous padding, wrap headline cleanly so nothing clips.`
      : `You are a bespoke Swiss/editorial information designer.
Re-imagine the visual below into a completely original, NON-TEMPLATE SVG composition designed specifically around the meaning and structure of its data!
Never copy generic rectangular card grids unless framed uniquely (e.g., try radial hub-and-spoke, asymmetric hero + micro-metrics sidebar, tiered funnel/pyramid, schematic elevation/cross-section, comparative barbell/slope chart, quadrant matrix, engineering spec sheet, or circular cycle diagram).

TARGET CANVAS DIMENSIONS: ${dims.w} x ${dims.h} (masthead takes top y: 0..165, brand footer sits at y: ${dims.h - 52}..${dims.h}).
Place ALL your designed inner SVG elements strictly inside x: 60..1140, y: 185..${dims.h - 70}, filling the available area evenly without leaving large empty voids.

VISUAL DATA TO RENDER:
Type: ${visual.type}
Headline: ${visual.headline}
Subtitle: ${visual.subtitle}
Content Payload: ${JSON.stringify({
  items: visual.items,
  colA: visual.colA,
  colB: visual.colB,
  rows: visual.comparisonRows || visual.rows,
  diagramConcept: visual.diagramConcept
}, null, 2)}
Article Context: ${articleTitle} — ${(articleBody || "").slice(0, 1200)}
${instruction ? `USER DESIGN DIRECTION: ${instruction}` : ""}

STRICT SVG RULES:
1. Output ONLY valid XML inner SVG tags (<rect>, <circle>, <ellipse>, <line>, <path>, <polygon>, <text>, <tspan>, <g>, <defs>, <linearGradient>, <radialGradient>). NO outer <svg> tag, NO <script>, NO <foreignObject>.
2. Use double quotes on every attribute, close all tags, escape &, <, > in text.
3. Use ONLY theme placeholder tokens for colors & typography:
   {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} (and #FFFFFF on dark/accent fills).
4. Zero text overlap, generous internal padding (18-24px), wrap/truncate labels cleanly to fit widths.`;

    const { response, model } = await generateTextWithFallback(keys.geminiKey, prompt, {
      responseMimeType: "application/json",
      responseSchema: schema,
      temperature: 0.65
    });

    const parsed = JSON.parse(response.text);
    const cleanSvg = sanitizeSvgBody(parsed.svgBody);
    if (!cleanSvg) {
      return res.status(422).json({ error: "Generated custom SVG layout was empty." });
    }
    res.json({
      model,
      designConcept: parsed.designConcept || "AI Content-Driven Layout",
      customSvgOverride: cleanSvg
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/generate-diagram — Generate or regenerate a bespoke AI SVG diagram
app.post("/api/generate-diagram", async (req, res) => {
  const { title = "", body = "", concept = "" } = req.body || {};
  const keys = getEffectiveKeys(req);
  if (!keys.geminiKey) {
    return res.status(400).json({ error: "Gemini API key is required for bespoke AI diagrams. Add one in .env or API Settings." });
  }

  const schema = {
    type: Type.OBJECT,
    properties: {
      placement: { type: Type.STRING },
      rationale: { type: Type.STRING },
      kicker: { type: Type.STRING },
      headline: { type: Type.STRING },
      subtitle: { type: Type.STRING },
      diagramConcept: { type: Type.STRING },
      svgBody: { type: Type.STRING }
    },
    required: ["placement", "rationale", "kicker", "headline", "subtitle", "diagramConcept", "svgBody"]
  };

  try {
    const prompt = `You are a senior editorial information designer.
Design a publication-grade bespoke SVG conceptual diagram tailored specifically for this article.
${concept ? `REQUESTED DIAGRAM CONCEPT / VISUAL: ${concept}` : "Pick the sharpest visual metaphor (system topology, operating curve, 2x2 matrix, flywheel, hub-and-spoke, exploded anatomy, funnel, or decision flow)."}

Strict SVG Rules:
1. Output ONLY inner SVG elements (<rect>, <circle>, <line>, <path>, <polygon>, <text>, <g>, <defs>)—NO outer <svg>, NO <script>, NO <foreignObject>.
2. Center composition inside x: 65..1135, y: 185..635 on a 1200x720 canvas.
3. Use ONLY theme tokens: {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} (and #FFFFFF on dark/accent fills).
4. Valid XML attributes with double quotes; zero overlapping text.

ARTICLE TITLE: ${title}
ARTICLE BODY:
${body.slice(0, 10000)}`;

    const { response, model } = await generateTextWithFallback(keys.geminiKey, prompt, {
      responseMimeType: "application/json",
      responseSchema: schema,
      temperature: 0.55
    });

    const parsed = JSON.parse(response.text);
    const cleanSvg = sanitizeSvgBody(parsed.svgBody);
    if (!cleanSvg) {
      return res.status(422).json({ error: "Generated diagram was empty." });
    }
    res.json({
      model,
      diagram: {
        id: "vis-custom",
        type: "custom",
        enabled: true,
        layout: "ai-bespoke",
        placement: parsed.placement || "Core Concept Section",
        rationale: parsed.rationale,
        kicker: (parsed.kicker || "BESPOKE DIAGRAM").toUpperCase(),
        headline: parsed.headline,
        subtitle: parsed.subtitle,
        diagramConcept: parsed.diagramConcept || concept || "Bespoke Conceptual Diagram",
        svgBody: cleanSvg
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper: Clean query string into punchy photo search terms
function simplifyPhotoTerms(query) {
  const stop = new Set(["the", "a", "an", "and", "or", "for", "of", "in", "to", "with", "under", "on", "by", "from", "how", "why", "what", "is", "are", "vital", "role", "guide", "modern", "understanding", "article", "editorial"]);
  const words = String(query || "")
    .replace(/[^\w\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 2 && !stop.has(w.toLowerCase()));
  return words.slice(0, 5).join(" ") || String(query || "editorial architecture").slice(0, 50);
}

// Multi-Provider Clean Photography Search (Zero PDFs, Zero vintage book scans)
async function searchCleanPhotos(rawQuery, keys = {}) {
  const query = String(rawQuery || "modern engineering").trim();
  const simplified = simplifyPhotoTerms(query);

  // 1. Unsplash
  if (keys.unsplashKey) {
    try {
      const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(simplified)}&orientation=landscape&per_page=8&content_filter=high`;
      const resp = await fetch(url, { headers: { Authorization: `Client-ID ${keys.unsplashKey}` }, signal: AbortSignal.timeout(8000) });
      if (resp.ok) {
        const data = await resp.json();
        const photos = (data.results || []).map((p) => ({
          id: p.id,
          thumb: p.urls.small,
          full: p.urls.regular,
          credit: p.user ? p.user.name : "Unsplash",
          source: "Unsplash"
        }));
        if (photos.length) return { provider: "unsplash", query: simplified, photos };
      }
    } catch (e) {
      console.error("Unsplash error:", e.message);
    }
  }

  // 2. Pexels
  if (keys.pexelsKey) {
    try {
      const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(simplified)}&orientation=landscape&per_page=8`;
      const resp = await fetch(url, { headers: { Authorization: keys.pexelsKey }, signal: AbortSignal.timeout(8000) });
      if (resp.ok) {
        const data = await resp.json();
        const photos = (data.photos || []).map((p) => ({
          id: String(p.id),
          thumb: p.src.medium,
          full: p.src.large2x || p.src.large,
          credit: p.photographer || "Pexels",
          source: "Pexels"
        }));
        if (photos.length) return { provider: "pexels", query: simplified, photos };
      }
    } catch (e) {
      console.error("Pexels error:", e.message);
    }
  }

  // 3. Openverse Creative Commons High-Resolution Photography (Keyless!)
  const openverseQueries = [query, simplified, simplified.split(" ").slice(0, 3).join(" "), simplified.split(" ").slice(0, 2).join(" ")];
  const triedOv = new Set();
  for (const ovQ of openverseQueries) {
    const cleanQ = ovQ.trim();
    if (!cleanQ || triedOv.has(cleanQ.toLowerCase())) continue;
    triedOv.add(cleanQ.toLowerCase());
    try {
      const ovUrl = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(cleanQ)}&page_size=12&mature=false&extension=jpg,png`;
      const resp = await fetch(ovUrl, { headers: { "User-Agent": "EditorialForge/1.0" }, signal: AbortSignal.timeout(8000) });
      if (resp.ok) {
        const data = await resp.json();
        const photos = (data.results || [])
          .filter((p) => p.url && (!p.width || p.width >= 480) && (!p.width || !p.height || p.width >= p.height * 0.78))
          .slice(0, 8)
          .map((p) => ({
            id: String(p.id),
            thumb: p.thumbnail || p.url,
            full: p.url,
            credit: String(p.creator || p.title || "Openverse Photographer").slice(0, 40),
            source: "Openverse CC Photo"
          }));
        if (photos.length >= 2) {
          return { provider: "openverse", query: cleanQ, photos };
        }
      }
    } catch (e) {
      console.warn("Openverse error:", e.message);
    }
  }

  // 4. Wikipedia Curated Topic Hero Images (high editorial relevance, strictly bitmap)
  try {
    const wpUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(simplified)}&gsrlimit=10&prop=pageimages&piprop=original|thumbnail&pithumbsize=1200&format=json`;
    const resp = await fetch(wpUrl, { headers: { "User-Agent": "EditorialForge/1.0 (contact@editorialforge.local)" }, signal: AbortSignal.timeout(8000) });
    if (resp.ok) {
      const data = await resp.json();
      const pages = Object.values(data.query?.pages || {});
      const photos = [];
      for (const p of pages) {
        const orig = p.original?.source;
        const thumb = p.thumbnail?.source;
        const src = orig || thumb;
        if (!src) continue;
        // Reject SVGs, PDFs, TIFFs cleanly
        if (/\.(svg|pdf|tif|tiff|djvu|webm|ogv)(\?|$)/i.test(src)) continue;
        const w = p.original?.width || p.thumbnail?.width || 0;
        const h = p.original?.height || p.thumbnail?.height || 0;
        if (w && w < 450) continue;
        if (w && h && w < h * 0.75) continue;
        photos.push({
          id: "wp-" + p.pageid,
          thumb: thumb || src,
          full: src,
          credit: String(p.title || "Encyclopedic Photo").slice(0, 40),
          source: "Wikipedia Commons"
        });
      }
      if (photos.length) {
        return { provider: "wikipedia", query: simplified, photos: photos.slice(0, 8) };
      }
    }
  } catch (e) {
    console.warn("Wikipedia error:", e.message);
  }

  // 5. Strict Modern Wikimedia Bitmap Fallback (rejects vintage scans & non-bitmap MIME types!)
  try {
    const wmUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(simplified + " filetype:bitmap")}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|dimensions|mediatype&iiurlwidth=1200&format=json`;
    const resp = await fetch(wmUrl, { headers: { "User-Agent": "EditorialForge/1.0 (contact@editorialforge.local)" }, signal: AbortSignal.timeout(8000) });
    if (resp.ok) {
      const data = await resp.json();
      const pages = Object.values(data.query?.pages || {});
      const photos = [];
      for (const p of pages) {
        const info = p.imageinfo?.[0];
        if (!info || !info.url) continue;
        if (info.mediatype !== "BITMAP") continue;
        if (!/^image\/(jpeg|jpg|png|webp)$/i.test(info.mime || "")) continue;
        if (info.width && info.width < 500) continue;
        if (info.width && info.height && info.width < info.height * 0.75) continue;
        const rawTitle = String(p.title || "");
        // Exclude historical book/magazine/bulletin scans
        if (/(\b18\d\d\b|\b19[0-5]\d\b|bulletin|journal|magazine|dpla|page\s*\d+|scan|catalogue|patent)/i.test(rawTitle)) continue;
        const cleanTitle = rawTitle.replace(/^File:/i, "").replace(/\.[^.]+$/, "").replace(/_/g, " ");
        photos.push({
          id: String(p.pageid || Math.random()),
          thumb: info.thumburl || info.url,
          full: info.url,
          credit: cleanTitle.slice(0, 40),
          source: "Wikimedia Photo"
        });
      }
      if (photos.length) {
        return { provider: "wikimedia", query: simplified, photos: photos.slice(0, 8) };
      }
    }
  } catch (e) {
    console.error("Wikimedia photo search error:", e.message);
  }

  return { provider: "none", query: simplified, photos: [] };
}

// POST /api/generate-image — Real AI Image Generation, Gemini Custom Vector Artwork, or Clean Photo Search
app.post("/api/generate-image", async (req, res) => {
  const {
    prompt = "",
    style = "editorial-illustration",
    title = "",
    category = "",
    accent = "#C91D35",
    surface = "#FFFFFF",
    ink = "#0F172A"
  } = req.body || {};

  const cleanPrompt = String(prompt || title || "modern industrial engineering").trim();
  const keys = getEffectiveKeys(req);

  // Mode 1: Real Editorial Photography Search
  if (style === "photo" || style === "photo-search") {
    const result = await searchCleanPhotos(cleanPrompt, keys);
    if (!result.photos.length) {
      return res.status(404).json({ error: `No clean photographs found for "${cleanPrompt}". Try shorter keywords or switch to AI Editorial Illustration.` });
    }
    return res.json({
      mode: "photo-search",
      kind: "photos",
      provider: result.provider,
      photos: result.photos
    });
  }

  // Mode 2: Native AI Photorealistic Generation (Gemini Image / Imagen if key has image quota; clean fallback notice if free tier)
  if (style === "ai-photo" && keys.geminiKey) {
    const ai = new GoogleGenAI({ apiKey: keys.geminiKey });
    const imgPrompt = `Clean, sharp editorial photography or architectural render of: ${cleanPrompt}. Context: ${title || category}. Realistic studio/natural lighting, sharp focus, zero overlaid text, no distorted logos or artifacts.`;
    let quotaBlocked = false;
    for (const model of ["gemini-2.5-flash-image", "gemini-3.1-flash-image", "gemini-3-pro-image"]) {
      try {
        const resp = await ai.models.generateContent({
          model,
          contents: imgPrompt,
          config: { responseModalities: ["IMAGE"] }
        });
        const parts = resp.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p.inlineData && p.inlineData.data);
        if (imgPart) {
          const mime = imgPart.inlineData.mimeType || "image/png";
          return res.json({
            mode: "gemini-image",
            kind: "raster",
            model,
            dataUrl: `data:${mime};base64,${imgPart.inlineData.data}`,
            caption: `AI generated image for "${cleanPrompt.slice(0, 48)}"`
          });
        }
      } catch (e) {
        if (/\b(429|quota|RESOURCE_EXHAUSTED|billing)\b/i.test(String(e.message || ""))) {
          quotaBlocked = true;
          break;
        }
      }
    }

    // If native AI raster quota isn't enabled on this key, automatically try high-match real photography OR craft rich Gemini Vector Artwork cleanly!
    const photoResult = await searchCleanPhotos(cleanPrompt, keys);
    if (photoResult.photos.length) {
      return res.json({
        mode: "photo-fallback",
        kind: "photos",
        provider: photoResult.provider,
        photos: photoResult.photos,
        notice: quotaBlocked
          ? "Gemini Imagen/Image requires a billed key (Free tier limit is 0) — matched clean real photography for your prompt instead! Or choose 'AI Editorial Illustration' below."
          : "Matched real photography for your prompt."
      });
    }
  }

  // Mode 3: Gemini Subject-Specific Bespoke Artwork (Editorial Illustration, Technical Cutaway, 3D Isometric Scene, Conceptual Visual)
  if (keys.geminiKey) {
    const styleGuides = {
      "editorial-illustration": "Rich, publication-grade magazine editorial illustration with atmospheric depth gradients, layered lighting, specular highlights, crisp recognizable physical objects/scenes directly depicting the user prompt.",
      "technical-cutaway": "Precision architectural/engineering technical blueprint & mechanical cutaway illustration on deep slate-navy with crisp cyan/accent schematic lines, dimension ticks, bolt/flange/component geometry, and clean technical callouts depicting the exact subject.",
      "isometric-3d": "Clean, geometric 3D isometric modular architectural/system scene with distinct 3-face shaded extruded blocks, directional connectors, hardware/structural modules, cast shadows, and subtle floor grid directly representing the prompt.",
      "abstract-editorial": "Swiss modern art-directed editorial composition inspired by the subject's geometry, tension curves, rhythm bars, and layered frosted planes.",
      "ai-photo": "Photorealistic-inspired rich vector light-and-shadow editorial scene artwork depicting the exact subject with dramatic studio rim lighting and depth gradients."
    };

    const artSchema = {
      type: Type.OBJECT,
      properties: {
        caption: { type: Type.STRING, description: "One-line description of what was drawn." },
        bgColor: { type: Type.STRING, description: "Background hex color matching the visual tone." },
        svgBody: { type: Type.STRING, description: "Complete inner SVG elements ONLY (1200x630 canvas, NO <svg> wrapper tag) with <defs> gradients/filters and crisp visual artwork depicting the exact prompt subject." }
      },
      required: ["caption", "bgColor", "svgBody"]
    };

    try {
      const promptText = `You are a master editorial illustrator and technical vector artist (like The Economist, Stripe Press, Linear, or Pentagram).
Create a bespoke, immediately usable, crisp 1200x630 SVG artwork image directly illustrating: "${cleanPrompt}"
Style Direction: ${styleGuides[style] || styleGuides["editorial-illustration"]}
Article Context: ${title} (${category})
Brand Palette Hints: Primary Accent ${accent}, Ink ${ink}, Surface ${surface}.

CRITICAL QUALITY RULES:
1. Draw RECOGNIZABLE, SUBJECT-ACCURATE physical/conceptual scenes directly matching "${cleanPrompt}" — NEVER draw generic empty placeholder circles! (e.g., if asked for "oil & gas piping valves", draw insulated metallic pipes with 3D cylindrical linearGradients, bolted flanges, red/amber gate valve wheel, pressure gauge dial with tick needle, directional flow indicators; if asked for "cloud Kubernetes cluster", draw layered isometric server nodes, ingress router, glowing traffic arcs, database cylinders).
2. Output ONLY valid XML inner SVG tags (<defs>, <linearGradient>, <radialGradient>, <rect>, <circle>, <ellipse>, <path>, <polygon>, <line>, <text>, <g>) filling the full 1200x630 viewport.
3. NO outer <svg> tag, NO <script>, NO <foreignObject>, NO external image URLs. Use double quotes for all attributes, escape any & or < in text.
4. Make focal subject prominent around x: 250..1050, y: 70..560 so it looks awesome both standalone AND when used as a blog banner background.`;

      const { response, model } = await generateTextWithFallback(keys.geminiKey, promptText, {
        responseMimeType: "application/json",
        responseSchema: artSchema,
        temperature: 0.5
      });

      const parsed = JSON.parse(response.text);
      const wrapped = wrapStandaloneSvg(parsed.svgBody, 1200, 630, normalizeHex(parsed.bgColor, ink));
      return res.json({
        mode: "gemini-svg-art",
        kind: "svg",
        model,
        svg: wrapped,
        caption: parsed.caption || `Generated ${style} for "${cleanPrompt.slice(0, 45)}"`
      });
    } catch (err) {
      console.error("Gemini image-art error:", err.message);
      // Fall through to clean photo or local vector backup
    }
  }

  // Fallback when no Gemini key or all AI calls failed: try real photography first if ai-photo/illustration, else signal client local art
  if (style === "ai-photo" || style === "editorial-illustration") {
    const photoResult = await searchCleanPhotos(cleanPrompt, keys);
    if (photoResult.photos.length) {
      return res.json({
        mode: "photo-fallback",
        kind: "photos",
        provider: photoResult.provider,
        photos: photoResult.photos,
        notice: keys.geminiKey
          ? "AI artist temporarily busy — matched clean editorial photos for your prompt instead."
          : "Add Gemini API key in Settings for bespoke AI artwork — showing matched real photos in the meantime."
      });
    }
  }

  res.json({
    mode: "local-art-fallback",
    kind: "local-fallback",
    notice: keys.geminiKey ? "Using deterministic vector artwork." : "Add a Gemini API key in Settings for full AI prompt-accurate artwork generation."
  });
});

// GET /api/photos?query=... — Real topic-matched photography
app.get("/api/photos", async (req, res) => {
  const query = String(req.query.query || "modern engineering").trim();
  const keys = getEffectiveKeys(req);
  const result = await searchCleanPhotos(query, keys);
  res.json(result);
});

// GET /api/photo-proxy?url=... — Converts remote stock bitmap photo to base64 data URI cleanly
app.get("/api/photo-proxy", async (req, res) => {
  const targetUrl = String(req.query.url || "").trim();
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return res.status(400).json({ error: "Invalid photo URL." });
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return res.status(400).json({ error: "Invalid protocol." });
  }
  const host = parsed.hostname.toLowerCase();
  if (["localhost", "127.0.0.1", "0.0.0.0"].includes(host) || host.startsWith("192.168.") || host.startsWith("10.") || host.endsWith(".local")) {
    return res.status(400).json({ error: "Private IPs not allowed." });
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(targetUrl, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "EditorialForge/1.0 (+https://github.com/intilligentidiot/editorialforge-app)",
        "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8"
      }
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return res.status(502).json({ error: `Upstream photo fetch failed (HTTP ${resp.status}).` });
    }
    const contentType = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    // Strictly allow bitmap image formats ONLY (block PDFs, HTML pages, SVGs)
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(contentType)) {
      return res.status(422).json({ error: `Unsupported upstream media type (${contentType || "unknown"}) — expected JPEG/PNG/WebP.` });
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 1000) {
      return res.status(422).json({ error: "Upstream image was empty or too small." });
    }
    res.json({ dataUrl: `data:${contentType};base64,${buf.toString("base64")}` });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/import-url — Fetch a public blog/article URL and extract title + readable text
app.post("/api/import-url", async (req, res) => {
  const rawUrl = String((req.body && req.body.url) || "").trim();
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return res.status(400).json({ error: "Invalid URL format." });
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return res.status(400).json({ error: "Only http:// and https:// URLs are supported." });
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return res.status(400).json({ error: "Private/local network URLs are not allowed." });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const resp = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: { "User-Agent": "EditorialForge/1.0 (+https://localhost)" }
    });
    clearTimeout(timer);
    if (!resp.ok) {
      return res.status(502).json({ error: `Upstream returned HTTP ${resp.status}.` });
    }

    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    const rawText = await resp.text();

    if (contentType.includes("text/plain") || contentType.includes("text/markdown") || rawUrl.endsWith(".md")) {
      const lines = rawText.split(/\r?\n/);
      const h1 = lines.find((l) => /^#\s+/.test(l));
      const title = h1 ? h1.replace(/^#\s+/, "").trim() : parsed.hostname;
      const body = lines.filter((l) => l !== h1).join("\n").trim();
      return res.json({ title, body });
    }

    const decodeEntities = (s) =>
      s
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'");

    const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const h1Match = rawText.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const rawTitle = (h1Match && h1Match[1]) || (titleMatch && titleMatch[1]) || parsed.hostname;
    const title = decodeEntities(rawTitle.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 140);

    const articleMatch = rawText.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    let htmlChunk = articleMatch ? articleMatch[1] : rawText;
    htmlChunk = htmlChunk
      .replace(/<(script|style|noscript|svg|nav|header|footer|aside)[^>]*>[\s\S]*?<\/\1>/gi, "\n")
      .replace(/<\/(p|div|section|li|h[1-6]|blockquote|tr)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, " ");

    const body = decodeEntities(htmlChunk)
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l.length > 0)
      .join("\n")
      .slice(0, 25000);

    if (!body) {
      return res.status(422).json({ error: "Could not extract readable article text from that URL." });
    }
    res.json({ title, body });
  } catch (e) {
    res.status(500).json({ error: e.name === "AbortError" ? "URL request timed out." : e.message });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\nEditorialForge running at http://localhost:${PORT}`);
    console.log(`- Gemini AI Analysis: ${process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "your_gemini_api_key_here" ? "ENABLED" : "LOCAL FALLBACK + IN-APP KEYS"}`);
    console.log(`- Live Stock Photos:  ${process.env.UNSPLASH_ACCESS_KEY ? "UNSPLASH" : process.env.PEXELS_API_KEY ? "PEXELS" : "OPENVERSE + WIKIPEDIA CC + UPLOAD"}\n`);
  });
}

module.exports = app;
