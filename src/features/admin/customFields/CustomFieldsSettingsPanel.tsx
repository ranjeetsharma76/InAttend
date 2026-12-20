import { EyeOff, Filter, Lock, Pencil, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../api';
import { ErrorBoundary } from '../../../components/ErrorBoundary';
import {
  DataGrid,
  ErrorState,
  Kpis,
  Loading,
  PageHeader,
  Panel,
  Pill,
  useData,
} from '../../../components/ui';
import { useApp } from '../../../lib/context';
import { CustomFieldEditorModal } from './CustomFieldEditorModal';
import type { CustomFieldDef } from './types';

function CustomFieldsContent() {
  const { can } = useApp();
  const canEdit = can('org.write') || can('company.configure') || can('people.write');
  const [editing, setEditing] = useState<CustomFieldDef | null>(null);
  const defs = useData(() => api<{ slots: CustomFieldDef[] }>('/custom-fields'), []);

  const slots = defs.data?.slots || [];
  const enabledCount = slots.filter(s => s.isEnabled).length;
  const managerCount = slots.filter(s => s.isEnabled && s.showInManagerWorkspace).length;
  const maskedCount = slots.filter(s => s.isEnabled && s.isSensitiveMasked).length;

  return (
    <div className="w-full px-6" style={{ paddingBottom: 24 }}>
      <PageHeader
        title="Custom Employee Fields (10 Slots)"
        tag="Schema v60 · Governance"
        sub="Configure up to 10 organization-specific employee attributes surfaced across Employee 360°, CSV Mapping, Heatmap filters, and exports."
      />

      <Kpis
        label="Custom field governance summary"
        items={[
          { label: 'Total Reserved Slots', value: 10, tone: 'neutral', sub: 'cf_01 through cf_10', icon: SlidersHorizontal },
          { label: 'Active Fields', value: enabledCount, tone: 'accent', sub: 'Enabled across Employee 360°', icon: ShieldCheck },
          { label: 'Manager Visible', value: managerCount, tone: 'info', sub: 'Stripped for managers otherwise', icon: EyeOff },
          { label: 'Masked PII Fields', value: maskedCount, tone: maskedCount > 0 ? 'warn' : 'neutral', sub: 'Requires audited Reveal', icon: Lock },
        ]}
      />

      <Panel
        className="block"
        title="Custom Field Slot Registry"
        sub="Manager Workspace stripping and PII masking are strictly enforced on the backend API."
      >
        {defs.loading ? (
          <Loading rows={10} cols={6} />
        ) : defs.error ? (
          <ErrorState error={defs.error} retry={defs.reload} />
        ) : (
          <DataGrid
            label="Custom field slots"
            rows={slots}
            rowKey={r => r.slotKey}
            empty="No custom field definitions available."
            columns={[
              {
                id: 'slot',
                label: 'Slot',
                render: r => <span className="mono">{r.slotKey}</span>,
              },
              {
                id: 'label',
                label: 'Field Label',
                render: r => (
                  <div>
                    <strong>{r.label}</strong>
                    {r.dataType === 'SELECT' && r.selectOptions.length > 0 && (
                      <small>{r.selectOptions.join(' · ')}</small>
                    )}
                  </div>
                ),
              },
              {
                id: 'type',
                label: 'Type',
                render: r => <Pill tone="neutral">{r.dataType}</Pill>,
              },
              {
                id: 'status',
                label: 'Status',
                render: r => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Pill tone={r.isEnabled ? 'ok' : 'neutral'}>{r.isEnabled ? 'Enabled' : 'Disabled'}</Pill>
                    {r.isRequired && <Pill tone="warn">Required</Pill>}
                  </div>
                ),
              },
              {
                id: 'governance',
                label: 'Governance & Surfaces',
                render: r => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {r.showInHeatmapFilter && (
                      <Pill tone="accent">
                        <Filter size={10} /> Heatmap
                      </Pill>
                    )}
                    {r.showInManagerWorkspace ? (
                      <Pill tone="info">Manager Visible</Pill>
                    ) : (
                      <Pill tone="neutral">HR Only</Pill>
                    )}
                    {r.isSensitiveMasked && (
                      <Pill tone="warn">
                        <Lock size={10} /> Masked PII
                      </Pill>
                    )}
                    {r.includeInExport && <Pill tone="ok">Exportable</Pill>}
                  </div>
                ),
              },
              {
                id: 'actions',
                label: 'Configure',
                exportExclude: true,
                render: r =>
                  canEdit ? (
                    <button type="button" className="button sm" onClick={() => setEditing(r)}>
                      <Pencil size={12} /> Configure
                    </button>
                  ) : (
                    <span className="muted">View only</span>
                  ),
              },
            ]}
          />
        )}
      </Panel>

      <CustomFieldEditorModal
        field={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void defs.reload();
        }}
      />
    </div>
  );
}

export function CustomFieldsSettingsPanel() {
  return (
    <ErrorBoundary>
      <CustomFieldsContent />
    </ErrorBoundary>
  );
}
