---
name: SG Desktop
description: The look SG Tag, Video Tool and VideoDB share. Calm, precise and native, with one hot pink accent.
colors:
  # Written from packages/ui/src/tokens.css by `pnpm design-tokens`: do not edit.
  bg-light: '#f6f6f7'
  bg-dark: '#141518'
  surface-light: '#ffffff'
  surface-dark: '#1b1c20'
  chrome-bg-light: '#ececee'
  chrome-bg-dark: '#1f2024'
  field-bg-light: '#ffffff'
  field-bg-dark: '#141518'
  tile-bg-light: '#e4e4e8'
  tile-bg-dark: '#25262b'
  hover-light: '#ebebef'
  hover-dark: '#2a2b31'
  border-light: '#d9d9de'
  border-dark: '#2f3036'
  border-strong-light: '#84868f'
  border-strong-dark: '#6c6e77'
  text-light: '#1b1c1f'
  text-dark: '#e8e9ed'
  text-muted-light: '#63656e'
  text-muted-dark: '#a0a2ab'
  text-faint-light: '#9c9ea6'
  text-faint-dark: '#6c6e77'
  accent-light: '#d2016f'
  accent-dark: '#ff298c'
  accent-fill-light: '#d2016f'
  accent-fill-dark: '#da0173'
  accent-fill-hover-light: '#b90162'
  accent-fill-hover-dark: '#c00165'
  accent-text-light: '#ffffff'
  accent-text-dark: '#ffffff'
  accent-soft-light: 'rgb(210 1 111 / 10%)'
  accent-soft-dark: 'rgb(255 41 140 / 14%)'
  selection-bg-light: '#fce3ea'
  selection-bg-dark: '#502634'
  selection-text-light: '#830f45'
  selection-text-dark: '#f9c8d6'
  focus-ring-light: '#ff0088'
  focus-ring-dark: '#ff0088'
  focus-halo-light: 'rgb(210 1 111 / 22%)'
  focus-halo-dark: 'rgb(255 41 140 / 28%)'
  danger-light: '#c5302a'
  danger-dark: '#ff6b62'
  warning-light: '#9a5c00'
  warning-dark: '#f0b14a'
  warning-bg-light: '#fff4dc'
  warning-bg-dark: '#3a2d12'
  success-light: '#1d7a3a'
  success-dark: '#4cc38a'
rounded:
  # Written from packages/ui/src/tokens.css by `pnpm design-tokens`: do not edit.
  s: '6px'
  m: '8px'
typography:
  headline:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, Cantarell, sans-serif"
    fontSize: '16px'
    fontWeight: 600
    lineHeight: 1.4
  title:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, Cantarell, sans-serif"
    fontSize: '14px'
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, Cantarell, sans-serif"
    fontSize: '13px'
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, Cantarell, sans-serif"
    fontSize: '12px'
    fontWeight: 400
    lineHeight: 1.4
  caption:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, Cantarell, sans-serif"
    fontSize: '11px'
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: '12px'
    fontWeight: 400
# Light-scheme references: in the dark scheme each component takes the -dark key of the same token.
components:
  button:
    backgroundColor: '{colors.surface-light}'
    textColor: '{colors.text-light}'
    typography: '{typography.body}'
    rounded: '{rounded.s}'
    padding: '0 12px'
    height: '28px'
  button-hover:
    backgroundColor: '{colors.hover-light}'
  button-primary:
    backgroundColor: '{colors.accent-fill-light}'
    textColor: '{colors.accent-text-light}'
    typography: '{typography.body}'
    rounded: '{rounded.s}'
    padding: '0 12px'
    height: '28px'
  button-primary-hover:
    backgroundColor: '{colors.accent-fill-hover-light}'
  button-danger:
    backgroundColor: '{colors.surface-light}'
    textColor: '{colors.danger-light}'
    typography: '{typography.body}'
    rounded: '{rounded.s}'
    padding: '0 12px'
    height: '28px'
  button-compact:
    typography: '{typography.label}'
    padding: '0 8px'
    height: '24px'
  button-large:
    rounded: '{rounded.m}'
    height: '32px'
  icon-button:
    textColor: '{colors.text-muted-light}'
    rounded: '{rounded.s}'
    size: '28px'
  icon-button-hover:
    backgroundColor: '{colors.hover-light}'
    textColor: '{colors.text-light}'
  input:
    backgroundColor: '{colors.field-bg-light}'
    textColor: '{colors.text-light}'
    typography: '{typography.body}'
    rounded: '{rounded.s}'
    padding: '0 8px'
    height: '28px'
  input-large:
    rounded: '{rounded.m}'
    height: '32px'
  toolbar:
    backgroundColor: '{colors.chrome-bg-light}'
    textColor: '{colors.text-light}'
    typography: '{typography.title}'
    padding: '0 12px 0 16px'
    height: '52px'
  popover:
    backgroundColor: '{colors.surface-light}'
    textColor: '{colors.text-light}'
    rounded: '{rounded.m}'
---

# Design System: SG Desktop

## Overview

**Creative North Star: "The Quiet Workbench"**

