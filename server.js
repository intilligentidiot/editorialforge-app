require("dotenv").config();
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { GoogleGenAI, Type } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 3000;
const BRAND_KITS_PATH = path.join(__dirname, "data", "brand-kits.json");

app.use(cors());
app.use(express.json({ limit: "4mb" }));
app.use(express.static(path.join(__dirname, "public")));

// Ensure data directory exists
if (!fs.existsSync(path.dirname(BRAND_KITS_PATH))) {
  fs.mkdirSync(path.dirname(BRAND_KITS_PATH), { recursive: true });
}
if (!fs.existsSync(BRAND_KITS_PATH)) {
  fs.writeFileSync(BRAND_KITS_PATH, "[]", "utf8");
}

function readBrandKits() {
  try {
    return JSON.parse(fs.readFileSync(BRAND_KITS_PATH, "utf8"));
  } catch {
    return [];
  }
}

function writeBrandKits(kits) {
  fs.writeFileSync(BRAND_KITS_PATH, JSON.stringify(kits, null, 2), "utf8");
}

// Health & Capability Status
app.get("/api/status", (_req, res) => {
  res.json({
    geminiEnabled: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "your_gemini_api_key_here"),
    unsplashEnabled: Boolean(process.env.UNSPLASH_ACCESS_KEY),
    pexelsEnabled: Boolean(process.env.PEXELS_API_KEY)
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
  writeBrandKits(kits);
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
  stats: ["kpi-strip", "highlight-split", "bar-chart", "big-type-grid"],
  process: ["horizontal-stepper", "bento-grid", "vertical-timeline", "cycle-loop"],
  comparison: ["editorial-table", "contrast-cards", "shift-ribbons", "dark-light-split"],
  checklist: ["two-col-checklist", "audit-list", "pillar-columns", "pocket-guide"],
  quote: ["magazine-quote", "dark-thesis"],
  timeline: ["milestone-track"],
  pillars: ["architectural-pillars"],
  custom: ["ai-bespoke"]
};

function pickLayout(type, requested, fallback) {
  const allowed = VALID_LAYOUTS[type] || [];
  return allowed.includes(requested) ? requested : fallback;
}

function sanitizeSvgBody(raw) {
  if (!raw) return "";
  let s = String(raw).trim();
  // Strip markdown code fences if model wrapped it in ```xml or ```svg
  s = s.replace(/^```(?:xml|svg)?\s*/i, "").replace(/\s*```$/i, "").trim();
  // Strip xml declaration and doctype
  s = s.replace(/<\?xml[^>]*\?>/gi, "").replace(/<!DOCTYPE[^>]*>/gi, "").trim();
  // Strip outer <svg ...> and </svg> if model wrapped it
  s = s.replace(/<svg\b[^>]*>/i, "").replace(/<\/svg>\s*$/i, "").trim();
  // Remove dangerous tags/attributes
  s = s.replace(/<(script|foreignObject|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  s = s.replace(/javascript:/gi, "");
  // Fix unescaped ampersands in text that would break SVG XML parser
  s = s.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;");
  return s;
}

// Gemini Structured Output Schema for Content Analysis
const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    topicLabel: { type: Type.STRING, description: "Short 2-3 word industry/domain label (e.g. 'Mechanical & CAD', 'Architecture & BIM', 'Healthcare Tech')." },
    photoSearchQuery: { type: Type.STRING, description: "3-5 word clean editorial photography search query for Unsplash/Pexels that authentically matches the article subject (no abstract AI terms)." },
    detectedKeywords: { type: Type.ARRAY, items: { type: Type.STRING }, description: "3-4 top domain keywords from the article." },
    banner: {
      type: Type.OBJECT,
      properties: {
        layout: { type: Type.STRING, description: "One of: split-editorial, photo-editorial, swiss-grid, editorial-framed, duotone-poster" },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        rationale: { type: Type.STRING }
      },
      required: ["kicker", "headline", "subtitle", "rationale"]
    },
    stats: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        layout: { type: Type.STRING, description: "One of: kpi-strip, highlight-split, bar-chart, big-type-grid" },
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              value: { type: Type.STRING },
              label: { type: Type.STRING },
              detail: { type: Type.STRING }
            },
            required: ["value", "label", "detail"]
          }
        }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "items"]
    },
    process: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        layout: { type: Type.STRING, description: "One of: horizontal-stepper, bento-grid, vertical-timeline, cycle-loop" },
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              step: { type: Type.STRING },
              title: { type: Type.STRING },
              desc: { type: Type.STRING }
            },
            required: ["step", "title", "desc"]
          }
        }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "items"]
    },
    comparison: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        layout: { type: Type.STRING, description: "One of: editorial-table, contrast-cards, shift-ribbons, dark-light-split" },
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        colA: { type: Type.STRING },
        colB: { type: Type.STRING },
        rows: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dimension: { type: Type.STRING },
              left: { type: Type.STRING },
              right: { type: Type.STRING }
            },
            required: ["dimension", "left", "right"]
          }
        }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "colA", "colB", "rows"]
    },
    checklist: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        layout: { type: Type.STRING, description: "One of: two-col-checklist, audit-list, pillar-columns, pocket-guide" },
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              detail: { type: Type.STRING }
            },
            required: ["title", "detail"]
          }
        }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "items"]
    },
    timeline: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              date: { type: Type.STRING, description: "Short year, quarter, or phase label (e.g. '2024', 'Q1 2025', 'Week 1')." },
              title: { type: Type.STRING },
              desc: { type: Type.STRING }
            },
            required: ["date", "title", "desc"]
          }
        }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "items"]
    },
    pillars: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              desc: { type: Type.STRING }
            },
            required: ["title", "desc"]
          }
        }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "items"]
    },
    quote: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        layout: { type: Type.STRING, description: "One of: magazine-quote, dark-thesis" },
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING, description: "The standalone pull-quote or thesis statement (40-185 chars)." },
        subtitle: { type: Type.STRING, description: "Brief source, attribution, or article context." }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle"]
    },
    customDiagram: {
      type: Type.OBJECT,
      nullable: true,
      description: "A bespoke, article-specific conceptual SVG diagram (e.g., flywheel, 2x2 matrix, architecture flow, funnel, hub-and-spoke, decision tree) tailored to the article's unique thesis.",
      properties: {
        placement: { type: Type.STRING },
        rationale: { type: Type.STRING },
        kicker: { type: Type.STRING },
        headline: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        diagramConcept: { type: Type.STRING, description: "Short description of the diagram type/metaphor (e.g. '2x2 Priority Matrix', 'Continuous Flywheel', 'Edge-to-Origin Architecture')." },
        svgBody: { type: Type.STRING, description: "Valid inner SVG elements ONLY (no outer <svg> tag) designed to fit cleanly inside x: 56..1144, y: 155..635 of a 1200x720 canvas. Use {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} placeholders for all colors and fonts." }
      },
      required: ["placement", "rationale", "kicker", "headline", "subtitle", "diagramConcept", "svgBody"]
    }
  },
  required: ["topicLabel", "photoSearchQuery", "detectedKeywords", "banner"]
};

