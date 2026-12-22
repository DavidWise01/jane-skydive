// JS-007. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
// Only the project's generated test world is used. No network or browser.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), cp = require('node:child_process');
const root = path.resolve(process.argv[2] || '../jane-emu', 'jane');
const src = f => path.join(root,'src',f);
const core = require(src('core.js'));
const {makeWNES} = require(src('wnes.js'));
const {Navigator, Trio} = require(src('nav.js'));
const WasmNES = Function(fs.readFileSync(src('wasm_adapter.js'),'utf8')+';return WasmNES')();
function random(seed) {
  return () => ((seed = Math.imul(1664525,seed) + 1013904223 >>> 0) / 4294967296);
}

const seed=Number(process.argv[3]||1);
const archive=path.resolve(process.argv[4]||path.join(__dirname,'../evidence/JS-006'));
const ref=JSON.parse(fs.readFileSync(path.join(archive,seed+'.json'))).baseline;
const START=8;
assert(Number.isInteger(seed)&&seed>0);
const IDLE='WAIT10';
const room=x=>x.split(':')[0];
const count=g=>[...g.values()].reduce((n,c)=>n+c.out.size,0);
const table=g=>[...g].map(([sig,c])=>[sig,[...c.out]]);
function copy(g,clear=false) {
  return new Map([...g].map(([k,c])=>[k,{...c,out:clear?new Map():new Map(c.out)}]));
}
function paths(g,start) {
  const p=new Map([[start,[]]]);
  for(const [src,steps] of p) {
    for(const [a,to] of g.get(src).out){
      assert(g.has(to),'dangling target');
      if(!p.has(to))p.set(to,[...steps,{a,to}]);
    }
  }
  return p;
}
function execute(n,sim,a) {
  if(a!==IDLE)return n.act(sim,a);
  sim.pads[0]=0;
  for(let i=0;i<10;i++)sim.runFrame();
  return 10;
}
function replay(n,c,a) {
  n.sim.load(c.s);
  assert.equal(n.look(n.sim),c.sig,'saved representative does not match source');
  const cost=execute(n,n.sim,a);
  return {to:n.look(n.sim),cost};
}
function add(g,n,to){
  if(!g.has(to))g.set(to,{sig:to,s:n.sim.save(),out:new Map(),born:0,n:0});
}
// Quarantine every inherited move in an empty copy. Never mutate the evidence.
// All writes are synchronous inside the isolated candidate. The live Trio sees only a completed graph.
function requalify(original,n) {
  const repaired=copy(original,true), kept=copy(original,true), changes=[];
  let cost=0,keptCount=0;
  for(const [k,c] of original)for(const [a,expected] of c.out){
    const t=replay(n,c,a);cost+=t.cost;
    add(repaired,n,t.to);
    repaired.get(k).out.set(a,t.to);
    if(t.to===expected){kept.get(k).out.set(a,t.to);keptCount++;}
    else changes.push({from:k,a,expected,observed:t.to});
  }
  const raw=copy(repaired), additions=[];
  let extra=0;
  // Where a lost room change stopped short, try its original action once more
  // from the observed intermediate place. Count failed attempts in the cost.
  for(const {from,a,expected,observed} of changes){
    if(room(expected)===room(from)||room(expected)===room(observed))continue;
    const c=repaired.get(observed);
    if(c.out.has(a))continue;
    const t=replay(n,c,a);extra+=t.cost;
    if(t.to===expected){c.out.set(a,t.to);additions.push({from:observed,a,to:t.to});}
  }
  return {raw,kept,repaired,changes,keptCount,cost,extra,additions};
}
// Audit on a different simulator and eye. Also run one shortest path per original target
// on the JS foreground console, loading only at power-on, never between steps.
function evaluate(g,origin,targets,n,js){
  let wrong=0,checked=0;
  for(const c of g.values())for(const [a,to] of c.out){
    if(replay(n,c,a).to!==to)wrong++;
    checked++;
  }
  const routes=paths(g,origin.key), missing=[],failed=[],ok=[];
  for(const k of targets){
    if(!routes.has(k)){missing.push(k);continue;}
    js.load(origin.s);
    let okPath=n.look(js)===origin.key;
    for(const step of routes.get(k)){
      execute(n,js,step.a);
      if(n.look(js)!==step.to){okPath=false;break;}
    }
    (okPath?ok:failed).push(k);
  }
  return {checked,wrong,reachable:targets.length-missing.length,exactPaths:ok.length,
    rooms:new Set([origin.key,...ok].map(room)).size,missing,failed};
}
// Reuse JS-006's replay, graph and exploration rules. The old receipts must match exactly.
async function main(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js007-'));
  const file=path.join(dir,'world.nes');
  let rom;
  try {
    cp.execFileSync('python3',['-B',path.join(root,'tests/make_world.py'),file,'--alive','--intro','--walker']);
    rom=fs.readFileSync(file);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
  const wasm=fs.readFileSync(src('nes.wasm'));
  const clone=async()=>new WasmNES(await makeWNES(wasm,rom,core));

  const viewer=async()=>new Navigator(await clone(),{eye:'view',rng:random(3)});
  const fixer=await viewer(), auditor=await viewer(), js=new core.NES(rom);
  js.apu.synth=false;
  const real=new core.NES(rom); real.apu.synth=false;
  const trio=new Trio([await clone(),await clone(),await clone()],
    {eye:'view',names:['Jane','Toph','Patricia'],rng:random(seed)});

  const walk=[];
  const see=()=>trio.see(real.save(),real.frame,real.ram);
  see();
  // Bounded bursts. Like the page, re-observe after idle frames and break on a miss or a live probe.
  // This deliberately fixes the clock and omits worker reports, IndexedDB, UI and real-time scheduling.
  const tally={land:0,miss:0,live:0};
  let spent=0;
  for (let i=0;i<12;i++){
    spent+=trio.imagine(800);
    for(let j=0;j<10;j++){real.pads[0]=0;real.runFrame();}
    see();
    let walked=0;
    while(walked<160){
      const route=trio.route();
      if(!route || !route.length) break;
      let stop=false;
      for(const step of route){
        walked+=trio.act(real,step.a);
        const from=trio.here;
        const outcome=trio.landed(step,see());
        walk.push({from,...step,outcome,got:trio.here});
        tally[outcome]++;
        if(outcome!=='land'||walked>=160){stop=true;break;}
      }
      if(stop) break;
    }
  }

  const eye=trio.vw.export(), end=copy(trio.map);
  fixer.vw.import(eye);auditor.vw.import(eye);
  const origin={s:trio.startState,key:trio.startKeyNow()};
  const targets=[...paths(end,origin.key).keys()].filter(k=>k!==origin.key);
  const check=g=>evaluate(g,origin,targets,auditor,js);
  assert.deepEqual(walk,ref.walk);
  assert.equal(spent,ref.spent);
  assert.deepEqual(targets,ref.originalTargets);
  const q=requalify(end,fixer);
  const timed=copy(q.repaired);
  const wait=replay(fixer,end.get(origin.key),IDLE);
  if(targets.includes(wait.to)&&!paths(timed,origin.key).has(wait.to))timed.get(origin.key).out.set(IDLE,wait.to);
  assert.deepEqual(table(timed),ref.finalTable);
  const preservation=check(timed);
  assert.deepEqual(preservation,ref.final);

  // Candidate H learns from button history in JS. Candidate V learns from motion in
  // a separate WASM console. Neither is given a stage byte or game-specific RAM address.
  const cam=await clone(), trainW=await clone(), adjudicator=await viewer();
  adjudicator.vw.import(eye);
  const pause=(machine,d)=>{machine.pads[0]=0;for(let i=0;i<d;i++)machine.runFrame();};
  function sample(machine,delay,first){
    machine.load(origin.s);pause(machine,delay);execute(auditor,machine,first);
    const key=auditor.look(machine), s=machine.save();
    const feature=machine===trainW?motion(cam,s):Number(!!(first&START));
    execute(auditor,machine,START);
    return {key,feature,to:auditor.look(machine)};
  }
  const rows=(machine,delays)=>delays.flatMap(d=>[0,START].map(a=>sample(machine,d,a)));
  const history=rows(js,[24,77]),visual=rows(trainW,[46,113]);
  const candidates=learn(history,visual), learned=new Map(), gates=[];
  // Evaluate complete candidate versions against disjoint boot delays before using them.
  // Both channels have to match the validation outcomes, and the baseline must improve.
  function qualify(k,model){
    const base=timed.get(k)?.out.get(START);
    let seen=0, incumbentWrong=0, proposedWrong=0, mismatched=0;
    const classes=new Set();
    for(const d of [35,92,148])for(const first of [0,START]){
      js.load(origin.s);pause(js,d);execute(auditor,js,first);
      if(auditor.look(js)!==k)continue;
      const h=model.H[Number(first===START)],v=model.V[motion(cam,js.save())];
      const answer=agree(h,v);
      execute(auditor,js,START);
      const actual=auditor.look(js);
      seen++;classes.add(actual);
      incumbentWrong+=+(base!==actual);proposedWrong+=+(answer!==actual);
      mismatched+=+(h!==actual||v!==actual);
    }
    return {seen,incumbentWrong,proposedWrong,mismatched,
      promote:base!=null && seen===6 && classes.size===2 && !mismatched && proposedWrong<incumbentWrong};
  }
  function swap(x){const [a,b]=Object.keys(x);return {[a]:x[b],[b]:x[a]};}
  for(const [k,m] of candidates){
    const gate=qualify(k,m);
    const flipped=qualify(k,{H:swap(m.H),V:swap(m.V)});
    assert(!flipped.promote);
    if(gate.promote)learned.set(k,m);
    gates.push({k,gate,flipped});
  }
  // No new key replaces any canonical observation. The extra prediction requires an arrival.
  const metrics={trials:0,originalWrong:0,wrong:0,context:0,hWrong:0,vWrong:0,held:0};
  const edits=[];
  const faults={trials:0,noH:0,noV:0,flipHolds:0,flipRecovers:0,bothLostHold:0,commonWrong:0,commonRejected:0};
  function forecast(key,a,s,bit,base){
    if(a!==START||!learned.has(key))return {answer:base};
    const model=learned.get(key),delta=motion(cam,s);
    const h=model.H[bit],v=model.V[delta];
    return {h,v,delta,answer:agree(h,v)};
  }
  function confirm(s){const n=adjudicator;n.sim.load(s);execute(n,n.sim,START);return n.look(n.sim);}
  for(const c of end.values())for(const [first] of c.out){
    const k=replay(fixer,c,first).to, s=fixer.sim.save();
    for(const [a,base] of timed.get(k).out){
      const p=forecast(k,a,s,Number(!!(first&START)),base);
      // Freeze forecast before collecting the actual result.
      const actual=replay(auditor,{sig:k,s},a).to;
      metrics.trials++;
      if(base!==actual)metrics.originalWrong++;
      if(p.answer==null)metrics.held++;
      else if(p.answer!==actual)metrics.wrong++;
      if(p.answer!==base)edits.push({from:c.sig,first,k,a,base,...p,actual});
      if(p.h===undefined)continue;
      metrics.context++;metrics.hWrong+=+(p.h!==actual);metrics.vWrong+=+(p.v!==actual);
      const other=Object.values(learned.get(k).H).find(x=>x!==actual);
      assert(other);
      faults.trials++;
      // Failure injection: omit, corrupt, or duplicate a wrong forecast.
      faults.noH+=+(agree(null,p.v)===actual);
      faults.noV+=+(agree(p.h,null)===actual);
      faults.bothLostHold+=+(agree(null,null)===null);
      const checked=confirm(s);
      for(const [u,v] of [[other,p.v],[p.h,other]]){
        const r=agree(u,v);
        faults.flipHolds+=+(r===null);
        faults.flipRecovers+=+(r===null && checked===actual);
      }
      const bad=agree(other,other);
      faults.commonWrong+=+(bad!==null && bad!==actual);
      faults.commonRejected+=+(bad!==checked);
    }
  }
  assert.equal(metrics.trials,ref.alternate.trials);
  assert.equal(metrics.originalWrong,ref.alternate.misses);
  // Probe histories that end in identical sequences of idle actions. For each length,
  // compare the smallest suffix depth that separates contradictory visible outcomes.
  const gaps=[],longWait=[];
  if(learned.size){
    for(const gap of [0,1,2,4,8]){
      const group=[];
      for(const delay of [13,61,129,301])for(const first of [0,START]){
        js.load(origin.s);pause(js,delay);
        const actions=[first,...Array(gap).fill(0)];
        for(const a of actions)execute(auditor,js,a);
        const k=auditor.look(js),snap=js.save();
        const bit=Number(actions.some(a=>a&START));
        const p=forecast(k,START,snap,bit,null);
        execute(auditor,js,START);
        group.push({k,actions,answer:p.answer,actual:auditor.look(js)});
      }
      let depth=0;
      for(;depth<=gap+1;depth++){
        const f=new Map();let ok=true;
        for(const e of group){
          const id=JSON.stringify([e.k,depth?e.actions.slice(-depth):[]]);
          if(f.has(id)&&f.get(id)!==e.actual)ok=false;
          f.set(id,e.actual);
        }
        if(ok)break;
      }
      gaps.push({gap,depth:depth<=gap+1?depth:null,trials:group.length,
        correct:group.filter(e=>e.answer===e.actual).length});
    }
    // The intro can advance by itself. A disagreement queues a fresh replay.
    js.load(origin.s);pause(js,1800);
    const k=auditor.look(js),snap=js.save(),p=forecast(k,START,snap,0,null);
    const fallback=p.answer===null?confirm(snap):null;
    execute(auditor,js,START);
    const actual=auditor.look(js);
    longWait.push({k,frames:1800,...p,fallback,actual});
  }
  // A copied wrong answer may never authorize a new stored transition.
  // Verify immutability, then exercise every stored move and full route again.
  assert.deepEqual(table(timed),ref.finalTable);
  assert.deepEqual(check(timed),preservation);
  // Direct representative checks have no incoming button log. Use vision if eligible.
  // Re-evaluate uninterrupted paths with both models active, including each intermediate key.
  const active={saved:0,paths:0,visionOnly:0,routeCalls:0};
  for(const c of timed.values())for(const [button,expected] of c.out){
    const p=forecast(c.sig,button,c.s,null,expected);
    if(p.delta!==undefined)active.visionOnly++;
    const actual=replay(auditor,c,button).to;
    if(p.answer===expected&&actual===expected)active.saved++;
  }
  const routes=paths(timed,origin.key);
  for(const target of targets){
    js.load(origin.s);
    let bit=0,ok=true;
    for(const {a,to} of routes.get(target)){
      const k=auditor.look(js);
      const p=forecast(k,a,js.save(),bit,to);
      if(p.delta!==undefined)active.routeCalls++;
      execute(auditor,js,a);
      if(a===START)bit=1;
      if(p.answer!==to||auditor.look(js)!==to){ok=false;break;}
    }
    active.paths+=+ok;
  }
  assert.equal(active.saved,preservation.checked);
  assert.equal(active.paths,targets.length);
  const result={seed,eye:eye.ver,history,visual,gates,active,learned:[...learned],metrics,edits,faults,gaps,longWait,
    saved:preservation,walk:tally,originalTargets:targets.length};
  console.log(JSON.stringify(result,null,2));
  assert.equal(metrics.wrong+metrics.held,0);
  assert.equal(edits.length,metrics.originalWrong);
  for(const field of ['noH','noV','bothLostHold','commonWrong'])assert.equal(faults[field],faults.trials);
  assert.equal(faults.flipHolds,2*faults.trials);
  assert.equal(faults.flipRecovers,2*faults.trials);
  assert.equal(faults.commonRejected,faults.trials);
  for(const g of gaps)assert(g.depth===g.gap+1&&g.correct===g.trials);
  for(const t of longWait)assert(t.answer===null && t.fallback===t.actual);
}
function agree(a,b){
  if(a==null)return b??null;
  if(b==null)return a;
  return a===b?a:null;
}
function learn(h,v){
  const models=new Map();
  function fit(rows,key){
    const lookup={},hits={};
    for(const row of rows)if(row.key===key){
      const i=row.feature;
      if(i in lookup&&lookup[i]!==row.to)return null;
      lookup[i]=row.to;hits[i]=(hits[i]||0)+1;
    }
    if(Object.values(hits).some(x=>x<2)||new Set(Object.values(lookup)).size!==2)return null;
    return lookup;
  }
  for(const key of new Set(h.map(r=>r.key))){
    const H=fit(h,key),V=fit(v,key);
    if(H&&V&&Object.values(H).every(x=>Object.values(V).includes(x)))models.set(key,{H,V});
  }
  return models;
}
function motion(sim,s) {
  sim.load(s);sim.pads[0]=0;sim.runFrame();const diffs=[];
  for(let i=0;i<5;i++){
    const b=sim.frame.slice();sim.runFrame();
    let d=0;for(let p=0;p<b.length;p++)if(b[p]!==sim.frame[p])d++;
    diffs.push(d);
  }
  return diffs.sort((a,b)=>a-b)[2];
}
main().catch(e=>{console.error(e);process.exitCode=1;});
