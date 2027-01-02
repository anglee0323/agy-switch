import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/cn';

export const PAGE_SIZES = [10, 20, 50, 100];

interface PaginationProps {
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
    onPageSizeChange: (size: number) => void;
}

export default function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange }: PaginationProps) {
    const { t } = useTranslation();
    const pages = Math.max(1, Math.ceil(total / pageSize));
    // Nothing to page through and no smaller size that would change that.
    if (total <= Math.min(pageSize, PAGE_SIZES[0])) return null;

    const first = Math.max(1, Math.min(page - 2, pages - 4));
    const numbers = Array.from({ length: Math.min(5, pages) }, (_, index) => first + index);
    const sizes = [...new Set([...PAGE_SIZES, pageSize])].sort((a, b) => a - b);

    return (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 text-muted">
            <span>{t('common.pagination_info', { start: (page - 1) * pageSize + 1, end: Math.min(page * pageSize, total), total })}</span>
            <div className="flex items-center gap-3">
                <label className="flex items-center gap-2">
                    {t('common.per_page')}
                    <select className="field" value={pageSize} onChange={event => onPageSizeChange(Number(event.target.value))}>
                        {sizes.map(size => <option key={size} value={size}>{size}</option>)}
                    </select>
                </label>
                {pages > 1 && (
                    <nav aria-label={t('common.pages')} className="flex items-center gap-0.5">
                        <button type="button" className="btn btn-ghost btn-icon" aria-label={t('common.prev_page')} disabled={page === 1} onClick={() => onPageChange(page - 1)}>
                            <ChevronLeft className="h-4 w-4" aria-hidden />
                        </button>
                        {numbers.map(number => (
                            <button key={number} type="button" aria-current={number === page ? 'page' : undefined} className={cn('btn btn-ghost min-w-7 px-2', number === page && 'bg-accent-soft font-semibold text-accent')} onClick={() => onPageChange(number)}>
                                {number}
                            </button>
                        ))}
                        <button type="button" className="btn btn-ghost btn-icon" aria-label={t('common.next_page')} disabled={page === pages} onClick={() => onPageChange(page + 1)}>
                            <ChevronRight className="h-4 w-4" aria-hidden />
                        </button>
                    </nav>
                )}
            </div>
        </div>
    );
}
