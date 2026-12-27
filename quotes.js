/* Office and representative estimate workflow. */
window.createQuoteWorkflow = function createQuoteWorkflow(ui) {
 'use strict';
 const {panel, e, append, btn, section, input, whitePaintChoice, dialog, table, request, storageRequest, token, today, validDate, changedAtText, role, reloadProjects}=ui;
 const companyPath='/rest/v1/workmemo_quote_companies';
 const standardModelPath='/rest/v1/workmemo_quote_standard_models';
 const quotePath='/rest/v1/workmemo_quotes';
 const requestPath='/rest/v1/workmemo_quote_requests';
 const orderEventPath='/rest/v1/workmemo_quote_order_events';
 const drawingPath='/rest/v1/workmemo_quote_item_drawings';
 const drawingRequestPath='/rest/v1/workmemo_quote_drawing_requests';
 const photoBucket='workmemo-quote-photos';
 const drawingBucket='workmemo-quote-drawings';
 const drawingSourceBucket='workmemo-quote-drawing-sources';
 const attachmentLimit=50_000_000;
 const photoTypes={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif','image/heic':'heic','image/heif':'heif'};
 const drawingSourceTypes={...Object.fromEntries(Object.entries(photoTypes).map(([type,ext])=>[ext,type])),
  pdf:'application/pdf',dwg:'application/octet-stream',dxf:'application/octet-stream'};
 const orderRelation='orders:workmemo_quote_location_orders(location_id,status,project_no,rev,archived_at,production:workmemo_production_requests(edition,rev,released_rev))';
 const rpc='/rest/v1/rpc/';
 const office=()=>['owner','office'].includes(role());
 const representative=()=>role()==='representative';
 const allowed=()=>office()||representative();
 const regions=window.workmemoQuoteRegions||{};
 const cityOnly=new Set(['서울특별시','부산광역시','대구광역시','인천광역시','대전광역시','울산광역시','세종특별자치시']);
 const kinds=[['air_shower','에어샤워기'],['hepa_box','해파박스'],['bfu','BFU'],['pass_box','패스박스'],['other','기타']];
 const phase=[['single','단상'],['three','삼상']];
 const domesticVoltages=[['220','220V'],['380','380V']];
 const exportOnlyVoltages=[['440','440V'],['480','480V']];
 const exportVoltages=[...domesticVoltages,...exportOnlyVoltages];
 const frequency=[['50','50Hz'],['60','60Hz']];
 const deliveryScopes=[['domestic','국내'],['overseas','해외·수출']];
 const defaultRatings={domestic:{voltage:'380',frequency:'60'},overseas:{voltage:'',frequency:''}};
 const installation=[['finished','완제품 설치'],['assembly','현장 조립·설치'],['transport','이송만 (설치 없음)']];
 const material=[['sus304','SUS304'],['steel','스틸'],['other','기타']];
 const whitePaint='화이트';
 const paint=[['ivory','아이보리'],['white',whitePaint],['custom','지정 색상'],['none','도장 없음']];
 const doorOperation=[['manual','수동문'],['auto','자동문']];
 const doorStyle=[['swing','여닫이'],['slide','슬라이드']];
 const doorStyleByOperation=new Map([['manual','swing'],['auto','slide']]);
 const doorDirection=Array.from({length:10},(_,i)=>[String(i+1),(i+1)+'번']);
 const dimensionAxes=[['w','가로 W'],['d','깊이 D'],['h','높이 H']];
 const dimensions=[['outer','외측 치수',dimensionAxes],['inner','내측 치수',dimensionAxes]];
 const outerKeys=dimensionAxes.map(([axis])=>'outer_'+axis);
 const openingDimensions=['entry','입구 유효치수',[dimensionAxes[0],dimensionAxes[2]]];
 const dimensionBases=[['outer','외측 기준'],['inner','내측 기준'],['entry','입구 기준']];
 const dimensionNotes={outer:'장비가 차지하는 전체 크기',inner:'장비 내부에서 실제로 쓸 수 있는 공간',entry:'문을 열었을 때 실제로 통과할 수 있는 폭과 높이'};
 const productQuantities=[1,2,3,4,5,10].map(n=>[String(n),n+'개']);
 const peopleCounts=[1,2,3,4,5,12].map(n=>[String(n),n+'명']);
 const filterSizes=['610×610×150','610×742×150','610×762×150','610×1220×150'].map(size=>[size,size]);
 const filterDelivery=[['included','필터 포함'],['excluded','필터 제외']];
 const damperSizes=['Ø200','Ø250','Ø300','Ø350'].map(size=>[size,size]);
 const filterDetailKeys=[...outerKeys,'filter_size','filter_delivery','damper_size','damper_qty'];
 const meshMaterials=[['SUS','SUS'],['STEEL','스틸']];
 const deliveryParts=[['early','초'],['middle','중순'],['late','말']];
 const orderStatuses=[['confirmed','발주 확정'],['held','보류'],['discarded','폐기'],['pending','검토 중']];
 const drawingDirections=[['match','원본 도면대로 그리기'],['adapt','피엔디 방식으로 바꿔 그리기']];
 const drawingStates={requested:'검토도면 요청',review_pending:'대표님 확인 대기',changes_requested:'보완 지시',
  send_requested:'사무실 전송 대기',sent:'수주도면 전송완료'};
 const drawingActions={uploaded:'수주도면 등록',changes_requested:'보완지시',send_requested:'메일 전송지시',sent:'수주도면 전송완료'};
 const officeMailRequest='고객사 메일 전송 요청';
 const decisionLabels={confirm:'발주 확정',hold:'보류',discard:'폐기',reopen:'검토로 되돌리기'};
 const availableDecisions={pending:['confirm','hold','discard'],held:['confirm','reopen','discard'],discarded:['reopen'],confirmed:[]};
 const label=(entries,value)=>entries.find(([key])=>key===value)?.[1]||'';
 const clean=value=>String(value??'').trim();
 const pair=(value,label)=>({value,label});
 const options=(pairs,blank)=>[pair('',blank),...pairs.map(([value,name])=>pair(value,name))];
 const freshItem=()=>({id:crypto.randomUUID(),kind:'',name:'',qty:null,material:'',paint_color:'',custom_color:'',spec:'',note:'',detail:{},override:{}});
 const freshPlace=()=>({id:crypto.randomUUID(),province:'',city:'',site_name:'',contact_name:'',contact_phone:'',due:'',due_planned:false,
  delivery_scope:'domestic',phase:'',...defaultRatings.domestic,note:'',items:[freshItem()]});
 const status=(value='')=>{const node=e('p',value,'qt-status');node.setAttribute('role','status');return node;};
 const installText=x=>label(installation,x);
 const hasFilterOptions=kind=>kind==='hepa_box'||kind==='bfu';
 const isSteelMesh=value=>['steel','스틸'].includes(clean(value).toLowerCase());
 const electricalText=x=>[label(phase,x.phase),label(exportVoltages,x.voltage),label(frequency,x.frequency)].filter(Boolean).join(' · ');
 const isOverseas=p=>p.delivery_scope==='overseas';
 const addressText=p=>isOverseas(p)?'':[p.province,p.city].filter(Boolean).join(' ');
 const placeDescription=p=>clean(p.site_name)||addressText(p)||(isOverseas(p)?'해외·수출':'');
 const placeName=(p,i)=>placeDescription(p)||('납품 장소 '+(i+1));
 const withoutAirModelCode=name=>String(name??'').replace(/^(에어샤워기(?: \d+인용)?)(?: ·)? CAS-\d+$/,'$1');
 const airStandard=i=>i.kind==='air_shower'&&Boolean(i.standard_model);
 const itemName=i=>(airStandard(i)?withoutAirModelCode(i.name):i.name)||label(kinds,i.kind)||'품목 미입력';
 const itemNumber=index=>'품목 '+(index+1);
 const canCall=async(path,body)=>{await token();return request(path,body);};
 const readQuote=id=>canCall(quotePath+'?select=*,'+orderRelation+'&id=eq.'+encodeURIComponent(id));
 const dialogActive=node=>node.isConnected&&node.open;
 const orderBadge=(state,suffix='')=>e('span',label(orderStatuses,state)+suffix,'qt-order-badge qt-order-'+state);
 const taskBadge=(state,text)=>e('span',text,'qt-task qt-task-'+state);
 const alerts=window.createQuoteAlerts({panel,e,append,btn,dialog,status,canCall,allowed,representative,changedAtText,taskBadge,
  openQuote:row=>row.kind==='delivery_due_changed'&&row.location_id
   ?productionRequests.open(row.quote_id,row.location_id,{fromProject:true,fromAlert:true})
   :quoteDocument(row.quote_id,row.location_id,0,row)});
 const productionRequests=window.createProductionRequests({e,append,btn,dialog,input,whitePaintChoice,status,canCall,allowed,office,changedAtText,
  fromQuote:productionFromQuote,quoteDocument,references:referenceSection,onSaved:action=>{
   if(action==='complete')reloadProjects();
   if(pageRoot?.isConnected)void readList();
  }});
 let pageRoot=null, pageVersion=0, list=[], pageSize=40, listFilter='all';

 const photosOf=item=>Array.isArray(item.reference_photos)?item.reference_photos:[];
 const photoPaths=payload=>(payload?.locations||[]).flatMap(place=>place.items.flatMap(item=>photosOf(item).map(photo=>photo.path)));
 const storageObject=(bucket,path)=>bucket+'/'+path.split('/').map(encodeURIComponent).join('/');
 const attachmentName=(name,fallback)=>Array.from(clean(name.replace(/[\x00-\x1f\x7f]/g,''))).slice(0,180).join('')||fallback;

 async function uploadAttachment(bucket,path,file){
  const response=await storageRequest(storageObject(bucket,path),{method:'POST',body:file});
  if(response.ok)return;
  const problem=await response.json().catch(()=>({}));
  if(response.status===409||problem.error==='Duplicate'||problem.code==='ResourceAlreadyExists')return;
  throw Error('Attachment upload failed');
 }

 async function discardUnusedAttachments(bucket,paths){
  if(paths.length)await storageRequest(bucket,{method:'DELETE',body:{prefixes:paths}}).catch(()=>{});
 }

 function downloadAttachment(file,name){
  const url=URL.createObjectURL(file),link=e('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
 }

 function photoView(photo,file,remove,bucket=photoBucket){
  const details=append(e('details',undefined,'qt-reference-photo'),e('summary',photo.name));
  const view=e('div',undefined,'qt-photo-view');
  let opened=false,fetching=false;
  details.append(view);
  if(remove)view.append(btn('사진 제외',remove,'qt-plain'));
  const media=e('div',undefined,'qt-photo-media');
  view.prepend(media);
  details.addEventListener('toggle',async()=>{
   if(!details.open||opened||fetching)return;
   fetching=true;
   media.replaceChildren(status('사진을 불러오는 중…'));
   try{
    if(!file){
     const response=await storageRequest('authenticated/'+storageObject(bucket,photo.path));
     if(!response.ok)throw Error('Photo read failed');
     file=await response.blob();
    }
    if(!details.isConnected)return;
    const image=e('img',undefined,'qt-photo-image'),url=URL.createObjectURL(file);
    const timeout=setTimeout(()=>URL.revokeObjectURL(url),60000);
    const release=()=>{clearTimeout(timeout);URL.revokeObjectURL(url);};
    image.alt=photo.name;
    image.decoding='async';
    image.onload=release;
    image.onerror=()=>{
     release();
     image.replaceWith(e('p','이 기기에서는 미리보기를 열 수 없어요. 원본을 내려받아 확인해 주세요.'));
    };
    media.replaceChildren(image,btn('원본 다운로드',()=>downloadAttachment(file,photo.name)));
    image.src=url;
    opened=true;
   }catch{media.replaceChildren(status('사진을 불러오지 못했어요. 사진을 닫았다가 다시 열어 주세요.'));}
   finally{fetching=false;}
  });
  return details;
 }

 function photoList(item){
  const photos=photosOf(item);
  if(!photos.length)return null;
  return append(e('div',undefined,'qt-photo-list'),...photos.map(photo=>photoView(photo)));
 }

 function photoEditor(quoteId,placeId,item,staged){
  const section=append(e('section',undefined,'qt-photo-section'),e('strong','도면 참고 사진'));
  const previews=e('div',undefined,'qt-photo-list'),message=status(),actions=e('div',undefined,'qt-photo-actions');
  function redraw(){
   previews.replaceChildren(...photosOf(item).map(photo=>photoView(photo,staged.get(photo.path)?.file,()=>{
    item.reference_photos=photosOf(item).filter(entry=>entry.path!==photo.path);
    redraw();
   })));
  }
  function picker(name,camera=false){
   const field=e('input');
   field.type='file';field.accept='image/*';field.multiple=!camera;field.hidden=true;
   field.setAttribute('aria-label',camera?'도면 참고 사진 촬영':'도면 참고 사진 선택');
   if(camera)field.setAttribute('capture','environment');
   field.onchange=()=>{
    const errors=[];
    for(const file of field.files){
     const sourceExt=file.name.split('.').at(-1).toLowerCase().replace(/^jpeg$/,'jpg');
     const type=Object.hasOwn(photoTypes,file.type)?file.type:
      (!file.type||file.type==='application/octet-stream')?Object.keys(photoTypes).find(key=>photoTypes[key]===sourceExt):'';
     if(!type){errors.push('JPG, PNG, WebP, AVIF, HEIC 또는 HEIF 사진을 선택해 주세요.');continue;}
     if(file.size===0||file.size>attachmentLimit){errors.push('사진 한 장은 50MB까지 첨부할 수 있어요.');continue;}
     const path=[quoteId,placeId,item.id,crypto.randomUUID()+'.'+photoTypes[type]].join('/');
     const name=attachmentName(file.name,'도면 참고 사진.'+photoTypes[type]);
     staged.set(path,{file:file.slice(0,file.size,type),uploaded:false});
     item.reference_photos=[...photosOf(item),{path,name}];
    }
    message.textContent=[...new Set(errors)].join(' ');
    field.value='';
    redraw();
   };
   actions.append(btn(name,()=>field.click(),camera?'qt-photo-camera':''),field);
  }
  picker('사진 선택');
  picker('사진 찍기',true);
  section.append(actions,message,previews);
  redraw();
  return section;
 }

 function quoteQuery(){
  const query=quotePath+'?select=id,quote_number,company_name,location_count:workmemo_visible_quote_location_count,entry_source,received_at,workmemo_quote_summary,workmemo_quote_drawing_summary,'+orderRelation;
  const visible='&workmemo_visible_quote_location_count=gt.0';
  if(listFilter==='all')return query+visible;
  return query+',matching:workmemo_quote_location_orders!inner(status)'+visible+
   '&matching.status=eq.'+listFilter+'&matching.archived_at=is.null';
 }

 function dueWindowText(period){
  const part=label(deliveryParts,period?.part);
  if(!part||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period.month))return '';
  const [year,month]=period.month.split('-');
  return year+'년 '+Number(month)+'월 '+part;
 }
 function dueText(place){
  if(place.due)return place.due+(place.due_planned?' (예정)':'');
  const period=dueWindowText(place.due_window);
  return period?period+' (예정)':'미정';
 }

 function localDateTime(value=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{
   timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',
   hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(new Date(value)).map(x=>[x.type,x.value]));
  return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
 }
 function receiptHeading(d,initial){
  const time=e('time'),stamp=append(e('div',undefined,'qt-receipt-stamp'),e('small','수주 접수 일시'),time);
  d.prepend(append(e('header',undefined,'qt-receipt-heading'),d.firstElementChild,stamp));
  function show(value){
   time.textContent=value?value.replace('T',' '):'미입력';
   if(value)time.dateTime=value+':00+09:00';
   else time.removeAttribute('datetime');
  }
  show(initial);
  return show;
 }

 function textField(parent,title,model,key,settings={}){
  const {type='text',placeholder='',maxlength=120}=settings;
  const node=input(parent,title,model[key]??'',type,{placeholder});
  if(type==='number'){node.min='1';node.step='1';}
  else node.maxLength=maxlength;
  if(type==='textarea')node.rows=2;
  node.oninput=()=>{model[key]=node.value;};
  return node;
 }
 function selectField(parent,title,model,key,choices,placeholder='미확인',afterChange){
  const node=input(parent,title,model[key]??'','text',{choices:options(choices,placeholder)});
  node.onchange=()=>{model[key]=node.value;afterChange?.();};
  return node;
 }
 function disclosure(title,open=false){
  const details=append(e('details',undefined,'qt-more'),e('summary',title));
  details.open=open;
  return details;
 }
 function choiceTile(type,value,title,checked,change,name){
  const control=e('input');
  control.type=type;if(name)control.name=name;
  control.value=value;control.checked=checked;
  control.onchange=()=>change(control);
  return append(e('label',undefined,'qt-choice'),control,e('span',title));
 }
 function quickChoice(parent,title,model,key,choices,{empty='미확인',more=[],change,selectEmpty=true}={}){
  const group=append(e('fieldset',undefined,'qt-choice-group'),e('legend',title));
  const name='quote-choice-'+crypto.randomUUID();
  const current=String(model[key]??'');
  function buttons(values){
   const row=e('div',undefined,'qt-choice-row');
   for(const [value,text] of values){
    row.append(choiceTile('radio',value,text,value===current&&(selectEmpty||value!==''),radio=>{
     model[key]=radio.value;change?.(radio.value);
    },name));
   }
   return row;
  }
  group.append(buttons(empty===null?choices:[...choices,['',empty]]));
  if(more.length)group.append(append(disclosure('다른 등록 거래처',more.some(([value])=>value===current)),buttons(more)));
  parent.append(group);
  return group;
 }
 function presetField(parent,title,model,key,choices,{change,...settings}={}){
  const raw=String(model[key]??'');
  const choice={value:raw&&!choices.some(([value])=>value===raw)?'custom':raw};
  const manual=e('div',undefined,'qt-manual');
  const entered=textField(manual,title+' 직접 입력',model,key,settings);
  if(change)entered.addEventListener('input',()=>change(model[key]));
  manual.hidden=choice.value!=='custom';
  if(manual.hidden)entered.value='';
  quickChoice(parent,title,choice,'value',[...choices,['custom','직접 입력']],{
   change:value=>{
    manual.hidden=value!=='custom';
    model[key]=manual.hidden?value:entered.value;
    change?.(model[key]);
    if(!manual.hidden)entered.focus();
   }
  });
  parent.append(manual);
 }
 function occupantCounts(detail){
  return [...new Set(clean(detail.occupants).split(',').map(clean).filter(Boolean))];
 }
 function occupantField(parent,detail){
  const group=append(e('fieldset',undefined,'qt-choice-group'),e('legend','사용 인원 (복수 선택)'));
  const row=e('div',undefined,'qt-choice-row'),selected=new Set(occupantCounts(detail)),controls=new Map();
  function store(){
   detail.occupants=[...selected].sort((a,b)=>Number(a)-Number(b)).join(', ');
  }
  function addChoice(value,title=value+'명'){
   if(controls.has(value))return controls.get(value);
   const tile=choiceTile('checkbox',value,title,selected.has(value),checkbox=>{
    if(checkbox.checked)selected.add(value);
    else selected.delete(value);
    store();
   });
   row.append(tile);
   controls.set(value,tile.firstElementChild);
   return tile.firstElementChild;
  }
  for(const [value,title] of peopleCounts)addChoice(value,title);
  for(const value of selected)addChoice(value);
  const extra=disclosure('사용 인원 직접 추가');
  const manual=input(extra,'사용 인원 직접 입력','','number',{min:1,step:1,placeholder:'예: 6'});
  manual.classList.add('qt-occupant-entry');
  function addCustom(){
   if(!manual.value||!manual.reportValidity())return;
   const value=String(manual.valueAsNumber);
   selected.add(value);
   addChoice(value).checked=true;
   manual.value='';
   store();
  }
  manual.oninput=()=>manual.setCustomValidity(manual.value&&!Number.isSafeInteger(manual.valueAsNumber)?'1 이상의 정수를 입력해 주세요.':'');
  manual.onchange=addCustom;
  manual.onkeydown=event=>{
   if(event.key==='Enter'){event.preventDefault();addCustom();}
  };
  extra.append(btn('인원 추가',addCustom));
  group.append(row,extra);
  parent.append(group);
 }
 function paintFields(parent,model,colorKey,customKey,title='도장색상',customTitle='지정 색상'){
  const isWhite=model[colorKey]==='custom'&&clean(model[customKey])===whitePaint;
  const selection={value:isWhite?'white':model[colorKey]};
  const customColor={value:isWhite?'':model[customKey]};
  const custom=e('div',undefined,'qt-manual');
  const entered=textField(custom,customTitle,customColor,'value');
  entered.addEventListener('input',()=>{model[customKey]=customColor.value;});
  quickChoice(parent,title,selection,'value',paint,{change:value=>{
   model[colorKey]=value==='white'?'custom':value;
   model[customKey]=value==='white'?whitePaint:customColor.value;
   custom.hidden=value!=='custom';
   if(!custom.hidden)entered.focus();
  }});
  custom.hidden=selection.value!=='custom';
  parent.append(custom);
 }
 function electricalFields(parent,model,{empty='미확인',blankRatings=false,overseas=false}={}){
  const voltages=overseas?exportVoltages:domesticVoltages;
  const grid=e('div',undefined,'qt-quick-grid');
  for(const [title,key,choices] of [['전기 상','phase',phase],['전압','voltage',voltages],['주파수','frequency',frequency]])
   quickChoice(grid,title,model,key,choices,{empty,selectEmpty:!blankRatings||key==='phase'});
  parent.append(grid);
 }
 function duePicker(place){
  const box=e('div',undefined,'qt-due');
  const details=e('details',undefined,'qt-calendar'),summary=e('summary'),calendar=e('div',undefined,'qt-calendar-body');
  let mode=!place.due&&dueWindowText(place.due_window)?'window':'date';
  let month=(place.due||(mode==='window'?place.due_window.month:today())).slice(0,7);
  const choices=e('div',undefined,'qt-calendar-mode'),heading=e('strong'),body=e('div');
  for(const [value,title] of [['date','날짜 지정'],['window','월·시기 선택']]){
   const button=btn(title,()=>{mode=value;draw();});
   button.dataset.mode=value;
   choices.append(button);
  }
  const previous=btn('‹',()=>move(-1)),next=btn('›',()=>move(1));
  previous.setAttribute('aria-label','이전 달');next.setAttribute('aria-label','다음 달');
  calendar.append(choices,append(e('div',undefined,'qt-calendar-head'),previous,heading,next),body);
  const planned=input(box,'예정',place.due_planned,'checkbox');
  function updateSummary(){
   const approximate=!place.due&&Boolean(dueWindowText(place.due_window));
   summary.textContent=place.due||approximate?'납기일 '+dueText(place):'납기일 선택';
   planned.disabled=!place.due;
   planned.checked=Boolean(place.due&&place.due_planned);
   planned.parentElement.hidden=approximate;
  }
  function finish(){
   updateSummary();
   details.open=false;
   summary.focus();
  }
  function move(step){
   const [year,n]=month.split('-').map(Number);
   month=new Date(Date.UTC(year,n-1+step,1)).toISOString().slice(0,7);
   draw();
  }
  function draw(){
   body.replaceChildren();
   const [year,n]=month.split('-').map(Number);
   heading.textContent=year+'년 '+n+'월';
   for(const button of choices.children)button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
   if(mode==='window'){
    const periods=e('div',undefined,'qt-calendar-periods');
    for(const [part,title] of deliveryParts){
     const button=btn(n+'월 '+title,()=>{
      place.due='';place.due_planned=false;place.due_window={month,part};
      finish();
     });
     button.setAttribute('aria-pressed',String(!place.due&&place.due_window?.month===month&&place.due_window.part===part));
     periods.append(button);
    }
    body.append(periods);
    return;
   }
   const grid=e('div',undefined,'qt-calendar-grid');
   for(const day of ['일','월','화','수','목','금','토'])grid.append(e('span',day,'qt-weekday'));
   const first=new Date(Date.UTC(year,n-1,1)).getUTCDay(),last=new Date(Date.UTC(year,n,0)).getUTCDate();
   const todayDate=today();
   for(let i=0;i<first;i++)grid.append(e('span'));
   for(let i=1;i<=last;i++){
    const date=month+'-'+String(i).padStart(2,'0'),isToday=date===todayDate;
    const day=btn(String(i),()=>{
     place.due=date;
     delete place.due_window;
     finish();
    },'qt-day'+(isToday?' qt-today':''));
    if(isToday)day.append(e('small','오늘'));
    day.setAttribute('aria-label',date+(isToday?' 오늘':''));
    if(isToday)day.setAttribute('aria-current','date');
    day.setAttribute('aria-pressed',String(date===place.due));
    grid.append(day);
   }
   body.append(grid);
  }
  details.ontoggle=()=>{if(details.open)draw();};
  details.append(summary,calendar);
  planned.onchange=()=>{place.due_planned=planned.checked;updateSummary();};
  const clear=btn('날짜 미정',()=>{
   place.due='';place.due_planned=false;
   delete place.due_window;
   finish();
  },'qt-clear');
  box.prepend(details);
  box.append(clear);
  updateSummary();
  return box;
 }

 function outerSizeText(detail){
  const size=outerKeys.map(key=>detail[key]);
  return size.every(Boolean)?size.join(' × ')+' mm':'';
 }

 function standardModelPicker(loadModels,apply){
  const picker=disclosure('표준 모델 선택'),list=e('div',undefined,'qt-model-options');
  let loaded=false,loading=false;
  async function showModels(){
   if(!picker.open||loaded||loading)return;
   loading=true;
   list.replaceChildren(status('표준 모델을 불러오는 중…'));
   try{
    const models=await loadModels();
    if(!picker.isConnected)return;
    loaded=true;
    const buttons=models.map(model=>{
     const button=btn(model.kind==='air_shower'?withoutAirModelCode(model.name):model.name,()=>{
      apply(model);
      picker.open=false;
      picker.firstElementChild.focus();
     });
     const spec=[model.kind==='air_shower'?'':label(doorOperation,model.detail.door_operation),outerSizeText(model.detail)].filter(Boolean).join(' · ');
     if(spec)button.append(e('small',spec));
     return button;
    });
    list.replaceChildren(...(buttons.length?buttons:[status('등록된 표준 모델이 없어요.')]));
   }catch{
    if(picker.isConnected)list.replaceChildren(status('표준 모델을 불러오지 못했어요.'),btn('다시 불러오기',showModels));
   }finally{loading=false;}
  }
  picker.append(list);
  picker.addEventListener('toggle',showModels);
  return picker;
 }

 function itemInputs(container,item,photos,redraw,overseas){
  const standard=Boolean(item.standard_model);
  const modelFields=Array.isArray(item.standard_model?.fields)?new Set(item.standard_model.fields):null;
  const fromModel=key=>standard&&(modelFields?modelFields.has(key):Boolean(clean(item.detail[key])));
  const main=e('div',undefined,'qt-quick-stack');
  const intake=e('div',undefined,'qt-item-intake'),quantity=e('div',undefined,'qt-quantity-options');
  const special=e('div',undefined,'qt-quick-stack'),painting=e('div');
  const filledOptions=e('div',undefined,'qt-quick-stack');
  const enteredSizes=e('div'),filledSizes=e('div');
  const choiceGroup=key=>fromModel(key)?filledOptions:special;
  const extra=disclosure(standard?'자동 입력 사양':'품목명·치수·비고',!standard&&Boolean(item.name||item.note||item.spec||
   item.detail.dimension_basis||Object.keys(item.detail).some(key=>/^(outer|inner|entry)_/.test(key)&&item.detail[key])));
  const additional=standard?disclosure('추가 치수·비고',Boolean(item.note)):extra;
  const modelSummary=standard?e('span',undefined,'qt-auto-summary'):null;
  const kindField=standard?e('div'):intake;
  if(modelSummary){
   modelSummary.setAttribute('aria-live','polite');
   extra.firstElementChild.append(modelSummary);
   extra.append(kindField);
  }
  function updateSummary(){
   if(!modelSummary)return;
   const size=outerKeys.every(fromModel)?outerSizeText(item.detail):'';
   const filter=fromModel('filter_size')?clean(item.detail.filter_size):'';
   const damper=fromModel('damper_size')?clean(item.detail.damper_size):'';
   modelSummary.textContent=[itemName(item),size?'외형 '+size:'',filter?'필터 '+filter:'',damper?'댐퍼 '+damper:''].filter(Boolean).join(' · ');
  }
  const name=textField(extra,airStandard(item)?'품목명':'품목명·모델',item,'name',{placeholder:'기타 품목은 이름 입력'});
  name.addEventListener('input',updateSummary);
  if(standard)extra.append(filledOptions,filledSizes);
  additional.append(enteredSizes);
  if(item.spec)textField(extra,'표준 사양',item,'spec',{type:'textarea',maxlength:1000});
  textField(additional,'사양·비고',item,'note',{type:'textarea',placeholder:'선택지에 없는 사양이나 추가 요청사항',maxlength:3000});
  function productSpecific(){
   special.replaceChildren();
   filledOptions.replaceChildren();
   enteredSizes.replaceChildren();
   filledSizes.replaceChildren();
   const detail=item.detail;
   const airShower=item.kind==='air_shower',filterOptions=hasFilterOptions(item.kind);
   if(item.kind==='other')extra.open=true;
   if(airShower||item.kind==='pass_box'){
    if(airShower)occupantField(choiceGroup('occupants'),detail);
    quickChoice(airShower?special:choiceGroup('door_operation'),'도어 작동',detail,'door_operation',doorOperation,{empty:airStandard(item)?null:'미확인',change:value=>{
     detail.door_style=doorStyleByOperation.get(value)||'';
    }});
    if(airShower){
     quickChoice(special,'도어 방향 (기존 양식 번호)',detail,'door_direction',doorDirection);
     quickChoice(fromModel('dimension_basis')?filledSizes:enteredSizes,'우선 설계 기준',detail,'dimension_basis',dimensionBases,{empty:'미정'});
    }
   }else if(filterOptions){
    quickChoice(special,'필터 납품',detail,'filter_delivery',filterDelivery);
    presetField(choiceGroup('filter_size'),'필터 규격',detail,'filter_size',filterSizes,{placeholder:'예: 610×610×150',change:updateSummary});
    presetField(choiceGroup('damper_size'),'댐퍼 규격',detail,'damper_size',damperSizes,{placeholder:'예: Ø300',change:updateSummary});
    textField(special,'댐퍼 대당 개수',detail,'damper_qty',{type:'number'});
    if(item.kind==='hepa_box'){
     const meshPaint=e('div',undefined,'qt-mesh-paint');
     presetField(choiceGroup('mesh_material'),'펀칭망 재질',detail,'mesh_material',meshMaterials,{
      change:value=>{meshPaint.hidden=!isSteelMesh(value);}
     });
     paintFields(meshPaint,detail,'mesh_paint_color','mesh_custom_color','펀칭망 도장색상','펀칭망 지정 색상');
     meshPaint.hidden=!isSteelMesh(detail.mesh_material);
     choiceGroup('mesh_paint_color').append(meshPaint);
    }
   }
   const sizeGroups=airShower?[...dimensions,openingDimensions]:item.kind==='pass_box'?dimensions:filterOptions?dimensions.slice(0,1):[];
   for(const [key,title,axes] of sizeGroups){
    const group=e('div',undefined,'qt-dimensions');
    group.append(e('span',title+' (mm)'));
    if(airShower)group.append(e('small',dimensionNotes[key],'qt-dimension-hint'));
    const dims=e('div',undefined,'qt-dimension-grid');
    if(key==='entry')dims.classList.add('qt-opening-grid');
    for(const [axis,axisName] of axes){
     const dimension=textField(dims,axisName,detail,key+'_'+axis,{type:'number'});
     if(key==='outer')dimension.addEventListener('input',updateSummary);
     dimension.setAttribute('aria-label',title+' '+axisName);
     if(airShower){dimension.step='any';dimension.classList.add('qt-air-dimension-entry');}
    }
    const target=axes.every(([axis])=>fromModel(key+'_'+axis))?filledSizes:enteredSizes;
    group.append(dims);target.append(group);
   }
  }
  function colorField(){
   painting.replaceChildren();
   if(item.material==='steel')paintFields(painting,item,'paint_color','custom_color');
  }
  quickChoice(kindField,'품목 종류',item,'kind',kinds,{empty:null,change:()=>{
   if(standard){
    delete item.standard_model;
    item.detail={};
    item.spec='';
    item.name='';
    redraw();
    return;
   }
   productSpecific();
  }});
  presetField(quantity,'수량',item,'qty',productQuantities,{type:'number'});
  if(!standard)intake.append(quantity);
  main.append(standard?quantity:intake);
  quickChoice(main,'설치 방식',item.override,'install',installation);
  quickChoice(main,'재질',item,'material',material,{change:colorField});
  main.append(painting,special);
  productSpecific();colorField();

  const separate=disclosure('이 품목의 전원 조건 별도 지정',Boolean(item.override.phase||item.override.voltage||item.override.frequency));
  electricalFields(separate,item.override,{empty:'장소 조건대로',overseas});
  container.replaceChildren(main,photos,...(standard?[separate,additional,extra]:[extra,separate]));
  updateSummary();
 }

 function itemFields(parent,item,index,remove,photos,loadModels,overseas){
  const card=e('section',undefined,'qt-item'),fields=e('div');
  const heading=e('h4',itemNumber(index));
  heading.id='quote-item-'+item.id;
  card.setAttribute('aria-labelledby',heading.id);
  const draw=()=>itemInputs(fields,item,photos,draw,overseas);
  const picker=standardModelPicker(loadModels,model=>{
   const detail=item.kind===model.kind?item.detail:{};
   const name=model.kind==='air_shower'?withoutAirModelCode(model.name):model.name;
   const standard_model={code:model.code,fields:Object.keys(model.detail).filter(key=>clean(model.detail[key]))};
   Object.assign(item,{kind:model.kind,name,standard_model,
    detail:{...detail,...model.detail},spec:model.spec});
   draw();
  });
  card.append(append(e('div',undefined,'qt-heading'),heading,btn('품목 제거',remove,'qt-plain')),
   picker,fields);
  draw();
  parent.append(card);
 }

 function placeFields(parent,place,index,remove,quoteId,stagedPhotos,powerByPlace,loadModels){
  const quickIntake=representative();
  const regionPairs=Object.keys(regions).map(value=>[value,value]);
  const card=e('section',undefined,'qt-place'),addressGrid=e('div',undefined,'ws-grid'),contactGrid=e('div',undefined,'ws-grid'),cityBox=e('div');
  const heading=append(e('div',undefined,'qt-heading'),e('h3','납품 장소 '+(index+1)));
  if(remove)heading.append(btn('장소 제거',remove,'qt-plain'));
  const scopeChoice={value:place.delivery_scope||''};
  const delivery=e('div'),siteGroup=e('div',undefined,'qt-intake-site');
  const power=powerByPlace.get(place)||{ratings:new Map(),exportItemVoltages:new Map()};
  powerByPlace.set(place,power);
  const {ratings,exportItemVoltages}=power;
  quickChoice(delivery,'납품 구분',scopeChoice,'value',deliveryScopes,{empty:null,change:scope=>{
   ratings.set(place.delivery_scope||'domestic',{voltage:place.voltage||'',frequency:place.frequency||''});
   place.delivery_scope=scope;
   Object.assign(place,ratings.get(scope)||defaultRatings[scope]);
   if(isOverseas(place)){
    for(const item of place.items){
     if(!item.override.voltage&&exportItemVoltages.has(item.id))item.override.voltage=exportItemVoltages.get(item.id);
    }
    exportItemVoltages.clear();
   }else{
    for(const item of place.items){
     if(exportOnlyVoltages.some(([value])=>value===item.override.voltage)){
      exportItemVoltages.set(item.id,item.override.voltage);
      delete item.override.voltage;
     }
    }
   }
   updatePlaceFields();
   drawItems();
   conditions.open=true;
  }});
  const site=textField(siteGroup,'현장명',place,'site_name');
  const address=disclosure('주소·현장 연락처·비고',Boolean(addressText(place)||place.contact_name||place.contact_phone||place.note));
  address.append(addressGrid,contactGrid);
  function cityField(){
   cityBox.replaceChildren();
   const part=selectField(cityBox,'시·군·구',place,'city',(regions[place.province]||[]).map(v=>[v,v]),'선택');
   part.disabled=!place.province||!(regions[place.province]||[]).length;
  }
  const province=selectField(addressGrid,'주소 · 시·도',place,'province',regionPairs,'선택',()=>{place.city='';cityField();});
  const addressShortcut=quickIntake?btn('주소 입력',()=>{
   address.open=true;
   province.focus();
  }):null;
  if(addressShortcut)siteGroup.append(addressShortcut);
  addressGrid.append(cityBox);cityField();
  textField(contactGrid,'현장 담당자',place,'contact_name');
  textField(contactGrid,'현장 연락처',place,'contact_phone',{type:'tel'});
  textField(address,'장소 비고',place,'note',{type:'textarea',placeholder:'선택지에 없는 전기사양·현장 조건',maxlength:3000});
  const due=duePicker(place);
  const conditions=disclosure('납품 장소의 전기사양',Boolean(place.phase||place.voltage||place.frequency||isOverseas(place)));
  const electrical=e('div');
  function updatePlaceFields(){
   const overseas=isOverseas(place);
   site.placeholder=overseas?'해외 납품처 또는 현장명 (선택)':quickIntake?'현장명 입력':'현장명 또는 주소를 입력';
   if(addressShortcut)addressShortcut.hidden=overseas;
   addressGrid.hidden=overseas;
   address.firstElementChild.textContent=overseas?'현장 연락처·비고':'주소·현장 연락처·비고';
   electrical.replaceChildren();
   electricalFields(electrical,place,{blankRatings:overseas,overseas});
  }
  conditions.append(electrical);
  updatePlaceFields();
  const items=e('div',undefined,'qt-items');
  function drawItems(){
   items.replaceChildren();
   for(const [itemIndex,item] of place.items.entries())itemFields(items,item,itemIndex,()=>{
    if(place.items.length>1){place.items=place.items.filter(x=>x!==item);drawItems();}
   },photoEditor(quoteId,place.id,item,stagedPhotos),loadModels,isOverseas(place));
   if(place.items.length===1){
    const removeOnly=items.querySelector('.qt-item .qt-plain');
    if(removeOnly)removeOnly.hidden=true;
   }
  }
  drawItems();
  const addItem=btn('＋ 품목 추가',()=>{place.items.push(freshItem());drawItems();},'qt-item-add');
  if(quickIntake){
   const placeHeading=append(e('div',undefined,'qt-intake-heading'),heading,delivery);
   const intake=append(e('div',undefined,'qt-place-intake'),siteGroup,due);
   card.append(placeHeading,intake,items,addItem,address,conditions);
  }else{
   card.append(heading,delivery,siteGroup,address,due,conditions,items,addItem);
  }
  parent.append(card);
 }

 function locationPanels(root,places,render,{initial,add,onSelect,focus=false}={}){
  root.replaceChildren();
  if(!add&&places.length===1){render(root,places[0],0);return;}
  const tabs=e('div',undefined,'qt-location-tabs'),entries=[];
  tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','납품 장소');
  const bar=append(e('div',undefined,'qt-location-bar'),tabs);
  if(add)bar.append(btn('＋ 납품 장소 추가',add,'qt-location-add'));
  root.append(bar);
  function select(id,moveFocus=false){
   const current=entries.find(entry=>entry.id===id);
   if(!current)return;
   for(const entry of entries){
    const active=entry===current;
    entry.panel.hidden=!active;
    entry.button.setAttribute('aria-selected',String(active));
    entry.button.tabIndex=active?0:-1;
   }
   if(moveFocus){
    current.button.focus({preventScroll:true});
    current.button.scrollIntoView({block:'nearest',inline:'nearest'});
   }
   onSelect?.(id);
  }
  places.forEach((place,index)=>{
   const id='qt-location-'+place.id;
   const panel=e('section',undefined,'qt-location-panel'),button=btn('',()=>select(place.id),'qt-location-tab');
   button.id=id+'-tab';button.setAttribute('role','tab');button.setAttribute('aria-controls',id);
   panel.id=id;panel.dataset.locationId=place.id;panel.setAttribute('role','tabpanel');
   panel.setAttribute('aria-labelledby',button.id);
   function caption(){
    const site=placeDescription(place);
    const title='장소 '+(index+1)+(site?' · '+site:'');
    button.textContent=title;button.title=title;
   }
   button.onkeydown=event=>{
    const next={ArrowLeft:(index+places.length-1)%places.length,ArrowRight:(index+1)%places.length,
     Home:0,End:places.length-1}[event.key];
    if(next===undefined)return;
    event.preventDefault();
    select(places[next].id,true);
   };
   caption();panel.addEventListener('input',caption);panel.addEventListener('change',caption);
   render(panel,place,index);
   entries.push({id:place.id,panel,button});
   tabs.append(button);root.append(panel);
  });
  select(entries.some(entry=>entry.id===initial)?initial:entries[0].id,focus);
  return select;
 }

 function draftError(draft){
  if(!draft.company_id&&!clean(draft.company_name))return {message:'업체를 선택하거나 직접 입력해 주세요.'};
  if(!draft.received||Number.isNaN(Date.parse(draft.received+':00+09:00')))return {message:'수주 접수 날짜와 시간을 확인해 주세요.'};
  if(draft.paper&&!clean(draft.proxy_name))return {message:'대리자명을 입력해 주세요.'};
  for(const [pi,p] of draft.locations.entries()){
   if(draft.frozen.has(p.id))continue;
   const error=message=>({message:'납품 장소 '+(pi+1)+' · '+message,locationId:p.id});
   const completeAddress=p.province&&(p.city||cityOnly.has(p.province));
   if(!isOverseas(p)&&!completeAddress&&!clean(p.site_name))return error('시·군·구 또는 현장명을 입력해 주세요.');
   if(p.due&&!validDate(p.due))return error('납기일을 확인해 주세요.');
   if(!p.due&&p.due_window&&!dueWindowText(p.due_window))return error('납기 월과 시기를 확인해 주세요.');
   for(const [ii,i] of p.items.entries()){
    const productError=message=>error('품목 '+(ii+1)+'의 '+message);
    if(!i.kind)return productError('품목 종류를 선택해 주세요.');
    if(i.kind==='other'&&!clean(i.name))return productError('품목명을 입력해 주세요.');
    if(clean(i.qty)&&(!/^[1-9]\d{0,8}$/.test(clean(i.qty))))return productError('수량은 1 이상의 정수로 입력해 주세요.');
    if(hasFilterOptions(i.kind)&&clean(i.detail.damper_qty)&&!/^[1-9]\d{0,8}$/.test(clean(i.detail.damper_qty)))
     return productError('댐퍼 대당 개수는 1 이상의 정수로 입력해 주세요.');
    if(i.material==='steel'&&i.paint_color==='custom'&&!clean(i.custom_color))return productError('지정 색상을 입력해 주세요.');
    if(i.kind==='hepa_box'&&isSteelMesh(i.detail.mesh_material)&&i.detail.mesh_paint_color==='custom'&&!clean(i.detail.mesh_custom_color))
     return productError('펀칭망 지정 색상을 입력해 주세요.');
   }
  }
  return null;
 }

 function payloadOf(draft){
  const locations=draft.locations.map(p=>draft.frozen.get(p.id)??({
   ...p,site_name:clean(p.site_name),contact_name:clean(p.contact_name),contact_phone:clean(p.contact_phone),
   note:clean(p.note),due_planned:Boolean(p.due&&p.due_planned),due_window:p.due?undefined:p.due_window,
   items:p.items.map(i=>{
    const item={...i,name:clean(i.name),qty:clean(i.qty)?Number(i.qty):null,note:clean(i.note)};
    if(item.material!=='steel'){item.paint_color='';item.custom_color='';}
    else item.custom_color=item.paint_color==='custom'?clean(item.custom_color):'';
    const include=item.kind==='hepa_box'?[...filterDetailKeys,'mesh_material']:item.kind==='bfu'?filterDetailKeys:
     ['air_shower','pass_box'].includes(item.kind)?
      ['outer_w','outer_d','outer_h','inner_w','inner_d','inner_h','door_operation','door_style',
       ...(item.kind==='air_shower'?['occupants','door_direction','dimension_basis','entry_w','entry_h']:[])]:[];
    item.detail=Object.fromEntries(include.filter(k=>clean(i.detail[k])).map(k=>[k,clean(i.detail[k])]));
    if(item.kind==='hepa_box'&&isSteelMesh(item.detail.mesh_material)&&i.detail.mesh_paint_color){
     item.detail.mesh_paint_color=i.detail.mesh_paint_color;
     if(i.detail.mesh_paint_color==='custom')item.detail.mesh_custom_color=clean(i.detail.mesh_custom_color);
    }
    return item;
   })
  }));
  return {locations};
 }

 async function quoteForm(existing=null,locationId=null){
  if(!allowed()||(existing&&!representative()))return;
  const receiptTime=existing?.received_at??new Date().toISOString();
  const initialReceipt=localDateTime(receiptTime);
  const paper=!representative(),d=dialog(existing?'수주 체크리스트 수정':paper?'종이 체크리스트 대리 기록':'새 수주 체크');
  d.classList.add('qt-dialog','qt-form');
  d.classList.toggle('qt-intake-form',!paper);
  d.classList.toggle('qt-new-intake',!paper&&!existing);
  const showReceipt=receiptHeading(d,initialReceipt);
  const message=status('거래처 목록을 불러오는 중…');
  d.append(message);
  let companies;
  try{companies=await canCall(companyPath+'?select=id,name&order=sort_order.asc,name.asc&limit=1000');}
  catch{message.textContent='거래처 목록을 불러오지 못했습니다.';d.append(btn('닫기',()=>d.close()));return;}
  if(!dialogActive(d))return;
  const orders=new Map((existing?.orders||[]).map(order=>[order.location_id,order]));
  const headerLocked=[...orders.values()].some(order=>order.status==='confirmed');
  const frozen=new Map((existing?.payload.locations||[])
   .filter(p=>['confirmed','discarded'].includes(orders.get(p.id)?.status)).map(p=>[p.id,p]));
  const draft={
   id:existing?.id||crypto.randomUUID(),rev:existing?.rev||null,paper,proxy_name:'',
   company_id:existing?.company_id||'',company_name:existing?.company_name||'',
   received:initialReceipt,locations:existing?structuredClone(existing.payload.locations):[freshPlace()],frozen
  };
  const stagedPhotos=new Map(),powerByPlace=new WeakMap();
  let models;
  const loadModels=()=>models??=canCall(standardModelPath+'?select=code,name,kind,detail,spec&order=kind.asc,code.asc').catch(error=>{
   models=null;
   throw error;
  });
  for(const place of draft.locations){
   if(frozen.has(place.id))continue;
   for(const item of place.items){
    item.detail=item.detail||{};
    item.override=item.override||{};
    if(airStandard(item))item.name=withoutAirModelCode(item.name);
    if(!item.override.install&&place.install)item.override.install=place.install;
   }
   delete place.install;
  }
  const common=e('div',undefined,'qt-quick-stack'),placeList=e('div',undefined,'qt-places'),direct=e('div',undefined,'qt-manual');
  if(draft.company_id&&!companies.some(c=>c.id===draft.company_id))
   companies.push({id:draft.company_id,name:draft.company_name});
  const choice={value:draft.company_id||(draft.company_name?'direct':'')};
  const companyOptions=companies.map(c=>[c.id,c.name]);
  const manualName=textField(direct,'업체명 직접 입력',draft,'company_name');
  if(draft.company_id)manualName.value='';
  direct.hidden=choice.value!=='direct';
  const company=quickChoice(common,'업체명',choice,'value',
   [...companyOptions.slice(0,4),['direct','직접 입력']],{
    empty:null,more:companyOptions.slice(4),
    change:value=>{
     const found=companies.find(c=>c.id===value);
     draft.company_id=found?.id||'';
     draft.company_name=found?.name||manualName.value;
     direct.hidden=value!=='direct';
     if(!direct.hidden)manualName.focus();
    }
   });
  company.classList.add('qt-intake-company');
  common.append(direct);
  const receipt=paper?common:disclosure('접수 일시 수정');
  const received=textField(receipt,'수주 접수 일시 (한국 시간)',draft,'received',{type:'datetime-local'});
  received.addEventListener('input',()=>showReceipt(received.value));
  if(headerLocked)company.disabled=manualName.disabled=received.disabled=true;
  if(paper)textField(common,'대리자명',draft,'proxy_name',{maxlength:70,placeholder:'종이 체크리스트를 입력한 직원 이름'});
  const fields=append(e('div'),common,placeList);
  if(!paper&&!headerLocked)fields.append(receipt);
  let activeLocation=locationId,selectLocation;
  function drawPlaces(focus=false){
   const visibleLocations=draft.locations.filter(place=>!orders.get(place.id)?.archived_at);
   selectLocation=locationPanels(placeList,visibleLocations,(panel,place,i)=>{
    const order=orders.get(place.id);
    if(frozen.has(place.id)){
     documentPlace(panel,place,i,order.status);
     return;
    }
    const remove=visibleLocations.length>1&&order?.status!=='held'?()=>{
     draft.locations=draft.locations.filter(x=>x!==place);
     const remaining=visibleLocations.filter(x=>x!==place);
     activeLocation=remaining[Math.min(i,remaining.length-1)].id;
     drawPlaces(true);
    }:null;
    placeFields(panel,place,i,remove,draft.id,stagedPhotos,powerByPlace,loadModels);
   },{
    initial:activeLocation,focus,onSelect:id=>{activeLocation=id;},
    add:()=>{
     const place=freshPlace();
     draft.locations.push(place);
     activeLocation=place.id;
     drawPlaces(true);
    }
   });
  }
  drawPlaces();
  let saving=false,quoteSaveAttempted=false;
  const uploadedPaths=()=>[...stagedPhotos.entries()].filter(([,photo])=>photo.uploaded).map(([path])=>path);
  function discardStaged(){if(!quoteSaveAttempted)void discardUnusedAttachments(photoBucket,uploadedPaths());}
  d.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  d.addEventListener('close',discardStaged,{once:true});
  const cancel=btn('취소',()=>{
   if(saving)return;
   if(existing){discardStaged();return quoteDocument(existing.id,activeLocation);}
   d.close();
  });
  const save=btn('저장하고 수주요청서 보기',async()=>{
   if(save.disabled)return;
   const invalidSpec=d.querySelector('.qt-occupant-entry:invalid,.qt-air-dimension-entry:invalid');
   if(invalidSpec){
    selectLocation(invalidSpec.closest('.qt-location-panel')?.dataset.locationId);
    invalidSpec.closest('details').open=true;
    invalidSpec.reportValidity();
    return;
   }
   const invalid=draftError(draft);
   if(invalid){
    selectLocation(invalid.locationId,Boolean(invalid.locationId));
    message.textContent=invalid.message;
    return;
   }
   const payload=payloadOf(draft),retainedPaths=new Set(photoPaths(payload));
   const uploads=[...retainedPaths].filter(path=>stagedPhotos.has(path)&&!stagedPhotos.get(path).uploaded);
   saving=save.disabled=cancel.disabled=fields.inert=true;
   try{
    try{
     for(const [index,path] of uploads.entries()){
      const photo=stagedPhotos.get(path);
      message.textContent='도면 참고 사진을 올리는 중… ('+(index+1)+'/'+uploads.length+')';
      await uploadAttachment(photoBucket,path,photo.file);
      photo.uploaded=true;
     }
    }catch{message.textContent='도면 참고 사진을 저장하지 못했어요. 사진과 연결 상태를 확인한 뒤 다시 저장해 주세요.';return;}
    message.textContent='수주요청서를 저장하는 중…';
    quoteSaveAttempted=true;
    const result=await canCall(rpc+'workmemo_save_quote',{
     p_id:draft.id,p_rev:draft.rev,p_company_id:draft.company_id||null,
     p_company_name:draft.company_name,p_received_at:draft.received===initialReceipt?receiptTime:draft.received+':00+09:00',
     p_proxy_name:draft.proxy_name,p_data:payload
    });
    if(result.result==='saved'){
     const usedOrUploaded=new Set([...photoPaths(existing?.payload),...uploadedPaths()]);
     void discardUnusedAttachments(photoBucket,[...usedOrUploaded].filter(path=>!retainedPaths.has(path)));
     if(dialogActive(d))await quoteDocument(result.id,activeLocation);
     if(pageRoot?.isConnected)await readList();
    }else{
     message.textContent=result.result==='conflict'?'다른 화면에서 먼저 저장했습니다. 입력 내용을 확인한 뒤 목록에서 다시 열어 주세요.':
      '업체, 접수 일시, 납품 장소와 품목을 확인해 주세요.';
    }
   }catch{message.textContent='저장을 확인하지 못했습니다. 같은 화면에서 다시 눌러 확인해 주세요.';}
   finally{saving=save.disabled=cancel.disabled=fields.inert=false;}
  },'primary');
  message.textContent='';
  d.append(fields,
   append(e('div',undefined,'qt-save-bar'),
    append(e('div',undefined,'ws-actions'),save,cancel),
    message));
 }

 function materialText(item){
  const name=label(material,item.material)||'미확인';
  if(item.material!=='steel')return name;
  const color=item.paint_color==='custom'?item.custom_color:label(paint,item.paint_color);
  return [name,color].filter(Boolean).join(' · ');
 }

 function specifications(item){
  const x=item.detail||{},parts=[];
  const occupants=occupantCounts(x);
  if(occupants.length)parts.push('사용 인원 '+occupants.map(n=>n+'명').join(' · '));
  const airShower=item.kind==='air_shower',basis=airShower?label(dimensionBases,x.dimension_basis):'';
  if(basis)parts.push('우선 설계 기준 · '+basis);
  for(const [key,title,axes] of airShower?[...dimensions,openingDimensions]:dimensions){
   const sizes=axes.map(([axis])=>x[key+'_'+axis]);
   if(sizes.some(Boolean))parts.push(title+' '+sizes.map(v=>v||'미확인').join(' × ')+' mm');
  }
  const style=label(doorStyle,x.door_style)||label(doorStyle,doorStyleByOperation.get(x.door_operation));
  const door=[label(doorOperation,x.door_operation),style,label(doorDirection,x.door_direction)].filter(Boolean);
  if(door.length)parts.push('도어 '+door.join(' · '));
  const delivery=label(filterDelivery,x.filter_delivery);
  if(delivery)parts.push([delivery,x.filter_size?'장착 규격 '+x.filter_size:''].filter(Boolean).join(' · '));
  else if(x.filter_size)parts.push('필터 '+x.filter_size);
  if(x.damper_size||x.damper_qty)parts.push(['댐퍼'+(x.damper_size?' '+x.damper_size:''),
   x.damper_qty?'대당 '+x.damper_qty+'개':''].filter(Boolean).join(' · '));
  if(x.mesh_material){
   const color=x.mesh_paint_color==='custom'?clean(x.mesh_custom_color):label(paint,x.mesh_paint_color);
   const description=isSteelMesh(x.mesh_material)?
    (x.mesh_paint_color==='none'?'도장 없음':'도장색상 '+(color||'미확인')):'';
   parts.push(['펀칭망 '+x.mesh_material,description].filter(Boolean).join(' · '));
  }
  if(item.spec)parts.push(item.spec);
  if(item.note)parts.push(item.note);
  return parts.join('\n');
 }

 function documentPlace(doc,p,index,state){
  const card=e('section',undefined,'qt-document-place'),terms=e('dl',undefined,'qt-facts');
  const heading=append(e('div',undefined,'qt-heading'),e('h3','납품 장소 '+(index+1)+' · '+placeName(p,index)));
  if(state)heading.append(orderBadge(state));
  card.append(heading);
  for(const [k,v] of [
   ['납품 구분',label(deliveryScopes,p.delivery_scope)],['주소',addressText(p)],['납기일',dueText(p)],
   ['전기사양',electricalText(p)||'미확인'],
   ['현장 담당',[p.contact_name,p.contact_phone].filter(Boolean).join(' · ')],
   ['장소 비고',p.note]
  ])if(v)terms.append(e('dt',k),e('dd',v));
  card.append(terms,table(['품목','사양·비고','재질·도장','설치 방식','별도 전원','수량'],p.items.map((i,itemIndex)=>[
   append(e('div'),e('strong',itemNumber(itemIndex),'qt-document-item-number'),e('span',itemName(i))),
   e('span',specifications(i)||'미확인','qt-preline'),materialText(i),
   installText(i.override?.install||p.install)||'미확인',electricalText(i.override||{})||'장소 조건',
   i.qty??'미확인'
  ]),'qt-document-table'));
  const references=referenceSection(p);
  if(references)card.append(references);
  doc.append(card);
  return card;
 }

 function referenceSection(p){
  const references=p.items.flatMap((item,itemIndex)=>{
   const photos=photoList(item);
   return photos?[append(e('div',undefined,'qt-photo-document-item'),e('strong',itemNumber(itemIndex)+' · '+itemName(item)),photos)]:[];
  });
  return references.length?append(e('section',undefined,'qt-photo-section'),e('h4','도면 참고 사진'),...references):null;
 }

 function productionFromQuote(order){
  const s=order.snapshot,p=s.location,period=dueWindowText(p.due_window);
  return {
   request_date:localDateTime(order.confirmed_at).slice(0,10),salesperson:'',company_name:clean(s.company_name),site_name:clean(p.site_name),
   contact_name:clean(p.contact_name),contact_position:'',contact_phone:clean(p.contact_phone),delivery_scope:p.delivery_scope||'domestic',
   address:addressText(p),due:p.due||'',due_note:period?period+' (예정)':'',due_planned:Boolean(p.due_planned||(!p.due&&period)),
   phase:p.phase||'',voltage:p.voltage||'',frequency:p.frequency||'',power_note:'',note:clean(p.note),
   items:p.items.map(item=>({
    id:item.id,kind:item.kind,product:itemName(item),qty:item.qty??null,unit:'EA',material:label(material,item.material),
    color:item.material==='steel'?(item.paint_color==='custom'?clean(item.custom_color):label(paint,item.paint_color)):'',
    install:item.override?.install||p.install||'',door_direction:item.kind==='air_shower'?clean(item.detail?.door_direction):'',
    phase:item.override?.phase||'',voltage:item.override?.voltage||'',frequency:item.override?.frequency||'',
    spec:specifications({...item,note:'',detail:{...item.detail,door_direction:''}}),note:clean(item.note)
   }))
  };
 }

 function draftDocument(id,locationId,confirmedProjectNo=''){
  return productionRequests.open(id,locationId,{confirmedProjectNo});
 }
 function productionState(order){
  const record=Array.isArray(order.production)?order.production[0]:order.production;
  if(!record?.edition)return '사무실 보완 대기';
  return record.rev===record.released_rev?'보완 완료':'개정 보완 중';
 }
 function productionButtonText(order){
  return productionState(order)==='사무실 보완 대기'?'생산요청서 초안 보기':'생산요청서 보기';
 }

 function confirmationSummary(place,index){
  const summary=e('section',undefined,'qt-review-summary'),facts=e('dl',undefined,'qt-facts'),items=e('ul',undefined,'qt-review-items');
  summary.append(e('h2','납품 장소 '+(index+1)+' · '+placeName(place,index)));
  for(const [title,value] of [
   ['납품 구분',label(deliveryScopes,place.delivery_scope)],['주소',place.site_name?addressText(place):''],['납기일',dueText(place)],
   ['전기사양',electricalText(place)||'미확인'],['장소 비고',place.note]
  ])if(value)facts.append(e('dt',title),e('dd',value));
  for(const item of place.items){
   const conditions=['재질 '+materialText(item),'설치 '+(installText(item.override?.install||place.install)||'미확인')];
   const power=electricalText(item.override||{});
   if(power)conditions.push('별도 전원 '+power);
   const line=append(e('li'),append(e('div',undefined,'qt-review-item-head'),e('strong',itemName(item)),
    e('span',item.qty==null?'수량 미확인':item.qty+'개')),e('p',conditions.join(' · ')));
   const specs=specifications(item);
   if(specs)line.append(e('p',specs,'qt-preline'));
   const photos=photoList(item);
   if(photos)line.append(append(e('div',undefined,'qt-photo-section'),e('strong','도면 참고 사진'),photos));
   items.append(line);
  }
  summary.append(facts,items);
  return summary;
 }

 async function openDecision(id,action,{quote,locationId,filter='all'}={}){
  if(!representative())return;
  const d=dialog(decisionLabels[action]);d.classList.add('qt-dialog');
  const heading=d.firstElementChild,content=e('div',undefined,'qt-decision');
  const goBack=()=>locationId?quoteDocument(id,locationId):d.close();
  const closeLabel=locationId?'수주요청서로 돌아가기':'목록으로 돌아가기';
  let saving=false;
  d.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  d.append(content);
  if(!quote){
   content.append(status('납품 장소를 불러오는 중…'),btn(closeLabel,goBack));
   try{
    [quote]=await readQuote(id);
    if(!quote)throw Error('Quote not found');
   }catch{
    content.replaceChildren(status('수주요청서를 불러오지 못했습니다.'),btn(closeLabel,goBack));
    return;
   }
  }
  if(!dialogActive(d))return;
  const confirm=action==='confirm';
  const orders=new Map((quote.orders||[]).map(order=>[order.location_id,order]));
  const targets=quote.payload.locations.map((place,index)=>({place,index,order:orders.get(place.id)})).filter(({place,order})=>{
   const state=order?.status||'pending';
   return !order?.archived_at&&(confirm||!locationId||place.id===locationId)&&(filter==='all'||filter===state)&&availableDecisions[state].includes(action);
  });
  if(!targets.length){
   content.replaceChildren(status('이 상태로 변경할 수 있는 납품 장소가 없습니다.'),btn(closeLabel,goBack));
   return;
  }

  const draft={location:targets.length===1?targets[0].place.id:'',note:''};
  const initiallySelected=targets.find(({place})=>place.id===locationId)?.place.id||draft.location;
  const selected=new Set(initiallySelected?[initiallySelected]:[]);
  const quoteLabel=()=>e('p',quote.quote_number+' · '+quote.company_name,'qt-decision-context');
  const locationLabel=(place,index)=>'장소 '+(index+1)+' · '+placeName(place,index);
  function enter(){
   heading.textContent=decisionLabels[action];
   content.replaceChildren(quoteLabel());
   if(targets.length===1)content.append(e('p',locationLabel(targets[0].place,targets[0].index)));
   else if(confirm){
    const group=append(e('fieldset',undefined,'qt-choice-group'),e('legend','납품 장소'));
    const row=e('div',undefined,'qt-choice-row');
    for(const {place,index} of targets){
     row.append(choiceTile('checkbox',place.id,locationLabel(place,index),selected.has(place.id),control=>{
      if(control.checked)selected.add(place.id);else selected.delete(place.id);
     }));
    }
    content.append(append(group,e('p','발주를 확정할 장소를 모두 선택해 주세요.'),row));
   }else quickChoice(content,'납품 장소',draft,'location',
    targets.map(({place,index})=>[place.id,locationLabel(place,index)]),{empty:null});
   textField(content,'메모 (선택)',draft,'note',{type:'textarea',maxlength:500});
   const message=status();
   const next=btn(confirm?'발주 요약 보기':'반영 내용 확인',()=>{
    const selection=targets.filter(({place})=>confirm?selected.has(place.id):place.id===draft.location);
    if(!selection.length){message.textContent='처리할 납품 장소를 선택해 주세요.';return;}
    review(selection,clean(draft.note));
   },'primary');
   content.append(append(e('div',undefined,'qt-actions ws-actions'),next,btn(closeLabel,goBack)),message);
   d.scrollTop=0;
  }
  function showConfirmed(selection,locations){
   const numbers=new Map(locations.map(row=>[row.location_id,row.project_no]));
   if(selection.some(({place})=>!numbers.get(place.id)))throw Error('Missing confirmed project number');
   heading.textContent='발주 확정 완료';
   content.replaceChildren(quoteLabel(),e('p',selection.length+'곳의 발주를 확정했습니다.'));
   for(const {place,index} of selection){
    content.append(append(e('section',undefined,'qt-review-summary'),e('h2',locationLabel(place,index)),
     e('p','프로젝트번호 '+numbers.get(place.id)),btn('생산요청서 초안 보기',()=>draftDocument(id,place.id))));
   }
   const actions=append(e('div',undefined,'qt-actions ws-actions'),btn(closeLabel,goBack));
   if(!locationId)actions.prepend(btn('수주요청서 보기',()=>quoteDocument(id,selection[0].place.id)));
   content.append(actions);
   d.scrollTop=0;
   heading.focus({preventScroll:true});
  }
  function review(selection,note){
   const {place,index,order}=selection[0],message=status();
   const multiple=selection.length>1;
   const commonFields={p_quote_id:id,p_quote_rev:quote.rev,p_note:note};
   const requestBody=multiple?{...commonFields,p_targets:selection.map(({place,order})=>({
    location_id:place.id,order_rev:order?.rev||null,event_id:crypto.randomUUID()
   }))}:{...commonFields,p_event_id:crypto.randomUUID(),p_location_id:place.id,p_order_rev:order?.rev||null,p_action:action};
   heading.textContent=action==='reopen'?'검토로 되돌리기 확인':decisionLabels[action]+' 검토';
   content.replaceChildren(quoteLabel());
   if(confirm){
    content.append(e('p','발주 확정 전에 아래 내용을 확인해 주세요.'),
     ...selection.map(({place,index})=>confirmationSummary(place,index)),
     e('p',multiple?'확정하면 선택한 '+selection.length+'곳에 프로젝트 번호와 생산요청서 초안이 각각 생성됩니다.':
      '확정하면 이 납품 장소의 프로젝트 번호와 생산요청서 초안이 생성됩니다.'));
   }else{
    const explanation={hold:'이 납품 장소를 보류로 반영합니다.',discard:'이 납품 장소를 폐기 이력에 보관합니다.',
     reopen:'이 납품 장소를 다시 검토 중으로 돌립니다.'};
    content.append(e('p',locationLabel(place,index)),e('p',explanation[action]));
   }
   if(note)content.append(append(e('div',undefined,'qt-decision-note'),e('strong',multiple?'공통 메모':'메모'),e('p',note,'qt-preline')));
   const previous=btn('이전',enter);
   const refresh=btn('최신 수주요청서 보기',()=>quoteDocument(id,place.id));
   refresh.hidden=true;
   let stale=false;
   const finalLabel=multiple?selection.length+'곳 발주 확정':confirm?'확인하고 발주 확정':action==='reopen'?'검토 중으로 되돌리기':decisionLabels[action]+' 반영';
   const save=btn(finalLabel,async()=>{
    if(saving||stale)return;
    saving=save.disabled=previous.disabled=true;
    message.textContent='저장하는 중…';
    try{
     const result=await canCall(rpc+(multiple?'workmemo_confirm_quote_locations':'workmemo_decide_quote_location'),requestBody);
     if(result.result==='saved'){
      if(dialogActive(d)){
       if(multiple)showConfirmed(selection,result.locations);
       else if(confirm)await draftDocument(id,place.id,result.project_no);
       else await goBack();
      }
      await readList();
     }else if(['conflict','invalid_transition','not_found'].includes(result.result)){
      stale=true;refresh.hidden=false;
      message.textContent='수주 내용이나 발주 상태가 바뀌었어요. 최신 내용을 다시 확인해 주세요.';
     }else{
      message.textContent=result.result==='sequence_unavailable'?'프로젝트 번호를 부여할 수 없습니다. 관리자에게 알려 주세요.':'저장할 내용을 확인해 주세요.';
     }
    }catch{message.textContent='저장을 확인하지 못했습니다. 같은 화면에서 다시 눌러 확인해 주세요.';}
    finally{saving=previous.disabled=false;save.disabled=stale;}
   },'primary');
   content.append(append(e('div',undefined,'qt-actions ws-actions'),save,previous,refresh),message);
   d.scrollTop=0;
   heading.tabIndex=-1;
   heading.focus({preventScroll:true});
  }
  enter();
 }

 function locationOrderActions(card,quote,place,index,order){
  if(order?.archived_at)return;
  const state=order?.status||'pending',actions=e('div',undefined,'qt-actions ws-actions');
  if(state==='confirmed'){
   card.append(e('small','수주번호 '+quote.quote_number+' · 프로젝트번호 '+order.project_no,'qt-doc-ref'));
   actions.append(btn(productionButtonText(order),()=>draftDocument(quote.id,place.id),'primary'));
  }else if(representative()){
   for(const action of availableDecisions[state])actions.append(btn(decisionLabels[action],
    ()=>openDecision(quote.id,action,{quote,locationId:place.id}),action==='confirm'?'primary':''));
  }
  if(actions.childElementCount)card.append(actions);
 }

 function orderHistory(events){
  const box=e('details',undefined,'qt-order-history');
  box.append(e('summary','발주 상태 이력'));
  if(events.length>100)box.append(e('p','최근 100건을 표시합니다.'));
  const entries=e('ol');
  for(const event of events.slice(0,100)){
   const item=append(e('li'),e('strong',event.location_label+' · '+decisionLabels[event.action]),
    e('small',event.actor_name+' · '+changedAtText(event.decided_at)));
   if(event.note)item.append(e('p',event.note,'qt-preline'));
   entries.append(item);
  }
  box.append(entries);
  return box;
 }

 const drawingRevision=drawing=>'Rev '+String(drawing.revision).padStart(2,'0');
 const drawingItemKey=(placeId,itemId)=>placeId+'/'+itemId;
 const officeDrawingTasks={requested:'pending',review_pending:'done',changes_requested:'pending',send_requested:'pending',sent:'done'};
 const representativeDrawingTasks={requested:'sent',review_pending:'pending',changes_requested:'done',send_requested:'done',sent:'done'};
 function drawingBadge(state,suffix='',inactive=false){
  const task=(office()?officeDrawingTasks:representativeDrawingTasks)[state];
  const title=(task==='sent'?'검토도면 요청 보냄':office()&&state==='send_requested'?officeMailRequest:drawingStates[state])+suffix;
  const badge=taskBadge(inactive&&task==='pending'?'closed':task,title);
  badge.classList.add('qt-drawing-badge');
  return badge;
 }

 async function readDrawingRows(query){
  const rows=[],limit=200;
  for(let offset=0;;offset+=limit){
   const page=await canCall(query+'&limit='+limit+'&offset='+offset);
   if(!Array.isArray(page))throw Error('Drawing list unavailable');
   rows.push(...page);
   if(page.length<limit)return rows;
  }
 }
 function readQuoteDrawings(id){
  const select='id,location_id,item_id,item_label,revision,rev,status,pdf_name,dwg_name,pdf_path,dwg_path,'+
   'events:workmemo_quote_drawing_events(id,action,note,actor_name,actor_role,recorded_at)';
  return readDrawingRows(drawingPath+'?select='+select+'&quote_id=eq.'+encodeURIComponent(id)+
   '&order=revision.desc,id.desc&events.order=recorded_at.desc,id.desc');
 }
 function readDrawingRequests(id){
  const select='id,location_id,item_id,item_label,direction,note,source_files,requested_by_name,requested_at,fulfilled_drawing_id';
  return readDrawingRows(drawingRequestPath+'?select='+select+'&quote_id=eq.'+encodeURIComponent(id)+'&order=requested_at.desc,id.desc');
 }
 function rowsByItem(rows){
  const groups=new Map();
  for(const row of rows||[]){
   const key=drawingItemKey(row.location_id,row.item_id);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(row);
  }
  return groups;
 }

 function drawingSourceFile(file){
  const type=drawingSourceTypes[file.path.split('.').at(-1)];
  if(type?.startsWith('image/'))return photoView(file,null,null,drawingSourceBucket);
  const message=status();
  const download=btn('원본 다운로드',async()=>{
   download.disabled=true;
   message.textContent='파일을 불러오는 중…';
   try{
    const response=await storageRequest('authenticated/'+storageObject(drawingSourceBucket,file.path));
    if(!response.ok)throw Error('Source file unavailable');
    downloadAttachment(await response.blob(),file.name);
    message.textContent='';
   }catch{message.textContent='파일을 내려받지 못했어요. 다시 시도해 주세요.';}
   finally{download.disabled=false;}
  });
  return append(e('div',undefined,'qt-source-file'),e('span',file.name),download,message);
 }

 function drawingRequestRecord(row,inactive=false){
  const record=append(e('section',undefined,'qt-drawing-request-record'),
   append(e('div',undefined,'qt-drawing-request-meta'),e('strong',label(drawingDirections,row.direction)),
    row.fulfilled_drawing_id?taskBadge(representative()?'sent':'done','수주도면 등록됨'):
     inactive?taskBadge('closed','이전 요청'):drawingBadge('requested')),
   e('small',row.requested_by_name+' · '+changedAtText(row.requested_at)));
  if(row.note)record.append(e('p',row.note,'qt-preline'));
  if(row.source_files.length)record.append(append(e('div',undefined,'qt-photo-list'),...row.source_files.map(drawingSourceFile)));
  return record;
 }

 function drawingRequestForm(quote,place,item,previous,scrollTop){
  const d=dialog('검토도면 요청'),fields=e('div',undefined,'qt-quick-stack'),message=status();
  d.classList.add('qt-dialog','qt-form');
  const id=crypto.randomUUID(),draft={direction:previous?.direction||'',note:previous?.note||''};
  const files=new Map(),fileList=e('div',undefined,'qt-photo-list');
  const back=()=>quoteDocument(quote.id,place.id,scrollTop);
  let saving=false,submitting=false,stale=false,registered=false;
  const discard=()=>{if(!submitting&&!registered)void discardUnusedAttachments(drawingSourceBucket,[...files.keys()]);};
  d.append(e('p',placeDescription(place)||'납품 장소'),e('h2',itemName(item)),fields);
  quickChoice(fields,'도면 작성 방식',draft,'direction',drawingDirections,{empty:null});
  textField(fields,'작업 메모 (선택)',draft,'note',{type:'textarea',maxlength:2000,
   placeholder:'예: 외측 치수 유지, 도어는 피엔디 기본 방식으로 변경'});
  const picker=input(fields,'원본 이미지·파일 (선택)','','file');
  picker.accept='.jpeg,'+Object.keys(drawingSourceTypes).map(ext=>'.'+ext).join(',');
  picker.multiple=true;
  fields.append(e('small','이미지, PDF, DWG, DXF · 파일당 50MB'),fileList);
  function showFiles(){
   fileList.replaceChildren(...[...files.entries()].map(([path,source])=>
    append(e('div',undefined,'qt-source-file'),e('span',source.name),btn('파일 제외',()=>{
     files.delete(path);
     void discardUnusedAttachments(drawingSourceBucket,[path]);
     showFiles();
    },'qt-plain'))));
  }
  picker.onchange=()=>{
   const problems=new Set();
   for(const file of picker.files){
    const ext=file.name.split('.').at(-1).toLowerCase().replace(/^jpeg$/,'jpg');
    if(!Object.hasOwn(drawingSourceTypes,ext)){problems.add('이미지, PDF, DWG 또는 DXF를 선택해 주세요.');continue;}
    if(!file.size||file.size>attachmentLimit){problems.add('내용이 있는 파일을 파일당 50MB까지 첨부할 수 있어요.');continue;}
    const path=[quote.id,place.id,item.id,id,crypto.randomUUID()+'.'+ext].join('/');
    files.set(path,{name:attachmentName(file.name,'검토도면 원본.'+ext),file:file.slice(0,file.size,drawingSourceTypes[ext]),uploaded:false});
   }
   picker.value='';message.textContent=[...problems].join(' ');showFiles();
  };
  const cancel=btn('수주요청서로 돌아가기',()=>{discard();void back();});
  d.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  d.addEventListener('close',discard,{once:true});
  const save=btn('검토도면 요청 저장',async()=>{
   if(save.disabled)return;
   if(!draft.direction){message.textContent='도면 작성 방식을 선택해 주세요.';return;}
   saving=save.disabled=cancel.disabled=fields.inert=true;
   try{
    for(const [path,source] of files){
     if(source.uploaded)continue;
     message.textContent=source.name+' 파일을 올리는 중…';
     await uploadAttachment(drawingSourceBucket,path,source.file);
     source.uploaded=true;
    }
    message.textContent='검토도면 요청을 저장하는 중…';
    submitting=true;
    const result=await canCall(rpc+'workmemo_request_quote_drawing',{
     p_id:id,p_quote_id:quote.id,p_quote_rev:quote.rev,p_location_id:place.id,p_item_id:item.id,
     p_previous_id:previous?.id??null,p_direction:draft.direction,p_note:clean(draft.note),
     p_source_files:[...files].map(([path,source])=>({path,name:source.name}))
    });
    submitting=false;
    if(result.result==='saved'){
     registered=true;
     if(dialogActive(d))await back();
     if(pageRoot?.isConnected)await readList();
     return;
    }
    if(['conflict','target_changed','locked'].includes(result.result)){
     stale=true;discard();
     message.textContent=result.result==='locked'?'이미 확정 또는 폐기된 납품 장소예요. 수주요청서에서 확인해 주세요.':
      '수주이나 도면 요청이 바뀌었어요. 수주요청서에서 최신 내용을 확인해 주세요.';
    }else{
     if(result.result==='missing_files')for(const source of files.values())source.uploaded=false;
     message.textContent='작업 지시와 첨부 파일을 확인한 뒤 다시 저장해 주세요.';
    }
   }catch{message.textContent=submitting?'요청 저장을 확인하지 못했어요. 저장 버튼을 다시 눌러 주세요.':
    '원본 파일을 올리지 못했어요. 연결 상태를 확인한 뒤 다시 저장해 주세요.';}
   finally{saving=cancel.disabled=false;save.disabled=stale||registered;fields.inert=submitting||stale||registered;}
  },'primary');
  d.append(append(e('div',undefined,'qt-actions ws-actions'),save,cancel),message);
 }

 function drawingFiles(drawing){
  const box=e('div',undefined,'qt-drawing-files'),actions=e('div',undefined,'qt-drawing-actions'),message=status();
  async function load(path){
   const response=await storageRequest('authenticated/'+storageObject(drawingBucket,path));
   if(!response.ok)throw Error('Drawing file unavailable');
   return response.blob();
  }
  const pdf=btn('PDF 보기',async()=>{
   if(pdf.disabled)return;
   pdf.disabled=true;
   const tab=window.open('about:blank','_blank');
   message.textContent='PDF를 불러오는 중…';
   try{
    if(tab){tab.opener=null;tab.document.title=drawing.pdf_name;tab.document.body.textContent='수주도면 PDF를 불러오는 중…';}
    const file=await load(drawing.pdf_path),url=URL.createObjectURL(file.slice(0,file.size,'application/pdf'));
    setTimeout(()=>URL.revokeObjectURL(url),300000);
    message.textContent='';
    if(tab&&!tab.closed)tab.location.replace(url);
    else{
     const link=e('a','PDF 새 창에서 열기');
     link.href=url;link.target='_blank';link.rel='noopener';
     message.append(link);
    }
   }catch{
    if(tab&&!tab.closed)tab.close();
    message.textContent='PDF를 불러오지 못했어요. 다시 눌러 주세요.';
   }finally{pdf.disabled=false;}
  });
  const dwg=btn('DWG 다운로드',async()=>{
   if(dwg.disabled)return;
   dwg.disabled=true;
   message.textContent='DWG를 불러오는 중…';
   try{downloadAttachment(await load(drawing.dwg_path),drawing.dwg_name);message.textContent='';}
   catch{message.textContent='DWG를 내려받지 못했어요. 다시 눌러 주세요.';}
   finally{dwg.disabled=false;}
  });
  pdf.setAttribute('title',drawing.pdf_name);
  dwg.setAttribute('title',drawing.dwg_name);
  return append(box,append(actions,pdf,dwg),message);
 }

 function drawingUpload(quote,place,item,latest,drawingRequest,reload){
  const form=disclosure(latest?'수정본 등록':'수주도면 등록');
  const fields=e('div',undefined,'qt-drawing-inputs');
  const pdf=input(fields,'확인용 PDF','','file'),dwg=input(fields,'원본 DWG','','file');
  pdf.accept='.pdf,application/pdf';dwg.accept='.dwg';
  const message=status(),refresh=btn('최신 도면 보기',reload);
  refresh.hidden=true;
  let attempt=null,stale=false;
  function filename(file,extension){
   const stem=clean(file.name.slice(0,-4).replace(/[\x00-\x1f\x7f]/g,''));
   return (Array.from(stem).slice(0,176).join('')||'수주도면')+'.'+extension;
  }
  function clearAttempt(){
   if(attempt&&!attempt.registrationUncertain)void discardUnusedAttachments(drawingBucket,[...attempt.started]);
   attempt=null;
   if(!stale)message.textContent='';
  }
  pdf.onchange=dwg.onchange=clearAttempt;
  const save=btn(latest?'수정본 올리기':'PDF·DWG 올리기',async()=>{
   if(save.disabled)return;
   const pdfFile=pdf.files[0],dwgFile=dwg.files[0];
   if(!pdfFile||!dwgFile){message.textContent='같은 버전의 PDF와 DWG를 모두 선택해 주세요.';return;}
   if(!/\.pdf$/i.test(pdfFile.name)||!/\.dwg$/i.test(dwgFile.name)){
    message.textContent='확인용 PDF와 원본 DWG를 각각 선택해 주세요.';return;
   }
   if([pdfFile,dwgFile].some(file=>!file.size||file.size>attachmentLimit)){
    message.textContent='도면은 파일당 50MB까지 올릴 수 있어요.';return;
   }
   save.disabled=pdf.disabled=dwg.disabled=true;
   let registering=false;
   try{
    if(!attempt){
     if(!(await pdfFile.slice(0,1024).text()).includes('%PDF-')){
      message.textContent='열 수 있는 PDF 파일을 선택해 주세요.';return;
     }
     const id=crypto.randomUUID();
     attempt={id,base:[quote.id,place.id,item.id,id].join('/'),started:new Set(),uploaded:new Set(),registrationUncertain:false};
    }
    for(const [extension,file,type] of [['pdf',pdfFile,'application/pdf'],['dwg',dwgFile,'application/octet-stream']]){
     const path=attempt.base+'.'+extension;
     if(attempt.uploaded.has(path))continue;
     message.textContent=extension.toUpperCase()+' 파일을 올리는 중…';
     attempt.started.add(path);
     await uploadAttachment(drawingBucket,path,file.slice(0,file.size,type));
     attempt.uploaded.add(path);
    }
    message.textContent='수주도면을 등록하는 중…';
    registering=attempt.registrationUncertain=true;
    const result=await canCall(rpc+'workmemo_register_quote_drawing_for_request',{
     p_id:attempt.id,p_quote_id:quote.id,p_location_id:place.id,p_item_id:item.id,p_previous_id:latest?.id??null,
     p_pdf_name:filename(pdfFile,'pdf'),p_dwg_name:filename(dwgFile,'dwg'),p_request_id:drawingRequest?.id??null
    });
    if(result.result==='saved'){await reload();return;}
    attempt.registrationUncertain=false;
    if(['conflict','target_changed','request_changed'].includes(result.result)){
     clearAttempt();stale=true;refresh.hidden=false;
     message.textContent='품목, 도면 버전 또는 작업 지시가 바뀌었어요. 최신 내용을 확인해 주세요.';
    }else{
     attempt.uploaded.clear();
     message.textContent='PDF와 DWG 파일을 확인한 뒤 다시 올려 주세요.';
    }
   }catch{message.textContent=registering?'도면 등록을 확인하지 못했어요. 같은 화면에서 다시 눌러 확인해 주세요.':
    '파일 업로드가 끝나지 않았어요. 선택한 파일을 다시 올려 주세요.';}
   finally{save.disabled=pdf.disabled=dwg.disabled=stale;}
  },'primary');
  form.append(fields,append(e('div',undefined,'qt-drawing-actions'),save,refresh),message);
  return form;
 }

 function drawingDecision(drawing,reload){
  const block=e('div'),actions=e('div',undefined,'qt-drawing-actions'),message=status();
  const memoBox=e('div',undefined,'qt-drawing-memo');
  const memo=input(memoBox,'보완 메모','','textarea',{placeholder:'예: 출구 도어 방향을 반대로 바꿔 주세요.'});
  memo.maxLength=2000;
  memoBox.hidden=true;
  const eventIds=new Map();
  const refresh=btn('최신 도면 보기',reload);
  refresh.hidden=true;
  let saving=false,stale=false;
  async function decide(action,note=''){
   if(saving||stale)return;
   const key=JSON.stringify([action,note]);
   if(!eventIds.has(key))eventIds.set(key,crypto.randomUUID());
   saving=actions.inert=memoBox.inert=true;
   message.textContent='처리 내용을 저장하는 중…';
   try{
    const result=await canCall(rpc+'workmemo_decide_quote_drawing',{
     p_event_id:eventIds.get(key),p_drawing_id:drawing.id,p_rev:drawing.rev,p_action:action,p_note:note
    });
    if(result.result==='saved'){await reload();return;}
    if(['conflict','invalid_transition','target_changed'].includes(result.result)){
     stale=true;refresh.hidden=false;
     message.textContent='최신 도면이나 진행 상태가 바뀌었어요. 최신 내용을 확인해 주세요.';
    }else message.textContent='처리할 내용을 확인해 주세요.';
   }catch{message.textContent='저장을 확인하지 못했어요. 같은 화면에서 다시 눌러 확인해 주세요.';}
   finally{saving=false;actions.inert=memoBox.inert=stale;}
  }
  if(representative()&&drawing.status!=='sent'){
   actions.append(btn(drawingActions.changes_requested,()=>{memoBox.hidden=false;memo.focus();}));
   if(drawing.status!=='send_requested')actions.append(btn(drawingActions.send_requested,()=>decide('send_requested')));
   actions.append(btn(drawingActions.sent,()=>decide('sent')));
  }
  if(office()&&drawing.status==='send_requested')actions.append(btn(drawingActions.sent,()=>decide('sent'),'primary'));
  if(!actions.childElementCount)return null;
  memoBox.append(append(e('div',undefined,'qt-drawing-actions'),btn('보완지시 저장',()=>{
   const note=clean(memo.value);
   if(!note){message.textContent='보완이 필요한 내용을 적어 주세요.';memo.focus();return;}
   return decide('changes_requested',note);
  },'primary'),btn('취소',()=>{memoBox.hidden=true;message.textContent='';})));
  return append(block,actions,memoBox,refresh,message);
 }

 function drawingHistory(drawings,showAllFiles=false){
  const history=disclosure('도면 변동사항');
  drawings.forEach((drawing,index)=>{
   const record=append(e('section',undefined,'qt-drawing-revision'),e('strong',drawingRevision(drawing)),
    drawingBadge(drawing.status,'',index>0||showAllFiles));
   if(index>0||showAllFiles)record.append(drawingFiles(drawing));
   const events=e('ol',undefined,'qt-drawing-events');
   for(const event of drawing.events||[]){
    const method=event.action==='sent'?(event.actor_role==='representative'?' · 대표님 전송':' · 사무실 전송'):'';
    const action=office()&&event.action==='send_requested'?officeMailRequest:drawingActions[event.action];
    const row=append(e('li'),e('span',action+method),
     e('small',event.actor_name+' · '+changedAtText(event.recorded_at)));
    if(event.note)row.append(e('p',event.note,'qt-preline'));
    events.append(row);
   }
   history.append(append(record,events));
  });
  return history;
 }

 function placeDrawings(quote,place,drawings,{requests,state,archived,reload,startRequest}){
  const section=append(e('section',undefined,'qt-place-drawings'),e('h4','품목별 검토·수주도면'));
  for(const [index,item] of place.items.entries()){
   const key=drawingItemKey(place.id,item.id),versions=drawings.get(key)||[],latest=versions[0];
   const itemRequests=requests?.get(key)||[],currentRequest=itemRequests[0];
   const card=append(e('section',undefined,'qt-drawing-item'),e('h5',itemNumber(index)+' · '+itemName(item)));
   card.dataset.drawingItem=item.id;
   if(currentRequest){
    card.append(drawingRequestRecord(currentRequest,state==='discarded'));
    if(itemRequests.length>1)card.append(append(disclosure('이전 검토도면 요청'),...itemRequests.slice(1).map(row=>drawingRequestRecord(row,true))));
   }
   if(requests&&representative()&&['pending','held'].includes(state)){
    card.append(btn(currentRequest?'검토도면 다시 요청':'검토도면 요청',()=>startRequest(place,item,currentRequest),latest?'':'primary'));
   }
   if(latest){
    card.append(append(e('div',undefined,'qt-drawing-meta'),e('strong',drawingRevision(latest)),
     drawingBadge(latest.status,'',state==='discarded')),drawingFiles(latest));
    const current=latest.events?.[0];
    if(current)card.append(e('small',current.actor_name+' · '+changedAtText(current.recorded_at)));
    if(current?.note&&latest.status==='changes_requested')card.append(e('p','보완 메모 · '+current.note,'qt-preline qt-drawing-memo-current'));
    const decision=archived?null:drawingDecision(latest,reload);
    if(decision)card.append(decision);
    card.append(drawingHistory(versions));
   }else card.append(e('p','수주도면 미등록'));
   if(office()&&requests&&!archived)card.append(drawingUpload(quote,place,item,latest,currentRequest,reload));
   section.append(card);
  }
  return section;
 }

 function requestForm(parent,quote,locations,reload){
  const box=e('section',undefined,'qt-request-form'),draft={target:'',field:'',details:''},where=[pair('','수주 공통')];
  locations.forEach((p,pi)=>{
   const title=placeName(p,pi);
   where.push(pair(p.id,(pi+1)+'번 장소 · '+title));
   p.items.forEach((i,ii)=>where.push(pair(p.id+'/'+i.id,(pi+1)+'-'+(ii+1)+' · '+title+' / '+itemName(i))));
  });
  const target=input(box,'보완 대상','','text',{choices:where});
  target.onchange=()=>{draft.target=target.value;};
  textField(box,'보완 항목',draft,'field',{placeholder:'예: 출구 도어 방향',maxlength:100});
  textField(box,'요청 내용',draft,'details',{type:'textarea',placeholder:'어떤 내용을 확인하거나 수정해야 하는지 입력',maxlength:3000});
  const message=status(),requestId=crypto.randomUUID();
  const save=btn('보완 요청 저장',async()=>{
   if(save.disabled)return;
   if(!clean(draft.field)||!clean(draft.details)){message.textContent='보완 항목과 요청 내용을 입력해 주세요.';return;}
   save.disabled=true;
   const [location,product]=draft.target.split('/');
   try{
    const result=await canCall(rpc+'workmemo_add_quote_request',{
     p_id:requestId,p_quote_id:quote.id,p_location_id:location||null,p_product_id:product||null,
     p_field_name:clean(draft.field),p_request_text:clean(draft.details)
    });
    if(result.result==='saved')await reload();
    else message.textContent=result.result==='target_changed'?'납품 장소나 품목이 바뀌었습니다. 문서를 다시 열어 주세요.':'보완 요청을 확인해 주세요.';
   }catch{message.textContent='요청 저장에 실패했습니다. 다시 시도해 주세요.';}
   finally{save.disabled=false;}
  },'primary');
  box.append(save,message);
  parent.append(box);
 }

 async function quoteDocument(id,locationId=null,scrollTop=0,alert=null){
  if(!allowed())return;
  const d=dialog('수주요청서');d.classList.add('qt-dialog','qt-document');
  const wrapper=e('div',undefined,'qt-document-sheet'),message=status('수주요청서를 불러오는 중…');
  d.append(wrapper,message);
  try{
   const [quotes,requests,events,drawingRows,drawingRequestRows]=await Promise.all([
    readQuote(id),
    canCall(requestPath+'?select=*&quote_id=eq.'+encodeURIComponent(id)+'&order=requested_at.desc,id.desc'),
    canCall(orderEventPath+'?select=action,location_label,note,actor_name,decided_at&quote_id=eq.'+encodeURIComponent(id)+
     '&order=decided_at.desc,id.desc&limit=101'),
    readQuoteDrawings(id).catch(()=>null),readDrawingRequests(id).catch(()=>null)
   ]);
   const quote=quotes[0];
   if(!quote)throw Error('Quote not found');
   if(!dialogActive(d))return;
   receiptHeading(d,localDateTime(quote.received_at));
   const meta=append(e('div',undefined,'qt-doc-meta'),e('small','수주번호 '+quote.quote_number),
    e('h2',quote.company_name),
    e('p',(quote.entry_source==='paper'?'종이 대리 입력 · '+quote.proxy_name+' · ':'저장 · ')+changedAtText(quote.recorded_at)));
   if(quote.updated_at!==quote.recorded_at)
    meta.append(e('p','최종 수정 '+changedAtText(quote.updated_at)));
   wrapper.append(meta);
   const orders=new Map((quote.orders||[]).map(order=>[order.location_id,order]));
   const visibleLocations=quote.payload.locations.filter(place=>!orders.get(place.id)?.archived_at);
   const archivedLocation=orders.get(locationId)?.archived_at&&quote.payload.locations.find(place=>place.id===locationId);
   const archivedDocument=Boolean(archivedLocation)||!visibleLocations.length;
   const locations=archivedLocation?[archivedLocation]:archivedDocument?quote.payload.locations:visibleLocations;
   if(archivedDocument)wrapper.append(e('p','목록에서 삭제한 수주 기록','qt-doc-ref'));
   const drawings=rowsByItem(drawingRows),drawingRequests=drawingRequestRows?rowsByItem(drawingRequestRows):null;
   const locationView=e('div',undefined,'qt-places');
   let activeLocation=locationId??locations[0].id;
   const reloadDrawings=async()=>{
    if(dialogActive(d))await quoteDocument(id,activeLocation,d.scrollTop);
    if(pageRoot?.isConnected)await readList();
   };
   const startRequest=(place,item,previous)=>drawingRequestForm(quote,place,item,previous,d.scrollTop);
   wrapper.append(locationView);
   locationPanels(locationView,locations,(panel,p,i)=>{
    const order=orders.get(p.id),state=order?.status||'pending',card=documentPlace(panel,p,i,state);
    if(drawingRows)card.append(placeDrawings(quote,p,drawings,{requests:drawingRequests,state,archived:Boolean(order?.archived_at),reload:reloadDrawings,startRequest}));
    locationOrderActions(card,quote,p,i,order);
   },{initial:activeLocation,onSelect:id=>{activeLocation=id;}});
   if(!drawingRows||!drawingRequests)wrapper.append(status('도면 정보를 모두 불러오지 못했어요.'),btn('도면 다시 불러오기',reloadDrawings));
   const activeItems=new Set(locations.flatMap(place=>place.items.map(item=>drawingItemKey(place.id,item.id))));
   const previousItems=[...drawings].filter(([key])=>!activeItems.has(key));
   if(previousItems.length){
    const previous=disclosure('이전 품목 수주도면');
    for(const [,versions] of previousItems){
     previous.append(append(e('section',undefined,'qt-drawing-item'),e('h5',versions[0].item_label),drawingHistory(versions,true)));
    }
    wrapper.append(previous);
   }
   const removedRequests=[...(drawingRequests||[])].filter(([key])=>!activeItems.has(key));
   if(removedRequests.length){
    const previous=disclosure('이전 품목 검토도면 요청');
    for(const [,history] of removedRequests)previous.append(append(e('section',undefined,'qt-drawing-item'),
     e('h5',history[0].item_label),...history.map(row=>drawingRequestRecord(row,true))));
    wrapper.append(previous);
   }
   if(events.length)wrapper.append(orderHistory(events));
   const revisions=e('div',undefined,'qt-requests'),reload=()=>dialogActive(d)?quoteDocument(id,activeLocation,d.scrollTop):Promise.resolve();
   revisions.append(e('h3','보완 요청'));
   if(!requests.length)revisions.append(e('p','등록된 보완 요청이 없습니다.'));
   for(const r of requests){
    const target=r.target_label==='견적 공통'?'수주 공통':r.target_label;
    const card=append(e('article',undefined,'qt-request'),
     append(e('div',undefined,'qt-heading'),e('strong',r.field_name),
      r.resolved_at?taskBadge('done','처리 완료'):
       representative()?taskBadge('pending','회신 필요'):taskBadge('neutral','대표님 회신 대기')),
     e('small',target+' · '+r.requester_name+' · '+changedAtText(r.requested_at)),
     e('p',r.request_text,'qt-preline'));
    card.dataset.quoteRequest=r.id;
    if(r.response_text)card.append(append(e('div',undefined,'qt-quote-response'),e('strong','회신'),
     e('p',r.response_text,'qt-preline')));
    if(r.resolved_at)card.append(e('small','처리 일시 '+changedAtText(r.resolved_at)));
    if(representative()&&!r.resolved_at&&!archivedDocument&&!orders.get(r.location_id)?.archived_at){
     const reply=disclosure('회신·처리 완료'),answer={text:''},replyMessage=status();
     const text=textField(reply,'회신 내용 (선택)',answer,'text',{type:'textarea',maxlength:3000});
     const finish=btn('처리 완료로 표시',async()=>{
      if(finish.disabled)return;
      finish.disabled=text.disabled=true;
      try{
       const result=await canCall(rpc+'workmemo_reply_to_quote_request',{p_id:r.id,p_response_text:clean(answer.text)});
       if(['saved','unchanged'].includes(result.result)){
        await reload();
       }else replyMessage.textContent='회신 내용을 확인해 주세요.';
      }catch{replyMessage.textContent='회신을 저장하지 못했어요. 다시 눌러 주세요.';}
      finally{finish.disabled=text.disabled=false;}
     });
     card.append(append(reply,finish,replyMessage));
    }
    revisions.append(card);
   }
   wrapper.append(revisions);
   if(office()&&!archivedDocument)requestForm(revisions,quote,visibleLocations,reload);
   const actions=e('div',undefined,'qt-actions ws-actions');
   if(representative()&&!archivedDocument)actions.append(btn('체크리스트 수정',()=>quoteForm(quote,activeLocation),'primary'));
   actions.append(btn('닫기',()=>d.close()));
   wrapper.append(actions);
   message.textContent='';
   d.scrollTop=scrollTop;
   if(alert){
    const target=alert.request_id?wrapper.querySelector('[data-quote-request="'+CSS.escape(alert.request_id)+'"]'):
     alert.item_id?wrapper.querySelector('[data-drawing-item="'+CSS.escape(alert.item_id)+'"]'):null;
    if(target&&!target.closest('[hidden]')){
     target.classList.add('qt-alert-target');
     target.scrollIntoView({block:'start'});
    }
   }
   return true;
  }catch{
   message.textContent='수주요청서를 불러오지 못했습니다.';
   d.append(btn('닫기',()=>d.close()));
   return false;
  }
 }

 async function companyManager(){
  if(!office())return;
  const d=dialog('자주 거래하는 업체'),listBox=e('div'),draft={name:''},message=status();
  textField(d,'추가할 업체명',draft,'name');
  async function load(){
   try{
    const companies=await canCall(companyPath+'?select=id,name&order=sort_order.asc,name.asc&limit=1000');
    listBox.replaceChildren(...companies.map(c=>e('p',c.name)));
   }catch{message.textContent='업체 목록을 불러오지 못했습니다.';}
  }
  const add=btn('업체 추가',async()=>{
   if(add.disabled)return;
   if(!clean(draft.name)){message.textContent='업체명을 입력해 주세요.';return;}
   add.disabled=true;
   try{
    const result=await canCall(rpc+'workmemo_add_quote_company',{p_name:clean(draft.name)});
    message.textContent=result.result==='exists'?'이미 등록된 업체입니다.':result.result==='saved'?'업체를 추가했어요.':'업체명을 확인해 주세요.';
    if(result.result==='saved')await load();
   }catch{message.textContent='업체를 추가하지 못했습니다.';}
   finally{add.disabled=false;}
  },'primary');
  d.append(append(e('div',undefined,'ws-actions'),add,btn('닫기',()=>d.close())),message,listBox);
  await load();
 }

 function drawList(more){
  if(!pageRoot?.isConnected)return;
  pageRoot.replaceChildren();
  if(!list.length){
   const message=listFilter==='all'?'저장된 수주요청서가 없습니다.':'이 상태의 납품 장소가 없습니다.';
   pageRoot.append(e('p',message,'ws-empty'));return;
  }
  for(const quote of list){
   const card=e('article',undefined,'qt-list-record');
   const info=append(e('div'),e('small',quote.quote_number),e('h3',quote.company_name),
    e('p',changedAtText(quote.received_at)+' · 납품 장소 '+quote.location_count+'곳'+(quote.entry_source==='paper'?' · 종이 대리 입력':'')));
   const preview=quote.workmemo_quote_summary;
   if(preview){
    const summary=e('dl',undefined,'qt-list-summary');
    const placeCount=quote.location_count-preview.places.length;
    const itemCount=preview.item_count-preview.items.length;
    for(const [title,values,remaining,unit] of [
     ['납품처',preview.places,placeCount,'곳'],['품목',preview.items.map(withoutAirModelCode),itemCount,'종']
    ])if(values.length)summary.append(e('dt',title),e('dd',values.join(' · ')+(remaining>0?' 외 '+remaining+unit:'')));
    info.append(summary);
   }
   const counts={confirmed:0,held:0,discarded:0,pending:quote.location_count};
   for(const order of quote.orders||[])if(!order.archived_at&&['confirmed','held','discarded'].includes(order.status)){
    counts[order.status]++;counts.pending--;
   }
   const states=e('div',undefined,'qt-order-states');
   for(const [state] of orderStatuses)if(counts[state]>0)states.append(orderBadge(state,' '+counts[state]+'곳'));
   info.append(states);
   const drafts=e('div',undefined,'qt-list-drafts');
   const productionStates=new Set();
   for(const order of quote.orders||[])if(order.status==='confirmed'&&order.project_no){
    drafts.append(btn(order.project_no+' '+productionButtonText(order),()=>draftDocument(quote.id,order.location_id),'qt-draft-link'));
    productionStates.add(productionState(order));
   }
   if(drafts.childElementCount)info.append(append(drafts,e('small',[...productionStates].join(' · '))));
   const drawingCounts=quote.workmemo_quote_drawing_summary||{};
   const drawingStatesBox=e('div',undefined,'qt-drawing-meta');
   for(const state of Object.keys(drawingStates)){
    if(drawingCounts[state]>0)drawingStatesBox.append(drawingBadge(state,' '+drawingCounts[state]+'건'));
   }
   if(drawingStatesBox.childElementCount)info.append(drawingStatesBox);
   const controls=append(e('div',undefined,'qt-list-actions'),btn('수주요청서 보기',()=>quoteDocument(quote.id)));
   info.append(alerts.badge(quote.id));
   if(representative()){
    const eligible=(listFilter==='all'?orderStatuses:[[listFilter]]).flatMap(([state])=>counts[state]>0?availableDecisions[state]:[]);
    for(const action of ['confirm','hold','discard'])if(eligible.includes(action)){
     const filter=listFilter;
     controls.append(btn(decisionLabels[action],()=>openDecision(quote.id,action,{filter}),action==='confirm'?'primary':''));
    }
   }
   card.append(info,controls);
   pageRoot.append(card);
  }
  if(more)pageRoot.append(btn('더 보기',()=>readList(true)));
  alerts.paintBadges();
 }
 async function readList(extend=false){
  const version=++pageVersion,root=pageRoot;
  if(!root?.isConnected)return;
  if(!extend)root.replaceChildren(status('수주 목록을 불러오는 중…'));
  try{
   const offset=extend?list.length:0;
   const rows=await canCall(quoteQuery()+'&order=received_at.desc,id.desc&limit='+(pageSize+1)+'&offset='+offset);
   if(version!==pageVersion||!root.isConnected)return;
   list=extend?[...list,...rows.slice(0,pageSize)]:rows.slice(0,pageSize);
   drawList(rows.length>pageSize);
  }catch{
   if(version===pageVersion&&root.isConnected)root.replaceChildren(status('수주 목록을 불러오지 못했습니다.'),btn('다시 연결',()=>readList()));
  }
 }
 function orderFilters(){
  const bar=e('div',undefined,'qt-order-filters ws-actions');
  const choices=[['all','전체'],...orderStatuses.filter(([state])=>state!=='pending')];
  function mark(){
   for(const button of bar.children){
    const active=button.dataset.filter===listFilter;
    button.classList.toggle('primary',active);
    button.setAttribute('aria-pressed',String(active));
   }
  }
  for(const [value,title] of choices){
   const button=btn(title,()=>{
    if(listFilter===value)return;
    listFilter=value;mark();readList();
   });
   button.dataset.filter=value;
   bar.append(button);
  }
  mark();
  return bar;
 }
 async function readProductionQueue(limit,offset=0){
  const result=await canCall(rpc+'workmemo_pending_production_requests',{p_limit:limit,p_offset:offset});
  if(!Number.isSafeInteger(result?.total)||!Array.isArray(result.rows))throw Error('Invalid production queue');
  return result;
 }
 function pendingProductionMetric(){
  if(!office())return null;
  const count=e('strong','확인 중'),metric=append(btn('',productionQueueDialog,'ws-metric qt-production-queue-metric'),
   e('small','보완 대기'),count);
  void readProductionQueue(0).then(({total})=>{
   count.textContent=total+'건';
   metric.classList.toggle('danger',total>0);
  }).catch(()=>{count.textContent='확인 실패';});
  return metric;
 }
 function productionQueueDialog(){
  if(!office())return;
  const d=dialog('생산요청서 보완 대기');d.classList.add('qt-dialog');
  const list=e('div',undefined,'qt-list'),message=status();
  let offset=0;
  const more=btn('더 보기',()=>void load()),retry=btn('다시 불러오기',()=>void load());
  more.hidden=retry.hidden=true;
  d.append(list,message,append(e('div',undefined,'ws-actions'),more,retry,btn('닫기',()=>d.close())));
  void load();
  async function load(){
   more.disabled=retry.disabled=true;
   message.textContent='보완 대기 건을 불러오는 중…';
   try{
    const {total,rows}=await readProductionQueue(25,offset);
    if(!dialogActive(d))return;
    for(const row of rows){
     const address=row.delivery_scope==='overseas'?'해외·수출':row.address;
     const place=[row.site_name,address].filter(Boolean).join(' · ')||'납품처 미입력';
     const due=row.due?dueText(row):row.due_note||dueText(row);
     const reference=[row.quote_number,'확정 '+changedAtText(row.confirmed_at)].filter(Boolean).join(' · ');
     const detail=append(e('div'),e('h3',row.project_no+' · '+(row.company_name||'업체명 미입력')),
      e('p',place),e('p','납기 '+due),e('small',reference));
     const actions=append(e('div',undefined,'qt-list-actions'),
      btn('생산요청서 초안 보기',()=>draftDocument(row.quote_id,row.location_id)));
     list.append(append(e('article',undefined,'qt-list-record'),detail,actions));
    }
    if(!offset&&!rows.length)list.replaceChildren(e('p','보완 대기 중인 생산요청서가 없습니다.','ws-empty'));
    offset+=rows.length;
    more.hidden=!rows.length||offset>=total;
    retry.hidden=true;
    message.textContent='';
   }catch{
    if(!dialogActive(d))return;
    more.hidden=true;retry.hidden=false;
    message.textContent='보완 대기 건을 불러오지 못했어요.';
   }finally{more.disabled=retry.disabled=false;}
  }
 }
 function paperChecklistTools(){
  const tools=append(e('div',undefined,'qt-paper-tools'),e('span','종이 체크리스트'));
  tools.setAttribute('role','group');
  tools.setAttribute('aria-label','종이 체크리스트');
  for(const [title,href] of [
   ['PDF 열기','./forms/quote-intake-checklist.pdf?v=export-voltage-1'],
   ['인쇄','./forms/quote-intake-print.html?print=1&v=export-voltage-1']
  ]){
   const link=e('a',title);
   link.href=href;
   link.target='_blank';
   link.rel='noopener';
   tools.append(link);
  }
  return tools;
 }
 return {
  show(){
   if(!allowed())return;
   const actions=representative()?[btn('새 수주 체크',()=>quoteForm(),'primary')]:
    [btn('종이 체크리스트 대리 기록',()=>quoteForm(),'primary'),btn('자주 거래하는 업체',companyManager)];
   actions.unshift(alerts.headerButton());
   section(representative()?'수주 체크':'수주요청서',actions);
   pageRoot=e('div',undefined,'qt-list');
   const toolbar=append(e('div',undefined,'qt-list-toolbar'),orderFilters(),paperChecklistTools());
   panel.append(toolbar,pageRoot);
   alerts.start();
   return readList();
  },
  navigation(button){alerts.navigation(button);alerts.start();},
  projectProductionRequests:productionRequests.listForProjects,
  openProjectProductionRequest:record=>productionRequests.open(record.quote_id,record.location_id,{fromProject:true}),
  openSharedProductionRequest:productionRequests.openSharedProject,
  pendingProductionMetric,
  refresh(){void alerts.refresh();return readList();}
 };
};
