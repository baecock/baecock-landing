/* 앱·DB와 같은 대회 옵션 정렬. 선택 순서와 저장/표시 순서를 분리한다. (2026-12-04) */
(function () {
  "use strict";
  var scopes = ["국제", "전국", "지역"], events = ["남자복식", "여자복식", "혼합복식", "단식"];
  var specials = ["초심", "왕초심", "새내기", "입문", "통합"];
  function natural(value) { return value.toUpperCase().replace(/[0-9]+/g, function (n) { return n.padStart(40, "0"); }); }
  function key(label, kind) {
    var value = (label || "").trim(), index, grade;
    if (kind === "age") return value === "전연령" ? "0" : (/^[0-9]/.test(value) ? "1|" : "2|") + natural(value);
    if (kind === "grade") {
      if (value === "자강") return "0"; if (value === "준자강") return "1";
      grade = /^([A-Z])([0-9]*)(급)?$/.exec(value.toUpperCase());
      if (grade) return "2|" + grade[1] + "|" + (grade[2] || "0").padStart(40, "0");
      index = specials.indexOf(value); return index >= 0 ? "3|" + index : "4|" + natural(value);
    }
    index = (kind === "scope" ? scopes : events).indexOf(value);
    return index >= 0 ? "0|" + index : "1|" + natural(value);
  }
  function compare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function sorted(values, kind) {
    return Array.from(new Set((values || []).map(function (v) { return v.trim(); }))).sort(function (a, b) { return compare(key(a, kind), key(b, kind)) || compare(a, b); });
  }
  function groups(values, commonScope) {
    return values.map(function (g) { var value = { scope: g.scope || null, age_groups: sorted(g.age_groups, "age"), grade_labels: sorted(g.grade_labels, "grade"), events: sorted(g.events, "event") }; if (g.target && g.target.trim()) value.target = g.target.trim(); return value; })
      .sort(function (a, b) {
        return compare(key(a.scope || commonScope, "scope"), key(b.scope || commonScope, "scope")) ||
          compare(a.age_groups.map(function (v) { return key(v, "age"); }).join("|"), b.age_groups.map(function (v) { return key(v, "age"); }).join("|")) ||
          compare(a.grade_labels.map(function (v) { return key(v, "grade"); }).join("|"), b.grade_labels.map(function (v) { return key(v, "grade"); }).join("|")) || compare(a.events.join("|"), b.events.join("|")) || compare(a.target || "", b.target || "");
      });
  }
  function scopeLabels(data) {
    var labels = [];
    (data.days || []).forEach(function (day) { (day.eligibility_groups || []).forEach(function (g) { if (g.scope || data.level) labels.push(g.scope || data.level); }); });
    if (!labels.length && data.level) labels.push(data.level);
    return sorted(labels, "scope");
  }
  window.TournamentOptions = {scopes: scopes, events: events, key: key, sorted: sorted, groups: groups, scopeLabels: scopeLabels};
})();
