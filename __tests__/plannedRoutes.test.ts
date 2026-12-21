import {appendStop, decodePlannedRoutes, emptyPlannedArchive, itineraryMatches, legsForPlannedTrip,
  moveStop, removeStop, stopsForRouting, validateStops} from '../src/convoy/navigation/plannedRouteModel';
import {PlannedRouteStore} from '../src/convoy/navigation/plannedRouteStore';
import type {BushMeshRoutePlan} from '../src/navigation/offlineRouting';
const a={id:'one',label:'Bridge',latitude:-37.053,longitude:146.088};
const b={id:'two',label:'Hut',latitude:-37.08,longitude:146.18};
const c={id:'three',label:'Final',latitude:-37.1031962,longitude:146.2501845};
test('real Valhalla via order follows explicit driver editor and retains independent stop identity',()=>{
  let stops=appendStop([],a);
  stops=appendStop(stops,b);
  stops=appendStop(stops,c);
  expect(stopsForRouting(stops)).toEqual({via:[a,b],destination:c});
  stops=moveStop(stops,0,1);
  expect(stopsForRouting(stops)).toEqual({via:[b,a],destination:c});
  stops=removeStop(stops,a.id);
  expect(stopsForRouting(stops)).toEqual({via:[b],destination:c});
  expect(validateStops(stops)).toEqual(stops);
  expect(()=>appendStop(stops,{...c,id:'two'})).toThrow();
  expect(()=>validateStops(Array.from({length:20},(_,i)=>({...a,id:'stop-'+i})))).toThrow();
});
test('only canonical native leg measurements are presented; stale or missing legs fail closed',()=>{
  const plan:BushMeshRoutePlan={id:'native',engineId:'valhalla-mobile',engineVersion:'3.9.2',createdAtMs:1,
    profile:'car',geometry:[a,b,c,{...c,longitude:c.longitude+0.001}],maneuvers:[],distanceMeters:2400,estimatedDurationSeconds:210,
    sourceDataVersion:'verified-graph',legs:[
      {startWaypointId:null,endWaypointId:a.id,startShapeIndex:0,endShapeIndex:1,distanceMeters:600,durationSeconds:60},
      {startWaypointId:a.id,endWaypointId:b.id,startShapeIndex:1,endShapeIndex:2,distanceMeters:700,durationSeconds:70},
      {startWaypointId:b.id,endWaypointId:null,startShapeIndex:2,endShapeIndex:3,distanceMeters:1100,durationSeconds:80},
    ]};
  const rows=legsForPlannedTrip(plan,[a,b,c]);
  expect(rows).toHaveLength(3);
  expect(rows?.map(row=>[row.distanceMeters,row.durationSeconds])).toEqual([[600,60],[700,70],[1100,80]]);
  expect(legsForPlannedTrip({...plan,legs:undefined},[a,b,c])).toBeNull();
  expect(legsForPlannedTrip(plan,[b,a,c])).toBeNull();
  expect(legsForPlannedTrip({...plan,estimatedDurationSeconds:80},[a,b,c])).toBeNull();
  expect(itineraryMatches([a,b,c],{destination:c,via:[a,b]})).toBe(true);
  expect(itineraryMatches([a,b,c],{destination:c,via:[b,a]})).toBe(false);
  expect(itineraryMatches([a,b,c],null)).toBe(false);
});
test('encrypted planned-trip archive permits strict restore but cannot include route results, corrupted snapshots or duplicate stops',()=>{
  expect(decodePlannedRoutes(JSON.stringify(emptyPlannedArchive()))).toEqual(emptyPlannedArchive());
  const raw=JSON.stringify({version:1,trips:[{id:'planned-1-1',name:' High Country ',savedAtMs:1,stops:[a,b,c],geometry:[a,c]}]});
  expect(decodePlannedRoutes(raw).trips[0]).toMatchObject({name:'High Country',stops:[a,b,c]});
  expect(decodePlannedRoutes(raw).trips[0]).not.toHaveProperty('geometry');
  expect(()=>decodePlannedRoutes('{broken')).toThrow();
  expect(()=>decodePlannedRoutes(JSON.stringify({version:1,trips:[{id:'planned-1-1',name:'X',savedAtMs:1,stops:[a,a]}]}))).toThrow();
});
test('native protected storage gates durable save, restore and failed commit; never silently resumes',async()=>{
  let saved:string|null=null;
  const port={
    loadPlannedRoutes:jest.fn(async()=>saved),
    savePlannedRoutes:jest.fn(async(raw:string)=>{saved=raw;return true;}),
  };
  const store=new PlannedRouteStore(port);
  await store.initialize();
  expect(store.getSnapshot().ready).toBe(true);
  expect(await store.save('High Country',[a,b,c],1000)).toBe(true);
  const copy=new PlannedRouteStore(port);
  await copy.initialize();
  expect(copy.getSnapshot().archive.trips[0].stops).toEqual([a,b,c]);
  expect(copy.getSnapshot().archive.trips[0]).not.toHaveProperty('activePlan');
  expect(await copy.remove(copy.getSnapshot().archive.trips[0].id)).toBe(true);
  port.savePlannedRoutes.mockImplementationOnce(async()=>false);
  expect(await store.save('Failed',[a],1001)).toBe(false);
  expect(store.getSnapshot().ready).toBe(false);
  expect(await store.save('No retry',[a],1002)).toBe(false);
});
test('invalid native encrypted archive is never overwritten',async()=>{
  const port={loadPlannedRoutes:jest.fn(async()=>'{invalid'),savePlannedRoutes:jest.fn(async()=>true)};
  const store=new PlannedRouteStore(port);
  await store.initialize();
  expect(store.getSnapshot().ready).toBe(false);
  expect(await store.save('Should not save',[a])).toBe(false);
  expect(port.savePlannedRoutes).not.toHaveBeenCalled();
});
