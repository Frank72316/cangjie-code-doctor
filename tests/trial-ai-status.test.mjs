import test from 'node:test';
import assert from 'node:assert/strict';
import {makeServer} from '../scripts/preview.mjs';
import {aiStatusLabel,initAISettings} from '../web/ai-settings.mjs';

test('sidebar describes local configuration and never assumes the provider has accepted a key',()=>{
  assert.equal(aiStatusLabel(null),'未连接');
  assert.equal(aiStatusLabel({configured:false}),'未配置');
  assert.equal(aiStatusLabel({configured:true,used:0,limit:10}),'已配置');
  assert.equal(aiStatusLabel({configured:true,busy:true,used:1,limit:10}),'调用中');
  assert.equal(aiStatusLabel({configured:true,used:10,limit:10}),'已达上限');
});

test('student workbench skips model UI and rejects AI requests even with a configured service',async t=>{
  const bridge={token:'trial-test'};
  let calls=0;
  const aiService={health:{configured:true},async explain(){calls++;},async history(){calls++;}};
  const server=makeServer({studentTrial:true,bridge,aiService,workbenchTheme:'voxel'});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port;
  const headers={'X-Doctor-Token':bridge.token,'Content-Type':'application/json'};
  const body=await (await fetch(base+'/ai')).text();
  assert.match(body,/id="ai-nav-state" class="nav-state" data-trial>离线/);
  assert.match(body,/id="trial-ai-note" class="panel">/);
  assert.equal((await (await fetch(base+'/api/ai/status',{headers})).json()).configured,false);
  assert.equal((await fetch(base+'/api/ai/history',{headers})).status,404);
  assert.equal((await fetch(base+'/api/ai/explain',{method:'POST',body:'{}',headers})).status,404);
  assert.equal(calls,0);
  const trialUI=initAISettings({context:()=>assert.fail('should not access model context')},{
    getElementById:id=>{assert.equal(id,'ai-nav-state');return {hasAttribute:name=>name==='data-trial'};}
  });
  trialUI.refresh();
  await trialUI.loadStatus();
});
