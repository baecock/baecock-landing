/* Actual HTML/CSP; fake Supabase and PDF results; all remote requests blocked. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let playwright;try{playwright=require('playwright')}catch(_){playwright=require('/Users/hooni/.npm/_npx/9833c18b2d85bc59/node_modules/playwright')}
const site=path.resolve(__dirname,'../../..'),shots=process.env.ADMIN_EDITOR_SCREENSHOTS||'/private/tmp/baecock-admin-description-editor-20261207/screenshots';
const mock=`
window.calls=[];window.failSave=false;window.confirm=()=>true;
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async(name,args)=>{
 calls.push({name,args});
 if(name==='admin_get_tournament_listing_features')return{data:{version:4,target:true}};
 if(name==='admin_get_tournament_listings')return{data:[{id:'existing',title:'기존 대회',start_date:'2026-12-26',end_date:'2026-12-26',venue:'체육관',region:'대전',summary:'📌 기존 설명\\n\\n▪ 내용은 그대로',days:[]}]};
 if(name==='admin_save_tournament_listing_v3')return failSave?{error:{code:'FETCH_ERROR',message:'network'}}:{data:'existing'};
 return{data:[]};
}})};`;
(async()=>{
 fs.mkdirSync(shots,{recursive:true});
 const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[],blocked=[];
  page.setDefaultTimeout(15000);
  console.log('Browser ready');
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.cspErrors=[];document.addEventListener('securitypolicyviolation',e=>cspErrors.push(e.violatedDirective))});
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());if(url.origin!=='https://admin.test'){blocked.push(url.origin);return route.abort()}
   if(url.pathname.endsWith('/supabase.js'))return route.fulfill({contentType:'text/javascript',body:mock});
   const file=path.join(site,decodeURIComponent(url.pathname));if(!file.startsWith(site+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'not found'});
   let body=fs.readFileSync(file);if(file.endsWith('/ops.js'))body=Buffer.from(body.toString().replace('  // ---- 시작: 이미 로그인된 탭이면','  window.editorTest={renderTournaments};\n  // ---- 시작: 이미 로그인된 탭이면'));
   return route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.otf':'font/otf'})[path.extname(file)]||'application/octet-stream',body});
  });
  await page.goto('https://admin.test/bk/adminLogin/index.html');await page.getByRole('heading',{name:'운영자 로그인'}).waitFor();
  await page.evaluate(()=>{const root=document.getElementById('root');root.className='app';return editorTest.renderTournaments(root)});
  console.log('Tournament form ready');
  const input=page.getByLabel('설명 (대회요강 요약)',{exact:true}),editor=page.locator('.tl-description-editor');
  const tool=name=>page.getByRole('button',{name,exact:true});
  const select=async(start,end)=>input.evaluate((e,[a,b])=>{e.focus();e.setSelectionRange(a,b)},[start,end]);
  const saved=()=>page.evaluate(()=>calls.filter(c=>c.name==='admin_save_tournament_listing_v3'));
  await tool('수정').click();assert.equal(await input.inputValue(),'📌 기존 설명\n\n▪ 내용은 그대로');
  assert(await tool('적용 취소').isDisabled());
  // Selection tools preserve untouched text and toggle without duplicating prefixes.
  await input.fill('개요\n일시: 12월 26일\n장소: 체육관');await select(0,2);await tool('📌 제목').click();
  assert.equal(await input.inputValue(),'📌 개요\n일시: 12월 26일\n장소: 체육관');
  await tool('적용 취소').click();assert.equal(await input.inputValue(),'개요\n일시: 12월 26일\n장소: 체육관');
  let value=await input.inputValue();await select(value.indexOf('일시'),value.length);await tool('▪ 목록').click();
  assert.equal(await input.inputValue(),'개요\n▪ 일시: 12월 26일\n▪ 장소: 체육관');
  value=await input.inputValue();await select(value.indexOf('▪'),value.length);await tool('▪ 목록').click();assert.equal(await input.inputValue(),'개요\n일시: 12월 26일\n장소: 체육관');
  await select(0,(await input.inputValue()).length);await tool('1. 번호').click();
  assert.equal(await input.inputValue(),'1. 개요\n2. 일시: 12월 26일\n3. 장소: 체육관');
  await input.fill('');await tool('📌 제목').click();assert.equal(await input.inputValue(),'📌 ');
  await input.fill('안내');await select(0,0);await page.getByLabel('설명 이모지 넣기',{exact:true}).selectOption('🏸');assert.equal(await input.inputValue(),'🏸 안내');
  await select((await input.inputValue()).length,(await input.inputValue()).length);await tool('구분선').click();assert.equal(await input.inputValue(),'🏸 안내\n\n──────────\n\n');
  // Direct edits invalidate tool undo rather than discarding newly typed text.
  await input.press('End');await input.press('x');assert(await tool('적용 취소').isDisabled());
  await input.fill('한'.repeat(50000));await select(0,0);await tool('📌 제목').click();assert.equal((await input.inputValue()).length,50000);
  assert((await page.locator('.tl-editor-status').textContent()).includes('50,000자'));
  console.log('Selection tools checked');
  // Grid edits remain a draft until explicitly inserted; insertion uses the selected location.
  await input.fill('앞문단\n\n뒷문단');await select(5,5);await tool('표 작성').click();
  const grid=page.getByRole('region',{name:'설명 표 편집',exact:true});
  await page.getByLabel('표 제목',{exact:true}).fill('시상');
  await page.getByLabel('1열 제목',{exact:true}).fill('등위');await page.getByLabel('2열 제목',{exact:true}).fill('시상 내용');
  await page.getByLabel('1행 1열 내용',{exact:true}).fill('우승');await page.getByLabel('1행 2열 내용',{exact:true}).fill('100만원\n9팀 이하는 50% 지급');
  await page.getByLabel('2행 1열 내용',{exact:true}).fill('준우승');await page.getByLabel('2행 2열 내용',{exact:true}).fill('50만원');
  assert.equal(await input.inputValue(),'앞문단\n\n뒷문단');
  await tool('열 추가').click();await page.getByLabel('3열 제목',{exact:true}).fill('비고');await page.getByLabel('1행 3열 내용',{exact:true}).fill('팀당');
  await page.getByLabel('3열 삭제',{exact:true}).click();assert.equal(await grid.locator('thead input').count(),2);
  assert(await page.getByLabel('1열 삭제',{exact:true}).isDisabled());
  await tool('행 추가').click();assert.equal(await grid.locator('tbody tr').count(),3);await page.getByLabel('3행 삭제',{exact:true}).click();
  await tool('표 내용을 설명에 넣기').click();assert(await grid.isHidden());
  value=await input.inputValue();assert(value.startsWith('앞문단\n\n📌 시상'));assert(value.endsWith('\n\n뒷문단'));
  assert(value.includes('▪ 등위: 우승\n  · 시상 내용: 100만원\n    9팀 이하는 50% 지급'));assert(!value.includes('<table'));
  await tool('적용 취소').click();assert.equal(await input.inputValue(),'앞문단\n\n뒷문단');
  await tool('표 작성').click();await page.getByLabel('1열 제목',{exact:true}).fill('');await tool('표 내용을 설명에 넣기').click();assert((await grid.textContent()).includes('각 열의 제목'));
  await tool('표 편집 닫기').click();
  console.log('Table draft checked');
  // PDF merged cells copy into every applicable row; source table stays intact.
  await page.evaluate(()=>{
   const cell=(row,col,text,rowSpan=1,colSpan=1)=>({row,col,text,rowSpan,colSpan});
   const h=[cell(0,0,'구분'),cell(0,1,'등위'),cell(0,2,'상금'),cell(0,3,'조건')];
   const merged=cell(1,0,'개인상',2),condition=cell(1,3,'9팀 이하 상금 50%',2);
   const rows=[[merged,cell(1,1,'우승'),cell(1,2,'100만원'),condition],[merged,cell(2,1,'준우승'),cell(2,2,'50만원'),condition]];
   window.TournamentPdf.read=()=>({cancel(){},promise:Promise.resolve({text:'시상 안내\n100만원',structuredText:'◇ 시상계획\n우승 100만원',pages:1,emptyPages:[],tableWarnings:[],tables:[{page:1,kind:'awards',headers:h.map(c=>c.text),grid:[h,...rows]}]})});
  });
  await page.getByText('대회요강 PDF에서 설명 가져오기',{exact:true}).click();await page.getByLabel('대회요강 PDF',{exact:true}).setInputFiles({name:'요강.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-test')});
  await page.getByText('1쪽을 읽었어요.',{exact:false}).waitFor();await page.getByText('PDF에서 읽은 표 1개 확인',{exact:true}).click();
  await page.getByRole('button',{name:'1쪽 시상 내역 복사해서 편집',exact:true}).click();
  assert.equal(await page.getByLabel('2행 1열 내용',{exact:true}).inputValue(),'개인상');assert.equal(await page.getByLabel('2행 4열 내용',{exact:true}).inputValue(),'9팀 이하 상금 50%');
  await page.getByLabel('1행 3열 내용',{exact:true}).fill('150만원');
  assert((await page.locator('.tl-pdf-cell-table').textContent()).includes('100만원'),'copy editing leaves the source unchanged');
  await tool('표 내용을 설명에 넣기').click();value=await input.inputValue();assert(value.includes('150만원'));assert(value.includes('준우승'));assert.equal(value.split('9팀 이하 상금 50%').length,3);
  console.log('PDF table copy checked');
  // The exact plain text is previewed and saved through the unchanged RPC.
  await input.fill('📌 대회 개요\n\n▪ 참가비: 60,000원\n▪ <img src=x onerror=alert(1)>\n\n🏆 시상\n  · 준자강부 100만원');
  await page.getByText('앱 표시 미리보기',{exact:true}).click();value=await input.inputValue();assert.equal(await page.locator('.tl-editor-preview-text').textContent(),value);assert.equal(await editor.locator('img').count(),0);
  await input.fill('📌 대회 개요\n\n▪ 일시: 2026년 12월 26일(토) ~ 27일(일)\n▪ 장소: 한밭체육관\n▪ 참가비: 팀당 60,000원\n\n📝 접수 안내\n\n▪ 마감: 12월 14일 17:00\n\n🏆 시상\n\n▪ 준자강부 우승: 100만원\n  · 9팀 이하는 상금 50% 지급');value=await input.inputValue();
  await editor.screenshot({path:path.join(shots,'description-editor-desktop.png')});
  await page.setViewportSize({width:390,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await editor.screenshot({path:path.join(shots,'description-editor-mobile.png')});
  await tool('표 작성').click();assert(await page.locator('.tl-editor-table-wrap').evaluate(e=>e.scrollWidth>e.clientWidth));
  await grid.screenshot({path:path.join(shots,'description-table-mobile.png')});await tool('표 편집 닫기').click();
  assert.equal((await saved()).length,0,'tools never save on their own');
  await page.evaluate(()=>window.failSave=true);await tool('수정 저장').click();await page.getByText('서버에 연결하지 못했어요.',{exact:false}).waitFor();assert.equal(await input.inputValue(),value);
  assert.equal((await saved())[0].args.p_summary,value);assert.equal((await saved())[0].args.p_id,'existing');
  await page.evaluate(()=>window.failSave=false);await tool('수정 저장').click();await page.waitForFunction(()=>calls.filter(c=>c.name==='admin_save_tournament_listing_v3').length===2);
  const payload=(await saved())[1].args;assert.equal(payload.p_summary,value);assert.equal(typeof payload.p_summary,'string');assert(!('p_summary_html' in payload));
  await tool('수정').click();assert.equal(await input.inputValue(),'📌 기존 설명\n\n▪ 내용은 그대로');assert(await tool('적용 취소').isDisabled());
  assert(await grid.isHidden());await tool('표 작성').click();assert.equal(await grid.locator('thead input').count(),2);assert.equal(await page.getByLabel('1행 1열 내용',{exact:true}).inputValue(),'');
  assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>cspErrors),[]);assert.deepEqual(blocked,[]);
  console.log('PASS: selected headings/lists/numbers, emoji, separators, safe undo, 50k limit, grid rows/columns/validation, PDF merged-cell copy/edit, unchanged plain-text payload, failure preservation, form reset, preview, CSP and mobile.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
