import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {desks,units,scenarios,compatibility,demoSignals,suggestions} from '../devices/catalog.js';
import {unitOverview,deviceIndex} from '../devices/inspection.js';
import {bands,classify,compareRuns,observations} from '../trials/analysis.js';
import {experience} from '../desk/service.js';

const north=desks[0];
const south=desks[1];
const wide=desks[2];
const captions=scenarios[0];
const navigation=scenarios[1];
const gestures=scenarios[2];
const iris=units[0];
const drained=units[1];
const sparrow=units[2];
const loop=units[3];
const cobble=units[4];

function fixture(t,path=':memory:') {
  let time=0;
  const model=experience(path,()=>new Date(Date.UTC(2026,11,12,6,0,time++)));
  t.after(()=>model.close());
  return model;
}

function refused(code,fn) {
  assert.throws(fn,error=>{
    assert.equal(error.code,code);
    return true;
  });
}

function operator(model,room) {
  let n=0;
  const run=(kind,fields={})=>model.dispatch(room,kind,room+'-order-'+(++n),
    {revision:model.work(room).revision,...fields});
  return {
    choose:(device,scenario='captions')=>run('choose',{device,scenario}),
    window:(from,through)=>run('window',{from,through}),
    cancel:()=>run('cancel'),
    sign:(fields={})=>run('sign',fields),
    start:(advisor,kind,from,through)=>run('assist-begin',{advisor,kind,from,through}),
    stop:(outcome,from,through)=>run('assist-end',{outcome,from,through}),
  };
}

test('catalog distinguishes physical fit, allowed space, charge, and capability',()=>{
  assert.deepEqual(compatibility(north,iris,captions),{ready:true,reasons:[]});
  assert.deepEqual(compatibility(north,drained,captions).reasons,['电量不足以完成体验']);
  assert.deepEqual(compatibility(north,cobble,captions).reasons,['设备缺少任务能力']);
  assert.deepEqual(compatibility(south,iris,navigation).reasons,['场地不支持']);
  assert.deepEqual(compatibility(wide,sparrow,navigation).reasons,['样机佩戴范围不适配']);
  assert.deepEqual(compatibility(south,loop,gestures),{ready:true,reasons:[]});
  assert.deepEqual(compatibility(north,iris,captions,false).reasons,['样机正在另一体验位使用']);
  assert.deepEqual(compatibility(north,loop,captions).reasons,['设备缺少任务能力']);
  assert.deepEqual(compatibility(wide,drained,captions).reasons,['场地不支持','电量不足以完成体验']);
});

test('station suggestions list reasons and do not hide an occupied unit',()=>{
  const free=suggestions(north,captions,new Set());
  assert.equal(free.length,units.length);
  assert.deepEqual(free.filter(row=>row.ready).map(row=>row.id),['iris-east','sparrow']);
  const occupied=suggestions(north,captions,new Set(['iris-east','cobble']));
  assert.deepEqual(occupied.filter(row=>row.ready).map(row=>row.id),['sparrow']);
  const irisView=occupied.find(row=>row.id==='iris-east');
  assert.equal(irisView.firmware,'2.1');
  assert.equal(irisView.charge,68);
  assert.deepEqual(irisView.reasons,['样机正在另一体验位使用']);
  const cobbleView=occupied.find(row=>row.id==='cobble');
  assert.deepEqual(cobbleView.reasons,['设备缺少任务能力','样机正在另一体验位使用']);
  assert.equal(free.find(row=>row.id==='iris-east').ready,true);
});

test('synthetic clock and identities align signals without erasing device lag',()=>{
  const first=demoSignals(captions,iris);
  const second=demoSignals(captions,sparrow);
  assert.deepEqual(first.map(row=>row.id),second.map(row=>row.id));
  assert.deepEqual(first.map(row=>row.second),[2,5,8,12,17,21]);
  assert.deepEqual(first.map(row=>row.registered),second.map(row=>row.registered));
  for (let i=0;i<first.length;i++) {
    assert.equal(second[i].response-first[i].response,128);
    assert.equal(first[i].quality-second[i].quality,5);
  }
  assert.equal(demoSignals(navigation,iris).at(-1).second,17);
  assert.equal(demoSignals(gestures,loop)[0].response,135);
});

