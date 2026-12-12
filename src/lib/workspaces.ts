import {Activity,Building2,CalendarDays,Clock3,Fingerprint,Gauge,KeyRound,LayoutDashboard,ListChecks,ServerCog,Settings2,ShieldCheck,UserCog,UserRound,Users,type LucideIcon} from 'lucide-react';
export type Identity={user:{id:string;displayName:string;role:string;roles:string[];permissions:string[];hasEmployee:boolean};company:{id:string;name:string};homeCompanyId:string;companies:{id:string;name:string}[];features:{leave:boolean;payrollMode:string;setupMode:'simple'|'advanced'};previewData?:boolean};
export type WorkspaceId='my'|'manager'|'hr'|'ops'|'system';
export type NavItem={page:string;label:string;icon:LucideIcon;section:string;needs?:string[];leave?:boolean};
export type Workspace={id:WorkspaceId;label:string;description:string;icon:LucideIcon;nav:NavItem[]};
// A workspace is UI context only. Every API enforces its own permission; nothing here grants access.
const all:(Workspace&{visible:(i:Identity)=>boolean})[]=[
 {id:'my',label:'My Workspace',description:'Personal punch, attendance calendar, leave balances and requests',icon:UserRound,visible:i=>i.user.hasEmployee,nav:[
  {page:'home',label:'Dashboard',icon:LayoutDashboard,section:'Overview'},
  {page:'attendance',label:'My Attendance',icon:Clock3,section:'Workforce'},
  {page:'leave',label:'My Leave',icon:CalendarDays,section:'Workforce',leave:true},
  {page:'account',label:'My Account',icon:KeyRound,section:'Settings'}]},
 {id:'manager',label:'Manager Workspace',description:'Team presence, approvals inbox, heatmap and team punches',icon:Users,visible:i=>i.user.hasEmployee&&i.user.roles.includes('manager'),nav:[
  {page:'home',label:'Team Dashboard',icon:LayoutDashboard,section:'Overview'},
  {page:'approvals',label:'Approvals',icon:ListChecks,section:'Workforce'},
  {page:'team-attendance',label:'Team Punches',icon:Clock3,section:'Workforce'}]},
 {id:'hr',label:'HR Workspace',description:'Employees, organization structure, leave administration and accounts',icon:UserCog,visible:i=>['people.write','org.write','access.employees'].some(p=>i.user.permissions.includes(p)),nav:[
  {page:'home',label:'HR Dashboard',icon:LayoutDashboard,section:'Overview'},
  {page:'people',label:'People',icon:Users,section:'People',needs:['people.read']},
  {page:'organization',label:'Organization',icon:Building2,section:'People',needs:['org.read']},
  {page:'access',label:'Accounts & Reporting',icon:KeyRound,section:'People',needs:['access.employees']},
  {page:'leave',label:'Leave',icon:CalendarDays,section:'Workforce',needs:['leave.read'],leave:true},
  {page:'company',label:'Company Settings',icon:Settings2,section:'Configuration',needs:['company.configure']}]},
 {id:'ops',label:'Attendance Admin',description:'Punch evidence, devices, exceptions and leave processing',icon:Activity,visible:i=>['attendance.read','devices.manage'].some(p=>i.user.permissions.includes(p)),nav:[
  {page:'home',label:'Operations Centre',icon:LayoutDashboard,section:'Overview'},
  {page:'attendance',label:'Attendance',icon:Clock3,section:'Workforce',needs:['attendance.read']},
  {page:'leave',label:'Leave',icon:CalendarDays,section:'Workforce',needs:['leave.read'],leave:true},
  {page:'devices',label:'Devices',icon:Fingerprint,section:'Operations',needs:['devices.manage']}]},
 {id:'system',label:'System Administration',description:'Application health, security and administrator roles',icon:ServerCog,visible:i=>['system.read','access.admins'].some(p=>i.user.permissions.includes(p)),nav:[
  {page:'home',label:'System Health',icon:Gauge,section:'Administration',needs:['system.read']},
  {page:'admins',label:'Administrator Roles',icon:ShieldCheck,section:'Administration',needs:['access.admins']}]}
];
export function workspacesFor(identity:Identity):Workspace[]{
 const has=(n?:string[])=>!n||n.some(p=>identity.user.permissions.includes(p));
 return all.filter(w=>w.visible(identity)).map(({visible:_v,...w})=>({...w,nav:w.nav.filter(n=>has(n.needs)&&(!n.leave||identity.features?.leave!==false))})).filter(w=>w.nav.length);
}
export function defaultWorkspace(list:Workspace[],preferred?:string):WorkspaceId{return (list.find(w=>w.id===preferred)||list.find(w=>w.id==='my')||list[0]).id}
const roleNames:Record<string,string>={hr_admin:'HR Admin',attendance_admin:'Attendance Admin',system_admin:'System Admin',manager:'Manager'};
export const roleLabel=(identity:Identity)=>[...identity.user.roles.filter(r=>roleNames[r]).map(r=>roleNames[r]),identity.user.hasEmployee?'Employee':null].filter(Boolean).join(' · ')||'User';
export const can=(identity:Identity,p:string)=>identity.user.permissions.includes(p);
