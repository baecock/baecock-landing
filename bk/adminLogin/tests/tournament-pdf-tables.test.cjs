const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context=vm.createContext({window:{}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../tournament-pdf-tables.js'),'utf8'),context);
const api=context.window.TournamentPdfTables,ops={save:10,restore:11,transform:12,constructPath:91};
function text(str,x,y){return{str,width:str.length*5,height:10,transform:[10,0,0,10,x,y]}}
function rectangle(x,y,w,h){return[28,[new Float32Array([0,x,y,1,x+w,y,1,x+w,y+h,1,x,y+h,4])],new Float32Array([x,y,x+w,y+h])]}
function fixture(){
 const xs=[20,75,130,200,320],rects=[];
 for(let c=0;c<4;c++)rects.push(rectangle(xs[c],100,xs[c+1]-xs[c],25));
 rects.push(rectangle(20,50,55,50));
 for(let r=0;r<2;r++)for(let c=1;c<4;c++)rects.push(rectangle(xs[c],75-r*25,xs[c+1]-xs[c],25));
 const items=[text('구분',30,108),text('부별',85,108),text('급 수',142,108),text('연 령 구 분',215,108),text('개인전',30,68),
 text('70대부',85,82),text('A급,B급',140,82),text('70대 (1956년 이전)',210,82),text('60대부',85,57),text('D1급,D2급',140,57),text('60대 (1962년~1966년)',210,57)];
 return{items,rects,operations:{fnArray:rects.map(()=>91),argsArray:rects}};
}
test('병합 구분 셀을 두 행에 연결하면서 급수·생년의 열을 유지한다',()=>{
 const f=fixture(),tables=api.extract(f.items,f.operations,ops,[0,0,400,600],2);
 assert.equal(tables.length,1);const table=tables[0];assert.equal(table.kind,'eligibility');assert.equal(table.cells.length,11);
 assert.equal(table.grid[1][0].rowSpan,2);assert.equal(table.grid[1][0],table.grid[2][0]);
 assert.equal(table.grid[1][2].text,'A급,B급');assert.equal(table.grid[2][2].text,'D1급,D2급');
 const result=api.description(table);assert(result.includes('개인전'));assert(result.includes('70대부 A급,B급 70대 (1956년 이전)'));assert(result.includes('60대부 D1급,D2급 60대 (1962년~1966년)'));
});
test('PDF 저장 순서가 셀의 읽기 순서와 달라도 좌표로 복원한다',()=>{
 const f=fixture();f.items.reverse();
 const table=api.extract(f.items,f.operations,ops,[0,0,400,600],2)[0];assert.equal(table.grid[1][1].text,'70대부');assert.equal(table.grid[2][3].text,'60대 (1962년~1966년)');
});
test('중복 클립 사각형과 바깥 테두리를 추가 셀로 중복하지 않는다',()=>{
 const f=fixture(),rects=f.rects.concat(f.rects,rectangle(20,50,300,75));
 const tables=api.extract(f.items,{fnArray:rects.map(()=>91),argsArray:rects},ops,[0,0,400,600],2);
 assert.equal(tables.length,1);assert.equal(tables[0].cells.length,11);
});
test('스케일 변환이 있는 PDF도 텍스트와 같은 좌표로 비교한다',()=>{
 const f=fixture(),operations={fnArray:[10,12,...f.rects.map(()=>91),11],argsArray:[[],[0.5,0,0,0.5,0,0],...f.rects.map(r=>rectangle(r[1][0][1]*2,r[1][0][2]*2,(r[1][0][4]-r[1][0][1])*2,(r[1][0][8]-r[1][0][2])*2)),[]]};
 const tables=api.extract(f.items,operations,ops,[0,0,400,600],2);assert.equal(tables.length,1);assert.equal(tables[0].grid[2][2].text,'D1급,D2급');
});
test('표 칸이 겹치거나 빠지면 추측해 채우지 않고 원문을 유지한다',()=>{
 const f=fixture(),rects=f.rects.slice(0,-1),operations={fnArray:rects.map(()=>91),argsArray:rects};
 assert.equal(api.extract(f.items,operations,ops,[0,0,400,600],2).length,0);
 assert.equal(api.structuredText(f.items,[],items=>items.map(i=>i.str).join('|')),f.items.map(i=>i.str).join('|'));
});
test('본문과 표를 분리하되 앞뒤 본문은 보존한다',()=>{
 const f=fixture();f.items.unshift(text('표 앞 문장',30,150));f.items.push(text('표 뒤 문장',30,20));
 const tables=api.extract(f.items,f.operations,ops,[0,0,400,600],2),result=api.structuredText(f.items,tables,items=>items.map(i=>i.str).join(' '));
 assert(result.startsWith('표 앞 문장'));assert(result.endsWith('표 뒤 문장'));assert(result.includes('◇ 경기 종목'));assert(!result.includes('연 령 구 분'));
});
