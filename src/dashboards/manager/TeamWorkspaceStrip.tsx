import { CalendarDays, CalendarRange, Inbox, LayoutGrid } from 'lucide-react';
import { Panel } from '../../components/ui';
import { go } from '../../lib/router';

export function TeamWorkspaceStrip({
  teamCount,
  upcomingLeaveCount,
  scheduledCount,
  siteCount,
  totalPending,
  leaveOn = true,
  shiftsOn = true,
}: {
  teamCount: number;
  upcomingLeaveCount: number;
  scheduledCount: number;
  siteCount: number;
  totalPending: number;
  leaveOn?: boolean;
  shiftsOn?: boolean;
}) {
  return (
    <Panel
      title="Team Workspace"
      sub="Your team attendance, scheduling and approval hubs"
      className="workspace-hub"
    >
      <div className="workspace-cards manager-workspace-cards">
        <button
          type="button"
          className="ws-card-teal"
          onClick={() => go('manager', 'heatmap')}
        >
          <span className="workspace-card-title">
            <span className="workspace-icon">
              <LayoutGrid size={18} />
            </span>
            <strong>Team Heatmap</strong>
          </span>
          <span className="workspace-description">
            Live L1–L3 attendance grid and exceptions
          </span>
          <span className="workspace-foot">
            <span className="workspace-meta mono">{teamCount} Staff · Extended View</span>
            <span className="workspace-link">Open →</span>
          </span>
        </button>

        <button
          type="button"
          className="ws-card-violet"
          onClick={() => go('manager', leaveOn ? 'team-leave' : 'team-attendance')}
        >
          <span className="workspace-card-title">
            <span className="workspace-icon">
              <CalendarDays size={18} />
            </span>
            <strong>Team Leave</strong>
          </span>
          <span className="workspace-description">
            Requests, balances, holidays and comp-off
          </span>
          <span className="workspace-foot">
            <span className="workspace-meta mono">{upcomingLeaveCount} Upcoming (30d)</span>
            <span className="workspace-link">Open →</span>
          </span>
        </button>

        <button
          type="button"
          className="ws-card-emerald"
          onClick={() => go('manager', shiftsOn ? 'roster' : 'team-attendance')}
        >
          <span className="workspace-card-title">
            <span className="workspace-icon">
              <CalendarRange size={18} />
            </span>
            <strong>Team Roster</strong>
          </span>
          <span className="workspace-description">
            Weekly shifts, overrides and shift swaps
          </span>
          <span className="workspace-foot">
            <span className="workspace-meta mono">
              {scheduledCount} Scheduled · {siteCount} {siteCount === 1 ? 'Site' : 'Sites'}
            </span>
            <span className="workspace-link">Open →</span>
          </span>
        </button>

        <button
          type="button"
          className="ws-card-slate"
          onClick={() => go('manager', 'approvals')}
        >
          <span className="workspace-card-title">
            <span className="workspace-icon">
              <Inbox size={18} />
            </span>
            <strong>Approvals Inbox</strong>
          </span>
          <span className="workspace-description">
            Regularization, WFH, holiday and expense reviews
          </span>
          <span className="workspace-foot">
            <span className="workspace-meta mono">{totalPending} Pending</span>
            <span className="workspace-link">Open →</span>
          </span>
        </button>
      </div>
    </Panel>
  );
}
