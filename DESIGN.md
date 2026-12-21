---
name: Inferenx (Dark Mode — Expo.dev Tokens + Temper AppShell)
colors:
  surface: '#0c0d0e'
  on-surface: '#edeef0'
  primary: '#ffffff'
  primary-container: '#18191b'
  secondary: '#b0b4ba'
  accent: '#0090ff'
  outline: '#363a3f'
---

# Design System: Inferenx

> Extracted from live `expo.dev` dark-mode stylesheets (`static.expo.dev`) and full-page visual capture (`expo-dev.png`), strictly scoped to **dark mode only**, and paired with the `/app/*` AppShell geometry ported from `deyoungjohn/temper` (`temper.incepture.dev`). Formatted for Google Stitch compatibility (`extract-design-md`, adapted from `google-labs-code/stitch-skills`, Apache-2.0).

## 1. Visual Theme & Atmosphere

Inferenx inhabits a precision-engineered, deep-obsidian developer atmosphere modeled directly on `expo.dev`'s dark theme. The canvas sits in near-black cool charcoal (`#0c0d0e` and `#111113`), letting crisp white display typography, subtle hairline card borders, and luminous monochrome focal graphics command attention without neon clutter or decorative gradients. Generous vertical breathing room separates editorial marketing sections on external pages (`/` and `/docs`), while in-app workspaces (`/app/*`) shift into the disciplined, high-signal density of `temper.incepture.dev`'s floating-sidebar AppShell—balancing tabular numeric telemetry, streaming token output, and cryptographic receipt verification with zero visual noise.

## 2. Color Palette & Roles

*All tokens below were extracted directly from `expo.dev`'s live `.dark-theme` CSS custom properties. Light mode is intentionally omitted for Inferenx.*

### Primary Foundation
- **Obsidian Screen Canvas** (`#0c0d0e`, `--expo-theme-background-screen`): Deepest root viewport background for landing pages and the `/app/*` shell backdrop.
- **Graphite Default Base** (`#111113`, `--slate-1`): Primary surface base for top-level panels, code blocks, and inverted button text.
- **Carbon Subtle Surface** (`#18191b`, `--slate-2`): Primary card, floating sidebar, page header, and bento tile surface.
- **Charcoal Elevated Element** (`#212225`, `--slate-3`): Nested containers, icon badges, input wells, and active pill fills.
- **Slate Interactive Hover** (`#272a2d`, `--slate-4`): Hover background for neutral buttons, table rows, and list controls.
- **Slate Selected State** (`#2e3135`, `--slate-5`): Selected tabs, active list items, and secondary hairline borders.
- **Steel Hairline Border** (`#363a3f`, `--slate-6`): Default 1px structural border separating cards, drawers, and inputs.
- **Gunmetal Strong Border** (`#43484e`, `--slate-7`): Emphasized focus or hovered card outlines.

### Accent & Interactive
- **Pure White Primary CTA** (`#ffffff`, `--expo-theme-button-primary-background`): High-contrast pill primary buttons (`Get started`, `Launch Playground`, `Open Channel`) paired with Graphite Default Base (`#111113`) text.
- **Electric Cobalt Accent** (`#0090ff`, `--blue-9`): Primary interactive accent for active sidebar indicators, focus rings, accent buttons, and telemetry highlights.
- **Sky Link Blue** (`#70b8ff`, `--blue-11`): Inline text links (`Learn more >`, Stellar Expert transaction links) and secondary interactive callouts.
- **Deep Cobalt Wash** (`#0d2847`, `--blue-3`): Subtle tinted fill for informational callouts and selected network badges, paired with Cobalt Border (`#205d9e`, `--blue-7`).
- **Warm Amber Ambient Glow** (`#ffc53d`, `--amber-9` / `#302008`, `--amber-3`): Restrained atmospheric glow reserved for featured AI/MCP bento highlights and experimental contract notices.

### Typography & Text Hierarchy
- **Alabaster Primary Ink** (`#edeef0`, `--slate-12`): Headings, KPI figures, primary body copy, and active navigation labels.
- **Cool Silver Secondary Ink** (`#b0b4ba`, `--slate-11`): Supporting descriptions, card subcopy, and inactive navigation items.
- **Muted Pewter Tertiary Ink** (`#777b84`, `--slate-10`): Captions, timestamps, table headers, and metadata labels.
- **Dim Slate Placeholder** (`#696e77`, `--slate-9`): Input placeholders and disabled control labels.

