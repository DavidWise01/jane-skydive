// JS-005. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
// Only the project's generated test world is used. No network or browser.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), cp = require('node:child_process');
const root = path.resolve(process.argv[2] || '../jane-emu', 'jane');
const src = f => path.join(root,'src',f);
const core = require(src('core.js'));
const {makeWNES} = require(src('wnes.js'));
const {Witness, Reason13, Navigator, Trio} = require(src('nav.js'));
const WasmNES = Function(fs.readFileSync(src('wasm_adapter.js'),'utf8')+';return WasmNES')();
function random(seed) {
  return () => ((seed = Math.imul(1664525,seed) + 1013904223 >>> 0) / 4294967296);
}
function witness(f) {
  const w = new Witness(3,30);
  w.step('a',0);
  if (f !== null) w.press(f);
  for (let t=15;t<300;t+=15) w.step('a',t);
  assert.equal(w.step('b',300),null);
  assert.equal(w.step('b',315),null);
  return w.step('b',330)[2];
}
async function main(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js005-'));
  const file=path.join(dir,'world.nes');
  let rom;
  try {
    cp.execFileSync('python3',['-B',path.join(root,'tests/make_world.py'),file,'--alive','--intro','--walker']);
    rom=fs.readFileSync(file);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
  const wasm=fs.readFileSync(src('nes.wasm'));
  const clone=async()=>new WasmNES(await makeWNES(wasm,rom,core));
  const real=new core.NES(rom); real.apu.synth=false;
  const trio=new Trio([await clone(),await clone(),await clone()],
    {eye:'view',names:['Jane','Toph','Patricia'],rng:random(1)});
  // Observe edge labels before and after each viewer revision using a separate simulator.
  // Work on an independent viewer so diagnostic replays cannot change the navigator.
  const probe=new Navigator(await clone(),{eye:'view',rng:random(3)});
  function scan(eye){
    probe.vw.import(eye);
    let count=0,miss=0;
    for(const c of trio.map.values())for(const [a,to] of c.out){
      count++;probe.sim.load(c.s);probe.act(probe.sim,a);
      if(probe.look(probe.sim)!==to)miss++;
    }
    return {count,miss};
  }
  const revisions=[], review=trio.review.bind(trio);
  // probeView changes noise and votes before review() runs. Freeze the prior eye before probing.
  let prior;
  const probeView=trio.probeView.bind(trio);
  trio.probeView=(...args)=>{prior=trio.vw.export();return probeView(...args);};
  trio.review=()=>{
    const ver=trio.vw.ver, before=scan(prior);
    review();
    if(ver!==trio.vw.ver)revisions.push({ver,now:trio.vw.ver,before,after:scan(trio.vw.export())});
  };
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
        const outcome=trio.landed(step,see());
        tally[outcome]++;
        if(outcome!=='land'||walked>=160){stop=true;break;}
      }
      if(stop) break;
    }
  }
  const audit=await clone(), js=new core.NES(rom);
  js.apu.synth=false;
  const good=new Set(), failures=[], bySource={};
  let jsEdges=0, jsWrong=0, disagree=0;
  let edges=0,wrong=0,aliases=0,example=null;
  for(const c of trio.map.values()){
    const alternatives=new Map();
    for(const [a,to] of c.out) {
      edges++; audit.load(c.s); trio.act(audit,a);
      const got=trio.look(audit);
      let gotJS=null;
      if(c.s.cpu){
        jsEdges++; js.load(c.s);trio.act(js,a);
        gotJS=trio.look(js);
        if(gotJS!==to)jsWrong++;
        if(got!==gotJS)disagree++;
      }
      if(got!==to){
        wrong++;
        bySource[c.sig]=(bySource[c.sig]||0)+1;
        if(failures.length<2)failures.push({from:c.sig,a,to,got,gotJS});
        continue;
      }
      if(gotJS===null||gotJS===to)good.add(JSON.stringify([c.sig,a,to]));
      if(alternatives.has(got)){
        aliases++;
        if(!example) example={from:c.sig,actions:[alternatives.get(got),a],to:got};
      }
      alternatives.set(got,a);
    }
  }
  const agents=trio.agents.map(({name,made,checked,ok,bad})=>({name,made,checked,ok,bad}));
  const R=new Reason13(); R.fromMap(trio.map);
  const timed=[null,-31,-30,15,300,301].map(press=>({press,credited:witness(press)}));
  const disconnected=new Reason13();
  disconnected.witness('a','b',false);disconnected.witness('c','d',false);
  const disconnectedIntro=disconnected.recommend(0).some(x=>x.kind==='INTRO');
  // Compare accepted and refused samples, with fixed random draws. Change one destination label only.
  const pool=trio.poolOut(1500);
  // First keep only edges that replay on WASM and, for JS snapshots, also on JS to isolate the sampling test.
  for(const c of pool.cells)c.out=c.out.filter(([a,to])=>good.has(JSON.stringify([c.sig,a,to])));
  const cells=pool.cells.filter(c=>c.out.length);
  assert(cells.length>1);
  const restore=async draw=>{
    const n=new Navigator(await clone(),{eye:'view',rng:()=>draw});
    const r=n.poolIn(structuredClone(pool),6);
    return {ok:r.ok,checked:r.checked,places:n.map.size,eyeVotes:n.vw.votes.size};
  };
  const before=await restore(0);
  const old=cells.at(-1).out.at(-1);
  old[1]=pool.cells.find(c=>c.sig!==old[1]).sig;
  const otherSample=await restore(0), touched=await restore(.999999);
  const results={revisions,spent,frames:real.frames,places:trio.map.size,rooms:R.n(),agents,tally,
    audit:{edges,wrong,jsEdges,jsWrong,disagree,bySource,failures,aliases,example},timed,disconnectedIntro,pool:{eligible:good.size,before,otherSample,touched}};
  console.log(JSON.stringify(results,null,2));
  assert(edges>0 && edges>wrong && agents.every(a=>a.checked>0));
  assert(aliases>0);
  assert.deepEqual(timed.map(x=>x.credited),[false,false,true,true,true,false]);
  assert(disconnectedIntro && before.ok && otherSample.ok && !touched.ok);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
