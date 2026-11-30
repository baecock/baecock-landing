/*
  배콕 서비스 관리 페이지. (2026-11-29)
  - 신고 현황·처리와 가입자 현황을 본다. 앱 회원 계정과 별개인 관리자 전용 계정(이메일+비밀번호)으로 로그인한다.
    서버(Supabase RPC admin_*)가 허용 명단(private.service_admin)을 다시 확인하므로 이 파일이 공개되어도
    로그인 없이는 아무 데이터도 읽을 수 없다.
  - 2단계 인증(인증 앱 6자리)은 지금 쓰지 않는다(2026-11-29 결정). 나중에 켜려면 아래 REQUIRE_MFA를 true로 바꾸고
    서버 함수 private.require_service_admin의 v_require_mfa도 true로 바꾼다(코드는 그대로 남겨 두었다).
  - 앱과 같은 공개 키(publishable)만 쓴다. 서버 비밀 키는 절대 넣지 않는다.
  - 화면의 모든 글자는 textContent로만 넣는다(신고 내용 등 사용자가 쓴 글에 HTML이 섞여도 실행되지 않는다).
  - 로그인 정보는 탭을 닫으면 사라지는 sessionStorage에만 둔다. 30분 동안 아무것도 안 하면 로그아웃한다.
*/
(function () {
  "use strict";
  if (window.top !== window.self) { document.body.textContent = ""; return; }

  var SUPABASE_URL = "https://kwtphdchnikoitzfejzh.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_mz2KTY17tIcOSql48yFafQ_QftZ9_nh";
  var IDLE_LIMIT_MS = 30 * 60 * 1000;
  var PAGE_SIZE = 50;
  var REQUIRE_MFA = false;

  var sb = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  var root = document.getElementById("root");
  var idleTimer = null;

  var REASONS = { spam: "스팸·홍보", harassment: "괴롭힘·욕설", sexual: "음란물", violence: "폭력", privacy: "개인정보 노출", fraud: "사기", other: "기타" };
  var TARGETS = { post: "게시글", postComment: "게시글 댓글", sessionComment: "경기방 댓글", member: "회원", clubMember: "미가입 회원", club: "동호회" };
  var STATUSES = { pending: "대기", resolved: "처리 완료", dismissed: "문제없음" };
  var PROVIDERS = { kakao: "카카오", google: "구글", apple: "애플", email: "이메일" };
  var CONTENT_TYPES = ["post", "postComment", "sessionComment"];

  function el(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      var value = props[key];
      if (key === "text") node.textContent = value;
      else if (key === "class") node.className = value;
      else if (key === "style") node.style.cssText = value; // CSP: style 속성 대신 CSSOM으로 넣는다.
      else if (key.indexOf("on") === 0) node.addEventListener(key.slice(2), value);
      else if (value !== false && value != null) node.setAttribute(key, value === true ? "" : value);
    });
    (children || []).forEach(function (child) {
      if (child != null) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }
  function show(nodes) { root.textContent = ""; nodes.forEach(function (n) { root.appendChild(n); }); }
  function message(text, info) { return el("div", { class: "msg" + (info ? " info" : ""), role: "alert", text: text }); }
  function formatDate(value) {
    var d = value ? new Date(value) : null;
    if (!d || isNaN(d)) return "-";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "." + p(d.getMonth() + 1) + "." + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function friendly(error) {
    var text = String((error && error.message) || error || "");
    if (/not allowed/i.test(text)) return "권한이 없어요. 관리자 계정으로 2단계 인증까지 마쳤는지 확인해 주세요.";
    if (/Invalid login/i.test(text)) return "이메일 또는 비밀번호가 맞지 않아요.";
    if (/rate|too many/i.test(text)) return "시도가 너무 많아요. 잠시 뒤 다시 해 주세요.";
    return "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
  }

  // ---- 자동 로그아웃(30분 무동작)
  function touchIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { logout("오래 사용하지 않아 로그아웃했어요."); }, IDLE_LIMIT_MS);
  }
  ["click", "keydown", "touchstart"].forEach(function (name) { document.addEventListener(name, touchIdle, { passive: true }); });

  async function logout(note) {
    clearTimeout(idleTimer);
    try { await sb.auth.signOut(); } catch (_) { /* 이미 끊긴 세션 */ }
    renderLogin(note ? message(note, true) : null);
  }

  // ---- 로그인
  function renderLogin(notice) {
    var email = el("input", { type: "email", autocomplete: "username", required: true });
    var password = el("input", { type: "password", autocomplete: "current-password", required: true });
    var box = el("div");
    var submit = el("button", { type: "submit", text: "로그인" });
    var form = el("form", { class: "card login", onsubmit: async function (event) {
      event.preventDefault();
      submit.disabled = true;
      box.textContent = "";
      var result = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      password.value = "";
      if (result.error) { box.appendChild(message(friendly(result.error))); submit.disabled = false; return; }
      await afterPassword();
    } }, [
      el("h1", { text: "배콕 관리" }),
      notice, box,
      el("label", { text: "이메일" }), email,
      el("label", { text: "비밀번호" }), password,
      el("div", { class: "row", style: "margin-top:16px" }, [submit]),
    ]);
    show([form]);
  }

  // ---- 2단계 인증
  async function afterPassword() {
    if (!REQUIRE_MFA) return enterApp();
    var aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal.error) return logout(friendly(aal.error));
    if (aal.data.currentLevel === "aal2") return enterApp();
    var factors = await sb.auth.mfa.listFactors();
    if (factors.error) return logout(friendly(factors.error));
    var verified = (factors.data.totp || [])[0];
    if (verified) return renderMfaChallenge(verified.id);
    // 이전에 끝내지 못한 등록 시도는 지우고 새로 시작한다.
    var leftovers = (factors.data.all || []).filter(function (f) { return f.status !== "verified"; });
    for (var i = 0; i < leftovers.length; i++) await sb.auth.mfa.unenroll({ factorId: leftovers[i].id });
    return renderMfaEnroll();
  }

  function codeForm(title, hint, extra, onCode) {
    var code = el("input", { type: "text", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxlength: "6", required: true });
    var box = el("div");
    var submit = el("button", { type: "submit", text: "확인" });
    var form = el("form", { class: "card login", onsubmit: async function (event) {
      event.preventDefault();
      submit.disabled = true;
      box.textContent = "";
      var error = await onCode(code.value.trim());
      if (error) { box.appendChild(message("인증 코드가 맞지 않아요. 다시 입력해 주세요.")); submit.disabled = false; code.value = ""; }
    } }, [
      el("h1", { text: title }), el("p", { class: "sub", text: hint }), extra, box,
      el("label", { text: "인증 코드 6자리" }), code,
      el("div", { class: "row", style: "margin-top:16px" }, [submit, el("button", { type: "button", class: "ghost", text: "취소", onclick: function () { logout(); } })]),
    ]);
    show([form]);
  }

  function renderMfaChallenge(factorId) {
    codeForm("2단계 인증", "인증 앱(Google Authenticator 등)에 표시된 6자리 코드를 입력해 주세요.", null, async function (code) {
      var result = await sb.auth.mfa.challengeAndVerify({ factorId: factorId, code: code });
      if (result.error) return result.error;
      await enterApp();
      return null;
    });
  }

  async function renderMfaEnroll() {
    var enrolled = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "baekok-admin" });
    if (enrolled.error) return logout(friendly(enrolled.error));
    var info = enrolled.data;
    var extra = el("div", {}, [
      el("p", { class: "sub", text: "처음 한 번만 인증 앱을 등록해야 해요. 아래 QR 코드를 인증 앱으로 읽은 뒤, 앱에 나온 6자리 코드를 입력해 주세요." }),
      el("img", { class: "qr", alt: "2단계 인증 등록 QR 코드", src: info.totp.qr_code }),
      el("p", { class: "sub", text: "QR을 읽을 수 없으면 아래 키를 앱에 직접 입력하세요." }),
      el("p", { class: "secret", text: info.totp.secret }),
    ]);
    codeForm("2단계 인증 등록", "", extra, async function (code) {
      var result = await sb.auth.mfa.challengeAndVerify({ factorId: info.id, code: code });
      if (result.error) return result.error;
      await enterApp();
      return null;
    });
  }

  // ---- 관리 화면
  async function enterApp() {
    var status = await sb.rpc("admin_status");
    if (status.error || !status.data || !status.data.is_admin || (REQUIRE_MFA && status.data.aal !== "aal2")) {
      return logout("이 계정은 관리자 권한이 없어요.");
    }
    touchIdle();
    renderApp("reports");
  }

  function renderApp(tab) {
    var content = el("div");
    var tabs = el("div", { class: "tabs" }, [["reports", "신고"], ["members", "가입자"], ["clubs", "동호회"]].map(function (item) {
      return el("button", { type: "button", id: "tab-" + item[0], class: tab === item[0] ? "on" : "", text: item[1], onclick: function () { renderApp(item[0]); } });
    }));
    show([
      el("div", { class: "bar" }, [
        el("h1", { text: "배콕 관리" }),
        el("button", { type: "button", class: "ghost", text: "로그아웃", onclick: function () { logout(); } }),
      ]),
      el("div", { id: "stats" }), tabs, content,
    ]);
    loadSummary();
    if (tab === "reports") renderReports(content, "pending");
    else if (tab === "clubs") renderClubs(content);
    else renderMembers(content);
  }

  async function loadSummary() {
    var holder = document.getElementById("stats");
    var result = await sb.rpc("admin_get_summary");
    if (!holder) return;
    if (result.error) { holder.appendChild(message(friendly(result.error))); return; }
    var s = result.data;
    var reportsTab = document.getElementById("tab-reports");
    if (reportsTab && s.pending_reports > 0) reportsTab.textContent = "신고 (" + s.pending_reports + ")"; // 알림 메일이 없으니 대기 건수를 탭에 보인다.
    holder.className = "stats";
    [["가입자", s.members], ["최근 7일 가입", s.new_members_7d], ["동호회", s.clubs], ["대기 신고", s.pending_reports]].forEach(function (item) {
      holder.appendChild(el("div", { class: "card stat" }, [el("b", { text: String(item[1]) }), el("span", { text: item[0] })]));
    });
  }

  // ---- 신고
  async function renderReports(content, status) {
    var select = el("select", { onchange: function () { renderReports(content, select.value); } },
      [["pending", "대기"], ["resolved", "처리 완료"], ["dismissed", "문제없음"], ["all", "전체"]].map(function (item) {
        return el("option", { value: item[0], selected: item[0] === status, text: item[1] });
      }));
    var list = el("div", {}, [el("p", { class: "sub", text: "불러오는 중…" })]);
    content.textContent = "";
    content.appendChild(el("div", { class: "row", style: "margin-bottom:12px" }, [el("h2", { text: "신고", style: "margin:0" }), select]));
    content.appendChild(list);
    var result = await sb.rpc("admin_get_reports", { p_status: status, p_limit: 100 });
    list.textContent = "";
    if (result.error) { list.appendChild(message(friendly(result.error))); return; }
    if (!result.data.length) { list.appendChild(el("p", { class: "sub", text: "해당하는 신고가 없어요." })); return; }
    result.data.forEach(function (report) { list.appendChild(reportCard(report, content, status)); });
  }

  function reportCard(report, content, status) {
    var detailBox = el("div");
    var head = el("div", { class: "row" }, [
      el("b", { text: (TARGETS[report.target_type] || report.target_type) + " · " + (REASONS[report.reason] || report.reason) }),
      el("span", { class: "chip " + report.status, text: STATUSES[report.status] || report.status }),
      report.hidden ? el("span", { class: "chip hidden", text: "숨김 중" }) : null,
    ]);
    var open = el("button", { type: "button", class: "ghost", text: "자세히·처리", onclick: function () {
      if (detailBox.childNodes.length) { detailBox.textContent = ""; return; }
      loadDetail(report, detailBox, content, status);
    } });
    return el("div", { class: "card" }, [
      head,
      el("p", { class: "sub", text: "신고자 " + (report.reporter_nickname || "(탈퇴·알 수 없음)") + " · 접수 " + formatDate(report.created_at) + (report.reviewed_at ? " · 처리 " + formatDate(report.reviewed_at) : "") }),
      report.title ? el("p", { class: "ttl", text: report.title }) : null,
      report.detail ? el("pre", { text: report.detail }) : el("p", { class: "sub", text: "신고 내용 없음" }),
      report.reply ? el("p", { class: "sub", text: "신고자 답변: " + report.reply }) : null,
      report.review_note ? el("p", { class: "sub", text: "처리 메모(내부용): " + report.review_note }) : null,
      el("div", { class: "row" }, [open]),
      detailBox,
    ]);
  }

  async function loadDetail(report, box, content, status) {
    box.appendChild(el("p", { class: "sub", text: "신고 당시 내용을 불러오는 중…" }));
    var result = await sb.rpc("admin_get_report_evidence", { p_report_id: report.id });
    box.textContent = "";
    if (result.error) { box.appendChild(message(friendly(result.error))); return; }
    var evidence = result.data || {};
    var images = Array.isArray(evidence.image_paths) ? evidence.image_paths : [];
    var isContent = CONTENT_TYPES.indexOf(report.target_type) >= 0;
    var options = [];
    if (isContent) options.push(["hide", "콘텐츠 숨기기(모두에게)"], ["restore", "숨김 해제"]);
    options.push(["resolve", "조치 완료로 기록"], ["dismiss", "문제없음으로 종료"]);
    var decision = el("select", {}, options.map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
    var reply = el("textarea", { maxlength: "1000", placeholder: "신고자에게 보일 답변. 예: 신고하신 내용을 확인해 해당 게시글을 숨김 처리했어요." });
    var note = el("textarea", { maxlength: "2000", placeholder: "처리 메모(내부용, 신고자에게 안 보여요)" });
    var feedback = el("div");
    var submit = el("button", { type: "button", text: "처리", onclick: async function () {
      if (!window.confirm("이대로 처리할까요?")) return;
      submit.disabled = true;
      feedback.textContent = "";
      var done = await sb.rpc("admin_review_report", { p_report_id: report.id, p_decision: decision.value, p_note: note.value, p_reply: reply.value });
      if (done.error) { feedback.appendChild(message(friendly(done.error))); submit.disabled = false; return; }
      renderReports(content, status);
      loadSummary();
    } });
    box.appendChild(el("div", {}, [
      el("label", { text: "신고 당시 내용" }),
      el("pre", { text: evidence.text || "보관된 본문이 없어요. 대상 정보와 신고 내용을 확인해 주세요." }),
      images.length ? el("p", { class: "sub", text: "첨부 사진 " + images.length + "장 (경로만 보관: 사진은 Supabase Storage에서 확인)" }) : null,
      el("p", { class: "sub", text: "대상 ID " + report.target_id + " · 접수 번호 " + report.id }),
      el("label", { text: "처리" }), decision,
      el("label", { text: "신고자 답변(신고자의 \"내 신고 내역\"에 보여요)" }), reply,
      el("label", { text: "메모(내부용)" }), note,
      feedback,
      el("div", { class: "row", style: "margin-top:12px" }, [submit]),
    ]));
  }

  // ---- 목록(가입자·동호회 공통): 검색 + 표 + 이전/다음
  function renderPagedList(content, cfg) {
    var state = { query: "", offset: 0 };
    var search = el("input", { type: "search", placeholder: cfg.placeholder, maxlength: "20" });
    var table = el("div");
    var prev = el("button", { type: "button", class: "ghost", text: "이전", onclick: function () { state.offset = Math.max(0, state.offset - PAGE_SIZE); load(); } });
    var next = el("button", { type: "button", class: "ghost", text: "다음", onclick: function () { state.offset += PAGE_SIZE; load(); } });
    var pageText = el("span", { class: "sub" });
    var go = el("button", { type: "button", text: "검색", onclick: function () { state.query = search.value; state.offset = 0; load(); } });
    search.addEventListener("keydown", function (event) { if (event.key === "Enter") go.click(); });
    content.textContent = "";
    content.appendChild(el("div", { class: "row", style: "margin-bottom:12px" }, [el("h2", { text: cfg.title, style: "margin:0" }), search, go]));
    content.appendChild(el("div", { class: "card" }, [table]));
    content.appendChild(el("div", { class: "row" }, [prev, pageText, next]));
    content.appendChild(el("p", { class: "sub", text: cfg.note }));

    async function load() {
      table.textContent = "";
      table.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
      var result = await sb.rpc(cfg.rpc, { p_query: state.query, p_limit: PAGE_SIZE, p_offset: state.offset });
      table.textContent = "";
      if (result.error) { table.appendChild(message(friendly(result.error))); return; }
      var total = result.data.total, items = result.data.items;
      var head = el("tr", {}, cfg.columns.map(function (t) { return el("th", { text: t }); }));
      var rows = items.map(function (item) {
        return el("tr", {}, cfg.row(item).map(function (t) { return el("td", { text: t }); }));
      });
      table.appendChild(el("table", {}, [el("thead", {}, [head]), el("tbody", {}, rows)]));
      if (!items.length) table.appendChild(el("p", { class: "sub", text: "해당하는 " + cfg.noun + "이(가) 없어요." }));
      var from = total ? state.offset + 1 : 0;
      pageText.textContent = from + "–" + (state.offset + items.length) + " / 전체 " + total + cfg.unit;
      prev.disabled = state.offset === 0;
      next.disabled = state.offset + items.length >= total;
    }
    load();
  }

  function renderMembers(content) {
    renderPagedList(content, {
      title: "가입자", rpc: "admin_list_members", placeholder: "이름·닉네임 검색", noun: "가입자", unit: "명",
      note: "개인정보 보호를 위해 연락처·생년월일은 표시하지 않아요.",
      columns: ["이름", "닉네임", "가입일", "로그인", "동호회", "최근 접속"],
      row: function (m) {
        var providers = String(m.provider || "").split(",").filter(Boolean).map(function (p) { return PROVIDERS[p] || p; }).join(", ");
        return [m.name, m.nickname || "-", formatDate(m.created_at), providers || "-", String(m.club_count), formatDate(m.last_visit_at)];
      },
    });
  }

  function renderClubs(content) {
    renderPagedList(content, {
      title: "동호회", rpc: "admin_list_clubs", placeholder: "동호회 이름 검색", noun: "동호회", unit: "개",
      note: "최근 활동은 회원의 마지막 방문과 마지막 게시글 중 늦은 시각이에요.",
      columns: ["이름", "지역", "회장", "회원", "공개", "가입 승인", "최근 활동", "생성일"],
      row: function (c) {
        return [c.name, c.region || "-", c.president || "-", String(c.member_count), c.is_public ? "공개" : "비공개",
          c.join_approval_required ? "필요" : "자동", formatDate(c.last_activity_at), formatDate(c.created_at)];
      },
    });
  }

  // ---- 시작: 이미 로그인된 탭이면 2단계 인증 상태부터 확인한다.
  (async function start() {
    var session = await sb.auth.getSession();
    if (session.data && session.data.session) await afterPassword();
    else renderLogin(null);
  })();
})();