// POST /api/analyze — Gemini AI article analysis with automatic heuristic fallback
app.post("/api/analyze", async (req, res) => {
  const { title = "", category = "", body = "" } = req.body || {};
  if (!body.trim() && !title.trim()) {
    return res.status(400).json({ error: "Please provide an article title or body text." });
  }

  const wordCount = body.trim() ? body.trim().split(/\s+/).length : 0;
  const readTime = Math.max(1, Math.round(wordCount / 200)) + " MIN READ";

  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "your_gemini_api_key_here");
  if (!hasGemini) {
    return res.json({ mode: "local-fallback", readTime, analysis: null });
  }

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const prompt = `You are a senior B2B editorial art director and information designer.
Analyze the following blog article and identify genuine opportunities for clean, publication-grade visuals (never AI-looking art).
Rules:
1. STRICT CONTENT FIDELITY & SELECTIVITY: Only include visual opportunities that are DIRECTLY and SUBSTANTIALLY grounded in the article text. Never invent numbers, fictional steps, or forced templates. If an article only highlights a few quantitative facts or benchmarks, output ONLY 'banner' and 'stats'. It is far better to return 2 highly relevant visuals than to force 5 irrelevant ones.
2. Condense all copy into crisp, scannable infographic text (short titles <= 42 chars, descriptions <= 115 chars).
3. Only include 'stats' if real quantitative numbers/units exist in the article.
4. Only include 'process' if an explicit sequential workflow, phase series, or step sequence is articulated.
5. Only include 'comparison' if the article directly contrasts two methodologies, tools, or eras.
6. Only include 'checklist' if there are genuine actionable verification or takeaway items.
7. Only include 'timeline' if there are concrete chronological dates, quarters, or years.
8. Only include 'pillars' if there are 3+ distinct foundational concepts explicitly named.
9. Only include 'quote' if an authentic quoted sentence or executive statement exists in the text.
10. Only include 'customDiagram' if the article explains a complex system architecture, pipeline, or conceptual model. For 'customDiagram.svgBody':
    - Output ONLY inner SVG elements (<rect>, <circle>, <line>, <path>, <polygon>, <text>, <g>)—no outer <svg> tag, no <script>, no <style>. Always use double quotes on SVG attributes.
    - Center the composition horizontally around x=600, keeping all coordinates strictly within x: 80..1120 and y: 180..625 (on a 1200x720 canvas).
    - Use ONLY these theme tokens for colors/fonts: {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} (and #FFFFFF on dark/accent fills).
    - Ensure zero overlapping text, generous padding, and crisp hierarchy.
11. Choose the most fitting 'layout' for each visual based on the article's tone.
12. For 'photoSearchQuery', write a concrete, realistic editorial photography query matching the exact subject of the article (e.g. 'oil and gas high pressure pipeline valves').

ARTICLE TITLE: ${title}
CATEGORY: ${category}
ARTICLE BODY:
${body}`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: ANALYSIS_SCHEMA,
        temperature: 0.35
      }
    });

    const parsed = JSON.parse(response.text);
    const visuals = [];

    if (parsed.banner) {
      visuals.push({
        id: "vis-banner",
        type: "banner",
        enabled: true,
        layout: pickLayout("banner", parsed.banner.layout, "split-editorial"),
        placement: "Top of Article (Hero)",
        rationale: parsed.banner.rationale,
        kicker: (parsed.banner.kicker || category || "EDITORIAL").toUpperCase(),
        headline: parsed.banner.headline || title,
        subtitle: parsed.banner.subtitle || "",
        meta: readTime
      });
    }
    if (parsed.customDiagram && parsed.customDiagram.svgBody) {
      const cleanSvg = sanitizeSvgBody(parsed.customDiagram.svgBody);
      if (cleanSvg) {
        visuals.push({
          id: "vis-custom",
          type: "custom",
          enabled: true,
          layout: "ai-bespoke",
          placement: parsed.customDiagram.placement || "Core Concept Section",
          rationale: parsed.customDiagram.rationale,
          kicker: (parsed.customDiagram.kicker || "CONCEPT DIAGRAM").toUpperCase(),
          headline: parsed.customDiagram.headline,
          subtitle: parsed.customDiagram.subtitle,
          diagramConcept: parsed.customDiagram.diagramConcept || "Bespoke Conceptual Diagram",
          svgBody: cleanSvg
        });
      }
    }
    if (parsed.stats && Array.isArray(parsed.stats.items) && parsed.stats.items.length >= 2) {
      visuals.push({
        id: "vis-stats",
        type: "stats",
        enabled: true,
        layout: pickLayout("stats", parsed.stats.layout, "kpi-strip"),
        placement: parsed.stats.placement || "After Introduction",
        rationale: parsed.stats.rationale,
        kicker: (parsed.stats.kicker || "KEY BENCHMARKS").toUpperCase(),
        headline: parsed.stats.headline,
        subtitle: parsed.stats.subtitle,
        items: parsed.stats.items.slice(0, 3)
      });
    }
    if (parsed.process && Array.isArray(parsed.process.items) && parsed.process.items.length >= 2) {
      visuals.push({
        id: "vis-process",
        type: "process",
        enabled: true,
        layout: pickLayout("process", parsed.process.layout, "horizontal-stepper"),
        placement: parsed.process.placement || "Workflow Section",
        rationale: parsed.process.rationale,
        kicker: (parsed.process.kicker || "PROCESS ARCHITECTURE").toUpperCase(),
        headline: parsed.process.headline,
        subtitle: parsed.process.subtitle,
        items: parsed.process.items.slice(0, 4).map((it, i) => ({
          step: String(it.step || i + 1).padStart(2, "0"),
          title: it.title,
          desc: it.desc
        }))
      });
    }
    if (parsed.comparison && Array.isArray(parsed.comparison.rows) && parsed.comparison.rows.length >= 2) {
      visuals.push({
        id: "vis-comparison",
        type: "comparison",
        enabled: true,
        layout: pickLayout("comparison", parsed.comparison.layout, "editorial-table"),
        placement: parsed.comparison.placement || "Comparison Section",
        rationale: parsed.comparison.rationale,
        kicker: (parsed.comparison.kicker || "SIDE-BY-SIDE COMPARISON").toUpperCase(),
        headline: parsed.comparison.headline,
        subtitle: parsed.comparison.subtitle,
        colA: parsed.comparison.colA,
        colB: parsed.comparison.colB,
        rows: parsed.comparison.rows.slice(0, 4)
      });
    }
    if (parsed.checklist && Array.isArray(parsed.checklist.items) && parsed.checklist.items.length >= 2) {
      visuals.push({
        id: "vis-checklist",
        type: "checklist",
        enabled: true,
        layout: pickLayout("checklist", parsed.checklist.layout, "two-col-checklist"),
        placement: parsed.checklist.placement || "End of Article",
        rationale: parsed.checklist.rationale,
        kicker: (parsed.checklist.kicker || "ACTIONABLE CHECKLIST").toUpperCase(),
        headline: parsed.checklist.headline,
        subtitle: parsed.checklist.subtitle,
        items: parsed.checklist.items.slice(0, 6).map((it) => {
          const t = String(it.title || "").trim();
          const d = String(it.detail || "").trim();
          const combined = t && d && !d.toLowerCase().startsWith(t.toLowerCase()) ? `${t}: ${d}` : (d || t);
          return { detail: combined };
        })
      });
    }
    if (parsed.timeline && Array.isArray(parsed.timeline.items) && parsed.timeline.items.length >= 3) {
      visuals.push({
        id: "vis-timeline",
        type: "timeline",
        enabled: true,
        layout: "milestone-track",
        placement: parsed.timeline.placement || "Chronology / Roadmap Section",
        rationale: parsed.timeline.rationale,
        kicker: (parsed.timeline.kicker || "TIMELINE & EVOLUTION").toUpperCase(),
        headline: parsed.timeline.headline,
        subtitle: parsed.timeline.subtitle,
        items: parsed.timeline.items.slice(0, 4).map((it, i) => ({
          date: String(it.date || `PHASE ${i + 1}`).trim(),
          title: String(it.title || "").trim(),
          desc: String(it.desc || "").trim()
        }))
      });
    }
    if (parsed.pillars && Array.isArray(parsed.pillars.items) && parsed.pillars.items.length >= 3) {
      visuals.push({
        id: "vis-pillars",
        type: "pillars",
        enabled: true,
        layout: "architectural-pillars",
        placement: parsed.pillars.placement || "Core Framework Section",
        rationale: parsed.pillars.rationale,
        kicker: (parsed.pillars.kicker || "STRATEGIC FRAMEWORK").toUpperCase(),
        headline: parsed.pillars.headline,
        subtitle: parsed.pillars.subtitle,
        items: parsed.pillars.items.slice(0, 4).map((it, i) => ({
          num: String(i + 1).padStart(2, "0"),
          title: String(it.title || "").trim(),
          desc: String(it.desc || "").trim()
        }))
      });
    }
    if (parsed.quote && parsed.quote.headline) {
      visuals.push({
        id: "vis-quote",
        type: "quote",
        enabled: true,
        layout: pickLayout("quote", parsed.quote.layout, "magazine-quote"),
        placement: parsed.quote.placement || "Featured Insight Callout",
        rationale: parsed.quote.rationale,
        kicker: (parsed.quote.kicker || "EDITORIAL INSIGHT").toUpperCase(),
        headline: parsed.quote.headline,
        subtitle: parsed.quote.subtitle || title
      });
    }

    res.json({
      mode: "gemini-ai",
      readTime,
      topic: {
        label: parsed.topicLabel || "Editorial",
        query: parsed.photoSearchQuery || title,
        hits: parsed.detectedKeywords || []
      },
      visuals
    });
  } catch (err) {
    console.error("Gemini analysis error:", err.message);
    res.json({ mode: "local-fallback", readTime, error: err.message, analysis: null });
  }
});

