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
    {date:'2026-12-27',events:[],grade_labels:[],age_groups:[],eligibility_groups:[{scope:'지역',target:'기존 참가 대상',age_groups:['30대'],grade_labels:['E4'],events:['혼합복식']}]},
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
  for(const file of ['tournament-options.js','tournament-import.js','tournament-preview.js'])await page.addScriptTag({content:fs.readFileSync(path.join(dir,file),'utf8')});
  const source=fs.readFileSync(path.join(dir,'ops.js'),'utf8').replace('  // ---- 시작: 이미 로그인된 탭이면','  window.adminTest={renderTournaments};\n  // ---- 시작: 이미 로그인된 탭이면');await page.addScriptTag({content:source});
  await page.evaluate(()=>window.adminTest.renderTournaments(document.getElementById('root')));
  await page.getByText('대회 저장 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).waitFor();assert(await page.getByRole('button',{name:'등록',exact:true}).isDisabled());
  await page.getByPlaceholder('예: 제5회',{exact:false}).fill('유지할 입력');await page.evaluate(()=>window.featuresReady=true);await page.getByRole('button',{name:'저장 기능 다시 확인',exact:true}).click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='등록'&&!b.disabled));
  assert.equal(await page.getByPlaceholder('예: 제5회',{exact:false}).inputValue(),'유지할 입력');
  await page.getByRole('button',{name:'수정',exact:true}).click();await page.getByPlaceholder('예: 제5회',{exact:false}).fill('수정한 대회');
  await page.getByText('배정표 붙여넣기로 한 번에 입력',{exact:true}).click();
  await page.getByLabel('배정표 연도',{exact:true}).fill('2026');await page.getByLabel('요일 배정표 원문',{exact:true}).fill(sample);
  await page.getByRole('button',{name:'배정표 읽기',exact:true}).click();
  assert.equal(await page.locator('.tl-import-table tbody tr').count(),5);assert((await page.locator('.tl-import-day').nth(1).textContent()).includes('기존 항목은 유지'));
  assert(await page.getByRole('button',{name:'입력칸에 적용',exact:true}).isDisabled());assert.equal(await page.locator('.tl-group-editor').count(),1,'reading alone must not alter fields');
  await page.locator('#tl-import-ack').check();await page.getByRole('button',{name:'입력칸에 적용',exact:true}).click();
  assert.equal(await page.locator('.tl-day').nth(0).locator('.tl-group-editor').count(),5);assert.equal(await page.locator('.tl-day').nth(1).locator('.tl-group-editor').count(),1,'empty Sunday must preserve existing groups');
  assert((await page.locator('.tl-preview-area').textContent()).includes('대전시 동호인'));assert((await page.locator('.tl-preview-area').textContent()).includes('기존 참가 대상'));
  let summary=await page.getByPlaceholder('대회 요강과 안내를 길게',{exact:false}).inputValue();assert(summary.startsWith('기존 설명'));assert(summary.includes(sample.trim()));
  await page.getByRole('button',{name:'입력칸에 적용',exact:true}).click();assert.equal(await page.locator('.tl-group-editor').count(),6,'reapplying same text must deduplicate groups');
  summary=await page.getByPlaceholder('대회 요강과 안내를 길게',{exact:false}).inputValue();assert.equal(summary.split('[요일 배정표 원문]').length,2,'source must not duplicate');
  // Failed save preserves parsed fields, original text and poster.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6T8AAAAASUVORK5CYII=','base64');
  await page.getByLabel('포스터 이미지',{exact:true}).setInputFiles({name:'poster.png',mimeType:'image/png',buffer:png});
  await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'수정 저장',exact:true}).click();await page.getByText('서버에 연결하지 못했어요.',{exact:false}).waitFor();assert.equal(await page.locator('.tl-group-editor').count(),6);assert(await page.locator('.tl-poster-preview').isVisible());assert.equal(await page.getByLabel('요일 배정표 원문',{exact:true}).inputValue(),sample);
  await page.setViewportSize({width:390,height:900});await page.locator('.tl-import-area').scrollIntoViewIfNeeded();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile page must fit');
  assert(await page.locator('.tl-import-area').evaluate(e=>e.scrollWidth<=e.clientWidth),'review table must scroll in wrapper');
  await page.locator('.tl-import-area').screenshot({path:process.env.ADMIN_SCREENSHOT||'/private/tmp/baecock-tournament-import/import-mobile.png'});
  await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'수정 저장',exact:true}).click();await page.waitForFunction(()=>window.calls.filter(x=>x.name==='admin_save_tournament_listing_v3').length===2);
  const saved=await page.evaluate(()=>window.calls.filter(x=>x.name==='admin_save_tournament_listing_v3').at(-1).args);
  assert.equal(saved.p_id,'existing-id');assert.equal(saved.p_title,'수정한 대회');assert.equal(saved.p_days[0].eligibility_groups.length,5);assert.equal(saved.p_days[0].eligibility_groups[0].target,'전국 및 대전시 동호인');assert.equal(saved.p_days[1].eligibility_groups[0].target,'기존 참가 대상');assert(saved.p_poster_path.endsWith('.png'));
  // Stale preview and invalid year must not apply.
  await page.getByText('배정표 붙여넣기로 한 번에 입력',{exact:true}).click();await page.getByLabel('배정표 연도',{exact:true}).fill('2027');await page.getByLabel('요일 배정표 원문',{exact:true}).fill(sample);await page.getByRole('button',{name:'배정표 읽기',exact:true}).click();assert(await page.getByRole('button',{name:'입력칸에 적용',exact:true}).isDisabled());
  assert((await page.locator('.tl-import-area').textContent()).includes('연도를 확인'));
  assert.deepEqual(errors,[]);console.log('PASS: missing-server diagnosis/retry, sample read/review/apply, targets, merged groups, empty-day preservation, idempotent import, raw text preservation, edit ID save, poster failure retry, mobile and invalid-year gate.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
