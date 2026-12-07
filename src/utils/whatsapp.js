import { formatDateOnly, formatTimeOnly, getWeekday, toSaleDate } from './dateUtils';

export const formatWhatsAppPhone = (phone) => {
  if (!phone) return '';
  const cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 10) {
    return `91${cleaned}`;
  }
  return cleaned;
};

export const generateWhatsAppBillMessage = (bill, stallInfo = {}) => {
  const createdAt = bill.createdAt || bill.dateTime;
  const saleDate = bill.saleDate || toSaleDate(createdAt);
  const weekday = bill.weekday || getWeekday(saleDate);
  const dateStr = `${formatDateOnly(saleDate)} (${weekday})`;
  const timeStr = formatTimeOnly(createdAt);

  const fromBill = bill?.stallInfo || {};
  const stallHeading = (
    bill?.stallName ||
    fromBill.stallName ||
    stallInfo?.stallName ||
    'KRL Consolidates'
  ).toUpperCase();
  const eventHeading =
    fromBill.eventTitle !== undefined ? fromBill.eventTitle : stallInfo?.eventTitle || '';
  const venueHeading =
    fromBill.location !== undefined ? fromBill.location : stallInfo?.location || '';
  const footerNote =
    fromBill.footerNote !== undefined
      ? fromBill.footerNote
      : stallInfo?.footerNote || 'Thank you! Visit again.';

  let text = eventHeading
    ? `🧾 *${stallHeading} - ${eventHeading.toUpperCase()}*\n`
    : `🧾 *${stallHeading}*\n`;
  if (venueHeading) {
    text += `📍 *${venueHeading}*\n`;
  }
  text += `*Stall Sales Receipt*\n`;
  text += `------------------------------------\n`;
  text += `*Bill No:* ${bill.billNo}\n`;
  text += `*Date:* ${dateStr} · ${timeStr}\n`;
  text += `*Payment Mode:* ${bill.paymentMode}\n`;

  if (bill.customerName) {
    text += `*Customer:* ${bill.customerName}\n`;
  }

  text += `------------------------------------\n`;
  text += `*ITEMS PURCHASED:*\n`;

  (bill.items || []).forEach((item) => {
    text += `• ${item.name} (${item.weight}) x${item.qty} = ₹${item.amount}\n`;
  });

  text += `------------------------------------\n`;

  if (bill.subtotal && bill.subtotal !== bill.grandTotal) {
    text += `Subtotal: ₹${bill.subtotal}\n`;
    text += `Discount: -₹${bill.subtotal - bill.grandTotal}\n`;
  }

  text += `*GRAND TOTAL: ₹${bill.grandTotal}*\n`;
  text += `------------------------------------\n`;
  text += `${footerNote || 'Thank you! Visit again.'} 🙏`;

  return text;
};

export const isMobileDevice = () => {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent || navigator.vendor || window.opera
  );
};

export const sendWhatsAppBill = (bill, stallInfo, customPhone) => {
  const rawPhone = customPhone || bill.customerPhone;
  const formattedPhone = formatWhatsAppPhone(rawPhone);
  const message = generateWhatsAppBillMessage(bill, stallInfo);
  const encodedText = encodeURIComponent(message);

  let url = '';
  if (isMobileDevice()) {
    url = formattedPhone
      ? `https://api.whatsapp.com/send?phone=${formattedPhone}&text=${encodedText}`
      : `https://api.whatsapp.com/send?text=${encodedText}`;
  } else {
    url = formattedPhone
      ? `https://web.whatsapp.com/send?phone=${formattedPhone}&text=${encodedText}`
      : `https://web.whatsapp.com/send?text=${encodedText}`;
  }

  window.open(url, '_blank');
};
