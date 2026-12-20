import type { PayslipDocument } from '../components/PayslipModal';
import { amountInWords, periodLabel } from './money';
import { triggerBlobDownload } from './zipBuilder';
import { drawPdfBrandMark, drawPdfCompanyLogo, drawPdfHeaderText } from './pdfBrand';

export type RevisionLetterPayload = {
  referenceNo: string;
  issuedOn: string;
  effectiveFrom: string;
  revisionReason: string;
  cycleName: string | null;
  currency: string;
  company: {
    name: string;
    address: string;
    registrationNumber: string;
    contactEmail: string;
    contactPhone: string;
  };
  employee: {
    id: string;
    employeeNumber: string;
    displayName: string;
    email: string;
    siteName: string;
    departmentName: string;
    designationName: string;
    hireDate: string | null;
  };
  compensation: {
    previousAnnualCtc: number;
    previousMonthlyGross: number;
    newAnnualCtc: number;
    newMonthlyGross: number;
    incrementPct: number;
    incrementAmount: number;
    components: { code: string; name: string; monthlyAmount: number; annualAmount: number }[];
  };
};

// jsPDF core Helvetica font does not embed the ₹ glyph; format currency cleanly with Indian grouping + ASCII code
function pdfMoney(amount: number | string | null | undefined, currency = 'INR'): string {
  const n = Math.round(Number(amount || 0));
  const cur = (currency || 'INR').toUpperCase();
  const prefix = cur === 'INR' ? 'INR ' : `${cur} `;
  const sign = n < 0 ? '-' : '';
  return `${sign}${prefix}${Math.abs(n).toLocaleString('en-IN')}`;
}

function pdfDate(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d))
  );
}

