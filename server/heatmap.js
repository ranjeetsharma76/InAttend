import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import {prepareFilteredPages} from './modules/heatmap/batchedExceptions.js';
import {employeeWeeklyOffMatrix} from './modules/onboarding/siteWeeklyOff.js';
import { randomUUID } from 'node:crypto';
import {once} from 'node:events';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from './database.js';
import { summarizePunches } from './domain/attendance.js';
import { siteDay } from './domain/site-time.js';
import { getEffectiveManagerEmployeeIds } from './security-governance.js';
import { CF_SLOTS, maskSensitiveValue, parseSelectOptions } from '../shared/imports/customFieldValidator.js';
import { isManagerWorkspaceScope, loadCompanyCustomFieldDefs } from './modules/customFields/employeeCustomFieldsHelper.js';
import { localPartsInZone } from '../shared/attendance/punchCalculator.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const monthRe = /^\d{4}-\d{2}$/;
const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;


function monthDays(ym) {
  const [y, m] = ym.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = [];
  for (let d = 1; d <= count; d++) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    days.push({
      day: d,
      date,
      dow: dt.getUTCDay(),
      weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()],
    });
  }
  return days;
}

const timeFormatters=new Map();
function formatter(tz,kind){
  const zone=tz||DEFAULT_TIME_ZONE,key=`${kind}|${zone}`;
  if(!timeFormatters.has(key)){
    if(timeFormatters.size>=512)timeFormatters.clear();
    timeFormatters.set(key,new Intl.DateTimeFormat(kind==='display'?'en-IN':'en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:kind==='display'}));
  }
  return timeFormatters.get(key);
}
function localTimeHHMM(iso, tz) {
  if (!iso) return null;
  try {
    return formatter(tz,'display').format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

function localMinutesOfDay(iso, tz) {
  if (!iso) return null;
  try {
    const parts = formatter(tz,'minutes').formatToParts(new Date(iso));
    const h = Number(parts.find(p => p.type === 'hour')?.value || 0);
    const m = Number(parts.find(p => p.type === 'minute')?.value || 0);
    return h * 60 + m;
  } catch {
    return null;
  }
}

function parseHHMM(str) {
  if (!str || !/^\d{2}:\d{2}/.test(str)) return 9 * 60;
  const [h, m] = str.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Resolves a multi-level reporting hierarchy (L1..L4+) using iterative traversal with
 * explicit cycle detection so malformed reporting lines never loop infinitely.
 */
// The heatmap treats both on-time and late attendance as attended days.
export function heatmapPresentPercent(present, late, workingDays) {
  const attended = present + late;
  const denom = Math.max(1, workingDays);
  return workingDays ? Math.round((attended / denom) * 100) : 100;
}

export function buildReportingTree(lines, rootManagerIds, maxDepth = 4, sortKeyFn = null) {
  const childrenByMgr = new Map();
  for (const l of lines) {
    if (!childrenByMgr.has(l.manager_employee_id)) childrenByMgr.set(l.manager_employee_id, []);
    childrenByMgr.get(l.manager_employee_id).push(l.employee_id);
  }

  const visited = new Set(rootManagerIds);
  const nodes = [];
  const nodeById = new Map();

  function walk(parentId, depth) {
    if (depth > maxDepth) return [];
    const kids = (childrenByMgr.get(parentId) || []).slice();
    if (sortKeyFn) kids.sort(sortKeyFn);
    const collected = [];
    for (const empId of kids) {
      if (visited.has(empId)) continue; // Cycle guard
      visited.add(empId);
      const node = {
        employeeId: empId,
        parentId: depth === 1 ? null : parentId,
        depth,
        descendantIds: [],
      };
      nodes.push(node);
      nodeById.set(empId, node);
      const subIds = walk(empId, depth + 1);
      node.descendantIds = subIds;
      collected.push(empId, ...subIds);
    }
    return collected;
  }

  for (const rootId of rootManagerIds) {
    walk(rootId, 1);
  }
  return { nodes, nodeById };
}

export function registerExtendedHeatmap(app, { db, auth, wrap, audit }) {
  async function resolveLinkedEmployee(q, user) {
    const rows = await q(
      "SELECT e.id, e.employee_number, e.display_name FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status='Active'",
      [user.id, user.company_id]
    );
    return rows[0] || null;
  }

  async function computeHeatmapDataset(q, user, queryParams) {
    const c = user.company_id;
    const scope = queryParams.scope || 'extended';
    const month = queryParams.month || new Date().toISOString().slice(0, 7);
    const maxDepth = Math.max(1, Math.min(4, Number(queryParams.maxDepth) || 3));
    const exceptionsOnly = queryParams.exceptionsOnly === '1' || queryParams.exceptionsOnly === 'true';
    const search = String(queryParams.q || '').trim().toLowerCase();
    const shiftFilter = String(queryParams.shiftMasterId || '').trim();
    let deptFilter = String(queryParams.departmentId || '').trim();
    const siteFilter = String(queryParams.siteId || '').trim();
    const cfSlotFilter = String(queryParams.cfSlot || '').trim();
    const cfValFilter = String(queryParams.cfValue || '').trim();
    const managerScoped = isManagerWorkspaceScope(user, queryParams);

    const isManager = user.roles.includes('manager');
    const managerWorkspace = String(queryParams.workspace || '').toLowerCase() === 'manager';
    const isAdmin = user.permissions.includes('attendance.read') && !managerWorkspace;
    const siteReadScope = isAdmin||isManager ? [] : (user.sitePermissions?.['attendance.read'] || []);
    if (!isAdmin && !isManager && !siteReadScope.length) {
      throw fail('Not authorized to view team attendance heatmap.', 403);
    }

    const days = monthDays(month);
    const fromDate = days[0].date;
    const toDate = days[days.length - 1].date;
    const todayIso = new Date().toISOString().slice(0, 10);
    const sharedRef=queryParams._sharedRef||null;
    const me = sharedRef&&'me' in sharedRef ? sharedRef.me : await resolveLinkedEmployee(q, user);
    if(sharedRef&&!('me' in sharedRef))sharedRef.me=me;
    const rootManagerIds=sharedRef&&'rootManagerIds' in sharedRef ? sharedRef.rootManagerIds : (me?await getEffectiveManagerEmployeeIds(q,c,me.id):[]);
    if(sharedRef&&!('rootManagerIds' in sharedRef))sharedRef.rootManagerIds=rootManagerIds;
    if(scope==='department'&&!deptFilter&&me){
      const own=await q('SELECT department_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY effective_from DESC,id DESC LIMIT 1',[c,me.id,toDate,fromDate]);
      deptFilter=own[0]?.department_id||'';
    }

    // Flat, unfiltered organization pages can be selected before loading evidence.
    // Hierarchical and computed filters retain the existing full-scope calculation.
    const flatScope=['org_rollup','site_shift','department'].includes(scope);
    const treeScope=['direct','extended'].includes(scope)&&rootManagerIds.length>0;
    const managerTreeScope=isManager&&!isAdmin&&rootManagerIds.length>0&&(flatScope||treeScope);
    const sitePaged=siteReadScope.length>0&&(flatScope||treeScope);
    const adminHierarchy=isAdmin&&!rootManagerIds.length&&['direct','extended'].includes(scope);
    // A manager without a linked reporting root has an empty authorized tree.
    // Select that empty scope in SQL instead of loading company-wide candidates.
    const emptyManagerScope=isManager&&!isAdmin&&!rootManagerIds.length;
    const emptyTreeScope=!isAdmin&&!rootManagerIds.length&&['direct','extended'].includes(scope);
    const sqlFlatSearch = Boolean(flatScope && search && !shiftFilter && !(cfSlotFilter&&cfValFilter) && !exceptionsOnly && !queryParams.exportAll && !queryParams._metadataOnly);
    const sqlPaged = (isAdmin&&flatScope || treeScope || managerTreeScope || sitePaged || emptyManagerScope || emptyTreeScope || adminHierarchy) && !queryParams.exportAll &&
      (!search || sqlFlatSearch) && !shiftFilter && !(cfSlotFilter&&cfValFilter) && !exceptionsOnly;
    let sqlTotal = null, pageIds = null;
    if (sqlPaged) {
      // Materialize company employment sets once instead of executing an
      // unindexed correlated employment scan for every employee.
      let predicate="e.company_id=? AND e.status='Active' AND (e.id NOT IN (SELECT em.employee_id FROM employments em WHERE em.company_id=?) OR e.id IN (SELECT em.employee_id FROM employments em WHERE em.company_id=? AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?)))";
      const args=[c,c,c,toDate,fromDate];
      if(emptyManagerScope||emptyTreeScope)predicate+=' AND 1=0';
      if(adminHierarchy){
        const depth=scope==='direct'?1:maxDepth;
        const root="root.company_id=e.company_id AND root.status='Active' AND NOT EXISTS (SELECT 1 FROM reporting_lines child WHERE child.company_id=root.company_id AND child.employee_id=root.id)";
        const branches=[`SELECT root.id FROM employees root WHERE ${root}`];
        for(let level=1;level<depth;level++){
          let sql=`SELECT r${level}.employee_id FROM employees root JOIN reporting_lines r1 ON r1.company_id=root.company_id AND r1.manager_employee_id=root.id`;
          for(let i=2;i<=level;i++)sql+=` JOIN reporting_lines r${i} ON r${i}.company_id=root.company_id AND r${i}.manager_employee_id=r${i-1}.employee_id`;
          branches.push(sql+` WHERE ${root}`);
        }
        predicate+=` AND e.id IN (${branches.join(' UNION ')})`;
      }
      if(treeScope||managerTreeScope){
        // These IDs come from server-side account/delegation records, never query
        // parameters. Validate them before embedding to avoid SQL Server's bind limit.
        if(rootManagerIds.length>5000)throw fail('Too many reporting roots; narrow the heatmap scope.',422);
        if(rootManagerIds.some(id=>!/^[-a-f0-9]{36}$/i.test(id)))throw fail('Invalid reporting root.',422);
        const depth=scope==='direct'?1:scope==='extended'?maxDepth:4,marks=rootManagerIds.map(id=>`'${id}'`).join(','),branches=[];
        for(let level=1;level<=depth;level++){
          let branch='SELECT r'+level+'.employee_id FROM reporting_lines r1';
          for(let i=2;i<=level;i++)branch+=` JOIN reporting_lines r${i} ON r${i}.company_id=r1.company_id AND r${i}.manager_employee_id=r${i-1}.employee_id`;
          branch+=` WHERE r1.company_id=? AND r1.manager_employee_id IN (${marks})`;
          branches.push(branch);args.push(c);
        }
        predicate+=` AND e.id IN (${branches.join(' UNION ')}) AND e.id NOT IN (${marks})`;
      }
      if(siteFilter||deptFilter||sitePaged){
        predicate+=" AND EXISTS (SELECT 1 FROM employee_assignments a WHERE a.company_id=e.company_id AND a.employee_id=e.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND NOT EXISTS (SELECT 1 FROM employee_assignments later WHERE later.company_id=a.company_id AND later.employee_id=a.employee_id AND later.effective_from<=? AND (later.effective_to IS NULL OR later.effective_to>=?) AND (later.effective_from>a.effective_from OR (later.effective_from=a.effective_from AND later.id>a.id)))";
        args.push(toDate,fromDate,toDate,fromDate);
        if(siteFilter){predicate+=' AND a.site_id=?';args.push(siteFilter)}
        if(deptFilter){predicate+=' AND a.department_id=?';args.push(deptFilter)}
        if(sitePaged){
          // Authorized site IDs come from the server-side permission scope. Embedding
          // validated UUIDs avoids SQL Server's 2,100-parameter ceiling for large scopes.
          if(siteReadScope.length>5000||siteReadScope.some(id=>!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)))throw fail('Invalid or excessive authorized site scope.',422);
          predicate+=` AND a.site_id IN (${siteReadScope.map(id=>`'${id}'`).join(',')})`;
        }
        predicate+=')';
      }
      if(sqlFlatSearch){
        const like=`%${search}%`;
        const searchSql=` AND (LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ? OR EXISTS (SELECT 1 FROM employee_assignments sa LEFT JOIN sites ss ON ss.id=sa.site_id AND ss.company_id=sa.company_id LEFT JOIN org_masters sdp ON sdp.id=sa.department_id AND sdp.company_id=sa.company_id LEFT JOIN org_masters sdg ON sdg.id=sa.designation_id AND sdg.company_id=sa.company_id WHERE sa.company_id=e.company_id AND sa.employee_id=e.id AND sa.effective_from<=? AND (sa.effective_to IS NULL OR sa.effective_to>=?) AND (LOWER(COALESCE(ss.name,'')) LIKE ? OR LOWER(COALESCE(sdp.name,'')) LIKE ? OR LOWER(COALESCE(sdg.name,'')) LIKE ?)))`;
        const matched=(await q(`SELECT e.id FROM employees e WHERE ${predicate}${searchSql}`,[...args,like,like,toDate,fromDate,like,like,like])).map(r=>r.id);
        const keep=new Set(matched);
        if(matched.length){
          const lines=await q('SELECT employee_id,manager_employee_id FROM reporting_lines WHERE company_id=?',[c]);
          const parentOf=new Map(lines.map(l=>[l.employee_id,l.manager_employee_id]));
          for(const id of matched){
            let cur=parentOf.get(id),seen=new Set([id]);
            while(cur&&!seen.has(cur)){seen.add(cur);keep.add(cur);cur=parentOf.get(cur)}
          }
        }
        const expanded=[...keep];
        if(!expanded.length)predicate+=' AND 1=0';
        else if(expanded.length<=1000){predicate+=` AND e.id IN (${expanded.map(()=>'?').join(',')})`;args.push(...expanded)}
        else {predicate+=searchSql;args.push(like,like,toDate,fromDate,like,like,like)}
      }
      if(queryParams._candidateIds?.length){predicate+=` AND e.id IN (${queryParams._candidateIds.map(()=>'?').join(',')})`;args.push(...queryParams._candidateIds)}
      sqlTotal=Number.isSafeInteger(queryParams._knownTotal)&&!queryParams._candidateIds?.length?queryParams._knownTotal:Number((await q(`SELECT COUNT(*) AS n FROM employees e WHERE ${predicate}`,args))[0].n);
      const size=queryParams.pageSize||100, offset=((queryParams.page||1)-1)*size;
      pageIds=(await q(`SELECT e.id FROM employees e WHERE ${predicate} ORDER BY e.employee_number ASC, e.display_name ASC, e.id LIMIT ? OFFSET ?`,[...args,size,offset])).map(row=>row.id);
    }
    const pagePredicate=pageIds===null?'':pageIds.length?` AND e.id IN (${pageIds.map(()=>'?').join(',')})`:' AND 1=0';

    // Load reporting lines, active employees, sites, departments, shift masters, calendar, holidays & custom fields
    const allLines = sharedRef?.allLines ?? await q('SELECT employee_id, manager_employee_id FROM reporting_lines WHERE company_id=?', [c]);
    if(sharedRef&&!sharedRef.allLines)sharedRef.allLines=allLines;
    const allEmps = await q(
      `SELECT e.id, e.employee_number, e.display_name, e.email,
              ${CF_SLOTS.map(cf => `e.${cf}`).join(', ')},
              a.site_id, s.name AS site_name, s.code AS site_code,
              a.department_id, dp.name AS department_name,
              a.designation_id, dg.name AS designation_name,
              a.effective_from, a.effective_to, s.time_zone AS default_time_zone
       FROM employees e
       LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
       LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=a.company_id
       WHERE e.company_id=? AND e.status='Active'${pagePredicate}
       ORDER BY e.employee_number ASC, e.display_name ASC, e.id, a.effective_from DESC, a.id DESC`,
      [toDate, fromDate, c,...(pageIds||[])]
    );
    const sites = sharedRef?.sites ?? await q("SELECT id, code, name, time_zone FROM sites WHERE company_id=? AND status='Active' ORDER BY name", [c]);
    const departments = sharedRef?.departments ?? await q("SELECT id, code, name FROM org_masters WHERE company_id=? AND kind='department' AND status='Active' ORDER BY name", [c]);
    const shiftMasters = sharedRef?.shiftMasters ?? await q("SELECT id, code, name, start_time, end_time, grace_minutes, overnight FROM shift_masters WHERE company_id=? AND status='Active' ORDER BY name", [c]);
    const calRows = sharedRef?.calRows ?? await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?', [c]);
    const holidays = sharedRef?.holidays ?? await q('SELECT holiday_date, name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?', [c, fromDate, toDate]);
    const cfDefs = sharedRef?.cfDefs ?? await loadCompanyCustomFieldDefs(q, c);
    if(sharedRef&&!sharedRef.sites){sharedRef.sites=sites;sharedRef.departments=departments;sharedRef.shiftMasters=shiftMasters;sharedRef.calRows=calRows;sharedRef.holidays=holidays;sharedRef.cfDefs=cfDefs;}

    // Deduplicate employees keeping latest effective assignment in range
    const empById = new Map();
    for (const row of allEmps) {
      if (!empById.has(row.id)) empById.set(row.id, row);
    }
    const compareEmpIds = (idA, idB) => {
      const ea = empById.get(idA), eb = empById.get(idB);
      const na = String(ea?.employee_number || ''), nb = String(eb?.employee_number || '');
      const numCmp = na.localeCompare(nb, undefined, { numeric: true, sensitivity: 'base' });
      if (numCmp !== 0) return numCmp;
      return String(ea?.display_name || '').localeCompare(String(eb?.display_name || ''), undefined, { sensitivity: 'base' });
    };

    // Determine scoped employee nodes with hierarchy metadata
    let scopedNodes = [];
    const effectiveDepth = scope === 'direct' ? 1 : maxDepth;

    // Build manager's own tree (used for direct/extended, or for managers viewing department/site)
    let tree = { nodes: [], nodeById: new Map() };
    if (rootManagerIds.length) {
      tree = buildReportingTree(allLines, rootManagerIds, 4, compareEmpIds);
    }
    // If an HR/Attendance Admin has no direct reports, build org tree from top-level leaders
    if (!tree.nodes.length && isAdmin) {
      const childSet = new Set(allLines.map(l => l.employee_id));
      // A page may contain only reports. Build roots from the company hierarchy,
      // not just the employees on that page, so parent links survive pagination.
      const topLeaders = (sqlPaged
        ? [...new Set([...allLines.map(line => line.manager_employee_id), ...empById.keys()])].filter(id => id && !childSet.has(id))
        : [...empById.keys()].filter(id => !childSet.has(id))).sort(compareEmpIds);
      const adminTree = buildReportingTree(allLines, topLeaders, 4, compareEmpIds);
      // Include top leaders themselves as L1 roots and shift their reports down
      const combinedNodes = [];
      for (const leaderId of topLeaders) {
        const sub = buildReportingTree(allLines, [leaderId], 3, compareEmpIds);
        combinedNodes.push({
          employeeId: leaderId,
          parentId: null,
          depth: 1,
          descendantIds: sub.nodes.map(n => n.employeeId),
        });
        for (const n of sub.nodes) {
          combinedNodes.push({
            employeeId: n.employeeId,
            parentId: n.depth === 1 ? leaderId : n.parentId,
            depth: Math.min(4, n.depth + 1),
            descendantIds: n.descendantIds,
          });
        }
      }
      tree = { nodes: combinedNodes.length ? combinedNodes : adminTree.nodes, nodeById: new Map() };
      for (const n of tree.nodes) tree.nodeById.set(n.employeeId, n);
    }

    if (scope === 'direct' || scope === 'extended') {
      scopedNodes = tree.nodes.filter(n => empById.has(n.employeeId) && n.depth <= effectiveDepth);
    } else if (scope === 'department') {
      let pool = [];
      if (isAdmin) {
        pool = [...empById.values()];
      } else if (siteReadScope.length) {
        pool = [...empById.values()].filter(e => siteReadScope.includes(e.site_id));
      } else {
        // Department membership alone does not grant access to a colleague.
        const treeSet = new Set(tree.nodes.map(n => n.employeeId));
        pool = [...empById.values()].filter(e => treeSet.has(e.id));
      }
      const targetDept = deptFilter || (me ? empById.get(me.id)?.department_id : '') || '';
      if (targetDept) pool = pool.filter(e => e.department_id === targetDept);
      scopedNodes = pool.map(e => {
        const tn = tree.nodeById.get(e.id);
        return { employeeId: e.id, parentId: tn?.parentId || null, depth: tn?.depth || 1, descendantIds: tn?.descendantIds || [] };
      });
    } else if (scope === 'site_shift' || scope === 'org_rollup') {
      let pool = [];
      if (isAdmin) {
        pool = [...empById.values()];
      } else if (siteReadScope.length) {
        pool = [...empById.values()].filter(e => siteReadScope.includes(e.site_id));
      } else {
        const treeSet = new Set(tree.nodes.map(n => n.employeeId));
        pool = [...empById.values()].filter(e => treeSet.has(e.id));
      }
      if (siteFilter) pool = pool.filter(e => e.site_id === siteFilter);
      if (deptFilter) pool = pool.filter(e => e.department_id === deptFilter);
      scopedNodes = pool.map(e => {
        const tn = tree.nodeById.get(e.id);
        return { employeeId: e.id, parentId: tn?.parentId || null, depth: tn?.depth || 1, descendantIds: tn?.descendantIds || [] };
      });
    }

    // Compute the authorized total before applying any presentation limit.
    scopedNodes = scopedNodes.filter(n => empById.has(n.employeeId));
    const totalScoped = sqlPaged ? sqlTotal : scopedNodes.length;
    const empIds = scopedNodes.map(n => n.employeeId);
    if (!sqlPaged && empIds.length > 1800) throw fail('Heatmap scope is too large for this filter. Narrow the filters and try again.',422);

    const rawWo = String(calRows[0]?.weekly_off_days || '0,6').trim();
    const parsedWo = rawWo.startsWith('[') ? JSON.parse(rawWo) : rawWo.split(',').filter(Boolean).map(Number);
    const weeklyOffs = new Set(parsedWo.length ? parsedWo : [0, 6]);
    const holidayMap = new Map(holidays.map(h => [h.holiday_date, h.name]));
    const defaultGrace = 15;

    const visibleFilterCfs = cfDefs
      .filter(d => Number(d.is_enabled) && Number(d.show_in_heatmap_filter) && (!managerScoped || Number(d.show_in_manager_workspace)))
      .map(d => {
        const vals = new Set(parseSelectOptions(d.select_options_json));
        for (const emp of scopedNodes.map(node=>empById.get(node.employeeId))) {
          if (emp[d.slot_key]) vals.add(String(emp[d.slot_key]));
        }
        return { slotKey: d.slot_key, label: d.label, dataType: d.data_type, options: [...vals].sort() };
      });
    const exportableCfs = cfDefs.filter(d => Number(d.is_enabled) && Number(d.include_in_export) && (!managerScoped || Number(d.show_in_manager_workspace)));

    // Text search needs identity and hierarchy only. Do not load punch evidence
    // for employees who cannot match (or be an ancestor of a match).
    if(queryParams._metadataOnly){
      return {month,scope,maxDepth:effectiveDepth,totalScoped,total:sqlPaged?sqlTotal:scopedNodes.length,filteredCount:sqlPaged?sqlTotal:scopedNodes.length,summaryScope:sqlPaged?'page':'filtered',days,filters:{sites,departments,shiftMasters,customFields:visibleFilterCfs},rows:scopedNodes.map(node=>{const emp=empById.get(node.employeeId);return {employeeId:emp.id,employeeNumber:emp.employee_number,displayName:emp.display_name,designationName:emp.designation_name||'Team Member',departmentName:emp.department_name||'Unassigned',siteName:emp.site_name||'Primary Site',parentId:node.parentId,shiftMasterId:null,summary:{hasExceptions:false},_filterValues:Object.fromEntries(visibleFilterCfs.map(cf=>[cf.slotKey,emp[cf.slotKey]??'']))}})};
    }

    if (!empIds.length) {
      return {
        month,
        scope,
        maxDepth: effectiveDepth,
        totalScoped, total:sqlPaged?sqlTotal:0, filteredCount:sqlPaged?sqlTotal:0, updatedAt:new Date().toISOString(), page:queryParams.page||1, pageSize:queryParams.pageSize||100, summaryScope:sqlPaged?'page':'filtered',
        days,
        rows: [],
        dailyCoverage: days.map(d => ({ date: d.date, present: 0, total: 0, pct: 0, isWeeklyOff: weeklyOffs.has(d.dow), isHoliday: holidayMap.has(d.date) })),
        orgRollup: [],
        filters: { sites, departments, shiftMasters, customFields: visibleFilterCfs },
        exportCustomFields: [],
      };
    }

    const offMatrix=await employeeWeeklyOffMatrix(q,c,empIds,fromDate,toDate);
    const zoneHistory=sharedRef?.zoneHistory ?? await q('SELECT site_id,effective_from,time_zone FROM site_time_zones WHERE company_id=? AND effective_from<=? ORDER BY effective_from DESC',[c,toDate]);
    if(sharedRef&&!sharedRef.zoneHistory){
      sharedRef.zoneHistory=zoneHistory;
      const bySite=new Map();
      for(const row of zoneHistory){if(!bySite.has(row.site_id))bySite.set(row.site_id,[]);bySite.get(row.site_id).push(row)}
      sharedRef.zoneHistoryBySite=bySite;
    }
    const zoneHistoryBySite=sharedRef?.zoneHistoryBySite||null;
    const assignmentsByEmployee=new Map();
    for(const row of allEmps){if(!assignmentsByEmployee.has(row.id))assignmentsByEmployee.set(row.id,[]);assignmentsByEmployee.get(row.id).push(row)}
    const zoneForDate=(employeeId,date)=>{
      const assignment=(assignmentsByEmployee.get(employeeId)||[]).find(row=>row.effective_from<=date&&(!row.effective_to||row.effective_to>=date));
      if(!assignment)return DEFAULT_TIME_ZONE;
      const list=zoneHistoryBySite?(zoneHistoryBySite.get(assignment.site_id)||[]):zoneHistory;
      return list.find(row=>(zoneHistoryBySite||row.site_id===assignment.site_id)&&row.effective_from<=date)?.time_zone||assignment.default_time_zone||DEFAULT_TIME_ZONE;
    };
    // A month has few distinct site-zone/day pairs even for a large workforce.
    // Reuse the expensive DST-aware boundary calculation across scan batches.
    const dayWindows=queryParams._dayWindows||new Map();
    const windowFor=(date,zone)=>{const key=`${date}|${zone}`;if(!dayWindows.has(key))dayWindows.set(key,siteDay(date,zone));return dayWindows.get(key)};
    const minuteCache=queryParams._minuteCache||new Map();
    const minutesFor=(iso,zone)=>{const key=`${zone}|${iso}`;if(!minuteCache.has(key)){if(minuteCache.size>=100000)minuteCache.clear();minuteCache.set(key,localMinutesOfDay(iso,zone))}return minuteCache.get(key)};
    // Batch fetch punches (buffered ±1 day for timezone safety), approved leaves, shift rosters, and regularizations
    const marks = empIds.map(() => '?').join(',');
    const rangeStartUtc = new Date(`${fromDate}T00:00:00.000Z`);
    rangeStartUtc.setUTCDate(rangeStartUtc.getUTCDate() - 1);
    const rangeEndUtc = new Date(`${toDate}T23:59:59.999Z`);
    rangeEndUtc.setUTCDate(rangeEndUtc.getUTCDate() + 1);

    const punches = await q(
      `SELECT id, employee_id, occurred_at, direction, source, work_mode, geofence_status
       FROM punches
       WHERE company_id=? AND employee_id IN (${marks}) AND occurred_at>=? AND occurred_at<=?
       ORDER BY employee_id ASC, occurred_at ASC, id ASC`,
      [c, ...empIds, rangeStartUtc.toISOString(), rangeEndUtc.toISOString()]
    );
    const leaves = await q(
      `SELECT employee_id, start_date, end_date, status, reason
       FROM leave_requests
       WHERE company_id=? AND employee_id IN (${marks}) AND status='Approved' AND start_date<=? AND end_date>=?`,
      [c, ...empIds, toDate, fromDate]
    );
    const rosters = await q(
      `SELECT r.employee_id, r.shift_date, r.shift_start, r.shift_end, r.grace_minutes, r.shift_master_id,
              m.name AS shift_name, m.code AS shift_code, m.start_time, m.end_time
       FROM active_shift_rosters r
       LEFT JOIN shift_masters m ON m.id=r.shift_master_id
       WHERE r.company_id=? AND r.employee_id IN (${marks}) AND r.shift_date>=? AND r.shift_date<=?`,
      [c, ...empIds, fromDate, toDate]
    );
    const regs = await q(
      `SELECT id, employee_id, occurred_at, direction, request_mode, pair_out_at, category, status, reason
       FROM regularization_requests
       WHERE company_id=? AND employee_id IN (${marks}) AND occurred_at>=? AND occurred_at<=?`,
      [c, ...empIds, rangeStartUtc.toISOString(), rangeEndUtc.toISOString()]
    );

    // Index lookups
    const punchesByEmp = new Map();
    for (const p of punches) {
      if (!punchesByEmp.has(p.employee_id)) punchesByEmp.set(p.employee_id, []);
      punchesByEmp.get(p.employee_id).push(p);
    }
    const leaveMap = new Map();
    for (const l of leaves) {
      for (const d of days) {
        if (d.date >= l.start_date && d.date <= l.end_date) {
          leaveMap.set(`${l.employee_id}|${d.date}`, l.reason || 'Approved leave');
        }
      }
    }
    const rosterMap = new Map();
    for (const r of rosters) {
      rosterMap.set(`${r.employee_id}|${r.shift_date}`, r);
    }
    const regMap = new Map();
    for (const rg of regs) {
      const localDay=days.find(day=>{const win=windowFor(day.date,zoneForDate(rg.employee_id,day.date));return rg.occurred_at>=win.from&&rg.occurred_at<win.to;})?.date;
      if(!localDay)continue;
      const key = `${rg.employee_id}|${localDay}`;
      if (!regMap.has(key) || rg.status === 'Approved') {
        regMap.set(key, rg);
      }
    }

    // Build per-employee day cells
    const rawRows = [];
    const shiftByEmp = new Map();

    const nowIso = new Date().toISOString();
    const todayByZone = new Map();
    const todayByEmployee = new Map();

    for (const node of scopedNodes) {
      const emp = empById.get(node.employeeId);
      const empPunches = punchesByEmp.get(emp.id) || [];
      const empSiteZone = zoneForDate(emp.id, todayIso);
      let empTodayIso = todayByZone.get(empSiteZone);
      if (!empTodayIso) { empTodayIso = localPartsInZone(nowIso, empSiteZone).date; todayByZone.set(empSiteZone, empTodayIso); }
      todayByEmployee.set(emp.id, empTodayIso);

      // Group punches by site-local YYYY-MM-DD with a sorted two-pointer walk
      const dayPunchMap = new Map();
      let pIdx = 0, prevFrom = '';
      for (const d of days) {
        const win = windowFor(d.date, zoneForDate(emp.id,d.date));
        if (win.from < prevFrom) pIdx = 0;
        prevFrom = win.from;
        while (pIdx < empPunches.length && empPunches[pIdx].occurred_at < win.from) pIdx++;
        if (pIdx < empPunches.length && empPunches[pIdx].occurred_at < win.to) {
          let endIdx = pIdx;
          while (endIdx < empPunches.length && empPunches[endIdx].occurred_at < win.to) endIdx++;
          dayPunchMap.set(d.date, empPunches.slice(pIdx, endIdx));
        }
      }

      const cells = {};
      let present = 0, late = 0, absent = 0, leaveCount = 0, missingPunch = 0, workingDays = 0, workedTotal = 0;
      let primaryShiftId = null;
      let primaryShiftName = 'General 09:00–18:00';

      for (const d of days) {
        const tz=zoneForDate(emp.id,d.date);
        const roster = rosterMap.get(`${emp.id}|${d.date}`);
        if (roster?.shift_master_id && !primaryShiftId) {
          primaryShiftId = roster.shift_master_id;
          primaryShiftName = roster.shift_name ? `${roster.shift_name} ${roster.start_time}–${roster.end_time}` : 'Assigned Shift';
        }
        const dayPunches = dayPunchMap.get(d.date) || [];
        const leaveReason = leaveMap.get(`${emp.id}|${d.date}`);
        const holidayName = holidayMap.get(d.date);
        const reg = regMap.get(`${emp.id}|${d.date}`);
        const isWO = (offMatrix[emp.id]?.[d.date] || [...weeklyOffs]).includes(d.dow);

        const shiftLabel = roster?.shift_name
          ? `${roster.shift_name} ${roster.start_time || ''}–${roster.end_time || ''}`.trim()
          : 'General 09:00–18:00';
        const scheduledStartMin = roster?.start_time ? parseHHMM(roster.start_time) : 9 * 60;
        const grace = Number(roster?.grace_minutes ?? defaultGrace);

        let code = '—';
        let firstIn = null;
        let lastOut = null;
        let workedMinutes = 0;
        let lateMinutes = 0;
        let exception = null;

        if (dayPunches.length) {
          const sum = summarizePunches(dayPunches);
          const ins = dayPunches.filter(p => p.direction === 'IN');
          const outs = dayPunches.filter(p => p.direction === 'OUT');
          if(!queryParams._scanRaw){firstIn = ins[0] ? localTimeHHMM(ins[0].occurred_at, tz) : localTimeHHMM(dayPunches[0].occurred_at, tz);lastOut = outs.length ? localTimeHHMM(outs[outs.length - 1].occurred_at, tz) : null;}
          workedMinutes = sum.workedMinutes || 0;
          workedTotal += workedMinutes;

          const firstInMin = ins[0] ? minutesFor(ins[0].occurred_at, tz) : null;
          if (firstInMin !== null && firstInMin > scheduledStartMin + grace) {
            lateMinutes = firstInMin - scheduledStartMin;
          }

          if (reg?.status === 'Approved') {
            code = 'P';
            present++;
            workingDays++;
          } else if (sum.exceptions.length && d.date < empTodayIso) {
            code = 'MP';
            missingPunch++;
            workingDays++;
            exception = sum.exceptions.join(', ');
          } else if (lateMinutes > 0 && !isWO && !holidayName) {
            code = 'LT';
            late++;
            workingDays++;
            exception = `Late arrival — ${lateMinutes} mins`;
          } else {
            code = 'P';
            present++;
            workingDays++;
          }
        } else if (reg?.status === 'Approved') {
          code = 'P';
          present++;
          workingDays++;
          exception = `Regularized (${reg.category || 'Approved'})`;
        } else if (holidayName) {
          code = 'H';
          exception = holidayName;
        } else if (leaveReason) {
          code = 'L';
          leaveCount++;
          exception = leaveReason;
        } else if (isWO) {
          code = 'WO';
        } else if (d.date < empTodayIso) {
          code = 'A';
          absent++;
          workingDays++;
          exception = 'No punch recorded on working day';
        }

        if(!queryParams._scanRaw)cells[d.date] = {
          date: d.date,
          code,
          firstIn,
          lastOut,
          workedMinutes,
          lateMinutes,
          shiftName: shiftLabel,
          scheduledStart: roster?.start_time || '09:00',
          exception,
          regularizationId: reg?.id || null,
          regularizationStatus: reg?.status || null,
        };
      }

      shiftByEmp.set(emp.id, { shiftMasterId: primaryShiftId, shiftName: primaryShiftName });
      const presentPct = heatmapPresentPercent(present, late, workingDays);

      rawRows.push({
        employeeId: emp.id,
        employeeNumber: emp.employee_number,
        displayName: emp.display_name,
        designationName: emp.designation_name || 'Team Member',
        departmentId: emp.department_id || null,
        departmentName: emp.department_name || 'Unassigned',
        siteId: emp.site_id || null,
        siteName: emp.site_name || 'Primary Site',
        shiftMasterId: primaryShiftId,
        shiftName: primaryShiftName,
        parentId: node.parentId,
        depth: node.depth,
        descendantIds: node.descendantIds,
        summary: {
          presentPct,
          present,
          late,
          absent,
          leave: leaveCount,
          missingPunch,
          workedMinutes: workedTotal,
          hasExceptions: late > 0 || absent > 0 || missingPunch > 0,
        },
        cells,
      });
    }

    if(queryParams._scanRaw)return {month,scope,maxDepth:effectiveDepth,totalScoped,total:sqlPaged?sqlTotal:rawRows.length,filteredCount:sqlPaged?sqlTotal:rawRows.length,summaryScope:sqlPaged?'page':'filtered',days,filters:{sites,departments,shiftMasters,customFields:visibleFilterCfs},rows:rawRows.map(row=>({...row,_filterValues:Object.fromEntries(visibleFilterCfs.map(cf=>[cf.slotKey,empById.get(row.employeeId)?.[cf.slotKey]??'']))}))};

    // Compute live sub-manager rollup badges (e.g. "14 team · 94% P")
    const rowById = new Map(rawRows.map(r => [r.employeeId, r]));
    for (const r of rawRows) {
      if (r.descendantIds.length) {
        const subRows = r.descendantIds.map(id => rowById.get(id)).filter(Boolean);
        const avgPct = subRows.length
          ? Math.round(subRows.reduce((s, x) => s + x.summary.presentPct, 0) / subRows.length)
          : r.summary.presentPct;
        r.teamRollup = { teamCount: r.descendantIds.length, presentPct: avgPct };
      } else {
        r.teamRollup = null;
      }
    }

    // Apply shift, custom field, search, and exceptionsOnly filters (preserving ancestor nodes when a child matches!)
    let filteredRows = rawRows;
    if (cfSlotFilter && cfValFilter) {
      const allowedSlot = visibleFilterCfs.find(cf => cf.slotKey === cfSlotFilter);
      if (allowedSlot) {
        filteredRows = filteredRows.filter(r => String(empById.get(r.employeeId)?.[cfSlotFilter] || '') === cfValFilter);
      }
    }
    if (shiftFilter) {
      const keep = new Set();
      for (const r of filteredRows) {
        if (r.shiftMasterId === shiftFilter) keep.add(r.employeeId);
      }
      filteredRows = filteredRows.filter(r => keep.has(r.employeeId));
    }
    if (search) {
      const matchIds = new Set();
      for (const r of filteredRows) {
        const hay = `${r.displayName} ${r.employeeNumber} ${r.designationName} ${r.departmentName} ${r.siteName}`.toLowerCase();
        if (hay.includes(search)) matchIds.add(r.employeeId);
      }
      // Keep parent managers of matched children so hierarchy remains intact
      for (const id of [...matchIds]) {
        let cur = rowById.get(id);
        while (cur?.parentId) {
          matchIds.add(cur.parentId);
          cur = rowById.get(cur.parentId);
        }
      }
      filteredRows = filteredRows.filter(r => matchIds.has(r.employeeId));
    }
    if (exceptionsOnly) {
      const matchIds = new Set(filteredRows.filter(r => r.summary.hasExceptions).map(r => r.employeeId));
      for (const id of [...matchIds]) {
        let cur = rowById.get(id);
        while (cur?.parentId) {
          matchIds.add(cur.parentId);
          cur = rowById.get(cur.parentId);
        }
      }
      filteredRows = filteredRows.filter(r => matchIds.has(r.employeeId));
    }

    // Daily bottom coverage row across filtered rows
    const dailyCoverage = days.map(d => {
      const isWO = filteredRows.length>0 && filteredRows.every(r=>(offMatrix[r.employeeId]?.[d.date]||[...weeklyOffs]).includes(d.dow));
      const isHoliday = holidayMap.has(d.date);
      let presentCnt = 0;
      for (const r of filteredRows) {
        if(d.date>(todayByEmployee.get(r.employeeId)||todayIso))continue;
        const code = r.cells[d.date]?.code;
        if (code === 'P' || code === 'LT' || code === 'MP') presentCnt++;
      }
      const total = filteredRows.filter(r=>d.date<=(todayByEmployee.get(r.employeeId)||todayIso)&&!['WO','H','L'].includes(r.cells[d.date]?.code)).length;
      return {
        date: d.date,
        present: presentCnt,
        total,
        pct: total ? Math.round((presentCnt / total) * 100) : 0,
        isWeeklyOff: isWO,
        isHoliday,
      };
    });

    // Organization rollup (by department) for HR / Executive scope
    const orgRollupMap = new Map();
    for (const r of rawRows) {
      const key = r.departmentId || 'unassigned';
      if (!orgRollupMap.has(key)) {
        orgRollupMap.set(key, { id: key, name: r.departmentName, headcount: 0, byDate: {} });
      }
      const grp = orgRollupMap.get(key);
      grp.headcount++;
      for (const d of days) {
        if (!grp.byDate[d.date]) grp.byDate[d.date] = { present: 0, total: 0, future: 0 };
        if(d.date>(todayByEmployee.get(r.employeeId)||todayIso)){grp.byDate[d.date].future++;continue;}
        const code = r.cells[d.date]?.code;
        if(!['WO','H','L'].includes(code))grp.byDate[d.date].total++;
        if (code === 'P' || code === 'LT' || code === 'MP') grp.byDate[d.date].present++;
      }
    }
    const orgRollup = [...orgRollupMap.values()].map(g => {
      const daily = {};
      let sumPct = 0, cnt = 0;
      for (const d of days) {
        const b = g.byDate[d.date];
        const pct = b.total ? Math.round((b.present / b.total) * 100) : 0;
        const groupRows=rawRows.filter(r=>(r.departmentId||'unassigned')===g.id);
        const groupOff=groupRows.length>0&&groupRows.every(r=>(offMatrix[r.employeeId]?.[d.date]||[...weeklyOffs]).includes(d.dow));
        const isFuture=b.future===g.headcount;
        daily[d.date] = { present: b.present, total: b.total, pct, isWeeklyOff: groupOff, isHoliday: holidayMap.has(d.date), isFuture };
        if (!groupOff && !holidayMap.has(d.date) && !isFuture) {
          sumPct += pct;
          cnt++;
        }
      }
      return { id: g.id, name: g.name, headcount: g.headcount, avgPresentPct: cnt ? Math.round(sumPct / cnt) : 100, daily };
    }).sort((a, b) => b.headcount - a.headcount);

    return {
      month,
      scope,
      maxDepth: effectiveDepth,
      totalScoped,
      total: sqlPaged?sqlTotal:filteredRows.length,
      page: queryParams.page||1,
      pageSize: queryParams.pageSize||100,
      filteredCount: sqlPaged?sqlTotal:filteredRows.length,
      summaryScope:sqlPaged?'page':'filtered',
      updatedAt: new Date().toISOString(),
      days,
      rows: (queryParams.exportAll||sqlPaged?filteredRows:filteredRows.slice(((queryParams.page||1)-1)*(queryParams.pageSize||100),(queryParams.page||1)*(queryParams.pageSize||100))).map(r => {
        const emp = empById.get(r.employeeId);
        const exportValues = {};
        for (const cf of exportableCfs) {
          const raw = emp?.[cf.slot_key] ?? '';
          exportValues[cf.slot_key] = Number(cf.is_sensitive_masked) ? (maskSensitiveValue(raw) || '') : raw;
        }
        return { ...r, exportValues,...(queryParams._scanRaw?{_filterValues:Object.fromEntries(visibleFilterCfs.map(cf=>[cf.slotKey,emp?.[cf.slotKey]??'']))}:{}) };
      }),
      dailyCoverage,
      orgRollup,
      filters: { sites, departments, shiftMasters, customFields: visibleFilterCfs },
      exportCustomFields: exportableCfs.map(cf => ({ slotKey: cf.slot_key, label: cf.label })),
    };
  }

  app.get('/api/heatmap/attendance', auth, wrap(async (req, res) => {
    const qSchema = z.object({
      scope: z.enum(['direct', 'extended', 'department', 'site_shift', 'org_rollup']).default('extended'),
      month: z.string().regex(monthRe).optional(),
      maxDepth: z.coerce.number().int().min(1).max(4).default(3),
      departmentId: z.string().optional(),
      siteId: z.string().optional(),
      shiftMasterId: z.string().optional(),
      cfSlot: z.string().optional(),
      cfValue: z.string().optional(),
      workspace: z.string().optional(),
      exceptionsOnly: z.string().optional(),
      q: z.string().max(120).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(100),
    }).parse(req.query);
    const exceptionPages=await prepareFilteredPages(computeHeatmapDataset,requestScopedDb(db,req.user).query,req.user,qSchema);
    const data = exceptionPages?await exceptionPages.getPage(qSchema.page):await computeHeatmapDataset(requestScopedDb(db,req.user).query, req.user, qSchema);
    res.json({ ...data, rows: data.rows.map(({ exportValues: _ev, ...r }) => r), exportCustomFields: undefined });
  }));

  app.get('/api/heatmap/export.csv', auth, wrap(async (req, res) => {
    const qSchema = z.object({
      scope: z.enum(['direct', 'extended', 'department', 'site_shift', 'org_rollup']).default('extended'),
      month: z.string().regex(monthRe).optional(),
      maxDepth: z.coerce.number().int().min(1).max(4).default(3),
      departmentId: z.string().optional(),
      siteId: z.string().optional(),
      shiftMasterId: z.string().optional(),
      cfSlot: z.string().optional(),
      cfValue: z.string().optional(),
      workspace: z.string().optional(),
      exceptionsOnly: z.string().optional(),
      q: z.string().max(120).optional(),
    }).parse(req.query);
    const exceptionPages=await prepareFilteredPages(computeHeatmapDataset,requestScopedDb(db,req.user).query,req.user,{...qSchema,page:1,pageSize:100});
    let data = exceptionPages?await exceptionPages.getPage(1):await computeHeatmapDataset(requestScopedDb(db,req.user).query, req.user, {...qSchema,page:1,pageSize:100});
    const batched=Boolean(exceptionPages)||data.summaryScope==='page';
    if(!batched)data=await computeHeatmapDataset(requestScopedDb(db,req.user).query, req.user, {...qSchema,exportAll:true});
    const expCfs = data.exportCustomFields || [];
    const header = [
      'Employee Code', 'Employee Name', 'Line', 'Designation', 'Department', 'Site',
      ...expCfs.map(cf => cf.label),
      ...data.days.map(d => `${String(d.day).padStart(2, '0')} ${d.weekday}`),
      'P%', 'Present', 'Late', 'Absent', 'Leave', 'Missing Punch'
    ];
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="inattend-heatmap-${data.month}.csv"`);
    const write=async line=>{if(!res.write(line))await once(res,'drain')};
    try {
      await write(header.map(csvCell).join(',')+'\r\n');
      const pages=batched?Math.max(1,Math.ceil(data.total/100)):1;
      for(let page=1;page<=pages;page++){
        if(page>1)data=exceptionPages?await exceptionPages.getPage(page):await computeHeatmapDataset(requestScopedDb(db,req.user).query,req.user,{...qSchema,page,pageSize:100});
        for(const r of data.rows){
          const row=[r.employeeNumber,r.displayName,`L${r.depth}`,r.designationName,r.departmentName,r.siteName,
            ...expCfs.map(cf=>r.exportValues?.[cf.slotKey]??''),...data.days.map(d=>r.cells[d.date]?.code||''),
            `${r.summary.presentPct}%`,r.summary.present,r.summary.late,r.summary.absent,r.summary.leave,r.summary.missingPunch];
          await write(row.map(csvCell).join(',')+'\r\n');
        }
      }
      res.end();
    } catch(error) { res.destroy(error); }
  }));

  // Direct cell action from right-side slide-over drawer: Approve existing pending regularization or directly regularize
  app.post('/api/heatmap/regularize-action', auth, wrap(async (req, res) => {
    const d = z.object({
      employeeId: z.string().uuid(),
      date: z.string().regex(isoDateRe),
      reason: z.string().trim().min(3).max(400).default('Approved via Team Attendance Heatmap'),
    }).parse(req.body);

    const c = req.user.company_id;
    const isAdmin = req.user.permissions.includes('attendance.write');
    const isManager = req.user.roles.includes('manager');
    if (!isAdmin && !isManager) throw fail('Not authorized to regularize team attendance.', 403);

    await requestScopedDb(db,req.user).transaction(async q => {
      // Verify employee exists
      const empRows = await q("SELECT id, display_name FROM employees WHERE id=? AND company_id=? AND status='Active'", [d.employeeId, c]);
      if (!empRows.length) throw fail('Employee not found.', 404);

      // Server-side scope check for managers (reporting tree up to depth 4)
      if (!isAdmin) {
        const me = await resolveLinkedEmployee(q, req.user);
        if (!me) throw fail('Manager account is not linked to an employee.', 403);
        const mgrIds = await getEffectiveManagerEmployeeIds(q, c, me.id);
        const lines = await q('SELECT employee_id, manager_employee_id FROM reporting_lines WHERE company_id=?', [c]);
        const tree = buildReportingTree(lines, mgrIds, 4);
        if (!tree.nodeById.has(d.employeeId)) {
          throw fail('You can only regularize attendance for employees in your reporting tree.', 403);
        }
      }

      // Guard against sealed payroll periods (Spec §3.2)
      const periodYm = d.date.slice(0, 7);
      const sealed = await q(
        `SELECT d.id, d.period FROM payroll_period_drafts d
         JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed'
         WHERE d.company_id=? AND d.period=? LIMIT 1`,
        [c, periodYm]
      );
      if (sealed.length) {
        throw fail('This date belongs to a sealed period. Submit a Next-Period Arrear Adjustment or formally reopen the period.', 409);
      }

      const now = new Date().toISOString();
      const dayStartIso = `${d.date}T00:00:00.000Z`;
      const dayEndIso = `${d.date}T23:59:59.999Z`;
      const existing = await q(
        'SELECT id, status FROM regularization_requests WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<=? ORDER BY submitted_at DESC LIMIT 1',
        [c, d.employeeId, dayStartIso, dayEndIso]
      );
      if (existing.length && existing[0].status === 'Pending') {
        await q(
          "UPDATE regularization_requests SET status='Approved', decided_by=?, decided_at=?, decision_reason=? WHERE id=? AND company_id=?",
          [req.user.id, now, d.reason, existing[0].id, c]
        );
        await audit(q, req.user, 'regularization.approved_heatmap', existing[0].id);
      } else if (!existing.length || existing[0].status !== 'Approved') {
        const regId = randomUUID();
        // Record 09:00–18:00 IST (03:30–12:30 UTC) approved full-day regularization
        const inIso = `${d.date}T03:30:00.000Z`;
        const outIso = `${d.date}T12:30:00.000Z`;
        await q(
          `INSERT INTO regularization_requests(id, company_id, employee_id, occurred_at, direction, request_mode, pair_out_at, category, location_note, reason, status, submitted_by, submitted_at, decided_by, decided_at, decision_reason)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [regId, c, d.employeeId, inIso, 'IN', 'full_day', outIso, 'custom', 'Heatmap approval', d.reason, 'Approved', req.user.id, now, req.user.id, now, d.reason]
        );
        await audit(q, req.user, 'regularization.approved_heatmap', regId);
      }
    });

    res.json({ ok: true, employeeId: d.employeeId, date: d.date, status: 'P' });
  }));
}
