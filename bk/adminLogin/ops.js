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
  function show(nodes) { root.className = ""; root.textContent = ""; nodes.forEach(function (n) { root.appendChild(n); }); }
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
    var email = el("input", { type: "email", id: "login-email", placeholder: "admin@example.com", autocomplete: "username", required: true });
    var password = el("input", { type: "password", id: "login-password", placeholder: "비밀번호를 입력하세요", autocomplete: "current-password", required: true });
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
      el("div", { class: "login-brand" }, [brandLogo(), el("span", { class: "eyebrow", text: "ADMIN CONSOLE" })]),
      el("h1", { text: "운영자 로그인" }), el("p", { class: "sub", text: "배콕 서비스 관리를 시작하세요." }),
      notice, box,
      el("label", { for: "login-email", text: "이메일" }), email,
      el("label", { for: "login-password", text: "비밀번호" }), password,
      el("div", { class: "row", style: "margin-top:16px" }, [submit]),
    ]);
    form.appendChild(el("p", { class: "login-footnote", text: "관리자 계정으로만 로그인할 수 있어요." }));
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
    renderApp("dashboard");
  }

  // ---- 관리 화면 틀: 왼쪽 메뉴 + 위 제목줄 + 본문(2026-12-03). 메뉴를 더하려면 NAV에 한 줄만 더한다.
  var NAV = [
    { group: "현황", items: [["dashboard", "현황판"], ["usage", "이용 현황"], ["retention", "재방문·전환"]] },
    { group: "처리", items: [["reports", "신고"], ["members", "가입자"], ["deletions", "탈퇴 현황"], ["clubs", "동호회"], ["events", "이벤트 확인"], ["draw", "이벤트 추첨"]] },
    { group: "콘텐츠", items: [["notices", "공지"], ["tournaments", "대회 일정"], ["news", "뉴스"]] },
    { group: "알림", items: [["notif_kinds", "알림 문구"], ["notif_send", "수동 발송"]] },
    { group: "앱 설정", items: [["appstatus", "점검·버전·소식"], ["ads", "광고"], ["reviewer", "심사관 로그인"]] },
    { group: "시스템", items: [["server", "서버"], ["errors", "오류 기록"]] },
  ];
  function navLabel(tab) {
    var label = "";
    NAV.forEach(function (g) { g.items.forEach(function (item) { if (item[0] === tab) label = item[1]; }); });
    return label;
  }

  var PAGE_HINTS = {
    dashboard: "배콕의 오늘을 한눈에 확인하세요.", usage: "기능별로 회원이 얼마나 쓰고 있는지 기간별로 확인하세요.", retention: "회원이 다시 앱을 여는지, 가입 후 어느 단계에서 멈추는지 확인하세요.", reports: "접수된 내용을 확인하고 필요한 조치를 진행하세요.",
    deletions: "탈퇴 대기 회원과 월별 탈퇴 사유·의견을 확인하세요.",
    members: "가입 현황과 회원의 이용 상태를 관리하세요.", clubs: "동호회 활동과 공개 상태를 확인하세요.",
    events: "출시 이벤트 참여자가 경기 조건을 채웠는지 프로필 이름으로 확인하세요.",
    draw: "확인을 마친 명단으로 룰렛을 돌려 당첨자를 뽑으세요.",
    notices: "앱에 표시할 공지를 작성하고 게시 기간을 관리하세요.", tournaments: "대회 일정과 참가 정보를 등록하세요.",
    news: "배드민턴 뉴스와 노출 제외 규칙을 관리하세요.", notif_kinds: "상황별 알림 문구와 발송 여부를 설정하세요.",
    notif_send: "받는 사람과 내용을 확인한 뒤 운영 알림을 보내세요.", appstatus: "서비스 점검, 앱 버전, 홈 소식을 관리하세요.",
    ads: "광고가 표시되는 위치와 간격을 설정하세요.", reviewer: "앱 심사를 위한 로그인 허용 여부를 관리하세요.",
    server: "서버 사용량과 자동 작업의 실행 상태를 확인하세요.", errors: "서버 함수가 실패한 기록과 이유를 확인하세요."
  };
  var ICON_PATHS = {
    dashboard: ["M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"],
    usage: ["M3 21h18 M7 17v-6 M12 17V5 M17 17v-9"],
    retention: ["M3 4h18l-7 8v6l-4 2v-8L3 4Z"],
    reports: ["M12 3 2 21h20L12 3Z", "M12 9v5 M12 17h.01"],
    members: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M22 21v-2a4 4 0 0 0-3-3.87", "M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M17 3.13a4 4 0 0 1 0 7.75"],
    deletions: ["M15 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M17 9h6"],
    clubs: ["M3 21V7l9-4 9 4v14H3Z M9 21v-7h6v7 M7 9h.01 M17 9h.01"],
    events: ["M20 12v10H4V12 M2 7h20v5H2z M12 22V7 M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Z M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7Z"],
    draw: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "M12 12V2", "M12 12l7.07-7.07", "M12 12l7.07 7.07", "M12 12l-7.07 7.07", "M12 12l-7.07-7.07"],
    notices: ["M3 10v4h4l12 5V5L7 10H3Z M7 14l2 7h4l-2-5"],
    tournaments: ["M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M8 14h2 M14 14h2 M8 18h2"],
    news: ["M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h3 M8 18h8"],
    notif_kinds: ["M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4"],
    notif_send: ["m22 2-7 20-4-9-9-4L22 2Z M11 13 22 2"],
    appstatus: ["M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z M10 18h4"],
    ads: ["M3 5h18v14H3z M3 10h18 M8 10v9"],
    reviewer: ["M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4Z m-4 9 3 3 5-6"],
    server: ["M3 3h18v7H3z M3 14h18v7H3z M7 6.5h.01 M7 17.5h.01 M11 6.5h6 M11 17.5h6"],
    errors: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "M12 8v4 M12 16h.01"],
    arrow: ["M5 12h14 m-5-5 5 5-5 5"], refresh: ["M20 7v5h-5 M4 17v-5h5 M6 6a8 8 0 0 1 14 6 M4 12a8 8 0 0 0 14 6"],
    check: ["m5 12 4 4L19 6"], menu: ["M4 6h16 M4 12h16 M4 18h16"], logout: ["M9 3H3v18h6 M9 12h12 m-4-4 4 4-4 4"]
  };
  function icon(name) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.entries({ viewBox: "0 0 24 24", width: "20", height: "20", fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: "icon" }).forEach(function (a) { svg.setAttribute(a[0], a[1]); });
    (ICON_PATHS[name] || ICON_PATHS.dashboard).forEach(function (d) { var path = document.createElementNS(svg.namespaceURI, "path"); path.setAttribute("d", d); svg.appendChild(path); });
    return svg;
  }
  function brandLogo() { return el("img", { class: "brand-logo", src: "../../assets/icons/baeKOK_logo_cropped_mono.png", alt: "배콕", width: "120", height: "25" }); }
  function navGroup(tab) { return NAV.find(function (g) { return g.items.some(function (item) { return item[0] === tab; }); }).group; }

  function renderApp(tab) {
    var content = el("div", { class: "page", id: "page-content", tabindex: "-1" });
    var nav = el("nav", { "aria-label": "관리 메뉴", id: "admin-nav" });
    var side = el("aside", { class: "side" });
    var menuButton = el("button", { type: "button", class: "menu-toggle ghost", "aria-expanded": "false", "aria-controls": "admin-nav", onclick: function () {
      var expanded = menuButton.getAttribute("aria-expanded") !== "true";
      menuButton.setAttribute("aria-expanded", String(expanded)); side.classList.toggle("expanded", expanded);
    } }, [icon("menu"), el("span", { text: "메뉴" })]);
    side.appendChild(el("div", { class: "side-head" }, [
      el("button", { type: "button", class: "brand", "aria-label": "배콕 관리 현황판", onclick: function () { renderApp("dashboard"); } }, [brandLogo(), el("span", { class: "brand-caption", text: "ADMIN CONSOLE" })]), menuButton
    ]));
    NAV.forEach(function (g) {
      var group = el("div", { class: "nav-section" }, [el("div", { class: "nav-group", text: g.group })]);
      g.items.forEach(function (item) {
        group.appendChild(el("button", { type: "button", id: "nav-" + item[0], "aria-current": tab === item[0] ? "page" : null, class: "nav-item" + (tab === item[0] ? " on" : ""), onclick: function () { renderApp(item[0]); document.getElementById("page-title").focus(); } }, [
          icon(item[0]), el("span", { class: "nav-label", text: item[1] }), el("em", { class: "badge", id: "badge-" + item[0] }),
        ]));
      });
      nav.appendChild(group);
    });
    side.appendChild(nav);
    side.appendChild(el("div", { class: "side-foot" }, [el("div", { class: "admin-profile" }, [el("span", { class: "admin-avatar", text: "B" }), el("div", {}, [el("b", { text: "배콕 운영자" }), el("span", { text: "서비스 관리" })])]), el("button", { type: "button", class: "ghost logout", onclick: function () { logout(); } }, [icon("logout"), "로그아웃"])]));
    var date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long" }).format(new Date());
    var main = el("section", { class: "main" }, [el("header", { class: "top" }, [
      el("div", { class: "top-heading" }, [el("div", { class: "breadcrumb", text: "관리 / " + navGroup(tab) }), el("h1", { id: "page-title", tabindex: "-1", text: navLabel(tab) }), el("p", { class: "page-hint", text: PAGE_HINTS[tab] })]),
      el("div", { class: "top-meta" }, [el("span", { class: "top-date", text: date }), el("span", { class: "admin-tag", text: "운영 관리" })])
    ]), content]);
    show([el("a", { class: "skip-link", href: "#page-content", text: "본문으로 바로가기" }), el("div", { class: "shell" }, [side, main])]);
    root.className = "app";
    updateBadges();
    if (tab === "dashboard") renderDashboard(content);
    else if (tab === "usage") renderUsage(content);
    else if (tab === "retention") renderRetention(content);
    else if (tab === "reports") renderReports(content, "pending");
    else if (tab === "deletions") renderDeletions(content);
    else if (tab === "clubs") renderClubs(content);
    else if (tab === "events") renderEventCheck(content);
    else if (tab === "draw") renderDraw(content);
    else if (tab === "notices") renderNotices(content);
    else if (tab === "tournaments") renderTournaments(content);
    else if (tab === "appstatus") renderAppStatus(content);
    else if (tab === "ads") renderAds(content);
    else if (tab === "news") renderNews(content);
    else if (tab === "reviewer") renderReviewer(content);
    else if (tab === "notif_kinds") renderNotificationKinds(content);
    else if (tab === "notif_send") renderNotificationSend(content);
    else if (tab === "server") renderServer(content);
    else if (tab === "errors") renderErrors(content);
    else renderMembers(content);
  }

  function setBadge(tab, text, level) {
    var node = document.getElementById("badge-" + tab);
    if (!node) return;
    node.textContent = text || "";
    node.className = "badge" + (text ? " show" : "") + (level ? " " + level : "");
  }

  // 메뉴 옆 숫자: 대기 신고·서버 한도 경고·24시간 안 마지막 발생한 오류 묶음의 누적 횟수. (Updated: 2026-12-10)
  async function updateBadges() {
    try {
      var results = await Promise.all([sb.rpc("admin_get_summary"), sb.rpc("admin_get_server_status"), sb.rpc("admin_get_server_errors", { p_hours: 24, p_limit: 1 })]);
      var summary = results[0], status = results[1], errors = results[2];
      setBadge("reports", !summary.error && summary.data && summary.data.pending_reports > 0 ? String(summary.data.pending_reports) : "", "bad");
      setBadge("server", !status.error && status.data && worstUsage(status.data) >= 80 ? "!" : "", "warn");
      var errorCount = !errors.error && errors.data && Array.isArray(errors.data.sources) ? errors.data.sources.reduce(function (sum, s) { return sum + Number(s.events || 0); }, 0) : 0;
      setBadge("errors", errorCount > 0 ? (errorCount > 99 ? "99+" : String(errorCount)) : "", "warn");
      var errorBadge = document.getElementById("badge-errors");
      if (errorBadge) errorBadge.title = "최근 24시간 안 마지막 발생한 오류 묶음의 누적 횟수예요. 그 전에 발생한 횟수도 포함될 수 있어요.";
    } catch (_) { /* Page content presents errors; stale badges must not imply current status. */
      setBadge("reports", ""); setBadge("server", ""); setBadge("errors", "");
    }
  }

  // ---- 현황판: 지금 처리할 일과 운영 현황을 한눈에(2026-12-03)
  function goCard(title, rightText, onOpen, iconName) {
    return el("button", { type: "button", class: "go-card", onclick: onOpen }, [
      el("span", { class: "row-icon" }, [icon(iconName || "arrow")]),
      el("span", { class: "go-copy" }, [el("b", { text: title }), rightText ? el("span", { text: rightText }) : null]), icon("arrow")
    ]);
  }
  function panelHeading(title, caption, action) {
    return el("div", { class: "panel-heading" }, [el("div", {}, [el("h2", { text: title }), caption ? el("p", { class: "sub", text: caption }) : null]), action]);
  }
  async function renderDashboard(content) {
    content.textContent = "";
    content.appendChild(el("p", { class: "loading sub", role: "status", text: "운영 현황을 불러오고 있어요…" }));
    var res;
    try {
      res = await Promise.all([
        sb.rpc("admin_get_summary"), sb.rpc("admin_get_reports", { p_status: "pending", p_limit: 5 }), sb.rpc("admin_get_server_status"),
        sb.rpc("admin_get_app_notices", { p_limit: 50 }), sb.rpc("admin_get_tournament_listings", { p_limit: 200 }), sb.rpc("admin_get_ad_settings"),
      ]);
    } catch (error) {
      content.textContent = ""; content.appendChild(message(friendly(error)));
      content.appendChild(el("button", { type: "button", class: "ghost", text: "다시 불러오기", onclick: function () { renderDashboard(content); } })); return;
    }
    if (!content.isConnected) return;
    content.textContent = "";
    var summary = res[0];
    if (summary.error || !summary.data) { content.appendChild(message(friendly(summary.error))); content.appendChild(el("button", { type: "button", class: "ghost", text: "다시 불러오기", onclick: function () { renderDashboard(content); } })); return; }
    var s = summary.data, status = res[2], reports = res[1];
    var usageWarning = !status.error && status.data && worstUsage(status.data) >= 80;
    var incomplete = res.some(function (r) { return r.error; }) || !status.data;
    var refresh = el("button", { type: "button", class: "ghost refresh", onclick: function () { renderDashboard(content); updateBadges(); } }, [icon("refresh"), "새로고침"]);
    content.appendChild(el("div", { class: "dashboard-intro" }, [
      el("div", {}, [el("span", { class: "eyebrow", text: "OVERVIEW" }), el("h2", { text: "오늘의 운영 현황" }), el("p", { class: "sub", text: "마지막 확인 " + kstLabel(new Date().toISOString()) + " · 한국 시간" })]), refresh
    ]));
    var tiles = el("div", { class: "stats dashboard-stats" });
    [["전체 가입자", s.members, "members", "누적 가입 회원", "명"], ["최근 7일 가입", s.new_members_7d, "members", "최근 일주일 신규 가입", "명"], ["운영 동호회", s.clubs, "clubs", "등록된 전체 동호회", "개"], ["대기 신고", s.pending_reports, "reports", s.pending_reports > 0 ? "확인이 필요한 신고가 있어요" : "대기 중인 신고가 없어요", "건"]].forEach(function (item) {
      tiles.appendChild(el("button", { type: "button", class: "card stat metric" + (item[2] === "reports" && s.pending_reports > 0 ? " alert" : ""), onclick: function () { renderApp(item[2]); } }, [
        el("span", { class: "metric-label" }, [el("span", { text: item[0] }), icon(item[2])]),
        el("span", { class: "metric-value" }, [el("b", { text: Number(item[1] || 0).toLocaleString("ko-KR") }), el("span", { text: item[4] })]),
        el("span", { class: "metric-foot" }, [el("span", { text: item[3] }), icon("arrow")])
      ]));
    });
    content.appendChild(tiles);
    content.appendChild(el("div", { class: "overview-note" + (usageWarning || incomplete ? " attention" : "") }, [icon(usageWarning || incomplete || s.pending_reports > 0 ? "reports" : "check"), el("div", {}, [
      el("b", { text: incomplete ? "일부 운영 정보를 확인하지 못했어요" : usageWarning ? "서버 사용량을 확인해 주세요" : s.pending_reports > 0 ? "대기 신고 " + s.pending_reports + "건을 확인해 주세요" : "대기 신고와 서버 용량 경고가 없어요" }),
      el("p", { text: incomplete ? "아래 항목을 확인하거나 새로고침으로 다시 불러오세요." : usageWarning ? "설정된 서버 한도의 80% 이상을 사용하고 있어요." : "신고 처리와 콘텐츠 관리, 서비스 설정을 여기에서 시작하세요." })
    ])]));
    var todo = el("div", { class: "card dashboard-panel" }, [panelHeading("지금 처리할 일", "최근 접수된 대기 신고", el("button", { type: "button", class: "text-button", text: "전체 보기 →", onclick: function () { renderApp("reports"); } }))]);
    if (reports.error) todo.appendChild(message(friendly(reports.error)));
    else if (!(reports.data || []).length) todo.appendChild(el("div", { class: "empty-state" }, [el("span", { class: "empty-icon" }, [icon("check")]), el("b", { text: "대기 중인 신고가 없어요" }), el("p", { class: "sub", text: "새로운 신고가 접수되면 여기에 표시돼요." })]));
    else {
      (reports.data || []).forEach(function (r) { todo.appendChild(goCard(r.title || "제목 없는 신고", (REASONS[r.reason] || "신고 접수") + " · " + kstLabel(r.created_at), function () { renderApp("reports"); }, "reports")); });
      if (s.pending_reports > reports.data.length) todo.appendChild(el("p", { class: "sub", text: "외 " + (s.pending_reports - reports.data.length) + "건의 신고가 기다리고 있어요." }));
    }
    var ops = el("div", { class: "card dashboard-panel" }, [panelHeading("콘텐츠 운영", "앱에 표시되는 콘텐츠와 광고")]);
    var notices = res[3];
    if (notices.error) ops.appendChild(message(friendly(notices.error)));
    else {
      var live = 0, soon = 0;
      (notices.data || []).forEach(function (n) { var st = noticeStatus(n)[0]; if (st === "live") live++; else if (st === "soon") soon++; });
      ops.appendChild(goCard("앱 공지", "표시 중 " + live + "건 · 예정 " + soon + "건", function () { renderApp("notices"); }, "notices"));
    }
    var tours = res[4];
    if (tours.error) ops.appendChild(message(friendly(tours.error)));
    else {
      var shown = (tours.data || []).filter(function (t) { return t.is_published && t.end_date >= todayKst(); }).length;
      ops.appendChild(goCard("대회 일정", shown ? "앱에 표시 중 " + shown + "건" : "게시된 다가오는 대회가 없어요", function () { renderApp("tournaments"); }, "tournaments"));
    }
    var ads = res[5];
    if (ads.error) ops.appendChild(message(friendly(ads.error)));
    else {
      var off = (ads.data || []).filter(function (a) { return a.enabled === false; });
      var allOff = off.some(function (a) { return a.key === "all"; });
      ops.appendChild(goCard("광고 노출", allOff ? "전체 꺼짐" : off.length ? off.length + "곳 꺼짐" : "모두 켜짐", function () { renderApp("ads"); }, "ads"));
    }
    content.appendChild(el("div", { class: "dashboard-grid" }, [todo, ops]));
    var server = el("div", { class: "card dashboard-panel" }, [panelHeading("서버 사용량", "관리페이지에 설정된 한도 기준", el("button", { type: "button", class: "text-button", text: "자세히 →", onclick: function () { renderApp("server"); } }))]);
    if (status.error || !status.data) server.appendChild(message("서버 사용량을 불러오지 못했어요. 새로고침해 주세요."));
    else LIMITS.forEach(function (item) {
      var used = item.used(status.data), percent = used100(item, status.data);
      server.appendChild(el("div", { class: "dashboard-usage" }, [
        el("div", { class: "usage-label" }, [el("b", { text: item.label }), el("span", { text: percent.toFixed(1) + "%" })]),
        el("div", { class: "usage-track", role: "meter", "aria-label": item.label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": Math.min(100, percent).toFixed(1), "aria-valuetext": formatUsage(item, used) + " / " + formatUsage(item, item.limit) }, [el("div", { class: "usage-fill " + usageLevel(percent), style: "width:" + Math.min(100, Math.max(0, percent)) + "%" })]),
        el("span", { class: "sub", text: formatUsage(item, used) + " / " + formatUsage(item, item.limit) })
      ]));
    });
    var shortcuts = el("div", { class: "card dashboard-panel shortcuts" }, [panelHeading("빠른 작업", "자주 쓰는 운영 메뉴")]);
    [["notices", "공지 작성", "회원에게 전달할 앱 공지"], ["tournaments", "대회 등록", "새로운 대회 일정과 참가 정보"], ["notif_send", "알림 보내기", "전체 또는 선택한 회원에게 안내"], ["appstatus", "앱 상태 관리", "점검 일정과 업데이트 설정"]].forEach(function (item) { shortcuts.appendChild(goCard(item[1], item[2], function () { renderApp(item[0]); }, item[0])); });
    content.appendChild(el("div", { class: "dashboard-grid" }, [server, shortcuts]));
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

  // Editable copy helpers shared by notices, the maintenance screen and home news.
  function noticeCopyHelper(options) {
    var prefix = options.label, targets = options.title ? [options.title, options.body] : [options.body], undo = null;
    var choices = window.NoticeTemplates.presets.filter(function (p) { return options.channel !== "maintenance" || ["planned", "urgent", "extend"].indexOf(p.key) >= 0; });
    var preset = el("select", { "aria-label": prefix + " 유형" }, [el("option", { value: "", text: "안내할 상황을 선택해 주세요" })].concat(choices.map(function (p) { return el("option", { value: p.key, text: p.label }); })));
    var start = el("input", { type: "datetime-local", "aria-label": prefix + " 점검 시작" });
    var end = el("input", { type: "datetime-local", "aria-label": prefix + " 점검 종료" });
    var version = el("input", { type: "text", maxlength: "20", placeholder: "예: 1.1.0", "aria-label": prefix + " 업데이트 버전" });
    var feature = el("input", { type: "text", maxlength: "40", placeholder: "예: 경기 신청, 로그인", "aria-label": prefix + " 오류 기능" });
    function field(label, input) { return el("label", { class: "notice-copy-field" }, [el("span", { text: label }), input]); }
    var startField = field("점검 시작 (선택, 한국 시간)", start), endField = field("점검 종료 (선택, 한국 시간)", end);
    var timeFields = el("div", { class: "notice-copy-fields", hidden: true }, [startField, endField]);
    var versionField = field("업데이트 버전 (선택)", version), featureField = field("오류가 발생한 기능 (선택)", feature);
    versionField.hidden = true; featureField.hidden = true;
    var draftTitle = el("b"), draftBody = el("pre");
    var preview = el("div", { class: "notice-copy-preview", hidden: true, "aria-label": prefix + " 문구 초안" }, [draftTitle, draftBody]);
    var status = el("p", { class: "sub", role: "status", hidden: true });
    var effect = el("p", { class: "sub", text: "선택한 문구를 채운 뒤 실제 상황에 맞게 수정해 주세요. 저장해야 앱에 반영돼요." });
    var apply = el("button", { type: "button", class: "ghost small", text: "문구 채우기", disabled: true, onclick: function () {
      var draft = refresh(); if (!draft) return;
      var values = options.title ? [draft.title, draft.body] : [draft.body];
      if (targets.every(function (input, i) { return input.value === values[i]; })) { say("이미 같은 문구가 들어 있어요."); return; }
      undo = { before: targets.map(function (input) { return input.value; }), after: values };
      targets.forEach(function (input, i) { input.value = values[i]; input.dispatchEvent(new Event("input", { bubbles: true })); });
      if (options.onApply) options.onApply();
      syncUndo(); say("문구를 채웠어요. 내용을 확인하고 수정한 뒤 저장해 주세요.");
    } });
    var undoButton = el("button", { type: "button", class: "ghost small", text: "문구 채우기 취소", hidden: true, onclick: function () {
      if (!undo || !targets.every(function (input, i) { return input.value === undo.after[i]; })) return;
      var before = undo.before; undo = null;
      targets.forEach(function (input, i) { input.value = before[i]; input.dispatchEvent(new Event("input", { bubbles: true })); });
      if (options.onApply) options.onApply();
      syncUndo(); say("문구를 채우기 전 내용으로 되돌렸어요.");
    } });
    function say(text) { status.textContent = text; status.hidden = !text; }
    function syncUndo() {
      undoButton.hidden = !undo || !targets.every(function (input, i) { return input.value === undo.after[i]; });
      effect.textContent = targets.some(function (input) { return input.value.trim(); }) ?
        "문구 채우기를 누르면 현재 " + (options.title ? "제목·내용" : "안내 문구") + "이 선택한 초안으로 바뀌어요. 적용 후에도 수정할 수 있어요." :
        "선택한 문구를 채운 뒤 실제 상황에 맞게 수정해 주세요. 저장해야 앱에 반영돼요.";
    }
    function refresh() {
      say("");
      var p = choices.find(function (p) { return p.key === preset.value; });
      timeFields.hidden = options.channel === "maintenance" || !p || !(p.time || p.until);
      startField.hidden = !!(p && p.until);
      versionField.hidden = !p || !p.version; featureField.hidden = !p || !p.feature;
      preview.hidden = !p; apply.disabled = true;
      if (!p) return null;
      var endValue = options.end ? options.end.value : end.value;
      var context = {
        when: p.time && start.value ? whenWords(start.value, endValue) : p.time && endValue ? "종료 예정 " + whenWords(endValue, "") : "",
        until: endValue ? whenWords(endValue, "") : "", version: version.value, feature: feature.value,
      };
      var draft = window.NoticeTemplates.build(p.key, context, options.channel);
      draftTitle.textContent = draft.title; draftTitle.hidden = !options.title; draftBody.textContent = draft.body;
      if (p.time && start.value && endValue && endValue <= start.value) { say("점검 종료는 시작보다 뒤여야 해요."); return null; }
      var values = options.title ? [draft.title, draft.body] : [draft.body];
      var tooLong = targets.findIndex(function (input, i) { return input.maxLength > 0 && Array.from(values[i]).length > input.maxLength; });
      if (tooLong >= 0) { say((options.title && tooLong === 0 ? "제목" : "내용") + "이 " + targets[tooLong].maxLength + "자를 넘어요. 입력한 버전이나 기능 이름을 줄여 주세요."); return null; }
      apply.disabled = false;
      return draft;
    }
    [preset, start, end, version, feature].forEach(function (input) { input.addEventListener("input", refresh); });
    if (options.end) options.end.addEventListener("input", refresh);
    targets.forEach(function (input) { input.addEventListener("input", syncUndo); });
    var node = el("section", { class: "notice-copy-helper", "aria-label": prefix + " 문구 자동 채우기" }, [
      el("h3", { text: prefix + " 문구 자동 채우기" }), preset, timeFields, versionField, featureField, preview, effect, status,
      el("div", { class: "row" }, [apply, undoButton]),
    ]);
    function reset() { undo = null; preset.value = ""; [start, end, version, feature].forEach(function (input) { input.value = ""; }); refresh(); syncUndo(); }
    reset();
    return { node: node, reset: reset };
  }

  async function renderNotices(content) {
    content.textContent = "";
    var editing = null;

    // 2) 등록·수정 입력
    var title = el("input", { id: "notice-title", type: "text", maxlength: "60", placeholder: "예: 서버 점검 안내 (60자 이내)" });
    var body = el("textarea", { id: "notice-body", maxlength: "2000", rows: "9", placeholder: "앱을 열었을 때 창에 보일 내용 (2,000자 이내, 줄바꿈 가능)" });
    var starts = el("input", { type: "datetime-local", "aria-label": "공지 표시 시작" });
    var ends = el("input", { type: "datetime-local", "aria-label": "공지 표시 종료" });
    var guests = el("input", { type: "checkbox", id: "notice-guests" });
    var feedback = el("div");
    var formTitle = el("h2", { text: "공지 등록" });
    var save = el("button", { type: "button", text: "등록", onclick: submit });
    var cancel = el("button", { type: "button", class: "ghost", text: "수정 취소", style: "display:none", onclick: function () { loadForm(null); } });
    var pvTitle = el("p", { class: "pv-title" });
    var pvBody = el("p", { class: "pv-body" });
    var preview = el("div", { class: "notice-preview" }, [pvTitle, pvBody, el("div", { class: "pv-row" }, [el("span", { text: "다시 보지 않기" }), el("span", { class: "pv-ok", text: "확인" })])]);
    var copy = noticeCopyHelper({ label: "공지", channel: "notice", title: title, body: body, onApply: function () { feedback.textContent = ""; syncPreview(); } });
    var form = el("div", { class: "card" }, [
      formTitle, copy.node,
      el("label", { for: "notice-title", text: "제목" }), title,
      el("label", { for: "notice-body", text: "내용" }), body,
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
    content.appendChild(form); content.appendChild(list);

    function syncPreview() {
      pvTitle.textContent = title.value || "제목이 여기에 보여요";
      pvBody.textContent = body.value || "내용이 여기에 보여요";
    }
    title.addEventListener("input", syncPreview); body.addEventListener("input", syncPreview);

    function loadForm(n) {
      editing = n;
      title.value = n ? n.title : ""; body.value = n ? n.body : "";
      starts.value = n ? kstInput(n.starts_at) : ""; ends.value = n && n.ends_at ? kstInput(n.ends_at) : "";
      guests.checked = !!(n && n.show_to_guests);
      formTitle.textContent = n ? "공지 수정" : "공지 등록";
      save.textContent = n ? "수정 저장" : "등록";
      cancel.style.display = n ? "" : "none";
      feedback.textContent = ""; copy.reset();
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

    syncPreview();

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

  // ---- 대회 일정(앱 홈의 "다가오는 대회", 2026-12-02, SPEC-044)
  // 서버 함수 admin_get_tournament_listings / admin_save_tournament_listing / admin_set_tournament_listing_published를 쓴다.
  // 관리자가 등록한 정보의 표시·숨김·영구 삭제. 종료일 다음 날(한국 시간)부터 앱 조회에서 제외된다.
  var TL_REGIONS = ["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"];
  var TL_EVENTS = window.TournamentOptions.events;
  // 표에서 여러 항목을 입력한다. 수정하지 않은 기존 명칭(구분문자 포함)은 그대로 보존한다. (2026-12-07)
  function tlListInput(label, selected, kind) {
    var input = el("textarea", { class: "tl-list-input", rows: "2", "aria-label": label,
      placeholder: kind === "age" ? "20대, 30대, 40대" : "A, B, C, D1", spellcheck: "false" });
    var originalItems = window.TournamentOptions.sorted(selected, kind), originalText = originalItems.join(", ");
    input.value = originalText;
    var error = el("span", { class: "tl-cell-error", hidden: true, role: "status" });
    function values() {
      var items = input.value === originalText ? originalItems.slice() : window.TournamentOptions.sorted(input.value.split(/[,，、;；·/\n]+/).map(function (v) { return v.trim(); }).filter(Boolean), kind);
      var problem = items.length > 40 ? "최대 40개까지 입력해 주세요." :
        items.some(function (v) { return Array.from(v).length > 40; }) ? "각 항목은 40자 이내로 입력해 주세요." : "";
      input.setCustomValidity(problem); input.setAttribute("aria-invalid", problem ? "true" : "false");
      error.textContent = problem; error.hidden = !problem;
      return items;
    }
    return { node: el("div", { class: "tl-list-cell" }, [input, error]), input: input, values: values };
  }
  function todayKst() { return kstInput(new Date().toISOString()).slice(0, 10); }
  function tlDays(t) { return t.start_date === t.end_date ? t.start_date : t.start_date + " ~ " + t.end_date; }
  function tlStatus(t) {
    if (t.end_date < todayKst()) return ["ended", "종료"];
    return t.is_published ? ["live", "앱에 표시 중"] : ["soon", "숨김"];
  }

  function tournamentSaveMessage(error) {
    var code = String(error && error.code || ""), detail = String(error && error.message || error || "");
    if (code === "PGRST202" || code === "42883" || /Could not find the function|schema cache|does not exist/i.test(detail))
      return "대회 저장 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.";
    if (code === "42501" || /not allowed|JWT|expired/i.test(detail)) return "관리자 권한 또는 로그인 상태를 확인해 주세요. 다시 로그인한 뒤 시도할 수 있어요.";
    if (/description too long/.test(detail)) return "설명은 50,000자 이내로 입력해 주세요.";
    if (/invalid poster/.test(detail)) return "선택한 포스터를 찾지 못했어요. 이미지를 다시 선택해 주세요.";
    if (/invalid tournament eligibility groups/.test(detail)) return "참가 묶음의 나이대·급수·종목·참가 대상을 확인해 주세요.";
    if (/invalid tournament day/.test(detail)) return "날짜별 항목이 대회 시작일과 종료일 안에 있는지 확인해 주세요.";
    if (code === "23514" || /invalid tournament$/.test(detail)) return "입력한 대회 이름·장소·날짜·항목 길이 등 입력 조건을 확인해 주세요.";
    if (/invalid tournament labels/.test(detail)) return "나이대와 급수는 항목마다 40자 이내, 최대 40개까지 선택해 주세요.";
    if (/not found/.test(detail)) return "수정할 대회를 찾지 못했어요. 목록을 새로 불러와 주세요.";
    if (/Failed to fetch|network|timeout/i.test(detail)) return "서버에 연결하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.";
    return friendly(error);
  }

  async function renderTournaments(content) {
    content.textContent = "";
    var editing = null;
    var deleteReady = false, deleteBusy = false, deleteButtons = [], deleteNote = null, deleteRetry = null;
    function syncDeleteState() {
      deleteButtons.forEach(function (button) { button.disabled = !deleteReady || deleteBusy; });
      if (deleteNote) deleteNote.textContent = deleteReady ? "삭제하면 대회 설명·포스터 연결·날짜별 참가 항목이 영구 삭제돼요. 앱 안의 경기·대회 기록에는 영향을 주지 않아요." : "삭제 기능은 서버 업데이트 후 사용할 수 있어요. 기존 등록·수정·숨김은 그대로 사용할 수 있어요.";
      if (deleteRetry) deleteRetry.hidden = deleteReady;
    }
    function field(labelText, input, minWidth) { return el("div", { style: "flex:1;min-width:" + (minWidth || 200) + "px" }, [el("label", { text: labelText }), input]); }
    function optionsOf(values, firstLabel) {
      var options = firstLabel ? [el("option", { value: "", text: firstLabel })] : [];
      return options.concat(values.map(function (v) { return el("option", { value: v, text: v }); }));
    }

    var title = el("input", { type: "text", maxlength: "60", placeholder: "예: 제5회 ○○배 전국 동호인 배드민턴대회 (60자 이내)" });
    var startDate = el("input", { type: "date" });
    var endDate = el("input", { type: "date" });
    var venue = el("input", { type: "text", maxlength: "60", placeholder: "예: ○○체육관 (60자 이내)" });
    var region = el("select", {}, optionsOf(TL_REGIONS, "지역 선택"));
    var level = el("select", {}, optionsOf(["국제", "전국", "지역"], "선택 안 함"));
    var organizer = el("input", { type: "text", maxlength: "40", placeholder: "선택 (40자 이내)" });
    // 날짜별 종목·급수 — 시작일·종료일을 고르면 그 날짜마다 한 칸씩 생긴다. 입력한 값은 날짜가 같으면 유지된다.
    var daysHolder = el("div", { class: "tl-days" });
    var daysFeedback = el("p", { class: "sub", role: "status", hidden: true });
    var dayState = {};
    function datesBetween(startValue, endValue) {
      if (!startValue) return [];
      var last = endValue && endValue >= startValue ? endValue : startValue;
      var out = [], d = new Date(startValue + "T00:00:00Z"), end = new Date(last + "T00:00:00Z");
      while (d <= end && out.length < 14) { out.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 86400000); }
      return out;
    }
    function readDays() {
      Object.keys(dayState).forEach(function (date) {
        var st = dayState[date];
        if (st.boxes && st.boxes.length) st.events = st.boxes.filter(function (b) { return b.box.checked; }).map(function (b) { return b.name; });
        st.groups.forEach(function (group) {
          if (group.ageChoice) group.age_groups = group.ageChoice.values();
          if (group.gradeChoice) group.grade_labels = group.gradeChoice.values();
          if (group.scopeInput) group.scope = group.scopeInput.value || null;
          if (group.targetInput) group.target = group.targetInput.value.trim() || null;
          if (group.eventBoxes) group.events = group.eventBoxes.filter(function (b) { return b.box.checked; }).map(function (b) { return b.name; });
        });
      });
    }
    function collectDays() {
      readDays();
      return datesBetween(startDate.value, endDate.value).map(function (date) {
        var st = dayState[date] || { events: [], grades: "", gradeLabels: [], ageGroups: [], groups: [] };
        return { date: date, events: window.TournamentOptions.sorted(st.events, "event"), grades: st.grades || null, grade_labels: window.TournamentOptions.sorted(st.gradeLabels, "grade"), age_groups: window.TournamentOptions.sorted(st.ageGroups, "age"),
          eligibility_groups: window.TournamentOptions.groups(st.groups.filter(function (group) { return group.age_groups.length || group.grade_labels.length || group.events.length || group.scope || group.target; }), level.value) };
      }).filter(function (day) { return day.events.length || day.grades || day.grade_labels.length || day.age_groups.length || day.eligibility_groups.length; });
    }
    function renderDays() {
      readDays(); daysHolder.textContent = "";
      var dates = datesBetween(startDate.value, endDate.value);
      if (!dates.length) daysHolder.appendChild(el("p", { class: "sub", text: "시작일을 고르면 날짜별 입력칸이 생겨요." }));
      dates.forEach(function (date, i) {
        var state = dayState[date] || { events: [], grades: "", gradeLabels: [], ageGroups: [], groups: [] };
        dayState[date] = state;
        var groupHolder = el("div");
        var groupCount = el("span", { class: "chip" });
        var addGroup = el("button", { type: "button", class: "ghost small tl-add-group", text: "+ 행 추가", onclick: function () {
          if (state.groups.length >= 40) return;
          readDays(); state.groups.push({ scope: null, target: null, events: state.events.slice(), age_groups: [], grade_labels: [] }); paintGroups(); updatePreview();
          state.groups[state.groups.length - 1].scopeInput.focus();
        } });
        function paintGroups() {
          groupHolder.textContent = "";
          groupCount.textContent = state.groups.length + "개 항목";
          var body = el("tbody");
          var table = el("table", { class: "tl-edit-table" }, [
            el("caption", { class: "visually-hidden", text: date + " 참가 항목 — 셀에서 바로 수정" }),
            el("colgroup", {}, ["number", "scope", "target", "events", "ages", "grades", "actions"].map(function (name) { return el("col", { class: "tl-col-" + name }); })),
            el("thead", {}, [el("tr", {}, ["번호", "참가 구분", "참가 대상", "종목", "나이대", "급수", "관리"].map(function (label) { return el("th", { scope: "col", text: label }); }))]), body
          ]);
          state.groups.forEach(function (group, index) {
            group.ageChoice = tlListInput("나이대", group.age_groups, "age");
            group.gradeChoice = tlListInput("급수", group.grade_labels, "grade");
            group.scopeInput = el("select", { "aria-label": "참가 구분" }, optionsOf(window.TournamentOptions.scopes, "공통"));
            group.scopeInput.value = group.scope || "";
            group.targetInput = el("input", { type: "text", maxlength: "200", "aria-label": "참가 대상", placeholder: "선택 입력", value: group.target || "" });
            var shortEvents = { "남자복식": "남복", "여자복식": "여복", "혼합복식": "혼복", "단식": "단식" };
            group.eventBoxes = TL_EVENTS.map(function (name) {
              var box = el("input", { type: "checkbox", "aria-label": name }); box.checked = group.events.indexOf(name) >= 0;
              return { name: name, box: box, node: el("label", { class: "tl-event-choice" }, [box, el("span", { text: shortEvents[name] || name })]) };
            });
            var remove = el("button", { type: "button", class: "ghost small tl-delete-row", text: "삭제", "aria-label": (index + 1) + "행 삭제", onclick: function () {
              readDays(); state.groups.splice(index, 1); paintGroups(); updatePreview();
              if (state.groups.length) state.groups[Math.min(index, state.groups.length - 1)].scopeInput.focus(); else addGroup.focus();
            } });
            body.appendChild(el("tr", { class: "tl-group-row", "aria-label": date + " " + (index + 1) + "행" }, [
              el("th", { scope: "row", text: String(index + 1) }), el("td", {}, [group.scopeInput]), el("td", {}, [group.targetInput]),
              el("td", {}, [el("div", { class: "tl-event-options", role: "group", "aria-label": "종목" }, group.eventBoxes.map(function (b) { return b.node; }))]),
              el("td", {}, [group.ageChoice.node]), el("td", {}, [group.gradeChoice.node]), el("td", {}, [remove])
            ]));
          });
          if (!state.groups.length) body.appendChild(el("tr", {}, [el("td", { colspan: "7", class: "tl-table-empty", text: "참가 항목이 없어요. 행을 추가하거나 배정표를 붙여넣어 주세요." })]));
          groupHolder.appendChild(el("div", { class: "tl-edit-wrap", tabindex: "0", role: "region", "aria-label": date + " 참가 항목 표, 가로로 스크롤하여 수정" }, [table]));
          addGroup.disabled = state.groups.length >= 40;
        }
        paintGroups();
        var legacy = null;
        if (state.grades || state.gradeLabels.length || state.ageGroups.length || state.events.length) {
          legacy = el("div", { class: "tl-legacy" }, [el("p", { class: "sub", text: "기존 공통 안내: " + [state.grades, state.events.join(" · "), window.TournamentOptions.sorted(state.ageGroups, "age").join(" · "), window.TournamentOptions.sorted(state.gradeLabels, "grade").join(" · ")].filter(Boolean).join(" / ") }),
            el("button", { type: "button", class: "ghost small", text: "기존 안내 삭제", onclick: function () {
              state.grades = ""; state.gradeLabels = []; state.ageGroups = []; state.events = []; legacy.remove(); updatePreview();
            } })]);
        }
        daysHolder.appendChild(el("div", { class: "tl-day", "data-date": date }, [
          el("div", { class: "tl-day-heading" }, [el("div", { class: "row" }, [el("b", { text: date + " (" + ["일", "월", "화", "수", "목", "금", "토"][new Date(date + "T00:00:00Z").getUTCDay()] + ")" }), groupCount]), addGroup]),
          legacy, groupHolder,
        ]));
      });
      syncHistoryTargets(); updatePreview();
    }
    startDate.addEventListener("change", renderDays); endDate.addEventListener("change", renderDays);
    var regStart = el("input", { type: "date" });
    var regEnd = el("input", { type: "date" });
    var fee = el("input", { type: "text", maxlength: "40", placeholder: "예: 팀당 60,000원 (선택, 40자 이내)" });
    var summary = el("textarea", { id: "tl-summary", maxlength: "50000", rows: "12", placeholder: "실제 대회요강을 요약해 입력해 주세요. (선택, 최대 50,000자)" });
    var summaryEditor = window.TournamentDescriptionEditor.attach(summary);
    var summaryCount = el("p", { class: "sub", text: "0 / 50,000자" });
    summary.addEventListener("input", function () { summaryCount.textContent = Array.from(summary.value).length.toLocaleString() + " / 50,000자"; });
    // Recent saved day groups: select an explicit source and destination date.
    var historyRecords = [], historySource = el("select", { "aria-label": "가져올 대회 기록", disabled: true }, [el("option", { value: "", text: "대회 기록을 불러오는 중…" })]);
    var historyTarget = el("select", { "aria-label": "기록을 넣을 날짜" });
    var historyMode = el("select", { "aria-label": "최근 기록 적용 방법" }, [el("option", { value: "append", text: "기존 행에 추가 (중복 정리)" }), el("option", { value: "replace", text: "선택한 날짜의 행을 가져온 기록으로 교체" })]);
    var historyReview = el("div"), historyFeedback = el("p", { class: "sub", role: "status" });
    var historyApply = el("button", { type: "button", class: "ghost", text: "선택한 날짜에 가져오기", disabled: true, onclick: function () {
      var record = historyRecords[Number(historySource.value)], date = historyTarget.value;
      if (!historySource.value || !record || datesBetween(startDate.value, endDate.value).indexOf(date) < 0) return;
      readDays();
      var old = dayState[date] || { events: [], grades: "", gradeLabels: [], ageGroups: [], groups: [] };
      var incoming = record.groups.map(function (g) { return { scope: g.scope, target: g.target, age_groups: g.age_groups.slice(), grade_labels: g.grade_labels.slice(), events: g.events.slice() }; });
      var groups = window.TournamentImport.compact((historyMode.value === "append" ? old.groups : []).concat(incoming), level.value);
      if (groups.length > 40) { historyFeedback.textContent = "합치면 40행을 넘어요. 기존 행을 정리하거나 교체를 선택해 주세요."; return; }
      dayState[date] = { boxes: [], events: historyMode.value === "append" ? old.events : [], grades: historyMode.value === "append" ? old.grades : "",
        gradeLabels: historyMode.value === "append" ? old.gradeLabels : [], ageGroups: historyMode.value === "append" ? old.ageGroups : [], groups: groups };
      renderDays(); historyFeedback.textContent = date + " 표에 기록을 가져왔어요. 대상·종목·나이대·급수를 확인하고 저장해 주세요.";
      daysFeedback.hidden = false; daysFeedback.textContent = historyFeedback.textContent;
    } });
    function syncHistoryTargets() {
      if (!historyTarget) return;
      var selected = historyTarget.value; historyTarget.textContent = "";
      var dates = datesBetween(startDate.value, endDate.value);
      if (!dates.length) historyTarget.appendChild(el("option", { value: "", text: "대회 시작일을 먼저 선택해 주세요" }));
      dates.forEach(function (date) { historyTarget.appendChild(el("option", { value: date, text: date })); });
      if (dates.indexOf(selected) >= 0) historyTarget.value = selected;
      historyTarget.disabled = !dates.length;
      historyApply.disabled = !historySource.value || !dates.length;
    }
    function showHistory() {
      historyReview.textContent = ""; historyFeedback.textContent = "";
      var record = historySource.value ? historyRecords[Number(historySource.value)] : null;
      if (record) {
        var body = el("tbody");
        record.groups.forEach(function (g) { body.appendChild(el("tr", {}, [g.scope || "공통", g.target || "—", g.events.join(" · ") || "—", g.age_groups.join(", "), g.grade_labels.join(", ")].map(function (value) { return el("td", { text: value }); }))); });
        historyReview.appendChild(el("div", { class: "table-wrap" }, [el("table", { class: "tl-history-table" }, [
          el("caption", { class: "visually-hidden", text: "가져올 참가 항목" }),
          el("thead", {}, [el("tr", {}, ["참가 구분", "참가 대상", "종목", "나이대", "급수"].map(function (text) { return el("th", { scope: "col", text: text }); }))]), body,
        ])]));
      }
      syncHistoryTargets();
    }
    historySource.addEventListener("change", showHistory);
    var historyArea = el("details", { class: "tl-import-area tl-history-area" }, [el("summary", { text: "급수·나이대 최근 기록 가져오기" }),
      el("p", { class: "sub", text: "저장된 대회의 최근 일정부터 보여요. 날짜별 참가 구분·대상·종목·나이대·급수를 함께 가져오며, 가져온 뒤 표에서 수정할 수 있어요." }),
      el("label", { text: "가져올 대회 / 날짜" }), historySource, historyReview,
      el("label", { text: "현재 대회에 넣을 날짜" }), historyTarget,
      el("label", { text: "적용 방법" }), historyMode, historyApply, historyFeedback,
    ]);
    // Read the real PDF text, review it, then explicitly add/replace the description.
    var pdfVersion = 0, pdfJob = null, pdfUndo = null, pdfFormatUndo = null;
    var pdfFile = el("input", { type: "file", accept: ".pdf,application/pdf", "aria-label": "대회요강 PDF" });
    var pdfDraft = el("textarea", { rows: "8", maxlength: "250000", "aria-label": "PDF에서 읽은 텍스트", placeholder: "PDF 내용을 제목·이모지·말머리로 정리해 보여드려요. 설명에 넣기 전에 다듬을 수 있어요." });
    var pdfOriginal = el("textarea", { rows: "8", readonly: true, "aria-label": "PDF 원문 텍스트" });
    var pdfOriginalArea = el("details", { class: "tl-pdf-original" }, [el("summary", { text: "PDF 원문 보기" }), pdfOriginal]);
    var pdfFormatStatus = el("p", { class: "sub", role: "status" });
    var pdfFormatButton = el("button", { type: "button", class: "ghost small", text: "제목·문단 다시 정리", onclick: function () { formatPdfDraft(); } });
    var pdfFormatCancel = el("button", { type: "button", class: "ghost small", text: "서식 정리 취소", hidden: true, onclick: function () {
      if (!pdfFormatUndo || pdfDraft.value !== pdfFormatUndo.after) return;
      pdfDraft.value = pdfFormatUndo.before; pdfFormatUndo = null; pdfDraft.scrollTop = 0;
      pdfFormatStatus.textContent = "서식을 정리하기 전 내용으로 되돌렸어요."; syncPdf();
    } });
    function formatPdfDraft(source) {
      var before = pdfDraft.value, formatted = window.TournamentPdfFormat.format(typeof source === "string" ? source : before);
      if (formatted.text !== before) { pdfFormatUndo = { before: before, after: formatted.text }; pdfDraft.value = formatted.text; pdfDraft.scrollTop = 0; }
      pdfFormatStatus.textContent = formatted.sections + "개 목차로 제목·이모지·말머리를 정리했어요. 날짜·금액·자격 조건과 표 순서는 원문과 확인해 주세요." +
        (formatted.omittedIntro ? " 앞부분의 공문·목적·방침은 제외했어요. 원문 보기에서 전체 내용을 확인할 수 있어요." : "");
      syncPdf();
    }
    var pdfTablesTitle = el("summary", { text: "PDF에서 읽은 표" });
    var pdfTablesHolder = el("div");
    var pdfTablesArea = el("details", { class: "tl-pdf-tables", hidden: true }, [pdfTablesTitle,
      el("p", { class: "sub", text: "합쳐진 셀은 원래 적용 범위를 유지했어요. 설명에는 표 내용을 항목별로 정리해 넣어요. 좁은 화면에서는 표를 좌우로 스크롤할 수 있어요." }), pdfTablesHolder,
    ]);
    function showPdfTables(tables) {
      pdfTablesHolder.textContent = ""; pdfTablesArea.hidden = !tables.length;
      pdfTablesTitle.textContent = "PDF에서 읽은 표 " + tables.length + "개 확인";
      tables.forEach(function (table, index) {
        var title = table.kind === "eligibility" ? "급수·연령 구분" : table.kind === "schedule" ? "요일별 참가 항목" : table.kind === "awards" ? "시상 내역" : "표 " + (index + 1);
        var body = el("tbody"), head = el("thead"), node = el("table", { class: "tl-pdf-cell-table" }, [el("caption", { text: table.page + "쪽 · " + title }), head, body]);
        table.grid.forEach(function (row, rowIndex) {
          var tr = el("tr");
          row.forEach(function (cell, colIndex) {
            if (cell.row !== rowIndex || cell.col !== colIndex) return;
            tr.appendChild(el(rowIndex === 0 ? "th" : "td", { text: cell.text, rowspan: cell.rowSpan, colspan: cell.colSpan, scope: rowIndex === 0 ? "col" : null }));
          });
          (rowIndex === 0 ? head : body).appendChild(tr);
        });
        pdfTablesHolder.appendChild(el("div", { class: "tl-pdf-table-wrap", tabindex: "0", role: "region", "aria-label": table.page + "쪽 " + title }, [node]));
        pdfTablesHolder.appendChild(el("button", { type: "button", class: "ghost small tl-pdf-edit-table", text: "이 표를 복사해서 편집", "aria-label": table.page + "쪽 " + title + " 복사해서 편집", onclick: function () {
          summaryEditor.openTable({ title: title, headers: table.headers.slice(), rows: table.grid.slice(1).map(function (row) { return row.map(function (cell) { return cell.text; }); }) });
        } }));
      });
    }
    var pdfReview = el("div", { hidden: true }, [
      el("div", { class: "row tl-pdf-format-tools" }, [pdfFormatButton, pdfFormatCancel]), pdfFormatStatus,
      pdfTablesArea, el("label", { text: "정리한 설명 (직접 수정 가능)" }), pdfDraft, pdfOriginalArea,
    ]);
    var pdfFeedback = el("p", { class: "sub", role: "status" }), pdfCount = el("p", { class: "sub" });
    var pdfMode = el("select", { "aria-label": "PDF 설명 적용 방법" }, [el("option", { value: "append", text: "기존 설명 아래에 추가" }), el("option", { value: "replace", text: "기존 설명을 읽은 내용으로 교체" })]);
    var pdfCancel = el("button", { type: "button", class: "ghost small", text: "PDF 읽기 취소", hidden: true, onclick: function () { resetPdf(); pdfFeedback.textContent = "PDF 읽기를 취소했어요. 기존 설명은 유지돼요."; } });
    var pdfApply = el("button", { type: "button", class: "ghost", text: "설명에 넣기", disabled: true, onclick: function () {
      var text = pdfDraft.value.trim(); if (!text || pdfJob) return;
      var before = summary.value;
      if (pdfMode.value === "append" && (before.trim() === text || before.endsWith("\n\n" + text))) { pdfFeedback.textContent = "같은 텍스트가 이미 설명에 들어 있어요."; return; }
      var next = pdfMode.value === "replace" ? text : before + (before ? "\n\n" : "") + text;
      if (Array.from(next).length > 50000) { pdfFeedback.textContent = "설명이 50,000자를 넘어요. 읽은 텍스트를 요약하거나 기존 설명을 정리해 주세요."; return; }
      pdfUndo = { before: before, after: next }; summary.value = next; summary.scrollTop = 0;
      summary.dispatchEvent(new Event("input", { bubbles: true })); pdfFeedback.textContent = "PDF 텍스트를 설명에 넣었어요. 내용을 확인하고 수정한 뒤 저장해 주세요.";
    } });
    var pdfUndoButton = el("button", { type: "button", class: "ghost small", text: "PDF 입력 취소", hidden: true, onclick: function () {
      if (!pdfUndo || summary.value !== pdfUndo.after) return;
      summary.value = pdfUndo.before; pdfUndo = null; summary.dispatchEvent(new Event("input", { bubbles: true })); pdfFeedback.textContent = "PDF를 넣기 전 설명으로 되돌렸어요.";
    } });
    function syncPdf() {
      pdfCount.textContent = Array.from(pdfDraft.value).length.toLocaleString() + "자 · 설명은 최대 50,000자";
      pdfApply.disabled = !!pdfJob || !pdfDraft.value.trim();
      pdfUndoButton.hidden = !pdfUndo || summary.value !== pdfUndo.after;
      pdfFormatButton.disabled = !!pdfJob || !pdfDraft.value.trim();
      pdfFormatCancel.hidden = !pdfFormatUndo || pdfDraft.value !== pdfFormatUndo.after;
    }
    function resetPdf() {
      pdfVersion++; if (pdfJob) pdfJob.cancel(); pdfJob = null; pdfUndo = null; pdfFormatUndo = null;
      pdfOriginal.value = ""; pdfOriginalArea.open = false; pdfFormatStatus.textContent = ""; showPdfTables([]); pdfTablesArea.open = false;
      pdfFile.value = ""; pdfDraft.value = ""; pdfReview.hidden = true; pdfFeedback.textContent = ""; pdfMode.value = "append"; pdfCancel.hidden = true; syncPdf();
    }
    pdfDraft.addEventListener("input", syncPdf); summary.addEventListener("input", syncPdf);
    pdfFile.addEventListener("change", async function () {
      var file = pdfFile.files[0]; if (!file) return;
      pdfVersion++; var version = pdfVersion; if (pdfJob) pdfJob.cancel(); pdfUndo = null; pdfFormatUndo = null;
      pdfOriginal.value = ""; pdfOriginalArea.open = false; pdfFormatStatus.textContent = ""; showPdfTables([]); pdfTablesArea.open = false;
      pdfDraft.value = ""; pdfReview.hidden = true; pdfFeedback.textContent = "PDF를 읽고 있어요…"; pdfCancel.hidden = false;
      pdfJob = window.TournamentPdf.read(file, function (page, total) { if (version === pdfVersion && content.isConnected) pdfFeedback.textContent = "PDF " + page + " / " + total + "쪽을 읽고 있어요…"; }); syncPdf();
      try {
        var result = await pdfJob.promise;
        if (version !== pdfVersion || !content.isConnected) return;
        pdfOriginal.value = result.text; pdfDraft.value = result.text; showPdfTables(result.tables || []); formatPdfDraft(result.structuredText || result.text); pdfReview.hidden = false;
        pdfFeedback.textContent = result.pages + "쪽을 읽었어요. " + ((result.tables || []).length ? "표 " + result.tables.length + "개를 행·열로 읽고 설명에도 정리했어요. " : "목차와 문단을 정리했어요. ") + "확인한 뒤 설명에 넣어 주세요." + ((result.tableWarnings || []).length ? " 표를 확인하지 못한 쪽은 원문을 유지했어요: " + result.tableWarnings.join(", ") + "." : "") + (result.emptyPages.length ? " 텍스트가 없는 쪽: " + result.emptyPages.join(", ") + ". 이미지 속 내용은 읽히지 않았어요." : "");
      } catch (error) { if (version === pdfVersion && content.isConnected) pdfFeedback.textContent = error.message; }
      finally { if (version === pdfVersion) { pdfJob = null; pdfCancel.hidden = true; syncPdf(); } }
    });
    pdfReview.appendChild(pdfCount); pdfReview.appendChild(pdfMode); pdfReview.appendChild(el("div", { class: "row" }, [pdfApply]));
    var pdfArea = el("details", { class: "tl-import-area tl-pdf-area" }, [el("summary", { text: "대회요강 PDF에서 설명 가져오기" }),
      el("p", { class: "sub", text: "최대 20MB·100쪽. 파일의 텍스트를 기기에서 읽어요. 스캔 이미지에는 문자 인식(OCR)이 필요하며, 표나 여러 단으로 된 문서는 순서를 확인해 주세요." }),
      pdfFile, pdfCancel, pdfFeedback, pdfReview, pdfUndoButton,
    ]);
    var posterPath = null, posterFile = null, uploadedPath = null, previewUrl = null, posterVersion = 0;
    var posterInput = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", "aria-label": "포스터 이미지" });
    var posterPreview = el("img", { class: "tl-poster-preview", alt: "포스터 미리보기", hidden: true });
    var posterFeedback = el("div", { class: "sub", role: "status" });
    function clearPreview() {
      if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null;
      posterPreview.removeAttribute("src"); posterPreview.hidden = true;
    }
    function discardUpload() { if (uploadedPath) { sb.storage.from("tournament-posters").remove([uploadedPath]); uploadedPath = null; } }
    posterInput.addEventListener("change", function () {
      var file = posterInput.files[0]; if (!file) return;
      if (["image/jpeg", "image/png", "image/webp"].indexOf(file.type) < 0 || file.size > 10 * 1024 * 1024) {
        posterFeedback.textContent = "JPG·PNG·WebP 이미지를 10MB 이하로 골라 주세요."; posterInput.value = ""; return;
      }
      posterVersion++; discardUpload(); posterFile = file; clearPreview();
      previewUrl = URL.createObjectURL(file); posterPreview.src = previewUrl; posterPreview.hidden = false;
      posterFeedback.textContent = "저장하면 포스터가 업로드돼요."; updatePreview();
    });
    var removePoster = el("button", { type: "button", class: "ghost", text: "포스터 빼기", onclick: function () {
      posterVersion++; discardUpload(); posterPath = null; posterFile = null; posterInput.value = ""; clearPreview();
      posterFeedback.textContent = "저장하면 포스터 없이 표시돼요."; updatePreview();
    } });
    var published = el("input", { type: "checkbox", id: "tl-published" });
    var feedback = el("div");
    var formTitle = el("h2", { text: "대회 등록" });
    var serverReady = false, serverFeedback = el("div"), serverRetry = el("button", { type: "button", class: "ghost small", text: "저장 기능 다시 확인", hidden: true, onclick: checkServer });
    var save = el("button", { type: "button", text: "등록", disabled: true, onclick: submit });
    async function checkServer() {
      serverReady = false; deleteReady = false; syncDeleteState(); save.disabled = true; serverRetry.hidden = true;
      serverFeedback.textContent = "저장 기능을 확인하고 있어요…";
      try {
        var result = await sb.rpc("admin_get_tournament_listing_features");
        if (result.error) throw result.error;
        if (!result.data || result.data.version < 4 || !result.data.target) throw {code:"PGRST202"};
        serverReady = true; deleteReady = result.data.delete_listing === true; syncDeleteState(); serverFeedback.textContent = ""; save.disabled = false;
      } catch(error) {serverFeedback.textContent = tournamentSaveMessage(error); serverRetry.hidden = false;}
    }
    var cancel = el("button", { type: "button", class: "ghost", text: "수정 취소", style: "display:none", onclick: function () { loadForm(null); } });
    var previewHost = el("div"), previewState = el("p", { class: "tl-preview-state" });
    function updatePreview() {
      if (!previewHost) return;
      previewState.textContent = !published.checked ? "현재 숨김 상태예요. 아래는 앱에 표시했을 때의 모습이에요." :
        ((endDate.value || startDate.value) && (endDate.value || startDate.value) < todayKst() ? "종료된 대회는 앱 목록에 표시되지 않아요. 아래에서 디자인을 확인할 수 있어요." : "저장하면 앱에 아래 모습으로 표시돼요.");
      window.TournamentPreview.render(previewHost, {
        title: title.value.trim(), start_date: startDate.value, end_date: endDate.value || startDate.value,
        venue: venue.value.trim(), region: region.value, level: level.value, organizer: organizer.value.trim(),
        reg_start: regStart.value, reg_end: regEnd.value, fee: fee.value.trim(), summary: summary.value.trim(),
        poster_src: posterPreview.hidden ? null : posterPreview.getAttribute("src"), days: collectDays(),
      });
    }
    var importInput = el("textarea", { rows: "8", maxlength: "50000", "aria-label": "요일 배정표 원문", placeholder: "대회 요강의 요일 배정표를 그대로 붙여넣어 주세요.\n예: 12월 26일 (토요일)\n전국 및 대전시 동호인\n70대 A, B (혼복, 남복, 여복)" });
    var importYear = el("input", { type: "number", min: "1", max: "9999", "aria-label": "배정표 연도", value: todayKst().slice(0,4) });
    var importMode = el("select", { "aria-label": "배정표 적용 방법" }, [
      el("option", { value: "append", text: "기존 항목에 추가 (중복 정리)" }), el("option", { value: "replace", text: "읽은 날짜의 참가 항목 교체" }),
    ]);
    var importOriginal = el("input", { type: "checkbox", id: "tl-import-original" }); importOriginal.checked = false;
    var importFeedback = el("div"), importReview = el("div"), importResult = null, importSnapshot = null;
    var importApply = el("button", { type: "button", class: "ghost", text: "입력칸에 적용", disabled: true, onclick: applyImport });
    var importAcknowledged = el("input", { type: "checkbox", id: "tl-import-ack" });
    var importAcknowledgement = el("label", { class: "tl-import-check", hidden: true }, [importAcknowledged, el("span", { text: "확인이 필요한 안내를 읽었어요. 적용 후 해당 항목을 확인할게요." })]);
    function invalidateImport() { importResult = null; importSnapshot = null; importApply.disabled = true; importReview.textContent = ""; importFeedback.textContent = "원문이나 연도를 바꿨다면 다시 읽어 주세요."; importAcknowledgement.hidden = true; }
    [importInput, importYear].forEach(function(input){input.addEventListener("input", invalidateImport);});
    function reviewImport() {
      importFeedback.textContent = ""; importReview.textContent = ""; importAcknowledged.checked = false;
      importResult = window.TournamentImport.parse(importInput.value, {year: Number(importYear.value), commonScope: level.value});
      importSnapshot = {text:importInput.value, year:importYear.value};
      importResult.errors.forEach(function(text){importFeedback.appendChild(message(text));});
      if (importResult.days.length) {
        var count = importResult.days.reduce(function(n,day){return n+day.eligibility_groups.length;},0);
        importReview.appendChild(el("p", { class: "sub", text: importResult.recognized + "개 연령 행을 읽어 " + count + "개 묶음으로 정리했어요. 아직 입력칸이나 서버에는 반영되지 않았어요." }));
        importResult.days.forEach(function(day){
          var block = el("section", { class: "tl-import-day" }, [el("b", { text: day.date })]);
          if (!day.eligibility_groups.length) block.appendChild(el("p", { class: "sub", text: "읽은 참가 항목이 없어요. 기존 항목은 유지해요." }));
          else {
            var table = el("table", { class: "tl-import-table" }, [el("thead", {}, [el("tr", {}, ["구분 / 참가 대상","나이대","급수","종목"].map(function(label){return el("th",{text:label});}))])]);
            var body = el("tbody");
            day.eligibility_groups.forEach(function(group){body.appendChild(el("tr",{},[
              el("td",{"data-label":"구분 / 참가 대상",text:[group.scope || "공통 (확인 필요)",group.target].filter(Boolean).join(" / ")}),
              el("td",{"data-label":"나이대",text:group.age_groups.join(" · ")}),el("td",{"data-label":"급수",text:group.grade_labels.join(" · ")}),el("td",{"data-label":"종목",text:group.events.join(" · ") || "미정 (확인 필요)"}),
            ]));}); table.appendChild(body); block.appendChild(el("div",{class:"table-wrap"},[table]));
          }
          importReview.appendChild(block);
        });
      }
      if (importResult.warnings.length) importReview.appendChild(el("div", {class:"tl-import-warnings"},[
        el("b",{text:"확인이 필요한 내용"}),el("ul",{},importResult.warnings.map(function(warning){return el("li",{text:(warning.date ? warning.date+" · " : "")+warning.message+(warning.line ? " — "+warning.line : "")});})),
      ]));
      importAcknowledgement.hidden = !importResult.warnings.length;
      importApply.disabled = !!importResult.errors.length || (!!importResult.warnings.length && !importAcknowledged.checked);
    }
    importAcknowledged.addEventListener("change",function(){importApply.disabled = !importResult || !!importResult.errors.length || (!!importResult.warnings.length && !importAcknowledged.checked);});
    function applyImport() {
      if (!importResult || !importSnapshot || importSnapshot.text !== importInput.value || importSnapshot.year !== importYear.value || importResult.errors.length || (importResult.warnings.length && !importAcknowledged.checked)) return;
      readDays(); importFeedback.textContent = "";
      var dates = importResult.days.map(function(day){return day.date;});
      var first = [startDate.value].concat(dates).filter(Boolean).sort()[0];
      var last = [endDate.value || startDate.value].concat(dates).filter(Boolean).sort().slice(-1)[0];
      if ((new Date(last)-new Date(first))/86400000 > 13) { importFeedback.appendChild(message("현재 대회 기간과 읽은 날짜를 합치면 14일을 넘어요. 대회 시작일과 종료일을 먼저 확인해 주세요.")); return; }
      var source = importSnapshot.text.trim(), description = summary.value;
      if (importOriginal.checked && source && description.indexOf(source) < 0) description = description.trim() + (description.trim() ? "\n\n" : "") + "[요일 배정표 원문]\n" + source;
      if (Array.from(description).length > 50000) {importFeedback.appendChild(message("원문을 함께 넣으면 설명이 50,000자를 넘어요. 원문 추가를 끄거나 설명을 줄여 주세요."));return;}
      var staged = [];
      for (var i=0;i<importResult.days.length;i++) {
        var day = importResult.days[i]; if (!day.eligibility_groups.length) continue;
        var existing = dayState[day.date] || {events:[],grades:"",gradeLabels:[],ageGroups:[],groups:[]};
        var groups = window.TournamentImport.compact((importMode.value === "append" ? existing.groups : []).concat(day.eligibility_groups), level.value);
        if (groups.length>40) {importFeedback.appendChild(message(day.date+"의 묶음이 40개를 넘어요. 기존 항목과 확인해 주세요."));return;}
        staged.push({date:day.date,existing:existing,groups:groups});
      }
      staged.forEach(function(item){dayState[item.date] = {events:item.existing.events,grades:item.existing.grades,gradeLabels:item.existing.gradeLabels,ageGroups:item.existing.ageGroups,groups:item.groups};});
      startDate.value=first; endDate.value=last===first ? "" : last; summary.value=description; summary.dispatchEvent(new Event("input"));
      renderDays(); importArea.open = false; daysFeedback.hidden = false; daysFeedback.textContent = "배정표를 아래 표에 적용했어요. 셀을 눌러 수정한 뒤 등록/수정 저장을 눌러 주세요."; var importStatus=importReview.querySelector("p.sub"); if(importStatus) importStatus.textContent="정리한 항목을 입력칸에 반영했어요. 서버 저장은 아직 하지 않았어요."; importFeedback.appendChild(message("입력칸과 미리보기에 적용했어요. 내용을 확인한 뒤 등록/수정 저장을 눌러 주세요.",true));
    }
    var importArea = el("details", {class:"tl-import-area tl-schedule-import"}, [el("summary",{text:"배정표 붙여넣기로 한 번에 입력"}),
      el("p",{class:"sub",text:"연도와 원문을 넣고 읽은 결과를 확인해 주세요. 같은 참가 대상·급수·종목은 연령만 합쳐 정리해요. 날짜 제목만 있는 날은 항목을 추측하지 않아요."}),
      el("label",{text:"대회 연도"}),importYear,el("label",{text:"요일 배정표 원문"}),importInput,
      el("button",{type:"button",class:"ghost",text:"배정표 읽기",onclick:reviewImport}),importFeedback,importReview,
      importAcknowledgement,el("label",{text:"적용 방법"}),importMode,
      el("label",{class:"tl-import-check"},[importOriginal,el("span",{text:"배정표 원문도 설명에 추가 (선택)"})]),importApply,
    ]);
    var form = el("div", { class: "card" }, [
      formTitle, serverFeedback, serverRetry,
      el("label", { text: "대회명 (필수)" }), title,
      el("div", { class: "row" }, [field("시작일 (필수)", startDate), field("종료일 (비우면 하루)", endDate)]),
      el("label", { text: "장소 (필수)" }), venue,
      el("div", { class: "row" }, [field("지역 (필수)", region), field("대회 규모 (공통)", level)]),
      el("label", { text: "주최" }), organizer,
      historyArea, importArea,
      el("label", { text: "날짜별 참가 항목" }),
      el("p", { class: "sub tl-table-help", text: "한 행에 참가 구분·대상·종목이 같은 나이대와 급수를 넣어 주세요. 나이대·급수는 쉼표(,)나 줄바꿈으로 구분하며, 미리보기와 저장 시 자동 정렬돼요. 공통 구분은 위의 대회 규모를 따라요. 화면이 좁으면 표를 좌우로 스크롤할 수 있어요." }),
      daysFeedback, daysHolder,
      el("div", { class: "row" }, [field("접수 시작일", regStart), field("접수 마감일", regEnd)]),
      el("label", { text: "참가비" }), fee,
      el("label", { for: "tl-summary", text: "설명 (대회요강 요약)" }), pdfArea, summaryEditor.element, summaryCount,
      el("label", { text: "포스터 이미지 (선택)" }),
      el("p", { class: "sub", text: "JPG·PNG·WebP, 최대 10MB. 목록 왼쪽과 상세에 표시하며, 없으면 텍스트만 보여요." }),
      posterInput, posterPreview, el("div", { class: "row" }, [removePoster]), posterFeedback,
      el("div", { class: "row", style: "margin-top:12px" }, [published, el("label", { for: "tl-published", style: "margin:0;color:inherit", text: "앱에 표시하기 (끄면 숨김 — 입력만 해 두고 나중에 켤 수 있어요)" })]),
      el("p", { class: "sub", text: "앱 홈 '다가오는 대회'와 대회 일정 화면에 보여요. 게시한 대회가 하나도 없으면 홈에서 이 부분이 통째로 안 보여요. 끝난 대회는 다음 날 저절로 사라져요." }),
      feedback,
      el("div", { class: "row", style: "margin-top:12px" }, [save, cancel]),
    ]);
    form.appendChild(el("section", { class: "tl-preview-area", "aria-label": "대회 미리보기", "aria-live": "off" }, [
      el("h3", { text: "미리보기 디자인" }),
      el("p", { class: "sub", text: "입력한 내용이 바로 반영돼요. 앱의 목록 카드와 상세 화면을 함께 확인해 주세요. 기기와 글자 크기에 따라 줄바꿈은 달라질 수 있어요." }), previewState, previewHost,
    ]));
    form.addEventListener("input", updatePreview); form.addEventListener("change", updatePreview);
    var list = el("div");
    content.appendChild(form); content.appendChild(list);
    renderDays();

    function loadForm(t) {
      editing = t; resetPdf(); historySource.value = ""; historyMode.value = "append"; showHistory();
      daysFeedback.hidden = true; daysFeedback.textContent = "";
      importYear.value = t ? t.start_date.slice(0,4) : todayKst().slice(0,4);
      importInput.value=""; importResult=null; importSnapshot=null; importReview.textContent=""; importFeedback.textContent=""; importApply.disabled=true; importAcknowledgement.hidden=true;
      title.value = t ? t.title : ""; startDate.value = t ? t.start_date : "";
      endDate.value = t && t.end_date !== t.start_date ? t.end_date : "";
      venue.value = t ? t.venue : ""; region.value = t ? t.region : ""; level.value = t && t.level ? t.level : "";
      organizer.value = t && t.organizer ? t.organizer : "";
      regStart.value = t && t.reg_start ? t.reg_start : ""; regEnd.value = t && t.reg_end ? t.reg_end : "";
      fee.value = t && t.fee ? t.fee : ""; summary.value = t && t.summary ? t.summary : "";
      summaryEditor.reset();
      summary.dispatchEvent(new Event("input"));
      posterVersion++; discardUpload(); clearPreview(); posterFile = null; posterInput.value = "";
      posterPath = t && t.poster_path ? t.poster_path : null; posterFeedback.textContent = "";
      if (posterPath) {
        var version = posterVersion;
        sb.storage.from("tournament-posters").createSignedUrl(posterPath, 3600).then(function (r) {
          if (version !== posterVersion) return;
          if (r.error) { posterFeedback.textContent = "기존 포스터 미리보기를 불러오지 못했어요. 저장된 이미지는 유지돼요."; return; }
          posterPreview.src = r.data.signedUrl; posterPreview.hidden = false; updatePreview();
        });
      }
      dayState = {};
      ((t && t.days) || []).forEach(function (d) {
        var groups = (d.eligibility_groups || []).map(function (group) { return { scope: group.scope || null, target: group.target || null, events: (group.events || d.events || []).slice(), age_groups: group.age_groups.slice(), grade_labels: group.grade_labels.slice() }; });
        var labels = d.grade_labels || [], ages = d.age_groups || [];
        // 기존 공통 나이대·급수가 모두 있는 날은 한 묶음으로 옮긴다. 한쪽만 있으면 기존 안내를 유지한다.
        if (!groups.length && labels.length && ages.length) { groups.push({ scope: null, events: (d.events || []).slice(), age_groups: ages.slice(), grade_labels: labels.slice() }); labels = []; ages = []; }
        dayState[d.date] = { boxes: [], events: groups.length ? [] : (d.events || []), grades: d.grades || "", gradeLabels: labels, ageGroups: ages, groups: window.TournamentOptions.groups(groups, level.value) };
      });
      renderDays();
      published.checked = !!(t && t.is_published);
      formTitle.textContent = t ? "대회 수정" : "대회 등록";
      save.textContent = t ? "수정 저장" : "등록";
      cancel.style.display = t ? "" : "none";
      feedback.textContent = ""; updatePreview();
    }
    async function submit() {
      feedback.textContent = "";
      if (!serverReady) {feedback.appendChild(message("저장 기능을 먼저 확인해 주세요.")); return;}
      var t = title.value.trim(), v = venue.value.trim();
      if (!t || !startDate.value || !v || !region.value) { feedback.appendChild(message("대회명, 시작일, 장소, 지역은 꼭 입력해 주세요.")); return; }
      if (endDate.value && endDate.value < startDate.value) { feedback.appendChild(message("종료일은 시작일과 같거나 뒤여야 해요.")); return; }
      if (regStart.value && regEnd.value && regEnd.value < regStart.value) { feedback.appendChild(message("접수 마감일은 접수 시작일과 같거나 뒤여야 해요.")); return; }
      if (datesBetween(startDate.value, endDate.value).slice(-1)[0] !== (endDate.value || startDate.value)) { feedback.appendChild(message("대회 기간은 최대 14일이에요.")); return; }
      if (Array.from(summary.value).length > 50000) { feedback.appendChild(message("설명은 50,000자 이내로 입력해 주세요.")); return; }
      var dayList = collectDays();
      var invalidCell = Array.from(daysHolder.querySelectorAll(".tl-list-input")).find(function (input) { return !input.checkValidity(); });
      if (invalidCell) { invalidCell.reportValidity(); invalidCell.focus(); return; }
      var incomplete = dayList.find(function (day) { return day.eligibility_groups.some(function (group) { return !group.age_groups.length || !group.grade_labels.length; }); });
      if (incomplete) { feedback.appendChild(message(incomplete.date + "의 각 행에 나이대와 급수를 모두 입력해 주세요. 사용하지 않는 행은 삭제할 수 있어요.")); return; }
      var text = "대회명: " + t + "\n일정: " + startDate.value + (endDate.value ? " ~ " + endDate.value : "") + "\n장소: " + v + " (" + region.value + ")\n앱 표시: " + (published.checked ? "예" : "아니요(숨김)");
      if (!window.confirm((editing ? "이 내용으로 수정할까요?\n\n" : "이 대회를 등록할까요?\n\n") + text)) return;
      save.disabled = true; form.inert = true;
      try {
        if (posterFile && !uploadedPath) {
          var extension = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }[posterFile.type];
          var path = crypto.randomUUID() + extension;
          var upload = await sb.storage.from("tournament-posters").upload(path, posterFile, { contentType: posterFile.type, upsert: false });
          if (upload.error) throw upload.error;
          uploadedPath = path;
        }
        var r = await sb.rpc("admin_save_tournament_listing_v3", {
          p_id: editing ? editing.id : null, p_title: t, p_start_date: startDate.value, p_end_date: endDate.value || null,
          p_venue: v, p_region: region.value, p_level: level.value || null, p_organizer: organizer.value.trim() || null,
          p_days: dayList, p_reg_start: regStart.value || null, p_reg_end: regEnd.value || null,
          p_fee: fee.value.trim() || null, p_summary: summary.value.trim() || null, p_is_published: published.checked,
          p_poster_path: uploadedPath || posterPath,
        });
        if (r.error) throw r.error;
        var previousPath = editing && editing.poster_path;
        var savedPath = uploadedPath || posterPath;
        uploadedPath = null; clearPreview();
        // 저장에 성공한 뒤 교체한 예전 파일만 정리한다. 실패하면 새 파일로 재시도할 수 있다.
        if (previousPath && previousPath !== savedPath) {
          try { await sb.storage.from("tournament-posters").remove([previousPath]); } catch (_) { /* 대회 저장은 완료됐으므로 파일 정리 실패로 재등록하지 않는다. */ }
        }
        await renderTournaments(content);
      } catch (error) {
        feedback.appendChild(message(tournamentSaveMessage(error) + " 입력 내용과 선택한 포스터는 유지돼요."));
        if (error && error.code) feedback.appendChild(el("details", {class:"tl-error-details"},[el("summary",{text:"오류 코드 확인"}),el("code",{text:String(error.code)})]));
      } finally { save.disabled = !serverReady; form.inert = false; }
    }

    list.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var results = await Promise.all([sb.rpc("admin_get_tournament_listings", { p_limit: 200 }), checkServer()]);
    var result = results[0];
    list.textContent = "";
    if (result.error) { historySource.textContent = ""; historySource.appendChild(el("option", { value: "", text: "기록을 불러오지 못했어요. 대회 메뉴를 다시 열어 주세요." })); list.appendChild(message(friendly(result.error))); return; }
    var items = result.data || [];
    function refreshHistoryRecords() {
      var selected = historySource.value ? historyRecords[Number(historySource.value)] : null;
      historyRecords = window.TournamentHistory.records(items); historySource.textContent = "";
      historySource.appendChild(el("option", { value: "", text: historyRecords.length ? "가져올 대회와 날짜를 선택해 주세요" : "가져올 급수·나이대 기록이 없어요" }));
      historyRecords.forEach(function (record, index) {
        historySource.appendChild(el("option", { value: String(index), text: record.date + " · " + record.title + " · " + record.groups.length + "행" }));
        if (selected && record.listingId === selected.listingId && record.date === selected.date) historySource.value = String(index);
      });
      historySource.disabled = !historyRecords.length; showHistory();
    }
    refreshHistoryRecords();
    var card = el("div", { class: "card" }, [el("h2", { text: "등록된 대회" })]);
    deleteNote = el("p", { class: "sub" }); deleteRetry = el("button", { type: "button", class: "ghost small", text: "삭제 기능 다시 확인", onclick: checkServer });
    var deleteFeedback = el("div", { role: "status" }), empty = el("p", { class: "sub", text: "등록된 대회가 없어요.", hidden: !!items.length });
    card.appendChild(el("p", { class: "sub", text: "마지막 대회일 다음 날 0시(한국 시간)부터 종료로 표시되고 앱 조회에서 제외돼요. 관리자에는 삭제하기 전까지 남아요." }));
    card.appendChild(deleteNote); card.appendChild(deleteRetry); card.appendChild(deleteFeedback); card.appendChild(empty);
    items.forEach(function (t) {
      var st = tlStatus(t);
      var toggle = st[0] === "ended" ? null : el("button", { type: "button", class: t.is_published ? "danger" : "", text: t.is_published ? "숨기기" : "앱에 표시", onclick: async function () {
        if (!window.confirm("'" + t.title + "' 대회를 " + (t.is_published ? "숨길까요?\n앱에서 더 이상 보이지 않아요." : "앱에 표시할까요?"))) return;
        toggle.disabled = true;
        var r = await sb.rpc("admin_set_tournament_listing_published", { p_id: t.id, p_published: !t.is_published });
        if (r.error) { toggle.disabled = false; list.insertBefore(message(friendly(r.error)), list.firstChild); return; }
        renderTournaments(content);
      } });
      var meta = [t.venue + " (" + t.region + ")", window.TournamentOptions.scopeLabels(t).join(" · "), (t.days || []).length ? (t.days.length + "일 종목 입력됨") : null, t.reg_end ? "접수 마감 " + t.reg_end : null].filter(Boolean).join(" · ");
      var remove = el("button", { type: "button", class: "ghost tl-delete-listing", text: "삭제", "aria-label": t.title + " 대회 삭제", onclick: async function () {
        if (!deleteReady || deleteBusy || form.inert) return;
        if (!window.confirm("이 대회 정보를 영구 삭제할까요?\n\n대회명: " + t.title + "\n일정: " + tlDays(t) + "\n\n설명과 날짜별 참가 항목이 함께 삭제되고 앱에서 더 이상 조회할 수 없어요. 삭제 후 되돌릴 수 없어요.")) return;
        deleteBusy = true; syncDeleteState(); form.inert = true; card.inert = true; deleteFeedback.textContent = "";
        try {
          var deleted = await sb.rpc("admin_delete_tournament_listing", { p_id: t.id });
          if (deleted.error) throw deleted.error;
          items = items.filter(function (item) { return item.id !== t.id; }); entry.remove(); empty.hidden = !!items.length;
          if (editing && editing.id === t.id) loadForm(null);
          refreshHistoryRecords();
          deleteFeedback.appendChild(message("'" + t.title + "' 대회 정보를 삭제했어요.", "info"));
          var deletedPoster = deleted.data && deleted.data.poster_path;
          if (deletedPoster) {
            try {
              var cleanup = await sb.storage.from("tournament-posters").remove([deletedPoster]);
              if (cleanup.error) throw cleanup.error;
            } catch (_) { deleteFeedback.appendChild(el("div", { class: "msg warn", role: "alert", text: "대회 정보는 삭제됐지만 포스터 파일 정리는 완료하지 못했어요." })); }
          }
        } catch (error) {
          var code = String(error && error.code || ""), detail = String(error && error.message || "");
          if (code === "PGRST202" || code === "42883" || /Could not find the function|schema cache/i.test(detail)) {
            deleteReady = false; deleteFeedback.appendChild(message("삭제 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 다시 확인해 주세요."));
          } else if (code === "P0002") deleteFeedback.appendChild(message("이미 삭제됐거나 찾을 수 없는 대회예요. 대회 메뉴를 다시 열어 최신 목록을 확인해 주세요."));
          else deleteFeedback.appendChild(message(tournamentSaveMessage(error) + " 대회 정보와 작성 중인 내용은 유지돼요."));
        } finally { deleteBusy = false; form.inert = false; card.inert = false; syncDeleteState(); }
      } });
      deleteButtons.push(remove);
      var entry = el("div", { class: "tl-registered-entry", "data-listing-id": t.id, style: "border-top:1px solid var(--line);padding:12px 0" }, [
        el("div", { class: "row" }, [el("span", { class: "chip " + st[0], text: st[1] }), el("b", { text: t.title })]),
        el("p", { class: "sub", style: "margin:4px 0", text: tlDays(t) + " · " + meta }),
        el("div", { class: "row" }, [el("button", { type: "button", class: "ghost", text: "수정", onclick: function () { loadForm(t); form.scrollIntoView({ behavior: "smooth", block: "start" }); } }), toggle, remove]),
      ]);
      card.appendChild(entry);
    });
    syncDeleteState();
    list.appendChild(card);
  }

  // ---- 광고 켜기·끄기(2026-12-03). 서버 함수 admin_get_ad_settings / admin_set_ad_placement를 쓴다.
  // 앱은 켤 때와 1시간마다 꺼진 자리를 읽으므로 최대 1시간 안에 반영된다. 행이 없는 자리는 켜진 것이다.
  // 키는 앱의 AdPlacement(lib/data/model/ad_placement.dart)와 같아야 한다 — 새 광고 자리를 만들면 양쪽에 함께 추가한다.
  var AD_PLACEMENTS = [
    { group: "홈 (비로그인 둘러보기 홈 포함)", items: [
      ["home_after_clubs", "내 동호회 아래 (배너)"], ["home_after_tournament", "다가오는 대회 아래 (배너)"], ["home_after_news", "뉴스 아래 (배너)"],
      ["home_feed", "피드 안 (카드형 네이티브)"], ["home_feed_short", "피드가 적을 때 맨 아래 (한 줄형)"] ] },
    { group: "목록 · 탭 · 상세", items: [
      ["news_list", "배드민턴 뉴스 전체 목록 (5개마다 한 줄형)"], ["tournament_list", "대회 일정 목록 (5개마다 한 줄형)"], ["tournament_detail", "대회 일정 상세"],
      ["schedule_tab", "일정 탭 맨 아래"], ["match_tab", "경기 탭 맨 아래"], ["records_tab", "기록 탭 맨 아래"], ["mypage", "마이페이지 맨 아래"],
      ["notification_inbox", "알림함"], ["health_detail", "오늘의 활동"], ["post_detail", "게시글 상세 댓글 아래 (카드형)"], ["match_room_comments", "경기방(경기 상세) 댓글 아래 (카드형)"] ] },
    { group: "미니게임", items: [["minigame", "미니게임 전체 (끄면 아래 셋이 모두 꺼져요)"], ["minigame_list", "미니게임 목록 맨 아래 (한 줄형)"], ["minigame_tool", "미니게임 도구 맨 아래 — 룰렛·사다리·동전·뽑기·팀 나누기 (한 줄형)"], ["minigame_result", "미니게임 결과 맨 아래 (한 줄형)"]] },
    { group: "레슨", items: [
      ["lesson_home", "레슨 홈"], ["lesson_history", "레슨 기록"], ["lesson_recommendation", "다음 레슨 추천"], ["lesson_room_list", "레슨방 목록"], ["lesson_room_detail", "레슨방 상세"],
      ["lesson_coach_note_home", "코치 노트 홈"], ["lesson_coach_note_lessons", "작성할 수업 전체보기"], ["lesson_received_notes", "받은 코치 노트 목록"],
      ["lesson_received_note_detail", "받은 코치 노트 상세"], ["lesson_journal_detail", "레슨 일지 상세"] ] },
    { group: "대진", items: [
      ["tournament_bracket", "토너먼트 대진표"], ["court_board", "코트 보드"], ["match_room_detail", "매치룸 상세"],
      ["match_all_tab", "랜덤 대진·팀 대항전 \"전체\" 표"], ["team_internal_table", "팀 내 경기 표"] ] },
  ];

  async function renderAds(content) {
    content.textContent = "";
    content.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var result = await sb.rpc("admin_get_ad_settings");
    content.textContent = "";
    if (result.error) { content.appendChild(message(friendly(result.error))); return; }
    var enabled = {};
    (result.data || []).forEach(function (row) { enabled[row.key] = row.enabled; });
    function isOn(key) { return enabled[key] !== false; }
    var feedback = el("div");
    var rows = [];

    async function change(key, label, box, wanted) {
      feedback.textContent = "";
      box.disabled = true;
      var r = await sb.rpc("admin_set_ad_placement", { p_key: key, p_enabled: wanted });
      box.disabled = false;
      if (r.error) { box.checked = !wanted; feedback.appendChild(message(friendly(r.error))); return false; }
      enabled[key] = wanted;
      feedback.appendChild(message("'" + label + "' 광고를 " + (wanted ? "켰어요" : "껐어요") + ". 앱에는 최대 1시간 안에 반영돼요.", true));
      sync();
      return true;
    }
    function toggleRow(key, label) {
      var box = el("input", { type: "checkbox", id: "ad-" + key });
      box.checked = isOn(key);
      box.addEventListener("change", function () { change(key, label, box, box.checked); });
      var note = el("span", { class: "sub", style: "margin-left:8px" });
      rows.push({ key: key, box: box, note: note });
      return el("div", { class: "row", style: "border-top:1px solid var(--line);padding:10px 0;align-items:center" }, [
        box, el("label", { for: "ad-" + key, style: "margin:0;color:inherit;flex:1", text: label }), note,
        el("code", { style: "color:var(--muted,#888);font-size:12px", text: key }),
      ]);
    }
    function sync() {
      var allOff = enabled.all === false;
      rows.forEach(function (r) {
        r.note.textContent = allOff ? "전체 끄기로 꺼짐" : (isOn(r.key) ? "" : "꺼짐");
        r.box.style.opacity = allOff ? "0.5" : "1";
      });
      allBox.checked = !allOff;
    }

    var allBox = el("input", { type: "checkbox", id: "ad-all" });
    allBox.addEventListener("change", function () {
      var wanted = allBox.checked;
      var text = wanted ? "모든 광고를 다시 켤까요?\n(자리별로 꺼 둔 것은 그대로 꺼져 있어요)" : "모든 광고를 한 번에 끌까요?\n앱에서 광고가 전부 사라져요.";
      if (!window.confirm(text)) { allBox.checked = !wanted; return; }
      change("all", "전체", allBox, wanted);
    });
    content.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "광고 켜기·끄기" }),
      el("p", { class: "sub", text: "화면별로 광고를 켜고 꺼요. 앱을 새로 올리지 않아도 앱을 켤 때와 1시간마다 반영돼요. 서버에서 못 읽으면 모두 켜진 상태로 동작해요." }),
      el("div", { class: "row", style: "align-items:center;margin-top:8px" }, [allBox, el("label", { for: "ad-all", style: "margin:0;color:inherit", text: "광고 전체 켜기 (끄면 모든 광고가 사라져요)" })]),
      feedback,
    ]));
    AD_PLACEMENTS.forEach(function (g) {
      var card = el("div", { class: "card" }, [el("h2", { text: g.group })]);
      g.items.forEach(function (item) { card.appendChild(toggleRow(item[0], item[1])); });
      content.appendChild(card);
    });
    sync();

    // 광고 간격(2026-12-03): 목록 안에서 "몇 개마다" 광고를 넣을지. 비우거나 '기본값'을 누르면 기본값으로 돌아간다.
    var ivResult = await sb.rpc("admin_get_ad_intervals");
    var ivCard = el("div", { class: "card" }, [el("h2", { text: "광고 간격" }), el("p", { class: "sub", text: "목록 안에 광고를 넣는 간격이에요. 숫자가 작을수록 광고가 자주 나와요(1~50). 앱을 켤 때와 1시간마다 반영돼요." })]);
    if (ivResult.error) ivCard.appendChild(message(friendly(ivResult.error)));
    else {
      var saved = ivResult.data || {};
      AD_INTERVALS.forEach(function (item) {
        var input = el("input", { type: "number", min: "1", max: "50", style: "width:90px", placeholder: String(item[2]) });
        if (saved[item[0]] != null) input.value = String(saved[item[0]]);
        var note = el("span", { class: "sub", text: saved[item[0]] != null ? "" : "기본값 " + item[2] });
        var fb = el("span", { class: "sub" });
        async function write(value) {
          fb.textContent = "";
          var r = await sb.rpc("admin_set_ad_interval", { p_key: item[0], p_every: value });
          if (r.error) { fb.textContent = friendly(r.error); return; }
          note.textContent = value == null ? "기본값 " + item[2] : "";
          fb.textContent = "저장했어요";
        }
        ivCard.appendChild(el("div", { class: "row", style: "border-top:1px solid var(--line);padding:10px 0;align-items:center" }, [
          el("span", { style: "flex:1;min-width:200px", text: item[1] }), input, note,
          el("button", { type: "button", class: "small", text: "저장", onclick: function () {
            var v = input.value.trim() === "" ? null : Number(input.value);
            if (v !== null && (!(v >= 1 && v <= 50) || Math.floor(v) !== v)) { fb.textContent = "1~50 사이 숫자를 넣어 주세요."; return; }
            write(v);
          } }),
          el("button", { type: "button", class: "ghost small", text: "기본값", onclick: function () { input.value = ""; write(null); } }), fb,
        ]));
      });
    }
    content.appendChild(ivCard);
  }
  var AD_INTERVALS = [
    ["home_feed_first", "홈 피드: 첫 광고 (글 몇 개 뒤)", 3], ["home_feed_every", "홈 피드: 첫 광고 뒤로 몇 개마다", 5],
    ["news_list_every", "뉴스 전체 목록: 기사 몇 개마다", 5], ["tournament_list_every", "대회 일정 목록: 대회 몇 개마다", 5],
  ];

  // ---- 심사관 로그인(2026-12-03). 서버 함수 admin_get_reviewer_login / admin_set_reviewer_login / admin_revoke_reviewer_sessions를 쓴다.
  async function renderReviewer(content) {
    content.textContent = "";
    content.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var result = await sb.rpc("admin_get_reviewer_login");
    content.textContent = "";
    if (result.error) { content.appendChild(message(friendly(result.error))); return; }
    var info = result.data || {};
    var sw = info.switch; // true / false / null(아직 정하지 않음 → 서버 비밀 설정을 따른다)
    var feedback = el("div");
    var statusChip = el("span", { class: "chip " + (sw === true ? "live" : sw === false ? "hidden" : "warn"), text: sw === true ? "켜짐" : sw === false ? "꺼짐" : "미설정 (서버 비밀 설정을 따라요)" });
    var toggle = el("button", { type: "button", class: sw === true ? "danger" : "", text: sw === true ? "끄기" : "켜기", onclick: async function () {
      var next = sw !== true;
      if (!window.confirm(next ? "심사관 로그인을 켤까요?\n스토어 심사관이 로고 5번 탭으로 로그인할 수 있게 돼요." : "심사관 로그인을 끌까요?\n새 로그인이 막히고 앱의 숨은 로그인 창도 사라져요.\n(이미 로그인한 기기는 아래 '로그인 끊기'로 끊어요)")) return;
      toggle.disabled = true;
      var r = await sb.rpc("admin_set_reviewer_login", { p_enabled: next });
      if (r.error) { toggle.disabled = false; feedback.textContent = ""; feedback.appendChild(message(friendly(r.error))); return; }
      renderReviewer(content);
    } });
    var revoke = el("button", { type: "button", class: "danger", text: "심사 기기 로그인 끊기", onclick: async function () {
      if (!window.confirm("이미 로그인한 심사 기기를 모두 끊을까요?\n심사 계정이 정지되고 세션이 지워져요. 스위치를 켜고 심사관이 다시 로그인하면 풀려요.")) return;
      revoke.disabled = true;
      var r = await sb.rpc("admin_revoke_reviewer_sessions");
      revoke.disabled = false;
      feedback.textContent = "";
      if (r.error) { feedback.appendChild(message(friendly(r.error))); return; }
      feedback.appendChild(message("심사 계정 " + r.data + "개의 로그인을 끊었어요.", true));
    } });
    content.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "스토어 심사관 로그인" }),
      el("p", { class: "sub", text: "앱 로그인 화면에서 로고를 5번 누르면 열리는 숨은 로그인 창이에요. 심사 기간에만 켜 두고 평소에는 꺼 두세요." }),
      el("div", { class: "row", style: "margin:12px 0" }, [el("span", { text: "현재 상태" }), statusChip, toggle]),
      el("p", { class: "sub", text: "마지막 로그인 성공: " + formatDate(info.last_success_at) + " · 최근 1시간 실패: " + (info.failures_1h || 0) + "회" }),
      el("p", { class: "sub", text: "끄면 서버가 새 로그인을 거절하고, 앱의 숨은 로그인 창도 보이지 않아요(이 기능이 들어간 앱 버전부터). 서버 스위치는 바로 적용돼요." }),
      feedback,
    ]));
    content.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "이미 로그인한 기기" }),
      el("p", { class: "sub", text: "스위치를 꺼도 이미 로그인한 심사 기기는 남아 있어요. 심사가 끝났거나 이상한 로그인이 보이면 끊어 주세요." }),
      el("div", { class: "row" }, [revoke]),
    ]));
  }

  // ---- 알림 문구·끄기(2026-12-03). 서버 함수 admin_get_notification_kinds / admin_set_notification_kind를 쓴다.
  var NK_CATEGORIES = [["club", "동호회"], ["match", "경기"], ["fee", "회비·정산"], ["lesson", "레슨"], ["personal", "개인 일정"], ["news", "소식·리포트"], ["etc", "운영"]];
  function nkRender(template, k) {
    var map = { "{title}": k.sample_title || "(원래 제목)", "{body}": k.sample_body || "(원래 본문)", "{actor}": "(이름)", "{club}": "(동호회 이름)", "{room}": "(레슨방 이름)" };
    return Object.keys(map).reduce(function (text, token) { return text.split(token).join(map[token]); }, template);
  }
  function nkBlock(k) {
    var enabledBox = el("input", { type: "checkbox", id: "nk-" + k.kind });
    enabledBox.checked = k.enabled; enabledBox.disabled = !!k.is_important;
    var title = el("input", { type: "text", maxlength: "100", placeholder: "비우면 원래 제목이 나가요" });
    var body = el("textarea", { maxlength: "300", rows: "3", placeholder: "비우면 원래 본문이 나가요" });
    title.value = k.title_override || ""; body.value = k.body_override || "";
    var preview = el("pre");
    var feedback = el("div");
    var summaryChips = el("span", { class: "row", style: "gap:6px" });
    function syncChips() {
      summaryChips.textContent = "";
      if (!enabledBox.checked) summaryChips.appendChild(el("span", { class: "chip hidden", text: "꺼짐" }));
      if (title.value.trim() || body.value.trim()) summaryChips.appendChild(el("span", { class: "chip live", text: "문구 수정됨" }));
      if (k.is_important) summaryChips.appendChild(el("span", { class: "chip warn", text: "중요" }));
      if (k.is_scheduled) summaryChips.appendChild(el("span", { class: "chip", text: "예약 발송" }));
    }
    function syncPreview() {
      var t = title.value.trim(), b = body.value.trim();
      if (!t && !b) {
        preview.textContent = k.sample_title ? "원래 문구(최근 예시)\n" + k.sample_title + (k.sample_body ? "\n" + k.sample_body : "") : "원래 문구가 나가요. 아직 나간 알림이 없어 예시가 없어요.";
      } else {
        preview.textContent = "미리보기(최근 예시 기준)\n" + (t ? nkRender(t, k) : (k.sample_title || "(원래 제목)")) + "\n" + (b ? nkRender(b, k) : (k.sample_body || "(원래 본문)"));
      }
      syncChips();
    }
    [title, body].forEach(function (n) { n.addEventListener("input", syncPreview); });
    enabledBox.addEventListener("change", syncChips);
    async function save(clear) {
      feedback.textContent = "";
      if (clear) { title.value = ""; body.value = ""; syncPreview(); }
      saveBtn.disabled = true;
      var r = await sb.rpc("admin_set_notification_kind", { p_kind: k.kind, p_enabled: enabledBox.checked, p_title_override: title.value, p_body_override: body.value });
      saveBtn.disabled = false;
      if (r.error) { feedback.appendChild(message(friendly(r.error))); return; }
      feedback.appendChild(message("저장했어요. 다음 알림부터 적용돼요.", true));
    }
    var saveBtn = el("button", { type: "button", text: "저장", onclick: function () { save(false); } });
    var resetBtn = el("button", { type: "button", class: "ghost", text: "원래 문구로", onclick: function () { save(true); } });
    syncPreview();
    return el("details", { class: "nk" }, [
      el("summary", {}, [el("b", { text: k.label }), el("code", { class: "sub", text: " " + k.kind + " " }), summaryChips]),
      el("div", { style: "padding:8px 0 4px" }, [
        el("div", { class: "row" }, [enabledBox, el("label", { for: "nk-" + k.kind, style: "margin:0;color:inherit", text: k.is_important ? "이 알림 보내기 (중요 알림은 끌 수 없어요)" : "이 알림 보내기 (끄면 알림함에도 안 만들어져요)" })]),
        el("label", { text: "제목" }), title, el("label", { text: "본문" }), body,
        el("p", { class: "sub", text: "자리표시: {title} 원래 제목 · {body} 원래 본문 · {actor} 한 사람 이름 · {club} 동호회 이름 · {room} 레슨방 이름. 이름·날짜가 들어 있는 알림은 {title}·{body}를 같이 써야 그 값이 남아요." }),
        preview, feedback,
        el("div", { class: "row", style: "margin-top:8px" }, [saveBtn, resetBtn]),
      ]),
    ]);
  }

  async function renderNotificationKinds(content) {
    content.textContent = "";
    content.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var result = await sb.rpc("admin_get_notification_kinds");
    content.textContent = "";
    if (result.error) { content.appendChild(message(friendly(result.error))); return; }
    var kinds = result.data || [];
    content.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "알림 문구와 끄기" }),
      el("p", { class: "sub", text: "알림 종류마다 켜고 끄거나 문구를 바꿀 수 있어요. 바꾼 문구는 그 뒤에 나가는 알림부터 적용돼요(이미 나간 알림은 그대로). 새 알림 종류를 만드는 건 서버 작업이 필요해요." }),
    ]));
    NK_CATEGORIES.forEach(function (c) {
      var list = kinds.filter(function (k) { return k.category === c[0]; });
      if (!list.length) return;
      var card = el("div", { class: "card" }, [el("h2", { text: c[1] + " (" + list.length + ")" })]);
      list.forEach(function (k) { card.appendChild(nkBlock(k)); });
      content.appendChild(card);
    });
  }

  // ---- 운영자 수동 알림 발송(2026-12-03). 서버 함수 admin_notification_audience_count / admin_send_notification / admin_get_notification_log를 쓴다.
  var AUDIENCES = { all: "전체 회원", club: "특정 동호회 회원", members: "특정 회원" };
  async function renderNotificationSend(content) {
    content.textContent = "";
    var audience = "all", club = null, members = [];
    var audSelect = el("select", {}, Object.keys(AUDIENCES).map(function (key) { return el("option", { value: key, text: AUDIENCES[key] }); }));
    var pickHolder = el("div");
    var title = el("input", { type: "text", maxlength: "60", placeholder: "알림 제목 (60자 이내)" });
    var body = el("textarea", { maxlength: "200", rows: "4", placeholder: "알림 내용 (200자 이내, 비워도 돼요)" });
    var feedback = el("div");
    var countText = el("p", { class: "sub" });
    var pvTitle = el("p", { class: "pv-title" }), pvBody = el("p", { class: "pv-body" });
    var preview = el("div", { class: "notice-preview" }, [pvTitle, pvBody]);
    function syncPreview() { pvTitle.textContent = title.value || "제목이 여기에 보여요"; pvBody.textContent = body.value || ""; }
    title.addEventListener("input", syncPreview); body.addEventListener("input", syncPreview); syncPreview();

    function searchPicker(placeholder, rpcName, label, onPick) {
      var q = el("input", { type: "text", placeholder: placeholder });
      var results = el("div");
      var go = el("button", { type: "button", class: "ghost", text: "검색", onclick: async function () {
        results.textContent = "";
        var r = await sb.rpc(rpcName, { p_query: q.value, p_limit: 8, p_offset: 0 });
        if (r.error) { results.appendChild(message(friendly(r.error))); return; }
        var items = (r.data && r.data.items) || [];
        if (!items.length) results.appendChild(el("p", { class: "sub", text: "검색 결과가 없어요." }));
        items.forEach(function (item) {
          results.appendChild(el("div", { class: "row", style: "padding:4px 0" }, [el("span", { text: label(item) }), el("button", { type: "button", class: "ghost small", text: "선택", onclick: function () { onPick(item); results.textContent = ""; } })]));
        });
      } });
      return el("div", {}, [el("div", { class: "row" }, [q, go]), results]);
    }
    function renderPick() {
      pickHolder.textContent = ""; countText.textContent = "";
      if (audience === "club") {
        pickHolder.appendChild(el("label", { text: "동호회" }));
        pickHolder.appendChild(el("p", { text: club ? "선택: " + club.name : "아직 고르지 않았어요." }));
        pickHolder.appendChild(searchPicker("동호회 이름 검색", "admin_list_clubs", function (c) { return c.name + (c.region ? " · " + c.region : ""); }, function (c) { club = c; renderPick(); }));
      } else if (audience === "members") {
        pickHolder.appendChild(el("label", { text: "회원 (최대 200명)" }));
        var chosen = el("div", { class: "row" }, members.length ? members.map(function (m) {
          return el("span", { class: "chip" }, [document.createTextNode(m.name + " "), el("a", { href: "#", text: "✕", onclick: function (e) { e.preventDefault(); members = members.filter(function (x) { return x.id !== m.id; }); renderPick(); } })]);
        }) : [el("span", { class: "sub", text: "아직 고르지 않았어요." })]);
        pickHolder.appendChild(chosen);
        pickHolder.appendChild(searchPicker("이름·닉네임 검색", "admin_list_members", function (m) { return m.name + (m.nickname ? " (" + m.nickname + ")" : ""); }, function (m) { if (!members.some(function (x) { return x.id === m.id; })) members.push({ id: m.id, name: m.name }); renderPick(); }));
      }
    }
    audSelect.addEventListener("change", function () { audience = audSelect.value; renderPick(); });
    function args() { return { p_audience: audience, p_club_id: audience === "club" && club ? club.id : null, p_member_ids: audience === "members" ? members.map(function (m) { return m.id; }) : null }; }
    function check() {
      if (audience === "club" && !club) return "동호회를 골라 주세요.";
      if (audience === "members" && !members.length) return "회원을 한 명 이상 골라 주세요.";
      return "";
    }
    var countBtn = el("button", { type: "button", class: "ghost", text: "받는 사람 수 확인", onclick: async function () {
      feedback.textContent = ""; var bad = check(); if (bad) { feedback.appendChild(message(bad)); return; }
      var r = await sb.rpc("admin_notification_audience_count", args());
      if (r.error) { feedback.appendChild(message(friendly(r.error))); return; }
      countText.textContent = "받는 사람: " + r.data + "명";
    } });
    var sendBtn = el("button", { type: "button", text: "보내기", onclick: async function () {
      feedback.textContent = ""; var bad = check(); if (bad) { feedback.appendChild(message(bad)); return; }
      if (!title.value.trim()) { feedback.appendChild(message("제목을 입력해 주세요.")); return; }
      var c = await sb.rpc("admin_notification_audience_count", args());
      if (c.error) { feedback.appendChild(message(friendly(c.error))); return; }
      if (!c.data) { feedback.appendChild(message("받는 사람이 없어요.")); return; }
      if (!window.confirm(AUDIENCES[audience] + (club ? " (" + club.name + ")" : "") + " " + c.data + "명에게 보낼까요?\n\n" + title.value.trim() + "\n" + body.value.trim() + "\n\n보낸 알림은 취소할 수 없어요.")) return;
      sendBtn.disabled = true;
      var payload = args(); payload.p_title = title.value; payload.p_body = body.value;
      var r = await sb.rpc("admin_send_notification", payload);
      if (r.error) { sendBtn.disabled = false; feedback.appendChild(message(friendly(r.error))); return; }
      renderNotificationSend(content);
    } });
    content.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "알림 직접 보내기" }),
      el("p", { class: "sub", text: "앱의 알림함 '운영' 묶음에 들어가고, 푸시는 회원의 알림 설정(운영 묶음)에 따라 가요. 보낸 알림은 취소할 수 없으니 미리보기를 확인해 주세요." }),
      el("label", { text: "받는 사람" }), audSelect, pickHolder, countText,
      el("label", { text: "제목" }), title, el("label", { text: "내용" }), body,
      el("label", { text: "알림 모양 (미리보기)" }), preview, feedback,
      el("div", { class: "row", style: "margin-top:12px" }, [countBtn, sendBtn]),
    ]));
    renderPick();

    var logCard = el("div", { class: "card" }, [el("h2", { text: "보낸 기록" }), el("p", { class: "sub", text: "불러오는 중…" })]);
    content.appendChild(logCard);
    var log = await sb.rpc("admin_get_notification_log", { p_limit: 30 });
    logCard.textContent = ""; logCard.appendChild(el("h2", { text: "보낸 기록" }));
    if (log.error) { logCard.appendChild(message(friendly(log.error))); return; }
    if (!(log.data || []).length) logCard.appendChild(el("p", { class: "sub", text: "보낸 알림이 아직 없어요." }));
    (log.data || []).forEach(function (l) {
      logCard.appendChild(el("div", { style: "border-top:1px solid var(--line);padding:10px 0" }, [
        el("div", { class: "row" }, [el("b", { text: l.title }), el("span", { class: "chip", text: (AUDIENCES[l.audience] || l.audience) + (l.club_name ? " · " + l.club_name : "") + " · " + l.recipient_count + "명" })]),
        l.body ? el("p", { class: "sub", style: "margin:4px 0", text: l.body }) : null,
        el("p", { class: "sub", style: "margin:0", text: formatDate(l.created_at) }),
      ]));
    });
  }

  // ---- 뉴스(2026-12-03): 제외 키워드·제외 매체·기사별 숨김. 서버 함수 admin_get_news_filters / admin_add_news_filter / admin_delete_news_filter /
  // admin_get_news_articles / admin_set_news_article_hidden를 쓴다. 규칙은 앱이 뉴스를 읽을 때 적용돼 이미 저장된 기사에도 바로 반영된다.
  async function renderNews(content) {
    content.textContent = "";
    content.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var res = await Promise.all([sb.rpc("admin_get_news_filters"), sb.rpc("admin_get_news_articles", { p_limit: 60 })]);
    content.textContent = "";
    var filters = res[0], articles = res[1];
    function filterCard(kind, title, hint, placeholder) {
      var card = el("div", { class: "card" }, [el("h2", { text: title }), el("p", { class: "sub", text: hint })]);
      var input = el("input", { type: "text", maxlength: "40", placeholder: placeholder });
      var fb = el("div");
      card.appendChild(el("div", { class: "row" }, [input, el("button", { type: "button", text: "추가", onclick: async function () {
        fb.textContent = "";
        if (!input.value.trim()) { fb.appendChild(message("내용을 입력해 주세요.")); return; }
        var r = await sb.rpc("admin_add_news_filter", { p_kind: kind, p_value: input.value });
        if (r.error) { fb.appendChild(message(friendly(r.error))); return; }
        renderNews(content);
      } })]));
      card.appendChild(fb);
      if (filters.error) { card.appendChild(message(friendly(filters.error))); return card; }
      var list = (filters.data || []).filter(function (f) { return f.kind === kind; });
      if (!list.length) card.appendChild(el("p", { class: "sub", text: "아직 없어요." }));
      list.forEach(function (f) {
        card.appendChild(el("div", { class: "row", style: "border-top:1px solid var(--line);padding:8px 0;align-items:center" }, [
          el("span", { style: "flex:1", text: f.value }),
          el("button", { type: "button", class: "ghost small", text: "지우기", onclick: async function () {
            var r = await sb.rpc("admin_delete_news_filter", { p_id: f.id });
            if (r.error) { fb.appendChild(message(friendly(r.error))); return; }
            renderNews(content);
          } }),
        ]));
      });
      return card;
    }
    content.appendChild(filterCard("keyword", "제외 키워드", "제목이나 요약에 이 말이 들어 있으면 앱 뉴스에서 빼요. (% _ , ( ) * 는 쓸 수 없어요)", "예: 도박"));
    content.appendChild(filterCard("source", "제외 매체", "언론사 이름에 이 말이 들어 있으면 앱 뉴스에서 빼요.", "예: ○○일보"));
    var card = el("div", { class: "card" }, [el("h2", { text: "저장된 기사" }), el("p", { class: "sub", text: "최근 기사예요. '숨기기'를 누르면 그 기사만 앱에서 빠져요." })]);
    if (articles.error) card.appendChild(message(friendly(articles.error)));
    else if (!(articles.data || []).length) card.appendChild(el("p", { class: "sub", text: "저장된 기사가 없어요." }));
    (articles.data || []).forEach(function (a) {
      var btn = el("button", { type: "button", class: a.hidden ? "ghost small" : "small danger", text: a.hidden ? "다시 보이기" : "숨기기", onclick: async function () {
        btn.disabled = true;
        var r = await sb.rpc("admin_set_news_article_hidden", { p_id: a.id, p_hidden: !a.hidden });
        if (r.error) { btn.disabled = false; card.insertBefore(message(friendly(r.error)), card.firstChild); return; }
        renderNews(content);
      } });
      card.appendChild(el("div", { class: "row", style: "border-top:1px solid var(--line);padding:10px 0;align-items:center" }, [
        el("div", { style: "flex:1;min-width:220px" }, [el("div", {}, [a.hidden ? el("span", { class: "chip hidden", text: "숨김" }) : null, el("span", { text: " " + a.headline })]), el("div", { class: "sub", text: (a.source || "-") + " · " + formatDate(a.published_at) })]),
        btn,
      ]));
    });
    content.appendChild(card);
  }

  // ---- 앱 상태(2026-12-03): 점검 스위치·최소/권장 버전·홈 소식 카드. 서버 함수 admin_get_app_status / admin_set_maintenance /
  // admin_set_version_policy / admin_save_home_card / admin_end_home_card를 쓴다. 앱은 켤 때와 돌아올 때 읽는다.
  async function renderAppStatus(content) {
    content.textContent = "";
    content.appendChild(el("p", { class: "sub", text: "불러오는 중…" }));
    var result = await sb.rpc("admin_get_app_status");
    content.textContent = "";
    if (result.error) { content.appendChild(message(friendly(result.error))); return; }
    var st = result.data || {};
    var m = st.maintenance || { enabled: false };
    var mntLive = m.enabled && (!m.ends_at || new Date(m.ends_at).getTime() > Date.now());

    // 1) 점검 스위치
    var mFeedback = el("div");
    var mMsg = el("textarea", { id: "maintenance-message", maxlength: "120", rows: "2", placeholder: "앱에 보일 안내 (120자 이내, 비우면 기본 문구)" });
    mMsg.value = m.message || "";
    var mEnds = el("input", { type: "datetime-local", "aria-label": "점검 종료 예정", value: m.ends_at ? kstInput(m.ends_at) : "" });
    var mCopy = noticeCopyHelper({ label: "점검 화면", channel: "maintenance", body: mMsg, end: mEnds });
    var mToggle = el("button", { type: "button", class: mntLive ? "" : "danger", text: mntLive ? "점검 끝내기" : "점검 시작", onclick: async function () {
      mFeedback.textContent = "";
      var turnOn = !mntLive;
      var ends = kstIso(mEnds.value);
      if (turnOn && !window.confirm("점검을 시작할까요?\n앱을 켜는 모든 사용자에게 점검 화면이 떠서 앱을 쓸 수 없어요." + (ends ? "\n종료 예정: " + kstLabel(ends) + " (이 시각이 지나면 저절로 풀려요)" : "\n종료 시각을 넣지 않으면 '점검 끝내기'를 누를 때까지 계속돼요."))) return;
      mToggle.disabled = true;
      var r = await sb.rpc("admin_set_maintenance", { p_enabled: turnOn, p_message: mMsg.value, p_ends_at: turnOn ? ends : null });
      if (r.error) { mToggle.disabled = false; mFeedback.appendChild(message(friendly(r.error))); return; }
      renderAppStatus(content);
    } });
    content.appendChild(el("div", { class: "card" }, [
      el("h2", { text: "점검" }),
      el("div", { class: "row" }, [el("span", { class: "chip " + (mntLive ? "hidden" : "live"), text: mntLive ? "점검 중 — 앱이 막혀 있어요" : "정상 운영" })]),
      el("p", { class: "sub", text: "점검을 시작하면 앱을 켜거나 돌아오는 사용자에게 점검 화면이 떠요. 종료 시각을 넣어 두면 그 시각 뒤에 저절로 풀려서, 끄는 걸 잊어도 안전해요(한국 시간)." }),
      mCopy.node, el("label", { for: "maintenance-message", text: "안내 문구" }), mMsg, el("label", { text: "종료 예정 (비우면 직접 끝낼 때까지)" }), mEnds, mFeedback,
      el("div", { class: "row", style: "margin-top:12px" }, [mToggle]),
    ]));

    // 2) 버전
    var policies = {}; (st.policies || []).forEach(function (p) { policies[p.platform] = p; });
    var vCard = el("div", { class: "card" }, [el("h2", { text: "앱 버전" }), el("p", { class: "sub", text: "최소 버전보다 낮은 앱은 업데이트 화면으로 막혀요(조심해서 쓰세요). 권장 버전보다 낮으면 홈에 '새 버전이 나왔어요' 카드가 떠요. 비우면 그 기준은 없어요. 예: 1.1.0" })]);
    [["android", "안드로이드"], ["ios", "iPhone"]].forEach(function (pl) {
      var p = policies[pl[0]] || {};
      var min = el("input", { type: "text", maxlength: "20", placeholder: "예: 1.0.0", value: p.min_version || "" });
      var rec = el("input", { type: "text", maxlength: "20", placeholder: "예: 1.1.0", value: p.recommended_version || "" });
      var url = el("input", { type: "text", maxlength: "300", placeholder: "https://로 시작하는 스토어 주소", value: p.store_url || "" });
      var fb = el("div");
      vCard.appendChild(el("div", { style: "border-top:1px solid var(--line);padding:12px 0" }, [
        el("b", { text: pl[1] }),
        el("div", { class: "row" }, [el("div", { style: "flex:1;min-width:160px" }, [el("label", { text: "최소 버전 (이보다 낮으면 막음)" }), min]), el("div", { style: "flex:1;min-width:160px" }, [el("label", { text: "권장 버전 (이보다 낮으면 안내)" }), rec])]),
        el("label", { text: "스토어 주소" }), url, fb,
        el("div", { class: "row", style: "margin-top:8px" }, [el("button", { type: "button", text: "저장", onclick: async function () {
          fb.textContent = "";
          if (min.value.trim() && !window.confirm(pl[1] + " " + min.value.trim() + " 미만 앱은 업데이트 전까지 앱을 쓸 수 없게 돼요. 저장할까요?")) return;
          var r = await sb.rpc("admin_set_version_policy", { p_platform: pl[0], p_min: min.value, p_recommended: rec.value, p_store_url: url.value });
          fb.appendChild(r.error ? message(friendly(r.error)) : message("저장했어요.", true));
        } })]),
      ]));
    });
    content.appendChild(vCard);

    // 3) 홈 소식 카드
    var editing = null;
    var cTitle = el("input", { type: "text", maxlength: "40", placeholder: "제목 (40자 이내)" });
    var cBody = el("textarea", { maxlength: "120", rows: "3", placeholder: "내용 (120자 이내, 비워도 돼요)" });
    var cUrl = el("input", { type: "text", maxlength: "300", placeholder: "https://로 시작하는 링크 (선택)" });
    var cBtn = el("input", { type: "text", maxlength: "10", placeholder: "버튼 글자 (선택, 10자 이내, 링크가 있을 때)" });
    var cStart = el("input", { type: "datetime-local" }), cEnd = el("input", { type: "datetime-local" });
    var cGuest = el("input", { type: "checkbox", id: "card-guests" }); cGuest.checked = true;
    var cFeedback = el("div"), cFormTitle = el("h2", { text: "홈 소식 카드 등록" });
    var cSave = el("button", { type: "button", text: "등록", onclick: submitCard });
    var cCancel = el("button", { type: "button", class: "ghost", text: "수정 취소", style: "display:none", onclick: function () { loadCard(null); } });
    var pvT = el("p", { class: "pv-title" }), pvB = el("p", { class: "pv-body" });
    function syncCardPreview() { pvT.textContent = cTitle.value || "제목이 여기에 보여요"; pvB.textContent = cBody.value; }
    [cTitle, cBody].forEach(function (n) { n.addEventListener("input", syncCardPreview); });
    var cCopy = noticeCopyHelper({ label: "홈 소식", channel: "home", title: cTitle, body: cBody, onApply: function () { cFeedback.textContent = ""; syncCardPreview(); } });
    function loadCard(c) {
      editing = c; cTitle.value = c ? c.title : ""; cBody.value = c && c.body ? c.body : ""; cUrl.value = c && c.link_url ? c.link_url : ""; cBtn.value = c && c.button_label ? c.button_label : "";
      cStart.value = c ? kstInput(c.starts_at) : ""; cEnd.value = c && c.ends_at ? kstInput(c.ends_at) : ""; cGuest.checked = c ? !!c.show_to_guests : true;
      cFormTitle.textContent = c ? "홈 소식 카드 수정" : "홈 소식 카드 등록"; cSave.textContent = c ? "수정 저장" : "등록"; cCancel.style.display = c ? "" : "none"; cFeedback.textContent = ""; cCopy.reset(); syncCardPreview();
    }
    async function submitCard() {
      cFeedback.textContent = "";
      if (!cTitle.value.trim()) { cFeedback.appendChild(message("제목을 입력해 주세요.")); return; }
      var s0 = kstIso(cStart.value), e0 = kstIso(cEnd.value);
      if (e0 && new Date(e0).getTime() <= (s0 ? new Date(s0).getTime() : Date.now())) { cFeedback.appendChild(message("표시 종료는 시작보다 뒤여야 해요.")); return; }
      if (!window.confirm((editing ? "이 내용으로 수정할까요?" : "이 소식 카드를 등록할까요?") + "\n\n" + cTitle.value.trim())) return;
      cSave.disabled = true;
      var r = await sb.rpc("admin_save_home_card", { p_id: editing ? editing.id : null, p_title: cTitle.value, p_body: cBody.value, p_link_url: cUrl.value, p_button_label: cBtn.value, p_starts_at: s0, p_ends_at: e0, p_show_to_guests: cGuest.checked });
      cSave.disabled = false;
      if (r.error) { cFeedback.appendChild(message(friendly(r.error))); return; }
      renderAppStatus(content);
    }
    var cardPreview = el("div", { class: "notice-preview" }, [pvT, pvB]);
    content.appendChild(el("div", { class: "card" }, [
      cFormTitle, cCopy.node,
      el("p", { class: "sub", text: "앱 홈 맨 위에 카드로 떠요(최대 5개). 사용자가 ✕를 누르면 그 기기에서는 다시 안 보여요. 링크와 버튼 글자를 넣으면 버튼이 생겨요." }),
      el("label", { text: "제목" }), cTitle, el("label", { text: "내용" }), cBody, el("label", { text: "링크" }), cUrl, el("label", { text: "버튼 글자" }), cBtn,
      el("div", { class: "row" }, [el("div", { style: "flex:1;min-width:200px" }, [el("label", { text: "표시 시작 (비우면 지금부터)" }), cStart]), el("div", { style: "flex:1;min-width:200px" }, [el("label", { text: "표시 종료 (비우면 계속)" }), cEnd])]),
      el("div", { class: "row", style: "margin-top:12px" }, [cGuest, el("label", { for: "card-guests", style: "margin:0;color:inherit", text: "로그인하지 않은 사용자에게도 보이기" })]),
      el("label", { text: "미리보기 (카드 안 글)" }), cardPreview, cFeedback,
      el("div", { class: "row", style: "margin-top:12px" }, [cSave, cCancel]),
    ]));
    syncCardPreview();
    var list = el("div", { class: "card" }, [el("h2", { text: "등록된 소식 카드" })]);
    if (!(st.cards || []).length) list.appendChild(el("p", { class: "sub", text: "등록된 카드가 없어요." }));
    (st.cards || []).forEach(function (c) {
      var live = new Date(c.starts_at).getTime() <= Date.now() && (!c.ends_at || new Date(c.ends_at).getTime() > Date.now());
      var ended = c.ends_at && new Date(c.ends_at).getTime() <= Date.now();
      var endBtn = ended ? null : el("button", { type: "button", class: "danger small", text: "종료", onclick: async function () {
        if (!window.confirm("'" + c.title + "' 카드를 지금 종료할까요?")) return;
        var r = await sb.rpc("admin_end_home_card", { p_id: c.id });
        if (r.error) { list.insertBefore(message(friendly(r.error)), list.firstChild); return; }
        renderAppStatus(content);
      } });
      list.appendChild(el("div", { style: "border-top:1px solid var(--line);padding:10px 0" }, [
        el("div", { class: "row" }, [el("span", { class: "chip " + (ended ? "" : live ? "live" : "soon"), text: ended ? "종료" : live ? "표시 중" : "예정" }), el("b", { text: c.title }), c.show_to_guests ? el("span", { class: "chip", text: "비로그인 포함" }) : null]),
        el("p", { class: "sub", style: "margin:4px 0", text: kstLabel(c.starts_at) + " ~ " + (c.ends_at ? kstLabel(c.ends_at) : "계속") }),
        c.body ? el("p", { style: "margin:0 0 6px", text: c.body }) : null,
        el("div", { class: "row" }, [el("button", { type: "button", class: "ghost small", text: "수정", onclick: function () { loadCard(c); } }), endBtn]),
      ]));
    });
    content.appendChild(list);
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
    "cron-log-cleanup": "작업 기록 정리", "server-error-log-cleanup": "오류 기록 정리",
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

  // ---- 오류 기록: 서버 함수(Edge Function)가 실패할 때 남긴 기록(2026-12-10, SPEC-045).
  // 서버 admin_get_server_errors를 쓴다. 같은 오류가 10분 안에 반복되면 서버가 한 줄로 묶어 횟수만 올린다.
  // 함수가 남긴 내용은 기록 전에 토큰·연락처를 가렸고, 여기서도 textContent로만 보인다.
  var ERROR_SOURCES = [
    ["send-push", "푸시 발송", "알림을 휴대폰으로 보내요"],
    ["badminton-news", "배드민턴 뉴스", "홈 뉴스를 네이버에서 가져와요"],
    ["holidays", "공휴일", "달력 공휴일을 공공데이터포털에서 가져와요"],
    ["cleanup-post-images", "사진 정리", "안 쓰는 사진 파일을 지워요"],
    ["account-unlink", "탈퇴 연결 끊기", "탈퇴 때 카카오·애플 연결을 끊어요"],
    ["apple-token", "애플 로그인 열쇠", "애플 로그인 뒤 탈퇴용 열쇠를 맡겨요"],
    ["reviewer-login", "심사관 로그인", "스토어 심사용 데모 로그인"]
  ];
  var ERROR_STAGES = {
    config: "설정 누락", claim: "보낼 알림 가져오기", fcm: "FCM 응답 오류", send: "보내는 중 오류", finish: "발송 결과 저장",
    refresh: "새로 가져오기", read: "목록 읽기", cache_save: "저장", apple_revoke: "애플 연결 끊기", kakao_unlink: "카카오 연결 끊기",
    exchange: "열쇠 받기·저장", cleanup: "파일 정리", switch: "스위치 읽기", gate: "시도 횟수 확인", login: "로그인 처리"
  };
  var errorsRequest = 0;
  function errorSourceLabel(key) { var found = ERROR_SOURCES.find(function (s) { return s[0] === key; }); return found ? found[1] : key; }
  function errorsError(error) {
    if (/PGRST202|42883/.test(String(error && error.code)) || /Could not find the function|does not exist/i.test(String(error && error.message)))
      return "오류 기록 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 새로고침해 주세요.";
    return friendly(error);
  }
  // 상태·발생 단계에 맞춰 확인할 곳을 안내한다. 원인·복구 여부를 자동 판정하지 않는다. (Created: 2026-12-10)
  function errorAdvice(item) {
    if (item.stage === "config") return "이 함수에 필요한 서버 환경 설정이 등록되어 있는지, 올바른 환경에 배포했는지 확인하세요.";
    if (Number(item.status_code) === 429) return "연결된 서비스의 요청 한도와 호출 간격을 확인하세요. 마지막 발생 시각이 계속 갱신되는지도 확인하세요.";
    if ([401, 403].indexOf(Number(item.status_code)) >= 0) return "이 단계에서 사용하는 인증 정보의 만료·권한과 연결 대상 환경을 확인하세요. 비밀값 자체는 진단 정보에 붙여 넣지 마세요.";
    if (["claim", "finish", "read", "cache_save", "switch", "gate"].indexOf(item.stage) >= 0) return "이 단계가 사용하는 DB 함수·권한·연결 상태를 확인하세요. 서버 메뉴의 예약 작업 실패와 대기 작업도 함께 확인하면 도움이 돼요.";
    if (Number(item.status_code) >= 500) return "연결된 서버나 외부 API의 상태를 확인하세요. 이 기록만으로 복구를 판단할 수 없으니 실제 기능 동작과 마지막 발생 시각을 함께 확인하세요.";
    return "함수·단계·상태 코드와 발생 시각을 기준으로 서버 로그를 확인하세요. 코드가 미기록이면 내용과 해당 함수의 로그를 함께 확인하세요.";
  }
  // 서버가 이미 가려 저장한 정보만 복사한다. 시각은 한국 표시와 원래 ISO 값을 함께 남긴다. (Created: 2026-12-10)
  function errorDiagnostic(item) {
    return ["배콕 서버 오류 기록 #" + item.id,
      "함수: " + errorSourceLabel(item.source) + " (" + item.source + ")",
      "단계: " + (ERROR_STAGES[item.stage] || item.stage) + " (" + item.stage + ")",
      "상태 코드: " + (item.status_code == null ? "미기록" : item.status_code),
      "최초 발생(KST): " + kstLabel(item.first_at) + " / " + item.first_at,
      "마지막 발생(KST): " + kstLabel(item.last_at) + " / " + item.last_at,
      "묶음 누적 횟수: " + item.repeat_count + "회",
      "내용: " + (item.message || "(내용 없음)"),
      "확인할 항목: " + errorAdvice(item),
      "참고: 정상 동작·복구 여부와 실제 실패 요청 수는 이 기록만으로 판단할 수 없어요."
    ].join("\n");
  }
  // 모바일에서도 진단 정보를 읽고 복사한다. 클립보드 권한이 없으면 텍스트를 선택한다. (Created: 2026-12-10)
  function errorDetails(item) {
    var details = el("details", { class: "error-details" }, [el("summary", { text: "진단 정보 · 확인할 항목" })]);
    var text = errorDiagnostic(item);
    var field = el("textarea", { readonly: true, rows: "8", "aria-label": "오류 " + item.id + " 진단 정보" });
    field.value = text;
    var feedback = el("p", { class: "sub", role: "status" });
    var copy = el("button", { type: "button", class: "ghost small", text: "진단 정보 복사", onclick: async function () {
      copy.disabled = true;
      try { await navigator.clipboard.writeText(text); feedback.textContent = "진단 정보를 복사했어요."; }
      catch (_) { feedback.textContent = "자동 복사가 허용되지 않았어요. 선택된 내용을 직접 복사해 주세요."; field.focus(); field.select(); }
      finally { copy.disabled = false; }
    } });
    [el("p", { class: "error-advice", text: errorAdvice(item) }), field, copy, feedback].forEach(function (node) { details.appendChild(node); });
    return details;
  }
  // 기록 없음/정상 구분, 진단 상세·복사, 페이지 응답 경합·정리된 마지막 페이지를 처리한다. (Updated: 2026-12-10)
  function renderErrors(content, hours, source) {
    hours = hours || 168;
    source = source || null;
    var offset = 0, size = 50;
    content.textContent = "";
    var period = el("select", { "aria-label": "오류 기록 기간" }, [[24, "최근 24시간"], [168, "최근 7일"], [720, "최근 30일"]].map(function (o) { return el("option", { value: o[0], selected: o[0] === hours, text: o[1] }); }));
    period.addEventListener("change", function () { renderErrors(content, Number(period.value), source); });
    content.appendChild(el("div", { class: "list-toolbar" }, [
      el("span", { class: "sub", text: "조회 기간" }), period,
      el("button", { type: "button", class: "ghost small", text: "새로고침", onclick: function () { renderErrors(content, hours, source); updateBadges(); } })
    ]));
    var queryNote = el("p", { class: "sub error-query-note" });
    content.appendChild(queryNote);
    var summary = el("div", { class: "error-sources" }, [el("p", { class: "sub", role: "status", text: "오류 기록을 불러오는 중…" })]);
    var listPanel = el("section", { class: "card dashboard-panel" });
    var list = el("div"), pageText = el("span", { class: "sub" });
    var prev = el("button", { type: "button", class: "ghost small", text: "이전", "aria-label": "오류 기록 이전 페이지", onclick: function () { offset = Math.max(0, offset - size); load(); } });
    var next = el("button", { type: "button", class: "ghost small", text: "다음", "aria-label": "오류 기록 다음 페이지", onclick: function () { offset += size; load(); } });
    listPanel.appendChild(panelHeading(source ? errorSourceLabel(source) + " 기록" : "전체 기록", "마지막 발생 시각 순으로 오류 묶음을 보여줘요. 내용을 펼치면 확인할 항목과 복사할 진단 정보가 나와요.",
      source ? el("button", { type: "button", class: "text-button", text: "전체 보기", onclick: function () { renderErrors(content, hours, null); } }) : null));
    listPanel.appendChild(list);
    listPanel.appendChild(el("div", { class: "pagination deletion-pagination" }, [pageText, el("div", { class: "row" }, [prev, next])]));
    content.appendChild(summary);
    content.appendChild(listPanel);
    content.appendChild(el("p", { class: "sub usage-note", text: "같은 오류가 10분 안에 반복되면 최대 하루 동안 한 묶음으로 세요. 누적 횟수에는 조회 시작 전 발생도 포함될 수 있고, 푸시는 한 실행에서 같은 단계·코드의 오류를 한 번만 남겨 실제 실패 알림 수와 달라요. 마지막 발생 후 30일이 지난 기록은 자동 정리해요. 기록 없음은 정상·복구 확인을 뜻하지 않아요. 실행 자체가 실패하거나 기록을 저장하지 못하면 남지 않으니 서버 메뉴의 푸시 대기·예약 작업도 함께 확인하세요." }));
    load();
    async function load() {
      var current = ++errorsRequest;
      prev.disabled = true; next.disabled = true; pageText.textContent = "";
      list.textContent = ""; list.appendChild(el("p", { class: "sub", role: "status", text: "불러오는 중…" }));
      try {
        var result = await sb.rpc("admin_get_server_errors", { p_hours: hours, p_source: source, p_limit: size, p_offset: offset });
        if (!list.isConnected || current !== errorsRequest) return;
        if (result.error) throw result.error;
        var data = result.data;
        if (!data || !Array.isArray(data.items) || !Array.isArray(data.sources)) throw new Error("Invalid errors");
        var total = Number(data.total);
        if (!total) offset = 0;
        if (offset > 0 && !data.items.length && total > 0) { offset = Math.max(0, Math.ceil(total / size) - 1) * size; return load(); }
        queryNote.textContent = "조회 시작 " + kstLabel(data.since) + " (한국 시간) 이후에 마지막 발생한 기록이에요. 횟수는 각 묶음의 누적값이에요.";
        drawSources(data.sources);
        list.textContent = "";
        if (!data.items.length) list.appendChild(el("div", { class: "empty-state" }, [el("span", { class: "empty-icon" }, [icon("server")]), el("b", { text: "선택한 기간에 남은 오류가 없어요" }), el("p", { class: "sub", text: "정상 동작을 확인한 결과는 아니에요. 함수가 실행되지 않았거나 기록을 저장하지 못한 경우도 있어요." })]));
        else list.appendChild(el("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": "오류 기록 표" }, [
          el("table", { class: "error-table" }, [
            el("thead", {}, [el("tr", {}, ["마지막 발생", "함수", "단계", "내용·진단", "묶음 누적"].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
            el("tbody", {}, data.items.map(function (item) {
              return el("tr", {}, [
                el("td", { "data-label": "마지막 발생", text: kstLabel(item.last_at) }),
                el("td", { "data-label": "함수", text: errorSourceLabel(item.source) }),
                el("td", { "data-label": "단계" }, [el("span", { text: ERROR_STAGES[item.stage] || item.stage }), item.status_code != null ? el("span", { class: "chip error-status", text: String(item.status_code) }) : null]),
                el("td", { class: "error-message", "data-label": "내용·진단" }, [el("div", { text: item.message || "(내용 없음)" }), errorDetails(item)]),
                el("td", { "data-label": "묶음 누적" }, [el("b", { text: Number(item.repeat_count) + "회" }), Number(item.repeat_count) > 1 ? el("div", { class: "sub", text: "처음 " + kstLabel(item.first_at) }) : null])
              ]);
            }))
          ])
        ]));
        pageText.textContent = (total ? offset + 1 : 0) + "–" + (offset + data.items.length) + " / 전체 " + total + "묶음";
        prev.disabled = offset === 0; next.disabled = offset + data.items.length >= total;
      } catch (error) {
        if (!list.isConnected || current !== errorsRequest) return;
        summary.textContent = "";
        queryNote.textContent = "";
        list.textContent = ""; list.appendChild(message(errorsError(error)));
        list.appendChild(el("button", { type: "button", class: "ghost small", text: "다시 불러오기", onclick: load }));
      }
    }
    // 최근 오류가 있는 함수부터 보여준다. 기록이 없다는 것을 정상 상태로 표시하지 않는다. (Updated: 2026-12-10)
    function drawSources(sources) {
      summary.textContent = "";
      var byKey = Object.create(null);
      sources.forEach(function (s) { byKey[s.source] = s; });
      var known = ERROR_SOURCES.map(function (s) { return s[0]; });
      var keys = sources.map(function (s) { return s.source; }).concat(known.filter(function (key) { return !byKey[key]; }));
      keys.forEach(function (key) {
        var info = ERROR_SOURCES.find(function (s) { return s[0] === key; }) || [key, key, "새로 기록된 함수"];
        var stat = byKey[key];
        summary.appendChild(el("button", { type: "button", class: "card error-source" + (stat ? " has-errors" : ""), "aria-pressed": String(source === key), onclick: function () { renderErrors(content, hours, source === key ? null : key); } }, [
          el("span", { class: "error-source-head" }, [el("b", { text: info[1] }), el("span", { class: "chip " + (stat ? "hidden" : ""), text: stat ? "누적 " + Number(stat.events).toLocaleString("ko-KR") + "회" : "기록 없음" })]),
          el("span", { class: "sub", text: stat ? "마지막 " + kstLabel(stat.last_at) : info[2] })
        ]));
      });
    }
  }

  // ---- 신고
  async function renderReports(content, status) {
    var select = el("select", { "aria-label": "신고 처리 상태", onchange: function () { renderReports(content, select.value); } },
      [["pending", "대기"], ["resolved", "처리 완료"], ["dismissed", "문제없음"], ["all", "전체"]].map(function (item) {
        return el("option", { value: item[0], selected: item[0] === status, text: item[1] });
      }));
    var list = el("div", {}, [el("p", { class: "sub", text: "불러오는 중…" })]);
    content.textContent = "";
    content.appendChild(el("div", { class: "list-toolbar" }, [el("span", { class: "sub", text: "처리 상태" }), select]));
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
      updateBadges();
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
    var search = el("input", { type: "search", "aria-label": cfg.placeholder, placeholder: cfg.placeholder, maxlength: "20" });
    var table = el("div", { class: "table-wrap" });
    var prev = el("button", { type: "button", class: "ghost", text: "이전", onclick: function () { state.offset = Math.max(0, state.offset - PAGE_SIZE); load(); } });
    var next = el("button", { type: "button", class: "ghost", text: "다음", onclick: function () { state.offset += PAGE_SIZE; load(); } });
    var pageText = el("span", { class: "sub" });
    var go = el("button", { type: "button", text: "검색", onclick: function () { state.query = search.value; state.offset = 0; load(); } });
    search.addEventListener("keydown", function (event) { if (event.key === "Enter") go.click(); });
    content.textContent = "";
    content.appendChild(el("div", { class: "list-toolbar" }, [el("div", { class: "search-field" }, [icon("members"), search]), go]));
    var panelHolder = el("div");
    content.appendChild(el("div", { class: "card" }, [table]));
    content.appendChild(panelHolder);
    content.appendChild(el("div", { class: "pagination" }, [pageText, el("div", { class: "row" }, [prev, next])]));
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

  // ---- 이벤트 확인: 이름 목록이 이벤트 기간 안의 경기 조건(가입 회원 4명 이상 + 결과 입력)을 채웠는지 본다.
  // 이름은 앱에 보이는 이름(기본 프로필 이름, 없으면 가입 때 이름)이다. 닉네임은 쓰지 않는다(가입 때 받지 않음).
  // 서버 admin_check_event_participants가 게스트·앱 미가입 회원을 인원에서 빼고 취소된 경기를 제외한다. 읽기 전용.
  // 같은 이름이 여러 명이면 일치한 회원을 모두 보여 주고 가입일로 구분한다.
  var EVENT_DEFAULT = { start: "2026-12-10", end: "2026-12-31" };
  var EVENT_MAX_NAMES = 200;
  function eventError(error) {
    if (/PGRST202|42883/.test(String(error && error.code)) || /Could not find the function|does not exist/i.test(String(error && error.message)))
      return "이벤트 확인 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 새로고침해 주세요.";
    if (/invalid period/i.test(String(error && error.message))) return "기간은 최대 120일까지 확인할 수 있어요.";
    return friendly(error);
  }
  function parseNames(text) {
    var seen = {}, list = [];
    String(text || "").split(/[\n\r,\t]+/).forEach(function (raw) {
      var name = raw.trim();
      var key = name.toLowerCase();
      if (name && !seen[key]) { seen[key] = true; list.push(name); }
    });
    return list;
  }
  function kstDayStart(dateText) { return new Date(dateText + "T00:00:00+09:00").toISOString(); }
  function kstNextDayStart(dateText) { return new Date(new Date(dateText + "T00:00:00+09:00").getTime() + 86400000).toISOString(); }
  // 충족 / 미충족 / 동명이인 확인 / 없는 이름 중 하나로 나눈다. 동명이인은 일부만 충족일 때만 "확인 필요"다.
  function eventKind(item) {
    var matches = item.matches || [];
    if (!item.found) return "missing";
    if (!matches.length) return item.qualified ? "ok" : "no";
    var q = matches.filter(function (m) { return m.qualified; }).length;
    if (q === 0) return "no";
    return q === matches.length ? "ok" : "ambiguous";
  }
  function eventReason(item) {
    var matches = item.matches || [];
    var sessions = matches.length ? matches.reduce(function (all, m) { return all.concat(m.sessions || []); }, []) : (item.sessions || []);
    if (!item.found) return "가입한 회원 중에 이 이름이 없어요. 참가자의 마이페이지 기본 프로필 이름과 같은지 확인해 주세요.";
    if (!sessions.length) return "이벤트 기간 안에 만든 경기가 없어요.";
    var enoughPlayers = sessions.filter(function (x) { return x.member_players >= 4; });
    if (!enoughPlayers.length) {
      var most = Math.max.apply(null, sessions.map(function (x) { return x.member_players; }));
      return "가입 회원이 4명 이상인 경기가 없어요. (가장 많은 경기: " + most + "명)";
    }
    return "가입 회원 4명 이상인 경기는 있지만, 본인이 뛴 게임 중 결과가 입력된 게임이 없어요.";
  }
  function eventSessionLine(x) {
    var where = x.club_name || "매치룸";
    var label = (x.title ? x.title + " · " : "") + where + " · " + formatDate(x.created_at).slice(0, 10);
    return el("div", { class: "event-session" + (x.qualified ? " ok" : "") }, [
      document.createTextNode((x.qualified ? "✔ " : "") + label + " — 가입 회원 " + x.member_players + "명 · 결과 입력 " + x.my_finished_games + "게임")
    ]);
  }
  function eventMatchBlock(m, index) {
    var head = "동명 " + (index + 1) + " · " + formatDate(m.joined_at).slice(0, 10) + " 가입 — " + (m.qualified ? "충족" : "미충족");
    var block = el("div", { class: "event-match" + (m.qualified ? " ok" : "") }, [el("b", { text: head })]);
    (m.sessions || []).slice(0, 2).forEach(function (x) { block.appendChild(eventSessionLine(x)); });
    return block;
  }
  function renderEventResult(out, data, copyNote) {
    out.textContent = "";
    var items = (data && data.items) || [];
    var kinds = items.map(eventKind);
    var count = function (k) { return kinds.filter(function (x) { return x === k; }).length; };
    var ok = items.filter(function (i, n) { return kinds[n] === "ok"; });
    var copy = el("button", { type: "button", class: "ghost small", text: "충족자 이름 복사", onclick: async function () {
      var text = ok.map(function (i) { return i.nickname; }).join("\n");
      try { await navigator.clipboard.writeText(text); copyNote.textContent = "충족자 " + ok.length + "명의 이름을 복사했어요."; }
      catch (e) { copyNote.textContent = "복사하지 못했어요. 아래 표에서 직접 선택해 복사해 주세요."; }
    } });
    copy.disabled = !ok.length;
    var toDraw = el("button", { type: "button", class: "ghost small", text: "추첨 명단으로 보내기", onclick: function () {
      drawSeedNames = ok.map(function (i) { return i.nickname; });
      renderApp("draw");
    } });
    toDraw.disabled = !ok.length;
    out.appendChild(el("div", { class: "event-summary", role: "status" }, [
      el("span", { class: "chip", text: "확인 " + items.length + "명" }),
      el("span", { class: "chip live", text: "충족 " + count("ok") + "명" }),
      el("span", { class: "chip warn", text: "미충족 " + count("no") + "명" }),
      count("ambiguous") ? el("span", { class: "chip soon", text: "동명이인 확인 필요 " + count("ambiguous") + "명" }) : null,
      el("span", { class: "chip hidden", text: "없는 이름 " + count("missing") + "명" }),
      copy, toDraw
    ]));
    if (!items.length) { out.appendChild(el("p", { class: "sub", text: "확인할 이름이 없어요." })); return; }
    var rows = items.map(function (i, n) {
      var kind = kinds[n];
      var chip = kind === "missing" ? el("span", { class: "chip hidden", text: "없는 이름" })
        : kind === "ok" ? el("span", { class: "chip live", text: (i.match_count > 1 ? "충족 (동명 " + i.match_count + "명 모두)" : "충족") })
        : kind === "ambiguous" ? el("span", { class: "chip soon", text: "동명이인 " + i.match_count + "명 · 확인 필요" })
        : el("span", { class: "chip warn", text: "미충족" });
      var status = el("div", {}, [chip]);
      if (kind === "no" || kind === "missing") status.appendChild(el("div", { class: "event-reason", text: eventReason(i) }));
      if (kind === "ambiguous") status.appendChild(el("div", { class: "event-reason", text: "같은 이름의 회원이 여러 명이에요. 받은 캡처의 가입일·경기와 맞는 사람을 확인해 주세요." }));
      var matches = i.matches || [];
      var detail = el("div", {});
      if (matches.length > 1) matches.slice(0, 5).forEach(function (m, idx) { detail.appendChild(eventMatchBlock(m, idx)); });
      else {
        (i.sessions || []).slice(0, 3).forEach(function (x) { detail.appendChild(eventSessionLine(x)); });
        if ((i.session_count || 0) > 3) detail.appendChild(el("div", { class: "event-session", text: "그 외 " + (i.session_count - 3) + "건" }));
      }
      var counted = !i.found || matches.length > 1 ? "-" : (i.qualified_count + "건 / 전체 " + i.session_count + "건");
      return [i.nickname, status, counted, detail];
    });
    var headers = ["입력한 이름", "결과", "인정 경기", "경기 내역"];
    out.appendChild(el("div", { class: "table-wrap deletion-table-wrap", tabindex: "0", role: "region", "aria-label": "이벤트 조건 확인 결과" }, [
      el("table", { class: "deletion-table event-table" }, [
        el("thead", {}, [el("tr", {}, headers.map(function (t) { return el("th", { scope: "col", text: t }); }))]),
        el("tbody", {}, rows.map(function (cells) { return el("tr", {}, cells.map(function (c) { return el("td", {}, [typeof c === "string" ? document.createTextNode(c) : c]); })); }))
      ])
    ]));
  }
  function renderEventCheck(content) {
    content.textContent = "";
    var start = el("input", { type: "date", id: "event-start", value: EVENT_DEFAULT.start });
    var end = el("input", { type: "date", id: "event-end", value: EVENT_DEFAULT.end });
    var names = el("textarea", { id: "event-names", rows: "8", "aria-label": "확인할 이름 목록", placeholder: "DM·댓글로 받은 프로필 이름을 한 줄에 하나씩 붙여넣으세요. 쉼표로 나눠도 돼요." });
    var note = el("p", { class: "sub", role: "status" });
    var out = el("div", { class: "event-result" });
    var run = el("button", { type: "button", text: "조건 확인" });
    run.addEventListener("click", async function () {
      note.textContent = ""; out.textContent = "";
      var list = parseNames(names.value);
      if (!list.length) { out.appendChild(message("확인할 이름을 붙여넣어 주세요.")); return; }
      if (list.length > EVENT_MAX_NAMES) { out.appendChild(message("한 번에 " + EVENT_MAX_NAMES + "명까지 확인할 수 있어요. 나눠서 확인해 주세요.")); return; }
      if (!start.value || !end.value || end.value < start.value) { out.appendChild(message("이벤트 기간의 시작일과 마감일을 확인해 주세요.")); return; }
      run.disabled = true; run.textContent = "확인 중…";
      var r = await sb.rpc("admin_check_event_participants", { p_nicknames: list, p_from: kstDayStart(start.value), p_to: kstNextDayStart(end.value) });
      run.disabled = false; run.textContent = "조건 확인";
      if (r.error) { out.appendChild(message(eventError(r.error))); return; }
      renderEventResult(out, r.data, note);
    });
    content.appendChild(el("section", { class: "card" }, [
      panelHeading("참여 조건 확인", "앱에 보이는 이름(마이페이지의 기본 프로필 이름)으로 찾아요. 이벤트 기간(한국 시간) 안에 만든 경기에서 앱에 가입한 선수가 4명 이상이고, 본인이 뛴 게임 중 결과가 입력된 게임이 1개 이상이면 충족이에요. 게스트·앱 미가입 회원은 인원에 세지 않고, 취소된 경기는 제외해요."),
      el("div", { class: "event-form" }, [
        el("div", { class: "field" }, [el("label", { for: "event-start", text: "시작일" }), start]),
        el("div", { class: "field" }, [el("label", { for: "event-end", text: "마감일" }), end])
      ]),
      el("label", { for: "event-names", text: "이름 목록" }), names,
      el("div", { class: "row event-actions" }, [run]), note
    ]));
    content.appendChild(out);
  }

  // ---- 이벤트 추첨: 큰 룰렛판. 브라우저에서만 돌아가고 서버·앱 데이터는 쓰지 않는다.
  // 룰렛은 화면 위쪽 가운데 화살표가 가리키는 칸이 당첨이다. 멈출 각도를 무작위로 정하고(crypto), 그 각도에서
  // 화살표 아래 칸을 읽어 당첨자를 정하므로 "화면에 보이는 칸 = 당첨자"가 항상 같다. 같은 이름의 칸 수만큼 확률이 늘어난다.
  var drawSeedNames = [];
  var WHEEL_COLORS = ["#EF4444", "#F59E0B", "#22C55E", "#3083FF", "#8B5CF6", "#EC4899", "#14B8A6", "#F97316"];
  var WHEEL_MAX_ENTRIES = 300, WHEEL_MAX_COPIES = 9, WHEEL_TAU = Math.PI * 2;
  function parseDrawEntries(text) {
    // 같은 이름이 여러 줄이면 그 줄 수만큼 칸이 늘어난다(스토리 보너스). 이름이 같은 다른 사람은 "김하늘2"처럼 구분해서 적는다.
    // " x2"처럼 공백 뒤 x와 숫자를 붙이면 그 개수만큼 한 줄로 넣을 수 있다.
    var people = [], byKey = {};
    String(text || "").split(/[\n\r,]+/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      var copies = 1, m = line.match(/^(.*?)\s+[x×*]\s*([2-9])$/i);
      if (m && m[1].trim()) { line = m[1].trim(); copies = Number(m[2]); }
      var key = line.toLowerCase(), p = byKey[key];
      if (p) { p.copies = Math.min(WHEEL_MAX_COPIES, p.copies + copies); return; }
      p = byKey[key] = { name: line, key: key, copies: Math.min(WHEEL_MAX_COPIES, copies) };
      people.push(p);
    });
    return people;
  }
  // 룰렛 칸 순서는 보안 난수로 무작위로 섞되, 같은 사람의 칸이 서로 옆에 오지 않게 다시 섞는다(맨 끝과 맨 앞도 이웃).
  // 칸이 한 사람에게 너무 몰려 피할 수 없으면 옆에 붙는 쌍이 가장 적은 배치를 쓴다. 같은 사람의 칸은 이름도 색도 같다.
  function secureInt(n) { return Math.floor(secureFraction() * n); }
  function shuffledCopy(list) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = secureInt(i + 1), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function sameNeighbours(entries) {
    var n = entries.length, bad = 0;
    if (n < 3) return 0;
    for (var i = 0; i < n; i++) if (entries[i].key === entries[(i + 1) % n].key) bad++;
    return bad;
  }
  function buildWheelEntries(people) {
    var entries = [], best = null, bestBad = Infinity;
    people.forEach(function (p) { for (var c = 0; c < p.copies; c++) entries.push({ key: p.key, name: p.name, label: p.name }); });
    for (var t = 0; t < 300 && bestBad > 0; t++) {
      var a = shuffledCopy(entries), bad = sameNeighbours(a);
      if (bad < bestBad) { best = a; bestBad = bad; }
    }
    assignWheelColors(best);
    return best;
  }
  // 색은 사람 단위로 정한다. 이웃한 칸의 다른 사람과 같은 색이 되지 않게 고른다.
  function assignWheelColors(entries) {
    var n = entries.length, colorOf = {}, order = [];
    entries.forEach(function (e) { if (order.indexOf(e.key) < 0) order.push(e.key); });
    order.forEach(function (key, idx) {
      var used = {};
      entries.forEach(function (e, i) {
        if (e.key !== key) return;
        [entries[(i + n - 1) % n], entries[(i + 1) % n]].forEach(function (nb) { if (nb.key !== key && colorOf[nb.key] != null) used[colorOf[nb.key]] = true; });
      });
      var pick = idx % WHEEL_COLORS.length;
      for (var k = 0; k < WHEEL_COLORS.length; k++) { var c = (idx + k) % WHEEL_COLORS.length; if (!used[c]) { pick = c; break; } }
      colorOf[key] = pick;
    });
    entries.forEach(function (e) { e.color = WHEEL_COLORS[colorOf[e.key]]; });
  }
  function wheelIndexAt(rotation, count) {
    var a = ((-rotation % WHEEL_TAU) + WHEEL_TAU) % WHEEL_TAU;
    return Math.min(count - 1, Math.floor(a / (WHEEL_TAU / count)));
  }
  function secureFraction() { var a = new Uint32Array(1); window.crypto.getRandomValues(a); return a[0] / 4294967296; }
  function paintWheel(canvas, entries, rotation, highlight) {
    var W = 600, H = 620, cx = 300, cy = 330, R = 280, dpr = window.devicePixelRatio || 1;
    if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    var ctx = canvas.getContext("2d"), n = entries.length, seg = WHEEL_TAU / n;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var fs = n <= 10 ? 30 : n <= 20 ? 24 : n <= 40 ? 18 : n <= 80 ? 13 : 10, maxChars = n <= 20 ? 10 : n <= 40 ? 8 : 6;
    ctx.font = "700 " + fs + "px Pretendard, 'Noto Sans KR', sans-serif";
    entries.forEach(function (e, i) {
      var start = -Math.PI / 2 + rotation + i * seg, dim = highlight != null && highlight !== i;
      ctx.globalAlpha = dim ? 0.35 : 1;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, start, start + seg); ctx.closePath();
      ctx.fillStyle = e.color; ctx.fill();
      ctx.lineWidth = n > 80 ? 1 : 2; ctx.strokeStyle = "#fff"; ctx.stroke();
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(start + seg / 2);
      ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.globalAlpha = dim ? 0.85 : 1; ctx.fillStyle = dim ? "#334155" : "#fff";
      var text = e.label.length > maxChars ? e.label.slice(0, maxChars - 1) + "…" : e.label;
      ctx.fillText(text, R - 16, 0); ctx.restore();
    });
    ctx.globalAlpha = 1;
    if (highlight != null) {
      var hs = -Math.PI / 2 + rotation + highlight * seg;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, hs, hs + seg); ctx.closePath();
      ctx.lineWidth = 6; ctx.strokeStyle = "#101828"; ctx.lineJoin = "round"; ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(cx, cy, 44, 0, WHEEL_TAU); ctx.fillStyle = "#fff"; ctx.shadowColor = "rgba(16,24,40,.3)"; ctx.shadowBlur = 12; ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = "#3083FF"; ctx.font = "800 20px Pretendard, 'Noto Sans KR', sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("추첨", cx, cy);
    ctx.beginPath(); ctx.moveTo(cx - 22, 12); ctx.lineTo(cx + 22, 12); ctx.lineTo(cx, 62); ctx.closePath();
    ctx.fillStyle = "#101828"; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = "#fff"; ctx.lineJoin = "round"; ctx.stroke();
  }
  function renderDraw(content) {
    var state = null;
    function renderInput() {
      content.textContent = "";
      var names = el("textarea", { id: "draw-names", rows: "10", "aria-label": "추첨 명단", placeholder: "한 줄에 한 명씩 붙여넣으세요.\n스토리 보너스는 같은 이름을 한 줄 더 넣으세요.\n이름이 같은 다른 사람은 김하늘2처럼 구분해 주세요." });
      names.value = drawSeedNames.join("\n");
      var count = el("input", { type: "number", id: "draw-count", min: "1", max: "50", value: "5" });
      var info = el("p", { class: "sub", role: "status" });
      var out = el("div", {});
      function refresh() {
        var people = parseDrawEntries(names.value), total = buildWheelEntries(people).length;
        info.textContent = "참가 " + people.length + "명 · 룰렛 칸 " + total + "개";
      }
      names.addEventListener("input", refresh);
      var make = el("button", { type: "button", text: "룰렛 만들기" });
      make.addEventListener("click", function () {
        out.textContent = "";
        var people = parseDrawEntries(names.value), entries = buildWheelEntries(people), target = Math.floor(Number(count.value));
        if (people.length < 2) { out.appendChild(message("참가자가 2명 이상이어야 해요.")); return; }
        if (entries.length > WHEEL_MAX_ENTRIES) { out.appendChild(message("룰렛 칸은 최대 " + WHEEL_MAX_ENTRIES + "개까지예요.")); return; }
        if (!(target >= 1) || target > people.length) { out.appendChild(message("뽑을 인원은 1명 이상, 참가자 수 이하로 정해 주세요.")); return; }
        state = { entries: entries, all: entries.slice(), people: people.length, target: target, winners: [], gone: {}, rotation: 0, candidate: null, spinning: false, started: new Date() };
        renderWheel();
      });
      content.appendChild(el("section", { class: "card" }, [
        panelHeading("추첨 명단", "한 줄에 한 명씩 넣어요. 같은 이름을 여러 줄 넣으면 그 줄 수만큼 룰렛 칸이 늘어나고(스토리 보너스), 같은 사람의 칸은 이름도 색도 같아요. 같은 이름은 같은 사람으로 보니, 이름이 같은 다른 사람은 이름 뒤에 2처럼 붙여 구분해 주세요. 한 줄에 \"이도윤 x2\"처럼 적어도 돼요."),
        el("label", { for: "draw-names", text: "참가자" }), names,
        el("div", { class: "event-form" }, [el("div", { class: "field" }, [el("label", { for: "draw-count", text: "뽑을 인원" }), count])]),
        info, el("div", { class: "row event-actions" }, [make])
      ]));
      content.appendChild(out);
      refresh();
    }
    function renderWheel() {
      content.textContent = "";
      var canvas = el("canvas", { class: "draw-canvas", "aria-label": "추첨 룰렛판. 위쪽 화살표가 가리키는 칸이 당첨이에요.", role: "img", "data-segments": String(state.entries.length) });
      var status = el("p", { class: "draw-status", role: "status" });
      var actions = el("div", { class: "draw-actions" });
      var winnersList = el("ol", { class: "draw-winners" });
      var side = el("section", { class: "card" });
      var roster = el("section", { class: "card" });
      var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      function paint() {
        paintWheel(canvas, state.entries, state.rotation, state.candidate);
        canvas.setAttribute("data-segments", String(state.entries.length));
        canvas.setAttribute("data-labels", state.entries.map(function (e) { return e.label; }).join("|"));
        canvas.setAttribute("data-colors", state.entries.map(function (e) { return e.color; }).join("|"));
      }
      function removePerson(key) { state.entries = state.entries.filter(function (e) { return e.key !== key; }); state.candidate = null; }
      function finished() { return state.winners.length >= state.target || !state.entries.length; }
      function drawRoster() {
        var people = [], byKey = {};
        state.all.forEach(function (e) { if (!byKey[e.key]) { byKey[e.key] = { key: e.key, name: e.name, color: e.color, copies: 0 }; people.push(byKey[e.key]); } byKey[e.key].copies++; });
        var left = people.filter(function (x) { return !state.gone[x.key]; }).length;
        var on = state.candidate != null && state.entries[state.candidate] ? state.entries[state.candidate].key : null;
        roster.textContent = "";
        roster.appendChild(panelHeading("룰렛 명단", "남은 " + left + "명 · 이름 옆 x숫자는 룰렛 칸 수예요."));
        roster.appendChild(el("ul", { class: "draw-roster" }, people.map(function (x) {
          var gone = state.gone[x.key];
          return el("li", { class: (gone ? "gone" : "") + (on === x.key ? " on" : "") }, [
            el("span", { class: "swatch", style: "background:" + x.color, "aria-hidden": "true" }),
            el("span", { class: "nm", text: x.name }),
            gone ? el("span", { class: "chip", text: gone === "win" ? "당첨" : "제외" }) : null,
            el("span", { class: "chip mult", text: "x" + x.copies })
          ]);
        })));
      }
      function drawSide() {
        drawRoster();
        side.textContent = "";
        side.appendChild(panelHeading("당첨자 " + state.winners.length + " / " + state.target + "명", "참가 " + state.people + "명 · 처음 룰렛 칸 " + state.all.length + "개"));
        winnersList.textContent = "";
        state.winners.forEach(function (w) { winnersList.appendChild(el("li", { text: w })); });
        side.appendChild(state.winners.length ? winnersList : el("p", { class: "sub", text: "아직 확정된 당첨자가 없어요." }));
        var copy = el("button", { type: "button", class: "ghost small", text: "결과 복사" });
        copy.disabled = !state.winners.length;
        var note = el("p", { class: "sub", role: "status" });
        copy.addEventListener("click", async function () {
          var d = state.started, p = function (x) { return String(x).padStart(2, "0"); };
          var text = "[배콕 출시 이벤트 추첨] " + d.getFullYear() + "." + p(d.getMonth() + 1) + "." + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + "\n참가 " + state.people + "명 · 룰렛 칸 " + state.all.length + "개 · 브라우저 무작위 룰렛\n" + state.winners.map(function (w, i) { return (i + 1) + ". " + w; }).join("\n");
          try { await navigator.clipboard.writeText(text); note.textContent = "결과를 복사했어요."; } catch (e) { note.textContent = "복사하지 못했어요. 목록을 직접 선택해 복사해 주세요."; }
        });
        var back = el("button", { type: "button", class: "ghost small", text: "명단으로 돌아가기", onclick: function () { if (!state.winners.length || window.confirm("당첨 기록이 사라져요. 명단으로 돌아갈까요?")) renderInput(); } });
        side.appendChild(el("div", { class: "row event-actions" }, [copy, back]));
        side.appendChild(note);
      }
      function drawActions() {
        actions.textContent = "";
        if (state.spinning) { var b = el("button", { type: "button", text: "돌아가는 중…" }); b.disabled = true; actions.appendChild(b); return; }
        if (state.candidate != null) {
          var who = state.entries[state.candidate];
          var last = state.winners.length + 1 >= state.target;
          actions.appendChild(el("button", { type: "button", text: last ? "확정하고 마치기" : "확정하고 다음 추첨", onclick: function () {
            state.winners.push(who.name); state.gone[who.key] = "win"; removePerson(who.key);
            status.textContent = finished() ? "추첨이 끝났어요. 당첨자 " + state.winners.length + "명" : "다음 추첨을 시작하세요.";
            paint(); drawSide(); drawActions();
          } }));
          actions.appendChild(el("button", { type: "button", class: "ghost", text: "조건 안 맞음 · 제외하고 다시", onclick: function () {
            removePerson(who.key); state.gone[who.key] = "out"; status.textContent = who.name + "님을 제외했어요. 다시 돌려 주세요.";
            paint(); drawSide(); drawActions();
          } }));
          return;
        }
        if (finished()) { actions.appendChild(el("p", { class: "sub", text: state.entries.length ? "당첨자를 모두 뽑았어요." : "남은 참가자가 없어요." })); return; }
        actions.appendChild(el("button", { type: "button", text: "돌리기", onclick: spin }));
      }
      function spin() {
        if (state.spinning || !state.entries.length) return;
        state.spinning = true; state.candidate = null; status.textContent = ""; drawActions(); paint();
        var from = state.rotation % WHEEL_TAU, total = (6 + Math.floor(secureFraction() * 3)) * WHEEL_TAU + secureFraction() * WHEEL_TAU;
        var duration = reduce ? 0 : 6500, t0 = null;
        function step(ts) {
          if (!canvas.isConnected) return;
          if (t0 === null) t0 = ts;
          var p = duration ? Math.min(1, (ts - t0) / duration) : 1, ease = 1 - Math.pow(1 - p, 4);
          state.rotation = from + total * ease;
          if (p < 1) { paint(); requestAnimationFrame(step); return; }
          state.spinning = false;
          state.candidate = wheelIndexAt(state.rotation, state.entries.length);
          paint();
          status.textContent = "당첨: " + state.entries[state.candidate].name + "님!";
          drawRoster(); drawActions();
        }
        requestAnimationFrame(step);
      }
      content.appendChild(el("div", { class: "draw-layout" }, [
        el("section", { class: "card draw-wheel" }, [canvas, status, actions]), el("div", { class: "draw-side" }, [side, roster])
      ]));
      paint(); drawSide(); drawActions();
    }
    renderInput();
  }

  // ---- 탈퇴 현황: 현재 대기 목록 / 최종 삭제된 계정의 월별 집계 / 보관 중인 기타 의견.
  var DELETION_REASONS = {
    not_using: "잘 사용하지 않아요", club_activity_ended: "동호회 활동 종료", missing_features: "필요한 기능 부족",
    frequent_errors: "오류·장애", difficult_to_use: "사용 방법이 어려워요", too_many_notifications: "알림이 너무 많아요",
    privacy_concerns: "개인정보 우려", other: "기타", unspecified: "선택하지 않음"
  };
  function deletionReason(value) { return DELETION_REASONS[value] || value || "선택하지 않음"; }
  function deletionMonth(value) { return value ? value.slice(0, 7).replace("-", ".") : "-"; }
  function deletionError(error) {
    if (/PGRST202|42883/.test(String(error && error.code)) || /Could not find the function|does not exist/i.test(String(error && error.message)))
      return "탈퇴 현황 조회 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 새로고침해 주세요.";
    return friendly(error);
  }
  function deletionTable(headers, rows) {
    return el("div", { class: "table-wrap deletion-table-wrap", tabindex: "0", role: "region", "aria-label": headers.join(" · ") + " 목록" }, [
      el("table", { class: "deletion-table" + (headers.length > 3 ? " deletion-pending-table" : "") }, [
        el("thead", {}, [el("tr", {}, headers.map(function (t) { return el("th", { scope: "col", text: t }); }))]),
        el("tbody", {}, rows.map(function (cells) { return el("tr", {}, cells.map(function (c) { return el("td", {}, [typeof c === "string" ? document.createTextNode(c) : c]); })); }))
      ])
    ]);
  }
  function renderDeletions(content, months) {
    months = months || 12;
    content.textContent = "";
    var period = el("select", { "aria-label": "탈퇴 집계 기간" }, [3, 6, 12, 24].map(function (n) { return el("option", { value: n, selected: n === months, text: "최근 " + n + "개월" }); }));
    period.addEventListener("change", function () { renderDeletions(content, Number(period.value)); });
    content.appendChild(el("div", { class: "list-toolbar deletion-toolbar" }, [
      el("span", { class: "sub", text: "완료 통계·의견 조회 기간" }), period,
      el("button", { type: "button", class: "ghost small", text: "새로고침", onclick: function () { renderDeletions(content, months); } })
    ]));
    var summary = el("div", { class: "deletion-summary" }, [el("p", { class: "sub", role: "status", text: "탈퇴 통계를 불러오는 중…" })]);
    content.appendChild(summary);
    content.appendChild(el("p", { class: "sub deletion-explanation", text: "완료 통계는 최종 계정 삭제 월(한국 시간)을 기준으로 집계해요. 탈퇴 대기 목록은 조회 기간과 관계없이 현재 상태를 보여줘요." }));
    var pending = el("section", { class: "card" }, [panelHeading("현재 탈퇴 대기", "신청 후 7일이 지나면 자동 삭제 대상이 돼요. 유예 종료는 삭제 작업을 기다리는 상태예요. 좁은 화면에서는 표를 좌우로 스크롤하세요.")]);
    var notes = el("section", { class: "card" }, [panelHeading("탈퇴 완료 회원의 기타 의견", "계정 연결 없이 최대 1년 보관하는 의견이에요. 이름·계정 정보는 표시하지 않아요.")]);
    content.appendChild(pending); content.appendChild(notes);
    loadSummary();
    paged(pending, "admin_list_pending_deletions", {}, 50, function (items) {
      if (!items.length) return el("p", { class: "sub", text: "현재 탈퇴를 기다리는 회원이 없어요." });
      return deletionTable(["회원", "신청일", "유예 종료일", "상태", "선택 사유 / 의견"], items.map(function (item) {
        return [el("div", {}, [el("b", { text: item.name || "이름 없음" }), item.nickname ? el("div", { class: "sub", text: item.nickname }) : null]),
          kstLabel(item.requested_at), kstLabel(item.eligible_at), el("span", { class: "chip " + (item.is_ready ? "warn" : "soon"), text: item.is_ready ? "유예 종료" : "유예 중" }),
          el("div", { class: "deletion-reason-copy" }, [el("span", { text: deletionReason(item.reason_category) }), item.reason ? el("p", { class: "sub", text: item.reason }) : null])];
      }));
    });
    paged(notes, "admin_list_deletion_notes", { p_months: months }, 25, function (items) {
      if (!items.length) return el("p", { class: "sub", text: "선택한 기간에 보관 중인 기타 의견이 없어요." });
      return el("div", { class: "deletion-notes" }, items.map(function (item) { return el("article", { class: "deletion-note" }, [
        el("span", { class: "chip", text: deletionMonth(item.month) + " 탈퇴 완료" }), el("p", { text: item.reason })
      ]); }));
    });
    async function loadSummary() {
      try {
        var result = await sb.rpc("admin_get_deletion_summary", { p_months: months });
        if (!summary.isConnected) return;
        if (result.error) throw result.error;
        var data = result.data;
        if (!data || !Array.isArray(data.monthly) || !Array.isArray(data.reasons)) throw new Error("Invalid summary");
        summary.textContent = "";
        var stats = el("div", { class: "stats deletion-stats" });
        [["선택 기간 탈퇴 완료", data.completed_in_period, deletionMonth(data.from_month) + " ~ " + deletionMonth(data.to_month)],
          ["이번 달 탈퇴 완료", data.completed_this_month, "최종 삭제된 계정 수"],
          ["현재 탈퇴 대기", data.pending, "유예 중 " + data.grace + "명 포함"],
          ["유예 종료 · 삭제 대기", data.ready, "7일 유예 기간이 지난 계정"]].forEach(function (item) {
            stats.appendChild(el("div", { class: "card stat deletion-stat" }, [el("span", { text: item[0] }), el("b", { text: Number(item[1]).toLocaleString("ko-KR") + "명" }), el("span", { text: item[2] })]));
          });
        summary.appendChild(stats);
        var monthly = el("section", { class: "card dashboard-panel" }, [panelHeading("월별 탈퇴 완료", "기록이 없는 달은 0명으로 표시해요. 좌우로 스크롤해 전체 기간을 확인하세요.")]);
        var maximum = Math.max.apply(null, [1].concat(data.monthly.map(function (m) { return Number(m.count); })));
        var chart = el("ol", { class: "deletion-chart", "aria-label": "월별 탈퇴 완료 회원 수" });
        data.monthly.forEach(function (m) {
          chart.appendChild(el("li", {}, [el("span", { class: "deletion-chart-count", text: m.count + "명" }),
            el("div", { class: "deletion-chart-track", "aria-hidden": "true" }, [el("span", { class: "deletion-chart-fill", style: "height:" + Number(m.count) / maximum * 100 + "%" })]),
            el("span", { class: "deletion-chart-month", text: deletionMonth(m.month).slice(2) })]));
        });
        monthly.appendChild(el("div", { class: "deletion-chart-wrap", tabindex: "0", role: "region", "aria-label": "월별 탈퇴 차트, 가로로 스크롤" }, [chart]));
        var reasons = el("section", { class: "card dashboard-panel" }, [panelHeading("탈퇴 사유", "선택 기간에 최종 삭제된 계정 기준")]);
        if (!data.reasons.length) reasons.appendChild(el("p", { class: "sub", text: "선택한 기간의 탈퇴 사유 집계가 없어요." }));
        else reasons.appendChild(deletionTable(["사유", "회원 수", "비율"], data.reasons.map(function (r) { return [deletionReason(r.category), r.count + "명", data.completed_in_period ? (Number(r.count) / Number(data.completed_in_period) * 100).toFixed(1) + "%" : "0.0%"]; })));
        summary.appendChild(el("div", { class: "dashboard-grid deletion-charts" }, [monthly, reasons]));
      } catch (error) { if (summary.isConnected) { summary.textContent = ""; summary.appendChild(message(deletionError(error))); } }
    }
    function paged(panel, rpc, args, size, renderItems) {
      var offset = 0, request = 0;
      var list = el("div"), pageText = el("span", { class: "sub" });
      var prev = el("button", { type: "button", class: "ghost small", text: "이전", "aria-label": rpc === "admin_list_pending_deletions" ? "탈퇴 대기 이전 페이지" : "기타 의견 이전 페이지", onclick: function () { offset = Math.max(0, offset - size); load(); } });
      var next = el("button", { type: "button", class: "ghost small", text: "다음", "aria-label": rpc === "admin_list_pending_deletions" ? "탈퇴 대기 다음 페이지" : "기타 의견 다음 페이지", onclick: function () { offset += size; load(); } });
      panel.appendChild(list); panel.appendChild(el("div", { class: "pagination deletion-pagination" }, [pageText, el("div", { class: "row" }, [prev, next])]));
      async function load() {
        var current = ++request;
        prev.disabled = true; next.disabled = true; pageText.textContent = "";
        list.textContent = ""; list.appendChild(el("p", { class: "sub", role: "status", text: "불러오는 중…" }));
        try {
          var result = await sb.rpc(rpc, Object.assign({}, args, { p_limit: size, p_offset: offset }));
          if (!panel.isConnected || current !== request) return;
          if (result.error) throw result.error;
          if (!result.data || !Array.isArray(result.data.items)) throw new Error("Invalid list");
          var total = Number(result.data.total), items = result.data.items;
          if (offset > 0 && !items.length) { offset = Math.max(0, Math.ceil(total / size) - 1) * size; return load(); }
          list.textContent = ""; list.appendChild(renderItems(items));
          pageText.textContent = (total ? offset + 1 : 0) + "–" + (offset + items.length) + " / 전체 " + total + "건";
          prev.disabled = offset === 0; next.disabled = offset + items.length >= total;
        } catch (error) {
          if (!panel.isConnected || current !== request) return;
          list.textContent = ""; list.appendChild(message(deletionError(error)));
          list.appendChild(el("button", { type: "button", class: "ghost small", text: "다시 불러오기", onclick: load }));
        }
      }
      load();
    }
  }

  // ---- 이용 현황: 기능별로 만든 건수·쓴 회원 수·일별 추이(2026-12-10, SPEC-045).
  // 서버 admin_get_feature_usage가 서비스 표의 시각만 세어 숫자만 돌려준다. 이름·연락처는 받지 않는다.
  var USAGE_METRICS = [
    ["signup", "회원·동호회", "새 가입", "가입 완료한 회원을 가입일 기준으로 세요."],
    ["club_create", "회원·동호회", "동호회 만들기", "동호회를 만든 날짜 기준이에요."],
    ["club_join", "회원·동호회", "동호회 가입", "앱 계정이 연결된 회원의 가입일 기준이에요. 동호회를 만든 사람의 자동 가입은 제외해요."],
    ["club_match", "경기", "동호회 경기 만들기", "동호회 경기를 만든 날짜 기준이에요. 경기 개최일이나 완료 여부와는 달라요."],
    ["match_room", "경기", "매치룸 만들기", "동호회에 속하지 않은 매치룸을 만든 날짜 기준이에요."],
    ["vote", "경기", "출석 투표", "현재 남아 있는 투표를 마지막으로 선택한 날짜에 한 번씩 세요. 선택을 바꾼 횟수나 실제 출석 인원은 아니에요."],
    ["game_result", "경기", "결과 입력한 게임", "완료된 게임을 종료 시각 기준으로 세요. 종료 시각이 없으면 결과 수정 시각을 사용해요. 회원 수는 결과를 입력한 회원 수예요."],
    ["session_comment", "경기", "경기방 댓글", "회원이 쓴 경기방 댓글의 작성일 기준이에요. 시스템 댓글은 제외해요."],
    ["post", "게시판", "게시글", "게시글 작성일 기준이에요. 가입 환영·생일 등 자동 소식은 제외해요."],
    ["comment", "게시판", "게시글 댓글", "회원이 쓴 게시글 댓글의 작성일 기준이에요. 시스템 댓글은 제외해요."],
    ["lesson_group", "레슨", "코치 레슨방 만들기", "코치 레슨방을 만든 날짜 기준이에요. 실제 수업 횟수는 아니에요."],
    ["lesson_personal", "레슨", "개인 레슨방 만들기", "개인 레슨방을 만든 날짜 기준이에요. 실제 수업 횟수는 아니에요."],
    ["lesson_journal", "레슨", "레슨 일지", "레슨 일지를 작성한 날짜 기준이에요."],
    ["fee", "회비·정산", "회비 상태 기록", "납부·면제·유예 등 현재 남은 회비 기록을 마지막 수정일에 한 번씩 세요. 납부 건수·금액이나 수정 횟수는 아니에요."],
    ["ledger", "회비·정산", "장부 기록", "장부 항목을 만든 날짜 기준이에요. 거래일이나 수입·지출 금액은 아니에요."],
    ["settlement", "회비·정산", "정산 만들기", "정산을 만든 날짜 기준이에요. 정산 완료 여부와는 달라요."],
    ["personal_schedule", "개인", "개인 일정", "개인 일정을 만든 날짜 기준이에요. 일정 당일이 아니에요."],
    ["tournament_record", "개인", "대회 기록", "대회 기록을 등록한 날짜 기준이에요. 대회 개최일이 아니에요."]
  ];
  var usageRequest = 0;
  function usageInfo(key) {
    var found = USAGE_METRICS.find(function (m) { return m[0] === key; });
    return found ? { group: found[1], label: found[2], note: found[3] } : { group: "기타", label: key, note: "서버에서 제공한 기능별 기록 건수예요." };
  }
  function usageError(error) {
    if (/PGRST202|42883/.test(String(error && error.code)) || /Could not find the function|does not exist/i.test(String(error && error.message)))
      return "이용 현황 조회 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 새로고침해 주세요.";
    return friendly(error);
  }
  function usageNumber(n) { return Number(n || 0).toLocaleString("ko-KR"); }
  // 이전 같은 길이 기간과 비교한 차이. 늘면 초록, 줄면 노랑, 같으면 회색.
  function usageChange(total, prev) {
    var diff = Number(total) - Number(prev);
    if (!diff) return el("span", { class: "chip", text: "변화 없음" });
    var text = (diff > 0 ? "▲ " : "▼ ") + usageNumber(Math.abs(diff));
    if (Number(prev) > 0) text += " (" + (diff > 0 ? "+" : "") + Math.round(diff / Number(prev) * 100) + "%)";
    else text += " (새로 생김)";
    return el("span", { class: "chip " + (diff > 0 ? "live" : "warn"), text: text });
  }
  // "YYYY-MM-DD" + i일 → ISO 날짜·표시 날짜·요일. 기기 시간대와 상관없이 계산한다. (Updated: 2026-12-10)
  function usageDay(from, i) {
    var p = String(from).split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + i));
    return { iso: d.toISOString().slice(0, 10), label: String(d.getUTCMonth() + 1).padStart(2, "0") + "." + String(d.getUTCDate()).padStart(2, "0"), monthDay: (d.getUTCMonth() + 1) + "월 " + d.getUTCDate() + "일", weekday: d.getUTCDay() };
  }
  // 현재 조회한 숫자만 CSV로 저장한다. 한글·따옴표·줄바꿈을 보존하고 문자열의 수식 실행을 막는다. (2026-12-10)
  function downloadUsageCsv(filename, rows) {
    var csv = "\uFEFF" + rows.map(function (row) {
      return row.map(function (value) {
        var cell = String(value == null ? "" : value);
        if (typeof value === "string" && /^[\s\uFEFF]*[=+@-]/.test(cell)) cell = "'" + cell;
        return '"' + cell.replace(/"/g, '""') + '"';
      }).join(",");
    }).join("\r\n") + "\r\n";
    var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    var link = el("a", { href: url, download: filename });
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000); }
  }
  // 정렬·기능 선택 유지, 날짜별 수치 선택, 집계 의미와 CSV 내보내기를 추가했다. (Updated: 2026-12-10)
  function renderUsage(content, days, selected, order) {
    days = days || 30;
    selected = selected || "all";
    order = order || "group";
    var current = ++usageRequest;
    content.textContent = "";
    var period = el("select", { "aria-label": "이용 현황 기간" }, [7, 30, 90].map(function (n) { return el("option", { value: n, selected: n === days, text: "최근 " + n + "일" }); }));
    period.addEventListener("change", function () { renderUsage(content, Number(period.value), selected, order); });
    content.appendChild(el("div", { class: "list-toolbar" }, [
      el("span", { class: "sub", text: "조회 기간(오늘 포함)" }), period,
      el("button", { type: "button", class: "ghost small", text: "새로고침", onclick: function () { renderUsage(content, days, selected, order); } })
    ]));
    var body = el("div", {}, [el("p", { class: "sub", role: "status", text: "이용 현황을 불러오는 중…" })]);
    content.appendChild(body);
    content.appendChild(el("p", { class: "sub usage-note", text: "한국 시간 날짜 기준이에요. 심사관 계정이 한 일은 빼고, 지워진 글·경기는 세지 않아요. 미니게임·화면 조회처럼 서버에 남지 않는 사용은 셀 수 없어요. 이용 회원 수는 기록에 연결된 회원을 기능별로 중복 없이 세므로, 기능별 회원 수를 더하면 전체 회원 수와 달라요." }));
    load();
    async function load() {
      try {
        var result = await sb.rpc("admin_get_feature_usage", { p_days: days });
        if (!body.isConnected || current !== usageRequest) return;
        if (result.error) throw result.error;
        var data = result.data;
        if (!data || !Array.isArray(data.metrics) || !data.active) throw new Error("Invalid usage");
        draw(data);
      } catch (error) {
        if (!body.isConnected || current !== usageRequest) return;
        body.textContent = ""; body.appendChild(message(usageError(error)));
        body.appendChild(el("button", { type: "button", class: "ghost small", text: "다시 불러오기", onclick: function () { renderUsage(content, days, selected, order); } }));
      }
    }
    function draw(data) {
      body.textContent = "";
      var byKey = {};
      data.metrics.forEach(function (m) { byKey[m.key] = m; });
      var signup = byKey.signup || { total: 0, prev: 0 };
      var features = data.metrics.filter(function (m) { return m.key !== "signup"; });
      var top = features.slice().sort(function (a, b) { return Number(b.total) - Number(a.total); })[0];
      var prevFrom = usageDay(data.from, -days).iso, prevTo = usageDay(data.from, -1).iso;
      body.appendChild(el("div", { class: "usage-period-note" }, [
        el("p", { text: "조회 " + data.from + " ~ " + data.to + " · 비교 " + prevFrom + " ~ " + prevTo + " (한국 시간)" }),
        el("p", { class: "sub", text: "오늘은 집계 중이에요. 이전 기간은 하루 전체를 포함하므로 증감 수치는 오늘 활동에 따라 달라져요. 최근 접속은 선택한 기간과 관계없이 현재 기준이에요." })
      ]));
      var stats = el("div", { class: "stats usage-stats" });
      [["새 가입", usageNumber(signup.total) + "명", usageChange(signup.total, signup.prev), "이전 " + days + "일과 비교"],
        ["기능을 쓴 회원", usageNumber(data.feature_users) + "명", usageChange(data.feature_users, data.prev_feature_users), "가입 외 기능 기록이 있는 회원 · 중복 제외"],
        ["최근 7일 접속", usageNumber(data.active.d7) + "명", null, "24시간 " + usageNumber(data.active.d1) + "명 · 30일 " + usageNumber(data.active.d30) + "명"],
        ["기록이 가장 많은 기능", top && Number(top.total) > 0 ? usageInfo(top.key).label : "아직 없음", null, top && Number(top.total) > 0 ? usageNumber(top.total) + "건 · " + usageNumber(top.users) + "명" : "선택한 기간에 만든 기록이 없어요"]
      ].forEach(function (item) {
        stats.appendChild(el("div", { class: "card stat usage-stat" }, [el("span", { text: item[0] }), el("b", { text: item[1] }), item[2], el("span", { text: item[3] })]));
      });
      body.appendChild(stats);

      var chartPanel = el("section", { class: "card dashboard-panel usage-chart-panel" });
      var tablePanel = el("section", { class: "card dashboard-panel" }, [panelHeading("기능별 이용", "기능 이름을 누르면 집계 기준과 일별 추이를 볼 수 있어요. CSV는 선택한 기간의 전체 기능을 저장해요. 좁은 화면에서는 표를 좌우로 밀어 보세요.")]);
      var buttons = [];
      function drawChart() {
        chartPanel.textContent = "";
        var daily, title;
        if (selected !== "all" && byKey[selected]) { daily = byKey[selected].daily || []; title = usageInfo(selected).label; }
        else {
          selected = "all"; title = "전체 기능 합계(가입 제외)";
          daily = (features[0] && features[0].daily || []).map(function (_, i) { return features.reduce(function (sum, m) { return sum + Number((m.daily || [])[i] || 0); }, 0); });
        }
        var sum = daily.reduce(function (a, b) { return a + Number(b); }, 0);
        chartPanel.appendChild(panelHeading("일별 추이 · " + title, usageDay(data.from, 0).label + " ~ " + usageDay(data.from, daily.length - 1).label + " · 합계 " + usageNumber(sum) + "건",
          selected !== "all" ? el("button", { type: "button", class: "text-button", text: "전체 합계 보기", onclick: function () { selected = "all"; drawChart(); syncButtons(); } }) : null));
        chartPanel.appendChild(el("p", { class: "sub usage-definition", text: selected === "all" ? "가입을 제외한 기능별 기록 건수의 합계예요. 앱 방문 횟수나 이용 회원 수는 아니에요." : usageInfo(selected).note }));
        var maximum = Math.max.apply(null, [1].concat(daily.map(Number)));
        var dense = daily.length > 31;
        var chart = el("ol", { class: "usage-chart" + (dense ? " dense" : ""), "aria-label": title + " 일별 건수" });
        var detail = el("p", { class: "usage-day-detail", role: "status", "aria-live": "polite" });
        var dayButtons = [];
        function pickDay(index) {
          dayButtons.forEach(function (button, i) { button.setAttribute("aria-pressed", String(i === index)); button.tabIndex = i === index ? 0 : -1; });
          detail.textContent = usageDay(data.from, index).iso + " · " + title + " · " + usageNumber(daily[index]) + "건" + (index === daily.length - 1 ? " (오늘 집계 중)" : "");
        }
        daily.forEach(function (n, i) {
          var day = usageDay(data.from, i);
          var showLabel = !dense || day.weekday === 1 || i === daily.length - 1;
          var bar = el("button", { type: "button", class: "usage-chart-bar", title: day.monthDay + " " + n + "건", "aria-label": day.monthDay + " " + n + "건", onclick: function () { pickDay(i); }, onkeydown: function (event) {
            var next = { ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(daily.length - 1, i + 1), Home: 0, End: daily.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault(); pickDay(next); dayButtons[next].focus();
          } }, [
            el("span", { class: "usage-chart-count", "aria-hidden": "true", text: Number(n) > 0 && !dense ? String(n) : "" }),
            el("div", { class: "deletion-chart-track", "aria-hidden": "true" }, [el("span", { class: "deletion-chart-fill", style: "height:" + Number(n) / maximum * 100 + "%" })]),
            el("span", { class: "usage-chart-day", "aria-hidden": "true", text: showLabel ? day.label : "" })
          ]);
          dayButtons.push(bar);
          chart.appendChild(el("li", { class: day.weekday === 0 || day.weekday === 6 ? "weekend" : null, "aria-label": day.monthDay + " " + n + "건" }, [bar]));
        });
        chartPanel.appendChild(el("div", { class: "deletion-chart-wrap", tabindex: "0", role: "region", "aria-label": "일별 추이 차트, 가로로 스크롤" }, [chart]));
        chartPanel.appendChild(detail);
        chartPanel.appendChild(el("p", { class: "sub usage-chart-hint", text: (dense ? "날짜는 월요일마다 표시해요. " : "") + "막대를 누르면 날짜와 건수를 확인할 수 있어요. 키보드는 좌우 방향키로 이동하세요." }));
        if (daily.length) pickDay(daily.length - 1);
      }
      function syncButtons() { buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.key === selected)); }); }

      var sort = el("select", { "aria-label": "기능 정렬" }, [["group", "기능 묶음순"], ["total", "기록 건수 많은순"], ["users", "이용 회원 많은순"]].map(function (option) { return el("option", { value: option[0], selected: option[0] === order, text: option[1] }); }));
      sort.addEventListener("change", function () { order = sort.value; drawRows(); });
      var exportFeedback = el("p", { class: "sub", role: "status" });
      function exportCsv(daily) {
        try {
          var rows;
          if (daily) {
            rows = [["날짜(KST·마지막 날 집계 중)", "전체 기능 합계(가입 제외)"].concat(data.metrics.map(function (m) { return usageInfo(m.key).label; }))];
            for (var i = 0; i < days; i++) {
              rows.push([usageDay(data.from, i).iso, features.reduce(function (sum, m) { return sum + Number(m.daily[i]); }, 0)].concat(data.metrics.map(function (m) { return Number(m.daily[i]); })));
            }
          } else {
            rows = [["조회 시작일(KST)", "조회 종료일(KST·오늘 집계 중)", "비교 시작일(KST)", "비교 종료일(KST)", "묶음", "기능", "기록 건수", "이전 기간 건수", "증감 건수", "이용 회원 수", "집계 기준"]].concat(data.metrics.map(function (m) {
              var info = usageInfo(m.key);
              return [data.from, data.to, prevFrom, prevTo, info.group, info.label, Number(m.total), Number(m.prev), Number(m.total) - Number(m.prev), Number(m.users), info.note];
            }));
          }
          downloadUsageCsv("baekok-usage-" + (daily ? "daily-" : "summary-") + data.from + "-" + data.to + ".csv", rows);
          exportFeedback.textContent = "CSV 다운로드를 시작했어요. 오늘 수치는 집계 중이에요.";
        } catch (_) { exportFeedback.textContent = "CSV를 저장하지 못했어요. 다시 시도해 주세요."; }
      }
      tablePanel.appendChild(el("div", { class: "list-toolbar usage-table-tools" }, [sort,
        el("button", { type: "button", class: "ghost small", text: "요약 CSV", onclick: function () { exportCsv(false); } }),
        el("button", { type: "button", class: "ghost small", text: "일별 CSV", onclick: function () { exportCsv(true); } })
      ]));
      tablePanel.appendChild(exportFeedback);
      var tbody = el("tbody");
      // 건수와 이용 폭을 따로 비교할 수 있게 표만 정렬한다. 차트 선택과 서버 조회는 유지한다. (2026-12-10)
      function drawRows() {
        tbody.textContent = ""; buttons = [];
        var rows = [], lastGroup = null, metrics = data.metrics.slice();
        if (order !== "group") metrics.sort(function (a, b) { return Number(b[order]) - Number(a[order]) || String(a.key).localeCompare(String(b.key)); });
        metrics.forEach(function (m) {
          var info = usageInfo(m.key);
          if (order === "group" && info.group !== lastGroup) {
            lastGroup = info.group;
            rows.push(el("tr", { class: "usage-group-row" }, [el("th", { scope: "colgroup", colspan: "4", text: info.group })]));
          }
          var pick = el("button", { type: "button", class: "usage-pick", title: info.note, "data-key": m.key, "aria-pressed": String(m.key === selected), onclick: function () { selected = m.key; drawChart(); syncButtons(); chartPanel.scrollIntoView({ block: "nearest" }); } }, [info.label]);
          buttons.push(pick);
          rows.push(el("tr", {}, [el("td", {}, [pick]), el("td", { text: usageNumber(m.total) + "건" }), el("td", {}, [usageChange(m.total, m.prev)]), el("td", { text: usageNumber(m.users) + "명" })]));
        });
        rows.forEach(function (row) { tbody.appendChild(row); });
      }
      tablePanel.appendChild(el("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": "기능별 이용 표" }, [
        el("table", { class: "usage-table" }, [
          el("thead", {}, [el("tr", {}, ["기능", "기록 건수", "이전 " + days + "일 대비", "이용 회원"].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
          tbody
        ])
      ]));
      drawRows(); drawChart();
      body.appendChild(chartPanel);
      body.appendChild(tablePanel);
    }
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
      // (Updated: 2026-12-10) 자세히 → 회원 상세(문의 대응용). 정지·해제 버튼은 그대로 둔다.
      action: function (m, showPanel, reload) {
        return el("div", { class: "row list-actions" }, [
          el("button", { type: "button", class: "ghost small", text: "자세히", "aria-label": m.name + " 자세히", onclick: function () { renderMemberDetail(content, m.id, function () { renderMembers(content); }); } }),
          el("button", { type: "button", class: "ghost small", text: m.suspension ? "해제" : "정지", onclick: function () {
            showPanel(suspensionPanel(m.id, m.name, m.suspension, function () { updateBadges(); reload(); }));
          } })
        ]);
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
      // (Updated: 2026-12-10) 자세히 → 동호회 상세(운영진 변경). 숨기기 버튼은 그대로 둔다.
      action: function (c, showPanel, reload) {
        return el("div", { class: "row list-actions" }, [
          el("button", { type: "button", class: "ghost small", text: "자세히", "aria-label": c.name + " 자세히", onclick: function () { renderClubDetail(content, c.id, function () { renderClubs(content); }); } }),
          el("button", { type: "button", class: "ghost small", text: c.hidden ? "숨김 해제" : "숨기기", onclick: function () {
            showPanel(clubHidePanel(c, function () { updateBadges(); reload(); }));
          } })
        ]);
      },
    });
  }

  // ---- 재방문·전환(2026-12-10, SPEC-045). 서버 admin_get_retention / admin_get_funnel을 쓴다.
  // 앱을 연 날은 2026-12-10부터 서버가 하루 한 줄씩 남긴다. 그전 날·주는 0이 아니라 "기록 전"으로 보인다.
  var FUNNEL_STEPS = {
    signup: ["가입", "기간 안에 가입한 회원"],
    joined: ["함께 칠 곳 찾기", "동호회에 가입(만든 사람 포함)했거나 매치룸에 들어감"],
    played: ["경기 배정", "대진표에 이름이 들어감(동호회 경기·매치룸)"],
    finished: ["결과가 있는 경기 참여", "참여한 게임에 결과가 있음 · 본인이 입력했는지는 구분하지 않음"]
  };
  var retentionRequest = 0;
  function retentionError(error) {
    if (/PGRST202|42883/.test(String(error && error.code)) || /Could not find the function|does not exist/i.test(String(error && error.message)))
      return "재방문·전환 조회 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 새로고침해 주세요.";
    return friendly(error);
  }
  function shortDay(value) { var p = String(value).split("-"); return p[1] + "." + p[2]; }
  function addDays(value, n) { var p = String(value).split("-").map(Number); var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)); return d.toISOString().slice(0, 10); }
  function percent(part, whole) { return whole > 0 ? Math.round(part / whole * 1000) / 10 : 0; }
  // 관측 중/부분 기록·퍼널 표본/분모를 구분하고 패널별 재조회와 CSV를 제공한다. (Updated: 2026-12-10, TASK-212)
  function renderRetention(content, funnelDays) {
    funnelDays = funnelDays === undefined ? 30 : funnelDays;
    var current = ++retentionRequest;
    var funnelRequest = 0;
    content.textContent = "";
    content.appendChild(el("div", { class: "list-toolbar" }, [
      el("button", { type: "button", class: "ghost small", text: "새로고침", onclick: function () { renderRetention(content, funnelDays); } })
    ]));
    var activeBox = el("div", {}, [el("p", { class: "sub", role: "status", text: "불러오는 중…" })]);
    var funnelPanel = el("section", { class: "card dashboard-panel retention-panel" });
    var cohortBox = el("div");
    content.appendChild(activeBox); content.appendChild(funnelPanel); content.appendChild(cohortBox);
    loadRetention(); loadFunnel();

    async function loadRetention() {
      var result;
      try { result = await sb.rpc("admin_get_retention", { p_weeks: 8 }); } catch (error) { result = { error: error }; }
      if (!activeBox.isConnected || current !== retentionRequest) return;
      activeBox.textContent = ""; cohortBox.textContent = "";
      var d = result.data;
      if (result.error || !d || !d.active || !Array.isArray(d.daily) || !Array.isArray(d.cohorts)) {
        activeBox.appendChild(message(retentionError(result.error)));
        activeBox.appendChild(el("button", { type: "button", class: "ghost small", text: "재방문 다시 불러오기", onclick: loadRetention }));
        return;
      }
      activeBox.appendChild(el("p", { class: "msg info", text: "앱을 연 날은 " + d.tracking_since.replace(/-/g, ".") + "부터 기록해요. 그전 날짜는 '기록 전'으로 보여요. 심사관 계정은 빼요." }));
      activeBox.appendChild(el("p", { class: "sub", text: "한국 시간 " + (d.as_of ? kstLabel(d.as_of) : d.today) + " 기준 · 오늘은 집계 중이에요. 최근 7일 기록 범위 " + (d.coverage && d.coverage.d7_from || (addDays(d.today, -6) < d.tracking_since ? d.tracking_since : addDays(d.today, -6))) + " ~ " + d.today + " · 최근 30일 기록 범위 " + (d.coverage && d.coverage.d30_from || (addDays(d.today, -29) < d.tracking_since ? d.tracking_since : addDays(d.today, -29))) + " ~ " + d.today }));
      var stats = el("div", { class: "stats usage-stats" });
      [["오늘 앱을 연 회원", d.active.d1, "한국 시간 오늘"], ["최근 7일", d.active.d7, "7일 안에 한 번이라도 연 회원"], ["최근 30일", d.active.d30, "30일 안에 한 번이라도 연 회원"]].forEach(function (x) {
        stats.appendChild(el("div", { class: "card stat usage-stat" }, [el("span", { text: x[0] }), el("b", { text: Number(x[1]).toLocaleString("ko-KR") + "명" }), el("span", { text: x[2] })]));
      });
      activeBox.appendChild(stats);
      var chartPanel = el("section", { class: "card dashboard-panel retention-panel" }, [panelHeading("일별 앱을 연 회원", "최근 30일. 같은 날 여러 번 열어도 한 명으로 세요.")]);
      var maximum = Math.max.apply(null, [1].concat(d.daily.map(function (x) { return Number(x.active || 0); })));
      var chart = el("ol", { class: "ret-chart", "aria-label": "일별 앱을 연 회원 수" });
      var dayDetail = el("p", { class: "usage-day-detail", role: "status", "aria-live": "polite" }), dayButtons = [];
      function selectDay(index) {
        var day = d.daily[index];
        dayButtons.forEach(function (button, i) { button.setAttribute("aria-pressed", String(i === index)); button.tabIndex = i === index ? 0 : -1; });
        dayDetail.textContent = day.day + " · " + (day.active == null ? "기록 전" : day.active + "명") + (day.day === d.today ? " · 오늘 집계 중" : "");
      }
      d.daily.forEach(function (x, i) {
        var tracked = x.active !== null && x.active !== undefined;
        var label = shortDay(x.day) + " " + (tracked ? x.active + "명" : "기록 전");
        var button = el("button", { type: "button", class: "ret-chart-button", title: label, "aria-label": x.day + " " + (tracked ? x.active + "명" : "기록 전"), onclick: function () { selectDay(i); }, onkeydown: function (event) {
          var index = { ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(d.daily.length - 1, i + 1), Home: 0, End: d.daily.length - 1 }[event.key];
          if (index === undefined) return;
          event.preventDefault(); selectDay(index); dayButtons[index].focus();
        } }, [
          el("span", { class: "ret-chart-count", "aria-hidden": "true", text: tracked && Number(x.active) > 0 ? String(x.active) : "" }),
          el("span", { class: "ret-chart-track", "aria-hidden": "true" }, [tracked ? el("span", { class: "ret-chart-fill", style: "height:" + Number(x.active) / maximum * 100 + "%" }) : null]),
          el("span", { class: "ret-chart-day", "aria-hidden": "true", text: i % 5 === 0 || i === d.daily.length - 1 ? shortDay(x.day) : "" })
        ]);
        dayButtons.push(button);
        chart.appendChild(el("li", { class: tracked ? null : "untracked", "aria-label": label }, [button]));
      });
      var chartWrap = el("div", { class: "ret-chart-wrap", tabindex: "0", role: "region", "aria-label": "일별 차트, 가로로 스크롤" }, [chart]);
      chartPanel.appendChild(chartWrap);
      chartPanel.appendChild(dayDetail);
      chartPanel.appendChild(el("p", { class: "sub", text: "막대를 누르면 날짜와 수치를 확인할 수 있어요. 키보드는 좌우 방향키로 이동하세요." }));
      if (d.daily.length) selectDay(d.daily.length - 1);
      activeBox.appendChild(chartPanel);
      chartWrap.scrollLeft = chartWrap.scrollWidth;

      var cohortPanel = el("section", { class: "card dashboard-panel retention-panel" }, [panelHeading("가입 주별 재방문율",
        "그 주(월~일)에 가입한 회원 중 N주 뒤 그 주에 앱을 한 번이라도 연 비율이에요. 예: 12.01 주 가입 10명 중 3명이 다음 주에 열었다면 '1주 뒤 30%'.")]);
      var weeks = 8;
      var head = el("tr", {}, [el("th", { scope: "col", text: "가입 주" }), el("th", { scope: "col", text: "가입" })].concat(
        Array.from({ length: weeks }, function (_, k) { return el("th", { scope: "col", text: (k + 1) + "주 뒤" }); })));
      var rows = d.cohorts.map(function (c) {
        var cells = [el("th", { scope: "row", text: shortDay(c.week_start) + "~" + shortDay(addDays(c.week_start, 6)) }), el("td", { text: c.size + "명" })];
        for (var k = 1; k <= weeks; k++) {
          var w = (c.weeks || []).find(function (x) { return Number(x.k) === k; });
          if (!w) { cells.push(el("td", { class: "ret-cell future", text: "대기", title: "아직 시작하지 않은 관측 주예요." })); continue; }
          if (!w.tracked) { cells.push(el("td", { class: "ret-cell untracked", text: "기록 전" })); continue; }
          if (!c.size) { cells.push(el("td", { class: "ret-cell", text: "가입자 없음" })); continue; }
          var rate = percent(Number(w.active), Number(c.size));
          var start = addDays(c.week_start, 7 * k), end = addDays(start, 6), ongoing = end >= d.today;
          cells.push(el("td", { class: "ret-cell" + (ongoing ? " ongoing" : ""), title: start + " ~ " + end + " · 관측 " + (start < d.tracking_since ? d.tracking_since : start) + " ~ " + (end > d.today ? d.today : end) + " · " + w.active + "/" + c.size + "명" + (w.partial ? " · 부분 기록" : "") + (ongoing ? " · 집계 중" : " · 관측 주 종료"), style: "background-color:rgba(35,108,229," + (0.06 + rate / 100 * 0.5).toFixed(3) + ")" }, [
            el("b", { text: rate + "%" + (w.partial ? "*" : "") }), el("span", { class: "sub", text: w.active + "/" + c.size + "명" }), el("span", { class: "sub ret-cell-state", text: (ongoing ? "집계 중" : "관측 주 종료") + (w.partial ? " · 부분 기록" : "") })
          ]));
        }
        return el("tr", {}, cells);
      });
      cohortPanel.appendChild(el("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": "가입 주별 재방문율 표" }, [el("table", { class: "ret-table" }, [el("thead", {}, [head]), el("tbody", {}, rows)])]));
      cohortPanel.appendChild(el("p", { class: "sub ret-note", text: "집계 중인 주는 완료된 주와 직접 비교하지 마세요. *는 주 중간부터 기록돼 실제보다 낮을 수 있다는 뜻이에요. 대기는 아직 오지 않은 주예요. 가입자가 적으면 한두 명으로도 비율이 크게 바뀌어요. 계정 삭제로 과거 가입자 수와 비율도 달라질 수 있어요. 좁은 화면에서는 표를 좌우로 밀어 보세요." }));
      var exportFeedback = el("p", { class: "sub", role: "status" });
      // 미기록은 빈 숫자 칸과 상태로 저장하여 0명/0%와 구분한다. (Created: 2026-12-10)
      function exportRetention(kind) {
        try {
          var rows;
          if (kind === "daily") {
            rows = [["날짜(KST)", "앱을 연 회원 수", "관측 상태", "기록 시작일", "조회 시각(ISO)"]].concat(d.daily.map(function (day) { return [day.day, day.active == null ? "" : Number(day.active), day.active == null ? "기록 전" : day.day === d.today ? "집계 중" : "관측일 종료", d.tracking_since, d.as_of || ""]; }));
          } else {
            rows = [["가입 주 시작일(KST)", "가입 회원 수", "N주 뒤", "관측 시작일", "관측 종료일", "실제 기록 시작일", "실제 기록 종료일", "재방문 회원 수", "재방문율(%)", "관측 상태", "부분 기록", "기록 시작일", "조회 시각(ISO)"]];
            d.cohorts.forEach(function (cohort) {
              for (var k = 1; k <= weeks; k++) {
                var week = (cohort.weeks || []).find(function (w) { return Number(w.k) === k; });
                var start = addDays(cohort.week_start, 7 * k), end = addDays(start, 6), tracked = week && week.tracked;
                rows.push([cohort.week_start, Number(cohort.size), k, start, end, tracked ? (start < d.tracking_since ? d.tracking_since : start) : "", tracked ? (end > d.today ? d.today : end) : "", tracked && cohort.size ? Number(week.active) : "", tracked && cohort.size ? percent(Number(week.active), Number(cohort.size)) : "", !week ? "대기" : !tracked ? "기록 전" : !cohort.size ? "가입자 없음" : end >= d.today ? "집계 중" : "관측 주 종료", tracked ? (week.partial ? "예" : "아니오") : "", d.tracking_since, d.as_of || ""]);
              }
            });
          }
          downloadUsageCsv("baekok-retention-" + kind + "-" + d.today + ".csv", rows);
          exportFeedback.textContent = "CSV 다운로드를 시작했어요. 진행 중·미기록 상태를 함께 확인해 주세요.";
        } catch (_) { exportFeedback.textContent = "CSV를 저장하지 못했어요. 다시 시도해 주세요."; }
      }
      cohortPanel.appendChild(el("div", { class: "row ret-export-controls" }, [el("button", { type: "button", class: "ghost small", text: "일별 접속 CSV", onclick: function () { exportRetention("daily"); } }), el("button", { type: "button", class: "ghost small", text: "재방문율 CSV", onclick: function () { exportRetention("cohorts"); } })]));
      cohortPanel.appendChild(exportFeedback);
      cohortBox.appendChild(cohortPanel);
    }

    async function loadFunnel() {
      var request = ++funnelRequest;
      funnelPanel.textContent = "";
      var period = el("select", { "aria-label": "전환 가입 기간" }, [[7, "최근 7일 가입"], [30, "최근 30일 가입"], [90, "최근 90일 가입"], [null, "전체 가입자"]].map(function (o) {
        return el("option", { value: o[0] === null ? "all" : o[0], selected: o[0] === funnelDays, text: o[1] });
      }));
      period.addEventListener("change", function () { funnelDays = period.value === "all" ? null : Number(period.value); loadFunnel(); });
      funnelPanel.appendChild(panelHeading("가입 후 단계별 전환", "선택 기간에 가입한 회원의 누적 도달 현황이에요. 단계별 조건을 모두 충족한 회원만 다음 단계에 세요.", period));
      var box = el("div", {}, [el("p", { class: "sub", role: "status", text: "불러오는 중…" })]);
      funnelPanel.appendChild(box);
      var result;
      try { result = await sb.rpc("admin_get_funnel", { p_days: funnelDays }); } catch (error) { result = { error: error }; }
      if (!box.isConnected || current !== retentionRequest || request !== funnelRequest) return;
      box.textContent = "";
      var d = result.data;
      if (result.error || !d || !Array.isArray(d.steps)) { box.appendChild(message(retentionError(result.error))); box.appendChild(el("button", { type: "button", class: "ghost small", text: "퍼널 다시 불러오기", onclick: loadFunnel })); return; }
      var from = d.from || (funnelDays == null ? "전체" : addDays(d.to, -(funnelDays - 1)));
      box.appendChild(el("p", { class: "sub funnel-period", text: "가입 기준 " + from + " ~ " + d.to + " (한국 시간) · 도달 여부는 현재까지 남은 기록 기준" }));
      var first = Number((d.steps[0] || {}).count || 0);
      var list = el("ol", { class: "funnel" });
      d.steps.forEach(function (step, i) {
        var info = FUNNEL_STEPS[step.key] || [step.key, ""];
        var count = Number(step.count || 0), prev = i ? Number(d.steps[i - 1].count || 0) : count;
        list.appendChild(el("li", { class: "funnel-step" }, [
          el("div", { class: "funnel-label" }, [el("b", { text: (i + 1) + ". " + info[0] }), el("span", { class: "sub", text: info[1] })]),
          el("div", { class: "funnel-bar", "aria-hidden": "true" }, [el("span", { style: "width:" + (first ? Math.max(count ? 2 : 0, count / first * 100) : 0) + "%" })]),
          el("div", { class: "funnel-numbers" }, [el("b", { text: count.toLocaleString("ko-KR") + "명" }), el("span", { class: "sub", text: i ? "가입자 대비 " + (first ? percent(count, first) + "%" : "계산 불가") + " · 이전 단계 대비 " + (prev ? percent(count, prev) + "%" : "계산 불가") + " · 아직 미도달 " + (prev - count) + "명" : "기준" })])
        ]));
      });
      box.appendChild(list);
      if (!first) box.appendChild(el("p", { class: "sub", text: "선택한 기간에 가입한 회원이 없어 전환율을 계산할 수 없어요." }));
      if (d.recent_signups_7d != null) box.appendChild(el("p", { class: "sub", text: "선택 가입자 " + first + "명 중 최근 7일 가입 " + d.recent_signups_7d + "명 · 관찰 시간이 서로 달라요." }));
      if (d.joined_detail) box.appendChild(el("p", { class: "sub", text: "함께 칠 곳 찾기 내역: 동호회 가입 " + d.joined_detail.club + "명 · 매치룸 참여 " + d.joined_detail.room + "명 (둘 다 한 사람은 양쪽에 세요)" }));
      if (d.joined_detail && d.joined_detail.both != null) box.appendChild(el("p", { class: "sub", text: "동호회·매치룸 모두 참여한 회원 " + d.joined_detail.both + "명 · 두 내역을 더하면 이만큼 중복돼요." }));
      box.appendChild(el("p", { class: "sub", text: "아직 미도달은 이탈 확정이 아니에요. 최근 가입자는 관찰 시간이 짧아요. 단계 행동의 시간 순서나 가입 후 고정 기간 내 전환율을 측정한 것은 아니며, 계정·참여 기록이 삭제되면 수치도 달라져요. 심사관 계정은 빼요." }));
      var csvFeedback = el("p", { class: "sub", role: "status" });
      box.appendChild(el("button", { type: "button", class: "ghost small", text: "퍼널 CSV", onclick: function () {
        try {
          var rows = [["가입 시작일(KST)", "가입 종료일(KST)", "단계", "도달 회원 수", "가입자 수", "가입자 대비(%)", "이전 단계 대비(%)", "이전 단계 중 아직 미도달", "집계 기준", "조회 시각(ISO)", "선택 가입자 중 최근 7일 가입", "동호회·매치룸 중복 참여"]].concat(d.steps.map(function (step, i) {
            var count = Number(step.count), prev = i ? Number(d.steps[i - 1].count) : first;
            return [from, d.to, (FUNNEL_STEPS[step.key] || [step.key])[0], count, first, first ? percent(count, first) : "", i && prev ? percent(count, prev) : "", i ? prev - count : "", "현재 남은 기록의 누적 도달 · 행동 시간 순서/고정 기간 전환 아님", d.as_of || "", d.recent_signups_7d == null ? "" : Number(d.recent_signups_7d), d.joined_detail && d.joined_detail.both != null ? Number(d.joined_detail.both) : ""];
          }));
          downloadUsageCsv("baekok-funnel-" + (funnelDays == null ? "all" : funnelDays + "d") + "-" + d.to + ".csv", rows);
          csvFeedback.textContent = "CSV 다운로드를 시작했어요.";
        } catch (_) { csvFeedback.textContent = "CSV를 저장하지 못했어요. 다시 시도해 주세요."; }
      } }));
      box.appendChild(csvFeedback);
    }
  }

  // ---- 회원 상세·동호회 상세(2026-12-10, SPEC-045). 문의(DM)가 오면 그 회원·동호회 상태를 한 화면에서 본다.
  // 서버 admin_get_member_detail / admin_add_member_note / admin_delete_member_note / admin_get_club_detail /
  // admin_set_club_role을 쓴다. 연락처·생년월일·이메일·기기 토큰은 서버가 돌려주지 않는다. 모든 글자는 textContent로 넣는다.
  var detailRequest = 0;
  var PUSH_STATUS = { sent: ["발송 요청 성공", "live"], failed: ["실패", "hidden"], skipped: ["안 보냄", ""], pending: ["대기", "pending"], sending: ["보내는 중", "pending"] };
  var MEMBER_STATUS = { active: "활동 중", pending: "가입 대기", rejected: "거절됨", left: "나감", kicked: "내보내짐" };
  var ACTIVITY_LABELS = [["posts", "게시글"], ["comments", "게시글 댓글"], ["session_comments", "경기방 댓글"], ["votes", "출석 투표"],
    ["games", "끝난 게임"], ["matches_created", "만든 경기·매치룸"], ["lesson_journals", "레슨 일지"], ["tournament_records", "대회 기록"]];
  var ROLE_ACTIONS = { make_president: "회장으로 지정", make_operator: "운영진으로 지정", make_member: "운영진 해제" };
  var ROLE_ERRORS = {
    offline_member: "앱에 가입하지 않은 회원은 운영진·회장이 될 수 없어요.", already_president: "이미 회장이에요.",
    already_operator: "이미 운영진이에요.", already_member: "이미 일반 회원이에요.", not_active: "지금 동호회에서 활동 중인 회원이 아니에요.",
    president_protected: "회장은 바로 내릴 수 없어요. 다른 회원을 회장으로 정하면 지금 회장은 운영진이 되고, 그다음 해제할 수 있어요.",
    last_operator: "마지막 운영진은 해제할 수 없어요. 다른 회원을 먼저 운영진으로 정해 주세요.", not_found: "회원 정보를 찾지 못했어요. 새로고침해 주세요.",
    stale_state: "확인하는 동안 대상이나 운영진 구성이 바뀌었어요. 새로고침한 뒤 현재 상태를 확인해 주세요.",
    invalid_reason: "변경 사유를 1~500자로 입력해 주세요."
  };
  function detailError(error, what) {
    if (/PGRST202|42883/.test(String(error && error.code)) || /Could not find the function|does not exist/i.test(String(error && error.message)))
      return what + " 기능이 서버에 아직 반영되지 않았어요. 서버 업데이트 후 새로고침해 주세요.";
    if (error && error.hint === "not_found") return "찾지 못했어요. 이미 탈퇴했거나 삭제됐을 수 있어요.";
    return friendly(error);
  }
  function dayLabel(value) { return value ? kstLabel(value).slice(0, 10) : "-"; }
  function daysAgo(value) { if (!value) return null; return Math.floor((Date.now() - new Date(value).getTime()) / 86400000); }
  function agoText(value) { var d = daysAgo(value); return d == null ? "기록 없음" : d <= 0 ? "오늘" : d + "일 전"; }
  function infoList(pairs) {
    return el("dl", { class: "detail-info" }, pairs.reduce(function (nodes, pair) {
      nodes.push(el("dt", { text: pair[0] })); nodes.push(el("dd", {}, [typeof pair[1] === "string" ? document.createTextNode(pair[1]) : pair[1]])); return nodes;
    }, []));
  }
  function simpleTable(headers, rows, cls) {
    return el("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": headers.join(" · ") + " 표" }, [
      el("table", { class: "detail-table" + (cls ? " " + cls : "") }, [
        el("thead", {}, [el("tr", {}, headers.map(function (t) { return el("th", { scope: "col", text: t }); }))]),
        el("tbody", {}, rows.map(function (cells) { return el("tr", {}, cells.map(function (c) { return el("td", {}, [c == null ? document.createTextNode("-") : typeof c === "string" ? document.createTextNode(c) : c]); })); }))
      ])
    ]);
  }
  function detailShell(content, backText, back, onRefresh) {
    content.textContent = "";
    var body = el("div", { class: "detail-body" }, [el("p", { class: "sub", role: "status", text: "불러오는 중…" })]);
    content.appendChild(el("div", { class: "list-toolbar detail-toolbar" }, [
      el("button", { type: "button", class: "ghost small", text: "← " + backText, onclick: back }),
      el("button", { type: "button", class: "ghost small", text: "새로고침", onclick: onRefresh })
    ]));
    content.appendChild(body);
    return body;
  }

  // 회원 한 명. 메모 통신 오류와 화면 이동 뒤 완료를 격리한다. (Updated: 2026-12-10, TASK-211)
  async function renderMemberDetail(content, memberId, back, notice) {
    var current = ++detailRequest;
    var again = function (msg) { renderMemberDetail(content, memberId, back, msg); };
    var body = detailShell(content, "목록으로", back, function () { again(); });
    var result;
    try { result = await sb.rpc("admin_get_member_detail", { p_member_id: memberId }); } catch (error) { result = { error: error }; }
    if (!body.isConnected || current !== detailRequest) return;
    body.textContent = "";
    if (result.error || !result.data || !result.data.member) {
      body.appendChild(message(detailError(result.error, "회원 상세")));
      body.appendChild(el("button", { type: "button", class: "ghost small", text: "다시 불러오기", onclick: function () { again(); } }));
      return;
    }
    var d = result.data, m = d.member, setting = d.notification_setting, push = d.push_30d || {};
    if (notice) body.appendChild(message(notice, true));
    var providers = (m.providers || []).map(function (p) { return PROVIDERS[p] || p; }).join(", ") || "-";
    var chips = [];
    if (d.suspension) chips.push(el("span", { class: "chip hidden", text: d.suspension.kind === "permanent" ? "영구 정지" : "정지 ~" + dayLabel(d.suspension.until) }));
    if (m.deletion_requested_at) chips.push(el("span", { class: "chip warn", text: "탈퇴 신청 " + dayLabel(m.deletion_requested_at) }));
    if (m.is_reviewer) chips.push(el("span", { class: "chip soon", text: "심사 계정" }));
    if (!chips.length) chips.push(el("span", { class: "chip live", text: "정상" }));
    body.appendChild(el("section", { class: "card detail-head" }, [
      el("div", { class: "detail-title" }, [el("h2", { text: m.name || "이름 없음" }), m.nickname ? el("span", { class: "sub", text: m.nickname }) : null, el("span", { class: "row" }, chips)]),
      infoList([["가입일", dayLabel(m.created_at)], ["로그인 방식", providers], ["마지막 앱 접속", m.last_active_at ? kstLabel(m.last_active_at) + " (" + agoText(m.last_active_at) + ")" : "기록 없음"],
        ["마지막 로그인", m.last_sign_in_at ? kstLabel(m.last_sign_in_at) : "-"]])
    ]));

    // 문의 대응 때 먼저 볼 점. 서버 숫자만으로 판단하고 추측은 적지 않는다.
    var checks = [];
    if (!(d.devices || []).length) checks.push(["warn", "등록된 푸시 기기가 없어요. 회원에게 앱 로그인 상태와 휴대폰 알림 권한을 확인하도록 안내해 주세요."]);
    if (setting && setting.push_enabled === false) checks.push(["warn", "앱 설정에서 푸시 알림을 꺼 두었어요."]);
    if (setting && (setting.disabled_categories || []).length) checks.push(["info", "꺼 둔 알림 분류가 " + setting.disabled_categories.length + "개 있어요."]);
    if (d.muted_count > 0) checks.push(["info", "알림을 끈 동호회·레슨방이 " + d.muted_count + "곳 있어요."]);
    if (push.failed > 0) checks.push(["warn", "최근 30일 푸시 실패가 " + push.failed + "건 있어요. 시스템 > 오류 기록에서 이유를 확인하세요."]);
    if (push.waiting > 0) checks.push(["warn", "아직 보내지 못한 푸시가 " + push.waiting + "건 있어요."]);
    if (d.suspension) checks.push(["warn", "정지 중이라 앱 사용이 막혀 있어요. 사유: " + (d.suspension.reason || "-")]);
    if (m.deletion_requested_at) checks.push(["warn", "탈퇴를 신청한 상태예요. 7일 유예가 끝나면 계정이 지워져요."]);
    if (d.reports && d.reports.pending_against > 0) checks.push(["warn", "이 회원 또는 이 회원의 글에 대한 처리 대기 신고가 " + d.reports.pending_against + "건 있어요."]);
    var checkPanel = el("section", { class: "card dashboard-panel" }, [panelHeading("먼저 확인할 점", "서버에 남은 숫자로만 판단해요.")]);
    if (!checks.length) checkPanel.appendChild(el("p", { class: "sub", text: "눈에 띄는 문제가 없어요." }));
    else checkPanel.appendChild(el("ul", { class: "detail-checks" }, checks.map(function (c) { return el("li", { class: c[0] }, [c[1]]); })));
    body.appendChild(checkPanel);

    var devices = el("section", { class: "card dashboard-panel" }, [panelHeading("기기·앱 버전", "기기 토큰은 표시하지 않아요.")]);
    devices.appendChild((d.devices || []).length ? simpleTable(["기기", "앱 버전", "마지막 확인"], d.devices.map(function (x) {
      return [x.platform === "ios" ? "아이폰" : x.platform === "android" ? "안드로이드" : (x.platform || "-"), (x.app_version || "-") + (x.build_number ? " (" + x.build_number + ")" : ""), x.last_seen_at ? kstLabel(x.last_seen_at) : "-"];
    })) : el("p", { class: "sub", text: "등록된 기기가 없어요." }));
    var clubs = el("section", { class: "card dashboard-panel" }, [panelHeading("동호회", "동호회 이름을 누르면 동호회 상세로 가요.")]);
    clubs.appendChild((d.clubs || []).length ? simpleTable(["동호회", "역할", "상태", "가입일", "마지막 방문"], d.clubs.map(function (c) {
      return [el("button", { type: "button", class: "link-button", text: c.club_name, onclick: function () { renderClubDetail(content, c.club_id, function () { renderMemberDetail(content, memberId, back); }); } }),
        c.officer_title === "회장" ? "회장" : c.role === "operator" ? "운영진" + (c.officer_title ? " · " + c.officer_title : "") : "회원",
        MEMBER_STATUS[c.status] || c.status, dayLabel(c.joined_at || c.requested_at), c.last_visit_at ? kstLabel(c.last_visit_at) : "-"];
    })) : el("p", { class: "sub", text: "소속된 동호회가 없어요." }));
    body.appendChild(el("div", { class: "dashboard-grid detail-grid" }, [devices, clubs]));

    var notif = el("section", { class: "card dashboard-panel" }, [panelHeading("알림", "최근 20건이에요. 발송 요청 성공은 실제 기기 도착·열람을 뜻하지 않아요. '안 보냄'은 설정으로 끈 알림이거나 받을 기기가 없을 때예요.")]);
    notif.appendChild(infoList([
      ["푸시 설정", setting ? (setting.push_enabled === false ? "꺼짐" : "켜짐") + " · 꺼 둔 분류 " + (setting.disabled_categories || []).length + "개 · 꺼 둔 종류 " + (setting.disabled_kinds || []).length + "개" : "설정 기록 없음(기본값: 켜짐)"],
      ["마케팅 수신", setting && setting.marketing_consent ? "동의" : "미동의"],
      ["최근 30일", "알림 " + (push.total || 0) + "건 · 발송 요청 성공 " + (push.sent || 0) + " · 실패 " + (push.failed || 0) + " · 안 보냄 " + (push.skipped || 0) + " · 대기 " + (push.waiting || 0)]
    ]));
    notif.appendChild((d.notifications || []).length ? simpleTable(["시각", "종류", "제목", "푸시", "읽음"], d.notifications.map(function (n) {
      var st = PUSH_STATUS[n.push_status] || [n.push_status || "-", ""];
      return [kstLabel(n.created_at), n.label || n.kind, n.title || "-", el("span", { class: "chip " + st[1], text: st[0] + (n.push_status === "failed" && n.push_attempts ? " · " + n.push_attempts + "회 시도" : "") }), n.opened_at ? "열어봄" : n.read_at ? "확인" : "-"];
    }), "detail-notifications") : el("p", { class: "sub", text: "받은 알림이 없어요." }));
    body.appendChild(notif);

    var activity = el("section", { class: "card dashboard-panel" }, [panelHeading("활동", "지워진 글·경기는 세지 않아요.")]);
    activity.appendChild(simpleTable(["항목", "최근 30일", "전체"], ACTIVITY_LABELS.map(function (a) {
      var v = (d.activity || {})[a[0]] || {}; return [a[1], String(v.d30 || 0), String(v.all || 0)];
    })));
    var safety = el("section", { class: "card dashboard-panel" }, [panelHeading("신고·정지")]);
    var reports = d.reports || {};
    safety.appendChild(infoList([["이 회원이 한 신고", (reports.by_member || 0) + "건"], ["이 회원이 신고된 것", (reports.against_member || 0) + "건"],
      ["이 회원의 글·댓글이 신고된 것", (reports.against_content || 0) + "건"], ["처리 대기", (reports.pending_against || 0) + "건"]]));
    var safetyBox = el("div");
    safety.appendChild(el("div", { class: "row" }, [el("button", { type: "button", class: "ghost small", text: d.suspension ? "정지 해제" : "정지", onclick: function () {
      safetyBox.textContent = ""; safetyBox.appendChild(suspensionPanel(m.id, m.name, d.suspension ? { kind: d.suspension.kind, until: d.suspension.until, reason: d.suspension.reason } : null, function () { updateBadges(); again(d.suspension ? "정지를 해제했어요." : "정지했어요."); }));
    } }), (reports.pending_against > 0) ? el("button", { type: "button", class: "ghost small", text: "신고 메뉴로", onclick: function () { renderApp("reports"); } }) : null]));
    safety.appendChild(safetyBox);
    body.appendChild(el("div", { class: "dashboard-grid detail-grid" }, [activity, safety]));

    // 메모 목록만 갱신해 미저장 입력을 보존한다. 저장 중 다른 화면을 열었으면 완료 응답을 반영하지 않는다. (Updated: 2026-12-10)
    var notes = el("section", { class: "card dashboard-panel" }, [panelHeading("내부 메모", "관리자만 봐요. 회원 계정이 지워지면 메모도 지워져요.")]);
    var noteList = el("div", { class: "detail-notes" });
    var noteBusy = false;
    function drawNotes() {
      noteList.textContent = "";
      (d.notes || []).forEach(function (n) {
        noteList.appendChild(el("article", { class: "detail-note" }, [
          el("div", { class: "row" }, [el("span", { class: "sub", text: kstLabel(n.created_at) }), el("button", { type: "button", class: "text-button", text: "삭제", "aria-label": kstLabel(n.created_at) + " 메모 삭제", onclick: async function (event) {
            var button = event.currentTarget;
            if (noteBusy) return;
            if (!window.confirm("이 메모를 지울까요?")) return;
            setNoteBusy(true);
            var r;
            try { r = await sb.rpc("admin_delete_member_note", { p_note_id: n.id }); } catch (error) { r = { error: error }; }
            if (!body.isConnected || current !== detailRequest) return;
            setNoteBusy(false); noteFeedback.textContent = "";
            if (r.error) { noteFeedback.appendChild(message(detailError(r.error, "메모"))); return; }
            d.notes = (d.notes || []).filter(function (note) { return note.id !== n.id; });
            drawNotes(); noteFeedback.appendChild(message("메모를 지웠어요.", true));
          } })]),
          el("p", { text: n.body })
        ]));
      });
      if (!(d.notes || []).length) noteList.appendChild(el("p", { class: "sub", text: "아직 메모가 없어요." }));
    }
    var noteInput = el("textarea", { maxlength: "1000", "aria-label": "새 메모", placeholder: "예: 12/10 알림이 안 온다고 DM — 앱 버전이 낮아 업데이트 안내함" });
    var noteFeedback = el("div");
    var addNote = el("button", { type: "button", class: "small", text: "메모 추가", onclick: async function () {
      if (noteBusy) return;
      if (!noteInput.value.trim()) { noteFeedback.textContent = ""; noteFeedback.appendChild(message("메모 내용을 입력해 주세요.")); return; }
      var draft = noteInput.value;
      setNoteBusy(true);
      var r;
      try { r = await sb.rpc("admin_add_member_note", { p_member_id: memberId, p_body: draft }); } catch (error) { r = { error: error }; }
      if (!body.isConnected || current !== detailRequest) return;
      setNoteBusy(false);
      if (r.error) { noteFeedback.textContent = ""; noteFeedback.appendChild(message(detailError(r.error, "메모"))); return; }
      d.notes = [r.data].concat(d.notes || []); drawNotes();
      if (noteInput.value === draft) noteInput.value = "";
      noteFeedback.textContent = ""; noteFeedback.appendChild(message("메모를 남겼어요.", true));
    } });
    function setNoteBusy(busy) {
      noteBusy = busy; addNote.disabled = busy; noteInput.readOnly = busy;
      Array.prototype.forEach.call(noteList.querySelectorAll("button"), function (button) { button.disabled = busy; });
    }
    drawNotes();
    [noteList, noteInput, noteFeedback, el("div", { class: "row", style: "margin-top:10px" }, [addNote])].forEach(function (n) { notes.appendChild(n); });
    body.appendChild(notes);
  }

  // 동호회 하나. 역할 변경 전 구성 확인·사유 입력과 목록 검색/페이지를 유지한다. (Updated: 2026-12-10, TASK-211)
  async function renderClubDetail(content, clubId, back, notice, listState) {
    listState = listState || { query: "", kind: "all", page: 0 };
    var current = ++detailRequest;
    var again = function (msg) { renderClubDetail(content, clubId, back, msg, listState); };
    var body = detailShell(content, "목록으로", back, function () { again(); });
    var result;
    try { result = await sb.rpc("admin_get_club_detail", { p_club_id: clubId }); } catch (error) { result = { error: error }; }
    if (!body.isConnected || current !== detailRequest) return;
    body.textContent = "";
    if (result.error || !result.data || !result.data.club) {
      body.appendChild(message(detailError(result.error, "동호회 상세")));
      body.appendChild(el("button", { type: "button", class: "ghost small", text: "다시 불러오기", onclick: function () { again(); } }));
      return;
    }
    var d = result.data, c = d.club, counts = d.counts || {}, act = d.activity || {}, members = d.members || [];
    if (notice) body.appendChild(message(notice, true));
    var president = members.find(function (x) { return x.officer_title === "회장"; });
    var operators = members.filter(function (x) { return x.role === "operator"; });
    var chips = [el("span", { class: "chip " + (c.hidden_reason ? "hidden" : c.is_public ? "live" : ""), text: c.hidden_reason ? "숨김" : c.is_public ? "공개" : "비공개" }),
      el("span", { class: "chip", text: c.join_approval_required ? "가입 승인 필요" : "자동 가입" })];
    if (c.is_reviewer_club) chips.push(el("span", { class: "chip soon", text: "심사 동호회" }));
    body.appendChild(el("section", { class: "card detail-head" }, [
      el("div", { class: "detail-title" }, [el("h2", { text: c.name }), el("span", { class: "sub", text: [c.region, c.activity_location_name].filter(Boolean).join(" · ") || "-" }), el("span", { class: "row" }, chips)]),
      infoList([["만든 날", dayLabel(c.created_at)],
        ["만든 사람", c.creator_id ? el("button", { type: "button", class: "link-button", text: c.creator_name || "탈퇴한 회원", disabled: !c.creator_name, onclick: function () { renderMemberDetail(content, c.creator_id, function () { renderClubDetail(content, clubId, back); }); } }) : "-"],
        ["회원", "앱 회원 " + (counts.active_app || 0) + "명 · 미가입 " + (counts.active_offline || 0) + "명 · 가입 대기 " + (counts.pending || 0) + "명 · 나간 회원 " + (counts.gone || 0) + "명"],
        ["최근 30일", "글 " + (act.posts_30d || 0) + " · 경기 " + (act.matches_30d || 0) + " · 새 가입 " + (act.joins_30d || 0)],
        ["마지막 활동", "방문 " + (act.last_visit_at ? kstLabel(act.last_visit_at) : "-") + " · 글 " + (act.last_post_at ? dayLabel(act.last_post_at) : "-") + " · 경기 " + (act.last_match_at ? dayLabel(act.last_match_at) : "-")]]),
      c.hidden_reason ? el("p", { class: "sub", text: "숨김 사유: " + c.hidden_reason }) : null
    ]));

    var warnings = [];
    if (!president) warnings.push("회장이 없어요. 아래 회원 목록에서 회장을 정할 수 있어요.");
    else if (!president.member_id) warnings.push("회장(" + president.name + ")이 앱 계정이 없는 회원이에요.");
    else if (!president.last_active_at) warnings.push("회장(" + president.name + ")의 앱 접속 기록이 없어요.");
    else if (daysAgo(president.last_active_at) > 30) warnings.push("회장(" + president.name + ")이 30일 넘게 앱을 열지 않았어요.");
    if (!operators.some(function (x) { return x.member_id; })) warnings.push("앱 계정이 있는 운영진이 없어요. 가입 승인·회비 관리 같은 운영진 기능을 아무도 쓸 수 없어요.");
    if (warnings.length) body.appendChild(el("section", { class: "card dashboard-panel" }, [panelHeading("확인이 필요해요"), el("ul", { class: "detail-checks" }, warnings.map(function (w) { return el("li", { class: "warn" }, [w]); }))]));

    var feedback = el("div", { class: "role-confirm-holder" }), roleBusy = false, roleStale = false;
    // 조회한 대상과 운영진의 역할 구성을 서버와 같은 ID순으로 만든다. (Created: 2026-12-10)
    function roleState(x) {
      function state(member) { return { club_member_id: member.club_member_id, member_id: member.member_id, role: member.role, officer_title: member.officer_title || null }; }
      return { target: state(x), operators: members.filter(function (member) { return member.role === "operator" || member.officer_title === "회장"; })
        .slice().sort(function (a, b) { return a.club_member_id < b.club_member_id ? -1 : a.club_member_id > b.club_member_id ? 1 : 0; }).map(state) };
    }
    // 변경 전후·대상 식별 정보·내부 사유를 확인한 뒤 적용한다. (Created: 2026-12-10)
    function changeRole(x, action) {
      if (roleBusy || roleStale) return;
      feedback.textContent = "";
      var targetRole = action === "make_president" ? "회장" : action === "make_operator" ? "운영진" : "회원";
      var panel = el("section", { class: "role-confirm", "aria-label": "운영진 변경 확인" }, [panelHeading("운영진 변경 확인", "변경 내용을 확인하고 내부 사유를 남겨 주세요. 사유는 회원에게 보이지 않아요.")]);
      panel.appendChild(infoList([["동호회", c.name], ["대상", x.name + " · 가입 " + dayLabel(x.joined_at)], ["회원 식별 번호", x.member_id], ["역할", roleText(x) + " → " + targetRole]]));
      if (action === "make_president" && president) panel.appendChild(el("p", { class: "sub", text: "지금 회장 " + president.name + " 님은 운영진으로 남아요." }));
      panel.appendChild(el("p", { class: "sub", text: "회원에게 알림은 가지 않아요. 변경했다고 따로 답변해 주세요. 앱에는 동호회 화면에 다시 들어올 때 반영돼요." }));
      var reason = el("textarea", { maxlength: "500", "aria-label": "운영진 변경 사유", placeholder: "예: 기존 회장과 신규 회장의 요청을 확인하고 위임 처리" });
      var resultBox = el("div");
      var cancel = el("button", { type: "button", class: "ghost small", text: "변경 취소", onclick: function () { if (!roleBusy) feedback.textContent = ""; } });
      var apply = el("button", { type: "button", class: "small", text: "변경 적용", onclick: async function () {
        if (roleBusy) return;
        resultBox.textContent = "";
        if (!reason.value.trim() || Array.from(reason.value.trim()).length > 500) { resultBox.appendChild(message("변경 사유를 1~500자로 입력해 주세요.")); reason.focus(); return; }
        roleBusy = true; apply.disabled = true; cancel.disabled = true; reason.readOnly = true;
        Array.prototype.forEach.call(body.querySelectorAll(".role-action"), function (button) { button.disabled = true; });
        var response;
        try { response = await sb.rpc("admin_set_club_role_checked", { p_club_member_id: x.club_member_id, p_action: action, p_expected_state: roleState(x), p_reason: reason.value.trim() }); }
        catch (error) { response = { error: error }; }
        if (!body.isConnected || current !== detailRequest) return;
        roleBusy = false; cancel.disabled = false; reason.readOnly = false;
        if (response.error) {
          var stale = response.error.hint === "stale_state";
          roleStale = stale;
          apply.disabled = stale;
          Array.prototype.forEach.call(body.querySelectorAll(".role-action"), function (button) { button.disabled = stale; });
          resultBox.appendChild(message(ROLE_ERRORS[response.error.hint] || detailError(response.error, "운영진 변경 확인")));
          if (stale) resultBox.appendChild(el("button", { type: "button", class: "ghost small", text: "현재 역할 새로 불러오기", onclick: function () { again(); } }));
          return;
        }
        again(x.name + " 님을 " + { make_president: "회장으로 정했어요.", make_operator: "운영진으로 정했어요.", make_member: "운영진에서 해제했어요." }[action]);
      } });
      [el("label", { text: "변경 사유(필수 · 500자 이내)" }), reason, resultBox, el("div", { class: "row" }, [apply, cancel])].forEach(function (node) { panel.appendChild(node); });
      feedback.appendChild(panel); panel.scrollIntoView({ block: "nearest" }); reason.focus();
    }
    function roleText(x) { return x.officer_title === "회장" ? "회장" : x.role === "operator" ? "운영진" + (x.officer_title ? " · " + x.officer_title : "") : "회원"; }
    function roleButtons(x) {
      if (!x.member_id) return el("span", { class: "chip", text: "미가입 회원" });
      var buttons = [];
      if (x.officer_title !== "회장") buttons.push(el("button", { type: "button", class: "ghost small role-action", text: "회장으로", onclick: function () { changeRole(x, "make_president"); } }));
      if (x.role !== "operator") buttons.push(el("button", { type: "button", class: "ghost small role-action", text: "운영진으로", onclick: function () { changeRole(x, "make_operator"); } }));
      else if (x.officer_title !== "회장") buttons.push(el("button", { type: "button", class: "ghost small role-action", text: "운영진 해제", onclick: function () { changeRole(x, "make_member"); } }));
      buttons.push(el("button", { type: "button", class: "ghost small", text: "회원 상세", onclick: function () { renderMemberDetail(content, x.member_id, function () { again(); }); } }));
      return el("div", { class: "row list-actions" }, buttons);
    }
    function memberRow(x) {
      return [el("b", { text: x.name || "-" }), roleText(x), dayLabel(x.joined_at), x.last_visit_at ? kstLabel(x.last_visit_at) : "-", x.member_id ? agoText(x.last_active_at) : "-", roleButtons(x)];
    }
    var headers = ["이름", "역할", "가입일", "동호회 마지막 방문", "앱 접속", ""];
    var opsPanel = el("section", { class: "card dashboard-panel" }, [panelHeading("회장·운영진", "회장은 한 명이에요. 새 회장을 정하면 지금 회장은 운영진으로 남아요.")]);
    opsPanel.appendChild(operators.length ? simpleTable(headers, operators.map(memberRow), "club-member-table") : el("p", { class: "sub", text: "운영진이 없어요." }));
    opsPanel.appendChild(feedback);
    body.appendChild(opsPanel);

    var others = members.filter(function (x) { return x.role !== "operator"; });
    var listPanel = el("section", { class: "card dashboard-panel" }, [panelHeading("회원 " + others.length + "명", "운영진을 뺀 현재 회원이에요. 이름과 앱 가입 여부로 찾고 50명씩 볼 수 있어요.")]);
    var filter = el("input", { type: "search", "aria-label": "회원 이름으로 찾기", placeholder: "이름으로 찾기", maxlength: "20" });
    filter.value = listState.query;
    var kind = el("select", { "aria-label": "회원 앱 가입 여부" }, [["all", "전체 회원"], ["app", "앱 가입 회원"], ["offline", "미가입 회원"]].map(function (item) { return el("option", { value: item[0], selected: item[0] === listState.kind, text: item[1] }); }));
    var countText = el("span", { class: "sub", role: "status" });
    var previous = el("button", { type: "button", class: "ghost small", text: "이전", "aria-label": "동호회 회원 이전 페이지", onclick: function () { if (roleBusy) return; listState.page--; drawList(); } });
    var next = el("button", { type: "button", class: "ghost small", text: "다음", "aria-label": "동호회 회원 다음 페이지", onclick: function () { if (roleBusy) return; listState.page++; drawList(); } });
    var listBox = el("div");
    // 50명씩 끝까지 표시하고 상세 왕복·새로고침에도 조회 위치를 유지한다. (Updated: 2026-12-10)
    function drawList() {
      var q = listState.query.trim().toLocaleLowerCase("ko-KR");
      var shown = others.filter(function (x) { return (!q || String(x.name || "").toLocaleLowerCase("ko-KR").indexOf(q) >= 0) && (listState.kind === "all" || (listState.kind === "app" ? !!x.member_id : !x.member_id)); });
      listState.page = Math.max(0, Math.min(listState.page, Math.ceil(shown.length / 50) - 1));
      var offset = listState.page * 50;
      listBox.textContent = "";
      listBox.appendChild(shown.length ? simpleTable(headers, shown.slice(offset, offset + 50).map(memberRow), "club-member-table") : el("p", { class: "sub", text: q || listState.kind !== "all" ? "찾는 회원이 없어요." : "운영진 말고는 회원이 없어요." }));
      countText.textContent = (shown.length ? offset + 1 : 0) + "–" + Math.min(offset + 50, shown.length) + " / 검색 결과 " + shown.length + "명";
      previous.disabled = listState.page === 0; next.disabled = offset + 50 >= shown.length;
      if (roleBusy || roleStale) Array.prototype.forEach.call(listBox.querySelectorAll(".role-action"), function (button) { button.disabled = true; });
    }
    filter.addEventListener("input", function () { listState.query = filter.value; listState.page = 0; drawList(); });
    kind.addEventListener("change", function () { listState.kind = kind.value; listState.page = 0; drawList(); });
    listPanel.appendChild(el("div", { class: "list-toolbar detail-filter" }, [el("div", { class: "search-field" }, [icon("members"), filter]), kind]));
    listPanel.appendChild(listBox);
    listPanel.appendChild(el("div", { class: "pagination" }, [countText, el("div", { class: "row" }, [previous, next])]));
    drawList();
    body.appendChild(listPanel);

    var log = el("section", { class: "card dashboard-panel" }, [panelHeading("관리자 운영진 변경 기록", "관리 페이지에서 바꾼 것만 남아요(앱에서 운영진이 바꾼 것은 없어요).")]);
    log.appendChild((d.role_log || []).length ? simpleTable(["시각", "회원", "변경", "이전 → 이후", "내부 사유"], d.role_log.map(function (l) {
      var action = String(l.action || "").replace("club_role:", "");
      var before = roleText({ role: l.from_role, officer_title: l.from_title });
      var after = l.to_role ? roleText({ role: l.to_role, officer_title: l.to_title }) : { make_president: "회장", make_operator: "운영진", make_member: "회원" }[action] || "미기록";
      return [kstLabel(l.created_at), l.target_name || "(정보 없음)", ROLE_ACTIONS[action] || action, before + " → " + after, l.reason || "미기록"];
    })) : el("p", { class: "sub", text: "아직 관리자가 바꾼 기록이 없어요." }));
    body.appendChild(log);
  }

  // ---- 시작: 이미 로그인된 탭이면 2단계 인증 상태부터 확인한다.
  (async function start() {
    var session = await sb.auth.getSession();
    if (session.data && session.data.session) await afterPassword();
    else renderLogin(null);
  })();
})();
