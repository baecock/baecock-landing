const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{makePdf}=require('./pdf-fixtures.cjs');
let playwright;try{playwright=require('playwright')}catch(_){playwright=require('/Users/hooni/.npm/_npx/9833c18b2d85bc59/node_modules/playwright')}
const site=path.resolve(__dirname,'../../..'),shots=process.env.ADMIN_TOOLS_SCREENSHOTS||'/private/tmp/baecock-admin-pdf-tables-20261207/screenshots';
const mock=`
window.calls=[];window.confirm=()=>true;
window.entries=[{id:'source',title:'이전 대회',start_date:'2026-11-01',end_date:'2026-11-02',venue:'체육관',region:'서울',level:'전국',summary:'원래 대회요강',days:[
 {date:'2026-11-01',events:[],eligibility_groups:[{scope:null,target:'전국 동호인',events:['혼합복식'],age_groups:['40대','30대'],grade_labels:['D10','D2','초심/입문']}]},
 {date:'2026-11-02',events:['여자복식'],age_groups:['50대'],grade_labels:['A','B'],eligibility_groups:[]}
]}];
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async(name,args)=>{
 calls.push({name,args});if(name==='admin_get_tournament_listings')return{data:entries};
 if(name==='admin_get_tournament_listing_features')return{data:{version:4,target:true}};
 return{data:[]};
}})};`;
(async()=>{
 fs.mkdirSync(shots,{recursive:true});
 const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:1000}}),page=await context.newPage(),errors=[],blocked=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.cspErrors=[];document.addEventListener('securitypolicyviolation',e=>cspErrors.push(e.violatedDirective))});
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());requests.push(url.pathname);
   if(url.origin!=='https://admin.test'){blocked.push(url.origin);return route.abort()}
   if(url.pathname.endsWith('/supabase.js'))return route.fulfill({contentType:'text/javascript',body:mock});
   const file=path.join(site,decodeURIComponent(url.pathname));
   if(!file.startsWith(site+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'not found'});
   let body=fs.readFileSync(file);
   if(file.endsWith('/ops.js'))body=Buffer.from(body.toString().replace('  // ---- 시작: 이미 로그인된 탭이면','  window.toolsTest={renderTournaments};\n  // ---- 시작: 이미 로그인된 탭이면'));
   return route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.otf':'font/otf'})[path.extname(file)]||'application/octet-stream',body});
  });
  await page.goto('https://admin.test/bk/adminLogin/index.html');
  await page.getByRole('heading',{name:'운영자 로그인'}).waitFor();
  await page.evaluate(()=>{const root=document.getElementById('root');root.className='app';return toolsTest.renderTournaments(root)});
  await page.getByPlaceholder('예: 제5회',{exact:false}).fill('새 대회');
  await page.getByPlaceholder('예: ○○체육관',{exact:false}).fill('새 체육관');
  await page.locator('select').filter({has:page.locator('option[value="서울"]')}).first().selectOption('서울');
  await page.locator('input[type=date]').nth(0).fill('2026-12-26');await page.locator('input[type=date]').nth(1).fill('2026-12-27');
  const summary=page.getByLabel('설명 (대회요강 요약)',{exact:true});await summary.fill('직접 정리한 요강');
  await page.getByText('급수·나이대 최근 기록 가져오기',{exact:true}).click();
  const source=page.getByLabel('가져올 대회 기록',{exact:true}),target=page.getByLabel('기록을 넣을 날짜',{exact:true});
  assert.equal(await source.locator('option').count(),3);
  await source.selectOption({label:'2026-11-01 · 이전 대회 · 1행'});await target.selectOption('2026-12-27');
  assert.equal(await page.locator('.tl-group-row').count(),0,'selecting history only previews it');
  assert((await page.locator('.tl-history-table').textContent()).includes('초심/입문'));
  await page.getByRole('button',{name:'선택한 날짜에 가져오기',exact:true}).click();
  let row=page.locator('.tl-day[data-date="2026-12-27"] .tl-group-row');
  assert.equal(await row.getByLabel('참가 구분',{exact:true}).inputValue(),'전국','source common scope is made explicit');
  assert.equal(await row.getByLabel('급수',{exact:true}).inputValue(),'D2, D10, 초심/입문');
  assert.equal(await row.getByLabel('나이대',{exact:true}).inputValue(),'30대, 40대');
  await page.getByRole('button',{name:'선택한 날짜에 가져오기',exact:true}).click();assert.equal(await row.count(),1,'repeated import deduplicates');
  await row.getByLabel('참가 대상',{exact:true}).fill('수정한 대상');
  await source.selectOption({label:'2026-11-02 · 이전 대회 · 1행'});
  await page.getByLabel('최근 기록 적용 방법',{exact:true}).selectOption('replace');
  await page.getByRole('button',{name:'선택한 날짜에 가져오기',exact:true}).click();
  assert.equal(await row.getByLabel('나이대',{exact:true}).inputValue(),'50대');
  assert(await row.getByLabel('여자복식',{exact:true}).isChecked(),'legacy labels inherit the saved events');
  assert.equal(await summary.inputValue(),'직접 정리한 요강');
  assert.equal(await page.getByPlaceholder('예: 제5회',{exact:false}).inputValue(),'새 대회');
  await page.locator('input[type=date]').nth(1).fill('2026-12-26');assert.equal(await target.inputValue(),'2026-12-26','destination resets when date removed');
  await page.getByRole('button',{name:'선택한 날짜에 가져오기',exact:true}).click();
  await page.locator('.tl-history-area').screenshot({path:path.join(shots,'history-desktop.png')});
  // Read a real two-page Korean PDF using the vendored API, worker, CMaps and actual CSP.
  await page.getByText('대회요강 PDF에서 설명 가져오기',{exact:true}).click();
  const upload=page.getByLabel('대회요강 PDF',{exact:true}),draft=page.getByLabel('PDF에서 읽은 텍스트',{exact:true});
  const select=buffer=>upload.setInputFiles({name:'대회요강.pdf',mimeType:'application/pdf',buffer});
  if(process.env.TOURNAMENT_SAMPLE_PDF){
   await upload.setInputFiles(process.env.TOURNAMENT_SAMPLE_PDF);
   await page.getByText('9쪽을 읽었어요.',{exact:false}).waitFor();
   assert.equal(await page.locator('.tl-pdf-cell-table').count(),4,'sample has one age, two schedule and one awards table');
   await page.getByText('PDF에서 읽은 표 4개 확인',{exact:true}).click();
   const ageTable=page.locator('.tl-pdf-cell-table').nth(0),scheduleTable=page.locator('.tl-pdf-cell-table').nth(1),awardsTable=page.locator('.tl-pdf-cell-table').nth(3);
   assert.equal(await ageTable.locator('tbody tr').count(),10);
   assert.equal(await ageTable.locator('tbody tr').first().locator('td').first().getAttribute('rowspan'),'10','merged 개인전 cell spans all divisions');
   assert((await ageTable.locator('tbody tr').first().textContent()).includes('1956년이전'));
   assert((await ageTable.locator('tbody tr').last().textContent()).includes('연령대 구분 없음'));
   assert.equal(await scheduleTable.locator('td[rowspan="9"]').count(),2,'target and application note span the same nine age rows');
   const prizeRow=awardsTable.locator('tbody tr').filter({hasText:'준자강부'});
   assert.equal(await prizeRow.locator('td').filter({hasText:'9팀 이하로'}).getAttribute('colspan'),'2');
   assert((await prizeRow.textContent()).includes('100만원'));
   await page.locator('.tl-pdf-table-wrap').nth(0).screenshot({path:path.join(shots,'age-table-desktop.png')});
   await page.locator('.tl-pdf-table-wrap').nth(3).screenshot({path:path.join(shots,'awards-table-desktop.png')});
   const sample=await draft.inputValue();
   for(const value of ['📌 대회 개요','📅 경기 일정','📝 접수 안내','👤 참가 자격','🏆 시상','📞 대회 문의','12/26(토)','12/27(일)','60대·55대·50대·45대·40대·30대·20대 B, C, D3','준자강부 (남복, 여복)','60,000원','12월 14일','17:00','5팀 미만','출전비를 반환','100만원','10팀 이상','9팀 이하','50%','누적 2회 승급'])assert(sample.includes(value),value);
   assert(!sample.includes('번영을 기원'));assert(!sample.includes('◇ 목적'));
   fs.writeFileSync(path.join(shots,'formatted-example.txt'),sample);
   await page.locator('.tl-pdf-area').screenshot({path:path.join(shots,'formatted-pdf-desktop.png')});
   await page.setViewportSize({width:390,height:900});
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert(await page.locator('.tl-pdf-table-wrap').first().evaluate(e=>e.scrollWidth>e.clientWidth),'PDF table scrolls in its wrapper on mobile');
   await page.locator('.tl-pdf-table-wrap').first().screenshot({path:path.join(shots,'age-table-mobile.png')});
   await page.locator('.tl-pdf-area').screenshot({path:path.join(shots,'formatted-pdf-mobile.png')});
   await page.setViewportSize({width:1280,height:1000});
  }
  await select(makePdf([['배콕 배드민턴 대회요강','일정: 2026년 12월 26일','참가비: 팀당 60000원'],['참가 자격 및 경기 방법','신청 마감일을 확인해 주세요']]));
  await page.getByText('2쪽을 읽었어요.',{exact:false}).waitFor();
  const original=page.getByLabel('PDF 원문 텍스트',{exact:true});
  const rawText=await original.inputValue();
  assert((await draft.inputValue()).includes('📌 대회 개요'));assert((await draft.inputValue()).includes('💰 참가비: 팀당 60000원'));
  await page.getByRole('button',{name:'서식 정리 취소',exact:true}).click();assert.equal(await draft.inputValue(),rawText);
  await page.getByRole('button',{name:'제목·문단 다시 정리',exact:true}).click();
  const once=await draft.inputValue();await page.getByRole('button',{name:'제목·문단 다시 정리',exact:true}).click();assert.equal(await draft.inputValue(),once,'formatting is idempotent');
  assert.equal(await original.inputValue(),rawText,'original PDF text remains intact');
  const extracted=await draft.inputValue();assert(extracted.includes('배콕 배드민턴 대회요강'));assert(extracted.includes('참가 자격 및 경기 방법'));assert(extracted.includes('\n'));
  assert.equal(await summary.inputValue(),'직접 정리한 요강','PDF selection does not overwrite the description');
  await page.getByRole('button',{name:'설명에 넣기',exact:true}).click();
  assert.equal(await summary.inputValue(),'직접 정리한 요강\n\n'+extracted);
  await page.getByRole('button',{name:'설명에 넣기',exact:true}).click();assert.equal(await summary.inputValue(),'직접 정리한 요강\n\n'+extracted,'same PDF is not appended twice');
  await page.getByRole('button',{name:'PDF 입력 취소',exact:true}).click();assert.equal(await summary.inputValue(),'직접 정리한 요강');
  await page.getByLabel('PDF 설명 적용 방법',{exact:true}).selectOption('replace');
  await draft.fill('PDF 요강을 읽고 직접 요약한 내용');assert(await page.getByRole('button',{name:'서식 정리 취소',exact:true}).isHidden());await page.getByRole('button',{name:'설명에 넣기',exact:true}).click();
  await summary.fill('최종 수정한 요강');assert(await page.getByRole('button',{name:'PDF 입력 취소',exact:true}).isHidden(),'undo must not erase manual edits');
  await draft.fill('가'.repeat(50001));await page.getByRole('button',{name:'설명에 넣기',exact:true}).click();
  await page.getByText('설명이 50,000자를 넘어요.',{exact:false}).waitFor();assert.equal(await summary.inputValue(),'최종 수정한 요강');
  await select(makePdf([[],['둘째 쪽 요강']]));await page.getByText('텍스트가 없는 쪽: 1.',{exact:false}).waitFor();
  await select(makePdf([[]]));await page.getByText('읽을 수 있는 텍스트가 없어요.',{exact:false}).waitFor();assert.equal(await summary.inputValue(),'최종 수정한 요강');
  await select(Buffer.from('not a PDF'));await page.getByText('PDF 형식이 아닌 파일이에요.',{exact:false}).waitFor();
  await select(Buffer.from('%PDF-1.7\ninvalid'));await page.getByText('PDF를 읽을 수 없어요.',{exact:false}).waitFor();
  await select(makePdf([[]],true));await page.getByText('암호가 설정된 PDF예요.',{exact:false}).waitFor();
  await select(makePdf(Array.from({length:101},()=>[])));await page.getByText('PDF는 최대 100쪽까지 읽을 수 있어요.',{exact:false}).waitFor();
  await select(Buffer.alloc(20*1024*1024+1));await page.getByText('PDF는 최대 20MB까지 읽을 수 있어요.',{exact:false}).waitFor();
  await select(makePdf([['최종 대회요강','실제 PDF에서 읽은 내용']]));await page.getByText('1쪽을 읽었어요.',{exact:false}).waitFor();
  await page.getByLabel('PDF 설명 적용 방법',{exact:true}).selectOption('append');await page.getByRole('button',{name:'설명에 넣기',exact:true}).click();
  const final=await summary.inputValue();
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='admin_save_tournament_listing_v3').length),0);
  await page.locator('.tl-pdf-area').screenshot({path:path.join(shots,'pdf-desktop.png')});
  await page.setViewportSize({width:390,height:900});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.locator('.tl-pdf-area').screenshot({path:path.join(shots,'pdf-mobile.png')});
  await page.getByRole('button',{name:'등록',exact:true}).click();
  await page.waitForFunction(()=>calls.some(c=>c.name==='admin_save_tournament_listing_v3'));
  const saved=await page.evaluate(()=>calls.find(c=>c.name==='admin_save_tournament_listing_v3').args);
  assert.equal(saved.p_summary,final);assert.equal(saved.p_title,'새 대회');assert.equal(saved.p_days.length,1);assert.deepEqual(saved.p_days[0].eligibility_groups[0].age_groups,['50대']);assert.equal(saved.p_days[0].date,'2026-12-26');
  assert(requests.some(p=>p.endsWith('/pdf.worker.mjs')),'real PDF worker loaded');
  assert(requests.some(p=>p.endsWith('/UniKS-UTF16-H.bcmap')),'Korean font encoding loaded locally');
  assert.deepEqual(await page.evaluate(()=>cspErrors),[]);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  console.log('PASS: recent history preview/date mapping/append/dedup/replace/scope/legacy/custom labels, real Korean PDF/worker/CMaps/CSP, multi-page/mixed/scan/invalid/size/page limits, edit/append/replace/undo/length, saved payload and mobile.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
