/* Local PDF text extraction. The file itself is never uploaded. */
(function () {
  "use strict";
  var base = new URL(".", document.currentScript && document.currentScript.src || document.baseURI), library;
  function pageText(items) {
    var lines = [], line = "", previous = null;
    function flush() { if (line.trim()) lines.push(line.trim()); line = ""; previous = null; }
    items.forEach(function (item) {
      if (typeof item.str !== "string") return;
      var matrix = item.transform || [], height = Math.max(Math.abs(matrix[3] || 0), item.height || 0, 1);
      if (previous) {
        var old = previous.transform || [], moved = Math.abs((matrix[5] || 0) - (old[5] || 0));
        if (moved > Math.max(height, previous.height || 0) * 0.65) flush();
        else if (line && !/\s$/.test(line) && !/^\s/.test(item.str)) {
          var gap = (matrix[4] || 0) - ((old[4] || 0) + (previous.width || 0));
          if (gap > height * 0.15) line += " ";
        }
      }
      line += item.str; previous = item;
      if (item.hasEOL) flush();
    });
    flush(); return lines.join("\n").replace(/\u0000/g, "");
  }
  function fail(code, message) { var error = new Error(message); error.code = code; return error; }
  function read(file, progress) {
    var loading = null, cancelled = false;
    var promise = (async function () {
      if (!file || !/\.pdf$/i.test(file.name) || (file.type && !["application/pdf", "application/octet-stream"].includes(file.type))) throw fail("format", "PDF 파일을 선택해 주세요.");
      if (file.size > 20 * 1024 * 1024) throw fail("size", "PDF는 최대 20MB까지 읽을 수 있어요.");
      try {
        if (!library) library = import(new URL("vendor/pdfjs/build/pdf.mjs", base).href).catch(function (error) { library = null; throw error; });
        var pdfjs = await library, bytes = new Uint8Array(await file.arrayBuffer());
        if (cancelled) throw fail("cancelled", "읽기를 취소했어요.");
        if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-")) throw fail("format", "PDF 형식이 아닌 파일이에요. 원본 파일을 확인해 주세요.");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/build/pdf.worker.mjs", base).href;
        loading = pdfjs.getDocument({ data: bytes, cMapUrl: new URL("vendor/pdfjs/cmaps/", base).href, cMapPacked: true,
          useWorkerFetch: true, isEvalSupported: false, useWasm: false, disableWorkerRendering: true, disableFontFace: true, verbosity: 0 });
        var pdf = await loading.promise;
        if (pdf.numPages > 100) throw fail("pages", "PDF는 최대 100쪽까지 읽을 수 있어요. 대회요강 부분만 나눠 올려 주세요.");
        var parts = [], structuredParts = [], tables = [], tableWarnings = [], emptyPages = [], length = 0;
        for (var index = 1; index <= pdf.numPages; index++) {
          if (cancelled) throw fail("cancelled", "읽기를 취소했어요.");
          var page = await pdf.getPage(index), content = await page.getTextContent(), text = pageText(content.items), found = [];
          if (window.TournamentPdfTables && window.TournamentPdfTables.hasHeaders(content.items)) {
            try {
              var operations = await page.getOperatorList();
              found = window.TournamentPdfTables.extract(content.items, operations, pdfjs.OPS, page.view, index);
            } catch (_) { tableWarnings.push(index); }
          }
          var layoutText = text;
          if (found.length) {
            try { layoutText = window.TournamentPdfTables.structuredText(content.items, found, pageText); }
            catch (_) { found = []; tableWarnings.push(index); }
          }
          tables = tables.concat(found);
          if (text) structuredParts.push(layoutText);
          page.cleanup();
          if (text) { parts.push(text); length += Array.from(text).length; } else emptyPages.push(index);
          if (length > 250000) throw fail("length", "텍스트가 너무 길어요. 대회요강 부분만 나눠 올려 주세요.");
          if (progress) progress(index, pdf.numPages);
        }
        if (cancelled) throw fail("cancelled", "읽기를 취소했어요.");
        if (!parts.length) throw fail("scan", "읽을 수 있는 텍스트가 없어요. 스캔 이미지 PDF라면 문자 인식(OCR)을 한 파일이 필요해요.");
        return { text: parts.join("\n\n"), structuredText: structuredParts.join("\n\n"), tables: tables, tableWarnings: tableWarnings, pages: pdf.numPages, emptyPages: emptyPages };
      } catch (error) {
        if (cancelled) throw fail("cancelled", "읽기를 취소했어요.");
        if (typeof error.code === "string") throw error;
        if (error.name === "PasswordException") throw fail("password", "암호가 설정된 PDF예요. 암호를 해제한 파일을 선택해 주세요.");
        if (error.name === "InvalidPDFException") throw fail("invalid", "PDF를 읽을 수 없어요. 파일이 손상되지 않았는지 확인해 주세요.");
        throw fail("read", "PDF를 읽지 못했어요. 파일을 다시 선택해 주세요.");
      } finally {
        if (loading) await loading.destroy().catch(function () {});
      }
    })();
    return { promise: promise, cancel: function () { cancelled = true; if (loading) loading.destroy().catch(function () {}); } };
  }
  window.TournamentPdf = { read: read, pageText: pageText };
})();