test('class assignment handles inclusive thresholds and prioritizes missed events',()=>{
  const exactly={registered:true,quality:75,response:850};
  assert.equal(classify(exactly,captions),'valid');
  assert.equal(classify({...exactly,quality:74},captions),'quality');
  assert.equal(classify({...exactly,response:851},captions),'late');
  assert.equal(classify({...exactly,registered:false},captions),'missed');
  assert.equal(classify({registered:false,quality:0,response:999},captions),'missed');
  assert.equal(classify({registered:true,quality:0,response:999},captions),'quality');
  assert.equal(classify({registered:true,quality:80,response:621},navigation),'late');
});

test('sample windows are half-open and statistics ignore rejected records',()=>{
  const entire=observations(captions,iris,{from:0,through:24});
  const segment=observations(captions,iris,{from:5,through:17});
  const empty=observations(captions,iris,{from:22,through:24});
  assert.equal(entire.coverage,100);
  assert.equal(entire.successRate,66.7);
  assert.equal(entire.medianLatency,530);
  assert.equal(entire.minQuality,79);
  assert.equal(entire.sufficient,true);
  assert.deepEqual(entire.counts,{valid:4,missed:1,quality:1,late:0});
  assert.deepEqual(segment.included.map(row=>row.second),[5,8,12]);
  assert.equal(segment.coverage,50);
  assert.equal(segment.sufficient,false);
  assert.equal(segment.medianLatency,620);
  assert.equal(empty.sufficient,false);
  assert.equal(empty.considered,0);
  assert.equal(empty.successRate,null);
  assert.equal(empty.minQuality,null);
  assert.equal(empty.medianLatency,null);
});

test('timeline bands include quiet intervals with no samples and retain exact boundaries',()=>{
  const result=observations(captions,iris,{from:7,through:22});
  const byTime=bands(captions,result);
  assert.deepEqual(byTime.map(row=>[row.from,row.through]),[[7,8],[8,16],[16,22]]);
  assert.deepEqual(byTime.map(row=>row.considered),[0,2,2]);
  assert.deepEqual(byTime.map(row=>row.valid),[0,2,1]);
  assert.deepEqual(byTime.map(row=>row.medianLatency),[null,620,540]);
  assert.equal(byTime.reduce((total,row)=>total+row.considered,0),result.considered);
  assert.equal(byTime.reduce((total,row)=>total+row.valid,0),result.counts.valid);
});

test('inspection distinguishes physical compatibility from actual room occupancy',()=>{
  const before=unitOverview([]);
  const free=before.find(row=>row.id==='iris-east');
  assert.deepEqual(free.counters,{supported:4,total:6,available:4});
  assert.equal(free.holder,null);
  const after=unitOverview([{id:'north',state:'held',device:'iris-east'}]);
  const borrowed=after.find(row=>row.id==='iris-east');
  assert.deepEqual(borrowed.holder,{id:'north',name:north.title});
  assert.deepEqual(borrowed.counters,{supported:4,total:6,available:2});
  const check=borrowed.stations.find(row=>row.id==='south').checks.find(row=>row.id==='captions');
  assert.equal(check.support,true);
  assert.equal(check.available,false);
  assert.deepEqual(check.reasons,[]);
  assert.deepEqual(deviceIndex(after,'held').map(row=>row.id),['iris-east']);
  assert.equal(deviceIndex(after,'ready').some(row=>row.id==='iris-east'),false);
  assert.equal(deviceIndex(after,'all').some(row=>row.stations),false);
  assert.equal(deviceIndex(after,'invalid'),null);
});

test('workspace summaries avoid evidence payload until requested',t=>{
  const model=fixture(t);
  assert.deepEqual(model.rooms().map(row=>row.state),['idle','idle','idle']);
  assert.equal(model.rooms().some(row=>Object.hasOwn(row,'scenarios')),false);
  assert.equal(model.rooms().some(row=>Object.hasOwn(row,'window')),false);
  const choices=model.work('south').scenarios;
  assert.deepEqual(choices.map(row=>[row.id,row.supported]),
    [['captions',true],['navigation',false],['gestures',true]]);
  assert.equal(model.work('north').window,null);
  assert.deepEqual(model.timeline('north'),[]);
  assert.deepEqual(model.records(),[]);
  assert.equal(model.inventory('all').length,5);
  refused('filter',()=>model.inventory('bad'));
  refused('unit',()=>model.inspect('bad'));
  refused('desk',()=>model.work('bad'));
});

