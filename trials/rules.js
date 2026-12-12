import {scenarioBy,deviceBy,deskBy,compatibility} from '../devices/catalog.js';
import {independence} from './analysis.js';

export class Problem extends Error {
  constructor(status, code, message, details={}) {
    super(message);
    this.status=status;
    this.code=code;
    this.details=details;
  }
}

export function ensure(ok,status,code,message,details) {
  if (!ok) throw new Problem(status,code,message,details);
}

export function versionIs(group, revision) {
  ensure(Number.isSafeInteger(revision)&&group.revision===revision,409,'stale',
    '体验版次已变更，请重新读取。',{current:group.revision});
}

export function requireDesk(id) {
  const desk=deskBy(id);
  ensure(desk,404,'desk','找不到体验位');
  return desk;
}

export function requireScenario(id) {
  const scenario=scenarioBy(id);
  ensure(scenario,404,'scenario','找不到体验任务');
  return scenario;
}

export function requireUnit(id) {
  const device=deviceBy(id);
  ensure(device,404,'unit','找不到样机');
  return device;
}

export function requireHeld(trial) {
  ensure(trial.state==='held',409,'idle','先选定并领取样机');
  return trial;
}

function position(raw,limit) {
  return Number.isInteger(raw)&&raw>=0&&raw<=limit;
}

export function windowFor(scenario,input) {
  const {from,through}=input;
  ensure(position(from,scenario.range) && position(through,scenario.range)&&through>from,422,
    'window','采样范围须落在任务范围内，且结束晚于开始');
  return {from,through};
}

export function choose(trial, input, occupied) {
  const desk=requireDesk(trial.id);
  const scenario=requireScenario(input.scenario);
  const device=requireUnit(input.device);
  const fit=compatibility(desk,device,scenario,!occupied.has(device.id));
  ensure(fit.ready,409,'compatibility','无法领取这台样机',{reasons:fit.reasons});
  return {...trial,state:'held',scenario:scenario.id,device:device.id,
    window:{from:0,through:scenario.range}};
}

export function attempt(trial,window) {
  requireHeld(trial);
  const scenario=requireScenario(trial.scenario);
  return independence(scenario,requireUnit(trial.device),windowFor(scenario,window),trial.assists??[]);
}

function assistAllowed(trial) {
  const scenario=requireScenario(trial.scenario);
  ensure(scenario.assist,409,'assist_unavailable','这个任务不接受顾问协助');
  return scenario;
}

function advisorName(raw) {
  return typeof raw==='string' ? raw.trim() : '';
}

export function assistBegin(trial,input) {
  requireHeld(trial);
  const scenario=assistAllowed(trial);
  ensure(!(trial.assists??[]).some(segment=>segment.state==='open'),409,'assist_open',
    '已有一段协助尚未交还');
  const advisor=advisorName(input.advisor);
  ensure(advisor&&advisor.length<=40,422,'advisor','请填写协助顾问姓名');
  ensure(input.kind==='operate'||input.kind==='explain',422,'assist_kind',
    '协助方式须为操作或仅解释');
  const period=windowFor(scenario,input);
  const count=(trial.assists??[]).length;
  const segment={id:'A'+(count+1),advisor,kind:input.kind,...period,state:'open',
    eligible:[{actor:'subject',completion:'independent'}]};
  return {
    next:{...trial,assists:[...(trial.assists??[]),segment]},
    assist:segment,
  };
}

export function assistEnd(trial,input) {
  requireHeld(trial);
  const scenario=assistAllowed(trial);
  const segments=trial.assists??[];
  const open=segments.find(segment=>segment.state==='open');
  ensure(open,409,'assist_idle','当前没有待交还的协助');
  const outcome=input.outcome;
  ensure(outcome==='returned'||outcome==='kept',422,'assist_outcome',
    '请选择交还本人或仍在顾问处');
  ensure(outcome==='returned'||open.kind==='operate',422,'assist_outcome',
    '仅解释未触碰设备的时段不涉及持用样机，只能交还本人');
  const period=windowFor(scenario,input);
  const updated=segments.map(segment=>segment.id===open.id ? {
    ...segment,from:period.from,through:period.through,state:outcome,
    eligible:outcome==='returned'
      ? [{actor:'subject',completion:'independent'}]
      : [{actor:segment.advisor,completion:'reference'}],
  } : segment);
  return {
    next:{...trial,assists:updated},
    assist:{...updated.find(segment=>segment.id===open.id)},
  };
}

export function adjust(trial,input) {
  requireHeld(trial);
  return {...trial,window:windowFor(requireScenario(trial.scenario),input)};
}
