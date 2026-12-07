import { sendWhatsAppBill, isMobileDevice } from './whatsapp';
import { formatDateOnly, formatTimeOnly, getWeekday, toSaleDate } from './dateUtils';

const loadPdfLibs = async () => {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);
  return { jsPDF, autoTable };
};

export const sanitizeFileSlug = (name, fallback = 'KRLConsolidates') => {
  const clean = String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
};

export const resolveEffectiveStall = (bill, stallInfo = {}) => {
  const fromBill = bill?.stallInfo || {};
  const stallName =
    bill?.stallName || fromBill.stallName || stallInfo?.stallName || 'KRL Consolidates';
  const eventTitle =
    fromBill.eventTitle !== undefined ? fromBill.eventTitle : stallInfo?.eventTitle || '';
  const location =
    fromBill.location !== undefined ? fromBill.location : stallInfo?.location || '';
  const footerNote =
    fromBill.footerNote !== undefined
      ? fromBill.footerNote
      : stallInfo?.footerNote || 'Thank you! Visit again.';

  return { stallName, eventTitle, location, footerNote };
};

export const buildBillPDFDoc = async (bill, stallInfo = {}) => {
  const { jsPDF, autoTable } = await loadPdfLibs();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, 200]
  });

  const primaryColor = [15, 118, 110];
  let yPos = 8;

  const effective = resolveEffectiveStall(bill, stallInfo);
  const stallHeading = effective.stallName.toUpperCase();
  const eventTitle = effective.eventTitle;
  const locationLine = effective.location;
  const footerNote = effective.footerNote || 'Thank you! Visit again.';

  const createdAt = bill.createdAt || bill.dateTime;
  const saleDate = bill.saleDate || toSaleDate(createdAt);
  const weekday = bill.weekday || getWeekday(saleDate);

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...primaryColor);
  doc.text(stallHeading, 40, yPos, { align: 'center', maxWidth: 72 });
  yPos += 4.5;

  if (eventTitle) {
    doc.setFontSize(8.5);
    doc.setTextColor(50, 50, 50);
    doc.text(eventTitle, 40, yPos, { align: 'center', maxWidth: 72 });
    yPos += 4;
  }

  if (locationLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(locationLine, 40, yPos, { align: 'center', maxWidth: 72 });
    yPos += 4;
  }

  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.line(4, yPos, 76, yPos);
  yPos += 4;

  // Bill Metadata with explicit Date + Weekday
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Bill No: ${bill.billNo}`, 5, yPos);
  doc.setFont('helvetica', 'normal');
  doc.text(`${formatDateOnly(saleDate)}`, 75, yPos, { align: 'right' });
  yPos += 3.5;

  doc.text(`Day: ${weekday} • ${formatTimeOnly(createdAt)}`, 5, yPos);
  doc.setFont('helvetica', 'bold');
  doc.text(`Mode: ${bill.paymentMode}`, 75, yPos, { align: 'right' });
  yPos += 3.5;

  if (bill.customerName) {
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Cust: ${bill.customerName} ${bill.customerPhone ? `(${bill.customerPhone})` : ''}`,
      5,
      yPos
    );
    yPos += 3.5;
  }

  yPos += 1;

  // Items Table
  const tableData = (bill.items || []).map((item) => [
    `${item.name}\n(${item.weight})`,
    String(item.qty),
    `₹${item.rate}`,
    `₹${item.amount}`
  ]);

  autoTable(doc, {
    startY: yPos,
    margin: { left: 4, right: 4 },
    head: [['Item', 'Qty', 'Rate', 'Amt']],
    body: tableData,
    styles: {
      fontSize: 7,
      cellPadding: 1.2,
      overflow: 'linebreak'
    },
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'left'
    },
    columnStyles: {
      0: { cellWidth: 38 },
      1: { cellWidth: 10, halign: 'center' },
      2: { cellWidth: 12, halign: 'right' },
      3: { cellWidth: 12, halign: 'right' }
    },
    theme: 'plain'
  });

  const finalY = doc.lastAutoTable.finalY + 3;

  doc.line(4, finalY, 76, finalY);
  let summaryY = finalY + 4;

  const calcSubtotal =
    bill.subtotal || (bill.items || []).reduce((sum, i) => sum + i.rate * i.qty, 0);
  const discountAmt =
    bill.extraDiscount !== undefined
      ? bill.extraDiscount
      : bill.discount !== undefined
      ? bill.discount
      : calcSubtotal - bill.grandTotal;

  if (calcSubtotal !== bill.grandTotal) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Subtotal:', 45, summaryY);
    doc.text(`₹${calcSubtotal}`, 74, summaryY, { align: 'right' });
    summaryY += 3.5;

    doc.text('Discount:', 45, summaryY);
    doc.text(`-₹${discountAmt}`, 74, summaryY, { align: 'right' });
    summaryY += 3.5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...primaryColor);
  doc.text('GRAND TOTAL:', 4, summaryY);
  doc.text(`₹${bill.grandTotal}`, 74, summaryY, { align: 'right' });

  summaryY += 5;
  doc.setLineWidth(0.3);
  doc.line(4, summaryY, 76, summaryY);
  summaryY += 4;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(100, 100, 100);
  doc.text(footerNote, 40, summaryY, { align: 'center', maxWidth: 72 });

  return doc;
};

