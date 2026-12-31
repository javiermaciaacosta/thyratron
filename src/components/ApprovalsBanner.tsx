import { CircleAlert } from 'lucide-react';
import { api } from '../lib/api';
import { useAppStore } from '../store/useAppStore';

/** Approvals requested outside the open chat (subagents, automations, other chats). */
export function ApprovalsBanner() {
  const approvals = useAppStore((s) => s.pendingApprovals);
  const activeId = useAppStore((s) => s.activeConversationId);
  const mainView = useAppStore((s) => s.mainView);
  const elsewhere = approvals.filter((a) => mainView !== 'chat' || a.conversationId !== activeId);
  if (elsewhere.length === 0) return null;

  return (
    <div className="agy-scroll max-h-[40vh] shrink-0 space-y-2 overflow-y-auto border-b border-[var(--border)] p-3" role="alert">
      {elsewhere.map(({ conversationId, toolCall }) => (
        <div
          key={`${conversationId}:${toolCall.id}`}
          className="rounded-xl border border-[var(--warning)]/40 bg-[var(--card)] p-3"
        >
          <p className="mb-2 flex items-center gap-2 text-[13px]">
            <CircleAlert size={14} className="shrink-0 text-[var(--warning)]" />
            <span className="min-w-0 break-words">Otro agente pide permiso · {toolCall.approvalReason}</span>
          </p>
          <pre className="agy-scroll mb-2 max-h-40 overflow-auto rounded-md bg-[var(--muted)] p-2 text-xs">
            {toolCall.name === 'run_command' ? String(toolCall.args.CommandLine) : JSON.stringify(toolCall.args, null, 2)}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-lg bg-[var(--primary)] px-3 py-1 text-xs text-[var(--primary-foreground)]"
              onClick={() => void api.resolveApproval(toolCall.id, 'allow')}
            >
              Permitir
            </button>
            <button
              type="button"
              className="rounded-lg bg-[var(--muted)] px-3 py-1 text-xs text-[var(--error)]"
              onClick={() => void api.resolveApproval(toolCall.id, 'deny')}
            >
              Denegar
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