### Functional States
- **Emerald Verified Success** (`#3dd68c` text / `#30a46c` solid / `#132d21` wash / `#28684a` border): Open channel indicators, verified `mpp_receipt` signatures, and confirmed on-chain settlements.
- **Amber Caution & Experimental** (`#ffca16` text / `#ffc53d` solid / `#302008` wash / `#714f19` border): Unaudited `one-way-channel` safety notices, pending refund waiting periods, and Mainnet deposit caps.
- **Crimson Dispute & Error** (`#ff9592` text / `#e5484d` solid / `#3b1219` wash / `#8c333a` border): `CHANNEL_CLOSING` dispute guards, missed-checkpoint aborts, and destructive actions (`Dispute / Close`).
- **Orchid Preview & Protocol Tag** (`#d19dff` text / `#8e4ec6` solid / `#301c3b` wash / `#664282` border): Protocol 30 ("Bell") and Mode A `stream-checkpoint` capability badges.

## 3. Typography Rules

- **Primary Sans Family:** `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` — clean neo-grotesque geometry engineered for dark-screen legibility and crisp numeric alignment.
- **Monospace Family:** `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace` — used for Stellar contract IDs (`C...`), public keys (`G...`), stroop amounts, CLI commands, HTTP 402 headers, and `mpp_checkpoint` / `mpp_receipt` JSON payloads.
- **Numeric Discipline:** All stroop balances, token counters, USD per-1M rates, and KPI cards enforce `font-variant-numeric: tabular-nums` so live streaming meters never jitter horizontally.

| Level | Size | Weight | Line Height | Letter Spacing | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Display Hero (H1)** | `48px–56px` | `600` (SemiBold) | `1.08` | `-0.03em` | Landing hero headline & bold metric strip |
| **Section Heading (H2)** | `32px–36px` | `600` (SemiBold) | `1.15` | `-0.025em` | Landing section headers & centered feature callouts |
| **App Page Title (H1)** | `24px–28px` | `600` (SemiBold) | `1.2` | `-0.025em` | `/app/*` Temper `PageHeader` titles |
| **Card Title (H3)** | `18px–20px` | `600` (SemiBold) | `1.3` | `-0.015em` | Bento cards, `SectionCard` headers |
| **Body Default** | `14px–15px` | `400` (Regular) | `1.6` | `0em` | Paragraphs, streaming chat output, docs prose |
| **UI Control / Nav** | `13px–14px` | `500` (Medium) | `1.4` | `-0.01em` | Buttons, sidebar links, tabs, pills |
| **Micro Label / Mono** | `11px–12px` | `500` (Medium) | `1.4` | `0.02em` | Table headers, timestamps, contract hashes, status chips |

## 4. Component Stylings

- **Buttons:** Primary actions on marketing and key workspace CTAs use full pill-shaped corners (`9999px`) in Pure White (`#ffffff`) with Graphite (`#111113`) semibold text and subtle darkening on hover. Secondary actions use Charcoal (`#212225`) fills with Steel hairline borders (`#363a3f`) and Alabaster text, transitioning to Slate Hover (`#272a2d`). In-app utility controls inside `/app/*` use softly rounded `8px–10px` control radii matching Temper's AppShell density.
- **Cards & Bento Containers:** Built on Carbon Subtle Surface (`#18191b`) with a 1px Steel Hairline Border (`#363a3f` or `#2e3135`) and generous `16px–20px` corners on landing bento cards (`16px` `rounded-card` inside `/app/*`). Elevation relies on crisp surface stepping (`#0c0d0e` → `#18191b` → `#212225`) and subtle inner top-edge highlights (`inset 0 1px 0 rgba(255,255,255,0.05)`) rather than heavy drop shadows.
- **External Navigation Bar:** Sticky full-width dark glass header (`#0c0d0e/85` with backdrop blur) containing the geometric Inferenx mark on the left, calm muted links in the center-left, and a GitHub badge + crisp white pill `Launch App` CTA on the right.
- **In-App Floating Sidebar (Ported from Temper):** Sticky full-height floating rounded card (`240px` expanded, `72px` collapsed with persistent toggle) inset `12px–16px` from the left viewport edge. Contains brand header + collapse toggle, compact search input, primary nav list with an elevated active pill and a `2px` Electric Cobalt left accent bar, bottom resource links (`/docs`, `/llms.txt`), and a Stellar Wallet / Ephemeral Session status button at the foot. Collapses into a sticky mobile topbar + slide-out drawer below `768px`.
- **Inputs & Inspector Drawers:** Dark Graphite (`#111113`) wells with `1px` Steel borders (`#363a3f`), `10px` corners, and subtle Electric Cobalt focus rings. Monospace code and raw HTTP 402 / `mpp_checkpoint` / `mpp_receipt` inspectors render inside recessed `#111113` panes with tabular timestamps and one-click copy buttons.
- **Signature Components:**
  - *Live Stroop Burn Gauge:* Compact horizontal progress bar showing `billed / committed / deposited` stroops in real time during Mode A streaming.
  - *4-Step Interactive Workflow Panel:* Expo-inspired left-rail step accordion (`Open`, `Stream`, `Settle`, `Dispute`) paired with an isometric SVG channel state diagram.
  - *Unaudited Contract Safety Banner:* Compact Amber-tinted pill/strip disclosing experimental `one-way-channel` status and active deposit cap without obstructing the workspace.