SG Tag, Video Tool and VideoDB are tools laid out on a plain bench. The user's own images and videos are the
work; the interface is the bench, and it stays out of the way. Calm, precise and native: neutral
grays, the platform's own font, desktop density and desktop conventions (a title bar that is also
the toolbar, the system's light or dark appearance), and one accent, hot pink, kept for what the
user acts on, has chosen, or is focused on.

Precision carries the quality, not decoration. Controls share one height, panels share one radius,
spacing steps by 2px and 4px, and every color is a token that holds its light and its dark value.
Thumbnails and video frames bring the color; the frame around them stays gray.

**Key Characteristics:**

- Neutral, slightly cool grays, from the window to the panels and the toolbar, in both schemes.
- One accent, hot pink: primary buttons, selection, focus, the current place.
- The platform's UI font at desktop sizes: 13px body, 12px for secondary text.
- Flat surfaces separated by tone and 1px borders; only what floats casts a shadow.
- Compact, exact controls: 28px high, 6px corners.

## Colors

Gray for everything that frames the work, hot pink for the few things the user acts on. Every color
is a token of `packages/ui/src/tokens.css` with a light and a dark value, written here as
`<token>-light` and `<token>-dark`.

### Primary

- **Hot Pink** (`#ff0088`, the focus ring): the accent's reference. It meets the 3:1 a ring needs
  on every background, so the focus ring uses it as it is.
- **Deep Hot Pink** (accent fill, and accent in the light scheme): the same hue, deeper, so a white
  label on a primary button and pink text on the light window both meet 4.5:1.
- **Bright Hot Pink** (accent in the dark scheme): the same hue, lighter, for pink text and marks on
  the dark window.
- **Selection** (`selection-bg`, `selection-text`): solid tints of the accent hue for selected rows
  and pressed toggles, meeting 8:1+ in both schemes.
- **Pink Wash** (accent soft) and **Focus Halo**: the accent at 10–28% alpha, for the current
  place in a navigation, an active drop target, and the glow around a focused field.

### Neutral

- **Window** (bg): the window's own color, also its background before the page loads.
- **Panel** (surface) and **Field** (field-bg): raised panels, popovers and default buttons; the
  inside of text fields.
- **Toolbar** (chrome-bg): toolbars and rails, one step away from the window.
- **Well** (tile-bg) and **Hover** (hover): empty thumbnails and progress tracks; the hover state of
  buttons and rows.
- **Hairline** (border) and **Control Edge** (border-strong): panel dividers; the edges of fields
  and selects, which must read as controls.
- **Ink**, **Muted Ink** and **Faint Ink** (text, text-muted, text-faint): text, secondary text,
  and icons or decoration that need not be read.

### Status

- **Danger**, **Warning** and **Success**: errors and destructive actions, caution with its
  **Warning Wash** banner, and finished work.

### Named Rules

**The One Accent Rule.** Pink marks what the user acts on, has chosen or is focused on: a primary
button, a selection, a focus ring, the current place. Everything else is gray or a status color.

**The Tuned Pink Rule.** `#ff0088` itself is the focus ring. Pink text and pink fills use the
accent tokens, tuned in lightness to meet contrast; never the raw `#ff0088` under a white label or
as text on the light window.

## Typography

**Body Font:** the platform's UI font (`system-ui`: Segoe UI, San Francisco, Ubuntu, Cantarell),
with Roboto and `sans-serif` as fallbacks.
**Mono Font:** the platform's monospace (`ui-monospace`: SF Mono, Consolas, Menlo).

**Character:** no typeface of its own. Each app reads as part of its operating system, and the
hierarchy comes from size and weight alone.

### Hierarchy

- **Headline** (600, 16px): the title of an empty state or a drop zone.
- **Title** (600, 14px): a view's name in its toolbar; section headings in settings run at 15px.
- **Body** (400, 13px, line height 1.4): everything else, set once on the page.
- **Label** (400, 12px): hints, descriptions, metadata and compact buttons.
- **Caption** (400, 11px): badges, counts and the labels of a navigation rail.
- **Code** (400, 12px, monospace): commands, paths and file names shown as they are.

### Named Rules

**The System Font Rule.** Text is set in the platform's UI font, at desktop sizes; no web font is
loaded.

## Layout

A desktop window that never scrolls as a whole: a 52px toolbar on top, which doubles as the title
bar on macOS, then panes that scroll on their own and that the user can resize. On macOS a toolbar
under the traffic lights leaves them room (`--titlebar-inset`). Density is desktop density: rows,
tiles and controls are compact, and the window is used edge to edge rather than in a centered
column.

Spacing steps by 2px and 4px: 4, 6 and 8px inside and between controls, 12px between groups and at
a toolbar's trailing edge, 16px at its leading edge, 16 to 24px around a view's content. A
container spaces what it holds: hints, errors and controls have no outer margin of their own.

## Elevation & Depth

Flat. Surfaces are separated by tone (window, toolbar, panel) and by 1px hairlines, never by
shadows at rest. A shadow means that something floats above the window: a list of suggestions, a
dropdown, the label of a drop overlay.

### Shadow Vocabulary

- **Float** (`--shadow`): one soft layer and one tight one in the light scheme, a deeper soft layer
  in the dark scheme, where light shadows would not show.

