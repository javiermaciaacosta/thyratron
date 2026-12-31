import { CronJob } from 'cron';
import crypto from 'node:crypto';
import { store } from './store.ts';
import type { AutomationConfig, ServerEvent } from './types.ts';

type RunAutomationFn = (auto: AutomationConfig) => Promise<{ conversationId: string; summary: string }>;

export class AutomationScheduler {
  private jobs = new Map<string, CronJob>();
  private runner?: RunAutomationFn;
  private emit?: (ev: ServerEvent) => void;

  public start(runner: RunAutomationFn, emit: (ev: ServerEvent) => void) {
    this.runner = runner;
    this.emit = emit;
    this.syncAll();
  }

  public syncAll() {
    for (const job of this.jobs.values()) {
      job.stop();
    }
    this.jobs.clear();

    for (const auto of store.listAutomations()) {
      if (auto.enabled) {
        this.scheduleOne(auto);
      }
    }
  }

  private scheduleOne(auto: AutomationConfig) {
    try {
      const job = new CronJob(
        auto.cron,
        () => {
          void this.triggerNow(auto.id);
        },
        null,
        true,
        auto.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      );
      this.jobs.set(auto.id, job);
      auto.nextRunAt = job.nextDate().toISO() ?? undefined;
      store.upsertAutomation(auto);
    } catch (err) {
      auto.lastStatus = 'error';
      auto.lastError = `Cron inválido: ${err instanceof Error ? err.message : String(err)}`;
      store.upsertAutomation(auto);
    }
  }

  public async triggerNow(id: string): Promise<AutomationConfig | undefined> {
    const auto = store.listAutomations().find((a) => a.id === id);
    if (!auto || !this.runner) return auto;

    const runId = crypto.randomUUID();
    const run = {
      id: runId,
      startedAt: new Date().toISOString(),
      status: 'running' as const,
    };
    auto.runs = [run, ...(auto.runs || [])].slice(0, 30);
    auto.lastRunAt = run.startedAt;
    auto.lastStatus = 'running';
    auto.lastError = undefined;
    store.upsertAutomation(auto);
    this.emit?.({ type: 'automation:updated', payload: auto });

    try {
      const result = await this.runner(auto);
      const finishedRun = {
        ...run,
        endedAt: new Date().toISOString(),
        status: 'ok' as const,
        conversationId: result.conversationId,
        summary: result.summary,
      };
      auto.runs = [finishedRun, ...auto.runs.filter((r) => r.id !== runId)].slice(0, 30);
      auto.lastStatus = 'ok';
      const job = this.jobs.get(auto.id);
      if (job) auto.nextRunAt = job.nextDate().toISO() ?? undefined;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const failedRun = {
        ...run,
        endedAt: new Date().toISOString(),
        status: 'error' as const,
        error: errMsg,
      };
      auto.runs = [failedRun, ...auto.runs.filter((r) => r.id !== runId)].slice(0, 30);
      auto.lastStatus = 'error';
      auto.lastError = errMsg;
    }

    store.upsertAutomation(auto);
    this.emit?.({ type: 'automation:updated', payload: auto });
    return auto;
  }

  public stopAll() {
    for (const job of this.jobs.values()) job.stop();
    this.jobs.clear();
  }
}

export const automationScheduler = new AutomationScheduler();
