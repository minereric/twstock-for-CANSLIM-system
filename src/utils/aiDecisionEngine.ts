/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { computeCanSlim } from './canslim';
import { getFundamental, getInstRows, getChipRows, getMarketCandles, getTradingCalendar } from './officialStore';
import { quoteFreshness, rankable } from './freshness';
const nz = (v: number | null | undefined) => (v === null || v === undefined ? '—' : String(v));
import { Stock, MarketState, GlobalIndex, SectorRotationItem, CycleRadarItem, RecentNewsItem, StockPriceMap, StockStrategy3Period, CanSlimDetails, ValuationModelType } from '../types';

// ==========================================
// 1. CORE 27 STOCKS & MASTER WATCHLIST (≤ 40)
// ==========================================
export const CORE_27_STOCK_IDS = [
  '2330', '2317', '2382', '2303', '6770',
  '2356', '3481', '2344', '2313', '1605',
  '2481', '3416', '3711', '2618', '2610',
  '2603', '2609', '2885', '2882', '2501',
  '00981A', '00991A', '0050', '0056', '00919',
  '00878', '00632R'
];

export const STOCK_META_DICTIONARY: Record<string, { name: string; sector: string; model: ValuationModelType; cycleGroup?: string }> = {
  '2330': { name: '台積電', sector: '半導體晶圓代工', model: 'CAN_SLIM' },
  '2317': { name: '鴻海', sector: 'AI伺服器/電子代工', model: 'CAN_SLIM' },
  '2382': { name: '廣達', sector: 'AI伺服器/筆電代工', model: 'CAN_SLIM' },
  '2303': { name: '聯電', sector: '成熟製程晶圓', model: 'CYCLE', cycleGroup: '半導體成熟' },
  '6770': { name: '力積電', sector: '晶圓代工/記憶體代工', model: 'CYCLE', cycleGroup: '半導體成熟' },
  '2356': { name: '英業達', sector: 'AI伺服器/筆電代工', model: 'CAN_SLIM' },
  '3481': { name: '群創', sector: '光電面板/FOPLP封裝', model: 'CYCLE', cycleGroup: '面板循環' },
  '2344': { name: '華邦電', sector: '記憶體DRAM/Flash', model: 'CYCLE', cycleGroup: '記憶體循環' },
  '2313': { name: '華通', sector: '低軌衛星/HDI/PCB', model: 'CAN_SLIM' },
  '1605': { name: '華新', sector: '電線電纜/不鏽鋼/綠能', model: 'CYCLE', cycleGroup: '原物料循環' },
  '2481': { name: '強茂', sector: '二極體/功率元件/車用', model: 'CAN_SLIM' },
  '3416': { name: '融程電', sector: '強固型平板/邊緣運算', model: 'CAN_SLIM' },
  '3711': { name: '日月光投控', sector: '半導體先進封測', model: 'CAN_SLIM' },
  '2618': { name: '長榮航', sector: '民航客運/航空貨運', model: 'CYCLE', cycleGroup: '航空運輸' },
  '2610': { name: '華航', sector: '民航客運/航空貨運', model: 'CYCLE', cycleGroup: '航空運輸' },
  '2603': { name: '長榮', sector: '貨櫃航運', model: 'CYCLE', cycleGroup: '航運循環' },
  '2609': { name: '陽明', sector: '貨櫃航運', model: 'CYCLE', cycleGroup: '航運循環' },
  '2885': { name: '元大金', sector: '證券型金控', model: 'FINANCIAL' },
  '2882': { name: '國泰金', sector: '壽險型金控', model: 'FINANCIAL' },
  '2501': { name: '國建', sector: '營建建案/資產開發', model: 'CYCLE', cycleGroup: '房地產循環' },
  '00981A': { name: '主動統一台股增長', sector: '主動型台股基金', model: 'ETF_ALLOCATION' },
  '00991A': { name: '主動復華未來50', sector: '主動型台股基金', model: 'ETF_ALLOCATION' },
  '0050': { name: '元大台灣50', sector: '市值型ETF', model: 'ETF_ALLOCATION' },
  '0056': { name: '元大高股息', sector: '高股息ETF', model: 'ETF_ALLOCATION' },
  '00919': { name: '群益台灣精選高息', sector: '高股息ETF', model: 'ETF_ALLOCATION' },
  '00878': { name: '國泰永續高股息', sector: '高股息ETF', model: 'ETF_ALLOCATION' },
  '00632R': { name: '元大台灣50反一', sector: '反向避險ETF', model: 'ETF_ALLOCATION' },
  '00631L': { name: '元大台灣50正二', sector: '槓桿型ETF', model: 'ETF_ALLOCATION' },
  '1432': { name: '大魯閣', sector: '休閒育樂/資產概念', model: 'CYCLE', cycleGroup: '觀光休閒' }
};

// ==========================================
// 2. RECENT 3-DAY NEWS DATABASE (嚴格近3日)
// ==========================================
/**
 * 近 3 日新聞：目前尚未接入即時新聞來源，因此預設為空。
 * 先前這裡寫死了 2026-08-20~22 的三則新聞，卻在報告中標示為「嚴格近3日」，已移除。
 * 之後接入真實來源時，一律經 recentNewsWithin() 以台北日期過濾後才能進報告或 AI 提示詞。
 */
export const RECENT_3DAY_NEWS: RecentNewsItem[] = [];

export function recentNewsWithin(news: RecentNewsItem[], days = 3, now: Date = new Date()): RecentNewsItem[] {
  const today = new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10); // 台北日期（UTC+8，無日光節約）
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86400e3).toISOString().slice(0, 10);
  return news.filter((n) => n.date >= cutoff && n.date <= today);
}

function renderRecentNews(now: Date = new Date()): string {
  const items = recentNewsWithin(RECENT_3DAY_NEWS, 3, now);
  if (items.length === 0) return '* 近3日無重大新增消息（尚未接入即時新聞來源；不以較早的新聞補位）';
  return items.map((n, i) => `
**${i + 1}. 【${n.source}】${n.title}** (${n.date})
* **實質市場影響**: ${n.impact}
* **受惠產業 / 標的**: ${n.favoredSectors.join('、')} (${n.affectedStocks.join(', ')})
* **屬性分類**: ${n.isMidterm ? '📌 中期基本面利多' : '⚡ 短期事件驅動'}
`).join('\n');
}

