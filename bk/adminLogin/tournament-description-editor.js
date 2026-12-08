/* Text editor tools compatible with the released app's SelectableText summary. */
(function () {
  "use strict";
  function node(tag, attrs, children) {
    var result = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") result.textContent = attrs[key];
      else if (key === "class") result.className = attrs[key];
      else result.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) { result.appendChild(child); });
    return result;
  }
  function attach(input) {
    var undo = null, tableSelection = null, tableDirty = false;
    var limit = Number(input.getAttribute("maxlength")) || 50000;
    var status = node("p", {class:"sub tl-editor-status",role:"status"});
    var toolbar = node("div", {class:"tl-editor-toolbar",role:"group","aria-label":"설명 편집 도구"});
    var undoButton = button("적용 취소", function () {
      if (!undo || input.value !== undo.after) return;
      var previous = undo; undo = null; input.value = previous.before;
      input.focus(); input.setSelectionRange(previous.start, previous.end);
      input.dispatchEvent(new Event("input", {bubbles:true}));
      status.textContent = "마지막 편집 도구 적용을 취소했어요.";
    });
    function button(text, action) {
      var control = node("button", {type:"button",class:"ghost small",text:text});
      control.addEventListener("mousedown", function (event) { event.preventDefault(); });
      control.addEventListener("click", action); return control;
    }
    function selection() { return {start:input.selectionStart,end:input.selectionEnd}; }
    function replace(start, end, text, message) {
      var before = input.value, next = before.slice(0,start) + text + before.slice(end);
      if (Array.from(next).length > limit) { status.textContent = "설명은 " + limit.toLocaleString() + "자까지 입력할 수 있어요. 기존 내용은 유지했어요."; return false; }
      undo = {before:before,after:next,start:start,end:end};
      input.value = next; input.focus(); input.setSelectionRange(start+text.length,start+text.length);
      input.dispatchEvent(new Event("input", {bubbles:true})); status.textContent = message;
      return true;
    }
    function lines(kind) {
      var range = selection(), value = input.value;
      var start = value.lastIndexOf("\n", range.start-1)+1;
      if (range.start === 0) start = 0;
      var end = range.end > range.start && value[range.end-1] === "\n" ? range.end-1 : range.end;
      var newline = value.indexOf("\n",end); end = newline < 0 ? value.length : newline;
      var count = 0, source = value.slice(start,end).split("\n");
      var pattern = kind === "heading" ? /^📌\s*/ : kind === "bullet" ? /^[▪•·]\s*/ : /^\d+[.)]\s*/;
      var nonempty = source.filter(function (line) { return line.trim(); });
      var remove = nonempty.length > 0 && nonempty.every(function (line) { return pattern.test(line.trim()); });
      var result = source.map(function (line) {
        if (!line.trim() && source.length > 1) return line;
        var clean = line.trim().replace(/^(?:📌\s*|[▪•·]\s*|\d+[.)]\s*)/, "");
        return (remove ? "" : kind === "heading" ? "📌 " : kind === "bullet" ? "▪ " : (++count) + ". ") + clean;
      }).join("\n");
      replace(start,end,result,remove ? "선택한 문단의 말머리를 지웠어요." : "선택한 문단을 정리했어요. 앱 표시 미리보기에서 확인해 주세요.");
    }
    toolbar.appendChild(button("📌 제목", function () { lines("heading"); }));
    toolbar.appendChild(button("▪ 목록", function () { lines("bullet"); }));
    toolbar.appendChild(button("1. 번호", function () { lines("number"); }));
    toolbar.appendChild(button("구분선", function () {
      var range = selection(), before = input.value.slice(0,range.start), after = input.value.slice(range.end);
      replace(range.start,range.end,(before && !before.endsWith("\n\n") ? before.endsWith("\n") ? "\n" : "\n\n" : "") + "──────────" + (after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n"),"구분선을 넣었어요.");
    }));
    var emoji = node("select", {"aria-label":"설명 이모지 넣기",class:"tl-editor-emoji"}, [node("option",{value:"",text:"이모지"})]);
    ["📌","📅","📍","📝","🏸","👤","💰","🏆","🥇","🥈","🥉","⚠️","✅","📞","ℹ️"].forEach(function (value) { emoji.appendChild(node("option",{value:value,text:value})); });
    emoji.addEventListener("change", function () {
      if (!emoji.value) return;
      var range = selection(); replace(range.start,range.end,emoji.value + " ","이모지를 넣었어요."); emoji.value = "";
    }); toolbar.appendChild(emoji);
    toolbar.appendChild(button("표 작성", function () { openTable(); }));
    toolbar.appendChild(undoButton);

    var preview = node("div", {class:"tl-editor-preview-text"});
    var previewArea = node("details", {class:"tl-editor-preview"}, [node("summary",{text:"앱 표시 미리보기"}),node("div",{class:"tl-editor-phone"},[node("b",{text:"설명"}),preview])]);
    var tableTitle = node("input", {type:"text",maxlength:"100","aria-label":"표 제목",placeholder:"예: 시상 안내 (선택)"});
    var head = node("thead"), body = node("tbody");
    var table = node("table",{class:"tl-editor-table"},[node("caption",{class:"visually-hidden",text:"설명에 넣을 표 내용"}),head,body]);
    var tableFeedback = node("p",{class:"sub",role:"status"});
    var tablePreview = node("div",{class:"tl-editor-table-text"});
    var addRow = button("행 추가", function () {
      if (body.rows.length >= 200) return;
      appendRow(Array.from(head.rows[0].cells).slice(0,-1).map(function () { return ""; })); refreshTable(); tableDirty=true;
      body.rows[body.rows.length-1].querySelector("textarea").focus();
    });
    var addColumn = button("열 추가", function () {
      if (head.rows[0].cells.length > 12) return;
      appendHeader(""); Array.from(body.rows).forEach(function (row) { appendCell(row,""); }); refreshTable(); tableDirty=true;
    });
    var applyTable = button("표 내용을 설명에 넣기", function () {
      var headers = headerValues(), rows = rowValues();
      if (headers.some(function (h) { return !h.trim(); })) { tableFeedback.textContent = "각 열의 제목을 입력해 주세요."; return; }
      if (!rows.some(function (row) { return row.some(function (cell) { return cell.trim(); }); })) { tableFeedback.textContent = "표 내용을 입력해 주세요."; return; }
      var text = tableText(), range = tableSelection || selection();
      var before = input.value.slice(0,range.start), after = input.value.slice(range.end);
      if (replace(range.start,range.end,(before && !before.endsWith("\n\n") ? before.endsWith("\n") ? "\n" : "\n\n" : "")+text+(after && !after.startsWith("\n\n") ? after.startsWith("\n") ? "\n" : "\n\n" : ""),"표 내용을 항목별 텍스트로 넣었어요. 내용을 확인한 뒤 대회를 저장해 주세요.")) {
        tableArea.hidden = true; tableDirty = false; tableSelection = null;
      }
    });
    var tableArea = node("section",{class:"tl-editor-table-area",role:"region","aria-label":"설명 표 편집",hidden:""},[
      node("h3",{text:"표 내용 편집"}),node("p",{class:"sub",text:"열 제목과 셀을 직접 수정하세요. 앱에는 아래 미리보기처럼 항목별 텍스트로 들어가요."}),
      tableTitle,node("div",{class:"tl-editor-table-wrap",tabindex:"0","aria-label":"설명 표 입력칸"},[table]),
      node("div",{class:"row"},[addRow,addColumn]),node("h4",{text:"앱에 들어갈 내용"}),tablePreview,tableFeedback,
      node("div",{class:"row"},[applyTable,button("표 편집 닫기",function () { tableArea.hidden=true; input.focus(); })])
    ]);
    function headerValues() { return Array.from(head.querySelectorAll("input")).map(function (cell) { return cell.value; }); }
    function rowValues() { return Array.from(body.rows).map(function (row) { return Array.from(row.querySelectorAll("textarea")).map(function (cell) { return cell.value; }); }); }
    function tableText() {
      var headers = headerValues();
      var blocks = rowValues().filter(function (row) { return row.some(function (cell) { return cell.trim(); }); }).map(function (row) {
        return row.map(function (cell, col) {
          if (!cell.trim()) return "";
          return (col === 0 ? "▪ " : "  · ")+(headers[col].trim() || "항목 "+(col+1))+": "+cell.trim().replace(/\n/g,"\n    ");
        }).filter(Boolean).join("\n");
      });
      return (tableTitle.value.trim() ? "📌 "+tableTitle.value.trim()+"\n\n" : "")+blocks.join("\n\n");
    }
    function appendHeader(value) {
      var input = node("input",{type:"text",maxlength:"100"}); input.value=value;
      var cell = node("th",{scope:"col"},[input,button("열 삭제",function () {
        if (head.rows[0].cells.length <= 3) return;
        var index = cell.cellIndex;
        if (!window.confirm("이 열의 제목과 내용을 삭제할까요?")) return;
        Array.from(body.rows).forEach(function (row) { row.deleteCell(index); }); cell.remove(); refreshTable(); tableDirty=true;
      })]); head.rows[0].insertBefore(cell,head.rows[0].lastChild);
    }
    function appendCell(row,value) {
      var input = node("textarea",{rows:"2",maxlength:"50000"}); input.value=value;
      row.insertBefore(node("td",{},[input]),row.lastChild);
    }
    function appendRow(values) {
      var row = node("tr");
      row.appendChild(node("td",{},[button("행 삭제",function () {
        if (body.rows.length <= 1) return;
        if (Array.from(row.querySelectorAll("textarea")).some(function (cell) { return cell.value; }) && !window.confirm("이 행의 내용을 삭제할까요?")) return;
        row.remove(); refreshTable(); tableDirty=true;
      })])); values.forEach(function (value) { appendCell(row,value); }); body.appendChild(row);
    }
    function fillTable(headers,rows,title) {
      head.textContent=""; body.textContent=""; var row=node("tr",{},[node("th",{scope:"col",text:"행"})]); head.appendChild(row);
      headers.forEach(appendHeader); rows.forEach(appendRow); tableTitle.value=title || ""; tableDirty=false; refreshTable();
    }
    function refreshTable() {
      var headers=headerValues();
      Array.from(head.querySelectorAll("input")).forEach(function (cell,col) { cell.setAttribute("aria-label",(col+1)+"열 제목"); });
      Array.from(head.querySelectorAll("button")).forEach(function (control,col) { control.disabled=headers.length<=2;control.setAttribute("aria-label",(col+1)+"열 삭제"); });
      Array.from(body.rows).forEach(function (row,index) {
        Array.from(row.querySelectorAll("textarea")).forEach(function (cell,col) { cell.setAttribute("aria-label",(index+1)+"행 "+(col+1)+"열 내용"); });
        var control=row.querySelector("button");control.disabled=body.rows.length<=1;control.setAttribute("aria-label",(index+1)+"행 삭제");
      });
      addColumn.disabled=headers.length>=12;addRow.disabled=body.rows.length>=200;
      tablePreview.textContent=tableText() || "표 내용을 입력하면 여기서 앱 표시를 확인할 수 있어요.";
    }
    function openTable(seed) {
      if (seed && tableDirty && !window.confirm("작성 중인 표를 PDF 표로 바꿀까요?")) return;
      if (seed) fillTable(seed.headers,seed.rows,seed.title);
      tableSelection=selection(); tableFeedback.textContent=""; tableArea.hidden=false;
      tableArea.scrollIntoView({block:"nearest"}); tableTitle.focus();
    }
    tableArea.addEventListener("input",function () { tableDirty=true; tableFeedback.textContent=""; refreshTable(); });
    var root=node("div",{class:"tl-description-editor"},[
      node("div",{class:"tl-editor-heading"},[node("b",{text:"설명 편집기"}),node("span",{class:"chip",text:"현재 앱 지원"})]),
      node("p",{class:"sub tl-editor-help",text:"제목·말머리·이모지로 정리할 수 있어요. 앱에는 같은 텍스트로 표시되며 글자 크기·굵기·표 테두리는 적용되지 않아요."}),
      toolbar,input,status,tableArea,previewArea
    ]);
    input.classList.add("tl-description-input");
    function sync(event) {
      if (event && event.isTrusted) status.textContent="";
      if (undo && input.value !== undo.after) undo=null;
      undoButton.disabled=!undo; preview.textContent=input.value.trim() || "입력한 설명이 여기에 표시돼요.";
      // Changing the description while a table is open invalidates its old caret position.
      tableSelection=null;
    }
    input.addEventListener("input",sync);
    fillTable(["구분","내용"],[["",""],["",""]],""); sync();
    return {element:root,openTable:openTable,reset:function () {
      undo=null;status.textContent="";tableArea.hidden=true;tableSelection=null;
      fillTable(["구분","내용"],[["",""],["",""]],"");sync();
    }};
  }
  window.TournamentDescriptionEditor={attach:attach};
})();
