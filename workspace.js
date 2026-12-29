/* PND company workspace. */
(() => {
'use strict';
const nav = document.getElementById('workspace-nav'), panel = document.getElementById('workspace-panel');
const companyRole=()=>window.workmemoCompanyRole;
const representative=()=>companyRole()==='representative';
const sharedWorkspace=()=>window.sharedReader===true||representative();
const viewing=()=>sharedWorkspace()&&page!=='quotes';
const publicProcess=()=>window.publicStaff===true;
const factoryMode=()=>publicProcess()||companyRole()==='field';
const officeProcessAccess=()=>['owner','office'].includes(companyRole());
const processWriteAccess=()=>factoryMode()||officeProcessAccess();
const processAccess=()=>processWriteAccess()||representative();
const quoteAccess=()=>['owner','office','representative'].includes(companyRole());
window.openSharedView=async()=>{
 window.sharedReader=true;
 nav.querySelector('[data-page="purchase"]')?.remove();
 if(factoryMode()&&!nav.querySelector('[data-page="factory"]')){
  const edit=btn('현황 수정',()=>navigate('factory'),'ws-factory-nav');
  edit.dataset.page='factory';
  nav.append(edit);
 }
 document.getElementById('state').textContent=publicProcess()?'공개 일정현황 · 제조공정 관리':factoryMode()?'현장 계정 · 제조공정 관리':'직원 계정 · 조회 전용';
 await navigate('dashboard')
};
const endpoint = '/rest/v1/workspace_v1', staffEndpoint='/rest/v1/workspace_shared_v1', printEndpoint='/rest/v1/field_print_log';
const workspaceOwner='cfe0fa88-d8ae-4dcb-8d4f-5013932309b9';
const blank = () => ({version:1,nextId:1,projects:[],materials:[],suppliers:[],reviews:[],events:[],changes:[]});
let db=blank(), revision=null, loading=false, page='dashboard', projectListMode='active', purchaseTab='review', month='', lastError='', popup=null;
const expandedProjectStages = new Set();
let projectQuery='', purchaseOverviewFilter='all';
let lastFieldPrint=null,printLogLoaded=false,printLogError=false,printPending=false,printRecording=false;
const fieldRange={mode:'all',from:'',through:''};
const processStages=[['laser','레이저'],['bend','절곡'],['weld','용접'],['assemble','조립'],['paint','도장'],['pack','포장']];
const fabricationStages=['laser','bend','weld','assemble'];
const manufacturingColumns=['fabricate','paint','pack'];
const processPages=['factory','projects','dashboard'];
const processStatuses=[['waiting','대기'],['working','작업 중'],['done','완료']];
const processDepartments=['레이저동','용접동','조립동'];
const statusText=Object.fromEntries(processStatuses);
const processLabel=Object.fromEntries(processStages);
const processStatePath='/rest/v1/workmemo_process_state';
const publicProcessStatePath='/rest/v1/rpc/workmemo_public_department_process_state';
const processEventPath='/rest/v1/workmemo_process_events';
let processState=new Map(),processStateSignature='',processAvailable=false,processFetch=null,processSaving=false;
let factorySelection='',factoryQuery='',processFeedback=null,processDepartment='';
const clone = x => structuredClone(x);
const e = (tag, txt, cls) => {const node=document.createElement(tag);if(txt!==undefined)node.textContent=String(txt);if(cls)node.className=cls;return node};
const append=(p,...children)=>{p.append(...children);return p};
const btn=(label,handler,cls='')=>{const b=e('button',label,cls);b.type='button';b.onclick=handler;if(viewing()){
 if(/새 프로젝트|새 발주 검토|데이터 백업|Excel용|기타 일정|일정 삭제|품목 추가|공급처 추가|추가 발주 기록|제품 추가$/.test(label)&&label!=='정보 수정 / 제품 추가')b.hidden=true;
 if(label==='정보 수정 / 제품 추가'||label==='수정')b.textContent='상세 보기';
}return b};
const caption=(label,n,kind='')=>append(e('div',undefined,'ws-metric '+kind),e('small',label),e('strong',n));
const pill=(label,type='')=>e('span',label,'ws-pill '+type);
const today=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day};
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const offset=(date,n)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const diff=(date,from=today())=>validDate(date)?Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000):null;
const dd=date=>{const n=diff(date);return n===null?'날짜 미정':n===0?'D-Day':n>0?'D-'+n:'D+'+(-n)};
const idLabel=n=>'P'+String(n).padStart(3,'0');
const childLabel=(p,c)=>p.code+'-'+String(c.seq).padStart(2,'0');
const stages=[['request','생산요청서'],['purchase','발주'],['fabricate','제작'],['paint','도장'],['pack','포장'],['ship','출고'],['install','설치']];
const paintStatus=c=>c.paint===true||c.dates?.paint?'yes':c.paint==='none'?'no':'unknown';
const paintColorLabel=c=>paintStatus(c)==='yes'?(String(c.paintColor||'').trim()||'색상 미확인'):'';
const applicable=(c,k)=>k==='paint'?paintStatus(c)!=='no':k==='install'?c.install:true;
const completed=c=>Boolean(c.dates.ship&&(!c.install||c.dates.install));
const completeDate=c=>completed(c)?[c.dates.ship,c.install?c.dates.install:''].sort().at(-1):'';
const isHeld=p=>p?.held===true||String(p?.dueText||'').trim()==='보류';
const projectScheduleStatus=p=>isHeld(p)?'held':p.planned?'planned':'confirmed';
const projectStatusLabels={confirmed:'확정',planned:'예정',held:'보류'};
const projectStatusChoices=Object.entries(projectStatusLabels).map(([value,label])=>({value,label}));
const projectDueMemo=p=>String(p.dueText||'').trim()==='보류'?(p.holdDueText||''):(p.dueText||'');
function setProjectScheduleStatus(p,status,memo=projectDueMemo(p)){
 const wasHeld=isHeld(p);
 if(status==='held'){
  if(!wasHeld)p.holdPreviousStatus=projectScheduleStatus(p);
  p.held=true;
  p.holdDueText=memo;
  p.dueText='보류'; // Preserve the existing server-side/public factory hold convention.
 }else{
  p.held=false;p.planned=status==='planned';p.dueText=memo;
  delete p.holdDueText;delete p.holdPreviousStatus;
 }
 return p;
}
function projectListChildren(p,mode){
 if(p.cancelled)return mode==='history'?p.children:[];
 if(isHeld(p))return mode==='held'?p.children:[];
 if(mode==='held')return [];
 return p.children.filter(c=>completed(c)===(mode==='history'));
}
const active=p=>projectListChildren(p,'active').length>0;
const uncertainDue=p=>!p.cancelled&&!isHeld(p)&&unshipped(p)&&(p.planned||!validDate(p.due));
const unshipped=p=>!p.cancelled&&p.children.some(c=>!c.dates.ship);
const fingerprint=p=>JSON.stringify([p.due,p.dueText,p.planned,p.children.map(c=>[c.id,c.product,c.spec,c.qty])]);
const purchaseCategories=[['glass','유리'],['motor','모터'],['filter','필터'],['mesh','펀칭망'],['damper','댐퍼'],['control','컨트롤'],['gauge','차압계']];
const optionalPurchaseCategories=['gauge','mesh','damper'];
const pistolMotorName='권총형 모터';
const pistolMotorVoltages=['220','380'];
const pistolMotorPhases=new Map([['single','단상'],['three','삼상']]);
const pistolMotorFrequencies=['50','60'];
const pistolMotorModels=new Map([['1','17D'],['2','24D']]);
function pistolMotorSpec(voltage,frequency,horsepower,phase){
 const model=pistolMotorModels.get(horsepower),phaseLabel=pistolMotorPhases.get(phase);
 return pistolMotorVoltages.includes(voltage)&&pistolMotorFrequencies.includes(frequency)&&model&&phaseLabel
  ?[voltage+'V',phaseLabel,frequency+'Hz',horsepower+'마력',model].join(' · '):'';
}
function pistolMotorRating(spec){
 const match=/^(220|380)V · (?:(단상|삼상) · )?(50|60)Hz · ([12])마력 · (17D|24D)$/.exec(spec||'');
 if(!match)return null;
 const [,voltage,phaseLabel,frequency,horsepower,model]=match;
 if(pistolMotorModels.get(horsepower)!==model)return null;
 const phase=[...pistolMotorPhases].find(([,label])=>label===phaseLabel)?.[0]||'';
 return {voltage,phase,frequency,horsepower};
}
function materialSpecLabel(material){
 const rating=material.name===pistolMotorName?pistolMotorRating(material.spec):null;
 return rating&&!rating.phase?material.spec+' · 상 미지정':material.spec;
}
function pistolMotorStockItem(materials,spec){
 return spec?materials.find(m=>m.name===pistolMotorName&&m.spec===spec&&m.unit==='EA'):undefined;
}
function categoryCount(p,key){
 const count=p.purchaseCounts?.[key];
 if(optionalPurchaseCategories.includes(key)&&count===undefined)return 0;
 return count??null;
}
const knownCount=n=>Number.isSafeInteger(n)&&n>=0;
const detailedCategories=['glass','motor','filter','mesh','damper','gauge'];
const hasManualPurchaseSpec=key=>['glass','gauge','mesh','damper'].includes(key);
function meshSizes(materials=db.materials){
 const sizes=new Set(['610 × 610','610 × 742','610 × 762','610 × 1220']);
 for(const m of materials){
  if(!String(m.name||'').includes('필터'))continue;
  const match=String(m.spec||'').match(/(\d{2,5})\s*[×xX*]\s*(\d{2,5})/);
  if(match)sizes.add(Number(match[1])+' × '+Number(match[2]));
 }
 return [...sizes];
}
const meshPaintColors=[{value:'',label:'미지정'},{value:'ivory',label:'아이보리'},{value:'white',label:'화이트'},{value:'custom',label:'지정 색상'},{value:'none',label:'도장 없음'}];
function meshPurchaseSpec(size,material,color,customColor){
 if(!size)return '';
 const base=[size,material].filter(Boolean);
 if(material!=='STEEL'||!color)return base.join(' · ');
 if(color==='none')return [...base,'도장 없음'].join(' · ');
 const name=color==='custom'?String(customColor||'').trim():meshPaintColors.find(c=>c.value===color)?.label;
 return [...base,...(name?['도장색상 '+name]:[])].join(' · ');
}
const purchaseDetails=(p,key)=>p.purchaseDetails?.[key]||[];
const isBasicGlass=line=>line.glassType==='basic';
const orderableDetails=(p,key)=>key==='glass'?purchaseDetails(p,key).filter(l=>!isBasicGlass(l)):purchaseDetails(p,key);
function detailQuantity(lines){
 return lines.every(l=>Number.isSafeInteger(l.qty)&&l.qty>0)?lines.reduce((n,l)=>n+l.qty,0):null;
}
function orderCategoryCount(p,key){
 // Basic glass is stock usage, not a project-specific order.
 if(key==='glass'&&purchaseDetails(p,key).some(isBasicGlass))return detailQuantity(orderableDetails(p,key));
 return categoryCount(p,key);
}
function basicGlassSummary(projects){
 const rows=projects.filter(purchaseReady).map(p=>purchaseDetails(p,'glass').filter(isBasicGlass));
 return {required:rows.flat().reduce((n,l)=>n+(knownCount(l.qty)?l.qty:0),0),
  unknown:rows.filter(lines=>lines.some(l=>!Number.isSafeInteger(l.qty)||l.qty<=0)).length,
  unconfirmed:rows.filter(lines=>lines.some(l=>!String(l.spec||'').trim())).length};
}
function glassDetailLabel(line){
 const spec=String(line.spec||'').trim();
 const label=line.glassType==='basic'?'기본유리':'맞춤유리';
 return spec.startsWith(label+' · ')||spec.startsWith(label+' ')?spec:label+' · '+(spec||'규격 미확인');
}
const detailLabel=(key,line)=>key==='glass'?glassDetailLabel(line):[line.supplier,line.spec].filter(Boolean).join(' · ')||'종류 미확인';
function groupPurchaseDetails(lines){
 const grouped=new Map();
 for(const line of lines){
  const key=JSON.stringify([line.supplier||'',line.materialId||'',line.spec||'']);
  const qty=(grouped.get(key)?.qty||0)+(knownCount(line.qty)?line.qty:0);
  grouped.set(key,{...line,qty});
 }
 return grouped;
}
function detailSignature(lines){
 const quantities=[...groupPurchaseDetails(lines)].map(([key,line])=>[key,line.qty]);
 return JSON.stringify(quantities.sort(([a],[b])=>a.localeCompare(b)));
}
function categoryDetailsReady(p,key){
 if(!detailedCategories.includes(key)||orderCategoryCount(p,key)===0)return true;
 const lines=orderableDetails(p,key);
 return lines.length>0&&lines.every(l=>Number.isSafeInteger(l.qty)&&l.qty>0&&String(l.spec||'').trim()&&(hasManualPurchaseSpec(key)||Boolean(l.materialId&&l.supplier)))&&lines.reduce((n,l)=>n+l.qty,0)===orderCategoryCount(p,key);
}
function purchaseMaterialChoices(key){
 const materials=db.materials.filter(m=>m.name.includes(key==='filter'?'필터':'모터')&&m.unit==='EA');
 return materials.map(m=>{
  const supplier=db.suppliers.find(x=>x.id===m.supplier)?.name||(key==='filter'&&String(m.spec).includes('브레인텍')?'브레인텍':'');
  return {id:m.id,spec:m.name+' · '+m.spec,supplier};
 }).filter(m=>m.supplier);
}
function basicGlassReclassificationNeedsReview(p,lines){
 const before=purchaseDetails(p,'glass');
 const basicQty=rows=>rows.filter(l=>l.glassType==='basic').reduce((sum,l)=>sum+(knownCount(l.qty)?l.qty:0),0);
 if(basicQty(lines)<=basicQty(before))return false;
 const current=groupPurchaseDetails(lines),ordered=new Set();
 for(const record of categoryPurchases(p,'glass'))for(const [key] of groupPurchaseDetails(recordedPurchaseDetails(record,'glass')||[]))ordered.add(key);
 return [...groupPurchaseDetails(before)].some(([key,line])=>line.glassType!=='basic'&&ordered.has(key)&&line.qty>(current.get(key)?.qty||0));
}
function purchaseDetailText(p,key){
 return purchaseDetails(p,key).map(l=>detailLabel(key,l)+' × '+(l.qty??'미확인')).join(' / ');
}
function purchaseInputSnapshot(p,key){
 return {count:categoryCount(p,key),lines:clone(purchaseDetails(p,key)),
  entered:(Object.hasOwn(p.purchaseCounts||{},key)&&p.purchaseCounts[key]!=null)||purchaseDetails(p,key).length>0};
}
function purchaseInputSignature(snapshot){
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 return JSON.stringify(canonical({count:snapshot.count??null,lines:snapshot.lines||[]}));
}
function purchaseFormEdits(project,initial,values){
 return purchaseCategories.flatMap(([key,label])=>{
  const after=values[key],start=initial[key];
  if(!after||(start&&purchaseInputSignature(start)===purchaseInputSignature(after)))return [];
  const before=purchaseInputSnapshot(project,key);
  if(purchaseInputSignature(before)===purchaseInputSignature(after))return [];
  const operation=before.entered?(after.lines.length===0&&(after.count===null||(after.count===0&&before.lines.length>0))?'삭제':'변경'):'추가';
  return [{key,label,operation,before,after:clone(after)}];
 });
}
function purchaseInputText(key,snapshot){
 const count=snapshot.count===0?'불필요 (0개)':knownCount(snapshot.count)?snapshot.count+'개':'수량 미확인';
 const lines=(snapshot.lines||[]).map(l=>{
  let description=detailLabel(key,l);
  if(!l.spec&&key==='motor'&&l.motorType==='pistol'){
   description=[l.supplier,pistolMotorName,l.voltage?l.voltage+'V':'',pistolMotorPhases.get(l.phase),l.frequency?l.frequency+'Hz':'',l.horsepower?l.horsepower+'마력':'','규격 미확인'].filter(Boolean).join(' · ');
  }
  return description+' × '+(l.qty??'미확인');
 });
 return [count,...lines].join(' / ');
}
function purchaseEditConfirmation(edits,warnings=[]){
 const existing=edits.filter(change=>change.before.entered);
 if(!existing.length&&!warnings.length)return '';
 const summaries=existing.map(change=>change.label+' ('+change.operation+')\n변경 전: '+purchaseInputText(change.key,change.before)+'\n변경 후: '+purchaseInputText(change.key,change.after));
 return ['기존 발주 입력값을 변경하거나 삭제합니다. 저장할까요?',...summaries,...warnings].join('\n\n');
}
function applyPurchaseInputEdits(unit,edits,by,at){
 if(!edits.length)return unit;
 const counts={...unit.purchaseCounts},details={...unit.purchaseDetails};
 for(const {key,after} of edits){
  counts[key]=after.count;
  if(detailedCategories.includes(key))details[key]=clone(after.lines);
 }
 const history={id:crypto.randomUUID(),by,at,changes:edits.map(({key,label,operation,before,after})=>({
  key,label,operation,before:{count:before.count,lines:clone(before.lines)},after:{count:after.count,lines:clone(after.lines)}
 }))};
 return {...unit,purchaseCounts:counts,purchaseDetails:details,purchaseInputHistory:[...(unit.purchaseInputHistory||[]),history]};
}
function purchaseUnit(parent,child){
 const legacy=parent.children.length===1?parent:{};
 return {id:child.id,parentId:parent.id,code:childLabel(parent,child),customer:parent.customer,due:parent.due,dueText:parent.dueText,planned:parent.planned,held:parent.held,cancelled:parent.cancelled,children:[child],product:child.product,spec:child.spec,qty:child.qty,purchaseCounts:child.purchaseCounts??legacy.purchaseCounts,purchaseDetails:child.purchaseDetails??legacy.purchaseDetails,purchaseCompletions:child.purchaseCompletions??legacy.purchaseCompletions,purchaseReopenedCategories:child.purchaseReopenedCategories??legacy.purchaseReopenedCategories,purchaseCorrections:child.purchaseCorrections??legacy.purchaseCorrections,purchaseInputHistory:child.purchaseInputHistory??legacy.purchaseInputHistory};
}
const purchaseUnits=projects=>projects.flatMap(p=>p.children.map(c=>purchaseUnit(p,c)));
function updatePurchaseUnits(next,ids,update){
 const selected=new Set(ids);
 next.projects=next.projects.map(parent=>({...parent,children:parent.children.map(child=>{
  if(!selected.has(child.id))return child;
  const unit=update(purchaseUnit(parent,child)),saved={...unit.children[0]};
  for(const key of ['purchaseCounts','purchaseDetails','purchaseCompletions','purchaseReopenedCategories','purchaseCorrections','purchaseInputHistory'])if(unit[key]!==undefined)saved[key]=unit[key];
  return saved;
 })}));
 return next;
}
const purchaseProducts=p=>p.children.map(c=>[c.id,c.product,c.spec,c.qty]);
const purchaseReady=p=>!p.cancelled&&!isHeld(p)&&unshipped(p)&&p.children.every(c=>c.dates.ship||c.dates.request);
const lastProjectPurchase=p=>(p.purchaseCompletions||[]).at(-1);
const reopenedPurchaseCategory=(p,key)=>(p.purchaseReopenedCategories||[]).includes(key);
function legacyPurchaseComplete(p){
 const completions=p.purchaseCompletions||[];
 return p.children.every(c=>c.dates.ship||c.dates.purchase)&&
  completions.every(record=>(optionalPurchaseCategories.includes(record.category)||reopenedPurchaseCategory(p,record.category)||record.action==='control_report')&&record.legacyBasePurchase===true);
}
function categoryPurchases(p,key){
 return (p.purchaseCompletions||[]).filter(r=>r.category===key||!r.category&&r.counts&&Object.hasOwn(r.counts,key));
}
const lastCategoryPurchase=(p,key)=>categoryPurchases(p,key).at(-1);
function recordedPurchaseProducts(record){
 if(record.products)return record.products;
 if(record.basis){try{return JSON.parse(record.basis)[1]}catch{return undefined}}
}
function recordedPurchaseDetails(record,key){
 const details=Array.isArray(record.details)?record.details:record.details?.[key];
 return Array.isArray(details)?details:undefined;
}
function categoryMatches(p,key,record){
 if(!record)return false;
 const raw=recordedPurchaseDetails(record,key);
 const details=key==='glass'&&raw?raw.filter(l=>!isBasicGlass(l)):raw;
 const count=key==='glass'&&raw?.some(isBasicGlass)?detailQuantity(details):record.counts?.[key];
 return count===orderCategoryCount(p,key)&&JSON.stringify(recordedPurchaseProducts(record))===JSON.stringify(purchaseProducts(p))&&(!details||detailSignature(details)===detailSignature(orderableDetails(p,key)));
}
function controlReportBasis(p){
 return {customer:p.customer||'',due:p.due||'',dueText:p.dueText||'',planned:Boolean(p.planned),
  products:purchaseProducts(p),controlCount:categoryCount(p,'control'),motorCount:categoryCount(p,'motor'),motorLines:purchaseDetails(p,'motor').map(l=>[l.materialId||'',l.spec||'',l.qty??null])};
}
function controlReportMatches(p,record){
 if(record?.action!=='control_report'||!record.reportBasis)return false;
 const saved=record.reportBasis,current=controlReportBasis(p);
 return ['customer','due','dueText','planned','controlCount'].every(key=>saved[key]===current[key])&&JSON.stringify(saved.products)===JSON.stringify(current.products)&&
  (saved.motorCount===undefined||saved.motorCount===current.motorCount)&&(saved.motorLines===undefined||JSON.stringify(saved.motorLines)===JSON.stringify(current.motorLines));
}
function controlReportStatus(p){
 if(categoryCount(p,'control')===0)return 'none';
 const record=lastCategoryPurchase(p,'control');
 if(record?.action==='control_report')return controlReportMatches(p,record)?'done':'changed';
 if(!reopenedPurchaseCategory(p,'control')&&legacyPurchaseComplete(p))return 'legacy';
 if(record)return categoryMatches(p,'control',record)?'legacy':'changed';
 return 'pending';
}
function controlReportTargets(projects){
 return projects.filter(p=>purchaseReady(p)&&['pending','changed'].includes(controlReportStatus(p)));
}
function categoryPurchaseBalance(p,key){
 const required=orderCategoryCount(p,key),records=categoryPurchases(p,key);
 // Control is an internal report, never an actual order or an expected receipt.
 if(!detailedCategories.includes(key))return {ordered:0,remaining:0,details:[]};
 const previouslyOrdered=new Map();
 // Older completion records contain cumulative requirements for each specification.
 for(const record of records)for(const [spec,line] of groupPurchaseDetails((recordedPurchaseDetails(record,key)||[]).filter(l=>key!=='glass'||!isBasicGlass(l))))
  previouslyOrdered.set(spec,Math.max(previouslyOrdered.get(spec)||0,line.qty));
 let ordered=0,covered=0;
 const details=[];
 for(const [spec,line] of groupPurchaseDetails(orderableDetails(p,key))){
  const previous=previouslyOrdered.get(spec)||0;
  ordered+=previous;
  covered+=Math.min(line.qty,previous);
  if(line.qty>previous)details.push({...line,qty:line.qty-previous});
 }
 return {ordered,remaining:knownCount(required)?Math.max(0,required-covered):0,details};
}
function categoryStatus(p,key){
 if(key==='control')return controlReportStatus(p);
 const n=orderCategoryCount(p,key);
 if(n===0)return 'none';
 if(!optionalPurchaseCategories.includes(key)&&!reopenedPurchaseCategory(p,key)&&legacyPurchaseComplete(p))return 'legacy';
 if(!knownCount(n))return 'unknown';
 const record=lastCategoryPurchase(p,key);
 if(categoryMatches(p,key,record))return 'done';
 return record?'changed':'pending';
}
const outstandingCategory=(p,key)=>['pending','changed'].includes(categoryStatus(p,key));
const allCategoriesDone=p=>purchaseCategories.every(([key])=>['none','done','legacy'].includes(categoryStatus(p,key)));
const purchasePending=p=>!p.cancelled&&!isHeld(p)&&unshipped(p)&&(!allCategoriesDone(p)||p.children.some(c=>!c.dates.ship&&!c.dates.purchase));
const pending=()=>purchaseUnits(db.projects).filter(purchasePending);
function childPurchaseComplete(p,c){
 if(p.cancelled)return false;
 if(c.dates.ship)return true;
 if(viewing())return typeof c.purchaseComplete==='boolean'?c.purchaseComplete:Boolean(c.dates.purchase);
 const unit=purchaseUnit(p,c);
 return Boolean(c.dates.purchase&&allCategoriesDone(unit));
}
function projectPurchaseComplete(p){
 return p.children.length>0&&p.children.every(c=>childPurchaseComplete(p,c));
}
function projectPurchaseBadge(p,c){
 const complete=childPurchaseComplete(p,c);
 return pill(complete?('완료'+(c.dates.purchase?' · '+c.dates.purchase:'')):'미완료',complete?'good':'warn');
}
function projectPurchaseStatus(p){
 if(p.cancelled)return '수주 취소';
 if(isHeld(p))return '보류';
 if(!unshipped(p)||!purchasePending(p))return '발주 완료';
 if(!purchaseReady(p))return '미발주 · 생산요청서 대기';
 if(outstandingCategory(p,'control')&&purchaseCategories.filter(([key])=>key!=='control').every(([key])=>['none','done','legacy'].includes(categoryStatus(p,key))))return controlReportStatus(p)==='changed'?'컨트롤 재보고 대기':'컨트롤 확인·보고 대기';
 if(purchaseCategories.some(([key])=>categoryStatus(p,key)==='changed'))return '변경 · 재확인';
 if(purchaseCategories.some(([key])=>categoryStatus(p,key)==='unknown'))return '필요수량 미확인';
 if(allCategoriesDone(p))return '완료 확인 대기';
 const hasOrder=purchaseCategories.some(([key])=>key!=='control'&&['done','legacy'].includes(categoryStatus(p,key)));
 return (hasOrder?'부분 발주 완료':'미발주')+(controlReportStatus(p)==='done'?' · 컨트롤 보고완료':'');
}
function finishPurchaseStages(p,date){
 if(allCategoriesDone(p))for(const c of p.children)if(!c.dates.ship&&!c.dates.purchase)c.dates.purchase=date;
 return p;
}
function recordControlReport(p,at,date,by='계정 미확인',reportMemo=''){
 const saved=clone(p);
 const count=categoryCount(p,'control');
 const record={id:crypto.randomUUID(),category:'control',action:'control_report',completedAt:at,reportedAt:at,reportedDate:date,reportedBy:by,reportedCount:count,reportMemo:String(reportMemo||'').trim(),
  counts:{control:count},products:purchaseProducts(p),reportBasis:controlReportBasis(p)};
 if(legacyPurchaseComplete(p))record.legacyBasePurchase=true;
 (saved.purchaseCompletions??=[]).push(record);
 return finishPurchaseStages(saved,date);
}
async function completeControlReports(ids){
 if(viewing())return;
 const targets=controlReportTargets(purchaseUnits(db.projects)).filter(p=>ids.includes(p.id));
 if(!targets.length)return;
 const summary=targets.map(p=>p.code+' · '+p.customer+' · '+p.product+' × '+(p.qty??'미확인')+' · 납기 '+formatDate(p)+' · 컨트롤 '+(knownCount(categoryCount(p,'control'))?categoryCount(p,'control')+'개':'수량 미확인')).join('\n');
 if(!confirm('컨트롤 확인 및 보고완료 · '+targets.length+'건\n\n'+summary+'\n\n표시된 프로젝트를 확인하고 보고했습니까? 실제 발주나 입고는 기록되지 않습니다.'))return;
 const memo=prompt(targets.length===1?'보고 내용 또는 비고 (선택)':'전체 보고 건 공통 비고 (선택)','');
 if(memo===null)return;
 const at=new Date().toISOString(),date=today(),by=session?.user?.email||session?.user?.id||'계정 미확인',next=clone(db);
 updatePurchaseUnits(next,targets.map(p=>p.id),p=>recordControlReport(p,at,date,by,memo));
 await saveDB(next);
}
function validGlassOrderDates(orderDate,pickupDate,asOf=today()){
 return validDate(orderDate)&&orderDate<=asOf&&validDate(pickupDate)&&pickupDate>=orderDate;
}
function recordCategoryPurchase(p,key,at,date,glassDates=null){
 if(key==='control')return recordControlReport(p,at,date);
 const saved=clone(p);
 const record={id:crypto.randomUUID(),category:key,completedAt:at,addedCount:categoryPurchaseBalance(p,key).remaining,counts:{[key]:orderCategoryCount(p,key)},products:purchaseProducts(p)};
 if(detailedCategories.includes(key)){
  record.details=clone(orderableDetails(p,key));
  record.addedDetails=clone(categoryPurchaseBalance(p,key).details);
 }
 if(key==='glass'&&record.addedCount>0){
  if(!glassDates||!validGlassOrderDates(glassDates.orderDate,glassDates.pickupDate,date))throw Error('맞춤유리 발주일과 수령 예정일을 확인하세요.');
  record.orderDate=glassDates.orderDate;
  record.pickupDate=glassDates.pickupDate;
 }
 // Keep the earlier categories complete when supplementing a legacy order.
 if((optionalPurchaseCategories.includes(key)||reopenedPurchaseCategory(p,key))&&legacyPurchaseComplete(p))record.legacyBasePurchase=true;
 (saved.purchaseCompletions??=[]).push(record);
 return finishPurchaseStages(saved,date);
}
const categoryPurchaseTargets=(key,ids)=>purchaseUnits(db.projects).filter(p=>ids.includes(p.id)&&purchaseReady(p)&&outstandingCategory(p,key)&&categoryDetailsReady(p,key));
function glassOrderTargetSignature(targets){
 return JSON.stringify(targets.map(p=>[p.id,purchaseProducts(p),orderCategoryCount(p,'glass'),categoryPurchaseBalance(p,'glass'),categoryStatus(p,'glass'),lastCategoryPurchase(p,'glass')?.id||null]));
}
function glassDateFields(d,orderDate,pickupDate){
 const grid=e('div',undefined,'ws-grid');
 const order=input(grid,'실제 발주일',orderDate,'date',{required:true});
 const pickup=input(grid,'유리 수령 예정일 (가지러 가는 날짜)',pickupDate,'date',{required:true});
 order.max=today();pickup.min=order.value;
 order.onchange=()=>{pickup.min=order.value};
 d.append(grid);
 return {order,pickup,read:()=>({orderDate:order.value,pickupDate:pickup.value})};
}
function glassPurchaseDialog(targets){
 const total=targets.reduce((n,p)=>n+categoryPurchaseBalance(p,'glass').remaining,0);
 const d=dialog('맞춤유리 발주완료 · '+total+'개');
 for(const p of targets){
  const balance=categoryPurchaseBalance(p,'glass');
  d.append(e('p',p.code+' · '+p.customer+' · '+(balance.remaining?balance.remaining+'개 발주':'기존 발주 변경 확인')));
 }
 if(targets.filter(p=>categoryPurchaseBalance(p,'glass').remaining>0).length>1)d.append(e('p','입력한 날짜를 이번 실제 발주 대상에 공통 적용합니다. 날짜가 다른 제품은 개별 발주완료로 기록하세요.'));
 const fields=glassDateFields(d,today(),'');
 d.append(e('p','수령 예정일은 직접 가지러 갈 날짜입니다. 실제 수령 완료로 처리하지 않습니다.'));
 const ids=targets.map(p=>p.id),signature=glassOrderTargetSignature(targets);
 controls(d,async()=>{
  const dates=fields.read();
  if(!validGlassOrderDates(dates.orderDate,dates.pickupDate)){alert('실제 발주일은 오늘 이전 또는 오늘, 수령 예정일은 발주일 이후 또는 같은 날짜로 입력하세요.');return false}
  const current=categoryPurchaseTargets('glass',ids);
  if(current.length!==ids.length||glassOrderTargetSignature(current)!==signature){alert('발주 대상 또는 수량이 변경되었습니다. 새로고침 후 다시 확인하세요.');return false}
  const next=clone(db),at=new Date().toISOString(),date=today();
  updatePurchaseUnits(next,ids,p=>recordCategoryPurchase(p,'glass',at,date,dates));
  return saveDB(next);
 },'발주완료 저장');
}
async function completeCategoryPurchases(key,ids){
 if(key==='control')return completeControlReports(ids);
 if(viewing())return;
 const targets=categoryPurchaseTargets(key,ids);
 if(!targets.length)return;
 const label=key==='glass'?'맞춤유리':purchaseCategories.find(([k])=>k===key)[1];
 const quantities=targets.map(p=>({code:p.code,remaining:categoryPurchaseBalance(p,key).remaining}));
 const total=quantities.reduce((n,p)=>n+p.remaining,0);
 if(key==='glass'&&total>0){glassPurchaseDialog(targets);return}
 const summary=quantities.map(p=>p.code+' '+(p.remaining?p.remaining+'개':'변경 확인')).join(', ');
 const title=total?label+' 발주완료 · 이번 '+total+'개':label+' 변경 확인';
 const question=total?'표시된 수량의 발주와 변경사항을 확인했습니까?':'기존 발주 수량으로 충당되는 변경사항을 확인했습니까?';
 if(!confirm(title+'\n'+summary+'\n'+question))return;
 const at=new Date().toISOString(),date=today(),next=clone(db);
 updatePurchaseUnits(next,targets.map(p=>p.id),p=>recordCategoryPurchase(p,key,at,date));
 await saveDB(next);
}
const glassDateRecord=r=>r?.category==='glass'&&(knownCount(r.addedCount)?r.addedCount>0:knownCount(r.counts?.glass)&&r.counts.glass>0);
const glassDateValues=r=>({orderDate:validDate(r?.orderDate)?r.orderDate:'',pickupDate:validDate(r?.pickupDate)?r.pickupDate:''});
const glassDateText=r=>{const dates=glassDateValues(r);return '발주일: '+(dates.orderDate||'미입력')+' / 수령 예정일: '+(dates.pickupDate||'미입력')};
const glassReceivedDate=r=>validDate(r?.receivedDate)?r.receivedDate:'';
const glassReceiptText=r=>glassReceivedDate(r)?'수령완료: '+glassReceivedDate(r):'수령 대기';
function validGlassReceiptDate(record,date,asOf=today()){
 return validDate(date)&&date<=asOf&&(!validDate(record?.orderDate)||date>=record.orderDate);
}
function updateGlassReceipt(p,recordId,date,at,by,asOf=today()){
 if(!recordId)throw Error('맞춤유리 발주 기록을 확인하세요.');
 const saved=clone(p),record=(saved.purchaseCompletions||[]).find(r=>r.id===recordId);
 if(!glassDateRecord(record))throw Error('맞춤유리 발주 기록을 확인하세요.');
 if(date!==''&&!validGlassReceiptDate(record,date,asOf))throw Error('실제 수령일은 발주일 이후 및 오늘 이전이어야 합니다.');
 const before=glassReceivedDate(record);
 if(before===date)return saved;
 if(date){
  record.receivedDate=date;record.receivedAt=at;record.receivedBy=by;
 }else{
  delete record.receivedDate;delete record.receivedAt;delete record.receivedBy;
 }
 (record.receiptHistory??=[]).push({at,by,before,after:date,action:date?(before?'수령일 수정':'수령완료'):'수령완료 취소'});
 return saved;
}
function glassReceiptDialog(p,record){
 if(viewing()||!record.id||!glassDateRecord(record)||p.cancelled)return;
 const before=glassReceivedDate(record),d=dialog(p.code+' · 맞춤유리 '+(before?'수령 수정':'수령완료'));
 d.append(e('p','발주 수량: '+(knownCount(record.addedCount)?record.addedCount+'개':'미기록')+' · '+glassDateText(record)));
 const date=input(d,'실제 수령일',before||today(),'date',{required:true});
 if(validDate(record.orderDate))date.min=record.orderDate;
 date.max=today();
 const expected=JSON.stringify(record);
 let saving=false;
 async function saveReceipt(value){
  if(saving)return false;
  if(value!==''&&!validGlassReceiptDate(record,value)){alert('실제 수령일은 발주일 이후(같은 날 포함) 및 오늘 이전(오늘 포함)으로 입력하세요.');return false}
  const current=purchaseUnits(db.projects).find(x=>x.id===p.id);
  const latest=current?.purchaseCompletions?.find(r=>r.id===record.id);
  if(!current||current.cancelled||JSON.stringify(latest)!==expected){alert('발주 또는 수령 기록이 변경되었습니다. 새로고침 후 다시 확인하세요.');return false}
  if(before===value)return true;
  if(!confirm(value?(before?'실제 수령일을 '+before+'에서 '+value+'로 수정할까요?':p.code+' 맞춤유리 '+(knownCount(record.addedCount)?record.addedCount+'개 ':'')+'수령완료 ('+value+')로 기록할까요?'):'수령완료를 취소하고 수령 대기로 되돌릴까요?'))return false;
  saving=true;
  try{
   const next=clone(db),at=new Date().toISOString(),by=session?.user?.email||session?.user?.id||'계정 미확인';
   updatePurchaseUnits(next,[p.id],unit=>updateGlassReceipt(unit,record.id,value,at,by));
   return await saveDB(next);
  }finally{saving=false}
 }
 controls(d,async()=>{
  if(!date.value){alert('실제 수령일을 입력하세요.');return false}
  return saveReceipt(date.value);
 },before?'수령일 저장':'수령완료 저장');
 if(before){
  const undo=btn('수령완료 취소',async()=>{if(undo.disabled)return;undo.disabled=true;try{if(await saveReceipt(''))d.close()}finally{undo.disabled=false}},'ws-glass-receipt-undo');
  d.append(undo);
 }
}
function reviseGlassOrderDates(p,recordId,dates,at,by,asOf=today()){
 if(!validGlassOrderDates(dates.orderDate,dates.pickupDate,asOf))throw Error('유리 발주일 및 수령 예정일을 확인하세요.');
 if(!recordId)throw Error('맞춤유리 발주 기록을 확인하세요.');
 const saved=clone(p),record=(saved.purchaseCompletions||[]).find(r=>r.id===recordId);
 if(!glassDateRecord(record))throw Error('맞춤유리 발주 기록을 확인하세요.');
 if(glassReceivedDate(record)&&dates.orderDate>glassReceivedDate(record))throw Error('발주일은 실제 수령일보다 늦을 수 없습니다.');
 const before=glassDateValues(record);
 if(before.orderDate===dates.orderDate&&before.pickupDate===dates.pickupDate)return saved;
 record.orderDate=dates.orderDate;record.pickupDate=dates.pickupDate;
 (record.dateHistory??=[]).push({at,by,before,after:{...dates}});
 return saved;
}
function glassDateEditDialog(p,record){
 if(viewing()||!record.id||!glassDateRecord(record))return;
 const d=dialog(p.code+' · 맞춤유리 발주 날짜 수정');
 d.append(e('p','발주 기록: '+purchaseDateLabel(record.completedAt)+' · '+(knownCount(record.addedCount)?record.addedCount+'개':'발주 수량 미기록')));
 const before=glassDateValues(record),fields=glassDateFields(d,before.orderDate,before.pickupDate);
 const expected=JSON.stringify(record);
 controls(d,async()=>{
  const dates=fields.read();
  if(!validGlassOrderDates(dates.orderDate,dates.pickupDate)){alert('실제 발주일과 수령 예정일을 확인하세요. 수령 예정일은 발주일 이후 또는 같은 날짜여야 합니다.');return false}
  if(glassReceivedDate(record)&&dates.orderDate>glassReceivedDate(record)){alert('발주일은 실제 수령일보다 늦을 수 없습니다.');return false}
  const current=purchaseUnits(db.projects).find(x=>x.id===p.id);
  const latest=current?.purchaseCompletions?.find(r=>r.id===record.id);
  if(!current||current.cancelled||JSON.stringify(latest)!==expected){alert('발주 기록이 변경되었습니다. 새로고침 후 다시 확인하세요.');return false}
  if(before.orderDate===dates.orderDate&&before.pickupDate===dates.pickupDate)return true;
  if(!confirm(glassDateText(before)+'\n→ '+glassDateText(dates)+'\n날짜를 변경할까요?'))return false;
  const next=clone(db),at=new Date().toISOString(),by=session?.user?.email||session?.user?.id||'계정 미확인';
  updatePurchaseUnits(next,[p.id],unit=>reviseGlassOrderDates(unit,record.id,dates,at,by));
  return saveDB(next);
 },'날짜 저장');
}
async function finalizeProjectPurchase(p){
 if(viewing()||!purchaseReady(p)||!allCategoriesDone(p)||!purchasePending(p))return;
 if(!confirm(p.code+' 발주 필요 항목 및 컨트롤 보고 여부를 모두 확인했습니까?'))return;
 const next=clone(db),at=new Date().toISOString();
 updatePurchaseUnits(next,[p.id],x=>{
  const saved=finishPurchaseStages(x,today());
  (saved.purchaseCompletions??=[]).push({id:crypto.randomUUID(),category:'confirmation',completedAt:at,counts:{...clone(x.purchaseCounts),glass:orderCategoryCount(x,'glass')},products:purchaseProducts(x)});
  return saved;
 });
 await saveDB(next);
}
function projectPurchaseTime(p){
 const last=lastProjectPurchase(p);
 if(last)return changedAtText(last.completedAt);
 const dates=p.children.map(c=>c.dates.purchase).filter(validDate).sort();
 return dates.length?dates.at(-1)+' (기존 일자)':'—';
}
// Historical category completion snapshots are cumulative. Only show per-order
// model quantities when they match the recorded added amount.
function categoryOrderHistory(p,key){
 const previous=new Map();
 let unknownEarlier=false;
 return categoryPurchases(p,key).map(record=>{
  const raw=recordedPurchaseDetails(record,key);
  const lines=raw?.filter(l=>key!=='glass'||!isBasicGlass(l));
  const delta=[];
  for(const [spec,line] of groupPurchaseDetails(lines||[])){
   const before=previous.get(spec)||0;
   if(line.qty>before)delta.push({...line,qty:line.qty-before});
   previous.set(spec,Math.max(before,line.qty));
  }
  const recordedAdded=knownCount(record.addedCount)?record.addedCount:null;
  const explicit=Array.isArray(record.addedDetails)?record.addedDetails.filter(l=>key!=='glass'||!isBasicGlass(l)):null;
  const evidence=explicit||(!unknownEarlier?delta:null);
  const exact=recordedAdded!==null&&evidence&&detailQuantity(evidence)===recordedAdded;
  if(!raw&&recordedAdded!==0)unknownEarlier=true;
  return {record,added:recordedAdded,exact:Boolean(exact),lines:exact?evidence:[],snapshot:lines||[]};
 });
}
const purchaseDateLabel=at=>at&&!Number.isNaN(Date.parse(at))?changedAtText(at):'일자 미기록';
function appendOrderHistory(box,p,key,status){
 const entries=categoryOrderHistory(p,key);
 if(!entries.length){
  if(status==='legacy'){
   const date=p.children.map(c=>c.dates.purchase).filter(validDate).sort().at(-1);
   box.append(e('small','전체 완료일: '+(date||'미기록')+' · 개별 발주일·수량 미기록','ws-order-history'));
  }
  return;
 }
 for(const item of entries){
  const {record,added,exact,lines,snapshot}=item;
  const history=e('div',undefined,'ws-order-history');
  const quantity=added===null?'실제 발주량 미기록':added===0?'추가 발주 없음':'발주 '+added+'개';
  history.append(e('strong','기록: '+purchaseDateLabel(record.completedAt)+' · '+quantity));
  if(key==='glass'&&glassDateRecord(record)){
   const dates=glassDateValues(record),received=glassReceivedDate(record);
   history.append(e('small','발주일: '+(dates.orderDate||'미입력')),e('strong','수령 예정일: '+(dates.pickupDate||'미입력'),'ws-glass-pickup-date'),
    pill(glassReceiptText(record),received?'good':'warn'));
   if(!viewing()&&!p.cancelled&&record.id){
    const actions=e('div',undefined,'ws-actions ws-glass-receipt-actions');
    actions.append(btn(received?'수령 수정':'수령완료',()=>glassReceiptDialog(p,record),received?'ws-glass-receipt-action ws-glass-date-edit':'primary ws-glass-receipt-action'),
     btn(dates.orderDate&&dates.pickupDate?'발주·수령예정일 수정':'발주·수령예정일 입력',()=>glassDateEditDialog(p,record),'ws-glass-date-edit'));
    history.append(actions);
   }
  }
  if(exact)for(const line of lines)history.append(e('small',detailLabel(key,line)+' × '+line.qty));
  else if(snapshot.length){
   history.append(e('small','당시 필요 규격·수량 (실제 모델별 발주량 미확인)'));
   for(const line of snapshot)history.append(e('small',detailLabel(key,line)+' × '+(line.qty??'미확인')));
  }else if(added!==0){
   if(knownCount(record.counts?.[key]))history.append(e('small','당시 필요수량: '+record.counts[key]+'개'));
   history.append(e('small','발주 모델·규격 미기록'));
  }
  box.append(history);
 }
}
function controlReportCell(p){
 const box=e('div'),status=controlReportStatus(p),count=categoryCount(p,'control');
 const labels={none:'보고 불필요',done:'확인 및 보고완료',legacy:'기존 완료 (보고 기록 없음)',changed:'변경 · 재보고 대기',pending:'확인·보고 대기'};
 box.append(e('strong',labels[status]||'확인·보고 대기'),e('small','컨트롤 수량: '+(knownCount(count)?count+'개':'미확인')));
 const records=categoryPurchases(p,'control').filter(r=>r.action==='control_report');
 for(const record of records){
  const count=record.reportedCount??record.counts?.control;
  const when=record.reportedDate||purchaseDateLabel(record.reportedAt||record.completedAt);
  const history=append(e('div',undefined,'ws-order-history'),e('strong','보고: '+when+' · '+(knownCount(count)?count+'개':'수량 미확인')));
  const detailBody=e('div',undefined,'ws-control-report-detail-body');
  if(record.reportMemo)detailBody.append(e('small',record.reportMemo));
  const basis=record.reportBasis;
  if(basis){
   const goods=(basis.products||[]).map(([,name,spec,quantity])=>[name,spec].filter(Boolean).join(' / ')+' × '+(quantity??'미확인')).join(' / ');
   if(goods)detailBody.append(e('small','보고 당시 제품: '+goods));
   if(knownCount(basis.motorCount))detailBody.append(e('small','모터 '+basis.motorCount+'개'));
   for(const [,spec,qty] of basis.motorLines||[])detailBody.append(e('small',(spec||'모터 규격 미확인')+' × '+(qty??'미확인')));
  }
  if(detailBody.children.length){
   const detail=e('details',undefined,'ws-control-report-detail');
   detail.open=false;
   detail.append(e('summary','보고 상세 보기'),detailBody);
   history.append(detail);
  }
  box.append(history);
 }
 if(!records.length&&status==='legacy'){
  const date=p.children.map(c=>c.dates.purchase).filter(validDate).sort().at(-1);
  box.append(e('small','전체 완료일: '+(date||'미기록')+' · 개별 보고 내역 미기록'));
 }
 if(purchaseReady(p)&&['pending','changed'].includes(status))box.append(btn(status==='changed'?'확인 및 재보고완료':'확인 및 보고완료',()=>completeControlReports([p.id]),'primary'));
 return box;
}
function purchaseCategoryCell(p,key,label){
 if(key==='control')return controlReportCell(p);
 const box=e('div'),status=categoryStatus(p,key);
 const labels={unknown:reopenedPurchaseCategory(p,key)?'미발주 · 필요수량 미확인':'수량 미확인',none:'발주 불필요',done:'발주 완료',legacy:'기존 완료',changed:'변경 · 재확인',pending:'미발주'};
 const count=categoryCount(p,key);
 const basic=key==='glass'?purchaseDetails(p,key).filter(isBasicGlass):[];
 const customCount=orderCategoryCount(p,key);
 const statusText=basic.length?(status==='none'?'재고 사용 · 개별 발주 제외':'맞춤유리 '+(knownCount(customCount)?customCount+'개':'수량 미확인')+' · '+labels[status]):labels[status];
 box.append(e('strong',statusText),e('small','필요: '+(knownCount(count)?count+'개':'미확인')));
 if(basic.length){
  const basicCount=detailQuantity(basic);
  box.append(e('small','기본유리 '+(knownCount(basicCount)?basicCount+'개':'수량 미확인')+' · 재고 사용'));
 }
 for(const line of purchaseDetails(p,key))box.append(e('small',detailLabel(key,line)+' × '+(line.qty??'미확인')));
 if(!purchaseDetails(p,key).length&&knownCount(count)&&count>0)box.append(e('small','필요 모델·규격 미확인'));
 if(key==='glass')label='맞춤유리';
 appendOrderHistory(box,p,key,status);
 const correction=(p.purchaseCorrections||[]).filter(r=>r.category===key).at(-1);
 if(correction)box.append(e('small','상태 정정: '+(correction.reason||'미발주로 정정'),'ws-danger'));
 const balance=outstandingCategory(p,key)?categoryPurchaseBalance(p,key):null;
 if(balance&&balance.remaining)box.append(e('strong','남은 발주 '+balance.remaining+'개','ws-danger'));
 if(status==='changed'&&balance.ordered)box.append(e('small','같은 규격 기존 발주 '+balance.ordered+'개'));
 if(purchaseReady(p)&&status==='unknown'&&reopenedPurchaseCategory(p,key))box.append(btn('필요수량·규격 입력',()=>purchaseNeedDialog(p)));
 if(purchaseReady(p)&&balance){
  const action=balance.remaining
   ?label+(status==='changed'?' 추가 '+balance.remaining+'개':'')+' 발주완료'
   :label+' 변경 확인';
  if(categoryDetailsReady(p,key))box.append(btn(action,()=>completeCategoryPurchases(key,[p.id]),'primary'));
  else box.append(btn('규격·종류 확인',()=>purchaseNeedDialog(p)));
 }
 return box;
}
function projectPurchaseActions(p,compact=false){
 const box=e('div',undefined,'ws-actions');
 if(!p.cancelled&&!isHeld(p)&&unshipped(p)){
  box.append(btn(compact?'수량 수정':'발주 필요수량 입력 / 수정',()=>purchaseNeedDialog(p)));
  if(purchasePending(p)&&purchaseReady(p)&&allCategoriesDone(p))box.append(btn(compact?'전체 완료 확인':'전체 발주 완료 확인',()=>finalizeProjectPurchase(p),'primary'));
 }
 if((p.purchaseCompletions||[]).length||(p.purchaseCorrections||[]).length||(p.purchaseInputHistory||[]).length)box.append(btn(compact?'이력':'발주·수정 이력',()=>projectPurchaseHistory(p)));
 return box;
}
const purchaseRowTitle=(title,actions)=>append(e('div',undefined,'ws-purchase-item'),e('strong',title),actions);
const overviewCategories=['filter','motor','glass','control','damper','mesh'];
function compactPurchaseRow(p){
 const row=e('article',undefined,'ws-purchase-overview-card');
 const info=e('div',undefined,'ws-compact-project');
 info.append(append(e('div',undefined,'ws-compact-project-head'),e('strong',p.code),e('span',p.customer||'고객사 미확인')),
  e('div',[p.product,p.spec].filter(Boolean).join(' / ')+' × '+(p.qty??'미확인'),'ws-compact-product'));
 const due=append(e('div',undefined,'ws-compact-due'),e('strong','납기 '+formatDate(p)));
 if(p.planned)due.append(pill('예정','warn'));
 due.append(pill(projectPurchaseStatus(p),purchasePending(p)?'warn':'good'));
 const header=append(e('div',undefined,'ws-purchase-overview-head'),info,append(e('div',undefined,'ws-purchase-overview-meta'),due,projectPurchaseActions(p,true)));
 const grid=e('div',undefined,'ws-compact-detail-grid');
 const keys=[...overviewCategories];
 if(categoryStatus(p,'gauge')!=='none'||purchaseDetails(p,'gauge').length||categoryPurchases(p,'gauge').length)keys.push('gauge');
 for(const key of keys){
  const label=purchaseCategories.find(([k])=>k===key)[1],status=categoryStatus(p,key);
  const tone=['done','legacy'].includes(status)?'good':status==='none'?'neutral':'warn';
  const card=e('div',undefined,'ws-compact-detail-card '+tone);
  card.dataset.category=key;
  card.append(e('h3',key==='control'?'컨트롤 (보고)':label),purchaseCategoryCell(p,key,label));
  grid.append(card);
 }
 row.append(header,grid);
 return row;
}
function purchaseOverviewList(projects){
 return append(e('div',undefined,'ws-purchase-overview-list'),...projects.map(compactPurchaseRow));
}
function projectPurchaseHistory(p){
 const d=dialog(p.code+' · 프로젝트 발주 이력');
 const rows=[...(p.purchaseCompletions||[])].reverse().map(r=>[
  changedAtText(r.completedAt),
  r.action==='control_report'?'컨트롤 확인 및 보고완료':r.category==='confirmation'?'전체 완료 확인':purchaseCategories.find(([key])=>key===r.category)?.[1]||'기존 전체 발주',
  r.action==='control_report'?'보고 · '+(knownCount(r.reportedCount)?r.reportedCount+'개':'수량 미확인'):knownCount(r.addedCount)?r.addedCount+'개':'—',
  ...purchaseCategories.map(([key])=>r.counts?.[key]??'—'),
  r.action==='control_report'?['보고일: '+(r.reportedDate||changedAtText(r.reportedAt||r.completedAt)),'보고자: '+(r.reportedBy||'계정 미확인'),'실제 발주 아님',r.reportMemo].filter(Boolean).join(' / '):[...(recordedPurchaseDetails(r,r.category)||[]).map(l=>detailLabel(r.category,l)+' × '+l.qty),...(glassDateRecord(r)?[glassDateText(r),glassReceiptText(r)]:[])].join(' / ')||'—'
 ]);
 d.append(e('p','실제 발주 수량 및 컨트롤 확인·보고 내역과 처리 당시 품목별 필요수량을 함께 표시합니다.'),rows.length?table(['완료 일시 (한국)','발주·보고 구분','이번 발주·보고',...purchaseCategories.map(([,label])=>label),'필요 세부 품목'],rows):empty('개별 발주 완료 기록이 없습니다.'));
 const glassDateChanges=(p.purchaseCompletions||[]).filter(glassDateRecord).flatMap(r=>(r.dateHistory||[]).map(h=>[changedAtText(h.at),h.by||'계정 미확인',purchaseDateLabel(r.completedAt),glassDateText(h.before),glassDateText(h.after)]));
 if(glassDateChanges.length)d.append(e('h3','유리 발주·수령일 수정 이력'),table(['수정 일시','수정자','발주 기록','변경 전','변경 후'],glassDateChanges.reverse()));
 const glassReceiptChanges=(p.purchaseCompletions||[]).filter(glassDateRecord).flatMap(r=>(r.receiptHistory||[]).map(h=>[changedAtText(h.at),h.by||'계정 미확인',purchaseDateLabel(r.completedAt),h.action,h.before||'수령 대기',h.after||'수령 대기']));
 if(glassReceiptChanges.length)d.append(e('h3','유리 수령 이력'),table(['처리 일시','처리자','발주 기록','구분','변경 전','변경 후'],glassReceiptChanges.reverse()));
 if((p.purchaseCorrections||[]).length){
  d.append(e('h3','발주 상태 정정 기록'),table(['정정 일시 (한국)','품목','기존 완료일','정정 사유'],[...p.purchaseCorrections].reverse().map(r=>[
   changedAtText(r.at),purchaseCategories.find(([key])=>key===r.category)?.[1]||r.category,r.previousPurchaseDate||'—',r.reason||'미발주로 정정'
  ])));
 }
 if((p.purchaseInputHistory||[]).length){
  const historyRows=[...p.purchaseInputHistory].reverse().flatMap(entry=>(entry.changes||[]).map(change=>[
   changedAtText(entry.at),entry.by||'계정 미확인',change.label||change.key,change.operation||'변경',
   purchaseInputText(change.key,change.before),purchaseInputText(change.key,change.after)
  ]));
  d.append(e('h3','발주 필요수량 수정 이력'),table(['수정 일시 (한국)','수정자','품목','구분','변경 전','변경 후'],historyRows));
 }
 d.append(btn('닫기',()=>d.close()));
}
function purchaseTotals(projects,key){
 if(key==='control')return {required:0,pending:0,unknown:0,orderable:0,ids:[],unconfirmed:0};
 const ready=projects.filter(purchaseReady);
 const remaining=ready.filter(p=>outstandingCategory(p,key)).map(p=>({
  id:p.id,qty:categoryPurchaseBalance(p,key).remaining,detailsReady:categoryDetailsReady(p,key)
 }));
 const actionable=remaining.filter(p=>p.detailsReady);
 return {
  required:ready.reduce((n,p)=>n+(knownCount(orderCategoryCount(p,key))?orderCategoryCount(p,key):0),0),
  pending:remaining.reduce((n,p)=>n+p.qty,0),
  unknown:ready.filter(p=>categoryStatus(p,key)==='unknown').length,
  orderable:actionable.reduce((n,p)=>n+p.qty,0),
  ids:actionable.map(p=>p.id),
  unconfirmed:remaining.length-actionable.length
 };
}
function purchaseReviewBasis(products){
 const dated=sorted(products.filter(p=>!isHeld(p)&&validDate(p.due)));
 if(!dated.length)return null;
 const due=dated[0].due;
 return {due,reviewDate:offset(due,-10),products:dated.filter(p=>p.due===due)};
}
function reviewBasisText(basis){
 const codes=basis.products.map(p=>p.code+(p.planned?' (예정)':'')).join(', ');
 return '기준 프로젝트 '+codes+' · 납기일 '+basis.due;
}
const sorted=ps=>[...ps].sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||a.code.localeCompare(b.code));
const dispatchName=c=>c.dispatch||'미확인';
const dispatchOptions=[{value:'',label:'미확인'},'현장 조립','완제품 출고'];
const productionColumns=stages.flatMap(x=>x[0]==='pack'?[['dispatch','출고 형태'],x]:[x]);
function projectStepComplete(p,c,key){
 if(key==='install')return Boolean(c.dates.ship&&c.dates.install);
 if(c.dates.ship)return true;
 if(key==='dispatch')return Boolean(c.dispatch);
 if(key==='purchase')return childPurchaseComplete(p,c);
 if(manufacturingColumns.includes(key))return projectWorkStatus(p,c,key)==='done';
 return Boolean(c.dates[key]);
}
function productProgress(c,p){
 const steps=productionColumns.filter(([key])=>applicable(c,key));
 const done=steps.filter(([key])=>projectStepComplete(p,c,key)).length;
 return {done,total:steps.length,percent:Math.round(100*done/steps.length)};
}
function progressCell(c,p){
 const {done,total,percent}=productProgress(c,p);
 const box=e('div'),line=e('div'),bar=e('progress');
 const label=completed(c)?completeDate(c):stateLabel(p,c);
 box.style.minWidth='116px';
 line.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:6px;white-space:nowrap';
 line.append(e('span',label),e('strong',percent+'%'));
 bar.max=total;bar.value=done;bar.style.cssText='display:block;margin-top:4px;width:100%;height:7px;accent-color:#14675c';
 bar.setAttribute('aria-label',label+' 진행률 '+percent+'%');
 box.title=done+' / '+total+'단계 완료 · 출고 시 이전 단계 포함';
 box.append(line,bar);return box;
}
function dispatchDialog(p,c){if(viewing())return projectDialog(p);
 const d=dialog(childLabel(p,c)+' · 출고 형태');
 d.append(e('p',c.product+' · 포장 전 확인'));
 const choice=input(d,'출고 형태',c.dispatch||'','text',{choices:dispatchOptions});
 controls(d,async()=>{
  const next=clone(db);
  next.projects.find(x=>x.id===p.id).children.find(x=>x.id===c.id).dispatch=choice.value;
  return saveDB(next)
 })
}
function stateLabel(p,c){
 if(c.dates.ship)return '설치 대기';
 const fabrication=projectWorkStatus(p,c,'fabricate');
 const paint=projectWorkStatus(p,c,'paint');
 const pack=projectWorkStatus(p,c,'pack');
 if(paintStatus(c)==='unknown'&&(fabrication==='done'||pack==='done'))return '도장 여부 확인';
 if(pack==='done')return '출고 대기';
 if(pack==='working')return '포장 작업 중';
 if(paint==='done')return c.dispatch?'포장 대기':'출고 형태 확인';
 if(paint==='working')return '도장 작업 중';
 if(fabrication==='done')return paintStatus(c)==='yes'?'도장 대기':c.dispatch?'포장 대기':'출고 형태 확인';
 if(fabrication==='working')return '제작 작업 중';
 if(c.dates.request)return childPurchaseComplete(p,c)?'제작 대기':'발주 확인';
 return c.dates.purchase?'제작 대기':'생산요청서';
}
const qty=v=>v===''||v===null||v===undefined?null:Number(v);
const numeric=v=>Number.isFinite(v)&&v>=0;
const calcShortage=(required,stock,verified)=>required===null||stock===null?null:Math.max(0,required-stock-(verified??0));
const eligibleForField=(p,cutoff)=>!p.cancelled&&!isHeld(p)&&unshipped(p)&&(!validDate(p.due)||p.due<=cutoff);
const AUTO_RECEIPT_DAYS=10;
// Effective receipt is derived from the order date; real confirmations always take priority.
const lineOrders=l=>[...(l.ordered>0?[{qty:l.ordered,date:l.orderDate,eta:l.eta,received:l.received,receivedDate:l.receivedDate,receiptStatus:l.receiptStatus,index:-1}]:[]),...(l.orders||[]).map((o,i)=>({...o,index:i}))];
const autoReceiptDate=date=>validDate(date)?offset(date,AUTO_RECEIPT_DAYS):'';
function receiptState(o,asOf=today()){
 const total=Number(o.qty)||0, due=autoReceiptDate(o.date);
 const confirmed=validDate(o.receivedDate)&&o.receivedDate<=asOf?Math.min(total,Math.max(0,Number(o.received)||0)):0;
 const assumed=due&&due<=asOf?total-confirmed:0;
 return {due,confirmed,assumed,pending:total-confirmed-assumed};
}
const receiptTotals=(l,asOf=today())=>lineOrders(l).reduce((a,o)=>{const t=receiptState(o,asOf);for(const k of ['confirmed','assumed','pending'])a[k]+=t[k];return a},{confirmed:0,assumed:0,pending:0});
function materialReceipt(m,key,asOf=today()){
 const totals=new Map();
 for(const r of db.reviews)for(const l of r.lines)if(l.material===m.id){
  const n=receiptTotals(l,asOf)[key];if(n>0)totals.set(l.unit,(totals.get(l.unit)||0)+n);
 }
 return [...totals].map(([unit,n])=>moneyless(n,unit)).join(' + ')||'0';
}
// Group the remaining order quantities by each original order date and unit.
function pendingByOrderDate(lines,asOf=today()){
 const groups=new Map();
 for(const l of lines)for(const o of lineOrders(l)){
  const t=receiptState(o,asOf);
  if(!(t.pending>0))continue;
  const date=validDate(o.date)?o.date:'',key=JSON.stringify([date,l.unit]);
  const item=groups.get(key)||{date,due:t.due,unit:l.unit,qty:0};
  item.qty+=t.pending;groups.set(key,item);
 }
 return [...groups.values()].sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.unit.localeCompare(b.unit));
}
const materialLines=m=>db.reviews.flatMap(r=>r.lines.filter(l=>l.material===m.id));
const pendingLabel=g=>(g.date||'발주일 미확인')+' 발주 · '+moneyless(g.qty,g.unit)+' / '+(g.due||'입고일 미확인')+' 예정';
const pendingText=lines=>pendingByOrderDate(lines).map(pendingLabel).join(' | ')||'0';
function pendingCell(lines){
 const box=e('div'),groups=pendingByOrderDate(lines);
 if(!groups.length)return e('span','0');
 for(const g of groups){
  const item=e('div');item.style.cssText='padding:3px 0;white-space:nowrap';
  item.append(e('strong',moneyless(g.qty,g.unit)),e('div',(g.date||'미확인')+' 발주'),e('small',(g.due||'미확인')+' 입고 예정'));box.append(item);
 }
 return box;
}
function receiptDescription(l){
 const box=e('div');
 for(const o of lineOrders(l)){
  const t=receiptState(o),parts=[];
  if(t.confirmed)parts.push('실제 입고 '+moneyless(t.confirmed,l.unit)+' · '+o.receivedDate);
  if(t.assumed)parts.push('자동 입고 '+moneyless(t.assumed,l.unit)+' · '+t.due+' (추정)');
  if(t.pending)parts.push('입고 예정 '+moneyless(t.pending,l.unit)+' · '+(t.due||'날짜 미확인'));
  box.append(e('div',parts.join(' / ')));
 }
 return box;
}
const orderTotal=l=>lineOrders(l).reduce((n,o)=>n+o.qty,0);
const formatDate=p=>p.due||p.dueText||'미정';
const moneyless=(n,unit)=>n===null||n===undefined?'미확인':n+' '+unit;
const displayValue=v=>v===null||v===undefined||v===''?'미정':String(v);
const changedAtText=v=>{try{return new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}catch{return '일시 미확인'}};
const changeRecordedText=change=>[changedAtText(change.changedAt),change.actorName].filter(Boolean).join(' · ');
function majorProjectChanges(before,after){
 const result=[],add=(field,a,b)=>{a=displayValue(a);b=displayValue(b);if(a!==b)result.push({field,before:a,after:b})};
 add('수주 상태',before.cancelled?'취소':'진행',after.cancelled?'취소':'진행');
 add('프로젝트 상태',projectStatusLabels[projectScheduleStatus(before)],projectStatusLabels[projectScheduleStatus(after)]);
 add('납기일',before.due||projectDueMemo(before)||'미정',after.due||projectDueMemo(after)||'미정');
 const oldChildren=new Map(before.children.map(c=>[c.id,c])),newChildren=new Map(after.children.map(c=>[c.id,c]));
 for(const old of before.children){
  const current=newChildren.get(old.id),label=before.code+'-'+String(old.seq).padStart(2,'0');
  if(!current){add(label+' 제품','유지 · '+old.product+' × '+displayValue(old.qty),'삭제');continue}
  add(label+' 종류',old.product,current.product);add(label+' 규격',old.spec,current.spec);add(label+' 수량',old.qty,current.qty);
 }
 for(const current of after.children)if(!oldChildren.has(current.id)){const label=after.code+'-'+String(current.seq).padStart(2,'0');add(label+' 제품','없음','추가 · '+current.product+' × '+displayValue(current.qty))}
 return result
}
async function removeSalesChange(change,d,button){
 if(viewing()||button.disabled||!confirm('선택한 변동 이력 한 건을 삭제할까요?'))return;
 button.disabled=true;
 try{
  const next=clone(db);
  next.changes=(next.changes||[]).filter(item=>item.id!==change.id);
  if(await saveDB(next))d.close();
 }finally{button.disabled=false}
}
function changeHistoryDialog(changes){
 const d=dialog('수주 특이사항 및 변동 이력');d.append(e('p','새 프로젝트 등록과 수주의 납기·수량·종류·규격·예정/확정/보류·취소 변경을 기록합니다.'));
 for(const change of changes){const card=append(e('div',undefined,'ws-card ws-change'),e('h3',(change.projectCode||'프로젝트')+' · '+(change.customer||'고객사 미입력')),e('p',changeRecordedText(change)));for(const item of change.items||[])card.append(append(e('div',undefined,'ws-change-row'),e('strong',item.field),e('span',displayValue(item.before)+' → '+displayValue(item.after))));
  if(!viewing()&&change.id){
   const remove=btn('이력 삭제',()=>removeSalesChange(change,d,remove));
   card.append(remove);
  }
  d.append(card)
 }
 d.append(btn('닫기',()=>d.close()))
}
function table(headers,rows,cls=''){
 const t=e('table',undefined,'ws-table '+cls),head=e('thead'),tr=e('tr');
 headers.forEach(h=>tr.append(e('th',h)));head.append(tr);t.append(head);
 const body=e('tbody');for(const row of rows){const r=e('tr');if(row.groupStart)r.className='ws-group-start';const values=row.cells||row;for(const [index,val] of values.entries()){const td=e('td');td.dataset.label=headers[index]||'';if(val instanceof Node)td.append(val);else td.textContent=val??'—';r.append(td)}body.append(r)}t.append(body);return append(e('div',undefined,'ws-tablewrap'),t)
}
const empty=t=>e('div',t,'ws-empty');
function section(title,actions=[]){const top=e('div',undefined,'ws-top');top.append(e('h1',title),append(e('div',undefined,'ws-actions'),...actions));panel.append(top);return top}
function row(msg,cls=''){panel.append(e('p',msg,cls))}
function fileDownload(name,value,type='application/json'){const url=URL.createObjectURL(new Blob([value],{type}));const a=e('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)}
const csvCell=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"';
function csv(name,heads,rows){fileDownload(name,'\ufeff'+[heads,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8')}
function exportProjects(){csv('프로젝트-'+today()+'.csv',['프로젝트','제품번호','고객사','납기일','구분','담당자','전화','납기처','제품','규격','수량',...productionColumns.map(x=>x[1]),'도장 색상','완료일','비고'],db.projects.flatMap(p=>p.children.map(c=>[p.code,childLabel(p,c),p.customer,formatDate(p),p.cancelled?'취소':projectStatusLabels[projectScheduleStatus(p)],p.contact,p.phone,p.address,c.product,c.spec,c.qty,...productionColumns.map(([k])=>k==='purchase'?(childPurchaseComplete(p,c)?'완료':'미완료'):k==='dispatch'?dispatchName(c):k==='paint'&&paintStatus(c)==='unknown'?'미확인':applicable(c,k)?c.dates[k]||'':'해당 없음'),paintColorLabel(c),completeDate(c),c.note])))}

const processKey=(project,product,stage)=>JSON.stringify([project,product,stage]);
const productKey=(p,c)=>JSON.stringify([p.id,c.id]);
const processRecord=(p,c,stage)=>processState.get(processKey(p.id,c.id,stage));
const processTargets=(p,c)=>Boolean(p.id&&c.id&&c.dates?.request&&!p.cancelled&&!isHeld(p));
const factoryTargets=(p,c)=>processTargets(p,c)&&!c.dates.ship;
const stageEnabled=(c,stage)=>stage!=='paint'||paintStatus(c)==='yes';
const stageStatus=(p,c,stage)=>processRecord(p,c,stage)?.status||
 (['paint','pack'].includes(stage)&&c.dates?.[stage]?'done':'waiting');

function projectWorkStatus(p,c,stage){
 if(c.dates[stage]||c.dates.ship)return 'done';
 if(!processAccess()||!processTargets(p,c)||!stageEnabled(c,stage))return 'waiting';
 if(stage!=='fabricate')return stageStatus(p,c,stage);
 const statuses=fabricationStages.map(key=>stageStatus(p,c,key));
 if(statuses.every(status=>status==='done'))return 'done';
 return statuses.some(status=>status!=='waiting')?'working':'waiting';
}

function readProcessState(){
 if(processFetch)return processFetch;
 const publicMode=publicProcess()||representative();
 if(!processAccess()||(!session&&!publicMode))return Promise.resolve(false);
 processFetch=(async()=>{
  try{
   if(!publicMode)await token();
   const rows=[],limit=500;
   const endpoint=publicMode?publicProcessStatePath:processStatePath;
   const columns='event_id,project_id,product_id,stage,status,recorded_at'+(publicMode?',department':',actor_name,entry_source');
   for(let offset=0;;offset+=limit){
    const batch=await request(endpoint+'?select='+columns+'&order=project_id.asc,product_id.asc,stage.asc&limit='+limit+'&offset='+offset,undefined,'GET',publicMode);
    if(!Array.isArray(batch))throw Error('Invalid process records');
    rows.push(...batch);
    if(batch.length<limit)break;
   }
   const signature=rows.map(row=>row.event_id).join(',');
   const changed=!processAvailable||processStateSignature!==signature;
   processState=new Map(rows.map(row=>[processKey(row.project_id,row.product_id,row.stage),row]));
   processStateSignature=signature;
   processAvailable=true;
   return changed;
  }catch{
   const changed=processAvailable;
   processAvailable=false;
   return changed;
  }
 })().finally(()=>{processFetch=null});
 return processFetch;
}

async function refreshVisibleProcesses(){
 if(!revision||!processAccess()||document.hidden||busy||loading||processSaving||!processPages.includes(page))return;
 const changed=await readProcessState();
 if(!changed||loading||processSaving||!processPages.includes(page))return;
 render();
 popup?.dispatchEvent(new Event('workmemo-process-state'));
}

async function saveProcess(p,c,stage,status,redraw){
 const publicMode=publicProcess();
 if(processSaving||!processAvailable||(!session&&!publicMode)||!processWriteAccess()||!stageEnabled(c,stage))return;
 const event=processRecord(p,c,stage),previous=stageStatus(p,c,stage),key=productKey(p,c);
 if(status===previous)return;
 const department=processDepartment;
 if(!processDepartments.includes(department)){
  processFeedback={key,text:'작업동을 선택한 뒤 상태를 눌러 주세요.',error:true,missingDepartment:true};
  redraw();
  document.querySelector('.mfg-department input')?.focus();
  return;
 }
 processSaving=true;
 processFeedback={key,text:processLabel[stage]+' 저장 중…',error:false};
 redraw();
 try{
  if(processFetch)await processFetch;
  if(!publicMode)await token();
  const inputValues={
   p_project_id:p.id,p_product_id:c.id,p_stage:stage,p_status:status,
   p_expected_status:previous,p_expected_event:event?.event_id??null,p_department:department
  };
  const endpoint=publicMode?'/rest/v1/rpc/workmemo_public_set_department_process_status':'/rest/v1/rpc/workmemo_set_department_process_status';
  const result=await request(endpoint,inputValues,'POST',publicMode);
  if(result.result==='conflict'){
   await readProcessState();
   processFeedback={key,text:'다른 화면에서 먼저 변경했습니다. 현재 상태를 확인한 뒤 다시 선택하세요.',error:true};
  }else if(result.result==='unavailable'){
   processFeedback={key,text:'이 공정은 현재 수정할 수 없습니다. 프로젝트 상태를 새로고침해 주세요.',error:true};
  }else if(result.result==='saved'&&result.event){
   processState.set(processKey(p.id,c.id,stage),result.event);
   processFeedback={key,text:department+' · '+processLabel[stage]+' '+statusText[status]+' 저장 완료',error:false};
  }else if(result.result==='unchanged'){
   processFeedback={key,text:'현재 상태가 '+statusText[status]+'입니다.',error:false};
  }else if(result.result==='invalid_department'){
   processFeedback={key,text:'작업동을 다시 선택해 주세요.',error:true,missingDepartment:true};
  }else{
   throw Error('Process update failed');
  }
 }catch{
  processFeedback={key,text:'저장을 확인하지 못했습니다. 다시 연결해 상태를 확인하세요.',error:true};
  await readProcessState();
 }finally{
  processSaving=false;
  redraw();
  if(page!=='factory')render();
 }
}

function departmentPicker(){
 const group=append(e('fieldset',undefined,'mfg-department'),e('legend','작업동'));
 const choices=e('div',undefined,'mfg-department-options');
 group.disabled=processSaving;
 for(const department of processDepartments){
  const choice=e('input');
  choice.type='radio';choice.name='manufacturing-department';choice.value=department;
  choice.checked=processDepartment===department;
  choice.onchange=()=>{
   processDepartment=department;
   if(processFeedback?.missingDepartment){
    processFeedback=null;
    const feedback=(popup||panel).querySelector('.mfg-feedback');
    if(feedback){feedback.textContent='';feedback.classList.remove('ws-danger');}
   }
  };
  choices.append(append(e('label',undefined,'mfg-department-option'),choice,e('span',department)));
 }
 group.append(choices);
 return group;
}

function processEditor(p,c,redraw){
 const group=e('div',undefined,'mfg-editor');
 const help=processFeedback?.key===productKey(p,c)?processFeedback:null;
 const message=e('p',help?.text||(!processAvailable?'제조공정 기록에 연결할 수 없습니다.':''),'mfg-feedback'+(help?.error?' ws-danger':''));
 message.setAttribute('role','status');
 group.append(message);
 if(!processAvailable){
  group.append(btn('기록 다시 연결',async()=>{await readProcessState();redraw();},'primary'));
  return group;
 }
 for(const [stage,label] of processStages){
  const line=e('section',undefined,'mfg-stage'),mark=e('div',undefined,'mfg-stage-mark');
  mark.append(e('h3',label));
  line.append(mark);
  if(!stageEnabled(c,stage)){
   line.append(e('span',paintStatus(c)==='no'?'해당 없음':'도장 여부 확인 필요','mfg-na'));
   group.append(line);
   continue;
  }
  const current=stageStatus(p,c,stage),last=processRecord(p,c,stage);
  if(last){
   const actor=publicProcess()?last.department||'변경':last.actor_name+(last.entry_source==='public'?' (공개 입력)':'');
   mark.append(e('small',actor+' · '+changedAtText(last.recorded_at)));
  }
  const choices=e('div',undefined,'mfg-buttons');
  choices.setAttribute('role','group');
  choices.setAttribute('aria-label',label+' 상태');
  for(const [status,title] of processStatuses){
   const button=btn(title,()=>saveProcess(p,c,stage,status,redraw),'mfg-status');
   button.dataset.status=status;
   button.setAttribute('aria-pressed',String(current===status));
   button.disabled=processSaving;
   choices.append(button);
  }
  line.append(choices);
  group.append(line);
 }
 return group;
}

function processSummary(p,c,editable=true,foldStages=false){
 const shipped=Boolean(c.dates?.ship);
 if(p.cancelled)return null;
 if(!processAccess())return shipped?pill('제조 100%','good'):null;
 if(!shipped&&!processTargets(p,c))return null;
 const paint=paintStatus(c);
 const activeStages=processStages.filter(([stage])=>stage!=='paint'||paint!=='no').map(([stage,name])=>({
  name,status:stageEnabled(c,stage)?stageStatus(p,c,stage):null,recorded:Boolean(processRecord(p,c,stage))
 }));
 const done=activeStages.filter(({status})=>status==='done').length;
 const known=processAvailable||activeStages.some(({recorded})=>recorded);
 const label=shipped?'제조 100%':known?'제조 '+done+'/'+activeStages.length+' 완료':'제조공정';
 const caption=editable&&officeProcessAccess()?btn(label,()=>processDialog(p,c),'ws-process-summary'+(shipped?' ws-pill good':'')):
  shipped?pill(label,'good'):e('strong',label,'mfg-summary-label');
 const box=append(e('div',undefined,'mfg-summary'),caption);
 if(shipped)return box;
 const states=e('div',undefined,'mfg-state-chips');
 for(const {name,status,recorded} of activeStages){
  if(status&&(recorded||status!=='waiting'))states.append(pill(name+' '+statusText[status],status==='done'?'good':status==='working'?'warn':''));
 }
 if(states.childElementCount){
  box.append(foldStages?append(e('details',undefined,'mfg-stage-details'),e('summary','제조 세부 내용'),states):states);
 }
 if(paint==='unknown')box.append(e('small','도장 여부 확인 필요'));
 if(!processAvailable)box.append(e('small','제조공정 갱신 확인 필요'));
 return box;
}

function progressWithProcess(c,p){
 const progress=progressCell(c,p),process=processSummary(p,c,true,true);
 return process?append(e('div',undefined,'mfg-progress-cell'),progress,process):progress;
}

function processDialog(p,c){
 const d=dialog(childLabel(p,c)+' · 제조공정'),body=e('div');
 const redraw=()=>{if(d.open&&processTargets(p,c))body.replaceChildren(departmentPicker(),processEditor(p,c,redraw));};
 d.addEventListener('workmemo-process-state',redraw);
 d.append(e('p',c.product+' · '+formatDate(p)));
 if(c.dates?.ship)d.append(e('p','출고 완료 · 제조 진행률 100%','mfg-shipped'));
 d.append(body);
 const historyPanel=e('div');
 const historyButton=btn('공정 변경 이력',async()=>{
  historyButton.disabled=true;
  try{
   await token();
   const rows=await request(processEventPath+'?select=stage,previous_status,status,actor_name,entry_source,recorded_at&project_id=eq.'+encodeURIComponent(p.id)+'&product_id=eq.'+encodeURIComponent(c.id)+'&order=recorded_at.desc&limit=20');
   historyPanel.replaceChildren(rows.length?table(['공정','변경','작업동 / 기록자','일시'],rows.map(x=>[processLabel[x.stage],statusText[x.previous_status]+' → '+statusText[x.status],x.actor_name+(x.entry_source==='public'?' (공개 입력)':''),changedAtText(x.recorded_at)])):empty('아직 기록된 공정 변경이 없습니다.'));
  }catch{historyPanel.replaceChildren(empty('변경 이력을 불러오지 못했습니다.'));}
  finally{historyButton.disabled=false;}
 });
 d.append(append(e('div',undefined,'ws-actions'),historyButton,btn('닫기',()=>d.close())),historyPanel);
 redraw();
}

const factoryDue=p=>'납기 '+formatDate(p)+(p.planned?' · 예정':'');
const factoryQuantity=c=>'수량 '+(c.qty??'미정');
const searchKey=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

function factoryCatalog(screen,groups){
 const search=input(screen,'제품 찾기',factoryQuery,'search',{placeholder:'업체명 · 지역 · 품목 · 제품번호'});
 search.id='mfg-search';
 search.parentElement.className='mfg-search';
 const catalog=e('div',undefined,'mfg-catalog');
 const noResults=empty('검색 조건에 맞는 제품이 없습니다.');
 noResults.setAttribute('role','status');
 screen.append(catalog,noResults);
 function showMatches(){
  const terms=factoryQuery.trim().split(/\s+/).map(searchKey).filter(Boolean);
  const cards=[];
  for(const {p,products} of groups){
   const customer=projectCustomerLabel(p);
   const matches=products.filter(({c})=>{
    if(!terms.length)return true;
    const text=[customer,childLabel(p,c),c.product,c.spec].map(searchKey).join(' ');
    return terms.every(term=>text.includes(term));
   });
   if(!matches.length)continue;
   const heading=e('h2',customer);
   heading.id='mfg-project-'+cards.length;
   const header=append(e('div',undefined,'mfg-project-head'),heading,e('p',factoryDue(p)));
   const card=append(e('section',undefined,'mfg-project'),header);
   card.setAttribute('aria-labelledby',heading.id);
   for(const {c,key} of matches){
    const pick=btn('',()=>{
     factorySelection=key;
     processFeedback=null;
     render();
     window.scrollTo({top:0,behavior:'instant'});
     panel.querySelector('.mfg-selection-title')?.focus({preventScroll:true});
    },'mfg-product-choice');
    pick.dataset.product=key;
    pick.append(e('strong',c.product||'품목 미입력','mfg-product-name'),e('span',factoryQuantity(c),'mfg-product-qty'));
    if(c.spec)pick.append(e('span',c.spec,'mfg-product-spec'));
    pick.append(e('span',childLabel(p,c),'mfg-product-code'));
    card.append(pick);
   }
   cards.push(card);
  }
  catalog.replaceChildren(...cards);
  noResults.hidden=cards.length>0;
 }
 search.oninput=()=>{factoryQuery=search.value;showMatches()};
 showMatches();
}

function factoryPage(){
 const groups=sorted(db.projects).map(p=>({p,products:p.children.filter(c=>factoryTargets(p,c))
  .map(c=>({p,c,key:productKey(p,c)}))})).filter(({products})=>products.length);
 const entry=groups.flatMap(({products})=>products).find(({key})=>key===factorySelection);
 if(!entry)factorySelection='';
 const actions=[];
 if(entry){
  const back=btn('← 제품 목록',()=>{
   factorySelection='';
   processFeedback=null;
   render();
   const previous=[...panel.querySelectorAll('.mfg-product-choice')].find(item=>item.dataset.product===entry.key);
   (previous||panel.querySelector('#mfg-search'))?.focus();
  },'mfg-return');
  back.disabled=processSaving;
  actions.push(back);
 }
 section('현황 수정',actions).classList.add('mfg-page-head');
 if(!groups.length){panel.append(empty('생산요청서가 완료된 미출고 제품이 없습니다.'));return;}
 const screen=e('div',undefined,'mfg-screen');
 panel.append(screen);
 if(!entry){factoryCatalog(screen,groups);return;}
 const {p,c}=entry;
 const title=e('h2',c.product||'품목 미입력','mfg-selection-title');
 title.tabIndex=-1;
 const card=append(e('section',undefined,'ws-card mfg-card'),
  e('p',projectCustomerLabel(p),'mfg-selected-customer'),title);
 if(c.spec)card.append(e('p',c.spec,'mfg-product-spec'));
 card.append(e('p',[childLabel(p,c),factoryQuantity(c),factoryDue(p)].join(' · '),'mfg-selected-details'));
 if(c.note)card.append(e('p',c.note,'mfg-field-note'));
 screen.append(card,departmentPicker(),processEditor(p,c,render));
}

function companyAccountDialog(){
 if(companyRole()!=='owner')return;
 const d=dialog('회사 계정 권한'),g=e('div',undefined,'ws-grid'),members=e('div'),message=e('p');
 const email=input(g,'등록된 로그인 이메일','','email'),name=input(g,'직원 이름');
 const role=input(g,'권한','field','text',{choices:[{value:'field',label:'현장 · 제조공정 입력'},{value:'office',label:'사무실 · 전체 업무 관리'},{value:'representative',label:'대표님 · 수주 체크'}]});
 const roleLabels={field:'현장',office:'사무실',representative:'대표님'};
 name.maxLength=70;
 message.setAttribute('role','status');
 let pendingChange=false;
 async function refreshMembers(){
  try{
   await token();
   const rows=await request('/rest/v1/workmemo_company_roles?select=member_id,email,display_name,company_role&enabled=eq.true&order=display_name.asc');
   members.replaceChildren(rows.length?table(['이름','이메일','권한',''],rows.map(x=>[
     x.display_name,x.email,roleLabels[x.company_role]||x.company_role,
    btn('권한 해제',()=>{if(confirm(x.display_name+' 계정의 회사 권한을 해제할까요?'))setMember(x.email,'','disable');},'ws-link-button')
   ])):empty('별도로 승인한 회사 계정이 없습니다.'));
  }catch{members.replaceChildren(empty('계정 목록을 불러오지 못했습니다.'));}
 }
 async function setMember(address,person,kind){
  if(pendingChange)return;
  pendingChange=true;
  add.disabled=true;
  message.textContent='저장 중…';
  try{
   await token();
   const result=await request('/rest/v1/rpc/workmemo_set_company_member',{p_email:address,p_name:person,p_role:kind});
   if(result.result==='saved'){
    message.textContent=kind==='disable'?'권한을 해제했습니다.':'회사 권한을 부여했습니다.';
    if(kind!=='disable'){email.value='';name.value='';}
    await refreshMembers();
   }else{
    message.textContent=result.result==='not_found'?'등록·확인된 로그인 이메일을 찾을 수 없습니다.':result.result==='already_owner'?'현재 회사 관리자 계정입니다.':'이메일과 직원 이름을 확인해 주세요.';
   }
  }catch{message.textContent='권한 저장에 실패했습니다. 다시 확인해 주세요.';}
  finally{pendingChange=false;add.disabled=false;}
 }
 const add=btn('권한 저장',()=>{
  if(!email.value.trim()||!email.checkValidity()||!name.value.trim()){
   message.textContent='로그인 이메일과 직원 이름을 입력하세요.';
   return;
  }
  return setMember(email.value.trim(),name.value.trim(),role.value);
 },'primary');
 d.append(e('p','이미 로그인 계정이 있는 직원에게 이름과 업무 권한을 부여합니다.'),g,
  append(e('div',undefined,'ws-actions'),add,btn('닫기',()=>d.close())),message,members);
 refreshMembers();
}

async function load({background=false}={}){
 if(loading||processSaving||(!session&&!window.publicStaff))return;
 if(busy){lastError='업무관리 동기화 중입니다. 잠시 후 다시 연결하세요.';render();return}
 let redraw=true;
 loading=true;lock(true);lastError='';if(!revision)render();
 const shared=sharedWorkspace();
 try{if(session)await token();let rows=await request((shared?staffEndpoint:endpoint)+'?select=rev,payload',undefined,'GET',factoryMode()||representative());
 if(rows.length!==1||rows[0].payload?.version!==1)throw Error('storage');
 const processChanged=processSaving?false:await readProcessState();
 if(background&&popup){redraw=false;return}
 if((['dashboard','projects','field','factory'].includes(page))&&revision===rows[0].rev&&!processChanged){redraw=false;return}
 const {payload,rev}=rows[0];
 const {projects,events,changes=[],productionRequests={}}=payload;
 db=shared?{...blank(),projects,events,changes,productionRequests}:payload;revision=rev;
 }catch(err){
  if(background&&revision){redraw=false;return}
  if(shared){db=blank();popup?.close()}
  revision=null;lastError='프로젝트 저장소에 연결되지 않았습니다. 관리자에게 연결 설정을 확인하세요.';
 }
 finally{loading=false;lock(false);if(redraw)render()}
}
async function saveDB(next){
 if(sharedWorkspace()||!session||!revision||loading||busy)return false;
 loading=true;lock(true);let ok=false;
 try{await token();next.projects=next.projects.map(p=>({...p,purchaseComplete:projectPurchaseComplete(p),children:p.children.map(c=>({...c,purchaseComplete:childPurchaseComplete(p,c)}))}));const rows=await request(endpoint+'?rev=eq.'+encodeURIComponent(revision),{rev:crypto.randomUUID(),payload:next},'PATCH');
 if(rows.length!==1){alert('다른 화면에서 먼저 수정되었습니다. 새로고침 후 다시 입력해주세요.');revision=null;return false}
 db=rows[0].payload;revision=rows[0].rev;ok=true;
 }catch(err){alert('저장 확인 실패. 새로고침 후 실제 저장 여부를 확인하세요.');revision=null}
 finally{loading=false;lock(false);render()}
 return ok
}
async function loadLastFieldPrint(){
 if(printLogLoaded||!session||factoryMode())return;printLogLoaded=true;printLogError=false;
 try{await token();const rows=await request(printEndpoint+'?owner=eq.'+workspaceOwner+'&select=owner,printed_by,printed_at&order=printed_at.desc&limit=1');lastFieldPrint=rows[0]||null}
 catch{printLogError=true}
 if(page==='field'&&!loading)render()
}
async function recordFieldPrint(){
 if(printRecording||!session||factoryMode())return;printRecording=true;
 try{await token();const rows=await request(printEndpoint,{owner:workspaceOwner,printed_by:session.user.id,source:'field'},'POST');lastFieldPrint=rows[0]||null;printLogLoaded=true;printLogError=false;if(page==='field')render()}
 catch{printLogError=true;if(page==='field')render();alert('인쇄 일시 저장에 실패했습니다. 인터넷 연결 후 다시 시도해주세요.')}
 finally{printRecording=false}
}
window.addEventListener('beforeprint',()=>{if(page==='field')printPending=true});
window.addEventListener('afterprint',()=>{if(printPending){printPending=false;recordFieldPrint()}});
const tabs=[['dashboard','현황판'],['projects','프로젝트'],['calendar','일정'],['purchase','재고·발주'],['field','현장전달용']];
const representativePages=['quotes','dashboard','calendar','projects'];
function navigate(next){
 if(loading||next==='factory'&&!factoryMode()
     ||next==='quotes'&&!quoteAccess()
     ||representative()&&!representativePages.includes(next)
     ||window.sharedReader===true&&!['dashboard','projects','calendar','field','factory'].includes(next))return;
 page=next;
 document.body.classList.add('workspace-wide');
 for(const button of nav.children)button.classList.toggle('active',button.dataset.page===page);
  if(next==='quotes'){render();return;}
 if(!revision)return load();
 render();
  if(next==='factory'){
   window.scrollTo({top:0,behavior:'instant'});
   return load();
  }
 if(processPages.includes(next))void refreshVisibleProcesses();
}
function addQuoteTab(){
 if(!quoteAccess()||nav.querySelector('[data-page="quotes"]'))return;
 const button=btn(representative()?'수주 체크':'수주요청서',()=>navigate('quotes'));
 button.dataset.page='quotes';
 nav.append(button);
 quoteWorkflow?.navigation(button);
}
window.openOfficeView=()=>{addQuoteTab();return navigate('dashboard');};
window.openQuoteView=()=>{
 if(!representative())return;
 addQuoteTab();
 const buttons=representativePages.map(key=>nav.querySelector('[data-page="'+key+'"]')).filter(Boolean);
 nav.replaceChildren(...buttons);
 return navigate('quotes');
};
for(const [key,label] of tabs){
 const button=btn(label,()=>navigate(key));
 button.dataset.page=key;
 nav.append(button);
}
document.getElementById('sync').onclick=()=>{
 if(popup)return;
 if(page==='quotes')return quoteWorkflow?.refresh();
 return load();
};
function render(){
 const x=window.scrollX,y=window.scrollY;
 const focusedSearch=document.activeElement?.id==='ws-project-search'?document.activeElement:null;
 const selection=focusedSearch?[focusedSearch.selectionStart,focusedSearch.selectionEnd]:null;
 const projectMode=projectListMode;
 const useProjectAnchor=page==='projects'&&panel.dataset.projectMode===projectMode&&window.matchMedia('(max-width:700px)').matches;
 const visibleCard=useProjectAnchor?[...panel.querySelectorAll('[data-project-anchor]')].find(card=>card.getBoundingClientRect().bottom>nav.getBoundingClientRect().bottom):null;
 const anchorTop=visibleCard?.getBoundingClientRect().top;
 try{renderWorkspace()}finally{
  const search=selection&&panel.querySelector('#ws-project-search');
  if(search){search.focus({preventScroll:true});search.setSelectionRange(...selection);}
  const card=visibleCard&&[...panel.querySelectorAll('[data-project-anchor]')].find(item=>item.dataset.projectAnchor===visibleCard.dataset.projectAnchor);
  const top=card?window.scrollY+card.getBoundingClientRect().top-anchorTop:y;
  if(window.scrollX!==x||window.scrollY!==top)window.scrollTo({left:x,top,behavior:'instant'});
 }
}
function renderWorkspace(){
 panel.replaceChildren();
 delete panel.dataset.projectMode;
 if(page==='quotes'){
  if(quoteWorkflow&&quoteAccess())quoteWorkflow.show();
  else panel.append(empty('수주 체크 화면을 불러오지 못했습니다. 새로고침해 주세요.'));
  return;
 }
 if(loading&&!(page==='factory'&&revision)){panel.append(empty('동기화 중…'));return}
 if(!revision){panel.append(empty(lastError||'저장소 연결이 필요합니다.'),btn('다시 연결',load,'primary'));return}
 if(page==='dashboard')dashboard();
 if(page==='projects')projectPage();
 if(page==='factory'&&factoryMode())factoryPage();
 if(page==='calendar')calendar();
 if(page==='purchase'&&!viewing())purchasePage();
 if(page==='field')fieldPage()
}
const metroDeliveryRegion=/^(서울|부산|인천|대구|광주|울산|대전|세종)$/;
const provinceDeliveryRegion=/^(경기|강원|충남|충북|전북|전남|전남광주|경북|경남|제주)$/;
const deliveryCityNames=new Set(Object.values(window.workmemoQuoteRegions||{}).flat()
 .filter(name=>/[시군]$/.test(name)).flatMap(name=>[name,name.slice(0,-1)]));
function deliveryRegion(address){
 const regions={서울특별시:'서울',세종특별자치시:'세종',경기도:'경기',강원특별자치도:'강원',강원도:'강원',충청남도:'충남',충청북도:'충북',전북특별자치도:'전북',전라북도:'전북',전라남도:'전남',전남광주통합특별시:'전남광주',경상북도:'경북',경상남도:'경남',제주특별자치도:'제주',제주도:'제주'};
 const locations=String(address||'').split(/\s+·\s+/).map(text=>{
  const [first,second='']=text.trim().replace(/^(?:대한민국\s+)?(?:\(?\d{5}\)?\s+)?/,'').split(/[\s,]+/);
  const region=regions[first]||first.replace(/^(서울|부산|인천|대구|광주|울산|대전|세종)(광역시|시)$/,'$1');
  return {first,second,region};
 });
 const {first,second,region}=locations.findLast(location=>
  provinceDeliveryRegion.test(location.region)||metroDeliveryRegion.test(location.region)||deliveryCityNames.has(location.region)
 )||locations[0];
 const province=provinceDeliveryRegion.test(region);
 const metro=metroDeliveryRegion.test(region);
 const local=/^[가-힣]{1,6}(시|군|구)$/.test(second);
 if(!province&&!metro)return /^[가-힣]{1,6}$/.test(first)?first:'미정';
 if(local||(province&&/^[가-힣]{2,4}$/.test(second)&&!/(로|길|읍|면|동|리|공장|센터)$/.test(second)))return region+' '+second;
 return region;
}
function deliveryRegionTag(address){
 const [region,local]=deliveryRegion(address).split(' ');
 if(metroDeliveryRegion.test(region))return ' ('+region+')';
 if(region==='전남광주'&&local?.endsWith('구'))return ' (광주)';
 const city=local||region;
 const place=deliveryCityNames.has(city)?city.replace(/[시군]$/,''):
  provinceDeliveryRegion.test(region)?region:'';
 return place?' ('+place+')':'';
}
function projectCustomerLabel(p){
 const customer=String(p.customer||'').trim()||'고객사 미입력';
 const tag=deliveryRegionTag(p.address).trimStart();
 return customer.endsWith(tag)?customer:customer+tag;
}
function dashboard(){
 const actions=[btn('새 프로젝트',()=>projectDialog(), 'primary'),btn('데이터 백업',()=>fileDownload('통합업무-'+today()+'.json',JSON.stringify(db,null,2)))];
 if(companyRole()==='owner')actions.push(btn('계정 권한',companyAccountDialog));
 section('종합 현황판',actions);
 const running=db.projects.filter(active),open=running.flatMap(p=>p.children.filter(c=>!completed(c))),late=running.filter(p=>!p.planned&&unshipped(p)&&diff(p.due)!==null&&diff(p.due)<0),soon=running.filter(p=>!p.planned&&unshipped(p)&&diff(p.due)!==null&&diff(p.due)>=0&&diff(p.due)<=7);
 const uncertain=running.filter(uncertainDue);
 const metrics=e('div',undefined,'ws-metrics');
 metrics.style.gridTemplateColumns='repeat(auto-fit,minmax(min(100%,max(138px,18%)),1fr))';
 const pendingDue=caption('납기일 미확정',uncertain.length+'건');
 pendingDue.title='미출고 프로젝트 중 예정 또는 날짜 미정 · 중복 제외';
 panel.append(append(metrics,caption('진행 제품',open.length+'건'),pendingDue,caption('7일 이내 납기',soon.length+'건'),caption('납기 초과',late.length+'건',late.length?'danger':''),caption('설치 대기',open.filter(c=>c.dates.ship&&c.install&&!c.dates.install).length+'건')));
 const pendingProduction=quoteWorkflow?.pendingProductionMetric?.();
 if(pendingProduction)metrics.append(pendingProduction);
 const changes=[...(db.changes||[])].sort((a,b)=>String(b.changedAt).localeCompare(String(a.changedAt)));
 {
  const top=append(e('div',undefined,'ws-top'),e('h2','특이사항 및 변동사항'),btn('전체 변동 이력',()=>changeHistoryDialog(changes)));
  const list=e('div',undefined,'ws-change-list');
  for(const change of changes.slice(0,6)){
   const card=append(e('section',undefined,'ws-card ws-change'),append(e('div',undefined,'ws-change-head'),e('strong',(change.projectCode||'프로젝트')+' · '+(change.customer||'고객사 미입력')),e('time',changeRecordedText(change))));
   for(const item of change.items||[])card.append(append(e('div',undefined,'ws-change-row'),e('strong',item.field),e('span',displayValue(item.before)+' → '+displayValue(item.after))));list.append(card)
  }
  if(!changes.length)list.append(empty('기록된 수주 변동사항이 없습니다.'));
  panel.append(top,list)
 }
 if(!viewing()){
  const products=pending(),basis=purchaseReviewBasis(products),nr=basis?.reviewDate;
  const unknown=products.filter(p=>!validDate(p.due));
  const review=append(e('div',undefined,'ws-card'),e('h3','다음 최소 발주 검토일'),e('strong',nr?nr+' · '+dd(nr):unknown.length?'납기일 확인 필요':'미발주 제품 없음',nr&&diff(nr)<=0?'ws-danger':''));
  if(basis)review.append(e('p',reviewBasisText(basis)));
  review.append(e('p','미발주 제품 '+products.length+'건 · 납기 미정 '+unknown.length+'건'),btn('발주 검토',()=>navigate('purchase')));
  panel.append(review);
 }
 panel.append(e('h2','납기·진행 현황'));
 const rows=sorted(running).flatMap(p=>p.children.filter(c=>!completed(c)).map(c=>[childLabel(p,c),projectCustomerLabel(p),c.product+' × '+(c.qty??'미정'),pill(p.planned?'예정':validDate(p.due)?'확정':'미정',p.planned||!validDate(p.due)?'warn':'good'),formatDate(p),deliveryRegion(p.address),c.dates.ship?'출고 완료':pill(dd(p.due),(!p.planned&&diff(p.due)!==null&&diff(p.due)<=0)?'danger':''),progressWithProcess(c,p),btn('보기',()=>projectDialog(p))]));
 panel.append(rows.length?table(['프로젝트','고객사','제품','구분','납기일','납기처','D-Day','진행',''],rows):empty('등록된 진행 프로젝트가 없습니다.'));

}
function nextProjectCheck(p,c){
 if(p.cancelled)return '수주 취소';
 if(isHeld(p))return '보류';
 if(completed(c))return '완료';
 if(c.dates.ship)return '설치 완료';
 const fabricated=projectWorkStatus(p,c,'fabricate')==='done';
 const packed=projectWorkStatus(p,c,'pack')==='done';
 if(paintStatus(c)==='unknown'&&(fabricated||packed))return '도장 여부';
 if(packed)return '출고 완료';
 if(fabricated){
  if(paintStatus(c)==='yes'&&projectWorkStatus(p,c,'paint')!=='done')return '도장 완료';
  return c.dispatch?'포장 완료':'출고 형태';
 }
 if(childPurchaseComplete(p,c))return '제작 완료';
 return c.dates.request?'발주 완료':'생산요청서';
}
function projectMobileSummary(p,children){
 const list=e('div',undefined,'ws-project-mobile');
 const nextOnly=p.cancelled||isHeld(p);
 for(const c of children){
  const stage=stages.findLast(([key])=>applicable(c,key)&&projectStepComplete(p,c,key));
  const product=e('div',undefined,'ws-project-product');
  const name=e('strong',c.product+' × '+(c.qty??'미정'));
  const heading=append(e('div',undefined,'ws-project-product-heading'),name);
  product.append(e('small',childLabel(p,c)),heading);
  if(!p.cancelled){
   const {done,total,percent}=productProgress(c,p);
   heading.append(e('span',percent+'%','ws-project-percent'));
   const lastStage=!nextOnly&&!completed(c)&&stage?' · 마지막 완료: '+stage[1]:'';
   product.append(e('span',done+'/'+total+'단계 완료'+lastStage,'ws-project-count'));
  }
  if(nextOnly)product.append(e('span',nextProjectCheck(p,c)));
  else if(!completed(c))product.append(e('span','다음 확인 · '+nextProjectCheck(p,c),'ws-project-next'));
  if(c.dispatch)product.append(e('span','출고 형태 · '+c.dispatch));
  const process=processSummary(p,c,true,true);
  if(process)product.append(process);
  list.append(product);
 }
 return list;
}
function projectStageCell(p,c,key){
 if(p.cancelled)return '—';
 if(key==='purchase')return projectPurchaseBadge(p,c);
 if(key==='dispatch')return isHeld(p)?dispatchName(c):btn(dispatchName(c),()=>dispatchDialog(p,c),c.dispatch?'ws-pill good':'ws-pill warn');
 if(key==='paint'&&paintStatus(c)==='unknown')return isHeld(p)?'미확인':btn('미확인',()=>projectDialog(p),'ws-pill warn');
 if(!applicable(c,key))return '—';
 const date=c.dates[key];
 const status=manufacturingColumns.includes(key)?projectWorkStatus(p,c,key):date?'done':'waiting';
 const label=date||(status==='done'?'완료':status==='working'?'작업 중':'미완료');
 const style=status==='done'?'ws-pill good':status==='working'?'ws-pill warn':'';
 const text=label+(key==='paint'?' · '+paintColorLabel(c):'');
 return isHeld(p)?pill(text,style.replace('ws-pill','').trim()):btn(text,()=>stageDialog(p,c,key),style);
}
function projectPage(){
 panel.dataset.projectMode=projectListMode;
 const projects=sorted(db.projects);
 const modes=[['active','진행 프로젝트','프로젝트 관리'],['held','보류 보관함','보류 프로젝트'],['history','완료·취소 이력','완료·취소 프로젝트']];
 const current=modes.find(([key])=>key===projectListMode);
 section(current[2],[btn('Excel용 CSV',exportProjects),btn('새 프로젝트',()=>projectDialog(),'primary')]);
 const tabs=e('div',undefined,'ws-actions ws-project-mode-tabs');
 for(const [key,label] of modes){
  const count=projects.filter(p=>projectListChildren(p,key).length).length;
  const tab=btn(label+' ('+count+')',()=>{projectQuery='';projectListMode=key;render()},projectListMode===key?'primary':'');
  tab.setAttribute('aria-pressed',String(projectListMode===key));tabs.append(tab);
 }
 panel.append(tabs);
 if(projectListMode==='held')row('보류 프로젝트는 진행 현황, 일정, 발주 필요수량 및 현장 작업 목록에서 제외됩니다. 정보와 이력은 보관됩니다.');
 const search=input(panel,'프로젝트 검색',projectQuery,'search',{placeholder:'P15, 업체명, 지역, 품목'});
 search.id='ws-project-search';
 search.parentElement.className='ws-project-search';
 const results=e('div');
 panel.append(results);
 const sharedIssues=quoteWorkflow&&factoryMode()?new Map(Object.entries(db.productionRequests||{})):null;
 let linkTimer;
 search.oninput=()=>{projectQuery=search.value;showProjects()};
 showProjects();

 function showProjects(){
  clearTimeout(linkTimer);
  const terms=projectQuery.normalize('NFKC').toLowerCase().trim()
   .replace(/\bp\s+(?=\d)/g,'p').replace(/(\d)\s*[-–]\s*(?=\d)/g,'$1-').split(/\s+/)
   .map(value=>({code:projectNumberKey(value),text:searchKey(value)})).filter(term=>term.text);
  const searching=terms.length>0;
  const matches=projects.map(p=>({p,children:projectListChildren(p,projectListMode)}))
   .filter(({p,children})=>children.length&&(!searching||projectMatches(p,terms,children)));
  results.replaceChildren();
  if(!matches.length){
   const message=empty(searching?'현재 목록에 검색 조건과 일치하는 프로젝트가 없습니다.':projectListMode==='held'?'보류 프로젝트가 없습니다.':projectListMode==='history'?'완료·취소 이력이 없습니다.':'진행 프로젝트가 없습니다.');
   message.setAttribute('role','status');
   results.append(message);
   return;
  }
  const requestActions=quoteWorkflow&&quoteAccess()?new Map():null;
  const requestStatus=e('div',undefined,'ws-actions');requestStatus.hidden=true;
  if(requestActions)results.append(requestStatus);
  for(const {p,children} of matches){
   const detail=btn('정보 수정 / 제품 추가',()=>projectDialog(p));
   const issue=sharedIssues?.get(p.id);
   const canChangeDue=representativeCanChangeDue(p);
   const actions=append(e('div',undefined,'ws-actions'),detail);
   if(!viewing()&&!p.cancelled&&projectListMode!=='history'){
    actions.append(btn(isHeld(p)?'보류 해제':'보류 처리',()=>projectHoldDialog(p),isHeld(p)?'primary':'ws-hold-button'));
   }
   if(issue)actions.prepend(btn('생산요청서 보기',()=>quoteWorkflow.openSharedProductionRequest(p,issue)));
   if(canChangeDue)actions.prepend(btn('납기일 수정',()=>representativeDueDialog(p)));
   requestActions?.set(p.id,actions);
   results.append(projectCard(p,children,actions,searching));
  }
  if(requestActions){
   const loadLinks=()=>{if(requestStatus.isConnected)void linkProductionRequests(requestActions,requestStatus);};
   if(searching)linkTimer=setTimeout(loadLinks,180);else loadLinks();
  }
 }
}
function projectHoldDialog(p){
 if(viewing()||p.cancelled)return;
 const held=isHeld(p),d=dialog(p.code+' · '+(held?'보류 해제':'보류 처리'));
 d.append(e('p',projectCustomerLabel(p)),e('p',held?'확정 또는 예정으로 전환하면 진행 목록과 관련 집계에 다시 반영됩니다.':'진행·일정·발주 집계와 현장 작업 목록에서 제외합니다. 기존 정보와 발주·제조 이력은 유지합니다.'));
 const status=held?input(d,'재개 상태',p.holdPreviousStatus==='planned'||(!p.holdPreviousStatus&&p.planned)?'planned':'confirmed','text',{choices:projectStatusChoices.filter(x=>x.value!=='held')}):{value:'held'};
 controls(d,async()=>{
  const current=db.projects.find(x=>x.id===p.id);
  if(!current||current.cancelled||isHeld(current)!==held){alert('프로젝트 상태가 변경되었습니다. 새로고침해 주세요.');return false}
  if(!confirm(p.code+' 프로젝트를 '+projectStatusLabels[status.value]+' 상태로 변경할까요?'))return false;
  const next=clone(db),target=next.projects.find(x=>x.id===p.id);
  setProjectScheduleStatus(target,status.value);
  const items=majorProjectChanges(current,target);
  if(items.length)(next.changes??=[]).push({id:crypto.randomUUID(),projectId:target.id,projectCode:target.code,customer:target.customer,changedAt:new Date().toISOString(),items});
  return saveDB(next);
 },held?'보류 해제':'보류 처리');
}
function projectNumberKey(value){
 const match=/^p?(\d+)(?:-(\d+))?$/i.exec(value);
 return match?match.slice(1).filter(Boolean).map(number=>number.replace(/^0+(?=\d)/,'')).join('-'):'';
}
function representativeCanChangeDue(p){
 return representative()&&Boolean(p?.id)&&!p.cancelled&&!isHeld(p)&&
  (Object.hasOwn(db.productionRequests||{},p.id)||p.children.some(c=>validDate(c.dates?.request)));
}
function representativeDueDialog(p){
 if(!representativeCanChangeDue(p))return;
 const d=dialog('납기일 수정');
 const fields=e('div',undefined,'ws-grid');
 const date=input(fields,'새 납기일',validDate(p.due)?p.due:'','date',{required:true});
 const planned=input(fields,'납기 예정',p.planned===true,'checkbox');
 const feedback=e('p',undefined,'qt-status');feedback.setAttribute('role','status');
 let saving=false,finished=false,attempt=null;
 const close=btn('닫기',()=>d.close());
 const reload=btn('최신 납기일 불러오기',async()=>{
  reload.disabled=true;
  try{
   await load();
   const latest=db.projects.find(project=>project.id===p.id);
   if(representativeCanChangeDue(latest))representativeDueDialog(latest);
   else feedback.textContent='현재 프로젝트의 납기일 수정 상태를 확인해 주세요.';
  }finally{reload.disabled=false;}
 });reload.hidden=true;
 const save=btn('납기일 저장',async()=>{
  if(saving||finished)return;
  if(!validDate(date.value)){feedback.textContent='납기일을 선택해 주세요.';date.focus();return;}
  if(!attempt||attempt.p_due!==date.value||attempt.p_planned!==planned.checked){
   attempt={p_project_id:p.id,p_expected_due:p.due||'',p_expected_due_note:p.dueText||'',
    p_expected_planned:p.planned===true,p_due:date.value,p_planned:planned.checked,p_operation:crypto.randomUUID()};
  }
  saving=save.disabled=close.disabled=date.disabled=planned.disabled=true;
  feedback.textContent='납기일 저장 중…';
  try{
   await token();
   const result=await request('/rest/v1/rpc/workmemo_change_project_due',attempt);
   if(result.result==='saved'||result.result==='unchanged'){
    finished=true;
    feedback.textContent=result.result==='saved'?'납기일을 반영했어요.':'현재 납기일과 같아요.';
    if(result.result==='saved')await load();
   }else if(['conflict','not_issued','unavailable'].includes(result.result)){
    finished=true;reload.hidden=false;
    feedback.textContent=result.result==='conflict'?'프로젝트의 납기 정보가 바뀌었어요. 최신 납기일을 불러와 주세요.':'생산요청서 발행 상태를 다시 확인해 주세요.';
   }else feedback.textContent='입력한 납기일을 확인해 주세요.';
  }catch{feedback.textContent='저장 여부를 확인하지 못했어요. 다시 눌러 확인해 주세요.';}
  finally{saving=close.disabled=false;save.disabled=date.disabled=planned.disabled=finished;}
 },'primary');
 d.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
 d.append(e('p',p.code+' · '+projectCustomerLabel(p)),e('p','현재 납기 · '+formatDate(p)+(p.planned?' (예정)':'')),
  fields,append(e('div',undefined,'ws-actions'),save,reload,close),feedback);
}
function projectMatches(p,terms,children=p.children){
 const codes=[p.code,...children.map(c=>childLabel(p,c))].map(projectNumberKey);
 const text=[p.code,projectCustomerLabel(p),p.address,...children.flatMap(c=>[c.product,c.spec])].map(searchKey).join(' ');
 return terms.every(term=>term.code?codes.includes(term.code):text.includes(term.text));
}
function projectCard(p,children,actions,searching){
 const status=p.cancelled?'수주 취소':isHeld(p)?'보류':children.length&&children.every(completed)?'완료':projectStatusLabels[projectScheduleStatus(p)];
 const card=e('section',undefined,'ws-card');
 const info=append(e('div'),e('h3',p.code+' · '+projectCustomerLabel(p)),append(e('p'),e('span',(isHeld(p)?p.due||projectDueMemo(p)||'납기 미정':formatDate(p))+' · '),pill(status,isHeld(p)?'warn':status==='확정'?'good':'')));
 const key=p.id||p.code;
 card.dataset.projectAnchor=key;
 const details=table(['제품번호','품목 / 규격','수량','생산요청서','발주','제작','도장','출고 형태','포장','출고','설치','상태'],
  children.map(c=>[childLabel(p,c),c.product+(c.spec?' / '+c.spec:''),c.qty,
   ...productionColumns.map(([column])=>projectStageCell(p,c,column)),p.cancelled?pill('수주 취소','danger'):progressWithProcess(c,p)]));
 details.id='ws-project-stages-'+key;
 details.classList.add('ws-project-stages');
 const toggle=btn('공정 상세 펼치기',()=>{
  if(expandedProjectStages.has(key))expandedProjectStages.delete(key);else expandedProjectStages.add(key);
  setExpanded();
 },'ws-project-stage-toggle');
 toggle.setAttribute('aria-controls',details.id);
 card.append(append(e('div',undefined,'ws-top'),info,actions),projectMobileSummary(p,children),toggle,details);
 setExpanded();
 return card;

 function setExpanded(){
  const expanded=expandedProjectStages.has(key);
  details.classList.toggle('is-expanded',expanded);
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.textContent=expanded?'공정 상세 접기':'공정 상세 펼치기';
 }
}
async function linkProductionRequests(actions,feedback){
 feedback.hidden=true;
 try{
  const records=await quoteWorkflow.projectProductionRequests([...actions.keys()]);
  if(!feedback.isConnected)return;
  for(const record of records){
   actions.get(record.project_id)?.prepend(btn('생산요청서 보기',()=>quoteWorkflow.openProjectProductionRequest(record)));
  }
 }catch{
  if(!feedback.isConnected)return;
  feedback.replaceChildren(e('span','생산요청서 연결을 불러오지 못했어요.'),
   btn('다시 불러오기',()=>linkProductionRequests(actions,feedback)));
  feedback.hidden=false;
 }
}
function dialog(title){
 popup?.remove();
 const current=e('dialog',undefined,'ws-dialog');
 popup=current;document.body.append(current);current.append(e('h1',title));
 current.addEventListener('close',()=>{current.remove();if(popup===current)popup=null;},{once:true});
 current.showModal();return current;
}
function input(parent,label,value='',type='text',opts={}){
 const l=e('label',label),x=e(opts.choices?'select':type==='textarea'?'textarea':'input');
 if(opts.choices){
  x.setAttribute('aria-label',label);
  for(const v of opts.choices){const op=e('option',typeof v==='string'?v:v.label);op.value=typeof v==='string'?v:v.value;x.append(op)}
 }else if(type!=='textarea')x.type=type;
 x.value=value??'';if(opts.required)x.required=true;if(opts.min!==undefined)x.min=opts.min;if(opts.step)x.step=opts.step;if(opts.placeholder)x.placeholder=opts.placeholder;
 if(type==='checkbox'){x.checked=Boolean(value);l.className='ws-check';l.prepend(x)}else l.append(x);
 parent.append(l);return x
}
function whitePaintChoice(colorField){
 return btn('화이트',()=>{
  colorField.value='화이트';
  colorField.dispatchEvent(new Event('input',{bubbles:true}));
 },'ws-paint-choice');
}
function controls(d,save,label='저장'){if(viewing()){d.querySelectorAll('input,textarea,select,button').forEach(x=>x.disabled=true);d.append(btn('닫기',()=>d.close()));return}const actions=e('div',undefined,'ws-actions');actions.append(btn(label,async()=>{const b=actions.firstChild;if(b.disabled)return;b.disabled=true;try{if(await save())d.close()}finally{b.disabled=false}},'primary'),btn('취소',()=>d.close()));d.append(actions)}
function motorPurchaseFields(parent,line,catalog){
 const registered=db.materials.find(material=>material.id===line.materialId);
 const prefix=pistolMotorName+' · ';
 const savedSpec=line.spec?.startsWith(prefix)?line.spec.slice(prefix.length):'';
 const savedRating=pistolMotorRating(savedSpec)||
  (registered?.name===pistolMotorName&&registered.unit==='EA'?pistolMotorRating(registered.spec):null);
 const pistol=line.motorType==='pistol'||Boolean(savedRating);
 const initial={
  voltage:String(line.voltage||savedRating?.voltage||''),phase:line.phase??savedRating?.phase??'',
  frequency:String(line.frequency||savedRating?.frequency||''),horsepower:String(line.horsepower||savedRating?.horsepower||'')
 };
 const legacyWithoutPhase=pistol&&!initial.phase&&Boolean(line.materialId&&line.spec);
 const choices=catalog.filter(material=>!material.spec.startsWith(prefix));
 if(!pistol&&line.materialId&&!choices.some(material=>material.id===line.materialId))
  choices.push({id:line.materialId,spec:line.spec||'기존 종류',supplier:line.supplier});
 const material=input(parent,'모터 종류',pistol?'pistol':line.materialId||'','text',{choices:[
  {value:'',label:'종류 선택'},{value:'pistol',label:pistolMotorName},
  ...choices.map(m=>({value:m.id,label:m.spec}))
 ]});
 const ratings=e('div',undefined,'ws-grid ws-motor-ratings');
 const options=(values,unit)=>[{value:'',label:'선택'},...values.map(value=>({value,label:value+unit}))];
 const voltage=input(ratings,'전압',initial.voltage,'text',{choices:options(pistolMotorVoltages,'V')});
 const phase=input(ratings,'전기 상',initial.phase,'text',{choices:[
  {value:'',label:legacyWithoutPhase?'상 미지정 (기존 기록)':'선택'},
  ...[...pistolMotorPhases].map(([value,label])=>({value,label}))
 ]});
 const frequency=input(ratings,'주파수',initial.frequency,'text',{choices:options(pistolMotorFrequencies,'Hz')});
 const horsepower=input(ratings,'마력',initial.horsepower,'text',{choices:options([...pistolMotorModels.keys()],'마력')});
 const model=input(ratings,'모델',pistolMotorModels.get(horsepower.value)||'');
 model.readOnly=true;
 const vendorNames=[...new Set([...db.suppliers.map(s=>s.name),...(line.supplier?[line.supplier]:[])])];
 const supplier=input(ratings,'구매처',line.supplier||'','text',{choices:[{value:'',label:'구매처 선택'},...vendorNames]});
 const getSpec=()=>pistolMotorSpec(voltage.value,frequency.value,horsepower.value,phase.value);
 function refresh(){
  ratings.hidden=material.value!=='pistol';
  model.value=pistolMotorModels.get(horsepower.value)||'';
  const item=pistolMotorStockItem(db.materials,getSpec());
  if(!supplier.value&&item?.supplier)supplier.value=db.suppliers.find(s=>s.id===item.supplier)?.name||'';
 }
 material.onchange=voltage.onchange=phase.onchange=frequency.onchange=horsepower.onchange=refresh;
 parent.append(ratings);refresh();
 return ()=>{
  if(material.value==='pistol'){
   if(legacyWithoutPhase&&!phase.value&&voltage.value===initial.voltage&&frequency.value===initial.frequency&&horsepower.value===initial.horsepower)
    return {...line,supplier:supplier.value};
   const spec=getSpec(),item=pistolMotorStockItem(db.materials,spec);
   return {motorType:'pistol',voltage:voltage.value,phase:phase.value,frequency:frequency.value,horsepower:horsepower.value,
    materialId:item?.id||'',spec:spec?prefix+spec:'',supplier:supplier.value};
  }
  const chosen=choices.find(m=>m.id===material.value);
  return {materialId:material.value,spec:chosen?.spec||'',supplier:chosen?.supplier||''};
 };
}
function glassPurchaseFields(parent,line){
 const choices=db.materials.filter(m=>String(m.name||'').replace(/\s/g,'')==='기본유리'&&m.unit==='EA')
  .map(m=>({id:m.id,label:m.spec||m.name,spec:'기본유리 · '+(m.spec||m.name)}));
 const isBasic=line.glassType==='basic';
 if(isBasic&&line.materialId){
  const saved={id:line.materialId,label:line.spec?.replace(/^기본유리 · /,'')||'기존 기본유리',spec:line.spec||''};
  const index=choices.findIndex(m=>m.id===line.materialId);
  if(index<0)choices.push(saved);
  else if(saved.spec)choices[index]=saved;
 }
 const type=input(parent,'유리 구분',isBasic?'basic':'custom','text',{choices:[
  {value:'basic',label:'기본유리'},{value:'custom',label:'맞춤유리'}
 ]});
 const basicGroup=e('div'),customGroup=e('div');
 const basic=input(basicGroup,'기본유리 규격',isBasic?line.materialId||'':choices.length===1?choices[0].id:'','text',{choices:[
  {value:'',label:'규격 선택'},...choices.map(m=>({value:m.id,label:m.label}))
 ]});
 const custom=input(customGroup,'맞춤유리 규격',isBasic?'':line.spec||'','text',{placeholder:'예: 830 × 1765 × 5T'});
 basicGroup.append(e('small','비축 재고 사용 · 프로젝트별 발주 대상 아님'));
 parent.append(basicGroup,customGroup);
 function refresh(){
  basicGroup.hidden=type.value!=='basic';
  customGroup.hidden=type.value!=='custom';
 }
 type.onchange=refresh;refresh();
 return ()=>{
  if(type.value==='basic'){
   const selected=choices.find(m=>m.id===basic.value);
   return {glassType:'basic',materialId:selected?.id||'',spec:selected?.spec||''};
  }
  // Keep the old custom specification exactly as before, so past orders still match.
  return {glassType:'custom',spec:custom.value.trim()};
 };
}
function purchaseDetailEditor(parent,p,key,label){
 const card=e('div',undefined,'ws-child'),rows=e('div'),entries=[];
 parent.append(card);card.append(e('h3',label));
 const old=purchaseDetails(p,key),count=categoryCount(p,key);
 const mode=input(card,key==='glass'?'유리 필요 여부':'발주 필요 여부',count===0?'none':old.length||knownCount(count)&&count>0?'needed':'unknown','text',{choices:[{value:'unknown',label:'미확인'},{value:'none',label:key==='glass'?'유리 불필요':'발주 불필요'},{value:'needed',label:'필요수량 입력'}]});
 card.append(rows);
 const catalog=hasManualPurchaseSpec(key)?[]:purchaseMaterialChoices(key);
 function addLine(line={}){
  const lineBox=e('div',undefined,'ws-child'),grid=e('div',undefined,'ws-grid');
  lineBox.append(grid);rows.append(lineBox);
  let supplier,material,spec,meshMaterial,meshPaint,meshCustomPaint,readMotor,readGlass;
  if(key==='glass'){
   readGlass=glassPurchaseFields(grid,line);
  }else if(key==='gauge'){
   spec=input(grid,'차압계 규격 / 모델',line.spec||'','text',{placeholder:'도면에 적힌 규격 또는 모델'});
   supplier=input(grid,'구매처 (선택)',line.supplier||'');
  }else if(key==='mesh'){
   const [legacySize,legacyMaterial]=(line.spec||'').split(' · ');
   const savedSize=line.meshSize||legacySize||'';
   const savedMaterial=line.meshMaterial||(['SUS','STEEL'].includes(legacyMaterial)?legacyMaterial:'');
   const sizes=[...new Set([...meshSizes(),...(savedSize?[savedSize]:[])])];
   spec=input(grid,'펀칭망 종류 / 규격 (mm)',savedSize,'text',{choices:[{value:'',label:'규격 선택'},...sizes]});
   meshMaterial=input(grid,'재질 (선택)',savedMaterial,'text',{choices:[{value:'',label:'미지정'},'SUS','STEEL']});
   const paintGroup=e('div'),customGroup=e('div');
   meshPaint=input(paintGroup,'펀칭망 도장색상',line.meshPaintColor||'','text',{choices:meshPaintColors});
   meshCustomPaint=input(customGroup,'펀칭망 지정 색상',line.meshCustomColor||'','text',{placeholder:'예: RAL 9010'});
   grid.append(paintGroup,customGroup);
   function refreshMeshPaint(){
    const steel=meshMaterial.value==='STEEL';
    paintGroup.hidden=!steel;
    customGroup.hidden=!steel||meshPaint.value!=='custom';
   }
   meshMaterial.onchange=meshPaint.onchange=refreshMeshPaint;
   refreshMeshPaint();
   supplier=input(grid,'구매처 (선택)',line.supplier||'');
  }else if(key==='damper'){
   spec=input(grid,'댐퍼 규격',line.spec||'','text',{placeholder:'예: Ø200, Ø250'});
   supplier=input(grid,'구매처 (선택)',line.supplier||'');
  }else if(key==='motor'){
   readMotor=motorPurchaseFields(grid,line,catalog);
  }else{
   const suppliers=[...new Set(catalog.map(m=>m.supplier))];
   const names=[...new Set([...suppliers,...(line.supplier?[line.supplier]:[])])];
   supplier=input(grid,'구매처',line.supplier||'','text',{choices:[{value:'',label:'구매처 선택'},...names]});
   material=input(grid,'필터 종류','','text',{choices:[]});
   function populate(selected){
    material.replaceChildren();
    const choices=catalog.filter(m=>m.supplier===supplier.value);
    if(selected&&line.materialId===selected&&supplier.value===line.supplier&&!choices.some(m=>m.id===selected))
     choices.push({id:selected,spec:line.spec||'기존 종류',supplier:line.supplier});
    for(const m of [{id:'',spec:'종류 선택'},...choices]){
     const option=e('option',m.spec);option.value=m.id;material.append(option);
    }
    material.value=choices.some(m=>m.id===selected)?selected:'';
    material.disabled=!supplier.value;
   }
   populate(line.materialId||'');
   supplier.onchange=()=>populate('');
  }
  const quantity=input(grid,key==='gauge'?'전체 필요수량':'필요수량',line.qty??'','number',{min:1,step:1});
  const entry={line,quantity,read(){
   const qty=quantity.value===''?null:Number(quantity.value);
   if(key==='glass')return {...readGlass(),qty};
   if(key==='mesh'){
    const steel=meshMaterial.value==='STEEL';
    const color=steel?meshPaint.value:'',customColor=color==='custom'?meshCustomPaint.value.trim():'';
    if(color==='custom'&&!customColor)throw Error('펀칭망 지정 색상을 입력해 주세요.');
    return {meshSize:spec.value,meshMaterial:meshMaterial.value,meshPaintColor:color,meshCustomColor:customColor,
     spec:meshPurchaseSpec(spec.value,meshMaterial.value,color,customColor),supplier:supplier.value.trim(),qty};
   }
   if(key==='gauge'||key==='damper')return {spec:spec.value.trim(),supplier:supplier.value.trim(),qty};
   if(key==='motor')return {...readMotor(),qty};
   const chosen=catalog.find(x=>x.id===material.value);
   const selected=material.value===line.materialId?line:{};
   return {supplier:supplier.value,materialId:material.value,spec:chosen?.spec||selected.spec||'',qty};
  }};
  entries.push(entry);
  const remove=btn('품목행 제거',()=>{entries.splice(entries.indexOf(entry),1);lineBox.remove()});
  lineBox.append(remove);
 }
 const plus=btn('＋ '+label+' 추가',()=>addLine());card.append(plus);
 if(old.length)old.forEach(addLine);
 else if(knownCount(count)&&count>0)addLine({qty:count});
 function toggle(){const show=mode.value==='needed';rows.hidden=plus.hidden=!show;if(show&&!entries.length)addLine()}
 mode.onchange=toggle;toggle();
 return {read(){
  if(mode.value!=='needed')return {count:mode.value==='none'?0:null,lines:[]};
  if(entries.some(x=>x.quantity.validity.badInput||x.quantity.value!==''&&(!Number.isSafeInteger(Number(x.quantity.value))||Number(x.quantity.value)<=0)))throw Error(label+' 수량은 1 이상의 정수로 입력하세요.');
  const lines=entries.map(x=>x.read());
  return {count:lines.length&&lines.every(x=>knownCount(x.qty)&&x.qty>0)?lines.reduce((n,l)=>n+l.qty,0):null,lines};
 }};
}
function purchaseNeedDialog(existing){
 if(viewing()||!existing||existing.cancelled||isHeld(existing))return;
 const p=clone(existing),d=dialog(p.code+' · '+p.customer+' · 발주 필요수량');
 d.append(e('p',p.product+(p.spec?' · '+p.spec:'')+' × '+(p.qty??'미확인')),e('p','납기: '+formatDate(p)+' · '+projectPurchaseStatus(p)));
 const detailEditors={};let controlCount;
 if(!viewing()){
  const orderGrid=e('div');
  d.append(e('h2','제품별 발주 필요수량'),e('p','이미 발주한 수량도 포함해 제품 전체에 필요한 수량을 입력하세요. 저장하면 같은 규격의 기존 발주를 반영해 추가 발주 수량을 계산합니다. 유리는 기본유리와 맞춤유리를 구분하여 입력하세요. 기본유리는 비축 재고 사용 품목으로 개별 발주 대상에서 제외합니다. 수정한 품목만 저장하며 기존 내용 변경 시 확인합니다.'),orderGrid);
  for(const [key,label] of purchaseCategories)if(detailedCategories.includes(key))detailEditors[key]=purchaseDetailEditor(orderGrid,p,key,label);
  controlCount=input(orderGrid,'컨트롤 필요수량 (0 = 보고 불필요, 공란 = 수량 미확인)',categoryCount(p,'control')??'','number',{min:0,step:1});
 }

 const initial={};
 // Capture the form as opened. Do not rewrite a category merely because a legacy record
 // renders as a newer input shape (e.g. a motor spec normalized by the catalog).
 for(const key of detailedCategories){try{initial[key]=detailEditors[key].read()}catch{initial[key]=null}}
 initial.control={count:controlCount.value===''?null:Number(controlCount.value),lines:[]};
 controls(d,async()=>{
  const values={};
  try{
   for(const key of detailedCategories)values[key]=detailEditors[key].read();
   if(controlCount.validity.badInput||controlCount.value!==''&&!knownCount(Number(controlCount.value)))throw Error('컨트롤 수량은 0 이상의 정수로 입력하세요.');
   values.control={count:controlCount.value===''?null:Number(controlCount.value),lines:[]};
  }catch(err){alert(err.message);return false}
  const edits=purchaseFormEdits(p,initial,values);
  if(!edits.length)return true;
  const current=purchaseUnits(db.projects).find(x=>x.id===p.id);
  if(!current||current.cancelled||isHeld(current)||!unshipped(current)||JSON.stringify(purchaseProducts(current))!==JSON.stringify(purchaseProducts(p))||
   edits.some(change=>purchaseInputSignature(purchaseInputSnapshot(current,change.key))!==purchaseInputSignature(change.before))){
   alert('다른 화면에서 제품 또는 해당 품목이 먼저 수정되었습니다. 기존 입력값을 보호하기 위해 저장을 중단합니다. 새로고침 후 다시 수정해 주세요.');
   return false;
  }
  const warnings=[];
  if(edits.some(change=>change.key==='glass')&&basicGlassReclassificationNeedsReview(current,values.glass.lines))
   warnings.push('기존 맞춤유리 발주 기록이 있습니다. 기본유리로 구분을 변경하면 프로젝트별 발주 대상에서 제외됩니다. 기존 발주 이력은 그대로 유지됩니다.');
  const oldMeshOrders=categoryPurchases(current,'mesh').flatMap(r=>recordedPurchaseDetails(r,'mesh')||[]);
  if(edits.some(change=>change.key==='mesh')&&values.mesh.lines.some(l=>l.meshMaterial==='STEEL'&&l.meshPaintColor&&!purchaseDetails(current,'mesh').some(old=>old.spec===l.spec&&(old.supplier||'')===l.supplier)&&oldMeshOrders.some(old=>
   old.spec===meshPurchaseSpec(l.meshSize,'STEEL','','')&&(old.supplier||'')===l.supplier
  )))warnings.push('색상 정보가 없는 기존 STEEL 펀칭망 발주 기록이 있습니다. 색상을 지정하면 다른 규격으로 집계될 수 있으므로 기존 발주분을 확인해 주세요.');
  const confirmation=purchaseEditConfirmation(edits,warnings);
  if(confirmation&&!confirm(confirmation))return false;
  const next=clone(db);
  const motorChange=edits.find(change=>change.key==='motor');
  for(const line of motorChange?.after.lines||[]){
   if(line.motorType!=='pistol'||line.materialId)continue;
   const spec=pistolMotorSpec(line.voltage,line.frequency,line.horsepower,line.phase);
   if(!spec)continue;
   let item=pistolMotorStockItem(next.materials,spec);
   if(!item){
    item={id:crypto.randomUUID(),name:pistolMotorName,spec,unit:'EA',supplier:'',stock:null,stockDate:'',lead:null};
    next.materials.push(item);
   }
   line.materialId=item.id;
  }
  const by=session?.user?.email||session?.user?.id||'계정 미확인',at=new Date().toISOString();
  updatePurchaseUnits(next,[p.id],x=>applyPurchaseInputEdits(x,edits,by,at));
  return saveDB(next);
 },'발주 필요수량 저장');
}
function projectDialog(existing){
 const p=existing?clone(existing):{id:crypto.randomUUID(),code:idLabel(db.nextId),customer:'',due:'',dueText:'',planned:false,contact:'',phone:'',address:'',note:'',children:[],nextChild:1};
 const d=dialog(p.code+(viewing()?' · 상세':existing?' · 수정':' · 새 프로젝트')),g=e('div',undefined,'ws-grid');d.append(g);
 const customer=input(g,'고객사',p.customer,'text',{required:true}),due=input(g,'납기일',p.due,'date'),dueText=input(g,'납기 메모 (날짜 미정 시)',projectDueMemo(p)),contact=input(g,'고객사 담당자',p.contact),phone=input(g,'연락처',p.phone,'tel'),address=input(g,'납기처 / 주소',p.address),scheduleStatus=input(g,'프로젝트 상태',projectScheduleStatus(p),'text',{choices:projectStatusChoices}),cancelled=input(d,'수주 취소',p.cancelled||false,'checkbox'),note=input(d,'프로젝트 비고',p.note,'textarea');
 if(existing)d.append(e('p','발주 상태 · '+(projectPurchaseComplete(p)?'완료':'미완료')));
 const list=e('div'),entries=[],processViews=[];d.append(e('h2','제품 정보'),list);
 function addChild(c){
  const obj=c||{id:crypto.randomUUID(),seq:p.nextChild++,product:'',spec:'',qty:1,paint:'unknown',install:false,note:'',dates:{}};
  const card=e('div',undefined,'ws-child'),grid=e('div',undefined,'ws-grid'),stage=e('div',undefined,'ws-stage');card.append(e('h3',childLabel(p,obj)));
  if(c){
   const view=e('div',undefined,'mfg-project-detail');
   processViews.push({c,view});
   card.append(view);
  }
  card.append(grid);
  const product=input(grid,'품목',obj.product,'text',{required:true,placeholder:'에어샤워기 / 패스박스'}),spec=input(grid,'규격·모델',obj.spec),quantity=input(grid,'수량',obj.qty,'number',{min:1,step:1}),remarks=input(grid,'현장 전달사항',obj.note),paint=input(card,'도장 여부',paintStatus(obj),'text',{choices:[{value:'unknown',label:'미확인'},{value:'yes',label:'있음'},{value:'no',label:'없음'}]}),install=input(card,'설치 있음',obj.install,'checkbox');
  const paintField=e('div',undefined,'ws-paint-field');
  const paintColor=input(paintField,'도장 색상',obj.paintColor||'','text',{placeholder:'예: 아이보리, 화이트, RAL 7035'});
  paintField.append(whitePaintChoice(paintColor));
  card.append(paintField);
  card.append(stage);const dates={};for(const [k,label] of productionColumns.filter(([k])=>k!=='purchase'))dates[k]=k==='dispatch'?input(stage,label,obj.dispatch||'','text',{choices:dispatchOptions}):input(stage,label+' 완료일',obj.dates[k]||'','date');
  function sync(){paintColor.disabled=paint.value!=='yes';paintField.hidden=paintColor.disabled;for(const k of ['paint','install']){dates[k].disabled=!(k==='paint'?paint.value==='yes':install.checked);dates[k].parentElement.hidden=dates[k].disabled}}
  paint.onchange=install.onchange=sync;sync();
  const office=viewing()?{value:''}:input(card,'사무실 비고',obj.office||'');const entry={office,obj,product,spec,quantity,remarks,paint,paintColor,install,dates,card};entries.push(entry);if(!c)card.append(btn('이 제품 제거',()=>{entries.splice(entries.indexOf(entry),1);card.remove()}));list.append(card)
 }
 p.children.forEach(addChild);if(!viewing()){if(!p.children.length)addChild();d.append(btn('＋ 제품 추가',()=>addChild()))}
 function showProcessStates(){
  for(const {c,view} of processViews){
   const summary=processSummary(p,c,false,['projects','dashboard'].includes(page));
   view.hidden=!summary;
   view.replaceChildren(...(summary?[summary]:[]));
  }
 }
 if(processViews.length){
  showProcessStates();
  d.addEventListener('workmemo-process-state',showProcessStates);
  void refreshVisibleProcesses();
 }
 controls(d,async()=>{
  if(!customer.value.trim()||!entries.length||entries.some(x=>!x.product.value.trim()||(x.quantity.value!==''&&(!Number.isInteger(Number(x.quantity.value))||Number(x.quantity.value)<=0)))){alert('고객사, 제품명, 양의 정수 수량을 확인하세요.');return false}
  if(dueText.value.trim()==='보류'){alert('보류는 프로젝트 상태에서 선택해 주세요.');return false}
  const changingHold=Boolean(existing)&&isHeld(existing)!==(scheduleStatus.value==='held');
  if(changingHold&&!confirm(p.code+' 프로젝트를 '+projectStatusLabels[scheduleStatus.value]+' 상태로 변경할까요?'))return false;
  p.customer=customer.value.trim();p.due=due.value;setProjectScheduleStatus(p,scheduleStatus.value,dueText.value.trim());p.contact=contact.value.trim();p.phone=phone.value.trim();p.address=address.value.trim();p.cancelled=cancelled.checked;p.cancelledAt=p.cancelled?(existing?.cancelledAt||new Date().toISOString()):'';p.note=note.value.trim();
  p.children=entries.map(x=>({...x.obj,dispatch:x.dates.dispatch.value,office:x.office.value,product:x.product.value.trim(),spec:x.spec.value.trim(),qty:qty(x.quantity.value),note:x.remarks.value.trim(),paint:x.paint.value==='yes'?true:x.paint.value==='no'?'none':'unknown',paintColor:x.paint.value==='yes'?x.paintColor.value.trim():'',install:x.install.checked,dates:{...Object.fromEntries(stages.filter(([k])=>k!=='purchase'&&(k!=='paint'&&k!=='install'||(k==='paint'?x.paint.value==='yes':x.install.checked))).map(([k])=>[k,x.dates[k].value])),purchase:x.obj.dates.purchase||''}}));
  if(p.children.some(c=>!c.dispatch&&c.dates.pack&&c.dates.pack!==existing?.children.find(old=>old.id===c.id)?.dates.pack)&&!confirm('출고 형태가 미확인인 제품이 있습니다. 그대로 포장일을 기록할까요?'))return false;
  if(p.children.some(c=>stages.some(([k])=>c.dates[k]&&(!validDate(c.dates[k])||c.dates[k]>today()))||c.dates.install&&(!c.dates.ship||c.dates.install<c.dates.ship))){alert('완료일은 오늘 이전이어야 하며 설치일은 출고일 이후여야 합니다.');return false}
  const next=clone(db);
  let changes;
  if(existing){
   if(fingerprint(existing)!==fingerprint(p))p.changed=true;
   next.projects=next.projects.map(x=>x.id===p.id?p:x);
   changes=majorProjectChanges(existing,p);
  }else{
   p.code=idLabel(next.nextId++);
   next.projects.push(p);
   const status=p.cancelled?'취소':projectStatusLabels[projectScheduleStatus(p)];
   changes=[{field:'새 프로젝트 등록',before:'미등록',after:status+' · 납기 '+formatDate(p)}];
  }
  if(changes.length){
   (next.changes??=[]).push({
    id:crypto.randomUUID(),projectId:p.id,projectCode:p.code,
    customer:p.customer,changedAt:new Date().toISOString(),items:changes
   });
  }
  return saveDB(next)
 })
 if(representativeCanChangeDue(existing)){
  d.firstElementChild.after(append(e('div',undefined,'ws-actions'),btn('납기일 수정',()=>representativeDueDialog(p),'primary')));
 }
}
function stageDialog(p,c,k){if(viewing()||isHeld(p))return projectDialog(p);
 if(k==='purchase')return;
 if(k==='pack'&&!c.dispatch&&!c.dates.pack&&!confirm('출고 형태가 미확인입니다. 그대로 포장일을 기록할까요?'))return;
 const d=dialog(childLabel(p,c)+' · '+stages.find(x=>x[0]===k)[1]),date=input(d,'완료일 (비우면 미완료)',c.dates[k]||today(),'date');
 controls(d,async()=>{
  if(date.value&&(!validDate(date.value)||date.value>today())){alert('오늘 이전 날짜를 선택하세요.');return false}
  const next=clone(db),child=next.projects.find(x=>x.id===p.id).children.find(x=>x.id===c.id);
  child.dates[k]=date.value;
  if(child.dates.install&&(!child.dates.ship||child.dates.install<child.dates.ship)){alert('설치일은 출고일 이후여야 합니다. 설치 완료일도 확인해주세요.');return false}
  return saveDB(next)
 })
}
function shiftMonth(value,n){
 return new Date(Date.UTC(+value.slice(0,4),+value.slice(5,7)-1+n,1)).toISOString().slice(0,7);
}
function monthCalendar(value){
 const first=value+'-01',start=new Date(first+'T00:00:00Z').getUTCDay();
 const last=Number(offset(shiftMonth(value,1)+'-01',-1).slice(-2));
 const cal=e('div',undefined,'ws-calendar');
 ['일','월','화','수','목','금','토'].forEach(x=>cal.append(e('div',x,'ws-cal-head')));
 for(let i=0;i<start;i++)cal.append(e('div','','ws-cal-cell'));
 for(let n=1;n<=last;n++){
  const dt=value+'-'+String(n).padStart(2,'0'),cell=e('div',undefined,'ws-cal-cell'+(dt===today()?' today':''));
  cell.append(e('strong',n));
  for(const p of db.projects.filter(p=>!isHeld(p)&&p.due===dt)){
   const b=btn(p.code+deliveryRegionTag(p.address)+' '+p.customer+(p.planned?' (예정)':''),()=>projectDialog(p),'event'+(p.planned?' planned':''));
   b.style.whiteSpace='normal';cell.append(b);
  }
  for(const ev of db.events.filter(x=>x.date===dt)){
   const b=btn(ev.title,()=>eventDialog(ev,dt),'event');b.style.whiteSpace='normal';cell.append(b);
  }
  cal.append(cell);
 }
 for(let i=(start+last)%7;i&&i<7;i++)cal.append(e('div','','ws-cal-cell'));
 panel.append(e('h2',value.replace('-','년 ')+'월'),cal);
}
function calendar(){
 const current=today().slice(0,7);
 const latestStart=shiftMonth(current,1);
 if(!month)month=current;
 if(month>latestStart)month=latestStart;
 const shift=n=>{month=shiftMonth(month,n);render()};
 section('일정관리',[btn('＋ 기타 일정',()=>eventDialog(null,today()),'primary')]);
 const forward=btn('다음 ›',()=>shift(1));forward.disabled=month>=latestStart;
 panel.append(append(e('div',undefined,'ws-actions'),btn('‹ 이전',()=>shift(-1)),forward,btn('이번 달',()=>{month='';render()})));
 monthCalendar(month);
 monthCalendar(shiftMonth(month,1));
 panel.append(e('h2','납기일 미정'),...db.projects.filter(p=>active(p)&&!isHeld(p)&&!validDate(p.due)).map(p=>btn(p.code+deliveryRegionTag(p.address)+' · '+p.customer+' · '+formatDate(p),()=>projectDialog(p))))
}
function eventDialog(ev,date){
 const d=dialog(viewing()?'일정 상세':ev?'일정 수정':'기타 일정 추가'),title=input(d,'일정명',ev?.title||''),dt=input(d,'일자',ev?.date||date,'date'),notes=input(d,'비고',ev?.note||'','textarea');
 controls(d,async()=>{if(!title.value.trim()||!validDate(dt.value)){alert('일정명과 일자를 확인하세요.');return false}const next=clone(db),record={id:ev?.id||crypto.randomUUID(),title:title.value.trim(),date:dt.value,note:notes.value.trim()};next.events=ev?next.events.map(x=>x.id===ev.id?record:x):[...next.events,record];return saveDB(next)});
 if(ev)d.append(btn('일정 삭제',async()=>{if(confirm('이 일정을 삭제할까요?')){const next=clone(db);next.events=next.events.filter(x=>x.id!==ev.id);if(await saveDB(next))d.close()}}))
}
function fieldPage(){
 const start=today(),end=new Date(Date.UTC(+start.slice(0,4),+start.slice(5,7)+1,1)).toISOString().slice(0,10),cutoff=offset(end,-1);
 const paper=e('div',undefined,'delivery');paper.dataset.printLayout='summary';
 function print(layout){
  paper.dataset.printLayout=layout;
  printPending=true;window.print()
 }
 const summaryPrint=btn('큰 글씨 요약 인쇄',()=>print('summary'),'primary');
 const detailPrint=btn('상세 인쇄 / PDF',()=>print('detail'));
 section('현장 전달용',[summaryPrint,detailPrint]);
 const settings=e('div',undefined,'ws-field-range ws-no-print');
 const period=input(settings,'출력 범위',fieldRange.mode,'text',{choices:[
  {value:'all',label:'이번 달·다음 달 및 납기 미정'},
  {value:'week',label:'납기 경과 및 오늘부터 7일'},
  {value:'custom',label:'납기 기간 지정'}
 ]});
 const dates=e('div',undefined,'ws-field-dates');
 const from=input(dates,'납기 시작일',fieldRange.from,'date');
 const through=input(dates,'납기 종료일',fieldRange.through,'date');
 from.max=through.max=cutoff;
 const count=e('p');count.setAttribute('aria-live','polite');
 settings.append(dates,count);panel.append(settings);
 const printed=factoryMode()?'인쇄 이력은 사무실에서 관리합니다.':window.publicStaff?'인쇄 이력은 로그인 후 확인할 수 있습니다.':lastFieldPrint?'마지막 인쇄 창 종료: '+changedAtText(lastFieldPrint.printed_at)+' · '+(lastFieldPrint.printed_by===workspaceOwner?'관리자':'직원 계정'):printLogError?'마지막 인쇄 기록을 불러오지 못했습니다.':printLogLoaded?'아직 인쇄 기록이 없습니다.':'마지막 인쇄 기록 확인 중…';
 row(printed+' · 브라우저는 실제 출력과 취소를 구분하지 못합니다.','ws-print-status ws-no-print');
 if(!printLogLoaded)loadLastFieldPrint();
 panel.append(e('style',`
 .delivery{max-width:920px;margin:auto;background:white;padding:20px;color:#172535;font-family:"Malgun Gothic",sans-serif}
 .delivery .issue{display:flex;justify-content:space-between;align-items:baseline;border-bottom:3px solid #172535;padding-bottom:9px;font-size:14px}
 .issue strong{font-size:22px}
 .delivery .month{font-size:19px;font-weight:bold;color:#184b76;margin:16px 0 0;border-bottom:2px solid #34546c;padding-bottom:5px;break-after:avoid}
 .delivery .shipment{display:grid;grid-template-columns:15% 52% 33%;padding:13px 0;border-bottom:1px solid #9daab4;break-inside:avoid;overflow-wrap:anywhere}
 .delivery .when{text-align:center;padding:0 5px;font-size:15px;line-height:1.35}
 .when strong,.when span,.destination span,.destination strong{display:block}
 .when strong{font-size:24px;letter-spacing:-1px}
 .when .notice{color:#a62d27;font-weight:700;border:1px solid currentColor;margin:5px auto;font-size:14px;width:fit-content;padding:1px 5px}
 .delivery .goods{border-left:5px solid #527da2;padding:0 12px;min-width:0}
 .delivery .tentative .goods{border-left:5px dashed #ac641d}
 .goods .client{font-size:17px;font-weight:bold}
 .goods .product{font-weight:700;font-size:18px;line-height:1.4;margin:3px 0}
 .goods .product+.route{font-size:14px;font-weight:bold}
 .goods .item+.item{border-top:1px dashed #aab5be;margin-top:7px;padding-top:6px}
 .goods .checks{font-size:14px;display:flex;gap:11px;flex-wrap:wrap;margin-top:4px}
 .checks span{white-space:nowrap}
 .goods .fieldnote{font-size:14px;white-space:pre-wrap}
 .delivery .destination{padding-left:12px;border-left:1px solid #b7c2ca;font-size:16px;line-height:1.45}
 .destination strong{font-size:17px;margin-bottom:6px}
 .destination .phone{font-weight:bold;font-variant-numeric:tabular-nums}
 @media screen and (max-width:650px){.delivery{padding:8px}.delivery .shipment{grid-template-columns:23% 77%}.delivery .destination{grid-column:2;padding-top:9px}.delivery .issue{flex-wrap:wrap}.when strong{font-size:19px}.goods .product{font-size:16px}}
 .delivery .next-check{display:none}
 @media print{
  @page{size:A4 portrait;margin:10mm 9mm}
  body.workspace-wide{padding:0;background:white;max-width:none}
  #desk>footer,#state,#accessBadge,#workspace-nav,#workspace-panel>.ws-top,.ws-no-print,dialog{display:none!important}
  .delivery{padding:0;color:black;max-width:none;font-size:13pt;line-height:1.3}
  .delivery .shipment{padding:3mm 0;grid-template-columns:14% 48% 38%}
  .delivery .goods{padding:0 2.5mm}
  .delivery .destination{padding-left:2.5mm;font-size:14pt}
  .delivery .goods .checks,.delivery .goods .fieldnote,.delivery .goods .route,.delivery .when .notice{font-size:13pt}
  .delivery .goods .product,.delivery .destination strong,.delivery .goods .client{font-size:15pt}
  .delivery .when{font-size:13pt}
  .delivery .when strong{font-size:21pt}
  .delivery .month{margin-top:3mm}
  .delivery .issue{break-after:avoid}
  .delivery .item{break-inside:avoid}
  .delivery[data-print-layout="summary"] .checks,.delivery[data-print-layout="summary"] .fieldnote{display:none}
  .delivery[data-print-layout="summary"] .next-check{display:block;font-size:13pt}
 }
 `));
 panel.append(paper);
 function updatePaper(){
  Object.assign(fieldRange,{mode:period.value,from:from.value,through:through.value});
  const custom=fieldRange.mode==='custom';
  dates.hidden=!custom;
  const after=custom?fieldRange.from:'';
  const until=custom?fieldRange.through:fieldRange.mode==='week'?offset(start,6):cutoff;
  const invalid=custom&&(!validDate(after)||!validDate(until)||after>until||until>cutoff);
  const projects=invalid?[]:sorted(db.projects.filter(p=>eligibleForField(p,until)&&
   (fieldRange.mode==='all'||validDate(p.due)&&(!after||p.due>=after))));
  summaryPrint.disabled=detailPrint.disabled=!projects.length;
  count.textContent=invalid?'시작일과 종료일을 선택하세요. 다음 달 말까지 지정할 수 있습니다.':
   projects.length+'건 · 큰 글씨를 유지하므로 건수가 많으면 여러 장으로 나뉩니다.';
  const span=after?after+' ~ '+until:fieldRange.mode==='week'?'납기 경과 포함 · '+until+'까지':'미출고 · '+cutoff+'까지';
  renderFieldPaper(paper,projects,start,span);
 }
 period.onchange=from.onchange=through.onchange=updatePaper;
 updatePaper();
}
function renderFieldPaper(paper,projects,start,span){
 paper.replaceChildren(append(e('div',undefined,'issue'),e('strong','생산 · 납품 일정표'),e('span','출력일 '+start+'  |  '+span)));
 let previous='';
 for(const p of projects){
  const dated=validDate(p.due),dt=dated?new Date(p.due+'T00:00:00Z'):null;
  const monthName=dated?dt.getUTCFullYear()+'년 '+(dt.getUTCMonth()+1)+'월':'날짜 미정';
  if(previous!==monthName){paper.append(e('div',monthName,'month'));previous=monthName}
  const when=e('div',undefined,'when'),goods=e('div',undefined,'goods'),dest=e('div',undefined,'destination');
  if(dated)when.append(e('span','일월화수목금토'[dt.getUTCDay()]+'요일'),e('strong',dt.getUTCDate()+'일'));
  else when.append(e('span',p.dueText||'미정'));
  if(p.planned||!dated||p.due<start||p.due===start)when.append(e('span',p.planned?'예정':!dated?'미확정':p.due<start?'납기 경과':'오늘','notice'));
  goods.append(e('div',p.customer||'고객사 미정','client'));
  for(const c of p.children.filter(x=>!x.dates.ship)){
   const item=e('div',undefined,'item'),checks=e('div',undefined,'checks');
   item.append(e('div',c.product+(c.spec?' · '+c.spec:'')+'  × '+(c.qty??'수량 미정'),'product'),e('div',childLabel(p,c)+'  |  '+(c.dispatch||'출고 형태 미확인'),'route'));
   for(const [key,label] of [['fabricate','제작'],['paint','도장'],['pack','포장'],['ship','출고']]){
    if(key==='paint'&&paintStatus(c)==='no')continue;
    if(key==='paint'&&paintStatus(c)==='unknown'){checks.append(e('span','도장: 미확인'));continue}
    checks.append(e('span',(c.dates[key]?'☑ ':'□ ')+label+(key==='paint'?' · '+paintColorLabel(c):'')))
   }
   item.append(checks,e('div','다음 확인 · '+nextProjectCheck(p,c),'next-check'));if(c.note)item.append(e('div',c.note,'fieldnote'));goods.append(item)
  }
  dest.append(e('strong',p.address||'납기처 미정'),e('span',p.contact||'담당자 __________'),e('span',p.phone||'연락처 __________','phone'));
  paper.append(append(e('div',undefined,'shipment'+(p.planned?' tentative':'')),when,goods,dest))
 }
 if(!projects.length)paper.append(empty('전달할 미출고 프로젝트가 없습니다.'));
}
function completedPurchaseDialog(){
 const d=dialog('발주 완료 이력');
 const orders=sorted(purchaseUnits(db.projects).filter(p=>!p.cancelled&&!isHeld(p)&&!purchasePending(p)&&(p.children[0].dates.purchase||lastProjectPurchase(p))));
 d.classList.add('ws-purchase-history-dialog');
 d.append(orders.length?purchaseOverviewList(orders):empty('발주 완료 기록이 없습니다.'),btn('닫기',()=>d.close()));
}
function inventoryProjection(workspace,asOf){
 const items=new Map(),incompleteShipped=new Set(),incompletePending=new Set();
 for(const material of workspace.materials){
  if(material.unit!=='EA'||!(/모터|필터/.test(material.name)))continue;
  items.set(material.id,{
   material,hasCount:numeric(material.stock)&&validDate(material.stockDate)&&material.stockDate<=asOf,
   received:0,shipped:0,expected:0,required:0,countDayMovement:false,current:null,remaining:null
  });
 }
 const firstCount=[...items.values()].filter(x=>x.hasCount).map(x=>x.material.stockDate).sort()[0];
 for(const review of workspace.reviews)for(const line of review.lines){
  const item=items.get(line.material);
  if(!item?.hasCount||line.unit!==item.material.unit)continue;
  const countDay=item.material.stockDate;
  for(const order of lineOrders(line)){
   const {confirmed,assumed,pending}=receiptState(order,asOf);
   if(confirmed&&order.receivedDate>countDay)item.received+=confirmed;
   if(confirmed&&order.receivedDate===countDay)item.countDayMovement=true;
   if(validDate(order.date)&&order.date>countDay&&order.date<=asOf)item.expected+=assumed+pending;
  }
 }
 for(const product of purchaseUnits(workspace.projects)){
  const {ship,request}=product.children[0].dates;
  if(ship){
   if(!firstCount||(validDate(ship)&&(ship<firstCount||ship>asOf)))continue;
  }else if(product.cancelled||product.planned||isHeld(product)||!validDate(request)||request>asOf)continue;
  for(const category of ['motor','filter']){
   const count=categoryCount(product,category),lines=purchaseDetails(product,category);
   if(count===0)continue;
   let linkedCount=0;
   for(const line of lines){
    const item=items.get(line.materialId);
    if(!item||!knownCount(line.qty)||line.qty===0)continue;
    linkedCount+=line.qty;
    if(!ship)item.required+=line.qty;
    else if(item.hasCount&&validDate(ship)){
     if(ship===item.material.stockDate)item.countDayMovement=true;
     if(ship>item.material.stockDate)item.shipped+=line.qty;
    }
   }
   if(!knownCount(count)||count!==linkedCount||(ship&&!validDate(ship))){
    (ship?incompleteShipped:incompletePending).add(product.code);
   }
  }
 }
 for(const item of items.values()){
  if(!item.hasCount)continue;
  item.current=item.material.stock+item.received-item.shipped;
  item.remaining=item.current+item.expected-item.required;
 }
 return {items,incompleteShipped,incompletePending};
}
function inventoryProjectionCell(item,key){
 if(!item)return '—';
 const n=item[key];
 if(n===null)return '실측 필요';
 const cell=e('strong',n<0?'부족 '+moneyless(-n,item.material.unit):moneyless(n,item.material.unit),n<0?'ws-danger':'');
 if(item.countDayMovement)return append(e('div'),cell,e('p','실측 당일 변동 확인'));
 return cell;
}
function inventoryProjectionDetails(item){
 const d=dialog(item.material.name+' · 재고 계산 근거'),unit=item.material.unit;
 d.append(e('p',item.material.spec||''),table(['항목','수량'],[
  [item.material.stockDate+' 실측',moneyless(item.material.stock,unit)],
  ['실측 이후 실제 입고',moneyless(item.received,unit)],
  ['실측 이후 출고 차감',moneyless(item.shipped,unit)],
  ['전산 현재고 (추정)',inventoryProjectionCell(item,'current')],
  ['실측 이후 발주분 중 입고 미확인',moneyless(item.expected,unit)],
  ['미출고 확정건의 필요수량',moneyless(item.required,unit)],
  ['납품 후 예상 잔량',inventoryProjectionCell(item,'remaining')]
 ]),e('p','출고 완료일에 연결된 필요수량을 사용량으로 계산합니다. 실측일 당일의 입출고는 이미 실측에 반영된 것으로 보고 계산에서 제외합니다.'),btn('닫기',()=>d.close()));
}
function purchasePage(){
 section('재고·발주 관리',[btn('새 발주 검토',reviewDialog,'primary')]);
 panel.append(append(e('div',undefined,'ws-actions'),...([['review','발주 검토 / 이력'],['material','품목·재고'],['supplier','공급처']].map(([k,n])=>btn(n,()=>{purchaseTab=k;render()},purchaseTab===k?'primary':'')))));
 if(purchaseTab==='review'){
  const ps=sorted(pending()),basis=purchaseReviewBasis(ps),nr=basis?.reviewDate;
  const review=append(e('div',undefined,'ws-card'),e('h3','다음 최소 검토일'),e('strong',nr?nr+' · '+dd(nr):ps.length?'납기 미정 · 확인 필요':'미발주 제품 없음',nr&&diff(nr)<=0?'ws-danger':''));
  if(basis)review.append(e('p',reviewBasisText(basis)));
  review.append(e('p','납기 예정 건도 포함하여 미발주 또는 재확인이 필요한 제품 중 가장 빠른 납기일의 10일 전입니다.'));
  panel.append(review);
  panel.append(e('h2','생산요청서 완료 · 자재별 필요수량'));
  row('미출고 제품별 생산요청서가 완료된 경우에 집계합니다. 납기 예정 건도 포함하며, 미확인 수량은 별도로 표시합니다.');
  const units=purchaseUnits(db.projects);
  const totalRows=purchaseCategories.flatMap(([key,label])=>{
   if(key==='control')return [];
   if(key==='glass')label='맞춤유리';
   const t=purchaseTotals(units,key);
   const action=label+(t.orderable?' 전체 발주완료':' 전체 변경 확인');
   const ordered=[label,t.required+'개',t.pending+'개',t.unknown+'건',t.unconfirmed+'건',t.ids.length?btn(action,()=>completeCategoryPurchases(key,t.ids),'primary'):'—'];
   if(key!=='glass')return [ordered];
   const basic=basicGlassSummary(units);
   return [['기본유리 (재고 사용)',basic.required+'개','—',basic.unknown+'건',basic.unconfirmed+'건','—'],ordered];
  });
  panel.append(table(['종류','총 필요수량','남은 발주수량','수량 미확인','규격 미확인',''],totalRows));
  panel.append(e('h2','미발주 자재 상세 합계'));
  const detailTotals=new Map();
  for(const p of units.filter(purchaseReady))for(const key of detailedCategories){
   if(!outstandingCategory(p,key))continue;
   for(const line of categoryPurchaseBalance(p,key).details){
    const label=purchaseCategories.find(([k])=>k===key)[1],supplier=line.supplier||'—',spec=key==='glass'?glassDetailLabel(line):line.spec||'규격 미확인';
    const groupKey=JSON.stringify([label,supplier,spec]);
    const item=detailTotals.get(groupKey)||{label,supplier,spec,qty:0,codes:new Set()};
    item.qty+=line.qty;item.codes.add(p.code);detailTotals.set(groupKey,item);
   }
  }
  if(detailTotals.size)panel.append(table(['품목','구매처','규격 / 종류','남은 발주수량','프로젝트'],[...detailTotals.values()].map(x=>[x.label,x.supplier,x.spec,x.qty+'개',[...x.codes].join(', ')])));
  else panel.append(empty('미발주 세부 품목이 없습니다.'));
  panel.append(append(e('div',undefined,'ws-top'),e('h2','제품별 발주 현황'),btn('발주 완료 이력 (출고 포함)',completedPurchaseDialog)));
  const openOrders=sorted(units.filter(p=>!p.cancelled&&!isHeld(p)&&unshipped(p)));
  const overviewModes=[['all','전체 미출고',openOrders],['pending','미발주',ps],['done','발주완료',openOrders.filter(p=>!purchasePending(p))]];
  panel.append(append(e('div',undefined,'ws-actions'),...overviewModes.map(([key,label,projects])=>btn(label+' ('+projects.length+')',()=>{purchaseOverviewFilter=key;render()},purchaseOverviewFilter===key?'primary':''))));
  row('필요수량·규격과 실제 발주량을 구분합니다. 맞춤유리는 실제 발주일, 수령 예정일과 실제 수령 상태를 별도로 표시합니다. 다른 품목은 발주완료 기록 일시 기준이며, 컨트롤은 보고 기록, 기본유리는 재고 사용입니다.');
  const projectOrders=overviewModes.find(([key])=>key===purchaseOverviewFilter)[2];
  panel.append(projectOrders.length?purchaseOverviewList(projectOrders):empty('해당 제품이 없습니다.'));
  panel.append(e('h2','발주 검토 및 주문 기록'));row('발주일 + 10일(달력일) 자동 입고 기준. 실제 입고 확인은 자동 처리보다 우선합니다. 자동 입고는 추정이며 실측 재고와 별도입니다.');
  for(const r of [...db.reviews].reverse()){
   const card=append(e('div',undefined,'ws-card'),e('h3',r.date+' · '+(r.projects.map(x=>x.code).join(', ')||'개별 자재 발주')),e('p',r.note||''));
   if(r.lines.some(l=>l.verified===null))card.append(e('p','* 미입고 미확인분을 차감하지 않은 부족량입니다.'));
   if(r.lines.length)card.append(table(['품목 / 규격','필요','검토 당시 실측','검토 당시 미입고','부족','실제 발주','발주일','입고예정수량','입고 상태 / 날짜'],r.lines.map(l=>[l.label,moneyless(l.required,l.unit),moneyless(l.stock,l.unit),moneyless(l.verified,l.unit),moneyless(l.shortage,l.unit)+(l.verified===null?'*':''),moneyless(orderTotal(l),l.unit),lineOrders(l).map(o=>o.date).join(' / ')||'—',pendingCell([l]),receiptDescription(l)])));
   else card.append(e('p','추가 필요품 없음으로 검토'));
   card.append(btn('검토 근거 보기',()=>reviewDetails(r)));if(r.lines.length)card.append(btn('추가 발주 기록',()=>orderDialog(r)));if(r.lines.some(l=>lineOrders(l).length))card.append(btn('실제 입고 확인',()=>receiptDialog(r)));panel.append(card)
  }
  if(!db.reviews.length)panel.append(empty('발주 검토 기록이 없습니다.'));
 }else if(purchaseTab==='material'){
  const projection=inventoryProjection(db,today());
  const supplierName=m=>db.suppliers.find(s=>s.id===m.supplier)?.name||'미지정';
  panel.append(append(e('div',undefined,'ws-actions'),btn('품목 추가',()=>materialDialog(),'primary'),btn('Excel용 CSV',()=>{
   csv('품목재고-'+today()+'.csv',['품목','규격','단위','공급처','실측재고','실측일','전산 현재고(추정)','납품 후 예상 잔량','입고예정수량','자동입고 누계(추정)','실제입고 누계','자동입고 기준(일)'],db.materials.map(m=>{
    const item=projection.items.get(m.id);
    return [m.name,materialSpecLabel(m),m.unit,supplierName(m),m.stock,m.stockDate,item?.current,item?.remaining,pendingText(materialLines(m)),materialReceipt(m,'assumed'),materialReceipt(m,'confirmed'),AUTO_RECEIPT_DAYS];
   }));
  })));
  row('EA 단위 모터·필터의 전산 현재고는 실측 이후 실제 입고와 출고 완료분으로 계산합니다. 납품 후 예상 잔량은 여기에 실측 이후 발주한 입고 미확인분을 더하고, 생산요청서가 완료된 미출고 확정건의 필요수량을 뺍니다.');
  if(projection.incompleteShipped.size||projection.incompletePending.size){
   const shipped=[...projection.incompleteShipped].sort().join(', '),pending=[...projection.incompletePending].sort().join(', ');
   const warnings=[];
   if(shipped)warnings.push('출고분 '+projection.incompleteShipped.size+'건 ('+shipped+')');
   if(pending)warnings.push('미출고분 '+projection.incompletePending.size+'건 ('+pending+')');
   row('모터·필터 수량 또는 규격 미확인 · '+warnings.join(' / ')+'. 계산값에는 확인된 품목만 반영됩니다.','ws-danger');
  }
  row('입고예정은 발주일별로 표시하며 10일째 자동입고(추정)로 이동합니다. 실제로 도착하면 발주 기록에서 실제 입고를 확인해 주세요.');
  panel.append(db.materials.length?table(['품목','규격 / 사양','전산 현재고 (추정)','납품 후 예상 잔량','재고 단위','공급처','기존 참고','실측 재고','실측일','입고예정수량','자동입고 누계(추정)','실제입고 누계'],db.materials.map(m=>{
   const item=projection.items.get(m.id);
   const actions=append(e('div',undefined,'ws-actions'),btn('수정',()=>materialDialog(m)));
   if(item?.hasCount)actions.append(btn('계산 근거',()=>inventoryProjectionDetails(item)));
   return [purchaseRowTitle(m.name,actions),materialSpecLabel(m),inventoryProjectionCell(item,'current'),inventoryProjectionCell(item,'remaining'),m.unit,supplierName(m),moneyless(m.reference,m.unit),moneyless(m.stock,m.unit),m.stockDate||'미확인',pendingCell(materialLines(m)),materialReceipt(m,'assumed'),materialReceipt(m,'confirmed')];
  })):empty('품목을 먼저 등록하세요.'));
 }else{
  panel.append(btn('공급처 추가',()=>supplierDialog(),'primary'));
  panel.append(db.suppliers.length?table(['공급처','품목','담당자','연락처','이메일 / 비고'],db.suppliers.map(s=>[
   purchaseRowTitle(s.name,append(e('div',undefined,'ws-actions'),btn('수정',()=>supplierDialog(s)))),
   s.items,s.contact,s.phone,s.note
  ])):empty('공급처가 없습니다.'));
 }
}
function supplierDialog(s){
 const d=dialog(s?'공급처 수정':'공급처 등록'),name=input(d,'공급처명',s?.name||''),items=input(d,'취급 품목',s?.items||''),contact=input(d,'담당자',s?.contact||''),phone=input(d,'연락처',s?.phone||''),notes=input(d,'이메일 / 비고',s?.note||'','textarea');
 controls(d,async()=>{if(!name.value.trim()){alert('공급처명을 입력하세요.');return false}const next=clone(db),obj={id:s?.id||crypto.randomUUID(),name:name.value.trim(),items:items.value.trim(),contact:contact.value.trim(),phone:phone.value.trim(),note:notes.value.trim()};next.suppliers=s?next.suppliers.map(x=>x.id===s.id?obj:x):[...next.suppliers,obj];return saveDB(next)})
}
function materialDialog(m){
 const d=dialog(m?'품목 수정 / 재고 실측':'품목 등록'),g=e('div',undefined,'ws-grid');d.append(g);
 const name=input(g,'품목명',m?.name||''),spec=input(g,'규격 / 모델 / 브랜드',m?.spec||''),unit=input(g,'수량 단위',m?.unit||'EA','text',{choices:['EA','BOX','M','SET','기타']}),supplier=input(g,'공급처',m?.supplier||'','text',{choices:[{label:'미지정',value:''},...db.suppliers.map(s=>({label:s.name,value:s.id}))]}),stock=input(g,'실측 재고 (미확인은 공란)',m?.stock??'','number',{min:0,step:'any'}),stockDate=input(g,'재고 확인일',m?.stockDate||'','date'),lead=input(g,'통상 배송기간 (일)',m?.lead??'','number',{min:0,step:1});
 controls(d,async()=>{if(!name.value.trim()||stock.value!==''&&(!numeric(qty(stock.value))||!validDate(stockDate.value)||stockDate.value>today())||lead.value!==''&&(!Number.isInteger(qty(lead.value))||!numeric(qty(lead.value)))){alert('품목명, 재고 확인일, 유효한 수량 및 배송기간을 입력하세요.');return false}
 if(m&&unit.value!==m.unit&&db.reviews.some(r=>r.lines.some(l=>l.material===m.id))){alert('기존 발주 이력의 단위를 보호하기 위해 새 품목으로 등록하세요.');return false}
 const next=clone(db),obj={...m,id:m?.id||crypto.randomUUID(),name:name.value.trim(),spec:spec.value.trim(),unit:unit.value,supplier:supplier.value,stock:qty(stock.value),stockDate:stock.value===''?'':stockDate.value,lead:qty(lead.value)};next.materials=m?next.materials.map(x=>x.id===m.id?obj:x):[...next.materials,obj];return saveDB(next)})
}
function reviewDetails(r){
 const d=dialog(r.date+' · 검토 근거');d.append(e('p','검토 대상은 저장 당시의 정보입니다. 이후 프로젝트 변경과 별개로 보존됩니다.'));
 d.append(table(['프로젝트','고객사','납기','제품'],r.projects.map(p=>[p.code,p.customer,p.due,p.products.map(c=>c.product+' '+c.spec+' × '+c.qty).join(' / ')])),e('p',r.note||''));
 d.append(btn('닫기',()=>d.close()))
}
function receiptDialog(r){
 const d=dialog('실제 입고 확인'),entries=r.lines.flatMap((l,li)=>lineOrders(l).map(o=>({l,li,o})));
 const pick=input(d,'발주 건','', 'text',{choices:[{label:'선택',value:''},...entries.map(({l,o},i)=>({label:l.label+' · '+o.date+' · '+moneyless(o.qty,l.unit),value:String(i)}))]}),number=input(d,'실제 누적 입고 수량','','number',{min:0,step:'any'}),date=input(d,'실제 입고 확인일',today(),'date');
 d.append(e('p','실제 입고 수량을 등록하면 해당 수량은 자동 입고 추정 대신 실제 입고로 표시됩니다. 부분 입고 시 나머지 수량에는 10일 기준을 적용합니다.'));
 pick.onchange=()=>{const item=entries[Number(pick.value)];if(pick.value!==''&&item){number.value=item.o.received??item.o.qty;date.value=item.o.receivedDate||today()}};
 controls(d,async()=>{
  const item=pick.value===''?null:entries[Number(pick.value)],n=qty(number.value);
  if(!item||n===null||!numeric(n)||n>item.o.qty||!validDate(date.value)||date.value>today()||date.value<item.o.date){alert('발주 건, 실제 입고 수량 및 날짜를 확인하세요.');return false}
  const next=clone(db),line=next.reviews.find(x=>x.id===r.id).lines[item.li],order=item.o.index===-1?line:line.orders[item.o.index];
  Object.assign(order,{received:n,receivedDate:date.value,receiptStatus:n===item.o.qty?'complete':'partial'});
  return saveDB(next)
 },'입고 확인 저장')
}
function orderDialog(r){
 const d=dialog(r.date+' · 추가 발주 기록'),material=input(d,'검토 품목','', 'text',{choices:[{label:'선택',value:''},...r.lines.map(l=>({label:l.label+' ['+l.unit+']',value:l.material}))]}),quantity=input(d,'실제 발주 수량','','number',{min:0,step:'any'}),date=input(d,'발주일',today(),'date'),eta=input(d,'자동 입고 예정일 (발주 + 10일)',autoReceiptDate(today()),'date'),notes=input(d,'비고','','textarea');
 eta.readOnly=true;function estimate(){eta.value=autoReceiptDate(date.value)}
 material.onchange=date.onchange=estimate;
 controls(d,async()=>{if(!material.value||!numeric(qty(quantity.value))||qty(quantity.value)<=0||!validDate(date.value)||date.value>today()||date.value<r.date||eta.value&&(!validDate(eta.value)||eta.value<date.value)){alert('품목, 주문 수량, 검토일 이후 발주일, 예상 입고일을 확인하세요.');return false}
 const next=clone(db),line=next.reviews.find(x=>x.id===r.id).lines.find(l=>l.material===material.value);
 (line.orders??=[]).push({qty:qty(quantity.value),date:date.value,eta:eta.value,note:notes.value.trim()});
 return saveDB(next)
 })
}
function reviewDialog(){
 const candidates=sorted(purchaseUnits(db.projects).filter(p=>purchaseReady(p)&&purchasePending(p)));
 if(!candidates.length){alert('생산요청서가 완료된 미발주 제품이 없습니다.');return}
 const d=dialog('발주 검토 기록'),date=input(d,'검토일',today(),'date'),selected=[],box=e('div',undefined,'ws-card');d.append(e('h3','검토 대상 프로젝트'),e('p','생산요청서 완료 후 아직 발주할 자재가 남은 제품을 대상으로 검토합니다.'),box);
 for(const p of candidates){const check=input(box,p.code+' · '+p.customer+' · '+formatDate(p),true,'checkbox');check.parentElement.style.display='flex';selected.push({p,check})}
 const noNeed=input(d,'추가 필요품 없음 (품목 입력 없이 검토 완료)',false,'checkbox'),linebox=e('div',undefined,'ws-review-list'),entries=[];
 d.append(e('h3','품목별 필요량과 발주 수량'),e('p','선택한 모든 프로젝트의 필요량을 합산하여 입력합니다. 발주일 + 10일 기준으로 입고예정수량을 자동 집계합니다. 미입고 확정분은 실제 재고에 포함되지 않은, 공급처에서 확인한 수량만 적으세요. 미입고 여부를 모르면 공란으로 두세요. 확인되지 않은 주문은 재고에 더하지 않고 실측 재고만으로 부족량을 계산합니다.'),linebox);
 function addLine(){
  if(!db.materials.length){alert('품목·재고 메뉴에서 품목을 등록한 후 검토하세요.');return}
  const card=e('div',undefined,'ws-child'),g=e('div',undefined,'ws-grid');card.append(g);
  const mat=input(g,'품목','', 'text',{choices:[{label:'선택',value:''},...db.materials.map(m=>({label:m.name+' '+materialSpecLabel(m)+' ['+m.unit+']',value:m.id}))]}),need=input(g,'총 필요수량','','number',{min:0,step:'any'}),stock=input(g,'이번 실측 재고','','number',{min:0,step:'any'}),verified=input(g,'확인된 미입고량 (없으면 0)','','number',{min:0,step:'any'}),order=input(g,'실제 발주량 (미발주 시 공란)','','number',{min:0,step:'any'}),orderDate=input(g,'실제 발주일','','date'),eta=input(g,'자동 입고 예정일 (발주 + 10일)','','date'),short=e('p','부족량: 확인 필요','ws-danger');
  function update(){const a=qty(need.value),b=qty(stock.value),c=qty(verified.value),m=db.materials.find(x=>x.id===mat.value);short.textContent='부족량: '+(a!==null&&b!==null&&numeric(a)&&numeric(b)&& (c===null||numeric(c))?calcShortage(a,b,c)+' '+(m?.unit||'')+(c===null?' (미입고 미확인분 미반영)':''):'확인 필요');eta.value=autoReceiptDate(orderDate.value)}
  eta.readOnly=true;[need,stock,verified,orderDate,mat].forEach(x=>x.oninput=update);
  const pendingHint=e('p','');g.append(pendingHint);mat.addEventListener('change',()=>{const m=db.materials.find(x=>x.id===mat.value);pendingHint.textContent=m?'현재 발주 이력상 입고예정: '+pendingText(materialLines(m))+' (실측·단위 확인 후 미입고량 입력)':''});const item={mat,need,stock,verified,order,orderDate,eta};entries.push(item);card.append(short,btn('품목행 제거',()=>{entries.splice(entries.indexOf(item),1);card.remove()}));linebox.append(card)
 }
 d.append(btn('＋ 품목행 추가',addLine));const notes=input(d,'검토 근거·비고', '', 'textarea');
 controls(d,async()=>{
  const targets=selected.filter(x=>x.check.checked).map(x=>x.p);
  if(!validDate(date.value)||date.value>today()||!targets.length||(!entries.length&&!noNeed.checked)||(entries.length&&noNeed.checked)){alert('검토 날짜, 대상 프로젝트와 품목 또는 필요품 없음 여부를 확인하세요.');return false}
  const lines=[];for(const x of entries){const m=db.materials.find(m=>m.id===x.mat.value),required=qty(x.need.value),stock=qty(x.stock.value),verified=qty(x.verified.value),ordered=qty(x.order.value);
   if(!m||required===null||!numeric(required)||[stock,verified,ordered].some(v=>v!==null&&!numeric(v))||ordered>0&&(!validDate(x.orderDate.value)||x.orderDate.value>today())||x.orderDate.value&&(!ordered||!validDate(x.orderDate.value))||x.eta.value&&(!x.orderDate.value||!validDate(x.eta.value)||x.eta.value<x.orderDate.value)||lines.some(l=>l.material===m.id)){alert('품목 중복, 수량, 실제 발주일 또는 예정 입고일을 확인하세요.');return false}
   lines.push({material:m.id,label:m.name+' '+materialSpecLabel(m),unit:m.unit,required,stock,verified,shortage:calcShortage(required,stock,verified),ordered,orderDate:x.orderDate.value,eta:x.eta.value})
  }
  if(lines.some(l=>l.shortage===null)){alert('실측재고가 확인되지 않았습니다. 이번 검토에서 실측 수량을 입력해주세요. 미입고 여부는 모르면 공란으로 남겨도 됩니다.');return false}
  const next=clone(db);next.reviews.push({id:crypto.randomUUID(),date:date.value,projects:targets.map(p=>({id:p.id,code:p.code,customer:p.customer,due:formatDate(p),fingerprint:fingerprint(p),products:p.children.filter(c=>!c.dates.ship).map(c=>({product:c.product,spec:c.spec,qty:c.qty}))})),lines,note:notes.value.trim()});
  for(const l of lines){const m=next.materials.find(m=>m.id===l.material);if(l.stock!==null&&(!m.stockDate||date.value>=m.stockDate)){m.stock=l.stock;m.stockDate=date.value}}
  return saveDB(next)
 },'검토 기록 저장')
}
const quoteWorkflow=window.createQuoteWorkflow?.({
 panel,e,append,btn,section,input,whitePaintChoice,dialog,table,request,storageRequest,token,today,validDate,changedAtText,role:companyRole,
 reloadProjects:()=>{revision=null;if(page==='dashboard')void load();}
});
setInterval(()=>{
 const overview=viewing();
 const officeOverview=officeProcessAccess()&&['dashboard','projects','calendar'].includes(page);
 if((overview||officeOverview)&&!document.hidden&&!popup&&!busy&&!loading)void load({background:window.sharedReader!==true});
},60000);
setInterval(refreshVisibleProcesses,15000);
document.addEventListener('visibilitychange',refreshVisibleProcesses);
setInterval(()=>{if(!['field','projects','dashboard','factory','quotes'].includes(page)&&!popup&&!loading&&revision)render()},60000);
window.addEventListener('beforeunload',ev=>{if(loading){ev.preventDefault();ev.returnValue=''}});
})();
