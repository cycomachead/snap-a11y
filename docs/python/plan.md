# Snap! and Python implementation plan

Each phase has its own implementation commit. The prototype targets one sprite and one Python entry point. Keep snap.html unchanged.

1. Build a separate split page with keyboard-friendly native editing, Python-only layout, file tabs, downloads, console and turtle canvas. Use a local pinned Pyodide worker for real Python parsing, errors, imports and persistent interaction. Verify execution, graphics and recovery from runaway code.
2. Bridge the current sprite through a small tree of statements and input expressions. Use CPython's AST for recognition, retain source for unsupported constructs and provide explicit transfers to avoid replacing work while typing. Use Snap! primitives, hats, extension hooks and existing serialization where possible. Check both directions including events, lambda, comprehension, classes and decorators. Define the boundary between Python and Snap! execution.
3. Exercise the page with the existing Playwright and axe harness on GitHub Actions. Include real browser execution, keyboard navigation, file workflows, round trips and invalid input. Capture screenshots from the working page.
4. Write a MyST-compatible manual page with a reproducible example, setup, accessibility instructions, limitations and decisions. Assess Snap!Cloud persistence through XML and document follow-up work for multi-file storage and other languages.
