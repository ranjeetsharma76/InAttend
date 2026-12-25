import {ArrowRight,Blocks,BookOpen,CalendarDays,Check,Clock3,Copy,Cpu,Fingerprint,KeyRound,Receipt,Search,ShieldCheck,Users,Wallet,type LucideIcon} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {PageHeader,Panel} from '../components/ui';
import {CONNECTION_METHOD_INFO,HARDWARE_BRANDS} from '../features/HardwareIntegrations';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import type {WorkspaceId} from '../lib/workspaces';

type GuideStep={
  title:string;
  detail:string;
  code?:string;
  tip?:string;
};

type GuideArticle={
  id:string;
  topicId:string;
  title:string;
  audience:string;
  readTime:string;
  summary:string;
  action?:{label:string;workspace:WorkspaceId;page:string;params?:Record<string,string>;perm?:string};
  steps:GuideStep[];
  checklist?:string[];
};

type GuideTopic={
  id:string;
  label:string;
  tagline:string;
  icon:LucideIcon;
};

const TOPICS:GuideTopic[]=[
  {id:'hardware',label:'Biometric Hardware & Machines',tagline:'eSSL, ZKTeco, Matrix COSEC, Hikvision — ADMS, MS-SQL, SDK & REST',icon:Fingerprint},
  {id:'setup',label:'Getting Started & Modules',tagline:'Windows installation, backup, uninstall, sites and modules',icon:Blocks},
  {id:'people',label:'Onboarding, Joiners & Lifecycle',tagline:'Unified intake, 3 access modes, Upcoming Joiners, documents & exits',icon:Users},
  {id:'attendance',label:'Attendance, Shifts & Kiosk',tagline:'Site/WFH/Field Duty punch, kiosk, rosters, 1.5x/2.0x OT & contractors',icon:Clock3},
  {id:'leave',label:'Leave & Holidays',tagline:'Leave types, accruals, weekly offs, Comp-Off rules & approvals',icon:CalendarDays},
  {id:'payroll',label:'Payroll, Tax & Compliance',tagline:'Period seals, live TDS proofs, PT/LWF, revisions, Form 16 & F&F',icon:Wallet},
  {id:'expenses',label:'Expenses, Advances & Payslips',tagline:'Expense claims, off-cycle payout, loan EMIs & masked payslips',icon:Receipt},
  {id:'security',label:'Security, Roles & Governance',tagline:'RBAC isolation, offboarding lockout, 2FA, IP allowlist & audit logs',icon:ShieldCheck},
];

