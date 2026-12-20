import {Clock3,Fingerprint,KeyRound,MapPin,Plus,RotateCcw,ShieldAlert,Smartphone} from 'lucide-react';
import {useState} from 'react';
import {api} from '../../../api';
import {notifyToast} from '../../../components/Toast';
import {Pill} from '../../../components/ui';
import {ResetBoundDeviceModal} from '../../attendance/ResetBoundDeviceModal';
import type {Employee360Access,Profile,Profile360} from '../../employee360/types';
import {CareerTimelineCard} from './CareerTimelineCard';

export function EmploymentAccessTab({
  profile,
  ext,
  access,
  onProvisionLogin,
  onReload,
}:{
  profile:Profile;
  ext:Profile360|null;
  access:Employee360Access;
  onProvisionLogin:()=>void;
  onReload:()=>Promise<void>|void;
}){
  if(!access.showEmploymentAccessTab)return null;

  const [confirmRevoke,setConfirmRevoke]=useState(false);
  const [revoking,setRevoking]=useState(false);
  const [resetDeviceOpen,setResetDeviceOpen]=useState(false);
  const [secErr,setSecErr]=useState('');

  const acct=ext?.accountInfo||null;
  const pol=ext?.policySummary||null;
  const dbind=ext?.deviceBinding||null;
  const hasDevices=(ext?.devices?.length||0)>0||Boolean(profile.employee.biometric_code);

  async function handleRevokeSessions(){
    if(!acct||revoking)return;
    setSecErr('');
    setRevoking(true);
    try{
      const res=await api<{revoked:number}>(`/access/users/${acct.userId}/revoke-sessions`,{method:'POST'});
      setConfirmRevoke(false);
      notifyToast(
        res.revoked>0
          ?`Revoked ${res.revoked} active session${res.revoked===1?'':'s'} for ${acct.username}.`
          :`No active sessions remained for ${acct.username}.`,
        'ok'
      );
      await onReload();
    }catch(e){
      setSecErr((e as Error).message||'Failed to revoke sessions.');
    }finally{
      setRevoking(false);
    }
  }

  return <div className="e360-overview-stack">
    <CareerTimelineCard profile={profile}/>

    <div className="e360-policy-grid-2">
      <section className="e360-card" aria-label="Biometric and login security">
        <div className="e360-card-head">
          <div>
            <h4><KeyRound size={13}/>Biometric &amp; login security</h4>
            <p className="muted">Terminal enrollment, ESS credentials, and active sessions</p>
          </div>
          {!acct&&access.canProvisionAccount&&profile.employee.status!=='Separated'&&(
            <button type="button" className="button sm primary" onClick={onProvisionLogin}>
              <Plus size={12}/>Provision
            </button>
          )}
        </div>

        <dl className="kv" style={{margin:0}}>
          <dt><Fingerprint size={12} style={{verticalAlign:'-2px',marginRight:4}}/>Biometric</dt>
          <dd>
            {!hasDevices?<span className="muted">Not mapped</span>:(
              <div className="e360-bio-list">
                {profile.employee.biometric_code&&(
                  <span className="code">Reader ID: {profile.employee.biometric_code}</span>
                )}
                {(ext?.devices||[]).map((dev,i)=>(
                  <div key={`${dev.device_code}-${i}`} className="e360-bio-row">
                    <span>{dev.device_name} <small className="muted">· {dev.vendor}</small></span>
                    <span className="code">{dev.device_employee_code}</span>
                  </div>
                ))}
              </div>
            )}
          </dd>

          <dt>ESS login</dt>
          <dd>
            {acct?(
              <span className="mono">{acct.username}</span>
            ):(
              <span className="muted">Unprovisioned</span>
            )}
          </dd>

          <dt>Role</dt>
          <dd>
            {acct?(
              <span className="inline-actions">
                {(acct.roles.length?acct.roles:[acct.baseRole]).map(r=>(
                  <Pill key={r} tone="info">{r}</Pill>
                ))}
              </span>
            ):'—'}
          </dd>

          <dt>Active sessions</dt>
          <dd>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
              <span className="mono tabular-nums">
                {acct?`${acct.activeSessions} active`:'0'}
              </span>
              {acct&&access.canManageLogin&&acct.activeSessions>0&&(
                confirmRevoke?(
                  <span className="inline-actions">
                    <button type="button" className="button sm" disabled={revoking} onClick={()=>setConfirmRevoke(false)}>Cancel</button>
                    <button type="button" className="button sm danger" disabled={revoking} onClick={()=>void handleRevokeSessions()}>
                      {revoking?'Revoking…':'Confirm revoke'}
                    </button>
                  </span>
                ):(
                  <button type="button" className="button sm" onClick={()=>setConfirmRevoke(true)}>
                    <ShieldAlert size={12}/>Revoke
                  </button>
                )
              )}
            </div>
          </dd>

          {!access.isManagerWorkspace&&dbind&&(
            <>
              <dt><Smartphone size={12} style={{verticalAlign:'-2px',marginRight:4}}/>Mobile device</dt>
              <dd>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
                  <span className="mono" style={{fontSize:11}}>
                    {dbind.primaryDeviceId?`${dbind.primaryDeviceId.slice(0,18)}${dbind.primaryDeviceId.length>18?'…':''}`:'Not bound'}
                    {dbind.deviceResetCount>0&&<small className="muted" style={{display:'block'}}>Resets: {dbind.deviceResetCount}</small>}
                  </span>
                  {access.canManageLogin&&(
                    <button type="button" className="button sm" onClick={()=>setResetDeviceOpen(true)}>
                      <RotateCcw size={12}/>Reset Device
                    </button>
                  )}
                </div>
              </dd>
            </>
          )}
        </dl>

        {secErr&&<div className="alert error" role="alert" style={{margin:0}}>{secErr}</div>}
      </section>

      <section className="e360-card" aria-label="Attendance and geofence policy">
        <div className="e360-card-head">
          <div>
            <h4><MapPin size={13}/>Attendance &amp; geofence policy</h4>
            <p className="muted">Assigned shift schedule, off pattern, and site verification rules</p>
          </div>
          {pol&&<Pill tone={pol.requireGeofence?'ok':'neutral'}>{pol.requireGeofence?'Strict GPS':'Advisory GPS'}</Pill>}
        </div>

        {!pol?(
          <p className="muted" style={{margin:0,fontSize:12}}>Loading policy rules…</p>
        ):(
          <dl className="kv" style={{margin:0}}>
            <dt><Clock3 size={12} style={{verticalAlign:'-2px',marginRight:4}}/>Shift rule</dt>
            <dd className="tabular-nums">{pol.shiftRule}</dd>

            <dt>Weekly off</dt>
            <dd>{pol.weeklyOffs.length?pol.weeklyOffs.join(', '):'Site calendar default'}</dd>

            <dt>Geofence</dt>
            <dd className="tabular-nums">
              <strong>{pol.siteName}</strong>
              {' · '}
              {pol.geofenceRadiusM?`${pol.geofenceRadiusM}m radius`:'No radius limit'}
              {pol.requireSelfie?' · Selfie required':''}
            </dd>

            <dt>Work mode &amp; WFH</dt>
            <dd>
              <span>{pol.workModeDefault}</span>
              {' · '}
              <Pill tone={pol.wfhEligible?'ok':'neutral'}>
                {pol.wfhEligible?'WFH / OD Eligible':'On-site / Biometric Only'}
              </Pill>
            </dd>
          </dl>
        )}
      </section>
    </div>

    {!access.isManagerWorkspace&&access.canManageLogin&&(
      <ResetBoundDeviceModal
        open={resetDeviceOpen}
        employeeId={profile.employee.id}
        employeeName={profile.employee.display_name}
        boundDeviceId={dbind?.primaryDeviceId||null}
        rowVersion={dbind?.rowVersion}
        onClose={()=>setResetDeviceOpen(false)}
        onReset={onReload}
      />
    )}
  </div>;
}
