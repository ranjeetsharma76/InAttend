import {createContext,useContext} from 'react';
import type {CompanyBranding} from '../components/brand/CompanyBrandMark';
// App-wide context for permission checks, company features/modules and grid preferences.
export type ModuleFlags={
  shifts:boolean;
  leave:boolean;
  payroll:boolean;
  period_close:boolean;
  payroll_connector:boolean;
  overtime:boolean;
  on_duty:boolean;
  devices:boolean;
  qr_kiosk:boolean;
  hris_sync:boolean;
  sso_saml:boolean;
  analytics:boolean;
  alerts:boolean;
  orgchart:boolean;
  documents:boolean;
  expenses:boolean;
  announcements:boolean;
  helpdesk:boolean;
  ess_i18n:boolean;
  assets:boolean;
};
export const DEFAULT_MODULE_FLAGS:ModuleFlags={
  shifts:true,
  leave:true,
  payroll:true,
  period_close:true,
  payroll_connector:true,
  overtime:true,
  on_duty:true,
  devices:true,
  qr_kiosk:false,
  hris_sync:false,
  sso_saml:false,
  analytics:true,
  alerts:true,
  orgchart:true,
  documents:true,
  expenses:true,
  announcements:true,
  helpdesk:true,
  ess_i18n:false,
  assets:false,
};
export type Features={leave:boolean;payrollMode:string;setupMode:'simple'|'advanced';modules?:Partial<ModuleFlags>;canonical?:Record<string,{active:boolean;mode?:string}>};
export type AppCtx={can:(p:string)=>boolean;moduleOn:(m:keyof ModuleFlags)=>boolean;roles:string[];userId:string;companyId:string;companyName:string;companyBranding?:CompanyBranding;pageSize:number;workspace:string;features:Features;reloadIdentity:()=>void};
export const Ctx=createContext<AppCtx>({
  can:()=>false,
  moduleOn:()=>true,
  roles:[],
  userId:'',
  companyId:'',
  companyName:'',
  companyBranding:undefined,
  pageSize:25,
  workspace:'my',
  features:{leave:true,payrollMode:'attendance_only',setupMode:'simple',modules:{...DEFAULT_MODULE_FLAGS}},
  reloadIdentity:()=>{}
});
export const useApp=()=>useContext(Ctx);
