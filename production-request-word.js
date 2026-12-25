/* Export the production sheet as an editable Word table. */
'use strict';
window.productionRequestWord = function productionRequestWord(rows, columns) {
 const encoder=new TextEncoder();
 const xml=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[char]));
 const width=523,namespace='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
 const paragraph=(value,{kind,align}={})=>{
  const size=kind==='title'?30:kind==='reference'?17:20;
  const bold=kind&&kind!=='reference'?'<w:b/>':'';
  const justification=align?'<w:jc w:val="'+align+'"/>':'';
  const text=String(value??'').split(/\r?\n/).map(line=>'<w:t xml:space="preserve">'+xml(line)+'</w:t>').join('<w:br/>');
  return '<w:p><w:pPr><w:spacing w:after="0" w:line="270"/>'+justification+'</w:pPr><w:r><w:rPr>'+bold+
   '<w:rFonts w:ascii="Malgun Gothic" w:eastAsia="맑은 고딕"/><w:sz w:val="'+size+'"/></w:rPr>'+text+'</w:r></w:p>';
 };
 const tableRows=rows.map(row=>'<w:tr>'+row.map(cell=>{
  const span=cell.span||1;
  const shade=cell.kind==='heading'?'<w:shd w:fill="EDF0F0"/>':cell.kind==='selected'?'<w:shd w:fill="E3EEE8"/>':'';
  return '<w:tc><w:tcPr><w:tcW w:w="'+(span*width)+'" w:type="dxa"/>'+(span>1?'<w:gridSpan w:val="'+span+'"/>':'')+
   shade+'<w:vAlign w:val="center"/></w:tcPr>'+paragraph(cell.text,cell)+'</w:tc>';
 }).join('')+'</w:tr>').join('');
 const borders=['top','left','bottom','right','insideH','insideV'].map(edge=>'<w:'+edge+' w:val="single" w:sz="8" w:color="34413E"/>').join('');
 const padding=['top','left','bottom','right'].map(edge=>'<w:'+edge+' w:w="100" w:type="dxa"/>').join('');
 const documentXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="'+namespace+'"><w:body><w:tbl><w:tblPr>'+
  '<w:tblW w:w="'+(width*columns)+'" w:type="dxa"/><w:tblBorders>'+borders+'</w:tblBorders><w:tblLayout w:type="fixed"/>'+
  '<w:tblCellMar>'+padding+'</w:tblCellMar></w:tblPr><w:tblGrid>'+('<w:gridCol w:w="'+width+'"/>').repeat(columns)+
  '</w:tblGrid>'+tableRows+'</w:tbl><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>';
 const files={
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+
   '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml':documentXml
 };
 // A stored ZIP keeps the small text-only document independent of external libraries.
 const crc32=bytes=>{
  let crc=0xffffffff;
  for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
 };
 const localParts=[],directory=[];
 let offset=0,directorySize=0;
 for(const [name,text] of Object.entries(files)){
  const filename=encoder.encode(name),body=encoder.encode(text),checksum=crc32(body);
  const local=new Uint8Array(30+filename.length),entry=new Uint8Array(46+filename.length);
  const h=new DataView(local.buffer),c=new DataView(entry.buffer);
  h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(12,33,true);
  h.setUint32(14,checksum,true);h.setUint32(18,body.length,true);h.setUint32(22,body.length,true);h.setUint16(26,filename.length,true);
  local.set(filename,30);
  c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint16(14,33,true);
  c.setUint32(16,checksum,true);c.setUint32(20,body.length,true);c.setUint32(24,body.length,true);c.setUint16(28,filename.length,true);c.setUint32(42,offset,true);
  entry.set(filename,46);
  localParts.push(local,body);directory.push(entry);
  offset+=local.length+body.length;directorySize+=entry.length;
 }
 const end=new Uint8Array(22),endView=new DataView(end.buffer);
 endView.setUint32(0,0x06054b50,true);endView.setUint16(8,directory.length,true);endView.setUint16(10,directory.length,true);
 endView.setUint32(12,directorySize,true);endView.setUint32(16,offset,true);
 return new Blob([...localParts,...directory,end],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
};
