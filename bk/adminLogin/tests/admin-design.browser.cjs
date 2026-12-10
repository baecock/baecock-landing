/* No remote requests: actual HTML/CSP/styles with fixture-only Supabase. */
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
let playwright;
try { playwright = require('playwright'); } catch (_) { playwright = require('/Users/hooni/.npm/_npx/9833c18b2d85bc59/node_modules/playwright'); }
const site = path.resolve(__dirname, '../../..');
const shots = process.env.ADMIN_SCREENSHOT_DIR || '/private/tmp/baecock-admin-design';
const mock = `
window.testState = { calls: [], loggedIn: false, failServer: false, empty: false, deletionMode: 'normal', usageMode: 'normal', errorsMode: 'normal' };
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
  if (name === 'admin_get_server_errors') {
   if(testState.errorsMode==='race' && args.p_limit===50) {
    await new Promise(resolve=>{testState.errorPending=testState.errorPending||[];testState.errorPending.push({args,resolve});});
   }
   if(testState.errorsMode==='missing') return {error:{code:'PGRST202',message:'missing function'}};
   if(args.p_hours===24 && args.p_limit===50) await new Promise(resolve=>setTimeout(resolve,180));
   const all=testState.errorsMode==='empty'?[]:Array.from({length:53},(_,i)=>({id:i+1,source:['send-push','badminton-news','future-fn'][i%3],stage:i%3===0?'fcm':'refresh',status_code:i%3===0?503:null,
    message:i===0?'<img src=x onerror=alert(1)> fcm 503: unavailable ('+args.p_hours+'h)':'naver 500: bad gateway '+i,repeat_count:i===0?12:1,first_at:'2026-12-10T00:00:00Z',last_at:new Date(Date.UTC(2026,11,10,1,0)-i*60000).toISOString()}));
   const rows=all.filter(r=>!args.p_source||r.source===args.p_source);
   const sources=['send-push','badminton-news','future-fn'].map(s=>{const mine=all.filter(r=>r.source===s);return {source:s,events:mine.reduce((a,r)=>a+r.repeat_count,0),rows:mine.length,last_at:mine[0]&&mine[0].last_at};}).filter(s=>s.rows>0);
   return {data:{since:'2026-12-03T01:00:00Z',sources,total:rows.length,items:rows.slice(args.p_offset,args.p_offset+args.p_limit)}};
  }
  if (name === 'admin_get_feature_usage') {
   if(testState.usageMode==='missing') return {error:{code:'PGRST202',message:'missing function'}};
   if(args.p_days===7) await new Promise(resolve=>setTimeout(resolve,180));
   const empty=testState.usageMode==='empty';
   const keys=['signup','club_create','club_join','club_match','match_room','vote','game_result','session_comment','post','comment','lesson_group','lesson_personal','lesson_journal','fee','ledger','settlement','personal_schedule','tournament_record','future_metric'];
   if(testState.usageMode==='csv') keys.push(String.fromCharCode(9)+'=SUM(1,2)'+String.fromCharCode(10)+'"확인"');
   const from=new Date(Date.UTC(2026,11,10-args.p_days+1)).toISOString().slice(0,10);
   return {data:{from,to:'2026-12-10',days:args.p_days,active:{d1:12,d7:48,d30:96},feature_users:empty?0:37,prev_feature_users:empty?0:30,
    metrics:keys.map((key,k)=>{const daily=Array.from({length:args.p_days},(_,i)=>empty?0:key==='post'?(i%5)+1:(i+k)%3);const total=daily.reduce((a,b)=>a+b,0);
     return {key,total,prev:empty?0:key==='post'?total-4:key==='vote'?0:total+2,users:empty?0:key==='post'?1:Math.ceil(total/2),daily};})}};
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
  const page = await browser.newPage({viewport:{width:1440,height:1120},colorScheme:'light',timezoneId:'America/Los_Angeles',hasTouch:true});
  // Read actual downloaded CSVs, including embedded commas/newlines and UTF-8 BOM. (2026-12-10)
  async function usageCsv(button) {
   const pending=page.waitForEvent('download');
   await page.getByRole('button',{name:button,exact:true}).click();
   const download=await pending;
   assert.equal(await download.failure(),null);
   const filename=download.suggestedFilename();
   await download.saveAs(path.join(shots,filename));
   const bytes=fs.readFileSync(path.join(shots,filename));
   assert.deepEqual([...bytes.subarray(0,3)],[239,187,191],'Excel-compatible UTF-8 BOM');
   const rows=[]; let row=[];
   for(const match of bytes.toString('utf8').matchAll(/"((?:[^"]|"")*)"(,|\r\n|$)/g)) {
    row.push(match[1].replace(/""/g,'"'));
    if(match[2]!==',') { rows.push(row); row=[]; }
   }
   assert(rows.length>1 && rows.every(r=>r.length===rows[0].length),'rectangular CSV');
   return {filename,rows};
  }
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
  for (const id of ['usage','reports','members','deletions','clubs','events','draw','notices','tournaments','news','notif_kinds','notif_send','appstatus','ads','reviewer','server','errors']) {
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
  await page.locator('#nav-usage').click();
  await page.locator('.usage-stat').first().waitFor();
  assert.equal(await page.locator('.usage-stat').count(),4);
  assert.equal(await page.locator('.usage-chart li').count(),30,'one bar per day');
  await page.getByRole('heading',{name:'일별 추이 · 전체 기능 합계(가입 제외)',exact:true}).waitFor();
  assert.equal((await page.evaluate(()=>testState.calls)).filter(c=>c.name==='admin_get_feature_usage').at(-1).args.p_days,30,'default period is 30 days');
  await page.getByRole('button',{name:'게시글',exact:true}).click();
  await page.getByRole('heading',{name:'일별 추이 · 게시글',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'게시글',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.usage-chart li').first().getAttribute('aria-label'),'11월 11일 1건','first bar is the first KST day of the period');
  await page.getByText('조회 2026-11-11 ~ 2026-12-10 · 비교 2026-10-12 ~ 2026-11-10 (한국 시간)',{exact:true}).waitFor();
  await page.getByText('오늘은 집계 중이에요.',{exact:false}).waitFor();
  const bars=page.locator('.usage-chart-bar');
  await bars.first().click();
  assert.equal(await page.locator('.usage-day-detail').textContent(),'2026-11-11 · 게시글 · 1건');
  await bars.first().press('ArrowRight');
  assert.equal(await page.locator('.usage-day-detail').textContent(),'2026-11-12 · 게시글 · 2건');
  await page.locator('.usage-chart-bar[tabindex="0"]').press('End');
  assert((await page.locator('.usage-day-detail').textContent()).endsWith('5건 (오늘 집계 중)'));
  assert.equal(await page.locator('.usage-chart-bar[tabindex="0"]').count(),1,'one keyboard stop across the chart');
  const summary=await usageCsv('요약 CSV');
  assert.equal(summary.filename,'baekok-usage-summary-2026-11-11-2026-12-10.csv');
  assert.equal(summary.rows.length,20,'header plus all metrics, independent of chart selection');
  assert.deepEqual(summary.rows.find(r=>r[5]==='게시글').slice(0,10),['2026-11-11','2026-12-10','2026-10-12','2026-11-10','게시판','게시글','90','86','4','1']);
  assert.equal(summary.rows.find(r=>r[5]==='새 가입')[8],'-2','negative numeric deltas remain numeric, not text formulas');
  const daily=await usageCsv('일별 CSV');
  assert.equal(daily.rows.length,31,'all 30 days exported');
  const postColumn=daily.rows[0].indexOf('게시글'),signupColumn=daily.rows[0].indexOf('새 가입');
  assert.deepEqual(daily.rows[1].slice(0,1),['2026-11-11']);
  assert.equal(daily.rows[1][postColumn],'1');
  assert.equal(daily.rows[30][0],'2026-12-10','KST date does not shift with browser timezone');
  assert.equal(daily.rows.slice(1).reduce((sum,r)=>sum+Number(r[postColumn]),0),90);
  daily.rows.slice(1).forEach(r=>assert.equal(Number(r[1]),r.slice(2).reduce((sum,n)=>sum+Number(n),0)-Number(r[signupColumn]),'daily total excludes signups'));
  const beforeSort=(await page.evaluate(()=>testState.calls)).length;
  await page.getByLabel('기능 정렬',{exact:true}).selectOption('total');
  assert.equal(await page.locator('.usage-pick').first().textContent(),'게시글','counts sort ranks repeated use');
  assert.equal(await page.locator('.usage-group-row').count(),0,'global sorting does not retain misleading groups');
  await page.getByLabel('기능 정렬',{exact:true}).selectOption('users');
  const sortedUsers=await page.locator('.usage-table tbody tr td:last-child').allTextContents();
  assert.deepEqual(sortedUsers.map(v=>Number(v.replace(/\D/g,''))),sortedUsers.map(v=>Number(v.replace(/\D/g,''))).sort((a,b)=>b-a));
  assert.equal(await page.locator('.usage-pick').last().textContent(),'게시글','one prolific member differs from broad use');
  assert.equal((await page.evaluate(()=>testState.calls)).length,beforeSort,'sort/export need no extra RPC');
  await page.getByRole('button',{name:'회비 상태 기록',exact:true}).click();
  assert((await page.locator('.usage-definition').textContent()).includes('납부·면제·유예'));
  await page.getByRole('button',{name:'게시글',exact:true}).click();
  const postRow=page.locator('.usage-table tbody tr',{has:page.getByRole('button',{name:'게시글',exact:true})});
  assert((await postRow.locator('.chip.live').textContent()).startsWith('▲ 4'),'increase vs previous period');
  const voteRow=page.locator('.usage-table tbody tr',{has:page.getByRole('button',{name:'출석 투표',exact:true})});
  assert((await voteRow.locator('.chip').textContent()).includes('새로 생김'),'no previous usage is shown as new');
  await page.getByRole('button',{name:'future_metric',exact:true}).waitFor();
  await page.getByLabel('기능 정렬',{exact:true}).selectOption('group');
  await page.getByRole('columnheader',{name:'기타',exact:true}).waitFor();
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:path.join(shots,'usage-desktop.png'),fullPage:true});
  await page.getByLabel('기능 정렬',{exact:true}).selectOption('users');
  await page.getByLabel('이용 현황 기간',{exact:true}).selectOption('90');
  await page.getByRole('heading',{name:'일별 추이 · 게시글',exact:true}).waitFor();
  assert.equal(await page.locator('.usage-chart.dense li').count(),90,'selected metric survives a period change');
  assert.equal(await page.getByLabel('기능 정렬',{exact:true}).inputValue(),'users','sort survives period change');
  await page.locator('.usage-chart-bar').first().click();
  assert.equal(await page.locator('.usage-day-detail').textContent(),'2026-09-12 · 게시글 · 1건','dense charts expose exact values without hover');
  await page.getByText('날짜는 월요일마다 표시해요.',{exact:false}).waitFor();
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByRole('heading',{name:'일별 추이 · 게시글',exact:true}).waitFor();
  assert.equal(await page.getByLabel('기능 정렬',{exact:true}).inputValue(),'users','sort and selected feature survive refresh');
  await page.getByLabel('이용 현황 기간',{exact:true}).selectOption('7');
  await page.getByLabel('이용 현황 기간',{exact:true}).selectOption('30');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.usage-chart li').count(),30,'late response must not replace selected period');
  await page.getByRole('button',{name:'전체 합계 보기',exact:true}).click();
  await page.getByRole('heading',{name:'일별 추이 · 전체 기능 합계(가입 제외)',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'게시글',exact:true}).getAttribute('aria-pressed'),'false');
  await page.evaluate(()=>testState.usageMode='missing');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByText('이용 현황 조회 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).waitFor();
  assert.equal(await page.locator('.usage-stat').count(),0,'unavailable API must not appear as zero usage');
  assert.equal(await page.getByRole('button',{name:'요약 CSV',exact:true}).count(),0,'failed queries cannot export stale values');
  await page.evaluate(()=>testState.usageMode='empty');
  await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();
  await page.getByText('선택한 기간에 만든 기록이 없어요',{exact:true}).waitFor();
  await page.getByText('아직 없음',{exact:true}).waitFor();
  await page.locator('.usage-chart-bar').first().click();
  assert((await page.locator('.usage-day-detail').textContent()).endsWith('0건'),'zero bars can be selected');
  const emptyCsv=await usageCsv('요약 CSV');
  assert(emptyCsv.rows.slice(1).every(r=>r.slice(6,10).every(n=>n==='0')),'empty usage exports zeros');
  await page.evaluate(()=>testState.usageMode='csv');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.locator('.usage-stat').first().waitFor();
  const quoted=await usageCsv('요약 CSV');
  assert.equal(quoted.rows.at(-1)[5],"'\t=SUM(1,2)\n\"확인\"",'future metric labels retain commas, quotes, newlines and cannot execute formulas');
  await page.evaluate(()=>testState.usageMode='normal');
  await page.emulateMedia({colorScheme:'dark'});
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.locator('.usage-stat').first().waitFor();
  await page.waitForTimeout(150);
  await page.screenshot({path:path.join(shots,'usage-dark.png'),fullPage:true});
  await page.emulateMedia({colorScheme:'light'});
  await page.locator('#nav-errors').click();
  await page.locator('.error-source').first().waitFor();
  await page.getByText('1–50 / 전체 53묶음',{exact:true}).waitFor();
  assert.equal(await page.locator('#badge-errors').innerText(),'64','badge sums repeated errors in the last 24 hours');
  assert.equal(await page.locator('.error-source').count(),8,'seven known functions plus an unknown one');
  assert.equal(await page.locator('.error-source.has-errors').count(),3);
  await page.locator('.error-source',{hasText:'푸시 발송'}).getByText('누적 29회',{exact:true}).waitFor();
  await page.locator('.error-source',{hasText:'공휴일'}).getByText('기록 없음',{exact:true}).waitFor();
  assert.equal(await page.locator('.error-source .chip.live').count(),0,'no logs must not imply healthy');
  assert.deepEqual(await page.locator('.error-source-head b').allTextContents(),['푸시 발송','배드민턴 뉴스','future-fn','공휴일','사진 정리','탈퇴 연결 끊기','애플 로그인 열쇠','심사관 로그인'],'recorded sources come first, including unknown functions');
  await page.getByText('누적 횟수에는 조회 시작 전 발생도 포함될 수 있고',{exact:false}).waitFor();
  assert.equal(await page.locator('.error-table tbody tr').count(),50);
  await page.getByText('<img src=x onerror=alert(1)> fcm 503: unavailable (168h)',{exact:true}).waitFor();
  assert.equal(await page.locator('.error-table img').count(),0,'error messages are text, not HTML');
  await page.getByText('FCM 응답 오류',{exact:true}).first().waitFor();
  await page.getByText('처음 2026.12.10 09:00',{exact:true}).waitFor();
  const firstError=page.locator('.error-table tbody tr').first();
  await firstError.locator('summary').click();
  await firstError.getByText('연결된 서버나 외부 API의 상태를 확인하세요.',{exact:false}).waitFor();
  const diagnostic=await firstError.getByRole('textbox').inputValue();
  assert(diagnostic.includes('배콕 서버 오류 기록 #1'));
  assert(diagnostic.includes('푸시 발송 (send-push)'));
  assert(diagnostic.includes('FCM 응답 오류 (fcm)'));
  assert(diagnostic.includes('상태 코드: 503'));
  assert(diagnostic.includes('2026-12-10T00:00:00Z'),'raw timestamp retained for log lookup');
  await page.evaluate(()=>{
   window.originalClipboard=navigator.clipboard;
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{testState.copiedDiagnostic=text;}}});
  });
  await firstError.getByRole('button',{name:'진단 정보 복사',exact:true}).click();
  await firstError.getByText('진단 정보를 복사했어요.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>testState.copiedDiagnostic),diagnostic);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('not allowed');}}}));
  await firstError.getByRole('button',{name:'진단 정보 복사',exact:true}).click();
  await firstError.getByText('자동 복사가 허용되지 않았어요.',{exact:false}).waitFor();
  assert.equal(await firstError.getByRole('textbox').evaluate(el=>el.selectionEnd-el.selectionStart),diagnostic.length,'manual-copy fallback selects all diagnostic text');
  assert.equal(await firstError.getByRole('button',{name:'진단 정보 복사',exact:true}).isEnabled(),true);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:window.originalClipboard}));
  const secondError=page.locator('.error-table tbody tr').nth(1);
  await secondError.locator('summary').click();
  assert((await secondError.getByRole('textbox').inputValue()).includes('상태 코드: 미기록'),'HTTP status is not guessed from message text');
  await secondError.locator('summary').click();
  assert.equal((await page.evaluate(()=>testState.calls)).filter(c=>c.name==='admin_get_server_errors'&&c.args.p_limit===50).at(-1).args.p_hours,168,'default period is 7 days');
  await page.screenshot({path:path.join(shots,'errors-desktop.png'),fullPage:true});
  await page.getByRole('button',{name:'오류 기록 다음 페이지',exact:true}).click();
  await page.getByText('51–53 / 전체 53묶음',{exact:true}).waitFor();
  // A retry or queued click may overlap: an older page response cannot replace the latest page. (2026-12-10)
  await page.evaluate(()=>testState.errorsMode='race');
  await page.getByRole('button',{name:'오류 기록 이전 페이지',exact:true}).click();
  await page.waitForFunction(()=>testState.errorPending?.length===1);
  await page.getByRole('button',{name:'오류 기록 다음 페이지',exact:true}).dispatchEvent('click');
  await page.waitForFunction(()=>testState.errorPending?.length===2);
  await page.evaluate(()=>testState.errorPending[1].resolve());
  await page.getByText('51–53 / 전체 53묶음',{exact:true}).waitFor();
  await page.evaluate(()=>testState.errorPending[0].resolve());
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.error-table tbody tr').count(),3,'older page cannot overwrite last-page rows');
  // Retention cleanup while paging can remove every remaining record.
  await page.evaluate(()=>testState.errorsMode='normal');
  await page.getByRole('button',{name:'오류 기록 이전 페이지',exact:true}).click();
  await page.getByText('1–50 / 전체 53묶음',{exact:true}).waitFor();
  await page.evaluate(()=>testState.errorsMode='empty');
  await page.getByRole('button',{name:'오류 기록 다음 페이지',exact:true}).click();
  await page.getByText('0–0 / 전체 0묶음',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'오류 기록 이전 페이지',exact:true}).isEnabled(),false);
  assert.equal(await page.getByRole('button',{name:'오류 기록 다음 페이지',exact:true}).isEnabled(),false);
  await page.evaluate(()=>testState.errorsMode='normal');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.locator('.error-source.has-errors').first().waitFor();
  await page.locator('.error-source',{hasText:'푸시 발송'}).click();
  await page.getByRole('heading',{name:'푸시 발송 기록',exact:true}).waitFor();
  await page.getByText('1–18 / 전체 18묶음',{exact:true}).waitFor();
  assert.equal(await page.locator('.error-source',{hasText:'푸시 발송'}).getAttribute('aria-pressed'),'true');
  assert.equal((await page.evaluate(()=>testState.calls)).filter(c=>c.name==='admin_get_server_errors'&&c.args.p_limit===50).at(-1).args.p_source,'send-push');
  await page.getByRole('button',{name:'전체 보기',exact:true}).click();
  await page.getByRole('heading',{name:'전체 기록',exact:true}).waitFor();
  await page.getByLabel('오류 기록 기간',{exact:true}).selectOption('24');
  await page.getByLabel('오류 기록 기간',{exact:true}).selectOption('720');
  await page.waitForTimeout(250);
  await page.getByText('<img src=x onerror=alert(1)> fcm 503: unavailable (720h)',{exact:true}).waitFor();
  await page.evaluate(()=>testState.errorsMode='missing');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByText('오류 기록 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).waitFor();
  assert.equal(await page.locator('.error-source').count(),0,'unavailable API must not look like "no errors"');
  await page.evaluate(()=>testState.errorsMode='empty');
  await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();
  await page.getByText('선택한 기간에 남은 오류가 없어요',{exact:true}).waitFor();
  assert.equal(await page.locator('.error-source').count(),7);
  assert.equal(await page.locator('.error-source.has-errors').count(),0);
  await page.evaluate(()=>testState.errorsMode='normal');
  await page.emulateMedia({colorScheme:'dark'});
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.locator('.error-source.has-errors').first().waitFor();
  await page.waitForTimeout(150);
  await page.screenshot({path:path.join(shots,'errors-dark.png'),fullPage:true});
  await page.emulateMedia({colorScheme:'light'});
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
  for (const id of ['usage','reports','members','deletions','clubs','notices','tournaments','news','notif_kinds','notif_send','appstatus','ads','reviewer','server','errors']) {
   await page.getByRole('button',{name:'메뉴',exact:true}).click();
   await page.locator('#nav-'+id).click(); await page.waitForTimeout(80);
   assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),'mobile overflow: '+id);
   if(id==='deletions') await page.screenshot({path:path.join(shots,'deletions-mobile.png'),fullPage:true});
   if(id==='errors') {
    await page.locator('.error-source').first().waitFor();
    const errorCard=page.locator('.error-table tbody tr').first();
    await errorCard.locator('summary').tap();
    assert.equal(await errorCard.getByRole('textbox').isVisible(),true);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile error diagnostics overflow');
    await errorCard.screenshot({path:path.join(shots,'errors-mobile.png')});
    await page.setViewportSize({width:320,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'320px error diagnostics overflow');
    await errorCard.screenshot({path:path.join(shots,'errors-320.png')});
    await page.setViewportSize({width:390,height:844});
   }
   if(id==='usage') {
    await page.locator('.usage-stat').first().waitFor();
    await page.getByRole('button',{name:'게시글',exact:true}).click();
    await page.locator('.usage-chart-bar').first().tap();
    assert.equal(await page.locator('.usage-day-detail').textContent(),'2026-11-11 · 게시글 · 1건');
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(shots,'usage-mobile.png'),fullPage:true});
    await page.setViewportSize({width:320,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'320px usage overflow');
    await page.screenshot({path:path.join(shots,'usage-320.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
   }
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
  console.log('PASS: login/logout, logo, 18 admin pages, server error log diagnostics/clipboard fallback/mobile cards/no-health-claims/badge/source cards/filter/paging/race/retention/text safety/missing API/empty, feature usage period/chart/metric pick/sorting/CSV/touch-keyboard/definitions/stale response/missing API/empty, deletion stats/period/pagination/empty/missing API/text safety, search, desktop/tablet/mobile layouts, collapsible menu, dark mode, server error, refresh/empty state, CSP.');
 } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exit(1);});