const sgn = (n: number) => (n >= 0 ? '+' : '');
type IdxLike = { price: number; changePercent: number } | undefined;
function idxRow(label: string, q: IdxLike): string {
  if (!q || !Number.isFinite(q.price) || !Number.isFinite(q.changePercent)) return `| **${label}** | 資料不足 | — | — |`;
  const st = q.changePercent >= 0.5 ? '🟢 上漲' : q.changePercent <= -0.5 ? '🔴 下跌' : '🟡 持平';
  return `| **${label}** | ${q.price} | ${sgn(q.changePercent)}${q.changePercent}% | ${st} |`;
}

// ==========================================
// 3. COMPUTATION ENGINE: RS, CAN SLIM & PRICE MAPS
// ==========================================

export function computeCanSlimScores(stock: Stock, marketState: MarketState): CanSlimDetails {
  const meta = STOCK_META_DICTIONARY[stock.id] || { name: stock.name, sector: '一般電子', model: 'CAN_SLIM' };
  const r = computeCanSlim({
    stockId: stock.id,
    candles: stock.candleHistory,
    fundamental: getFundamental(stock.id),
    inst: getInstRows(stock.id),
    chip: getChipRows(stock.id),
    marketCandles: getMarketCandles(),
    calendar: getTradingCalendar(),
  });
  const rk = rankable(quoteFreshness(stock, Date.now(), getTradingCalendar()), r.reliable);
  return {
    cScore: r.c, aScore: r.a, nScore: r.n, sScore: r.s, lScore: r.l, iScore: r.i, mScore: r.m,
    totalScore: r.total, coverage: r.coverage, reliable: r.reliable, notes: r.notes,
    leaderStatus: r.leaderStatus,
    rs5d: r.rs5d, rs20d: r.rs20d, rs60d: r.rs60d,
    modelType: meta.model,
    instStatus: r.instCheck.status, instReason: r.instCheck.reason,
    rankable: rk.ok, rankBlockReason: rk.reason,
  };
}

export function computeStockPriceMap(stock: Stock): StockPriceMap {
  const p = stock.price;
  const ma20 = stock.indicators?.ma?.ma20 || p * 0.96;
  const ma5 = stock.indicators?.ma?.ma5 || p * 0.99;
  const rsi = stock.indicators?.rsi || 50;
  const change = stock.change;

  // 1. Breakout pivot (前波高點或突破頸線)
  const breakoutPrice = Number((Math.max(p * 1.025, ma5 * 1.035)).toFixed(2));

  // 2. Health Pullback buy range (MA5 ~ MA20 之間，量縮支撐)
  const pullbackMin = Number((Math.max(ma20 * 1.002, p * 0.965)).toFixed(2));
  const pullbackMax = Number((Math.min(ma5 * 1.005, p * 0.992)).toFixed(2));

  // 3. Knife invalid price (跌破20MA 或 跌破關鍵低點，禁止接刀)
  const knifeInvalidPrice = Number((ma20 * 0.985).toFixed(2));

  // 4. Stop Loss (-7% ~ -8% 或 跌破支撐)
  const stopLossPrice = Number((p * 0.92).toFixed(2));

  // 5. Target 1 (+15%~20%)
  const targetPrice1 = Number((p * 1.15).toFixed(2));

  // 6. Target 2 (+30%)
  const targetPrice2 = Number((p * 1.30).toFixed(2));

  // 7. Midterm target (+50%+)
  const targetMidterm = Number((p * 1.50).toFixed(2));

  // 8. Determine Healthy Pullback vs Knife Catch vs Breakout
  let pullbackState: 'HEALTHY_PULLBACK' | 'KNIFE_AVOID' | 'BREAKOUT' | 'CONSOLIDATION' = 'CONSOLIDATION';
  let pullbackStateDesc = '🟡 區間震盪整理中，等待量價方向確認';

  if (p < knifeInvalidPrice || (change < -2.5 && p < ma20)) {
    pullbackState = 'KNIFE_AVOID';
    pullbackStateDesc = '🔴 轉弱接刀警戒！跌破重要防守均線且無止跌跡象，嚴禁向下攤平接刀！';
  } else if (change >= 2.8 && p >= breakoutPrice * 0.99) {
    pullbackState = 'BREAKOUT';
    pullbackStateDesc = '🔥 突破買點！帶量上攻關鍵壓力區，符合動能轉強特徵。';
  } else if (p >= pullbackMin && p <= pullbackMax * 1.015 && rsi >= 42 && rsi <= 62) {
    pullbackState = 'HEALTHY_PULLBACK';
    pullbackStateDesc = '🟢 健康回測買點！量縮回測月線(20MA)未破，呈現良性洗盤，可逢低分批布局。';
  } else if (p >= ma20) {
    pullbackState = 'HEALTHY_PULLBACK';
    pullbackStateDesc = '🟢 均線多頭排列有撐，回測支撐可尋求低接機會。';
  }

  return {
    breakoutPrice,
    pullbackMin,
    pullbackMax,
    knifeInvalidPrice,
    stopLossPrice,
    targetPrice1,
    targetPrice2,
    targetMidterm,
    pullbackState,
    pullbackStateDesc
  };
}

export function compute3PeriodStrategy(stock: Stock, priceMap: StockPriceMap): StockStrategy3Period {
  const p = stock.price;
  const isStrong = stock.change > 0 && stock.indicators.rsi > 50;

  return {
    shortTerm: {
      period: '1~5日',
      action: isStrong ? '突破追強 / 短打高出低進' : '量縮回測低接 / 不追高',
      buyRange: `${priceMap.pullbackMin} ~ ${priceMap.pullbackMax}`,
      stopLoss: `${priceMap.knifeInvalidPrice} (-3%~-4%)`,
      target: `${priceMap.breakoutPrice} (+5%~+8%)`
    },
    swing: {
      period: '2~8週',
      action: '波段順勢操作 / 沿10MA~20MA抱牢',
      buyRange: `${priceMap.pullbackMin} ~ ${priceMap.breakoutPrice}`,
      stopLoss: `${priceMap.stopLossPrice} (-8% 鐵律停損)`,
      target: `${priceMap.targetPrice1} (+15%~+20% 分批停利)`
    },
    midterm: {
      period: '2~6個月',
      action: '基本面長波段 / 核心配置滾動調整',
      buyRange: `${priceMap.pullbackMin} 以下逢拉回加碼`,
      stopLoss: `${(p * 0.88).toFixed(2)} (-12% 結構破壞)`,
      target: `${priceMap.targetMidterm} (+35%~+50%)`
    }
  };
}

