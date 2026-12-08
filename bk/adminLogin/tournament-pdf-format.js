/* Extractive presentation of the actual rules. Never synthesizes dates, fees or eligibility. */
(function () {
  "use strict";
  var titles = {
    overview: "📌 대회 개요", schedule: "📅 경기 일정", registration: "📝 접수 안내", appeal: "📋 열람·이의신청",
    events: "🏸 경기 종목", integration: "🔢 통합 운영 기준", eligibility: "👤 참가 자격", rules: "📌 출전 규정",
    method: "🎯 경기 방법", promotion: "📈 승급 기준", awards: "🏆 시상", warnings: "⚠️ 상벌·유의사항",
    safety: "🛡️ 안전·보험", misc: "ℹ️ 기타 안내", contact: "📞 대회 문의", other: "📄 추가 안내",
  };
  var order = Object.keys(titles), divider = "━━━━━━━━━━━━━━━━━━━━";
  var headingIds = {
    "대회개요": "overview", "대회안내": "overview", "대회정보": "overview", "개요": "overview",
    "경기일정": "schedule", "대회일정": "schedule", "종목별요일배정표": "schedule", "요일배정표": "schedule",
    "접수안내": "registration", "참가신청": "registration", "참가신청안내": "registration", "신청안내": "registration",
    "열람이의신청": "appeal", "이의신청": "appeal", "경기종목": "events", "종목안내": "events",
    "통합운영기준": "integration", "참가자격": "eligibility", "출전자격": "eligibility",
    "출전급수및신청기준": "rules", "출전규정": "rules", "출전급수": "rules",
    "경기방식": "method", "경기방법": "method", "승급에관한사항": "promotion", "승급기준": "promotion",
    "시상계획": "awards", "시상": "awards", "시상내역": "awards", "경기및상벌규정": "warnings",
    "상벌유의사항": "warnings", "유의사항": "warnings", "주의사항": "warnings", "상벌규정": "warnings",
    "안전보험": "safety", "기타사항": "misc", "기타안내": "misc", "문의": "contact", "문의처": "contact", "대회문의": "contact",
  };
  function key(text) { return text.replace(/[\s·ㆍ:：◇◆◈■□≪≫《》〈〉<>\[\]【】#]/g, ""); }
  function unnumber(text) { return text.replace(/^(?:\d{1,2}[.)]|[가-하][.)])\s*/, ""); }
  function mendWraps(text) {
    // Rejoin a split word only when its intact spelling occurs elsewhere in this PDF.
    var words = new Set(text.match(/[가-힣]{3,}/g) || []);
    return text.replace(/([가-힣]+)\n[ \t]*([가-힣]+)/g, function (match, left, right) { return words.has(left + right) ? left + right : match; });
  }
  function heading(text) {
    var clean = unnumber(text).replace(/^[◇◆◈■□≪《〈\[【#]+\s*/, "").replace(/[≫》〉\]】]+$/, "");
    return headingIds[key(clean)] || null;
  }
  function blocks(lines) {
    var out = [], current = "";
    function flush() { if (current) out.push(current); current = ""; }
    lines.forEach(function (line) {
      line = line.trim(); if (!line) return;
      var starts = /^(?:\d{1,2}[.)]|[가-하A-Z][.)]|[①-⑳▪•●○▶▷※◈◆◇-])\s*/.test(line) ||
        /^(?:예\)|준자강부(?:\s|[:：]|$)|순수동호인\s*[:：]|\d{1,3}대부\s|[123]위\s*[:：]|https?:\/\/|기념품$|\d+종목\s*출전|여자사이즈\s*[:：]|\d+팀\s*이하|(?:선수|비선수) 출신-|[가-힣]+[시도군구] 동호인 [A-Z]|전국 동호인 \d+팀|(?:대회명|대회일시|일시|일정|장소|주최|주관|참가비|출전비)\s*[:：])/.test(line);
      if (starts || !current) { flush(); current = line; }
      else current += " " + line;
    });
    flush(); return out;
  }
  function decorate(text, id) {
    text = text.trim();
    if (/^(?:📌|📅|📍|🏢|🪶|👥|▪|·|🔵|🔴|📝|💰|🚫|✅|⚠|🌐|📧|🥇|🥈|🥉|🛡|🍚|🧹|🧑)/u.test(text)) return text;
    var plain = unnumber(text).replace(/^[※◈▶▷]\s*/, "");
    var label = /^([^:：]{1,24})\s*[:：]\s*(.+)$/.exec(plain), icon = "";
    if (label) {
      var name = key(label[1]);
      if (/^(?:대회명|대회명칭)$/.test(name)) icon = "🏸";
      else if (/^(?:대회일시|일시|일정|대회기간|기간)$/.test(name)) icon = "📅";
      else if (/^(?:대회장소|경기장소|장소)$/.test(name)) icon = "📍";
      else if (/^(?:주최|주관|주최\/주관)$/.test(name)) icon = "🏢";
      else if (/^(?:대회구|공인구|공인구품명)$/.test(name)) icon = "🪶";
      else if (/^(?:참가규모|참여인원|참가인원)$/.test(name)) icon = "👥";
      else if (/^(?:출전비|참가비|참가금)$/.test(name)) icon = "💰";
      else if (/^(?:문의|문의처|전화번호)$/.test(name)) icon = "📞";
      if (icon) return icon + " " + label[1].trim().replace(/\s+(?=[가-힣])/g, "") + ": " + (icon === "💰" ? label[2].replace(/\\(?=\d[\d,]*원)/g, "₩") : label[2]);
    }
    if (/^[123]위\s*[:：]/.test(plain)) return ["", "🥇", "🥈", "🥉"][Number(plain[0])] + " " + plain;
    if (/^https?:\/\//.test(plain)) return "🌐 " + plain;
    if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(plain)) return "📧 " + plain;
    if (/^[※◈▶▷]/.test(text)) return "⚠️ " + plain;
    if (/참가\s*불가|출전할\s*수\s*없다/.test(plain)) return "🚫 " + plain;
    if (/참가\s*가능/.test(plain) && !/불가|없다/.test(plain)) return "✅ " + plain;
    if (id === "overview" && /공인구/.test(plain)) return "🪶 " + plain;
    if (id === "misc" && /중식|식사/.test(plain)) return "🍚 " + plain;
    if (/^[①-⑳-]/.test(text)) return "· " + text.replace(/^[-]\s*/, "");
    return "▪ " + (id === "warnings" ? text : text.replace(/^\d{1,2}\.\s*/, ""));
  }
  function paragraphs(text) {
    // Split complete sentences only, keeping conditions, amounts and nested numbering intact.
    return text.replace(/([다요함음]\.)(\s+)(?=[가-힣(])/g, "$1\n· ");
  }
  function schedule(lines) {
    var dates = [], current = null, target = [], notes = [], remainder = [], tail = false;
    function targetName() { return target.join(" ").replace(/\s+/g, " ").trim(); }
    lines.forEach(function (raw) {
      var line = raw.trim(); if (!line) return;
      if (/^※/.test(line)) tail = true;
      if (tail) { remainder.push(line); return; }
      var date = /^(\d{1,2})월\s*(\d{1,2})일\s*\(([일월화수목금토])(?:요일)?\)$/.exec(line);
      if (date) {
        var label = date[1] + "/" + date[2] + "(" + date[3] + ")";
        if (!current || current.label !== label || current.rows.length) { current = { label: label, rows: [] }; dates.push(current); }
        target = []; return;
      }
      if (/^일자\s+대상\s+경기/.test(line) || /^\d{1,2}(?:월|일)$/.test(line) || /^[일월화수목금토]요일$/.test(line)) return;
      if (/^(?:전국|및|국제|지역|[가-힣]+[시도군구]|동호인|전국 및 [가-힣]+[시도군구] 동호인|[가-힣]+[시도군구] 동호인)$/.test(line)) {
        if (current && current.rows.length && (!target.length || /동호인$/.test(targetName()))) target = [];
        target.push(line); return;
      }
      var row = /^(\d{1,3}대)\s+(.+?)\s*\(([^)]+)\)$/.exec(line), special = /^(준?자강부)\s*\(([^)]+)\)$/.exec(line);
      if (current && (row || special)) {
        current.rows.push({ target: targetName(), age: row ? row[1] : "", grade: row ? row[2].trim() : special[1], events: row ? row[3] : special[2] }); return;
      }
      if (current && current.rows.length) {
        var last = notes[notes.length - 1], name = targetName();
        if (last && last.date === current.label && last.target === name) last.text += " " + line;
        else notes.push({ date: current.label, target: name, text: line });
      } else remainder.push(line);
    });
    if (!dates.length || dates.some(function (date) { return !date.rows.length; })) return null;
    var out = [];
    dates.forEach(function (date, index) {
      if (out.length) out.push("");
      out.push((index % 2 ? "🔴 " : "🔵 ") + date.label);
      var groups = [], map = new Map();
      date.rows.forEach(function (row) {
        var identity = JSON.stringify([row.target, row.grade, row.events]);
        if (map.has(identity) && row.age) map.get(identity).ages.push(row.age);
        else { var group = { target: row.target, ages: row.age ? [row.age] : [], grade: row.grade, events: row.events }; groups.push(group); map.set(identity, group); }
      });
      var previous = null;
      groups.forEach(function (group) {
        if (group.target && group.target !== previous) out.push("[" + group.target + "]");
        out.push("▪ " + (group.ages.length ? group.ages.join("·") + " " : "") + group.grade + " (" + group.events + ")"); previous = group.target;
      });
    });
    var seen = new Set();
    notes.forEach(function (note) { var identity = note.target + note.text; if (seen.has(identity)) return; seen.add(identity); out.push("▪ " + (note.target ? note.target + ": " : "") + note.text); });
    return { text: out.join("\n"), remainder: remainder };
  }
  function format(source) {
    var original = String(source || "").replace(/\r\n?/g, "\n").trim();
    if (!original) return { text: "", omittedIntro: false, sections: 0 };
    // Already formatted text, including the supplied style example, stays editable as-is.
    var marked = original.split("\n").filter(function (line) { return order.some(function (id) { return line.trim() === titles[id]; }); });
    if (marked.length && !/^[◇◆]\s*/m.test(original)) return { text: original, omittedIntro: false, sections: marked.length };
    var lines = mendWraps(original).split("\n"), intro = [], omittedIntro = false;
    var start = lines.findIndex(function (line) { return heading(line.trim()) === "overview"; });
    if (start > 0 && lines.slice(0, start).some(function (line) { return /수신자|[◇◆]\s*목\s*적|[◇◆]\s*방\s*침/.test(line); })) {
      intro = lines.slice(0, start); lines = lines.slice(start); omittedIntro = true;
    }
    var sectioned = [], current = { id: "overview", lines: [] };
    lines.forEach(function (raw) {
      var line = raw.trim(), id = heading(line);
      if (id) { if (current.lines.length) sectioned.push(current); current = { id: id, lines: [] }; }
      else current.lines.push(line);
    });
    if (current.lines.length) sectioned.push(current);
    var content = {}; order.forEach(function (id) { content[id] = []; });
    function add(id, value) { if (value.trim()) content[id].push(value); }
    sectioned.forEach(function (section) {
      if (section.id === "schedule") {
        var arranged = schedule(section.lines);
        if (arranged) { add("schedule", arranged.text); blocks(arranged.remainder).forEach(function (text) { add("rules", decorate(text, "rules")); }); return; }
      }
      var eventTable = false;
      blocks(section.lines).forEach(function (text) {
        var plain = unnumber(text), compact = plain.replace(/\s/g, ""), id = section.id;
        if (id === "overview" && /^경기종목\s*[:：]/.test(plain)) { eventTable = true; id = "events"; }
        else if (id === "overview" && eventTable && /^(?:\d{1,3}대부|준자강부)/.test(plain)) id = "events";
        else if (id === "overview" && eventTable && /팀.*미만|통폐합/.test(plain)) id = "integration";
        else if (id === "overview" && /^(?:참가비|출전비|접수기간|접수마감|참가신청마감)\s*[:：]/.test(plain)) id = "registration";
        if (id === "events") {
          text = text.replace(/구분\s*부별\s*급\s*수\s*연\s*령\s*구\s*분\s*개인전\s*/, "");
          var age = /^(\d{1,3}대부)\s+(.+?)\s+\d{1,3}대\s*(\(.+\))$/.exec(text);
          if (age) text = age[1] + " " + age[3] + ": " + age[2];
        }
        if (section.id === "rules" || section.id === "eligibility") {
          if (/참가신청마감|신청방법|출전비\s*[:：]|필히납부|참가신청은|선착순마감/.test(compact)) id = "registration";
          else if (/출전자명단|이의신청/.test(compact)) id = "appeal";
          else if (/현역선수|선수생활|선수출신|트레이닝|준자강부|순수동호인/.test(compact)) id = "eligibility";
        }
        if (section.id === "method") {
          if (/이의신청|공탁금|신분확인만/.test(compact)) id = "appeal";
          else if (/50팀이상|5팀미만|통폐합/.test(compact)) id = "integration";
          else if (/신분증|주민번호/.test(compact)) id = "warnings";
        }
        if (section.id === "misc") {
          if (/공인구/.test(compact)) id = "overview";
          else if (/보험|부상.*책임/.test(compact)) id = "safety";
          else if (/운동복|운동화/.test(compact)) id = "warnings";
        }
        if (id === "awards") text = text.replace(/^구\s*분\s*등\s*위\s*시\s*상\s*내\s*용\s*시상자\s*시상시기\s*/, "").replace(/(?:^|\s)-\s*-(?:\s|$)/g, " ").trim();
        add(id, paragraphs(decorate(text, id)));
      });
    });
    intro.filter(function (line) { return /^우\s*\d{5}\s|^전화번호\s/.test(line.trim()); }).forEach(function (line) { add("contact", decorate(line.trim(), "contact")); });
    intro.filter(function (line) { return /참여인원\s*[:：]/.test(line.replace(/\s/g, "")); }).forEach(function (line) { add("overview", decorate(unnumber(line.trim()), "overview")); });
    var output = [], count = 0;
    order.forEach(function (id) {
      if (!content[id].length) return;
      if (output.length) output.push("");
      output.push(titles[id]);
      output.push(Array.from(new Set(content[id])).join("\n")); count++;
      if (["schedule", "appeal", "rules"].indexOf(id) >= 0) output.push("\n" + divider);
    });
    return { text: output.join("\n").replace(/\n{3,}/g, "\n\n").trim(), omittedIntro: omittedIntro, sections: count };
  }
  window.TournamentPdfFormat = { format: format };
})();
