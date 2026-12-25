/* In-app alerts for the office and representative quote workflow. */
'use strict';
window.createQuoteAlerts=function createQuoteAlerts({panel,e,append,btn,dialog,status,canCall,allowed,changedAtText,openQuote}){
 const api='/rest/v1/';
 const feedPath=api+'workmemo_quote_alerts?select=id,quote_id,location_id,item_id,request_id,kind,title,detail,actor_name,recorded_at,'+
  'quote:workmemo_quotes(quote_number,company_name),receipts:workmemo_quote_alert_reads(read_at)&order=id.desc';
 const pageSize=20;
 let started=false,version=0,unread={total:0,quotes:{}},headerNumber=null,navNumber=null;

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
  setInterval(refresh,15000);
  document.addEventListener('visibilitychange',refresh);
  void refresh();
 }
 async function markRead(id){
  if(await canCall(api+'rpc/workmemo_mark_quote_alert_read',{p_alert_id:id})!==true)throw Error('Alert unavailable');
  void refresh();
 }

 function open(quoteId=null){
  if(!allowed())return;
  const d=dialog('견적 알림');d.classList.add('qt-dialog','qt-alert-dialog');
  const entries=e('div',undefined,'qt-alert-feed'),message=status();
  let before=null,loading=false;
  const more=btn('이전 알림 더 보기',()=>load(false)),reload=btn('새로고침',()=>load(true));
  more.hidden=true;
  d.append(append(e('div',undefined,'qt-alert-actions'),reload,btn('닫기',()=>d.close())),entries,message,more);
  const active=()=>d.isConnected&&d.open;

  function alertCard(row){
   const card=e('section',undefined,'qt-alert-entry');
   let seen=Boolean(row.receipts?.length);
   const state=e('span',seen?'확인함':'새 알림',seen?'qt-alert-seen':'qt-alert-new');
   const actions=e('div',undefined,'qt-alert-actions');
   const view=btn('견적 보기',async()=>{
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
   card.append(append(e('div',undefined,'qt-alert-heading'),e('h2',row.title),state),
    e('p',[row.quote?.quote_number,row.quote?.company_name].filter(Boolean).join(' · '),'qt-alert-quote'),
    e('small',[row.actor_name,changedAtText(row.recorded_at)].filter(Boolean).join(' · ')));
   if(row.detail)card.append(e('p',row.detail,'qt-preline'));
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
    if(reset){entries.replaceChildren();d.scrollTop=0;}
    if(!page.length&&reset)entries.append(e('p','아직 도착한 견적 알림이 없어요.'));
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
   return append(btn('견적 알림',()=>open(),'qt-alert-button'),headerNumber);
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