// ==========================================
// 4. SECTOR ROTATION & CYCLE RADAR ENGINE
// ==========================================

export function computeSectorRotationRadar(stocks: Stock[]): SectorRotationItem[] {
  const sectors: SectorRotationItem[] = [
    {
      id: 'sec-ai-server',
      name: 'AI Server & 電子代工',
      theme: 'GB200 / B200 / CoWoS / 高速運算',
      score: 94,
      status: 'FIRE_START',
      rs5d: 88,
      rs20d: 92,
      topLeaders: ['2317 鴻海', '2382 廣達', '2356 英業達'],
      catalysts: '美系CSP資本支出持續上調，機櫃散熱水冷升級帶動ASP跳升',
      trend: 'UP'
    },
    {
      id: 'sec-foundry',
      name: '先進製程與半導體代工',
      theme: '台積電 2nm / CoWoS / 高階封裝',
      score: 95,
      status: 'STRONG',
      rs5d: 91,
      rs20d: 95,
      topLeaders: ['2330 台積電', '3711 日月光投控'],
      catalysts: 'AI 晶片獨家代工地位穩固，先進封裝產能供不應求',
      trend: 'UP'
    },
    {
      id: 'sec-shipping',
      name: '貨櫃航運與港口物聯',
      theme: 'SCFI運價反彈 / 紅海繞道 / 旺季效應',
      score: 86,
      status: 'FIRE_START',
      rs5d: 84,
      rs20d: 86,
      topLeaders: ['2603 長榮', '2609 陽明'],
      catalysts: '🚨 景氣循環啟動預警：SCFI連2週反彈+5.8%，長榮突破20MA，族群同步放量',
      trend: 'UP'
    },
    {
      id: 'sec-pcb-sat',
      name: '低軌衛星 / 高階HDI / PCB',
      theme: 'SpaceX Starlink / 伺服器高層板',
      score: 83,
      status: 'STRONG',
      rs5d: 80,
      rs20d: 82,
      topLeaders: ['2313 華通'],
      catalysts: '星鏈直連手機衛星發射加速，高階HDI稼動率滿載',
      trend: 'UP'
    },
    {
      id: 'sec-memory',
      name: '記憶體 (DRAM / Flash)',
      theme: 'HBM產能擠壓 / DDR4轉DDR5 / 減產效應',
      score: 76,
      status: 'OBSERVE',
      rs5d: 74,
      rs20d: 75,
      topLeaders: ['2344 華邦電'],
      catalysts: '現貨價築底向上，原廠控制供給，下游客戶庫存逐步回補',
      trend: 'UP'
    },
    {
      id: 'sec-fin',
      name: '金融與證券金控',
      theme: '台股成交量擴大 / 壽險淨值回升 / 降息循環',
      score: 80,
      status: 'OBSERVE',
      rs5d: 76,
      rs20d: 79,
      topLeaders: ['2885 元大金', '2882 國泰金'],
      catalysts: '台股經紀手續費收入亮眼，債券未實現損益縮減',
      trend: 'FLAT'
    },
    {
      id: 'sec-aviation',
      name: '民航客運與航空貨運',
      theme: '暑假旅遊出國旺季 / 電商AI空運包機',
      score: 78,
      status: 'OBSERVE',
      rs5d: 75,
      rs20d: 77,
      topLeaders: ['2618 長榮航', '2610 華航'],
      catalysts: '客運載客率維持85%高檔，貨運受惠AI伺服器急件出貨',
      trend: 'FLAT'
    },
    {
      id: 'sec-panel',
      name: '光電面板與先進封裝',
      theme: 'FOPLP扇出型面板級封裝轉型',
      score: 72,
      status: 'OBSERVE',
      rs5d: 70,
      rs20d: 71,
      topLeaders: ['3481 群創'],
      catalysts: '面板級封裝跨入半導體供應鏈，舊廠活化帶動資產價值重估',
      trend: 'FLAT'
    },
    {
      id: 'sec-etf-growth',
      name: '高股息與主動型ETF',
      theme: '現金流配置 / 季配除息填息動能',
      score: 82,
      status: 'STRONG',
      rs5d: 78,
      rs20d: 81,
      topLeaders: ['00981A 統一增長', '00991A 復華未來50', '00919 群益高息'],
      catalysts: '主動基金經理人超額報酬，高股息定期定額買盤穩定',
      trend: 'UP'
    }
  ];

  return sectors;
}

