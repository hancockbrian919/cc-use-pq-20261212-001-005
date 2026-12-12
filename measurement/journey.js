import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

async function walkHandoff(page,model,lab,{find,wait,click,revision,preview,phase}) {
  await click('[data-open="wide"]');
  await find('[name="scenario"]').selectOption('gestures');
  await wait('[data-fit="loop"]');
  await click('[data-device="loop"]');
  await wait('[data-assist-open]');
  assert.equal(model.work('wide').assistAllowed,true);
  const before=lab.rows().length;
  phase('handoff');
  await click('[data-assist-open]');
  await wait('[data-assist-begin]');
  await page.getByLabel('顾问姓名').fill('林顾问');
  await page.getByLabel('协助方式').selectOption('operate');
  const assistFields=page.locator('[data-assist-form]');
  await assistFields.locator('[name="from"]').fill('0');
  await assistFields.locator('[name="through"]').fill('13');
  await click('[data-assist-begin]');
  await wait('[data-assist-returned]');
  await wait('[data-segment="A1"]');
  await page.waitForLoadState('networkidle');
  const extra=lab.rows().slice(before);
  assert.equal(extra.some(row=>row.path==='/api/records'||row.path.startsWith('/api/record/')),false,
    '选中记录之前不应请求历史档案');
  const javascript=extra.filter(row=>row.category==='script').reduce((sum,row)=>sum+row.wire,0);
  const data=extra.filter(row=>row.category!=='script'&&row.category!=='other')
    .reduce((sum,row)=>sum+row.wire,0);
  assert.ok(javascript+data<=13000,'协助交接分段流量 '+javascript+'+'+data);
  assert.equal(model.assist('wide').open,'A1');
  assert.match(await find('[data-assist-independence]').getAttribute('data-assist-independence'),/false/);
  assert.equal(model.work('wide').revision,2);
  phase('handoff-return');
  await click('[data-assist-returned]');
  await wait('[data-assist-begin]');
  assert.equal(model.work('wide').revision,3);
  const assist=model.assist('wide');
  assert.equal(assist.independence.considered,3);
  assert.equal(assist.independence.sufficient,false);
  assert.equal(assist.independence.omitted,3);
  assert.deepEqual(assist.advisors,['林顾问']);
  await preview(false);
  assert.equal(await find('[data-sign]').isDisabled(),true);
  assert.equal(model.work('wide').state,'held');
  await click('[data-cancel]');
  await revision('wide',4);
  assert.equal(model.work('wide').state,'idle');
  assert.equal(model.inspect('loop').holder,null);
  return {javascript,data,total:javascript+data,assist};
}

export async function walk(page, model, lab, origin) {
  const find=selector=>page.locator(selector);
  const wait=selector=>find(selector).waitFor({state:'visible'});
  const click=selector=>find(selector).click();
  const phase=(name)=>lab.boundary(name);
  const desk=id=>click('[data-open="'+id+'"]');
  async function revision(id,current) {
    await wait('[data-room="'+id+'"][data-revision="'+current+'"]');
    assert.equal(model.work(id).revision,current);
  }
  async function preview(ok) {
    await click('[data-sample]');
    await wait('[data-evidence="'+ok+'"]');
  }

  await page.goto(origin);
  await wait('[data-open="north"]');
  await page.waitForLoadState('networkidle');
  const initial=await lab.metrics();
  phase('open');
  await desk('north');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-west"]').isDisabled(),true);
  assert.equal(await find('[data-device="cobble"]').isDisabled(),true);

  phase('claim');
  const endpoint=origin+'/api/room/north/choose';
  let calls=0;
  await page.route(endpoint,async route=>{
    if(calls++) return route.continue();
    const original=await route.fetch();
    assert.equal(original.status(),201);
    await route.abort('failed');
  });
  await click('[data-device="iris-east"]');
  await page.getByText('办理回执暂未收到。').waitFor();
  assert.equal(model.work('north').revision,1);
  await page.getByRole('button',{name:'重新确认'}).click();
  await wait('[data-trial]');
  await page.getByText('已取回原回执。').waitFor();
  await page.unroute(endpoint);
  assert.equal(model.timeline('north').length,1);

  phase('contention');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  assert.ok((await find('[data-fit="iris-east"]').textContent()).includes('另一体验位'));
  assert.equal(await find('[data-device="iris-east"]').isDisabled(),true);
  await desk('north');
  await wait('[data-trial]');

  phase('sample');
  await find('[name="through"]').fill('5');
  await preview(false);
  assert.equal(await find('[data-sign]').isDisabled(),true);
  assert.equal(model.work('north').revision,1);
  await click('[data-window]');
  await revision('north',2);
  await preview(false);
  await find('[name="through"]').fill('24');
  await click('[data-window]');
  await revision('north',3);
  await preview(true);
  assert.equal(await find('[data-sign]').isEnabled(),true);
  phase('signature');
  await click('[data-sign]');
  await wait('[data-record="north-4"]');
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.signed('north-4').summary.counts.valid,4);
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('下载体验记录').click()]);
  const slip=await readFile(await download.path(),'utf8');
  assert.ok(slip.includes('序列号 I-201'));

  phase('repeat');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-east"]').isEnabled(),true);
  await click('[data-device="sparrow"]');
  await revision('south',1);
  await preview(true);
  await click('[data-sign]');
  await wait('[data-record="south-2"]');  phase('comparison');
  await click('[data-compare]');
  await wait('[data-outcome="left"]');
  const comparison=model.comparison('north-4','south-2');
  assert.equal(comparison.common,6);
  assert.equal(comparison.numberOfSharedSuccesses,3);
  assert.deepEqual(comparison.rates,{left:66.7,right:50});

  phase('timeline');
  await desk('north');
  await page.getByRole('button',{name:'办理流水'}).click();
  await wait('[data-timeline="north"]');
  assert.deepEqual(model.timeline('north').map(row=>row.kind),['choose','window','window','sign']);

  const handoff=await walkHandoff(page,model,lab,{find,wait,click,desk,revision,preview,phase});

  phase('inventory');
  await click('#inventory');
  await wait('[data-unit-detail="iris-east"]');
  await click('[data-filter="held"]');
  await page.getByText('这个状态没有样机。').waitFor();
  await click('[data-filter="ready"]');
  await wait('[data-unit-detail="iris-east"]');
  phase('inspection');
  await click('[data-unit-detail="iris-east"]');
  await wait('[data-unit="iris-east"]');
  assert.deepEqual(model.inspect('iris-east').counters,{supported:4,total:6,available:4});
  await page.waitForLoadState('networkidle');
  const end=await lab.metrics();
  return {
    initial,end,requests:lab.rows(),result:{
      records:model.records().map(row=>model.signed(row.code)),
      timeline:model.timeline('north'),rooms:model.rooms(),comparison,slip,handoff,
    },
  };
}
