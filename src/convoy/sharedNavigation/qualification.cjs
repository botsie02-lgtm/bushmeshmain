'use strict';
function runTests(api, test) {
  const {encode,decode,encodeText,decodeText,ProposalState,AdmissionSimulator,LocalRecovery,newPlanId,compatibility,graphCompatibilityHint,createSimulationRecoveryEpisode} = api;
  const equal = (a,b) => { if(JSON.stringify(a)!==JSON.stringify(b)) throw Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
  const throws = f => {let ok=false;try{f();}catch{ok=true;}if(!ok)throw Error('Expected rejection');};
  const now = 1800000000000;
  const scope = {config:{privateChannel:true,radio:'radio-a',id:'config-a',name:'Private',slot:1},incarnation:1,revision:1,epoch:1};
  const event = {version:1,kind:'propose',planId:'0102030405060708090a0b0c',revision:1,issuedAtSeconds:now/1000,validitySeconds:600,destination:{latitude:-37.2,longitude:147.1},stops:[],datasetFingerprint:'0102030405060708',profile:0,avoidanceMask:16};
  const control = (kind,rev) => ({version:1,kind,planId:event.planId,revision:rev,issuedAtSeconds:event.issuedAtSeconds,validitySeconds:600});
  const incoming = (e=event,s=scope,t=now,kind='unverified-private-channel') => ({event:e,scope:s,provenance:{kind,receivedAtMs:t}});
  const ready = {ordinaryIdle:true,inboxEmpty:true,credentialVerified:true,consentCurrent:true,commandQueueIdle:true,scopeCurrent:true};
  const state = ()=>{
    const operations=[],context={now, current:true};
    const s=new ProposalState({nowMs:()=>context.now,isScopeCurrent:()=>context.current,
      executeLocal:op=>operations.push(op)});
    s.bind(scope,now);
    return Object.assign(s,{operations,context});
  };
  const accept=(s,id,rev,generation,t=now,sc=scope)=>{
    s.context.now=t; return s.accept(sc,id,rev,generation);
  };
  const sim = ()=>{const s=new AdmissionSimulator(createSimulationRecoveryEpisode());s.bind(scope);return s;};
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
  test('duplicate suppression and explicit acceptance only',()=>{const s=state();equal(s.ingest(incoming(),now),'proposal');for(let i=0;i<1000;i++)equal(s.ingest(incoming(),now),'duplicate');const p=s.proposals(now)[0];equal(accept(s,event.planId,1,p.scopeGeneration+1),'rejected');equal(accept(s,event.planId,1,p.scopeGeneration),'dispatched');equal(s.operations,[{kind:'plan-route',destination:event.destination,via:[]}]);equal(accept(s,event.planId,1,p.scopeGeneration),'rejected');equal(s.ingest(incoming({...event,kind:'replace',revision:2}),now),'proposal');equal(s.ingest(incoming(control('cancel',3)),now),'withdrawn');equal(s.operations.length,1);});
  test('conflict and out-of-order cancellation',()=>{const s=state();equal(s.ingest(incoming({...event,kind:'replace',revision:3}),now),'proposal');equal(s.ingest(incoming(),now),'obsolete');equal(s.ingest(incoming({...event,kind:'replace',revision:3,destination:{latitude:1,longitude:2}}),now),'conflict');equal(accept(s,event.planId,3,s.proposals(now)[0].scopeGeneration),'rejected');const t=state();equal(t.ingest(incoming(control('cancel',3)),now),'withdrawn');equal(t.ingest(incoming({...event,kind:'replace',revision:4}),now),'withdrawn');equal(t.proposals(now),[]);});
  test('scope, radio replacement, reuse, consent, expiry and fake authority',()=>{const s=state();for(const bad of [{...scope,epoch:2},{...scope,incarnation:2},{...scope,revision:2},{...scope,config:{...scope.config,radio:'radio-b'}},{...scope,config:{...scope.config,id:'config-b'}},{...scope,config:{...scope.config,privateChannel:false}}])equal(s.ingest(incoming(event,bad),now),'wrong-scope');equal(s.ingest(incoming(event,scope,now,'verified-convoy-authority'),now),'wrong-scope');equal(s.ingest(incoming(event,scope,now-1),now),'wrong-scope');equal(s.ingest(incoming({...event,issuedAtSeconds:now/1000-601}),now),'expired');equal(s.ingest(incoming({...event,issuedAtSeconds:now/1000+6}),now),'expired');});
  test('reconnect hides stale proposals, qualified snapshot recovers, wrong epoch rejected',()=>{const s=state();s.ingest(incoming(),now);const old=s.proposals(now)[0];s.disconnect();equal(s.proposals(now),[]);const next={...scope,epoch:2};s.bind(next,now+1000);equal(accept(s,event.planId,1,old.scopeGeneration,now+1000,next),'rejected');equal(s.ingest(incoming(event,scope,now+1000),now+1000),'wrong-scope');equal(s.ingest(incoming({...event,kind:'state-snapshot'},next,now+1000),now+1000),'recovered');equal(s.proposals(now+1000).length,1);});
  test('bounded receiver capacity and waypoint intent',()=>{const s=state();for(let i=1;i<=32;i++)equal(s.ingest(incoming({...event,planId:i.toString(16).padStart(24,'0')}),now),'proposal');equal(s.ingest(incoming(),now),'capacity');const t=state();t.ingest(incoming({...event,kind:'waypoint-propose'}),now);const p=t.proposals(now)[0];equal(accept(t,event.planId,1,p.scopeGeneration),'dispatched');equal(t.operations,[{kind:'save-waypoint',coordinate:event.destination}]);});
  test('simulated ordinary priority, final guard, coalescing, no unknown-delivery retry',()=>{const s=sim();equal(s.enqueue(scope,event,now),'queued');equal(s.enqueue(scope,{...event,kind:'replace',revision:2},now),'queued');equal(s.snapshot().pending,1);for(const k of Object.keys(ready)){equal(s.tick(scope,now,{...ready,[k]:false},ready),'deferred');equal(s.tick(scope,now,ready,{...ready,[k]:false}),'deferred');}equal(s.snapshot().trace,[]);equal(s.tick(scope,now,ready,ready),'submitted-delivery-unknown');equal(s.tick(scope,now,ready,ready),'idle');equal(s.snapshot().trace,[{textBytes:64,commandBytes:71}]);});
  test('bounded recovery and queue capacity, invalidation',()=>{const s=sim();equal(s.enqueue(scope,control('state-request',1),now),'queued');equal(s.tick(scope,now,ready,ready),'submitted-delivery-unknown');equal(s.enqueue(scope,control('state-request',1),now+1000),'recovery-bounded');equal(s.enqueue(scope,control('state-request',1),now+30000),'queued');equal(s.tick(scope,now+30000,ready,ready),'submitted-delivery-unknown');equal(s.enqueue(scope,control('state-request',1),now+60000),'recovery-bounded');for(let i=1;i<=8;i++)equal(s.enqueue(scope,{...event,planId:i.toString(16).padStart(24,'0')},now),'queued');equal(s.enqueue(scope,event,now),'capacity');s.disconnect();equal(s.snapshot().pending,0);equal(s.tick(scope,now,ready,ready),'wrong-scope');});

  test('explicit publisher recovery, fresh snapshot, bounded lifetime and no forwarding',()=>{
    const pub=new LocalRecovery(createSimulationRecoveryEpisode());pub.bind(scope);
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
    const p=s.proposals(now+60000)[0];equal(accept(s,event.planId,1,p.scopeGeneration,now+60000,next),'dispatched');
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
    const pub=new LocalRecovery(createSimulationRecoveryEpisode());pub.bind(scope);equal(pub.recordLocal(scope,{},now),false);
    equal(pub.recordLocal(scope,event,now),true);equal(pub.prepareResponse(scope,{},now,true),null);
    const t=state();t.ingest(incoming({...event,kind:'waypoint-propose'}),now);
    const p=t.proposals(now)[0];
    equal(accept(t,event.planId,1,p.scopeGeneration),'dispatched');
    equal(t.operations,[{kind:'save-waypoint',coordinate:event.destination}]);
    const u=state();u.ingest(incoming({...event,kind:'waypoint-propose',destination:{latitude:89,longitude:0}}),now);
    equal(accept(u,event.planId,1,u.proposals(now)[0].scopeGeneration),'rejected');equal(u.operations,[]);
  });

  test('W5-01 same revision recovery cannot extend original absolute expiry',()=>{
    const s=state(), short={...event,validitySeconds:60};
    equal(s.ingest(incoming(short),now),'proposal');
    s.disconnect();const next={...scope,epoch:2};s.bind(next,now+30000);
    const snap={...short,kind:'state-snapshot',issuedAtSeconds:now/1000+30,validitySeconds:3600};
    equal(s.ingest(incoming(snap,next,now+30000),now+30000),'expired');
    equal(s.proposals(now+30000),[]);
    const valid={...snap,validitySeconds:30};
    equal(s.ingest(incoming(valid,next,now+30000),now+30000),'recovered');
    equal(s.ingest(incoming(valid,next,now+30000),now+30000),'duplicate');
    equal(s.proposals(now+60001),[]);
    equal(s.ingest(incoming({...valid,issuedAtSeconds:now/1000+61,validitySeconds:1},next,now+61000),now+61000),'expired');
    equal(s.ingest(incoming({...event,kind:'replace',revision:2,issuedAtSeconds:now/1000+61},next,now+61000),now+61000),'proposal');
    equal(s.proposals(now+61000)[0].event.revision,2);
    const restarted=new ProposalState();restarted.bind(next,now+30000);
    equal(restarted.ingest(incoming(valid,next,now+30000),now+30000),'unknown-recovery');
  });
  test('W5-02 request budget survives duplicate bind, epoch changes and rollback',()=>{
    const episode=createSimulationRecoveryEpisode(), a=new AdmissionSimulator(episode);
    a.bind(scope);const req=control('state-request',1);
    equal(a.enqueue(scope,req,now),'queued');equal(a.tick(scope,now,ready,ready),'submitted-delivery-unknown');
    a.bind(scope);equal(a.enqueue(scope,req,now+1),'recovery-bounded');
    a.disconnect();const next={...scope,epoch:2};a.bind(next);
    equal(a.enqueue(next,req,now-1),'recovery-bounded');
    equal(a.enqueue(next,req,now+30000),'queued');
    const b=new AdmissionSimulator(episode);b.bind(next);
    equal(b.enqueue(next,req,now+60000),'recovery-bounded');
    const restart=new AdmissionSimulator();restart.bind(next);
    equal(restart.enqueue(next,req,now+60000),'recovery-bounded');
    equal(restart.enqueue(next,{...event,kind:'state-snapshot'},now+60000),'recovery-bounded');
  });
  test('W5-02 publisher response budget survives bind, rollback and reconstruction',()=>{
    const episode=createSimulationRecoveryEpisode(), a=new LocalRecovery(episode);
    const request=t=>({...control('state-request',1),issuedAtSeconds:t/1000});
    a.bind(scope);equal(a.recordLocal(scope,event,now),true);
    equal(a.prepareResponse(scope,request(now),now,true).kind,'state-snapshot');
    a.bind(scope);equal(a.prepareResponse(scope,request(now),now+1,true),null);
    const next={...scope,epoch:2};a.disconnect();a.bind(next);
    equal(a.prepareResponse(next,request(now),now-1,true),null);
    equal(a.prepareResponse(next,request(now+30000),now+30000,true).kind,'state-snapshot');
    const b=new LocalRecovery(episode);b.bind(next);equal(b.recordLocal(next,event,now+60000),true);
    equal(b.prepareResponse(next,request(now+60000),now+60000,true),null);
    const restart=new LocalRecovery();restart.bind(next);equal(restart.recordLocal(next,event,now+60000),true);
    equal(restart.prepareResponse(next,request(now+60000),now+60000,true),null);
  });
  test('W5-03 only current explicit acceptance dispatches once; final guard and expiry',()=>{
    equal(api.routeIntent,undefined);equal(api.waypointIntent,undefined);
    const s=state();s.ingest(incoming(),now);const p=s.proposals(now)[0];
    equal(s.accept({kind:'plan-route',event},event.planId,1,p.scopeGeneration),'rejected');
    equal(s.operations,[]);s.context.current=false;
    equal(accept(s,event.planId,1,p.scopeGeneration),'rejected');
    s.context.current=true;equal(accept(s,event.planId,2,p.scopeGeneration),'rejected');
    equal(accept(s,event.planId,1,p.scopeGeneration),'dispatched');
    equal(accept(s,event.planId,1,p.scopeGeneration),'rejected');equal(s.operations.length,1);
    const t=state();t.ingest(incoming(),now);const old=t.proposals(now)[0];t.bind({...scope,incarnation:2},now);
    equal(accept(t,event.planId,1,old.scopeGeneration),'rejected');equal(t.operations,[]);
    const u=state();u.ingest(incoming(),now);const q=u.proposals(now)[0];
    equal(accept(u,event.planId,1,q.scopeGeneration,now+600000),'rejected');
    let guard=0,called=0;
    const v=new ProposalState({nowMs:()=>now,isScopeCurrent:()=>++guard===1,executeLocal:()=>called++});
    v.bind(scope,now);v.ingest(incoming(),now);
    equal(v.accept(scope,event.planId,1,v.proposals(now)[0].scopeGeneration),'rejected');equal(called,0);
    const noPort=new ProposalState();noPort.bind(scope,now);noPort.ingest(incoming(),now);
    equal(noPort.accept(scope,event.planId,1,noPort.proposals(now)[0].scopeGeneration),'rejected');
  });
  test('Worker 3 graph identity hint validates full hash without claiming authenticity',()=>{
    equal(graphCompatibilityHint('a'.repeat(64)),'a'.repeat(16));
    equal(graphCompatibilityHint('a'.repeat(16)),null);
    equal(graphCompatibilityHint('0'.repeat(16)+'a'.repeat(48)),null);
    equal(graphCompatibilityHint(null),null);
  });

  test('shorter recovery validity cannot later be restored; forgotten snapshots stay blocked',()=>{
    const s=state();s.ingest(incoming({...event,validitySeconds:120}),now);
    const b={...scope,epoch:2};s.disconnect();s.bind(b,now+30000);
    const short={...event,kind:'state-snapshot',issuedAtSeconds:now/1000+30,validitySeconds:15};
    equal(s.ingest(incoming(short,b,now+30000),now+30000),'recovered');
    const c={...scope,epoch:3};s.disconnect();s.bind(c,now+40000);
    equal(s.ingest(incoming({...short,issuedAtSeconds:now/1000+40,validitySeconds:80},c,now+40000),now+40000),'expired');
    equal(s.ingest(incoming({...short,issuedAtSeconds:now/1000+46,validitySeconds:1},c,now+46000),now+46000),'expired');
    equal(s.ingest(incoming({...short,issuedAtSeconds:now/1000+4000,validitySeconds:60},c,now+4000000),now+4000000),'unknown-recovery');
  });
  test('prepared recovery responses cannot be changed, copied, consumed twice or sent in a burst',()=>{
    const episode=createSimulationRecoveryEpisode(), p=new LocalRecovery(episode), s=new AdmissionSimulator(episode);
    p.bind(scope);s.bind(scope);equal(p.recordLocal(scope,event,now),true);
    const req=t=>({...control('state-request',1),issuedAtSeconds:t/1000});
    const response=p.prepareResponse(scope,req(now),now,true);
    equal(s.enqueue(scope,{...response},now),'recovery-bounded');
    response.validitySeconds++;
    equal(s.enqueue(scope,response,now),'recovery-bounded');response.validitySeconds--;
    equal(s.enqueue(scope,response,now),'queued');
    equal(s.tick(scope,now+30000,ready,ready),'submitted-delivery-unknown');
    equal(s.enqueue(scope,response,now+30000),'recovery-bounded');
    const response2=p.prepareResponse(scope,req(now+30000),now+30000,true);
    equal(s.enqueue(scope,response2,now+30000),'queued');
    equal(s.tick(scope,now+30001,ready,ready),'deferred');
    equal(s.tick(scope,now+60000,ready,ready),'submitted-delivery-unknown');
  });
  test('restarted adapters without a recovery grant remain closed across repeated restarts',()=>{
    const req=control('state-request',1);
    for(let i=0;i<100;i++){
      const s=new AdmissionSimulator(),p=new LocalRecovery();
      const next={...scope,epoch:i+1};s.bind(next);p.bind(next);
      equal(s.enqueue(next,req,now+i),'recovery-bounded');
      equal(p.recordLocal(next,event,now+i),true);
      equal(p.prepareResponse(next,req,now+i,true),null);
      equal(s.snapshot().trace,[]);
    }
  });
  test('proposal projections cannot mutate records; stale clock and reentrant invalidation prevent dispatch',()=>{
    const s=state();s.ingest(incoming(),now);
    const p=s.proposals(now)[0];p.event.destination.latitude=2;
    equal(s.proposals(now)[0].event.destination.latitude,event.destination.latitude);
    equal(s.records,undefined);
    equal(accept(s,event.planId,1,p.scopeGeneration,now-1),'rejected');
    let checks=0,called=0;
    const t=new ProposalState({nowMs:()=>now,isScopeCurrent:()=>{if(++checks===2)t.disconnect();return true;},executeLocal:()=>called++});
    t.bind(scope,now);t.ingest(incoming(),now);
    equal(t.accept(scope,event.planId,1,t.proposals(now)[0].scopeGeneration),'rejected');equal(called,0);
  });

  test('a prepared cancellation response is single-use even after rebind',()=>{
    const episode=createSimulationRecoveryEpisode(),p=new LocalRecovery(episode),s=new AdmissionSimulator(episode);
    p.bind(scope);s.bind(scope);
    equal(p.recordLocal(scope,control('cancel',2),now),true);
    const response=p.prepareResponse(scope,control('state-request',1),now,true);
    equal(response.kind,'cancel');
    equal(s.enqueue(scope,response,now),'queued');
    equal(s.tick(scope,now,ready,ready),'submitted-delivery-unknown');
    s.bind(scope);
    equal(s.enqueue(scope,response,now+30000),'recovery-bounded');
    equal(s.snapshot().trace.length,1);
  });
}
module.exports = runTests;
if (require.main === module) runTests(require('./runtime'), require('node:test').test);
