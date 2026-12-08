/* eslint-env jest */
const {ProposalState, LocalRecovery, AdmissionSimulator, createSimulationRecoveryEpisode} =
  require('../../../src/convoy/sharedNavigation/runtime');
const now = 1800000000000;
const scope = {config:{privateChannel:true,radio:'radio-a',id:'config-a',name:'Private',slot:1},incarnation:1,revision:1,epoch:1};
const event = {version:1,kind:'propose',planId:'0102030405060708090a0b0c',revision:1,
  issuedAtSeconds:now/1000,validitySeconds:60,destination:{latitude:-37.2,longitude:147.1},
  stops:[],datasetFingerprint:'0102030405060708',profile:0,avoidanceMask:0};
const next = {...scope,epoch:2};
const incoming = (event,scope,t) => ({event,scope,provenance:{kind:'unverified-private-channel',receivedAtMs:t}});
const request = (t) => ({version:1,kind:'state-request',planId:event.planId,revision:1,issuedAtSeconds:t/1000,validitySeconds:60});

test('W5-01 same-revision snapshot cannot extend the original expiry',()=>{
  const s=new ProposalState();s.bind(scope,now);
  expect(s.ingest(incoming(event,scope,now),now)).toBe('proposal');
  s.disconnect();s.bind(next,now+30000);
  const snapshot={...event,kind:'state-snapshot',issuedAtSeconds:(now+30000)/1000,validitySeconds:600};
  s.ingest(incoming(snapshot,next,now+30000),now+30000);
  expect(s.proposals(now+61000)).toEqual([]);
});

test('W5-02 receiver request budget cannot reset on rebinding or clock rollback',()=>{
  const s=new AdmissionSimulator(createSimulationRecoveryEpisode());s.bind(scope);
  expect(s.enqueue(scope,request(now),now)).toBe('queued');
  s.disconnect();s.bind(next);
  expect(s.enqueue(next,request(now+1000),now+1000)).not.toBe('queued');
  s.bind({...scope,epoch:3});
  expect(s.enqueue({...scope,epoch:3},request(now-1000),now-1000)).not.toBe('queued');
});

test('W5-02 publisher reply budget survives rebinding',()=>{
  const p=new LocalRecovery(createSimulationRecoveryEpisode());p.bind(scope);
  expect(p.recordLocal(scope,event,now)).toBe(true);
  expect(p.prepareResponse(scope,request(now),now,true)).not.toBeNull();
  p.disconnect();p.bind(next);
  expect(p.prepareResponse(next,request(now+1000),now+1000,true)).toBeNull();
});

test('W5-03 final consent recheck rejects a revoked scope and never issues a reusable intent',()=>{
  let checks=0; let time=now; const calls=[];
  const s=new ProposalState({nowMs:()=>time,isScopeCurrent:()=>++checks===1,
    executeLocal:op=>calls.push(op)});
  s.bind(scope,now); s.ingest(incoming(event,scope,now),now);
  const p=s.proposals(now)[0];
  expect(s.accept(scope,event.planId,1,p.scopeGeneration)).toBe('rejected');
  expect(calls).toEqual([]);
  const trusted=new ProposalState({nowMs:()=>time,isScopeCurrent:()=>true,executeLocal:op=>calls.push(op)});
  trusted.bind(scope,now);trusted.ingest(incoming(event,scope,now),now);
  const q=trusted.proposals(now)[0];
  expect(trusted.accept(scope,event.planId,1,q.scopeGeneration)).toBe('dispatched');
  expect(trusted.accept(scope,event.planId,1,q.scopeGeneration)).toBe('rejected');
  expect(calls).toHaveLength(1);
  trusted.disconnect(); time+=1000; trusted.bind(next,time);
  expect(trusted.accept(scope,event.planId,1,q.scopeGeneration)).toBe('rejected');
});
test('recreated adapter without explicit simulation episode cannot issue recovery',()=>{
  const s=new AdmissionSimulator();s.bind(scope);
  expect(s.enqueue(scope,request(now),now)).not.toBe('queued');
  const p=new LocalRecovery();p.bind(scope);p.recordLocal(scope,event,now);
  expect(p.prepareResponse(scope,request(now),now,true)).toBeNull();
});
