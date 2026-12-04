/* 대회 폼의 저장 전 목록·상세 미리보기. 앱 카드·상세와 같은 표시 순서를 사용한다. (2026-12-04) */
(function () {
  "use strict";
  function node(tag, className, text, children) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    (children || []).forEach(function (child) { if (child) element.appendChild(child); });
    return element;
  }
  function dateOf(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
    var date = new Date(value + "T00:00:00Z");
    return isNaN(date) || date.toISOString().slice(0, 10) !== value ? null : date;
  }
  function dayLabel(value, year) {
    var date = dateOf(value); if (!date) return "날짜를 선택해 주세요";
    return (year ? date.getUTCFullYear() + "." : "") + String(date.getUTCMonth() + 1).padStart(2, "0") + "." + String(date.getUTCDate()).padStart(2, "0") + "(" + "일월화수목금토"[date.getUTCDay()] + ")";
  }
  function range(start, end) {
    if (!dateOf(start)) return "날짜를 선택해 주세요";
    return !end || end === start ? dayLabel(start, true) : dayLabel(start, true) + " ~ " + dayLabel(end, start.slice(0, 4) !== end.slice(0, 4));
  }
  function chip(label, color) { return node("span", "tl-pv-chip" + (color ? " " + color : ""), label); }
  function registration(data, today) {
    if (!data.reg_start && !data.reg_end) return null;
    if (data.reg_end && today > data.reg_end) return chip("접수 마감");
    if (data.reg_start && today < data.reg_start) return chip("접수 전");
    if (data.reg_end && dateOf(data.reg_end) && (dateOf(data.reg_end) - dateOf(today)) / 86400000 <= 3) return chip("마감 임박", "orange");
    return chip("접수 중", "green");
  }
  function image(source, thumbnail) {
    var img = node("img", thumbnail ? "tl-pv-thumbnail" : "tl-pv-poster");
    img.src = source; img.alt = "대회 포스터";
    return img;
  }
  function row(label, value) {
    return node("div", "tl-pv-row", null, [node("span", "tl-pv-muted", label), node("span", "", value)]);
  }
  function dayCard(day, data, multiple) {
    var date = dateOf(day.date), heading = node("div", "tl-pv-tags");
    if (multiple && dateOf(data.start_date)) heading.appendChild(chip(((date - dateOf(data.start_date)) / 86400000 + 1) + "일차", "blue"));
    heading.appendChild(node("b", "", date ? (date.getUTCMonth() + 1) + "월 " + date.getUTCDate() + "일 (" + "일월화수목금토"[date.getUTCDay()] + ")" : day.date));
    var result = node("div", "tl-pv-day", null, [heading]);
    if (day.events.length && !day.eligibility_groups.length) result.appendChild(row("종목", day.events.join(" · ")));
    if (day.eligibility_groups.length) {
      var orderedGroups = window.TournamentOptions.groups(day.eligibility_groups, data.level);
      var scopes = window.TournamentOptions.sorted(orderedGroups.map(function (g) { return g.scope || data.level || ""; }), "scope");
      scopes.forEach(function (scope) {
        var section = node("section", "tl-pv-scope");
        section.appendChild(node("div", "tl-pv-group-label", scope || (scopes.length > 1 ? "공통 안내" : "나이대별 급수")));
        orderedGroups.filter(function (g) { return (g.scope || data.level || "") === scope; }).forEach(function (group) {
          section.appendChild(node("div", "tl-pv-group", null, [
            group.target ? node("div", "tl-pv-group-target", group.target) : null,
            node("b", "", group.age_groups.join(" · ") || "나이대를 선택해 주세요"),
            group.events.length ? node("div", "tl-pv-group-events", group.events.join(" · ")) : null,
            node("div", "tl-pv-muted", group.grade_labels.join(" · ") || "급수를 선택해 주세요"),
          ]));
        });
        result.appendChild(section);
      });
    }
    if (day.grade_labels.length) result.appendChild(row("급수", window.TournamentOptions.sorted(day.grade_labels, "grade").join(" · ")));
    if (day.age_groups.length) result.appendChild(row("나이대", window.TournamentOptions.sorted(day.age_groups, "age").join(" · ")));
    if (day.grades) result.appendChild(row("급수·연령", day.grades));
    return result;
  }
  function render(holder, data) {
    holder.textContent = "";
    var today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    var start = dateOf(data.start_date), end = dateOf(data.end_date || data.start_date);
    var count = start && end ? Math.round((end - start) / 86400000) + 1 : 1;
    var days = start ? Math.round((start - dateOf(today)) / 86400000) : null;
    var countdown = days == null ? "D-day" : days > 0 ? "D-" + days : days === 0 ? "D-day" : "진행 중";
    function tags(withCountdown) {
      var tags = node("div", "tl-pv-tags");
      if (withCountdown) tags.appendChild(chip(countdown, "blue"));
      window.TournamentOptions.scopeLabels(data).forEach(function (scope) { tags.appendChild(chip(scope)); });
      if (withCountdown && count > 1) {
        var multi = count > 3 ? count + "일" : Array.from({length:count}, function (_, i) { return "일월화수목금토"[new Date(start.getTime() + i * 86400000).getUTCDay()]; }).join("·") + " " + count + "일";
        tags.appendChild(chip(multi, "blue"));
      }
      var state = registration(data, today); if (state) tags.appendChild(state);
      return tags;
    }
    var listText = node("div", "tl-pv-list-text", null, [
      node("b", "tl-pv-title", data.title || "대회명을 입력해 주세요"),
      node("div", "tl-pv-date tl-pv-muted", range(data.start_date, data.end_date)),
      node("div", "tl-pv-venue tl-pv-muted", (data.venue || "장소") + (data.region ? " · " + data.region : "")), tags(true),
    ]);
    var listCard = node("div", "tl-pv-list-card", null, [data.poster_src ? image(data.poster_src, true) : null, listText]);
    var detailBody = node("div", "tl-pv-detail-body", null, [tags(false), node("h3", "tl-pv-detail-title", data.title || "대회명을 입력해 주세요")]);
    var info = node("div", "tl-pv-info");
    if (!data.days.length) info.appendChild(row("일정", range(data.start_date, data.end_date)));
    info.appendChild(row("장소", (data.venue || "장소") + (data.region ? " (" + data.region + ")" : "")));
    if (data.organizer) info.appendChild(row("주최", data.organizer));
    if (data.reg_start || data.reg_end) {
      var reg = data.reg_start && data.reg_end ? range(data.reg_start, data.reg_end).replace(/\([일월화수목금토]\)/g, "") : data.reg_start ? dayLabel(data.reg_start, true).replace(/\([일월화수목금토]\)/g, "") + "부터" : dayLabel(data.reg_end, true).replace(/\([일월화수목금토]\)/g, "") + "까지";
      info.appendChild(row("접수 기간", reg));
    }
    if (data.fee) info.appendChild(row("참가비", data.fee));
    detailBody.appendChild(info);
    if (data.days.length) {
      var schedule = node("div", "tl-pv-info", null, [node("b", "", count > 1 ? "대회 일정 · " + count + "일" : "대회 일정")]);
      data.days.forEach(function (day) { schedule.appendChild(dayCard(day, data, count > 1)); });
      detailBody.appendChild(schedule);
    }
    if (data.poster_src) detailBody.appendChild(image(data.poster_src, false));
    if (data.summary) detailBody.appendChild(node("section", "tl-pv-description", null, [node("h3", "", "설명"), node("div", "tl-pv-prose", data.summary)]));
    detailBody.appendChild(node("p", "tl-pv-footnote", "대회 정보는 바뀔 수 있어요. 자세한 내용은 주최 측에 확인해 주세요."));
    var listPanel = node("section", "tl-preview-panel", null, [node("h3", "", "목록 카드"), node("div", "tl-pv-list-frame", null, [listCard])]);
    var detailPanel = node("section", "tl-preview-panel", null, [node("h3", "", "상세 화면"), node("div", "tl-pv-detail-frame", null, [node("div", "tl-pv-appbar", "‹　대회 일정"), detailBody])]);
    holder.appendChild(node("div", "tl-preview-grid", null, [listPanel, detailPanel]));
  }
  window.TournamentPreview = {render: render};
})();
