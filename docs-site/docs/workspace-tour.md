---
sidebar_position: 3
title: Studio Workspace Tour
---

# Studio Workspace Tour

The `v0.4.0-beta` authoring studio is organized into a calm **two-pane workspace** (Editor + Live VLP Preview) with a **collapsible Structure sidebar** (`Ctrl+\`), designed to stay readable on widescreen monitors, laptops, high browser zoom (`125%`–`200%`), and tablets.

![3-Pane Studio Interface](/img/screenshots/03-workspace-dark-overview.png)

## 1. Compact Top Action Bar

| Control | Purpose |
| --- | --- |
| **Sidebar Toggle** (`Ctrl+\`) | Collapses or expands the left **Structure** sidebar (`Expanded` → `Icon Rail` → `Hidden`). |
| **Ready / Saved badge** | Shows live dual auto-save status (browser `IndexedDB` + server disk `/data/users/<id>/sessions/autosave.json`). |
| **Undo / Redo** | Full edit history (`Ctrl+Z` / `Ctrl+Y` or `Ctrl+Shift+Z`) covering typing bursts, toolbar formatting, tables, credentials, themes, and structural edits. |
| **Dark / Light** & **Glass** Switcher | Opens in **Dark Mode** by default with an optional translucent **Glass** surface style (`solid` or `glass`) and opaque menus. |
| **Import XML / ZIP** | Imports an existing VLP `content.xml` or `.zip` package (including `./images/*`). |
| **Export ▾** | Unified submenu for VLP `content.xml`, VLP `.zip` packages, and Student Documents (`.pdf`, `.html`, `.mdx`, `.rtf`, Print). |
| **Profile / More Menu** (`Account ▾`) | Opens **Account & Settings** (`Account`, `My Projects`, `Sessions`, `Data Controls`, `About`, plus `Users`, `Groups`, `Authentication`, `Security Audit` for admins), **Templates & Button Guide**, **Syntax Help** drawer, **Report Bug**, and **Layout** shortcuts (`Ctrl+\`, `Ctrl+.`, Glass, Reset pane layout). |

## 2. Collapsible & Resizable Structure Sidebar

The left sidebar mirrors the exact hierarchy of a VLP `content.xml` package (`Manual Root` → `Chapters` → `Step Pages`), can be drag-resized or collapsed to an icon rail (`Ctrl+\`):

- Expand **Package Settings** (collapsible accordion) to set **Manual Package Name** (e.g., `dsac.annexb.lab01`), **Language** (`en`), and check **Total Pages**.
- Use the header icons (or icon rail buttons) for **`+ Chapter`** (Level 1 chapter), **`+ Page`** (Level 2 procedural page), or **New blank manual**.
- Each node badge indicates its layout mode:
  - **`OVR`** — Course Overview / Chapter Introduction (`.course-overview`)
  - **`STP`** — Procedural Steps Table (`.lab-wrapper`)
  - **`RAW`** — Preserved Legacy / Imported HTML
- Navigate rows with the keyboard or click **`⋯`** on any node to **Move Up**, **Move Down**, or **Delete**.

## 3. Center Pane — Accordion Editor, Sticky Toolbar & Syntax Help Drawer

- Switch any page between **Course Overview**, **Procedural Steps**, and **Raw / Imported** using the segmented control next to the node title.
- A **single sticky formatting toolbar** stays pinned while scrolling and includes **UI Target**, **Command**, **Key Press**, rich-text controls (`B`, `I`, `U`, `S`, `Mark`, lists), the **`+ Insert ▾`** menu for Overview/Steps blocks, and **`Syntax Help`** (which links every VLP element straight to its live Light/Dark card inside **Button Demo Guide**).
- Heavy Overview & Steps sections support **pop-out editing** into a wide panel while keeping the Live VLP Preview visible.

## 4. Right Pane — Resizable Live VLP Preview & Color Swatches

The preview pane can be drag-resized, expanded to full width, or collapsed to a rail (`Ctrl+.`):

- **Tabs**: Switch between **Live VLP Preview**, **HTML (`</>` Source)**, and **Node XML**.
- **Scroll Preservation**: Live Preview updates in-place as you type—it never snaps back to the top of the page.
- **VLP Ratio & Color Theme Swatches**: Choose a split-screen width preset (`Auto (100%)`, `VLP 1/3 Taskbar (360px)`, `VLP 1/2 Split (520px)`, `Desktop (900px)`), pick from the **8 Figma-curated Color Theme Swatches** right in the preview subbar, and toggle **Light Mode** / **VLP Dark Mode**.

![Color Theme Swatches Dropdown](/img/screenshots/04-color-theme-swatches.png)

![VLP 1/3 Taskbar Split-Screen Light Mode Preview](/img/screenshots/07-vlp-split-screen-preview.png)

:::tip Narrow Screens & High Browser Zoom
When your browser width is `<= 1024px` (or zoomed to `150%`–`200%`), a **Structure | Editor | Preview** tab bar appears automatically so each pane gets the full screen width without horizontal overflow.
:::