async function createPayslipPdfDoc(doc: PayslipDocument,logoDataUrl?:string|null) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const margin = 36;

  // Branded Header Band
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, pageW, 74, 'F');
  pdf.setFillColor(13, 148, 136);
  pdf.rect(0, 72, pageW, 2, 'F');
  const logoWidth=await drawPdfCompanyLogo(pdf,margin,14,logoDataUrl);
  if(!logoWidth)drawPdfBrandMark(pdf, margin, 14);
  const companyX=margin+(logoWidth||24)+10;
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  drawPdfHeaderText(pdf,doc.company.name || 'Organization',companyX,30,pageW-margin-companyX-155);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(203, 213, 225);
  const subParts = [
    doc.company.address,
    doc.company.registrationNumber ? `CIN: ${doc.company.registrationNumber}` : '',
    doc.company.taxId ? `Tax ID: ${doc.company.taxId}` : '',
  ].filter(Boolean);
  if (subParts.length) drawPdfHeaderText(pdf,subParts.join('  |  '),companyX,46,pageW-margin-companyX-155);
  if (doc.company.contactEmail || doc.company.contactPhone) {
    drawPdfHeaderText(pdf,[doc.company.contactEmail, doc.company.contactPhone].filter(Boolean).join('  ·  '),companyX,60,pageW-margin-companyX-155);
  }

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(`PAYSLIP · ${periodLabel(doc.period).toUpperCase()}`, pageW - margin, 30, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(148, 163, 184);
  pdf.text(`Status: ${doc.status}${doc.payDate ? `  |  Pay Date: ${pdfDate(doc.payDate)}` : ''}`, pageW - margin, 46, { align: 'right' });

  // Employee Details Grid
  autoTable(pdf, {
    startY: 88,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [15, 23, 42], lineColor: [226, 232, 240] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 92 },
      1: { cellWidth: 168 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 92 },
      3: { cellWidth: 'auto' },
    },
    body: [
      ['Employee Name', doc.employee.displayName, 'Employee Code', doc.employee.employeeNumber],
      ['Department', doc.employee.departmentName, 'Designation', doc.employee.designationName],
      ['Work Location', doc.employee.siteName, 'Date of Joining', pdfDate(doc.employee.hireDate)],
      ['Bank & Account', `${doc.employee.bankName} (${doc.employee.bankAccountMasked})`, 'IFSC Code', doc.employee.bankIfsc],
      ['PAN', doc.employee.panNumber, 'UAN / PF', doc.employee.uanNumber || '—'],
      ['Tax Regime', doc.employee.taxRegime === 'old' ? 'Old Regime' : 'New Regime', 'Annual CTC', pdfMoney(doc.totals.annualCtc, doc.currency)],
    ],
  });

  // Attendance Strip
  let y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 210) + 12;
  autoTable(pdf, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 249], textColor: [71, 85, 105], fontSize: 7.5, fontStyle: 'bold', halign: 'center' },
    styles: { fontSize: 9, halign: 'center', cellPadding: 5, lineColor: [226, 232, 240] },
    head: [['Calendar Days', 'Payable Days', 'LOP Days', 'Approved OT', 'Arrears', 'Encashment']],
    body: [[
      String(doc.attendance.calendarDays),
      String(doc.attendance.payableDays),
      String(doc.attendance.lopDays),
      `${(doc.attendance.overtimeMinutes / 60).toFixed(1)} h`,
      `${doc.attendance.arrearsDays} d`,
      `${doc.attendance.encashmentDays} d`,
    ]],
  });

  // Side-by-side Earnings & Deductions Table
  y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 48) + 14;
  const maxRows = Math.max(doc.earnings.length, doc.deductions.length, 1);
  const ledgerBody: string[][] = [];
  for (let i = 0; i < maxRows; i++) {
    const e = doc.earnings[i];
    const d = doc.deductions[i];
    ledgerBody.push([
      e ? e.name : '',
      e ? (e.fixedAmount ? pdfMoney(e.fixedAmount, doc.currency) : '—') : '',
      e ? pdfMoney(e.amount, doc.currency) : '',
      d ? d.name : '',
      d ? pdfMoney(d.amount, doc.currency) : '',
    ]);
  }
  ledgerBody.push([
    'Total Earnings (A)',
    '',
    pdfMoney(doc.totals.totalEarnings, doc.currency),
    'Total Deductions (B)',
    pdfMoney(doc.totals.totalDeductions, doc.currency),
  ]);

  autoTable(pdf, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 8.5, fontStyle: 'bold' },
    styles: { fontSize: 8.5, cellPadding: 5, lineColor: [226, 232, 240] },
    columnStyles: {
      1: { halign: 'right', textColor: [100, 116, 139] },
      2: { halign: 'right', fontStyle: 'bold' },
      4: { halign: 'right', fontStyle: 'bold' },
    },
    head: [['Earnings', 'Monthly', 'Earned', 'Deductions', 'Amount']],
    body: ledgerBody,
    didParseCell(data) {
      if (data.section === 'body' && data.row.index === ledgerBody.length - 1) {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  // Net Take-Home Banner
  y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 120) + 14;
  pdf.setFillColor(240, 253, 250);
  pdf.setDrawColor(153, 246, 228);
  pdf.roundedRect(margin, y, pageW - margin * 2, 48, 6, 6, 'FD');
  pdf.setTextColor(13, 148, 136);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text('NET TAKE-HOME PAY (A - B)', margin + 12, y + 19);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text(amountInWords(doc.totals.netPay, doc.currency), margin + 12, y + 35);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.setTextColor(15, 23, 42);
  pdf.text(pdfMoney(doc.totals.netPay, doc.currency), pageW - margin - 12, y + 29, { align: 'right' });

  y += 62;
  if (doc.adjustmentNote) {
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(`Adjustment note: ${doc.adjustmentNote}`, margin, y);
    y += 16;
  }

  // Employer Contributions & YTD Summary
  const empContribLines = doc.employerContributions.map(c => `${c.name}: ${pdfMoney(c.amount, doc.currency)}`);
  empContribLines.push(`Total Employer Contribution: ${pdfMoney(doc.totals.totalEmployerContrib, doc.currency)}`);
  const ytdLines = [
    `YTD Gross Earnings (${doc.ytd.fyLabel}): ${pdfMoney(doc.ytd.totalEarnings, doc.currency)}`,
    `YTD Deductions: ${pdfMoney(doc.ytd.totalDeductions, doc.currency)}`,
    `YTD Net Disbursed: ${pdfMoney(doc.ytd.netPay, doc.currency)}`,
  ];

  autoTable(pdf, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontSize: 8.5, fontStyle: 'bold' },
    styles: { fontSize: 8, cellPadding: 6, lineColor: [226, 232, 240] },
    head: [['Employer Contributions (Part of CTC)', `Year-to-Date Summary (${doc.ytd.fyLabel})`]],
    body: [[empContribLines.join('\n') || 'None applicable', ytdLines.join('\n')]],
  });

  // Footer Disclaimer
  const pageH = pdf.internal.pageSize.getHeight();
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(148, 163, 184);
  pdf.text(
    `This is a system-generated pay statement issued by ${doc.company.name} and does not require a physical signature.`,
    pageW / 2,
    pageH - 24,
    { align: 'center' }
  );

  return pdf;
}

