import {
  Bold,
  CheckCircle2,
  Download,
  FileText,
  List,
  Printer,
  RotateCcw,
  Save,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api';
import { notifyToast } from '../../components/Toast';
import { Dialog, Pill } from '../../components/ui';
import { drawPdfBrandMark,drawPdfCompanyLogo,drawPdfHeaderText } from '../../lib/pdfBrand';
import {useApp} from '../../lib/context';
import {CompanyBrandMark} from '../../components/brand/CompanyBrandMark';
import { shortDate } from '../../lib/time';
import type {
  LetterFormat,
  OffboardingCase,
  SeparationLetterFields,
  SeparationLetterPayload,
} from './types';

function formatTitle(fmt: LetterFormat) {
  if (fmt === 'relieving') return 'RELIEVING LETTER';
  if (fmt === 'experience') return 'EXPERIENCE & SERVICE CERTIFICATE';
  return 'RELIEVING CUM EXPERIENCE LETTER';
}

function humanDate(ymd: string) {
  if (!ymd) return '—';
  return shortDate(ymd);
}

function buildDefaultBody(fmt: LetterFormat, f: SeparationLetterFields): string {
  const co = f.companyName || 'the Company';
  const emp = f.employeeName || 'the Employee';
  const code = f.employeeCode || '—';
  const desig = f.designation || 'Associate';
  const dept = f.department || 'Operations';
  const doj = humanDate(f.dateOfJoining);
  const resig = humanDate(f.resignationDate);
  const lwd = humanDate(f.lastWorkingDay);

  if (fmt === 'relieving') {
    return [
      `This has reference to your resignation dated **${resig}** from the services of **${co}**.`,
      `We confirm that your resignation has been accepted and you are relieved from your duties as **${desig}** (${dept}, Employee Code: **${code}**) at the close of business hours on **${lwd}**. Your date of joining with us was **${doj}**.`,
      `We further confirm that all departmental handover formalities, IT asset returns, and exit clearances have been duly completed, and your Full & Final settlement is being processed as per company policy. There are no pending dues recoverable from you as of your relieving date.`,
      `You are reminded to continue abiding by the confidentiality and non-disclosure obligations entered into during your employment with **${co}**. We thank you for your association and wish you success in all your future endeavors.`,
    ].join('\n\n');
  }

  if (fmt === 'experience') {
    return [
      `This is to certify that **${emp}** (Employee Code: **${code}**) was employed with **${co}** from **${doj}** to **${lwd}**. At the time of separation, ${emp} held the designation of **${desig}** in the **${dept}** department.`,
      `During this tenure, key responsibilities and contributions included:`,
      `- Delivering assigned operational and technical milestones within **${dept}**`,
      `- Collaborating across teams while upholding quality and compliance standards`,
      `- Ensuring structured documentation and seamless handover of active deliverables`,
      `Throughout the period of service, **${emp}**'s conduct, professional integrity, and performance were found to be **satisfactory and commendable**. We wish ${emp} continued growth and success in future professional pursuits.`,
    ].join('\n\n');
  }

  return [
    `This is to certify that **${emp}** (Employee Code: **${code}**) was employed with **${co}** from **${doj}** to **${lwd}**. At the time of separation, ${emp} served as **${desig}** in the **${dept}** department.`,
    `Further to the resignation dated **${resig}**, **${emp}** stands formally relieved from the services of **${co}** effective close of business on **${lwd}**.`,
    `Key responsibilities and tenure highlights:`,
    `- Executed core role deliverables and cross-functional initiatives as **${desig}**`,
    `- Completed formal knowledge transfer, documentation handover, and client transition`,
    `We confirm that all departmental clearances across IT Assets, Access, Finance, Manager KT, and HR Admin have been completed and all company property has been returned in good order. Throughout the tenure with us, **${emp}**'s conduct and performance were found to be **exemplary**. We wish ${emp} every success in all future endeavors.`,
  ].join('\n\n');
}

// Safely renders inline **bold** segments without raw HTML injection
function renderRichInline(line: string): ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function renderRichParagraphs(bodyText: string): ReactNode[] {
  const blocks = bodyText.split(/\n{2,}/);
  return blocks.map((block, bIdx) => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) return null;
    const isList = lines.every(l => l.startsWith('- ') || l.startsWith('• '));
    if (isList) {
      return (
        <ul key={bIdx} className="sep-a4-list">
          {lines.map((l, lIdx) => (
            <li key={lIdx}>{renderRichInline(l.replace(/^[-•]\s+/, ''))}</li>
          ))}
        </ul>
      );
    }
    return (
      <p key={bIdx} className="sep-a4-p">
        {lines.map((l, lIdx) => (
          <Fragment key={lIdx}>
            {lIdx > 0 && <br />}
            {renderRichInline(l)}
          </Fragment>
        ))}
      </p>
    );
  });
}

