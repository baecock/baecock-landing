/* 복사한 대회 요일 배정표를 검토 가능한 참가 묶음으로 읽는다. 외부 전송 없이 브라우저에서 처리한다. */
(function () {
  "use strict";
  var aliases = {"남복":"남자복식", "여복":"여자복식", "혼복":"혼합복식", "남자복식":"남자복식", "여자복식":"여자복식", "혼합복식":"혼합복식", "단식":"단식"};
  function compact(groups, commonScope) {
    var merged = new Map();
    window.TournamentOptions.groups(groups, commonScope).forEach(function (group) {
      var key = JSON.stringify([group.scope, group.target || null, group.grade_labels, group.events]);
      if (merged.has(key)) merged.get(key).age_groups = window.TournamentOptions.sorted(merged.get(key).age_groups.concat(group.age_groups), "age");
      else merged.set(key, group);
    });
    return window.TournamentOptions.groups(Array.from(merged.values()), commonScope);
  }
  function parse(source, options) {
    options = options || {};
    var year = Number(options.year), warnings = [], errors = [], byDate = new Map(), recognized = 0;
    if (!Number.isInteger(year) || year < 1 || year > 9999) return {days:[], warnings:[], errors:["대회 연도를 입력해 주세요."], recognized:0};
    if (!source.trim()) return {days:[], warnings:[], errors:["배정표 원문을 붙여넣어 주세요."], recognized:0};
    if (Array.from(source).length > 50000) return {days:[], warnings:[], errors:["원문은 50,000자 이내로 입력해 주세요."], recognized:0};
    var markers = [], previousMonth = null;
    var normalized = source.normalize("NFKC").replace(/[\u200b\ufeff]/g, "").replace(/\r\n?/g, "\n");
    normalized = normalized.replace(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*\(\s*([일월화수목금토])(?:요일)?\s*\)|\s*([일월화수목금토])요일)?/g,
      function (_, explicitYear, month, day, weekday1, weekday2) {
        month = Number(month); day = Number(day);
        if (explicitYear) year = Number(explicitYear);
        else if (previousMonth === 12 && month === 1) year++;
        previousMonth = month;
        var iso = String(year).padStart(4,"0") + "-" + String(month).padStart(2,"0") + "-" + String(day).padStart(2,"0"), date = new Date(iso + "T00:00:00Z");
        var valid = !isNaN(date) && date.toISOString().slice(0,10) === iso;
        if (!valid) errors.push(month + "월 " + day + "일은 유효한 날짜가 아니에요.");
        var weekday = weekday1 || weekday2;
        if (valid && weekday && "일월화수목금토"[date.getUTCDay()] !== weekday) errors.push(iso + "의 요일이 원문과 달라요. 연도를 확인해 주세요.");
        markers.push(valid ? iso : null);
        return "\n@@TLDATE:" + (markers.length - 1) + "@@\n";
      });
    normalized = normalized.replace(/\n\s*(?=\(\s*(?:혼복|남복|여복|남자복식|여자복식|혼합복식|단식))/g, " ");
    // 표에서 행 구분이 사라져도 명확한 '연령 + 급수' 시작점만 나눈다.
    normalized = normalized.replace(/(\d{1,3}\s*(?:대|세(?:\s*이상)?))(?=\s*(?:자강|준자강|[A-Za-z]|초심|왕초심|새내기|입문|통합))/g, function(match, age, offset, input) {return /[,·/]$/.test(input.slice(0,offset).trimEnd()) ? age : "\n"+age;});
    var current = null, scope = null, target = null, headers = [], unknownScope = new Set(), pending = "";
    function warning(line, text) { warnings.push({date:current ? current.date : null, line:line, message:text}); }
    function flushHeaders() {
      if (!headers.length) return;
      target = headers.join(" ").replace(/\s+/g," ").trim(); headers = [];
      scope = /전국/.test(target) ? "전국" : /국제/.test(target) ? "국제" : /지역|[시도군구]/.test(target) ? "지역" : null;
      if (Array.from(target).length > 200) { warning(target, "참가 대상이 길어 묶음에는 넣지 않았어요. 원문 설명에서 확인해 주세요."); target = null; }
    }
    function consume(line) {
      var marker = /^@@TLDATE:(\d+)@@$/.exec(line);
      if (marker) {
        var date = markers[Number(marker[1])]; if (pending) warning(pending,"급수가 이어지지 않아 이 연령은 추가하지 않았어요."); pending = ""; headers = [];
        if (!date) {current = null; return;}
        if (!byDate.has(date)) byDate.set(date, {date:date, events:[], grade_labels:[], age_groups:[], grades:null, eligibility_groups:[]});
        if (!current || current.date !== date) {scope = null; target = null;}
        current = byDate.get(date); return;
      }
      if (!line) return;
      var headerRemainder = line.replace(/전국|국제|지역|및|동호인|선수|회원|만/g," ").replace(/[·,/]/g," ").trim();
      var headerTokens = headerRemainder ? headerRemainder.split(/\s+/) : [];
      if ((headerTokens.length || /전국|국제|지역|및|동호인|선수|회원/.test(line)) &&
          headerTokens.every(function(v){return /^[가-힣]{2,12}(?:특별시|광역시|특별자치시|특별자치도|시|도|군|구)$/.test(v);})) {headers.push(line); return;}
      var age = /^(전연령|\d{1,3}\s*(?:대|세)(?:\s*이상)?(?:\s*[,·/]\s*\d{1,3}\s*(?:대|세)(?:\s*이상)?)*)\s*(.*)$/.exec(line);
      if (!age) {
        // PDF 줄바꿈으로 '70대' 다음 줄에 급수가 이어지는 경우.
        if (pending && /^(?:자강|준자강|[A-Za-z]|초심|왕초심|새내기|입문|통합)/.test(line)) {var combined = pending + " " + line; pending = ""; consume(combined); return;}
        if (/\d{1,3}\s*(?:대|세)/.test(line) && !/상관없이|신청|섭외/.test(line)) warning(line, "연령이 있는 줄을 항목으로 읽지 못했어요. 원문과 비교해 주세요.");
        return;
      }
      if (pending) {warning(pending,"급수가 이어지지 않아 이 연령은 추가하지 않았어요.");pending="";}
      if (!age[2].trim()) {pending = age[1]; return;}
      if (!current) {warning(line,"날짜를 찾지 못해 이 항목은 추가하지 않았어요."); return;}
      flushHeaders();
      var rest = age[2].trim(), bracket = /\(([^)]*)\)/.exec(rest), gradeText = (bracket ? rest.slice(0,bracket.index) : rest).trim();
      var labels = gradeText.split(/[,·/]+/).map(function (v) {return v.replace(/\s+/g,"").replace(/[a-z]/g,function(c){return c.toUpperCase();});}).filter(Boolean);
      if (!labels.length || labels.some(function(v){return !/^(?:자강|준자강|[A-Z][0-9]*(?:급)?|초심|왕초심|새내기|입문|통합)$/.test(v);})) {
        warning(line,"급수 표기를 읽지 못해 이 줄은 추가하지 않았어요."); return;
      }
      var events = [], unknownEvents = [];
      if (bracket) bracket[1].split(/[,·/]+/).forEach(function (v) {var label=v.replace(/\s+/g,""); if(aliases[label]) events.push(aliases[label]); else if(label) unknownEvents.push(label);});
      if (!events.length || unknownEvents.length) warning(line,"종목을 모두 읽지 못했어요" + (unknownEvents.length ? " (" + unknownEvents.join(", ") + ")" : "") + ". 적용 후 종목을 확인해 주세요.");
      if (!scope && !unknownScope.has(current.date)) {unknownScope.add(current.date); warning(line,"전국/지역 구분을 찾지 못했어요. 공통 규모를 적용하니 확인해 주세요.");}
      var ages = age[1].split(/[,·/]+/).map(function(v){return v.trim().replace(/\s*(대|세)/,"$1").replace(/세\s*이상/,"세 이상");});
      current.eligibility_groups.push({scope:scope, target:target, age_groups:ages, grade_labels:labels, events:events}); recognized++;
    }
    normalized.split("\n").map(function (v) {return v.replace(/\s+/g," ").trim();}).forEach(consume);
    if (pending) warning(pending,"급수가 이어지지 않아 이 연령은 추가하지 않았어요.");
    var days = Array.from(byDate.values()).sort(function(a,b){return a.date.localeCompare(b.date);});
    days.forEach(function(day){day.eligibility_groups = compact(day.eligibility_groups, options.commonScope); if (!day.eligibility_groups.length) warnings.push({date:day.date,line:"",message:"날짜 제목만 있고 읽을 수 있는 참가 항목이 없어요."}); if(day.eligibility_groups.length>40) errors.push(day.date+"의 묶음이 40개를 넘어요. 나누어 입력해 주세요.");});
    if (!recognized) errors.push("날짜와 나이대·급수가 있는 참가 항목을 찾지 못했어요.");
    if (days.length && (new Date(days[days.length-1].date)-new Date(days[0].date))/86400000>13) errors.push("대회 기간이 14일을 넘어요. 한 대회에 해당하는 원문만 넣어 주세요.");
    return {days:days,warnings:warnings,errors:Array.from(new Set(errors)),recognized:recognized};
  }
  window.TournamentImport = {parse:parse, compact:compact};
})();