test('incompatible replacement does not release currently held unit',t=>{
  const model=fixture(t);
  const first=operator(model,'north');
  first.choose('iris-east');
  const original=model.work('north');
  refused('compatibility',()=>first.choose('iris-west'));
  refused('compatibility',()=>first.choose('sparrow','gestures'));
  refused('unit',()=>first.choose('unknown'));
  refused('scenario',()=>first.choose('iris-east','unknown'));
  assert.deepEqual(model.work('north'),original);
  assert.equal(model.timeline('north').length,1);
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.equal(model.devices('south','captions').find(row=>row.id==='iris-east').ready,false);
});

test('selection replacement releases old unit and resets range under one revision',t=>{
  const model=fixture(t);
  const first=operator(model,'south');
  first.choose('iris-east');
  first.window(1,19);
  assert.deepEqual(model.work('south').window,{from:1,through:19});
  first.choose('loop','gestures');
  const work=model.work('south');
  assert.equal(work.revision,3);
  assert.equal(work.device,'loop');
  assert.equal(work.scenario,'gestures');
  assert.deepEqual(work.window,{from:0,through:22});
  assert.equal(model.inspect('iris-east').holder,null);
  assert.equal(model.inspect('loop').holder.id,'south');
  assert.equal(model.timeline('south').at(-1).old,'iris-east');
  assert.equal(model.timeline('south').at(-1).device,'loop');
});

test('releasing a unit lets another station reserve it without a fabricated record',t=>{
  const model=fixture(t);
  const first=operator(model,'north');
  const next=operator(model,'south');
  first.choose('iris-east');
  refused('compatibility',()=>next.choose('iris-east'));
  assert.equal(model.work('south').revision,0);
  assert.equal(model.timeline('south').length,0);
  const cancelled=first.cancel();
  assert.equal(cancelled.revision,2);
  assert.equal(cancelled.state,'idle');
  assert.equal(cancelled.record,null);
  assert.equal(model.work('north').device,null);
  assert.equal(model.work('north').window,null);
  next.choose('iris-east');
  assert.equal(model.inspect('iris-east').holder.id,'south');
  assert.equal(model.records().length,0);
  refused('idle',()=>first.cancel());
});

test('preview leaves current evidence unchanged and rejects invalid ranges',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  refused('idle',()=>model.sample('north',{from:0,through:5}));
  refused('idle',()=>op.window(0,5));
  op.choose('iris-east');
  const before=model.work('north');
  const ranges=[
    {from:-1,through:7},
    {from:4,through:4},
    {from:7,through:4},
    {from:1.1,through:16},
    {from:0,through:25},
    {from:'0',through:24},
    {through:9},
  ];
  for (const input of ranges) {
    refused('window',()=>model.sample('north',input));
    refused('window',()=>op.window(input.from,input.through));
  }
  assert.equal(model.sample('north',{from:0,through:5}).considered,1);
  assert.equal(model.sample('north',{from:0,through:24}).sufficient,true);
  assert.deepEqual(model.work('north'),before);
  assert.equal(model.timeline('north').length,1);
});

test('short sample cannot be signed and does not release unit',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  op.choose('iris-east');
  op.window(1,5);
  const failed=model.work('north');
  assert.equal(model.sample('north',{from:1,through:5}).sufficient,false);
  refused('insufficient',()=>op.sign());
  assert.deepEqual(model.work('north'),failed);
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.deepEqual(model.records(),[]);
  op.window(0,24);
  const signed=op.sign();
  assert.equal(signed.record,'north-4');
  assert.equal(model.inspect('iris-east').holder,null);
  assert.equal(model.work('north').lastCode,signed.record);
  assert.equal(model.timeline('north').length,4);
});