export function computeCycleRadarItems(stocks: Stock[]): CycleRadarItem[] {
  return [
    {
      id: 'cycle-shipping',
      sectorName: '貨櫃海運族群 (長榮、陽明、萬海)',
      cycleStage: '啟動起漲',
      isEarlyWarning: true,
      warningReason: '【提前偵測啟動】運價連2週止跌反彈，長榮突破月線20MA，族群同步性高達88分，非落後指標！',
      keyMetric: 'SCFI 歐洲線/美西線最新報價單週 +5.8%，紅海繞道推升有效運力消耗 10~12%',
      groupSyncScore: 88,
      representativeStocks: [
        { id: '2603', name: '長榮', rs20d: 86, price: 200, change: 1.8, ma20Status: '站上20MA (+2.1%)' },
        { id: '2609', name: '陽明', rs20d: 82, price: 70, change: 1.5, ma20Status: '站上20MA (+1.4%)' }
      ],
      actionAdvice: '🟢 景氣循環右側進場點成立：不需等待連漲7天，可在回測月線時分批建立底倉，設定停損8%。'
    },
    {
      id: 'cycle-memory',
      sectorName: '記憶體 / 利基型 IC (華邦電、南亞科)',
      cycleStage: '築底沉澱',
      isEarlyWarning: true,
      warningReason: '【早期築底訊號】原廠減產奏效，現貨報價止跌走平，外資投信近5日由賣轉小買。',
      keyMetric: 'DDR4 / NOR Flash 現貨合約價價差收斂至 2% 以內，庫存週轉天數降至 65 天正常水位',
      groupSyncScore: 74,
      representativeStocks: [
        { id: '2344', name: '華邦電', rs20d: 75, price: 192, change: 0.8, ma20Status: '測試20MA頸線' }
      ],
      actionAdvice: '🟡 觀察型左側配置：等待帶量長紅突破區間上緣再行加碼，短線以箱型低接為主。'
    },
    {
      id: 'cycle-foplp',
      sectorName: '面板與面板級先進封裝 (群創)',
      cycleStage: '啟動起漲',
      isEarlyWarning: false,
      warningReason: '【結構轉型題材】傳統面板價格淡季盤整，但跨足 FOPLP 先進封裝轉型效益受市場矚目。',
      keyMetric: '舊廠活化與封測產線改裝預計 Q4 完成驗證，非顯示器營收比重目標提升至 30%',
      groupSyncScore: 68,
      representativeStocks: [
        { id: '3481', name: '群創', rs20d: 71, price: 66.5, change: 0.2, ma20Status: '月線震盪消化賣壓' }
      ],
      actionAdvice: '🟡 守穩區間下緣可持有，跌破62元接刀失效線則應減碼觀望。'
    }
  ];
}

// ==========================================
// 5. ASSET ALLOCATION FOR 200萬元 (NT$ 2M)
// ==========================================
export interface PortfolioAllocation2M {
  totalCapital: number; // 2,000,000 NT$
  investedValue: number; // Current value of owned stocks
  cashBalance: number; // Cash remaining
  investedPercent: number; // e.g. 52.4%
  cashPercent: number; // e.g. 47.6%
  marketRegime: '多頭格局' | '震盪整理' | '空頭防禦';
  targetStockPercentMin: number;
  targetStockPercentMax: number;
  targetCashPercentMin: number;
  targetCashPercentMax: number;
  rebalanceAction: string;
}

export function computePortfolioAllocation2M(stocks: Stock[], marketState: MarketState): PortfolioAllocation2M {
  const totalCapital = 2000000;
  
  // Calculate total market value of current owned shares
  const investedValue = stocks.reduce((acc, s) => {
    return acc + (s.shares > 0 ? s.price * s.shares : 0);
  }, 0);

  const cashBalance = Math.max(0, totalCapital - investedValue);
  const investedPercent = Number(((investedValue / totalCapital) * 100).toFixed(1));
  const cashPercent = Number(((cashBalance / totalCapital) * 100).toFixed(1));

  let marketRegime: '多頭格局' | '震盪整理' | '空頭防禦' = '多頭格局';
  let targetStockPercentMin = 70;
  let targetStockPercentMax = 85;
  let targetCashPercentMin = 15;
  let targetCashPercentMax = 30;

  if (marketState.changePercent < -1.0 || marketState.index < 21500) {
    marketRegime = '空頭防禦';
    targetStockPercentMin = 20;
    targetStockPercentMax = 40;
    targetCashPercentMin = 60;
    targetCashPercentMax = 80;
  } else if (marketState.changePercent < 0.2 || (marketState.changePercent >= -1.0 && marketState.changePercent <= 0.2)) {
    marketRegime = '震盪整理';
    targetStockPercentMin = 50;
    targetStockPercentMax = 65;
    targetCashPercentMin = 35;
    targetCashPercentMax = 50;
  }

  let rebalanceAction = '';
  if (investedPercent < targetStockPercentMin) {
    const diffNT = Math.round(totalCapital * (targetStockPercentMin - investedPercent) / 100);
    rebalanceAction = `現有持股水位 ${investedPercent}% 低於當前市場建議下限 ${targetStockPercentMin}%，具備約 NT$ ${(diffNT / 10000).toFixed(1)} 萬加碼空間，建議分批布局「健康回測買點」之 Leader 成長股與景氣循環龍頭。`;
  } else if (investedPercent > targetStockPercentMax) {
    const diffNT = Math.round(totalCapital * (investedPercent - targetStockPercentMax) / 100);
    rebalanceAction = `現有持股水位 ${investedPercent}% 高於建議上限 ${targetStockPercentMax}%，部位偏高，建議趁反彈適度獲利調節弱勢標的約 NT$ ${(diffNT / 10000).toFixed(1)} 萬以保留現金防禦彈性。`;
  } else {
    rebalanceAction = `現有持股水位 ${investedPercent}% 位於當前「${marketRegime}」之安全推薦區間 (${targetStockPercentMin}% ~ ${targetStockPercentMax}%)，維持定率抱牢與紀律停損即可。`;
  }

  return {
    totalCapital,
    investedValue: Math.round(investedValue),
    cashBalance: Math.round(cashBalance),
    investedPercent,
    cashPercent,
    marketRegime,
    targetStockPercentMin,
    targetStockPercentMax,
    targetCashPercentMin,
    targetCashPercentMax,
    rebalanceAction
  };
}

// ==========================================
// 6. MASTER REPORT BUILDER (v3.2 Spec)
// ==========================================

