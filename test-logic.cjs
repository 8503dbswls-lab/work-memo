const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const crypto=require('node:crypto');
class N{
 constructor(){this.children=[];this.dataset={};this.classList={add(){},toggle(){},remove(){}};this.style={}}
 append(...n){this.children.push(...n)} querySelector(){return new N()} addEventListener(){} replaceChildren(){this.children=[]}
}
const nav=new N(),panel=new N(),memo=new N(),sync=new N();
const doc={getElementById(id){return {'workspace-nav':nav,'workspace-panel':panel,'memo-panel':memo,sync}[id]},createElement(){return new N()},body:new N()};
let code=fs.readFileSync('workspace.js','utf8');
code=code.replace(/\}\)\(\);\s*$/, 'globalThis.logic={blank,validDate,offset,diff,dd,completed,completeDate,unshipped,active,applicable,childLabel,stateLabel,fingerprint,pending,nextReview,reviewed,qty,numeric,formula:calcShortage,eligibleForField,orderTotal,setDB:x=>db=x};})();');
const ctx={document:doc,window:{addEventListener(){}},setInterval(){},crypto:crypto.webcrypto,structuredClone,Node:N,Date,Intl,URL,console};
vm.createContext(ctx);vm.runInContext(code,ctx);const l=ctx.logic;
assert.equal(l.validDate('2026-02-30'),false);
assert.equal(l.offset('2027-01-04',-10),'2026-12-25');
assert.equal(l.offset('2026-12-28',-10),'2026-12-18');
assert.equal(l.diff('2026-12-28','2026-12-20'),8);
const c={id:'c1',seq:1,product:'example',spec:'',qty:2,install:true,paint:false,dates:{ship:'2026-12-20'}};
const p={id:'p1',code:'P001',due:'2026-12-28',dueText:'',planned:false,children:[c,{...c,id:'c2',seq:2,dates:{}}]};
assert.equal(l.completed(c),false);assert.equal(l.stateLabel(c),'설치 대기');assert.equal(l.applicable(c,'paint'),false);assert.equal(l.childLabel(p,c),'P001-01');
c.dates.install='2026-12-20';assert.equal(l.completed(c),true);assert.equal(l.completeDate(c),'2026-12-20');
const data=l.blank();data.projects=[p];l.setDB(data);assert.equal(l.nextReview(),'2026-12-18');
data.reviews.push({projects:[{id:p.id,fingerprint:l.fingerprint(p)}]});assert.equal(l.nextReview(),'');
p.children[1].qty=3;assert.equal(l.nextReview(),'2026-12-18');p.planned=true;assert.equal(l.nextReview(),'');
assert.equal(l.formula(12,7,2),3);assert.equal(l.formula(12,null,2),null);assert.equal(l.formula(12,7,null),5);assert.equal(l.eligibleForField(p,'2027-01-31'),true);assert.equal(l.eligibleForField(p,'2026-12-01'),false);assert.equal(l.orderTotal({ordered:3,orders:[{qty:2}]}),5);assert.equal(l.formula(3,7,2),0);
assert.equal(l.qty(''),null);assert.equal(l.qty('0'),0);
console.log('PASS: date math, project IDs, optional paint, installation completion, review invalidation, planned exclusion, shortage, unknown quantity');
