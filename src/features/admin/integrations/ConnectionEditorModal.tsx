import { useEffect, useState, type FormEvent } from 'react';
import { EXTERNAL_SOURCES } from '../../../../shared/integrations/constants';
import { api } from '../../../api';
import { Dialog } from '../../../components/ui';
import type { IntegrationConnection } from './types';
import {ConnectionSftpFields} from './ConnectionSftpFields';
import {ConnectionSecurityFields} from './ConnectionSecurityFields';
import {ConnectionEditorActions} from './ConnectionEditorActions';

interface Props {
  open: boolean;
  connection: IntegrationConnection | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ConnectionEditorModal({ open, connection, onClose, onSaved }: Props) {
  const [name, setName] = useState('');
  const [externalSource, setExternalSource] = useState<(typeof EXTERNAL_SOURCES)[number]>('SUCCESSFACTORS');
  const [direction, setDirection] = useState<'INBOUND' | 'OUTBOUND' | 'BIDIRECTIONAL'>('BIDIRECTIONAL');
  const [transport, setTransport] = useState<'SFTP' | 'MANUAL_ONLY'>('SFTP');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const [authMethod, setAuthMethod] = useState<'SSH_KEY' | 'PASSWORD'>('SSH_KEY');
  const [secret, setSecret] = useState('');
  const [knownHostFingerprint, setKnownHostFingerprint] = useState('');
  const [inboundPath, setInboundPath] = useState('/inbound');
  const [outboundPath, setOutboundPath] = useState('/outbound');
  const [archivePath, setArchivePath] = useState('/archive');
  const [requireReadyMarker, setRequireReadyMarker] = useState(true);
  const [pgpEnabled, setPgpEnabled] = useState(false);
  const [pgpPublicKeyArmored, setPgpPublicKeyArmored] = useState('');
  const [pgpPrivateKeyRef, setPgpPrivateKeyRef] = useState('');
  const [mappingProfileId, setMappingProfileId] = useState('builtin:sf_28');
  const [scheduleCron, setScheduleCron] = useState('0 2 * * *');
  const [expectedIntervalMinutes, setExpectedIntervalMinutes] = useState('1440');
  const [isEnabled, setIsEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    setTestMsg(null);
    setSecret('');
    if (connection) {
      setName(connection.name);
      setExternalSource(connection.externalSource);
      setDirection(connection.direction);
      setTransport(connection.transport);
      setHost(connection.host);
      setPort(String(connection.port || 22));
      setUsername(connection.username);
      setAuthMethod(connection.authMethod);
      setKnownHostFingerprint(connection.knownHostFingerprint);
      setInboundPath(connection.inboundPath || '/inbound');
      setOutboundPath(connection.outboundPath || '/outbound');
      setArchivePath(connection.archivePath || '/archive');
      setRequireReadyMarker(connection.requireReadyMarker);
      setPgpEnabled(connection.pgpEnabled);
      setPgpPublicKeyArmored('');
      setPgpPrivateKeyRef(connection.pgpPrivateKeyRef);
      setMappingProfileId(connection.mappingProfileId || 'builtin:sf_28');
      setScheduleCron(connection.scheduleCron || '0 2 * * *');
      setExpectedIntervalMinutes(String(connection.expectedIntervalMinutes || 1440));
      setIsEnabled(connection.isEnabled);
    } else {
      setName('');
      setExternalSource('SUCCESSFACTORS');
      setDirection('BIDIRECTIONAL');
      setTransport('SFTP');
      setHost('');
      setPort('22');
      setUsername('');
      setAuthMethod('SSH_KEY');
      setKnownHostFingerprint('');
      setInboundPath('/inbound');
      setOutboundPath('/outbound');
      setArchivePath('/archive');
      setRequireReadyMarker(true);
      setPgpEnabled(false);
      setPgpPublicKeyArmored('');
      setPgpPrivateKeyRef('');
      setMappingProfileId('builtin:sf_28');
      setScheduleCron('0 2 * * *');
      setExpectedIntervalMinutes('1440');
      setIsEnabled(true);
    }
  }, [open, connection]);