function buildArticles(origin:string):GuideArticle[]{
  return [
    {
      id:'setup-windows-install',topicId:'setup',title:'Install InAttend on Windows',audience:'System Admin · IT',readTime:'6 min',
      summary:'Install the self-contained application, connect a new SQL Server database and create the first administrator.',
      steps:[
        {title:'Prepare the computer and SQL Server',detail:'Use 64-bit Windows and a supported SQL Server instance with TCP/IP enabled. Choose a new database name, verify port 3000 is free, and obtain a trusted SQL Server certificate. The installer includes Node.js and its application dependencies.'},
        {title:'Run the installer',detail:'Sign in as the Windows account that will run InAttend. Run the installer as administrator for Program Files, choose a new installation folder, and copy the one-time setup token. Keep the installer window open while completing the browser wizard.'},
        {title:'Connect and test SQL Server',detail:'Choose Microsoft SQL Server, enter the token, host, port or instance and new database name. Select a setup login or, when available, create a dedicated temporary login using a Windows account that is a SQL Server administrator. Test the connection before continuing.'},
        {title:'Create the administrator and organization',detail:'Enter the first administrator details and organization, review the settings, and complete setup. Start InAttend and sign in only after the wizard confirms the SQL Server connection.'},
        {title:'Finish operations',detail:'Set up sites and time zones, departments, employees, reporting managers, shifts, weekly offs, leave types and holidays. Configure and test backups, recovery, startup and HTTPS separately for the installation.'},
      ],
      checklist:['Use the same Windows account for setup and normal startup unless credential recovery for another identity has been configured and tested.','The installer does not automatically configure backups, automatic startup or LAN HTTPS.','If temporary SQL login cleanup is reported as pending, ask a SQL administrator to inspect it. A manually supplied login is not deleted automatically.'],
    },
    {
      id:'setup-windows-uninstall',topicId:'setup',title:'Uninstall InAttend safely',audience:'System Admin · IT',readTime:'3 min',
      summary:'Remove the installed application while keeping its database, protected credentials and other user data.',
      steps:[
        {title:'Protect and verify recovery materials',detail:'Before making changes, verify the SQL Server database backup and the application configuration and credential recovery materials. Confirm that your administrator can restore them.'},
        {title:'Stop InAttend',detail:'Stop any separately configured InAttend service or startup task. Closing the browser alone may leave InAttend running. If necessary, stop only the node.exe process whose executable path is the installed InAttend runtime folder; the production release guide includes a PowerShell example. Sign in as the Windows user who installed the application.'},
        {title:'Run the uninstaller',detail:'Open Windows Settings → Apps → Installed apps, find InAttend and select Uninstall. Alternatively, run UninstallInAttend.exe from the installation folder. Program Files may require administrator approval. Confirm the removal in the dialog.'},
        {title:'Review what remains',detail:'The uninstaller removes packaged application files and its matching Windows registration and shortcut. It keeps the SQL database and logins, .env configuration, protected credentials, backups, user-created files, the uninstaller and the installation marker. Separate services and scheduled tasks are not removed.'},
        {title:'Reinstall or retire data separately',detail:'The preserved folder cannot be overwritten by the fresh installer. Follow your administrator’s approved migration or data-retention process before moving or removing it; the uninstaller does not delete database data.'},
      ],
      checklist:['If the uninstaller reports the app is still running, close it or stop its service and retry.','If a file cannot be removed, resolve the reported access or running-process issue and retry.','Installations made with older installers may not include an uninstaller.'],
    },
    {
      id:'setup-recovery-troubleshooting',topicId:'setup',title:'Backup, startup and setup troubleshooting',audience:'System Admin · IT',readTime:'4 min',
      summary:'Know what to check when the wizard, SQL connection, startup or protected credential needs attention.',
      steps:[
        {title:'Connection fails in setup',detail:'Check that SQL Server is running, the host and port are reachable, the selected authentication mode is enabled, and the server certificate is trusted. Retry Test connection before completing setup.'},
        {title:'Setup is interrupted or cleanup is pending',detail:'Do not repeat a fresh installation over the same database. Ask a SQL administrator to inspect the database, temporary login, setup state and protected receipt. The production release guide describes the guarded temporary-login recovery command.'},
        {title:'Start or reopen the application',detail:'Use InAttend in the Windows Start menu. It opens the existing healthy app when one is already running. If the server is stopped and the app is in Program Files, approve the Windows administrator prompt under the same account used for setup. After all app tabs close, desktop mode waits 30 seconds before stopping; a missed browser-close event can leave it running for the next launch. A separately managed service stays running.'},
        {title:'Application does not start',detail:'Check that SQL Server is reachable and port 3000 is not occupied by a different application. Start InAttend using the same Windows account used during setup, or use the documented and tested credential recovery procedure for the service identity.'},
        {title:'Back up and rehearse recovery',detail:'Configure database backups, off-computer copies, retention and failure alerts for your environment. Protect the configuration, encryption key and credential recovery materials separately, and regularly test restoration on an isolated system.'},
      ],
    },
    {
      id:'hw-essl-zk-adms',
      topicId:'hardware',
      title:'eSSL & ZKTeco — Direct ADMS Cloud Push Setup',
      audience:'System Admin · Site IT',
      readTime:'5 min',
      summary:'Connect eSSL (X990, K30 Pro, Identix, eFace990) and ZKTeco (uFace800, SpeedFace, K40) machines directly to InAttend over HTTPS without running any local Windows server.',
      action:{label:'Open Biometric Devices',workspace:'system',page:'devices',perm:'devices.manage'},
      steps:[
        {
          title:'Register the terminal in InAttend',
          detail:'Go to System Administration → Biometric Devices → Register device. Select eSSL or ZKTeco, choose Direct ADMS Cloud Push, enter the machine’s exact hardware Serial Number (printed on the back sticker or visible under Menu → System Info → Device Info → Serial Number), choose its local UTC offset (+05:30 for India), and bind it to its physical Site.'
        },
        {
          title:'Issue a per-device gateway token',
          detail:'Open the Tokens & User Mapping tab, select the new terminal, and click Issue gateway token. Copy the one-time token — InAttend stores only a SHA-256 hash on the server.'
        },
        {
          title:'Configure Cloud Server (ADMS) on the biometric machine',
          detail:'On the physical terminal keypad or touchscreen, open Menu → Comm. → Cloud Server Settings (ADMS). Enable Domain Name, set Server Address to your InAttend hostname, enable HTTPS (port 443), and set the push path with your device token:',
          code:`Path: /api/devices/adms/iclock/cdata?token=<YOUR_DEVICE_TOKEN>\n# Machine automatically appends &SN=<SERIAL_NUMBER>&table=ATTLOG`
        },
        {
          title:'Verify handshake & live heartbeat',
          detail:'Save settings on the machine (or test from any laptop using the command below). Within 30 seconds, the terminal appears as Online in Device Inventory.',
          code:`curl "${origin}/api/devices/adms/iclock/cdata?SN=<YOUR_SN>&options=all&token=<YOUR_DEVICE_TOKEN>"\n# Expected response: GET OPTION FROM: <YOUR_SN> ... Realtime=1`
        },
        {
          title:'Map biometric User IDs to employees',
          detail:'In Tokens & User Mapping, link each machine User ID (PIN) to the corresponding InAttend employee. Any punch that arrives before mapping is safely held in the Event Queue (never lost) and processed in 1 click once mapped.'
        }
      ],
      checklist:[
        'Confirm machine date/time and UTC offset (+05:30) match the bound Site time zone.',
        'Outbound HTTPS (port 443) must be allowed from the office Wi-Fi / LAN.',
        'Default ADMS punch states map 0/4 → IN and 1/5 → OUT automatically.'
      ]
    },
    {
      id:'hw-mssql-sync',
      topicId:'hardware',
      title:'eSSL eTimeTrackLite / ZKTeco BioTime — MS-SQL Sync Bridge',
      audience:'System Admin · On-Premise SQL',
      readTime:'6 min',
      summary:'Already running eSSL eTimeTrackLite, ZKTeco BioTime, or COSEC SQL Server on an office PC? Keep SQL Server safely behind your firewall and sync punches over HTTPS.',
      action:{label:'Download Sync Script in Protocol Tab',workspace:'system',page:'devices',params:{section:'protocol'},perm:'devices.manage'},
      steps:[
        {
          title:'Register a bridge device in InAttend',
          detail:'Open Biometric Devices → Register device, select your brand (eSSL / ZKTeco / Matrix COSEC / Hikvision), set Primary Connection Method to MS-SQL Sync Bridge, enter your SQL Server reference table (e.g. dbo.DeviceLogs_4_2026 or dbo.iclock_transaction), and bind it to the Site.'
        },
        {
          title:'Create a read-only SQL Server login (least privilege)',
          detail:'On your local Windows SQL Server, create a dedicated read-only login that can only SELECT from the attendance log table — never use the sa account.',
          code:`CREATE LOGIN inattend_ro WITH PASSWORD = '<STRONG_LOCAL_PASSWORD>';\nUSE eTimeTrackLite;\nCREATE USER inattend_ro FOR LOGIN inattend_ro;\nGRANT SELECT ON dbo.DeviceLogs_4_2026 TO inattend_ro;`
        },
        {
          title:'Download the local Node.js sync bridge',
          detail:'Go to Biometric Devices → Protocol & Diagnostics and click Download .mjs to save inattend-mssql-sync.mjs onto the Windows/Linux host that can reach SQL Server on LAN.'
        },
        {
          title:'Configure local environment variables and start the bridge',
          detail:'Issue a device token in InAttend, set your local environment variables (keeping SQL credentials strictly on your local host), and run the bridge as a Windows Service / scheduled task / PM2 process:',
          code:`npm install mssql\nset MSSQL_URL=mssql://inattend_ro:<PASSWORD>@localhost/eTimeTrackLite\nset INATTEND_URL=${origin}/api/devices/ingest\nset INATTEND_DEVICE_TOKEN=<YOUR_DEVICE_TOKEN>\nset MSSQL_TABLE=dbo.DeviceLogs_4_2026\nnode inattend-mssql-sync.mjs`,
          tip:'InAttend deduplicates every DeviceLogId automatically — restarting the bridge or replaying a window will never create duplicate punches.'
        }
      ]
    },
    {
      id:'hw-matrix-cosec',
      topicId:'hardware',
      title:'Matrix COSEC — Push Gateway & REST API Integration',
      audience:'System Admin · Matrix COSEC',
      readTime:'5 min',
      summary:'Stream live punches from Matrix COSEC ARGO, VEGA FAX, PATH DCX, or COSEC CENTRA using direct HTTP push or the local Matrix gateway CLI.',
      action:{label:'Open Matrix Preview & Protocol Tab',workspace:'system',page:'devices',params:{section:'protocol'},perm:'devices.manage'},
      steps:[
        {
          title:'Register your Matrix COSEC reader & bind to Site',
          detail:'In Biometric Devices → Register device, choose Matrix COSEC and REST API / Webhook, assign the reader’s unique code (matching your COSEC MID), and bind it to the physical Site.'
        },
        {
          title:'Test a raw COSEC event in Protocol & Diagnostics',
          detail:'Open Protocol & Diagnostics → Matrix COSEC Preview to verify your entryCode (e.g. 0), exitCode (e.g. 1), and site UTC offset before enabling live delivery.'
        },
        {
          title:'Configure COSEC HTTP Push or Gateway CLI',
          detail:'Point your Matrix push adapter to POST /api/device-events (single event) or POST /api/devices/ingest (batch up to 200 events) using the device’s Bearer token:',
          code:`curl -X POST "${origin}/api/devices/ingest" \\\n  -H "Authorization: Bearer <YOUR_DEVICE_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"events":[{"externalId":"cosec-1001","deviceEmployeeCode":"1042","occurredAt":"2026-04-01T09:02:15+05:30","direction":"IN"}]}'`
        },
        {
          title:'Monitor heartbeats & held events',
          detail:'Send periodic POST /api/device-heartbeat pings (or rely on automatic heartbeats updated on every /api/devices/ingest batch) so offline alerts notify Ops automatically.'
        }
      ]
    },
    {
      id:'hw-hikvision-isapi',
      topicId:'hardware',
      title:'Hikvision — ISAPI HTTP Listening & Vendor SDK Setup',
      audience:'System Admin · Security IT',
      readTime:'5 min',
      summary:'Connect Hikvision MinMoe Face terminals (DS-K1T341AMF, DS-K1T671M) and HikCentral via native ISAPI HTTP Listening webhooks or HCNetSDK batch push.',
      action:{label:'Test Hikvision ISAPI Payload',workspace:'system',page:'devices',params:{section:'protocol'},perm:'devices.manage'},
      steps:[
        {
          title:'Register the Hikvision terminal & issue token',
          detail:'Register the device with brand Hikvision, protocol REST API / Webhook (for ISAPI HTTP Listening) or Vendor SDK Bridge (for HikCentral / HCNetSDK), enter the device serial number, and issue a Bearer token.'
        },
        {
          title:'Configure HTTP Listening inside the Hikvision Web Portal',
          detail:'Log into the terminal’s local web UI (Configuration → Network → Advanced Settings → HTTP Listening). Set Destination IP/Host to your InAttend domain, Protocol to HTTPS (443), and URL to:',
          code:`/api/devices/hikvision/event?token=<YOUR_DEVICE_TOKEN>`
        },
        {
          title:'Verify AccessControllerEvent normalization',
          detail:'InAttend parses employeeNoString (or cardNo), dateTime, serialNo, and attendanceStatus (checkIn / checkOut / breakIn / breakOut / overtimeIn / overtimeOut) automatically. You can dry-run a sample JSON event anytime in Protocol & Diagnostics:',
          code:`curl -X POST "${origin}/api/devices/hikvision/event" \\\n  -H "Authorization: Bearer <YOUR_DEVICE_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"dateTime":"2026-04-01T09:02:15+05:30","AccessControllerEvent":{"employeeNoString":"1042","attendanceStatus":"checkIn","serialNo":90412}}'`
        },
        {
          title:'Using Hikvision Vendor SDK / HikCentral instead?',
          detail:'If your site blocks direct device internet access, run a local HCNetSDK or HikCentral polling worker that maps each event and POSTs batches of up to 200 punches to POST /api/devices/ingest with Authorization: Bearer <token>.'
        }
      ]
    },
    {
      id:'hw-troubleshooting',
      topicId:'hardware',
      title:'Lossless Event Queue, Unmapped IDs & Troubleshooting',
      audience:'System Admin · Hardware IT',
      readTime:'4 min',
      summary:'How InAttend protects punch integrity when an employee is unmapped, a payroll period is sealed, or a device credential needs emergency rotation.',
      action:{label:'Open Event Queue',workspace:'system',page:'devices',params:{section:'events'},perm:'devices.manage'},
      steps:[
        {
          title:'Resolve "Unmapped" held punches in 2 clicks',
          detail:'If a new hire punches on a reader before their biometric ID is linked, the punch is stored safely as Unmapped with its original timestamp. Add the mapping in Tokens & User Mapping, then click Reprocess Mapped Events inside the Event Queue tab.'
        },
        {
          title:'Handle "Sealed Hold" punches cleanly',
          detail:'Punches arriving for an already-sealed payroll month are never silently dropped or mutated into closed payslips. They are held as Sealed Hold until authorized administrators reopen the period or record an approved arrears adjustment.'
        },
        {
          title:'Rotate or revoke a compromised device token immediately',
          detail:'In Tokens & User Mapping, click Rotate token (invalidates the old token immediately) or submit an Emergency Credential Revocation with an audit reason. Every revocation is logged permanently.'
        }
      ]
    },
    {
      id:'setup-modules-payroll-mode',
      topicId:'setup',
      title:'Configuring Application Modules & Payroll Processing Mode',
      audience:'System Admin',
      readTime:'4 min',
      summary:'Choose the exact payroll depth for your company and let InAttend automatically enable or disable linked platform modules without losing historical data.',
      action:{label:'Open Application Modules',workspace:'system',page:'modules',perm:'company.configure'},
      steps:[
        {
          title:'Open System Administration → Application Modules',
          detail:'Review the top Payroll Processing Mode selector. Five profiles are available: No Payroll, Attendance & Shift Handoff Only, External Payroll Connector, Core Payroll (Non-Statutory), and Full Enterprise Payroll & Statutory Compliance.'
        },
        {
          title:'Select your mode to auto-configure linked modules',
          detail:'Clicking any mode automatically enables the required platform modules (for example, Full Enterprise Payroll enables Payroll, Shifts, Leave, Expenses, Documents, and IT Assets) and deselects unused modules for lighter modes.'
        },
        {
          title:'Fine-tune optional modules & save with an audit note',
          detail:'You can still toggle individual optional modules (such as Biometric Devices, Analytics, Helpdesk, or Org Chart) independently, then click Save changes. Disabling any module hides its UI and blocks its APIs while preserving all historical data.'
        }
      ]
    },
    {
      id:'setup-org-sites',
      topicId:'setup',
      title:'Setting Up Sites, Geofences, Departments & Branding',
      audience:'HR Admin · System Admin',
      readTime:'4 min',
      summary:'Configure physical offices/plants with local time zones, GPS geofencing, selfie rules, departments, designations, and default display preferences.',
      action:{label:'Open Organization Setup',workspace:'hr',page:'organization',perm:'org.read'},
      steps:[
        {
          title:'Create each physical Site with its exact time zone',
          detail:'Go to HR Workspace → Organization Setup → Sites. Add each branch or plant with its IANA time zone (e.g. Asia/Kolkata), optional GPS latitude/longitude, geofence radius in meters, and Require Selfie flag.'
        },
        {
          title:'Add Departments, Designations & Employment Dimensions',
          detail:'Populate Departments and Designations. Switch Organization Setup Mode to Advanced in Application Modules if you also track Cost Centres, Teams, and Employment Types.'
        },
        {
          title:'Customize company defaults & personal Display Preferences',
          detail:'In System Administration → Branding & Defaults, set the default workspace, color theme, sidebar density, and date/currency formatting for your company. Individual users can switch Light / Dark / System mode, 8 accent palettes, table density, and paging anytime via Display & Grid Preferences (top-bar shortcut or user menu).'
        },
        {
          title:'Automated background maintenance scheduler',
          detail:'InAttend runs automated maintenance jobs in the background for Preboarding DOJ auto-activation (activating scheduled joiners on their Date of Joining), scheduled leave accruals, document/certification reminders, and expired session pruning.'
        }
      ]
    },
    {
      id:'people-onboarding',
      topicId:'people',
      title:'Unified Employee Intake, Access Modes & Bulk CSV Import',
      audience:'HR Admin · Site Admin · Payroll Admin',
      readTime:'5 min',
      summary:'Add employees in one streamlined flow with Identity & Contact, Site & Attendance Defaults, three Access Modes, optional Salary & PF, and initial Documents — or onboard dozens at once via CSV.',
      action:{label:'Open Employee Directory',workspace:'hr',page:'people',perm:'people.read'},
      steps:[
        {
          title:'Step 1 — Intake & Access (3 clean sections)',
          detail:'Open HR Workspace → Employee Directory and click + Add employee. Complete Identity & Contact (auto or manual Employee Code, full name, work email, mobile/WhatsApp number, Date of Joining, employment type), then configure Site & Attendance Defaults (Entity, Site/Branch, Department, Designation, Reporting Manager, Default Shift with optional 7-day roster auto-publish, Attendance Mode — Site Geofence, Office, WFH, Hybrid, or Field Duty — Leave Policy & Holiday Calendar summary, and optional Biometric/Kiosk ID).'
        },
        {
          title:'Choose the right Access Mode for the joiner',
          detail:'Pick one of three onboarding access options in Step 1: (1) Activate ESS Login Now — creates an Active employee with immediate portal access; (2) Preboarding (Activate on DOJ) — sets status to Preboarding so the hire can upload onboarding documents early while clock-ins, leave, and payroll stay locked until their DOJ; or (3) Biometric / WhatsApp Only — ideal for plant, warehouse, or field staff who punch at biometric terminals or Site Kiosk without a web login.',
          tip:'Joiners in Preboarding (Activate on DOJ) activate automatically on their Date of Joining via the daily scheduler — or HR can click Activate Now anytime from the Readiness Drawer.'
        },
        {
          title:'Step 2 (Optional) — Salary Structure & PF Setup',
          detail:'When Payroll Mode is Core or Full Enterprise, assign a Salary Template, Annual CTC, PF Calculation Basis, and Tax Regime with a live monthly gross preview. You can also skip this step and assign CTC later from the employee row or Employee 360° → Compensation & Payslips.'
        },
        {
          title:'Step 3 — Documents & Finish',
          detail:'Upload initial onboarding documents immediately inside the wizard or jump straight into the joiner’s Readiness & Documents Drawer to complete setup and verify files.'
        },
        {
          title:'Bulk Import via CSV with dry-run validation',
          detail:'Click Import CSV in Employee Directory (or open Bulk CSV Import) to download the template supporting phone, whatsapp, attendance_mode (Site/WFH/Office/Hybrid/Field), access_mode (ess_now/preboarding_doj/biometric_whatsapp_only), and biometric_id. Review row-level validation errors in the preview table before committing.'
        }
      ],
      checklist:[
        'Preboarding employees can log in to upload documents, but attendance punches and leave requests stay blocked until Active.',
        'Default Shift + 7-day auto-publish eliminates Day-1 missing-roster exceptions.',
        'CSV dry-run preview highlights invalid emails, duplicate codes, or unknown site names before any rows are written.'
      ]
    },
    {
      id:'people-upcoming-joiners',
      topicId:'people',
      title:'Upcoming Joiners & Day-1 Readiness Workflow',
      audience:'HR Admin · Site Admin',
      readTime:'4 min',
      summary:'Track every new hire in Preboarding or approaching their Date of Joining, filter by missing items, and complete Day-1 readiness in one click from the slide-over Readiness Drawer.',
      action:{label:'Open Upcoming Joiners',workspace:'hr',page:'people',params:{tab:'upcoming'},perm:'people.read'},
      steps:[
        {
          title:'Switch to the Upcoming Joiners tab in Employee Directory',
          detail:'Open HR Workspace → Employee Directory and select the Upcoming Joiners tab. It automatically lists all employees in Preboarding plus hires whose DOJ is within the next 30 days (highlighting hires within 7 days of Day 1).'
        },
        {
          title:'Filter by readiness blockers using KPI cards & chips',
          detail:'Use the five filter chips — All Joiners, Missing Documents, Pending Verification, Setup Incomplete, and Ready for Day 1 — to focus on immediate gaps. Each row displays live badges for Documents (X/Y), Shift, Leave Policy, and Biometric/WhatsApp readiness.'
        },
        {
          title:'Complete setup in 1 click inside the Readiness Drawer',
          detail:'Click any joiner row (or click Readiness on a Preboarding row in All Employees) to open the slide-over Readiness & Documents Drawer. From one place you can assign/publish their Default Shift, update Biometric ID / WhatsApp / Access Mode, provision a Preboarding ESS login, verify or waive Preboarding checklist tasks, review uploaded documents, or click Activate Now to move them to Active status immediately.'
        }
      ],
      checklist:[
        'Confirm Documents X/Y shows all required slots Verified before Day 1.',
        'Verify Shift and Biometric/WA badges are green for site/plant staff.',
        'Leave Preboarding joiners scheduled for auto-activation on DOJ, or click Activate Now for early joiners.'
      ]
    },
    {
      id:'people-documents-verification',
      topicId:'people',
      title:'Two-Way Multi-Document Upload & Verification (HR & Preboarding)',
      audience:'HR Admin · Site Admin · All Employees',
      readTime:'4 min',
      summary:'Collect, drag-and-drop, review, verify, or request re-uploads across five structured onboarding document slots plus custom files — supporting both HR admins and self-service employees.',
      action:{label:'Open Documents & Policies',workspace:'my',page:'documents'},
      steps:[
        {
          title:'Understand the 5 structured onboarding slots',
          detail:'InAttend organizes onboarding files into five core slots: Identity & KYC, Signed Offer / Appointment Letter, Profile Photo, Bank & Statutory Proof, and Policy Acknowledgements — plus unlimited custom additional uploads.'
        },
        {
          title:'Supported formats & server-side security verification',
          detail:'Upload PDF, JPG, PNG, WebP, or DOCX files up to 2.2 MB each. Every upload is verified on the server by binary file signature (magic bytes) and extension so spoofed or malformed files are rejected automatically.'
        },
        {
          title:'HR / Site Admin drag-and-drop & verification',
          detail:'Inside the Readiness Drawer or Employee 360° → Documents, drag and drop multiple files directly onto any slot (or open batch upload). Click Verify to approve a document, or click Request Re-upload and enter a clear review note (e.g. "Signature page missing") to flag it as Action Required.'
        },
        {
          title:'Employee Self-Service upload (Preboarding & Active)',
          detail:'Employees in Preboarding or Active status open My Workspace → Documents & Policies to see every required slot with live status badges (Pending Review, Verified, or Action Required along with HR’s note). They can drag-and-drop missing files or click Re-upload on any rejected slot.'
        }
      ]
    },
    {
      id:'people-offboarding',
      topicId:'people',
      title:'Offboarding, Hardened RBAC Revocation & Full & Final (F&F)',
      audience:'HR Admin · Payroll Admin · Security',
      readTime:'5 min',
      summary:'Manage exits cleanly with department clearance checklists, IT asset return tracking, atomic one-click access revocation, and automated F&F gratuity, leave settlement, and bank payout CSV.',
      action:{label:'Open Offboarding & Exits',workspace:'hr',page:'offboarding',perm:'people.read'},
      steps:[
        {
          title:'Initiate an offboarding case',
          detail:'In HR Workspace → Offboarding & Exits, select the departing employee, record Resignation Date, Notice Period, and Last Working Day (LWD). InAttend auto-generates IT, Finance, Admin, and Manager clearance tasks.'
        },
        {
          title:'Verify IT assets & outstanding salary advances',
          detail:'Confirm laptops, SIMs, and ID badges are marked Returned in IT & Physical Assets, and check whether any active loan/advance balance should be recovered during F&F.'
        },
        {
          title:'Execute atomic one-click Access Revocation',
          detail:'Click Revoke Access on the LWD. In a single database transaction, InAttend sets the user account to Disabled (blocking login, token refresh, and active sessions), removes all RBAC role assignments and grants, terminates active sessions, clears Kiosk PIN hashes, unmaps biometric device mappings, invalidates pending password-reset and MFA recovery tokens, and records an OFFBOARDING_ACCESS_REVOKED audit event.'
        },
        {
          title:'Calculate Full & Final settlement & export Bank Payout CSV',
          detail:'In Payroll → Statutory, Bank & F&F, generate the F&F worksheet — automatically computing Payment of Gratuity (5+ years eligible tenure), accrued leave encashment or negative leave debit, notice recovery, and advance deductions — then download the F&F Bank Payout CSV and Relieving Letter.'
        }
      ],
      checklist:[
        'Disabled accounts cannot authenticate, refresh sessions, or use password-reset links.',
        'Biometric mappings and Kiosk PINs are cleared immediately upon revocation.',
        'Review Gratuity eligibility and Leave Encashment/Debit lines before exporting F&F Bank CSV.'
      ]
    },
    {
      id:'attendance-daily-shifts',
      topicId:'attendance',
      title:'Daily Attendance, Field Duty, Kiosk, Tiered OT & Shift Rosters',
      audience:'Employees · Managers · Ops',
      readTime:'5 min',
      summary:'How employees punch from web/PWA (Site, WFH, Office, or Field Duty) or a shared Site Kiosk, how tiered 1.5x/2.0x overtime and contractor shifts work, and how exceptions are confirmed before closing.',
      action:{label:'Open My Attendance',workspace:'my',page:'attendance'},
      steps:[
        {
          title:'Punch IN / OUT from My Workspace (including Field Duty & offline)',
          detail:'On My Workspace Dashboard, pick Site, WFH, Office, or Field Duty and click Punch In. GPS coordinates and optional selfie are validated against site rules; if internet drops, punches queue safely offline on the device and sync automatically when connectivity returns.'
        },
        {
          title:'Run a shared tablet kiosk at the entrance',
          detail:'System Admins can open System Administration → Site Kiosk & Field Check-In on any reception tablet. Employees punch using their Employee Code + personal Kiosk PIN (set in My Account) with optional selfie verification and brute-force lockout protection.'
        },
        {
          title:'Plan shifts, auto-shift detection, contractors & tiered OT (1.5x / 2.0x)',
          detail:'Create versioned Shift Masters (with grace periods, auto-shift detection, daily/monthly OT caps, and automatic night/shift allowance rules) in Shifts & Rosters. Manage third-party agency labor in Contract Workforce. Approved overtime preserves each entry’s exact multiplier (e.g. 1.5x weekday vs. 2.0x rest-day/public holiday) all the way into payroll.'
        },
        {
          title:'Batch-confirm exceptions & regularize missed punches',
          detail:'Employees can click any date in My Attendance to submit Regularization, WFH, or On-Duty requests. Before payroll closing, Attendance Admins can batch-confirm pending attendance exceptions cleanly in Attendance Outcomes.'
        }
      ]
    },
    {
      id:'leave-workflow',
      topicId:'leave',
      title:'Leave Types, Accruals, Comp-Off Rules & Multi-Level Approvals',
      audience:'Employees · Managers · HR',
      readTime:'4 min',
      summary:'Configure leave entitlements, automated accruals, weekly offs, holidays, Comp-Off anti-double-dip validation, and Manager → HR multi-level approvals.',
      action:{label:'Open My Leave',workspace:'my',page:'leave'},
      steps:[
        {
          title:'Configure weekly offs & holiday calendar first',
          detail:'In HR Workspace → Leave Management → Calendar, set company weekly off days (e.g. Sunday or Saturday + Sunday) and publish mandatory + optional holidays for the year.'
        },
        {
          title:'Define leave types, accruals & carry-forward rules',
          detail:'Create Paid/Unpaid leave types (Casual, Sick, Earned, Comp-Off) with pro-rated accrual schedules, carry-forward caps, and encashment flags, then credit balances per employee, in bulk, or via automated accrual runs.'
        },
        {
          title:'Comp-Off & Overtime anti-double-dip protection',
          detail:'When an employee applies for or receives Comp-Off (CO) credit for a worked off-day/holiday, InAttend checks both Overtime Requests and Overtime Approvals for that target date — preventing employees from claiming both paid OT and Comp-Off for the same shift.'
        },
        {
          title:'Apply & approve with zero overlap',
          detail:'Employees apply from My Leave (with live working-day calculation excluding holidays/weekly offs). Managers review in Manager Workspace → Team Leave using bulk approval and the Who’s Away calendar.'
        }
      ]
    },
    {
      id:'payroll-closing-revisions',
      topicId:'payroll',
      title:'Monthly Payroll Closing, Period Seal Gates, Revisions & Variance',
      audience:'HR Admin · Payroll Admin',
      readTime:'6 min',
      summary:'Complete the 5-step attendance closing, pass mandatory Period Seal & Site Sign-Off governance gates, process CTC increments with arrears, and verify payroll variance before publishing.',
      action:{label:'Open Payroll & Closing',workspace:'hr',page:'payroll',perm:'payroll.read'},
      steps:[
        {
          title:'Complete 5-step Attendance Closing & Two-Person Seal',
          detail:'In Payroll & Closing, verify site attendance coverage, batch-confirm exceptions, collect all required Site Sign-Offs, and seal the month with independent Prepare + Close confirmation.'
        },
        {
          title:'Enforced Period Seal & Site Sign-Off Gates',
          detail:'Transitioning a pay run to Approved or Published is strictly blocked (409 Conflict) unless the linked attendance period draft is Sealed and all required Site Sign-Offs are complete. Authorized Super-Admins can execute an emergency override only with a mandatory audit reason.',
          tip:'If a site sign-off is pending, open the Period Closing checklist to see exactly which site still needs sign-off before approving the run.'
        },
        {
          title:'Process Salary Increments & Retroactive Arrears',
          detail:'Use the Compensation Revisions tab to initiate a % hike or new Annual CTC with an effective date. Route through Manager → HR → Finance approval; on Publish, InAttend supersedes the old structure, queues retroactive arrears for any elapsed closed months, and stores a downloadable PDF Revision Letter.'
        },
        {
          title:'Review Tiered OT, Variance & Publish Payslips',
          detail:'Pay runs automatically aggregate approved overtime grouped by multiplier tier (1.5x vs. 2.0x), shift allowances, approved expense reimbursements, loan EMIs, and arrears. Inspect the month-over-month Payroll Variance summary, then approve and publish payslips to employees.'
        }
      ]
    },
    {
      id:'payroll-tax-statutory',
      topicId:'payroll',
      title:'Approved Tax Proofs → Live Monthly TDS, State PT/LWF & Statutory Filings',
      audience:'Payroll Admin · Finance · Employees',
      readTime:'5 min',
      summary:'How verified employee investment proofs automatically recalculate monthly TDS across the financial year, plus automated State Professional Tax slabs, LWF deductions, and statutory exports.',
      action:{label:'Open Statutory, Bank & F&F',workspace:'hr',page:'payroll',perm:'payroll.read'},
      steps:[
        {
          title:'Approve employee Tax Declarations (Old vs. New Regime)',
          detail:'Employees submit declarations and proofs (Section 80C, 80D, HRA exemption, NPS 80CCD, Home Loan interest, and Tax Regime) in My Payslips → Tax Declarations. Payroll/HR Admins review and approve proofs in Statutory, Bank & F&F.'
        },
        {
          title:'Automatic YTD TDS rolling & Form 16 Part B reconciliation',
          detail:'During every pay run, InAttend queries approved tax declarations for the active Financial Year, calculates projected annual taxable income net of verified exemptions under the employee’s regime, subtracts YTD TDS already deducted across prior Published payslips, and spreads the remaining tax evenly over remaining FY months. The full tax breakdown is stored in payslip metadata so My Payslips and Form 16 Part B reconcile accurately.'
        },
        {
          title:'Automated State Professional Tax (PT) slabs & LWF',
          detail:'Pay runs automatically apply state-specific PT slabs based on the employee’s site state (including special month slabs such as Maharashtra February ₹300) and configured Labour Welfare Fund (LWF) schedules.'
        },
        {
          title:'Export NEFT Bank Advice, EPF ECR, ESIC & Form 16',
          detail:'In Statutory, Bank & F&F, generate Bank Payout CSV / NEFT sheets, EPF ECR text files, ESIC/PT returns, and Form 16 Part B certificates directly from published payroll data.'
        }
      ]
    },
    {
      id:'expenses-payslips-self',
      topicId:'expenses',
      title:'My Payslips Privacy Mask, Expense Claims & Salary Advances',
      audience:'All Employees · Finance',
      readTime:'4 min',
      summary:'View masked payslips with TDS & tiered OT breakdowns, download Financial Year ZIP archives, submit expense claims (payroll or off-cycle bank payout), and track advance EMIs.',
      action:{label:'Open My Payslips',workspace:'my',page:'payslips'},
      steps:[
        {
          title:'Privacy-masked payslips with detailed tax & OT breakdowns',
          detail:'My Payslips & Compensation always masks currency amounts (₹••••••) on entry to protect screen privacy. Click Show amounts whenever you want to view figures — including per-tier OT hours/amounts and your YTD TDS calculation breakdown — or download any month’s PDF or FY ZIP archive in 1 click.'
        },
        {
          title:'Submit itemized expense claims with receipts',
          detail:'In My Workspace → Expenses & Advances, attach item receipts and select the policy payout mode (Monthly Payroll or Off-Cycle Bank Transfer). Claims route cleanly through Manager → Finance.'
        },
        {
          title:'Request salary advances or loans with EMI tracking',
          detail:'Advances route through Manager → HR → Finance with eligibility cap checks. Approved EMIs deduct automatically in monthly pay runs, with HR controls for EMI pause or foreclosure.'
        }
      ]
    },
    {
      id:'security-governance',
      topicId:'security',
      title:'Role Separation, 2FA, Offboarding Lockout, Encryption & Audit Trail',
      audience:'System Admin · Security',
      readTime:'5 min',
      summary:'Enforce separation of duties, 3-tier TOTP 2FA, office CIDR IP allowlists, instant disabled-account lockout, encrypted sensitive storage, and immutable security audit logs.',
      action:{label:'Open Security & Access',workspace:'system',page:'security',perm:'system.read'},
      steps:[
        {
          title:'Assign least-privilege roles cleanly',
          detail:'In System Administration → Administrator Roles, keep HR Admin, Attendance Admin, Site Admin, and System Admin separated. Site-scoped grants never leak into company-wide permissions, and System Admins govern platform security without viewing private employee salaries.'
        },
        {
          title:'Enable 3-tier 2FA, IP Allowlists & Session Governance',
          detail:'Configure organization-wide or role-based TOTP Authenticator enforcement in Security & Access, restrict access to office CIDR IP ranges, inspect active sessions, and revoke compromised sessions immediately. Disabled or offboarded accounts are blocked at login, token refresh, and active session middleware.'
        },
        {
          title:'Data encryption, upload signature validation & backups',
          detail:'Sensitive credentials and PII fields are encrypted at rest, document uploads pass server-side binary signature (magic-byte) validation, and System Health tracks database WAL status, backups, and expired session pruning.'
        },
        {
          title:'Workflows, Alerts & Security Audit Trail',
          detail:'Configure approval escalation SLAs in Workflows & SLAs, connect SMTP Email / Slack / WhatsApp / HMAC Webhooks in Alerts (with SSRF protection), and export the immutable Security Audit Trail anytime.'
        }
      ]
    }
  ];
}