// POST /api/generate-diagram — Generate or regenerate a bespoke AI SVG diagram for the article
app.post("/api/generate-diagram", async (req, res) => {
  const { title = "", body = "", concept = "" } = req.body || {};
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "your_gemini_api_key_here");
  if (!hasGemini) {
    return res.status(400).json({ error: "GEMINI_API_KEY is required to generate custom AI diagrams." });
  }

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const prompt = `You are a senior editorial information designer.
Design a clean, publication-grade bespoke SVG diagram for this article.
${concept ? `REQUESTED DIAGRAM CONCEPT: ${concept}` : "Choose the best visual metaphor (e.g., 2x2 matrix, flywheel, system architecture, funnel, hub-and-spoke, or decision tree)."}

Strict SVG Rules:
1. Output ONLY inner SVG elements (<rect>, <circle>, <line>, <path>, <polygon>, <text>, <g>)—NO outer <svg> tag, NO <script>, NO <style>.
2. Fit all elements strictly inside x: 56..1144 and y: 155..635 (for a 1200x720 canvas).
3. Use ONLY these exact placeholder tokens for colors & fonts:
   {{ACCENT}}, {{SURFACE}}, {{INK}}, {{MUTED_INK}}, {{HAIRLINE}}, {{SOFT_TINT}}, {{FONT_HEADING}}, {{FONT_BODY}}, {{FONT_MONO}} (plus #FFFFFF on dark/accent fills).
4. Ensure zero overlapping text, generous padding, and crisp hierarchy.

ARTICLE TITLE: ${title}
ARTICLE BODY:
${body}`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: ANALYSIS_SCHEMA.properties.customDiagram,
        temperature: 0.45
      }
    });

    const parsed = JSON.parse(response.text);
    const cleanSvg = sanitizeSvgBody(parsed.svgBody);
    if (!cleanSvg) {
      return res.status(422).json({ error: "Generated diagram was empty." });
    }
    res.json({
      diagram: {
        id: "vis-custom",
        type: "custom",
        enabled: true,
        layout: "ai-bespoke",
        placement: parsed.placement || "Core Concept Section",
        rationale: parsed.rationale,
        kicker: (parsed.kicker || "CONCEPT DIAGRAM").toUpperCase(),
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

// GET /api/photos?query=... — Real topic-matched photography from Unsplash or Pexels
app.get("/api/photos", async (req, res) => {
  const query = String(req.query.query || "modern engineering").trim();

  if (process.env.UNSPLASH_ACCESS_KEY) {
    try {
      const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&orientation=landscape&per_page=6&content_filter=high`;
      const resp = await fetch(url, {
        headers: { Authorization: `Client-ID ${process.env.UNSPLASH_ACCESS_KEY}` }
      });
      if (resp.ok) {
        const data = await resp.json();
        const photos = (data.results || []).map((p) => ({
          id: p.id,
          thumb: p.urls.small,
          full: p.urls.regular,
          credit: p.user ? p.user.name : "Unsplash",
          source: "Unsplash"
        }));
        if (photos.length) return res.json({ provider: "unsplash", query, photos });
      }
    } catch (e) {
      console.error("Unsplash error:", e.message);
    }
  }

  if (process.env.PEXELS_API_KEY) {
    try {
      const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=landscape&per_page=6`;
      const resp = await fetch(url, {
        headers: { Authorization: process.env.PEXELS_API_KEY }
      });
      if (resp.ok) {
        const data = await resp.json();
        const photos = (data.photos || []).map((p) => ({
          id: String(p.id),
          thumb: p.src.medium,
          full: p.src.large2x || p.src.large,
          credit: p.photographer || "Pexels",
          source: "Pexels"
        }));
        if (photos.length) return res.json({ provider: "pexels", query, photos });
      }
    } catch (e) {
      console.error("Pexels error:", e.message);
    }
  }

  // Open & Keyless live photo search via Wikimedia Commons (rich library of industrial, energy, engineering, and science photos)
  try {
    const wmUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=imageinfo&iiprop=url&iiurlwidth=1200&format=json`;
    const resp = await fetch(wmUrl, { headers: { "User-Agent": "EditorialForge/1.0 (contact@editorialforge.local)" } });
    if (resp.ok) {
      const data = await resp.json();
      const pages = Object.values(data.query?.pages || {});
      const photos = [];
      for (const p of pages) {
        const info = p.imageinfo?.[0];
        if (info && info.url && !/\.(svg|tif|tiff|pdf|ogg|ogv)$/i.test(info.url)) {
          const thumb = info.thumburl || info.url;
          const full = info.url;
          const cleanTitle = String(p.title || "").replace(/^File:/i, "").replace(/\.[^.]+$/, "").replace(/_/g, " ");
          photos.push({
            id: String(p.pageid || Math.random()),
            thumb,
            full,
            credit: cleanTitle.slice(0, 36),
            source: "Public Domain / Wikimedia"
          });
        }
      }
      if (photos.length) {
        return res.json({ provider: "wikimedia", query, photos });
      }
    }
  } catch (e) {
    console.error("Wikimedia photo search error:", e.message);
  }

  res.json({ provider: "none", query, photos: [] });
});

// GET /api/photo-proxy?url=... — Converts remote stock photo to base64 data URI for clean CORS-free PNG export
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
  // SSRF guard
  const host = parsed.hostname.toLowerCase();
  if (["localhost", "127.0.0.1", "0.0.0.0"].includes(host) || host.startsWith("192.168.") || host.startsWith("10.") || host.endsWith(".local")) {
    return res.status(400).json({ error: "Private IPs not allowed." });
  }
  try {
    const resp = await fetch(targetUrl, { headers: { "User-Agent": "EditorialForge/1.0" } });
    if (!resp.ok) return res.status(502).json({ error: "Upstream photo fetch failed." });
    const contentType = resp.headers.get("content-type") || "image/jpeg";
    const buf = Buffer.from(await resp.arrayBuffer());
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

app.listen(PORT, () => {
  console.log(`\nEditorialForge running at http://localhost:${PORT}`);
  console.log(`- Gemini AI Analysis: ${process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "your_gemini_api_key_here" ? "ENABLED" : "LOCAL FALLBACK (add GEMINI_API_KEY in .env)"}`);
  console.log(`- Live Stock Photos:  ${process.env.UNSPLASH_ACCESS_KEY ? "UNSPLASH" : process.env.PEXELS_API_KEY ? "PEXELS" : "BUILT-IN CURATED + UPLOAD (add UNSPLASH_ACCESS_KEY or PEXELS_API_KEY in .env)"}\n`);
});