## 5. Layout Principles

- **External Pages (`/` and `/docs`):** Centered `1200px` max-width container with `24px` horizontal padding and generous `80px–112px` vertical rhythm between major story sections. Asymmetric hero (left headline/CTAs, center focal emblem, right feature callout), alternating 2-column and asymmetric 12-column bento grids, and full-width product showcase frames.
- **In-App Workspace (`/app/*`):** Flex layout with the sticky `240px`/`72px` floating sidebar on the left and a scrollable main column capped at `1280px` (`px-4 py-5 sm:px-6 md:px-7 md:py-6`). Every page opens with a Temper-style `PageHeader` card followed by a 4-column responsive KPI grid (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4`) and modular `SectionCard` panels.
- **Responsive Breakpoints:** Mobile-first stacking (`< 768px` switches sidebar to `MobileNav` + `Drawer`), 2-column tablet grids (`768px–1024px`), and full multi-column bento/workspace layouts (`>= 1024px`).

## 6. Design System Notes for Stitch Generation

- **Atmosphere Descriptors:** Dark-only developer infrastructure aesthetic; deep obsidian `#0c0d0e` canvas; crisp `#ffffff` pill CTAs; hairline `#363a3f` borders on `#18191b` carbon cards; restrained Electric Cobalt `#0090ff` and Sky Link Blue `#70b8ff` accents; `Inter` display sans paired with `JetBrains Mono` tabular telemetry; zero neon gradients or visual clutter.
- **Example Component Prompt 1 (Landing Hero):** *Design a dark-mode developer infrastructure hero on an Obsidian Screen Canvas (`#0c0d0e`) using Inter semibold display typography in Alabaster (`#edeef0`). Place a left-aligned headline "Pay-per-token AI infrastructure" with a Pure White (`#ffffff`) pill primary button and ghost secondary button, a luminous white geometric mark centered over a subtle radial dot field, and a right-aligned "New · Protocol 30" pill badge with concise copy in Cool Silver (`#b0b4ba`).*
- **Example Component Prompt 2 (AppShell Playground):** *Design a dark-mode AI inference workspace inside a floating-sidebar AppShell (`240px` Carbon `#18191b` sidebar with `1px` Steel `#363a3f` border and Electric Cobalt `#0090ff` active nav bar). Include a Temper-style PageHeader, a live Stroop Burn Gauge in JetBrains Mono tabular numerals, a streaming chat pane, and a recessed Graphite (`#111113`) inspector drawer showing `mpp_checkpoint` events and an Emerald (`#3dd68c`) verified `mpp_receipt` badge.*
- **Example Component Prompt 3 (Transparency Dashboard):** *Design a dark-mode channel transparency overview with four Carbon (`#18191b`) KPI cards featuring tabular Alabaster figures (`#edeef0`) and muted labels (`#777b84`), followed by a clean data table of recent Stellar `open`, `top_up`, `settle`, and `close` transactions with Sky Link Blue (`#70b8ff`) Stellar Expert links.*
- **Iteration Guidance:** Keep dark surfaces strictly stepped (`#0c0d0e` → `#111113` → `#18191b` → `#212225`); never introduce light backgrounds or heavy drop shadows; preserve `tabular-nums` on every financial or token counter; keep functional colors (Emerald, Amber, Crimson) strictly semantic.
