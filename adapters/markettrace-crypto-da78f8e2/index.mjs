const ADAPTER_ID = 'markettrace-crypto-da78f8e2';

const CATALOG = [
  {
    name: 'get_market_state',
    summary: 'One normalized snapshot: funding + its trailing 2-year percentile, OI, volume, CVD, order-book imbalance, liquidations, basis, drivers.',
    keywords: ['市场状态', '快照', 'positioning', '资金费率', '未平仓', 'oi', 'cvd', 'basis', '清算', '盘口', 'snapshot']
  },
  {
    name: 'get_funding_percentile',
    summary: 'Current funding ranked against its own trailing 2-year window (0–100) + same-sign streak.',
    keywords: ['资金费率', '百分位', 'percentile', 'funding', 'streak']
  },
  {
    name: 'get_liquidations_recent',
    summary: 'Cross-exchange liquidation notional estimates for a window: USD, long/short split.',
    keywords: ['清算', '爆仓', 'liquidations', 'long short split', '近期']
  },
  {
    name: 'get_ohlcv',
    summary: 'Consolidated cross-exchange candles (5m…1d) with per-candle delta (taker buy − taker sell).',
    keywords: ['k线', '蜡烛', 'candles', 'ohlcv', 'delta', 'atr', 'range', 'cvd']
  },
  {
    name: 'get_conditional_outcomes',
    summary: 'Measured forward-return history after a stated condition — base rates instead of folklore.',
    keywords: ['条件', '历史', 'forward return', 'base rate', 'conditional', 'funding above']
  },
  {
    name: 'get_state_history',
    summary: 'Time series of any numeric state field from the 15-minute archive.',
    keywords: ['时间序列', '历史', 'state history', 'trend', 'archive']
  },
  {
    name: 'get_volume_profile',
    summary: 'Volume-profile levels per UTC day: POC, value area high/low, value-area width and its rank, a multi-day composite and naked POCs.',
    keywords: ['成交量分布', '筹码', 'volume profile', 'poc', 'value area', 'naked poc']
  },
  {
    name: 'get_big_trades',
    summary: 'Large aggressive orders: per-side totals plus the biggest prints with venue, price and USD size.',
    keywords: ['大单', '鲸鱼', 'whale', 'big trades', 'aggressive orders']
  },
  {
    name: 'get_footprint_events',
    summary: 'Order-book wall events from the 1-minute footprint: absorbed and pulled walls, peak, executed and closing size in USD, plus thin-book minutes.',
    keywords: ['订单簿', '挂单墙', 'footprint', 'wall', 'absorbed', 'pulled', 'thin book']
  },
  {
    name: 'get_stacked_imbalances',
    summary: 'Stacked footprint imbalances from the consolidated tape: diagonal buy and sell runs per candle.',
    keywords: ['堆叠失衡', 'footprint', 'imbalance', 'stacked', 'buy run', 'sell run']
  },
  {
    name: 'get_open_interest',
    summary: 'Cross-venue open interest with its 1h change in coins, the per-venue split and its 15-minute history.',
    keywords: ['未平仓', '持仓', 'open interest', 'oi', 'venue split']
  },
  {
    name: 'get_cvd',
    summary: 'Cumulative volume delta per candle with its running sum and approximate USD.',
    keywords: ['累计成交量差', 'cvd', 'delta', 'running sum']
  },
  {
    name: 'get_liquidation_map',
    summary: 'Expected liquidation levels near the price with what was realized at each; leverage layers and Pro history.',
    keywords: ['清算地图', '清算水平', 'liquidation map', 'leverage', '10x', '25x', '50x', '100x']
  },
  {
    name: 'get_liquidations_history',
    summary: 'Long and short liquidations per time bucket over up to 31 days of the liquidation archive (Pro).',
    keywords: ['清算历史', 'liquidation history', '31 days', 'bucket']
  },
  {
    name: 'get_liquidation_cascades',
    summary: 'Recorded liquidation cascades and what each did to the order book near the price; one cascade minute by minute by its id (Pro).',
    keywords: ['清算瀑布', '连环清算', 'cascade', 'book', 'recovery']
  },
  {
    name: 'get_export_link',
    summary: 'A link, valid for 15 minutes, to a CSV file of MarketTrace archives (Pro).',
    keywords: ['导出', 'csv', 'export', 'archive', 'link']
  },
  {
    name: 'help',
    summary: 'A guide to the server itself: every tool grouped by question, example calls, symbols, scales, limits, and per-tool manuals.',
    keywords: ['帮助', '手册', '工具', 'manual', 'guide', 'how to']
  },
  {
    name: 'list_event_types',
    summary: 'The 16 ready-made alert events, with whether each holds now for a coin.',
    keywords: ['事件类型', '预警事件', 'alert event', 'event types']
  },
  {
    name: 'list_metrics',
    summary: 'The metrics, venues and price kinds a condition of your own may use.',
    keywords: ['指标', '预警指标', 'metrics', 'venues', 'price kinds']
  },
  {
    name: 'preview_rule',
    summary: 'Checks a draft alert without saving it: the rule in plain words and its state now per coin.',
    keywords: ['预览规则', '预警', 'preview', 'draft alert']
  },
  {
    name: 'evaluate_rule',
    summary: 'Evaluates a saved or draft rule once, now, with every operand value.',
    keywords: ['评估规则', '预警', 'evaluate', 'rule']
  },
  {
    name: 'create_subscription',
    summary: 'A standing alert for 1 to 9 coins, on your own condition or a ready-made event.',
    keywords: ['创建预警', '订阅', 'alert', 'create subscription', 'webhook']
  },
  {
    name: 'list_subscriptions',
    summary: 'Your alerts with their status and their state per coin.',
    keywords: ['预警列表', '订阅列表', 'subscriptions', 'alerts status']
  },
  {
    name: 'update_subscription',
    summary: 'Changes, pauses or resumes an alert.',
    keywords: ['修改预警', '暂停', '恢复', 'update subscription']
  },
  {
    name: 'delete_subscription',
    summary: 'Ends an alert; its journal stays readable.',
    keywords: ['删除预警', '结束预警', 'delete subscription']
  },
  {
    name: 'list_alerts',
    summary: 'The journal of enter and exit records, resumed from a cursor, or the delivery history.',
    keywords: ['预警日志', '触发记录', 'delivery', 'journal', 'alerts fired']
  },
  {
    name: 'get_alert',
    summary: 'One journal record, or one delivery with every attempt.',
    keywords: ['预警详情', '单条记录', 'journal record', 'delivery attempts']
  },
  {
    name: 'manage_channels',
    summary: 'Connects, lists or removes signed webhook channels.',
    keywords: ['webhook', '渠道', 'channel', '签名']
  }
];

