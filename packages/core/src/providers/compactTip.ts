/**
 * D49hb (2026-12-16): the dynamic compact-model tip for the Settings page.
 *
 * The founder's decision: philosophers keep the worker's model by default.
 * Instead, Settings shows a tip when live model discovery found a compact
 * sibling on the worker's OWN connection. The tip never crosses a connection
 * (another connection can mean another vendor, price and key), never changes
 * a setting, and quotes a saving only from the cost table: both models' list
 * prices when known, otherwise the price of the same family's catalog entry.
 * A worker outside those families gets no tip.
 */
import { splitModelRef } from './registry.js';
import { listPrice } from '../runtime/cost.js';

export interface CompactModelTip {
  /** Full ref on the worker's connection: '<connection>:<compact model>'. */
  model: string;
  /** The sentence Settings shows. */
  text: string;
  /** Saving per review check, rounded to the nearest 5 percent. */
  percent: number;
}

/** One philosopher check: the observer's typical input and output tokens. */
const REVIEW_INPUT_TOKENS = 1500;
const REVIEW_OUTPUT_TOKENS = 20;

interface Price {
  input: number;
  output: number;
}

interface Family {
  key: 'claude-haiku' | 'claude-sonnet' | 'claude-opus' | 'gpt-mini' | 'gpt-flagship';
  /** True when this is the compact tier a tip can suggest. */
  compact: boolean;
  /** GPT base id, for pairing a worker with the mini/nano of the same base. */
  gptBase?: string;
  gptTier?: 'mini' | 'nano';
}

/**
 * The catalog representative for each priced family. A live id absent from the
 * table (a dated id, or a newer generation of the same family) still gets the
 * family's list-price ratio from it. Only families whose prices are in the
 * table appear here; anything else has no ratio and no tip.
 */
const FAMILY_PRICE_IDS: Record<Family['key'], string> = {
  'claude-haiku': 'claude-3-5-haiku-latest',
  'claude-sonnet': 'claude-sonnet-4-5',
  'claude-opus': 'claude-opus-4-1',
  'gpt-mini': 'gpt-4o-mini',
  'gpt-flagship': 'gpt-4o',
};

/** The last path part: OpenRouter-style ids carry a vendor prefix. */
function stripVendor(id: string): string {
  const i = id.lastIndexOf('/');
  return i >= 0 ? id.slice(i + 1) : id;
}

/** Dated ids name the same family; drop a trailing 8-digit or ISO date. */
function stripDate(id: string): string {
  return id
    .replace(/-\d{8}$/, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '');
}

function claudeFamily(id: string): Family | null {
  const s = id.toLowerCase();
  if (s.includes('haiku')) return { key: 'claude-haiku', compact: true };
  if (s.includes('sonnet')) return { key: 'claude-sonnet', compact: false };
  if (s.includes('opus')) return { key: 'claude-opus', compact: false };
  return null;
}

function gptFamily(id: string): Family | null {
  const s = stripDate(stripVendor(id)).toLowerCase();
  if (!s.startsWith('gpt-')) return null;
  const mini = /^gpt-(.+)-(mini|nano)$/.exec(s);
  if (mini) {
    const base = mini[1] ?? '';
    const tier = mini[2] === 'nano' ? 'nano' : 'mini';
    return { key: 'gpt-mini', compact: true, gptBase: `gpt-${base}`, gptTier: tier };
  }
  return { key: 'gpt-flagship', compact: false, gptBase: s };
}

function familyOf(id: string): Family | null {
  return claudeFamily(id) ?? gptFamily(id);
}

function priceOf(id: string, family: Family): Price | null {
  const exact = listPrice(id);
  if (exact) return exact;
  return listPrice(FAMILY_PRICE_IDS[family.key]);
}

function reviewCost(price: Price): number {
  return price.input * REVIEW_INPUT_TOKENS + price.output * REVIEW_OUTPUT_TOKENS;
}

function workerName(id: string, family: Family): string {
  if (family.key === 'claude-sonnet') return 'Sonnet';
  if (family.key === 'claude-opus') return 'Opus';
  const base = stripDate(stripVendor(id)).toLowerCase();
  return base.startsWith('gpt-') ? 'GPT-' + base.slice(4) : stripVendor(id);
}

function compactName(family: Family): string {
  if (family.key === 'claude-haiku') return 'Claude Haiku';
  const base = (family.gptBase ?? '').toLowerCase();
  if (base.startsWith('gpt-') && family.gptTier) {
    return 'GPT-' + base.slice(4) + ' ' + family.gptTier;
  }
  return '';
}

/**
 * The tip for a worker model, or null when none applies.
 *
 * `offeredOnConnection` MUST be the models offered by the worker's own
 * connection — the caller enforces that boundary, and this function never
 * looks at another connection's list.
 */
export function compactModelTip(
  workerRef: string,
  offeredOnConnection: readonly string[],
): CompactModelTip | null {
  const parts = splitModelRef(workerRef);
  if (!parts) return null;
  const workerFamily = familyOf(parts.model);
  if (!workerFamily || workerFamily.compact) return null;

  let best: { id: string; family: Family; cost: number } | null = null;
  for (const id of offeredOnConnection) {
    if (id === parts.model) continue;
    const family = familyOf(id);
    if (!family || !family.compact) continue;
    // Same vendor family only: a Claude worker pairs with Claude Haiku, and a
    // GPT worker with a mini/nano of its own base (never another generation).
    if (workerFamily.key.startsWith('claude-')) {
      if (family.key !== 'claude-haiku') continue;
    } else {
      if (family.key !== 'gpt-mini') continue;
      if (family.gptBase !== workerFamily.gptBase) continue;
    }
    const price = priceOf(id, family);
    if (!price) continue;
    const cost = reviewCost(price);
    if (!best || cost < best.cost) best = { id, family, cost };
  }
  if (!best) return null;

  const workerPrice = priceOf(parts.model, workerFamily);
  if (!workerPrice) return null;
  const workerCost = reviewCost(workerPrice);
  if (workerCost <= 0 || best.cost >= workerCost) return null;
  const raw = ((workerCost - best.cost) / workerCost) * 100;
  const percent = Math.max(5, Math.min(95, Math.round(raw / 5) * 5));
  const compact = compactName(best.family);
  if (!compact) return null;

  return {
    model: `${parts.connectionId}:${best.id}`,
    text:
      `\u{1F4A1} Tip: Choose ${compact} from your model list to cut ` +
      `review tokens by ~${percent}% while keeping ` +
      `${workerName(parts.model, workerFamily)} focused on the code.`,
    percent,
  };
}
