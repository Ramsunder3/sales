/**
 * stockMath.js
 * Pure, deterministic helpers for product matching, discount apportionment,
 * stock mutations, and dynamic category extraction.
 */

export const normalizeStr = (str) => (str || '').trim().toUpperCase();

/**
 * Robustly match a bill line-item against the catalog of products.
 */
export const findMatchingProduct = (products, billItem) => {
  if (!products || !billItem) return null;

  return (
    products.find((p) => {
      if (p.id && billItem.productId && p.id === billItem.productId) return true;
      if (
        p.srNo !== undefined &&
        billItem.productId !== undefined &&
        String(p.srNo) === String(billItem.productId)
      ) {
        return true;
      }

      const nameMatch = normalizeStr(p.name) === normalizeStr(billItem.name);
      const weightMatch = normalizeStr(p.weight) === normalizeStr(billItem.weight);
      if (nameMatch && weightMatch) return true;
      if (nameMatch && (!billItem.weight || !p.weight)) return true;

      return false;
    }) || null
  );
};

/**
 * Apportion a bill-level discount (or custom total adjustment) across line items
 * so that SUM(item.netAmount) === grandTotal exactly.
 */
export const apportionDiscountToItems = (items = [], grandTotal = 0) => {
  if (!Array.isArray(items) || items.length === 0) return [];

  const normalized = items.map((item) => {
    const qty = parseInt(item.qty, 10) || 0;
    const rate = parseFloat(item.rate) || 0;
    const gross =
      item.amount !== undefined && item.amount !== null
        ? Number(item.amount)
        : Number((qty * rate).toFixed(2));
    return {
      ...item,
      qty,
      rate,
      amount: gross
    };
  });

  const subtotal = normalized.reduce((sum, i) => sum + i.amount, 0);
  const safeGrandTotal = Math.max(0, Number(grandTotal) || 0);
  const totalDiscount = Number((subtotal - safeGrandTotal).toFixed(2));

  if (subtotal <= 0 || totalDiscount === 0) {
    return normalized.map((i) => ({
      ...i,
      lineDiscountShare: 0,
      netAmount: i.amount
    }));
  }

  let runningNet = 0;
  let runningDiscount = 0;

  return normalized.map((item, idx) => {
    const isLast = idx === normalized.length - 1;
    if (isLast) {
      const netAmount = Number((safeGrandTotal - runningNet).toFixed(2));
      const lineDiscountShare = Number((totalDiscount - runningDiscount).toFixed(2));
      return { ...item, lineDiscountShare, netAmount };
    }

    const ratio = item.amount / subtotal;
    const share = Number((totalDiscount * ratio).toFixed(2));
    const netAmount = Number((item.amount - share).toFixed(2));
    runningDiscount = Number((runningDiscount + share).toFixed(2));
    runningNet = Number((runningNet + netAmount).toFixed(2));
    return { ...item, lineDiscountShare: share, netAmount };
  });
};

/**
 * Compute new stock quantities after a completed sale.
 */
export const applySaleToProducts = (products = [], billItems = []) => {
  return products.map((product) => {
    const matching = billItems.filter((item) => {
      const matched = findMatchingProduct([product], item);
      return Boolean(matched);
    });
    if (matching.length === 0) return product;
    const qtySold = matching.reduce((sum, i) => sum + (parseInt(i.qty, 10) || 0), 0);
    const currentNum = parseInt(product.currentStock, 10) || 0;
    return {
      ...product,
      currentStock: Math.max(0, currentNum - qtySold)
    };
  });
};

/**
 * Compute restored stock quantities when voiding an active bill.
 */
export const applyVoidToProducts = (products = [], billItems = []) => {
  return products.map((product) => {
    const matching = billItems.filter((item) => Boolean(findMatchingProduct([product], item)));
    if (matching.length === 0) return product;
    const qtyToRestore = matching.reduce((sum, i) => sum + (parseInt(i.qty, 10) || 0), 0);
    const currentNum = parseInt(product.currentStock, 10) || 0;
    return {
      ...product,
      currentStock: currentNum + qtyToRestore
    };
  });
};

/**
 * Compute per-product stock delta (origQty - newQty) when editing a bill.
 * Positive delta returns units to stock; negative delta deducts additional units.
 */
export const computeEditDeltas = (products = [], originalItems = [], updatedItems = []) => {
  const deltas = [];
  const nextProducts = products.map((product) => {
    const origQty = originalItems
      .filter((i) => Boolean(findMatchingProduct([product], i)))
      .reduce((sum, i) => sum + (parseInt(i.qty, 10) || 0), 0);

    const newQty = updatedItems
      .filter((i) => Boolean(findMatchingProduct([product], i)))
      .reduce((sum, i) => sum + (parseInt(i.qty, 10) || 0), 0);

    const delta = origQty - newQty;
    if (delta !== 0) {
      const currentNum = parseInt(product.currentStock, 10) || 0;
      const nextStock = Math.max(0, currentNum + delta);
      deltas.push({ productId: product.id, name: product.name, delta, nextStock });
      return { ...product, currentStock: nextStock };
    }
    return product;
  });

  return { nextProducts, deltas };
};

/**
 * Build category/brand filter list dynamically from seed categories plus any custom brands in catalog.
 */
export const getDynamicCategories = (products = [], baseCategories = ['All']) => {
  const seen = new Set(baseCategories);
  const result = [...baseCategories];
  for (const p of products) {
    const brand = (p.brand || '').trim();
    if (brand && !seen.has(brand)) {
      seen.add(brand);
      result.push(brand);
    }
  }
  return result;
};
