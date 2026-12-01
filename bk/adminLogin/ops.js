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
  var TARGETS = { post: "게시글", postComment: "게시글 댓글", sessionComment: "경기방 댓글", member: "회원", clubMember: "미가입 회원", club: "동호회", matchSession: "경기·매치룸" };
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
    var tabs = el("div", { class: "tabs" }, [["reports", "신고"], ["members", "가입자"], ["clubs", "동호회"], ["notices", "공지"], ["server", "서버"]].map(function (item) {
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
    else if (tab === "notices") renderNotices(content);
    else if (tab === "server") renderServer(content);
    else renderMembers(content);
  }

  async function loadSummary() {
    var holder = document.getElementById("stats");
    var result = await sb.rpc("admin_get_summary");
    if (!holder) return;
    if (result.error) { holder.appendChild(message(friendly(result.error))); return; }
    var s = result.data;
    sb.rpc("admin_get_server_status").then(function (r) { // 한도 80%가 넘으면 서버 탭에 경고를 단다.
      var serverTab = document.getElementById("tab-server");
      if (serverTab && !r.error && r.data && worstUsage(r.data) >= 80) serverTab.textContent = "서버 ⚠";
    });
    var reportsTab = document.getElementById("tab-reports");
    if (reportsTab && s.pending_reports > 0) reportsTab.textContent = "신고 (" + s.pending_reports + ")"; // 알림 메일이 없으니 대기 건수를 탭에 보인다.
    holder.className = "stats";
    [["가입자", s.members], ["최근 7일 가입", s.new_members_7d], ["동호회", s.clubs], ["대기 신고", s.pending_reports]].forEach(function (item) {
      holder.appendChild(el("div", { class: "card stat" }, [el("b", { text: String(item[1]) }), el("span", { text: item[0] })]));
    });
  }

  // ---- 회원 정지·해제 패널(가입자 목록과 신고 상세에서 같이 쓴다)
  function suspensionPanel(memberId, memberName, suspension, onDone) {
    var box = el("div", { class: "card", style: "margin-top:10px" });
    box.appendChild(el("b", { text: memberName + " 계정 정지" }));
    var feedback = el("div");
    if (suspension) {
      var until = suspension.kind === "permanent" ? "영구 정지 중" : formatDate(suspension.until) + "까지 일시 정지 중";
      box.appendChild(el("p", { class: "sub", text: until + " · 사유: " + suspension.reason }));
      var lift = el("button", { type: "button", class: "ghost", text: "정지 해제", onclick: async function () {
        if (!window.confirm(memberName + " 님의 정지를 해제할까요?")) return;
        lift.disabled = true;
        var r = await sb.rpc("admin_lift_suspension", { p_member_id: memberId });
        if (r.error) { feedback.textContent = ""; feedback.appendChild(message(friendly(r.error))); lift.disabled = false; return; }
        onDone();
      } });
      box.appendChild(el("div", { class: "row" }, [lift]));
      box.appendChild(feedback);
      return box;
    }
    var kind = el("select", {}, [el("option", { value: "temporary", text: "일시 정지" }), el("option", { value: "permanent", text: "영구 정지" })]);
    var days = el("input", { type: "number", min: "1", max: "365", value: "7" });
    var daysLabel = el("label", { text: "정지 기간(일)" });
    var reason = el("textarea", { maxlength: "500", placeholder: "정지 사유(정지된 회원 화면에 그대로 보여요)" });
    kind.addEventListener("change", function () {
      var temp = kind.value === "temporary";
      days.style.display = temp ? "" : "none"; daysLabel.style.display = temp ? "" : "none";
    });
    var go = el("button", { type: "button", class: "danger", text: "정지", onclick: async function () {
      if (!reason.value.trim()) { feedback.textContent = ""; feedback.appendChild(message("정지 사유를 입력해 주세요.")); return; }
      if (!window.confirm(memberName + " 님을 정지할까요?\n" + (kind.value === "permanent" ? "영구 정지" : days.value + "일 정지") + "\n사유: " + reason.value.trim())) return;
      go.disabled = true;
      var r = await sb.rpc("admin_suspend_member", { p_member_id: memberId, p_kind: kind.value, p_days: kind.value === "temporary" ? Number(days.value) : null, p_reason: reason.value });
      if (r.error) { feedback.textContent = ""; feedback.appendChild(message(friendly(r.error))); go.disabled = false; return; }
      onDone();
    } });
    [el("label", { text: "종류" }), kind, daysLabel, days, el("label", { text: "사유" }), reason, feedback, el("div", { class: "row", style: "margin-top:12px" }, [go])].forEach(function (n) { box.appendChild(n); });
    return box;
  }

  // ---- 공지(앱을 실행할 때 가운데 창으로 보이는 점검 안내 등, 2026-11-30)
  // 서버 함수 admin_get_app_notices / admin_save_app_notice / admin_end_app_notice를 쓴다. 삭제는 없고 "종료"만 있다.
  // 날짜는 모두 한국 시간(+09:00)으로 입력·표시한다. 앱의 창 모양은 알림 12e(Figma 345:6392)와 같게 아래 미리보기에 보인다.
  var NOTICE_PRESETS = [
    { key: "planned", label: "정기 점검 안내 (미리 알림)", title: "서버 점검 안내",
      body: "{when}, 더 안정적인 서비스를 위해 서버 점검을 진행해요.\n\n점검 중에는 로그인, 동호회 게시판, 경기·레슨 신청과 회비·정산 조회가 잠시 제한돼요.\n\n진행 중인 글이나 레슨 일지는 점검 전에 저장해 주세요. 저장한 기록은 점검 후에도 그대로 확인할 수 있어요.\n\n예정된 경기와 수업 정보는 미리 확인해 주세요. 점검 시간은 작업 상황에 따라 조금 달라질 수 있어요." },
    { key: "urgent", label: "긴급 점검 안내", title: "긴급 서버 점검 안내",
      body: "{when} 서비스 안정화를 위해 긴급 점검을 진행해요.\n\n점검 중에는 앱을 사용할 수 없어요. 불편을 드려 죄송해요.\n\n점검이 끝나면 앱을 다시 실행해 주세요." },
    { key: "extend", label: "점검 연장 안내", title: "점검이 길어지고 있어요",
      body: "서버 점검이 예정보다 길어지고 있어요. {until}까지 마칠 예정이에요.\n\n점검이 끝나면 앱을 다시 실행해 주세요. 기다려 주셔서 감사해요." },
    { key: "done", label: "점검 완료 안내", title: "점검이 끝났어요",
      body: "서버 점검이 끝나 서비스를 다시 정상적으로 쓸 수 있어요.\n\n점검 중 이용하지 못해 불편을 드려 죄송해요. 앱이 이상하면 앱을 완전히 종료한 뒤 다시 실행해 주세요." },
    { key: "update", label: "새 버전 업데이트 안내", title: "새 버전이 나왔어요",
      body: "더 편하고 안정적인 새 버전이 나왔어요. 앱스토어(구글 플레이)에서 업데이트해 주세요." },
  ];
  var WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

  // 한국 시간 "YYYY-MM-DDTHH:mm"(입력칸 형식) <-> ISO. 보는 사람의 기기 시간대와 상관없이 +09:00로 해석한다.
  function kstInput(value) {
    var d = value ? new Date(value) : null;
    if (!d || isNaN(d)) return "";
    var parts = {};
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).forEach(function (p) { parts[p.type] = p.value; });
    return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
  }
  function kstIso(input) {
    if (!input) return null;
    var d = new Date(input + ":00+09:00");
    return isNaN(d) ? null : d.toISOString();
  }
  function kstLabel(value) { var s = kstInput(value); return s ? s.slice(0, 4) + "." + s.slice(5, 7) + "." + s.slice(8, 10) + " " + s.slice(11) : "-"; }
  function kstOffsetInput(hoursFromNow, hour, minute) {
    // 지금 한국 날짜 기준으로 "n일 뒤 HH:mm"을 입력칸 형식으로 만든다(점검 시각 기본값용).
    var base = new Date(Date.now() + hoursFromNow * 3600000);
    var s = kstInput(base.toISOString());
    return s.slice(0, 11) + String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  }
  function clockWord(h, m, omitPeriod) {
    var period = h < 6 ? "새벽" : h < 12 ? "오전" : h < 18 ? "오후" : h < 21 ? "저녁" : "밤";
    var hh = h % 12 === 0 ? 12 : h % 12;
    return (omitPeriod ? "" : period + " ") + hh + "시" + (m ? " " + m + "분" : "");
  }
  function periodOf(h) { return h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : h < 21 ? 3 : 4; }
  function dayWord(input) {
    var y = Number(input.slice(0, 4)), mo = Number(input.slice(5, 7)), d = Number(input.slice(8, 10));
    return mo + "월 " + d + "일(" + WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()] + ")";
  }
  // "12월 5일(금) 새벽 3시 ~ 4시" 같은 문장 조각. 종료가 없으면 시작만.
  function whenWords(start, end) {
    if (!start) return "점검 시각";
    var sh = Number(start.slice(11, 13)), sm = Number(start.slice(14, 16));
    var text = dayWord(start) + " " + clockWord(sh, sm, false);
    if (!end) return text;
    var eh = Number(end.slice(11, 13)), em = Number(end.slice(14, 16));
    if (end.slice(0, 10) === start.slice(0, 10)) return text + " ~ " + clockWord(eh, em, periodOf(sh) === periodOf(eh));
    return text + " ~ " + dayWord(end) + " " + clockWord(eh, em, false);
  }
  function noticeStatus(n) {
    var now = Date.now();
    if (n.ends_at && new Date(n.ends_at).getTime() <= now) return ["ended", "종료"];
    if (new Date(n.starts_at).getTime() > now) return ["soon", "예정"];
    return ["live", "표시 중"];
  }

  async function renderNotices(content) {
    content.textContent = "";
    var editing = null;

    // 1) 점검 안내 도우미
    var preset = el("select", {}, NOTICE_PRESETS.map(function (p) { return el("option", { value: p.key, text: p.label }); }));
    var mStart = el("input", { type: "datetime-local", value: kstOffsetInput(24, 3, 0) });
    var mEnd = el("input", { type: "datetime-local", value: kstOffsetInput(24, 4, 0) });
    var helper = el("div", { class: "card" }, [
      el("h2", { text: "점검 안내 도우미" }),
      el("p", { class: "sub", text: "예시 문구를 고르고 점검 시각을 넣으면 아래 입력칸이 채워져요. 채운 뒤 문구를 고쳐서 등록하세요. (한국 시간)" }),
      el("label", { text: "예시 문구" }), preset,
      el("div", { class: "row" }, [
        el("div", { style: "flex:1;min-width:200px" }, [el("label", { text: "점검 시작" }), mStart]),
        el("div", { style: "flex:1;min-width:200px" }, [el("label", { text: "점검 종료" }), mEnd]),
      ]),
      el("div", { class: "row", style: "margin-top:12px" }, [el("button", { type: "button", class: "ghost", text: "문구 채우기", onclick: fillFromPreset })]),
    ]);

    // 2) 등록·수정 입력
    var title = el("input", { type: "text", maxlength: "60", placeholder: "예: 서버 점검 안내 (60자 이내)" });
    var body = el("textarea", { maxlength: "2000", rows: "9", placeholder: "앱을 열었을 때 창에 보일 내용 (2,000자 이내, 줄바꿈 가능)" });
    var starts = el("input", { type: "datetime-local" });
    var ends = el("input", { type: "datetime-local" });
    var guests = el("input", { type: "checkbox", id: "notice-guests" });
    var feedback = el("div");
    var formTitle = el("h2", { text: "공지 등록" });
    var save = el("button", { type: "button", text: "등록", onclick: submit });
    var cancel = el("button", { type: "button", class: "ghost", text: "수정 취소", style: "display:none", onclick: function () { loadForm(null); } });
    var pvTitle = el("p", { class: "pv-title" });
    var pvBody = el("p", { class: "pv-body" });
    var preview = el("div", { class: "notice-preview" }, [pvTitle, pvBody, el("div", { class: "pv-row" }, [el("span", { text: "다시 보지 않기" }), el("span", { class: "pv-ok", text: "확인" })])]);
    var form = el("div", { class: "card" }, [
      formTitle,
      el("label", { text: "제목" }), title,
      el("label", { text: "내용" }), body,
      el("div", { class: "row" }, [
        el("div", { style: "flex:1;min-width:200px" }, [el("label", { text: "표시 시작 (비우면 지금부터)" }), starts]),
        el("div", { style: "flex:1;min-width:200px" }, [el("label", { text: "표시 종료 (비우면 계속 표시)" }), ends]),
      ]),
      el("div", { class: "row", style: "margin-top:12px" }, [guests, el("label", { for: "notice-guests", style: "margin:0;color:inherit", text: "로그인하지 않은 사용자에게도 보이기" })]),
      el("p", { class: "sub", text: "앱을 새로 실행할 때 한 번 보여요. 사용자가 '다시 보지 않기'를 누르면 그 공지는 그 기기에서 다시 안 보여요." }),
      el("label", { text: "앱에서 보이는 모습 (미리보기)" }), preview,
      feedback,
      el("div", { class: "row", style: "margin-top:12px" }, [save, cancel]),
    ]);
    var list = el("div");
    content.appendChild(helper); content.appendChild(form); content.appendChild(list);

    function syncPreview() {
      pvTitle.textContent = title.value || "제목이 여기에 보여요";
      pvBody.textContent = body.value || "내용이 여기에 보여요";
    }
    title.addEventListener("input", syncPreview); body.addEventListener("input", syncPreview);

    function fillFromPreset() {
      var p = NOTICE_PRESETS.filter(function (x) { return x.key === preset.value; })[0];
      var when = whenWords(mStart.value, mEnd.value);
      var until = mEnd.value ? whenWords(mEnd.value, "") : "점검 종료 시각";
      loadForm(null);
      title.value = p.title;
      body.value = p.body.replace("{when}", when).replace("{until}", until);
      starts.value = "";
      ends.value = p.key === "done" ? kstOffsetInput(24, new Date().getHours(), 0) : p.key === "update" ? "" : mEnd.value;
      syncPreview();
      feedback.textContent = "";
      feedback.appendChild(message("예시 문구를 채웠어요. 내용을 확인하고 고친 뒤 '등록'을 눌러 주세요.", true));
      form.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    function loadForm(n) {
      editing = n;
      title.value = n ? n.title : ""; body.value = n ? n.body : "";
      starts.value = n ? kstInput(n.starts_at) : ""; ends.value = n && n.ends_at ? kstInput(n.ends_at) : "";
      guests.checked = !!(n && n.show_to_guests);
      formTitle.textContent = n ? "공지 수정" : "공지 등록";
      save.textContent = n ? "수정 저장" : "등록";
      cancel.style.display = n ? "" : "none";
      feedback.textContent = "";
      syncPreview();
    }
    async function submit() {
      feedback.textContent = "";
      var t = title.value.trim(), b = body.value.trim();
      if (!t || !b) { feedback.appendChild(message("제목과 내용을 입력해 주세요.")); return; }
      var s = kstIso(starts.value), e = kstIso(ends.value);
      if (e && new Date(e).getTime() <= (s ? new Date(s).getTime() : Date.now())) { feedback.appendChild(message("표시 종료는 표시 시작보다 뒤여야 해요.")); return; }
      var summary = "제목: " + t + "\n표시: " + (s ? kstLabel(s) : "지금부터") + " ~ " + (e ? kstLabel(e) : "계속") + "\n비로그인 표시: " + (guests.checked ? "예" : "아니요");
      if (!window.confirm((editing ? "이 내용으로 수정할까요?\n\n" : "이 공지를 등록할까요?\n\n") + summary)) return;
      save.disabled = true;
      var r = await sb.rpc("admin_save_app_notice", { p_id: editing ? editing.id : null, p_title: t, p_body: b, p_starts_at: s, p_ends_at: e, p_show_to_guests: guests.checked });
      save.disabled = false;
      if (r.error) { feedback.appendChild(message(friendly(r.error))); return; }
      renderNotices(content);
    }

    // 3) 등록된 공지
    list.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var result = await sb.rpc("admin_get_app_notices", { p_limit: 100 });
    list.textContent = "";
    if (result.error) { list.appendChild(message(friendly(result.error))); return; }
    var items = result.data || [];
    var card = el("div", { class: "card" }, [el("h2", { text: "등록된 공지" })]);
    if (!items.length) card.appendChild(el("p", { class: "sub", text: "등록된 공지가 없어요." }));
    items.forEach(function (n) {
      var st = noticeStatus(n);
      var endBtn = st[0] === "ended" ? null : el("button", { type: "button", class: "danger", text: "종료", onclick: async function () {
        if (!window.confirm("'" + n.title + "' 공지를 지금 종료할까요?\n앱에서 더 이상 보이지 않아요.")) return;
        endBtn.disabled = true;
        var r = await sb.rpc("admin_end_app_notice", { p_id: n.id });
        if (r.error) { endBtn.disabled = false; list.insertBefore(message(friendly(r.error)), list.firstChild); return; }
        renderNotices(content);
      } });
      card.appendChild(el("div", { style: "border-top:1px solid var(--line);padding:12px 0" }, [
        el("div", { class: "row" }, [el("span", { class: "chip " + st[0], text: st[1] }), el("b", { text: n.title }), n.show_to_guests ? el("span", { class: "chip", text: "비로그인 포함" }) : null]),
        el("p", { class: "sub", style: "margin:4px 0", text: kstLabel(n.starts_at) + " ~ " + (n.ends_at ? kstLabel(n.ends_at) : "계속") }),
        el("pre", { text: n.body }),
        el("div", { class: "row" }, [el("button", { type: "button", class: "ghost", text: "수정", onclick: function () { loadForm(n); form.scrollIntoView({ behavior: "smooth", block: "start" }); } }), endBtn]),
      ]));
    });
    list.appendChild(card);
  }



  // ---- 무료 한도 (Free 플랜, 2026-12-01 조사). 요금제를 바꾸면 이 숫자만 고치면 된다.
  // 서버 안에서 셀 수 있는 것만 여기서 보여 준다. 전송량·Edge Function 호출·실시간은 대시보드 Usage에서 확인한다.
  var MB = 1024 * 1024, GB = 1024 * MB;
  var LIMITS = [
    { key: "db", label: "DB 용량", limit: 500 * MB, unit: "bytes", used: function (st) { return Number(st.db_bytes); }, hist: "db_bytes" },
    { key: "storage", label: "사진 저장소", limit: 1 * GB, unit: "bytes", used: function (st) { return (st.storage || []).reduce(function (a, b) { return a + Number(b.bytes); }, 0); }, hist: "storage_bytes" },
    { key: "mau", label: "활성 사용자 (최근 30일)", limit: 50000, unit: "count", used: function (st) { return Number(st.mau_30d); }, hist: "mau_30d" },
  ];
  var DASHBOARD_USAGE_URL = "https://supabase.com/dashboard/org/oqsjyblpsotdptaqorxw/usage";
  function usageLevel(percent) { return percent >= 95 ? "bad" : percent >= 80 ? "warn" : "ok"; }
  function formatUsage(item, value) { return item.unit === "bytes" ? formatBytes(value) : value.toLocaleString("ko-KR") + "명"; }
  // 기록이 3일 넘게 쌓였으면 하루 평균 증가량으로 한도까지 남은 날을 어림한다. 늘지 않으면 null.
  function trendText(item, history, used) {
    var points = (history || []).filter(function (h) { return h[item.hist] != null; });
    if (points.length < 3) return "추세: 기록을 쌓는 중이에요 (" + points.length + "일치)";
    var first = points[0], last = points[points.length - 1];
    var days = Math.max(1, (new Date(last.day) - new Date(first.day)) / 86400000);
    var perDay = (Number(last[item.hist]) - Number(first[item.hist])) / days;
    if (!(perDay > 0)) return "추세: 늘지 않고 있어요";
    var left = (item.limit - used) / perDay;
    var perDayText = item.unit === "bytes" ? formatBytes(perDay) : Math.round(perDay) + "명";
    return "추세: 하루 약 +" + perDayText + " · 이 속도면 한도까지 " + (left > 3650 ? "10년 넘게" : "약 " + Math.max(0, Math.round(left)) + "일");
  }
  function worstUsage(st) {
    return LIMITS.reduce(function (worst, item) { return Math.max(worst, used100(item, st)); }, 0);
  }
  function used100(item, st) { return item.used(st) / item.limit * 100; }

  // ---- 서버: 용량·사용자·푸시 대기와 예약 작업 현황 (2026-12-01)
  // 예약 작업은 서버가 시간표대로 스스로 도는 일이다(투표 마감, 푸시 발송 요청 등). 실행 기록은 성공 3일·실패 12일이
  // 지나면 매일 새벽 4:40(한국 시간)에 자동으로 지워진다. 푸시는 작업이 "성공"해도 발송이 막힐 수 있어 대기 수를 따로 본다.
  var JOB_LABELS = {
    "close-match-votes": "경기방 투표 마감", "close-post-polls": "글 투표 마감", "lesson-settle": "레슨 정산",
    "push-dispatch": "푸시 발송 요청", "notify-scheduled": "예약 알림", "notification-cleanup": "알림 정리",
    "post-image-cleanup": "미사용 사진 정리", "purge-account-deletions": "탈퇴 계정 정리",
    "purge-account-deletion-notes": "탈퇴 메모 정리", "cleanup-incomplete-signups": "가입 미완료 정리",
    "cron-log-cleanup": "작업 기록 정리",
  };
  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
    return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }
  function formatWait(seconds) {
    seconds = Number(seconds) || 0;
    if (seconds < 60) return seconds + "초";
    if (seconds < 3600) return Math.round(seconds / 60) + "분";
    return (seconds / 3600).toFixed(1) + "시간";
  }
  // cron 표기를 한국어로. 서버 시간은 UTC라 +9시간(한국)으로 바꿔 보인다. 모르는 모양은 원문 그대로 둔다.
  function describeSchedule(expr) {
    var m;
    if (expr === "* * * * *") return "1분마다";
    if ((m = /^\*\/(\d+) \* \* \* \*$/.exec(expr))) return m[1] + "분마다";
    if ((m = /^(\d+) \* \* \* \*$/.exec(expr))) return "매시 " + m[1] + "분";
    if ((m = /^(\d+) (\d+) \* \* \*$/.exec(expr))) {
      var hour = (Number(m[2]) + 9) % 24;
      return "매일 " + String(hour).padStart(2, "0") + ":" + String(m[1]).padStart(2, "0") + " (한국)";
    }
    return expr;
  }
  function statusChip(status) {
    if (status === "succeeded") return el("span", { class: "chip live", text: "성공" });
    if (status === "failed") return el("span", { class: "chip hidden", text: "실패" });
    if (!status) return el("span", { class: "chip", text: "기록 없음" });
    return el("span", { class: "chip pending", text: "진행 중" });
  }

  async function renderServer(content) {
    content.textContent = "";
    var holder = el("div", {}, [el("p", { class: "sub", text: "불러오는 중…" })]);
    content.appendChild(el("div", { class: "row", style: "margin-bottom:12px" }, [
      el("h2", { text: "서버", style: "margin:0" }),
      el("button", { type: "button", class: "ghost", text: "새로고침", onclick: function () { renderServer(content); } }),
    ]));
    content.appendChild(holder);
    var results = await Promise.all([sb.rpc("admin_get_server_status"), sb.rpc("admin_get_cron_jobs"), sb.rpc("admin_get_cron_failures", { p_limit: 30 }), sb.rpc("admin_get_usage_history", { p_days: 60 })]);
    holder.textContent = "";
    var failed = results.find(function (r) { return r.error; });
    if (failed) { holder.appendChild(message(friendly(failed.error))); return; }
    var st = results[0].data, jobs = results[1].data || [], fails = results[2].data || [], history = results[3].data || [];

    // 0) 무료 한도 대비 사용률
    var limitCard = el("div", { class: "card" }, [el("h2", { text: "무료 한도 (Free 플랜)" })]);
    var anyWarn = false;
    LIMITS.forEach(function (item) {
      var used = item.used(st), percent = used / item.limit * 100, level = usageLevel(percent);
      if (level !== "ok") anyWarn = true;
      limitCard.appendChild(el("div", { style: "margin-bottom:14px" }, [
        el("div", { class: "row" }, [
          el("b", { text: item.label }),
          el("span", { class: "chip " + (level === "bad" ? "hidden" : level === "warn" ? "warn" : "live"), text: level === "bad" ? "위험" : level === "warn" ? "주의" : "여유" }),
          el("span", { class: "sub", text: formatUsage(item, used) + " / " + formatUsage(item, item.limit) + " (" + (percent < 1 ? percent.toFixed(2) : percent.toFixed(1)) + "%)" }),
        ]),
        el("div", { class: "usage-track" }, [el("div", { class: "usage-fill " + level, style: "width:" + Math.min(100, Math.max(0.5, percent)) + "%" })]),
        el("div", { class: "sub", text: trendText(item, history, used) }),
      ]));
    });
    if (anyWarn) {
      var warning = message("한도의 80%가 넘은 항목이 있어요. 한도를 넘으면 쓰기가 막히거나 요금제를 올려야 할 수 있어요.", false);
      warning.className = "msg warn";
      limitCard.insertBefore(warning, limitCard.children[1]);
    }
    limitCard.appendChild(el("p", { class: "sub", text: "다음 항목은 서버 안에서는 셀 수 없어 대시보드에서 확인해야 해요: 네트워크 전송량(월 5GB), Edge Function 호출(월 50만 회), 실시간 메시지(월 200만 건)·동시 접속(200)." }));
    limitCard.appendChild(el("a", { href: DASHBOARD_USAGE_URL, target: "_blank", rel: "noopener noreferrer", text: "Supabase 대시보드 Usage 열기" }));
    holder.appendChild(limitCard);

    // 1) 한눈에
    var storageBytes = (st.storage || []).reduce(function (sum, b) { return sum + Number(b.bytes); }, 0);
    var storageFiles = (st.storage || []).reduce(function (sum, b) { return sum + Number(b.files); }, 0);
    var jobFailures = jobs.reduce(function (sum, j) { return sum + Number(j.failed_24h); }, 0);
    var cards = [
      ["DB 용량", formatBytes(st.db_bytes), "작업 기록 " + formatBytes(st.cron_log_bytes)],
      ["사진 저장소", formatBytes(storageBytes), "파일 " + storageFiles + "개"],
      ["가입 계정", String(st.accounts), "회원 " + st.members + " · 동호회 " + st.clubs],
      ["최근 활동", st.active_24h + "명", "24시간 · 7일 " + st.active_7d + "명"],
      ["푸시 대기", String(st.push_pending), st.push_overdue > 0 ? "5분 넘게 밀림 " + st.push_overdue + "건 · 최장 " + formatWait(st.push_oldest_wait_seconds) : "밀린 건 없어요"],
      ["푸시 24시간", "성공 " + st.push_sent_24h, "실패 " + st.push_failed_24h],
      ["작업 실패 24시간", String(jobFailures), jobFailures > 0 ? "아래 목록에서 확인" : "문제 없어요"],
    ];
    var grid = el("div", { class: "stats" });
    cards.forEach(function (c) {
      grid.appendChild(el("div", { class: "card stat" }, [el("b", { text: c[1] }), el("span", { text: c[0] }), el("span", { style: "display:block", text: c[2] })]));
    });
    holder.appendChild(grid);
    var buckets = (st.storage || []).map(function (b) { return b.bucket + " " + formatBytes(b.bytes) + " (" + b.files + "개)"; }).join(" · ");
    if (buckets) holder.appendChild(el("p", { class: "sub", text: "사진 저장소 내역: " + buckets }));

    // 2) 예약 작업 현황
    var head = el("tr", {}, ["작업", "주기", "마지막 실행", "상태", "24시간 실행", "24시간 실패", "평균 시간"].map(function (t) { return el("th", { text: t }); }));
    var rows = jobs.map(function (j) {
      return el("tr", {}, [
        el("td", {}, [el("b", { text: JOB_LABELS[j.name] || j.name }), el("div", { class: "sub", text: j.name + (j.active ? "" : " · 꺼져 있음") })]),
        el("td", { text: describeSchedule(j.schedule) }),
        el("td", { text: formatDate(j.last_run_at) }),
        el("td", {}, [statusChip(j.last_status)]),
        el("td", { text: String(j.runs_24h) }),
        el("td", { text: String(j.failed_24h) }),
        el("td", { text: j.avg_ms_24h == null ? "-" : j.avg_ms_24h + " ms" }),
      ]);
    });
    holder.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "예약 작업" }),
      el("table", {}, [el("thead", {}, [head]), el("tbody", {}, rows)]),
      el("p", { class: "sub", text: "서버가 시간표대로 스스로 도는 일이에요. 마지막 상태가 '실패'이거나 마지막 실행이 주기보다 한참 지났다면 확인이 필요해요." }),
    ]));

    // 3) 최근 실패
    var failCard = el("div", { class: "card" }, [el("h2", { text: "최근 실패" })]);
    if (!fails.length) failCard.appendChild(el("p", { class: "sub", text: "남아 있는 기록 안에 실패가 없어요." }));
    fails.forEach(function (f) {
      failCard.appendChild(el("div", { style: "border-top:1px solid var(--line);padding:8px 0" }, [
        el("div", { class: "row" }, [el("span", { class: "chip hidden", text: "실패" }), el("b", { text: JOB_LABELS[f.name] || f.name || "(삭제된 작업)" }), el("span", { class: "sub", text: formatDate(f.started_at) })]),
        el("pre", { text: f.message || "(오류 문구 없음)" }),
      ]));
    });
    holder.appendChild(failCard);

    // 4) 기록 정리
    var feedback = el("div");
    var clean = el("button", { type: "button", class: "danger", text: "지금 정리" });
    clean.addEventListener("click", async function () {
      if (!window.confirm("성공 기록은 3일, 실패 기록은 12일이 지난 것을 지울까요?\n(서비스 데이터에는 영향이 없어요.)")) return;
      clean.disabled = true;
      feedback.textContent = "";
      var r = await sb.rpc("admin_cleanup_cron_log");
      clean.disabled = false;
      if (r.error) { feedback.appendChild(message(friendly(r.error))); return; }
      feedback.appendChild(message("성공 기록 " + r.data.deleted_success + "건, 실패 기록 " + r.data.deleted_failed + "건을 지웠어요. 남은 기록 " + r.data.remaining + "건.", true));
    });
    holder.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "작업 기록 정리" }),
      el("p", { class: "sub", text: "지금 쌓인 기록 " + st.cron_log_rows + "건 · " + formatBytes(st.cron_log_bytes) + ". 성공 기록 3일, 실패 기록 12일이 지나면 매일 새벽 4:40(한국 시간)에 자동으로 지워져요." }),
      el("p", { class: "sub", text: "지워도 DB 파일 크기는 바로 줄지 않아요(빈 공간을 다시 쓰기 때문에 더 늘지 않을 뿐이에요)." }),
      el("div", { class: "row" }, [clean]),
      feedback,
    ]));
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

  // 신고 상세: ① 신고 내용 확인 → ② 조치 하나 고르기 → ③ 필요한 입력 → [처리하기] 한 번.
  // 정지·동호회 숨김도 여기서 고르면 신고 처리 기록(조치 완료)까지 한꺼번에 된다. (2026-12-01, 사용자 요청)
  async function loadDetail(report, box, content, status) {
    box.appendChild(el("p", { class: "sub", text: "신고 당시 내용을 불러오는 중…" }));
    var result = await sb.rpc("admin_get_report_evidence", { p_report_id: report.id });
    box.textContent = "";
    if (result.error) { box.appendChild(message(friendly(result.error))); return; }
    var evidence = result.data || {};
    var images = Array.isArray(evidence.image_paths) ? evidence.image_paths : [];
    var isContent = CONTENT_TYPES.indexOf(report.target_type) >= 0;
    var memberName = report.target_member_name || "회원";

    // 고를 수 있는 조치(대상 종류에 따라 다르다). reply는 신고자 답변 기본 문구.
    var actions = [{ key: "dismiss", label: "문제없음", desc: "조치 없이 종료",
      reply: "확인 결과 운영 정책에 어긋나는 내용이 없어 별도 조치하지 않았어요." }];
    if (isContent) actions.push({ key: report.hidden ? "restore" : "hide", label: report.hidden ? "숨김 해제" : "콘텐츠 숨기기", desc: report.hidden ? "다시 보이게" : "모두에게 숨김",
      reply: report.hidden ? "확인 후 숨김을 해제했어요." : "신고해 주신 내용을 확인했어요. 운영 정책에 따라 해당 내용을 숨김 처리했어요. 알려 주셔서 감사해요." });
    if (report.target_member_id && !report.target_suspended) actions.push({ key: "suspend", label: "회원 정지", desc: memberName + " 정지",
      reply: "신고해 주신 내용을 확인했어요. 운영 정책에 따라 해당 회원의 이용을 제한했어요. 알려 주셔서 감사해요." });
    if (report.target_club_id) actions.push({ key: report.target_club_hidden ? "unhideClub" : "hideClub", label: report.target_club_hidden ? "동호회 숨김 해제" : "동호회 숨김", desc: report.target_club_hidden ? "다시 공개 가능" : "공개 끄기·검색 제외",
      reply: report.target_club_hidden ? "확인 후 동호회 숨김을 해제했어요." : "신고해 주신 내용을 확인했어요. 운영 정책에 따라 해당 동호회를 비공개 처리했어요. 알려 주셔서 감사해요." });
    actions.push({ key: "resolve", label: "기타 조치 완료", desc: "직접 조치 후 기록만",
      reply: "신고해 주신 내용을 확인하고 필요한 조치를 했어요. 알려 주셔서 감사해요." });

    var chosen = actions[0];
    var lastTemplate = "";
    var reply = el("textarea", { maxlength: "1000" });
    var note = el("textarea", { maxlength: "2000", placeholder: "처리 메모(내부용, 신고자에게 안 보여요)" });
    var authorMsg = el("textarea", { maxlength: "200", placeholder: "예: 다른 회원을 향한 표현이 반복되어 숨김 처리했어요. (알림에 글 미리보기·사유와 함께 덧붙어요)" });
    var susKind = el("select", {}, [el("option", { value: "temporary", text: "일시 정지" }), el("option", { value: "permanent", text: "영구 정지" })]);
    var susDays = el("input", { type: "number", min: "1", max: "365", value: "7" });
    var susReason = el("textarea", { maxlength: "500", placeholder: "정지 사유(정지된 회원 화면에 그대로 보여요)" });
    var clubReason = el("textarea", { maxlength: "500", placeholder: "숨김 사유(내부 기록)" });
    var extras = {
      hide: el("div", {}, [el("label", { text: "작성자에게 보낼 안내(선택)" }), authorMsg]),
      suspend: el("div", {}, [el("label", { text: "정지 종류" }), susKind, el("label", { text: "정지 기간(일, 일시 정지일 때)" }), susDays, el("label", { text: "정지 사유(필수)" }), susReason]),
      hideClub: el("div", {}, [el("label", { text: "숨김 사유(필수)" }), clubReason]),
    };
    var extraBox = el("div");
    var buttons = [];
    var feedback = el("div");
    var submit = el("button", { type: "button", text: "처리하기" });

    function applyChoice() {
      buttons.forEach(function (b) { b.node.className = "act" + (b.action.key === chosen.key ? " on" : ""); });
      extraBox.textContent = "";
      if (extras[chosen.key]) extraBox.appendChild(extras[chosen.key]);
      susDays.style.display = susKind.value === "temporary" ? "" : "none";
      if (reply.value === "" || reply.value === lastTemplate) { reply.value = chosen.reply; lastTemplate = chosen.reply; }
      submit.textContent = chosen.label + "(으)로 처리하기";
    }
    susKind.addEventListener("change", applyChoice);

    var actionRow = el("div", { class: "acts" });
    actions.forEach(function (action) {
      var node = el("button", { type: "button", class: "act", onclick: function () { chosen = action; applyChoice(); } }, [
        el("b", { text: action.label }), el("span", { text: action.desc }),
      ]);
      buttons.push({ node: node, action: action });
      actionRow.appendChild(node);
    });

    var suspendedDone = false;
    submit.addEventListener("click", async function () {
      feedback.textContent = "";
      var key = chosen.key;
      if (key === "suspend" && !susReason.value.trim()) { feedback.appendChild(message("정지 사유를 입력해 주세요.")); return; }
      if (key === "hideClub" && !clubReason.value.trim()) { feedback.appendChild(message("동호회 숨김 사유를 입력해 주세요.")); return; }
      var summary = chosen.label + (key === "suspend" ? " (" + (susKind.value === "permanent" ? "영구" : susDays.value + "일") + ")" : "");
      if (!window.confirm("이대로 처리할까요?\n조치: " + summary + (reply.value.trim() ? "\n신고자 답변: " + reply.value.trim() : "\n신고자 답변 없음"))) return;
      submit.disabled = true;
      var decision = key;
      var noteText = note.value;
      if (key === "suspend" && !suspendedDone) {
        var s = await sb.rpc("admin_suspend_member", { p_member_id: report.target_member_id, p_kind: susKind.value, p_days: susKind.value === "temporary" ? Number(susDays.value) : null, p_reason: susReason.value });
        if (s.error) { feedback.appendChild(message(friendly(s.error))); submit.disabled = false; return; }
        suspendedDone = true;
      }
      if (key === "hideClub" || key === "unhideClub") {
        var c = key === "hideClub"
          ? await sb.rpc("admin_hide_club", { p_club_id: report.target_club_id, p_reason: clubReason.value })
          : await sb.rpc("admin_unhide_club", { p_club_id: report.target_club_id });
        if (c.error) { feedback.appendChild(message(friendly(c.error))); submit.disabled = false; return; }
      }
      if (key === "suspend" || key === "hideClub" || key === "unhideClub") decision = "resolve";
      if (key === "suspend") noteText = ("[정지: " + summary + " · 사유: " + susReason.value.trim() + "] " + noteText).trim();
      var done = await sb.rpc("admin_review_report", { p_report_id: report.id, p_decision: decision, p_note: noteText, p_reply: reply.value, p_author_message: key === "hide" ? authorMsg.value : "" });
      if (done.error) {
        feedback.appendChild(message((key === "suspend" || key === "hideClub" || key === "unhideClub" ? "조치는 적용됐지만 " : "") + "처리 기록에 실패했어요. 다시 눌러 주세요."));
        submit.disabled = false; return;
      }
      renderReports(content, status);
      loadSummary();
    });

    box.appendChild(el("div", { class: "detail" }, [
      el("h3", { text: "① 신고 내용 확인" }),
      el("pre", { text: evidence.text || "보관된 본문이 없어요. 대상 정보와 신고 내용을 확인해 주세요." }),
      images.length ? el("p", { class: "sub", text: "첨부 사진 " + images.length + "장 (경로만 보관: 사진은 Supabase Storage에서 확인)" }) : null,
      report.target_member_id ? el("p", { class: "sub", text: "신고된 회원: " + memberName + (report.target_suspended ? " · 정지 중(해제는 가입자 탭에서)" : "") }) : null,
      report.target_club_id ? el("p", { class: "sub", text: "신고된 동호회" + (report.target_club_hidden ? " · 숨김 중" : "") }) : null,
      el("p", { class: "sub", text: "대상 ID " + report.target_id + " · 접수 번호 " + report.id }),
      el("h3", { text: "② 조치 고르기 (하나)" }),
      actionRow,
      extraBox,
      el("h3", { text: "③ 신고자에게 보낼 답변" }),
      reply,
      el("label", { text: "메모(내부용)" }), note,
      feedback,
      el("div", { class: "row", style: "margin-top:12px" }, [submit]),
    ]));
    applyChoice();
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
    var panelHolder = el("div");
    content.appendChild(el("div", { class: "card" }, [table]));
    content.appendChild(panelHolder);
    content.appendChild(el("div", { class: "row" }, [prev, pageText, next]));
    content.appendChild(el("p", { class: "sub", text: cfg.note }));

    async function load() {
      table.textContent = "";
      table.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
      var result = await sb.rpc(cfg.rpc, { p_query: state.query, p_limit: PAGE_SIZE, p_offset: state.offset });
      table.textContent = "";
      if (result.error) { table.appendChild(message(friendly(result.error))); return; }
      var total = result.data.total, items = result.data.items;
      panelHolder.textContent = "";
      var columns = cfg.action ? cfg.columns.concat([""]) : cfg.columns;
      var head = el("tr", {}, columns.map(function (t) { return el("th", { text: t }); }));
      var showPanel = function (node) { panelHolder.textContent = ""; panelHolder.appendChild(node); node.scrollIntoView({ block: "nearest" }); };
      var rows = items.map(function (item) {
        var cells = cfg.row(item).map(function (t) { return el("td", { text: t }); });
        if (cfg.action) cells.push(el("td", {}, [cfg.action(item, showPanel, load)]));
        return el("tr", {}, cells);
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
      columns: ["이름", "닉네임", "가입일", "로그인", "동호회", "최근 접속", "상태"],
      row: function (m) {
        var providers = String(m.provider || "").split(",").filter(Boolean).map(function (p) { return PROVIDERS[p] || p; }).join(", ");
        var state = !m.suspension ? "정상" : (m.suspension.kind === "permanent" ? "영구 정지" : "정지 ~" + formatDate(m.suspension.until).slice(0, 10));
        return [m.name, m.nickname || "-", formatDate(m.created_at), providers || "-", String(m.club_count), formatDate(m.last_visit_at), state];
      },
      action: function (m, showPanel, reload) {
        return el("button", { type: "button", class: "ghost", text: m.suspension ? "해제" : "정지", onclick: function () {
          showPanel(suspensionPanel(m.id, m.name, m.suspension, function () { loadSummary(); reload(); }));
        } });
      },
    });
  }

  // 동호회 숨김·해제 패널: 숨기면 공개가 꺼지고 검색에서 사라지며, 운영진이 다시 공개로 바꾸지 못한다.
  function clubHidePanel(club, onDone) {
    var box = el("div", { class: "card", style: "margin-top:10px" });
    box.appendChild(el("b", { text: club.name + (club.hidden ? " 숨김 해제" : " 숨기기") }));
    var feedback = el("div");
    if (club.hidden) {
      box.appendChild(el("p", { class: "sub", text: "해제하면 운영진이 다시 공개로 바꿀 수 있어요. 자동으로 공개되지는 않아요." }));
      var lift = el("button", { type: "button", class: "ghost", text: "숨김 해제", onclick: async function () {
        if (!window.confirm(club.name + " 의 숨김을 해제할까요?")) return;
        lift.disabled = true;
        var r = await sb.rpc("admin_unhide_club", { p_club_id: club.id });
        if (r.error) { feedback.textContent = ""; feedback.appendChild(message(friendly(r.error))); lift.disabled = false; return; }
        onDone();
      } });
      box.appendChild(el("div", { class: "row" }, [lift])); box.appendChild(feedback);
      return box;
    }
    var reason = el("textarea", { maxlength: "500", placeholder: "숨김 사유(내부 기록)" });
    var go = el("button", { type: "button", class: "danger", text: "숨기기", onclick: async function () {
      if (!reason.value.trim()) { feedback.textContent = ""; feedback.appendChild(message("숨김 사유를 입력해 주세요.")); return; }
      if (!window.confirm(club.name + " 을(를) 숨길까요?\n공개가 꺼지고 검색에서 사라져요.")) return;
      go.disabled = true;
      var r = await sb.rpc("admin_hide_club", { p_club_id: club.id, p_reason: reason.value });
      if (r.error) { feedback.textContent = ""; feedback.appendChild(message(friendly(r.error))); go.disabled = false; return; }
      onDone();
    } });
    [el("p", { class: "sub", text: "공개가 꺼지고 검색·소개에서 사라져요. 회원 활동은 그대로예요." }), el("label", { text: "사유" }), reason, feedback, el("div", { class: "row", style: "margin-top:12px" }, [go])].forEach(function (n) { box.appendChild(n); });
    return box;
  }

  function renderClubs(content) {
    renderPagedList(content, {
      title: "동호회", rpc: "admin_list_clubs", placeholder: "동호회 이름 검색", noun: "동호회", unit: "개",
      note: "최근 활동은 회원의 마지막 방문과 마지막 게시글 중 늦은 시각이에요.",
      columns: ["이름", "지역", "회장", "회원", "상태", "가입 승인", "최근 활동", "생성일"],
      row: function (c) {
        return [c.name, c.region || "-", c.president || "-", String(c.member_count), c.hidden ? "숨김" : (c.is_public ? "공개" : "비공개"),
          c.join_approval_required ? "필요" : "자동", formatDate(c.last_activity_at), formatDate(c.created_at)];
      },
      action: function (c, showPanel, reload) {
        return el("button", { type: "button", class: "ghost", text: c.hidden ? "숨김 해제" : "숨기기", onclick: function () {
          showPanel(clubHidePanel(c, function () { loadSummary(); reload(); }));
        } });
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
