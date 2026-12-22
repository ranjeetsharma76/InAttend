import {Activity,BarChart3,Bell,Blocks,BookOpen,Building2,Cable,CalendarDays,CalendarRange,ClipboardCheck,Clock3,Database,FileCheck2,FileSpreadsheet,FileText,Fingerprint,Gauge,GitBranch,GitPullRequest,HardHat,KeyRound,Laptop,LayoutDashboard,LayoutGrid,LifeBuoy,ListChecks,Lock,Megaphone,Palette,QrCode,Receipt,ServerCog,ShieldCheck,SlidersHorizontal,TabletSmartphone,UserCog,UserMinus,UserRound,Users,Wallet,type LucideIcon} from 'lucide-react';
import type {ModuleFlags} from './context';
import type {CompanyBranding} from '../components/brand/CompanyBrandMark';
export type Identity={
  user:{
    id:string;displayName:string;role:string;roles:string[];permissions:string[];
    sitePermissions?:Record<string,string[]>;hasEmployee:boolean;
    mfaEnabled?:boolean;mfaPolicy?:'inherit'|'required'|'exempt';mfaRequired?:boolean;
    mfaSetupRecommended?:boolean;mfaEnforcementRequired?:boolean;
  };
  company:{id:string;name:string;branding?:CompanyBranding};
  homeCompanyId:string;
  companies:{id:string;name:string;branding?:CompanyBranding}[];
  features:{leave:boolean;payrollMode:string;setupMode:'simple'|'advanced';modules?:Partial<ModuleFlags>;canonical?:Record<string,{active:boolean;mode?:string}>};
  previewData?:boolean;
};
export type WorkspaceId='my'|'manager'|'hr'|'ops'|'system'|'site';
export type NavItem={page:string;label:string;icon:LucideIcon;section:string;needs?:string[];siteNeeds?:string[];leave?:boolean;salary?:boolean;module?:keyof ModuleFlags;anyModule?:(keyof ModuleFlags)[]};
export type Workspace={id:WorkspaceId;label:string;description:string;icon:LucideIcon;nav:NavItem[]};
// A workspace is UI context only. Every API enforces its own permission and module guard; nothing here grants access.
const all:(Workspace&{visible:(i:Identity)=>boolean})[]=[
 {id:'my',label:'My Workspace',description:'Personal punch, attendance calendar, published roster, leave balances, payslips and requests',icon:UserRound,visible:i=>i.user.hasEmployee,nav:[
  {page:'home',label:'Dashboard',icon:LayoutDashboard,section:'Overview'},
  {page:'attendance',label:'My Attendance',icon:Clock3,section:'Time & Leave'},
  {page:'leave',label:'My Leave',icon:CalendarDays,section:'Time & Leave',leave:true,module:'leave'},
  {page:'payslips',label:'My Payslips',icon:Wallet,section:'Pay & Benefits',salary:true,module:'payroll'},
  {page:'expenses',label:'Expenses & Advances',icon:Receipt,section:'Pay & Benefits',module:'expenses'},
  {page:'documents',label:'Documents & Policies',icon:FileText,section:'Pay & Benefits',module:'documents'},
  {page:'announcements',label:'Noticeboard',icon:Megaphone,section:'Company',module:'announcements'},
  {page:'helpdesk',label:'HR Helpdesk',icon:LifeBuoy,section:'Company',module:'helpdesk'},
  {page:'orgchart',label:'Org Chart',icon:GitBranch,section:'Company',module:'orgchart'},
  {page:'account',label:'My Account',icon:KeyRound,section:'Account'},
  {page:'help',label:'Help & Guide',icon:BookOpen,section:'Resources'}]},
 {id:'manager',label:'Manager Workspace',description:'Team presence, leave hub, roster planner, approvals inbox and attendance review',icon:Users,visible:i=>i.user.hasEmployee&&i.user.roles.includes('manager'),nav:[
  {page:'home',label:'Team Dashboard',icon:LayoutDashboard,section:'Overview'},
  {page:'heatmap',label:'Team Heatmap',icon:LayoutGrid,section:'My Team'},
  {page:'team-attendance',label:'Team Attendance',icon:Clock3,section:'My Team'},
  {page:'team-leave',label:'Team Leave',icon:CalendarDays,section:'My Team',leave:true,module:'leave'},
  {page:'roster',label:'Team Roster',icon:CalendarRange,section:'My Team',module:'shifts'},
  {page:'team-expenses',label:'Team Expenses',icon:Receipt,section:'My Team',module:'expenses'},
  {page:'approvals',label:'Approvals',icon:ListChecks,section:'My Team'},
  {page:'orgchart',label:'Org Chart',icon:GitBranch,section:'My Team',module:'orgchart'},
  {page:'help',label:'Help & Guide',icon:BookOpen,section:'Resources'}]},
 {id:'site',label:'Site Workspace',description:'Site-scoped people, attendance, sign-offs and leave records',icon:Building2,visible:i=>Object.values(i.user.sitePermissions||{}).some(v=>v.length>0),nav:[
  {page:'home',label:'Site Overview',icon:LayoutDashboard,section:'Overview'},
  {page:'people',label:'People',icon:Users,section:'People & Time',siteNeeds:['people.read']},
  {page:'attendance',label:'Attendance & Rosters',icon:Clock3,section:'People & Time',siteNeeds:['attendance.read']},
  {page:'leave',label:'Leave Requests',icon:CalendarDays,section:'People & Time',siteNeeds:['leave.read'],leave:true,module:'leave'},
  {page:'payroll',label:'Payroll & Sign-off',icon:FileCheck2,section:'Operations',siteNeeds:['payroll.read'],anyModule:['period_close','payroll']},
  {page:'help',label:'Help & Guide',icon:BookOpen,section:'Resources'}]},
 {id:'hr',label:'HR Workspace',description:'Employee directory, onboarding, policies, offboarding, organization setup and payroll closing',icon:UserCog,visible:i=>['people.write','org.write','access.employees'].some(p=>i.user.permissions.includes(p)),nav:[
  {page:'home',label:'HR Dashboard',icon:LayoutDashboard,section:'Overview'},
  {page:'analytics',label:'Workforce Analytics',icon:BarChart3,section:'Overview',needs:['attendance.read','people.read'],module:'analytics'},
  {page:'people',label:'Employee Directory',icon:Users,section:'People',needs:['people.read']},
  {page:'policies',label:'Policies & Onboarding',icon:ClipboardCheck,section:'People',needs:['people.read','org.read']},
  {page:'offboarding',label:'Offboarding & Exits',icon:UserMinus,section:'People',needs:['people.read','payroll.read']},
  {page:'access',label:'Accounts & Reporting',icon:KeyRound,section:'People',needs:['access.employees']},
  {page:'assets',label:'IT & Physical Assets',icon:Laptop,section:'People',needs:['people.read'],module:'assets'},
  {page:'contractors',label:'Contract Workforce',icon:HardHat,section:'People',needs:['people.read']},
  {page:'organization',label:'Organization Setup',icon:Building2,section:'Organization',needs:['org.read']},
  {page:'custom-fields',label:'Employee Custom Fields',icon:SlidersHorizontal,section:'Organization',needs:['org.write','people.write','company.configure']},
  {page:'imports',label:'Bulk CSV Import',icon:FileSpreadsheet,section:'Organization',needs:['people.write','leave.admin','payroll.prepare']},
  {page:'orgchart',label:'Org Chart',icon:GitBranch,section:'Organization',needs:['org.read','people.read'],module:'orgchart'},
  {page:'announcements',label:'Announcements',icon:Megaphone,section:'Organization',needs:['people.write','org.write'],module:'announcements'},
  {page:'helpdesk',label:'HR Helpdesk',icon:LifeBuoy,section:'Organization',needs:['people.read'],module:'helpdesk'},
  {page:'leave',label:'Leave Management',icon:CalendarDays,section:'Leave & Payroll',needs:['leave.read'],leave:true,module:'leave'},
  {page:'payroll',label:'Payroll & Closing',icon:FileCheck2,section:'Leave & Payroll',needs:['payroll.read'],anyModule:['period_close','payroll']},
  {page:'expenses',label:'Expenses & Loans',icon:Receipt,section:'Leave & Payroll',needs:['payroll.read','people.read'],module:'expenses'},
  {page:'help',label:'Help & Guide',icon:BookOpen,section:'Resources'}]},
 {id:'ops',label:'Attendance Admin',description:'Attendance outcomes, heatmaps, shifts & rosters, leave processing and payroll handoff preparation',icon:Activity,visible:i=>['attendance.write','payroll.prepare'].some(p=>i.user.permissions.includes(p)),nav:[
  {page:'home',label:'Operations Centre',icon:LayoutDashboard,section:'Overview'},
  {page:'analytics',label:'Workforce Analytics',icon:BarChart3,section:'Overview',needs:['attendance.read'],module:'analytics'},
  {page:'attendance',label:'Attendance',icon:Clock3,section:'Time & Scheduling',needs:['attendance.read']},
  {page:'heatmap',label:'Attendance Heatmap',icon:LayoutGrid,section:'Time & Scheduling',needs:['attendance.read']},
  {page:'shifts',label:'Shifts & Rosters',icon:CalendarRange,section:'Time & Scheduling',needs:['attendance.read'],module:'shifts'},
  {page:'qr-kiosk',label:'Rotating QR Gate Kiosk',icon:QrCode,section:'Time & Scheduling',needs:['attendance.write'],module:'qr_kiosk'},
  {page:'contractors',label:'Contract Workforce',icon:HardHat,section:'Time & Scheduling',needs:['attendance.read']},
  {page:'imports',label:'Bulk CSV Import',icon:FileSpreadsheet,section:'Time & Scheduling',needs:['attendance.write','leave.admin','payroll.prepare']},
  {page:'leave',label:'Leave Management',icon:CalendarDays,section:'Time & Scheduling',needs:['leave.read'],leave:true,module:'leave'},
  {page:'payroll',label:'Payroll & Closing',icon:FileCheck2,section:'Payroll',needs:['payroll.read'],anyModule:['period_close','payroll']},
  {page:'help',label:'Help & Guide',icon:BookOpen,section:'Resources'}]},
 {id:'system',label:'System Administration',description:'Platform health, biometric devices, site kiosks, modules, security & access, workflows, branding and audit logs',icon:ServerCog,visible:i=>['system.read','access.admins','company.configure','devices.manage','kiosk.manage'].some(p=>i.user.permissions.includes(p)),nav:[
  {page:'home',label:'System Health',icon:Gauge,section:'Governance',needs:['system.read']},
  {page:'devices',label:'Biometric Devices',icon:Fingerprint,section:'Hardware & Terminals',needs:['devices.manage'],module:'devices'},
  {page:'kiosk',label:'Site Kiosk & Field Check-In',icon:TabletSmartphone,section:'Hardware & Terminals',needs:['kiosk.manage','devices.manage'],module:'devices'},
  {page:'qr-kiosk',label:'Rotating QR Gate Kiosk',icon:QrCode,section:'Hardware & Terminals',needs:['kiosk.manage','devices.manage'],module:'qr_kiosk'},
  {page:'imports',label:'Bulk CSV Import',icon:FileSpreadsheet,section:'Hardware & Terminals',needs:['devices.manage'],module:'devices'},
  {page:'modules',label:'Application Modules',icon:Blocks,section:'Platform Setup',needs:['company.configure','system.read']},
  {page:'database',label:'Database & Backups',icon:Database,section:'Platform Setup',needs:['system.read']},
  {page:'integrations',label:'Integrations & SFTP',icon:Cable,section:'Platform Setup',needs:['company.configure','system.read']},
  {page:'custom-fields',label:'Custom Fields',icon:SlidersHorizontal,section:'Platform Setup',needs:['company.configure','org.write','system.read']},
  {page:'security',label:'Security & Access',icon:Lock,section:'Governance',needs:['access.admins','system.read']},
  {page:'admins',label:'Administrator Roles',icon:ShieldCheck,section:'Governance',needs:['access.admins']},
  {page:'workflows',label:'Workflows & SLAs',icon:GitPullRequest,section:'Platform Setup',needs:['company.configure','system.read','access.admins']},
  {page:'alerts',label:'Alerts & Webhooks',icon:Bell,section:'Platform Setup',needs:['system.read','company.configure'],module:'alerts'},
  {page:'defaults',label:'Branding & Defaults',icon:Palette,section:'Platform Setup',needs:['company.configure','access.admins']},
  {page:'audit',label:'Security Audit Trail',icon:ListChecks,section:'Governance',needs:['system.read','access.admins']},
  {page:'help',label:'Help & Guide',icon:BookOpen,section:'Resources'}]}
];
export function isModuleEnabled(features:Identity['features']|undefined,mod:keyof ModuleFlags):boolean{
  if(mod==='leave')return features?.leave!==false&&features?.modules?.leave!==false;
  const val=features?.modules?.[mod];
  if(typeof val==='boolean')return val;
  return mod!=='assets'&&mod!=='qr_kiosk'&&mod!=='hris_sync'&&mod!=='sso_saml'&&mod!=='ess_i18n';
}
export function workspacesFor(identity:Identity):Workspace[]{
 const has=(n?:string[])=>!n||n.some(p=>identity.user.permissions.includes(p));
 const hasSite=(n?:string[])=>!n||n.some(p=>identity.user.permissions.includes(p)||(identity.user.sitePermissions?.[p]?.length||0)>0);
 const salaryOn=isModuleEnabled(identity.features,'payroll')&&['basic','full'].includes(identity.features?.payrollMode);
 return all.filter(w=>w.visible(identity)).map(({visible:_v,...w})=>({
  ...w,
  nav:w.nav
   .filter(n=>has(n.needs)&&hasSite(n.siteNeeds)&&(!n.leave||isModuleEnabled(identity.features,'leave'))&&(!n.module||isModuleEnabled(identity.features,n.module))&&(!n.anyModule||n.anyModule.some(m=>isModuleEnabled(identity.features,m)))&&(!n.salary||salaryOn))
   .map(n=>n.page==='payroll'&&(w.id==='hr'||w.id==='ops')?{...n,label:salaryOn?'Payroll & Closing':'Attendance Closing'}:n)
 })).filter(w=>w.nav.length).map(w=>identity.user.hasEmployee?w:{
  ...w,nav:[...w.nav,{page:'account',label:'My Account',icon:KeyRound,section:'Account'}]
 });
}
export function defaultWorkspace(list:Workspace[],preferred?:string):WorkspaceId{return (list.find(w=>w.id===preferred)||list.find(w=>w.id==='my')||list[0]).id}
const roleNames:Record<string,string>={hr_admin:'HR Admin',attendance_admin:'Attendance Admin',system_admin:'System Admin',manager:'Manager'};
export const roleLabel=(identity:Identity)=>[...identity.user.roles.filter(r=>roleNames[r]).map(r=>roleNames[r]),Object.values(identity.user.sitePermissions||{}).some(v=>v.length)?'Site access':null,identity.user.hasEmployee?'Employee':null].filter(Boolean).join(' · ')||'User';
export const can=(identity:Identity,p:string)=>identity.user.permissions.includes(p);
