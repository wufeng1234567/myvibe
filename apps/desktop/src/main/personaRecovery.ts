/**
 * 桌面端 Magpie 网关断线重连与待提炼积压追赶守护器：
 * - 启动首轮巡检（2.5s）、周期轻探活（30s）与系统休眠唤醒（powerMonitor resume）自动触发自愈
 * - 网关恢复在线后自动解除 CONNECTION_FAILED / 可用模型恢复类熔断，并分批平滑追赶积压队列
 */
import {
  getPersonaConfig,
  probeAndRecoverPersonaGateway,
  type PersonaReflectionTrace
} from "@myvibe/core";
import { powerMonitor } from "electron";

const INITIAL_PROBE_DELAY_MS = 2500;
const POLL_INTERVAL_MS = 30_000;
const RESUME_PROBE_DELAY_MS = 4000;
const CATCHUP_DELAY_MS = 4000;
const MAX_CATCHUP_BATCHES = 50;

export interface PersonaRecoveryMonitorOptions {
  root: string;
  onProgress: (trace: PersonaReflectionTrace) => void;
  onStateChanged: () => void;
  onReflectingChange: (reflecting: boolean) => void;
}

export interface PersonaRecoveryMonitorHandle {
  triggerSoon: (delayMs?: number, opts?: { forceProbe?: boolean }) => void;
  stop: () => void;
}

export function startPersonaRecoveryMonitor(
  opts: PersonaRecoveryMonitorOptions
): PersonaRecoveryMonitorHandle {
  let stopped = false;
  let running = false;
  let pendingTimer: NodeJS.Timeout | undefined;
  let catchupBatches = 0;
  let queuedForceProbe = false;

  const clearPendingTimer = () => {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = undefined;
    }
  };

  const scheduleNext = (delayMs: number, forceProbe = false) => {
    if (stopped) return;
    if (forceProbe) queuedForceProbe = true;
    clearPendingTimer();
    const safeDelay = Math.max(0, Math.round(delayMs));
    pendingTimer = setTimeout(() => {
      pendingTimer = undefined;
      const runForce = queuedForceProbe;
      queuedForceProbe = false;
      void runProbe(runForce);
    }, safeDelay);
    if (typeof pendingTimer.unref === "function") {
      pendingTimer.unref();
    }
  };

  const runProbe = async (forceProbe = false): Promise<void> => {
    if (stopped || running) return;
    running = true;
    let notifiedReflecting = false;

    try {
      const res = await probeAndRecoverPersonaGateway(opts.root, {
        autoReflect: true,
        forceProbe,
        timeoutMs: 2800,
        onProgress: (trace) => {
          if (trace.status === "running" && !notifiedReflecting) {
            notifiedReflecting = true;
            opts.onReflectingChange(true);
          }
          opts.onProgress(trace);
        }
      });

      if (res.recoveredFromError || res.reflectionTriggered) {
        opts.onStateChanged();
      }

      const cfg = getPersonaConfig(opts.root);
      const autoEnabled = cfg.enabled && cfg.mode !== "off" && cfg.autoReflectThreshold > 0;
      if (
        !stopped &&
        res.reflectionTriggered &&
        res.reflectionResult?.ok &&
        res.reflectionResult.reflectedCount > 0 &&
        autoEnabled &&
        res.pendingCount >= cfg.autoReflectThreshold &&
        !res.runtime.circuitOpen &&
        catchupBatches < MAX_CATCHUP_BATCHES
      ) {
        catchupBatches += 1;
        scheduleNext(CATCHUP_DELAY_MS, false);
      } else {
        catchupBatches = 0;
      }
    } catch {
      catchupBatches = 0;
    } finally {
      if (notifiedReflecting) {
        opts.onReflectingChange(false);
      }
      running = false;
    }
  };

  const onPowerResume = () => {
    catchupBatches = 0;
    scheduleNext(RESUME_PROBE_DELAY_MS, false);
  };

  try {
    powerMonitor.on("resume", onPowerResume);
  } catch {
    // 忽略非桌面环境监听异常
  }

  const pollTimer = setInterval(() => {
    if (!stopped && !running && !pendingTimer) {
      void runProbe(false);
    }
  }, POLL_INTERVAL_MS);
  if (typeof pollTimer.unref === "function") {
    pollTimer.unref();
  }

  scheduleNext(INITIAL_PROBE_DELAY_MS, false);

  return {
    triggerSoon: (delayMs = 300, triggerOpts = {}) => {
      if (stopped) return;
      catchupBatches = 0;
      scheduleNext(delayMs, Boolean(triggerOpts.forceProbe));
    },
    stop: () => {
      stopped = true;
      clearPendingTimer();
      clearInterval(pollTimer);
      try {
        powerMonitor.removeListener("resume", onPowerResume);
      } catch {
        // 忽略清理异常
      }
    }
  };
}
