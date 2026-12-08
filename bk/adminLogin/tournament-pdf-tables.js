/* Read rectangular PDF cells, including merged cells, in PDF coordinates. */
(function () {
  "use strict";
  var tolerance = 0.85;
  function multiply(a, b) { return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]; }
  function point(matrix, x, y) { return [matrix[0]*x+matrix[2]*y+matrix[4],matrix[1]*x+matrix[3]*y+matrix[5]]; }
  function unique(values) {
    var out = [];
    values.sort(function (a,b) { return a-b; }).forEach(function (v) { if (!out.length || v-out[out.length-1] > tolerance) out.push(v); });
    return out;
  }
  function nearIndex(values, value) { return values.findIndex(function (v) { return Math.abs(v-value) <= tolerance; }); }
  function rectangles(operations, ops, view) {
    var matrix = [1,0,0,1,0,0], stack = [], result = [];
    operations.fnArray.forEach(function (fn, index) {
      var args = operations.argsArray[index];
      if (fn === ops.save) { stack.push(matrix.slice()); return; }
      if (fn === ops.restore) { matrix = stack.pop() || [1,0,0,1,0,0]; return; }
      if (fn === ops.transform) { matrix = multiply(matrix, args); return; }
      if (fn !== ops.constructPath || !args[1] || !args[1][0]) return;
      var data = args[1][0], paths = [], current = [], valid = true;
      function flush() { if (valid && current.length >= 4) paths.push(current); current = []; valid = true; }
      for (var i=0; i<data.length;) {
        var command = data[i++];
        if (command === 0) { flush(); current.push(point(matrix, data[i++], data[i++])); }
        else if (command === 1) current.push(point(matrix, data[i++], data[i++]));
        else if (command === 4) { flush(); }
        else if (command === 2) { i+=6; valid=false; }
        else if (command === 3) { i+=4; valid=false; }
        else break;
      }
      flush();
      paths.forEach(function (points) {
        var xs = unique(points.map(function (p) { return p[0]; })), ys = unique(points.map(function (p) { return p[1]; }));
        if (xs.length !== 2 || ys.length !== 2 || xs[1]-xs[0]<16 || ys[1]-ys[0]<7) return;
        if ((xs[1]-xs[0]) > (view[2]-view[0])*0.9 && (ys[1]-ys[0]) > (view[3]-view[1])*0.9) return;
        // All four corners must exist; never interpret a triangle as a cell.
        if (!xs.every(function (x) { return ys.every(function (y) { return points.some(function (p) { return Math.abs(p[0]-x)<tolerance && Math.abs(p[1]-y)<tolerance; }); }); })) return;
        var rect = { left:xs[0],bottom:ys[0],right:xs[1],top:ys[1] };
        if (!result.some(function (r) { return ["left","bottom","right","top"].every(function (key) { return Math.abs(r[key]-rect[key])<tolerance; }); })) result.push(rect);
      });
    });
    if (result.length > 1500) return [];
    // Outer table frames and page clips are not additional cells.
    return result.filter(function (r) { return !result.some(function (s) {
      return s!==r && s.left>=r.left-tolerance && s.right<=r.right+tolerance && s.bottom>=r.bottom-tolerance && s.top<=r.top+tolerance &&
        (s.right-s.left)*(s.top-s.bottom) < (r.right-r.left)*(r.top-r.bottom)-10;
    }); });
  }
  function cellText(items) {
    var lines = [];
    items.slice().sort(function (a,b) { return b.transform[5]-a.transform[5] || a.transform[4]-b.transform[4]; }).forEach(function (item) {
      var y = item.transform[5], height = Math.max(item.height || Math.abs(item.transform[3]),1);
      var line = lines.find(function (line) { return Math.abs(line.y-y) <= Math.min(line.height,height)*0.4; });
      if (!line) { line={y:y,height:height,items:[]};lines.push(line); }
      line.items.push(item);
    });
    return lines.sort(function (a,b) { return b.y-a.y; }).map(function (line) {
      var value = "", end = null;
      line.items.sort(function (a,b) { return a.transform[4]-b.transform[4]; }).forEach(function (item) {
        if (value && end!==null && item.transform[4]-end > line.height*0.15 && !/\s$/.test(value) && !/^\s/.test(item.str)) value+=" ";
        value+=item.str;end=item.transform[4]+item.width;
      });
      return value.trim();
    }).filter(Boolean).join("\n");
  }
  function key(text) { return text.replace(/\s/g, ""); }
  function kind(headers) {
    var names=headers.map(key), joined=names.join(" ");
    if (names.includes("부별") && /급수/.test(joined) && /연령/.test(joined)) return "eligibility";
    if (names.length===4 && names[0]==="일자" && names[1]==="대상" && /종목/.test(names[2])) return "schedule";
    if (names.length>=3 && names[1]==="등위" && /시상내용/.test(names[2])) return "awards";
    return "other";
  }
  function extract(items, operations, ops, view, pageNumber) {
    var rects=rectangles(operations,ops,view), seen=new Set(), tables=[];
    rects.forEach(function (start) {
      if (seen.has(start)) return;
      var group=[start];seen.add(start);
      for (var next=0;next<group.length;next++) rects.forEach(function (r) {
        if (!seen.has(r) && r.left<=group[next].right+tolerance && r.right>=group[next].left-tolerance && r.top>=group[next].bottom-tolerance && r.bottom<=group[next].top+tolerance) { seen.add(r);group.push(r); }
      });
      if (group.length<6) return;
      var xs=unique(group.flatMap(function (r) { return [r.left,r.right]; })), ys=unique(group.flatMap(function (r) { return [r.bottom,r.top]; })).reverse();
      if (xs.length<3 || xs.length>13 || ys.length<3 || ys.length>201) return;
      var grid=Array.from({length:ys.length-1},function () { return Array(xs.length-1).fill(null); }), cells=[], invalid=false;
      group.forEach(function (r) {
        var cell={row:nearIndex(ys,r.top),col:nearIndex(xs,r.left),rowSpan:nearIndex(ys,r.bottom)-nearIndex(ys,r.top),colSpan:nearIndex(xs,r.right)-nearIndex(xs,r.left),text:"",items:[],rect:r};
        if (cell.row<0 || cell.col<0 || cell.rowSpan<1 || cell.colSpan<1) { invalid=true;return; }
        for (var row=cell.row;row<cell.row+cell.rowSpan;row++) for (var col=cell.col;col<cell.col+cell.colSpan;col++) {
          if (grid[row][col]) invalid=true;
          grid[row][col]=cell;
        }
        cells.push(cell);
      });
      if (invalid || grid.some(function (row) { return row.some(function (cell) { return !cell; }); })) return;
      var indices=[];
      items.forEach(function (item,index) {
        if (typeof item.str!=="string" || !item.str.trim()) return;
        var x=item.transform[4]+Math.abs(item.width||0)/2, y=item.transform[5]+Math.max(item.height||0,Math.abs(item.transform[3]||0))*0.3;
        if (x<xs[0] || x>xs[xs.length-1] || y>ys[0] || y<ys[ys.length-1]) return;
        var matches=cells.filter(function (c) { return x>=c.rect.left && x<=c.rect.right && y>=c.rect.bottom && y<=c.rect.top; });
        if (matches.length!==1) { invalid=true;return; }
        matches[0].items.push(item);indices.push(index);
      });
      if (invalid) return;
      cells.forEach(function (cell) { cell.text=cellText(cell.items);delete cell.items;delete cell.rect; });
      var headers=grid[0].map(function (cell) { return cell.text; });
      if (headers.filter(Boolean).length<2 || indices.length<6) return;
      var type=kind(headers), known=/구분|항목|부별|급수|연령|대상|종목|등위|시상|금액|내용/.test(headers.map(key).join(" "));
      if (!known) return;
      tables.push({page:pageNumber,kind:type,headers:headers,cells:cells,grid:grid,indices:indices,bounds:{left:xs[0],right:xs[xs.length-1],top:ys[0],bottom:ys[ys.length-1]}});
    });
    return tables.sort(function (a,b) { return b.bounds.top-a.bounds.top; });
  }
  function oneLine(text) { return text.replace(/\s+/g," ").trim(); }
  function description(table) {
    var rows=table.grid.slice(1), out=[];
    if (table.kind==="eligibility") {
      out.push("◇ 경기 종목");
      var age=table.headers.findIndex(function (h) { return key(h)==="부별"; }), grade=table.headers.findIndex(function (h) { return key(h)==="급수"; }), birth=table.headers.findIndex(function (h) { return /연령/.test(key(h)); });
      var division=table.headers.findIndex(function (h) { return key(h)==="구분"; }), previousDivision="";
      rows.forEach(function (row) {
        if (division>=0 && row[division].text && row[division].text!==previousDivision) { out.push("▪ "+oneLine(row[division].text));previousDivision=row[division].text; }
        out.push(oneLine(row[age].text)+" "+oneLine(row[grade].text)+" "+oneLine(row[birth].text));
      });
    } else if (table.kind==="schedule") {
      var previous="", previousDate="", note="";
      rows.forEach(function (row,index) {
        var date=key(row[0].text), match=/(\d{1,2})월(\d{1,2})일([일월화수목금토])/.exec(date), target=oneLine(row[1].text);
        var newDate = date!==previousDate;
        if (newDate) {
          if (note) out.push(note);note="";previous="";previousDate=date;
          out.push(match ? match[1]+"월 "+match[2]+"일 ("+match[3]+"요일)" : "일자: "+oneLine(row[0].text));
        }
        if (!index || newDate || target!==previous) { if (note) out.push(note);out.push(target);previous=target;note=oneLine(row[3].text); }
        out.push(oneLine(row[2].text));
      });
      if (note) out.push(note);
    } else if (table.kind==="awards") {
      out.push("◇ 시상계획");
      var previousAward="";
      rows.forEach(function (row) {
        if (row[0].text && row[0].text!==previousAward) { out.push(oneLine(row[0].text));previousAward=row[0].text; }
        out.push(oneLine(row[1].text));out.push(row[2].text);
        var extras=new Set();row.slice(3).forEach(function (cell,index) { var value=oneLine(cell.text);if(value && value!=="-") extras.add(cell.colSpan>1 ? value : oneLine(table.headers[index+3])+": "+value); });
        extras.forEach(function (value) { out.push("※ "+value); });
      });
    } else rows.forEach(function (row) {
      var seen=new Set(), parts=[];
      row.forEach(function (cell,col) { if (seen.has(cell)) return;seen.add(cell);if(cell.text) parts.push(Array.from(new Set(table.headers.slice(col,col+cell.colSpan).map(oneLine))).join("·")+": "+oneLine(cell.text)); });
      if (parts.length) out.push("▪ "+parts.join(" / "));
    });
    return out.join("\n");
  }
  function structuredText(items,tables,pageText) {
    if (!tables.length) return pageText(items);
    var byIndex=new Map(), printed=new Set(), parts=[], buffer=[];
    tables.forEach(function (table) { table.indices.forEach(function (index) { byIndex.set(index,table); }); });
    function flush() { var text=pageText(buffer);if(text)parts.push(text);buffer=[]; }
    items.forEach(function (item,index) {
      var table=byIndex.get(index);
      if (!table) { buffer.push(item);return; }
      if (!printed.has(table)) { flush();parts.push(description(table));printed.add(table); }
    });
    flush();return parts.join("\n\n");
  }
  function hasHeaders(items) {
    var text=items.map(function (i) { return i.str || ""; }).join("").replace(/\s/g,"");
    return /(?:部別|부별|연령구분|시상내용|경기진행종목|항목.*내용)/.test(text);
  }
  window.TournamentPdfTables={extract:extract,description:description,structuredText:structuredText,hasHeaders:hasHeaders};
})();
