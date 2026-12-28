import { useState } from 'react';
import { Icon } from '../common/Icon';
import type { PipelinePhase } from '@domain/types';
import { usePipelineStore } from '../../stores/pipelineStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { PipelineSpine } from '../PipelineSpine/PipelineSpine';
import { ChatPane } from './ChatPane';
import { CompanionPane } from './CompanionPane';
import { PhaseHeader } from './PhaseHeader';
import { SplitPane } from './SplitPane';

const COLLAPSED_KEY = 'novel-engine:pipeline-spine-collapsed';

/** Quiet card shown when the selected phase is still locked. */
function LockedPhaseCard({
  phase,
  previousLabel,
}: {
  phase: PipelinePhase;
  previousLabel: string | null;
}): React.ReactElement {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-sm rounded-[13px] border border-ne-line bg-ne-bg1 p-6 text-center">
        <div className="font-ne-serif text-lg text-ne-ink">{phase.label}</div>
        {phase.agent && <div className="mt-1 text-xs text-ne-ink-dim">{phase.agent}</div>}
        <p className="mt-3 text-sm leading-relaxed text-ne-ink-dim">{phase.description}</p>
        {previousLabel && (
          <div className="mt-4 text-xs font-medium text-ne-ink-faint">
            Unlocks after {previousLabel}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The Workspace view: PipelineSpine (left) + workbench column (right).
 * The workbench body is the chat ‖ companion split. ChatPane owns the
 * phase↔conversation wiring (auto-activation) via usePhaseConversations.
 */
export function WorkspaceView(): React.ReactElement {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  function togglePipeline() {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
    } catch {
      // The toggle still works when storage is unavailable.
    }
  }

  const phases = usePipelineStore((s) => s.phases);
  const selectedPhaseId = useWorkspaceStore((s) => s.selectedPhaseId);

  const selectedPhase = phases.find((p) => p.id === selectedPhaseId) ?? null;
  const selectedIdx = selectedPhase ? phases.findIndex((p) => p.id === selectedPhase.id) : -1;
  const previousLabel = selectedIdx > 0 ? phases[selectedIdx - 1].label : null;

  return (
    <div className="flex h-full min-h-0 bg-ne-bg0">
      <div className="relative shrink-0">
        <div id="workspace-pipeline" hidden={collapsed} className="h-full">
          <PipelineSpine />
        </div>
        <button
          type="button"
          aria-controls="workspace-pipeline"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Show pipeline steps' : 'Hide pipeline steps'}
          title={collapsed ? 'Show pipeline steps' : 'Hide pipeline steps'}
          onClick={togglePipeline}
          className={`absolute top-1/2 z-20 flex h-9 w-4 -translate-y-1/2 items-center justify-center rounded border border-ne-line bg-ne-bg1 text-ne-ink-faint transition-colors hover:text-ne-brass-hi ${
            collapsed ? 'left-0' : '-right-2'
          }`}
        >
          <Icon name="chevronRight" size={11} strokeWidth={2} className={collapsed ? '' : 'rotate-180'} />
        </button>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <PhaseHeader phase={selectedPhase} />
        <div className="min-h-0 flex-1">
          {selectedPhase?.status === 'locked' ? (
            <LockedPhaseCard phase={selectedPhase} previousLabel={previousLabel} />
          ) : phases.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-ne-ink-faint">
              Select a book in the Library to begin
            </div>
          ) : (
            <SplitPane left={<ChatPane phase={selectedPhase} />} right={<CompanionPane />} />
          )}
        </div>
      </div>
    </div>
  );
}
