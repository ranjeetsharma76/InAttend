import { createHash, randomUUID } from 'node:crypto';
import { hashPassword } from './security.js';
import { computeStructureBreakdown, computePayslipValues, DEFAULT_COMPONENTS } from './salary-payroll.js';

function isoDay(d) {
  return d.toISOString().slice(0, 10);
}
function addDays(base, n) {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}
function mondayOfUtc(d) {
  const copy = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = copy.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setUTCDate(copy.getUTCDate() + diff);
  return copy;
}
// Convert IST (UTC+05:30) date + HH:MM into UTC ISO string cleanly.
function istToUtcIso(ymd, hh, mm) {
  const [y, m, d] = ymd.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d, hh, mm, 0) - 330 * 60 * 1000;
  return new Date(ms).toISOString();
}

/**
 * Seeds a complete, realistic multi-site enterprise dataset across every module
 * (legal entities, sites, org masters, 4-level reporting hierarchy, punches,
 * shift masters & rosters, swaps, holidays, leave policies/balances/requests,
 * regularizations, WFH/On-Duty, comp-off, encashment, biometric devices & payroll).
 * Zero "demo" or "sample" prefixes or suffixes are used anywhere.
 */
export async function seedRealisticWorkspace(db) {
  if (process.env.NODE_ENV === 'production') throw new Error('Preview data seeding is disabled in production.');
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const today = isoDay(nowDate);
  const year = nowDate.getUTCFullYear();
  const prevYear = year - 1;
  const passwordHash = hashPassword('InAttend#2026');

  await db.transaction(async q => {
    const existing = await q('SELECT COUNT(*) AS count FROM users');
    if (Number(existing[0].count) > 0) return;
    if (db.provider === 'sqlite' && ((await q('SELECT id FROM companies LIMIT 1')).length || (await q('SELECT id FROM inattend_tenants LIMIT 1')).length || (await q('SELECT id FROM setup_lock LIMIT 1')).length)) {
      throw new Error('Preview seeding requires an empty installation; existing organization data requires recovery.');
    }

    // 1. Legal Entities (primary + subsidiary for multi-entity switching)
    const coMain = randomUUID();
    const coMfg = randomUUID();
    await q(
      `INSERT INTO companies(id,name,legal_code,registration_number,tax_id,country,currency,fy_start_month,address,contact_email,contact_phone,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        coMain, 'Indozuki Technologies Pvt Ltd', 'INDO-TECH', 'U72900KA2021PTC148920',
        '29AAECI4821K1Z6', 'India', 'INR', 4,
        'Level 6, Prestige Tech Park, Outer Ring Road, Bengaluru, Karnataka 560103',
        'people@indozuki.in', '+91 80 4612 8800', now
      ]
    );
    await q(
      `INSERT INTO companies(id,name,legal_code,registration_number,tax_id,country,currency,fy_start_month,address,contact_email,contact_phone,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        coMfg, 'Indozuki Precision Systems Ltd', 'INDO-MFG', 'U28999MH2022PLC381104',
        '27AAECI9102M1Z2', 'India', 'INR', 4,
        'Plot B-14, Chakan MIDC Phase II, Pune, Maharashtra 410501',
        'plant-hr@indozuki.in', '+91 20 6714 2900', now
      ]
    );

    // 2. Primary Work Sites (with full address, classification, phone, geofence & time-zone baseline)
    const siteBlr = randomUUID();
    const sitePun = randomUUID();
    const siteMum = randomUUID();
    const siteChakan = randomUUID();
    const siteSpecs = [
      [siteBlr, coMain, 'BLR-HQ', 'Bengaluru Head Office', 'Head Office', 'Asia/Kolkata', 'Level 6, Prestige Tech Park, Outer Ring Road', 'Bengaluru', 'Karnataka', 'India', '560103', '+91 80 4612 8800', 250],
      [sitePun, coMain, 'PUN-OPS', 'Pune Operations Hub', 'Branch Office', 'Asia/Kolkata', 'Tower B, Rajiv Gandhi Infotech Park, Hinjewadi Phase 2', 'Pune', 'Maharashtra', 'India', '411057', '+91 20 6714 2200', 300],
      [siteMum, coMain, 'MUM-BKC', 'Mumbai Regional Office', 'Client Site', 'Asia/Kolkata', 'Unit 402, One BKC, Bandra Kurla Complex', 'Mumbai', 'Maharashtra', 'India', '400051', '+91 22 6190 4400', 200],
      [siteChakan, coMfg, 'CHK-PLT', 'Chakan Manufacturing Plant', 'Plant / Factory', 'Asia/Kolkata', 'Plot B-14, Chakan MIDC Phase II', 'Pune', 'Maharashtra', 'India', '410501', '+91 20 6714 2900', 400]
    ];
    for (const [id, cid, code, name, type, tz, addr, city, state, country, pin, phone, geo] of siteSpecs) {
      await q(
        `INSERT INTO sites(id,company_id,code,name,site_type,time_zone,address,city,state,country,postal_code,contact_phone,geofence_radius_m,status,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, cid, code, name, type, tz, addr, city, state, country, pin, phone, geo, 'Active', now]
      );
      await q(
        'INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',
        [randomUUID(), cid, id, '0001-01-01', tz, now, 'system']
      );
    }

    // 3. Organization Masters (Departments, Designations, Cost Centres, Employment Types, Teams)
    const masters = {};
    const addMaster = async (kind, code, name, parentKey = null) => {
      const id = randomUUID();
      masters[`${kind}:${code}`] = id;
      await q(
        'INSERT INTO org_masters(id,company_id,kind,code,name,parent_id,status,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [id, coMain, kind, code, name, parentKey ? masters[`${kind}:${parentKey}`] : null, 'Active', now]
      );
      return id;
    };
    // Departments
    await addMaster('department', 'EXEC', 'Executive Leadership');
    await addMaster('department', 'ENG', 'Engineering');
    await addMaster('department', 'QA', 'Quality & Release', 'ENG');
    await addMaster('department', 'OPS', 'Site Operations');
    await addMaster('department', 'HR', 'People & HR');
    await addMaster('department', 'FIN', 'Finance & Payroll');
    // Designations
    await addMaster('designation', 'MD', 'Managing Director');
    await addMaster('designation', 'VPE', 'VP Engineering');
    await addMaster('designation', 'HRO', 'Head of People Operations');
    await addMaster('designation', 'OPM', 'Operations Manager');
    await addMaster('designation', 'LSE', 'Lead Software Engineer');
    await addMaster('designation', 'SSE', 'Senior Software Engineer');
    await addMaster('designation', 'SWE', 'Software Engineer');
    await addMaster('designation', 'QAL', 'QA & Release Lead');
    await addMaster('designation', 'QAE', 'QA Engineer');
    await addMaster('designation', 'HRBP', 'HR Business Partner');
    await addMaster('designation', 'PAY', 'Payroll Specialist');
    await addMaster('designation', 'SUP', 'Shift Supervisor');
    await addMaster('designation', 'FTC', 'Field Operations Engineer');
    // Cost Centres
    await addMaster('cost_centre', 'CC-100', 'Corporate & Leadership');
    await addMaster('cost_centre', 'CC-200', 'Product Engineering');
    await addMaster('cost_centre', 'CC-300', 'Site & Plant Operations');
    await addMaster('cost_centre', 'CC-400', 'People & Finance');
    // Employment Types
    await addMaster('employment_type', 'FT', 'Full-Time Permanent');
    await addMaster('employment_type', 'CON', 'Fixed-Term Consultant');
    await addMaster('employment_type', 'INT', 'Graduate Intern');
    // Teams
    await addMaster('team', 'CORE', 'Core Platform');
    await addMaster('team', 'WEB', 'Web & Mobile Apps');
    await addMaster('team', 'FIELD', 'Field Readiness');
    await addMaster('team', 'COMP', 'Payroll & Compliance');

    // 4. Users & 14 Employees in a 4-Level Reporting Hierarchy
    const userRajesh = randomUUID();
    const userMeera = randomUUID();
    const userAnanya = randomUUID();
    const userRahul = randomUUID();
    const userKavita = randomUUID();
    const userArjun = randomUUID();

    // Enable Full payroll (Attendance Handoff + Salary & Payslips together) and Advanced setup mode
    await q(
      'INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)',
      [
        coMain,
        JSON.stringify({
          features: { leave: true, payrollMode: 'full', setupMode: 'advanced' },
          featureHistory: [
            {
              at: now,
              by: 'Rajesh Kulkarni',
              changes: [
                { feature: 'payrollMode', from: 'attendance_only', to: 'full' },
                { feature: 'setupMode', from: 'simple', to: 'advanced' },
              ],
              reason: 'Activated full payroll with salary structures, statutory compliance, and employee payslips alongside attendance closing.',
            },
          ],
        }),
        now,
        userRajesh,
      ]
    );

    const userSpecs = [
      { id: userRajesh, username: 'rajesh.kulkarni', name: 'Rajesh Kulkarni', role: 'admin', roles: ['system_admin', 'hr_admin', 'attendance_admin', 'manager'] },
      { id: userMeera, username: 'meera.deshmukh', name: 'Meera Deshmukh', role: 'manager', roles: ['manager'] },
      { id: userAnanya, username: 'ananya.sharma', name: 'Ananya Sharma', role: 'manager', roles: ['manager'] },
      { id: userRahul, username: 'rahul.mehta', name: 'Rahul Mehta', role: 'employee', roles: [] },
      { id: userKavita, username: 'kavita.rao', name: 'Kavita Rao', role: 'manager', roles: ['hr_admin', 'manager'] },
      { id: userArjun, username: 'arjun.verma', name: 'Arjun Verma', role: 'manager', roles: ['attendance_admin', 'manager'] }
    ];
    for (const u of userSpecs) {
      await q(
        'INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',
        [u.id, coMain, u.username, u.name, passwordHash, u.role]
      );
      for (const r of u.roles) {
        await q(
          'INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',
          [randomUUID(), u.id, coMain, r, now, userRajesh]
        );
      }
    }
    // Give Rajesh access to subsidiary company too so company switcher works out of the box
    for (const r of ['system_admin', 'hr_admin', 'attendance_admin']) {
      await q(
        'INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',
        [randomUUID(), userRajesh, coMfg, r, now, userRajesh]
      );
    }

    const rosterPeople = [
      { key: 'rajesh', num: 'EMP-001', name: 'Rajesh Kulkarni', email: 'rajesh.kulkarni@indozuki.in', phone: '+91 98450 11201', mode: 'Office', site: siteBlr, dept: 'EXEC', desig: 'MD', cc: 'CC-100', type: 'FT', hire: `${year - 4}-04-01`, mgr: null, userId: userRajesh, bdayOffset: 18 },
      { key: 'meera', num: 'EMP-002', name: 'Meera Deshmukh', email: 'meera.deshmukh@indozuki.in', phone: '+91 98450 11202', mode: 'Hybrid', site: siteBlr, dept: 'ENG', desig: 'VPE', cc: 'CC-200', type: 'FT', hire: `${year - 3}-06-15`, mgr: 'rajesh', userId: userMeera, bdayOffset: 5 },
      { key: 'kavita', num: 'EMP-003', name: 'Kavita Rao', email: 'kavita.rao@indozuki.in', phone: '+91 98450 11203', mode: 'Office', site: siteBlr, dept: 'HR', desig: 'HRO', cc: 'CC-400', type: 'FT', hire: `${year - 3}-08-01`, mgr: 'rajesh', userId: userKavita, bdayOffset: 24 },
      { key: 'arjun', num: 'EMP-004', name: 'Arjun Verma', email: 'arjun.verma@indozuki.in', phone: '+91 98220 44104', mode: 'Site', site: sitePun, dept: 'OPS', desig: 'OPM', cc: 'CC-300', type: 'FT', hire: `${year - 2}-02-10`, mgr: 'rajesh', userId: userArjun, bdayOffset: null },
      { key: 'ananya', num: 'EMP-005', name: 'Ananya Sharma', email: 'ananya.sharma@indozuki.in', phone: '+91 98450 11205', mode: 'Hybrid', site: siteBlr, dept: 'ENG', desig: 'LSE', cc: 'CC-200', type: 'FT', hire: `${year - 2}-05-01`, mgr: 'meera', userId: userAnanya, bdayOffset: 9 },
      { key: 'vikram', num: 'EMP-006', name: 'Vikram Joshi', email: 'vikram.joshi@indozuki.in', phone: '+91 98220 44106', mode: 'Hybrid', site: sitePun, dept: 'QA', desig: 'QAL', cc: 'CC-200', type: 'FT', hire: `${year - 2}-09-12`, mgr: 'meera', userId: null, bdayOffset: null },
      { key: 'rahul', num: 'EMP-007', name: 'Rahul Mehta', email: 'rahul.mehta@indozuki.in', phone: '+91 98220 44107', mode: 'Hybrid', site: sitePun, dept: 'ENG', desig: 'SSE', cc: 'CC-200', type: 'FT', hire: `${prevYear}-01-15`, mgr: 'ananya', userId: userRahul, bdayOffset: 12 },
      { key: 'karthik', num: 'EMP-008', name: 'Karthik Iyer', email: 'karthik.iyer@indozuki.in', phone: '+91 98450 11208', mode: 'WFH', site: siteBlr, dept: 'ENG', desig: 'SSE', cc: 'CC-200', type: 'FT', hire: `${prevYear}-03-04`, mgr: 'ananya', userId: null, bdayOffset: null },
      { key: 'sneha', num: 'EMP-009', name: 'Sneha Reddy', email: 'sneha.reddy@indozuki.in', phone: '+91 98450 11209', mode: 'Office', site: siteBlr, dept: 'ENG', desig: 'SWE', cc: 'CC-200', type: 'FT', hire: `${prevYear}-07-01`, mgr: 'ananya', userId: null, bdayOffset: 3 },
      { key: 'divya', num: 'EMP-010', name: 'Divya Menon', email: 'divya.menon@indozuki.in', phone: '+91 98220 44110', mode: 'Office', site: sitePun, dept: 'QA', desig: 'QAE', cc: 'CC-200', type: 'FT', hire: `${prevYear}-04-10`, mgr: 'vikram', userId: null, bdayOffset: null },
      { key: 'neha', num: 'EMP-011', name: 'Neha Kapoor', email: 'neha.kapoor@indozuki.in', phone: '+91 98450 11211', mode: 'Office', site: siteBlr, dept: 'HR', desig: 'HRBP', cc: 'CC-400', type: 'FT', hire: `${prevYear}-02-01`, mgr: 'kavita', userId: null, bdayOffset: null },
      { key: 'suresh', num: 'EMP-012', name: 'Suresh Pillai', email: 'suresh.pillai@indozuki.in', phone: '+91 98201 77112', mode: 'Hybrid', site: siteMum, dept: 'FIN', desig: 'PAY', cc: 'CC-400', type: 'FT', hire: `${prevYear}-05-20`, mgr: 'kavita', userId: null, bdayOffset: 21 },
      { key: 'priya', num: 'EMP-013', name: 'Priya Nair', email: 'priya.nair@indozuki.in', phone: '+91 98450 11213', mode: 'Site', site: siteBlr, dept: 'OPS', desig: 'SUP', cc: 'CC-300', type: 'FT', hire: `${prevYear}-01-08`, mgr: 'arjun', userId: null, bdayOffset: null },
      { key: 'aarav', num: 'EMP-014', name: 'Aarav Patel', email: 'aarav.patel@indozuki.in', phone: '+91 98201 77114', mode: 'Site', site: siteMum, dept: 'OPS', desig: 'FTC', cc: 'CC-300', type: 'CON', hire: `${year}-01-10`, mgr: 'arjun', userId: null, bdayOffset: null }
    ];

    const empIds = {};
    for (const p of rosterPeople) {
      const id = randomUUID();
      const employmentId = randomUUID();
      empIds[p.key] = id;
      const birthday = p.bdayOffset ? addDays(nowDate, p.bdayOffset).toISOString().slice(5, 10) : null;
      await q(
        `INSERT INTO employees(id,company_id,employee_number,display_name,email,phone,work_mode_default,status,created_at,birthday_mmdd)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        [id, coMain, p.num, p.name, p.email, p.phone, p.mode, 'Active', now, birthday]
      );
      await q(
        'INSERT INTO employments(id,company_id,employee_id,start_date,employment_type_id,created_at,created_by) VALUES(?,?,?,?,?,?,?)',
        [employmentId, coMain, id, p.hire, masters[`employment_type:${p.type}`], now, userRajesh]
      );
      await q(
        'INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,department_id,designation_id,cost_centre_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [randomUUID(), coMain, id, employmentId, p.hire, p.site, masters[`department:${p.dept}`], masters[`designation:${p.desig}`], masters[`cost_centre:${p.cc}`], now, userRajesh]
      );
      if (p.userId) {
        await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)', [p.userId, coMain, id]);
      }
    }
    for (const p of rosterPeople) {
      if (p.mgr) {
        await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)', [empIds[p.key], coMain, empIds[p.mgr]]);
      }
    }

    // Seed 2 employees in subsidiary entity so switching companies isn't empty
    for (const [idx, name, email] of [[1, 'Rohan Deshpande', 'rohan.deshpande@indozuki.in'], [2, 'Manisha Kulkarni', 'manisha.kulkarni@indozuki.in']]) {
      const eid = randomUUID(), emid = randomUUID();
      await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,phone,work_mode_default,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [eid, coMfg, `MFG-00${idx}`, name, email, `+91 98230 5500${idx}`, 'Site', 'Active', now]);
      await q('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)', [emid, coMfg, eid, `${prevYear}-04-01`, now, userRajesh]);
      await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), coMfg, eid, emid, `${prevYear}-04-01`, siteChakan, now, userRajesh]);
    }
    await q('INSERT INTO leave_calendars(company_id,weekly_off_days) VALUES(?,?)', [coMfg, '[0]']);

    // 5. Weekly Offs & Full National + Regional Holiday Calendar
    await q('INSERT INTO leave_calendars(company_id,weekly_off_days) VALUES(?,?)', [coMain, '[0,6]']);
    const mandatoryHolidays = [
      [`${year}-01-01`, "New Year's Day"],
      [`${year}-01-26`, 'Republic Day'],
      [`${year}-03-04`, 'Holi'],
      [`${year}-04-03`, 'Good Friday'],
      [`${year}-05-01`, 'Labour Day / Maharashtra Day'],
      [`${year}-08-15`, 'Independence Day'],
      [`${year}-09-14`, 'Ganesh Chaturthi'],
      [`${year}-10-02`, 'Gandhi Jayanti'],
      [`${year}-10-20`, 'Dussehra'],
      [`${year}-11-08`, 'Diwali'],
      [`${year}-11-09`, 'Balipratipada / Govardhan Puja'],
      [`${year}-12-25`, 'Christmas Day']
    ];
    const holidaySet = new Set(mandatoryHolidays.map(([d]) => d));
    for (const [date, name] of mandatoryHolidays) {
      await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)', [randomUUID(), coMain, date, name]);
    }
    const optHolidays = [
      { id: randomUUID(), date: `${year}-01-14`, name: 'Makar Sankranti / Pongal', cat: 'optional', site: null },
      { id: randomUUID(), date: `${year}-03-19`, name: 'Ugadi / Gudi Padwa', cat: 'optional', site: siteBlr },
      { id: randomUUID(), date: `${year}-03-21`, name: 'Eid-ul-Fitr', cat: 'restricted', site: null },
      { id: randomUUID(), date: `${year}-08-26`, name: 'Onam', cat: 'optional', site: null },
      { id: randomUUID(), date: `${year}-11-01`, name: 'Karnataka Rajyotsava', cat: 'optional', site: siteBlr },
      { id: randomUUID(), date: `${year}-11-24`, name: 'Guru Nanak Jayanti', cat: 'restricted', site: null }
    ];
    for (const h of optHolidays) {
      await q('INSERT INTO optional_holidays(id,company_id,holiday_date,name,category,site_id) VALUES(?,?,?,?,?,?)', [h.id, coMain, h.date, h.name, h.cat, h.site]);
    }
    // Seed 2 optional holiday requests (1 approved, 1 pending for manager review)
    await q(
      'INSERT INTO holiday_requests(id,company_id,employee_id,holiday_id,status,submitted_by,submitted_at,decided_by,decided_at,decision_reason) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.ananya, optHolidays[4].id, 'Approved', userAnanya, now, userMeera, now, 'Regional holiday approved for Bengaluru team.']
    );
    await q(
      'INSERT INTO holiday_requests(id,company_id,employee_id,holiday_id,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.rahul, optHolidays[5].id, 'Pending', userRahul, now]
    );

    // 6. Leave Types, Opening Credits, Accruals, Leave Requests, Comp-Off & Encashment
    const leaveTypes = {};
    const ltSpecs = [
      ['CL', 'Casual Leave', 1, 1, 12, 'yearly', 4, 1, 0, null, 0, null, 9],
      ['EL', 'Earned Leave', 1, 1, 18, 'monthly', 30, 1, 90, null, 1, 15, 14.5],
      ['SL', 'Sick Leave', 1, 1, 10, 'yearly', 6, 1, 0, null, 0, null, 8],
      ['BL', 'Bereavement Leave', 1, 1, 5, 'none', 0, 0, 0, null, 0, null, 5],
      ['LOP', 'Loss of Pay', 0, 0, null, 'none', null, 0, 0, null, 0, null, 0]
    ];
    for (const [code, name, paid, tracks, quota, accrual, cfMax, prorate, minSvc, expM, encash, encMax, opening] of ltSpecs) {
      const id = randomUUID();
      leaveTypes[code] = id;
      await q(
        `INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,created_at,prorate_mid_period,min_service_days,expiry_months,encashable,encashment_max)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, coMain, code, name, paid, tracks, quota, accrual, cfMax, 'Active', now, prorate, minSvc, expM, encash, encMax]
      );
      if (tracks) {
        for (const p of rosterPeople) {
          const empBalance = code === 'EL' && p.key === 'aarav' ? 6 : opening;
          await q(
            'INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
            [randomUUID(), coMain, empIds[p.key], id, 'credit', empBalance, `${year}-01-01`, 'Annual opening entitlement credit', now, userRajesh]
          );
        }
      }
    }

    // Helper to pick recent/upcoming weekday dates cleanly
    const weekdayOffset = (offsetDays) => {
      let d = addDays(nowDate, offsetDays);
      while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || holidaySet.has(isoDay(d))) {
        d = addDays(d, offsetDays >= 0 ? 1 : -1);
      }
      return isoDay(d);
    };

    const pastLeaveDay = weekdayOffset(-6);
    const upcomingLeaveStart = weekdayOffset(4);
    const upcomingLeaveEnd = weekdayOffset(5);
    const pendingLeaveStart = weekdayOffset(8);
    const pendingLeaveEnd = weekdayOffset(9);
    const pendingLeave2 = weekdayOffset(6);
    const calSnap = JSON.stringify({ weeklyOffDays: [0, 6], holidays: mandatoryHolidays.map(([d]) => d) });

    // Approved past leave for Sneha (with debit entry)
    const lrPast = randomUUID();
    await q(
      'INSERT INTO leave_requests(id,company_id,employee_id,leave_type_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at,decided_by,decided_at,decision_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [lrPast, coMain, empIds.sneha, leaveTypes.CL, pastLeaveDay, pastLeaveDay, 1, 'Family medical appointment in Bengaluru.', calSnap, 'Approved', userAnanya, now, userAnanya, now, 'Approved; sprint tasks covered.']
    );
    await q(
      'INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,request_id,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.sneha, leaveTypes.CL, 'debit', -1, pastLeaveDay, lrPast, `debit:${lrPast}`, 'Approved Casual Leave', now, userAnanya]
    );
    // Approved upcoming leave for Karthik
    const lrUp = randomUUID();
    await q(
      'INSERT INTO leave_requests(id,company_id,employee_id,leave_type_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at,decided_by,decided_at,decision_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [lrUp, coMain, empIds.karthik, leaveTypes.EL, upcomingLeaveStart, upcomingLeaveEnd, 2, 'Planned travel to Chennai for family wedding.', calSnap, 'Approved', userAnanya, now, userAnanya, now, 'Approved; handover complete.']
    );
    await q(
      'INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,request_id,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.karthik, leaveTypes.EL, 'debit', -2, upcomingLeaveStart, lrUp, `debit:${lrUp}`, 'Approved Earned Leave', now, userAnanya]
    );
    // Pending leave requests for manager approvals queue (Rahul -> Ananya, Meera -> Rajesh)
    await q(
      'INSERT INTO leave_requests(id,company_id,employee_id,leave_type_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.rahul, leaveTypes.CL, pendingLeaveStart, pendingLeaveEnd, 2, 'Personal travel to Jaipur.', calSnap, 'Pending', userRahul, now]
    );
    await q(
      'INSERT INTO leave_requests(id,company_id,employee_id,leave_type_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.meera, leaveTypes.EL, pendingLeave2, pendingLeave2, 1, 'Attending school annual function.', calSnap, 'Pending', userMeera, now]
    );

    // Comp-Off & Encashment Requests
    const lastSat = (() => {
      let d = addDays(nowDate, -1);
      while (d.getUTCDay() !== 6) d = addDays(d, -1);
      return isoDay(d);
    })();
    await q(
      'INSERT INTO comp_off_requests(id,company_id,employee_id,work_date,hours_worked,credit_days,reason,status,expires_at,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.rahul, lastSat, 7.5, 1, 'Supported weekend production release cutover for Pune gateway.', 'Pending', isoDay(addDays(nowDate, 90)), userRahul, now]
    );
    await q(
      'INSERT INTO leave_encashment_requests(id,company_id,employee_id,leave_type_id,days,period,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(), coMain, empIds.meera, leaveTypes.EL, 3, today.slice(0, 7), 'Annual earned leave encashment under policy cap.', 'Pending', userMeera, now]
    );

    // 7. Shift Masters, Rosters (Current + Next Week), Shift Swaps & Policies
    const shiftIds = {};
    const shiftDefs = [
      ['GEN-DAY', 'General Day Shift', '09:00', '18:00', 45, 15, 240, 420, 0, 60, 90, 11, null],
      ['EARLY', 'Morning Operations', '06:30', '15:00', 30, 10, 240, 420, 0, 60, 90, 11, sitePun],
      ['LATE', 'Afternoon Support', '13:30', '22:00', 30, 10, 240, 420, 0, 60, 90, 11, null],
      ['NIGHT', 'Overnight NOC Shift', '22:00', '06:30', 30, 15, 240, 420, 1, 60, 90, 12, siteBlr]
    ];
    for (const [code, name, startTime, endTime, brk, grace, halfMin, presentMin, overnight, capBefore, capAfter, minRest, siteId] of shiftDefs) {
      const id = randomUUID();
      shiftIds[code] = id;
      await q(
        `INSERT INTO shift_masters(id,company_id,code,version,name,start_time,end_time,break_minutes,grace_minutes,half_day_minutes,min_present_minutes,overnight,capture_before_minutes,capture_after_minutes,min_rest_hours,site_id,status,created_at,created_by)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, coMain, code, 1, name, startTime, endTime, brk, grace, halfMin, presentMin, overnight, capBefore, capAfter, minRest, siteId, 'Active', now, userRajesh]
      );
    }

    // Seed Current Week (Published) & Next Week (mix of Published & Draft) Rosters
    const thisMon = mondayOfUtc(nowDate);
    const swapRosterMap = {};
    for (let weekIdx = 0; weekIdx < 2; weekIdx++) {
      for (let dIdx = 0; dIdx < 5; dIdx++) {
        const dt = isoDay(addDays(thisMon, weekIdx * 7 + dIdx));
        if (holidaySet.has(dt)) continue;
        for (const p of rosterPeople) {
          if (p.key === 'karthik' && (dt === upcomingLeaveStart || dt === upcomingLeaveEnd)) continue;
          const isEarly = p.key === 'priya' || p.key === 'aarav';
          const isLate = p.key === 'rahul' && weekIdx === 1 && dIdx === 2;
          const code = isLate ? 'LATE' : isEarly ? 'EARLY' : 'GEN-DAY';
          const [sh, sm, eh, em, brk, grace] = code === 'EARLY' ? [6, 30, 15, 0, 30, 10] : code === 'LATE' ? [13, 30, 22, 0, 30, 10] : [9, 0, 18, 0, 45, 15];
          const status = weekIdx === 0 ? 'Published' : (dIdx < 3 ? 'Published' : 'Draft');
          const rid = randomUUID();
          await q(
            `INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes,created_at,created_by)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [rid, coMain, empIds[p.key], dt, istToUtcIso(dt, sh, sm), istToUtcIso(dt, eh, em), istToUtcIso(dt, sh - 1, sm), istToUtcIso(dt, eh + 1, em), grace, shiftIds[code], 1, status, brk, 240, 420, now, userRajesh]
          );
          if (weekIdx === 1 && dIdx === 2 && (p.key === 'rahul' || p.key === 'sneha')) {
            swapRosterMap[p.key] = rid;
          }
        }
      }
    }
    if (swapRosterMap.rahul && swapRosterMap.sneha) {
      await q(
        `INSERT INTO shift_swap_requests(id,company_id,requester_employee_id,requester_roster_id,colleague_employee_id,colleague_roster_id,reason,status,colleague_decided_at,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        [randomUUID(), coMain, empIds.rahul, swapRosterMap.rahul, empIds.sneha, swapRosterMap.sneha, 'Evening client handoff requires swapping afternoon shift with day shift.', 'PendingManager', now, now]
      );
    }

    // Attendance OT Policy & Payroll Policy
    await q(
      'INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',
      [randomUUID(), coMain, `${year}-01-01`, 120, 'Standard 2-hour daily overtime cap across Indian operating sites.', now, userRajesh]
    );
    await q(
      'INSERT INTO payroll_policies(id,company_id,effective_from,rule,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',
      [randomUUID(), coMain, `${year}-01-01`, 'calendar_month', 'Calendar-day payable calculation with approved unpaid leave and confirmed absence deductions.', now, userRajesh]
    );

    // 8. Attendance Punches (35 Calendar Days across all 14 Employees — Realistic Variations!)
    const missingPunchDays = {};
    for (let idx = 0; idx < rosterPeople.length; idx++) {
      const p = rosterPeople[idx];
      const eid = empIds[p.key];
      const baseSource = p.mode === 'Site' ? 'Biometric' : p.mode === 'WFH' ? 'Web' : (idx % 2 === 0 ? 'Biometric' : 'Web');
      for (let n = 34; n >= 1; n--) {
        const d = addDays(nowDate, -n);
        const dow = d.getUTCDay();
        const dt = isoDay(d);
        if (dow === 0 || dow === 6 || holidaySet.has(dt)) continue;
        if (p.key === 'sneha' && dt === pastLeaveDay) continue;

        // Intentional realistic patterns: occasional late arrivals & 1 missed OUT punch for regularization
        const isLate = (n + idx) % 9 === 0;
        const isMissedOut = (p.key === 'rahul' && n === 3) || (p.key === 'rajesh' && n === 4) || (p.key === 'priya' && n === 2);
        const inH = 9;
        const inM = isLate ? 22 + ((idx * 3) % 18) : (idx * 2 + n) % 10;
        const outH = 18;
        const outM = 5 + ((idx * 5 + n) % 28);
        const workMode = p.mode === 'Hybrid' ? (n % 3 === 0 ? 'WFH' : 'Office') : p.mode;

        await q(
          'INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)',
          [randomUUID(), coMain, eid, istToUtcIso(dt, inH, inM), 'IN', baseSource, workMode, now]
        );
        if (!isMissedOut) {
          await q(
            'INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)',
            [randomUUID(), coMain, eid, istToUtcIso(dt, outH, outM), 'OUT', baseSource, workMode, now]
          );
        } else {
          missingPunchDays[p.key] = dt;
        }
      }
      // Seed live today IN punch for most employees (never in the future relative to current server time)
      if (nowDate.getUTCDay() !== 0 && nowDate.getUTCDay() !== 6 && !holidaySet.has(today) && idx % 5 !== 4) {
        const scheduledInMs = Date.parse(istToUtcIso(today, 9, (idx * 3) % 14));
        const nowMs = nowDate.getTime();
        const safeInMs = scheduledInMs <= nowMs - 10 * 60000
          ? scheduledInMs
          : nowMs - (45 + ((idx * 7) % 55)) * 60000;
        const safeInDateIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(safeInMs));
        if (safeInDateIst === today) {
          await q(
            'INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)',
            [randomUUID(), coMain, eid, new Date(safeInMs).toISOString(), 'IN', baseSource, p.mode === 'Hybrid' ? 'Office' : p.mode, now]
          );
        }
      }
    }

    // 9. Regularization Requests (Pending + Approved) & WFH / On-Duty Requests
    if (missingPunchDays.rahul) {
      await q(
        'INSERT INTO regularization_requests(id,company_id,employee_id,occurred_at,direction,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(), coMain, empIds.rahul, istToUtcIso(missingPunchDays.rahul, 18, 15), 'OUT', 'Left directly from client demo call without tapping exit terminal.', 'Pending', userRahul, now]
      );
    }
    if (missingPunchDays.priya) {
      await q(
        'INSERT INTO regularization_requests(id,company_id,employee_id,occurred_at,direction,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(), coMain, empIds.priya, istToUtcIso(missingPunchDays.priya, 17, 45), 'OUT', 'Gate biometric reader was under maintenance during shift exit.', 'Pending', userArjun, now]
      );
    }

    // WFH & On-Duty Requests (Approved & Pending — shows up on Calendar + Team Approvals)
    const wfhApprovedDay = weekdayOffset(-2);
    const wfhPendingStart = weekdayOffset(2);
    const onDutyDay = weekdayOffset(3);
    await q(
      `INSERT INTO work_mode_requests(id,company_id,employee_id,mode,start_date,end_date,location_note,reason,status,submitted_by,submitted_at,decided_by,decided_at,decision_reason)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [randomUUID(), coMain, empIds.ananya, 'WFH', wfhApprovedDay, wfhApprovedDay, 'Home office, Bengaluru', 'Deep-work architecture specification sprint.', 'Approved', userAnanya, now, userMeera, now, 'Approved.']
    );
    await q(
      `INSERT INTO work_mode_requests(id,company_id,employee_id,mode,start_date,end_date,location_note,reason,status,submitted_by,submitted_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      [randomUUID(), coMain, empIds.rahul, 'WFH', wfhPendingStart, wfhPendingStart, 'Home office, Pune', 'Scheduled broadband installation window at residence.', 'Pending', userRahul, now]
    );
    await q(
      `INSERT INTO work_mode_requests(id,company_id,employee_id,mode,start_date,end_date,location_note,reason,status,submitted_by,submitted_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      [randomUUID(), coMain, empIds.arjun, 'OnDuty', onDutyDay, onDutyDay, 'Chakan Vendor Facility, Pune', 'On-site biometric gateway installation audit.', 'Pending', userArjun, now]
    );

    // 10. Biometric Devices, Credentials, Heartbeats & Employee Mappings
    const devSpecs = [
      { id: randomUUID(), code: 'BLR-GATE-01', name: 'Bengaluru HQ Main Reception', vendor: 'Matrix COSEC', site: siteBlr },
      { id: randomUUID(), code: 'PUN-HUB-01', name: 'Pune Operations Turnstile', vendor: 'Matrix COSEC', site: sitePun },
      { id: randomUUID(), code: 'MUM-BKC-01', name: 'Mumbai Regional Lobby', vendor: 'Matrix COSEC', site: siteMum }
    ];
    for (const dv of devSpecs) {
      await q(
        'INSERT INTO devices(id,company_id,code,name,vendor,site_id,site_access_from,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [dv.id, coMain, dv.code, dv.name, dv.vendor, dv.site, now, now]
      );
      await q(
        'INSERT INTO device_site_bindings(id,company_id,device_id,site_id,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',
        [randomUUID(), coMain, dv.id, dv.site, 'Initial site provisioning', now, userRajesh]
      );
      const tokenHash = createHash('sha256').update(`${dv.code}:${dv.id}`).digest('hex');
      await q(
        'INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)',
        [dv.id, coMain, tokenHash, now]
      );
      await q(
        'INSERT INTO device_heartbeats(device_id,company_id,received_at) VALUES(?,?,?)',
        [dv.id, coMain, now]
      );
    }
    // Map employees to their home site device
    for (const p of rosterPeople) {
      const dv = devSpecs.find(x => x.site === p.site) || devSpecs[0];
      await q(
        'INSERT INTO device_employee_mappings(device_id,company_id,device_employee_code,employee_id) VALUES(?,?,?,?)',
        [dv.id, coMain, p.num, empIds[p.key]]
      );
    }

    // 11. Previous Month Payroll Draft (ready for review & closing workflow)
    const prevMonth = new Date(Date.UTC(year, nowDate.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    const prev2Month = new Date(Date.UTC(year, nowDate.getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
    const draftId = randomUUID();
    await q('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)', [draftId, coMain, prevMonth, now, userRajesh]);

    // 11B. Full Salary Components, CTC Templates, Employee Salary Structures & 2 Published Pay Runs
    await seedSalaryForCompany(q, {
      companyId: coMain,
      actorId: userRajesh,
      approverId: userKavita,
      periods: [prev2Month, prevMonth],
      draftIdForLatest: draftId,
      nowDate,
    });

    // 12. Security & Operations Audit Trail (realistic recent history across all domains)
    const auditSeeds = [
      [userRajesh, 'company.created', coMain, -144],
      [userRajesh, 'site.created', siteBlr, -142],
      [userRajesh, 'site.created', sitePun, -141],
      [userRajesh, 'site.created', siteMum, -140],
      [userRajesh, 'role.granted.hr_admin', userMeera, -120],
      [userRajesh, 'role.granted.attendance_admin', userArjun, -118],
      [userMeera, 'employee.created', empIds.ananya, -96],
      [userMeera, 'employee.created', empIds.rahul, -94],
      [userMeera, 'leave.calendar_updated', coMain, -72],
      [userArjun, 'shift.master_created', shiftIds['GEN-DAY'], -60],
      [userArjun, 'shift.roster_published', coMain, -48],
      [userArjun, 'device.registered', devSpecs[0].id, -36],
      [userArjun, 'device.credential_rotated', devSpecs[0].id, -35],
      [userArjun, 'device.registered', devSpecs[1].id, -30],
      [userAnanya, 'leave.approved', lrPast, -18],
      [userMeera, 'work_mode.approved', empIds.ananya, -10],
      [userRajesh, 'payroll.draft_created', draftId, -4],
      [userKavita, 'payroll_run.published', coMain, -2],
      [userRajesh, 'auth.login', userRajesh, -1]
    ];
    for (const [actorId, action, targetId, offsetHours] of auditSeeds) {
      const occurredAt = new Date(nowDate.getTime() + offsetHours * 3600000).toISOString();
      await q(
        'INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',
        [randomUUID(), coMain, actorId, action, targetId, occurredAt]
      );
    }
  });
}

/**
 * Idempotent helper that seeds Salary Components, 4 CTC Templates, Employee Salary Structures
 * (including revision history), and 2 Published Pay Runs for an existing company.
 */
export async function seedSalaryForCompany(q, { companyId, actorId, approverId, periods, draftIdForLatest = null, nowDate = new Date() }) {
  const existingRuns = await q('SELECT COUNT(*) AS n FROM payroll_runs WHERE company_id=?', [companyId]);
  if (Number(existingRuns[0].n) > 0) return;

  const now = nowDate.toISOString();
  const year = nowDate.getUTCFullYear();
  const prevYear = year - 1;

  // 1. Standard Salary Components
  const compCheck = await q('SELECT COUNT(*) AS n FROM salary_components WHERE company_id=?', [companyId]);
  if (Number(compCheck[0].n) === 0) {
    for (const c of DEFAULT_COMPONENTS) {
      await q(
        `INSERT INTO salary_components(id,company_id,code,name,category,calc_type,default_value,taxable,prorate_on_lop,is_statutory,display_order,status,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [randomUUID(), companyId, c.code, c.name, c.category, c.calc_type, c.default_value, c.taxable, c.prorate_on_lop, c.is_statutory, c.display_order, 'Active', now]
      );
    }
  }

  // 2. Four Enterprise CTC Templates
  const templates = {};
  const tplSpecs = [
    {
      code: 'EXEC-LEAD',
      name: 'Executive & Leadership CTC',
      description: 'Senior management structure with 45% Basic, 50% HRA, and full PF contribution.',
      pf: 1, pfCap: 15000, esi: 0, pt: 1, ot: 1.5,
      components: [
        { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 45, prorateOnLop: true },
        { code: 'HRA', name: 'House Rent Allowance (HRA)', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
        { code: 'CONV', name: 'Conveyance & Executive Travel', calcType: 'fixed', value: 3200, prorateOnLop: true },
        { code: 'MED', name: 'Medical & Wellness Allowance', calcType: 'fixed', value: 2500, prorateOnLop: true },
        { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
      ],
    },
    {
      code: 'TECH-STD',
      name: 'Engineering & Product Standard',
      description: 'Standard salaried tech structure (40% Basic, 50% HRA, ₹15k PF ceiling, New/Old tax regime).',
      pf: 1, pfCap: 15000, esi: 1, pt: 1, ot: 1.5,
      components: [
        { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 40, prorateOnLop: true },
        { code: 'HRA', name: 'House Rent Allowance (HRA)', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
        { code: 'CONV', name: 'Conveyance & Commute Allowance', calcType: 'fixed', value: 1600, prorateOnLop: true },
        { code: 'MED', name: 'Medical & Wellness Allowance', calcType: 'fixed', value: 1250, prorateOnLop: true },
        { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
      ],
    },
    {
      code: 'SITE-OPS',
      name: 'Site & Operations Staff',
      description: 'Operational & shift-roster workforce structure with 2.0× overtime multiplier and ESI coverage.',
      pf: 1, pfCap: 15000, esi: 1, pt: 1, ot: 2.0,
      components: [
        { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 45, prorateOnLop: true },
        { code: 'HRA', name: 'House Rent Allowance (HRA)', calcType: 'percent_of_basic', value: 40, prorateOnLop: true },
        { code: 'CONV', name: 'Site Shift & Travel Allowance', calcType: 'fixed', value: 2000, prorateOnLop: true },
        { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
      ],
    },
    {
      code: 'FIXED-CON',
      name: 'Fixed-Term Consultant',
      description: 'Flat monthly retainer structure without PF/ESI statutory deductions.',
      pf: 0, pfCap: 0, esi: 0, pt: 1, ot: 1.0,
      components: [
        { code: 'BASIC', name: 'Professional Retainer Fee', calcType: 'percent_of_ctc', value: 85, prorateOnLop: true },
        { code: 'SPL', name: 'Project Expense Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
      ],
    },
  ];
  for (const t of tplSpecs) {
    const existing = await q('SELECT id FROM salary_templates WHERE company_id=? AND code=?', [companyId, t.code]);
    if (existing.length) {
      templates[t.code] = { id: existing[0].id, ...t };
    } else {
      const id = randomUUID();
      await q(
        `INSERT INTO salary_templates(id,company_id,code,name,description,pf_applicable,pf_wage_ceiling,esi_applicable,pt_applicable,tds_default_pct,ot_multiplier,components_json,status,created_at,created_by)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, companyId, t.code, t.name, t.description, t.pf, t.pfCap, t.esi, t.pt, 0, t.ot, JSON.stringify(t.components), 'Active', now, actorId]
      );
      templates[t.code] = { id, ...t };
    }
  }

  // 3. Employee Compensation Profiles keyed by employee_number
  const compMap = {
    'EMP-001': { tpl: 'EXEC-LEAD', ctc: 4800000, prevCtc: 4200000, bank: 'HDFC Bank', acc: '50100482910421', ifsc: 'HDFC0000148', pan: 'ABKPK4821M', uan: '101482910421', regime: 'new', pfCapped: false },
    'EMP-002': { tpl: 'EXEC-LEAD', ctc: 3600000, prevCtc: 3200000, bank: 'ICICI Bank', acc: '004701589234', ifsc: 'ICIC0000047', pan: 'BCTPD9104K', uan: '101482910422', regime: 'new', pfCapped: false },
    'EMP-003': { tpl: 'EXEC-LEAD', ctc: 2800000, bank: 'HDFC Bank', acc: '50100482910423', ifsc: 'HDFC0000148', pan: 'ADZPR7721Q', uan: '101482910423', regime: 'old', pfCapped: true },
    'EMP-004': { tpl: 'SITE-OPS', ctc: 2100000, bank: 'Axis Bank', acc: '91801004829104', ifsc: 'UTIB0000103', pan: 'AOVPV6612R', uan: '101482910424', regime: 'new', pfCapped: true },
    'EMP-005': { tpl: 'TECH-STD', ctc: 2400000, prevCtc: 2100000, bank: 'HDFC Bank', acc: '50100482910425', ifsc: 'HDFC0000501', pan: 'CDFPS3319N', uan: '101482910425', regime: 'new', pfCapped: true },
    'EMP-006': { tpl: 'TECH-STD', ctc: 1950000, bank: 'ICICI Bank', acc: '004701589236', ifsc: 'ICIC0000047', pan: 'BGLPJ5540F', uan: '101482910426', regime: 'new', pfCapped: true },
    'EMP-007': { tpl: 'TECH-STD', ctc: 1680000, bank: 'Kotak Mahindra Bank', acc: '441209841207', ifsc: 'KKBK0000421', pan: 'DGIPM8821B', uan: '101482910427', regime: 'new', pfCapped: true },
    'EMP-008': { tpl: 'TECH-STD', ctc: 1560000, bank: 'HDFC Bank', acc: '50100482910428', ifsc: 'HDFC0000148', pan: 'AFYPI2209D', uan: '101482910428', regime: 'old', pfCapped: true },
    'EMP-009': { tpl: 'TECH-STD', ctc: 1140000, bank: 'State Bank of India', acc: '309481204909', ifsc: 'SBIN0004011', pan: 'ELKPR4412C', uan: '101482910429', regime: 'new', pfCapped: true },
    'EMP-010': { tpl: 'TECH-STD', ctc: 1020000, bank: 'Axis Bank', acc: '91801004829110', ifsc: 'UTIB0000103', pan: 'CGHPM6670L', uan: '101482910430', regime: 'new', pfCapped: true },
    'EMP-011': { tpl: 'TECH-STD', ctc: 1260000, bank: 'HDFC Bank', acc: '50100482910431', ifsc: 'HDFC0000148', pan: 'BRVPK1104H', uan: '101482910431', regime: 'new', pfCapped: true },
    'EMP-012': { tpl: 'TECH-STD', ctc: 1440000, bank: 'ICICI Bank', acc: '004701589242', ifsc: 'ICIC0000004', pan: 'ANQPP9018P', uan: '101482910432', regime: 'old', pfCapped: true },
    'EMP-013': { tpl: 'SITE-OPS', ctc: 840000, bank: 'State Bank of India', acc: '309481204913', ifsc: 'SBIN0004011', pan: 'DEBPN7341G', uan: '101482910433', regime: 'new', pfCapped: true },
    'EMP-014': { tpl: 'FIXED-CON', ctc: 660000, bank: 'Kotak Mahindra Bank', acc: '441209841214', ifsc: 'KKBK0000631', pan: 'FJTPP5190A', uan: '', regime: 'new', pfCapped: true },
  };

  const today = now.slice(0, 10);
  const emps = await q(
    `SELECT e.id,e.employee_number,e.display_name,e.email,em.start_date AS hire_date,
            s.name AS site_name, dp.name AS department_name, dg.name AS designation_name
     FROM employees e
     LEFT JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?)
     LEFT JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
     LEFT JOIN sites s ON s.id=a.site_id
     LEFT JOIN org_masters dp ON dp.id=a.department_id
     LEFT JOIN org_masters dg ON dg.id=a.designation_id
     WHERE e.company_id=? AND e.status='Active'
     ORDER BY e.employee_number ASC`,
    [today, today, today, today, companyId]
  );

  const activeStructByEmp = new Map();
  for (const e of emps) {
    const spec = compMap[e.employee_number] || {
      tpl: 'TECH-STD', ctc: 1080000, bank: 'HDFC Bank', acc: '50100482919900', ifsc: 'HDFC0000148', pan: 'AAECI4821K', uan: '101482919900', regime: 'new', pfCapped: true,
    };
    const tpl = templates[spec.tpl] || Object.values(templates)[0];

    // Optional historical structure so revision timeline has real increments
    if (spec.prevCtc) {
      const prevCalc = computeStructureBreakdown({
        annualCtc: spec.prevCtc,
        components: tpl.components,
        pfEnabled: tpl.pf === 1,
        pfCapped: spec.pfCapped,
        pfWageCeiling: tpl.pfCap,
        esiEnabled: tpl.esi === 1,
        ptEnabled: tpl.pt === 1,
        taxRegime: spec.regime,
        statutoryMode: 'full',
      });
      await q(
        `INSERT INTO employee_salary_structures(
          id,company_id,employee_id,template_id,effective_from,effective_to,annual_ctc,monthly_gross,currency,pay_basis,
          pf_enabled,pf_capped,esi_enabled,pt_enabled,tax_regime,ot_multiplier,components_json,
          bank_name,bank_account_no,bank_ifsc,pan_number,uan_number,revision_reason,status,created_at,created_by
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          randomUUID(), companyId, e.id, tpl.id, `${prevYear}-04-01`, `${year}-03-31`,
          prevCalc.annualCtc, prevCalc.monthlyGross, 'INR', 'monthly',
          tpl.pf, spec.pfCapped ? 1 : 0, tpl.esi, tpl.pt, spec.regime, tpl.ot, JSON.stringify(prevCalc.earnings),
          spec.bank, spec.acc, spec.ifsc, spec.pan, spec.uan || null, 'Annual compensation cycle', 'Superseded', now, actorId,
        ]
      );
    }

    const calc = computeStructureBreakdown({
      annualCtc: spec.ctc,
      components: tpl.components,
      pfEnabled: tpl.pf === 1,
      pfCapped: spec.pfCapped,
      pfWageCeiling: tpl.pfCap,
      esiEnabled: tpl.esi === 1,
      ptEnabled: tpl.pt === 1,
      taxRegime: spec.regime,
      statutoryMode: 'full',
    });
    const stId = randomUUID();
    const effFrom = spec.prevCtc ? `${year}-04-01` : (e.hire_date || `${prevYear}-04-01`);
    await q(
      `INSERT INTO employee_salary_structures(
        id,company_id,employee_id,template_id,effective_from,effective_to,annual_ctc,monthly_gross,currency,pay_basis,
        pf_enabled,pf_capped,esi_enabled,pt_enabled,tax_regime,ot_multiplier,components_json,
        bank_name,bank_account_no,bank_ifsc,pan_number,uan_number,revision_reason,status,created_at,created_by
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        stId, companyId, e.id, tpl.id, effFrom, null,
        calc.annualCtc, calc.monthlyGross, 'INR', 'monthly',
        tpl.pf, spec.pfCapped ? 1 : 0, tpl.esi, tpl.pt, spec.regime, tpl.ot, JSON.stringify(calc.earnings),
        spec.bank, spec.acc, spec.ifsc, spec.pan, spec.uan || null,
        spec.prevCtc ? 'Annual merit & market revision' : 'Initial compensation structure',
        'Active', now, actorId,
      ]
    );
    activeStructByEmp.set(e.id, {
      id: stId,
      annual_ctc: calc.annualCtc,
      monthly_gross: calc.monthlyGross,
      currency: 'INR',
      pf_enabled: tpl.pf,
      pf_capped: spec.pfCapped ? 1 : 0,
      esi_enabled: tpl.esi,
      pt_enabled: tpl.pt,
      tax_regime: spec.regime,
      monthly_tds_override: null,
      ot_multiplier: tpl.ot,
      components_json: JSON.stringify(calc.earnings),
      bank_name: spec.bank,
      bank_account_no: spec.acc,
      bank_ifsc: spec.ifsc,
      pan_number: spec.pan,
      uan_number: spec.uan || '',
    });
  }

  // 4. Two Completed Published Monthly Pay Runs
  for (let idx = 0; idx < periods.length; idx++) {
    const period = periods[idx];
    const runId = randomUUID();
    const start = period + '-01';
    const next = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const calDays = Math.round((Date.parse(next + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000);
    const payDate = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const pubAt = `${payDate}T12:30:00.000Z`;

    await q(
      `INSERT INTO payroll_runs(id,company_id,period,draft_id,status,pay_date,currency,notes,generated_by,generated_at,approved_by,approved_at,published_by,published_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        runId, companyId, period, idx === periods.length - 1 ? draftIdForLatest : null, 'Published', payDate, 'INR',
        `Monthly salary run for ${period} — verified against attendance and published for NEFT disbursement.`,
        actorId, pubAt, approverId || actorId, pubAt, approverId || actorId, pubAt, pubAt,
      ]
    );

    let totalGross = 0, totalDed = 0, totalEr = 0, totalNet = 0;
    for (const e of emps) {
      const st = activeStructByEmp.get(e.id);
      if (!st) continue;
      const lopDays = idx === 1 && e.employee_number === 'EMP-014' ? 1 : 0;
      const otMinutes = idx === 1 && e.employee_number === 'EMP-013' ? 240 : idx === 0 && e.employee_number === 'EMP-004' ? 180 : 0;
      const bonus = idx === 1 && (e.employee_number === 'EMP-005' || e.employee_number === 'EMP-007') ? 15000 : 0;
      const reimb = idx === 1 && e.employee_number === 'EMP-001' ? 4500 : 0;
      const calc = computePayslipValues({
        structure: st,
        calendarDays: calDays,
        unpaidLeaveDays: lopDays,
        confirmedAbsenceDays: 0,
        approvedOvertimeMinutes: otMinutes,
        arrearsDays: 0,
        encashmentDays: 0,
        bonusAmount: bonus,
        reimbursementAmount: reimb,
        otherDeductionAmount: 0,
        statutoryMode: 'full',
      });
      const snap = {
        employeeNumber: e.employee_number,
        displayName: e.display_name,
        email: e.email,
        hireDate: e.hire_date || null,
        siteName: e.site_name || 'Bengaluru Head Office',
        departmentName: e.department_name || '—',
        designationName: e.designation_name || '—',
        bankName: st.bank_name,
        bankAccountNo: st.bank_account_no,
        bankIfsc: st.bank_ifsc,
        panNumber: st.pan_number,
        uanNumber: st.uan_number,
        taxRegime: st.tax_regime,
      };
      await q(
        `INSERT INTO payslips(
          id,company_id,payroll_run_id,employee_id,period,status,salary_structure_id,currency,
          calendar_days,payable_days,lop_days,overtime_minutes,arrears_days,encashment_days,
          annual_ctc,monthly_ctc,earnings_json,deductions_json,employer_contrib_json,
          bonus_amount,reimbursement_amount,other_deduction_amount,adjustment_note,
          gross_earnings,overtime_pay,encashment_pay,arrears_pay,total_earnings,total_deductions,total_employer_contrib,
          net_pay,bank_snapshot_json,published_at,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          randomUUID(), companyId, runId, e.id, period, 'Published', st.id, 'INR',
          calc.calendarDays, calc.payableDays, calc.lopDays, calc.overtimeMinutes, 0, 0,
          calc.annualCtc, calc.monthlyCtc, JSON.stringify(calc.earnings), JSON.stringify(calc.deductions), JSON.stringify(calc.employerContributions),
          bonus, reimb, 0, bonus ? 'Quarterly sprint recognition award' : reimb ? 'Client travel reimbursement' : null,
          calc.grossEarnings, calc.overtimePay, calc.encashmentPay, calc.arrearsPay,
          calc.totalEarnings, calc.totalDeductions, calc.totalEmployerContrib, calc.netPay,
          JSON.stringify(snap), pubAt, pubAt, pubAt,
        ]
      );
      totalGross += calc.totalEarnings;
      totalDed += calc.totalDeductions;
      totalEr += calc.totalEmployerContrib;
      totalNet += calc.netPay;
    }

    await q(
      'UPDATE payroll_runs SET employee_count=?,total_gross=?,total_deductions=?,total_employer_contrib=?,total_net_pay=? WHERE id=? AND company_id=?',
      [emps.length, Math.round(totalGross * 100) / 100, Math.round(totalDed * 100) / 100, Math.round(totalEr * 100) / 100, Math.round(totalNet * 100) / 100, runId, companyId]
    );
  }
}

/**
 * Repairs any future-dated IN punches left over from an earlier preview seed run
 * (e.g. seeded at 09:04 IST when local time is earlier in the morning), preventing
 * negative worked-duration timers and blocked Punch Out transitions.
 */
export async function normalizePreviewFuturePunches(db) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const futureRows = await db.query(
    "SELECT id, company_id FROM punches WHERE direction='IN' AND occurred_at > ?",
    [nowIso]
  );
  if (!futureRows.length) return 0;
  const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
  let updated = 0;
  await db.transaction(async (q) => {
    for (let i = 0; i < futureRows.length; i++) {
      const row = futureRows[i];
      const backMs = nowMs - (50 + ((i * 7) % 50)) * 60000;
      const backDayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(backMs));
      const fixedMs = backDayIst === todayIst ? backMs : nowMs - 15 * 60000;
      await q('UPDATE punches SET occurred_at=? WHERE id=? AND company_id=?', [new Date(fixedMs).toISOString(), row.id, row.company_id]);
      updated++;
    }
  });
  return updated;
}


