import { Blocks, Building2, CheckCircle2, Layers, Wallet } from 'lucide-react';
import { Kpis } from '../../../components/ui';
import type { DeploymentProfileMeta, DraftFlagState, ModuleFlagRecord } from './types';

interface Props {
  activeProfile: DeploymentProfileMeta | null;
  flags: ModuleFlagRecord[];
  draft: Record<string, DraftFlagState>;
  setupMode: 'simple' | 'advanced';
  scope: 'tenant' | 'company';
  companyName: string;
  dirtyCount: number;
}

export function ModulesKpiRow({
  activeProfile,
  flags,
  draft,
  setupMode,
  scope,
  companyName,
  dirtyCount,
}: Props) {
  const readyFlags = flags.filter(f => f.isEntitled || f.moduleKey === 'MOD_ASSETS');
  const totalCount = flags.length;
  const enabledOptional = flags.filter(f => {
    if (f.moduleKey === 'CORE_PEOPLE' || f.moduleKey === 'CORE_ATTENDANCE_REG') return false;
    const d = draft[f.moduleKey];
    const on = d ? d.enabled : f.isEnabled;
    if (!f.isEntitled || !on) return false;
    if (f.moduleKey === 'MOD_PAYROLL' && (d?.modeCode || f.modeCode) === 'NONE') return false;
    return true;
  }).length;
  const enabledTotal = 2 + enabledOptional;

  const payrollState = draft.MOD_PAYROLL;
  const payrollMode = payrollState?.enabled ? payrollState.modeCode : 'NONE';
  const payrollLabel =
    payrollMode === 'FULL_STATUTORY'
      ? 'Full Statutory'
      : payrollMode === 'BASIC_NON_STAT'
        ? 'Basic Gross-to-Net'
        : 'Off (Closing Only)';

  return (
    <Kpis
      label="Application module posture"
      items={[
        {
          label: 'Deployment profile',
          value: activeProfile ? activeProfile.title.split(' (')[0] : 'Custom Matrix',
          tone: 'accent',
          sub: setupMode === 'advanced' ? 'Advanced org dimensions' : 'Simple org dimensions',
          icon: Layers,
        },
        {
          label: 'Enabled modules',
          value: `${enabledTotal} / ${totalCount}`,
          tone: 'ok',
          sub: `2 core + ${enabledOptional} optional linked`,
          icon: CheckCircle2,
        },
        {
          label: 'Payroll engine',
          value: payrollLabel,
          tone: payrollMode === 'NONE' ? 'neutral' : 'accent',
          sub: 'Period closing runs independently',
          icon: Wallet,
        },
        {
          label: scope === 'company' ? 'Scope override' : 'Configuration scope',
          value: dirtyCount > 0 ? `${dirtyCount} pending` : scope === 'company' ? companyName : 'Tenant Default',
          tone: dirtyCount > 0 ? 'warn' : 'neutral',
          sub: dirtyCount > 0 ? 'Unsaved draft edits' : `${readyFlags.filter(f => f.isEntitled).length} entitled slots`,
          icon: scope === 'company' ? Building2 : Blocks,
        },
      ]}
    />
  );
}
