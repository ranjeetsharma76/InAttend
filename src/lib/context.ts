import {createContext,useContext} from 'react';
// App-wide context for permission checks, company features and grid preferences.
export type Features={leave:boolean;payrollMode:string;setupMode:'simple'|'advanced'};
export type AppCtx={can:(p:string)=>boolean;roles:string[];pageSize:number;workspace:string;features:Features;reloadIdentity:()=>void};
export const Ctx=createContext<AppCtx>({can:()=>false,roles:[],pageSize:25,workspace:'my',features:{leave:true,payrollMode:'attendance_only',setupMode:'simple'},reloadIdentity:()=>{}});
export const useApp=()=>useContext(Ctx);
