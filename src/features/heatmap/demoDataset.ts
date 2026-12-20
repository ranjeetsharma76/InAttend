import {pad} from '../../lib/time';
import type {DailyCoverage,HeatmapCell,HeatmapDay,HeatmapPayload,HeatmapRow,OrgRollupRow} from './types';

// Deterministic 48-employee enterprise showcase dataset (3 L1 leads, 6 L2 leads, 39 L3 ICs)
// so reviewers can explore full-scale tree collapse, depth zoom, exceptions, and live drill-down.
export function buildEnterprise48Dataset(month='2026-12'):HeatmapPayload{
  const [y,m]=month.split('-').map(Number);
  const count=new Date(Date.UTC(y,m,0)).getUTCDate();
  const days:HeatmapDay[]=[];
  for(let d=1;d<=count;d++){
    const dt=new Date(Date.UTC(y,m-1,d));
    const date=`${y}-${pad(m)}-${pad(d)}`;
    days.push({day:d,date,dow:dt.getUTCDay(),weekday:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dt.getUTCDay()]});
  }
  const shifts=[
    {id:'sh-gen',code:'GEN',name:'General',start_time:'09:00',end_time:'18:00'},
    {id:'sh-morn',code:'SH-A',name:'Shift A',start_time:'06:00',end_time:'14:30'},
    {id:'sh-eve',code:'SH-B',name:'Shift B',start_time:'14:00',end_time:'22:30'},
  ];
  const depts=[
    {id:'dept-eng',code:'ENG',name:'Engineering'},
    {id:'dept-ops',code:'OPS',name:'Site Operations'},
    {id:'dept-log',code:'LOG',name:'Logistics & Supply'},
  ];
  const sites=[
    {id:'site-blr',code:'BLR-HQ',name:'Bengaluru Head Office'},
    {id:'site-pun',code:'PUN-OPS',name:'Pune Operations Hub'},
  ];

  const l1Specs=[
    {id:'e-l1-1',num:'EMP-001',name:'Priya Singh',role:'Engineering Lead',dept:depts[0],site:sites[0],shift:shifts[0],l2:[
      {id:'e-l2-1',num:'EMP-011',name:'Rahul Mehta',role:'Senior Dev',ics:['Ananya Sharma|QA Engineer','Aarav Patel|Frontend Dev','Sneha Iyer|Backend Dev','Karthik Raman|DevOps Eng','Divya Nair|QA Automation','Rohan Joshi|UI Engineer','Nikhil Verma|Platform Eng']},
      {id:'e-l2-2',num:'EMP-012',name:'Amit Kumar',role:'Team Lead',ics:['Pooja Deshmukh|Backend Dev','Siddharth Rao|API Engineer','Tanvi Kulkarni|Mobile Dev','Varun Shetty|SRE Engineer','Megha Bansal|Data Engineer','Kunal Shah|Full-Stack Dev']},
    ]},
    {id:'e-l1-2',num:'EMP-002',name:'Vikram Rao',role:'Operations Lead',dept:depts[1],site:sites[1],shift:shifts[1],l2:[
      {id:'e-l2-3',num:'EMP-021',name:'Neha Patel',role:'Shift Supervisor',ics:['Harish Gowda|Plant Operator','Deepak Yadav|Maintenance Tech','Swati Mishra|Quality Inspector','Manoj Tiwari|Safety Officer','Ritu Agarwal|Line Coordinator','Prakash Reddy|Control Room Eng','Kiran Patil|Process Tech']},
      {id:'e-l2-4',num:'EMP-022',name:'Suresh Menon',role:'Floor Lead',ics:['Ajay Chauhan|Assembly Tech','Lakshmi Pillai|QA Inspector','Gaurav Saxena|Utility Eng','Bhavna Kapoor|Shift Planner','Nitin More|Machine Operator','Shreya Bose|Compliance Spec']},
    ]},
    {id:'e-l1-3',num:'EMP-003',name:'Rohit Sharma',role:'Logistics Lead',dept:depts[2],site:sites[0],shift:shifts[2],l2:[
      {id:'e-l2-5',num:'EMP-031',name:'Kavita Krishnan',role:'Dispatch Lead',ics:['Arjun Malhotra|Fleet Coordinator','Pankaj Verma|Warehouse Exec','Nandini Rao|Inventory Analyst','Vivek Pandey|Dispatch Officer','Isha Gupta|Supply Planner','Tarun Khanna|Dock Supervisor','Anjali Das|Vendor Coord']},
      {id:'e-l2-6',num:'EMP-032',name:'Rajiv Sengupta',role:'Supply Lead',ics:['Mohit Jain|Procurement Exec','Sonal Bhatt|Stores Keeper','Hemant Dubey|Material Handler','Pallavi Joshi|Customs Coord','Yashwant Kumar|Route Planner','Rekha Chawla|Audit Clerk']},
    ]},
  ];

  const hash=(s:string)=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return Math.abs(h)};

  const flatSpecs:{id:string;num:string;name:string;role:string;dept:typeof depts[0];site:typeof sites[0];shift:typeof shifts[0];parentId:string|null;depth:number;descendants:string[]}[]=[];
  let seq=88;
  for(const l1 of l1Specs){
    const l1Desc:string[]=[];
    const l1Entry={id:l1.id,num:l1.num,name:l1.name,role:l1.role,dept:l1.dept,site:l1.site,shift:l1.shift,parentId:null,depth:1,descendants:l1Desc};
    flatSpecs.push(l1Entry);
    for(const l2 of l1.l2){
      const l2Desc:string[]=[];
      l1Desc.push(l2.id);
      const l2Entry={id:l2.id,num:l2.num,name:l2.name,role:l2.role,dept:l1.dept,site:l1.site,shift:l1.shift,parentId:l1.id,depth:2,descendants:l2Desc};
      flatSpecs.push(l2Entry);
      for(const ic of l2.ics){
        const [name,role]=ic.split('|');
        const id=`e-l3-${seq}`;
        const num=`EMP-${String(seq++).padStart(3,'0')}`;
        l2Desc.push(id);
        l1Desc.push(id);
        flatSpecs.push({id,num,name,role,dept:l1.dept,site:l1.site,shift:l1.shift,parentId:l2.id,depth:3,descendants:[]});
      }
    }
  }

  const rows:HeatmapRow[]=flatSpecs.map(sp=>{
    const cells:Record<string,HeatmapCell>={};
    let present=0,late=0,absent=0,leave=0,missingPunch=0,workingDays=0,workedTotal=0;
    for(const d of days){
      const isWO=d.dow===0||d.dow===6;
      const isHoliday=m===12&&d.day===25;
      let code:HeatmapCell['code']='P';
      let firstIn:string|null='08:57 AM';
      let lastOut:string|null='06:04 PM';
      let workedMinutes=547;
      let lateMinutes=0;
      let exception:string|null=null;

      if(isHoliday){
        code='H';firstIn=null;lastOut=null;workedMinutes=0;exception='Christmas Day';
      }else if(isWO){
        code='WO';firstIn=null;lastOut=null;workedMinutes=0;
      }else{
        workingDays++;
        const r=hash(`${sp.id}:${d.date}`)%100;
        if(sp.name==='Ananya Sharma'&&d.day===10){
          code='LT';firstIn='09:28 AM';lastOut='06:05 PM';workedMinutes=517;lateMinutes=28;exception='Late Arrival — 28 mins';late++;workedTotal+=workedMinutes;
        }else if(sp.name==='Sneha Iyer'&&(d.day===2||d.day===3)){
          code='L';firstIn=null;lastOut=null;workedMinutes=0;exception='Casual Leave (Approved)';leave++;
        }else if(r<5){
          code='LT';lateMinutes=18+(r*6);firstIn=`09:${pad(18+r*6)} AM`;lastOut='06:12 PM';workedMinutes=530-lateMinutes;exception=`Late Arrival — ${lateMinutes} mins`;late++;workedTotal+=workedMinutes;
        }else if(r===6){
          code='A';firstIn=null;lastOut=null;workedMinutes=0;exception='No punch recorded on working day';absent++;
        }else if(r===7||r===8){
          code='L';firstIn=null;lastOut=null;workedMinutes=0;exception='Approved Leave';leave++;
        }else if(r===9){
          code='MP';firstIn='09:04 AM';lastOut=null;workedMinutes=0;exception='Missing OUT punch';missingPunch++;
        }else{
          code='P';const minIn=52+((r%8));firstIn=minIn<60?`08:${pad(minIn)} AM`:`09:0${minIn-60} AM`;lastOut=`06:${pad(2+(r%25))} PM`;workedMinutes=530+(r%25);present++;workedTotal+=workedMinutes;
        }
      }
      cells[d.date]={
        date:d.date,code,firstIn,lastOut,workedMinutes,lateMinutes,
        shiftName:`${sp.shift.name} ${sp.shift.start_time}–${sp.shift.end_time}`,
        scheduledStart:sp.shift.start_time,exception,
      };
    }
    const denom=Math.max(1,workingDays);
    const presentPct=Math.round(((present+late)/denom)*100);
    return {
      employeeId:sp.id,employeeNumber:sp.num,displayName:sp.name,designationName:sp.role,
      departmentId:sp.dept.id,departmentName:sp.dept.name,siteId:sp.site.id,siteName:sp.site.name,
      shiftMasterId:sp.shift.id,shiftName:`${sp.shift.name} ${sp.shift.start_time}–${sp.shift.end_time}`,
      parentId:sp.parentId,depth:sp.depth,descendantIds:sp.descendants,teamRollup:null,
      summary:{presentPct,present,late,absent,leave,missingPunch,workedMinutes:workedTotal,hasExceptions:late>0||absent>0||missingPunch>0},
      cells,
    };
  });

  const byId=new Map(rows.map(r=>[r.employeeId,r]));
  for(const r of rows){
    if(r.descendantIds.length){
      const subs=r.descendantIds.map(id=>byId.get(id)).filter(Boolean) as HeatmapRow[];
      const avg=Math.round(subs.reduce((s,x)=>s+x.summary.presentPct,0)/Math.max(1,subs.length));
      r.teamRollup={teamCount:r.descendantIds.length,presentPct:avg};
    }
  }

  const dailyCoverage:DailyCoverage[]=days.map(d=>{
    const isWO=d.dow===0||d.dow===6;
    const isHoliday=m===12&&d.day===25;
    let present=0;
    for(const r of rows){const c=r.cells[d.date]?.code;if(c==='P'||c==='LT'||c==='MP')present++}
    return {date:d.date,present,total:rows.length,pct:Math.round((present/rows.length)*100),isWeeklyOff:isWO,isHoliday};
  });

  const orgRollup:OrgRollupRow[]=depts.map(dp=>{
    const grp=rows.filter(r=>r.departmentId===dp.id);
    const daily:OrgRollupRow['daily']={};
    let sum=0,cnt=0;
    for(const d of days){
      const isWO=d.dow===0||d.dow===6;
      const isHoliday=m===12&&d.day===25;
      let p=0;
      for(const r of grp){const c=r.cells[d.date]?.code;if(c==='P'||c==='LT'||c==='MP')p++}
      const pct=grp.length?Math.round((p/grp.length)*100):0;
      daily[d.date]={present:p,total:grp.length,pct,isWeeklyOff:isWO,isHoliday};
      if(!isWO&&!isHoliday){sum+=pct;cnt++}
    }
    return {id:dp.id,name:dp.name,headcount:grp.length,avgPresentPct:cnt?Math.round(sum/cnt):100,daily};
  });

  return {
    month,scope:'extended',maxDepth:3,totalScoped:rows.length,filteredCount:rows.length,
    updatedAt:new Date().toISOString(),days,rows,dailyCoverage,orgRollup,
    filters:{sites,departments:depts,shiftMasters:shifts},
  };
}
