# VLP Manual HTML Formatter & XML Builder

## About

**VLP Manual HTML Formatter & XML Builder** is a self-contained, air-gapped authoring studio built for **VMware Lab Platform (VLP)** instructors and technical manual developers. VLP's rich-text CKEditor frequently injects incompatible Word/Office inline styles, breaks dark-mode contrast with opaque table/list backgrounds, and scatters micro-steps across dozens of legacy XML nodes.

This application converts raw text, draft notes, and legacy `content.xml` chapters into standardized, light-and-dark-mode compatible HTML5 snippets (`</> Source` ready) or complete VLP `.zip` archives (`content.xml` + `images/`)—running 100% natively without AI tools or external internet access.

## Release & Pre-Packaged Docker Image (`beta 0.4.1`)

- **Live Documentation Site (GitHub Pages)**: [https://balbyyo.github.io/VLP-manual-generator/](https://balbyyo.github.io/VLP-manual-generator/)
- **Container Registry Image (Pull Directly)**: `docker pull ghcr.io/balbyyo/vlp-manual-generator:latest` (also tagged `0.4.1-beta`)
- **GitHub Release (`beta 0.4.1`)**: [v0.4.1-beta Release Page](https://github.com/BalbyyO/VLP-manual-generator/releases/tag/v0.4.1-beta)
- **Direct Packaged Docker Image Download (`.tar`)**: [vlp-manual-generator-0.4.1-beta.tar](https://github.com/BalbyyO/VLP-manual-generator/releases/download/v0.4.1-beta/vlp-manual-generator-0.4.1-beta.tar)

---

## Key Features

- **100% Native & Air-Gapped**: Deterministic formatting engine (`public/vlp-formatter.js`) with zero external CDNs, fonts, or AI dependencies.
- **VLP Split-Screen Scaling, Clarity Root-Size Isolation & Contrast Preservation**: Master `<style>` uses container-relative `em`/`px` typography locks (`font-size` / `line-height` `!important` on `h1` Course Titles, `h3` Section Headers, and `h2` Callout Cards, scaling automatically below `540px`), `table-layout: fixed`, and container queries (`@container vlp-manual`) so headings, screenshots, and data tables stay proportionally sized inside VLP's VMware Clarity (`24px` root `rem`) split panes without overwhelming the pane or clipping horizontally, while isolating Light Mode `.theme-light` / `clr-theme="light"` `.step-context` colors from OS dark-mode overrides.
- **Redesigned Two-Pane Workspace, Collapsible Sidebar & Glass Surface (`v0.4.0-beta`)**: Compact header bar, drag-resizable and collapsible **Structure** sidebar (icon rail or hidden via `Ctrl+\`), drag-resizable/expandable **Preview** pane (`Ctrl+.`), optional translucent **Glass** surface toggle, single sticky formatting toolbar with **Insert** menu & **Syntax Help** drawer, collapsible accordion forms with **pop-out** wide editing panels, and compact step cards.
- **Dark-First UI + High-Contrast Light Mode**: Opens in **Dark Mode** by default for both the Studio UI and VLP Live Preview, with an **Appearance** switcher (`Dark`/`Light` + `Glass`), high-contrast WCAG-checked tokens, and opaque dropdown menus.
- **Unified Export Submenu (`Export ▾`)**: Consolidates **Export VLP `content.xml`**, **Export VLP Package (`.zip`)**, **Scope** (`Full Manual` / `Current Page`), and student document exports—standalone **`.pdf`** (pure binary PDF with inline screenshots), **Standalone `.html`** (with offline dark/light toggle and embedded base64 screenshots), **`.mdx` Markdown**, **`.rtf` Rich Text**, or browser **Print / Save PDF...**. Full Manual student exports render the **Course Overview** first, followed immediately by the **Contents** table and Chapter 1 across all four formats.
- **Multi-User Local Accounts, Sessions & Admin Panel (<30 Concurrent Users)**:
  - **First-User Admin Bootstrap**: The first registered account (or `ADMIN_EMAIL` + `ADMIN_PASSWORD` environment variables) automatically becomes Administrator; subsequent accounts sign in or register according to Admin settings.
  - **Open WebUI-Style Settings & Admin Panel**: Manage **Account** (Profile, Password, Offline TOTP MFA with scannable QR code & copyable manual setup key, API Keys), **My Projects** (save multiple manuals, switch freely, and resume each project from its last auto-saved state), **Sessions** (private snapshots, Shared Team Manuals, `.json` project backups), **Users** (create, approve pending accounts, assign roles/groups, reset passwords), **Groups**, **Authentication** (`User Access`, `Pending Accounts` custom overlay, `LDAP`, `OAuth / OIDC` config & claim mappings), and **Security Audit**.
  - **Lightweight Disk Image Persistence**: Uploaded/pasted screenshots are stored once in `/data/images/` and referenced by `/api/images/<filename>` across project saves, autosaves, and snapshots—eliminating `PayloadTooLargeError` even on large manuals with many high-resolution screenshots.
  - **Hardened Non-Root Container Image**: Built on pinned `alpine:3.24` (`apk upgrade --no-cache` patching `nodejs >= 24.22.3-r0`, `brotli-libs >= 1.2.1-r0`, `libcrypto3/libssl3 >= 3.5.9-r1`, `zlib >= 1.4-r0`), running as non-root `vlp` (`10001:10001`) with `read_only`, `cap_drop: ALL`, `no-new-privileges`, and zero `npm`/`npx`/`corepack`/`yarn` CLI packages in the runtime image.
  - **Defense-in-Depth Auth, HKDF Crypto & Sandboxed Previews**: Passwords hashed via async salted `scrypt` (`timingSafeEqual`), HKDF-SHA256 domain-separated `enc:v2:` AES-256-GCM PII & secret encryption (seamless `enc:v1:` migration), server-enforced MFA & step-up password checks, TOTP anti-replay, `sandbox="allow-same-origin"` preview isolation with deterministic active-script stripping, magic-byte image checks, `CVE-2026-111497` compressed-body blocking, and strict CSP/CSRF headers.
  - **Per-User Workspace Isolation + Shared Team Manuals**: Each user's autosave (`IndexedDB` + `/data/users/<id>/sessions/`) is isolated so up to 30 concurrent authors never overwrite each other, with optional publishing to **Shared Team Manuals**.
- **Strict VLP Spec Compliance**: Implements the Master `<style>` block and layout rules from `vlp-manual-html-formatter.txt` (Course Overview `.course-overview`, Procedural Steps `.lab-wrapper`, `.purpose-card`, `.lab-note`, and semantic inline tags).
- **Custom Color Theme Swatches Dropdown (Figma Color Combinations)**: Preview-subbar swatch picker showing multi-dot color previews for all 8 Light/Dark-compatible palettes (`Crimson & Slate`, `Cobalt & Electric Sky`, `Emerald & Mint`, `Royal Indigo & Violet`, `Amber Gold & Obsidian`, `Teal & Coral`, `Rose & Burgundy`, `Cyber Cyan & Neon Slate`) that restyle both the preview accent and generated HTML `<style>` tokens.
- **Zoom-Safe Header & Responsive Pane Switcher**: Wrapping top bar plus automatic **Structure | Editor | Preview** tabs on narrow viewports or high browser zoom (`125%`–`200%`).
- **Rich Text & Semantic Toolbar**: Bold (`Ctrl+B`), Italic (`Ctrl+I`), Underline (`Ctrl+U`), Strikethrough (`Ctrl+Shift+S`), Text Highlight, Bullet/Numbered Lists, plus `UI Target`, `Command`, and `Key Press`.
- **Interactive Data Tables Everywhere**: Add structured `.vlp-data-table` grids inside individual **Steps**, **Chapters**, or **Overviews** (with optional titles, header rows, `+Row/+Col`), plus automatic table extraction when consolidating legacy Annex C XML chapters.
- **Multi-System VM Credentials Everywhere**: Add one or multiple Target VM credential blocks (`Target System`, `Username`, `Password`, `Role/IP`) on **Overviews**, **Step Page Headers**, and **inside individual Steps**.
- **Indented Highlighted Context Box**: Single merged `.step-context` input with theme-matched shading and indentation without forced `"What you are doing:"` / `"Why this matters:"` labels.
- **Multi-Node XML & ZIP Package Support**: Navigate `Course Overview` → `Chapters` → `Step Pages`, import/export VLP `content.xml` or `.zip` packages, and consolidate legacy Word/CKEditor chapters in one click.
- **Pre-Made Templates & Live Button Guide**: Four ready-to-use templates plus a built-in **What Every Button Does** guide showing light/dark previews and HTML tags.
- **Dual Session Persistence**: Resists accidental tab/app closure using instant browser `IndexedDB` auto-save, debounced server disk persistence (`/data/sessions/autosave.json`), `navigator.sendBeacon` on tab hide/close, `beforeunload` protection, named snapshots, and `.json` project backups.

---

## Visual Interface Tour

![VLP Manual HTML Formatter 3-Pane Dark Workspace](./docs-site/static/img/screenshots/03-workspace-dark-overview.png)
*Redesigned `v0.4.0-beta` workspace in Dark Mode: compact top bar, collapsible Structure sidebar (left), sticky formatting toolbar & accordion Course Overview editor (center), and Live VLP Preview with color swatches (right).*

```mermaid
flowchart LR
  A["1. Select or Paste Content\n(Templates, Raw Steps, or XML/ZIP)"] --> B["2. Format in Hybrid Editor\n(Toolbar Buttons or **UI** / `cmd` / [[Key]])"]
  B --> C["3. Attach Screenshots Inline\n(Ctrl+V Paste, Drag & Drop, Upload)"]
  C --> D["4. Verify in Live Preview\n(Light Mode & VLP Dark Mode)"]
  D --> E["5. Copy HTML for CKEditor </>\nor Export VLP ZIP"]
```

---

## Interface Navigation Demo (Step-by-Step)

### 1. Top Action Bar & Responsive Navigation

| Control | What It Does |
| --- | --- |
| **Sidebar Toggle** (`Ctrl+\`) | Collapses or expands the left **Structure** sidebar (`Expanded` → `Icon Rail` → `Hidden`). |
| **Ready / Saved badge** | Confirms dual auto-save status (user-scoped `IndexedDB` + `/data/users/<id>/sessions/autosave.json`). |
| **Undo** / **Redo** | Full edit history (`Ctrl+Z`, `Ctrl+Y` / `Ctrl+Shift+Z`) covering typing bursts, toolbar formatting, tables, credentials, themes, and structural changes. |
| **Dark / Light** & **Glass** switcher | Dark-first toggle switching Studio & Live Preview between **Dark** (default) and high-contrast **Light** mode, plus an optional translucent **Glass** surface style. |
| **Import XML / ZIP** | Imports an existing VLP `content.xml` or `.zip` manual package (including `./images/*`). |
| **Export ▾** submenu | Unified dropdown containing **Scope** (`Full Manual` / `Current Page`), **Export VLP `content.xml`**, **Export VLP Package (`.zip`)**, and student exports (`.pdf`, `.html`, `.mdx`, `.rtf`, **Print / Save PDF...**). |
| **Profile / More Menu** (`Account ▾`) | Opens **Account & Settings** (`Account`, **`My Projects`**, **`Sessions`**, `Data Controls`, `Users`, `Groups`, `Authentication`, `Security Audit`, `About`), **Templates & Button Guide**, **Syntax Help** drawer, **Report Bug** (`v0.4.1-beta`), and **Layout** shortcuts (`Ctrl+\`, `Ctrl+.`, Glass, Reset layout). |
| **Mobile / Zoom Pane Tabs** (`Structure \| Editor \| Preview`) | Appears automatically on narrow screens (`<= 1024px`) or high browser zoom so each pane remains full-width and usable without horizontal clipping. |

| Color Theme Swatches (8 Light/Dark Palettes) | Unified `Export ▾` Submenu (VLP XML/ZIP & Student Docs) |
| --- | --- |
| ![Color Theme Swatches Dropdown](./docs-site/static/img/screenshots/04-color-theme-swatches.png) | ![Unified Export Submenu](./docs-site/static/img/screenshots/08-export-menu.png) |

---

### 2. Left Pane — Collapsible & Resizable Structure Sidebar

Mirrors the hierarchical `content.xml` structure (`Manual` → `Chapters` → `Step Pages`) and collapses to an icon rail or hides completely (`Ctrl+\`):

1. Expand **Package Settings** (collapsible accordion) to set the **Manual Package Name** (e.g., `dsac.annexb.lab01`) and **Language** (`en`) or check **Total Pages**.
2. Use the header icons (or collapsed rail icons) to **`+ Chapter`** (Level 1 chapter), **`+ Page`** (Level 2 procedural step page), or **New blank manual**.
3. Click any node in the tree to edit it (arrow keys also navigate rows). Badges show each page's active format:
   - `OVR` — Course Overview / Introduction (`.course-overview`)
   - `STP` — Procedural Steps Table (`.lab-wrapper`)
   - `RAW` — Preserved Legacy / Imported HTML
4. Hover over a node and click **`⋯`** to **Move Up**, **Move Down**, or **Delete**.

---

### 3. Center Pane — Accordion Editor, Sticky Toolbar & Insert Menu

#### Switch Page Layout Mode
Use the segmented control next to the node title:
- **Course Overview**: Collapsible accordion sections for Course Title (`<h1>`) & Banner Image (supports **pop-out** wide panel), Overview Paragraphs & Section Divider, Data Tables (with **pop-out** panel), **Instructional Purpose Card** (`.purpose-card`), and **Target VM Credentials Card** (`.lab-note`).
- **Procedural Steps**: Compact collapsible step cards (`.lab-table` with themed `.step-badge` counters, one-line instruction summary, **`+ Add`** menu for **Context**, **Table**, **VM Creds**, **Terminal**, **Image**, plus **`↑`/`↓`/`⋯`** controls), alongside **Collapse all** / **Expand all**.
- **Raw / Imported**: Preserves imported/custom HTML verbatim until you click **Convert Page to Procedural Steps** or **Convert Page to Course Overview**.

![Procedural Steps Editor and Live Preview](./docs-site/static/img/screenshots/05-procedural-steps-editor.png)
*Procedural Steps editor showcasing the single sticky toolbar, collapsible step cards, inline screenshots, and real-time VLP Dark Mode preview.*

#### Apply Rich Text & Semantic Formatting (Sticky Toolbar, Insert Menu & Syntax Help)
Highlight text inside any editor box (including table cells) and click a toolbar button or press a keyboard shortcut. Hover tooltips and the **Syntax Help** drawer (`?` in the toolbar or via the profile menu) provide shortcuts and one-click jumps into the **Button Demo Guide**:

| Toolbar Button | HTML Output | Shortcut / Markup | Use For |
| --- | --- | --- | --- |
| **UI Target** | `<span class="ui-target">...</span>` | `**Text**` or `[ui]Text[/ui]` | Buttons, menus, window names, VM names |
| **Command** | `<code class="cmd-inline">...</code>` | `` `command` `` | CLI commands, tools (`gpedit.msc`, `whoami`), usernames, passwords |
| **Key Press** | `<kbd class="key-press">... </kbd>` | `[[Key]]` | Keyboard keys & shortcuts (`Enter`, `Windows Key + R`) |
| **B / I / U / S** | `<strong>`, `<em>`, `<u>`, `<s>` | `Ctrl+B`, `Ctrl+I`, `Ctrl+U`, `Ctrl+Shift+S` | Bold, italic, underline, strikethrough formatting |
| **Mark** | `<mark class="vlp-highlight">...</mark>` | Toolbar button | Theme-tinted inline text highlighting |
| **• List / 1. List** | `<ul><li>...</li></ul>`, `<ol>...</ol>` | Toolbar button | Bullet and numbered lists with dark-mode transparency |
| **+ Insert ▾** | Page/step blocks | Sticky toolbar dropdown | Jump to or add Overview/Steps blocks (Banner, Tables, Divider, Purpose, VM Creds, Step Row, Context, Terminal, Image) |

> **Note:** Formatting is strictly deterministic—plain text is never auto-tagged unless you apply a toolbar button, keyboard shortcut, or explicit markup.

![Interactive Button Demo Guide Modal](./docs-site/static/img/screenshots/02-button-demo-guide.png)
*Built-in **What Every Button Does** guide with live Light/Dark previews, HTML tag signatures, and keyboard shortcuts.*

#### Convert Raw Text into Steps
In **Procedural Steps** mode, the **Raw Text → Procedural Steps Converter (Native, No AI)** starts **hidden by default**—click **Show Converter** when needed (or click **How it works** inside its footer to open the explanation inside the **Button Demo Guide**):

```text
1. Click **Start**, type `gpedit.msc`, and press [[Enter]].
Context: Opening the Local Group Policy Editor for baseline firewall setup.
2. Run `whoami` to confirm the active administrative account.
```

- **No More Mid-Paragraph Line Splits**: Wrapped multi-line paragraphs stay intact inside one step unless separated by a step number (`1.` / `Step 1:`) or blank line, and the **Unwrap wrapped paragraph lines** toggle smoothly rejoins hard line breaks.
- **Split Modes & Live Validation**: Choose **Smart** (default), **Numbered Steps Only**, **Blank-Line Paragraphs**, or **Line-by-Line**, with live step-count feedback and clear error/warning diagnostics for empty input, raw `%PDF-` / `{\rtf` / XML pastes, or unclosed ```` ```term ```` / inline shortcuts (`**`, `` ` ``, `[[ ]]`).
- Click **Replace Steps** or **Append Steps**—exact wording is preserved, and `Context:` lines automatically populate the indented shaded `.step-context` block.

#### Consolidate Legacy XML Chapters (Annex C Demo)
1. Open the profile menu (`Account ▾`) → **Templates & Button Guide** → **Reference Manuals** and click **Load Annex C**.
2. Select any Level 1 Chapter node (such as `Configuring DCUI (Direct Console User Interface)`).
3. Click **Consolidate Chapter Steps into VLP Table** in the amber banner.
4. All child micro-steps are cleaned of Word/Office inline styles and zero-width characters, screenshots are mapped 1-to-1 inline inside step cells, and the chapter is standardized into a single `.lab-wrapper` table page.

![Legacy Annex C Chapter Consolidation](./docs-site/static/img/screenshots/09-chapter-consolidation.png)
*One-click chapter consolidation banner converting legacy Word/CKEditor micro-steps into a clean `.lab-wrapper` VLP step table.*

#### Attach Screenshots Inline
- Focus a step's dropzone (or instruction textarea) and press **`Ctrl+V`** to paste from the clipboard, drag-and-drop an image file, or click to browse.
- Uploaded/pasted screenshots automatically receive a UUID filename (`./images/<uuid>.<ext>`), measure dimensions for `<images>` XML metadata, and persist on disk.

---

### 4. Right Pane — Resizable Live VLP Preview & Export

The preview pane can be drag-resized, expanded to full width, or collapsed to a compact rail (`Ctrl+.`):

1. Toggle **Live VLP Preview** (updates in-place without jumping back to the top while typing), **HTML (`</>` Source)**, or **Node XML** tabs.
2. Pick one of the 8 **Color Theme Swatches** right in the preview toolbar and switch **Light Mode** ↔ **VLP Dark Mode** to verify contrast against VMware Clarity dark selectors and isolated `.theme-light` Light Mode rules.
3. Use the **VLP Ratio** preview selector (`Auto (100%)`, `VLP 1/3 Taskbar (360px)`, `VLP 1/2 Split (520px)`, `Desktop (900px)`) to verify dynamic image, table (`table-layout: fixed`), and code-block scaling inside VLP's right-hand Split-Screen manual pane.
4. Choose how images appear in copied HTML via **Copied HTML Images**:
   - `./images/<uuid>.png (VLP Standard)` — for VLP XML/ZIP manual packages
   - `Inline Base64 Data URI (Standalone)` — for standalone copy/paste directly into VLP CKEditor
5. Click **Copy VLP HTML** to copy the self-contained `<style>...</style>` + HTML container snippet.

![VLP 1/3 Taskbar Split-Screen Preview in Light Mode](./docs-site/static/img/screenshots/07-vlp-split-screen-preview.png)
*Simulating VLP's 1/3 right-hand split-screen taskbar (`360px`) in isolated Light Mode to confirm zero horizontal clipping.*

---

### 5. Multi-Manual Workspaces (`My Projects`), Local Accounts & Offline MFA

Open the profile pill (`Account ▾`) in the top-right corner and choose **Account & Settings** to switch between multiple manuals in **My Projects** (each active project auto-saves every edit and screenshot so you can pick up right where you left off), manage private snapshots and **Shared Team Manuals** in **Sessions**, or configure local users, groups, and **Offline TOTP MFA** in the Admin Panel.

![My Projects Multi-Manual Workspace](./docs-site/static/img/screenshots/11-my-projects.png)
*Per-user **My Projects** tab: save multiple manuals, switch freely, and resume any project from its last auto-saved state.*

| First-Run Administrator Bootstrap | Account Settings, Offline TOTP MFA & Admin Sidebar |
| --- | --- |
| ![First-Run Administrator Setup](./docs-site/static/img/screenshots/01-first-run-admin-setup.png) | ![Account Settings and Offline MFA](./docs-site/static/img/screenshots/10-account-mfa-admin.png) |

---

## Quick Start & Air-Gapped Docker Deployment

### Option 1: Docker Compose (`docker-compose.yaml` Example)

Save this `docker-compose.yaml` anywhere on your system to pull and run the pre-packaged image directly from GitHub Container Registry without cloning the repository:

```yaml
services:
  vlp-manual-generator:
    image: ghcr.io/balbyyo/vlp-manual-generator:latest
    container_name: vlp-manual-generator
    ports:
      - "8080:8080"
    environment:
      - PORT=8080
      - DATA_DIR=/data
      # Optional: pre-seed Administrator credentials & master PII encryption key (>= 32 chars)
      # - APP_SECRET_KEY=replace-with-random-64-char-secret-at-least-32-chars
      # - ADMIN_EMAIL=admin@lab.local
      # - ADMIN_PASSWORD=StrongPassword123!
      # - TRUST_PROXY=false
    volumes:
      - ./data:/data
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_OVERRIDE
      - FOWNER
      - SETUID
      - SETGID
    security_opt:
      - no-new-privileges:true
    read_only: true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=64m
    pids_limit: 256
    restart: unless-stopped
```

Start the service:

```bash
docker compose up -d
```

Open **`http://localhost:8080`** in your browser. On first launch, create the Administrator account (or configure `ADMIN_EMAIL` / `ADMIN_PASSWORD`). User accounts, encrypted PII, sessions, and uploaded screenshots persist across container restarts in `./data` (mapped to `/data` inside the container).

### Option 2: Air-Gapped Transfer (`beta 0.4.1` Tarball)

Download `vlp-manual-generator-0.4.1-beta.tar` from the [**beta 0.4.1** GitHub Release](https://github.com/BalbyyO/VLP-manual-generator/releases/tag/v0.4.1-beta) (or export locally with `docker save`), transfer it to your offline host, and run:

```bash
docker load -i vlp-manual-generator-0.4.1-beta.tar
docker run -d --name vlp-manual-generator -p 8080:8080 -v vlp_data:/data ghcr.io/balbyyo/vlp-manual-generator:0.4.1-beta
```

To build and export the tarball yourself from source:

```bash
docker build -t ghcr.io/balbyyo/vlp-manual-generator:0.4.1-beta .
docker save -o vlp-manual-generator-0.4.1-beta.tar ghcr.io/balbyyo/vlp-manual-generator:0.4.1-beta
```

### Option 3: Local Node.js & Automated Tests

```bash
npm install
npm test
npm start
```

---

## Contributors

- **Paul ([@IDLAVS](https://github.com/IDLAVS))** — `v0.4.0-beta` UI/UX workspace redesign (compact top bar, collapsible/resizable panes, Glass surfaces, sticky toolbar + Insert menu + Syntax Help drawer, accordion/pop-out editor, high-contrast tokens) and CI non-root container check fix ([PR #3](https://github.com/BalbyyO/VLP-manual-generator/pull/3)).

---

## Contributing, Security & License

- **Contributing**: See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, air-gapped design rules, and test requirements.
- **Security**: See [SECURITY.md](./SECURITY.md) for private vulnerability reporting and security architecture details.
- **License**: Released under the [MIT License](./LICENSE).