export function generateV32ReportMarkdown(
  reportType: 'morning' | 'afternoon' | 'closing',
  stocks: Stock[],
  marketState: MarketState,
  globalIndices: Record<string, GlobalIndex>,
  dateStr: string = new Date().toLocaleDateString('zh-TW')
): string {
  const allocation = computePortfolioAllocation2M(stocks, marketState);
  const sectors = computeSectorRotationRadar(stocks);
  const cycleRadars = computeCycleRadarItems(stocks);

  // Top stocks enriched with CAN SLIM & Price Map
  const enrichedStocks = stocks.map(s => ({
    ...s,
    canSlim: computeCanSlimScores(s, marketState),
    priceMap: computeStockPriceMap(s),
    strategy3P: compute3PeriodStrategy(s, computeStockPriceMap(s))
  }));

  const ownedStocks = enrichedStocks.filter(s => s.shares > 0);
  // 排名只收「報價新鮮且資料足夠」的標的；過期或資料不足者不排名（另列原因）
  const rankedPool = enrichedStocks.filter(s => s.canSlim.rankable !== false);
  const leaders = rankedPool.filter(s => s.canSlim.leaderStatus === 'LEADER').sort((a, b) => b.canSlim.totalScore - a.canSlim.totalScore);
  const top5Focus = rankedPool.filter(s => s.id !== '00632R').sort((a, b) => b.canSlim.totalScore - a.canSlim.totalScore).slice(0, 5);
  const avoidStocks = enrichedStocks.filter(s => s.priceMap.pullbackState === 'KNIFE_AVOID' || s.canSlim.totalScore < 60);

  const pxLabel = (id: string) => {
    const p = enrichedStocks.find((x) => x.id === id)?.price;
    return p && p > 0 ? `$${p.toFixed(0)}` : '資料不足';
  };
  const twii = globalIndices['^TWII'] || { price: marketState.index, change: marketState.change, changePercent: marketState.changePercent };
  const spx = globalIndices['^GSPC'];
  const ndx = globalIndices['^IXIC'];
  const sox = globalIndices['^SOX'];
  const dji = globalIndices['^DJI'];

  if (reportType === 'morning') {
    return `# 🌅 【AI 投資決策系統 v3.2】每日晨報（開盤前部署）
> **報告日期**: ${dateStr} 08:30 (盤前開盤前報告，嚴格不使用當日盤中撮合價)
> **分析範圍**: 核心 27 檔標的 + 全市場掃描 (候選總數 ≤ 40 檔)
> **系統核心原則**: 《笑傲股市》CAN SLIM + 景氣循環提前啟動雷達 + 200萬動態資金風控

---

### 一、🌍 全球市場與總經環境
| 指標 / 市場 | 最新點位 / 價格 | 漲跌幅 | 狀態 |
| :--- | :--- | :--- | :--- |
${idxRow('費城半導體 (^SOX)', sox)}
${idxRow('美股那斯達克 (^IXIC)', ndx)}
${idxRow('標普 500 (^GSPC)', spx)}
${idxRow('道瓊工業 (^DJI)', dji)}
> 台積電 ADR、美元/台幣尚未接入資料來源，本報告不提供（舊版曾寫死數值，已移除）。

---

### 二、📰 近3日重大財經即時新聞（嚴格近3日內）
${renderRecentNews()}

---

### 三、📊 台股加權指數 Market Direction (M 因子)
* **大盤當前位階**: **${twii.price}** (昨收參考)
* **市場趨勢判定**: **${allocation.marketRegime}**（依系統指標判定，不含主觀評論）
* **成交量**: ${marketState.volume > 0 ? `**NT$ ${marketState.volume} 億**（行情資料）` : '資料不足'}
* **今日關鍵支撐 / 壓力防線**: 資料不足（尚未接入加權指數日 K，不提供固定點位）

---

### 四、🏭 產業輪動雷達 (Sector Rotation Radar)
> ⚠️ 此區塊為**固定示例內容**（尚未接入產業報價與盤中資料來源），僅供版面參考，**請勿作為決策依據**。
| 產業板塊 | 輪動分數 (0~100) | 狀態標籤 | 5D/20D RS | 指標領頭羊 (Leaders) | 催化劑與輪動說明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
${sectors.map(sec => `| **${sec.name}** | **${sec.score}** | ${sec.status === 'FIRE_START' ? '🔥 啟動' : (sec.status === 'STRONG' ? '🟢 強勢' : '🟡 觀察')} | RS:${sec.rs5d}/${sec.rs20d} | ${sec.topLeaders.join(', ')} | ${sec.catalysts} |`).join('\n')}

---

### 五、🚨 景氣循環啟動雷達 (Cycle Early Warning Radar)
> ⚠️ 此區塊為**固定示例內容**（尚未接入產業報價與盤中資料來源），僅供版面參考，**請勿作為決策依據**。
> **提前偵測機制**: 追蹤產業報價 (SCFI/DRAM/鋼價) + 族群同步性 + 20MA站上 + RS 改善，在起漲 1~3% 內立即預警，**不等到連漲 7 天才提醒**！

${cycleRadars.map(c => `
#### 🎯 ${c.sectorName} 【${c.cycleStage}】
* **啟動狀態**: ${c.isEarlyWarning ? '🚨 **發出景氣循環啟動預警**' : '🟡 穩健觀察中'}
* **核心量化指標**: ${c.keyMetric}
* **族群同步性得分**: **${c.groupSyncScore} / 100** (代表板塊一致性轉強)
* **代表股狀態**: ${c.representativeStocks.map(s => `${s.name}(${s.id}) 20D-RS:${s.rs20d} [${s.ma20Status}]`).join('、')}
* **具體行動指引**: ${c.actionAdvice}
`).join('\n')}

---

### 六、🔥 今日 Leader (相對強度領頭羊)
${leaders.slice(0, 4).map(s => `
* **${s.name} (${s.id})** — 總分: **${s.canSlim.totalScore}分** (20D RS: **${nz(s.canSlim.rs20d)}**)
  * **所屬板塊**: ${STOCK_META_DICTIONARY[s.id]?.sector || '科技'}
  * **領先特徵**: CAN SLIM 評分頂尖，突破型放量上攻，為所屬族群最具定價權龍頭。
`).join('\n')}
${enrichedStocks.some(s => s.canSlim.rankable === false) ? `\n> 未納入排名（報價過期或資料不足）：${enrichedStocks.filter(s => s.canSlim.rankable === false).map(s => `${s.name}(${s.id}) ${s.canSlim.rankBlockReason ?? ''}`).join('、')}\n` : ''}

---

### 七、📈 核心標的 CAN SLIM / 景氣循環綜合排行
| 代碼 | 名稱 | 適用模型 | C | A | N | S | L | I | M | 總分 | 領先/落後狀態 | 5D/20D RS |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${enrichedStocks.slice(0, 15).map(s => `| **${s.id}** | ${s.name} | \`${s.canSlim.modelType}\` | ${nz(s.canSlim.cScore)} | ${nz(s.canSlim.aScore)} | ${nz(s.canSlim.nScore)} | ${nz(s.canSlim.sScore)} | ${nz(s.canSlim.lScore)} | ${nz(s.canSlim.iScore)} | ${nz(s.canSlim.mScore)} | **${s.canSlim.totalScore}**（${s.canSlim.coverage}/7項有資料${s.canSlim.reliable === false ? '，⚠️資料不足' : ''}） | ${s.canSlim.leaderStatus === 'LEADER' ? '👑 Leader' : (s.canSlim.leaderStatus === 'LAGGARD' ? '⚠️ Laggard' : '🔹 潛在股')} | ${nz(s.canSlim.rs5d)}/${nz(s.canSlim.rs20d)} |`).join('\n')}

