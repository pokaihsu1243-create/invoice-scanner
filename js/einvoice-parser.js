/**
 * 台灣財政部電子發票證明聯 QR Code 解析模組
 * 參考規格：財政部電子發票整合服務平台《電子發票證明聯二維條碼規格》
 *
 * 支援：
 * - 左側 QR Code（必要欄位 77 碼 + 選填品項明細）
 * - 右側 QR Code（以 "**" 開頭的延伸品項明細）
 * - 中文編碼參數（0: Big5 / 1: UTF-8 / 2: Base64）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.EInvoiceParser = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LEFT_HEADER_REGEX = /^[A-Z]{2}\d{8}\d{7}[0-9A-Za-z]{4}[0-9A-Fa-f]{8}[0-9A-Fa-f]{8}\d{8}\d{8}/;

  function decodeBase64Utf8(str) {
    try {
      if (typeof atob === 'function') {
        const binary = atob(str);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        if (typeof TextDecoder === 'function') {
          return new TextDecoder('utf-8').decode(bytes);
        }
        return decodeURIComponent(escape(binary));
      }
      if (typeof Buffer !== 'undefined') {
        return Buffer.from(str, 'base64').toString('utf8');
      }
      return str;
    } catch (_) {
      return str;
    }
  }

  function formatRocDate(roc7) {
    const rocYear = parseInt(roc7.slice(0, 3), 10);
    const month = parseInt(roc7.slice(3, 5), 10);
    const day = parseInt(roc7.slice(5, 7), 10);
    if (isNaN(rocYear) || month < 1 || month > 12 || day < 1 || day > 31) {
      return '';
    }
    const year = rocYear + 1911;
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  function parseItemTriplets(parts, encoding) {
    const items = [];
    for (let i = 0; i + 2 < parts.length; i += 3) {
      let name = (parts[i] || '').trim();
      const qtyRaw = (parts[i + 1] || '').trim();
      const priceRaw = (parts[i + 2] || '').trim();

      if (!name) continue;
      if (encoding === '2') {
        name = decodeBase64Utf8(name).trim();
      }

      const qty = qtyRaw !== '' && !isNaN(Number(qtyRaw)) ? Number(qtyRaw) : 1;
      const price = priceRaw !== '' && !isNaN(Number(priceRaw)) ? Number(priceRaw) : 0;

      items.push({ name, qty, price });
    }
    return items;
  }

  /**
   * 判斷 QR 內容類型：'left' | 'right' | 'unknown'
   */
  function classifyQr(raw) {
    if (!raw || typeof raw !== 'string') return 'unknown';
    const text = raw.trim();
    if (text.startsWith('**')) return 'right';
    if (text.length >= 77 && LEFT_HEADER_REGEX.test(text)) return 'left';
    return 'unknown';
  }

  /**
   * 解析左側 QR Code
   */
  function parseLeftQr(raw) {
    const text = String(raw || '').trim();
    if (classifyQr(text) !== 'left') {
      return null;
    }

    const track = text.slice(0, 2);
    const num = text.slice(2, 10);
    const invoiceNumber = `${track}-${num}`;
    const rocDate = text.slice(10, 17);
    const date = formatRocDate(rocDate);
    const randomCode = text.slice(17, 21);

    const salesHex = text.slice(21, 29);
    const totalHex = text.slice(29, 37);
    const salesAmountParsed = parseInt(salesHex, 16);
    const totalAmount = parseInt(totalHex, 16);
    const salesAmount = salesAmountParsed > 0 ? salesAmountParsed : null;

    const buyerRaw = text.slice(37, 45);
    const sellerRaw = text.slice(45, 53);
    const buyerTaxId = buyerRaw === '00000000' ? '' : buyerRaw;
    const sellerTaxId = sellerRaw === '00000000' ? '' : sellerRaw;

    let items = [];
    let qrItemCount = 0;
    let totalItemCount = 0;
    let encoding = '1';

    if (text.length > 77) {
      let extra = text.slice(77);
      if (extra.startsWith(':')) {
        extra = extra.slice(1);
      }
      const parts = extra.split(':');
      // parts[0] = 自訂區(**********)
      // parts[1] = 此 QR 記載品目數
      // parts[2] = 該發票總品目數
      // parts[3] = 中文編碼參數 (0=Big5, 1=UTF-8, 2=Base64)
      if (parts.length >= 4) {
        qrItemCount = parseInt(parts[1], 10) || 0;
        totalItemCount = parseInt(parts[2], 10) || 0;
        encoding = (parts[3] || '1').trim();
        items = parseItemTriplets(parts.slice(4), encoding);
      }
    }

    return {
      qrType: 'left',
      source: '電子發票 QR',
      invoiceNumber,
      date,
      randomCode,
      salesAmount,
      totalAmount: isNaN(totalAmount) ? 0 : totalAmount,
      buyerTaxId,
      sellerTaxId,
      sellerName: '',
      category: '',
      items,
      qrItemCount,
      totalItemCount,
      encoding,
      hasMoreItemsOnRight: totalItemCount > items.length,
      notes: ''
    };
  }

  /**
   * 解析右側 QR Code（以 ** 開頭）
   */
  function parseRightQr(raw, encoding) {
    const text = String(raw || '').trim();
    if (!text.startsWith('**')) return null;

    const body = text.slice(2).replace(/^:/, '');
    const parts = body.split(':');
    const items = parseItemTriplets(parts, encoding || '1');
    return {
      qrType: 'right',
      raw: text,
      items
    };
  }

  /**
   * 將右側 QR 的延伸品項合併進左側解析結果
   */
  function mergeRightQr(leftInvoice, rightQrRaw) {
    if (!leftInvoice || !rightQrRaw) return leftInvoice;
    const right = parseRightQr(rightQrRaw, leftInvoice.encoding);
    if (!right || right.items.length === 0) return leftInvoice;

    const mergedItems = leftInvoice.items.slice();
    right.items.forEach(function (item) {
      mergedItems.push(item);
    });

    return Object.assign({}, leftInvoice, {
      items: mergedItems,
      hasMoreItemsOnRight: false,
      rightMerged: true
    });
  }

  /**
   * 格式化品項陣列為可讀文字
   */
  function formatItems(items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    return items
      .map(function (it) {
        const qty = it.qty !== undefined && it.qty !== null && it.qty !== '' ? ` x${it.qty}` : '';
        const price = it.price !== undefined && it.price !== null && it.price !== '' ? ` ($${it.price})` : '';
        return `${it.name}${qty}${price}`;
      })
      .join('；');
  }

  return {
    classifyQr,
    parseLeftQr,
    parseRightQr,
    mergeRightQr,
    formatItems,
    formatRocDate
  };
});
