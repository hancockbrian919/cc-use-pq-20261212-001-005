import {independence, observations} from './analysis.js';

export const touches = segment => segment.kind === 'operate';

export const advisorsOf = segments =>
  [...new Set(segments.filter(touches).map(segment=>segment.advisor))];

function compact(summary) {
  return {
    considered:summary.considered,
    counts:summary.counts,
    successRate:summary.successRate,
    medianLatency:summary.medianLatency,
  };
}

function median(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  if (!sorted.length) return null;
  const midpoint=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[midpoint] : (sorted[midpoint-1]+sorted[midpoint])/2;
}

export function segmentEvidence(scenario, device, segment) {
  const summary=observations(scenario,device,{from:segment.from,through:segment.through});
  return {...compact(summary),sufficient:summary.sufficient};
}

// Events the advisor handled stay outside the subject's independent record.
// Explanation segments never touched the device, so they still validate as subject operation.
export function referenceEvidence(scenario, device, segments) {
  const seen=new Set();
  const rows=[];
  for (const segment of segments.filter(touches)) {
    for (const row of observations(scenario,device,{from:segment.from,through:segment.through}).included) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }
  const counts={valid:0,missed:0,quality:0,late:0};
  for (const row of rows) counts[row.result]++;
  const valid=rows.filter(row=>row.result==='valid');
  return {
    considered:rows.length,
    counts,
    successRate:rows.length ? Math.round(valid.length*1000/rows.length)/10 : null,
    medianLatency:median(valid.map(row=>row.response)),
  };
}

export function assistView(trial, scenario, device) {
  const segments=trial.assists??[];
  const measured=independence(scenario,device,trial.window,segments);
  return {
    revision:trial.revision,
    window:trial.window,
    scenario:scenario.id,
    allowed:Boolean(scenario.assist),
    open:segments.find(segment=>segment.state==='open')?.id??null,
    advisors:advisorsOf(segments),
    segments:segments.map(segment=>({
      id:segment.id,advisor:segment.advisor,kind:segment.kind,
      from:segment.from,through:segment.through,state:segment.state,
      result:segmentEvidence(scenario,device,segment),
    })),
    reference:referenceEvidence(scenario,device,segments),
    eligible:eligibility(segments,measured.sufficient),
    independence:{
      sufficient:measured.sufficient,
      ...compact(measured),
      omitted:measured.omitted,
      shortfall:measured.shortfall,
    },
  };
}

// Frozen at signing: only the side actually holding the device can submit a completion.
export function eligibility(segments, independentSufficient) {
  const rows=[];
  for (const segment of segments) {
    if (touches(segment)&&segment.state!=='returned'&&
        !rows.some(row=>row.actor===segment.advisor)) {
      rows.push({actor:segment.advisor,completion:'reference'});
    }
  }
  const held=segments.some(segment=>touches(segment)&&segment.state!=='returned');
  if (!held&&independentSufficient) rows.push({actor:'subject',completion:'independent'});
  return rows;
}
