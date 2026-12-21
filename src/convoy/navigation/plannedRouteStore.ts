import {NativeModules, Platform} from 'react-native';
import {decodePlannedRoutes, emptyPlannedArchive, MAX_SAVED_PLANNED_TRIPS,
  type PlannedRouteArchive, type PlannedStop, validateStops} from './plannedRouteModel';

type Port = {loadPlannedRoutes():Promise<string|null>;savePlannedRoutes(raw:string):Promise<boolean>};
export type PlannedRouteSnapshot = {archive:PlannedRouteArchive;ready:boolean;busy:boolean;error:string};
let sequence=0;
export class PlannedRouteStore {
  private snapshot:PlannedRouteSnapshot={archive:emptyPlannedArchive(),ready:false,busy:false,error:''};
  private loaded:Promise<void>|null=null;
  private listeners=new Set<()=>void>();
  constructor(private readonly port:Partial<Port>|null){}
  getSnapshot=()=>this.snapshot;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(patch:Partial<PlannedRouteSnapshot>){
    this.snapshot={...this.snapshot,...patch};
    this.listeners.forEach(fn=>fn());
  }
  initialize():Promise<void>{
    if(this.loaded)return this.loaded;
    this.loaded=Promise.resolve().then(async()=>{
      if(!this.port?.loadPlannedRoutes||!this.port.savePlannedRoutes)throw Error('Protected planned-route storage unavailable.');
      const raw=await this.port.loadPlannedRoutes();
      this.publish({archive:raw===null?emptyPlannedArchive():decodePlannedRoutes(raw),ready:true,error:''});
    }).catch(()=>this.publish({ready:false,error:'Saved planned trips could not be verified. Existing storage retained.'}));
    return this.loaded;
  }
  private async change(edit:(current:PlannedRouteArchive)=>PlannedRouteArchive):Promise<boolean>{
    await this.initialize();
    if(!this.snapshot.ready||this.snapshot.busy)return false;
    let serialized:string,archive:PlannedRouteArchive;
    try{
      serialized=JSON.stringify(edit(this.snapshot.archive));
      archive=decodePlannedRoutes(serialized);
    }catch(e){this.publish({error:e instanceof Error?e.message:'Invalid planned trip.'});return false;}
    this.publish({busy:true,error:''});
    try{
      if(!await this.port!.savePlannedRoutes!(serialized))throw Error('Commit failed');
      this.publish({archive,busy:false});return true;
    }catch{
      // Fail closed. Do not overwrite an uncertain encrypted commit.
      this.publish({ready:false,busy:false,error:'Planned trip write was not confirmed. Restart before editing saved trips.'});return false;
    }
  }
  save(name:string,stops:readonly PlannedStop[],now=Date.now()):Promise<boolean>{
    const next=validateStops(stops);
    if(!next.length || !Number.isSafeInteger(now) || now<0)return Promise.resolve(false);
    return this.change(a=>{
      if(a.trips.length>=MAX_SAVED_PLANNED_TRIPS)throw Error('Saved trip capacity reached.');
      const trip={id:'planned-'+now+'-'+(++sequence),name,savedAtMs:now,stops:next};
      return {version:1,trips:[...a.trips,trip]};
    });
  }
  remove(id:string):Promise<boolean>{
    return this.change(a=>{
      if(!a.trips.some(t=>t.id===id))throw Error('Unknown saved trip.');
      return {version:1,trips:a.trips.filter(t=>t.id!==id)};
    });
  }
}
export const plannedRouteStore=new PlannedRouteStore(Platform.OS==='android'?NativeModules.BushMeshPersistence??null:null);
