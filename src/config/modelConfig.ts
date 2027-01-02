import type { ModelQuota } from '../types/account';
import { getCanonicalModelKey } from '../utils/modelCategory';

/**
 * 获取模型的排序权重（动态识别版本号，确保未来新模型自动优先排序）
 */
export function getModelSortWeight(modelId: string): number {
    const id = modelId.toLowerCase();
    let weight = 0;

    // 1. 系列权重 (动态匹配 Gemini 版本，新版本自动优先)
    const geminiVer = id.match(/^gemini-(\d+(\.\d+)?)/);
    if (id.includes('orchestrator')) {
        weight += 49000;
    } else if (geminiVer) {
        const v = parseFloat(geminiVer[1]);
        // 动态计算：版本越高权重数字越小，如 4.0 -> 50000, 3.8 -> 54000, 3.1 -> 68000, 2.5 -> 80000
        weight += Math.max(10000, Math.round(130000 - v * 20000));
    } else if (id.includes('claude')) {
        weight += 200000;
    } else {
        weight += 300000;
    }

    // 2. 性能级别权重
    if (id.includes('opus')) {
        weight += 500;
    } else if (id.includes('pro') || id.includes('sonnet')) {
        weight += 1000;
    } else if (id.includes('flash')) {
        weight += 2000;
    } else if (id.includes('lite')) {
        weight += 3000;
    }

    // 3. 特殊后缀权重
    if (id.includes('high') || id.includes('xhigh')) {
        weight += 0;
    } else if (id.includes('thinking')) {
        weight += 10;
    } else if (id.includes('image')) {
        weight += 20;
    } else if (id.includes('low')) {
        weight += 30;
    }

    // 4. Gemini 4 家族内排序：Orchestrator、Carbon、Argon、Hydrogen
    if (id.includes('orchestrator')) {
        weight += 50;
    } else if (id.includes('carbon')) {
        weight += 100;
    } else if (id.includes('argon')) {
        weight += 150;
    } else if (id.includes('hydrogen')) {
        weight += 200;
    }

    return weight;
}

export const DEFAULT_PINNED_MODELS: string[] = [
    'gemini-3.1-pro',
    'gemini-3.8-flash',
    'claude-sonnet-5-5',
];

/** 模型换代时服务端可能只返回其中一个，没有单独勾选另一个时用它代替。 */
const REPLACEMENTS = Object.fromEntries([
    ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    ['claude-sonnet-5-5', 'claude-sonnet-4-6'],
    ['claude-opus-5-5', 'claude-opus-4-6-thinking'],
    ['gemini-3.1-pro', 'gemini-2.5-pro'],
].flatMap(([a, b]) => [[a, b], [b, a]]));
/** Orchestrator 使用对应规划模型的额度。 */
const PLANNERS: Record<string, string> = {
    'gemini-pro-orchestrator': 'gemini-4-carbon',
    'gemini-pro-orchestrator-argon': 'gemini-4-argon',
};
const isKnown = (model: ModelQuota) => model.percentage_known !== false;
const isHigh = (model: ModelQuota) => model.name.toLowerCase().includes('high');

/**
 * 账号页按用户勾选的模型取额度：同一模型的各档位共用额度，只取一项；
 * 没有返回额度的模型保留为未知，不当成零。
 */
export function getDisplayQuotaModels(
    accountModels: ModelQuota[] | undefined,
    pinnedConfigIds: string[] | undefined
): ModelQuota[] {
    const pinned = [...new Set((pinnedConfigIds?.length ? pinnedConfigIds : DEFAULT_PINNED_MODELS).map(getCanonicalModelKey))].filter(Boolean);
    const reported = new Map<string, ModelQuota>();
    for (const model of accountModels ?? []) {
        if (!model.name || model.name.toLowerCase().endsWith('-disabled')) continue;
        const key = getCanonicalModelKey(model.name);
        const existing = reported.get(key);
        // 有数值的档位优先，其次取 High。
        if (!existing || (isKnown(model) !== isKnown(existing) ? isKnown(model) : isHigh(model) && !isHigh(existing))) reported.set(key, model);
    }
    return pinned.map(key => {
        const planner = reported.get(PLANNERS[key]);
        const replacement = REPLACEMENTS[key];
        return reported.get(key)
            ?? (planner && { ...planner, name: key, display_name: undefined })
            ?? (replacement && !pinned.includes(replacement) ? reported.get(replacement) : undefined)
            ?? { name: key, percentage: 0, percentage_known: false, reset_time: '' };
    });
}
