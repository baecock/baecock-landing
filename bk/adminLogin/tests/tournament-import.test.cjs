const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context=vm.createContext({window:{}});
for(const file of ['tournament-options.js','tournament-import.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context);
const parser=context.window.TournamentImport;
const host=x=>JSON.parse(JSON.stringify(x));
const parse=(text,options={year:2026})=>host(parser.parse(text,options));
const sample=fs.readFileSync(path.join(__dirname,'sample-schedule.txt'),'utf8');
test('사용자 원문: 전국 9개+지역 7개 연령을 대상/급수/종목별 5묶음으로 정리',()=>{
 const result=parse(sample);assert.deepEqual(result.errors,[]);assert.equal(result.recognized,16);assert.equal(result.days.length,2);
 const groups=result.days[0].eligibility_groups;assert.equal(groups.length,5);
 assert.deepEqual(groups.filter(g=>g.scope==='전국').map(g=>g.age_groups),[['20대','30대','40대','45대','50대','55대','60대'],['65대'],['70대']]);
 assert.deepEqual(groups[0].grade_labels,['B','C','D3']);assert.equal(groups[0].target,'전국 및 대전시 동호인');
 assert.deepEqual(groups[0].events,['남자복식','여자복식','혼합복식']);
 const regional=groups.filter(g=>g.scope==='지역');assert.equal(regional[0].target,'대전시 동호인');assert.deepEqual(regional[0].grade_labels,['D1','E1']);assert.deepEqual(regional[1].age_groups,['60대']);
 assert.deepEqual(result.days[1].eligibility_groups,[]);assert.equal(result.warnings.length,1);assert.equal(result.warnings[0].date,'2026-12-27');
});
test('연도가 다르면 요일 충돌을 표시하고 적용을 막음',()=>assert(parse(sample,{year:2027}).errors.some(v=>v.includes('연도'))));
test('같은 연령이어도 전국/지역·급수·종목이 다르면 합치지 않음',()=>{
 const result=parse('12월 26일 (토)\n전국\n30대 A (남복)\n30대 A (여복)\n지역\n30대 A (혼복)');
 assert.equal(result.days[0].eligibility_groups.length,3);assert.equal(result.recognized,3);
});
test('PDF 행 경계가 사라지거나 연령/급수/종목이 줄바꿈되어도 명확한 항목 복원',()=>{
 const result=parse('12월\n26일\n토요일\n전국\n70대\nA, B\n(혼복, 남복, 여복) 65대 A, B, C (혼복, 남복, 여복)');
 assert.deepEqual(result.errors,[]);assert.equal(result.recognized,2);assert.deepEqual(result.warnings,[]);
});
test('알 수 없는 급수·날짜 없는 행은 경고하고 임의로 추가하지 않음',()=>{
 const result=parse('70대 A (남복)\n12월 26일 (토)\n전국\n30대 A~D (혼복)\n20대 D3 (혼복)');
 assert.equal(result.recognized,1);assert.equal(result.warnings.length,2);
});
test('새 날짜에서는 참가 구분을 자동 상속하지 않음',()=>{
 const result=parse('12월 26일 (토)\n전국\n30대 A (남복)\n12월 27일 (일)\n30대 A (여복)');
 assert.equal(result.days[1].eligibility_groups[0].scope,null);assert(result.warnings.some(v=>v.message.includes('전국/지역')));
});
test('정확한 날짜 검증·기간 제한·입력 길이 제한',()=>{
 assert(parse('2월 30일\n전국\n30대 A (남복)').errors.some(v=>v.includes('유효한 날짜')));
 assert(parse('1월 1일\n전국\n30대 A (남복)\n2월 1일\n전국\n30대 A (남복)').errors.some(v=>v.includes('14일')));
 assert(parse('가'.repeat(50001)).errors.some(v=>v.includes('50,000')));
});
test('중복은 제거하고 D2/D3/D10과 나이대를 숫자순으로 정렬',()=>{
 const result=parse('12월 26일 (토)\n지역\n50대 D10, D3, D2 (여복, 남복)\n20대 D2, D3, D10 (남복, 여복)\n20대 D2, D3, D10 (여복, 남복)');
 assert.equal(result.days[0].eligibility_groups.length,1);assert.deepEqual(result.days[0].eligibility_groups[0].age_groups,['20대','50대']);assert.deepEqual(result.days[0].eligibility_groups[0].grade_labels,['D2','D3','D10']);
});
test('알 수 없는 종목은 확인 대상으로 남김',()=>assert(parse('12월 26일 (토)\n전국\n20대 A (남복, 신종목)').warnings.some(v=>v.message.includes('신종목'))));
test('연도 넘어가는 12월/1월도 날짜별로 분리',()=>{
 const result=parse('12월 31일\n전국\n30대 A (남복)\n1월 1일\n지역\n30대 B (여복)');
 assert.deepEqual(result.days.map(v=>v.date),['2026-12-31','2027-01-01']);
});

test('한 행에 명시한 여러 연령은 분리 과정에서 빠지지 않음',()=>{
 const result=parse('12월 26일 (토)\n전국\n20대, 30대 A, B (남복)');
 assert.deepEqual(result.errors,[]);assert.deepEqual(result.days[0].eligibility_groups[0].age_groups,['20대','30대']);
});
test('급수가 없는 연령 뒤에 다음 날짜가 와도 확인 안내를 남김',()=>{
 const result=parse('12월 26일 (토)\n전국\n70대\n12월 27일 (일)\n지역\n20대 A (남복)');
 assert(result.warnings.some(v=>v.line==='70대'&&v.message.includes('급수')));
});