test('signing captures unit identity and prior record survives new uses',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  op.choose('iris-east');
  const signed=op.sign();
  const first=model.signed(signed.record);
  assert.equal(first.code,'north-2');
  assert.equal(first.firmware,'2.1');
  assert.equal(first.serial,'I-201');
  assert.equal(first.at,'2026-12-12T06:00:01.000Z');
  assert.deepEqual(first.window,{from:0,through:24});
  assert.equal(first.summary.included.length,6);
  assert.equal(first.summary.bands.length,3);
  const printed=model.printable(first.code);
  assert.ok(printed.includes('序列号 I-201'));
  assert.ok(printed.includes('采样范围 0 至 24 秒'));
  assert.ok(printed.includes('S4\t12\t720\t81\tvalid'));
  op.choose('sparrow','navigation');
  const later=op.sign();
  assert.equal(later.record,'north-4');
  assert.equal(model.signed(later.record).scenario,'navigation');
  assert.deepEqual(model.signed(first.code),first);
  assert.equal(model.printable(first.code),printed);
  assert.equal(model.records()[0].code,first.code);
  assert.equal(Object.hasOwn(model.records()[0],'summary'),false);
  refused('record',()=>model.signed('north-1'));
});

test('same task and window supports sample-by-sample comparison in either direction',t=>{
  const model=fixture(t);
  const left=operator(model,'north');
  const right=operator(model,'south');
  left.choose('iris-east');
  right.choose('sparrow');
  const a=left.sign().record;
  const b=right.sign().record;
  const result=model.comparison(a,b);
  assert.equal(result.comparable,true);
  assert.equal(result.outcome,'left');
  assert.equal(result.common,6);
  assert.equal(result.numberOfSharedSuccesses,3);
  assert.deepEqual(result.rates,{left:66.7,right:50});
  assert.deepEqual(result.latency,{left:530,right:648});
  assert.equal(result.rows[0].lagDifference,128);
  assert.equal(result.rows[1].lagDifference,null);
  assert.equal(result.rows[5].right,'quality');
  const reverse=model.comparison(b,a);
  assert.equal(reverse.outcome,'right');
  assert.equal(reverse.rows[0].lagDifference,-128);
});

test('comparison requires identical windows and task; separate equivalent runs can tie',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  north.choose('iris-east');
  const original=north.sign().record;
  south.choose('iris-east');
  south.window(1,24);
  const altered=south.sign().record;
  north.choose('iris-east','navigation');
  const other=north.sign().record;
  north.choose('iris-east');
  const repeated=north.sign().record;
  assert.equal(model.comparison(original,altered).comparable,false);
  assert.equal(model.comparison(original,other).comparable,false);
  assert.equal(model.comparison(original,repeated).outcome,'tie');
  refused('same_record',()=>model.comparison(original,original));
  refused('record',()=>model.comparison(original,'south-1'));
});

test('insufficient evidence never receives a winner in lower-level diagnostic comparison',()=>{
  const window={from:0,through:9};
  const sample=device=>({scenario:'captions',window,summary:observations(captions,device,window)});
  const result=compareRuns(sample(iris),sample(sparrow));
  assert.equal(result.comparable,true);
  assert.equal(result.common,3);
  assert.equal(result.outcome,'insufficient');
  assert.equal(result.numberOfSharedSuccesses,2);
});

test('old receipts replay after a newer operation but different signatures fail',t=>{
  const model=fixture(t);
  const original={device:'iris-east',scenario:'captions',revision:0};
  const begin=model.dispatch('north','choose','same-order',original);
  const stop=model.dispatch('north','cancel','other-order',{revision:1});
  const repeated=model.dispatch('north','choose','same-order',{revision:0,scenario:'captions',device:'iris-east'});
  assert.deepEqual(repeated,{...begin,reused:true});
  assert.equal(stop.revision,2);
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.timeline('north').length,2);
  refused('different_order',()=>model.dispatch('north','choose','same-order',{...original,device:'sparrow'}));
  refused('different_order',()=>model.dispatch('south','choose','same-order',original));
  refused('stale',()=>model.dispatch('north','choose','fresh-order',original));
  assert.equal(model.work('north').revision,2);
  assert.equal(model.inspect('iris-east').holder,null);
});

