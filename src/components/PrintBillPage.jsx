import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Printer,
  RefreshCw,
  Search,
  Plus,
  Minus,
  RotateCcw,
  ArrowLeft,
  ExternalLink,
  AlertTriangle,
  User,
  Phone,
  MapPin,
  Receipt,
  Trash2,
  FileText,
  CheckCircle2,
  Loader2
} from "lucide-react";
import { SHOP_CONFIG, formatMoney } from "../config/shopConfig";
import {
  fetchBillProductsFromSheet,
  BILL_SHEET_CSV_URL,
  BILL_SHEET_EDIT_URL
} from "../services/sheetProductService";
import { sendOrderToGoogleSheet } from "../services/orderApi";

const BILL_PRODUCTS_CACHE_KEY = "bakery-bill-products-v1";

function removeVietnameseTones(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function formatBillMoney(amount) {
  return new Intl.NumberFormat("vi-VN").format(Math.round(amount || 0)) + "đ";
}

function generateBillCode(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `HD${yy}${mm}${dd}-${hh}${min}${ss}`;
}

function formatDateTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function createEmptyCustomItem() {
  return {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    price: "",
    qty: 1
  };
}

// Kiểm tra định dạng SĐT Việt Nam (di động 10 số: 03/05/07/08/09, máy bàn 11 số: 02, hỗ trợ +84/84 và khoảng trắng/chấm/gạch)
function isValidVietnamPhone(rawPhone) {
  const cleaned = (rawPhone || "").replace(/[\s.-]/g, "");
  if (!cleaned) return true; // Bỏ trống thì hợp lệ (trường tùy chọn)
  return /^(0|\+?84)((3|5|7|8|9)\d{8}|2\d{9})$/.test(cleaned);
}

// Quy đổi số nghìn đồng nhập nhanh sang VNĐ (VD: "90" -> 90000)
function parseThousandsToVnd(rawValue) {
  const cleaned = String(rawValue || "").replace(/[^\d]/g, "");
  if (!cleaned) return 0;
  return Math.max(0, parseInt(cleaned, 10)) * 1000;
}

export default function PrintBillPage({ onBackToHome }) {
  const [products, setProducts] = useState(() => {
    try {
      const cached = localStorage.getItem(BILL_PRODUCTS_CACHE_KEY);
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastSyncedAt, setLastSyncedAt] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  // Bản đồ số lượng theo product.id
  const [quantities, setQuantities] = useState({});
  // Danh sách sản phẩm phát sinh (mặc định có sẵn 1 dòng trống để dễ thao tác)
  const [customItems, setCustomItems] = useState(() => [createEmptyCustomItem()]);

  // Thông tin người nhận & tùy chọn đơn
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [shippingFee, setShippingFee] = useState("");
  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState("");

  // Mã bill & thời gian in
  const [billMeta, setBillMeta] = useState(() => {
    const now = new Date();
    return {
      code: generateBillCode(now),
      createdAt: formatDateTime(now)
    };
  });
  const [printWarning, setPrintWarning] = useState("");
  const [nameError, setNameError] = useState(false);
  const [phoneError, setPhoneError] = useState("");
  const customerNameInputRef = useRef(null);
  const customerPhoneInputRef = useRef(null);
  const [autoSaveOrder, setAutoSaveOrder] = useState(true);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [saveStatus, setSaveStatus] = useState(null);
  const [lastSavedRecord, setLastSavedRecord] = useState(null);

  const loadProducts = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchBillProductsFromSheet(BILL_SHEET_CSV_URL);
      setProducts(data);
      try {
        localStorage.setItem(BILL_PRODUCTS_CACHE_KEY, JSON.stringify(data));
      } catch {
        // Bỏ qua nếu bộ nhớ cục bộ bị giới hạn
      }
      setLastSyncedAt(formatDateTime(new Date()));
    } catch (err) {
      setError(err.message || "Không thể tải danh sách sản phẩm từ Google Sheets.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const prevTitle = document.title;
    document.title = `In Bill 57mm - ${SHOP_CONFIG.shopName}`;
    loadProducts();
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const filteredProducts = useMemo(() => {
    const q = removeVietnameseTones(searchQuery.trim());
    if (!q) return products;
    return products.filter(
      (p) =>
        removeVietnameseTones(p.name).includes(q) ||
        String(p.stt || "").toLowerCase().includes(q)
    );
  }, [products, searchQuery]);

  const selectedItems = useMemo(() => {
    const sheetSelected = products
      .map((p) => ({
        ...p,
        qty: quantities[p.id] || 0
      }))
      .filter((item) => item.qty > 0);

    const customSelected = customItems
      .map((item) => ({
        id: item.id,
        name: item.name.trim(),
        price: parseThousandsToVnd(item.price),
        qty: Math.max(0, parseInt(String(item.qty), 10) || 0)
      }))
      .filter((item) => item.name !== "" && item.qty > 0);

    return [...sheetSelected, ...customSelected];
  }, [products, quantities, customItems]);

  const totalQty = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.qty, 0),
    [selectedItems]
  );

  const subtotal = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.price * item.qty, 0),
    [selectedItems]
  );

  const parsedShipping = parseThousandsToVnd(shippingFee);
  const parsedDiscount = parseThousandsToVnd(discount);
  const grandTotal = Math.max(0, subtotal + parsedShipping - parsedDiscount);

  const handleStepQty = (productId, delta) => {
    setPrintWarning("");
    setQuantities((prev) => {
      const next = Math.max(0, (prev[productId] || 0) + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: next };
    });
  };

  const handleInputQty = (productId, rawValue) => {
    setPrintWarning("");
    const cleaned = rawValue.replace(/[^\d]/g, "");
    const parsed = cleaned ? parseInt(cleaned, 10) : 0;
    setQuantities((prev) => {
      if (parsed <= 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: Math.min(999, parsed) };
    });
  };

  const handleAddCustomItem = () => {
    setPrintWarning("");
    setCustomItems((prev) => [...prev, createEmptyCustomItem()]);
  };

  const handleUpdateCustomItem = (id, field, value) => {
    setPrintWarning("");
    setCustomItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (field === "price") {
          return { ...item, price: value.replace(/[^\d]/g, "").slice(0, 6) };
        }
        if (field === "qty") {
          const cleaned = String(value).replace(/[^\d]/g, "");
          const parsed = cleaned ? Math.min(999, parseInt(cleaned, 10)) : 0;
          return { ...item, qty: parsed };
        }
        return { ...item, [field]: value };
      })
    );
  };

  const handleStepCustomQty = (id, delta) => {
    setPrintWarning("");
    setCustomItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return { ...item, qty: Math.max(1, Math.min(999, (item.qty || 0) + delta)) };
      })
    );
  };

  const handleRemoveCustomItem = (id) => {
    setCustomItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      return next.length > 0 ? next : [createEmptyCustomItem()];
    });
  };

  const handleClearItems = () => {
    setQuantities({});
    setCustomItems([createEmptyCustomItem()]);
    setPrintWarning("");
  };

  const handleResetAll = () => {
    setQuantities({});
    setCustomItems([createEmptyCustomItem()]);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setShippingFee("");
    setDiscount("");
    setNote("");
    setPrintWarning("");
    setNameError(false);
    setPhoneError("");
    setSaveStatus(null);
    setLastSavedRecord(null);
    const now = new Date();
    setBillMeta({
      code: generateBillCode(now),
      createdAt: formatDateTime(now)
    });
  };

  const buildOrderFingerprint = () => {
    return JSON.stringify({
      items: selectedItems.map((i) => ({ n: i.name, p: i.price, q: i.qty })),
      name: customerName.trim(),
      phone: customerPhone.trim(),
      address: customerAddress.trim(),
      ship: parsedShipping,
      discount: parsedDiscount,
      note: note.trim()
    });
  };

  const handlePrint = async () => {
    if (selectedItems.length === 0) {
      setPrintWarning("Vui lòng chọn ít nhất 1 sản phẩm trước khi in bill.");
      return;
    }
    if (!customerName.trim()) {
      setNameError(true);
      setPrintWarning("Vui lòng nhập tên người nhận trước khi in bill.");
      customerNameInputRef.current?.focus();
      customerNameInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (customerPhone.trim() && !isValidVietnamPhone(customerPhone)) {
      const msg = "Số điện thoại chưa đúng định dạng VN (VD: 0909 123 456).";
      setPhoneError(msg);
      setPrintWarning(msg);
      customerPhoneInputRef.current?.focus();
      customerPhoneInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (isSavingOrder) return;

    setNameError(false);
    setPhoneError("");
    setPrintWarning("");
    const now = new Date();
    setBillMeta((prev) => ({
      code: prev.code || generateBillCode(now),
      createdAt: formatDateTime(now)
    }));

    if (autoSaveOrder) {
      const fingerprint = buildOrderFingerprint();

      if (lastSavedRecord && lastSavedRecord.fingerprint === fingerprint) {
        setSaveStatus({
          type: "info",
          message: `Đơn ${lastSavedRecord.orderId} đã được lưu trước đó — mở in lại (không ghi trùng).`
        });
      } else {
        setIsSavingOrder(true);
        setSaveStatus(null);

        const orderId = "IN-" + Math.floor(100000 + Math.random() * 900000);
        const itemLines = selectedItems.map(
          (item) => `${item.name} (x${item.qty}) - ${formatMoney(item.price * item.qty)}`
        );
        if (parsedShipping > 0) {
          itemLines.push(`Phí ship: +${formatMoney(parsedShipping)}`);
        }
        if (parsedDiscount > 0) {
          itemLines.push(`Giảm giá: -${formatMoney(parsedDiscount)}`);
        }

        const pad = (n) => String(n).padStart(2, "0");
        const receiveDate = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
        const receiveTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
        const noteText = note.trim()
          ? `[In bill /in] ${note.trim()}`
          : "[In bill /in]";

        const orderPayload = {
          orderId,
          customerName: customerName.trim() || "Khách lẻ (In bill)",
          customerPhone: customerPhone.trim() || "Không có",
          customerAddress: customerAddress.trim() || "Tại tiệm / Không ghi",
          receiveDate,
          receiveTime,
          orderItems: itemLines.join("\n"),
          totalPrice: formatMoney(grandTotal),
          note: noteText
        };

        try {
          const response = await sendOrderToGoogleSheet(
            orderPayload,
            SHOP_CONFIG.googleSheetUrl
          );
          setLastSavedRecord({ fingerprint, orderId });
          setSaveStatus({
            type: "success",
            message: response.isDemo
              ? `Đã ghi nhận đơn ${orderId} (chế độ Demo).`
              : `Đã lưu đơn ${orderId} vào Google Sheets & Telegram.`
          });
        } catch (err) {
          setSaveStatus({
            type: "error",
            message: `Chưa lưu được đơn lên Sheet (${err.message || "lỗi mạng"}), vẫn mở in bill.`
          });
        } finally {
          setIsSavingOrder(false);
        }
      }
    }

    // Đợi React cập nhật UI trước khi mở hộp thoại in
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const hasCustomerInfo =
    customerName.trim() || customerPhone.trim() || customerAddress.trim();

  return (
    <div className="print-bill-page">
      {/* Thanh tiêu đề (ẩn khi in) */}
      <header className="bill-topbar no-print">
        <div className="bill-topbar-inner">
          <div className="bill-topbar-left">
            <button
              type="button"
              className="bill-icon-btn"
              onClick={onBackToHome}
              title="Về trang chủ"
            >
              <ArrowLeft size={18} />
              <span>Trang chủ</span>
            </button>
            <div className="bill-topbar-title">
              <h1>
                <Receipt size={20} />
                In Bill Nhiệt 57mm
              </h1>
              <span>{SHOP_CONFIG.shopName}</span>
            </div>
          </div>

          <div className="bill-topbar-actions">
            <a
              href={BILL_SHEET_EDIT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="bill-outline-btn"
            >
              <ExternalLink size={15} />
              <span>Mở Sheet</span>
            </a>
            <button
              type="button"
              className="bill-outline-btn"
              onClick={loadProducts}
              disabled={isLoading}
            >
              <RefreshCw size={15} className={isLoading ? "spin" : ""} />
              <span>{isLoading ? "Đang tải..." : "Tải lại giá"}</span>
            </button>
            <button
              type="button"
              className="bill-outline-btn danger"
              onClick={handleResetAll}
              title="Xóa toàn bộ để tạo đơn mới"
            >
              <RotateCcw size={15} />
              <span>Đơn mới</span>
            </button>
          </div>
        </div>
      </header>

      <main className="bill-workspace">
        {/* Cột trái: Chọn sản phẩm & Nhập thông tin khách (ẩn khi in) */}
        <div className="bill-editor-column no-print">
          {error && (
            <div className="bill-alert error">
              <AlertTriangle size={18} />
              <div>
                <strong>Không thể đồng bộ Google Sheet:</strong> {error}
                {products.length > 0 && " (Đang dùng danh sách đã lưu gần nhất)."}
              </div>
            </div>
          )}

          {/* Khối 1: Chọn sản phẩm */}
          <section className="bill-card">
            <div className="bill-card-header">
              <div>
                <h2>1. Chọn sản phẩm</h2>
                <p className="bill-card-sub">
                  {products.length} sản phẩm từ Google Sheet
                  {lastSyncedAt ? ` • Cập nhật ${lastSyncedAt}` : ""}
                </p>
              </div>
              {selectedItems.length > 0 && (
                <button
                  type="button"
                  className="bill-text-btn"
                  onClick={handleClearItems}
                >
                  <Trash2 size={14} />
                  Xóa chọn ({totalQty})
                </button>
              )}
            </div>

            <div className="bill-search-box">
              <Search size={16} />
              <input
                type="text"
                placeholder="Tìm nhanh tên bánh hoặc STT..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {isLoading && products.length === 0 ? (
              <div className="bill-empty-state">
                <RefreshCw size={22} className="spin" />
                <p>Đang tải danh sách sản phẩm từ Google Sheets...</p>
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="bill-empty-state">
                <p>Không tìm thấy sản phẩm phù hợp.</p>
              </div>
            ) : (
              <div className="bill-product-list">
                {filteredProducts.map((product) => {
                  const qty = quantities[product.id] || 0;
                  return (
                    <div
                      key={product.id}
                      className={`bill-product-row ${qty > 0 ? "is-selected" : ""}`}
                    >
                      <div
                        className="bill-product-info"
                        onClick={() => handleStepQty(product.id, 1)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleStepQty(product.id, 1);
                          }
                        }}
                      >
                        <span className="bill-product-stt">{product.stt}</span>
                        <div className="bill-product-text">
                          <div className="bill-product-name">{product.name}</div>
                          <div className="bill-product-price">
                            {formatBillMoney(product.price)}
                            {qty > 0 && (
                              <span className="bill-product-line-total">
                                {" "}
                                • Thành tiền: {formatBillMoney(product.price * qty)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="bill-qty-control">
                        <button
                          type="button"
                          className="bill-qty-btn"
                          onClick={() => handleStepQty(product.id, -1)}
                          disabled={qty === 0}
                          aria-label={`Giảm số lượng ${product.name}`}
                        >
                          <Minus size={15} />
                        </button>
                        <input
                          type="text"
                          inputMode="numeric"
                          className="bill-qty-input"
                          value={qty === 0 ? "" : qty}
                          placeholder="0"
                          onChange={(e) => handleInputQty(product.id, e.target.value)}
                          aria-label={`Số lượng ${product.name}`}
                        />
                        <button
                          type="button"
                          className="bill-qty-btn plus"
                          onClick={() => handleStepQty(product.id, 1)}
                          aria-label={`Tăng số lượng ${product.name}`}
                        >
                          <Plus size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Thêm sản phẩm phát sinh (nhập tay ngoài Sheet) */}
            <div className="bill-custom-section">
              <div className="bill-custom-header">
                <div>
                  <h3>Thêm sản phẩm phát sinh</h3>
                  <p className="bill-card-sub">
                    Nhập tên, đơn giá và số lượng cho món ngoài danh sách
                  </p>
                </div>
                <button
                  type="button"
                  className="bill-outline-btn"
                  onClick={handleAddCustomItem}
                >
                  <Plus size={15} />
                  <span>Thêm dòng</span>
                </button>
              </div>

              {customItems.length > 0 && (
                <div className="bill-custom-list">
                  {customItems.map((item, idx) => {
                    const parsedPrice = parseThousandsToVnd(item.price);
                    const lineTotal = parsedPrice * (item.qty || 0);
                    return (
                      <div key={item.id} className="bill-custom-row">
                        <input
                          type="text"
                          className="bill-custom-name"
                          placeholder={`Tên sản phẩm #${idx + 1}...`}
                          value={item.name}
                          onChange={(e) =>
                            handleUpdateCustomItem(item.id, "name", e.target.value)
                          }
                        />
                        <div className="bill-money-input bill-custom-price-box">
                          <input
                            type="text"
                            inputMode="numeric"
                            className="bill-money-field"
                            placeholder="VD: 90"
                            value={item.price}
                            onChange={(e) =>
                              handleUpdateCustomItem(item.id, "price", e.target.value)
                            }
                            aria-label="Đơn giá (nghìn đồng)"
                          />
                          <span className="bill-money-suffix">.000đ</span>
                        </div>
                        <div className="bill-qty-control">
                          <button
                            type="button"
                            className="bill-qty-btn"
                            onClick={() => handleStepCustomQty(item.id, -1)}
                            disabled={(item.qty || 1) <= 1}
                            aria-label="Giảm số lượng"
                          >
                            <Minus size={14} />
                          </button>
                          <input
                            type="text"
                            inputMode="numeric"
                            className="bill-qty-input"
                            value={item.qty === 0 ? "" : item.qty}
                            placeholder="1"
                            onChange={(e) =>
                              handleUpdateCustomItem(item.id, "qty", e.target.value)
                            }
                            aria-label="Số lượng sản phẩm tự do"
                          />
                          <button
                            type="button"
                            className="bill-qty-btn plus"
                            onClick={() => handleStepCustomQty(item.id, 1)}
                            aria-label="Tăng số lượng"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="bill-custom-remove"
                          onClick={() => handleRemoveCustomItem(item.id)}
                          title="Xóa dòng này"
                          aria-label="Xóa dòng sản phẩm tự do"
                        >
                          <Trash2 size={16} />
                        </button>
                        {lineTotal > 0 && (
                          <div className="bill-custom-subtotal">
                            Thành tiền: {formatBillMoney(lineTotal)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Khối 2: Thông tin người nhận */}
          <section className="bill-card">
            <div className="bill-card-header">
              <div>
                <h2>2. Thông tin người nhận</h2>
                <p className="bill-card-sub">
                  Các mục để trống sẽ tự động ẩn khi in bill
                </p>
              </div>
            </div>

            <div className="bill-form-grid">
              <div className="bill-field">
                <label htmlFor="bill-customer-name">
                  <User size={14} /> Tên người nhận <span className="bill-required">*</span>
                </label>
                <input
                  ref={customerNameInputRef}
                  id="bill-customer-name"
                  type="text"
                  required
                  className={nameError ? "is-invalid" : ""}
                  placeholder="VD: Chị Lan"
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    if (nameError && e.target.value.trim()) {
                      setNameError(false);
                      setPrintWarning("");
                    }
                  }}
                />
                {nameError && (
                  <span className="bill-field-error">Vui lòng nhập tên người nhận</span>
                )}
              </div>

              <div className="bill-field">
                <label htmlFor="bill-customer-phone">
                  <Phone size={14} /> Số điện thoại
                </label>
                <input
                  ref={customerPhoneInputRef}
                  id="bill-customer-phone"
                  type="tel"
                  className={phoneError ? "is-invalid" : ""}
                  placeholder="VD: 0909 123 456"
                  value={customerPhone}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomerPhone(val);
                    if (phoneError && isValidVietnamPhone(val)) {
                      setPhoneError("");
                      setPrintWarning("");
                    }
                  }}
                  onBlur={(e) => {
                    const val = e.target.value;
                    if (val.trim() && !isValidVietnamPhone(val)) {
                      setPhoneError("Số điện thoại chưa đúng định dạng VN (VD: 0909 123 456).");
                    } else {
                      setPhoneError("");
                    }
                  }}
                />
                {phoneError && (
                  <span className="bill-field-error">{phoneError}</span>
                )}
              </div>

              <div className="bill-field full">
                <label htmlFor="bill-customer-address">
                  <MapPin size={14} /> Địa chỉ giao hàng
                </label>
                <textarea
                  id="bill-customer-address"
                  rows={2}
                  placeholder="Số nhà, tên đường, chung cư / tòa nhà..."
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                />
              </div>

              <div className="bill-field">
                <label htmlFor="bill-shipping">Phí ship</label>
                <div className="bill-money-input">
                  <input
                    id="bill-shipping"
                    type="text"
                    inputMode="numeric"
                    className="bill-money-field"
                    placeholder="0"
                    value={shippingFee}
                    onChange={(e) =>
                      setShippingFee(e.target.value.replace(/[^\d]/g, "").slice(0, 6))
                    }
                  />
                  <span className="bill-money-suffix">.000đ</span>
                </div>
              </div>

              <div className="bill-field">
                <label htmlFor="bill-discount">Giảm giá</label>
                <div className="bill-money-input">
                  <input
                    id="bill-discount"
                    type="text"
                    inputMode="numeric"
                    className="bill-money-field"
                    placeholder="0"
                    value={discount}
                    onChange={(e) =>
                      setDiscount(e.target.value.replace(/[^\d]/g, "").slice(0, 6))
                    }
                  />
                  <span className="bill-money-suffix">.000đ</span>
                </div>
              </div>

              <div className="bill-field full">
                <label htmlFor="bill-note">
                  <FileText size={14} /> Ghi chú (tùy chọn)
                </label>
                <input
                  id="bill-note"
                  type="text"
                  placeholder="VD: Giao trước 17h, ít ngọt..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
          </section>
        </div>

        {/* Cột phải: Xem trước & Vùng in bill nhiệt 57mm */}
        <aside className="bill-preview-column">
          <div className="bill-preview-panel no-print">
            <div className="bill-preview-header">
              <div>
                <h2>3. Xem trước bill 57mm</h2>
                <p className="bill-card-sub">
                  {selectedItems.length > 0
                    ? `${totalQty} món • Tổng ${formatBillMoney(grandTotal)}`
                    : "Chưa chọn sản phẩm nào"}
                </p>
              </div>
            </div>

            {printWarning && (
              <div className="bill-alert warning">
                <AlertTriangle size={16} />
                <span>{printWarning}</span>
              </div>
            )}

            {saveStatus && (
              <div className={`bill-alert ${saveStatus.type}`}>
                {saveStatus.type === "error" ? (
                  <AlertTriangle size={16} />
                ) : (
                  <CheckCircle2 size={16} />
                )}
                <span>{saveStatus.message}</span>
              </div>
            )}

            <label className="bill-autosave-toggle">
              <input
                type="checkbox"
                checked={autoSaveOrder}
                onChange={(e) => setAutoSaveOrder(e.target.checked)}
              />
              <span>Tự động lưu đơn hàng khi in</span>
            </label>

            <button
              type="button"
              className="primary-btn bill-print-btn"
              onClick={handlePrint}
              disabled={isSavingOrder}
            >
              {isSavingOrder ? (
                <>
                  <Loader2 size={18} className="spin" />
                  <span>Đang lưu đơn...</span>
                </>
              ) : (
                <>
                  <Printer size={18} />
                  <span>In Bill (57mm)</span>
                </>
              )}
            </button>
          </div>

          {/* TỜ BILL IN NHIỆT 57MM (Phần duy nhất xuất hiện khi in) */}
          <div className="thermal-bill-wrapper">
            <div className="thermal-bill-sheet" id="thermal-bill-sheet">
              <div className="tb-header-row">
                <div className="tb-header-info">
                  <div className="tb-shop-name">{SHOP_CONFIG.shopName}</div>
                  {SHOP_CONFIG.phone && (
                    <div className="tb-shop-meta">ĐT: {SHOP_CONFIG.phone}</div>
                  )}
                </div>
                <div className="tb-header-qr">
                  <img
                    src="/qr-facebook.svg"
                    alt="QR Facebook Bếp bà Vưn"
                    className="tb-qr-img"
                  />
                </div>
              </div>

              <div className="tb-divider" />

              <div className="tb-center tb-title">HÓA ĐƠN BÁN HÀNG</div>

              <div className="tb-order-info">
                <div className="tb-info-line">
                  <strong>Ngày:</strong> {billMeta.createdAt}
                </div>
                {hasCustomerInfo && (
                  <>
                    {customerName.trim() && (
                      <div className="tb-info-line">
                        <strong>Khách hàng:</strong> {customerName.trim()}
                      </div>
                    )}
                    {customerPhone.trim() && (
                      <div className="tb-info-line">
                        <strong>SĐT:</strong> {customerPhone.trim()}
                      </div>
                    )}
                    {customerAddress.trim() && (
                      <div className="tb-info-line">
                        <strong>Đ/C:</strong> {customerAddress.trim()}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="tb-divider" />

              <div className="tb-items-header">
                <span>Món / SL x Đơn giá</span>
                <span>T.Tiền</span>
              </div>

              {selectedItems.length === 0 ? (
                <div className="tb-empty-items">(Chưa chọn sản phẩm)</div>
              ) : (
                <div className="tb-items-list">
                  {selectedItems.map((item, idx) => (
                    <div key={item.id} className="tb-item">
                      <div className="tb-item-name">
                        {idx + 1}. {item.name}
                      </div>
                      <div className="tb-item-detail">
                        <span>
                          {item.qty} x {formatBillMoney(item.price)}
                        </span>
                        <span className="tb-item-total">
                          {formatBillMoney(item.price * item.qty)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="tb-summary">
                {(parsedShipping > 0 || parsedDiscount > 0) && (
                  <div className="tb-summary-row">
                    <span>Tạm tính:</span>
                    <span>{formatBillMoney(subtotal)}</span>
                  </div>
                )}
                {parsedShipping > 0 && (
                  <div className="tb-summary-row">
                    <span>Phí ship:</span>
                    <span>+{formatBillMoney(parsedShipping)}</span>
                  </div>
                )}
                {parsedDiscount > 0 && (
                  <div className="tb-summary-row">
                    <span>Giảm giá:</span>
                    <span>-{formatBillMoney(parsedDiscount)}</span>
                  </div>
                )}
                <div className="tb-solid-divider" />
                <div className="tb-summary-row">
                  <span>Tổng số lượng:</span>
                  <span>{totalQty}</span>
                </div>
                <div className="tb-summary-row tb-grand-total">
                  <span>TỔNG CỘNG:</span>
                  <span>{formatBillMoney(grandTotal)}</span>
                </div>
              </div>

              {note.trim() && (
                <>
                  <div className="tb-divider" />
                  <div className="tb-note">
                    <strong>Ghi chú:</strong> {note.trim()}
                  </div>
                </>
              )}

              <div className="tb-divider" />
              <div className="tb-center tb-footer">
                Cảm ơn quý khách đã ủng hộ!
              </div>
              <div className="tb-center tb-footer-sub">Hẹn gặp lại quý khách</div>

              <div className="tb-divider" />
              <div className="tb-bank-section">
                <div className="tb-center tb-bank-title">
                  THÔNG TIN CHUYỂN KHOẢN
                </div>
                <div className="tb-center tb-bank-info">
                  TPBank • 0156 2335 001
                </div>
                <div className="tb-center tb-bank-holder">
                  NGUYEN THI THANH VAN
                </div>
                <img
                  src="/qr-bank.png"
                  alt="QR Chuyển khoản TPBank - NGUYEN THI THANH VAN"
                  className="tb-bank-qr-img"
                />
              </div>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}
