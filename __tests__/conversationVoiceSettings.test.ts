import {preferenceScope, latestVoiceMessage} from '../src/speech/ConversationVoiceSettings';
import {defaultChatPreferences} from '../src/radio/chatManagement/chatPreferences';
import type {BushMeshChannelMessage} from '../src/state/BushMeshContext';

const configuration = {id:'a'.repeat(64), radio:'radioA', slot:1, name:'Alpha', privateChannel:true};
const prefs = {...defaultChatPreferences, configuration, incarnation:2, retired:false};
const scope = preferenceScope(prefs)!;
const message: BushMeshChannelMessage = {id:'1', channelIndex:'1', channelName:'Alpha', direction:'received', status:'confirmed', text:'hello', createdAt:'2026-11-30T10:00:00Z', conversation:{...scope,version:1,provenance:'local-observation'}};
test('ordinary replay refuses retired identities, different radios, incarnations, unknown provenance and sent messages', () => {
  expect(preferenceScope({...prefs, retired:true})).toBeNull();
  expect(preferenceScope({...prefs, incarnation:undefined})).toBeNull();
  const newer = {...message, id:'2',createdAt:'2026-11-30T11:00:00Z'};
  expect(latestVoiceMessage([message,{...newer, conversation:undefined},{...newer,direction:'sent'}, {...newer,conversation:{...message.conversation!,radioId:'radioB'}},{...newer,conversation:{...message.conversation!,channelGeneration:'config:1:'+configuration.id}}, {...newer,conversation:{...message.conversation!,provenance:'local-submission'}}],scope)).toEqual(message);
  expect(latestVoiceMessage([newer,message],scope)).toEqual(newer);
  expect(latestVoiceMessage([{...message,text:'  '}],scope)).toBeUndefined();
});
