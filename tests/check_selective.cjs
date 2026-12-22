// JS-012. Run with Node 24 and Python 3. Pass the root of jane-emu at the pinned revision.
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

const START=8,title=ref.model.H[0],map=ref.model.H[1];
const label=x=>x===title?'title':x===map?'map':null;
function generate(k,shift=false){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'js012-'));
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
      "if sys.argv[4]=='1':",
      " assert kind=='needle'",
      " w.INTRO_GATE=w.INTRO_GATE.replace(' lda ilo\\n cmp #1\\n bne regular',' lda ilo\\n cmp #2\\n bne regular')",
      'w.build(sys.argv[2],alive=True,intro=True,walker=True)'
    ].join('\n'),path.join(root,'tests'),file,String(k),String(+shift)]);
    const rom=fs.readFileSync(file);
    if(k===7){
      cp.execFileSync('python3',['-B',path.join(root,'tests/make_world.py'),file,'--alive','--intro','--walker']);
      assert.deepEqual(rom,fs.readFileSync(file));
    }
    return rom;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function wait(sim,n){sim.pads[0]=0;for(let i=0;i<n;i++)sim.runFrame();}

const panel=JSON.parse(fs.readFileSync(process.argv[4]||path.join(__dirname,'../evidence/JS-009.json')));
assert.equal(panel.id,'JS-009');assert.equal(panel.janeEmu,ref.janeEmu);
const wasm=fs.readFileSync(src('nes.wasm'));
const bytes=b=>Buffer.from(b.buffer,b.byteOffset,b.byteLength).toString('base64');
// Lossless for the closed JS save schema in this fixture. Keep exact typed bytes,
// ordered keys and scalar values. Reject unsupported values rather than round them.
function encode(s){
  return JSON.stringify(s,(_,v)=>{
    if(ArrayBuffer.isView(v))return {$type:v.constructor.name,$bytes:bytes(v)};
    if(v===undefined)return {$missing:true};
    if(typeof v==='number'){
      assert(Number.isFinite(v));if(Object.is(v,-0))return {$negativeZero:true};
    }
    if(v&&typeof v==='object')assert(Array.isArray(v)||Object.getPrototypeOf(v)===Object.prototype);
    return v;
  });
}
const same=(a,b)=>!!a&&!!b&&a.out===b.out&&a.frames===b.frames;

async function world(rom){
  const image=bytes(rom);
  const js=()=>{const n=new core.NES(rom);n.apu.synth=false;return n;};
  const clone=async()=>new WasmNES(await makeWNES(wasm,rom,core));
  const sim=js(),judge=js(),probe=await clone(),audit=await clone();
  const nav=new Navigator(probe,{eye:'view'});
  nav.vw.import({vnoise:Array.from(new Uint8Array(4096).fill(1,32,64)),votes:[],probes:14,ver:1});
  function runner(engine){
    return (s,a)=>{
      engine.load(s);
      const frames=nav.act(engine,a),out=label(nav.look(engine));
      assert(out);return Object.freeze({out,frames});
    };
  }
  return {image,sim,nav,verify:runner(judge),replay:runner(probe),audit:runner(audit)};
}
async function collect(record){
  const w=await world(generate(record.variant)),{sim,nav}=w,boot=sim.save(),rows=[];
  for(const prior of [0,1]){
    sim.load(boot);let elapsed=0;
    if(prior){wait(sim,32);elapsed=32+nav.act(sim,START);}
    for(const [age,p,actual,,frames] of record.panel){
      if(p!==prior)continue;
      wait(sim,age-elapsed);elapsed=age;
      const view=nav.look(sim);assert.equal(view,ref.key);
      rows.push({w,s:sim.save(),age,prior,view,expected:{out:actual,frames},variant:record.variant});
    }
  }
  assert.equal(rows.length,110);return rows;
}
function schedules(n=770) {
  const ids=Array.from({length:n},(_,i)=>i);
  const interleaved=ids.map(i=>(i%7)*110+Math.floor(i/7));
  const blocks=[];
  for(let i=0;i<n;i+=55){
    const b=ids.slice(i,i+55);blocks.push(...b,...b,...b);
  }
  return {original:[...ids,...ids.slice().reverse(),...interleaved],
    grouped:blocks,sequential:[...ids,...ids,...ids]};
}