export async function buildPayslipPdfBytes(doc: PayslipDocument,logoDataUrl?:string|null): Promise<Uint8Array> {
  const pdf = await createPayslipPdfDoc(doc,logoDataUrl);
  return new Uint8Array(pdf.output('arraybuffer'));
}

export async function downloadPayslipPdf(doc: PayslipDocument,logoDataUrl?:string|null): Promise<void> {
  const bytes = await buildPayslipPdfBytes(doc,logoDataUrl);
  const safeCode = (doc.employee.employeeNumber || 'emp').replace(/[^a-zA-Z0-9_-]/g, '');
  triggerBlobDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `Payslip-${safeCode}-${doc.period}.pdf`);
}

export async function buildRevisionLetterPdfBytes(letter: RevisionLetterPayload,logoDataUrl?:string|null): Promise<Uint8Array> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const margin = 42;

  // Top Letterhead
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, pageW, 72, 'F');
  pdf.setFillColor(13, 148, 136);
  pdf.rect(0, 70, pageW, 2, 'F');
  const logoWidth=await drawPdfCompanyLogo(pdf,margin,14,logoDataUrl);
  if(!logoWidth)drawPdfBrandMark(pdf, margin, 14, 24);
  const companyX=margin+(logoWidth||24)+10;
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  drawPdfHeaderText(pdf,letter.company.name,companyX,32,pageW-margin-companyX-160);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(203, 213, 225);
  if (letter.company.address) drawPdfHeaderText(pdf,letter.company.address,companyX,48,pageW-margin-companyX-160);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(255, 255, 255);
  pdf.text('SALARY REVISION LETTER', pageW - margin, 32, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(148, 163, 184);
  pdf.text(`Ref: ${letter.referenceNo}`, pageW - margin, 48, { align: 'right' });

  let y = 98;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.text(`Date: ${pdfDate(letter.issuedOn)}`, margin, y);
  pdf.text('PRIVATE & CONFIDENTIAL', pageW - margin, y, { align: 'right' });

  y += 24;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text(`To, ${letter.employee.displayName}`, margin, y);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`Employee ID: ${letter.employee.employeeNumber}  ·  ${letter.employee.designationName}, ${letter.employee.departmentName}`, margin, y + 15);
  pdf.text(`Location: ${letter.employee.siteName}`, margin, y + 29);

  y += 54;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text(`Subject: Compensation Revision (${letter.revisionReason})`, margin, y);

  y += 20;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  const hikeCopy = letter.compensation.incrementPct
    ? ` reflecting a revision of ${letter.compensation.incrementPct > 0 ? '+' : ''}${letter.compensation.incrementPct}%`
    : '';
  const intro = `Dear ${letter.employee.displayName},\n\nWe are pleased to inform you that your annual compensation has been revised effective ${pdfDate(letter.effectiveFrom)} (${letter.revisionReason})${hikeCopy}. Your revised Annual Cost to Company (CTC) will be ${pdfMoney(letter.compensation.newAnnualCtc, letter.currency)} (${amountInWords(letter.compensation.newAnnualCtc, letter.currency)}), with a Monthly Gross Salary of ${pdfMoney(letter.compensation.newMonthlyGross, letter.currency)}.`;
  const wrapped = pdf.splitTextToSize(intro, pageW - margin * 2);
  pdf.text(wrapped, margin, y);
  y += wrapped.length * 13 + 14;

  // Comparison Summary Box
  autoTable(pdf, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 6, lineColor: [226, 232, 240] },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' }, 3: { halign: 'right', fontStyle: 'bold' } },
    head: [['Compensation Metric', 'Previous', 'Revised', 'Change']],
    body: [
      [
        'Annual CTC',
        letter.compensation.previousAnnualCtc ? pdfMoney(letter.compensation.previousAnnualCtc, letter.currency) : '—',
        pdfMoney(letter.compensation.newAnnualCtc, letter.currency),
        letter.compensation.incrementPct ? `${letter.compensation.incrementPct > 0 ? '+' : ''}${letter.compensation.incrementPct}%` : 'New',
      ],
      [
        'Monthly Gross Salary',
        letter.compensation.previousMonthlyGross ? pdfMoney(letter.compensation.previousMonthlyGross, letter.currency) : '—',
        pdfMoney(letter.compensation.newMonthlyGross, letter.currency),
        letter.compensation.previousMonthlyGross
          ? pdfMoney(letter.compensation.newMonthlyGross - letter.compensation.previousMonthlyGross, letter.currency)
          : '—',
      ],
    ],
  });

  // Revised Component Schedule
  y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 70) + 16;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text('Annexure A — Revised Monthly & Annual Compensation Breakdown', margin, y);

  autoTable(pdf, {
    startY: y + 8,
    margin: { left: margin, right: margin },
    theme: 'striped',
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 5 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
    head: [['Component', 'Monthly Amount', 'Annualized Amount']],
    body: [
      ...letter.compensation.components.map(c => [
        c.name,
        pdfMoney(c.monthlyAmount, letter.currency),
        pdfMoney(c.annualAmount, letter.currency),
      ]),
      ['Total Gross Salary', pdfMoney(letter.compensation.newMonthlyGross, letter.currency), pdfMoney(letter.compensation.newMonthlyGross * 12, letter.currency)],
      ['Total Annual CTC (Incl. Employer Statutory)', pdfMoney(Math.round(letter.compensation.newAnnualCtc / 12), letter.currency), pdfMoney(letter.compensation.newAnnualCtc, letter.currency)],
    ],
  });

  y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 120) + 22;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  const closing = 'All other terms and conditions of your employment remain unchanged. Statutory deductions (PF, ESI, PT, and TDS) will apply as per prevailing company policy and statutory regulations. Please keep this letter strictly confidential.';
  pdf.text(pdf.splitTextToSize(closing, pageW - margin * 2), margin, y);

  y += 54;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(`For ${letter.company.name}`, margin, y);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text('Authorized Signatory — People & Compensation', margin, y + 28);
  pdf.text(`Digitally issued on ${pdfDate(letter.issuedOn)} · Ref ${letter.referenceNo}`, margin, y + 42);

  return new Uint8Array(pdf.output('arraybuffer'));
}

export async function downloadRevisionLetterPdf(letter: RevisionLetterPayload,logoDataUrl?:string|null): Promise<void> {
  const bytes = await buildRevisionLetterPdfBytes(letter,logoDataUrl);
  const safeCode = (letter.employee.employeeNumber || 'emp').replace(/[^a-zA-Z0-9_-]/g, '');
  triggerBlobDownload(
    new Blob([bytes as BlobPart], { type: 'application/pdf' }),
    `Salary-Revision-Letter-${safeCode}-${letter.effectiveFrom}.pdf`
  );
}
