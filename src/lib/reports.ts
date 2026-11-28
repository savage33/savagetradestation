import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import ExcelJS from 'exceljs';
import type { BinanceBalance, PriceAlert, TradeRecord } from '../types/trading';

export interface ReportExportOptions {
  title: string;
  userName: string;
  includeTrades: boolean;
  includeBalances: boolean;
  includeAlerts: boolean;
  trades: TradeRecord[];
  balances: BinanceBalance[];
  alerts: PriceAlert[];
  stats: {
    totalTrades: number;
    winRate: number;
    netPnl: number;
    profitFactor: number;
    maxDrawdown: number;
  };
}

export function exportReportPDF(opts: ReportExportOptions) {
  const doc = new jsPDF();
  doc.setFontSize(18);
  doc.text('VetraTrade — Finansal Performans Raporu', 14, 18);
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`Rapor: ${opts.title}  |  Kullanıcı: ${opts.userName}  |  Tarih: ${new Date().toLocaleString('tr-TR')}`, 14, 26);

  let yPos = 34;

  autoTable(doc, {
    startY: yPos,
    head: [['Toplam İşlem', 'Başarı Oranı', 'Net PnL ($)', 'Profit Factor', 'Max Drawdown (%)']],
    body: [[
      String(opts.stats.totalTrades),
      `${opts.stats.winRate.toFixed(1)}%`,
      `$${opts.stats.netPnl.toFixed(2)}`,
      opts.stats.profitFactor.toFixed(2),
      `${opts.stats.maxDrawdown.toFixed(2)}%`,
    ]],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42] },
  });

  yPos = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? yPos + 24;

  if (opts.includeBalances && opts.balances.length > 0) {
    doc.setFontSize(12);
    doc.setTextColor(15);
    doc.text('Portföy Bakiyeleri', 14, yPos + 10);
    autoTable(doc, {
      startY: yPos + 14,
      head: [['Varlık', 'Kullanılabilir', 'Kilitli']],
      body: opts.balances.map((b) => [b.asset, b.free, b.locked]),
      theme: 'striped',
      headStyles: { fillColor: [14, 165, 233] },
    });
    yPos = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? yPos + 30;
  }

  if (opts.includeTrades) {
    doc.setFontSize(12);
    doc.setTextColor(15);
    doc.text('İşlem Geçmişi', 14, yPos + 10);
    autoTable(doc, {
      startY: yPos + 14,
      head: [['Sembol', 'Yön', 'Tip', 'Miktar', 'Fiyat', 'PnL ($)', 'Mod']],
      body: opts.trades.slice(0, 60).map((tr) => [
        tr.symbol,
        tr.side,
        tr.orderType,
        tr.quantity.toFixed(4),
        tr.price.toFixed(4),
        tr.pnl.toFixed(2),
        tr.mode,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 23, 42] },
    });
    yPos = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? yPos + 30;
  }

  if (opts.includeAlerts && opts.alerts.length > 0) {
    doc.setFontSize(12);
    doc.setTextColor(15);
    doc.text('Aktif Fiyat & Haber Alarmları', 14, yPos + 10);
    autoTable(doc, {
      startY: yPos + 14,
      head: [['Sembol', 'Koşul', 'Hedef / Anahtar Kelime', 'Tetiklenme', 'Durum']],
      body: opts.alerts.map((a) => [
        a.symbol,
        a.alertType,
        a.keyword || String(a.targetValue ?? '-'),
        String(a.triggeredCount),
        a.isActive ? 'Aktif' : 'Pasif',
      ]),
      theme: 'striped',
    });
  }

  doc.save(`VetraTrade_Rapor_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export async function exportReportExcel(opts: ReportExportOptions) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VetraTrade';
  wb.created = new Date();

  const summary = wb.addWorksheet('Ozet');
  summary.addRow(['Rapor Başlığı', 'Kullanıcı', 'Tarih', 'Toplam İşlem', 'Başarı Oranı (%)', 'Net PnL ($)', 'Profit Factor', 'Max Drawdown (%)']);
  summary.addRow([
    opts.title,
    opts.userName,
    new Date().toISOString(),
    opts.stats.totalTrades,
    Number(opts.stats.winRate.toFixed(2)),
    Number(opts.stats.netPnl.toFixed(2)),
    Number(opts.stats.profitFactor.toFixed(2)),
    Number(opts.stats.maxDrawdown.toFixed(2)),
  ]);

  if (opts.includeBalances) {
    const balSheet = wb.addWorksheet('Bakiyeler');
    balSheet.addRow(['Varlık', 'Kullanılabilir', 'Kilitli']);
    for (const b of opts.balances) {
      balSheet.addRow([b.asset, Number(b.free), Number(b.locked)]);
    }
  }

  if (opts.includeTrades) {
    const trSheet = wb.addWorksheet('Islemler');
    trSheet.addRow(['Tarih', 'Sembol', 'Yön', 'Tip', 'Miktar', 'Fiyat', 'Toplam ($)', 'PnL ($)', 'Mod']);
    for (const tr of opts.trades) {
      trSheet.addRow([
        new Date(tr.createdAt).toISOString(),
        tr.symbol,
        tr.side,
        tr.orderType,
        tr.quantity,
        tr.price,
        tr.total,
        tr.pnl,
        tr.mode,
      ]);
    }
  }

  if (opts.includeAlerts) {
    const alSheet = wb.addWorksheet('Alarmlar');
    alSheet.addRow(['Sembol', 'Tip', 'Hedef', 'Anahtar Kelime', 'Aktif', 'Tetiklenme']);
    for (const a of opts.alerts) {
      alSheet.addRow([a.symbol, a.alertType, a.targetValue ?? '', a.keyword ?? '', a.isActive ? 'Evet' : 'Hayır', a.triggeredCount]);
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `VetraTrade_Rapor_${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
