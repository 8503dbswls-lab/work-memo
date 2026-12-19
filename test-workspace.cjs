const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
(async()=>{
const server=http.createServer((req,res)=>{const f=path.join(__dirname,req.url==='/'?'index.html':req.url);if(!fs.existsSync(f)){res.writeHead(404).end();return}res.setHeader('Content-Type',f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(f))});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
try{
const page=await browser.newPage({viewport:{width:1280,height:900},timezoneId:'Asia/Seoul'});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
let memo={rev:'memo-a',items:[{name:'Existing memo',start:'',person:'',priority:'일반',note:'',project:'Test project',category:'',later:'',due:'',end:''}]},workspace=null;
let memoWrites=0;
await page.route('https://*.supabase.co/**',async route=>{const req=route.request(),url=new URL(req.url()),method=req.method();
let result;
if(url.pathname.includes('/auth/v1/token'))result={access_token:'test',refresh_token:'test',expires_in:3600};
else if(url.pathname.endsWith('/memo_v2')){if(method==='PATCH'){memoWrites++;memo={...memo,...req.postDataJSON()}}result=[memo]}
else if(url.pathname.endsWith('/workspace_v1')){if(method==='POST')workspace={rev:'new-revision',...req.postDataJSON()};else if(method==='PATCH'){if(url.searchParams.get('rev')!=='eq.'+workspace.rev){await route.fulfill({json:[]});return}workspace={...workspace,...req.postDataJSON()}}result=workspace?[workspace]:[]}
else return route.fulfill({status:404});
await route.fulfill({json:result});
});
await page.goto('http://127.0.0.1:'+server.address().port);
await page.locator('#mail').fill('tester@example.test');await page.locator('#pw').fill('mock-password');await page.locator('#login').click();
await page.getByText('Existing memo',{exact:true}).waitFor();
await page.getByRole('button',{name:'현황판',exact:true}).click();await page.getByRole('heading',{name:'종합 현황판'}).waitFor();
await page.getByRole('button',{name:'새 프로젝트',exact:true}).click();
let d=page.locator('.ws-dialog');await d.getByLabel('고객사',{exact:true}).fill('Sample customer');await d.getByLabel('납기일',{exact:true}).fill('2026-12-28');await d.getByLabel('고객사 담당자',{exact:true}).fill('Sample contact');await d.getByLabel('연락처',{exact:true}).fill('000');await d.getByLabel('납기처 / 주소',{exact:true}).fill('Sample address');
await d.getByLabel('품목',{exact:true}).fill('Air shower');await d.getByLabel('수량',{exact:true}).fill('2');await d.getByLabel('설치 있음').check();
await d.getByRole('button',{name:'＋ 제품 추가'}).click();await d.getByLabel('품목',{exact:true}).nth(1).fill('Pass box');await d.getByLabel('수량',{exact:true}).nth(1).fill('3');
await d.getByRole('button',{name:'저장',exact:true}).click();await d.waitFor({state:'detached'});
assert.equal(workspace.payload.projects[0].children.length,2);assert.equal(workspace.payload.projects[0].children[0].paint,false);assert.equal(workspace.payload.projects[0].planned,false);assert.equal(workspace.payload.projects[0].code,'P001');
await page.getByText('2026-12-18',{exact:false}).waitFor();
await page.getByRole('button',{name:'현장전달용',exact:true}).click();await page.getByText('P001-01',{exact:true}).waitFor();assert.equal(await page.getByText('P001-02',{exact:true}).count(),1);assert.equal(await page.getByRole('cell',{name:'Sample customer',exact:true}).count(),2);
await page.getByRole('button',{name:'프로젝트',exact:true}).click();await page.getByRole('button',{name:'정보 수정 / 제품 추가'}).click();d=page.locator('.ws-dialog');
await d.getByLabel('출고 완료일',{exact:true}).nth(0).fill('2026-12-18');await d.getByRole('button',{name:'저장',exact:true}).click();await d.waitFor({state:'detached'});
await page.getByRole('button',{name:'현장전달용',exact:true}).click();assert.equal(await page.getByText('P001-01',{exact:true}).count(),0);await page.getByText('P001-02',{exact:true}).waitFor();
await page.getByRole('button',{name:'현황판',exact:true}).click();await page.getByText('설치 대기',{exact:true}).first().waitFor();
await page.getByRole('button',{name:'재고·발주',exact:true}).click();await page.getByRole('button',{name:'공급처',exact:true}).click();await page.getByRole('button',{name:'공급처 추가',exact:true}).click();d=page.locator('.ws-dialog');await d.getByLabel('공급처명').fill('Sample supplier');await d.getByRole('button',{name:'저장',exact:true}).click();await d.waitFor({state:'detached'});
await page.getByRole('button',{name:'품목·재고',exact:true}).click();await page.getByRole('button',{name:'품목 추가',exact:true}).click();d=page.locator('.ws-dialog');await d.getByLabel('품목명').fill('Sample motor');await d.getByLabel('통상 배송기간 (일)').fill('7');await d.getByRole('button',{name:'저장',exact:true}).click();await d.waitFor({state:'detached'});
await page.getByRole('button',{name:'발주 검토 / 이력'}).click();await page.getByRole('button',{name:'새 발주 검토'}).click();d=page.locator('.ws-dialog');await d.getByRole('button',{name:'＋ 품목행 추가'}).click();await d.getByLabel('품목',{exact:true}).selectOption({label:'Sample motor  [EA]'});await d.getByLabel('총 필요수량').fill('12');await d.getByLabel('이번 실측 재고').fill('7');await d.getByLabel('확인된 미입고량 (없으면 0)').fill('2');await d.getByLabel('실제 발주량 (미발주 시 공란)').fill('4');await d.getByLabel('실제 발주일').fill('2026-12-18');assert.equal(await d.getByLabel('예상 입고일 (실제 입고 아님)').inputValue(),'2026-12-25');await d.getByRole('button',{name:'검토 기록 저장'}).click();await d.waitFor({state:'detached'});
assert.equal(workspace.payload.reviews[0].lines[0].shortage,3);assert.equal(workspace.payload.materials[0].stock,7);assert.equal(workspace.payload.reviews[0].lines[0].ordered,4);
await page.getByText('미검토 프로젝트 없음',{exact:true}).waitFor();
await page.getByRole('button',{name:'업무메모',exact:true}).click();await page.getByText('Existing memo',{exact:true}).waitFor();assert.equal(memoWrites,0);
assert.deepEqual(errors,[]);
console.log('PASS: existing memo unchanged; login, project & child creation, default fields, D-10, field shipment exclusion, installation wait, supplier/material setup, review snapshot, calculation, ETA and no stock auto-add.');
await page.getByRole('button',{name:'현황판',exact:true}).click();await page.screenshot({path:'/tmp/workspace-dashboard.png'});
await page.getByRole('button',{name:'현장전달용',exact:true}).click();await page.emulateMedia({media:'print'});await page.pdf({path:'/tmp/workspace-print.pdf',preferCSSPageSize:true});
}finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});
