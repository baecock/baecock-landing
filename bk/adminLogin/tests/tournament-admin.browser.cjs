/* Run: node tests/tournament-admin.browser.cjs (Playwright + Chrome). No remote writes. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let playwright;try{playwright=require('playwright')}catch(_){playwright=require('/Users/hooni/.npm/_npx/9833c18b2d85bc59/node_modules/playwright')}
const dir=path.join(__dirname,'..'),sample=fs.readFileSync(path.join(__dirname,'sample-schedule.txt'),'utf8');
(async()=>{
 const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1100,height:1000}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith('https://admin.test')?route.fulfill({contentType:'text/html',body:'<main id="root"></main>'}):route.abort());
  await page.goto('https://admin.test');await page.addStyleTag({content:fs.readFileSync(path.join(dir,'ops.css'),'utf8')});
  await page.evaluate(()=>{
   window.featuresReady=false;window.failSave=false;window.calls=[];window.confirm=()=>true;
   window.entries=[{id:'existing-id',title:'기존 대회',start_date:'2026-12-26',end_date:'2026-12-27',venue:'체육관',region:'대전',level:'전국',summary:'기존 설명',is_published:false,days:[
    {date:'2026-12-26',events:[],grades:'기존 안내',grade_labels:[],age_groups:[],eligibility_groups:[]},
    {date:'2026-12-27',events:[],grade_labels:[],age_groups:[],eligibility_groups:[{scope:'지역',target:'기존 참가 대상',age_groups:['30대'],grade_labels:['E4','초심/입문'],events:['혼합복식']}]},
   ]}];
   window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},
    rpc:async(name,args)=>{window.calls.push({name,args});if(name==='admin_get_tournament_listing_features')return window.featuresReady?{data:{version:4,target:true}}:{error:{code:'PGRST202',message:'Could not find the function'}};if(name==='admin_get_tournament_listings')return{data:window.entries};if(name==='admin_save_tournament_listing_v3')return window.failSave?{error:{code:'FETCH_ERROR',message:'network'}}:{data:'existing-id'};return{data:[]}},
    storage: {from: () => ({
      upload: async (path) => ({data: {path}}),
      remove: async () => ({data: []}),
      createSignedUrl: async () => ({data: {signedUrl: 'https://example.test/poster.jpg'}}),
    })},
   })};
  });
  for(const file of ['tournament-options.js','tournament-import.js','tournament-preview.js','tournament-history.js','tournament-pdf.js','tournament-description-editor.js'])await page.addScriptTag({content:fs.readFileSync(path.join(dir,file),'utf8')});
  const source=fs.readFileSync(path.join(dir,'ops.js'),'utf8').replace('  // ---- 시작: 이미 로그인된 탭이면','  window.adminTest={renderTournaments};\n  // ---- 시작: 이미 로그인된 탭이면');await page.addScriptTag({content:source});
  await page.evaluate(()=>{const root=document.getElementById('root');root.className='app';window.adminTest.renderTournaments(root);});
  await page.getByText('대회 저장 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).waitFor();assert(await page.getByRole('button',{name:'등록',exact:true}).isDisabled());
  await page.getByPlaceholder('예: 제5회',{exact:false}).fill('유지할 입력');await page.evaluate(()=>window.featuresReady=true);await page.getByRole('button',{name:'저장 기능 다시 확인',exact:true}).click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='등록'&&!b.disabled));
  assert.equal(await page.getByPlaceholder('예: 제5회',{exact:false}).inputValue(),'유지할 입력');
  await page.getByRole('button',{name:'수정',exact:true}).click();await page.getByPlaceholder('예: 제5회',{exact:false}).fill('수정한 대회');
  await page.getByText('배정표 붙여넣기로 한 번에 입력',{exact:true}).click();
  await page.getByLabel('배정표 연도',{exact:true}).fill('2026');await page.getByLabel('요일 배정표 원문',{exact:true}).fill(sample);
  await page.getByRole('button',{name:'배정표 읽기',exact:true}).click();
  assert.equal(await page.locator('.tl-import-table tbody tr').count(),5);assert((await page.locator('.tl-import-day').nth(1).textContent()).includes('기존 항목은 유지'));
  assert(await page.getByRole('button',{name:'입력칸에 적용',exact:true}).isDisabled());assert.equal(await page.locator('.tl-group-row').count(),1,'reading alone must not alter fields');
  await page.locator('#tl-import-ack').check();await page.getByRole('button',{name:'입력칸에 적용',exact:true}).click();
  assert.equal(await page.locator('.tl-day').nth(0).locator('.tl-group-row').count(),5);assert.equal(await page.locator('.tl-day').nth(1).locator('.tl-group-row').count(),1,'empty Sunday must preserve existing groups');
  assert((await page.locator('.tl-preview-area').textContent()).includes('대전시 동호인'));assert((await page.locator('.tl-preview-area').textContent()).includes('기존 참가 대상'));
  let summary=await page.getByPlaceholder('실제 대회요강을 요약해',{exact:false}).inputValue();assert.equal(summary,'기존 설명','table import must not fill the rules summary by default');
  assert.equal(await page.getByRole('button',{name:'안내문 자동 채우기',exact:true}).count(),0);
  assert.equal(await page.locator('#tl-import-original').isChecked(),false);
  await page.getByText('배정표 붙여넣기로 한 번에 입력',{exact:true}).click();
  await page.locator('#tl-import-original').check();
  await page.getByRole('button',{name:'입력칸에 적용',exact:true}).click();assert.equal(await page.locator('.tl-group-row').count(),6,'reapplying same text must deduplicate groups');
  summary=await page.getByPlaceholder('실제 대회요강을 요약해',{exact:false}).inputValue();assert.equal(summary.split('[요일 배정표 원문]').length,2,'source must not duplicate');
  // Imported groups stay compact and edit directly in table cells.
  assert.equal(await page.locator('.tl-edit-table').count(),2);
  assert.equal(await page.locator('.tl-schedule-import').getAttribute('open'),null,'applied source folds away');
  assert((await page.locator('.tl-day').first().boundingBox()).height<700,'five rows should not become tall cards');
  let firstRow=page.locator('.tl-group-row').first();
  await firstRow.getByLabel('참가 구분',{exact:true}).selectOption('지역');
  await firstRow.getByLabel('참가 대상',{exact:true}).fill('수정한 참가 대상');
  await firstRow.getByLabel('나이대',{exact:true}).fill('70대 이상, 35대, 35대');
  await firstRow.getByLabel('급수',{exact:true}).fill('D10\nD2 · D1 / D2');
  for(const event of ['남자복식','여자복식','혼합복식','단식'])await firstRow.getByLabel(event,{exact:true}).setChecked(['남자복식','혼합복식'].includes(event));
  assert((await page.locator('.tl-preview-area').textContent()).includes('수정한 참가 대상'));
  // Add/delete and date rebuilding must preserve edited cells and custom labels.
  await page.locator('.tl-day').first().getByRole('button',{name:'+ 행 추가',exact:true}).click();
  let added=page.locator('.tl-day').first().locator('.tl-group-row').last();
  await added.getByLabel('참가 대상',{exact:true}).fill('대상만 입력');
  await page.getByRole('button',{name:'수정 저장',exact:true}).click();
  await page.getByText('의 각 행에 나이대와 급수를 모두 입력해 주세요.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='admin_save_tournament_listing_v3').length),0);
  await added.getByRole('button',{name:'행 삭제',exact:false}).click();
  await page.locator('input[type=date]').nth(1).fill('2026-12-28');
  await page.locator('input[type=date]').nth(1).fill('2026-12-27');
  firstRow=page.locator('.tl-group-row').first();
  assert.equal(await firstRow.getByLabel('나이대',{exact:true}).inputValue(),'35대, 70대 이상');
  assert.equal(await firstRow.getByLabel('급수',{exact:true}).inputValue(),'D1, D2, D10');
  assert.equal(await firstRow.getByLabel('참가 대상',{exact:true}).inputValue(),'수정한 참가 대상');
  await firstRow.getByLabel('급수',{exact:true}).fill(Array.from({length:41},(_,i)=>'D'+i).join(', '));
  await page.getByRole('button',{name:'수정 저장',exact:true}).click();
  assert.equal(await firstRow.getByLabel('급수',{exact:true}).getAttribute('aria-invalid'),'true');
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='admin_save_tournament_listing_v3').length),0);
  await firstRow.getByLabel('급수',{exact:true}).fill('D10, D2, D1');
  await page.locator('.tl-days').screenshot({path:process.env.ADMIN_TABLE_SCREENSHOT||'/private/tmp/baecock-admin-table-20261207/tournament-table.png'});
  // Failed save preserves parsed fields, original text and poster.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6T8AAAAASUVORK5CYII=','base64');
  await page.getByLabel('포스터 이미지',{exact:true}).setInputFiles({name:'poster.png',mimeType:'image/png',buffer:png});
  await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'수정 저장',exact:true}).click();await page.getByText('서버에 연결하지 못했어요.',{exact:false}).waitFor();assert.equal(await page.locator('.tl-group-row').count(),6);assert(await page.locator('.tl-poster-preview').isVisible());assert.equal(await page.getByLabel('요일 배정표 원문',{exact:true}).inputValue(),sample);
  await page.setViewportSize({width:390,height:900});await page.locator('.tl-schedule-import').scrollIntoViewIfNeeded();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile page must fit');
  assert(await page.locator('.tl-schedule-import').evaluate(e=>e.scrollWidth<=e.clientWidth),'review table must scroll in wrapper');
  assert(await page.locator('.tl-edit-wrap').first().evaluate(e=>e.scrollWidth>e.clientWidth),'table scrolls inside its wrapper');
  await page.locator('.tl-days').screenshot({path:process.env.ADMIN_TABLE_MOBILE_SCREENSHOT||'/private/tmp/baecock-admin-table-20261207/tournament-table-mobile.png'});
  await page.locator('.tl-schedule-import').screenshot({path:process.env.ADMIN_SCREENSHOT||'/private/tmp/baecock-tournament-import/import-mobile.png'});
  await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'수정 저장',exact:true}).click();await page.waitForFunction(()=>window.calls.filter(x=>x.name==='admin_save_tournament_listing_v3').length===2);
  const saved=await page.evaluate(()=>window.calls.filter(x=>x.name==='admin_save_tournament_listing_v3').at(-1).args);
  assert.equal(saved.p_id,'existing-id');assert.equal(saved.p_title,'수정한 대회');assert.equal(saved.p_days[0].eligibility_groups.length,5);const edited=saved.p_days[0].eligibility_groups.find(g=>g.target==='수정한 참가 대상');assert(edited);assert.equal(edited.scope,'지역');assert.deepEqual(edited.age_groups,['35대','70대 이상']);assert.deepEqual(edited.grade_labels,['D1','D2','D10']);assert.deepEqual(edited.events,['남자복식','혼합복식']);assert.equal(saved.p_days[1].eligibility_groups[0].target,'기존 참가 대상');assert.deepEqual(saved.p_days[1].eligibility_groups[0].grade_labels,['E4','초심/입문'],'unchanged custom labels must retain separators');assert(saved.p_poster_path.endsWith('.png'));
  // Stale preview and invalid year must not apply.
  await page.getByText('배정표 붙여넣기로 한 번에 입력',{exact:true}).click();await page.getByLabel('배정표 연도',{exact:true}).fill('2027');await page.getByLabel('요일 배정표 원문',{exact:true}).fill(sample);await page.getByRole('button',{name:'배정표 읽기',exact:true}).click();assert(await page.getByRole('button',{name:'입력칸에 적용',exact:true}).isDisabled());
  assert((await page.locator('.tl-schedule-import').textContent()).includes('연도를 확인'));
  assert.deepEqual(errors,[]);console.log('PASS: editable table, add/delete, custom text labels, date rebuild, validation, sorted saved payload, mobile table scrolling, missing-server diagnosis/retry, sample read/review/apply, targets, merged groups, empty-day preservation, idempotent import, raw text preservation, edit ID save, poster failure retry, mobile and invalid-year gate.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
