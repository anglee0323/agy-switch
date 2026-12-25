import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Loader2,
  Play,
  RefreshCw,
  Save,
  XCircle,
} from 'lucide-react';
import { useAccountStore } from '../stores/useAccountStore';
import { request } from '../utils/request';
import { isTauri } from '../utils/env';
import { showToast } from '../components/common/ToastContainer';
import type { Account } from '../types/account';

interface WarmupConfig {
  disabled: boolean;
  autoEnabled: boolean;
  intervalMinutes: number;
  model: string;
  autoEmails: string[];
  lastActivatedAt: Record<string, number>;
}

interface WarmupItemProgress {
  status: 'queued' | 'switching' | 'prompting' | 'refreshing' | 'success' | 'error' | string;
  stepText: string;
  replyPreview?: string;
  error?: string;
  afterResetTime?: string;
  updatedAt: string;
}

interface WarmupProgress {
  active: boolean;
  jobId: string | null;
  triggerSource: string | null;
  model: string;
  modelLabel: string;
  startedAt: string | null;
  finishedAt: string | null;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  currentIndex: number;
  currentEmail: string | null;
  stage: string;
  stageLabel: string;
  originalEmail: string | null;
  items: Record<string, WarmupItemProgress>;
  summary: string | null;
}

interface WarmupLogEntry {
  id: number;
  timestamp: string;
  level: string;
  triggerSource: string;
  email?: string;
  model?: string;
  message: string;
  afterResetTime?: string;
}

interface WarmupStateSnapshot {
  config: WarmupConfig;
  progress: WarmupProgress;
  logs: WarmupLogEntry[];
  agyAvailable: boolean;
  agyPath: string | null;
  model: string;
  modelLabel: string;
}

const FIXED_MODEL_LABEL = 'Gemini Helium (Low)';
const RUNNING_STATUSES = new Set(['switching', 'prompting', 'refreshing']);

function extractGeminiBuckets(account: Account) {
  const groups = account.quota?.quota_groups || [];
  const geminiGroup = groups.find((g) => g.display_name === 'Gemini Models');
  const allBuckets = groups.flatMap((g) => g.buckets || []);
  const weekly =
    geminiGroup?.buckets?.find((b) => b.bucket_id === 'gemini-weekly') ||
    allBuckets.find((b) => b.bucket_id === 'gemini-weekly') ||
    null;
  const fiveHour =
    geminiGroup?.buckets?.find((b) => b.bucket_id === 'gemini-5h') ||
    allBuckets.find((b) => b.bucket_id === 'gemini-5h') ||
    null;
  return { weekly, fiveHour };
}

function needsActivation(account: Account) {
  if (account.disabled) return false;
  const { weekly } = extractGeminiBuckets(account);
  if (!weekly) return false;
  const known = weekly.remaining_fraction_known !== false;
  return known && typeof weekly.remaining_fraction === 'number' && weekly.remaining_fraction >= 0.9999;
}

function formatReset(iso: string | null | undefined, locale: string, t: TFunction) {
  if (!iso) return t('warmup.reset_unknown');
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const dateText = new Date(ts).toLocaleString(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return `${dateText} (${t('warmup.reset_due')})`;
  const totalMin = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const rel =
    days > 0
      ? t('warmup.rel_days', { days, hours })
      : t('warmup.rel_hours', { hours, mins });
  return `${dateText} (${rel})`;
}

function mergeLogs(incoming: WarmupLogEntry[], existing: WarmupLogEntry[]) {
  const byId = new Map<number, WarmupLogEntry>();
  for (const item of [...incoming, ...existing]) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, 200);
}

