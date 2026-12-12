import {get} from './api.js';
import {action,box,button,heading,interval,item,list,node,p,select} from './dom.js';

const states={open:'顾问操作中',returned:'已交还本人',kept:'仍在顾问处'};
const kinds={operate:'顾问触碰设备并代做',explain:'仅解释未触碰设备'};

function segmentList(assist) {
  if (!assist.segments.length) return null;
  return list(assist.segments.map(segment=>item(
    heading(4,segment.advisor+' · '+(segment.kind==='operate'?'代为操作':'仅解释')),
    p(segment.from+'–'+segment.through+' 秒 · '+states[segment.state],{'data-assist-state':segment.state,
      'data-segment':segment.id}),
    p('本段纳入 '+segment.result.considered+' 条 · 有效 '+segment.result.counts.valid+' 条 · '+
      (segment.result.medianLatency===null?'暂无中位响应':'中位响应 '+segment.result.medianLatency+' ms'),
      {class:'hint'}),
  )));
}

function independence(assist) {
  const measured=assist.independence;
  const gap=measured.sufficient
    ?'本人独立样本已达门槛。'
    :'本人独立操作还差 '+measured.shortfall.samples+' 条（有效还差 '+measured.shortfall.valid+
      ' 条）才能形成结论。';
  return box(heading(3,'独立操作进度',{'data-assist-independence':String(measured.sufficient)}),
    p('排除顾问触碰时段后纳入 '+measured.considered+' 条 · 有效 '+measured.counts.valid+' 条'),
    p(gap,{class:measured.sufficient?'hint':'problem'}),
    p('具名协助仅作参考，不能补齐独立试用门槛。',{class:'hint'}));
}

function form(assist,send) {
  const advisor=node('input',{type:'text',name:'advisor',maxlength:40,required:true,
    placeholder:'协助顾问姓名'});
  const kind=select('kind',[
    {id:'operate',title:kinds.operate},{id:'explain',title:kinds.explain},
  ],()=>{});
  const segment=interval({from:assist.window.from,through:assist.window.through},assist.window.through,()=>{});
  segment.block.setAttribute('data-assist-form','');
  const begin=button('记录顾问协助',()=>{
    if(!advisor.reportValidity()||!segment.valid()) return;
    void send('assist-begin',{advisor:advisor.value.trim(),kind:kind.value,...segment.input()});
  },{'data-assist-begin':true});
  return box(heading(3,'顾问协助交接'),
    p('顾问可调正佩戴并代做一段，交还本人后独立样本另算。',{class:'hint'}),
    node('label',{},'顾问姓名',advisor),
    node('label',{},'协助方式',kind),
    segment.block,action(begin));
}

function holding(assist,send) {
  const open=assist.segments.find(segment=>segment.id===assist.open);
  const finish=outcome=>button(outcome==='returned'?'交还本人':'仍在顾问处',()=>{
    void send('assist-end',{outcome,from:open.from,through:open.through});
  },outcome==='returned'
    ?{'data-assist-returned':true}
    :{class:'secondary','data-assist-kept':true});
  return box(heading(3,'顾问操作中'),
    p('样机暂由顾问持用；交还本人前不计入本人独立样本。',{class:'problem'}),
    action(finish('returned'),finish('kept')));
}

export async function open(host,work,events,onChange=()=>{}) {
  const assist=await get('room/'+work.id+'/assist',{signal:events.signal});
  if(events.signal.aborted) return;
  const send=(kind,data={})=>events.dispatch(work.id,kind,{revision:work.revision,...data});
  const parts=[assist.open?holding(assist,send):form(assist,send),independence(assist)];
  const segments=segmentList(assist);
  if(segments) parts.push(box(heading(3,'本次分段结果'),segments));
  host.replaceChildren(...parts);
  onChange(assist);
}
