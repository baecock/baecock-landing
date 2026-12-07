/* Reuse saved eligibility groups without carrying over dates or descriptions. */
(function () {
  "use strict";
  function groups(day, commonScope) {
    var saved = (day.eligibility_groups || []).slice();
    if (!saved.length && (day.age_groups || []).length && (day.grade_labels || []).length) {
      saved.push({ age_groups: day.age_groups, grade_labels: day.grade_labels, events: day.events || [], scope: commonScope || null });
    }
    return window.TournamentOptions.groups(saved.filter(function (g) { return (g.age_groups || []).length && (g.grade_labels || []).length; }).map(function (g) {
      return { scope: g.scope || commonScope || null, target: g.target || null,
        age_groups: (g.age_groups || []).slice(), grade_labels: (g.grade_labels || []).slice(), events: (g.events || day.events || []).slice() };
    }), commonScope);
  }
  function records(listings) {
    var out = [];
    (listings || []).forEach(function (listing) {
      (listing.days || []).forEach(function (day) {
        var saved = groups(day, listing.level);
        if (saved.length) out.push({ listingId: listing.id, title: listing.title, date: day.date, groups: saved });
      });
    });
    return out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  }
  window.TournamentHistory = { groups: groups, records: records };
})();
