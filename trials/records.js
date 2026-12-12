import {ensure,requireScenario,requireUnit} from './rules.js';
import {bands,compareRuns,independence,observations} from './analysis.js';
import {advisorsOf,eligibility,touches} from './assistance.js';

function heldByAdvisor(segments, advisor) {
  return segments.some(segment=>touches(segment)&&segment.state!=='returned'&&
    (advisor===undefined||segment.advisor===advisor));
}

function snapshot(scenario, device, segments) {
  return {
    advisors:advisorsOf(segments),
    segments:segments.map(segment=>({
      id:segment.id,advisor:segment.advisor,kind:segment.kind,
      from:segment.from,through:segment.through,state:segment.state,
      result:(()=>{
        const summary=observations(scenario,device,{from:segment.from,through:segment.through});
        return {considered:summary.considered,counts:summary.counts};
      })(),
    })),
  };
}

export function sign(trial, input, code, at) {
  const device=requireUnit(trial.device);
  const scenario=requireScenario(trial.scenario);
  const segments=trial.assists??[];
  const actor=typeof input.actor==='string'&&input.actor.trim()?input.actor.trim():'subject';
  ensure(actor==='subject'||advisorsOf(segments).includes(actor),409,'not_eligible',
    '这位顾问没有参与本次协助，不能确认完成');
  const reference=actor!=='subject';
  if (reference) {
    ensure(heldByAdvisor(segments,actor),409,'late_confirm',
      '协助已交还本人，顾问迟来的确认不能计作本人成功');
  } else {
    ensure(!heldByAdvisor(segments),409,'assist_open',
      '样机仍在顾问处，请先交还本人再按本人操作签发');
  }
  const whole=observations(scenario,device,trial.window);
  const measured=independence(scenario,device,trial.window,segments);
  if (reference) {
    ensure(whole.sufficient,409,'insufficient','采样不足，请扩大体验区间',{
      considered:whole.considered,counts:whole.counts,
    });
  } else {
    ensure(measured.sufficient,409,'insufficient',
      '具名协助不能补齐独立试用门槛，请本人继续独立操作',{
        considered:measured.considered,counts:measured.counts,
        shortfall:measured.shortfall,
        eligible:eligibility(segments,measured.sufficient),
      });
  }
  const sufficient=reference||measured.sufficient;
  return {
    code,desk:trial.id,at,scenario:scenario.id,scenarioTitle:scenario.title,
    device:device.id,deviceName:device.title,serial:device.serial,firmware:device.firmware,
    window:whole.window,
    summary:{...whole,bands:bands(scenario,whole)},
    independence:{
      considered:measured.considered,
      counts:measured.counts,
      successRate:measured.successRate,
      medianLatency:measured.medianLatency,
      sufficient:measured.sufficient,
      omitted:measured.omitted,
      shortfall:measured.shortfall,
    },
    actors:{signer:actor,completion:reference?'reference':'independent'},
    eligible:eligibility(segments,sufficient),
    ...(segments.some(touches)?{assistance:snapshot(scenario,device,segments)}:{}),
    ...(segments.length?{handoff:segments.map(segment=>({
      id:segment.id,advisor:segment.advisor,kind:segment.kind,
      from:segment.from,through:segment.through,state:segment.state,
    }))}:{}),
  };
}

export function indexRecord(record) {
  const {code,desk,at,scenario,scenarioTitle,deviceName,firmware,window}=record;
  return {code,desk,at,scenario,scenarioTitle,deviceName,firmware,window};
}

function shortfall(record) {
  if (record.independence?.sufficient!==false) return {independent:true,missing:0,missingValid:0};
  return {
    independent:false,
    missing:record.independence.shortfall?.samples??0,
    missingValid:record.independence.shortfall?.valid??0,
  };
}

export function compare(left,right) {
  ensure(left.code!==right.code,422,'same_record','请选择不同的试用记录');
  return {
    left:indexRecord(left),right:indexRecord(right),
    ...compareRuns(left,right),
    conclusions:{left:shortfall(left),right:shortfall(right)},
  };
}

export function print(record) {
  const format=value=>value===null?'无':String(value);
  const lines=[
    '穿戴体验记录',record.code,record.scenarioTitle,record.deviceName,
    '固件 '+record.firmware,'序列号 '+record.serial,'签发 '+record.at,
    '采样范围 '+record.window.from+' 至 '+record.window.through+' 秒',
    '总样本 '+record.summary.considered,
    '有效比例 '+format(record.summary.successRate)+'%',
    '中位响应 '+format(record.summary.medianLatency)+' ms',
  ];
  if (record.actors) {
    lines.push('提交 '+(record.actors.signer==='subject'?'本人':record.actors.signer)+
      ' · '+(record.actors.completion==='independent'?'本人独立完成':'具名协助参考'));
  }
  if (record.eligible?.length) {
    lines.push('当时可提交 '+record.eligible
      .map(row=>(row.actor==='subject'?'本人':row.actor)+' '+
        (row.completion==='independent'?'独立完成':'具名协助参考')).join('；'));
  }
  if (record.assistance) {
    const measured=record.independence;
    const phrase=measured.sufficient
      ?'本人独立样本 '+measured.considered+' 条，已达独立试用门槛；具名协助过程仅作参考，未计入。'
      :'本段具名协助仅作参考；排除顾问操作后独立样本 '+measured.considered+' 条，还差 '+
        (measured.shortfall?.samples??0)+' 条、有效还差 '+
        (measured.shortfall?.valid??0)+' 条，未达独立试用门槛。';
    lines.push('协助顾问 '+record.assistance.advisors.join('、'),phrase);
  }
  lines.push('',
    ...record.summary.included.map(row=>[row.id,row.second,row.response,row.quality,row.result].join('\t')),
    '',
  );
  return lines.join('\n');
}
