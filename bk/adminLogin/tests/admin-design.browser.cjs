/* No remote requests: actual HTML/CSP/styles with fixture-only Supabase. */
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
let playwright;
try { playwright = require('playwright'); } catch (_) { playwright = require('/Users/hooni/.npm/_npx/9833c18b2d85bc59/node_modules/playwright'); }
const site = path.resolve(__dirname, '../../..');
const shots = process.env.ADMIN_SCREENSHOT_DIR || '/private/tmp/baecock-admin-design';
const mock = `
window.testState = { calls: [], loggedIn: false, failServer: false, empty: false, deletionMode: 'normal' };
window.supabase = { createClient: () => ({
 auth: { getSession: async () => ({data:{session: testState.loggedIn ? {} : null}}), signInWithPassword: async () => { testState.loggedIn = true; return {}; }, signOut: async () => { testState.loggedIn = false; return {}; } },
 rpc: async (name, args) => {
  testState.calls.push({name, args});
  if (['admin_get_deletion_summary','admin_list_pending_deletions','admin_list_deletion_notes'].includes(name)) {
   if(testState.deletionMode==='missing') return {error:{code:'PGRST202',message:'missing function'}};
   const empty=testState.deletionMode==='empty',paging=testState.deletionMode==='paging';
   if(name==='admin_get_deletion_summary') {
    if(args.p_months===6) await new Promise(resolve=>setTimeout(resolve,180));
    const monthly=Array.from({length:args.p_months},(_,i)=>({month:new Date(Date.UTC(2026,12-args.p_months+i,1)).toISOString().slice(0,10),count:empty?0:(i%4)+1}));
    const total=monthly.reduce((sum,m)=>sum+m.count,0);
    return {data:{from_month:monthly[0].month,to_month:'2026-12-01',completed_in_period:total,completed_this_month:monthly.at(-1).count,pending:empty?0:2,grace:empty?0:1,ready:empty?0:1,monthly,reasons:empty?[]:[{category:'frequent_errors',count:total-2},{category:'other',count:2}]}};
   }
   const total=empty?0:paging?(name==='admin_list_pending_deletions'?51:26):2;
   return {data:{total,items:Array.from({length:Math.max(0,Math.min(args.p_limit,total-args.p_offset))},(_,i)=>{
    const n=args.p_offset+i+1;
    return name==='admin_list_pending_deletions'?{name:'탈퇴 대기 회원 '+n,nickname:'테스트 회원',requested_at:n%2?'2026-12-05T09:00:00Z':'2026-11-28T09:00:00Z',eligible_at:n%2?'2026-12-12T09:00:00Z':'2026-12-05T09:00:00Z',is_ready:n%2===0,reason_category:n%2?'other':'frequent_errors',reason:n%2?'직접 입력한 사유':null}:{month:'2026-12-01',reason:n===1?(testState.deletionMode==='xss'?'<img src=x onerror=alert(1)> 화면 이용이 어려워요':'동호회 활동을 쉬게 되어 잠시 탈퇴해요.'):'자주 쓰는 기능을 더 쉽게 찾을 수 있으면 좋겠어요. '+n};
   })}};
  }
  if (name === 'admin_status') return {data:{is_admin:true}};
  if (name === 'admin_get_summary') return {data:{members:1284,new_members_7d:42,clubs:86,pending_reports:testState.empty?0:3}};
  if (name === 'admin_get_server_status') return testState.failServer ? {error:{message:'offline'}} : {data:{db_bytes:142*1024*1024,storage:[{bucket:'photos',files:300,bytes:210*1024*1024}],mau_30d:846,push_pending:0,cron_log_rows:80,cron_log_bytes:1024}};
  if (name === 'admin_get_reports') return {data:testState.empty?[]:[
   {id:'r1',title:'게시글 내 반복적인 광고가 있어요',reason:'spam',target_type:'post',status:'pending',reporter_nickname:'테스트 회원',created_at:'2026-12-05T01:30:00Z'},
   {id:'r2',title:'댓글 내용을 확인해 주세요',reason:'harassment',target_type:'postComment',status:'pending',reporter_nickname:'테스트 회원',created_at:'2026-12-05T00:12:00Z'},
   {id:'r3',title:'동호회 소개 정보 확인 요청',reason:'other',target_type:'club',status:'pending',reporter_nickname:'테스트 회원',created_at:'2026-12-04T23:45:00Z'}]};
  if (name === 'admin_list_members') return {data:{total:1,items:[{id:'m1',name:'김배콕',nickname:'오늘도 배드민턴',created_at:'2026-11-05T01:00:00Z',provider:'kakao',club_count:2,last_visit_at:'2026-12-05T01:00:00Z'}]}};
  if (name === 'admin_list_clubs') return {data:{total:1,items:[{id:'c1',name:'배콕 배드민턴 클럽',region:'서울 강남구',president:'김배콕',member_count:42,is_public:true,join_approval_required:true,created_at:'2026-11-05T01:00:00Z',last_activity_at:'2026-12-05T01:00:00Z'}]}};
  if (name === 'admin_get_app_notices') return {data:[{id:'n1',title:'서비스 이용 안내',body:'환영합니다.',starts_at:'2026-01-01T00:00:00Z'}]};
  if (name === 'admin_get_tournament_listing_features') return {data:{version:4,target:true}};
  if (name === 'admin_check_event_participants') {
   if (testState.eventMode==='missing') return {error:{code:'PGRST202',message:'missing function'}};
   const good={title:'토요 정기모임',club_name:'배콕 배드민턴 클럽',created_at:'2026-12-12T12:00:00Z',member_players:6,my_finished_games:2,qualified:true};
   const bad={title:'<img src=x onerror=alert(1)>',club_name:null,created_at:'2026-12-13T12:00:00Z',member_players:3,my_finished_games:1,qualified:false};
   const person=(joined,sessions)=>({name:'동명이인',joined_at:joined,qualified:sessions.some(x=>x.qualified),session_count:sessions.length,qualified_count:sessions.filter(x=>x.qualified).length,sessions});
   const one=(n,sessions)=>{const m=person('2026-11-20T12:00:00Z',sessions);return {nickname:n,found:true,match_count:1,qualified:m.qualified,session_count:m.session_count,qualified_count:m.qualified_count,sessions,matches:[m]};};
   const make=n=>n==='없는이름'?{nickname:n,found:false,match_count:0,qualified:false,session_count:0,qualified_count:0,sessions:[],matches:[]}
    :n==='충족이름'?one(n,[good])
    :n==='동명이인'?{nickname:n,found:true,match_count:2,qualified:true,session_count:2,qualified_count:1,sessions:[],matches:[person('2026-11-12T12:00:00Z',[good]),person('2026-12-02T12:00:00Z',[bad])]}
    :one(n,[bad]);
   return {data:{items:args.p_nicknames.map(make)}};
  }
  if (name === 'admin_get_app_status') return {data:{maintenance:{enabled:false},versions:[],cards:[]}};
  if (name === 'admin_get_reviewer_login') return {data:{enabled:false}};
  if (name === 'admin_get_ad_intervals') return {data:{}};
  return {data:[]};
 }
})};`;
(async () => {
 fs.mkdirSync(shots, {recursive:true});
 const browser = await playwright.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try {
  const page = await browser.newPage({viewport:{width:1440,height:1120},colorScheme:'light'});
  const errors = [], blocked = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => { window.cspErrors=[]; document.addEventListener('securitypolicyviolation', e => cspErrors.push(e.violatedDirective)); });
  await page.route('**/*', async route => {
   const url = new URL(route.request().url());
   if (url.origin !== 'https://admin.test') { blocked.push(url.origin); return route.abort(); }
   if (url.pathname.endsWith('/supabase.js')) return route.fulfill({contentType:'text/javascript',body:mock});
   const file = path.join(site,decodeURIComponent(url.pathname));
   if (!file.startsWith(site + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:'not found'});
   const type = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.otf':'font/otf'}[path.extname(file)] || 'application/octet-stream';
   return route.fulfill({contentType:type,body:fs.readFileSync(file)});
  });
  await page.goto('https://admin.test/bk/adminLogin/index.html');
  await page.getByRole('heading',{name:'운영자 로그인'}).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert(await page.locator('.brand-logo').evaluate(e => e.complete && e.naturalWidth>0));
  await page.screenshot({path:path.join(shots,'login.png')});
  await page.getByLabel('이메일',{exact:true}).fill('admin@example.com');
  await page.getByLabel('비밀번호',{exact:true}).fill('fixture-only');
  await page.getByRole('button',{name:'로그인',exact:true}).click();
  await page.getByText('오늘의 운영 현황',{exact:true}).waitFor();
  assert.equal(await page.locator('.metric').count(),4);
  assert.equal(await page.locator('[aria-current=page]').getAttribute('id'),'nav-dashboard');
  await page.screenshot({path:path.join(shots,'dashboard-desktop.png'),fullPage:true});
  for (const id of ['reports','members','deletions','clubs','events','draw','notices','tournaments','news','notif_kinds','notif_send','appstatus','ads','reviewer','server']) {
   await page.locator('#nav-'+id).click();
   await page.waitForTimeout(80);
   assert.equal(await page.locator('[aria-current=page]').getAttribute('id'),'nav-'+id);
   assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),'desktop overflow: '+id);
   if (id==='members') {
    await page.getByRole('searchbox').fill('김배콕'); await page.getByRole('button',{name:'검색',exact:true}).click();
    assert((await page.evaluate(() => testState.calls)).some(c=>c.name==='admin_list_members'&&c.args.p_query==='김배콕'));
    await page.screenshot({path:path.join(shots,'members-desktop.png'),fullPage:true});
   }
  }
  await page.locator('#nav-deletions').click();
  await page.locator('.deletion-stat').first().waitFor();
  assert.equal(await page.locator('.deletion-chart li').count(),12);
  await page.evaluate(()=>testState.deletionMode='xss');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByText('<img src=x onerror=alert(1)> 화면 이용이 어려워요',{exact:true}).waitFor();
  assert.equal(await page.locator('.deletion-notes img').count(),0,'feedback must be text, not HTML');
  await page.evaluate(()=>testState.deletionMode='normal');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.locator('.deletion-stat').first().waitFor();
  await page.screenshot({path:path.join(shots,'deletions-desktop.png'),fullPage:true});
  await page.getByLabel('탈퇴 집계 기간',{exact:true}).selectOption('6');
  await page.getByLabel('탈퇴 집계 기간',{exact:true}).selectOption('3');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.deletion-chart li').count(),3,'late response must not replace selected period');
  await page.evaluate(()=>testState.deletionMode='paging');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByRole('button',{name:'탈퇴 대기 다음 페이지',exact:true}).click();
  await page.getByText('탈퇴 대기 회원 51',{exact:true}).waitFor();
  await page.getByRole('button',{name:'기타 의견 다음 페이지',exact:true}).click();
  await page.getByText('자주 쓰는 기능을 더 쉽게 찾을 수 있으면 좋겠어요. 26',{exact:true}).waitFor();
  await page.evaluate(()=>testState.deletionMode='missing');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByText('탈퇴 현황 조회 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).first().waitFor();
  assert.equal(await page.locator('.deletion-stat').count(),0,'unavailable API must not appear as zero members');
  await page.evaluate(()=>testState.deletionMode='empty');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByText('현재 탈퇴를 기다리는 회원이 없어요.',{exact:true}).waitFor();
  await page.getByText('선택한 기간에 보관 중인 기타 의견이 없어요.',{exact:true}).waitFor();
  await page.evaluate(()=>testState.deletionMode='normal');
  await page.locator('#nav-events').click();
  await page.locator('#event-names').fill('충족이름\n미충족이름, 없는이름\n충족이름\n동명이인');
  await page.getByRole('button',{name:'조건 확인',exact:true}).click();
  await page.getByText('충족 1명',{exact:true}).waitFor();
  const eventCall=(await page.evaluate(()=>testState.calls)).filter(c=>c.name==='admin_check_event_participants').at(-1);
  assert.deepEqual(eventCall.args.p_nicknames,['충족이름','미충족이름','없는이름','동명이인'],'names are trimmed and de-duplicated');
  assert.equal(eventCall.args.p_from,'2026-12-09T15:00:00.000Z','period starts at 00:00 KST on the start date');
  assert.equal(eventCall.args.p_to,'2026-12-31T15:00:00.000Z','period ends after the last day KST');
  await page.getByText('미충족 1명',{exact:true}).waitFor();
  await page.getByText('동명이인 확인 필요 1명',{exact:true}).waitFor();
  await page.getByText('없는 이름 1명',{exact:true}).waitFor();
  await page.getByText('가입 회원이 4명 이상인 경기가 없어요. (가장 많은 경기: 3명)',{exact:true}).waitFor();
  await page.getByText('동명 1 · 2026.11.12 가입 — 충족',{exact:true}).waitFor();
  await page.getByText('동명 2 · 2026.12.02 가입 — 미충족',{exact:true}).waitFor();
  assert.equal(await page.locator('.event-table img').count(),0,'session titles must be text, not HTML');
  assert.equal(await page.locator('.event-table tbody tr').count(),4);
  await page.screenshot({path:path.join(shots,'events-desktop.png'),fullPage:true});
  await page.evaluate(()=>testState.eventMode='missing');
  await page.getByRole('button',{name:'조건 확인',exact:true}).click();
  await page.getByText('이벤트 확인 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).waitFor();
  assert.equal(await page.locator('.event-table').count(),0,'unavailable API must not appear as an empty result');
  await page.evaluate(()=>testState.eventMode='normal');
  await page.locator('#nav-events').click();
  await page.locator('#event-names').fill('충족이름\n미충족이름');
  await page.getByRole('button',{name:'조건 확인',exact:true}).click();
  await page.getByText('충족 1명',{exact:true}).waitFor();
  await page.getByRole('button',{name:'추첨 명단으로 보내기',exact:true}).click();
  await page.locator('#draw-names').waitFor();
  assert.equal(await page.locator('#draw-names').inputValue(),'충족이름','eligible names are carried to the draw page');
  await page.emulateMedia({reducedMotion:'reduce'});
  const drawStatus=async()=> (await page.locator('.draw-status').textContent()).replace('당첨: ','').replace('님!','');
  await page.locator('#draw-names').fill('김하늘\n이도윤\n박서연\n최민준\n정유진\n이도윤');
  await page.locator('#draw-count').fill('2');
  await page.getByText('참가 5명 · 룰렛 칸 6개',{exact:true}).waitFor();
  await page.getByRole('button',{name:'룰렛 만들기',exact:true}).click();
  assert.equal(await page.locator('.draw-canvas').getAttribute('data-segments'),'6','a repeated name gives one extra slice');
  for (let k=0;k<6;k++) {
   await page.getByRole('button',{name:'명단으로 돌아가기',exact:true}).click();
   await page.locator('#draw-names').fill('가\n나\n다 x2');
   await page.locator('#draw-count').fill('1');
   await page.getByRole('button',{name:'룰렛 만들기',exact:true}).click();
   const ring=(await page.locator('.draw-canvas').getAttribute('data-labels')).split('|');
   ring.forEach((name,i)=>assert.notEqual(name,ring[(i+1)%ring.length],'last person with a bonus is not placed next to itself'));
  }
  await page.getByRole('button',{name:'명단으로 돌아가기',exact:true}).click();
  await page.locator('#draw-names').fill('김하늘\n이도윤\n박서연\n최민준\n정유진\n이도윤');
  await page.locator('#draw-count').fill('2');
  await page.getByRole('button',{name:'룰렛 만들기',exact:true}).click();
  const labels=(await page.locator('.draw-canvas').getAttribute('data-labels')).split('|');
  const colors=(await page.locator('.draw-canvas').getAttribute('data-colors')).split('|');
  assert.deepEqual([...labels].sort(),['김하늘','박서연','이도윤','이도윤','정유진','최민준'].sort(),'a repeated name keeps the same label (no suffix)');
  labels.forEach((name,i)=>assert.notEqual(name,labels[(i+1)%labels.length]||'','copies of one person are not next to each other: '+i));
  const colorsByName={};
  labels.forEach((name,i)=>{(colorsByName[name]=colorsByName[name]||new Set()).add(colors[i]);});
  Object.keys(colorsByName).forEach(name=>assert.equal(colorsByName[name].size,1,'slices of the same person share one color: '+name));
  assert.equal(await page.locator('.draw-roster li').count(),5,'roster lists each person once');
  assert((await page.locator('.draw-roster li',{hasText:'이도윤'}).textContent()).includes('x2'),'roster shows the slice count');
  labels.forEach((name,i)=>{const j=(i+1)%labels.length;if(labels[j]!==name)assert.notEqual(colors[i],colors[j],'neighbouring slices of different people differ in color: '+i);});
  await page.getByRole('button',{name:'돌리기',exact:true}).click();
  await page.getByText('당첨: ',{exact:false}).waitFor();
  const first=await drawStatus();
  assert(['김하늘','이도윤','박서연','최민준','정유진'].includes(first),'winner comes from the list');
  assert.equal(await page.locator('.draw-winners li').count(),0,'a spin result is not final until confirmed');
  await page.screenshot({path:path.join(shots,'draw-desktop.png'),fullPage:true});
  await page.getByRole('button',{name:'확정하고 다음 추첨',exact:true}).click();
  assert.equal(await page.locator('.draw-winners li').count(),1);
  assert.equal(await page.locator('.draw-roster li.gone').count(),1,'a confirmed winner is greyed out in the roster');
  assert.equal(await page.locator('.draw-canvas').getAttribute('data-segments'),first==='이도윤'?'4':'5','every slice of the winner is removed');
  await page.getByRole('button',{name:'돌리기',exact:true}).click();
  await page.getByText('당첨: ',{exact:false}).waitFor();
  const second=await drawStatus();
  assert.notEqual(second,first,'the same person cannot win twice');
  await page.getByRole('button',{name:'확정하고 마치기',exact:true}).click();
  await page.getByText('추첨이 끝났어요. 당첨자 2명',{exact:true}).waitFor();
  assert.equal(await page.locator('.draw-winners li').count(),2);
  assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),'draw page overflow');
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'명단으로 돌아가기',exact:true}).click();
  await page.locator('#draw-names').fill('가 x2\n나\n다\n나\n나2');
  await page.getByText('참가 4명 · 룰렛 칸 6개',{exact:true}).waitFor();
  await page.locator('#draw-count').fill('1');
  await page.getByRole('button',{name:'룰렛 만들기',exact:true}).click();
  assert.equal(await page.locator('.draw-canvas').getAttribute('data-segments'),'6','x2 and repeated lines add slices; 나2 is a different person');
  await page.getByRole('button',{name:'돌리기',exact:true}).click();
  await page.getByText('당첨: ',{exact:false}).waitFor();
  const excluded=await drawStatus();
  const copies={'가':2,'나':2,'다':1,'나2':1};
  await page.getByRole('button',{name:'조건 안 맞음 · 제외하고 다시',exact:true}).click();
  assert.equal(await page.locator('.draw-winners li').count(),0,'an excluded person is not a winner');
  assert.equal(await page.locator('.draw-canvas').getAttribute('data-segments'),String(6-copies[excluded]),'every slice of the excluded person leaves the wheel');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.locator('#nav-dashboard').click();
  await page.getByText('오늘의 운영 현황',{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForTimeout(250);
  await page.screenshot({path:path.join(shots,'dashboard-dark.png'),fullPage:true});
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForTimeout(250);
  for (const width of [768,390,320]) {
   await page.setViewportSize({width,height:844});
   if (width<=760) {
    assert(!(await page.locator('#admin-nav').isVisible()));
    await page.getByRole('button',{name:'메뉴',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'메뉴',exact:true}).getAttribute('aria-expanded'),'true');
    assert(await page.locator('#admin-nav').isVisible());
    await page.locator('#nav-dashboard').click();
    await page.getByText('오늘의 운영 현황',{exact:true}).waitFor();
    assert(!(await page.locator('#admin-nav').isVisible()));
   }
   assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),'dashboard overflow: '+width);
   await page.screenshot({path:path.join(shots,'dashboard-'+width+'.png'),fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  for (const id of ['reports','members','deletions','clubs','notices','tournaments','news','notif_kinds','notif_send','appstatus','ads','reviewer','server']) {
   await page.getByRole('button',{name:'메뉴',exact:true}).click();
   await page.locator('#nav-'+id).click(); await page.waitForTimeout(80);
   assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),'mobile overflow: '+id);
   if(id==='deletions') await page.screenshot({path:path.join(shots,'deletions-mobile.png'),fullPage:true});
  }
  await page.setViewportSize({width:1440,height:1120});
  await page.evaluate(() => { testState.failServer=true; });
  await page.locator('#nav-dashboard').click();
  await page.getByText('일부 운영 정보를 확인하지 못했어요',{exact:true}).waitFor();
  assert.equal(await page.getByText('대기 신고와 서버 용량 경고가 없어요',{exact:true}).count(),0);
  await page.evaluate(() => { testState.failServer=false; testState.empty=true; });
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByText('대기 신고와 서버 용량 경고가 없어요',{exact:true}).waitFor();
  assert.equal(await page.locator('#badge-reports').innerText(),'');
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();
  await page.getByRole('heading',{name:'운영자 로그인'}).waitFor();
  assert.deepEqual(await page.evaluate(() => cspErrors),[],'actual CSP must permit fonts, styles, logo and scripts');
  assert.deepEqual(blocked,[],'no external requests'); assert.deepEqual(errors,[],'no browser errors');
  console.log('PASS: login/logout, logo, 16 admin pages, deletion stats/period/pagination/empty/missing API/text safety, search, desktop/tablet/mobile layouts, collapsible menu, dark mode, server error, refresh/empty state, CSP.');
 } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exit(1);});
