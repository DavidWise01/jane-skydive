// JS-006. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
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
async function main(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js006-'));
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
  function auditRevision(map,eye) {
    auditor.vw.import(eye);
    let wrong=0;
    for(const c of map.values())for(const [a,to] of c.out)if(replay(auditor,c,a).to!==to)wrong++;
    return {edges:count(map),wrong};
  }
  async function run(online,reference){
    const real=new core.NES(rom); real.apu.synth=false;
    const trio=new Trio([await clone(),await clone(),await clone()],
      {eye:'view',names:['Jane','Toph','Patricia'],rng:random(seed)});
  
    const revisions=[];
    const originalReview=trio.review.bind(trio), originalProbe=trio.probeView.bind(trio);
    let priorEye,extraFrames=0;
    trio.probeView=(...args)=>{ priorEye=trio.vw.export();return originalProbe(...args); };
    trio.review=()=>{
      const old=copy(trio.map),ver=trio.vw.ver;
      originalReview();
      if(ver===trio.vw.ver)return;
      const eye=trio.vw.export(), inherited=copy(trio.map);
      fixer.vw.import(eye);
      const q=requalify(inherited,fixer);
      const row={ver,next:eye.ver,before:auditRevision(old,priorEye),after:auditRevision(inherited,eye),
        rechecked:auditRevision(q.repaired,eye),cost:q.cost+q.extra,
        previous:table(old),inherited:table(inherited),changes:q.changes,added:q.additions};
      assert.equal(row.rechecked.wrong,0);
      assert.equal(row.after.wrong,q.changes.length);
      revisions.push(row);
      if(online){
        trio.map=q.repaired;
        trio._reachFor=null;
        for(const c of trio.map.values())c.door=false;
        trio.doors=0;
        for(const c of trio.map.values())for(const to of c.out.values())trio.markDoor(c.sig,to,false);
        extraFrames+=row.cost;
      }
    };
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
    const baseline=check(end);
    const report={seed,spent,extraFrames,gameFrames:real.frames,tally,places:end.size,targets:targets.length,
        eye:eye.ver,revisions,walk,original:table(end),baseline};
    if(online){
      // Timed waits stay outside the native button map. Test a side table at the final boundary.
      const originalTargets=reference.originalTargets;
      const withoutWait=evaluate(end,origin,originalTargets,auditor,js);
      const timed=copy(end), t=replay(fixer,end.get(origin.key),IDLE);
      if(withoutWait.missing.includes(t.to)&&end.has(t.to))timed.get(origin.key).out.set(IDLE,t.to);
      const withWait=evaluate(timed,origin,originalTargets,auditor,js);
      return {...report,originalTargets:originalTargets.length,withoutWait,withWait,waitCost:t.cost,
          sameWalk:JSON.stringify(walk)===JSON.stringify(reference.walk)};
    }
    // Frozen-map comparison: same source snapshots, same input order, no further learning.
    const history=JSON.stringify(table(end));
    const q=requalify(end,fixer);
    const held=check(q.kept), relabelled=check(q.raw), bridged=check(q.repaired);
    const timed=copy(q.repaired);
    const wait=replay(fixer,end.get(origin.key),IDLE);
    if(paths(end,origin.key).has(wait.to)&&!paths(timed,origin.key).has(wait.to)){
      timed.get(origin.key).out.set(IDLE,wait.to);
      q.additions.push({from:origin.key,a:IDLE,to:wait.to});
    }
    const final=check(timed);
    // Controls: a vacuous graph and one deliberately changed label.
    const empty=check(copy(end,true)), bad=copy(timed);
    const c=bad.get(origin.key),[a,to]=c.out.entries().next().value;
    c.out.set(a,[...bad.keys()].find(x=>x!==to));
    const corrupted=check(bad);
    assert.equal(corrupted.wrong,1);
    assert.equal(empty.exactPaths,0);
    assert(count(end)>0 && targets.length>0 && final.checked>=count(end));
    assert.equal(final.wrong,0);
    assert.equal(history,JSON.stringify(table(end)));
    assert.equal(q.changes.length,baseline.wrong);
    if(seed===1)assert.deepEqual([spent,real.frames,end.size,baseline.checked,baseline.wrong,tally.land],[9812,630,14,128,34,20]);
    // Retain each incoming state instead of resetting at the intermediate key.
    // Some arrivals may be identical. These are ordered pairs, not independent trials.
    const arrival=new Map();
    for(const source of end.values())for(const [button] of source.out){
      const t=replay(fixer,source,button);
      if(!arrival.has(t.to))arrival.set(t.to,[]);
      arrival.get(t.to).push({from:source.sig,button,s:fixer.sim.save()});
    }
    let alternateTrials=0,alternateMisses=0,example=null;
    for(const [k,variants] of arrival)for(const v of variants){
      for(const [button,expected] of timed.get(k).out){
        const t=replay(auditor,{s:v.s,sig:k},button);
        alternateTrials++;
        if(t.to!==expected){alternateMisses++; if(!example)example={from:v.from,first:v.button,at:k,button,expected,actual:t.to};}
      }
    }
    // JS-only diagnostic on a fresh boot. The fixture stage byte is read AFTER each move,
    // solely to score the example. It is never an input to planning or repair.
    const probe=[];
    for(const first of [0,8]){
      js.load(origin.s);
      const firstFrames=execute(auditor,js,first);
      const observed=auditor.look(js), stage=js.ram[16];
      const secondFrames=execute(auditor,js,8);
      probe.push({first,firstFrames,observed,stage,next:8,secondFrames,
                  result:auditor.look(js),resultStage:js.ram[16]});
    }
    return {...report,probe,originalTargets:targets,held,relabelled,bridged,final,keptCount:q.keptCount,changes:q.changes,
      additions:q.additions,finalTable:table(timed),cost:{replay:q.cost,bridge:q.extra,wait:wait.cost},
      controls:{empty,corrupted},alternate:{trials:alternateTrials,misses:alternateMisses,example}};
  }
  const baseline=await run(false),online=await run(true,baseline);
  // The preservation gate is separate from the two-action stress result.
  const qualified=baseline.final.exactPaths===baseline.targets && !baseline.final.wrong &&
     online.withWait.exactPaths===baseline.targets && !online.withWait.wrong &&
     online.sameWalk && online.tally.miss<=baseline.tally.miss;
  const twoStepClean=baseline.alternate.trials>0 && !baseline.alternate.misses;
  console.log(JSON.stringify({baseline,online,qualified,twoStepClean}));
  if(seed<=5) assert(qualified);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