  async function handleTest() {
    setTesting(true);
    setTestMsg(null);
    try {
      const res = await api<{ ok: boolean; transport: string; host: string; port: number }>('/integrations/connections/test', {
        method: 'POST',
        body: JSON.stringify({
          connectionId: connection?.id,
          host,
          port: Number(port || 22),
          username,
          authMethod,
          secret: secret || undefined,
          knownHostFingerprint: knownHostFingerprint || null,
        }),
      });
      setTestMsg({ ok: res.ok, text: knownHostFingerprint.trim()?`Connected to ${res.host}:${res.port}; server host key verified.`:`Connected to ${res.host}:${res.port}; server identity was not verified. Add its host key fingerprint.` });
    } catch (e) {
      setTestMsg({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const payload = {
        scope: 'company',
        name,
        externalSource,
        direction,
        transport,
        host: transport === 'SFTP' ? host : null,
        port: Number(port || 22),
        username: username || null,
        authMethod,
        secret: secret || undefined,
        knownHostFingerprint: knownHostFingerprint || null,
        inboundPath,
        outboundPath,
        archivePath,
        requireReadyMarker,
        pgpEnabled,
        pgpPublicKeyArmored: pgpPublicKeyArmored || undefined,
        pgpPrivateKeyRef: pgpPrivateKeyRef || undefined,
        mappingProfileId: mappingProfileId || null,
        scheduleCron,
        expectedIntervalMinutes: Number(expectedIntervalMinutes || 1440),
        isEnabled,
        rowVersion: connection?.rowVersion,
      };
      if (connection) {
        await api(`/integrations/connections/${connection.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await api('/integrations/connections', { method: 'POST', body: JSON.stringify(payload) });
      }
      onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={connection ? `Edit Connection: ${connection.name}` : 'New Integration Connection'} sub="Credentials are encrypted with AES-256-GCM at rest and never returned in API responses.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="field"><span>Connection Name</span><input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. SAP SF Production SFTP" /></label>
          <label className="field"><span>External Source</span>
            <select value={externalSource} onChange={e => setExternalSource(e.target.value as typeof externalSource)}>
              {EXTERNAL_SOURCES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="field"><span>Direction</span>
            <select value={direction} onChange={e => setDirection(e.target.value as typeof direction)}>
              <option value="INBOUND">INBOUND</option><option value="OUTBOUND">OUTBOUND</option><option value="BIDIRECTIONAL">BIDIRECTIONAL</option>
            </select>
          </label>
          <label className="field"><span>Transport</span>
            <select value={transport} onChange={e => setTransport(e.target.value as typeof transport)}>
              <option value="SFTP">SFTP</option><option value="MANUAL_ONLY">MANUAL_ONLY</option>
            </select>
          </label>
        </div>

        {transport === 'SFTP' && <ConnectionSftpFields host={host} port={port} username={username} authMethod={authMethod} secret={secret} fingerprint={knownHostFingerprint} inbound={inboundPath} outbound={outboundPath} archive={archivePath} hasSecret={!!connection?.hasSecret} onChange={(field,value)=>{const setters:Record<string,(v:string)=>void>={host:setHost,port:setPort,username:setUsername,authMethod:v=>setAuthMethod(v as typeof authMethod),secret:setSecret,fingerprint:setKnownHostFingerprint,inbound:setInboundPath,outbound:setOutboundPath,archive:setArchivePath};setters[field]?.(value)}} />}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-slate-200 pt-3">
          <label className="field"><span>Mapping Profile ID</span>
            <select value={mappingProfileId} onChange={e => setMappingProfileId(e.target.value)}>
              <option value="builtin:sf_28">builtin:sf_28 (SuccessFactors 28-Col)</option>
              <option value="builtin:workday_matrix">builtin:workday_matrix (Workday WID + Matrix)</option>
            </select>
          </label>
          <label className="field"><span>Expected Interval (min)</span><input type="number" min={15} value={expectedIntervalMinutes} onChange={e => setExpectedIntervalMinutes(e.target.value)} /></label>
          <label className="field"><span>Cron Schedule</span><input className="mono" value={scheduleCron} onChange={e => setScheduleCron(e.target.value)} /></label>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-2"><input type="checkbox" checked={requireReadyMarker} onChange={e => setRequireReadyMarker(e.target.checked)} /> Require <code>.ready</code> atomic marker</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={pgpEnabled} onChange={e => setPgpEnabled(e.target.checked)} /> Enable OpenPGP encryption</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={isEnabled} onChange={e => setIsEnabled(e.target.checked)} /> Connection Enabled</label>
        </div>

        <ConnectionSecurityFields enabled={pgpEnabled} hasKey={!!connection?.hasPgpPublicKey} publicKey={pgpPublicKeyArmored} privateRef={pgpPrivateKeyRef} testMsg={testMsg} onPublicKey={setPgpPublicKeyArmored} onPrivateRef={setPgpPrivateKeyRef}/>
        {err && <div className="alert error text-xs">{err}</div>}

        <ConnectionEditorActions sftp={transport==='SFTP'} testing={testing} canTest={!!host&&!!username} busy={busy} onTest={()=>void handleTest()} onClose={onClose}/>
      </form>
    </Dialog>
  );
}