export function HelpGuidePage({params}:{params:URLSearchParams}){
  const {can}=useApp();
  const origin=typeof window!=='undefined'?window.location.origin:'https://your-inattend-host';
  const articles=useMemo(()=>buildArticles(origin),[origin]);

  const paramTopic=params.get('topic')||'';
  const [selectedTopic,setSelectedTopic]=useState<string>(()=>TOPICS.some(t=>t.id===paramTopic)?paramTopic:'hardware');
  const [search,setSearch]=useState('');
  const [copiedId,setCopiedId]=useState<string|null>(null);

  useEffect(()=>{
    if(paramTopic&&TOPICS.some(t=>t.id===paramTopic))setSelectedTopic(paramTopic);
  },[paramTopic]);

  const q=search.trim().toLowerCase();
  const visibleArticles=useMemo(()=>{
    if(q){
      return articles.filter(a=>
        `${a.title} ${a.summary} ${a.audience} ${a.steps.map(s=>`${s.title} ${s.detail} ${s.code||''}`).join(' ')}`
          .toLowerCase()
          .includes(q)
      );
    }
    return articles.filter(a=>a.topicId===selectedTopic);
  },[articles,q,selectedTopic]);

  const activeTopicMeta=TOPICS.find(t=>t.id===selectedTopic)||TOPICS[0];

  async function copySnippet(text:string,id:string){
    try{
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(()=>setCopiedId(cur=>cur===id?null:cur),2200);
    }catch{}
  }

  return <>
    <PageHeader
      title="Help & setup guide"
      tag="inAttend · Handbook"
      sub="Step-by-step operational guides for biometric hardware (eSSL, ZKTeco, Matrix COSEC, Hikvision), employee onboarding & Upcoming Joiners, document verification, tiered overtime, payroll & TDS compliance, and security governance."
      actions={can('devices.manage')?<button type="button" className="button primary" onClick={()=>go('system','devices')}><Fingerprint size={14}/>Open Biometric Devices</button>:undefined}
    />

    <div className="help-layout">
      <aside className="help-rail" aria-label="Guide topics">
        <div className="search" style={{width:'100%'}}>
          <Search size={14}/>
          <input
            value={search}
            onChange={e=>setSearch(e.target.value)}
            placeholder="Search guides, onboarding, preboarding, eSSL, TDS…"
            aria-label="Search help guides"
          />
        </div>
        <nav className="help-topic-list" aria-label="Documentation categories">
          {TOPICS.map(t=>{
            const Icon=t.icon;
            const count=articles.filter(a=>a.topicId===t.id).length;
            const active=!q&&selectedTopic===t.id;
            return <button
              key={t.id}
              type="button"
              className={`help-topic-btn ${active?'active':''}`}
              onClick={()=>{setSearch('');setSelectedTopic(t.id)}}
            >
              <Icon size={16}/>
              <span className="help-topic-copy">
                <b>{t.label}</b>
                <small>{t.tagline}</small>
              </span>
              <span className="mono help-topic-count">{count}</span>
            </button>;
          })}
        </nav>
      </aside>

      <div className="help-main stack">
        {!q&&selectedTopic==='hardware'&&<Panel
          title="Supported biometric hardware & connection matrix"
          sub="Quick comparison of supported brands and primary connection methods before following a brand guide below."
          actions={can('devices.manage')?<button type="button" className="button sm" onClick={()=>go('system','devices',{section:'protocol'})}><Cpu size={13}/>Open Protocol Simulator</button>:undefined}
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Brand</th>
                  <th>Connection Methods</th>
                  <th>Recommended Method</th>
                  <th>Key Advantage</th>
                </tr>
              </thead>
              <tbody>
                {HARDWARE_BRANDS.map(b=><tr key={b.id}>
                  <td>
                    <strong>{b.name}</strong>
                    <div><small className="muted">{b.models}</small></div>
                  </td>
                  <td style={{whiteSpace:'normal',fontSize:12}}>{b.methods.map(m=>CONNECTION_METHOD_INFO[m].label).join(' · ')}</td>
                  <td>
                    <strong style={{fontSize:12.5}}>{CONNECTION_METHOD_INFO[b.recommended].label}</strong>
                    <div className="mono muted" style={{fontSize:11}}>{CONNECTION_METHOD_INFO[b.recommended].endpoint}</div>
                  </td>
                  <td style={{whiteSpace:'normal',fontSize:12,color:'var(--text-2)'}}>{b.summary}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </Panel>}

        {!q&&selectedTopic==='people'&&<Panel
          title="Employee onboarding access modes at a glance"
          sub="Choose the right access mode during intake — or switch anytime from the Readiness & Documents Drawer."
          actions={can('people.read')?<button type="button" className="button sm" onClick={()=>go('hr','people',{tab:'upcoming'})}><Users size={13}/>Open Upcoming Joiners</button>:undefined}
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Access Mode</th>
                  <th>Initial Status</th>
                  <th>What the employee can do before Day 1</th>
                  <th>Best for</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>Activate ESS Login Now</strong></td>
                  <td><strong style={{fontSize:12}}>Active</strong></td>
                  <td style={{whiteSpace:'normal',fontSize:12}}>Full My Workspace access immediately — attendance punch, leave, documents, expenses, and payslips.</td>
                  <td style={{whiteSpace:'normal',fontSize:12,color:'var(--text-2)'}}>Employees already working or joining today.</td>
                </tr>
                <tr>
                  <td><strong>Preboarding (Activate on DOJ)</strong></td>
                  <td><strong style={{fontSize:12}}>Preboarding</strong></td>
                  <td style={{whiteSpace:'normal',fontSize:12}}>Log in to upload &amp; track onboarding documents only. Attendance, leave, and payroll unlock automatically on DOJ (or when HR clicks Activate Now).</td>
                  <td style={{whiteSpace:'normal',fontSize:12,color:'var(--text-2)'}}>Upcoming hires completing KYC, offer sign-off &amp; bank proofs ahead of Day 1.</td>
                </tr>
                <tr>
                  <td><strong>Biometric / WhatsApp Only</strong></td>
                  <td><strong style={{fontSize:12}}>Active</strong></td>
                  <td style={{whiteSpace:'normal',fontSize:12}}>No web ESS login required; punches via biometric machine or Site Kiosk using Employee Code / Biometric ID, while HR uploads documents on their behalf.</td>
                  <td style={{whiteSpace:'normal',fontSize:12,color:'var(--text-2)'}}>Plant, factory, warehouse, or frontline field staff without corporate email logins.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>}

        {q&&<div className="help-search-meta">
          <span>Showing <strong className="mono">{visibleArticles.length}</strong> guide{visibleArticles.length===1?'':'s'} matching “{search.trim()}”</span>
          <button type="button" className="link" onClick={()=>setSearch('')}>Clear search</button>
        </div>}

        {!q&&<div className="help-topic-heading">
          <h2>{activeTopicMeta.label}</h2>
          <p>{activeTopicMeta.tagline}</p>
        </div>}

        {visibleArticles.length===0?<Panel>
          <div className="empty-state">
            <div className="empty-state-icon"><BookOpen size={18}/></div>
            <h3>No matching guides found</h3>
            <p>Try searching for onboarding (Preboarding, Upcoming Joiners, DOCX, CSV), biometric brands (eSSL, ZKTeco, Hikvision, Matrix), or workflows (TDS, PT, Overtime, Offboarding, 2FA).</p>
            <button type="button" className="button primary" onClick={()=>setSearch('')}>Browse all topics</button>
          </div>
        </Panel>:visibleArticles.map(article=><Panel
          key={article.id}
          title={article.title}
          sub={`${article.audience} · ${article.readTime} read`}
          actions={article.action&&(!article.action.perm||can(article.action.perm))?<button
            type="button"
            className="button sm"
            onClick={()=>go(article.action!.workspace,article.action!.page,article.action!.params)}
          >
            {article.action.label}<ArrowRight size={13}/>
          </button>:undefined}
        >
          <div className="panel-body stack" style={{gap:14}}>
            <p className="help-article-summary">{article.summary}</p>
            <ol className="help-steps">
              {article.steps.map((st,idx)=>{
                const codeId=`${article.id}-${idx}`;
                return <li key={idx} className="help-step">
                  <span className="help-step-num mono">{String(idx+1).padStart(2,'0')}</span>
                  <div className="help-step-body">
                    <h4>{st.title}</h4>
                    <p>{st.detail}</p>
                    {st.code&&<div className="help-code-wrap">
                      <button
                        type="button"
                        className="help-copy-btn"
                        onClick={()=>void copySnippet(st.code!,codeId)}
                        aria-label="Copy snippet"
                      >
                        {copiedId===codeId?<><Check size={12}/>Copied</>:<><Copy size={12}/>Copy</>}
                      </button>
                      <pre className="code-block mono">{st.code}</pre>
                    </div>}
                    {st.tip&&<p className="help-step-tip"><KeyRound size={12}/><span>{st.tip}</span></p>}
                  </div>
                </li>;
              })}
            </ol>
            {article.checklist&&article.checklist.length>0&&<div className="help-checklist">
              <h5>Quick verification checklist</h5>
              <ul>
                {article.checklist.map((item,i)=><li key={i}>{item}</li>)}
              </ul>
            </div>}
          </div>
        </Panel>)}
      </div>
    </div>
  </>;
}