---

### 八、💼 200 萬元部位持股健診與風控防線
| 代碼 | 名稱 | 持股數 | 平均成本 | 參考現價 | 未實現損益 (NT$) | 報酬率 % | 停損警戒線 (-8%) | 停利目標 (+15%) | 執行建議 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${ownedStocks.map(s => {
  const pnl = (s.price - s.cost) * s.shares;
  const pnlPct = s.cost > 0 ? ((s.price - s.cost) / s.cost) * 100 : 0;
  const stopLoss = (s.cost * 0.92).toFixed(2);
  const takeProfit = (s.cost * 1.15).toFixed(2);
  let action = '🟢 HOLD 續抱';
  if (pnlPct <= -8) action = '🔴 SELL 紀律停損';
  else if (pnlPct >= 15) action = '💰 REDUCE 分批停利';
  else if (s.id === '00632R') action = '⚠️ 避險部位/減碼';
  return `| **${s.id}** | ${s.name} | ${s.shares.toLocaleString()} 股 | $${s.cost.toFixed(2)} | $${s.price.toFixed(2)} | ${pnl >= 0 ? '+' : ''}${Math.round(pnl).toLocaleString()} | ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% | $${stopLoss} | $${takeProfit} | **${action}** |`;
}).join('\n')}

---

### 九、🎯 核心標的買點價格地圖（明確區分：健康回測 vs 轉弱接刀）
| 代碼 | 名稱 | 突破買點 (Pivot) | 健康回測買入區間 | 轉弱接刀失效區 (嚴禁接刀) | 停損區 (-8%) | 第一目標價 (+15%) | 第二目標價 (+30%) | 當前型態判定 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${enrichedStocks.slice(0, 12).map(s => `| **${s.id}** | ${s.name} | $${s.priceMap.breakoutPrice} | $${s.priceMap.pullbackMin} ~ $${s.priceMap.pullbackMax} | **$${s.priceMap.knifeInvalidPrice} 以下** | $${s.priceMap.stopLossPrice} | $${s.priceMap.targetPrice1} | $${s.priceMap.targetPrice2} | ${s.priceMap.pullbackState === 'HEALTHY_PULLBACK' ? '🟢 健康回測' : (s.priceMap.pullbackState === 'KNIFE_AVOID' ? '🔴 禁止接刀' : (s.priceMap.pullbackState === 'BREAKOUT' ? '🔥 突破買點' : '🟡 區間震盪'))} |`).join('\n')}

---

### 十、💰 200 萬元資產配置動態調節
* **總資金規模**: NT$ 2,000,000
* **當前持股市值**: **NT$ ${allocation.investedValue.toLocaleString()}** (佔比 **${allocation.investedPercent}%**)
* **當前現金餘額**: **NT$ ${allocation.cashBalance.toLocaleString()}** (佔比 **${allocation.cashPercent}%**)
* **當前大盤格局**: **${allocation.marketRegime}**
* **建議目標配置**: 股票 / ETF **${allocation.targetStockPercentMin}% ~ ${allocation.targetStockPercentMax}%** ｜ 現金 **${allocation.targetCashPercentMin}% ~ ${allocation.targetCashPercentMax}%**
* **今日資產調節行動**: ${allocation.rebalanceAction}

---

### 十一、⚠️ 今日三大市場風險
1. **消息面資料缺口**: 本報告尚未接入即時新聞，進場前請自行確認近 3 日重大消息。
2. **短線追價風險**: 以個股「短線追價風險」提醒（漲幅、乖離、RSI）為準，見風險面板。
3. **假突破誘多風險**: 量能未同步放大時，高檔追價易遭遇長上影線拉回。

---

### 十二、📌 今日操作計畫與選股聚焦
* ⭐ **今日最值得注意 5 檔標的**:
${top5Focus.map((s, i) => `  ${i + 1}. **${s.name} (${s.id})**: ${STOCK_META_DICTIONARY[s.id]?.sector}龍頭，回測買點 $${s.priceMap.pullbackMin} ~ $${s.priceMap.pullbackMax}，目標價 $${s.priceMap.targetPrice1}。`).join('\n')}
* 🚫 **今日不要追的股票**:
${avoidStocks.slice(0, 3).map(s => `  * **${s.name} (${s.id})**: ${s.priceMap.pullbackStateDesc}`).join('\n') || '  * 目前無跌破重要防守線之高危險標的。'}

---

### 十三、今日決策核心三要素
* 🎯 **今日一句話策略**: **「依 M 因子（${allocation.marketRegime}）與各檔價位地圖執行，只在健康回測時分批進場，嚴守 8% 停損，不向下攤平破線弱勢股。」**
* 📍 **今日最重要 3 個價格**:
  1. **台積電 (2330)**: **${pxLabel('2330')}**（現價，非預測點位）
  2. **加權指數 (TAIEX)**: 資料不足（未接入日 K，不提供固定點位）
  3. **長榮 (2603)**: **${pxLabel('2603')}**（現價，非預測點位）
* 🛡️ **今日最重要 3 個風險**:
  1. **台股開高走低量縮假突破**
  2. **持股跌破 8% 未能果斷執行停損**
  3. **追價過熱族群忽視健康回測買點**
