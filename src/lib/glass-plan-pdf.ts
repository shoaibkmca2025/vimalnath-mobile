import { formatInches, formatInchSizeLH, formatSizeLH } from '@/lib/format';
import { escapeHtml } from '@/lib/pdf-html';

import type { GlassPlanResult } from './glass-calculator';

export type GlassPlanPdfInput = {
  systemName: string;
  /** Who it's for: the customer or site name asked for before the PDF is made, printed at the top. */
  customer?: string;
  result: GlassPlanResult;
  /** The profile colour the user picked, printed at the top of the material list. */
  materialColour?: string;
};

/** Builds the printable HTML for a glass cutting plan — handed to expo-print to render as a PDF. */
export function buildGlassPlanHtml({ systemName, customer, result, materialColour }: GlassPlanPdfInput): string {
  const generatedOn = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  // One size per box, or each panel's when they differ (Fix + Door: the fix and the door).
  const sizes = (kind: 'cutting' | 'glass') =>
    (result.panels ?? [null])
      .map((panel) => {
        const width = panel ? (kind === 'cutting' ? panel.cuttingWidth : panel.glassWidth) : kind === 'cutting' ? result.cuttingWidth : result.glassWidth;
        const height = panel ? (kind === 'cutting' ? panel.cuttingHeight : panel.glassHeight) : kind === 'cutting' ? result.cuttingHeight : result.glassHeight;
        const note = kind === 'cutting' ? (panel ? '' : 'Per panel') : `Qty ${panel ? panel.quantity : result.glassQuantity}`;
        // L over the length and H over the height, each with its inches underneath.
        return `${panel ? `<div class="panel">${escapeHtml(panel.name)}</div>` : ''}
          <table class="lh">
            <tr><th>L</th><th></th><th>H</th></tr>
            <tr class="value"><td>${width}</td><td>×</td><td>${height} <span class="unit">mm</span></td></tr>
            <tr class="inches"><td>${escapeHtml(formatInches(width))}</td><td></td><td>${escapeHtml(formatInches(height))}</td></tr>
          </table>
          ${note ? `<div class="note">${note}</div>` : ''}`;
      })
      .join('');

  return `
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <style>
          @page { size: A4; margin: 28px; }
          * { box-sizing: border-box; }
          body { margin: 0; font-family: -apple-system, Helvetica, Arial, sans-serif; color: #0b1f4d; }
          .header { display: flex; align-items: flex-start; justify-content: space-between; border-bottom: 2px solid #0b1f4d; padding-bottom: 14px; margin-bottom: 22px; }
          .brand { font-size: 12px; letter-spacing: 1.5px; color: #5a6b8c; text-transform: uppercase; }
          .title { font-size: 24px; font-weight: 700; margin-top: 4px; }
          .meta { text-align: right; font-size: 12px; color: #5a6b8c; }
          .meta b { color: #0b1f4d; }
          section { margin-bottom: 12px; padding: 12px 16px; border-radius: 14px; }
          .sizes { display: flex; gap: 12px; }
          .sizes section { flex: 1; }
          section h2 { margin: 0 0 4px; font-size: 12px; letter-spacing: 0.6px; text-transform: uppercase; }
          section .value { font-size: 23px; font-weight: 700; }
          section .inches { margin-top: 2px; font-size: 15px; font-weight: 600; color: #5a6b8c; }
          section .note { margin-top: 4px; font-size: 12px; color: #5a6b8c; }
          section .panel { margin-top: 8px; font-size: 14px; font-weight: 700; color: #0b1f4d; }
          table.lh { border-collapse: collapse; margin-top: 2px; }
          table.lh th { padding: 0 10px 0 0; font-size: 11px; font-weight: 700; color: #5a6b8c; text-align: left; }
          table.lh td { padding: 0 10px 0 0; text-align: left; vertical-align: baseline; }
          table.lh .value td { font-size: 23px; font-weight: 700; }
          table.lh .value .unit { font-size: 15px; }
          table.lh .inches td { font-size: 15px; font-weight: 600; color: #5a6b8c; }
          .cutting table.lh .value td { color: #a30010; }
          .glass table.lh .value td { color: #2458e8; }
          .cutting { background: #fdecee; }
          .cutting h2, .cutting .value { color: #a30010; }
          .glass { background: #edf2ff; }
          .glass h2, .glass .value { color: #2458e8; }
          .material { background: #eef3ff; }
          .material h2 { color: #3867f0; }
          .material-row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 13px; border-bottom: 1px solid rgba(11,31,77,0.1); }
          .material-row:last-child { border-bottom: none; }
          .material-row small { display: block; margin-top: 2px; font-size: 10px; color: #5a6b8c; }
          .footer { margin-top: 10px; padding-top: 10px; border-top: 1px solid #e1e8f7; font-size: 10px; color: #93a1bd; }
          .notice { margin-bottom: 12px; padding: 10px 14px; border-radius: 10px; background: #e6eeff; color: #0f3fb8; font-size: 13px; font-weight: 600; }
          .warning { margin-bottom: 12px; padding: 10px 14px; border-radius: 10px; background: #fdecee; color: #a30010; font-size: 13px; font-weight: 600; }
          .customer { margin-top: 6px; font-size: 16px; font-weight: 600; color: #0b1f4d; }
          .legend { margin-bottom: 12px; font-size: 12px; color: #5a6b8c; }
          .legend b { color: #0b1f4d; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <div class="brand">Vimalnath Sales Corporation</div>
            <div class="title">${escapeHtml(systemName)}</div>
            ${customer ? `<div class="customer">Customer / Site: ${escapeHtml(customer)}</div>` : ''}
          </div>
          <div class="meta">
            <div><b>Generated</b> ${escapeHtml(generatedOn)}</div>
            <div><b>${result.doorLength ? 'Full size' : 'Opening'}</b> ${formatSizeLH(result.openingWidth, result.openingHeight)}</div>
            <div>${escapeHtml(formatInchSizeLH(result.openingWidth, result.openingHeight))}</div>
            ${result.doorLength ? `<div><b>Door length</b> ${result.doorLength} mm · ${escapeHtml(formatInches(result.doorLength))}</div>` : ''}
          </div>
        </div>

        <div class="legend"><b>L</b> = Length · <b>H</b> = Height</div>

        ${result.notice ? `<div class="notice">${escapeHtml(result.notice)}</div>` : ''}
        ${result.warning ? `<div class="warning">${escapeHtml(result.warning)}</div>` : ''}

        <div class="sizes">
        <section class="cutting">
          <h2>Cutting Size</h2>
          ${sizes('cutting')}
        </section>

        <section class="glass">
          <h2>Glass Size</h2>
          ${sizes('glass')}
        </section>
        </div>

        <section class="material">
          <h2>Material List</h2>
          ${materialColour ? `<div class="material-row"><span><b>Material Colour</b></span><span><b>${escapeHtml(materialColour)}</b></span></div>` : ''}
          ${result.materials
            .map(
              (item) =>
                `<div class="material-row"><span>${escapeHtml(item.label)}${item.note ? `<small>${escapeHtml(item.note)}</small>` : ''}</span><span>${escapeHtml(item.value)}</span></div>`,
            )
            .join('')}
        </section>

        <div class="footer">Vimalnath Sales Corporation · Glass Cutting & Material Calculator · Generated on ${escapeHtml(generatedOn)}</div>
      </body>
    </html>
  `;
}
