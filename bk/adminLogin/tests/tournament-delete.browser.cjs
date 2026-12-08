/* Actual HTML/CSP with fake Supabase. Never calls or deletes operating data. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let playwright;try{playwright=require('playwright')}catch(_){playwright=require('/Users/hooni/.npm/_npx/9833c18b2d85bc59/node_modules/playwright')}
const site=path.resolve(__dirname,'../../..'),shots=process.env.ADMIN_DELETE_SCREENSHOTS||'/private/tmp/baecock-admin-tournament-delete-20261208/screenshots';
const mock=`
window.calls=[];window.deleteFeature=false;window.deleteMode='ok';window.confirmed=false;window.confirms=[];window.removed=[];window.cleanupFail=false;
window.confirm=text=>{confirms.push(text);return confirmed};
const day=date=>({date,eligibility_groups:[{scope:'전국',age_groups:['30대'],grade_labels:['D1'],events:['혼합복식']}]});
window.entries=[
 {id:'public',title:'공개 대회',start_date:'2026-12-08',end_date:'2026-12-08',venue:'체육관',region:'대전',summary:'공개 대회 요강',is_published:true,poster_path:'public.jpg',days:[day('2026-12-08')]},
 {id:'hidden',title:'숨김 대회',start_date:'2026-12-09',end_date:'2026-12-09',venue:'체육관',region:'서울',summary:'숨김 대회 요강',is_published:false,days:[day('2026-12-09')]},
 {id:'ended',title:'종료 대회',start_date:'2026-12-06',end_date:'2026-12-07',venue:'체육관',region:'경기',summary:'종료 대회 요강',is_published:true,poster_path:'shared.jpg',days:[day('2026-12-07')]}
];
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async(name,args)=>{
 calls.push({name,args});
 if(name==='admin_get_tournament_listing_features')return{data:{version:4,target:true,delete_listing:deleteFeature}};
 if(name==='admin_get_tournament_listings')return{data:entries};
 if(name==='admin_delete_tournament_listing'){
  if(deleteMode==='hold')await new Promise(resolve=>window.releaseDelete=resolve);
  if(deleteMode==='missing')return{error:{code:'PGRST202',message:'Could not find the function'}};
  if(deleteMode==='fail')return{error:{code:'FETCH_ERROR',message:'network'}};
  if(deleteMode==='notfound')return{error:{code:'P0002',message:'tournament not found'}};
  entries=entries.filter(t=>t.id!==args.p_id);return{data:{id:args.p_id,poster_path:args.p_id==='public'?'public.jpg':null}};
 }
 return{data:[]};
},storage:{from:()=>({remove:async paths=>{removed.push(...paths);return cleanupFail?{error:{message:'cleanup failed'}}:{data:[]}},createSignedUrl:async()=>({error:{message:'fixture has no image'}})})}})};`;
(async()=>{
 fs.mkdirSync(shots,{recursive:true});
 const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[],blocked=[];page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.testNow='2026-12-08T23:59:59+09:00';const Original=Date;
   window.Date=class extends Original{constructor(...args){super(...(args.length?args:[window.testNow]))}static now(){return new Original(window.testNow).getTime()}};
   window.cspErrors=[];document.addEventListener('securitypolicyviolation',e=>cspErrors.push(e.violatedDirective));
  });
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());if(url.origin!=='https://admin.test'){blocked.push(url.origin);return route.abort()}
   if(url.pathname.endsWith('/supabase.js'))return route.fulfill({contentType:'text/javascript',body:mock});
   const file=path.join(site,decodeURIComponent(url.pathname));if(!file.startsWith(site+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'not found'});
   let body=fs.readFileSync(file);if(file.endsWith('/ops.js'))body=Buffer.from(body.toString().replace('  // ---- 시작: 이미 로그인된 탭이면','  window.deleteTest={renderTournaments};\n  // ---- 시작: 이미 로그인된 탭이면'));
   return route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.otf':'font/otf'})[path.extname(file)]||'application/octet-stream',body});
  });
  await page.goto('https://admin.test/bk/adminLogin/index.html');await page.getByRole('heading',{name:'운영자 로그인'}).waitFor();
  const render=()=>page.evaluate(()=>{const root=document.getElementById('root');root.className='app';return deleteTest.renderTournaments(root)});
  const entry=id=>page.locator('.tl-registered-entry[data-listing-id="'+id+'"]');
  const remove=id=>entry(id).getByRole('button',{name:'대회 삭제',exact:false});
  const count=()=>page.evaluate(()=>calls.filter(c=>c.name==='admin_delete_tournament_listing').length);
  const summary=page.getByLabel('설명 (대회요강 요약)',{exact:true});
  await render();assert(await remove('public').isDisabled());assert(await remove('ended').isDisabled());assert(await page.getByRole('button',{name:'등록',exact:true}).isEnabled());
  assert((await entry('public').textContent()).includes('앱에 표시 중'));assert((await entry('ended').textContent()).includes('종료'));assert.equal(await entry('ended').getByRole('button',{name:'숨기기',exact:true}).count(),0);
  await page.evaluate(()=>window.deleteFeature=true);await page.getByRole('button',{name:'삭제 기능 다시 확인',exact:true}).click();assert(await remove('public').isEnabled());
  // End date remains visible until Korea midnight; next-day render becomes ended.
  await page.evaluate(()=>window.testNow='2026-12-09T00:00:00+09:00');await render();assert((await entry('public').locator('.chip').textContent()).includes('종료'));
  await page.evaluate(()=>window.testNow='2026-12-08T23:59:59+09:00');await render();
  await entry('hidden').getByRole('button',{name:'수정',exact:true}).click();await summary.fill('작성 중인 다른 대회 설명');
  await page.getByText('급수·나이대 최근 기록 가져오기',{exact:true}).click();
  const history=page.getByLabel('가져올 대회 기록',{exact:true});await history.selectOption({label:'2026-12-09 · 숨김 대회 · 1행'});
  await page.locator('.card').first().evaluate(e=>e.inert=true);await remove('public').click();assert.equal(await count(),0,'delete cannot overlap an in-flight save');await page.locator('.card').first().evaluate(e=>e.inert=false);
  await remove('public').click();assert.equal(await count(),0,'cancel does not call delete');assert((await page.evaluate(()=>confirms.at(-1))).includes('공개 대회'));assert((await page.evaluate(()=>confirms.at(-1))).includes('되돌릴 수 없어요'));
  await page.evaluate(()=>{window.confirmed=true;window.deleteMode='fail'});await remove('public').click();await page.getByText('대회 정보와 작성 중인 내용은 유지돼요.',{exact:false}).waitFor();assert.equal(await entry('public').count(),1);assert.equal(await summary.inputValue(),'작성 중인 다른 대회 설명');assert.deepEqual(await page.evaluate(()=>removed),[]);
  await page.evaluate(()=>window.deleteMode='hold');const pending=remove('public').click();await page.waitForFunction(()=>!!window.releaseDelete);assert(await page.locator('.card').first().evaluate(e=>e.inert));
  await page.evaluate(()=>window.releaseDelete());await pending;await entry('public').waitFor({state:'detached'});
  assert.equal(await summary.inputValue(),'작성 중인 다른 대회 설명','deleting another entry preserves editing form');assert((await history.locator('option:checked').textContent()).includes('숨김 대회'));assert(!((await history.textContent()).includes('공개 대회')));
  assert.deepEqual(await page.evaluate(()=>removed),['public.jpg']);assert.equal(await entry('hidden').count(),1);
  // Ended tournaments may be deleted; no storage cleanup for shared posters.
  await page.evaluate(()=>window.deleteMode='ok');await remove('ended').click();await entry('ended').waitFor({state:'detached'});assert.deepEqual(await page.evaluate(()=>removed),['public.jpg']);
  // A server removed after capability detection is explained and disables retries.
  await page.evaluate(()=>window.deleteMode='missing');await remove('hidden').click();await page.getByText('삭제 기능이 서버에 아직 반영되지 않았어요.',{exact:false}).waitFor();assert(await remove('hidden').isDisabled());assert.equal(await summary.inputValue(),'작성 중인 다른 대회 설명');
  await page.evaluate(()=>window.deleteMode='notfound');await page.getByRole('button',{name:'삭제 기능 다시 확인',exact:true}).click();await remove('hidden').click();await page.getByText('이미 삭제됐거나 찾을 수 없는 대회예요.',{exact:false}).waitFor();assert.equal(await entry('hidden').count(),1);
  await page.setViewportSize({width:390,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await entry('hidden').screenshot({path:path.join(shots,'delete-mobile.png')});
  await page.evaluate(()=>window.deleteMode='ok');await remove('hidden').click();await entry('hidden').waitFor({state:'detached'});assert.equal(await summary.inputValue(),'','deleting edited tournament clears the deleted form');assert(await page.getByText('등록된 대회가 없어요.',{exact:true}).isVisible());assert.equal(await history.locator('option').count(),1);
  // Cleanup failures are reported as cleanup failures after the delete succeeds.
  await page.evaluate(()=>{entries=[{id:'public',title:'포스터 정리 실패',start_date:'2026-12-09',end_date:'2026-12-09',venue:'체육관',region:'서울',is_published:false,days:[]}];cleanupFail=true});await render();await remove('public').click();await page.getByText('대회 정보는 삭제됐지만 포스터 파일 정리는 완료하지 못했어요.',{exact:true}).waitFor();assert.equal(await entry('public').count(),0);
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='admin_save_tournament_listing_v3').length),0);assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(await page.evaluate(()=>cspErrors),[]);
  console.log('PASS: capability gate/retry, Korea midnight boundary, cancellation, failed delete preservation, in-flight lock, draft/history preservation, ended/hidden deletion, shared poster/cleanup failure, missing RPC/notfound, empty state, CSP and mobile.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
