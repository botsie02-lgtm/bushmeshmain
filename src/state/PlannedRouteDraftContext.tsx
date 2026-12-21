import React, {createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import {appendStop, moveStop, removeStop, validateStops, type PlannedStop} from '../convoy/navigation/plannedRouteModel';
import {plannedRouteStore} from '../convoy/navigation/plannedRouteStore';

let sequence=0;
type Draft = {
  stops:PlannedStop[];
  append:(point:{latitude:number;longitude:number;name:string|null})=>boolean;
  move:(index:number,direction:-1|1)=>void;
  remove:(id:string)=>void;
  clear:()=>void;
  restore:(id:string)=>boolean;
  saved:ReturnType<typeof plannedRouteStore.getSnapshot>;
  save:(name:string)=>Promise<boolean>;
  deleteSaved:(id:string)=>Promise<boolean>;
};
const Context=createContext<Draft|null>(null);
export function PlannedRouteDraftProvider({children}:{children:React.ReactNode}) {
  const [stops,setStops]=useState<PlannedStop[]>([]);
  const saved=useSyncExternalStore(plannedRouteStore.subscribe,plannedRouteStore.getSnapshot);
  useEffect(()=>{void plannedRouteStore.initialize();},[]);
  const append=useCallback((p:{latitude:number;longitude:number;name:string|null})=>{
    try{
      const next={id:'local-'+Date.now()+'-'+(++sequence),label:p.name,latitude:p.latitude,longitude:p.longitude};
      setStops(current=>appendStop(current,next));
      return true;
    }catch{return false;}
  },[]);
  const move=useCallback((index:number,direction:-1|1)=>setStops(old=>moveStop(old,index,direction)),[]);
  const remove=useCallback((id:string)=>setStops(old=>removeStop(old,id)),[]);
  const clear=useCallback(()=>setStops([]),[]);
  const restore=useCallback((id:string)=>{
    if(!saved.ready)return false;
    const trip=saved.archive.trips.find(t=>t.id===id);
    if(!trip)return false;
    setStops(validateStops(trip.stops));return true;
  },[saved]);
  const save=useCallback((name:string)=>plannedRouteStore.save(name,stops),[stops]);
  const deleteSaved=useCallback((id:string)=>plannedRouteStore.remove(id),[]);
  const value=useMemo(()=>({stops,append,move,remove,clear,restore,saved,save,deleteSaved}),
    [stops,append,move,remove,clear,restore,saved,save,deleteSaved]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function usePlannedRouteDraft():Draft {
  const context=useContext(Context);
  if(!context)throw Error('Planned route context unavailable');
  return context;
}
