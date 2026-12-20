export type ScopeKey='direct'|'extended'|'department'|'site_shift'|'org_rollup';
export type DepthLimit=1|2|4;
export type DayWindowMode='15d'|'full';
export type FifteenHalf='first'|'second';

export interface HeatmapDay{
  day:number;
  date:string;
  dow:number;
  weekday:string;
}

export interface HeatmapCell{
  date:string;
  code:'P'|'LT'|'A'|'MP'|'L'|'H'|'WO'|'—';
  firstIn:string|null;
  lastOut:string|null;
  workedMinutes:number;
  lateMinutes:number;
  shiftName:string;
  scheduledStart:string;
  exception:string|null;
  regularizationId?:string|null;
  regularizationStatus?:string|null;
}

export interface HeatmapRow{
  employeeId:string;
  employeeNumber:string;
  displayName:string;
  designationName:string;
  departmentId:string|null;
  departmentName:string;
  siteId:string|null;
  siteName:string;
  shiftMasterId:string|null;
  shiftName:string;
  parentId:string|null;
  depth:number;
  descendantIds:string[];
  teamRollup:{teamCount:number;presentPct:number}|null;
  summary:{
    presentPct:number;
    present:number;
    late:number;
    absent:number;
    leave:number;
    missingPunch:number;
    workedMinutes:number;
    hasExceptions:boolean;
  };
  cells:Record<string,HeatmapCell>;
}

export interface DailyCoverage{
  date:string;
  present:number;
  total:number;
  pct:number;
  isWeeklyOff:boolean;
  isHoliday:boolean;
}

export interface OrgRollupRow{
  id:string;
  name:string;
  headcount:number;
  avgPresentPct:number;
  daily:Record<string,{present:number;total:number;pct:number;isWeeklyOff:boolean;isHoliday:boolean;isFuture?:boolean}>;
}

export interface HeatmapPayload{
  month:string;
  scope:ScopeKey;
  maxDepth:number;
  totalScoped:number;
  total?:number;
  page?:number;
  pageSize?:number;
  summaryScope?:'page'|'filtered';
  filteredCount:number;
  updatedAt:string;
  days:HeatmapDay[];
  rows:HeatmapRow[];
  dailyCoverage:DailyCoverage[];
  orgRollup:OrgRollupRow[];
  filters:{
    sites:{id:string;code:string;name:string}[];
    departments:{id:string;code:string;name:string}[];
    shiftMasters:{id:string;code:string;name:string;start_time:string;end_time:string}[];
    customFields?:{slotKey:string;label:string;dataType:string;options:string[]}[];
  };
}

export const CELL_STYLES:Record<HeatmapCell['code'],{bg:string;color:string;border:string;label:string}>={
  P:{bg:'#DCFCE7',color:'#15803D',border:'#BBF7D0',label:'Present'},
  LT:{bg:'#FEF3C7',color:'#B45309',border:'#FDE68A',label:'Late Arrival'},
  MP:{bg:'#FFEDD5',color:'#C2410C',border:'#FED7AA',label:'Missing Punch'},
  A:{bg:'#FFE4E6',color:'#BE123C',border:'#FECDD3',label:'Absent'},
  L:{bg:'#DBEAFE',color:'#1D4ED8',border:'#BFDBFE',label:'Approved Leave'},
  H:{bg:'#EDE9FE',color:'#6D28D9',border:'#DDD6FE',label:'Company Holiday'},
  WO:{bg:'#F1F5F9',color:'#475569',border:'#CBD5E1',label:'Weekly Off'},
  '—':{bg:'#F8FAFC',color:'#94A3B8',border:'#E2E8F0',label:'Upcoming'},
};

export function lineMeta(depth:number):{rail:string;badgeBg:string;badgeFg:string;label:string;indent:number}{
  if(depth===1)return {rail:'#0F172A',badgeBg:'#0F172A',badgeFg:'#FFFFFF',label:'L1',indent:0};
  if(depth===2)return {rail:'#0D9488',badgeBg:'#0D9488',badgeFg:'#FFFFFF',label:'L2',indent:16};
  if(depth===3)return {rail:'#6366F1',badgeBg:'#6366F1',badgeFg:'#FFFFFF',label:'L3',indent:32};
  return {rail:'#64748B',badgeBg:'#64748B',badgeFg:'#FFFFFF',label:'L4+',indent:44};
}