test('revision checks and receipt survive a reopen on the native SQLite database',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bench-reopen-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const path=join(directory,'bench.sqlite');
  const first=experience(path);
  const input={device:'iris-east',scenario:'captions',revision:0};
  const begin=first.dispatch('north','choose','persist-choose',input);
  const original=first.work('north');
  first.close();

  const second=experience(path);
  try {
    assert.deepEqual(second.work('north'),original);
    assert.deepEqual(second.dispatch('north','choose','persist-choose',input),{...begin,reused:true});
    refused('stale',()=>second.dispatch('north','sign','persist-sign',{revision:0}));
    assert.equal(second.records().length,0);
    const signed=second.dispatch('north','sign','persist-sign',{revision:1});
    assert.equal(signed.record,'north-2');
    assert.equal(second.timeline('north').length,2);
  } finally {second.close();}

  const last=fixture(t,path);
  assert.equal(last.work('north').state,'idle');
  assert.equal(last.signed('north-2').summary.counts.valid,4);
  assert.equal(last.inspect('iris-east').holder,null);
  assert.equal(last.dispatch('north','sign','persist-sign',{revision:1}).record,'north-2');
  assert.equal(last.records().length,1);
});

test('advisor handoff only exists on scenarios that allow assistance',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  op.choose('iris-east','captions');
  assert.equal(model.work('north').assistAllowed,false);
  refused('assist_unavailable',()=>op.start('林顾问','operate',4,10));
  refused('assist_unavailable',()=>op.stop('returned',4,10));
  op.cancel();
  op.choose('sparrow','navigation');
  const south=operator(model,'south');
  south.choose('loop','gestures');
  assert.equal(model.work('south').assistAllowed,true);
  refused('advisor',()=>south.start('', 'operate',4,10));
  refused('assist_kind',()=>south.start('林顾问','watch',4,10));
  refused('window',()=>south.start('林顾问','operate',10,4));
  refused('window',()=>south.start('林顾问','operate',0,23));
});

test('handoff segment is excluded from independent evidence only when the advisor operated',t=>{
  const model=fixture(t);
  const op= operator(model,'south');
  op.choose('loop','gestures');
  assert.deepEqual(model.work('south').assists,[]);
  const began=op.start('林顾问','operate',4,10);
  assert.equal(began.assist.id,'A1');
  assert.equal(model.assist('south').open,'A1');
  assert.deepEqual(model.assist('south').independence.shortfall,{samples:0,valid:0});
  refused('assist_open',()=>op.start('王顾问','operate',0,3));
  op.stop('returned',4,10);
  const assist=model.assist('south');
  assert.equal(assist.open,null);
  assert.equal(assist.independence.considered,4);
  assert.deepEqual(assist.advisors,['林顾问']);
  assert.equal(assist.independence.omitted,2);
});

test('returned handoff lets the subject sign with independently sufficient evidence',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  op.start('林顾问','operate',4,10);
  op.stop('returned',4,10);
  const signed=op.sign();
  const record=model.signed(signed.record);
  assert.equal(record.independence.considered,4);
  assert.equal(record.independence.sufficient,true);
  assert.deepEqual(record.actors,{signer:'subject',completion:'independent'});
  assert.deepEqual(record.eligible,[{actor:'subject',completion:'independent'}]);
  assert.deepEqual(record.assistance.advisors,['林顾问']);
  assert.ok(model.printable(signed.record).includes('本人独立样本 4 条'));
  assert.ok(model.printable(signed.record).includes('仅作参考'));
});

test('returned handoff with too few independent samples cannot be signed as subject',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  op.start('林顾问','operate',0,13);
  op.stop('returned',0,13);
  const assist=model.assist('south');
  assert.equal(assist.independence.considered,3);
  assert.deepEqual(assist.independence.shortfall,{samples:1,valid:0});
  refusesSubject: {
    assert.throws(()=>op.sign(),error=>{
      assert.equal(error.code,'insufficient');
      assert.deepEqual(error.details.shortfall,{samples:1,valid:0});
      return true;
    });
  }
  assert.equal(model.work('south').state,'held');
  assert.equal(model.inspect('loop').holder.id,'south');
  assert.deepEqual(model.records(),[]);
});

test('a late advisor confirmation after return is rejected while the subject may still sign',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  op.start('林顾问','operate',4,10);
  op.stop('returned',4,10);
  refused('late_confirm',()=>op.sign({actor:'林顾问'}));
  refused('not_eligible',()=>op.sign({actor:'王顾问'}));
  assert.equal(model.work('south').state,'held');
  const signed=op.sign({actor:'subject'});
  assert.equal(model.signed(signed.record).actors.completion,'independent');
});

