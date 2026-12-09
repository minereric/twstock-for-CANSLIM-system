/**
 * 「配息月份搭配示例」唯讀資料
 *
 * 範圍：只記錄「常見發放月份」規律，作為月份搭配的示意，依需求方提供並指明官方來源。
 * 2026 年各期的除息交易日、實際發放日、每單位金額：本專案建置環境無法連線官方來源（www.twse.com.tw、
 * www.capitalfund.com.tw 皆被網路政策阻擋），因此一律標為「未取得」，不填任何日期或金額，也不推估。
 * 使用者應點選來源連結自行查證。這不是未來配息承諾，也不是個人投資建議；本頁不提供加入清單或下單功能。
 */

export type FieldStatus = 'not_fetched';
export const FIELD_STATUS_LABEL: Record<FieldStatus, string> = {
  not_fetched: '未取得（未能連線官方來源，未驗證是否已公告）',
};

export interface DividendField { label: string; value: string | null; status: FieldStatus }

export interface DividendExampleItem {
  id: string;
  name: string | null; // 名稱不確定者留空，畫面顯示「名稱以來源為準」
  freq: '季配' | '月配';
  /** 常見「發放」月份（1–12）；月配為每月 */
  payMonths: number[];
  /** 2026 年樣本欄位：除息交易日、實際發放日、每單位金額，各自獨立標示狀態 */
  sample2026: { exDate: DividendField; payDate: DividendField; amount: DividendField };
  source: { label: string; url: string };
}

export interface DividendExampleGroup {
  id: string;
  title: string;
  kind: 'stagger' | 'mechanism';
  summary: string;
  items: DividendExampleItem[];
}

const notFetched = (): DividendExampleItem['sample2026'] => ({
  exDate: { label: '除息交易日', value: null, status: 'not_fetched' },
  payDate: { label: '實際發放日', value: null, status: 'not_fetched' },
  amount: { label: '每單位金額', value: null, status: 'not_fetched' },
});

export const DIVIDEND_EXAMPLE_GROUPS: DividendExampleGroup[] = [
  {
    id: 'tw-quarterly-stagger',
    title: '台股季配錯峰示例：0056＋00878＋00919',
    kind: 'stagger',
    summary: '三檔皆為季配，常見發放月份彼此錯開，合起來大致每個月都有一檔發放。這是「發放月份」的搭配，不代表報酬或風險被分散。',
    items: [
      { id: '0056', name: '元大高股息', freq: '季配', payMonths: [2, 5, 8, 11], sample2026: notFetched(),
        source: { label: '臺灣證券交易所 ETFortune 配息資訊（0056，2026）', url: 'https://www.twse.com.tw/zh/ETFortune-institute/dividendList?endDate=2026&startDate=2026&stkNo=0056' } },
      { id: '00878', name: '國泰永續高股息', freq: '季配', payMonths: [3, 6, 9, 12], sample2026: notFetched(),
        source: { label: '臺灣證券交易所 ETFortune 配息資訊（00878，2025–2026）', url: 'https://www.twse.com.tw/zh/ETFortune/dividendList?endDate=2026&startDate=2025&stkNo=00878' } },
      { id: '00919', name: '群益台灣精選高息', freq: '季配', payMonths: [1, 4, 7, 10], sample2026: notFetched(),
        source: { label: '臺灣證券交易所 ETFortune 配息資訊（00919，2025–2026）', url: 'https://www.twse.com.tw/zh/ETFortune/dividendList?endDate=2026&startDate=2025&stkNo=00919' } },
    ],
  },
  {
    id: 'stock-bond-monthly',
    title: '股債月配機制示例：00946＋00985B',
    kind: 'mechanism',
    summary: '兩檔皆為月配，示範「股票型＋債券型」都採月配的機制；兩檔每月都發放，這不是日期錯峰。',
    items: [
      { id: '00946', name: null, freq: '月配', payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], sample2026: notFetched(),
        source: { label: '群益投信 ETF 配息公告', url: 'https://www.capitalfund.com.tw/ETF_Area/Dividend_en' } },
      { id: '00985B', name: null, freq: '月配', payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], sample2026: notFetched(),
        source: { label: '群益投信 ETF 配息公告', url: 'https://www.capitalfund.com.tw/ETF_Area/Dividend_en' } },
    ],
  },
];

export const DIVIDEND_RISK_NOTES = [
  '此為唯讀示例：以 2026 年官方歷史／公告為樣本來源，只用來說明月份搭配，不是未來配息承諾，也不是個人投資建議。',
  '除息交易日、實際發放日、每單位金額是三件不同的事，且各自是否已公告須分開確認；本頁未取得官方明細，一律標為「未取得」。',
  '高股息 ETF 多採高息因子選股，0056、00878、00919 的成分股可能高度重疊；錯峰只錯開發放月份，不等於分散產業或個股風險。',
  '債券型 ETF 有利率、信用與匯率風險；利率上升或信用利差擴大時淨值可能下跌，配息也可能調整。',
  '配息不等同總報酬：除息後淨值會相應下降，配息也可能來自收益平準金或本金；請看含息總報酬與費用率。',
  '本頁不會把任何標的加入觀察或庫存，也不提供下單。',
];