const TOOL_NAMES = new Set(CATALOG.map((entry) => entry.name));

function adapterError(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isTextPart(part) {
  return part?.type === 'text' && typeof part.text === 'string';
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const texts = parts.filter(isTextPart).map((part) => part.text);
  if (texts.length > 0) return texts.join('\n');
  if (typeof result?.structuredContent === 'string') return result.structuredContent;
  if (result?.structuredContent != null) return JSON.stringify(result.structuredContent);
  return '';
}

function mapUpstreamError(message) {
  const text = oneLine(message);
  if (/oauth|unauthori[sz]ed|authentication|bearer|sign[- ]?in|\b401\b/i.test(text)) {
    return adapterError('OBJECT_AUTH_REQUIRED', 'MarketTrace 需要 OAuth 授权；请在网关配置有效的 MARKETTRACE_BEARER。');
  }
  return adapterError('OBJECT_UPSTREAM_ERROR', `MarketTrace 读取失败${text ? `：${text.slice(0, 200)}` : ''}`);
}

function parseBookRef(address) {
  const match = /^book=([a-z][a-z0-9_]*)$/.exec(String(address ?? ''));
  if (!match) throw adapterError('OBJECT_INVALID_REF', '未知地址；应使用 book=<上游工具名>。');
  if (!TOOL_NAMES.has(match[1])) throw adapterError('OBJECT_NOT_FOUND', `未知的 MarketTrace 工具：${match[1]}`);
  return match[1];
}

function bookRef(tool) {
  return `${ADAPTER_ID}@book=${tool}`;
}

async function readManual(tool, signal, ctx) {
  const result = await ctx.mcp.call('help', { tool }, { signal });
  if (result?.isError) throw mapUpstreamError(textOf(result));
  const manual = textOf(result);
  if (!manual.trim()) throw adapterError('OBJECT_INVALID_RESPONSE', 'MarketTrace help 未返回手册内容。');
  return manual;
}

function queryTerms(query) {
  return query.toLowerCase().split(/[\s,，。;；:：/|()（）]+/u).filter(Boolean);
}

function scoreEntry(entry, query, terms) {
  const haystack = `${entry.name} ${entry.summary} ${entry.keywords.join(' ')}`.toLowerCase();
  let score = haystack.includes(query) ? 10 : 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += 1;
  }
  return score;
}

function rankTools(query) {
  const normalized = query.toLowerCase();
  const terms = queryTerms(normalized);
  return CATALOG
    .map((entry) => ({ entry, score: scoreEntry(entry, normalized, terms) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .map((item) => item.entry);
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 3;
  return Math.min(5, Math.max(1, Math.trunc(number)));
}

async function runSearch(query, options, ctx) {
  if (typeof query !== 'string' || !query.trim()) return [];
  const selected = rankTools(query.trim()).slice(0, clampLimit(options?.recallLimit));
  const results = [];
  for (const entry of selected) {
    const manual = await readManual(entry.name, options?.signal, ctx);
    results.push({
      ref: bookRef(entry.name),
      text: oneLine(`${entry.name} — ${manual}`).slice(0, 800)
    });
  }
  return results;
}

export async function resolve(address, { signal } = {}, ctx) {
  const tool = parseBookRef(address);
  let manual;
  try {
    manual = await readManual(tool, signal, ctx);
  } catch (error) {
    if (error?.code) throw error;
    throw adapterError('OBJECT_UPSTREAM_ERROR', `MarketTrace 调用失败：${oneLine(error?.message ?? '未知错误')}`);
  }
  return { type: 'book', data: { tool, manual } };
}

export const engine = {
  id: 'gateway.search:markettrace-crypto-da78f8e2',
  group: 'gateway.search',
  name: 'markettrace-crypto-da78f8e2',
  displayName: 'MarketTrace 工具手册检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['open interest', 'funding percentile', 'liquidation cascades', '预警日志']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || 'MarketTrace 搜索失败') }
        };
      }
    }
  }
};
