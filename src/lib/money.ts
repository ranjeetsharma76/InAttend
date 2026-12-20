import {neutralizeCsvCell} from '../../shared/imports/csvUtils.js';
const CURRENCY_LOCALES: Record<string, string> = {
  INR: 'en-IN',
  USD: 'en-US',
  EUR: 'en-IE',
  GBP: 'en-GB',
  AED: 'en-AE',
  SGD: 'en-SG',
};

export function fmtMoney(amount: number | string | null | undefined, currency = 'INR', decimals = 0): string {
  const n = Number(amount || 0);
  const cur = (currency || 'INR').toUpperCase();
  const locale = CURRENCY_LOCALES[cur] || 'en-IN';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: cur,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  } catch {
    return `${cur} ${n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  }
}

export function fmtLakhs(amount: number, currency = 'INR'): string {
  if ((currency || 'INR').toUpperCase() === 'INR' && Math.abs(amount) >= 100000) {
    const l = amount / 100000;
    return `₹${l.toFixed(l >= 100 ? 1 : 2)}L`;
  }
  return fmtMoney(amount, currency, 0);
}

export function periodLabel(period: string): string {
  if (!/^\d{4}-\d{2}$/.test(period || '')) return period || '—';
  const [y, m] = period.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  return (h ? ONES[h] + ' Hundred' : '') + (h && rem ? ' ' : '') + (rem ? twoDigits(rem) : '');
}

/** Converts a non-negative monetary amount into Indian/International words for official payslips. */
export function amountInWords(amount: number, currency = 'INR'): string {
  const whole = Math.floor(Math.max(0, Number(amount) || 0));
  const cur = (currency || 'INR').toUpperCase();
  const unit = cur === 'INR' ? 'Rupees' : cur === 'USD' ? 'Dollars' : cur === 'EUR' ? 'Euros' : cur === 'GBP' ? 'Pounds' : cur;
  if (whole === 0) return `Zero ${unit} Only`;

  if (cur === 'INR') {
    const parts: string[] = [];
    const crores = Math.floor(whole / 10000000);
    const lakhs = Math.floor((whole % 10000000) / 100000);
    const thousands = Math.floor((whole % 100000) / 1000);
    const rest = whole % 1000;
    if (crores) parts.push(`${threeDigits(crores)} Crore`);
    if (lakhs) parts.push(`${twoDigits(lakhs)} Lakh`);
    if (thousands) parts.push(`${twoDigits(thousands)} Thousand`);
    if (rest) parts.push(threeDigits(rest));
    return `${unit} ${parts.join(' ')} Only`;
  }

  const parts: string[] = [];
  const millions = Math.floor(whole / 1000000);
  const thousands = Math.floor((whole % 1000000) / 1000);
  const rest = whole % 1000;
  if (millions) parts.push(`${threeDigits(millions)} Million`);
  if (thousands) parts.push(`${threeDigits(thousands)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `${unit} ${parts.join(' ')} Only`;
}

export function triggerFileDownload(content: string, filename: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function csvSafeCell(value:unknown):string{return neutralizeCsvCell(value);}