### Named Rules

**The Floating Shadow Rule.** Only what floats above the window casts a shadow. Panels, cards and
buttons at rest are flat.

## Shapes

Gently rounded and consistent. Controls (buttons, fields, selects, icon buttons, thumbnails) round
at 6px; panels, popovers, overlays, navigation entries and a view's search field at 8px. Tags are pills. Small marks, such
as a progress bar or a code badge, round at 2–4px. Borders are 1px; a selected thumbnail gets a 3px
inset ring.

## Components

Quiet and exact: plain surfaces, one height, and hover, focus and selection shown by tone and
rings, never by movement or ornament.

### Buttons

- **Shape:** 6px corners, 28px high, 12px side padding, a 1px hairline edge.
- **Default:** panel background, ink label; hover takes the hover gray.
- **Primary:** deep hot pink fill and edge, white label; hover darkens the fill by 12%.
- **Danger:** outlined: danger-colored edge and label on the panel background.
- **Compact:** 24px high, 8px padding, 12px label.
- **Large:** 32px high, 8px corners, a semibold label: the main action of a view, beside its large
  field.
- **Disabled:** half opacity.

### Icons

- **Style:** Lucide outlines on a 24-unit grid, a 2px stroke with round ends; a filled star marks a
  favorite. An icon is as large as the text it sits in and takes its color: 16px in an icon button,
  14px in a small one.

### Icon Buttons

- **Style:** a 28px square (24px small), transparent, muted ink; hover and the active state take
  the hover gray and full ink.

### Inputs / Fields

- **Style:** 28px high, field background, a 1px control edge, 6px corners, 8px side padding.
- **Focus:** the 2px hot pink ring on the edge, with a 3px focus halo around it.
- **Error:** the edge turns danger. **Choices:** radio buttons and checkboxes take the accent fill.
- **Large:** the main field of a view, such as its search or the link to download, is 32px high
  with 8px corners, as is the action beside it.
- **Code:** a field for code typed as it is, such as a file name template, takes the 12px
  monospace. **Compact:** 24px high, in a dense list.
- **Quiet:** an in-place field is plain text at rest and shows its box on hover, on focus, when
  empty or when invalid.
- **Multi-line:** a text area grows to its rows with 6px vertical and 8px side padding, and resizes
  vertically.
- **Drop target:** while something is dragged over a field, its edge is a dashed accent line, on
  the pink wash with the focus halo.
- **Input group:** an icon or icon buttons inside the field's box, in muted ink. It shows the ring
  while its text field has the focus; a button inside shows its own. A view's search is a large
  input group.
- **Hint:** 12px muted text under a field or a section. An error or a warning under a field is a
  hint in danger or warning color.

### Links

- **Style:** accent-colored and underlined, so that a link never relies on color alone. A link
  styled as a button or an icon button drops the underline.

### Toolbar

- **Style:** 52px high on the toolbar gray, a hairline under it, the view's name as a title, its
  actions at the trailing end. It is the window's drag area.
- **Spacing:** 16px before its first item, after the traffic lights on macOS when the app draws
  them over it; 12px between items and at its end.

### Navigation

- **Rail (Video Tool):** 64 × 54px entries with an icon over a caption. Hover tints the entry with
  7% ink; the current entry takes the pink wash and a pink icon, while its label stays ink.
- **Toolbar segmented control (VideoDB):** for a routed app with up to six views, a flat well-gray
  track (`--tile-bg`, 8px corners) at the start of the toolbar with 28px segments. The current view
  takes the panel surface (`--surface`) and full ink, flat with no shadow at rest.

### Splitter

- **Style:** nothing at rest but the hairline of the panel it resizes. Hovered (after a short delay,
  so that a passing pointer does not flash it), dragged or focused, it is a 3px hot pink line with
  rounded ends over that hairline; a drag keeps the resize pointer wherever the pointer goes.
- **Keys:** the arrows move it by 16px, by 64px with Shift; Home makes the panel its narrowest and
  End its widest. A double click puts back the default width.

### Tags (SG Tag)

- **Style:** pills in SG Tag's own tag tints, of the accent's hue. A tag only some of the selected
  files have is an outline of the same tint.

### Status

- **Banner:** a full-width warning wash under the toolbar, with a warning icon, when something a
  view needs is missing.
- **Progress:** a 6px track in the well gray, filled with the accent fill; it slides while a step
  has not reported yet.

## Do's and Don'ts

### Do:

- **Do** take every color from a token, the kit's or an app's own, so both schemes follow.
- **Do** keep controls at 28px, or 24px for compact ones; only a view's main field and its action
  are 32px.
- **Do** underline links, and let a container space the hints and errors it holds.
- **Do** show focus with the hot pink ring, and selection with the accent.

### Don't:

- **Don't** put accent-colored text on a toolbar or a rail: the light toolbar gray leaves it below
  4.5:1.
- **Don't** use faint ink for text that must be read: it is for icons and decoration.
- **Don't** give a panel, card or button a shadow at rest.
- **Don't** write `#ff0088` as a text color or under a white label: use the accent tokens.
