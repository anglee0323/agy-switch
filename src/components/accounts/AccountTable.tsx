import { useMemo, type ReactNode } from 'react';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Activity, ArrowRightLeft, Download, GripVertical, RefreshCw, Tag, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getDisplayQuotaModels } from '../../config/modelConfig';
import { useConfigStore } from '../../stores/useConfigStore';
import type { Account } from '../../types/account';
import { accountQuotaLines, quotaColumns, type QuotaColumn, type QuotaLine } from '../../utils/accountQuota';
import { needsReauth } from '../../utils/accountScope';
import { getAccountTier } from '../../utils/accountTier';
import { cn } from '../../utils/cn';
import { formatTimeRemaining, parseFlexibleDate } from '../../utils/format';
import { formatValuationSummary, type BucketValuation } from '../../utils/quotaValuation';
import ActionMenu from '../ui/ActionMenu';
import { Meter, quotaTextClass, useQuotaTone } from '../ui/Meter';
import AccountSelection from './AccountSelection';
import { getValidationBlockedStatusLabel } from './accountValidationStatus';

interface AccountActions {
    onToggleSelect: (id: string) => void;
    onSwitch: (id: string) => void;
    onRefresh: (id: string) => void;
    onEditLabel: (id: string) => void;
    onDelete: (id: string) => void;
    onExport: (id: string) => void;
    onViewCycleHistory: (id: string) => void;
}

interface AccountTableProps extends AccountActions {
    accounts: Account[];
    selectedIds: Set<string>;
    refreshingIds: Set<string>;
    currentAccountId: string | null;
    switchingAccountId: string | null;
    valuations: Record<string, BucketValuation[]>;
    /** Dragging edits the saved order, so it is off while another order is shown. */
    canReorder: boolean;
    /** Shown beside the account heading. */
    sortControl: ReactNode;
    onToggleAll: () => void;
    onReorder: (ids: string[]) => void;
}

const COLUMN_LABEL: Record<QuotaColumn, string> = { gemini: 'accounts.table.gemini', other: 'accounts.table.claude' };

function QuotaRow({ line, column }: { line: QuotaLine; column: string }) {
    const { t } = useTranslation();
    const tone = useQuotaTone()(line.percentage);
    const window = t(line.window === '5h' ? 'accounts.window_5h' : 'accounts.window_weekly');
    const reset = parseFlexibleDate(line.resetTime);
    const name = [line.pool ?? column, window].join(' ');
    return (
        <div className="grid grid-cols-[minmax(44px,auto)_1fr_38px_50px] items-center gap-2 text-xs" data-quota-line={line.key}
            title={reset ? t('accounts.resets_at', { name, time: reset.toLocaleString() }) : name}>
            <span className="whitespace-nowrap text-muted">{line.pool ? (line.window === 'weekly' ? line.pool : name) : window}</span>
            <Meter value={line.percentage} label={name} />
            <span className={cn('text-right font-semibold', quotaTextClass(tone))}>{line.percentage === null ? '—' : `${Math.round(line.percentage)}%`}</span>
            <span className="whitespace-nowrap text-muted">
                {line.percentage !== null && reset && (reset.getTime() > Date.now() ? formatTimeRemaining(line.resetTime!) : t('accounts.reset_due'))}
            </span>
        </div>
    );
}

function QuotaCell({ lines, column }: { lines: QuotaLine[]; column: string }) {
    const { t, i18n } = useTranslation();
    const settings = useConfigStore(state => state.config?.quota_valuation);
    const values = settings?.enabled === false ? [] : lines.flatMap(line => {
        const summary = formatValuationSummary(line.valuation, settings?.currency ?? 'usd', settings?.display_mode ?? 'remaining', i18n.language.startsWith('zh'));
        const window = t(line.window === '5h' ? 'accounts.window_5h' : 'accounts.window_weekly');
        return summary ? [{ ...summary, label: [line.pool, window].filter(Boolean).join(' ') }] : [];
    });
    return (
        <div className="space-y-1">
            {lines.map(line => <QuotaRow key={line.key} line={line} column={column} />)}
            {values.length > 0 && (
                <div className="text-xs text-muted" data-quota-value title={values.map(value => `${value.label}\n${value.title}`).join('\n\n')}>
                    {t('accounts.worth')} {values.map(value => `${value.label} ${value.amount}`).join(' · ')}
                </div>
            )}
        </div>
    );
}