export default function Warmup() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage?.startsWith('zh') ? 'zh-CN' : 'en-US';
  const { accounts, currentAccount, fetchAccounts, refreshAllQuotas } = useAccountStore();

  const [snapshot, setSnapshot] = useState<WarmupStateSnapshot | null>(null);
  const [progress, setProgress] = useState<WarmupProgress | null>(null);
  const [logs, setLogs] = useState<WarmupLogEntry[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const initializedRef = useRef(false);

  const loadState = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const state = await request<WarmupStateSnapshot>('get_warmup_state');
      setSnapshot(state);
      setProgress(state.progress);
      setLogs((prev) => mergeLogs(state.logs, prev));
      setAutoEnabled(state.config.autoEnabled);
      setIntervalMinutes(state.config.intervalMinutes || 30);
    } catch (error) {
      showToast(String(error), 'error');
    }
  }, []);

  useEffect(() => {
    void fetchAccounts();
    void loadState();
  }, [fetchAccounts, loadState]);

  useEffect(() => {
    if (initializedRef.current || accounts.length === 0 || !snapshot) return;
    const savedEmails = new Set(snapshot.config.autoEmails || []);
    const next = new Set<string>();
    if (savedEmails.size > 0) {
      for (const acc of accounts) {
        if (!acc.disabled && savedEmails.has(acc.email)) next.add(acc.id);
      }
    } else {
      for (const acc of accounts) {
        if (needsActivation(acc)) next.add(acc.id);
      }
    }
    setSelectedIds(next);
    initializedRef.current = true;
  }, [accounts, snapshot]);

  useEffect(() => {
    if (!isTauri()) return;
    const promises = [
      listen<WarmupProgress>('warmup://progress', (event) => {
        setProgress(event.payload);
      }),
      listen<WarmupLogEntry>('warmup://log', (event) => {
        setLogs((prev) => mergeLogs([event.payload], prev));
      }),
      listen<WarmupProgress>('warmup://done', (event) => {
        setProgress(event.payload);
        void fetchAccounts();
        void loadState();
      }),
    ];
    return () => {
      void Promise.all(promises).then((unlisteners) => unlisteners.forEach((fn) => fn()));
    };
  }, [fetchAccounts, loadState]);

  useEffect(() => {
    if (!progress?.active) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [progress?.active]);

  const active = Boolean(progress?.active);
  const locked = busy || active || refreshing || saving;

  const selectedEmails = useMemo(
    () => accounts.filter((a) => selectedIds.has(a.id)).map((a) => a.email),
    [accounts, selectedIds]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAllQuotas();
      await loadState();
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      const next = await request<WarmupConfig>('save_warmup_config', {
        patch: {
          autoEnabled,
          intervalMinutes: Math.max(10, Math.round(Number(intervalMinutes) || 30)),
          autoEmails: selectedEmails,
        },
      });
      setSnapshot((prev) => (prev ? { ...prev, config: next } : prev));
      setAutoEnabled(next.autoEnabled);
      setIntervalMinutes(next.intervalMinutes);
      showToast(t('warmup.config_saved'), 'success');
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStart = async (ids: string[]) => {
    if (ids.length === 0) {
      showToast(t('warmup.select_required'), 'warning');
      return;
    }
    setBusy(true);
    try {
      const initial = await request<WarmupProgress>('start_quota_warmup', { accountIds: ids });
      setProgress(initial);
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectPending = () => {
    setSelectedIds(new Set(accounts.filter((a) => needsActivation(a)).map((a) => a.id)));
  };

  const selectAll = () => {
    setSelectedIds(new Set(accounts.filter((a) => !a.disabled).map((a) => a.id)));
  };

  const clearSelection = () => setSelectedIds(new Set());

  const progressPct = useMemo(() => {
    if (!progress || progress.stage === 'idle' || progress.total === 0) return 0;
    const raw = Math.round((progress.completed / progress.total) * 100);
    if (progress.active) return Math.max(8, Math.min(96, raw));
    return progress.stage === 'done' ? 100 : raw;
  }, [progress]);

  const elapsedSeconds = useMemo(() => {
    if (!progress?.startedAt) return 0;
    const start = Date.parse(progress.startedAt);
    const end = progress.active ? nowTick : Date.parse(progress.finishedAt || '') || nowTick;
    return Number.isFinite(start) ? Math.max(0, Math.floor((end - start) / 1000)) : 0;
  }, [progress, nowTick]);

  const liveBadge = (item?: WarmupItemProgress) => {
    if (!item || !progress || progress.stage === 'idle') return null;
    const map: Record<string, { cls: string; text: string }> = {
      queued: { cls: 'badge-ghost', text: t('warmup.stage_queued') },
      switching: { cls: 'badge-info', text: t('warmup.stage_switching') },
      prompting: { cls: 'badge-info', text: t('warmup.stage_prompting') },
      refreshing: { cls: 'badge-info', text: t('warmup.stage_refreshing') },
      success: { cls: 'badge-success', text: t('warmup.stage_success') },
      error: { cls: 'badge-error', text: t('warmup.stage_error') },
    };
    const meta = map[item.status];
    if (!meta) return null;
    return (
      <span className={`badge badge-sm ${meta.cls}`} title={item.error || item.stepText}>
        {meta.text}
      </span>
    );
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-4">
      <section className="bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-emerald-500 text-white flex items-center justify-center shrink-0">
            <Clock3 size={20} />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-gray-900 dark:text-base-content">
              {t('warmup.title')}
            </h1>
            <p className="text-xs text-gray-500 dark:text-base-content/60">
              {t('warmup.subtitle', { model: FIXED_MODEL_LABEL })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="badge badge-outline border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-200 px-3 py-3 text-xs font-medium">
            {t('warmup.fixed_model', { model: FIXED_MODEL_LABEL })}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-outline gap-1.5"
            disabled={locked}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            {t('warmup.refresh')}
          </button>
        </div>
      </section>

      {snapshot && !snapshot.agyAvailable && (
        <div className="alert alert-warning text-sm">
          <AlertTriangle size={16} />
          <span>{t('warmup.agy_missing')}</span>
        </div>
      )}

      {progress && progress.stage !== 'idle' && (
        <section
          className={`border rounded-2xl p-4 space-y-2.5 ${
            !progress.active && progress.stage === 'done'
              ? progress.failed > 0
                ? 'border-amber-200 bg-amber-50/70 dark:border-amber-700/60 dark:bg-amber-950/30'
                : 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-700/60 dark:bg-emerald-950/30'
              : 'border-blue-200 bg-blue-50/70 dark:border-blue-700/60 dark:bg-blue-950/30'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex items-center gap-2 font-medium text-gray-900 dark:text-base-content">
              {progress.active ? (
                <Loader2 size={15} className="animate-spin text-blue-600" />
              ) : progress.failed > 0 ? (
                <XCircle size={15} className="text-amber-600" />
              ) : (
                <CheckCircle2 size={15} className="text-emerald-600" />
              )}
              <span>{progress.stageLabel}</span>
            </div>
            <span className="text-xs text-gray-600 dark:text-base-content/70 tabular-nums">
              {t('warmup.progress_meta', {
                completed: progress.completed,
                total: progress.total,
                succeeded: progress.succeeded,
                failed: progress.failed,
                elapsed: elapsedSeconds,
              })}
            </span>
          </div>
          <progress
            className={`progress w-full h-2 ${
              !progress.active && progress.stage === 'done'
                ? progress.failed > 0
                  ? 'progress-warning'
                  : 'progress-success'
                : 'progress-info'
            }`}
            value={progressPct}
            max={100}
          />
        </section>
      )}

      <section className="bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 max-w-xl">
          <label className="flex items-center gap-2.5 cursor-pointer font-medium text-sm text-gray-900 dark:text-base-content">
            <input
              type="checkbox"
              className="toggle toggle-sm toggle-success"
              checked={autoEnabled}
              onChange={(e) => setAutoEnabled(e.target.checked)}
              disabled={locked}
            />
            <span>{t('warmup.auto_title')}</span>
          </label>
          <p className="text-xs text-gray-500 dark:text-base-content/60">
            {t('warmup.auto_desc')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-base-content/70">
            {t('warmup.interval_label')}
            <input
              type="number"
              min={10}
              step={5}
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(Math.max(10, Number(e.target.value) || 30))}
              disabled={locked}
              className="input input-bordered input-xs w-16 text-center"
            />
            {t('warmup.minutes')}
          </label>
          <button
            type="button"
            className="btn btn-sm btn-outline gap-1.5"
            disabled={locked}
            onClick={() => void handleSaveConfig()}
          >
            <Save size={14} />
            {t('warmup.save_policy')}
          </button>
        </div>
      </section>

      <section className="bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-base-content">
            {t('warmup.accounts_title')}{' '}
            <span className="font-normal text-gray-500 dark:text-base-content/60">
              {t('warmup.accounts_count', { total: accounts.length, selected: selectedIds.size })}
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-xs btn-outline" disabled={locked} onClick={selectPending}>
              {t('warmup.select_pending')}
            </button>
            <button type="button" className="btn btn-xs btn-outline" disabled={locked} onClick={selectAll}>
              {t('warmup.select_all')}
            </button>
            <button type="button" className="btn btn-xs btn-outline" disabled={locked} onClick={clearSelection}>
              {t('warmup.clear_select')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary gap-1.5"
              disabled={locked || selectedIds.size === 0 || snapshot?.agyAvailable === false}
              onClick={() => void handleStart([...selectedIds])}
            >
              <Play size={14} />
              {t('warmup.activate_selected')}
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {accounts.length === 0 ? (
            <p className="text-sm text-center text-gray-500 py-6">{t('warmup.no_accounts')}</p>
          ) : (
            accounts.map((acc) => {
              const { weekly, fiveHour } = extractGeminiBuckets(acc);
              const pct = weekly ? Math.round(weekly.remaining_fraction * 1000) / 10 : 0;
              const pending = needsActivation(acc);
              const liveItem = progress?.items?.[acc.email];
              const isRunning = Boolean(liveItem && RUNNING_STATUSES.has(liveItem.status));
              const isCurrent = currentAccount?.id === acc.id;

              return (
                <article
                  key={acc.id}
                  className={`border rounded-xl p-3 space-y-2 transition-colors ${
                    isRunning
                      ? 'border-blue-400 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                      : 'border-gray-200 dark:border-base-300 bg-gray-50/50 dark:bg-base-200/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-xs checkbox-primary"
                        checked={selectedIds.has(acc.id)}
                        disabled={acc.disabled || locked}
                        onChange={() => toggleId(acc.id)}
                      />
                      <span className="font-medium text-sm text-gray-900 dark:text-base-content break-all">
                        {acc.email}
                      </span>
                      {acc.custom_label && (
                        <span className="badge badge-sm badge-ghost">{acc.custom_label}</span>
                      )}
                      {isCurrent && (
                        <span className="badge badge-sm badge-success badge-outline">
                          {t('warmup.badge_current')}
                        </span>
                      )}
                      {acc.disabled ? (
                        <span className="badge badge-sm badge-ghost">{t('warmup.badge_disabled')}</span>
                      ) : pending ? (
                        <span className="badge badge-sm badge-warning">{t('warmup.badge_pending')}</span>
                      ) : (
                        <span className="badge badge-sm badge-info badge-outline">
                          {t('warmup.badge_counting')}
                        </span>
                      )}
                      {liveBadge(liveItem)}
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      disabled={locked || acc.disabled || snapshot?.agyAvailable === false}
                      onClick={() => void handleStart([acc.id])}
                    >
                      {t('warmup.activate_one')}
                    </button>
                  </div>

                  <div className="grid grid-cols-[74px_1fr_auto] items-center gap-2 text-xs text-gray-500 dark:text-base-content/60">
                    <span>Gemini 7D</span>
                    <div className="h-2 rounded-full bg-gray-200 dark:bg-base-300 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          pct < 20 ? 'bg-red-500' : pct < 60 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                      />
                    </div>
                    <strong className="text-gray-900 dark:text-base-content tabular-nums">
                      {weekly ? `${pct}%` : '—'}
                    </strong>
                  </div>

                  <div className="flex flex-wrap justify-between gap-2 text-xs text-gray-500 dark:text-base-content/60">
                    <span>{t('warmup.weekly_reset', { value: formatReset(weekly?.reset_time, locale, t) })}</span>
                    <span>
                      {t('warmup.five_hour_left', {
                        value: fiveHour ? `${Math.round(fiveHour.remaining_fraction * 1000) / 10}%` : '—',
                      })}
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </section>

      <section className="bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 rounded-2xl p-4 space-y-2">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-base-content">
          {t('warmup.logs_title')}
        </h2>
        <div className="max-h-64 overflow-y-auto rounded-xl border border-gray-200 dark:border-base-300 bg-gray-50 dark:bg-base-200/40 p-3 font-mono text-xs space-y-1.5">
          {logs.length === 0 ? (
            <p className="text-gray-500 text-center py-4 font-sans">{t('warmup.logs_empty')}</p>
          ) : (
            logs.map((item) => (
              <div key={item.id} className="flex items-baseline gap-2 break-words">
                <span className="text-gray-400 shrink-0">
                  {new Date(item.timestamp).toLocaleTimeString(locale, { hour12: false })}
                </span>
                <span
                  className={`badge badge-xs shrink-0 ${
                    item.level === 'success'
                      ? 'badge-success'
                      : item.level === 'error'
                        ? 'badge-error'
                        : item.level === 'warn'
                          ? 'badge-warning'
                          : 'badge-info'
                  }`}
                >
                  {item.triggerSource === 'auto'
                    ? t('warmup.src_auto')
                    : item.triggerSource === 'manual'
                      ? t('warmup.src_manual')
                      : t('warmup.src_system')}
                </span>
                <span className="text-gray-800 dark:text-base-content">
                  {item.email ? `[${item.email}] ` : ''}
                  {item.message}
                  {item.afterResetTime
                    ? ` · ${formatReset(item.afterResetTime, locale, t)}`
                    : ''}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