const {crc32}=require('node:zlib');
const previous=JSON.parse(fs.readFileSync(process.argv[5]||path.join(__dirname,'../evidence/JS-011.json')));
assert.equal(previous.id,'JS-011');assert.equal(previous.janeEmu,panel.janeEmu);
const orders=schedules(),ids=orders.original.slice(0,770);
orders.shift=ids.slice();
for(const offset of [715,330])for(let i=0;i<14;i++)orders.shift.push(...ids.slice(offset,offset+55));
const policies=['lru','fixed','strict','aging'];
const WINDOW=64;
function accept(policy,incoming,resident){
  return incoming>resident||(policy==='aging'&&resident===0);
}
// Capacity sweep with exact integer identities. Observer counts are the last
// WINDOW requests only. The live version below stores bounded tags instead.
function simulate(seq,cap,policy){
  const m=new Set(),count=new Uint8Array(770);
  let hits=0,admissions=0;
  for(let i=0;i<seq.length;i++){
    const id=seq[i];
    if(m.has(id)){hits++;m.delete(id);m.add(id);}
    else{
      const v=m.size===cap?m.values().next().value:null;
      if(v===null||policy==='lru'||(policy!=='fixed'&&accept(policy,count[id],count[v]))){
        if(v!==null)m.delete(v);
        m.add(id);admissions++;
      }
    }
    count[id]++;if(i>=WINDOW)count[seq[i-WINDOW]]--;
  }
  return [hits,admissions];
}
function sweep(){
  const data={};
  for(const [name,seq] of Object.entries(orders)){
    assert.equal(seq.length,2310);data[name]={};
    for(const policy of policies){
      const hits=[],admissions=[];
      for(let cap=1;cap<=770;cap++){
        const [h,a]=simulate(seq,cap,policy);
        hits.push(h);admissions.push(a);
      }
      if(policy==='lru'&&name!=='shift')assert.deepEqual(hits,previous.curves[name].hits.lru);
      data[name][policy]={hits,...(['lru','fixed'].includes(policy)?{}:{admissions})};
    }
  }
  return data;
}
const curves=sweep();
if(process.argv.includes('--sweep')){console.log(JSON.stringify(curves));process.exit(0);}
const fingerprint=(image,key)=>crc32(key,crc32(image));
class Selective{
  #tables=new Map();#order=new Set();
  constructor(cap,policy,tag=fingerprint,dualBypass=false){
    this.dualBypass=dualBypass;
    assert(Number.isInteger(cap)&&cap>0&&policies.includes(policy));
    this.cap=cap;this.policy=policy;this.tag=tag;
    this.history=new Uint32Array(['strict','aging'].includes(policy)?WINDOW:0);
    this.cursor=0;this.used=0;this.keyBytes=0;this.peakBytes=0;this.evictions=0;
    this.decisionMs=0;this.comparisons=0;
  }
  get size(){return this.#order.size;}
  request(w,s,a,fault=''){
    assert(Number.isInteger(a)&&a>=0&&a<=255);
    const image=w.image,key=a+'|'+encode(s);
    const entry=this.#tables.get(image)?.get(key);
    const t=performance.now();
    let admit=true;
    if(this.history.length){
      const tag=this.tag(image,key);
      if(!entry&&this.size===this.cap){
        const v=this.#order.values().next().value,old=this.tag(v.image,v.key);
        let incoming=0,resident=0;
        for(let i=0;i<this.used;i++){
          incoming+=+(this.history[i]===tag);resident+=+(this.history[i]===old);
        }
        this.comparisons++;
        admit=accept(this.policy,incoming,resident);
      }
      // Count attempted requests, including refusals. A tag cannot return an answer.
      this.history[this.cursor]=tag;this.cursor=(this.cursor+1)%WINDOW;
      this.used=Math.min(WINDOW,this.used+1);
    }else if(this.size===this.cap&&this.policy==='fixed')admit=false;
    this.decisionMs+=performance.now()-t;
    if(entry){
      this.#order.delete(entry);this.#order.add(entry);
      return {status:'hit',result:entry.result};
    }
    if(fault==='offline')return {status:'hold'};
    let one=w.replay(s,a);
    if(fault==='badReplay')one={...one,out:one.out==='map'?'title':'map'};
    if(!admit&&!this.dualBypass)return {status:'bypass',result:one};
    let two=w.verify(s,a);
    if(fault==='disagree')two={...two,out:two.out==='title'?'map':'title'};
    if(!same(one,two))return {status:'hold'};
    if(!admit)return {status:'bypass',result:one};
    if(this.size===this.cap){
      const victim=this.#order.values().next().value;
      this.#order.delete(victim);
      const table=this.#tables.get(victim.image);
      assert(table.delete(victim.key));this.keyBytes-=Buffer.byteLength(victim.key);
      if(!table.size){this.#tables.delete(victim.image);this.keyBytes-=Buffer.byteLength(victim.image);}
      this.evictions++;
    }
    if(!this.#tables.has(image)){
      this.#tables.set(image,new Map());this.keyBytes+=Buffer.byteLength(image);
    }
    const added={image,key,result:one};
    this.#tables.get(image).set(key,added);this.#order.add(added);
    this.keyBytes+=Buffer.byteLength(key);this.peakBytes=Math.max(this.peakBytes,this.keyBytes);
    assert(this.size<=this.cap&&this.#tables.size<=this.size);
    return {status:'admit',result:one};
  }
}
function exercise(rows,order,policy,cap,dualBypass=false){
  const seq=orders[order],cache=new Selective(cap,policy,fingerprint,dualBypass);
  const m={order,policy,cap,dualBypass,hit:0,admit:0,bypass:0,wrong:0,frames:0};
  const start=performance.now();
  for(const i of seq){
    const r=rows[i],d=cache.request(r.w,r.s,START);
    assert(d.result);m[d.status]++;
    m.wrong+=+!same(d.result,r.expected);
    m.frames+=({hit:0,admit:2,bypass:dualBypass?2:1})[d.status]*d.result.frames;
  }
  const elapsedMs=performance.now()-start;
  const c=curves[order][policy];
  assert.equal(m.wrong,0);assert.equal(m.hit,c.hits[cap-1]);
  assert.equal(m.admit,c.admissions?.[cap-1]??(policy==='lru'?seq.length-m.hit:cap));
  assert.equal(m.frames,10*(2310+m.admit-m.hit+(dualBypass?m.bypass:0)));
  assert.equal(cache.evictions,m.admit-cap);assert.equal(cache.size,cap);
  Object.assign(m,{evictions:cache.evictions,peakKeyBytes:cache.peakBytes,historyBytes:cache.history.byteLength,comparisons:cache.comparisons});
  console.error(JSON.stringify({...m,elapsedMs,decisionMs:cache.decisionMs}));
  return m;
}
async function challenge(r){
  const a=r.w,s=r.s,orig=generate('needle'),other=generate('needle',true);
  assert.equal(orig.length,other.length);
  assert.equal(orig.reduce((n,b,i)=>n+(b!==other[i]),0),1);
  const b=await world(other);wait(b.sim,1285);assert.deepEqual(s,b.sim.save());
  const trace=[];
  const m=new Selective(1,'aging');
  for(const [w,fault,status,expected] of [
    [a,'','admit','map'],[b,'','bypass','title'],[b,'','bypass','title'],
    [b,'offline','hold',null],[b,'disagree','hold',null],[a,'','hit','map'],
    [b,'','admit','title'],[a,'','bypass','map']
  ]){
    const q=m.request(w,s,START,fault);
    assert.equal(q.status,status);assert.equal(q.result?.out??null,expected);
    if(q.result)assert(same(q.result,w.audit(s,START)));
    trace.push([w===a?'A':'B',fault||'normal',status,expected,m.evictions]);
  }
  assert.equal(m.evictions,1);
  const collision=new Selective(1,'aging',()=>0);
  assert.equal(collision.request(a,s,START).status,'admit');
  const matched=collision.request(b,s,START);
  assert.equal(matched.status,'bypass');assert.equal(matched.result.out,'title');
  assert.equal(collision.request(a,s,START).status,'hit');
  const f=new Selective(1,'aging');
  f.request(a,s,START);
  const bad=f.request(b,s,START,'badReplay');
  assert.equal(bad.status,'bypass');assert(!same(bad.result,b.audit(s,START)));
  assert.equal(f.request(a,s,START).status,'hit');assert.equal(f.evictions,0);
  const check=new Selective(1,'aging');
  assert.equal(check.request(b,s,START,'badReplay').status,'hold');assert.equal(check.size,0);
  const guard=new Selective(1,'aging',fingerprint,true);
  assert.equal(guard.request(a,s,START).status,'admit');
  assert.equal(guard.request(b,s,START,'badReplay').status,'hold');
  assert.equal(guard.request(a,s,START).status,'hit');
  assert.equal(guard.evictions,0);
  return {trace,wrongBypassDual:'hold',forcedTagCollision:matched.status,wrongBypassInjected:1,badResultStored:false,dualCheck:'hold'};
}
async function main(){
  const rows=[];
  for(const w of panel.worlds)rows.push(...await collect(w));
  assert.equal(rows.length,770);
  const tags=new Set();
  for(const r of rows){
    tags.add(fingerprint(r.w.image,START+'|'+encode(r.s)));
    assert(same(r.w.audit(r.s,START),r.expected));assert.equal(r.expected.frames,10);
  }
  assert.equal(tags.size,770);tags.clear();
  const controls=await challenge(rows.find(r=>r.variant==='needle'&&r.age===1285&&!r.prior));
  console.error('controls passed');
  const start=performance.now();
  for(const id of orders.grouped){
    const r=rows[id];assert(same(r.w.audit(r.s,START),r.expected));
  }
  console.error('freshGroupedMs',performance.now()-start);
  const runs=[];
  for(const [order,policy,cap,dual] of [
    ['grouped','aging',54],['grouped','aging',54,true],['grouped','strict',54],['original','strict',607],
    ['shift','strict',54],
    ['shift','aging',54],['grouped','lru',54]
  ])runs.push(exercise(rows,order,policy,cap,dual));
  console.log(JSON.stringify({id:'JS-012',janeEmu:panel.janeEmu,window:WINDOW,requests:2310,
    baselineFrames:23100,distinctTags:770,controls,runs,curves}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
