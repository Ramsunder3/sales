import React, { useState, useMemo, useRef } from 'react';
import {
  Search,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  AlertCircle,
  CreditCard,
  Banknote,
  QrCode,
  FileText,
  Printer,
  X,
  Edit3,
  MessageSquare,
  Share2,
  Flame,
  CheckCircle2,
  PackagePlus,
  Tag,
  RotateCcw
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { CATEGORIES } from '../data/seedData';
import { generateBillPDF, shareBillPDFToCustomer } from '../utils/pdfGenerator';
import { sendWhatsAppBill } from '../utils/whatsapp';
import { getDynamicCategories } from '../utils/stockMath';
import PrintReceiptModal from './PrintReceiptModal';

export default function BillingScreen({
  products = [],
  onAddProduct,
  onDeleteProduct,
  bills = [],
  onCompleteSale,
  currentBillNo,
  stallInfo,
  onNavigateToAdmin,
  onNavigateToItemSales
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [stockQuickFilter, setStockQuickFilter] = useState('all'); // 'all' | 'low' | 'out'
  const [allowOversell, setAllowOversell] = useState(false);
  const [cart, setCart] = useState([]);

  // Checkout details
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [discount, setDiscount] = useState(0);
  const [customGrandTotal, setCustomGrandTotal] = useState('');
  const [cashGiven, setCashGiven] = useState('');
  const [showPrintModal, setShowPrintModal] = useState(null);
  const [stockWarning, setStockWarning] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Undo cart item removal toast
  const [undoItem, setUndoItem] = useState(null);
  const undoTimerRef = useRef(null);

  // Delete product from catalog state
  const [productToDelete, setProductToDelete] = useState(null);

  // Add new product state
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [addItemSuccessMsg, setAddItemSuccessMsg] = useState('');
  const [newProdForm, setNewProdForm] = useState({
    name: '',
    brand: 'Ponkathir',
    customBrand: '',
    weight: '500GM',
    mrp: '',
    openingQty: '50',
    addToCartImmediately: true
  });

  const dynamicCategories = useMemo(
    () => getDynamicCategories(products, CATEGORIES),
    [products]
  );

  const handleDeleteProductFromCatalog = async (productId) => {
    const target = products.find((p) => p.id === productId);
    if (onDeleteProduct) {
      await onDeleteProduct(productId);
    }
    setCart((prev) => prev.filter((item) => item.id !== productId));
    setAddItemSuccessMsg(`Stock item "${target?.name || ''}" deleted from catalog.`);
    setTimeout(() => setAddItemSuccessMsg(''), 4000);
  };

  const handleOpenAddModal = (prefillName = '') => {
    setNewProdForm({
      name: prefillName || searchQuery || '',
      brand: selectedCategory !== 'All' ? selectedCategory : 'Ponkathir',
      customBrand: '',
      weight: '500GM',
      mrp: '',
      openingQty: '50',
      addToCartImmediately: true
    });
    setShowAddProductModal(true);
  };

  const handleSaveNewProduct = async (e) => {
    e.preventDefault();
    if (!newProdForm.name.trim()) return;

    const brandName =
      newProdForm.brand === 'CUSTOM'
        ? newProdForm.customBrand.trim() || 'Other'
        : newProdForm.brand;

    const initialQty = Math.max(0, parseInt(newProdForm.openingQty, 10) || 0);
    const mrpVal = Math.max(0, parseFloat(newProdForm.mrp) || 0);

    let createdProduct = null;
    if (onAddProduct) {
      createdProduct = await onAddProduct({
        name: newProdForm.name.trim().toUpperCase(),
        brand: brandName,
        weight: newProdForm.weight.trim().toUpperCase() || '1PC',
        mrp: mrpVal,
        openingQty: initialQty
      });
    }

    if (createdProduct && newProdForm.addToCartImmediately) {
      setCart((prev) => [
        ...prev,
        {
          id: createdProduct.id,
          srNo: createdProduct.srNo,
          name: createdProduct.name,
          weight: createdProduct.weight,
          brand: createdProduct.brand,
          mrp: createdProduct.mrp,
          qty: 1,
          availableStock: createdProduct.currentStock
        }
      ]);
    }

    setShowAddProductModal(false);
    setAddItemSuccessMsg(
      `Item "${createdProduct?.name || newProdForm.name}" added to catalog successfully!`
    );
    setTimeout(() => setAddItemSuccessMsg(''), 4000);
  };

  // Filter products based on search, category, and stock status
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchesCategory = selectedCategory === 'All' || p.brand === selectedCategory;
      const matchesStock =
        stockQuickFilter === 'all'
          ? true
          : stockQuickFilter === 'low'
          ? p.currentStock > 0 && p.currentStock <= 5
          : p.currentStock <= 0;

      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.weight.toLowerCase().includes(q) ||
        String(p.srNo) === q;

      return matchesCategory && matchesStock && matchesSearch;
    });
  }, [products, searchQuery, selectedCategory, stockQuickFilter]);

  // Live sold items map computed by analyzing non-void bills
  const liveItemSalesMap = useMemo(() => {
    const map = {};
    (bills || []).forEach((bill) => {
      if (bill.status === 'void' || !bill.items) return;
      bill.items.forEach((item) => {
        const idKey = item.productId;
        const nameWeightKey = `${(item.name || '').trim().toUpperCase()}-${(item.weight || '')
          .trim()
          .toUpperCase()}`;
        const qty = parseInt(item.qty, 10) || 0;
        if (idKey) map[idKey] = (map[idKey] || 0) + qty;
        if (nameWeightKey) map[nameWeightKey] = (map[nameWeightKey] || 0) + qty;
      });
    });
    return map;
  }, [bills]);

  const getItemSoldQty = (product) => {
    const idKey = product.id;
    const nameWeightKey = `${(product.name || '').trim().toUpperCase()}-${(product.weight || '')
      .trim()
      .toUpperCase()}`;
    const fromBills = liveItemSalesMap[idKey] || 0 || liveItemSalesMap[nameWeightKey] || 0;
    return fromBills + (product.alreadySoldYesterday || 0);
  };

  const pendingSetupCount = useMemo(
    () => products.filter((p) => p.needsQtySetup || p.needsPriceSetup).length,
    [products]
  );

  // Cart calculations
  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.mrp * item.qty, 0),
    [cart]
  );

  const { grandTotal, totalDiscount, roundOffAmount, isCustomOverride, customExceedsSubtotal } =
    useMemo(() => {
      if (customGrandTotal !== '' && !Number.isNaN(parseFloat(customGrandTotal))) {
        const overrideVal = Math.max(0, parseFloat(customGrandTotal));
        return {
          grandTotal: overrideVal,
          totalDiscount: Math.max(0, subtotal - overrideVal),
          roundOffAmount: 0,
          isCustomOverride: true,
          customExceedsSubtotal: overrideVal > subtotal
        };
      }

      const manualDisc = Math.max(0, parseFloat(discount) || 0);
      const afterManual = Math.max(0, subtotal - manualDisc);

      return {
        grandTotal: afterManual,
        totalDiscount: Math.min(subtotal, manualDisc),
        roundOffAmount: 0,
        isCustomOverride: false,
        customExceedsSubtotal: false
      };
    }, [subtotal, discount, customGrandTotal]);

  const changeToReturn = useMemo(() => {
    const given = parseFloat(cashGiven) || 0;
    return Math.max(0, given - grandTotal);
  }, [cashGiven, grandTotal]);

  const cashShortfall =
    paymentMode === 'Cash' &&
    cashGiven !== '' &&
    !Number.isNaN(parseFloat(cashGiven)) &&
    parseFloat(cashGiven) < grandTotal;

  // Remove item from cart (with Undo toast)
  const handleRemoveItem = (productId) => {
    setCart((prevCart) => {
      const target = prevCart.find((item) => item.id === productId);
      if (target) {
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        setUndoItem(target);
        undoTimerRef.current = setTimeout(() => setUndoItem(null), 5000);
      }
      return prevCart.filter((item) => item.id !== productId);
    });
  };

  const handleUndoRemove = () => {
    if (!undoItem) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    const restored = undoItem;
    setUndoItem(null);
    setCart((prev) => {
      if (prev.some((i) => i.id === restored.id)) return prev;
      return [...prev, restored];
    });
  };

  // Add item to cart
  const handleAddToCart = (product) => {
    if (product.currentStock <= 0 && !allowOversell) {
      setStockWarning(
        `"${product.name}" is currently OUT OF STOCK! Update stock in Admin or enable Oversell.`
      );
      return;
    }

    setCart((prevCart) => {
      const existing = prevCart.find((item) => item.id === product.id);
      if (existing) {
        if (!allowOversell && existing.qty + 1 > product.currentStock) {
          setStockWarning(
            `Cannot add more than available stock (${product.currentStock} remaining).`
          );
          return prevCart;
        }
        return prevCart.map((item) =>
          item.id === product.id ? { ...item, qty: item.qty + 1 } : item
        );
      }
      return [
        ...prevCart,
        {
          id: product.id,
          srNo: product.srNo,
          name: product.name,
          weight: product.weight,
          brand: product.brand,
          mrp: product.mrp,
          qty: 1,
          availableStock: product.currentStock
        }
      ];
    });
  };

  // Update item quantity in cart
  const handleUpdateQty = (productId, delta) => {
    setCart((prevCart) =>
      prevCart
        .map((item) => {
          if (item.id === productId) {
            const newQty = item.qty + delta;
            if (newQty <= 0) return null;
            if (!allowOversell && newQty > item.availableStock) {
              setStockWarning(`Only ${item.availableStock} units available in stock!`);
              return item;
            }
            return { ...item, qty: newQty };
          }
          return item;
        })
        .filter(Boolean)
    );
  };

  const handleSetExactQty = (productId, value) => {
    const qty = parseInt(value, 10);
    if (Number.isNaN(qty) || qty <= 0) {
      handleRemoveItem(productId);
      return;
    }

    setCart((prevCart) =>
      prevCart.map((item) => {
        if (item.id === productId) {
          if (!allowOversell && qty > item.availableStock) {
            setStockWarning(`Only ${item.availableStock} units available!`);
            return { ...item, qty: Math.max(1, item.availableStock) };
          }
          return { ...item, qty };
        }
        return item;
      })
    );
  };

  const handleUpdateItemRate = (productId, value) => {
    const rate = parseFloat(value);
    const safeRate = Number.isNaN(rate) || rate < 0 ? 0 : rate;
    setCart((prevCart) =>
      prevCart.map((item) => (item.id === productId ? { ...item, mrp: safeRate } : item))
    );
  };

  const handleClearCart = () => {
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setDiscount(0);
    setCustomGrandTotal('');
    setCashGiven('');
  };

  // Complete Sale execution
  const processSale = async (actionType = 'download') => {
    if (cart.length === 0 || isProcessing) return;

    if (cashShortfall) {
      setStockWarning(
        `Cash received (₹${cashGiven}) is less than Grand Total (₹${grandTotal}).`
      );
      return;
    }

    const hasNegative = cart.some((item) => item.qty <= 0 || item.mrp < 0);
    if (hasNegative) {
      setStockWarning('Cart contains an invalid quantity or negative rate.');
      return;
    }

    setIsProcessing(true);
    try {
      const billPayload = {
        billNo: currentBillNo,
        createdAt: new Date().toISOString(),
        stallName: stallInfo?.stallName || 'KRL Consolidates',
        stallInfo,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        paymentMode,
        subtotal,
        extraDiscount: totalDiscount,
        customTotal: isCustomOverride ? grandTotal : null,
        roundOffAmount,
        grandTotal,
        cashReceived: paymentMode === 'Cash' ? parseFloat(cashGiven) || undefined : undefined,
        changeReturned: paymentMode === 'Cash' ? changeToReturn : undefined,
        status: 'active',
        items: cart.map((item) => ({
          productId: item.id,
          name: item.name,
          brand: item.brand,
          weight: item.weight,
          qty: item.qty,
          rate: item.mrp,
          amount: item.mrp * item.qty
        }))
      };

      const savedBill = await onCompleteSale(billPayload);

      try {
        confetti({
          particleCount: 60,
          spread: 70,
          origin: { y: 0.7 }
        });
      } catch {
        // Ignore confetti errors in headless/test runs
      }

      if (actionType === 'download') {
        await generateBillPDF(savedBill, stallInfo);
      } else if (actionType === 'print') {
        setShowPrintModal(savedBill);
      } else if (actionType === 'whatsapp') {
        sendWhatsAppBill(savedBill, stallInfo, customerPhone);
      } else if (actionType === 'share_pdf') {
        await shareBillPDFToCustomer(savedBill, stallInfo, customerPhone);
      }

      handleClearCart();
    } catch (err) {
      setStockWarning(err?.message || 'Failed to save bill. Please retry.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pb-16 lg:pb-0">
      {/* LEFT COLUMN: Product Catalog & Fast Search (7 cols on Desktop) */}
      <div className="lg:col-span-7 space-y-4">
        {/* Warning Banner if pending Admin Setup items exist */}
        {pendingSetupCount > 0 && (
          <div className="bg-amber-950/60 border border-amber-500/40 rounded-xl p-4 flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-6 h-6 text-amber-400 shrink-0 animate-pulse" />
              <div>
                <div className="text-amber-200 font-semibold text-sm">
                  {pendingSetupCount} Products Need Opening Stock / Price Review
                </div>
                <div className="text-amber-400/80 text-xs">
                  Some items have unconfirmed prices or 0 opening stock.
                </div>
              </div>
            </div>
            <button
              onClick={onNavigateToAdmin}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg transition shrink-0"
            >
              Review Now
            </button>
          </div>
        )}

        {/* Stock / Validation Warning Toast */}
        {stockWarning && (
          <div className="bg-rose-950/90 border border-rose-500 rounded-xl p-4 flex items-center justify-between text-rose-200 text-sm shadow-xl animate-fadeIn">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              <span>{stockWarning}</span>
            </div>
            <button
              onClick={() => setStockWarning(null)}
              className="text-rose-400 hover:text-white p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Undo Cart Removal Toast */}
        {undoItem && (
          <div className="bg-slate-900/95 border border-teal-500/50 rounded-xl p-3.5 flex items-center justify-between text-xs text-slate-200 shadow-lg animate-fadeIn">
            <span>
              Removed <strong>{undoItem.name}</strong> from bill.
            </span>
            <button
              onClick={handleUndoRemove}
              className="px-3 py-1 bg-teal-600 hover:bg-teal-500 text-white font-bold rounded-lg flex items-center gap-1 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
          </div>
        )}

        {/* Item Added Success Toast */}
        {addItemSuccessMsg && (
          <div className="bg-emerald-950/90 border border-emerald-500/50 rounded-xl p-3.5 text-emerald-300 text-xs sm:text-sm flex items-center gap-2.5 shadow-lg animate-fadeIn">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span className="font-semibold">{addItemSuccessMsg}</span>
          </div>
        )}

        {/* Search Bar & Filters */}
        <div className="glass-panel p-4 space-y-3 border-white/10 shadow-xl">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 group">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-teal-400 transition-colors pointer-events-none" />
              <input
                type="text"
                placeholder="Search product by name, brand, weight (e.g. puttu, 500gm)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-10 py-3 bg-slate-900/90 border border-slate-700/80 rounded-xl text-white placeholder-slate-400 focus:outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-500/20 text-sm sm:text-base transition-all shadow-inner"
                autoFocus
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1 rounded-md hover:bg-slate-800 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              onClick={() => handleOpenAddModal(searchQuery)}
              className="px-4 py-3 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white font-bold text-xs sm:text-sm rounded-xl flex items-center gap-1.5 shadow-lg shadow-teal-500/20 transition-all shrink-0 border border-teal-300/30 active:scale-95"
              title="Add a new custom product to catalog"
            >
              <Plus className="w-4 h-4" />
              <span>Add Item</span>
            </button>
          </div>

          {/* Quick Stock Filters & Oversell Guard */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              {[
                { id: 'all', label: 'All Stock' },
                { id: 'low', label: 'Low Stock (1-5)' },
                { id: 'out', label: 'Out of Stock' }
              ].map((sf) => (
                <button
                  key={sf.id}
                  type="button"
                  onClick={() => setStockQuickFilter(sf.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold border transition ${
                    stockQuickFilter === sf.id
                      ? 'bg-slate-700 text-white border-slate-500'
                      : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {sf.label}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allowOversell}
                onChange={(e) => setAllowOversell(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-0"
              />
              <span className={allowOversell ? 'text-amber-300 font-bold' : ''}>
                Allow Oversell
              </span>
            </label>
          </div>

          {/* Dynamic Category Filter Pills & Live Tracker Link */}
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none flex-1">
              {dynamicCategories.map((cat) => {
                const isActive = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all duration-200 ${
                      isActive
                        ? 'bg-gradient-to-r from-teal-500 to-emerald-600 text-white shadow-md shadow-teal-500/30 border border-teal-300/40 scale-105'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white border border-slate-700/60'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {onNavigateToItemSales && (
              <button
                onClick={onNavigateToItemSales}
                className="px-3 py-1.5 bg-gradient-to-r from-amber-500/10 to-amber-600/20 hover:from-amber-500/20 hover:to-amber-600/30 text-amber-300 hover:text-amber-200 border border-amber-500/40 rounded-xl text-xs font-bold whitespace-nowrap transition flex items-center gap-1.5 shrink-0 shadow-sm"
                title="Open Live Item Sales Tracker"
              >
                <Flame className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                <span className="hidden sm:inline">Items Sold</span>
              </button>
            )}
          </div>
        </div>

        {/* Product Catalog Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[620px] overflow-y-auto pr-1">
          {filteredProducts.length === 0 ? (
            <div className="col-span-full glass-panel p-8 text-center text-slate-400 space-y-3 border-dashed border-slate-700">
              <Search className="w-10 h-10 mx-auto opacity-40 text-slate-500" />
              <div>
                <p className="text-base font-bold text-white">
                  No products found {searchQuery ? `matching "${searchQuery}"` : ''}
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Item not in catalog yet? You can create and add it immediately.
                </p>
              </div>
              <button
                onClick={() => handleOpenAddModal(searchQuery)}
                className="px-4 py-2 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white font-bold text-xs rounded-xl inline-flex items-center gap-1.5 shadow-lg shadow-teal-500/20 transition active:scale-95"
              >
                <Plus className="w-4 h-4" />
                <span>Add "{searchQuery || 'New Product'}" to Catalog</span>
              </button>
            </div>
          ) : (
            filteredProducts.map((product) => {
              const isOutOfStock = product.currentStock <= 0;
              const isLowStock = product.currentStock > 0 && product.currentStock <= 5;
              const cartItem = cart.find((i) => i.id === product.id);
              const soldQty = getItemSoldQty(product);

              return (
                <div
                  key={product.id}
                  onClick={() => (!isOutOfStock || allowOversell) && handleAddToCart(product)}
                  className={`p-4 rounded-2xl border transition-all duration-200 cursor-pointer flex flex-col justify-between relative group ${
                    isOutOfStock && !allowOversell
                      ? 'bg-slate-900/40 border-slate-800/80 opacity-60'
                      : cartItem
                      ? 'bg-gradient-to-br from-teal-950/40 to-slate-900/90 border-teal-500/80 shadow-lg shadow-teal-950/40 ring-1 ring-teal-500/40 scale-[1.01]'
                      : isLowStock
                      ? 'bg-slate-900/80 border-amber-500/30 hover:border-amber-400 hover:shadow-lg hover:shadow-amber-950/30 hover:-translate-y-0.5'
                      : 'bg-slate-900/80 border-white/5 hover:border-teal-500/60 hover:shadow-xl hover:shadow-teal-950/30 hover:-translate-y-0.5'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-2 gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono font-bold text-slate-400 bg-slate-950/80 px-2 py-0.5 rounded-md border border-slate-800">
                          #{product.srNo}
                        </span>
                        <span className="text-[11px] font-bold text-teal-300 bg-teal-950/70 border border-teal-700/50 px-2 py-0.5 rounded-md">
                          {product.brand}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {soldQty > 0 ? (
                          <span className="text-[10px] font-bold text-amber-300 bg-amber-950/80 border border-amber-600/60 px-2 py-0.5 rounded-md flex items-center gap-1 shrink-0 shadow-sm">
                            <Flame className="w-3 h-3 text-amber-400" />
                            <span>{soldQty} sold</span>
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500 bg-slate-950/80 border border-slate-800 px-1.5 py-0.5 rounded-md shrink-0">
                            0 sold
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setProductToDelete(product);
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-950/60 rounded-md transition sm:opacity-0 group-hover:opacity-100 focus:opacity-100 opacity-70 border border-transparent hover:border-rose-800/40"
                          title={`Delete "${product.name}" from catalog`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <h4 className="font-bold text-slate-100 text-sm leading-snug line-clamp-2 group-hover:text-teal-200 transition-colors">
                      {product.name}
                    </h4>
                    <div className="text-xs font-semibold text-slate-400 mt-1 flex items-center gap-1">
                      <Tag className="w-3 h-3 text-slate-500" />
                      <span>{product.weight}</span>
                    </div>
                  </div>

                  <div className="mt-3.5 pt-2.5 border-t border-white/5 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Price
                      </div>
                      <div className="text-xl font-black text-emerald-400 font-heading tracking-tight">
                        ₹{product.mrp}
                      </div>
                    </div>

                    <div className="text-right flex flex-col items-end gap-1">
                      {isOutOfStock ? (
                        <span className="badge-red block text-[10px]">OUT OF STOCK</span>
                      ) : isLowStock ? (
                        <span className="badge-amber block text-[10px]">
                          Stock: {product.currentStock} left
                        </span>
                      ) : (
                        <span className="badge-green block text-[10px]">
                          Stock: {product.currentStock}
                        </span>
                      )}

                      {cartItem ? (
                        <div className="flex items-center gap-1 bg-gradient-to-r from-teal-500 to-emerald-600 text-white px-2.5 py-1 rounded-xl text-xs font-bold shadow-md shadow-teal-500/25 border border-teal-300/40 animate-pulse">
                          <span>{cartItem.qty} in bill</span>
                          <Plus className="w-3.5 h-3.5" />
                        </div>
                      ) : (
                        <button
                          disabled={isOutOfStock && !allowOversell}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddToCart(product);
                          }}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 shadow-sm ${
                            isOutOfStock && !allowOversell
                              ? 'bg-slate-800 text-slate-600 cursor-not-allowed border border-slate-700/60'
                              : 'bg-gradient-to-r from-teal-600 to-teal-500 hover:from-teal-500 hover:to-emerald-500 text-white shadow-teal-950/40 active:scale-95 border border-teal-400/30'
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT COLUMN: Live Billing Counter & Cart (5 cols on Desktop) */}
      <div id="billing-cart-panel" className="lg:col-span-5 space-y-4">
        <div className="glass-panel p-5 border-teal-500/40 shadow-2xl flex flex-col min-h-[600px] justify-between relative overflow-hidden">
          <div className="pointer-events-none absolute -top-12 -right-12 w-44 h-44 bg-teal-500/10 rounded-full blur-2xl" />

          <div>
            {/* Header: Bill # */}
            <div className="flex items-center justify-between pb-3.5 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-gradient-to-br from-teal-500/20 to-emerald-500/20 text-teal-300 rounded-xl border border-teal-500/30 shadow-inner">
                  <ShoppingCart className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-white text-base font-heading">Current Bill</h3>
                  <div className="text-xs text-teal-400 font-mono font-bold flex items-center gap-1.5 mt-0.5 flex-wrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-400 animate-pulse" />
                    <span>{currentBillNo}</span>
                    {stallInfo?.stallName && (
                      <span className="font-sans text-[10px] font-semibold text-emerald-300 bg-emerald-950/60 border border-emerald-700/40 px-1.5 py-0.5 rounded">
                        {stallInfo.stallName}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {cart.length > 0 && (
                <button
                  onClick={handleClearCart}
                  className="text-xs text-rose-400 hover:text-rose-300 flex items-center gap-1 px-2.5 py-1.5 bg-rose-950/40 hover:bg-rose-950/70 border border-rose-800/50 rounded-xl transition shadow-sm active:scale-95"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Cart</span>
                </button>
              )}
            </div>

            {/* Cart Items List */}
            <div className="my-3 space-y-2 max-h-[220px] overflow-y-auto pr-1">
              {cart.length === 0 ? (
                <div className="py-12 text-center text-slate-500">
                  <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-slate-900/80 border border-slate-800 flex items-center justify-center text-slate-600">
                    <ShoppingCart className="w-8 h-8 opacity-40 text-slate-400" />
                  </div>
                  <p className="text-sm font-bold text-slate-300">Cart is empty</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Click on any product on the left to add it
                  </p>
                </div>
              ) : (
                cart.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 bg-slate-900/90 border border-white/5 rounded-xl flex items-center justify-between gap-2.5 hover:border-teal-500/30 transition shadow-sm"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-xs text-slate-100 truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                        <span>{item.weight} • ₹</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={item.mrp}
                          onChange={(e) => handleUpdateItemRate(item.id, e.target.value)}
                          className="w-14 bg-slate-950 text-emerald-400 font-bold border border-slate-700/80 rounded px-1 text-center text-xs focus:outline-none focus:border-teal-400"
                          title="Click to edit item rate"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-lg p-0.5">
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(item.id, -1)}
                        className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition active:scale-95"
                      >
                        <Minus className="w-3 h-3" />
                      </button>

                      <input
                        type="number"
                        min="1"
                        max={allowOversell ? undefined : item.availableStock}
                        value={item.qty}
                        onChange={(e) => handleSetExactQty(item.id, e.target.value)}
                        className="w-8 text-center bg-transparent text-white font-extrabold text-xs focus:outline-none"
                      />

                      <button
                        type="button"
                        onClick={() => handleUpdateQty(item.id, 1)}
                        className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition active:scale-95"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="text-right min-w-[55px]">
                      <div className="text-xs font-black text-emerald-400 font-heading">
                        ₹{item.mrp * item.qty}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.id)}
                      className="text-slate-500 hover:text-rose-400 p-1 transition rounded hover:bg-rose-950/30"
                      title="Remove item from bill"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Customer Details & Payment Options */}
            {cart.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-white/10">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Cust. Name (Optional)"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900/90 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-teal-400 transition"
                  />
                  <input
                    type="tel"
                    placeholder="Phone (Optional)"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900/90 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-teal-400 transition"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-300 block mb-1.5 uppercase tracking-wider">
                    Select Payment Mode:
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'Cash', label: 'Cash', sub: 'Exact Price', icon: Banknote },
                      { id: 'UPI', label: 'GPay / UPI', sub: 'Instant QR', icon: QrCode },
                      { id: 'Card', label: 'Card', sub: 'POS Swipe', icon: CreditCard }
                    ].map((mode) => {
                      const IconComponent = mode.icon;
                      const isSelected = paymentMode === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setPaymentMode(mode.id)}
                          className={`py-2 px-1.5 rounded-xl text-xs font-bold flex flex-col items-center justify-center transition-all duration-200 ${
                            isSelected
                              ? 'bg-gradient-to-r from-teal-500 to-emerald-600 text-white shadow-lg shadow-teal-500/25 border border-teal-300/40 scale-[1.02]'
                              : 'bg-slate-900/90 text-slate-400 border border-slate-700/80 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <IconComponent className="w-3.5 h-3.5" />
                            <span>{mode.label}</span>
                          </div>
                          <span
                            className={`text-[9px] font-medium mt-0.5 ${
                              isSelected ? 'text-teal-100' : 'text-slate-500'
                            }`}
                          >
                            {mode.sub}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {paymentMode === 'Cash' && (
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-300">Cash Received:</span>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 text-xs font-bold pointer-events-none">
                          ₹
                        </span>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 500"
                          value={cashGiven}
                          onChange={(e) => setCashGiven(e.target.value)}
                          className={`w-28 text-right pl-7 pr-2.5 py-1.5 bg-slate-950 border rounded-lg text-xs font-extrabold text-white focus:outline-none ${
                            cashShortfall
                              ? 'border-rose-500 focus:border-rose-400'
                              : 'border-slate-700 focus:border-teal-400'
                          }`}
                        />
                      </div>
                    </div>

                    <div className="flex gap-1.5 justify-end flex-wrap">
                      {[grandTotal, 100, 200, 500, 1000].map((val, idx) => (
                        <button
                          key={`${val}-${idx}`}
                          type="button"
                          onClick={() => setCashGiven(val.toString())}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-slate-200 rounded-lg border border-slate-700/80 active:scale-95 transition"
                        >
                          ₹{val}
                        </button>
                      ))}
                    </div>

                    {cashShortfall && (
                      <div className="text-[11px] text-rose-400 font-semibold">
                        Cash received is ₹{grandTotal - parseFloat(cashGiven)} short of Grand Total.
                      </div>
                    )}

                    {parseFloat(cashGiven) > 0 && !cashShortfall && (
                      <div className="flex justify-between items-center text-xs pt-1.5 border-t border-slate-800">
                        <span className="text-slate-400 font-medium">Change to Return:</span>
                        <span
                          className={`font-black text-sm font-heading ${
                            changeToReturn > 0 ? 'text-amber-400' : 'text-slate-400'
                          }`}
                        >
                          ₹{changeToReturn}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Subtotal & Discount Summary */}
                <div className="space-y-1.5 pt-2 border-t border-white/5 text-xs">
                  <div className="flex justify-between text-slate-400">
                    <span>Subtotal:</span>
                    <span className="font-semibold text-slate-200">₹{subtotal}</span>
                  </div>

                  {totalDiscount > 0 && (
                    <div className="flex justify-between text-teal-400 font-semibold">
                      <span>Discount:</span>
                      <span>-₹{totalDiscount}</span>
                    </div>
                  )}

                  <div className="flex justify-between text-slate-400 text-[11px]">
                    <span>Payment Mode:</span>
                    <span className="text-emerald-400 font-semibold">{paymentMode}</span>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1.5 border-t border-white/5">
                    <div className="flex items-center gap-1.5 text-amber-300 font-semibold">
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Custom Total (₹):</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      placeholder="e.g. 250"
                      value={customGrandTotal}
                      onChange={(e) => setCustomGrandTotal(e.target.value)}
                      className="w-24 text-right px-2.5 py-1 bg-amber-950/40 border border-amber-500/50 rounded-lg text-xs text-amber-300 font-bold focus:outline-none focus:border-amber-400 placeholder-slate-500"
                      title="Override exact final bill price"
                    />
                  </div>

                  {customExceedsSubtotal && (
                    <div className="text-[11px] text-amber-300 bg-amber-950/40 border border-amber-700/50 rounded-lg px-2 py-1">
                      Note: Custom total (₹{grandTotal}) is higher than subtotal (₹{subtotal}).
                    </div>
                  )}

                  {!isCustomOverride && (
                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="text-slate-400 font-medium">Extra Discount (₹):</span>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={discount}
                        onChange={(e) => setDiscount(e.target.value)}
                        className="w-20 text-right px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs text-amber-400 font-bold focus:outline-none focus:border-teal-400"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Grand Total & Checkout Actions */}
          {cart.length > 0 && (
            <div className="pt-4 border-t border-white/10 space-y-3">
              <div className="p-3.5 bg-gradient-to-r from-emerald-950/50 to-slate-900/80 border border-emerald-500/30 rounded-2xl flex items-baseline justify-between shadow-inner">
                <div>
                  <div className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Grand Total
                  </div>
                  <div className="text-[11px] text-emerald-400 font-medium">
                    {cart.reduce((sum, i) => sum + i.qty, 0)} items in bill
                  </div>
                </div>
                <div className="text-3xl font-black text-emerald-400 font-heading tracking-tight drop-shadow-sm">
                  ₹{grandTotal}
                </div>
              </div>

              <div className="space-y-2">
                <button
                  disabled={isProcessing}
                  onClick={() => processSale('share_pdf')}
                  className="w-full py-3.5 px-4 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-teal-400 text-white font-extrabold text-sm rounded-xl shadow-lg shadow-emerald-500/30 flex items-center justify-center gap-2 transition-all active:scale-[0.98] border border-emerald-300/40 disabled:opacity-60"
                >
                  <Share2 className="w-4 h-4 text-emerald-100" />
                  <span>
                    Share PDF Receipt to Customer {customerPhone ? `(${customerPhone})` : ''}
                  </span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    disabled={isProcessing}
                    onClick={() => processSale('whatsapp')}
                    className="py-2.5 px-3 bg-slate-800/90 hover:bg-slate-700/90 text-emerald-400 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition border border-slate-700 active:scale-95 disabled:opacity-60"
                  >
                    <MessageSquare className="w-4 h-4 text-emerald-400" />
                    WhatsApp Text
                  </button>

                  <button
                    disabled={isProcessing}
                    onClick={() => processSale('download')}
                    className="py-2.5 px-3 bg-slate-800/90 hover:bg-slate-700/90 text-slate-200 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition border border-slate-700 active:scale-95 disabled:opacity-60"
                  >
                    <FileText className="w-4 h-4 text-teal-400" />
                    Download PDF
                  </button>
                </div>

                <button
                  disabled={isProcessing}
                  onClick={() => processSale('print')}
                  className="w-full py-2.5 px-3 bg-slate-900 hover:bg-slate-800 text-teal-300 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition border border-teal-500/30 hover:border-teal-500/60 active:scale-95 disabled:opacity-60"
                >
                  <Printer className="w-4 h-4 text-teal-400" />
                  Print Thermal Receipt
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Sticky Cart Summary Bar */}
      {cart.length > 0 && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-slate-900/95 border-t border-teal-500/40 backdrop-blur-xl px-4 py-2.5 flex items-center justify-between shadow-2xl">
          <div>
            <div className="text-[11px] text-slate-400">
              {cart.reduce((s, i) => s + i.qty, 0)} items • {currentBillNo}
            </div>
            <div className="text-lg font-black text-emerald-400 font-heading">₹{grandTotal}</div>
          </div>
          <a
            href="#billing-cart-panel"
            className="px-4 py-2 bg-gradient-to-r from-teal-500 to-emerald-600 text-white font-bold text-xs rounded-xl shadow"
          >
            View Cart &amp; Checkout
          </a>
        </div>
      )}

      {/* Printable Receipt Preview Modal */}
      {showPrintModal && (
        <PrintReceiptModal
          bill={showPrintModal}
          stallInfo={stallInfo}
          onClose={() => setShowPrintModal(null)}
        />
      )}

      {/* Add New Product to Catalog Modal */}
      {showAddProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-700 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-teal-500/20 text-teal-400 rounded-xl border border-teal-500/30">
                  <PackagePlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Add New Item to Catalog</h3>
                  <p className="text-xs text-slate-400">
                    Save a new product to inventory and optionally add to current bill.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddProductModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveNewProduct} className="space-y-4">
              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1">
                  Product Description / Item Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. SPECIAL JACKFRUIT HALWA"
                  value={newProdForm.name}
                  onChange={(e) => setNewProdForm({ ...newProdForm, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-teal-500 font-semibold"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs text-slate-300 font-bold block">Brand / Category *</label>
                <select
                  value={newProdForm.brand}
                  onChange={(e) => setNewProdForm({ ...newProdForm, brand: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-teal-500 font-semibold cursor-pointer"
                >
                  {dynamicCategories
                    .filter((c) => c !== 'All')
                    .map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  <option value="CUSTOM">+ Custom Brand Name...</option>
                </select>

                {newProdForm.brand === 'CUSTOM' && (
                  <input
                    type="text"
                    required
                    placeholder="Type custom brand name (e.g. Aachi, MTR, Homemade)..."
                    value={newProdForm.customBrand}
                    onChange={(e) => setNewProdForm({ ...newProdForm, customBrand: e.target.value })}
                    className="w-full px-3.5 py-2 bg-slate-950 border border-teal-500 rounded-xl text-xs text-teal-300 focus:outline-none placeholder-slate-500"
                  />
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300 font-bold">Weight / Unit Pack *</label>
                  <span className="text-[10px] text-slate-400">Click a preset below or type</span>
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g. 500GM, 1KG, 250GM, 1PC"
                  value={newProdForm.weight}
                  onChange={(e) => setNewProdForm({ ...newProdForm, weight: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-teal-500 font-mono font-semibold"
                />
                <div className="flex items-center gap-1.5 flex-wrap mt-2">
                  {['100GM', '200GM', '250GM', '500GM', '1KG', '2KG', '5KG', '1PC'].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setNewProdForm({ ...newProdForm, weight: w })}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition ${
                        newProdForm.weight.toUpperCase() === w
                          ? 'bg-teal-900/80 text-teal-200 border-teal-500'
                          : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">
                    Selling MRP Price (₹) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="any"
                    placeholder="e.g. 120"
                    value={newProdForm.mrp}
                    onChange={(e) => setNewProdForm({ ...newProdForm, mrp: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-extrabold text-emerald-400 focus:outline-none focus:border-emerald-500 font-heading"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">
                    Opening Stock Qty *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    placeholder="e.g. 50"
                    value={newProdForm.openingQty}
                    onChange={(e) => setNewProdForm({ ...newProdForm, openingQty: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-bold text-white focus:outline-none focus:border-teal-500 font-mono"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 bg-slate-950/60 p-3 rounded-xl border border-slate-800 cursor-pointer hover:border-teal-500/50 transition">
                <input
                  type="checkbox"
                  checked={newProdForm.addToCartImmediately}
                  onChange={(e) =>
                    setNewProdForm({ ...newProdForm, addToCartImmediately: e.target.checked })
                  }
                  className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 bg-slate-900 border-slate-700 cursor-pointer"
                />
                <span className="text-xs font-semibold text-slate-200">
                  Immediately add 1 unit of this item to the current billing cart
                </span>
              </label>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddProductModal(false)}
                  className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-teal-950 transition flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Save &amp; Add Item</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Stock Item Confirmation Modal */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-rose-500/20 text-rose-400 rounded-xl border border-rose-500/30 shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete Stock Item?</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Are you sure you want to permanently remove this stock item from the catalog?
                </p>
              </div>
            </div>

            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Product:</span>
                <span className="font-bold text-white text-right">{productToDelete.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Brand:</span>
                <span className="text-teal-300 font-semibold">{productToDelete.brand}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Weight / Unit:</span>
                <span className="text-slate-200 font-mono font-semibold">
                  {productToDelete.weight}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Selling Price:</span>
                <span className="text-emerald-400 font-bold">₹{productToDelete.mrp}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Available Stock:</span>
                <span
                  className={`font-extrabold ${
                    productToDelete.currentStock <= 0 ? 'text-rose-400' : 'text-amber-400'
                  }`}
                >
                  {productToDelete.currentStock} units
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setProductToDelete(null)}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleDeleteProductFromCatalog(productToDelete.id);
                  setProductToDelete(null);
                }}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-rose-950 transition flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
