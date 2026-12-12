import {demoSignals} from '../devices/catalog.js';

const quotient = (numerator,denominator) => denominator ? Math.round(numerator*1000/denominator)/10 : null;

function median(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  if (!sorted.length) return null;
  const midpoint=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[midpoint] : (sorted[midpoint-1]+sorted[midpoint])/2;
}

export function classify(row,scenario) {
  if (!row.registered) return 'missed';
  if (row.quality < scenario.minQuality) return 'quality';
  if (row.response > scenario.maxLatency) return 'late';
  return 'valid';
}

function aggregate(rows) {
  const classes={valid:0,missed:0,quality:0,late:0};
  for (const row of rows) classes[row.result]++;
  const valid=rows.filter(row=>row.result==='valid');
  return {
    considered:rows.length,
    counts:classes,
    successRate:quotient(valid.length,rows.length),
    medianLatency:median(valid.map(row=>row.response)),
    minQuality:valid.length?Math.min(...valid.map(row=>row.quality)):null,
  };
}

function collect(scenario,device,window,excluded=[]) {
  const source=demoSignals(scenario,device);
  const included=source.filter(row=>row.second>=window.from && row.second<window.through &&
      !excluded.some(segment=>row.second>=segment.from && row.second<segment.through))
    .map(row=>({...row,result:classify(row,scenario)}));
  const outcome=aggregate(included);
  return {
    window,
    included,
    ...outcome,
    coverage:quotient(included.length,source.length),
    sufficient:outcome.considered>=scenario.minSamples && outcome.counts.valid>=Math.ceil(scenario.minSamples/2),
  };
}

export function observations(scenario,device,window) {
  return collect(scenario,device,window);
}

// Advisor-touched seconds are removed from the evidence the subject can claim.
// Segments where the advisor only explained count exactly like subject operation.
export function independence(scenario,device,window,segments=[]) {
  const touched=segments.filter(segment=>segment.kind==='operate')
    .map(({from,through})=>({from,through}));
  const result=collect(scenario,device,window,touched);
  const source=demoSignals(scenario,device);
  return {
    ...result,
    excluded:touched.length,
    omitted:source.filter(row=>row.second>=window.from&&row.second<window.through&&
      touched.some(segment=>row.second>=segment.from&&row.second<segment.through)).length,
    shortfall:{
      samples:Math.max(0,scenario.minSamples-result.considered),
      valid:Math.max(0,Math.ceil(scenario.minSamples/2)-result.counts.valid),
    },
  };
}

function evidenceDelta(left,right) {
  const rightSignals=new Map(right.included.map(row=>[row.id,row]));
  return left.included.map(row=>{
    const other=rightSignals.get(row.id);
    return {
      id:row.id,second:row.second,left:row.result,right:other?.result??'excluded',
      lagDifference:other?.result==='valid'&&row.result==='valid' ? other.response-row.response : null,
    };
  });
}

function outcome(left,right,leftIndependent,rightIndependent) {
  if (!leftIndependent||!rightIndependent) return 'insufficient';
  if (!left.sufficient || !right.sufficient) return 'insufficient';
  if (left.successRate!==right.successRate) return left.successRate>right.successRate?'left':'right';
  if (left.medianLatency!==right.medianLatency) return left.medianLatency<right.medianLatency?'left':'right';
  return 'tie';
}

export function compareRuns(left,right) {
  const compatible=left.scenario===right.scenario &&
    left.window.from===right.window.from && left.window.through===right.window.through;
  if (!compatible) return {comparable:false,reason:'两次签发采用的任务或采样区间不同'};
  const a=left.summary;
  const b=right.summary;
  const leftIndependent=left.independence?.sufficient!==false;
  const rightIndependent=right.independence?.sufficient!==false;
  return {
    comparable:true,
    outcome:outcome(a,b,leftIndependent,rightIndependent),
    common:a.included.length,
    numberOfSharedSuccesses:evidenceDelta(a,b).filter(row=>row.lagDifference!==null).length,
    rows:evidenceDelta(a,b),
    rates:{left:a.successRate,right:b.successRate},
    latency:{left:a.medianLatency,right:b.medianLatency},
    independence:{left:leftIndependent,right:rightIndependent},
  };
}

export function bands(scenario, summary) {
  const size = Math.ceil(scenario.range / 3);
  const result = [];
  for (let start = 0; start < scenario.range; start += size) {
    const through = Math.min(start + size, scenario.range);
    const activeFrom = Math.max(start, summary.window.from);
    const activeThrough = Math.min(through, summary.window.through);
    if (activeFrom >= activeThrough) continue;
    const events = summary.included.filter(row => row.second >= activeFrom && row.second < activeThrough);
    const measured = aggregate(events);
    result.push({
      from:activeFrom,
      through:activeThrough,
      valid:measured.counts.valid,
      considered:measured.considered,
      medianLatency:measured.medianLatency,
    });
  }
  return result;
}
