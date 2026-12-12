import {get} from './api.js';
import {action,button,heading,interval,p} from './dom.js';

let panelOpen=false;

export async function trial(host,work,events) {
  const detail=document.createElement('div');
  detail.setAttribute('aria-live','polite');
  const session=work.scenarios.find(row=>row.id===work.scenario);
  let local;
  const form=interval(work.window,undefined,()=>{
    local?.abort();
    detail.replaceChildren();
    sign.disabled=true;
  });
  const send=(kind,data={})=>events.dispatch(work.id,kind,{revision:work.revision,...data});
  let actor=null;
  const sign=button('签发体验记录',()=>send('sign',actor?{actor}:{}),{'data-sign':true});
  sign.disabled=true;
  const handoffHost=document.createElement('div');
  async function renderHandoff() {
    try {
      const {open:openHandoff}=await import('./handoff.js');
      if(events.signal.aborted) return;
      await openHandoff(handoffHost,work,events);
    } catch(error) {
      if(!events.signal.aborted) handoffHost.textContent=error.message;
    }
  }
  async function inspect() {
    if(!form.valid()) return;
    local?.abort();
    local=new AbortController();
    const signal=AbortSignal.any([events.signal,local.signal]);
    detail.textContent='正在读取采样…';
    try {
      const {showSample}=await import('./samples.js');
      if(signal.aborted) return;
      const query=new URLSearchParams(form.input());
      const data=await get('room/'+work.id+'/sample?'+query,{signal});
      if(signal.aborted) return;
      showSample(detail,data);
      const {from,through}=data.window;
      const kept=through===work.window.through&&from===work.window.from;
      const reference=data.eligible?.some(entry=>entry.completion==='reference')??false;
      actor=reference?data.eligible.find(entry=>entry.completion==='reference').actor:null;
      sign.textContent=reference?('签署具名协助参考（'+actor+'）'):'签发体验记录';
      const ready=reference?data.referenceSufficient:data.sufficient;
      sign.disabled=!ready||work.revision!==data.revision||!kept;
    } catch(error) {
      if(!signal.aborted) detail.textContent=error.message;
    }
  }
  const openAssist=work.assistAllowed?button('顾问协助交接',()=>{
    panelOpen=true;
    void renderHandoff();
  },{class:'secondary','data-assist-open':true}):null;
  host.replaceChildren(heading(3,session.title,{'data-trial':true}),
    p('样机 '+work.device+' · 参考体验 '+session.minutes+' 分钟'),
    form.block,action(button('查看采样',inspect,{'data-sample':true}),
      button('保存区间',()=>{if(form.valid())void send('window',form.input());},
        {class:'secondary','data-window':true}),
      ...(openAssist?[openAssist]:[]),
      button('归还样机',()=>send('cancel'),{class:'secondary','data-cancel':true})),
    detail,handoffHost,action(sign));
  if(panelOpen&&work.assistAllowed) await renderHandoff();
}
