const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto');
class N{constructor(tag=''){this.tag=tag;this.children=[];this.dataset={};this.classList={add(){},toggle(){},remove(){}};this.style={};this.validity={badInput:false};this.value='';this.textContent=''}append(...n){this.children.push(...n)}querySelector(){return new N()}addEventListener(){}setAttribute(){}replaceChildren(){this.children=[]}}
const doc={addEventListener(){},getElementById(){return new N()},createElement(tag){return new N(tag)},body:new N()};
let src=fs.readFileSync('workspace.js','utf8').replace(/\}\)\(\);\s*$/, 'globalThis.logic={purchaseCategories,meshSizes,meshPurchaseSpec,categoryPurchaseBalance,categoryCount,categoryStatus,categoryDetailsReady,allCategoriesDone,recordCategoryPurchase,purchaseTotals,purchaseDetailEditor,setDB:x=>db=x};})();');
const ctx={document:doc,window:{addEventListener(){}},setInterval(){},crypto:crypto.webcrypto,structuredClone,Node:N,Date,Intl,URL,console};
vm.createContext(ctx);vm.runInContext(src,ctx);const l=ctx.logic;
assert.equal(l.purchaseCategories.some(([k])=>k==='mesh'),true);
assert.equal(l.purchaseCategories.some(([k])=>k==='damper'),true);
assert.deepEqual(Array.from(l.meshSizes([{name:'HEPA 필터',spec:'610*762*150'},{name:'필터',spec:'500x500x150'},{name:'모터',spec:'999x999'}])),['610 × 610','610 × 742','610 × 762','610 × 1220','500 × 500']);
const legacy={id:'c1',children:[{id:'c1',product:'테스트',qty:1,dates:{request:'2026-12-01',purchase:'2026-12-02'}}]};
assert.equal(l.categoryCount(legacy,'mesh'),0);assert.equal(l.categoryCount(legacy,'damper'),0);assert.equal(l.allCategoriesDone(legacy),true);
const mesh={...legacy,purchaseCounts:{mesh:3,damper:2},purchaseDetails:{mesh:[{spec:'610 × 610 · SUS',qty:3}],damper:[{spec:'Ø250',qty:2}]}};
assert.equal(l.categoryStatus(mesh,'mesh'),'pending');assert.equal(l.categoryDetailsReady(mesh,'mesh'),true);
assert.equal(l.categoryStatus(mesh,'motor'),'legacy');assert.equal(l.purchaseTotals([mesh],'mesh').pending,3);
const meshDone=l.recordCategoryPurchase(mesh,'mesh','2026-12-23T07:00:00Z','2026-12-23');assert.equal(l.categoryStatus(meshDone,'mesh'),'done');assert.equal(l.categoryStatus(meshDone,'motor'),'legacy');assert.equal(l.allCategoriesDone(meshDone),false);
const done=l.recordCategoryPurchase(meshDone,'damper','2026-12-23T07:00:00Z','2026-12-23');assert.equal(l.allCategoriesDone(done),true);
const invalid={...mesh,purchaseDetails:{...mesh.purchaseDetails,mesh:[{spec:'',qty:3}]}};assert.equal(l.categoryDetailsReady(invalid,'mesh'),false);
l.setDB({materials:[{name:'필터',spec:'500x500x150'}]});
function find(n,label){if(n.tag==='label'&&n.textContent===label)return n.children[0];for(const child of n.children){const found=find(child,label);if(found)return found}}
let parent=new N(),editor=l.purchaseDetailEditor(parent,legacy,'mesh','펀칭망'),mode=find(parent,'발주 필요 여부');assert.equal(mode.value,'none');mode.value='needed';mode.onchange();const size=find(parent,'펀칭망 종류 / 규격 (mm)');assert.equal(size.tag,'select');assert.equal(size.children.some(x=>x.value==='500 × 500'),true);size.value='610 × 610';find(parent,'재질 (선택)').value='STEEL';find(parent,'필요수량').value='4';let result=editor.read();assert.equal(result.count,4);assert.equal(result.lines[0].spec,'610 × 610 · STEEL');
const material=find(parent,'재질 (선택)'),paint=find(parent,'펀칭망 도장색상'),custom=find(parent,'펀칭망 지정 색상');
function container(n,target){if(n.children.some(c=>c===target))return n;for(const c of n.children){const found=container(c,target);if(found)return found}}
const paintGroup=container(parent,container(parent,paint)),customGroup=container(parent,container(parent,custom));
material.onchange();assert.equal(paintGroup.hidden,false);assert.equal(customGroup.hidden,true);
paint.value='white';paint.onchange();result=editor.read();assert.equal(result.lines[0].spec,'610 × 610 · STEEL · 도장색상 화이트');assert.equal(result.lines[0].meshPaintColor,'white');
let white=result.lines[0];
paint.value='ivory';paint.onchange();result=editor.read();let ivory=result.lines[0];
assert.equal(ivory.spec,'610 × 610 · STEEL · 도장색상 아이보리');
paint.value='custom';paint.onchange();assert.equal(customGroup.hidden,false);assert.throws(()=>editor.read(),/지정 색상/);custom.value='RAL 9010';assert.equal(editor.read().lines[0].spec,'610 × 610 · STEEL · 도장색상 RAL 9010');
paint.value='none';paint.onchange();assert.equal(editor.read().lines[0].spec,'610 × 610 · STEEL · 도장 없음');
material.value='SUS';material.onchange();assert.equal(paintGroup.hidden,true);assert.equal(customGroup.hidden,true);assert.equal(editor.read().lines[0].spec,'610 × 610 · SUS');assert.equal(editor.read().lines[0].meshPaintColor,'');
const colored={...mesh,purchaseCounts:{mesh:4},purchaseDetails:{mesh:[white]}};
const orderedWhite=l.recordCategoryPurchase(colored,'mesh','2026-12-23T07:00:00Z','2026-12-23');
const more={...orderedWhite,purchaseCounts:{mesh:8},purchaseDetails:{mesh:[white,ivory]}};
assert.equal(l.categoryPurchaseBalance(more,'mesh').remaining,4);
assert.equal(l.categoryPurchaseBalance(more,'mesh').details[0].spec,ivory.spec);
const savedParent=new N();const savedEditor=l.purchaseDetailEditor(savedParent,colored,'mesh','펀칭망');
assert.equal(find(savedParent,'펀칭망 도장색상').value,'white');
assert.equal(savedEditor.read().lines[0].spec,white.spec);

parent=new N();editor=l.purchaseDetailEditor(parent,legacy,'damper','댐퍼');mode=find(parent,'발주 필요 여부');mode.value='needed';mode.onchange();const spec=find(parent,'댐퍼 규격');assert.equal(spec.tag,'input');spec.value='Ø200';find(parent,'필요수량').value='2';result=editor.read();assert.equal(result.count,2);assert.equal(result.lines[0].spec,'Ø200');
console.log('PASS: mesh sizes, material and paint selection, color-specific purchase totals, legacy purchase and damper free input');