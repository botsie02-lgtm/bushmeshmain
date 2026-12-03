'use strict';
function runTests(api, test) {
  const {encode,decode,encodeText,decodeText,ProposalState,AdmissionSimulator,LocalRecovery,newPlanId,routeIntent,waypointIntent,compatibility} = api;
  const equal = (a,b) => { if(JSON.stringify(a)!==JSON.stringify(b)) throw Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
  const throws = f => {let ok=false;try{f();}catch{ok=true;}if(!ok)throw Error('Expected rejection');};
  const now = 1800000000000;
  const scope = {config:{privateChannel:true,radio:'radio-a',id:'config-a',name:'Private',slot:1},incarnation:1,revision:1,epoch:1};
  const event = {version:1,kind:'propose',planId:'0102030405060708090a0b0c',revision:1,issuedAtSeconds:now/1000,validitySeconds:600,destination:{latitude:-37.2,longitude:147.1},stops:[],datasetFingerprint:'0102030405060708',profile:0,avoidanceMask:16};
  const control = (kind,rev) => ({version:1,kind,planId:event.planId,revision:rev,issuedAtSeconds:event.issuedAtSeconds,validitySeconds:600});
  const incoming = (e=event,s=scope,t=now,kind='unverified-private-channel') => ({event:e,scope:s,provenance:{kind,receivedAtMs:t}});
  const ready = {ordinaryIdle:true,inboxEmpty:true,credentialVerified:true,consentCurrent:true,commandQueueIdle:true,scopeCurrent:true};
  const state = ()=>{const s=new ProposalState();s.bind(scope,now);return s;};
  const sim = ()=>{const s=new AdmissionSimulator();s.bind(scope);return s;};
  test('actual encoded lengths, golden vector, all event types',()=>{
    for(let n=0;n<=3;n++){const e={...event,stops:Array.from({length:n},()=>({latitude:1,longitude:2}))};equal(encode(e).length,44+8*n);equal(encodeText(e).length,[64,75,85,96][n]);equal(decodeText(encodeText(e)),e);}
    equal(Array.from(encode(event),x=>x.toString(16).padStart(2,'0')).join(''),
      '01000102030405060708090a0b0c000000016b49d2000258010203040506070800001001ffc73cc000e074f0');
    equal(encodeText(event),'BMN1:AQABAgMEBQYHCAkKCwwAAAABa0nSAAJYAQIDBAUGBwgAABAB_8c8wADgdPA');
    for(const e of [control('cancel',2),control('state-request',1),{...event,kind:'replace',revision:2},{...event,kind:'state-snapshot'},{...event,kind:'waypoint-propose'}]) equal(decode(encode(e)),e);
  });
  test('reject malformed, oversized, unknown, invalid control and coordinates',()=>{
    equal(decodeText('BMN1:'+'A'.repeat(106)),null);equal(decode(new Uint8Array(164)),null);
    equal(decodeText(encodeText(event)+'='),null);equal(decodeText('junk'+encodeText(event)),null);
    for(const [i,v] of [[0,2],[1,255],[35,5],[32,255]]){const b=encode(event);b[i]=v;equal(decode(b),null);}
    throws(()=>encode({...event,destination:{latitude:91,longitude:0}}));
    throws(()=>encode({...event,kind:'cancel'}));throws(()=>encode({...event,stops:Array(4).fill(event.destination)}));
    throws(()=>encode({...event,kind:'replace'}));throws(()=>encode({...event,validitySeconds:3601}));
  });
  test('10000 deterministic malformed decoder inputs',()=>{let seed=1;for(let i=0;i<10000;i++){const a=new Uint8Array(i%180);for(let j=0;j<a.length;j++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;a[j]=seed>>>24;}equal(decode(a),null);}});
  test('secure ID port and compatibility hints',()=>{equal(newPlanId({randomBytes:n=>Uint8Array.from({length:n},(_,i)=>i+1)}),event.planId);throws(()=>newPlanId({randomBytes:()=>new Uint8Array(12)}));equal(compatibility('a','a'),'matching-hint');equal(compatibility('a','b'),'different-dataset');equal(compatibility(null,'a'),'unknown');equal(compatibility('a',null),'missing-dataset');});
  test('duplicate suppression and explicit acceptance only',()=>{const s=state();equal(s.ingest(incoming(),now),'proposal');for(let i=0;i<1000;i++)equal(s.ingest(incoming(),now),'duplicate');const p=s.proposals(now)[0];equal(s.accept(event.planId,1,p.scopeGeneration+1,now),null);const intent=s.accept(event.planId,1,p.scopeGeneration,now);equal(routeIntent(intent),{destination:event.destination,via:[]});equal(s.accept(event.planId,1,p.scopeGeneration,now),null);equal(s.ingest(incoming({...event,kind:'replace',revision:2}),now),'proposal');equal(intent.event.revision,1);equal(s.ingest(incoming(control('cancel',3)),now),'withdrawn');equal(intent.event.revision,1);});
  test('conflict and out-of-order cancellation',()=>{const s=state();equal(s.ingest(incoming({...event,kind:'replace',revision:3}),now),'proposal');equal(s.ingest(incoming(),now),'obsolete');equal(s.ingest(incoming({...event,kind:'replace',revision:3,destination:{latitude:1,longitude:2}}),now),'conflict');equal(s.accept(event.planId,3,s.proposals(now)[0].scopeGeneration,now),null);const t=state();equal(t.ingest(incoming(control('cancel',3)),now),'withdrawn');equal(t.ingest(incoming({...event,kind:'replace',revision:4}),now),'withdrawn');equal(t.proposals(now),[]);});
  test('scope, radio replacement, reuse, consent, expiry and fake authority',()=>{const s=state();for(const bad of [{...scope,epoch:2},{...scope,incarnation:2},{...scope,revision:2},{...scope,config:{...scope.config,radio:'radio-b'}},{...scope,config:{...scope.config,id:'config-b'}},{...scope,config:{...scope.config,privateChannel:false}}])equal(s.ingest(incoming(event,bad),now),'wrong-scope');equal(s.ingest(incoming(event,scope,now,'verified-convoy-authority'),now),'wrong-scope');equal(s.ingest(incoming(event,scope,now-1),now),'wrong-scope');equal(s.ingest(incoming({...event,issuedAtSeconds:now/1000-601}),now),'expired');equal(s.ingest(incoming({...event,issuedAtSeconds:now/1000+6}),now),'expired');});
  test('reconnect hides stale proposals, qualified snapshot recovers, wrong epoch rejected',()=>{const s=state();s.ingest(incoming(),now);const old=s.proposals(now)[0];s.disconnect();equal(s.proposals(now),[]);const next={...scope,epoch:2};s.bind(next,now+1000);equal(s.accept(event.planId,1,old.scopeGeneration,now+1000),null);equal(s.ingest(incoming(event,scope,now+1000),now+1000),'wrong-scope');equal(s.ingest(incoming({...event,kind:'state-snapshot'},next,now+1000),now+1000),'recovered');equal(s.proposals(now+1000).length,1);});
  test('bounded receiver capacity and waypoint intent',()=>{const s=state();for(let i=1;i<=32;i++)equal(s.ingest(incoming({...event,planId:i.toString(16).padStart(24,'0')}),now),'proposal');equal(s.ingest(incoming(),now),'capacity');const t=state();t.ingest(incoming({...event,kind:'waypoint-propose'}),now);const p=t.proposals(now)[0];equal(t.accept(event.planId,1,p.scopeGeneration,now).kind,'save-waypoint');});
  test('simulated ordinary priority, final guard, coalescing, no unknown-delivery retry',()=>{const s=sim();equal(s.enqueue(scope,event,now),'queued');equal(s.enqueue(scope,{...event,kind:'replace',revision:2},now),'queued');equal(s.snapshot().pending,1);for(const k of Object.keys(ready)){equal(s.tick(scope,now,{...ready,[k]:false},ready),'deferred');equal(s.tick(scope,now,ready,{...ready,[k]:false}),'deferred');}equal(s.snapshot().trace,[]);equal(s.tick(scope,now,ready,ready),'submitted-delivery-unknown');equal(s.tick(scope,now,ready,ready),'idle');equal(s.snapshot().trace,[{textBytes:64,commandBytes:71}]);});
  test('bounded recovery and queue capacity, invalidation',()=>{const s=sim();equal(s.enqueue(scope,control('state-request',1),now),'queued');equal(s.tick(scope,now,ready,ready),'submitted-delivery-unknown');equal(s.enqueue(scope,control('state-request',1),now+1000),'recovery-bounded');equal(s.enqueue(scope,control('state-request',1),now+30000),'queued');equal(s.tick(scope,now+30000,ready,ready),'submitted-delivery-unknown');equal(s.enqueue(scope,control('state-request',1),now+60000),'recovery-bounded');for(let i=1;i<=8;i++)equal(s.enqueue(scope,{...event,planId:i.toString(16).padStart(24,'0')},now),'queued');equal(s.enqueue(scope,event,now),'capacity');s.disconnect();equal(s.snapshot().pending,0);equal(s.tick(scope,now,ready,ready),'wrong-scope');});

  test('explicit publisher recovery, fresh snapshot, bounded lifetime and no forwarding',()=>{
    const pub=new LocalRecovery();pub.bind(scope);
    equal(pub.prepareResponse(scope,control('state-request',1),now,true),null);
    equal(pub.recordLocal(scope,event,now),true);
    const next={...scope,epoch:2};pub.disconnect();pub.bind(next);
    const request={...control('state-request',1),issuedAtSeconds:now/1000+60};
    equal(pub.prepareResponse(scope,request,now+60000,true),null);
    equal(pub.prepareResponse(next,request,now+60000,false),null);
    const snap=pub.prepareResponse(next,request,now+60000,true);
    equal(snap.kind,'state-snapshot');equal(snap.validitySeconds,540);
    equal(snap.issuedAtSeconds,now/1000+60);
    equal(pub.prepareResponse(next,request,now+90000,true),null);
    const s=state();s.ingest(incoming(),now);s.disconnect();s.bind(next,now+60000);
    equal(s.ingest(incoming(snap,next,now+60000),now+60000),'recovered');
    const p=s.proposals(now+60000)[0];equal(s.accept(event.planId,1,p.scopeGeneration,now+60000).kind,'plan-route');
    s.disconnect();const third={...scope,epoch:3};s.bind(third,now+90000);
    const req2={...request,issuedAtSeconds:now/1000+90};
    const snap2=pub.prepareResponse(next,req2,now+90000,true);
    equal(s.ingest(incoming(snap2,third,now+90000),now+90000),'duplicate');
    equal(s.proposals(now+90000),[]);
    equal(pub.prepareResponse(next,{...request,issuedAtSeconds:now/1000+120},now+120000,true),null);
    pub.bind({...next,incarnation:2});
    equal(pub.prepareResponse({...next,incarnation:2},request,now+60000,true),null);
  });
  test('100 ordinary traffic opportunities preempt eight pending navigation publications',()=>{
    const s=sim();for(let i=1;i<=8;i++)equal(s.enqueue(scope,{...event,planId:i.toString(16).padStart(24,'0')},now),'queued');
    let ordinary=0;
    for(let i=0;i<100;i++){ordinary++;equal(s.tick(scope,now+i,{...ready,ordinaryIdle:false},ready),'deferred');}
    equal(ordinary,100);equal(s.snapshot().pending,8);equal(s.snapshot().trace.length,0);
    for(let i=0;i<8;i++)equal(s.tick(scope,now+100+i,ready,ready),'submitted-delivery-unknown');
    equal(s.snapshot().trace.length,8);equal(s.snapshot().pending,0);
  });

  test('invalid simulator input fails closed and waypoint intent matches existing storage bounds',()=>{
    const s=sim();equal(s.enqueue(null,event,now),'wrong-scope');equal(s.enqueue(scope,{},now),'invalid');
    equal(s.tick({...scope,config:{...scope.config,privateChannel:false}},now,ready,ready),'wrong-scope');
    const pub=new LocalRecovery();pub.bind(scope);equal(pub.recordLocal(scope,{},now),false);
    equal(pub.recordLocal(scope,event,now),true);equal(pub.prepareResponse(scope,{},now,true),null);
    const t=state();t.ingest(incoming({...event,kind:'waypoint-propose'}),now);
    const p=t.proposals(now)[0], intent=t.accept(event.planId,1,p.scopeGeneration,now);
    equal(waypointIntent(intent),event.destination);equal(routeIntent(intent),null);
    const u=state();u.ingest(incoming({...event,kind:'waypoint-propose',destination:{latitude:89,longitude:0}}),now);
    equal(waypointIntent(u.accept(event.planId,1,u.proposals(now)[0].scopeGeneration,now)),null);
  });
}
module.exports = runTests;
if (require.main === module) runTests(require('./runtime'), require('node:test').test);
