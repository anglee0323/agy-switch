import type { ReactNode } from 'react';

/** A bordered list of settings; rows are divided by a line, never boxed again. */
export function SettingPanel({ title, children }: { title?: string; children: ReactNode }) {
    return (
        <section aria-label={title}>
            {title && <h2 className="mb-2 mt-6">{title}</h2>}
            <div className="panel divide-y divide-line">{children}</div>
        </section>
    );
}

interface SettingRowProps {
    title: ReactNode;
    description?: ReactNode;
    descriptionId?: string;
    /** The control at the end of the row. */
    children?: ReactNode;
    /** Extra content below the row, such as a list or a message. */
    below?: ReactNode;
}

export function SettingRow({ title, description, descriptionId, children, below }: SettingRowProps) {
    return (
        <div className="px-4 py-2.5">
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-5 gap-y-2">
                <div className="min-w-[180px] flex-1">
                    <div className="text-sm text-fg">{title}</div>
                    {description && <div id={descriptionId} className="mt-0.5 max-w-[60ch] text-xs text-muted">{description}</div>}
                </div>
                {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
            </div>
            {below}
        </div>
    );
}
