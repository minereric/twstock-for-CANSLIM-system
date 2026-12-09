/** 唯讀「配息月份搭配示例」：月份以文字＋底色並用；不提供加入或下單 */
import React from 'react';
import { CalendarDays, ExternalLink } from 'lucide-react';
import { DIVIDEND_EXAMPLE_GROUPS, DIVIDEND_RISK_NOTES } from '../data/etfDividendExamples';

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export default function EtfDividendExample() {
  return (
    <section aria-labelledby="div-example-title" className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4" data-testid="dividend-example">
      <div>
        <h3 id="div-example-title" className="text-sm font-black text-slate-900 flex items-center gap-2">
          <CalendarDays aria-hidden="true" className="w-4 h-4 text-indigo-600" />
          配息月份搭配示例（唯讀）
        </h3>
        <p className="mt-1 text-xs text-slate-600">
          樣本：2026 年官方歷史／公告（來源見各列）。<strong>非未來承諾、非個人建議</strong>；不會自動加入清單，也不提供下單。
        </p>
      </div>

      {DIVIDEND_EXAMPLE_GROUPS.map((g) => (
        <div key={g.id} className="space-y-2">
          <h4 className="text-xs font-black text-slate-800">{g.title}</h4>
          <p className="text-xs text-slate-600">{g.summary}</p>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full table-fixed text-[11px]">
              <caption className="sr-only">{g.title}：各檔常見發放月份</caption>
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th scope="col" className="w-16 sm:w-24 text-left px-2 py-1.5 font-bold">代號</th>
                  {MONTHS.map((m) => <th key={m} scope="col" className="px-0 py-1.5 font-bold text-center num">{m}<span className="hidden sm:inline">月</span></th>)}
                </tr>
              </thead>
              <tbody>
                {g.items.map((it) => (
                  <tr key={it.id} className="border-t border-slate-100">
                    <th scope="row" className="text-left px-2 py-1.5 align-top">
                      <span className="block font-black text-slate-900 num">{it.id}</span>
                      <span className="block text-[10px] font-normal text-slate-500 truncate">{it.freq}</span>
                    </th>
                    {MONTHS.map((m) => {
                      const hit = it.payMonths.includes(m);
                      return (
                        <td key={m} className="px-0 py-1 text-center">
                          <span className={`inline-flex items-center justify-center w-full h-6 rounded-sm text-[10px] font-bold ${hit ? 'bg-indigo-100 text-indigo-900' : 'text-slate-300'}`}>
                            {hit ? '發' : '·'}
                            <span className="sr-only">{hit ? `${m} 月常見發放` : `${m} 月無`}</span>
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-1.5">
            {g.items.map((it) => (
              <li key={it.id} className="text-[11px] text-slate-600 border-l-2 border-slate-200 pl-2">
                <span className="font-bold text-slate-800 num">{it.id}</span>{' '}
                {it.name ?? <span className="text-slate-500">（名稱以來源為準）</span>}
                <span className="block sm:inline sm:ml-2">
                  {(['exDate', 'payDate', 'amount'] as const).map((k) => (
                    <span key={k} className="mr-2">
                      {it.sample2026[k].label}：<span className="text-pending font-bold">{it.sample2026[k].value ?? '未取得'}</span>
                    </span>
                  ))}
                </span>
                <a href={it.source.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-indigo-700 font-bold hover:underline">
                  {it.source.label}<ExternalLink aria-hidden="true" className="w-3 h-3" /><span className="sr-only">（另開新視窗）</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <p className="text-[11px] text-pending bg-pending-soft border border-pending/30 rounded-md px-3 py-2">
        「未取得」表示本次未能連線官方來源取得該欄位，也未驗證是否已公告；不以推估值填補。月份規律來自需求方指定的官方來源頁，請以來源最新公告為準。
      </p>
      <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-600">
        {DIVIDEND_RISK_NOTES.map((n) => <li key={n}>{n}</li>)}
      </ul>
    </section>
  );
}
