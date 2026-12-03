'use strict';
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const source = `
const assert = require('node:assert/strict');
const api = require(process.argv[1]);
const mode = process.argv[2];
const now = 1800000000000;
const scope={config:{privateChannel:true,radio:'radio',id:'config',name:'Private',slot:1},incarnation:1,revision:1,epoch:1};
const event={version:1,kind:'propose',planId:'0102030405060708090a0b0c',revision:1,issuedAtSeconds:now/1000,validitySeconds:600,destination:{latitude:-37.2,longitude:147.1},stops:[],datasetFingerprint:null,profile:0,avoidanceMask:0};
const request={version:1,kind:'state-request',planId:event.planId,revision:1,issuedAtSeconds:now/1000,validitySeconds:600};
const grant=mode==='initial'?api.createSimulationRecoveryEpisode():undefined;
const s=new api.AdmissionSimulator(grant), p=new api.LocalRecovery(grant);
s.bind(scope); p.bind(scope); assert.equal(p.recordLocal(scope,event,now),true);
const result=s.enqueue(scope,request,now), response=p.prepareResponse(scope,request,now,true);
if(mode==='initial'){
  assert.equal(result,'queued');assert.equal(response.kind,'state-snapshot');
  const ready={ordinaryIdle:true,inboxEmpty:true,credentialVerified:true,consentCurrent:true,commandQueueIdle:true,scopeCurrent:true};
  assert.equal(s.tick(scope,now,ready,ready),'submitted-delivery-unknown');
}else{
  assert.equal(result,'recovery-bounded');assert.equal(response,null);assert.equal(s.snapshot().trace.length,0);
  const receiver=new api.ProposalState();receiver.bind(scope,now);
  assert.equal(receiver.ingest({scope,event:{...event,kind:'state-snapshot'},provenance:{kind:'unverified-private-channel',receivedAtMs:now}},now),'unknown-recovery');
}
`;
const path = require.resolve('./runtime');
for (const mode of ['initial', ...Array(20).fill('restart')]) {
  const result = spawnSync(process.execPath, ['-e',source,path,mode],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr || String(result.error));
}
console.log('BMNAV_PROCESS_RESTART_PROOF initial=1 restarted_processes=20 requests_blocked=20 responses_blocked=20 unknown_snapshots_blocked=20');
