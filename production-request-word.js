/* Export the production sheet as an editable Word table. */
'use strict';
window.productionRequestWord = function productionRequestWord(rows, columns, diagram) {
 const encoder=new TextEncoder();
 const xml=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[char]));
 const width=Math.floor(10466/columns),namespace='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
 const relationships='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const picture='http://schemas.openxmlformats.org/drawingml/2006/picture';
 const drawing='http://schemas.openxmlformats.org/drawingml/2006/main';
 const inlineDrawing='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
 const extentX=(width*columns-150)*635,extentY=Math.round(extentX/4.38);
 const image=diagram?'<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="0"/></w:pPr><w:r><w:drawing><wp:inline>'+
  '<wp:extent cx="'+extentX+'" cy="'+extentY+'"/><wp:docPr id="1" name="에어샤워 도어방향"/>'+
  '<a:graphic><a:graphicData uri="'+picture+'"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="도어방향 도식"/>'+
  '<pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+extentX+'" cy="'+extentY+'"/></a:xfrm>'+
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>'+
  '</wp:inline></w:drawing></w:r></w:p>':'';
 const fontSizes={title:34,reference:15,option:17,mark:28,doors:17,'condition-note':17,'condition-value':17,remarks:18,'remarks-end':18};
 const paragraph=(value,{kind,align}={})=>{
  const size=fontSizes[kind]||20;
  const bold=kind==='title'||kind==='heading'||kind==='mark'?'<w:b/>':'';
  const color=kind==='mark'?'<w:color w:val="C31623"/>':'';
  const justification=align?'<w:jc w:val="'+align+'"/>':'';
  const text=String(value??'').split(/\r?\n/).map(line=>'<w:t xml:space="preserve">'+xml(line)+'</w:t>').join('<w:br/>');
  return '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>'+justification+'</w:pPr><w:r><w:rPr>'+bold+color+
   '<w:rFonts w:ascii="Malgun Gothic" w:eastAsia="맑은 고딕"/><w:sz w:val="'+size+'"/></w:rPr>'+text+'</w:r></w:p>';
 };
 const rowHeights={contact:480,address:425,'general-note':440,'delivery-line':465,'condition-value':295,mark:295};
 const tableRows=rows.map(row=>{
  const height=Math.max(...row.map(cell=>rowHeights[cell.kind]||0));
  const rowProperties='<w:trPr><w:cantSplit/>'+(height?'<w:trHeight w:val="'+height+'" w:hRule="atLeast"/>':'')+'</w:trPr>';
  const cells=row.map(cell=>{
   const span=cell.span||1;
   const noTop=['reference','remarks','remarks-end'].includes(cell.kind);
   const noBottom=['title','remarks','remarks-top'].includes(cell.kind);
   const borders=noTop||noBottom?'<w:tcBorders>'+(noTop?'<w:top w:val="nil"/>':'')+(noBottom?'<w:bottom w:val="nil"/>':'')+'</w:tcBorders>':'';
   const valign=cell.kind.startsWith('remarks')?'top':'center';
   const content=cell.kind==='doors'&&image?image+(cell.text?paragraph(cell.text,cell):''):paragraph(cell.text,cell);
   return '<w:tc><w:tcPr><w:tcW w:w="'+(span*width)+'" w:type="dxa"/>'+(span>1?'<w:gridSpan w:val="'+span+'"/>':'')+
    borders+'<w:vAlign w:val="'+valign+'"/></w:tcPr>'+content+'</w:tc>';
  }).join('');
  return '<w:tr>'+rowProperties+cells+'</w:tr>';
 }).join('');
 const borders=['top','left','bottom','right','insideH','insideV'].map(edge=>
  '<w:'+edge+' w:val="single" w:sz="'+(edge.startsWith('inside')?5:14)+'" w:color="262626"/>').join('');
 const padding=['top','left','bottom','right'].map(edge=>'<w:'+edge+' w:w="42" w:type="dxa"/>').join('');
 const documentXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="'+namespace+
  '" xmlns:r="'+relationships+'" xmlns:a="'+drawing+'" xmlns:pic="'+picture+'" xmlns:wp="'+inlineDrawing+'"><w:body><w:tbl><w:tblPr>'+
  '<w:tblW w:w="'+(width*columns)+'" w:type="dxa"/><w:tblBorders>'+borders+'</w:tblBorders><w:tblLayout w:type="fixed"/>'+
  '<w:tblCellMar>'+padding+'</w:tblCellMar></w:tblPr><w:tblGrid>'+('<w:gridCol w:w="'+width+'"/>').repeat(columns)+
  '</w:tblGrid>'+tableRows+'</w:tbl><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>';
 const files={
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+
   (diagram?'<Default Extension="jpg" ContentType="image/jpeg"/>':'')+
   '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml':documentXml
 };
 if(diagram){
  files['word/_rels/document.xml.rels']='<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
   '<Relationship Id="rId1" Type="'+relationships+'/image" Target="media/door-directions.jpg"/></Relationships>';
  files['word/media/door-directions.jpg']=diagram;
 }
 // The stored ZIP works without an external library for both the XML and the door diagram.
 const crc32=bytes=>{
  let crc=0xffffffff;
  for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
 };
 const localParts=[],directory=[];
 let offset=0,directorySize=0;
 for(const [name,contents] of Object.entries(files)){
  const filename=encoder.encode(name),body=typeof contents==='string'?encoder.encode(contents):contents,checksum=crc32(body);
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
