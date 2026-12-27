/* In-app alerts for the office and representative quote workflow. */
'use strict';
window.createQuoteAlerts=function createQuoteAlerts({panel,e,append,btn,dialog,status,canCall,allowed,representative,changedAtText,taskBadge,openQuote}){
 const api='/rest/v1/';
 const alertPath=api+'workmemo_quote_alerts';
 const taskField='task_state:workmemo_quote_alert_task';
 const feedPath=alertPath+'?select=id,quote_id,location_id,item_id,request_id,kind,title,detail,actor_name,recorded_at,'+taskField+','+
  'quote:workmemo_quotes(quote_number,company_name),receipts:workmemo_quote_alert_reads(read_at)&order=id.desc';
 const taskLabels={pending:'작업 필요',done:'처리 완료',closed:'이전 요청',sent:'요청 보냄'};
 const pageSize=20;
 let started=false,version=0,unread={total:0,quotes:{}},headerNumber=null,navNumber=null,refreshOpenTasks=null;

 function paintBadge(node,count,text){
  if(!node?.isConnected)return;
  const value=count?text(count):'';
  if(node.textContent!==value)node.textContent=value;
  node.hidden=!count;
 }
 function paintBadges(){
  paintBadge(headerNumber,unread.total,n=>String(n));
  paintBadge(navNumber,unread.total,n=>String(n));
  for(const badge of panel.querySelectorAll('.qt-quote-alert-count')){
   paintBadge(badge,unread.quotes[badge.dataset.quoteId]||0,n=>'새 알림 '+n+'건');
  }
 }
 async function refresh(){
  if(!allowed()||document.hidden)return;
  const update=++version;
  try{
   const data=await canCall(api+'rpc/workmemo_quote_alert_state',{});
   if(update!==version||!allowed()||!Number.isSafeInteger(data?.total)||!data.quotes)return;
   unread=data;
   paintBadges();
  }catch{/* Keep the last known count until the connection recovers. */}
 }
 function start(){
  if(started||!allowed())return;
  started=true;
  const refreshVisible=()=>{
   if(!allowed()||document.hidden)return;
   void refresh();
   void refreshOpenTasks?.();
  };
  setInterval(refreshVisible,15000);
  document.addEventListener('visibilitychange',refreshVisible);
  void refresh();
 }
 async function markRead(id){
  if(await canCall(api+'rpc/workmemo_mark_quote_alert_read',{p_alert_id:id})!==true)throw Error('Alert unavailable');
  void refresh();
 }

 function open(quoteId=null){
  if(!allowed())return;
  const d=dialog('수주 알림');d.classList.add('qt-dialog','qt-alert-dialog');
  const entries=e('div',undefined,'qt-alert-feed'),message=status();
  const tasks=new Map();
  let before=null,loading=false,checkingTasks=false;
  const more=btn('이전 알림 더 보기',()=>load(false)),reload=btn('새로고침',()=>load(true));
  more.hidden=true;
  d.append(append(e('div',undefined,'qt-alert-actions'),reload,btn('닫기',()=>d.close())),entries,message,more);
  const active=()=>d.isConnected&&d.open;

  function showTask(task,state){
   if(task.state===state)return;
   task.state=state;
   const title=taskLabels[state];
   task.slot.replaceChildren(...(title?[taskBadge(state,title)]:[]));
   if(task.mailInstruction){
    const text=state==='pending'?'고객사에 메일로 전송해 주세요.':state==='done'?'고객사 메일 전송 완료':'';
    task.mailInstruction.textContent=text;
    task.mailInstruction.hidden=!text;
   }
  }
  async function refreshTasks(){
   if(!active()){
    if(refreshOpenTasks===refreshTasks)refreshOpenTasks=null;
    return;
   }
   if(loading||checkingTasks)return;
   const waiting=[...tasks].filter(([,task])=>task.state==='pending'||task.state==='closed');
   if(!waiting.length)return;
   checkingTasks=true;
   try{
    for(let i=0;i<waiting.length&&active();i+=75){
     const batch=new Map(waiting.slice(i,i+75));
     const rows=await canCall(alertPath+'?select=id,'+taskField+'&id=in.('+[...batch.keys()].join(',')+')');
     if(!active())return;
     for(const row of rows){
      const task=tasks.get(row.id);
      if(task===batch.get(row.id)&&task)showTask(task,row.task_state);
     }
    }
   }catch{/* Keep the displayed state until the next refresh. */}
   finally{checkingTasks=false;}
  }
  refreshOpenTasks=refreshTasks;

  function alertCard(row){
   const card=e('section',undefined,'qt-alert-entry');
   const outgoing=representative()&&row.kind==='drawing_requested';
   const mailRequest=!representative()&&row.kind==='drawing_changed'&&row.title==='도면 메일 전송지시';
   const title=mailRequest?'수주도면 승인됨':outgoing?'검토도면 요청':row.title.replaceAll('견적','수주');
   let seen=outgoing||Boolean(row.receipts?.length);
   const state=e('span',seen?'확인함':'새 알림',seen?'qt-alert-seen':'qt-alert-new');
   state.hidden=outgoing;
   const task={slot:e('span',undefined,'qt-alert-task')};
   if(mailRequest){task.mailInstruction=e('p');task.mailInstruction.hidden=true;}
   showTask(task,outgoing?'sent':row.task_state);
   tasks.set(row.id,task);
   const actions=e('div',undefined,'qt-alert-actions');
   const view=btn(row.kind==='delivery_due_changed'?'생산요청서 보기':'수주요청서 보기',async()=>{
    view.disabled=true;
    try{
     if(await openQuote(row)&&!seen)await markRead(row.id);
    }catch{/* A failed read stays unread. */}
    finally{view.disabled=false;}
   });
   const confirm=btn('확인',async()=>{
    confirm.disabled=true;
    try{
     await markRead(row.id);
     seen=true;
     state.className='qt-alert-seen';state.textContent='확인함';
     card.classList.remove('qt-alert-unread');
     confirm.hidden=true;
    }catch{message.textContent='확인 상태를 저장하지 못했어요. 다시 눌러 주세요.';}
    finally{confirm.disabled=false;}
   });
   confirm.hidden=seen;
   if(!seen)card.classList.add('qt-alert-unread');
   card.append(append(e('div',undefined,'qt-alert-heading'),e('h2',title),
    append(e('div',undefined,'qt-alert-flags'),task.slot,state)),
    e('p',[row.quote?.quote_number,row.quote?.company_name].filter(Boolean).join(' · '),'qt-alert-quote'),
    e('small',[row.actor_name,changedAtText(row.recorded_at)].filter(Boolean).join(' · ')));
   const requestAlert=row.kind==='request_added'||row.kind==='request_answered';
   const detail=requestAlert?row.detail?.replace(/^견적 공통(?= · |$)/,'수주 공통'):row.detail;
   if(detail)card.append(e('p',detail,'qt-preline'));
   if(task.mailInstruction)card.append(task.mailInstruction);
   card.append(append(actions,view,confirm));
   return card;
  }
  async function load(reset){
   if(loading)return;
   loading=more.disabled=reload.disabled=true;
   message.textContent='알림을 불러오는 중…';
   const query=feedPath+'&limit='+(pageSize+1)+(quoteId?'&quote_id=eq.'+encodeURIComponent(quoteId):'')+
    (!reset&&before?'&id=lt.'+encodeURIComponent(before):'');
   try{
    const rows=await canCall(query);
    if(!active())return;
    if(!Array.isArray(rows))throw Error('Alert feed unavailable');
    const page=rows.slice(0,pageSize);
    if(reset){entries.replaceChildren();tasks.clear();d.scrollTop=0;}
    if(!page.length&&reset)entries.append(e('p','아직 도착한 수주 알림이 없어요.'));
    entries.append(...page.map(alertCard));
    before=page.at(-1)?.id??null;
    more.hidden=rows.length<=pageSize;
    message.textContent='';
    void refresh();
   }catch{if(active())message.textContent='알림을 불러오지 못했어요. 새로고침을 눌러 주세요.';}
   finally{loading=more.disabled=reload.disabled=false;}
  }
  void load(true);
 }

 return {
  start,refresh,paintBadges,
  headerButton(){
   headerNumber=e('span',unread.total||'','qt-alert-number');
   headerNumber.hidden=!unread.total;
   headerNumber.setAttribute('aria-live','polite');
   return append(btn('수주 알림',()=>open(),'qt-alert-button'),headerNumber);
  },
  navigation(button){
   navNumber=e('span',unread.total||'','qt-alert-number');
   navNumber.hidden=!unread.total;
   button.classList.add('qt-alert-button');
   button.append(navNumber);
  },
  badge(quoteId){
   const badge=btn('',()=>open(quoteId),'qt-quote-alert-count');
   badge.dataset.quoteId=quoteId;
   badge.hidden=true;
   return badge;
  }
 };
};
