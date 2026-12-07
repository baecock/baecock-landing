const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context=vm.createContext({window:{}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../tournament-pdf-format.js'),'utf8'),context);
const format=source=>context.window.TournamentPdfFormat.format(source);
test('제목·날짜·비용을 구분하되 원문에 없는 정보는 만들지 않는다',()=>{
 const result=format('◇ 대회개요\n1. 대회명: 예시대회\n2. 대회일시: 2028년 2월 29일\n3. 장소: 예시체육관\n참가비: 0원');
 for(const value of ['📌 대회 개요','🏸 대회명: 예시대회','📅 대회일시: 2028년 2월 29일','📍 장소: 예시체육관','📝 접수 안내','💰 참가비: 0원'])assert(result.text.includes(value),value);
 assert(!result.text.includes('2026'));assert(!result.text.includes('원 제한'));assert.equal(result.omittedIntro,false);
});
test('공문·목적을 제외해도 연락처와 참가 규모는 보존한다',()=>{
 const source='수신자 전국 동호인\n마. 참여인원: 1200팀\n전화번호 010-0000-0000\n◇ 목적\n1. 친목 도모\n◇ 대회개요\n대회명: 예시대회';
 const result=format(source);
 assert.equal(result.omittedIntro,true);assert(!result.text.includes('친목 도모'));assert(!result.text.includes('수신자'));
 assert(result.text.includes('참여인원: 1200팀'));assert(result.text.includes('📞 대회 문의'));assert(result.text.includes('010-0000-0000'));
});
test('날짜·대상·급수·복식 유형별 연결을 유지하고 같은 묶음의 나이대만 합친다',()=>{
 const result=format('≪종목별 요일 배정표≫\n12월 26일 (토요일)\n전국\n및\n예시시\n동호인\n60대 B, C (혼복, 남복)\n50대 B, C (혼복, 남복)\n예시시\n동호인\n60대 D1 (여복)\n12월 27일 (일요일)\n전국\n및\n예시시\n동호인\n준자강부 (남복, 여복)');
 assert(result.text.includes('🔵 12/26(토)'));assert(result.text.includes('[전국 및 예시시 동호인]'));
 assert(result.text.includes('60대·50대 B, C (혼복, 남복)'));assert(result.text.includes('[예시시 동호인]\n▪ 60대 D1 (여복)'));
 assert(result.text.includes('🔴 12/27(일)'));assert(result.text.includes('준자강부 (남복, 여복)'));
});
test('읽히지 않은 표는 임의로 묶지 않고 내용을 남긴다',()=>{
 const result=format('≪종목별 요일 배정표≫\n12월 26일 (토요일)\n알 수 없는 표 행 XYZ\n40대 / 조건 확인 필요');
 assert(result.text.includes('알 수 없는 표 행 XYZ'));assert(result.text.includes('40대 / 조건 확인 필요'));
});
test('제한·반환 조건·부정 출전의 조항 번호와 금액은 보존한다',()=>{
 const source='◇ 경기방식\n6. 각 종목 5팀 미만이면 통폐합할 수 있다. 이 경우 출전을 포기하면 출전비를 반환한다.\n◇ 경기 및 상벌 규정\n1. 부정 출전의 경우\n1) 대리 출전\n2. 1항 1)에 해당하면 5만원을 징수한다.\n◇ 기타사항\n4. 사고의 책임은 선수 본인에게 있다.';
 const result=format(source).text;
 for(const value of ['5팀 미만','통폐합할 수 있다.','출전을 포기하면 출전비를 반환한다.','1. 부정 출전','1) 대리 출전','2. 1항 1)','5만원','사고의 책임은 선수 본인에게 있다.'])assert(result.includes(value),value);
});
test('연령/생년 표·메달·기념품을 서로 다른 항목으로 구분한다',()=>{
 const result=format('◇ 대회개요\n6.경기종목: 남복, 여복\n구분 부별 급 수 연 령 구 분\n개인전\n20대부 A급,B급 20대 (1997년 ~ 2010년)\n준자강부 남복, 여복 급수 구분 없음\n◇ 시상계획\n1위: 상금 100만원 (10팀 이상)\n2위: 상금 50만원\n3위: 상금 20만원\n9팀 이하로 상금을 50% 지급한다.\n기념품\n티셔츠 증정').text;
 for(const value of ['20대부 (1997년 ~ 2010년): A급,B급','▪ 준자강부','🥇 1위: 상금 100만원 (10팀 이상)','🥈 2위: 상금 50만원','🥉 3위: 상금 20만원','▪ 9팀 이하로 상금을 50% 지급한다.','▪ 기념품 티셔츠 증정'])assert(result.includes(value),value);
});
test('정리 반복·이미 편집한 예시는 중복 장식 없이 그대로 유지한다',()=>{
 const formatted=format('◇ 대회개요\n장소: 한곳\n◇ 참가자격\n1. 현역선수 출전 불가').text;
 assert.equal(format(formatted).text,formatted);
 const edited='📌 대회 개요\n📅 대회일시: 직접 확인한 날짜\n\n👤 참가 자격\n🚫 선수 출전 불가\n· 세부 조건';
 assert.equal(format(edited).text,edited);assert.equal(format('').text,'');
});
test('PDF 안에서 정확히 확인되는 낱말만 줄바꿈을 붙이고 원화 기호를 정리한다',()=>{
 const result=format('◇ 대회개요\n대회명: 예시브랜드 대회\n◇ 참가신청\n신청: 예시브랜\n드 대회를 선택해 주세요.\n출전비: 팀당 \\60,000원\n알수없는\n이름은 그대로').text;
 assert(result.includes('예시브랜드 대회를 선택'));assert(result.includes('💰 출전비: 팀당 ₩60,000원'));assert(result.includes('알수없는 이름은 그대로'));
});