export const generateBillPDF = async (bill, stallInfo) => {
  const effective = resolveEffectiveStall(bill, stallInfo);
  const slug = sanitizeFileSlug(effective.stallName);
  const doc = await buildBillPDFDoc(bill, stallInfo);
  doc.save(`${bill.billNo}_${slug}_Receipt.pdf`);
};

export const shareBillPDFToCustomer = async (bill, stallInfo, customPhone) => {
  const effective = resolveEffectiveStall(bill, stallInfo);
  const slug = sanitizeFileSlug(effective.stallName);
  const doc = await buildBillPDFDoc(bill, stallInfo);
  const pdfBlob = doc.output('blob');
  const fileName = `${bill.billNo}_${slug}_Receipt.pdf`;
  const file = new File([pdfBlob], fileName, { type: 'application/pdf' });

  if (isMobileDevice() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: `${effective.stallName} Bill ${bill.billNo}`,
        text: `Receipt for Bill #${bill.billNo} from ${effective.stallName} (${formatDateOnly(bill.saleDate || bill.createdAt || bill.dateTime)}). Total: ₹${bill.grandTotal}`,
        files: [file]
      });
      return;
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Web Share failed:', err);
      } else {
        return;
      }
    }
  }

  doc.save(fileName);
  sendWhatsAppBill(bill, stallInfo, customPhone);
};

/**
 * Export a tabular Sales History PDF report for a filtered bill range.
 */
export const exportSalesHistoryPDF = async (bills = [], stallInfo = {}, label = 'All Dates') => {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const stallName = stallInfo?.stallName || 'KRL Consolidates';
  const slug = sanitizeFileSlug(stallName);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 118, 110);
  doc.text(`${stallName} — Sales History Report`, 14, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);
  doc.text(
    `Range: ${label} • Generated: ${formatDateOnly(new Date())} (${getWeekday(new Date())})`,
    14,
    20
  );

  const rows = bills.map((b) => {
    const createdAt = b.createdAt || b.dateTime;
    const saleDate = b.saleDate || toSaleDate(createdAt);
    const weekday = b.weekday || getWeekday(saleDate);
    const units = (b.items || []).reduce((s, i) => s + (parseInt(i.qty, 10) || 0), 0);
    return [
      b.billNo,
      b.stallName || stallName,
      saleDate,
      weekday,
      formatTimeOnly(createdAt),
      b.customerName || 'Walk-in',
      b.paymentMode || 'Cash',
      String(units),
      `₹${b.grandTotal}`,
      b.status === 'void' ? 'VOID' : b.isEdited ? 'EDITED' : 'ACTIVE'
    ];
  });

  autoTable(doc, {
    startY: 25,
    head: [['Bill No', 'Stall', 'Date', 'Day', 'Time', 'Customer', 'Mode', 'Units', 'Total', 'Status']],
    body: rows,
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255] }
  });

  doc.save(`${slug}_SalesHistory_${toSaleDate(new Date())}.pdf`);
};
