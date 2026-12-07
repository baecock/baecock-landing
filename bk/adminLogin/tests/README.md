# 대회 관리자 입력 검증

- `node --test tests/tournament-import.test.cjs`: 외부 의존성 없이 사용자 배정표의 날짜·참가 구분·대상·연령·급수·종목 해석 및 중복 정리를 검증합니다.
- `node tests/tournament-admin.browser.cjs`: Playwright와 Chrome이 있는 환경에서 모의 Supabase로 관리자 전체 흐름을 검증합니다. `CHROME_PATH`로 Chrome 경로, `ADMIN_SCREENSHOT`으로 스크린샷 경로를 지정할 수 있습니다. 현재 워크스페이스의 캐시된 Playwright도 지원합니다.

브라우저 검증은 네트워크 요청을 차단하고 저장 API를 모의 구현하므로 운영 데이터와 관리자 로그인 정보가 필요하지 않습니다. sample-schedule.txt는 사용자가 제공한 형식 예시이며 실제 대회 등록용 자동 저장 자료가 아닙니다.

## 관리페이지 공통 디자인 검증

`node tests/admin-design.browser.cjs`는 실제 `index.html`의 CSP와 로컬 로고·글꼴을 읽고, 모의 Supabase 응답으로 로그인/로그아웃, 14개 메뉴, 회원 검색, 반응형 메뉴, 서버 조회 실패·새로고침·빈 상태 및 탈퇴 현황의 기간 선택·페이지 이동·조회 기능 미반영 안내·의견 텍스트 처리를 확인합니다. 데스크톱·태블릿·390/320px 화면과 다크모드 스크린샷도 생성합니다. `ADMIN_SCREENSHOT_DIR`로 저장 위치를 지정할 수 있습니다. 모든 외부 요청은 차단하며 운영 데이터는 읽거나 변경하지 않습니다.

대회 브라우저 검증은 붙여넣기 후 편집표의 셀 수정, 사용자 지정 나이대·급수, 쉼표/줄바꿈/가운뎃점 구분, 행 추가·삭제, 날짜 변경 후 유지, 최대 항목 수 검증, 저장 실패 재시도와 실제 저장 인자의 정렬까지 확인합니다. `ADMIN_TABLE_SCREENSHOT`·`ADMIN_TABLE_MOBILE_SCREENSHOT`으로 표 캡처 경로를 지정할 수 있습니다.
