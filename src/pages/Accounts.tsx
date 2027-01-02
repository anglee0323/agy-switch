import { Activity, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { format } from "date-fns";
import AccountTable from "../components/accounts/AccountTable";
import AddAccountDialog from "../components/accounts/AddAccountDialog";
import QuotaCycleDialog from "../components/accounts/QuotaCycleDialog";
import ModalDialog from "../components/common/ModalDialog";
import Pagination from "../components/common/Pagination";
import { showToast } from "../components/common/ToastContainer";
import Segmented from "../components/ui/Segmented";
import { getDisplayQuotaModels } from "../config/modelConfig";
import { fetchAccountQuota, saveAccountExport } from "../services/accountService";
import { useAccountStore } from "../stores/useAccountStore";
import { useConfigStore } from "../stores/useConfigStore";
import type { Account } from "../types/account";
import { accountQuotaLines, nextReset } from "../utils/accountQuota";
import { needsReauth } from "../utils/accountScope";
import { getAccountTier, type AccountTier } from "../utils/accountTier";
import type { BucketValuation, QuotaValuationResponse } from "../utils/quotaValuation";
import { request } from "../utils/request";

type Filter = "all" | AccountTier | "reauth";
type SortOrder = "manual" | "reset" | "last_used";
const DEFAULT_PAGE_SIZE = 20;

function Accounts() {
  const { t } = useTranslation();
  const config = useConfigStore(state => state.config);
  const {
    accounts, currentAccount, fetchAccounts, fetchCurrentAccount, addAccount, deleteAccounts,
    switchAccount, loading, refreshQuota, reorderAccounts, updateAccountLabel,
  } = useAccountStore();
  const [valuations, setValuations] = useState<Record<string, BucketValuation[]>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("manual");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBatchDelete, setIsBatchDelete] = useState(false);
  const [accountToDelete, setAccountToDelete] = useState<Account | null>(null);
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [accountToEditLabel, setAccountToEditLabel] = useState<Account | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [isSavingLabel, setIsSavingLabel] = useState(false);
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(new Set());
  const [cycleHistory, setCycleHistory] = useState<{ accountId?: string } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => {
    const saved = Number(localStorage.getItem("accounts_page_size"));
    return Number.isInteger(saved) && saved > 0 ? saved : DEFAULT_PAGE_SIZE;
  });

  const fetchValuations = useCallback(async () => {
    try {
      const response = await request<QuotaValuationResponse>("get_account_quota_valuations");
      if (response?.accounts) setValuations(Object.fromEntries(response.accounts.map(item => [item.account_id, item.buckets])));
    } catch {
      // The estimate is optional; quotas stay usable without it.
    }
  }, []);

  useEffect(() => {
    void fetchValuations();
  }, [fetchValuations, accounts, config?.quota_valuation]);

  useEffect(() => {
    const unlisten = listen("accounts://refreshed", () => { void fetchValuations(); });
    return () => { unlisten.then(stop => stop()).catch(() => {}); };
  }, [fetchValuations]);

  useEffect(() => {
    void fetchAccounts();
    void fetchCurrentAccount();
  }, [fetchAccounts, fetchCurrentAccount]);

  const searched = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return query ? accounts.filter(account => [account.email, account.custom_label].some(text => text?.toLowerCase().includes(query))) : accounts;
  }, [accounts, searchQuery]);

  const counts = useMemo(() => {
    const result = { all: searched.length, pro: 0, ultra: 0, free: 0, unknown: 0, reauth: 0 };
    for (const account of searched) {
      result[getAccountTier(account)]++;
      if (needsReauth(account)) result.reauth++;
    }
    return result;
  }, [searched]);

  const visible = useMemo(() => {
    const matching = filter === "all" ? searched
      : searched.filter(account => filter === "reauth" ? needsReauth(account) : getAccountTier(account) === filter);
    if (sortOrder === "manual") return matching;
    const key = (account: Account) => sortOrder === "last_used"
      ? -(account.last_used || 0)
      : nextReset(accountQuotaLines(account, getDisplayQuotaModels(account.quota?.models, config?.pinned_quota_models?.models))) ?? Infinity;
    return matching.map(account => ({ account, key: key(account) }))
      .sort((a, b) => a.key === b.key ? 0 : a.key - b.key).map(item => item.account);
  }, [searched, filter, sortOrder, config?.pinned_quota_models?.models]);

  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageAccounts = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    setSelectedIds(new Set());
    setPage(1);
  }, [filter, searchQuery]);

  const handleToggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      newSet.add(id);
    }
    setSelectedIds(newSet);
  };

  const handleToggleAll = () => {
    // 全选当前页的所有项
    const currentIds = pageAccounts.map((a) => a.id);
    const allSelected = currentIds.every((id) => selectedIds.has(id));

    const newSet = new Set(selectedIds);
    if (allSelected) {
      currentIds.forEach((id) => newSet.delete(id));
    } else {
      currentIds.forEach((id) => newSet.add(id));
    }
    setSelectedIds(newSet);
  };

  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(
    null,
  );

  const handleSwitch = async (accountId: string) => {
    if (loading || switchingAccountId) return;

    setSwitchingAccountId(accountId);
    try {
      await switchAccount(accountId, 'app');
      showToast(t("common.success"), "success");
    } catch (error) {
      console.error("[Accounts] Switch failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      // Add a small delay for smoother UX
      setTimeout(() => {
        setSwitchingAccountId(null);
      }, 500);
    }
  };

  const executeExport = async () => {
    const ids = exportIds;
    setExportIds(null);
    if (!ids) return;
    try {
      const path = await save({ defaultPath: `antigravity-accounts-${format(new Date(), 'yyyy-MM-dd_HH-mm-ss')}.json`, filters: [{ name: 'JSON', extensions: ['json'] }], title: t('accounts.export_account') });
      if (!path) return;
      const count = await saveAccountExport(ids, path);
      showToast(t('accounts.export_success', { count }), 'success');
    } catch (error) { showToast(t('accounts.export_failed', { error: String(error) }), 'error'); }
  };

  const handleRefresh = async (accountId: string) => {
    setRefreshingIds((prev) => {
      const next = new Set(prev);
      next.add(accountId);
      return next;
    });
    try {
      await refreshQuota(accountId);
      showToast(t("common.success"), "success");
    } catch (error) {
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(accountId);
        return next;
      });
    }
  };

  const handleBatchDelete = () => {
    if (selectedIds.size === 0) return;
    setIsBatchDelete(true);
  };

  const handleDelete = (accountId: string) => {
    const account = accounts.find((item) => item.id === accountId);
    if (account) setAccountToDelete(account);
  };

  const handleEditLabel = (accountId: string) => {
    const account = accounts.find((item) => item.id === accountId);
    if (!account) return;
    setAccountToEditLabel(account);
    setLabelDraft(account.custom_label || '');
  };

  const cancelEditLabel = () => {
    if (isSavingLabel) return;
    setAccountToEditLabel(null);
    setLabelDraft('');
  };

  const executeUpdateLabel = async () => {
    if (!accountToEditLabel || isSavingLabel) return;
    setIsSavingLabel(true);
    try {
      await updateAccountLabel(accountToEditLabel.id, labelDraft.trim());
      showToast(t('accounts.remark_updated'), 'success');
      setAccountToEditLabel(null);
      setLabelDraft('');
    } catch (error) {
      console.error('[Accounts] Update remark failed:', error);
      showToast(`${t('common.error')}: ${error}`, 'error');
    } finally {
      setIsSavingLabel(false);
    }
  };

  const executeDelete = async () => {
    if (!accountToDelete) return;
    const accountId = accountToDelete.id;
    setAccountToDelete(null);
    try {
      await deleteAccounts([accountId]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(accountId);
        return next;
      });
      showToast(t("common.success"), "success");
    } catch (error) {
      console.error("[Accounts] Delete failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    }
  };

  const executeBatchDelete = async () => {
    setIsBatchDelete(false);
    try {
      const ids = Array.from(selectedIds);
      await deleteAccounts(ids);
      setSelectedIds(new Set());
      showToast(t("common.success"), "success");
    } catch (error) {
      console.error("[Accounts] Batch delete failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    }
  };

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRefreshConfirmOpen, setIsRefreshConfirmOpen] = useState(false);

  const executeRefresh = async () => {
    setIsRefreshConfirmOpen(false);
    setIsRefreshing(true);
    try {
      const isBatch = selectedIds.size > 0;
      let successCount = 0;
      let failedCount = 0;
      const details: string[] = [];

      if (isBatch) {
        // 批量刷新选中
        const ids = Array.from(selectedIds);
        setRefreshingIds(new Set(ids));

        // 直接调用服务层逐个刷新，整批完成后一次性同步账号列表；
        // 避免每个账号完成都触发一次全量 fetchAccounts。
        const results = await Promise.allSettled(
          ids.map((id) => fetchAccountQuota(id)),
        );
        await fetchAccounts();

        results.forEach((result, index) => {
          const id = ids[index];
          const email = accounts.find((a) => a.id === id)?.email || id;
          if (result.status === "fulfilled") {
            successCount++;
          } else {
            failedCount++;
            details.push(`${email}: ${result.reason}`);
          }
        });
      } else {
        // 刷新所有
        setRefreshingIds(new Set(accounts.map((a) => a.id)));
        const stats = await useAccountStore.getState().refreshAllQuotas();
        if (stats) {
          successCount = stats.success;
          failedCount = stats.failed;
          details.push(...stats.details);
        }
      }

      if (failedCount === 0) {
        showToast(
          t("accounts.refresh_selected", { count: successCount }),
          "success",
        );
      } else {
        showToast(
          `${t("common.success")}: ${successCount}, ${t("common.error")}: ${failedCount}`,
          "warning",
        );
        if (details.length > 0) {
          console.warn("Refresh failures:", details);
        }
      }
    } catch (error) {
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      setIsRefreshing(false);
      setRefreshingIds(new Set());
    }
  };

  const selectedCount = selectedIds.size;
  const filters = ([
    ["all", true], ["pro", true], ["ultra", true], ["free", true],
    ["unknown", counts.unknown > 0], ["reauth", counts.reauth > 0],
  ] as [Filter, boolean][])
    .filter(([value, shown]) => shown || value === filter)
    .map(([value]) => ({
      value,
      label: t(value === "reauth" ? "accounts.needs_reauth" : `accounts.${value}`),
      count: counts[value],
      title: value === "reauth" ? t("accounts.needs_reauth_tooltip") : undefined,
    }));

  return (
    <div className="mx-auto flex h-full w-full max-w-[1200px] flex-col px-5 py-4">
      <h1 className="sr-only">{t("nav.accounts")}</h1>
      <div className="mb-3 flex min-h-8 shrink-0 flex-wrap items-center gap-2">
        {selectedCount > 0 ? (
          <>
            <span className="mr-auto font-semibold" role="status">{t("accounts.selected_count", { count: selectedCount })}</span>
            <button type="button" className="btn btn-ghost" onClick={() => setSelectedIds(new Set())}>{t("accounts.clear_selection")}</button>
            <button type="button" className="btn" disabled={isRefreshing} onClick={() => setIsRefreshConfirmOpen(true)}>{t(isRefreshing ? "common.refreshing" : "common.refresh")}</button>
            <button type="button" className="btn" onClick={() => setExportIds([...selectedIds])}>{t("accounts.export")}</button>
            <button type="button" className="btn text-bad-text" onClick={handleBatchDelete}>{t("common.delete")}</button>
          </>
        ) : (
          <>
            <label className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                aria-label={t("accounts.search_placeholder")}
                placeholder={t("accounts.search_placeholder")}
                className="field w-[170px] pl-8"
                value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)}
              />
            </label>
            <Segmented label={t("accounts.filter")} options={filters} value={filter} onChange={setFilter} />
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn btn-icon" aria-label={t("cycle_history.title")} title={t("cycle_history.title")} onClick={() => setCycleHistory({})}>
                <Activity className="h-4 w-4" aria-hidden />
              </button>
              <button type="button" className="btn" disabled={isRefreshing || accounts.length === 0} onClick={() => setIsRefreshConfirmOpen(true)}>
                <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} aria-hidden />
                {t(isRefreshing ? "common.refreshing" : "accounts.refresh_all")}
              </button>
              <AddAccountDialog onAdd={addAccount} />
            </div>
          </>
        )}
      </div>

      {pageAccounts.length > 0 ? (
        <div className="panel min-h-0 overflow-auto">
          <AccountTable
            accounts={pageAccounts}
            selectedIds={selectedIds}
            refreshingIds={refreshingIds}
            currentAccountId={currentAccount?.id ?? null}
            switchingAccountId={switchingAccountId}
            valuations={valuations}
            canReorder={sortOrder === "manual"}
            sortControl={
              <select aria-label={t("accounts.sort.label")} className="field border-transparent bg-transparent px-1 text-xs text-muted hover:text-fg" value={sortOrder} onChange={event => { setSortOrder(event.target.value as SortOrder); setPage(1); }}>
                {(["manual", "reset", "last_used"] as const).map(value => <option key={value} value={value}>{t(`accounts.sort.${value}`)}</option>)}
              </select>
            }
            onToggleSelect={handleToggleSelect}
            onToggleAll={handleToggleAll}
            onSwitch={id => void handleSwitch(id)}
            onRefresh={id => void handleRefresh(id)}
            onEditLabel={handleEditLabel}
            onDelete={handleDelete}
            onExport={id => setExportIds([id])}
            onViewCycleHistory={accountId => setCycleHistory({ accountId })}
            onReorder={ids => void reorderAccounts(ids)}
          />
        </div>
      ) : (
        <div className="panel px-6 py-14 text-center">
          <p className="font-semibold">{t(loading && !accounts.length ? "common.loading" : accounts.length ? "accounts.empty.no_match" : "accounts.empty.title")}</p>
          {!(loading && !accounts.length) && <p className="mt-1 text-muted">{t(accounts.length ? "accounts.empty.no_match_desc" : "accounts.empty.desc")}</p>}
        </div>
      )}

      <Pagination
        page={currentPage}
        pageSize={pageSize}
        total={visible.length}
        onPageChange={setPage}
        onPageSizeChange={size => {
          setPageSize(size);
          setPage(1);
          localStorage.setItem("accounts_page_size", String(size));
        }}
      />

      <ModalDialog
        isOpen={isBatchDelete}
        title={t("accounts.dialog.batch_delete_title")}
        message={t("accounts.dialog.batch_delete_msg", { count: selectedCount })}
        confirmText={t("common.delete")}
        isDestructive
        onConfirm={executeBatchDelete}
        onCancel={() => setIsBatchDelete(false)}
      />

      <ModalDialog
        isOpen={accountToDelete !== null}
        title={t("accounts.dialog.delete_title")}
        message={accountToDelete ? `${t("accounts.dialog.delete_msg")}\n\n${accountToDelete.email}` : undefined}
        confirmText={t("common.delete")}
        isDestructive
        onConfirm={executeDelete}
        onCancel={() => setAccountToDelete(null)}
      />

      <ModalDialog
        isOpen={exportIds !== null}
        title={t("accounts.export_account")}
        message={t("accounts.dialog.export_msg")}
        confirmText={t("accounts.dialog.export_confirm")}
        onConfirm={() => void executeExport()}
        onCancel={() => setExportIds(null)}
      />

      <ModalDialog
        isOpen={isRefreshConfirmOpen}
        title={t(selectedCount ? "accounts.dialog.batch_refresh_title" : "accounts.dialog.refresh_title")}
        message={selectedCount ? t("accounts.dialog.batch_refresh_msg", { count: selectedCount }) : t("accounts.dialog.refresh_msg")}
        confirmText={t("common.refresh")}
        onConfirm={executeRefresh}
        onCancel={() => setIsRefreshConfirmOpen(false)}
      />

      <ModalDialog
        isOpen={accountToEditLabel !== null}
        title={t("accounts.edit_remark")}
        confirmText={t(isSavingLabel ? "common.loading" : "common.save")}
        onConfirm={executeUpdateLabel}
        onCancel={cancelEditLabel}
      >
        <label className="block space-y-1.5">
          <span className="flex justify-between text-muted">
            <span className="truncate">{accountToEditLabel?.email}</span>
            <span>{Array.from(labelDraft).length}/15</span>
          </span>
          <input
            autoFocus
            type="text"
            aria-label={t("accounts.remark")}
            maxLength={15}
            value={labelDraft}
            onChange={event => setLabelDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void executeUpdateLabel();
              }
            }}
            placeholder={t("accounts.remark_placeholder")}
            className="field h-9 w-full"
          />
        </label>
      </ModalDialog>

      {cycleHistory && <QuotaCycleDialog accountId={cycleHistory.accountId} onClose={() => setCycleHistory(null)} />}
    </div>
  );
}

export default Accounts;