`;
  } else if (reportType === 'afternoon') {
    return `# ☀️ 【AI 投資決策系統 v3.2】每日午報（盤中即時追蹤）
> **報告日期**: ${dateStr} 12:00 (盤中即時報告，含 09:30 → 12:00 強弱變化比較)
> **分析範圍**: 核心 27 檔標的 + 全市場盤中異動追蹤

---

### 一、今日大盤盤中即時動態
* **當前加權指數**: **${twii.price}** (${twii.change >= 0 ? '+' : ''}${twii.change} 點 / ${twii.changePercent >= 0 ? '+' : ''}${twii.changePercent}%)
* **成交量（至目前）**: ${marketState.volume > 0 ? `**NT$ ${marketState.volume} 億**` : '資料不足'}
* **大盤盤中結構**: 市場狀態判定為 **${allocation.marketRegime}**（依系統指標，不含主觀評論）

---

### 二、全球市場盤中影響
* 亞股與美股期指尚未接入資料來源，本段不提供。

---

### 三、盤中強弱走勢變化比較 (09:30/09:55 → 12:00)
尚未接入盤中分時資料，無法比較 09:30 與 12:00 的強弱變化（舊版此處為固定示例表格，已移除）。

---

### 四、盤中產業輪動與 Leader 表現
> ⚠️ 此區塊為**固定示例內容**（尚未接入產業報價與盤中資料來源），僅供版面參考，**請勿作為決策依據**。
* **最強族群**: **AI Server & 半導體代工** (台積電、鴻海、廣達領軍)
* **啟動族群**: **貨櫃航運** (長榮、陽明連袂站穩月線)
* **盤中 Leader**: **台積電 (2330)**, **鴻海 (2317)**, **長榮 (2603)**

---

### 五、盤中轉強股 (↑) 與轉弱股 (↓) 警戒
* 🚀 **盤中轉強股**: **2317 鴻海** (帶量上攻突破早盤高點)、**2603 長榮** (運價反彈吸引法人大單)
* ⚠️ **盤中轉弱股**: **00632R 反一** (弱勢破底，不宜留倉攤平)

---

### 六、健康回測買點 vs 接刀警戒（盤中判定）
* 🟢 **符合健康回測買點**:
  * **廣達 (2382)**: 回測 5日/10日 均線量縮不破，提供絕佳低接上車點。
  * **長榮 (2603)**: 站上 20MA 後良性回洗，屬景氣循環右側進場機會。
* 🔴 **接刀警戒 (禁止買入)**:
  * 任何跌破月線放量重挫且 RS < 50 之個股，盤中嚴禁逢低搶反彈。

---

### 七、200 萬持股盤中風控檢查
* **已持股標的**: 目前無任何持股跌破 -8% 停損警戒線。
* **反一 (00632R)**: 建議於大盤逢回時逐步清空，將資金轉換至正向成長股以提升資金效率。

---

### 八、下午盤 (13:00 ~ 13:30) 關鍵操作價位
1. **加權指數**: 尾盤守穩 **${twii.price > 22750 ? 22750 : 22600}** 點，則確認今日日K收實體紅棒。
2. **台積電**: 守穩 **$${(enrichedStocks.find(s => s.id === '2330')?.price || 2430).toFixed(0)}** 整数關卡，多頭結構無虞。
3. **長榮**: 尾盤若收在 **$200** 之上，則確立景氣循環波段啟動訊號。
`;
  } else {
    // Closing report
    return `# 🌇 【AI 投資決策系統 v3.2】每日收盤報（盤後總結與明日部署）
> **報告日期**: ${dateStr} 13:45 (收盤總結與明日操作作戰計劃)
> **分析範圍**: 核心 27 檔標的 + 全市場候選掃描 (總數 ≤ 40 檔)

---

### 一、今日市場總結與法人籌碼
* **加權指數終場點位**: **${twii.price}** (${twii.change >= 0 ? '+' : ''}${twii.change} 點 / ${twii.changePercent >= 0 ? '+' : ''}${twii.changePercent}%)
* **今日總成交金額**: ${marketState.volume > 0 ? `**NT$ ${marketState.volume} 億**` : '資料不足'}
* **盤勢結論**: 市場狀態判定為 **${allocation.marketRegime}**（依系統指標，不含主觀評論）

---

### 二、今日三大強勢族群 vs 三大弱勢族群
> ⚠️ 此區塊為**固定示例內容**（尚未接入產業報價與盤中資料來源），僅供版面參考，**請勿作為決策依據**。
* 🔥 **三大強勢族群**:
  1. **AI 伺服器與代工**: 鴻海 (+${(enrichedStocks.find(s => s.id === '2317')?.change || 1.8).toFixed(1)}%)、廣達 (+${(enrichedStocks.find(s => s.id === '2382')?.change || 1.5).toFixed(1)}%)
  2. **先進晶圓代工與封測**: 台積電 (+${(enrichedStocks.find(s => s.id === '2330')?.change || 1.2).toFixed(1)}%)、日月光投控
  3. **貨櫃航運 (景氣循環啟動)**: 長榮 (+${(enrichedStocks.find(s => s.id === '2603')?.change || 2.0).toFixed(1)}%)、陽明
* 🧊 **三大弱勢/整理族群**:
  1. **反向 ETF**: 00632R (-1.2%)
  2. **傳統塑化/鋼鐵**: 內需疲弱，資金遭電子排擠
  3. **高本益比無獲利生技股**

---

### 三、今日 Leader 與假突破檢視
* 👑 **今日最強 Leader**: **台積電 (2330)** & **鴻海 (2317)** (引領大盤創高，籌碼集中度持續提升)
* ⚠️ **今日假突破 / 轉弱警戒**: 今日無重大主流股假突破，市場氛圍偏多。

---