interface AccountRowProps extends AccountActions {
    account: Account;
    columns: QuotaColumn[];
    lines: Record<QuotaColumn, QuotaLine[]>;
    selected: boolean;
    isCurrent: boolean;
    isRefreshing: boolean;
    isSwitching: boolean;
    canReorder: boolean;
}

function AccountRow({ account, columns, lines, selected, isCurrent, isRefreshing, isSwitching, canReorder, ...actions }: AccountRowProps) {
    const { t } = useTranslation();
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: account.id, disabled: !canReorder });
    const tier = getAccountTier(account);
    const name = account.custom_label || account.email;
    const disabled = Boolean(account.disabled);
    const busy = isRefreshing || isSwitching;
    const unavailable = account.validation_blocked
        ? getValidationBlockedStatusLabel(account.validation_blocked_reason, t)
        : disabled ? t('accounts.status.disabled') : account.quota?.is_forbidden ? t('accounts.forbidden_msg') : null;

    return (
        <tr
            ref={setNodeRef}
            aria-current={isCurrent || undefined}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={cn('border-t border-line transition-colors', isCurrent ? 'bg-accent-soft' : 'hover:bg-sunk/60', isDragging && 'relative z-10 bg-surface shadow-[0_8px_24px_rgb(0_0_0/0.2)]')}
        >
            <td className="w-16 py-2 pl-2 align-middle">
                <div className="flex items-center">
                    <button
                        ref={setActivatorNodeRef}
                        type="button"
                        {...attributes}
                        {...listeners}
                        disabled={!canReorder}
                        aria-label={t('accounts.drag_to_reorder')}
                        title={t(canReorder ? 'accounts.drag_to_reorder' : 'accounts.drag_disabled_during_sort')}
                        className="flex h-7 w-6 cursor-grab touch-none items-center justify-center rounded text-muted hover:text-fg active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <GripVertical className="h-4 w-4" aria-hidden />
                    </button>
                    <AccountSelection checked={selected} onChange={() => actions.onToggleSelect(account.id)} disabled={isRefreshing} label={t('accounts.select_account', { email: account.email })} />
                </div>
            </td>
            <td className="overflow-hidden py-2 pl-2 pr-4 align-middle">
                <div className="truncate font-semibold" title={name}>{name}</div>
                <div className="flex min-w-0 items-center gap-1 text-xs text-muted">
                    <span className="shrink-0" title={tier === 'unknown' ? t('accounts.unknown_hint') : undefined}>{t(`accounts.${tier}`)}</span>
                    {account.custom_label && <><span aria-hidden>·</span><span className="truncate" title={account.email}>{account.email}</span></>}
                    {needsReauth(account) && <><span aria-hidden>·</span><span className="shrink-0 cursor-help text-bad-text" title={t('accounts.needs_reauth_tooltip')}>{t('accounts.needs_reauth')}</span></>}
                </div>
            </td>
            {unavailable ? (
                <td colSpan={columns.length} className={cn('py-2 pr-5 align-middle text-xs', account.validation_blocked ? 'text-warn-text' : 'text-bad-text')}>{unavailable}</td>
            ) : columns.map(column => (
                <td key={column} className="py-2 pr-5 align-middle"><QuotaCell lines={lines[column]} column={t(COLUMN_LABEL[column])} /></td>
            ))}
            <td className="w-[116px] py-2 pr-2 align-middle">
                <div className="flex items-center justify-end gap-1">
                    {isCurrent && !isSwitching
                        ? <span className="px-3 font-semibold text-accent">{t('accounts.current')}</span>
                        : <button type="button" className="btn" disabled={isSwitching || disabled} title={t(disabled ? 'accounts.disabled_tooltip' : 'accounts.switch_account')} onClick={() => actions.onSwitch(account.id)}>
                            {t(isSwitching ? 'accounts.switching' : 'accounts.switch')}
                        </button>}
                    <ActionMenu
                        label={t('accounts.more_actions', { name })}
                        items={[
                            ...(isCurrent ? [{ label: t('accounts.switch_again'), icon: ArrowRightLeft, onSelect: () => actions.onSwitch(account.id), disabled: disabled || busy }] : []),
                            { label: t(isRefreshing ? 'common.refreshing' : 'accounts.refresh_quota'), icon: RefreshCw, onSelect: () => actions.onRefresh(account.id), disabled: disabled || isRefreshing },
                            { label: t('accounts.edit_remark'), icon: Tag, onSelect: () => actions.onEditLabel(account.id), disabled: busy },
                            { label: t('accounts.cycle_history_btn'), icon: Activity, onSelect: () => actions.onViewCycleHistory(account.id) },
                            { label: t('accounts.export_account'), icon: Download, onSelect: () => actions.onExport(account.id) },
                            { label: t('accounts.delete_account'), icon: Trash2, onSelect: () => actions.onDelete(account.id), disabled: busy, danger: true },
                        ]}
                    />
                </div>
            </td>
        </tr>
    );
}

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export default function AccountTable({ accounts, selectedIds, refreshingIds, currentAccountId, switchingAccountId, valuations, canReorder, sortControl, onToggleAll, onReorder, ...actions }: AccountTableProps) {
    const { t } = useTranslation();
    const pinned = useConfigStore(state => state.config?.pinned_quota_models?.models);
    const columns = useMemo(() => quotaColumns(getDisplayQuotaModels([], pinned)), [pinned]);
    const lines = useMemo(() => new Map(accounts.map(account =>
        [account.id, accountQuotaLines(account, getDisplayQuotaModels(account.quota?.models, pinned), valuations[account.id])])), [accounts, pinned, valuations]);
    const ids = accounts.map(account => account.id);
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        onReorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
    };
    const selectedCount = ids.filter(id => selectedIds.has(id)).length;

    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={onDragEnd}>
            <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0 [&_td]:border-t [&_td]:border-line [&_tbody_tr:first-child_td]:border-t-0">
                <thead className="sticky top-0 z-20 bg-surface text-left text-xs text-muted">
                    <tr className="[&>th]:h-9 [&>th]:border-b [&>th]:border-line [&>th]:font-normal">
                        <th className="w-16 pl-8">
                            <AccountSelection checked={selectedCount === ids.length} indeterminate={selectedCount > 0 && selectedCount < ids.length} onChange={onToggleAll} label={t('accounts.select_page')} />
                        </th>
                        <th className="pl-2"><div className="flex items-center gap-1">{t('accounts.table.account')}{sortControl}</div></th>
                        {columns.map(column => <th key={column} className={columns.length > 1 ? 'w-[27%]' : 'w-[40%]'}>{t('accounts.table.remaining', { name: t(COLUMN_LABEL[column]) })}</th>)}
                        <th className="w-[116px]"><span className="sr-only">{t('accounts.table.actions')}</span></th>
                    </tr>
                </thead>
                <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                    <tbody>
                        {accounts.map(account => (
                            <AccountRow
                                key={account.id}
                                account={account}
                                columns={columns}
                                lines={lines.get(account.id)!}
                                selected={selectedIds.has(account.id)}
                                isCurrent={account.id === currentAccountId}
                                isRefreshing={refreshingIds.has(account.id)}
                                isSwitching={account.id === switchingAccountId}
                                canReorder={canReorder}
                                {...actions}
                            />
                        ))}
                    </tbody>
                </SortableContext>
            </table>
        </DndContext>
    );
}
