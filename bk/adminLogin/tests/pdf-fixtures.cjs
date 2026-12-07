/* Small original PDFs, including a Korean CID font/CMap and selectable text. */
function makePdf(pages, encrypted=false) {
 const objects=[null,'<< /Type /Catalog /Pages 2 0 R >>',''];
 const add=text=>{objects.push(text);return objects.length-1};
 const font=add('<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UTF16-H /DescendantFonts [4 0 R] >>');
 add('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> /DW 1000 >>');
 const ids=[];
 for(const lines of pages){
  const hex=text=>Array.from(text).map(c=>c.charCodeAt(0).toString(16).padStart(4,'0')).join('');
  const stream=lines.map((line,i)=>`BT /F1 12 Tf 1 0 0 1 50 ${780-i*24} Tm <${hex(line)}> Tj ET`).join('\n');
  const content=add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  ids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
 }
 objects[2]=`<< /Type /Pages /Kids [${ids.map(id=>id+' 0 R').join(' ')}] /Count ${ids.length} >>`;
 const encrypt=encrypted?add('<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <'+'00'.repeat(32)+'> /U <'+'00'.repeat(32)+'> >>'):null;
 let result='%PDF-1.7\n',offsets=[0];
 for(let i=1;i<objects.length;i++){offsets.push(Buffer.byteLength(result));result+=`${i} 0 obj\n${objects[i]}\nendobj\n`}
 const xref=Buffer.byteLength(result);result+=`xref\n0 ${objects.length}\n0000000000 65535 f \n`;
 for(const offset of offsets.slice(1))result+=String(offset).padStart(10,'0')+' 00000 n \n';
 result+=`trailer\n<< /Size ${objects.length} /Root 1 0 R ${encrypt?'/Encrypt '+encrypt+' 0 R /ID [<'+'11'.repeat(16)+'><'+'11'.repeat(16)+'>]':''} >>\nstartxref\n${xref}\n%%EOF\n`;
 return Buffer.from(result);
}
module.exports={makePdf};