test('while the advisor still holds the unit the subject cannot sign but the advisor can record reference',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  op.start('林顾问','operate',0,13);
  assert.equal(model.assist('south').open,'A1');
  refused('assist_open',()=>op.sign());
  const late=op.stop('kept',0,13);
  assert.equal(late.assist.state,'kept');
  const signed=op.sign({actor:'林顾问'});
  const record=model.signed(signed.record);
  assert.deepEqual(record.actors,{signer:'林顾问',completion:'reference'});
  assert.equal(record.independence.sufficient,false);
  assert.deepEqual(record.eligible,[{actor:'林顾问',completion:'reference'}]);
  assert.equal(record.summary.considered,6);
  assert.equal(model.inspect('loop').holder,null);
  refused('unit',()=>op.sign({actor:'林顾问'}));
});

test('explanation handoff that never touched the device still verifies as subject operation',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  op.start('张顾问','explain',0,22);
  op.stop('returned',0,22);
  const sample=model.sample('south',{from:0,through:22});
  assert.equal(sample.considered,6);
  const signed=op.sign();
  const record=model.signed(signed.record);
  assert.equal(record.independence.considered,6);
  assert.equal(record.independence.omitted,0);
  assert.deepEqual(record.handoff.map(segment=>[segment.advisor,segment.kind,segment.state]),
    [['张顾问','explain','returned']]);
  assert.equal(record.assistance,undefined);
  assert.deepEqual(record.actors,{signer:'subject',completion:'independent'});
  assert.deepEqual(record.eligible,[{actor:'subject',completion:'independent'}]);
});

test('reference-signed record never wins a comparison and reports the independent gap',t=>{
  const model=fixture(t);
  const reference=operator(model,'south');
  reference.choose('loop','gestures');
  reference.start('林顾问','operate',0,13);
  reference.stop('kept',0,13);
  const weak=reference.sign({actor:'林顾问'}).record;
  const independent=operator(model,'wide');
  independent.choose('loop','gestures');
  const strong=independent.sign().record;
  const first=model.comparison(weak,strong);
  assert.equal(first.outcome,'insufficient');
  assert.deepEqual(first.independence,{left:false,right:true});
  assert.deepEqual(first.conclusions.left,{independent:false,missing:1,missingValid:0});
  assert.deepEqual(first.conclusions.right,{independent:true,missing:0,missingValid:0});
  const reverse=model.comparison(strong,weak);
  assert.equal(reverse.outcome,'insufficient');
});

test('handoff receipt replay and revision checks traverse the assist entries',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  const first=op.start('林顾问','operate',4,10);
  refused('stale',()=>model.dispatch('south','assist-end','south-other',
    {revision:0,outcome:'returned',from:4,through:10}));
  const retry=model.dispatch('south','assist-begin','south-order-2',
    {revision:1,advisor:'林顾问',kind:'operate',from:4,through:10});
  assert.deepEqual(retry,{...first,reused:true});
  const end=op.stop('returned',4,10);  assert.equal(model.work('south').revision,3);
  assert.equal(model.timeline('south').at(-1).kind,'assist-end');
  assert.equal(model.assist('south').revision,3);
});

test('explanation-only handoff cannot leave the unit with the advisor',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  op.start('张顾问','explain',0,22);
  refused('assist_outcome',()=>op.stop('kept',0,22));
  op.stop('returned',0,22);
  assert.equal(model.work('south').state,'held');
});

test('assist view names who can submit and exposes shortfall before signing',t=>{
  const model=fixture(t);
  const op=operator(model,'south');
  op.choose('loop','gestures');
  const view=model.assist('south');
  assert.equal(view.allowed,true);
  assert.deepEqual(view.eligible,[{actor:'subject',completion:'independent'}]);
  op.start('林顾问','operate',0,13);
  const open=model.assist('south');
  assert.equal(open.open,'A1');
  assert.deepEqual(open.eligible,[{actor:'林顾问',completion:'reference'}]);
  assert.deepEqual(open.independence.shortfall,{samples:1,valid:0});
  op.stop('returned',0,13);
  const returned=model.assist('south');
  assert.deepEqual(returned.eligible,[]);
  assert.equal(returned.independence.sufficient,false);
});
