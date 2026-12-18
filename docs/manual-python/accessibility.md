# Accessibility, Keyboard Navigation, and WCAG Verification

Accessibility is a core architectural requirement of the Snap*!* + Python environment. The Python IDE cooperates directly with Snap*!*'s parallel-DOM accessibility layer (`src/accessibility.js` and `SnapExtensions.domRoots`) so screen-reader and keyboard-only users can navigate across both Snap*!* blocks and the Python editor without focus conflicts or keyboard traps.

## Avoiding the Editor Keyboard Trap (WCAG 2.1.2)

Rich code editors normally capture the `Tab` key to insert indentation, trapping keyboard-only users inside the editor. In Snap*!* + Python:

- **`Tab Moves Focus` Enabled by Default**: Pressing `Tab` moves focus cleanly out of Monaco Editor to the Stage preview / Interactive Python Console, and `Shift+Tab` moves back to the file tabs, toolbar, resizable splitter, and Snap*!* regions.
- **Instant Toggle (`Ctrl+M` or `Tab Moves Focus` button)**: Users who want `Tab` to indent code can toggle `Tab Moves Focus` (whose state is exposed via `aria-pressed="true|false"` and announced to assistive technologies). Even while indenting mode is active, `Ctrl+M` (or `Ctrl+Shift+M` on macOS) immediately restores focus navigation.
- **Screen-Reader Support**: Monaco Editor initializes with `accessibilitySupport: "on"`, descriptive `ariaLabel`, line/error announcements, and an automatic semantic `<textarea>` fallback if WebAssembly/AMD assets are blocked.

## Landmarks, ARIA Roles, and Keyboard Shortcuts

| Region / Control | ARIA Semantics | Keyboard Interaction |
| :--- | :--- | :--- |
| **Snap*!* / Code Splitter** | `role="separator"`, `aria-orientation="vertical"`, `aria-valuemin="20"`, `aria-valuemax="80"`, `aria-valuenow` | `ArrowLeft` / `ArrowRight` resize by 3% (`Shift+Arrow` by 10%), `Home` / `End` jump to bounds |
| **Python Environment** | `<section aria-label="Python Development Environment">` | Standard `Tab` / `Shift+Tab` traversal without Morphic key capture interference |
| **IDE Controls Toolbar** | `role="toolbar"`, `aria-label="Python IDE controls"` | `Tab` / `Enter` / `Space`; `Ctrl+Enter` (`Cmd+Enter`) runs Python from anywhere in the editor |
| **Project File Tabs** | `role="tablist"` with `role="tab"` and `aria-selected` | `ArrowLeft` / `ArrowRight` / `Home` / `End` switch active `.py` files and move focus |
| **Stage / Turtle Preview** | `role="region"` containing `<canvas role="img" aria-label="...">` | `Clear Stage` button clears pen trails with screen-reader confirmation |
| **Interactive Console** | `role="region"` with `role="log" aria-live="polite"` output and labeled `>>>` input | `Enter` evaluates expression, `ArrowUp` / `ArrowDown` recall REPL history |
| **Traceback Line Jumps** | `<button>` (`Go to file.py, line N`) | `Enter` / `Space` jumps focus to exact file/line in Monaco and highlights the Snap*!* block |

## Color Contrast and High-Contrast Themes

The theme selector in the Python toolbar offers three WCAG AA–compliant palettes:

1. **Dark Theme (`snap-py-dark`)** — custom token contrast tuned so comments (`#85b872` on `#1e1e1e`), line numbers (`#9da5b4`), keywords, and strings all exceed the **4.5:1** WCAG 2.1 AA contrast ratio.
2. **Light Theme (`snap-py-light`)** — crisp light background (`#ffffff`) with high-contrast green comments (`#006600`) and deep blue keywords (`#0000b3`).
3. **High Contrast (`hc-black`)** — maximum contrast borders, focus rings (`3px` outline), and syntax tokens for low-vision users.

```{note}
**Automated `axe-core` Verification in CI**: Every pull request runs `tests/specs/90-python-a11y.spec.js` via GitHub Actions using `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `best-practice`), verifying **zero accessibility violations** across Dark, Light, and High-Contrast themes, Side-by-Side mode, Python-Only mode, inline file dialogs, and runtime traceback states.
```
