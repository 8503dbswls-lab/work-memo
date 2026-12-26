/* Production and installation requests attached to a confirmed delivery location. */
'use strict';
window.createProductionRequests=function createProductionRequests(ui){
 const {e,append,btn,dialog,input,whitePaintChoice,status,canCall,allowed,office,changedAtText,fromQuote,quoteDocument,references,onSaved}=ui;
 const api='/rest/v1/';
 const orders=api+'workmemo_quote_location_orders';
 const requests=api+'workmemo_production_requests';
 const editions=api+'workmemo_production_request_editions';
 const columns=20;
 const kinds=[['air_shower','에어샤워기'],['hepa_box','해파박스'],['bfu','BFU'],['pass_box','패스박스'],['other','기타']];
 const phases=[['single','단상'],['three','삼상']];
 const voltages=['220','380','440'].map(value=>[value,value+'V']);
 const frequencies=['50','60'].map(value=>[value,value+'Hz']);
 const installation=[['finished','완제품 설치'],['assembly','현장 조립·설치'],['transport','이송만']];
 const doorPositions=[['1','2','3','4','9'],['5','6','7','8','10']];
 const clean=value=>String(value??'').trim();
 const isSteel=value=>/^(?:스틸|철판|STEEL|SPCC|SGCC|SECC|SS41|SS400)(?=$|[\s(/·,-])/i.test(clean(value));
 const label=(choices,value)=>choices.find(([code])=>code===value)?.[1]||'';
 const together=(...values)=>values.filter(Boolean).join(' · ');
 const revision=n=>'Rev 01'+(n>1?'-'+String(n-1).padStart(2,'0'):'');
 const target=(id,locationId)=>'quote_id=eq.'+encodeURIComponent(id)+'&location_id=eq.'+encodeURIComponent(locationId);
 const active=d=>d.isConnected&&d.open;
 const isReleased=record=>Boolean(record?.edition&&record.rev===record.released_rev);
 const electricity=p=>together(p.voltage?p.voltage+'V':'',label(phases,p.phase),p.frequency?p.frequency+'Hz':'');
 const dueLabel=p=>together(p.due&&p.due_planned?p.due+' (예정)':p.due,p.due_note);
 const cell=(text,span=1,kind='',align='')=>({text,span,kind,align});
 const head=(text,span)=>cell(text,span,'heading','center');
 const rowLabel=(text,span)=>cell(text,span,'','center');
 const itemNotes=i=>[
  i.spec,together(i.material,i.color,label(installation,i.install)),
  together(i.door_direction?'도어 방향 '+i.door_direction+'번':'',electricity(i)?'별도 전원 '+electricity(i):''),i.note
 ].filter(Boolean).join('\n');

 function sheetRows(body,order,edition,draft){
  const s=order.snapshot,items=body.items;
  const doors=items.filter(item=>item.kind==='air_shower').map(item=>item.door_direction).filter(Boolean);
  const conditions=[...new Set(items.map(item=>together(label(installation,item.install),item.material,item.color)).filter(Boolean))];
  const rows=[
   [cell('생산 / 설치 요청서',12,'title','center'),head('요청날짜',3),rowLabel(body.request_date,5)],
   [cell(together('수주번호 '+s.quote_number,'프로젝트번호 '+order.project_no,revision(edition)+(draft?' · 초안':'')),12,'reference','center'),head('영업담당',3),rowLabel(body.salesperson,5)],
   [head('현장 담당 연락처',20)],
   [head('업체명',6),head('현장 담당자',5),head('직책',3),head('TEL',6)],
   [rowLabel(body.company_name,6),rowLabel(body.contact_name,5),rowLabel(body.contact_position,3),rowLabel(body.contact_phone,6)],
   [head('현장명',3),cell(body.site_name||(body.delivery_scope==='overseas'?'해외·수출':''),17)],
   [head('주소',3),cell(body.address,10),head('납기일',3),rowLabel(dueLabel(body),4)]
  ];
  if(items.some(item=>item.kind==='air_shower')){
   rows.push([head('에어샤워 도어 방향',20)],...doorPositions.map(line=>line.map(number=>
    cell(number+'번'+(doors.includes(number)?' ✓':''),4,doors.includes(number)?'selected':'','center'))));
  }
  rows.push([head('사용 전원',10),head('설치 조건',10)],
   [cell(together(electricity(body),body.power_note),10),cell(conditions.length>1?'품목별 지정':conditions[0],10)],
   [head('기타사항',3),cell(body.note,17)],
   [head('납품 내역',12),head('비고',8)],
   [head('순위',2),head('품목',6),head('수량',2),head('확인',2),head('사양·특기사항',8)]);
  for(const [index,item] of items.entries()){
   rows.push([rowLabel(index+1,2),cell(item.product,6),rowLabel(item.qty,2),rowLabel(item.unit,2),cell(itemNotes(item),8)]);
  }
  for(let i=items.length;i<6;i++)rows.push([cell('',2),cell('',6),cell('',2),cell('',2),cell('',8)]);
  return rows;
 }

 function paper(rows){
  const table=e('table',undefined,'pr-sheet');
  const colgroup=e('colgroup');
  for(let i=0;i<columns;i++)colgroup.append(e('col'));
  const tbody=e('tbody');
  for(const row of rows){
   const tr=e('tr');
   for(const value of row){
    const node=e(value.kind==='heading'?'th':'td',value.text??'',
     [value.kind&&'pr-cell-'+value.kind,value.align==='center'&&'pr-center'].filter(Boolean).join(' '));
    node.colSpan=value.span;tr.append(node);
   }
   tbody.append(tr);
  }
  table.append(colgroup,tbody);
  return table;
 }

 function print(rows){
  document.getElementById('production-request-print')?.remove();
  const printed=append(e('div'),paper(rows));printed.id='production-request-print';
  document.body.append(printed);document.body.classList.add('pr-printing');
  const close=()=>{printed.remove();document.body.classList.remove('pr-printing');};
  window.addEventListener('afterprint',close,{once:true});
  try{window.print();}catch{window.removeEventListener('afterprint',close);close();}
 }

 function download(rows,order,edition,draft){
  const url=URL.createObjectURL(window.productionRequestWord(rows,columns)),link=e('a');
  link.href=url;
  link.download=[order.project_no,'생산설치요청서',revision(edition).replace(' ',''),...(draft?['초안']:[])].join('_')+'.docx';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
 }

 function field(parent,title,model,key,{type='text',choices,placeholder='',maxlength=160}={}){
  const node=input(parent,title,model[key]??'',type,{
   ...(choices?{choices:[{value:'',label:'선택'},...choices.map(([value,label])=>({value,label}))]}:{}),
   ...(type==='number'?{min:1,step:1}:{}),placeholder
  });
  if(type==='text'||type==='tel'||type==='textarea')node.maxLength=maxlength;
  if(type==='textarea')node.rows=3;
  node.oninput=()=>{model[key]=type==='checkbox'?node.checked:node.value;};
  return node;
 }

 function power(parent,model,prefix=''){
  field(parent,prefix+'전기 상',model,'phase',{choices:phases});
  field(parent,prefix+'전압',model,'voltage',{choices:voltages});
  field(parent,prefix+'주파수',model,'frequency',{choices:frequencies});
 }

 function section(title){return append(e('section',undefined,'pr-form-section'),e('h3',title));}
 function editor(body,lockedIds){
  const form=e('div',undefined,'pr-editor');
  const header=section('요청 정보와 현장 연락처'),grid=e('div',undefined,'pr-grid');
  field(grid,'요청 날짜',body,'request_date',{type:'date'});
  field(grid,'영업 담당',body,'salesperson');
  const company=field(grid,'업체명',body,'company_name');
  field(grid,'현장명',body,'site_name');
  field(grid,'현장 담당자',body,'contact_name');
  field(grid,'직책',body,'contact_position');
  field(grid,'연락처',body,'contact_phone',{type:'tel'});
  if(body.delivery_scope!=='overseas')field(grid,'주소',body,'address',{placeholder:'상세주소까지 입력',maxlength:500});
  field(grid,'납기일',body,'due',{type:'date'});
  field(grid,'납기 메모',body,'due_note',{placeholder:'예: 1월 중순 (예정)',maxlength:300});
  field(grid,'납기 예정',body,'due_planned',{type:'checkbox'});
  header.append(grid);
  const conditions=section('사용 전원과 기타사항'),electrical=e('div',undefined,'pr-grid');
  power(electrical,body);conditions.append(electrical);
  field(conditions,'전원 비고',body,'power_note',{placeholder:'예: 접지 확인',maxlength:600});
  field(conditions,'기타사항',body,'note',{type:'textarea',maxlength:3000});
  const delivery=section('납품 내역'),items=e('div',undefined,'pr-items');
  const names=[];
  function add(item){
   const entry=e('section',undefined,'pr-item'),header=e('div',undefined,'qt-heading'),title=e('h4');
   const fields=e('div',undefined,'pr-grid');
   header.append(title);entry.append(header,fields);
   const record={item,entry,title};names.push(record);
   function updateTitles(){names.forEach((row,i)=>{row.title.textContent='품목 '+(i+1);});}
   if(!lockedIds.has(item.id))header.append(btn('품목 제거',()=>{
    if(body.items.length===1)return;
    body.items=body.items.filter(candidate=>candidate!==item);
    names.splice(names.indexOf(record),1);entry.remove();updateTitles();
   },'qt-plain'));
   const kind=field(fields,'품목 종류',item,'kind',{choices:kinds});
   const product=field(fields,'품목명',item,'product');
   const qty=field(fields,'수량',item,'qty',{type:'number'});
   field(fields,'단위·확인',item,'unit',{placeholder:'예: EA'});
   const install=field(fields,'설치 방식',item,'install',{choices:installation});
   record.inputs={product,qty,install};
   const material=field(fields,'재질',item,'material',{placeholder:'예: SUS304, SPCC'});
   const paintField=e('div',undefined,'ws-paint-field');
   const color=field(paintField,'도장·색상',item,'color',{placeholder:'예: 아이보리, 화이트, 도장 없음'});
   const white=whitePaintChoice(color);
   function updatePaintChoices(){white.hidden=!isSteel(material.value);}
   material.addEventListener('input',updatePaintChoices);
   updatePaintChoices();
   fields.append(append(paintField,white));
   const door=field(fields,'도어 방향 (기존 양식 번호)',item,'door_direction',{choices:doorPositions.flat().map(number=>[number,number+'번'])});
   function showDoor(){door.parentElement.hidden=item.kind!=='air_shower';}
   kind.addEventListener('input',()=>{
    if(item.kind!=='air_shower')item.door_direction=door.value='';
    showDoor();
   });
   showDoor();
   const separate=append(e('details',undefined,'qt-more'),e('summary','이 품목의 별도 전원'));
   separate.open=Boolean(item.phase||item.voltage||item.frequency);
   const separateGrid=e('div',undefined,'pr-grid');power(separateGrid,item,'별도 ');separate.append(separateGrid);entry.append(separate);
   field(entry,'사양·치수',item,'spec',{type:'textarea',maxlength:3000,placeholder:'외측·내측·입구 유효치수, 도어, 필터, 모터 등'});
   field(entry,'품목 비고',item,'note',{type:'textarea',maxlength:3000});
   items.append(entry);updateTitles();
  }
  body.items.forEach(add);
  delivery.append(items,btn('＋ 품목 추가',()=>{
   const item={id:crypto.randomUUID(),kind:'other',product:'',qty:null,unit:'EA',install:'',material:'',color:'',door_direction:'',phase:'',voltage:'',frequency:'',spec:'',note:''};
   body.items.push(item);add(item);
  }));
  form.append(header,conditions,delivery);
  return {form,company,entries:names};
 }

 function normalized(body){
  const strings=object=>Object.fromEntries(Object.entries(object).map(([key,value])=>[key,typeof value==='string'?clean(value):value]));
  return {...strings(body),items:body.items.map(item=>({...strings(item),qty:clean(item.qty)?Number(item.qty):null}))};
 }

 async function open(id,locationId,confirmedProjectNo=''){
  if(!allowed())return;
  const d=dialog('생산요청서 초안');d.classList.add('qt-dialog','pr-dialog');
  const heading=d.firstElementChild,root=e('div'),message=status('생산요청서를 불러오는 중…');
  const back=()=>quoteDocument(id,locationId);
  const params=target(id,locationId);
  const retry=btn('초안 다시 불러오기',()=>open(id,locationId,confirmedProjectNo));retry.hidden=true;
  const backButton=btn('수주요청서로 돌아가기',back),closeButton=btn('닫기',()=>d.close());
  d.append(root,message,append(e('div',undefined,'ws-actions'),retry,backButton,closeButton));
  if(confirmedProjectNo)root.append(e('p','발주 확정 완료 · '+confirmedProjectNo,'qt-order-badge qt-order-confirmed qt-confirm-receipt'));
  let order,doc,edits,issued=null,saving=false;
  d.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  try{
   const [[record],[saved]]=await Promise.all([
    canCall(orders+'?select=project_no,snapshot,confirmed_at&'+params+'&status=eq.confirmed'),
    canCall(requests+'?select=body,rev,released_rev,edition,updated_at&'+params)
   ]);
   if(!active(d))return;
   if(!record?.snapshot)throw Error('Production request unavailable');
   order=record;doc=saved;message.textContent='';
   view();
  }catch{if(active(d)){message.textContent='생산요청서를 불러오지 못했어요.';retry.hidden=false;}}

  function view(historical=null){
   const current=isReleased(doc),draft=!historical&&!current;
   const number=historical?.edition||(current?doc.edition:(doc?.edition||0)+1);
   const body=historical?.body||doc?.body||fromQuote(order);
   const rows=sheetRows(body,order,number,draft);
   heading.textContent=draft?'생산요청서 초안':'생산요청서';
   root.replaceChildren();
   if(confirmedProjectNo)root.append(e('p','발주 확정 완료 · '+confirmedProjectNo,'qt-order-badge qt-order-confirmed qt-confirm-receipt'));
   const controls=e('div',undefined,'pr-toolbar ws-actions');
   if(historical)controls.append(btn('현재 문서 보기',()=>view()));
   else if(office()){
    const edit=btn('수정·보완',()=>editDocument(edit),'primary');controls.append(edit);
   }
   controls.append(btn('인쇄',()=>print(rows)),btn('워드 다운로드',()=>download(rows,order,number,draft)));
   if(!historical&&doc?.edition)controls.append(btn('개정 이력',()=>history()));
   root.append(append(e('div',undefined,'pr-document-status'),
    e('span',draft?(doc?.edition?'개정 보완 중':'사무실 보완 대기'):'보완 완료','qt-order-badge qt-order-'+(draft?'pending':'confirmed')),
    e('span',revision(number),'qt-doc-ref')),controls,append(e('div',undefined,'pr-preview'),paper(rows)));
   const attachments=references(order.snapshot.location);
   if(attachments)root.append(attachments);
  }

  async function history(){
   const list=e('div',undefined,'pr-history');
   const existing=root.querySelector('.pr-history');
   if(existing){existing.remove();return;}
   list.append(e('h2','개정 이력'));root.prepend(list);
   try{
    const versions=await canCall(editions+'?select=edition,released_at&'+params+'&order=edition.desc');
    for(const version of versions)list.append(append(e('div',undefined,'qt-heading'),
     e('span',revision(version.edition)+' · '+changedAtText(version.released_at)),btn('보기',async()=>{
      try{
       const [prior]=await canCall(editions+'?select=edition,body&'+params+'&edition=eq.'+version.edition);
       if(prior&&active(d))view(prior);
      }catch{message.textContent='개정본을 불러오지 못했어요.';}
     })));
   }catch{if(active(d))message.textContent='개정 이력을 불러오지 못했어요.';}
  }

  async function editDocument(editButton){
   editButton.disabled=true;
   try{
    if(doc?.edition){
     if(isReleased(doc))issued=doc.body;
     else if(!issued){
      const [version]=await canCall(editions+'?select=body&'+params+'&edition=eq.'+doc.edition);
      if(!version)throw Error('Issued copy unavailable');
      issued=version.body;
     }
    }
    if(!active(d))return;
    edits=structuredClone(doc?.body||fromQuote(order));
    const lockedIds=new Set((issued?.items||[]).map(item=>item.id));
    const {form,company,entries}=editor(edits,lockedIds),feedback=status();
    let attempt=null;
    const controls=e('div',undefined,'pr-save-actions');
    const save=btn('임시저장',()=>submit('save'));
    const complete=btn('보완 완료',()=>submit('complete'),'primary');
    const cancel=btn('취소',()=>{message.textContent='';view();});
    const refresh=btn('최신 문서 보기',()=>open(id,locationId));refresh.hidden=true;
    controls.append(save,complete,cancel,refresh);
    heading.textContent='생산요청서 수정·보완';message.textContent='';
    root.replaceChildren(e('p',together(order.snapshot.quote_number,order.project_no,revision((doc?.edition||0)+1)),'qt-doc-ref'),
     form,feedback,controls,e('p','품목별 수량과 설치 방식을 확인한 뒤 보완 완료하면 프로젝트 현황과 일정에 반영돼요.'));
    d.scrollTop=0;
    async function submit(action){
     if(saving||!refresh.hidden)return;
     const bad=form.querySelector('input:invalid');
     if(bad){bad.reportValidity();return;}
     const body=normalized(edits);
     if(action==='complete'){
      if(!body.company_name){feedback.textContent='업체명을 입력해 주세요.';company.focus();return;}
      const required=[['product','품목명'],['qty','수량'],['install','설치 방식']];
      for(const [index,item] of body.items.entries()){
       const missing=required.filter(([key])=>!item[key]);
       if(!missing.length)continue;
       feedback.textContent='품목 '+(index+1)+' · '+missing.map(([,title])=>title).join(', ')+'을 입력해 주세요.';
       entries[index].inputs[missing[0][0]].focus();
       return;
      }
     }
     const signature=JSON.stringify([action,body]);
     if(attempt?.signature!==signature)attempt={signature,id:crypto.randomUUID()};
     saving=form.inert=save.disabled=complete.disabled=cancel.disabled=backButton.disabled=closeButton.disabled=true;
     feedback.textContent=action==='complete'?'프로젝트에 반영하는 중…':'저장하는 중…';
     try{
      const result=await canCall(api+'rpc/workmemo_save_production_request',{
       p_quote_id:id,p_location_id:locationId,p_expected_rev:doc?.rev??null,p_operation:attempt.id,p_action:action,p_body:body
      });
      if(!active(d))return;
      if(result.result==='saved'){
       doc=result.document;issued=null;
       message.textContent=action==='complete'?'보완을 완료하고 프로젝트와 일정에 반영했어요.':'생산요청서를 임시저장했어요.';
       view();onSaved(action);
      }else if(result.result==='conflict'){
       refresh.hidden=false;
       feedback.textContent='다른 화면에서 먼저 저장했어요. 최신 문서를 열어 확인해 주세요.';
      }else{
       feedback.textContent={released_item_missing:'이미 반영된 품목을 확인해 주세요.',project_changed:'프로젝트 상태가 바뀌었어요. 프로젝트 목록을 확인해 주세요.',
        not_confirmed:'이 장소의 발주 상태를 확인해 주세요.'}[result.result]||'입력한 사양과 납품 내역을 확인해 주세요.';
      }
     }catch{if(active(d))feedback.textContent='저장 결과를 확인하지 못했어요. 같은 버튼을 다시 눌러 주세요.';}
     finally{saving=form.inert=cancel.disabled=backButton.disabled=closeButton.disabled=false;save.disabled=complete.disabled=!refresh.hidden;}
    }
   }catch{message.textContent='공개한 생산요청서를 불러오지 못했어요. 다시 시도해 주세요.';}
   finally{editButton.disabled=false;}
  }
 }

 return {open};
};
