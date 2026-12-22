// JS-009. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
// Only the project's generated test world is used. No network or browser.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), cp = require('node:child_process');
const root = path.resolve(process.argv[2] || '../jane-emu', 'jane');
const src = f => path.join(root,'src',f);
const core = require(src('core.js'));
const {makeWNES} = require(src('wnes.js'));
const {Navigator} = require(src('nav.js'));
const WasmNES = Function(fs.readFileSync(src('wasm_adapter.js'),'utf8')+';return WasmNES')();

const ref=JSON.parse(fs.readFileSync(path.resolve(process.argv[3]||path.join(__dirname,'../evidence/JS-008.json'))));
assert.equal(ref.id,'JS-008');
const T=ref.worlds.find(w=>w.variant===7).calibration.T;
const START=8,title=ref.model.H[0],map=ref.model.H[1];
const label=x=>x===title?'title':x===map?'map':null;
function generate(k){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js009-'));
  const file=path.join(dir,'world.nes');
  try {
    cp.execFileSync('python3',['-B','-c',[
      'import sys',
      'sys.path.insert(0,sys.argv[1])',
      'import make_world as w',
      "assert w.INTRO_GATE.count('cmp #7')==1",
      "kind=sys.argv[3]",
      "if kind.isdigit(): w.INTRO_GATE=w.INTRO_GATE.replace('cmp #7','cmp #'+kind)",
      "else:",
      " assert kind in ('window','needle')",
      " hook=' beq nostart\\n lda stage\\n bne tomap'",
      " assert w.INTRO_GATE.count(hook)==1",
      " extra=' lda ilo\\n cmp #1\\n bne regular\\n' if kind=='needle' else ''",
      " w.INTRO_GATE=w.INTRO_GATE.replace(hook,' beq nostart\\n lda ihi\\n cmp #5\\n bne regular\\n'+extra+' jmp tomap\\nregular: lda stage\\n bne tomap')",
      'w.build(sys.argv[2],alive=True,intro=True,walker=True)'
    ].join('\n'),path.join(root,'tests'),file,String(k)]);
    const rom=fs.readFileSync(file);
    if(k===7){
      cp.execFileSync('python3',['-B',path.join(root,'tests/make_world.py'),file,'--alive','--intro','--walker']);
      assert.deepEqual(rom,fs.readFileSync(file));
    }
    return rom;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function wait(sim,n){sim.pads[0]=0;for(let i=0;i<n;i++)sim.runFrame();}
function press(nav,sim,state){
  sim.load(state);const frames=nav.act(sim,START),out=nav.look(sim);
  assert(label(out));return {out,frames};
}

// Only neutral wait ages and START outcomes reach the detector.
// Run every scheduled check, even after disagreement, for fixed cost accounting.
const pair=[T-1,T], grid=[...Array.from({length:Math.floor((T-2)/256)},(_,i)=>(i+1)*256),...pair];
function inspect(nav,stream,probe,boot,schedule){
  stream.load(boot);let prev=0,cost=0;
  const observations=[];
  for(const age of schedule){
    wait(stream,age-prev);cost+=age-prev;prev=age;
    const r=press(nav,probe,stream.save());cost+=r.frames;
    observations.push([age,label(r.out)]);
  }
  const misses=observations.filter(([age,d])=>d!==(age<T?'title':'map'));
  return {observations,cost,firstMismatch:misses[0]?.[0]??null,reject:misses.length>0};
}
// Freeze a single common panel. Supplemental JS-008 rows are counted separately.
const common=Array.from({length:40},(_,i)=>64*(i+1));
for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++)common.push(T+256*i+j);
common.sort((a,b)=>a-b);
assert.equal(new Set(common).size,55);
const modes=['borrow','pair','grid','always'];
function tally(rows,checks){
  const metrics={};
  for(const name of modes){
    const j=5+modes.indexOf(name);
    const m={direct:0,wrong:0,replays:0,replayFrames:0,setup:checks[name]?.cost||0};
    for(const row of rows){
      if(row[j]==='check'){m.replays++;m.replayFrames+=row[4];}
      else {m.direct++;if(row[j]!==row[2])m.wrong++;}
    }
    m.totalFrames=m.setup+m.replayFrames;
    assert.equal(m.direct+m.replays,rows.length);
    metrics[name]=m;
  }
  return metrics;
}
async function test(k){
  const rom=generate(k),wasm=fs.readFileSync(src('nes.wasm'));
  const clone=async()=>new WasmNES(await makeWNES(wasm,rom,core));
  const stream=await clone(),probe=await clone(),fresh=await clone();
  const sim=new core.NES(rom),judge=new core.NES(rom);sim.apu.synth=judge.apu.synth=false;
  const boot=sim.save(),nav=new Navigator(stream,{eye:'view'});
  nav.vw.import({vnoise:Array.from(new Uint8Array(4096).fill(1,32,64)),votes:[],probes:14,ver:1});
  const checks={pair:inspect(nav,stream,probe,boot,pair),grid:inspect(nav,stream,probe,boot,grid)};
  const old=ref.worlds.find(w=>w.variant===k)?.rows||[], panel=[],legacy=[];
  const ages=[...new Set([...common,...old.map(r=>r[0]),...grid])].sort((a,b)=>a-b);
  for(const prior of [0,1]){
    sim.load(boot);let elapsed=0;
    if(prior){wait(sim,32);elapsed=32+nav.act(sim,START);assert.equal(nav.look(sim),title);}
    for(const age of ages){
      wait(sim,age-elapsed);elapsed=age;
      assert.equal(nav.look(sim),ref.key);
      const borrowed=prior?'map':age<T?'title':'check';
      const decisions=modes.map(m=>m==='always'||checks[m]?.reject?'check':borrowed);
      // Keep the observed trajectory intact. Audit all potential replays on a separate copy.
      const s=sim.save(),replay=press(nav,fresh,s),actual=press(nav,judge,s);
      assert.deepEqual(replay,actual);
      const row=[age,prior,label(actual.out),label(replay.out),replay.frames,...decisions];
      if(common.includes(age))panel.push(row);
      if(!prior)for(const check of Object.values(checks)){
        const sample=check.observations.find(a=>a[0]===age);
        if(sample)assert.equal(sample[1],row[2]);
      }
      const previous=old.find(x=>x[0]===age&&x[1]===prior);
      if(previous){assert.equal(previous[5],row[2]);assert.equal(previous[9],borrowed);legacy.push(row);}
    }
  }
  assert.equal(legacy.length,old.length);assert.equal(panel.length,110);
  return {variant:k,checks,metrics:tally(panel,checks),legacy:old.length?tally(legacy,checks):null,panel};
}
function aggregate(worlds,field){
  const items=worlds.map(w=>w[field]).filter(Boolean);
  return Object.fromEntries(modes.map(m=>[m,Object.fromEntries(Object.keys(items[0][m]).map(
    key=>[key,items.reduce((a,b)=>a+b[m][key],0)]))]));
}
async function main(){
  const worlds=[];
  for(const k of [7,5,9,6,8,'window','needle']){
    worlds.push(await test(k));
    console.error('checked',k,JSON.stringify(worlds.at(-1).checks.grid));
  }
  const timers=aggregate(worlds.slice(0,5),'metrics'),all=aggregate(worlds,'metrics'),legacy=aggregate(worlds,'legacy');
  assert.equal(legacy.borrow.wrong,ref.totals.borrowed.wrong);
  assert.equal(legacy.borrow.replays,ref.totals.borrowed.replays);
  assert.equal(legacy.pair.wrong,0);
  for(const w of worlds.slice(0,5)){
    assert.equal(w.checks.pair.reject,w.variant!==7);
    assert.equal(w.checks.grid.reject,w.variant!==7);
  }
  assert.equal(timers.pair.wrong,0);assert.equal(all.always.wrong,0);
  assert(!worlds[5].checks.pair.reject&&worlds[5].checks.grid.reject);
  assert(!worlds[6].checks.grid.reject&&worlds[6].metrics.grid.wrong>0);
  const result={id:'JS-009',janeEmu:ref.janeEmu,T,pair,grid,
    columns:['age','priorStart','actual','replay','frames',...modes],
    totals:{legacy,timers,all},worlds};
  console.log(JSON.stringify(result));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
