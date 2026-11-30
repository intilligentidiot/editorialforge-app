# EditorialForge — Blog Visual & Infographic Generator

A complete, self-hosted web application that reads any blog post or article, identifies high-impact visual opportunities, matches authentic topic-relevant editorial photography, and renders crisp, non-AI-looking blog banners and infographics (exportable as 2x PNG or Figma-ready SVG).

## Features
- **AI Content Analyzer (`/api/analyze`)**: Uses **Gemini 2.5 Flash** with strict JSON schema outputs to scan any article for key metrics, workflows, comparisons, and checklists—plus generates a clean editorial photo search query tailored to the article's exact subject. Works out-of-the-box with a built-in local analyzer even before adding an API key.
- **Topic-Matched Photography (`/api/photos` + `/api/photo-proxy`)**: Connects to **Unsplash** or **Pexels** to fetch real editorial photos for any niche (mechanical engineering, architecture, healthcare, SaaS, finance, etc.) and includes 5 built-in offline editorial photos plus custom photo upload.
- **Agency-Grade Non-AI Templates**:
  - **Blog Banners**: Magazine Cover, Feature Photo, Report Collage
  - **Key Metrics**: Radial Data Gauges, Spotlight Poster
  - **Process Flows**: Interlocking Chevron Pipeline, Connected Roadmap
  - **Comparisons**: VS Split Poster, Scorecard Matrix
  - **Checklists**: Framed Poster Grid, Vertical Spine Playbook
- **Persistent Brand Kits (`/api/brand-kits`)**: Save and switch between company color palettes, typography pairings, and brand footer settings stored in `data/brand-kits.json`.
- **High-DPI Export**: One-click **2x PNG**, **Figma-ready SVG**, and **Copy SVG**.

## Quick Start (3 Steps)

1. **Install dependencies** (requires Node.js 18+):
   ```bash
   npm install
   ```

2. **Configure your API keys**:
   ```bash
   cp .env.example .env
   ```
   Open `.env` and add:
   - `GEMINI_API_KEY` (free from [Google AI Studio](https://aistudio.google.com/apikey)) — enables full AI article analysis for any topic.
   - `UNSPLASH_ACCESS_KEY` (free from [Unsplash Developers](https://unsplash.com/developers)) or `PEXELS_API_KEY` (free from [Pexels API](https://www.pexels.com/api/)) — enables live topic-matched editorial photography across any industry.

3. **Run the app**:
   ```bash
   npm start
   ```
   Open **http://localhost:3000** in your browser.
