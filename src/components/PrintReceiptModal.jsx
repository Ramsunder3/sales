import React from 'react';
import { X, Printer, Download, MessageSquare, Share2 } from 'lucide-react';
import {
  generateBillPDF,
  shareBillPDFToCustomer,
  resolveEffectiveStall
} from '../utils/pdfGenerator';
import { sendWhatsAppBill } from '../utils/whatsapp';
import { formatDateOnly, formatTimeOnly, getWeekday, toSaleDate } from '../utils/dateUtils';

export default function PrintReceiptModal({ bill, stallInfo, onClose }) {
  if (!bill) return null;

  const createdAt = bill.createdAt || bill.dateTime;
  const saleDate = bill.saleDate || toSaleDate(createdAt);
  const weekday = bill.weekday || getWeekday(saleDate);

  const effective = resolveEffectiveStall(bill, stallInfo);

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPDF = async () => {
    await generateBillPDF(bill, stallInfo);
  };

  const handleWhatsApp = () => {
    sendWhatsAppBill(bill, stallInfo);
  };

  const handleSharePDF = async () => {
    await shareBillPDFToCustomer(bill, stallInfo);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-800/80 border-b border-white/10 flex items-center justify-between">
          <h3 className="text-base font-extrabold text-white flex items-center gap-2 font-heading">
            <div className="p-1.5 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-500/30">
              <Printer className="w-4 h-4" />
            </div>
            <span>Receipt Preview #{bill.billNo}</span>
          </h3>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-700/60 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable Thermal Container */}
        <div className="p-6 overflow-y-auto flex-1 flex justify-center bg-slate-950/90">
          <div
            id="printable-receipt"
            className="bg-white text-black p-5 rounded-lg shadow-2xl w-[280px] font-mono text-xs leading-tight border border-slate-300 relative"
          >
            <div className="text-center font-black text-xs tracking-wide uppercase">
              {effective.stallName}
            </div>
            {effective.eventTitle && (
              <div className="text-center font-bold text-[11px] text-slate-800 uppercase">
                {effective.eventTitle}
              </div>
            )}
            {effective.location && (
              <div className="text-center text-[10px] text-slate-600 mb-2">
                {effective.location}
              </div>
            )}
            <div className="border-b border-dashed border-slate-400 my-2" />

            <div className="flex justify-between">
              <span>
                Bill No: <strong>{bill.billNo}</strong>
              </span>
              <span>{formatDateOnly(saleDate)}</span>
            </div>
            <div className="flex justify-between text-[11px] text-slate-600 mb-1">
              <span>
                {weekday} · {formatTimeOnly(createdAt)}
              </span>
              <span>
                Mode: <strong>{bill.paymentMode}</strong>
              </span>
            </div>

            {bill.customerName && (
              <div className="text-[11px] text-slate-700 mb-1">
                Cust: {bill.customerName} {bill.customerPhone ? `(${bill.customerPhone})` : ''}
              </div>
            )}

            <div className="border-b border-dashed border-slate-400 my-2" />

            {/* Table Header */}
            <div className="grid grid-cols-12 font-bold mb-1 border-b border-slate-300 pb-1">
              <div className="col-span-6">Item</div>
              <div className="col-span-2 text-center">Qty</div>
              <div className="col-span-2 text-right">Rate</div>
              <div className="col-span-2 text-right">Amt</div>
            </div>

            {/* Item Rows */}
            {(bill.items || []).map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 py-0.5 border-b border-slate-100">
                <div className="col-span-6 pr-1 font-semibold">
                  {item.name}{' '}
                  <span className="text-[9px] text-slate-600 font-normal">({item.weight})</span>
                </div>
                <div className="col-span-2 text-center">{item.qty}</div>
                <div className="col-span-2 text-right">₹{item.rate}</div>
                <div className="col-span-2 text-right font-semibold">₹{item.amount}</div>
              </div>
            ))}

            <div className="border-b border-dashed border-slate-400 my-2" />

            {/* Calculations */}
            {(bill.subtotal || bill.grandTotal + (bill.extraDiscount ?? bill.discount ?? 0)) !==
              bill.grandTotal && (
              <>
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal:</span>
                  <span>
                    ₹{bill.subtotal || (bill.items || []).reduce((s, i) => s + i.rate * i.qty, 0)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Discount:</span>
                  <span>
                    -₹
                    {bill.extraDiscount !== undefined
                      ? bill.extraDiscount
                      : bill.discount !== undefined
                      ? bill.discount
                      : (bill.subtotal || 0) - bill.grandTotal}
                  </span>
                </div>
              </>
            )}

            <div className="flex justify-between font-bold text-sm text-emerald-950 mt-1">
              <span>GRAND TOTAL:</span>
              <span>₹{bill.grandTotal}</span>
            </div>

            <div className="border-b border-dashed border-slate-400 my-3" />

            <div className="text-center text-[10px] text-slate-500 italic">
              {effective.footerNote}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-800/90 border-t border-white/10 space-y-2.5">
          <button
            onClick={handleSharePDF}
            className="w-full py-3 px-4 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-teal-400 text-white font-extrabold rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 transition border border-emerald-300/30 text-xs active:scale-[0.98]"
          >
            <Share2 className="w-4 h-4 text-emerald-100" />
            <span>Share PDF Receipt to Customer</span>
          </button>

          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={handleWhatsApp}
              className="py-2.5 px-2 bg-slate-800 hover:bg-slate-700 text-emerald-400 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1.5 border border-slate-700 transition active:scale-95"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>WhatsApp</span>
            </button>
            <button
              onClick={handlePrint}
              className="py-2.5 px-2 bg-teal-600 hover:bg-teal-500 text-white font-bold text-[11px] rounded-xl flex items-center justify-center gap-1.5 shadow-md shadow-teal-900/30 transition active:scale-95"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              onClick={handleDownloadPDF}
              className="py-2.5 px-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-[11px] rounded-xl flex items-center justify-center gap-1.5 border border-slate-700 transition active:scale-95"
            >
              <Download className="w-3.5 h-3.5 text-teal-400" />
              <span>PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