function uint8ToBase64PdfUrl(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:application/pdf;base64,${btoa(binary)}`;
}

export async function generateSeparationPdfBytes(
  fmt: LetterFormat,
  refNo: string,
  issuedOn: string,
  f: SeparationLetterFields,
  bodyText: string,
  logoDataUrl?:string|null
): Promise<Uint8Array> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable = autoTableMod.default;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 48;
  const maxW = pageW - margin * 2;

  // Company Legal Letterhead Band
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, pageW, 78, 'F');
  pdf.setFillColor(13, 148, 136);
  pdf.rect(0, 76, pageW, 2, 'F');
  const logoWidth=await drawPdfCompanyLogo(pdf,margin,16,logoDataUrl);
  if(!logoWidth)drawPdfBrandMark(pdf, margin, 16, 24);
  const companyX=margin+(logoWidth||24)+10;
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  drawPdfHeaderText(pdf,f.companyName,companyX,32,pageW-margin-companyX-145);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(203, 213, 225);
  const subHeader = [f.companyLegalHeader, f.companyAddress].filter(Boolean).join(' · ');
  if (subHeader) drawPdfHeaderText(pdf,subHeader,companyX,48,pageW-margin-companyX-145);
  if (f.companyContact) drawPdfHeaderText(pdf,f.companyContact,companyX,62,pageW-margin-companyX-145);

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(`Ref: ${refNo}`, pageW - margin, 34, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(203, 213, 225);
  pdf.text(`Date: ${humanDate(issuedOn)}`, pageW - margin, 50, { align: 'right' });

  let y = 108;

  // Title
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13.5);
  pdf.text(formatTitle(fmt), pageW / 2, y, { align: 'center' });
  const titleW = pdf.getTextWidth(formatTitle(fmt));
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(1);
  pdf.line((pageW - titleW) / 2, y + 4, (pageW + titleW) / 2, y + 4);
  y += 28;

  // Addressee
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text('To,', margin, y);
  y += 14;
  pdf.setFont('helvetica', 'bold');
  pdf.text(`${f.employeeName} (${f.employeeCode})`, margin, y);
  y += 14;
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(71, 85, 105);
  pdf.text(`${f.designation} · ${f.department}${f.workLocation ? ` · ${f.workLocation}` : ''}`, margin, y);
  y += 20;

  // Indian-standard Service Record Summary Table
  autoTable(pdf, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.5 },
    headStyles: { fillColor: [241, 245, 249], textColor: [30, 41, 59], fontStyle: 'bold' },
    head: [['Employee Code', 'Designation', 'Department', 'Date of Joining', 'Resignation Date', 'Last Working Day']],
    body: [[
      f.employeeCode,
      f.designation,
      f.department,
      humanDate(f.dateOfJoining),
      humanDate(f.resignationDate),
      humanDate(f.lastWorkingDay),
    ]],
  });

  y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 46) + 22;

  // Body paragraphs
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text('To Whomsoever It May Concern,', margin, y);
  y += 18;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10.2);

  const blocks = bodyText.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const isList = lines.every(l => l.startsWith('- ') || l.startsWith('• '));
    if (isList) {
      for (const line of lines) {
        const clean = `•  ${line.replace(/^[-•]\s+/, '').replace(/\*\*/g, '')}`;
        const wrapped = pdf.splitTextToSize(clean, maxW - 14);
        if (y + wrapped.length * 14 > pageH - 120) {
          pdf.addPage();
          y = 54;
        }
        pdf.text(wrapped, margin + 10, y);
        y += wrapped.length * 14 + 3;
      }
      y += 6;
    } else {
      const clean = lines.join(' ').replace(/\*\*/g, '');
      const wrapped = pdf.splitTextToSize(clean, maxW);
      if (y + wrapped.length * 14.5 > pageH - 120) {
        pdf.addPage();
        y = 54;
      }
      pdf.text(wrapped, margin, y);
      y += wrapped.length * 14.5 + 10;
    }
  }

  // Authorized Signatory Block
  y = Math.max(y + 18, pageH - 148);
  pdf.setDrawColor(203, 213, 225);
  pdf.line(margin, y, pageW - margin, y);
  y += 20;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`For ${f.companyName}`, margin, y);
  y += 38;
  pdf.setDrawColor(100, 116, 139);
  pdf.line(margin, y, margin + 190, y);
  y += 13;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(f.signatoryName, margin, y);
  y += 12;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(f.signatoryTitle, margin, y);

  pdf.setFontSize(8);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`System-verified HR certificate · ${refNo}`, pageW - margin, y, { align: 'right' });

  return new Uint8Array(pdf.output('arraybuffer'));
}

export function SeparationLetterModal({
  open,
  offboardingCase,
  canWrite,
  onClose,
  onPublished,
}: {
  open: boolean;
  offboardingCase: OffboardingCase | null;
  canWrite: boolean;
  onClose: () => void;
  onPublished: () => Promise<void> | void;
}) {
  const {companyBranding}=useApp();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [payload, setPayload] = useState<SeparationLetterPayload | null>(null);

  const [letterFormat, setLetterFormat] = useState<LetterFormat>('combined');
  const [referenceNo, setReferenceNo] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [fields, setFields] = useState<SeparationLetterFields | null>(null);
  const [bodyText, setBodyText] = useState('');
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [showMetaEditor, setShowMetaEditor] = useState(false);

  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open || !offboardingCase) return;
    let alive = true;
    setLoading(true);
    setErr('');
    setViewMode('edit');
    api<SeparationLetterPayload>(`/offboarding/${offboardingCase.id}/letter`)
      .then(res => {
        if (!alive) return;
        setPayload(res);
        setLetterFormat(res.letterFormat);
        setReferenceNo(res.referenceNo);
        setIssuedOn(res.issuedOn);
        setFields(res.fields);
        setBodyText(res.bodyText || buildDefaultBody(res.letterFormat, res.fields));
      })
      .catch(ex => {
        if (alive) setErr((ex as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [open, offboardingCase?.id]);

  function handleFormatChange(nextFmt: LetterFormat) {
    setLetterFormat(nextFmt);
    if (!fields) return;
    setBodyText(buildDefaultBody(nextFmt, fields));
    setReferenceNo(prev => {
      const codePrefix = prev.split('/')[0] || 'HR';
      const yr = (fields.lastWorkingDay || issuedOn || '').slice(0, 4) || new Date().getUTCFullYear();
      const tag = nextFmt === 'relieving' ? 'REL' : nextFmt === 'experience' ? 'EXP' : 'REL-EXP';
      return `${codePrefix}/${tag}/${yr}/${fields.employeeCode}`;
    });
  }

  function applyBoldToSelection() {
    const el = editorRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const selected = bodyText.slice(start, end) || 'key highlight';
    const next = `${bodyText.slice(0, start)}**${selected}**${bodyText.slice(end)}`;
    setBodyText(next);
  }

  function insertBulletLine() {
    const el = editorRef.current;
    if (!el) return;
    const start = el.selectionStart ?? bodyText.length;
    const before = bodyText.slice(0, start);
    const prefix = before.endsWith('\n') || !before ? '- ' : '\n- ';
    const next = `${before}${prefix}${bodyText.slice(start)}`;
    setBodyText(next);
  }

  async function handleSaveDraft() {
    if (!offboardingCase || !fields) return;
    setSaving(true);
    setErr('');
    try {
      const saved = await api<SeparationLetterPayload>(`/offboarding/${offboardingCase.id}/letter`, {
        method: 'PUT',
        body: JSON.stringify({
          letterFormat,
          referenceNo: referenceNo.trim(),
          issuedOn,
          fields,
          bodyText,
        }),
      });
      setPayload(saved);
      notifyToast('Experience & Relieving letter draft saved.', 'ok');
      await onPublished();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadPdf() {
    if (!fields) return;
    try {
      const bytes = await generateSeparationPdfBytes(letterFormat, referenceNo, issuedOn, fields, bodyText,companyBranding?.logoDataUrl);
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeCode = fields.employeeCode.replace(/[^A-Za-z0-9._-]/g, '_');
      const namePrefix =
        letterFormat === 'relieving'
          ? 'Relieving-Letter'
          : letterFormat === 'experience'
            ? 'Experience-Certificate'
            : 'Relieving-Experience-Letter';
      a.href = url;
      a.download = `${namePrefix}-${safeCode}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (ex) {
      setErr((ex as Error).message || 'Could not generate PDF.');
    }
  }

  async function handlePublishPortal() {
    if (!offboardingCase || !fields) return;
    setSaving(true);
    setErr('');
    try {
      const bytes = await generateSeparationPdfBytes(letterFormat, referenceNo, issuedOn, fields, bodyText,companyBranding?.logoDataUrl);
      const pdfData = uint8ToBase64PdfUrl(bytes);
      const res = await api<SeparationLetterPayload>(`/offboarding/${offboardingCase.id}/letter/publish`, {
        method: 'POST',
        body: JSON.stringify({
          letterFormat,
          referenceNo: referenceNo.trim(),
          issuedOn,
          fields,
          bodyText,
          pdfData,
        }),
      });
      setPayload(res);
      notifyToast(`${formatTitle(letterFormat)} published to ${fields.employeeName}'s Documents & Letters portal.`, 'ok');
      await onPublished();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      wide
      open={open}
      onClose={onClose}
      title="Indian-Standard Experience & Relieving Letter"
      sub={fields ? `${fields.employeeName} (${fields.employeeCode}) · Ref ${referenceNo}` : 'Loading separation record…'}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>Close</button>
          {fields && (
            <>
              <button type="button" className="button" onClick={() => window.print()}>
                <Printer size={14} /> Print A4
              </button>
              <button type="button" className="button" onClick={() => void handleDownloadPdf()}>
                <Download size={14} /> Export A4 PDF
              </button>
              {canWrite && (
                <>
                  <button type="button" className="button" disabled={saving} onClick={() => void handleSaveDraft()}>
                    <Save size={14} /> {saving ? 'Saving…' : 'Save Draft'}
                  </button>
                  <button type="button" className="button primary" disabled={saving} onClick={() => void handlePublishPortal()}>
                    <Send size={14} /> {payload?.publishedDocId ? 'Re-Publish to Employee Portal' : 'Publish to Employee Portal'}
                  </button>
                </>
              )}
            </>
          )}
        </>
      }
    >
      {loading && <div className="muted" style={{ padding: 20 }}>Loading company &amp; employee separation details…</div>}
      {err && <div className="alert error" role="alert">{err}</div>}

      {fields && !loading && (
        <div className="stack" style={{ gap: 12 }}>
          {payload?.publishedDocId && (
            <div className="alert" role="status" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 size={15} />
              <span>
                Published to Employee Portal ({payload.publishedAt ? `on ${shortDate(payload.publishedAt.slice(0, 10))}` : 'Verified'} · Ref <span className="mono">{payload.referenceNo}</span>).
              </span>
            </div>
          )}

          {/* Top Controls: Format Selector + Metadata Toggle + Preview Mode */}
          <div className="sep-toolbar">
            <div className="seg-filter" role="tablist" aria-label="Letter format">
              {([
                ['combined', 'Combined Relieving & Experience'],
                ['relieving', 'Relieving Letter Only'],
                ['experience', 'Experience Certificate Only'],
              ] as const).map(([fmtId, fmtLabel]) => (
                <button
                  key={fmtId}
                  type="button"
                  role="tab"
                  aria-selected={letterFormat === fmtId}
                  className={letterFormat === fmtId ? 'active' : ''}
                  onClick={() => handleFormatChange(fmtId)}
                >
                  {fmtLabel}
                </button>
              ))}
            </div>

            <div className="inline-actions">
              <button
                type="button"
                className={`button sm${showMetaEditor ? ' primary' : ''}`}
                onClick={() => setShowMetaEditor(v => !v)}
              >
                <SlidersHorizontal size={13} /> {showMetaEditor ? 'Hide Fields' : 'Edit Header & Dates'}
              </button>
              <button
                type="button"
                className="button sm"
                onClick={() => setBodyText(buildDefaultBody(letterFormat, fields))}
                title="Reset letter text to template for this format"
              >
                <RotateCcw size={13} /> Reset Template
              </button>
            </div>
          </div>

          {/* Collapsible Indian-Standard Corporate Fields Editor */}
          {showMetaEditor && (
            <div className="sep-fields-drawer">
              <div className="sub-grid-3">
                <label style={{ marginBottom: 0 }}>Company Legal Name
                  <input value={fields.companyName} onChange={e => setFields({ ...fields, companyName: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>CIN / Registration Header
                  <input value={fields.companyLegalHeader} onChange={e => setFields({ ...fields, companyLegalHeader: e.target.value })} placeholder="CIN / Reg. No." />
                </label>
                <label style={{ marginBottom: 0 }}>Reference Number
                  <input value={referenceNo} onChange={e => setReferenceNo(e.target.value)} className="mono" />
                </label>
                <label style={{ marginBottom: 0 }}>Issue Date
                  <input type="date" value={issuedOn} onChange={e => setIssuedOn(e.target.value)} />
                </label>
                <label style={{ marginBottom: 0 }}>Employee Name
                  <input value={fields.employeeName} onChange={e => setFields({ ...fields, employeeName: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Employee Code
                  <input value={fields.employeeCode} onChange={e => setFields({ ...fields, employeeCode: e.target.value })} className="mono" />
                </label>
                <label style={{ marginBottom: 0 }}>Designation
                  <input value={fields.designation} onChange={e => setFields({ ...fields, designation: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Department
                  <input value={fields.department} onChange={e => setFields({ ...fields, department: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Work Location
                  <input value={fields.workLocation} onChange={e => setFields({ ...fields, workLocation: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Date of Joining
                  <input type="date" value={fields.dateOfJoining} onChange={e => setFields({ ...fields, dateOfJoining: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Resignation Date
                  <input type="date" value={fields.resignationDate} onChange={e => setFields({ ...fields, resignationDate: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Last Working Day
                  <input type="date" value={fields.lastWorkingDay} onChange={e => setFields({ ...fields, lastWorkingDay: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0 }}>Authorized Signatory Name
                  <input value={fields.signatoryName} onChange={e => setFields({ ...fields, signatoryName: e.target.value })} />
                </label>
                <label style={{ marginBottom: 0, gridColumn: 'span 2' }}>Signatory Title / Company Line
                  <input value={fields.signatoryTitle} onChange={e => setFields({ ...fields, signatoryTitle: e.target.value })} />
                </label>
              </div>
            </div>
          )}

          {/* Split / Toggle Rich-Text Editor + Live A4 Sheet Preview */}
          <div className="sep-editor-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className={`button sm${viewMode === 'edit' ? ' primary' : ''}`}
                onClick={() => setViewMode('edit')}
              >
                <FileText size={13} /> Edit &amp; Live A4 Split
              </button>
              <button
                type="button"
                className={`button sm${viewMode === 'preview' ? ' primary' : ''}`}
                onClick={() => setViewMode('preview')}
              >
                Full A4 Preview
              </button>
            </div>
            {viewMode === 'edit' && canWrite && (
              <div className="inline-actions">
                <button type="button" className="button sm" onClick={applyBoldToSelection} title="Bold selected text (**bold**)">
                  <Bold size={12} /> Bold
                </button>
                <button type="button" className="button sm" onClick={insertBulletLine} title="Insert bullet point">
                  <List size={12} /> Bullet Point
                </button>
              </div>
            )}
          </div>

          <div className={`sep-workspace${viewMode === 'preview' ? ' is-preview-only' : ''}`}>
            {viewMode === 'edit' && (
              <div className="sep-text-pane">
                <label style={{ marginBottom: 4 }}>
                  Editable Letter Wording &amp; Role Attestation (supports <code>**bold**</code> and <code>- bullet</code> lines)
                </label>
                <textarea
                  ref={editorRef}
                  value={bodyText}
                  onChange={e => setBodyText(e.target.value)}
                  readOnly={!canWrite}
                  className="sep-rich-textarea"
                  rows={16}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                  <span className="muted" style={{ fontSize: 11 }}>
                    Updates live in the A4 print/PDF sheet on the right.
                  </span>
                  <Pill tone={fields.clearanceConfirmed ? 'ok' : 'warn'}>
                    {fields.clearanceConfirmed ? 'All Clearances Verified' : 'Clearance In Progress'}
                  </Pill>
                </div>
              </div>
            )}

            {/* Printable A4 Sheet */}
            <div className="sep-a4-scroll">
              <article className="sep-a4-sheet" aria-label="A4 separation letter preview">
                <header className="sep-a4-header">
                  <div className="doc-letter-brand">
                    {companyBranding?.logoDataUrl&&<CompanyBrandMark companyName={fields.companyName} logoDataUrl={companyBranding.logoDataUrl} variant="doc"/>}
                    <div className="doc-letter-brand-copy">
                    <h2 className="sep-a4-company">{fields.companyName}</h2>
                    {fields.companyLegalHeader && <div className="sep-a4-legal">{fields.companyLegalHeader}</div>}
                    {fields.companyAddress && <div className="sep-a4-sub">{fields.companyAddress}</div>}
                    {fields.companyContact && <div className="sep-a4-sub">{fields.companyContact}</div>}
                    </div>
                  </div>
                  <div className="sep-a4-ref">
                    <div className="mono"><strong>Ref:</strong> {referenceNo}</div>
                    <div className="mono"><strong>Date:</strong> {humanDate(issuedOn)}</div>
                  </div>
                </header>

                <h3 className="sep-a4-title">{formatTitle(letterFormat)}</h3>

                <div className="sep-a4-to">
                  <div>To,</div>
                  <strong>{fields.employeeName}</strong> (Employee Code: <span className="mono">{fields.employeeCode}</span>)
                  <div>{fields.designation} · {fields.department}{fields.workLocation ? ` · ${fields.workLocation}` : ''}</div>
                </div>

                <table className="sep-a4-meta-table">
                  <tbody>
                    <tr>
                      <th>Employee Code</th>
                      <td className="mono">{fields.employeeCode}</td>
                      <th>Date of Joining</th>
                      <td className="mono">{humanDate(fields.dateOfJoining)}</td>
                    </tr>
                    <tr>
                      <th>Designation</th>
                      <td>{fields.designation}</td>
                      <th>Resignation Date</th>
                      <td className="mono">{humanDate(fields.resignationDate)}</td>
                    </tr>
                    <tr>
                      <th>Department</th>
                      <td>{fields.department}</td>
                      <th>Last Working Day</th>
                      <td className="mono">{humanDate(fields.lastWorkingDay)}</td>
                    </tr>
                  </tbody>
                </table>

                <div className="sep-a4-salutation">To Whomsoever It May Concern,</div>

                <div className="sep-a4-body">{renderRichParagraphs(bodyText)}</div>

                <footer className="sep-a4-footer">
                  <div>
                    <div className="sep-a4-for">For {fields.companyName}</div>
                    <div className="sep-a4-sig-line">
                      <strong>{fields.signatoryName}</strong>
                      <span>{fields.signatoryTitle}</span>
                    </div>
                  </div>
                  <div className="sep-a4-stamp mono">
                    Ref {referenceNo}
                  </div>
                </footer>
              </article>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