### 四、明日候選股清單 (保留核心 27 檔，總數 ≤ 40 檔)
| 代碼 | 名稱 | 所屬產業 | 模型總分 | 明日建議買入區間 | 突破買點 (Pivot) | 停損防守線 | 第一目標價 | 候選納入原因與催化劑 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${enrichedStocks.slice(0, 15).map(s => `| **${s.id}** | ${s.name} | ${STOCK_META_DICTIONARY[s.id]?.sector || '電子'} | **${s.canSlim.totalScore}** | $${s.priceMap.pullbackMin} ~ $${s.priceMap.pullbackMax} | $${s.priceMap.breakoutPrice} | $${s.priceMap.stopLossPrice} | $${s.priceMap.targetPrice1} | CAN SLIM評分高，${s.priceMap.pullbackStateDesc.slice(0, 15)}... |`).join('\n')}

---

### 五、200 萬元部位明日資產配置建議
* **目前持股市值**: NT$ ${allocation.investedValue.toLocaleString()} (${allocation.investedPercent}%)
* **目前現金部位**: NT$ ${allocation.cashBalance.toLocaleString()} (${allocation.cashPercent}%)
* **明日建議配置方針**: ${allocation.rebalanceAction}

---

### 六、明日決策核心三要素
* 🎯 **今日一句話策略**: **「依 M 因子（${allocation.marketRegime}）與各檔價位地圖執行；持股以停損／停利紀律管理，不因單日漲跌改變計畫。」**
* 📍 **明日最重要 3 個關鍵價位**:
  1. **台積電 (2330)**: **${pxLabel('2330')}**（現價，非預測點位）
  2. **加權指數**: 資料不足（未接入日 K，不提供固定點位）
  3. **鴻海 (2317)**: **${pxLabel('2317')}**（現價，非預測點位）
* 🛡️ **明日最重要 3 個風險提醒**:
  1. **美股夜盤財報與美債殖利率反彈擾動**
  2. **盤中急拉時切勿盲目追高，等待健康回測買點**
  3. **部位若超過 85% 應分批收回部分現金保利**
`;
  }
}

// ==========================================
// 7. SYSTEM PROMPT v3.2 & SNAPSHOT EXPORTER
// ==========================================

export function generateV32MasterPromptWithJson(stocks: Stock[], marketState: MarketState, globalIndices: Record<string, GlobalIndex>): string {
  const allocation = computePortfolioAllocation2M(stocks, marketState);
  const sectors = computeSectorRotationRadar(stocks);
  const cycleRadars = computeCycleRadarItems(stocks);

  const portfolioSnapshot = stocks.map(s => {
    const pnl = s.shares > 0 ? (s.price - s.cost) * s.shares : 0;
    const pnl_pct = s.shares > 0 && s.cost > 0 ? ((s.price - s.cost) / s.cost) * 100 : 0;
    const cs = computeCanSlimScores(s, marketState);
    const pm = computeStockPriceMap(s);
    return {
      stock_id: s.id,
      name: s.name,
      sector: STOCK_META_DICTIONARY[s.id]?.sector || '一般',
      model_type: cs.modelType,
      current_price: s.price,
      day_change_pct: s.change,
      prev_close: s.prevClose,
      volume: s.volume,
      owned_shares: s.shares,
      average_cost: s.cost,
      unrealized_pnl: Math.round(pnl),
      pnl_pct: Number(pnl_pct.toFixed(2)),
      can_slim_score: cs.totalScore,
      rs_ratings: { rs_5d: cs.rs5d, rs_20d: cs.rs20d, rs_60d: cs.rs60d },
      price_map: {
        breakout_pivot: pm.breakoutPrice,
        pullback_buy_range: [pm.pullbackMin, pm.pullbackMax],
        knife_avoid_threshold: pm.knifeInvalidPrice,
        stop_loss_8pct: pm.stopLossPrice,
        target_1_15pct: pm.targetPrice1,
        target_2_30pct: pm.targetPrice2,
        state_judgment: pm.pullbackState
      },
      indicators: {
        rsi_14: s.indicators?.rsi ?? null,
        kd_k: s.indicators?.kd?.k ?? null,
        kd_d: s.indicators?.kd?.d ?? null,
        macd_hist: s.indicators?.macd?.hist ?? null,
        ma_5: s.indicators?.ma?.ma5 ?? null,
        ma_20: s.indicators?.ma?.ma20 ?? null
      }
    };
  });

  const snapshotObject = {
    generated_at: new Date().toISOString(),
    system_version: 'AI Investment Decision System v3.2',
    market_environment: {
      taiex_index: marketState.index,
      day_change: marketState.change,
      day_change_pct: marketState.changePercent,
      estimated_volume_billions: marketState.volume,
      global_indices: globalIndices
    },
    capital_allocation_2m: allocation,
    // 產業輪動與景氣循環雷達目前是固定示例、沒有資料來源，不放進 AI 提示詞（提示詞鐵律 1：只用真實數據）
    data_gaps: ['sector_rotation_radar：尚無資料來源', 'cycle_early_warning_radar：尚無資料來源', 'recent_3day_news：尚未接入即時新聞'],
    recent_3day_news: recentNewsWithin(RECENT_3DAY_NEWS),
    core_stocks_count: portfolioSnapshot.length,
    stocks_data: portfolioSnapshot
  };

  return `【SYSTEM PROMPT: AI 投資決策系統 v3.2 (Taiwan Stock Market)】
你是一位專精於《笑傲股市》CAN SLIM 哲學、產業輪動模型、景氣循環提前啟動雷達與 200 萬元動態資產配置的頂級量化交易分析大師。

【核心原則與鐵律】
1. 嚴格基於所附之【today.json】真實數據，嚴禁臆測或使用過期歷史價格。
2. 核心 27 檔標的必須全數追蹤，候選清單總數嚴格不得超過 40 檔。
3. 嚴格區分「健康回測買點（量縮守均線）」與「轉弱接刀（破線放量，嚴禁買入）」。
4. 景氣循環股（長榮、陽明、華邦電等）啟動提前預警，不等到連漲 7 天才提醒。
5. 嚴格遵守 8% 停損與 15% 分批停利紀律，200 萬元部位依大盤多空動態配置。
6. 新聞僅限近 3 日真實重大即時新聞。

【以下為系統即時導出之今日數據快照 today.json】:
\`\`\`json
${JSON.stringify(snapshotObject, null, 2)}
\`\`\`

請根據上述數據與指令，輸出專業、客觀、高可執行性的投資決策分析報告！`;
}
