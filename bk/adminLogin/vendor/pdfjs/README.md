# PDF.js (vendored)

Source: [Mozilla PDF.js](https://github.com/mozilla/pdf.js), official npm package `pdfjs-dist` 6.5.438.
`SOURCE.json` records the exact tarball and npm SHA-512 integrity verified on download.

Included: `build/pdf.mjs`, the matching `build/pdf.worker.mjs`, packed CMaps for Korean/CJK text, and Apache-2.0 `LICENSE`.
The admin lazily imports the library only when a PDF is selected. It reads local bytes using `getDocument`/`getTextContent` with a same-origin worker and CMaps. PDF rendering, WebAssembly and external document requests are unused. No CDN is contacted at runtime.

When upgrading, replace the API and worker together, preserve the license and CMaps, update `SOURCE.json`, and rerun `tests/tournament-tools.browser.cjs` against the real CSP.
