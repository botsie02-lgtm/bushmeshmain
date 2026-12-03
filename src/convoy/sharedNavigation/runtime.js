'use strict';
// Isolated BMNAV V1 prototype: no live radio or route activation.
function createSharedNavigation() {
  const PREFIX = 'BMN1:';
  const TEXT_MAX = 110;
  const BINARY_MAX = 163;
  const MAX_AGE = 3600;
  const FUTURE = 5;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const kinds = ['propose', 'replace', 'cancel', 'state-request', 'state-snapshot', 'waypoint-propose'];
  const dataKinds = new Set(['propose', 'replace', 'state-snapshot', 'waypoint-propose']);
  const int = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
  const hex = (a) => Array.from(a, x => x.toString(16).padStart(2, '0')).join('');
  function unhex(s, n) {
    if (typeof s !== 'string' || s.length !== n * 2 || !/^[0-9a-f]+$/.test(s)) throw Error('Invalid identifier');
    return Uint8Array.from(s.match(/../g), x => parseInt(x, 16));
  }
  function newPlanId(crypto) {
    const bytes = crypto.randomBytes(12);
    if (!(bytes instanceof Uint8Array) || bytes.length !== 12 || bytes.every(x => x === 0)) throw Error('Secure random unavailable');
    return hex(bytes);
  }
  function base64(a) {
    let out = '', bits = 0, v = 0;
    for (const b of a) {
      v = (v << 8) | b; bits += 8;
      while (bits >= 6) { bits -= 6; out += alphabet[(v >>> bits) & 63]; }
    }
    if (bits) out += alphabet[(v << (6 - bits)) & 63];
    return out;
  }
  function unbase64(s) {
    if (!/^[A-Za-z0-9_-]+$/.test(s) || s.length % 4 === 1) throw Error('Invalid base64url');
    const a = []; let bits = 0, v = 0;
    for (const c of s) {
      v = (v << 6) | alphabet.indexOf(c); bits += 6;
      if (bits >= 8) { bits -= 8; a.push((v >>> bits) & 255); }
    }
    const bytes = Uint8Array.from(a);
    if (base64(bytes) !== s) throw Error('Noncanonical base64url');
    return bytes;
  }
  function point(p) {
    if (!p || !Number.isFinite(p.latitude) || Math.abs(p.latitude) > 90 ||
        !Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180) throw Error('Invalid coordinate');
    return [Math.round(p.latitude * 100000), Math.round(p.longitude * 100000)];
  }
  function encode(event) {
    if (!event || event.version !== 1 || !kinds.includes(event.kind) ||
        !int(event.revision, 1, 0xffffffff) || !int(event.issuedAtSeconds, 1, 0xffffffff) ||
        !int(event.validitySeconds, 1, MAX_AGE)) throw Error('Invalid event');
    const id = unhex(event.planId, 12);
    if (id.every(x => x === 0)) throw Error('Zero plan identifier');
    const data = dataKinds.has(event.kind);
    if (event.kind === 'propose' && event.revision !== 1) throw Error('Initial revision must be 1');
    if (event.kind === 'replace' && event.revision < 2) throw Error('Replacement revision must advance');
    let coords = [], fp = new Uint8Array(8), profile = 0, avoid = 0;
    if (data) {
      if (!Array.isArray(event.stops) || event.stops.length > 3 ||
          (event.kind === 'waypoint-propose' && event.stops.length !== 0) ||
          !int(event.profile, 0, 3) || !int(event.avoidanceMask, 0, 31)) throw Error('Invalid plan');
      coords = [point(event.destination), ...event.stops.map(point)];
      if (event.datasetFingerprint !== null) {
        fp = unhex(event.datasetFingerprint, 8);
        if (fp.every(x => x === 0)) throw Error('Reserved fingerprint');
      }
      profile = event.profile; avoid = event.avoidanceMask;
    } else if (['destination', 'stops', 'datasetFingerprint', 'profile', 'avoidanceMask'].some(k => k in event)) {
      throw Error('Unexpected plan fields');
    }
    const bytes = new Uint8Array(36 + 8 * coords.length);
    const d = new DataView(bytes.buffer);
    bytes[0] = 1; bytes[1] = kinds.indexOf(event.kind); bytes.set(id, 2);
    d.setUint32(14, event.revision); d.setUint32(18, event.issuedAtSeconds);
    d.setUint16(22, event.validitySeconds); bytes.set(fp, 24);
    bytes[32] = profile; d.setUint16(33, avoid); bytes[35] = coords.length;
    coords.forEach(([lat, lon], i) => { d.setInt32(36 + 8*i, lat); d.setInt32(40 + 8*i, lon); });
    return bytes;
  }
  function decode(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 36 || bytes.length > 68) return null;
    try {
      const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const count = bytes[35], kind = kinds[bytes[1]];
      if (bytes[0] !== 1 || !kind || count > 4 || bytes.length !== 36 + count*8 ||
          dataKinds.has(kind) !== (count > 0)) return null;
      const event = {version: 1, kind, planId: hex(bytes.slice(2, 14)), revision: d.getUint32(14),
        issuedAtSeconds: d.getUint32(18), validitySeconds: d.getUint16(22)};
      if (count) {
        const coords = Array.from({length: count}, (_, i) => ({
          latitude: d.getInt32(36+8*i)/100000, longitude: d.getInt32(40+8*i)/100000,
        }));
        const fingerprint = hex(bytes.slice(24, 32));
        Object.assign(event, {destination: coords[0], stops: coords.slice(1),
          datasetFingerprint: fingerprint === '0000000000000000' ? null : fingerprint,
          profile: bytes[32], avoidanceMask: d.getUint16(33)});
      }
      if (hex(encode(event)) !== hex(bytes)) return null;
      return event;
    } catch { return null; }
  }
  function encodeText(event) {
    const text = PREFIX + base64(encode(event));
    if (text.length > TEXT_MAX) throw Error('Text ceiling exceeded');
    return text;
  }
  function decodeText(text) {
    if (typeof text !== 'string' || text.length > TEXT_MAX || !text.startsWith(PREFIX)) return null;
    try { return decode(unbase64(text.slice(PREFIX.length))); } catch { return null; }
  }
  function fresh(event, nowMs) {
    return int(nowMs, 1, Number.MAX_SAFE_INTEGER) &&
      event.issuedAtSeconds*1000 <= nowMs + FUTURE*1000 &&
      nowMs < (event.issuedAtSeconds + event.validitySeconds)*1000;
  }
  function scopeKey(scope, epoch = true) {
    if (!scope || scope.config?.privateChannel !== true ||
        !['radio','id','name'].every(k => typeof scope.config[k] === 'string' && scope.config[k].length > 0 && scope.config[k].length <= 256) ||
        !int(scope.config.slot,0,255) || !['incarnation','revision','epoch'].every(k => int(scope[k],0,Number.MAX_SAFE_INTEGER))) throw Error('Invalid private scope');
    return JSON.stringify([scope.config.radio, scope.config.id, scope.config.name, scope.config.slot,
      scope.incarnation, scope.revision, ...(epoch ? [scope.epoch] : [])]);
  }
  function matchesScope(scope, key) {
    try { return !!key && scopeKey(scope) === key; } catch { return false; }
  }
  function cloneEvent(event) { return decode(encode(event)); }
  function compatibility(remote, local) {
    if (!local) return 'missing-dataset';
    if (!remote) return 'unknown';
    return remote === local ? 'matching-hint' : 'different-dataset';
  }

  // Worker 3 readiness/plan graphSha256 is a full verified-local hash.
  // A transmitted 64-bit prefix is only a compatibility hint, not proof.
  function graphCompatibilityHint(graphSha256) {
    return typeof graphSha256 === 'string' && /^[0-9a-f]{64}$/.test(graphSha256) &&
      graphSha256.slice(0,16) !== '0000000000000000' ? graphSha256.slice(0,16) : null;
  }
  const expiry = e => (e.issuedAtSeconds + e.validitySeconds)*1000;
  // No production recovery grant exists. A simulator episode is opaque, finite,
  // shared across reconstructed adapters and never recreated by bind/disconnect.
  const episodes = new WeakMap();
  const prepared = new WeakMap();
  function createSimulationRecoveryEpisode() {
    const token = Object.freeze({});
    episodes.set(token,{highWater:0, request:{count:0,last:-Infinity, sent:-Infinity},
      response:{count:0,last:-Infinity,sent:-Infinity},requests:new Set()});
    return token;
  }
  function observeEpisode(episode,nowMs) {
    if (!episode || !int(nowMs,1,Number.MAX_SAFE_INTEGER) || nowMs < episode.highWater) return false;
    episode.highWater = nowMs; return true;
  }
  function reserve(episode,kind,nowMs) {
    if (!observeEpisode(episode,nowMs)) return false;
    const b=episode[kind];
    if (b.count>=2 || nowMs-b.last<30000) return false;
    b.count++; b.last=nowMs; return true;
  }
  const localPorts = new WeakMap();
  // This state is owned by the trusted local UI composition root. The only
  // execution entry point consumes a current proposal and invokes its injected
  // local operation synchronously. It returns a status, never a bearer intent.
  class ProposalState {
    #records;
    #scope;
    #stable;
    #consent;
    #generation;
    #highWater;
    constructor(port) {
      this.#records = new Map(); this.#scope = null; this.#stable = null; this.#consent = 0; this.#generation = 0;
      this.#highWater = 0;
      if (port && typeof port.nowMs==='function' && typeof port.isScopeCurrent==='function' &&
          typeof port.executeLocal==='function') localPorts.set(this,{nowMs:port.nowMs.bind(port),
        isScopeCurrent:port.isScopeCurrent.bind(port),executeLocal:port.executeLocal.bind(port)});
    }
    observeTime(nowMs) {
      if (!int(nowMs,1,Number.MAX_SAFE_INTEGER) || nowMs<this.#highWater) return false;
      this.#highWater=nowMs; return true;
    }
    bind(scope, consentAtMs) {
      const key = scopeKey(scope), stable = scopeKey(scope,false);
      if (!this.observeTime(consentAtMs)) throw Error('Invalid or rolled back consent clock');
      if (stable !== this.#stable) this.#records.clear();
      else for (const r of this.#records.values()) r.visible = false;
      this.#scope = key; this.#stable = stable; this.#consent = consentAtMs; this.#generation++;
    }
    disconnect() { this.#scope = null; this.#generation++; for (const r of this.#records.values()) r.visible = false; }
    prune(now) {
      for (const [id,r] of this.#records) if (now >= r.retainUntil) this.#records.delete(id);
    }
    ingest(input, nowMs) {
      if (!this.observeTime(nowMs)) return 'expired';
      if (!this.#scope || !input || input.provenance?.kind !== 'unverified-private-channel' ||
          !int(input.provenance.receivedAtMs,this.#consent,nowMs)) return 'wrong-scope';
      try { if (scopeKey(input.scope) !== this.#scope) return 'wrong-scope'; } catch { return 'wrong-scope'; }
      let e, canonical;
      try { e = cloneEvent(input.event); canonical = encodeText(e); } catch { return 'invalid'; }
      if (!fresh(e, nowMs) || e.issuedAtSeconds*1000 < this.#consent - (FUTURE+1)*1000) return 'expired';
      if (e.kind === 'state-request') return 'request-only';
      this.prune(nowMs);
      const old = this.#records.get(e.planId);
      // Unknown snapshots cannot revive forgotten or post-restart state.
      if (e.kind === 'state-snapshot' && !old) return 'unknown-recovery';
      if (old) {
        if (e.revision < old.event.revision) return 'obsolete';
        if (old.event.kind === 'cancel' && e.kind !== 'cancel') return 'withdrawn';
        if (e.revision === old.event.revision) {
          // A recovery snapshot can be equivalent to a proposal/replace. Compare canonical plan content.
          const equivalent = canonical === old.canonical ||
            (dataKinds.has(e.kind) && dataKinds.has(old.event.kind) &&
             e.kind !== 'waypoint-propose' && old.event.kind !== 'waypoint-propose' &&
             (e.kind === 'state-snapshot' || old.event.kind === 'state-snapshot') &&
             encodeText({...e, kind:'state-snapshot', issuedAtSeconds:1, validitySeconds:1}) ===
             encodeText({...old.event, kind:'state-snapshot', issuedAtSeconds:1, validitySeconds:1}));
          if (equivalent) {
            if (e.kind === 'state-snapshot' &&
                (nowMs >= old.expiryCeiling || expiry(e) > old.expiryCeiling)) return 'expired';
            if (!old.visible && !old.consumed && e.kind === 'state-snapshot' && !old.conflict) {
              old.event = e; old.canonical = canonical; old.visible = true;
              old.expiryCeiling=Math.min(old.expiryCeiling,expiry(e));
              old.generation = this.#generation;
              old.receivedAtMs = input.provenance.receivedAtMs;
              old.retainUntil = Math.max(old.retainUntil, (e.issuedAtSeconds + MAX_AGE + FUTURE)*1000);
              return 'recovered';
            }
            return 'duplicate';
          }
          old.conflict = true; return 'conflict';
        }
      } else if (this.#records.size >= 32) return 'capacity';
      // A plan ID is not sender identity. Never modify an accepted route.
      this.#records.set(e.planId, {event:e, canonical, conflict:false, visible:true, consumed:false,
        expiryCeiling:expiry(e), generation:this.#generation,
        retainUntil: Math.max(old?.retainUntil ?? 0, (e.issuedAtSeconds + MAX_AGE + FUTURE)*1000),
        receivedAtMs:input.provenance.receivedAtMs});
      return e.kind === 'cancel' ? 'withdrawn' : 'proposal';
    }
    proposals(nowMs) {
      if (!this.observeTime(nowMs)) return [];
      this.prune(nowMs);
      if (!this.#scope) return [];
      return Array.from(this.#records.values()).filter(r => r.visible && fresh(r.event,nowMs) && r.event.kind !== 'cancel')
        .map(r => ({event:cloneEvent(r.event), conflict:r.conflict, scopeGeneration:r.generation,
          provenance:{kind:'unverified-private-channel', receivedAtMs:r.receivedAtMs}}));
    }
    accept(scope,planId,revision,scopeGeneration) {
      const port=localPorts.get(this);
      if (!port || !matchesScope(scope,this.#scope)) return 'rejected';
      try {
        const r=this.#records.get(planId);
        const valid = now => this.observeTime(now) && matchesScope(scope,this.#scope) &&
          r && this.#records.get(planId)===r && r.visible && !r.consumed && !r.conflict &&
          r.generation===scopeGeneration && scopeGeneration===this.#generation &&
          r.event.revision===revision && r.event.kind!=='cancel' &&
          now<r.expiryCeiling && fresh(r.event,now);
        if (!valid(port.nowMs()) || port.isScopeCurrent(scope)!==true) return 'rejected';
        const e=cloneEvent(r.event);
        const operation=e.kind==='waypoint-propose' ?
          {kind:'save-waypoint',coordinate:waypointCoordinate(e.destination)} :
          {kind:'plan-route',destination:{...e.destination},
            via:e.stops.map((p,i)=>({...p,id:`${e.planId}-${i+1}`,label:null}))};
        if (operation.kind==='save-waypoint' && !operation.coordinate) return 'rejected';
        // Final current-owner check and clock/state check after all preparation.
        // Consume before invoking the trusted synchronous dispatcher; no retry on
        // uncertain outcome and no public conversion of fabricated intents.
        if (port.isScopeCurrent(scope)!==true || !valid(port.nowMs())) return 'rejected';
        r.visible=false; r.consumed=true;
        port.executeLocal(operation);
        return 'dispatched';
      } catch { return 'rejected'; }
    }
  }

  // Explicit recovery response preparation, restricted to the local publisher's plan.
  // No automatic network sends, no forwarding of received proposals, no lifetime extension.
  class LocalRecovery {
    #scope;
    #stable;
    #local;
    #episode;
    constructor(episodeToken) {
      this.#scope=null; this.#stable=null; this.#local=null;
      this.#episode=episodes.get(episodeToken);
    }
    bind(scope) {
      const stable = scopeKey(scope,false);
      if (stable !== this.#stable) this.#local = null;
      this.#stable = stable; this.#scope = scopeKey(scope);
      // Binding does not create a recovery episode or replenish its budget.
    }
    disconnect() { this.#scope = null; }
    recordLocal(scope,event,nowMs) {
      if (!matchesScope(scope, this.#scope) ||
          (this.#episode && !observeEpisode(this.#episode,nowMs))) return false;
      let e;
      try { e = cloneEvent(event); } catch { return false; }
      if (!e || !['propose','replace','cancel'].includes(e.kind) || !fresh(e,nowMs)) return false;
      if (this.#local && this.#local.planId === e.planId &&
          (this.#local.revision >= e.revision || this.#local.kind === 'cancel')) return false;
      this.#local = e; return true;
    }
    prepareResponse(scope,request,nowMs,explicitConsent) {
      if (!observeEpisode(this.#episode,nowMs) || !matchesScope(scope,this.#scope) ||
          explicitConsent!==true || !this.#local || !fresh(this.#local,nowMs)) return null;
      let req;
      try { req = cloneEvent(request); } catch { return null; }
      if (!req || req.kind !== 'state-request' || !fresh(req,nowMs) || req.planId !== this.#local.planId ||
          req.revision > this.#local.revision) return null;
      const key = encodeText(req);
      if (this.#episode.requests.has(key)) return null;
      const issuedAtSeconds = Math.floor(nowMs/1000);
      const validitySeconds = this.#local.issuedAtSeconds + this.#local.validitySeconds - issuedAtSeconds;
      if (validitySeconds < 1 || validitySeconds > MAX_AGE) return null;
      const response = cloneEvent({...this.#local,
        kind:this.#local.kind === 'cancel' ? 'cancel' : 'state-snapshot',issuedAtSeconds,validitySeconds});
      if (!reserve(this.#episode,'response',nowMs)) return null;
      this.#episode.requests.add(key);
      prepared.set(response,{episode:this.#episode,scope:this.#scope,canonical:encodeText(response)});
      return response;
    }
  }
  // Simulator only; caller supplies final readiness checks. No production transport object.
  class AdmissionSimulator {
    #pending;
    #scope;
    #trace;
    #episode;
    constructor(episodeToken) {
      this.#pending=new Map(); this.#scope=null; this.#trace=[]; this.#episode=episodes.get(episodeToken);
    }
    bind(scope) { this.#scope=scopeKey(scope); this.#pending.clear(); }
    disconnect() { this.#scope = null; this.#pending.clear(); }
    enqueue(scope,event,nowMs) {
      if (!matchesScope(scope, this.#scope)) return 'wrong-scope';
      let text,e;
      try { text = encodeText(event); e = decodeText(text); } catch { return 'invalid'; }
      if (!e || !fresh(e,nowMs)) return 'expired';
      for (const [k,r] of this.#pending) if (!fresh(r.event,nowMs)) this.#pending.delete(k);
      const response=prepared.get(event);
      const kind=e.kind==='state-request'?'request':response?'response':null;
      if (e.kind==='state-snapshot' && !response) return 'recovery-bounded';
      if (kind && (!observeEpisode(this.#episode,nowMs) ||
          (response && (response.consumed || response.episode!==this.#episode || response.scope!==this.#scope || response.canonical!==text)))) return 'recovery-bounded';
      const key=e.kind==='state-request'?'request':e.planId;
      const old = this.#pending.get(key);
      if (old && (old.event.revision >= e.revision || old.event.kind === 'cancel')) return 'obsolete';
      if (!old && this.#pending.size >= 8) return 'capacity';
      if (kind==='request' && !reserve(this.#episode,'request',nowMs)) return 'recovery-bounded';
      if (response) response.consumed=true;
      this.#pending.set(key,{event:e,text,kind});
      return 'queued';
    }
    tick(scope, nowMs, initial, final) {
      if (!matchesScope(scope, this.#scope)) return 'wrong-scope';
      if (this.#episode && !observeEpisode(this.#episode,nowMs)) return 'deferred';
      for (const [k,r] of this.#pending) if (!fresh(r.event,nowMs)) this.#pending.delete(k);
      if (!this.#pending.size) return 'idle';
      const eligible = g => g && g.ordinaryIdle === true && g.inboxEmpty === true && g.credentialVerified === true &&
        g.consentCurrent === true && g.commandQueueIdle === true && g.scopeCurrent === true;
      if (!eligible(initial) || !eligible(final)) return 'deferred';
      const [key,r] = this.#pending.entries().next().value;
      if (r.kind) {
        if (!observeEpisode(this.#episode,nowMs) || nowMs-this.#episode[r.kind].sent<30000) return 'deferred';
        this.#episode[r.kind].sent=nowMs;
      }
      this.#pending.delete(key);
      this.#trace.push({textBytes:r.text.length, commandBytes:r.text.length+7});
      if (this.#trace.length > 128) this.#trace.shift();
      return 'submitted-delivery-unknown';
    }
    snapshot() { return {pending:this.#pending.size, recoveryCount:this.#episode?.request.count ?? 0, trace:this.#trace.map(t=>({...t}))}; }
  }
  function waypointCoordinate(p) {
    // Same bounds as the canonical Web Mercator waypoint store.
    if (!p || !Number.isFinite(p.latitude) || Math.abs(p.latitude) > 85.05112878 ||
        !Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180) return null;
    return {...p};
  }
  return {PREFIX,TEXT_MAX,BINARY_MAX,newPlanId,encode,decode,encodeText,decodeText,scopeKey,
    compatibility,graphCompatibilityHint,createSimulationRecoveryEpisode,ProposalState,AdmissionSimulator,LocalRecovery};
}
module.exports = createSharedNavigation();
