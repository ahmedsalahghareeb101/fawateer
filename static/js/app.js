/* Fawateery QR — Complete Offline Arabic Invoicing & POS SPA */
(function () {
  const I = window.Icons;

  const PAYMENT_LABELS = {
    cash: "نقداً",
    card: "بطاقة بنكية",
    transfer: "تحويل بنكي",
    credit: "آجل",
  };

  const STATUS_META = {
    paid: { label: "مدفوعة", cls: "badge-success" },
    partial: { label: "مدفوعة جزئياً", cls: "badge-warning" },
    unpaid: { label: "غير مدفوعة", cls: "badge-danger" },
    refunded: { label: "مرتجعة", cls: "badge-neutral" },
  };

  const VIEW_META = {
    dashboard: { title: "لوحة التحكم", subtitle: "نظرة شاملة على المبيعات والأرباح وحالة المخزون" },
    pos: { title: "نقطة البيع وقارئ QR", subtitle: "امسح المنتجات بجهاز الـ QR لإصدار فاتورة فورية (F2 / F9)" },
    invoices: { title: "سجل الفواتير", subtitle: "إدارة الفواتير، طباعة A4 والإيصال الحراري، والمرتجعات" },
    products: { title: "المنتجات والمخزون", subtitle: "إدارة الأصناف وتوليد أكواد QR ومراقبة النواقص" },
    labels: { title: "طباعة ملصقات QR", subtitle: "تجهيز وطباعة ستيكرات QR جاهزة للصق على المنتجات" },
    customers: { title: "إدارة العملاء", subtitle: "سجل العملاء والأرصدة وتاريخ الفواتير" },
    reports: { title: "التقارير والأرباح", subtitle: "تحليل صافي المبيعات والضريبة والأرباح مع تصدير Excel" },
    settings: { title: "الجهاز والإعدادات", subtitle: "بيانات المنشأة، معايرة قارئ الـ QR، ونسخ SQLite الاحتياطية" },
  };

  const state = {
    currentView: "dashboard",
    settings: {},
    health: null,
    categories: [],
    products: [],
    customers: [],
    cart: [],
    lastAddedProductId: null,
    posCategoryId: null,
    posSearch: "",
    discountType: "fixed",
    discountValue: 0,
    applyTax: true,
    paymentMethod: "cash",
    paidAmount: "",
    selectedCustomerId: "",
    invoiceNotes: "",
    soundEnabled: true,
    labelSelection: {}, // { productId: count }
    labelSize: "md",
    labelShowStore: true,
    labelShowPrice: true,
    reportFrom: "",
    reportTo: "",
    invFilterSearch: "",
    invFilterStatus: "",
    invFilterPay: "",
    prodFilterSearch: "",
    prodFilterCat: "",
    prodFilterLow: false,
    custFilterSearch: "",
    activeInvoiceModal: null,
    scannerTestLog: [],
  };

  // Expose minimal API for scanner.js
  window.App = {
    get currentView() {
      return state.currentView;
    },
    get soundEnabled() {
      return state.soundEnabled;
    },
    navigate,
    submitInvoice,
  };

  // ==================== HELPERS ====================

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function currency() {
    return state.settings.currency_symbol || "ج.م";
  }

  function fmtMoney(val) {
    const n = Number(val || 0);
    return `<span class="num">${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> ${esc(currency())}`;
  }

  function fmtNum(val) {
    const n = Number(val || 0);
    return `<span class="num">${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>`;
  }

  async function api(url, options = {}) {
    const opts = { ...options };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== "string") {
      opts.headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    if (!res.ok) {
      let msg = "حدث خطأ غير متوقع";
      try {
        const err = await res.json();
        msg = err.detail || msg;
      } catch (_) {}
      throw new Error(msg);
    }
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) return res.json();
    return res.text();
  }

  function toast(message, type = "info") {
    const wrap = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    const icon = type === "success" ? I.check : type === "error" ? I.alert : I.qr;
    el.innerHTML = `<span style="display:flex;width:18px;height:18px;flex-shrink:0;">${icon}</span><span>${esc(message)}</span>`;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3400);
  }

  function openModal({ title, body, footer = "", wide = false, onMount = null }) {
    const backdrop = document.getElementById("modal-backdrop");
    const dialog = document.getElementById("modal-dialog");
    dialog.classList.toggle("wide", !!wide);
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = body;
    document.getElementById("modal-footer").innerHTML = footer;
    backdrop.classList.add("open");
    if (onMount) onMount(document.getElementById("modal-body"));
  }

  function closeModal() {
    document.getElementById("modal-backdrop").classList.remove("open");
    document.body.classList.remove("printing-modal");
    state.activeInvoiceModal = null;
  }

  function hydrateStaticIcons() {
    document.getElementById("brand-logo").innerHTML = I.logo;
    document.getElementById("menu-toggle").innerHTML = I.menu;
    document.getElementById("modal-close-btn").innerHTML = I.close;
    document.querySelectorAll("[data-icon]").forEach((el) => {
      const key = el.getAttribute("data-icon");
      if (I[key]) el.innerHTML = I[key];
    });
    updateSoundBtn();
  }

  function updateSoundBtn() {
    const btn = document.getElementById("sound-toggle-btn");
    btn.innerHTML = state.soundEnabled ? I.volume : I.volumeOff;
    btn.title = state.soundEnabled ? "كتم صوت القارئ" : "تفعيل صوت القارئ";
  }

  function updateNavBadges() {
    const cartCount = state.cart.reduce((s, item) => s + Number(item.quantity || 0), 0);
    const cartBadge = document.getElementById("nav-cart-badge");
    if (cartCount > 0) {
      cartBadge.style.display = "inline-block";
      cartBadge.textContent = String(cartCount);
    } else {
      cartBadge.style.display = "none";
    }

    const lowCount = state.products.filter((p) => Number(p.stock_qty) <= Number(p.min_stock)).length;
    const lowBadge = document.getElementById("nav-lowstock-badge");
    if (lowCount > 0) {
      lowBadge.style.display = "inline-block";
      lowBadge.textContent = String(lowCount);
    } else {
      lowBadge.style.display = "none";
    }
  }

  async function refreshCoreData() {
    const [settings, health, categories, products, customers] = await Promise.all([
      api("/api/settings"),
      api("/api/health"),
      api("/api/categories"),
      api("/api/products"),
      api("/api/customers"),
    ]);
    state.settings = settings;
    state.health = health;
    state.categories = categories;
    state.products = products;
    state.customers = customers;
    state.soundEnabled = settings.sound_enabled !== "0";
    state.applyTax = settings.tax_enabled === "1";

    document.getElementById("sqlite-size-label").textContent = `${health.db_size_kb} KB محلياً`;
    document.getElementById("sqlite-ver-label").textContent = `SQLite ${health.sqlite_version}`;
    updateSoundBtn();
    updateNavBadges();

    // Pre-select a few products in labels studio for convenience
    if (Object.keys(state.labelSelection).length === 0 && products.length > 0) {
      products.slice(0, 4).forEach((p) => (state.labelSelection[p.id] = 2));
    }
  }

  // ==================== NAVIGATION ====================

  async function navigate(view) {
    state.currentView = view;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    const meta = VIEW_META[view] || VIEW_META.dashboard;
    document.getElementById("page-title").textContent = meta.title;
    document.getElementById("page-subtitle").textContent = meta.subtitle;
    document.getElementById("sidebar").classList.remove("open");

    // Disable scanner calibration interceptor outside settings
    if (view !== "settings") {
      window.QRScanner.setTestListener(null);
    }

    const container = document.getElementById("page-content");
    try {
      if (view === "dashboard") await renderDashboard(container);
      else if (view === "pos") renderPOS(container);
      else if (view === "invoices") await renderInvoices(container);
      else if (view === "products") await renderProducts(container);
      else if (view === "labels") renderLabels(container);
      else if (view === "customers") await renderCustomers(container);
      else if (view === "reports") await renderReports(container);
      else if (view === "settings") await renderSettings(container);
    } catch (err) {
      container.innerHTML = `<div class="card"><div class="card-body"><div class="empty-state">${esc(err.message)}</div></div></div>`;
    }
  }

  // ==================== UNIFIED QR SCAN HANDLER ====================

  async function handleUnifiedScan(rawCode, meta = {}) {
    const code = window.QRScanner.normalize(rawCode || "");
    if (!code) return;

    const flashEl = document.getElementById("scanner-hero-box");
    try {
      const res = await api("/api/scan", { method: "POST", body: { code } });
      if (!res.found) {
        window.QRScanner.beep("err");
        if (flashEl) {
          flashEl.classList.add("flash-error");
          setTimeout(() => flashEl.classList.remove("flash-error"), 450);
        }
        toast(res.message || `لم يتم العثور على الرمز: ${code}`, "error");
        return;
      }

      if (res.type === "product") {
        window.QRScanner.beep("ok");
        addToCart(res.product);
        if (flashEl) {
          flashEl.classList.add("flash-success");
          setTimeout(() => flashEl.classList.remove("flash-success"), 450);
        }
        toast(`تم مسح وإضافة: ${res.product.name}`, "success");
        if (state.currentView !== "pos") {
          navigate("pos");
        } else {
          renderCartPanel();
        }
      } else if (res.type === "invoice") {
        window.QRScanner.beep("ok");
        toast(`تم التحقق من الفاتورة: ${res.invoice.invoice_number}`, "success");
        openInvoiceModal(res.invoice.id);
      } else if (res.type === "external_tlv") {
        window.QRScanner.beep("ok");
        const m = res.tlv_meta || {};
        openModal({
          title: "فحص رمز فاتورة إلكترونية (TLV)",
          body: `
            <div class="inv-info-box">
              <h4>بيانات مفككة من الـ QR</h4>
              <div><strong>البائع:</strong> ${esc(m.seller_name)}</div>
              <div><strong>الرقم الضريبي:</strong> <span class="num">${esc(m.tax_number)}</span></div>
              <div><strong>التاريخ:</strong> <span class="num">${esc(m.timestamp)}</span></div>
              <div><strong>الإجمالي:</strong> <span class="num">${esc(m.total)}</span></div>
              <div><strong>الضريبة:</strong> <span class="num">${esc(m.vat)}</span></div>
            </div>
          `,
          footer: `<button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إغلاق</button>`,
        });
      }
    } catch (err) {
      window.QRScanner.beep("err");
      toast(err.message, "error");
    }
  }

  // ==================== 1) DASHBOARD ====================

  async function renderDashboard(container) {
    const data = await api("/api/dashboard");
    const k = data.kpis;
    const payColors = { cash: "#059669", card: "#0284c7", transfer: "#0f766e", credit: "#d97706" };
    const totalPay = data.payments.reduce((s, p) => s + Number(p.amount || 0), 0) || 1;

    container.innerHTML = `
      <div class="grid grid-4">
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">مبيعات اليوم</span>
            <div class="kpi-icon teal">${I.money}</div>
          </div>
          <div class="kpi-value">${fmtMoney(k.today_revenue)}</div>
          <div class="kpi-foot">${fmtNum(k.today_invoices)} فاتورة اليوم • ضريبة ${fmtMoney(k.today_tax)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">إجمالي المبيعات</span>
            <div class="kpi-icon blue">${I.invoice}</div>
          </div>
          <div class="kpi-value">${fmtMoney(k.total_revenue)}</div>
          <div class="kpi-foot">${fmtNum(k.total_invoices)} فاتورة صالحة في SQLite</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">مجمل الأرباح</span>
            <div class="kpi-icon green">${I.trending}</div>
          </div>
          <div class="kpi-value">${fmtMoney(k.total_profit)}</div>
          <div class="kpi-foot">مستحقات آجلة: ${fmtMoney(k.receivables)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">نواقص المخزون</span>
            <div class="kpi-icon ${k.low_stock_count > 0 ? "amber" : "green"}">${I.alert}</div>
          </div>
          <div class="kpi-value">${fmtNum(k.low_stock_count)} <span style="font-size:13px;font-weight:700;color:var(--text-muted)">صنف</span></div>
          <div class="kpi-foot">من أصل ${fmtNum(k.total_products)} منتج و ${fmtNum(k.total_customers)} عميل</div>
        </div>
      </div>

      <div class="grid grid-dashboard-main mt-16">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">${I.chart} <span>مبيعات آخر 7 أيام</span></h2>
            <button class="btn btn-soft btn-sm" id="dash-go-reports">عرض التقارير</button>
          </div>
          <div class="card-body">
            <div class="chart-container" id="dash-sales-chart"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">${I.money} <span>توزيع طرق الدفع</span></h2>
          </div>
          <div class="card-body">
            ${
              data.payments.length
                ? data.payments
                    .map((p) => {
                      const pct = Math.round((Number(p.amount) / totalPay) * 100);
                      return `
                        <div class="progress-row">
                          <div class="progress-meta">
                            <span>${PAYMENT_LABELS[p.payment_method] || p.payment_method} (${p.cnt})</span>
                            <span>${fmtMoney(p.amount)} • <span class="num">${pct}%</span></span>
                          </div>
                          <div class="progress-track">
                            <div class="progress-fill" style="width:${pct}%;background:${payColors[p.payment_method] || "#0f766e"}"></div>
                          </div>
                        </div>
                      `;
                    })
                    .join("")
                : `<div class="empty-state">لا توجد مدفوعات بعد</div>`
            }
          </div>
        </div>
      </div>

      <div class="grid grid-dashboard-main mt-16">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">${I.invoice} <span>أحدث الفواتير</span></h2>
            <button class="btn btn-secondary btn-sm" id="dash-go-invoices">عرض الكل</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>رقم الفاتورة</th>
                  <th>العميل</th>
                  <th>الدفع</th>
                  <th>الحالة</th>
                  <th>الإجمالي</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                ${data.recent_invoices
                  .map((inv) => {
                    const st = STATUS_META[inv.status] || STATUS_META.paid;
                    return `
                      <tr>
                        <td><span class="code-chip">${esc(inv.invoice_number)}</span></td>
                        <td><strong>${esc(inv.customer_name)}</strong></td>
                        <td>${PAYMENT_LABELS[inv.payment_method] || inv.payment_method}</td>
                        <td><span class="badge ${st.cls}">${st.label}</span></td>
                        <td><strong>${fmtMoney(inv.total)}</strong></td>
                        <td>
                          <button class="btn btn-soft btn-sm js-open-inv" data-id="${inv.id}">عرض / QR</button>
                        </td>
                      </tr>
                    `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">${I.alert} <span>تنبيهات المخزون</span></h2>
            <button class="btn btn-secondary btn-sm" id="dash-go-products">إدارة المخزون</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>QR</th>
                  <th>المتاح</th>
                </tr>
              </thead>
              <tbody>
                ${
                  data.low_stock_products.length
                    ? data.low_stock_products
                        .map(
                          (p) => `
                            <tr>
                              <td><strong>${esc(p.name)}</strong><div style="font-size:11px;color:var(--text-muted)">${esc(p.category_name || "")}</div></td>
                              <td><span class="code-chip">${esc(p.qr_code)}</span></td>
                              <td><span class="badge ${p.stock_qty <= 2 ? "badge-danger" : "badge-warning"}">${fmtNum(p.stock_qty)} ${esc(p.unit)}</span></td>
                            </tr>
                          `
                        )
                        .join("")
                    : `<tr><td colspan="3" class="empty-state">جميع الأصناف متوفرة بكميات جيدة ✓</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    window.Charts.renderBarChart(
      document.getElementById("dash-sales-chart"),
      data.daily_series,
      data.currency_symbol
    );

    container.querySelector("#dash-go-reports").onclick = () => navigate("reports");
    container.querySelector("#dash-go-invoices").onclick = () => navigate("invoices");
    container.querySelector("#dash-go-products").onclick = () => navigate("products");
    container.querySelectorAll(".js-open-inv").forEach((btn) => {
      btn.onclick = () => openInvoiceModal(Number(btn.dataset.id));
    });
  }

  // ==================== 2) POS / QR SCANNER ====================

  function addToCart(product) {
    if (!product || Number(product.stock_qty) <= 0) {
      toast(`المنتج «${product?.name || ""}» غير متوفر في المخزون حالياً`, "error");
      return;
    }
    const existing = state.cart.find((c) => c.product_id === product.id);
    if (existing) {
      if (existing.quantity + 1 > Number(product.stock_qty)) {
        toast(`وصلت للحد الأقصى المتاح في المخزون (${product.stock_qty})`, "error");
        return;
      }
      existing.quantity += 1;
    } else {
      state.cart.push({
        product_id: product.id,
        name: product.name,
        sku: product.sku,
        qr_code: product.qr_code,
        unit: product.unit,
        unit_price: Number(product.sale_price),
        max_stock: Number(product.stock_qty),
        tax_exempt: !!product.tax_exempt,
        quantity: 1,
      });
    }
    state.lastAddedProductId = product.id;
    updateNavBadges();
  }

  function calcCartTotals() {
    let subtotal = 0;
    let taxableSub = 0;
    for (const item of state.cart) {
      const lt = item.unit_price * item.quantity;
      subtotal += lt;
      if (!item.tax_exempt) taxableSub += lt;
    }
    const discVal = Math.max(0, Number(state.discountValue || 0));
    const discountAmount =
      state.discountType === "percent"
        ? subtotal * (Math.min(100, discVal) / 100)
        : Math.min(discVal, subtotal);
    const ratio = subtotal > 0 ? (subtotal - discountAmount) / subtotal : 1;
    const taxRate = state.applyTax ? Number(state.settings.tax_rate || 14) : 0;
    const taxAmount = taxableSub * ratio * (taxRate / 100);
    const total = Math.max(0, subtotal - discountAmount + taxAmount);
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      discountAmount: Math.round(discountAmount * 100) / 100,
      taxRate,
      taxAmount: Math.round(taxAmount * 100) / 100,
      total: Math.round(total * 100) / 100,
    };
  }

  function renderPOS(container) {
    const quickChips = state.products.slice(0, 5);
    container.innerHTML = `
      <div class="pos-layout">
        <div>
          <div class="scanner-hero" id="scanner-hero-box">
            <div class="scanner-hero-top">
              <div class="scanner-hero-title">
                <div class="scanner-icon-box">${I.qr}</div>
                <div>
                  <div style="font-size:15px;font-weight:800;color:var(--text-primary)">منطقة مسح الـ QR الفوري</div>
                  <div style="font-size:12px;color:var(--text-secondary)">وجّه جهاز الـ USB / Bluetooth Scanner نحو ملصق المنتج أو أدخل الرمز واضغط Enter</div>
                </div>
              </div>
              <span class="badge badge-teal">تلقائي • تصحيح لوحة عربية</span>
            </div>

            <form class="scanner-input-row" id="pos-scan-form" autocomplete="off">
              <input
                type="text"
                id="pos-scan-input"
                placeholder="مثال: QR-1001 أو امسح كود الفاتورة INV-2026-0001..."
                autofocus
              />
              <button type="submit" class="btn btn-primary">
                ${I.qr} <span>قراءة وإضافة</span>
              </button>
            </form>

            <div class="quick-qr-chips">
              <span>تجربة مسح سريع:</span>
              ${quickChips
                .map(
                  (p) => `<button type="button" class="qr-demo-chip js-demo-scan" data-code="${esc(p.qr_code)}" title="${esc(p.name)}">${esc(p.qr_code)}</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="toolbar">
            <div class="search-box">
              ${I.search}
              <input type="text" id="pos-search-input" value="${esc(state.posSearch)}" placeholder="ابحث باسم المنتج أو الكود..." />
            </div>
            <div class="filter-pills" id="pos-cat-pills"></div>
          </div>

          <div class="products-grid" id="pos-products-grid"></div>
        </div>

        <!-- Cart Panel -->
        <aside class="card cart-panel" id="pos-cart-panel"></aside>
      </div>
    `;

    // Wire scan form
    document.getElementById("pos-scan-form").onsubmit = async (e) => {
      e.preventDefault();
      const input = document.getElementById("pos-scan-input");
      const val = input.value.trim();
      if (!val) return;
      input.value = "";
      await handleUnifiedScan(val, { source: "POS Input" });
      input.focus();
    };

    container.querySelectorAll(".js-demo-scan").forEach((btn) => {
      btn.onclick = () => handleUnifiedScan(btn.dataset.code, { source: "Quick Demo" });
    });

    document.getElementById("pos-search-input").oninput = (e) => {
      state.posSearch = e.target.value;
      renderPOSProductsGrid();
    };

    renderPOSCategoryPills();
    renderPOSProductsGrid();
    renderCartPanel();
  }

  function renderPOSCategoryPills() {
    const wrap = document.getElementById("pos-cat-pills");
    if (!wrap) return;
    wrap.innerHTML =
      `<button class="pill-btn ${state.posCategoryId === null ? "active" : ""}" data-cat="">الكل (${state.products.length})</button>` +
      state.categories
        .map(
          (c) =>
            `<button class="pill-btn ${state.posCategoryId === c.id ? "active" : ""}" data-cat="${c.id}">${esc(c.name)}</button>`
        )
        .join("");
    wrap.querySelectorAll(".pill-btn").forEach((btn) => {
      btn.onclick = () => {
        state.posCategoryId = btn.dataset.cat ? Number(btn.dataset.cat) : null;
        renderPOSCategoryPills();
        renderPOSProductsGrid();
      };
    });
  }

  function renderPOSProductsGrid() {
    const grid = document.getElementById("pos-products-grid");
    if (!grid) return;
    const q = state.posSearch.trim().toLowerCase();
    const list = state.products.filter((p) => {
      if (state.posCategoryId !== null && p.category_id !== state.posCategoryId) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.qr_code.toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (!list.length) {
      grid.innerHTML = `<div class="card" style="grid-column:1/-1;"><div class="empty-state">لا توجد منتجات مطابقة للبحث</div></div>`;
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const out = Number(p.stock_qty) <= 0;
        const low = Number(p.stock_qty) <= Number(p.min_stock);
        return `
          <button type="button" class="pos-product-card ${out ? "out-of-stock" : ""}" data-id="${p.id}">
            <div class="flex items-center justify-between gap-8">
              <span class="code-chip">${esc(p.qr_code)}</span>
              <span class="badge ${out ? "badge-danger" : low ? "badge-warning" : "badge-success"}">${out ? "نفد" : `${p.stock_qty} ${esc(p.unit)}`}</span>
            </div>
            <div class="pos-product-name">${esc(p.name)}</div>
            <div class="pos-product-meta">
              <div class="pos-product-price">${fmtMoney(p.sale_price)}</div>
              <img class="pos-product-qr-mini" src="/api/products/${p.id}/qr.svg" alt="QR ${esc(p.qr_code)}" loading="lazy" />
            </div>
          </button>
        `;
      })
      .join("");

    grid.querySelectorAll(".pos-product-card").forEach((card) => {
      card.onclick = () => {
        const prod = state.products.find((x) => x.id === Number(card.dataset.id));
        if (!prod) return;
        addToCart(prod);
        window.QRScanner.beep("ok");
        renderCartPanel();
      };
    });
  }

  function renderCartPanel() {
    const panel = document.getElementById("pos-cart-panel");
    if (!panel) return;
    const totals = calcCartTotals();
    const paidNum = state.paidAmount === "" ? (state.paymentMethod === "credit" ? 0 : totals.total) : Number(state.paidAmount || 0);
    const changeAmt = Math.max(0, Math.round((paidNum - totals.total) * 100) / 100);
    const remainingAmt = Math.max(0, Math.round((totals.total - paidNum) * 100) / 100);

    panel.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">${I.cart} <span>سلة الفاتورة (${state.cart.reduce((s, i) => s + i.quantity, 0)})</span></h2>
        ${state.cart.length ? `<button class="btn btn-danger-soft btn-sm" id="cart-clear-btn">إفراغ</button>` : ""}
      </div>

      <div style="padding:12px 16px 0;display:flex;gap:8px;">
        <select class="form-select" id="cart-customer-select" style="flex:1">
          <option value="">عميل نقدي (بدون تسجيل)</option>
          ${state.customers
            .map(
              (c) => `<option value="${c.id}" ${String(state.selectedCustomerId) === String(c.id) ? "selected" : ""}>${esc(c.name)}</option>`
            )
            .join("")}
        </select>
        <button class="btn btn-icon" id="cart-add-cust-btn" title="إضافة عميل جديد">${I.plus}</button>
      </div>

      <div class="cart-items" id="cart-items-list">
        ${
          state.cart.length
            ? state.cart
                .map(
                  (item) => `
                  <div class="cart-item ${item.product_id === state.lastAddedProductId ? "highlight" : ""}">
                    <div class="cart-item-head">
                      <div>
                        <div class="cart-item-name">${esc(item.name)}</div>
                        <div style="font-size:11px;color:var(--text-muted)">${esc(item.qr_code)} • ${fmtMoney(item.unit_price)}</div>
                      </div>
                      <button class="btn btn-icon" style="width:26px;height:26px;color:var(--danger);border-color:transparent;background:transparent;" data-remove="${item.product_id}">${I.trash}</button>
                    </div>
                    <div class="cart-item-controls">
                      <div class="qty-stepper">
                        <button type="button" data-inc="${item.product_id}">+</button>
                        <span class="num">${item.quantity}</span>
                        <button type="button" data-dec="${item.product_id}">−</button>
                      </div>
                      <strong>${fmtMoney(item.unit_price * item.quantity)}</strong>
                    </div>
                  </div>
                `
                )
                .join("")
            : `<div class="cart-empty">${I.qr}<div style="font-weight:700;margin-top:4px;">السلة فارغة</div><div style="font-size:12px;">امسح كود QR للمنتج أو اختره من القائمة</div></div>`
        }
      </div>

      <div class="cart-summary">
        <div class="flex gap-8 items-center">
          <div style="flex:1">
            <label style="font-size:11px;font-weight:700;color:var(--text-muted)">الخصم</label>
            <div class="flex gap-8" style="gap:4px">
              <input type="number" min="0" step="0.5" class="form-input" id="cart-disc-val" value="${state.discountValue}" style="padding:5px 8px;height:32px;" />
              <select class="form-select" id="cart-disc-type" style="width:74px;padding:4px 6px;height:32px;">
                <option value="fixed" ${state.discountType === "fixed" ? "selected" : ""}>${esc(currency())}</option>
                <option value="percent" ${state.discountType === "percent" ? "selected" : ""}>%</option>
              </select>
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;margin-top:16px;cursor:pointer;">
            <input type="checkbox" id="cart-tax-toggle" ${state.applyTax ? "checked" : ""} />
            <span>ضريبة ${esc(state.settings.tax_rate || 14)}%</span>
          </label>
        </div>

        <div class="summary-row"><span>المجموع الفرعي</span><span>${fmtMoney(totals.subtotal)}</span></div>
        ${totals.discountAmount > 0 ? `<div class="summary-row" style="color:var(--danger)"><span>الخصم</span><span>- ${fmtMoney(totals.discountAmount)}</span></div>` : ""}
        <div class="summary-row"><span>ضريبة القيمة المضافة (${totals.taxRate}%)</span><span>${fmtMoney(totals.taxAmount)}</span></div>
        <div class="summary-row total"><span>الإجمالي النهائي</span><span>${fmtMoney(totals.total)}</span></div>

        <div class="pay-methods">
          ${Object.entries(PAYMENT_LABELS)
            .map(
              ([k, label]) => `<button type="button" class="pay-btn ${state.paymentMethod === k ? "active" : ""}" data-pay="${k}">${label.split(" ")[0]}</button>`
            )
            .join("")}
        </div>

        <div class="flex gap-8 items-center">
          <div style="flex:1">
            <label style="font-size:11px;font-weight:700;color:var(--text-muted)">المبلغ المدفوع</label>
            <input type="number" min="0" step="0.5" class="form-input num" id="cart-paid-input" placeholder="${totals.total.toFixed(2)}" value="${esc(state.paidAmount)}" style="padding:6px 10px;height:36px;font-weight:700;text-align:left;" />
          </div>
          <div style="min-width:110px;text-align:left">
            <div style="font-size:11px;font-weight:700;color:var(--text-muted)">${remainingAmt > 0 ? "المتبقي (آجل)" : "الباقي للعميل"}</div>
            <div style="font-size:14px;font-weight:800;color:${remainingAmt > 0 ? "var(--warning)" : "var(--success)"}">${fmtMoney(remainingAmt > 0 ? remainingAmt : changeAmt)}</div>
          </div>
        </div>

        <div class="quick-cash-row">
          <button type="button" class="quick-cash-btn" data-cash="${totals.total.toFixed(2)}">كامل المبلغ</button>
          <button type="button" class="quick-cash-btn" data-cash="500">500</button>
          <button type="button" class="quick-cash-btn" data-cash="1000">1000</button>
          <button type="button" class="quick-cash-btn" data-cash="2000">2000</button>
          <button type="button" class="quick-cash-btn" data-cash="5000">5000</button>
        </div>

        <button type="button" class="btn btn-primary btn-lg" id="issue-invoice-btn" ${state.cart.length ? "" : "disabled"} style="width:100%;margin-top:4px;">
          ${I.qr} <span>إصدار الفاتورة وتوليد QR (F9)</span>
        </button>
      </div>
    `;

    // Clear highlight after first paint
    state.lastAddedProductId = null;

    const clearBtn = panel.querySelector("#cart-clear-btn");
    if (clearBtn) {
      clearBtn.onclick = () => {
        state.cart = [];
        state.paidAmount = "";
        state.discountValue = 0;
        updateNavBadges();
        renderCartPanel();
      };
    }

    panel.querySelector("#cart-customer-select").onchange = (e) => {
      state.selectedCustomerId = e.target.value;
    };
    panel.querySelector("#cart-add-cust-btn").onclick = () => openCustomerFormModal(null, () => renderCartPanel());

    panel.querySelectorAll("[data-inc]").forEach((btn) => {
      btn.onclick = () => {
        const it = state.cart.find((c) => c.product_id === Number(btn.dataset.inc));
        if (it && it.quantity + 1 <= it.max_stock) it.quantity += 1;
        else toast("تم الوصول للحد الأقصى للمخزون", "error");
        updateNavBadges();
        renderCartPanel();
      };
    });
    panel.querySelectorAll("[data-dec]").forEach((btn) => {
      btn.onclick = () => {
        const id = Number(btn.dataset.dec);
        const it = state.cart.find((c) => c.product_id === id);
        if (!it) return;
        if (it.quantity > 1) it.quantity -= 1;
        else state.cart = state.cart.filter((c) => c.product_id !== id);
        updateNavBadges();
        renderCartPanel();
      };
    });
    panel.querySelectorAll("[data-remove]").forEach((btn) => {
      btn.onclick = () => {
        state.cart = state.cart.filter((c) => c.product_id !== Number(btn.dataset.remove));
        updateNavBadges();
        renderCartPanel();
      };
    });

    panel.querySelector("#cart-disc-val").onchange = (e) => {
      state.discountValue = Number(e.target.value || 0);
      renderCartPanel();
    };
    panel.querySelector("#cart-disc-type").onchange = (e) => {
      state.discountType = e.target.value;
      renderCartPanel();
    };
    panel.querySelector("#cart-tax-toggle").onchange = (e) => {
      state.applyTax = e.target.checked;
      renderCartPanel();
    };
    panel.querySelectorAll("[data-pay]").forEach((btn) => {
      btn.onclick = () => {
        state.paymentMethod = btn.dataset.pay;
        state.paidAmount = state.paymentMethod === "credit" ? "0" : "";
        renderCartPanel();
      };
    });
    panel.querySelector("#cart-paid-input").oninput = (e) => {
      state.paidAmount = e.target.value;
    };
    panel.querySelector("#cart-paid-input").onchange = (e) => {
      state.paidAmount = e.target.value;
      renderCartPanel();
    };
    panel.querySelectorAll("[data-cash]").forEach((btn) => {
      btn.onclick = () => {
        state.paidAmount = btn.dataset.cash;
        renderCartPanel();
      };
    });
    panel.querySelector("#issue-invoice-btn").onclick = submitInvoice;
  }

  async function submitInvoice() {
    if (!state.cart.length) return;
    const totals = calcCartTotals();
    const payload = {
      customer_id: state.selectedCustomerId ? Number(state.selectedCustomerId) : null,
      items: state.cart.map((c) => ({
        product_id: c.product_id,
        quantity: c.quantity,
        unit_price: c.unit_price,
      })),
      discount_type: state.discountType,
      discount_value: Number(state.discountValue || 0),
      payment_method: state.paymentMethod,
      paid_amount:
        state.paidAmount !== ""
          ? Number(state.paidAmount)
          : state.paymentMethod === "credit"
          ? 0
          : totals.total,
      apply_tax: state.applyTax,
      notes: state.invoiceNotes || "",
    };

    try {
      const btn = document.getElementById("issue-invoice-btn");
      if (btn) btn.disabled = true;
      const created = await api("/api/invoices", { method: "POST", body: payload });
      window.QRScanner.beep("ok");
      toast(`تم إصدار الفاتورة ${created.invoice_number} وحفظها في SQLite`, "success");

      // Reset cart & refresh stock from SQLite
      state.cart = [];
      state.discountValue = 0;
      state.paidAmount = "";
      state.selectedCustomerId = "";
      state.invoiceNotes = "";
      await refreshCoreData();
      if (state.currentView === "pos") {
        renderPOSProductsGrid();
        renderCartPanel();
      }
      openInvoiceModal(created.id, state.settings.paper_size || "a4");
    } catch (err) {
      window.QRScanner.beep("err");
      toast(err.message, "error");
      const btn = document.getElementById("issue-invoice-btn");
      if (btn) btn.disabled = false;
    }
  }

  // ==================== INVOICE PREVIEW / PRINT / QR MODAL ====================

  async function openInvoiceModal(invoiceId, defaultTab = "a4") {
    const inv = await api(`/api/invoices/${invoiceId}`);
    state.activeInvoiceModal = { inv, tab: defaultTab, qrMode: "default" };
    renderInvoiceModalContent();
  }

  function renderInvoiceModalContent() {
    const ctx = state.activeInvoiceModal;
    if (!ctx) return;
    const { inv, tab, qrMode } = ctx;
    const s = state.settings;
    const st = STATUS_META[inv.status] || STATUS_META.paid;
    const qrSrc = `/api/invoices/${inv.id}/qr.svg?mode=${qrMode}&t=${Date.now()}`;
    const remaining = Math.max(0, Number(inv.total) - Number(inv.paid_amount));

    const a4Html = `
      <div class="invoice-paper-a4">
        <div class="inv-header">
          <div>
            <h2 class="inv-store-name">${esc(s.store_name || "المتجر")}</h2>
            <div class="inv-store-meta">
              ${esc(s.store_subtitle || "")}<br/>
              ${esc(s.store_address || "")}<br/>
              هاتف: <span class="num">${esc(s.store_phone || "")}</span> • الرقم الضريبي: <span class="num">${esc(s.tax_number || "")}</span> • س.ت: <span class="num">${esc(s.commercial_reg || "")}</span>
            </div>
          </div>
          <div class="inv-qr-box">
            <img src="${qrSrc}" alt="QR ${esc(inv.invoice_number)}" />
            <span style="font-size:10px;font-weight:700;color:var(--text-muted)">امسح للتحقق</span>
          </div>
        </div>

        <div class="inv-meta-grid">
          <div class="inv-info-box">
            <h4>بيانات الفاتورة</h4>
            <div><strong>رقم الفاتورة:</strong> <span class="code-chip">${esc(inv.invoice_number)}</span></div>
            <div><strong>التاريخ والوقت:</strong> <span class="num">${esc(inv.created_at)}</span></div>
            <div><strong>طريقة الدفع:</strong> ${PAYMENT_LABELS[inv.payment_method] || inv.payment_method}</div>
            <div><strong>الحالة:</strong> <span class="badge ${st.cls}">${st.label}</span></div>
          </div>
          <div class="inv-info-box">
            <h4>بيانات العميل</h4>
            <div><strong>الاسم:</strong> ${esc(inv.customer_name)}</div>
            ${inv.customer_phone ? `<div><strong>الهاتف:</strong> <span class="num">${esc(inv.customer_phone)}</span></div>` : ""}
            ${inv.customer_address ? `<div><strong>العنوان:</strong> ${esc(inv.customer_address)}</div>` : ""}
            ${inv.customer_tax_number ? `<div><strong>الرقم الضريبي:</strong> <span class="num">${esc(inv.customer_tax_number)}</span></div>` : ""}
          </div>
        </div>

        <table class="data-table" style="border:1px solid var(--border-color);border-radius:10px;overflow:hidden;">
          <thead>
            <tr>
              <th>#</th>
              <th>الصنف</th>
              <th>كود QR</th>
              <th>الكمية</th>
              <th>سعر الوحدة</th>
              <th>الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            ${inv.items
              .map(
                (it, idx) => `
                  <tr>
                    <td class="num">${idx + 1}</td>
                    <td><strong>${esc(it.product_name)}</strong></td>
                    <td><span class="code-chip">${esc(it.qr_code)}</span></td>
                    <td>${fmtNum(it.quantity)} ${esc(it.unit)}</td>
                    <td>${fmtMoney(it.unit_price)}</td>
                    <td><strong>${fmtMoney(it.line_total)}</strong></td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>

        <div class="inv-totals-box">
          <div class="summary-row"><span>المجموع الفرعي</span><span>${fmtMoney(inv.subtotal)}</span></div>
          ${inv.discount_amount > 0 ? `<div class="summary-row" style="color:var(--danger)"><span>الخصم</span><span>- ${fmtMoney(inv.discount_amount)}</span></div>` : ""}
          <div class="summary-row"><span>ضريبة القيمة المضافة (${inv.tax_rate}%)</span><span>${fmtMoney(inv.tax_amount)}</span></div>
          <div class="summary-row total"><span>الإجمالي النهائي</span><span>${fmtMoney(inv.total)}</span></div>
          <div class="summary-row"><span>المدفوع</span><span>${fmtMoney(inv.paid_amount)}</span></div>
          ${inv.change_amount > 0 ? `<div class="summary-row"><span>الباقي للعميل</span><span>${fmtMoney(inv.change_amount)}</span></div>` : ""}
          ${remaining > 0.01 && inv.status !== "refunded" ? `<div class="summary-row" style="color:var(--warning);font-weight:800;"><span>المتبقي</span><span>${fmtMoney(remaining)}</span></div>` : ""}
        </div>

        ${inv.notes ? `<div class="mt-16" style="font-size:12px;color:var(--text-secondary)"><strong>ملاحظات:</strong> ${esc(inv.notes)}</div>` : ""}
        <div class="inv-footer-note">${esc(s.invoice_footer || "")}</div>
      </div>
    `;

    const thermalHtml = `
      <div class="thermal-receipt">
        <div class="center">
          <div style="font-size:15px;font-weight:800;">${esc(s.store_name || "")}</div>
          <div style="font-size:11px;">${esc(s.store_address || "")}</div>
          <div style="font-size:11px;">هاتف: <span class="num">${esc(s.store_phone || "")}</span> | ضريبي: <span class="num">${esc(s.tax_number || "")}</span></div>
        </div>
        <div class="thermal-divider"></div>
        <div class="thermal-row"><span>فاتورة:</span><strong class="num">${esc(inv.invoice_number)}</strong></div>
        <div class="thermal-row"><span>التاريخ:</span><span class="num">${esc(inv.created_at)}</span></div>
        <div class="thermal-row"><span>العميل:</span><span>${esc(inv.customer_name)}</span></div>
        <div class="thermal-row"><span>الدفع:</span><span>${PAYMENT_LABELS[inv.payment_method] || inv.payment_method} (${st.label})</span></div>
        <div class="thermal-divider"></div>
        ${inv.items
          .map(
            (it) => `
              <div style="margin-bottom:5px;">
                <div style="font-weight:700;">${esc(it.product_name)}</div>
                <div class="thermal-row" style="font-size:11px;">
                  <span>${it.quantity} × ${Number(it.unit_price).toFixed(2)}</span>
                  <strong>${Number(it.line_total).toFixed(2)} ${esc(currency())}</strong>
                </div>
              </div>
            `
          )
          .join("")}
        <div class="thermal-divider"></div>
        <div class="thermal-row"><span>الفرعي:</span><span class="num">${Number(inv.subtotal).toFixed(2)}</span></div>
        ${inv.discount_amount > 0 ? `<div class="thermal-row"><span>الخصم:</span><span class="num">-${Number(inv.discount_amount).toFixed(2)}</span></div>` : ""}
        <div class="thermal-row"><span>الضريبة (${inv.tax_rate}%):</span><span class="num">${Number(inv.tax_amount).toFixed(2)}</span></div>
        <div class="thermal-row" style="font-size:15px;font-weight:800;margin-top:4px;"><span>الإجمالي:</span><span class="num">${Number(inv.total).toFixed(2)} ${esc(currency())}</span></div>
        <div class="thermal-row"><span>المدفوع:</span><span class="num">${Number(inv.paid_amount).toFixed(2)}</span></div>
        <div class="thermal-qr">
          <img src="${qrSrc}" alt="QR" />
          <div style="font-size:10px;margin-top:3px;">امسح للتحقق أو المرتجع</div>
        </div>
        <div class="thermal-divider"></div>
        <div class="center" style="font-size:10.5px;">${esc(s.invoice_footer || "")}</div>
      </div>
    `;

    const tlv = inv.decoded_tlv || {};
    const qrInspectorHtml = `
      <div class="grid grid-2">
        <div class="card">
          <div class="card-header"><h4 class="card-title">${I.qr} رمز الـ QR المولّد</h4></div>
          <div class="card-body" style="text-align:center;">
            <img src="${qrSrc}" style="width:190px;height:190px;border:1px solid var(--border-color);border-radius:12px;padding:10px;background:#fff;" />
            <div class="flex gap-8 justify-between mt-16" style="justify-content:center;">
              <button class="pill-btn ${qrMode === "default" ? "active" : ""}" data-qrmode="default">الافتراضي (JSON)</button>
              <button class="pill-btn ${qrMode === "tlv" ? "active" : ""}" data-qrmode="tlv">TLV ضريبي</button>
              <button class="pill-btn ${qrMode === "compact" ? "active" : ""}" data-qrmode="compact">رقم الفاتورة</button>
            </div>
          </div>
        </div>
        <div class="flex" style="flex-direction:column;gap:12px;">
          <div class="inv-info-box">
            <h4>الحقول المفككة (TLV Tags 1–5)</h4>
            <div><strong>Tag 1 (البائع):</strong> ${esc(tlv.seller_name)}</div>
            <div><strong>Tag 2 (الرقم الضريبي):</strong> <span class="num">${esc(tlv.tax_number)}</span></div>
            <div><strong>Tag 3 (الوقت):</strong> <span class="num">${esc(tlv.timestamp)}</span></div>
            <div><strong>Tag 4 (الإجمالي):</strong> <span class="num">${esc(tlv.total)}</span></div>
            <div><strong>Tag 5 (الضريبة):</strong> <span class="num">${esc(tlv.vat)}</span></div>
          </div>
          <div>
            <div style="font-size:12px;font-weight:700;margin-bottom:4px;">نص JSON المدمج في QR:</div>
            <div class="raw-code-box">${esc(inv.qr_payload)}</div>
          </div>
          <div>
            <div style="font-size:12px;font-weight:700;margin-bottom:4px;">سلسلة Base64 TLV (متوافقة مع تطبيقات الفاتورة الإلكترونية):</div>
            <div class="raw-code-box">${esc(inv.qr_tlv)}</div>
          </div>
        </div>
      </div>
    `;

    const body = `
      <div class="tabs no-print">
        <button class="tab-btn ${tab === "a4" ? "active" : ""}" data-tab="a4">فاتورة A4 احترافية</button>
        <button class="tab-btn ${tab === "thermal" ? "active" : ""}" data-tab="thermal">إيصال حراري 80mm</button>
        <button class="tab-btn ${tab === "qr" ? "active" : ""}" data-tab="qr">فحص بيانات الـ QR</button>
      </div>
      <div id="inv-modal-content">${tab === "a4" ? a4Html : tab === "thermal" ? thermalHtml : qrInspectorHtml}</div>
    `;

    const footer = `
      ${
        inv.status !== "refunded" && remaining > 0.01
          ? `<button class="btn btn-soft" id="inv-add-payment-btn">${I.money} <span>تسجيل دفعة</span></button>`
          : ""
      }
      ${
        inv.status !== "refunded"
          ? `<button class="btn btn-danger-soft" id="inv-refund-btn">${I.refund} <span>عمل مرتجع</span></button>`
          : ""
      }
      <button class="btn btn-secondary" id="inv-dl-qr-btn">${I.download} <span>تحميل QR</span></button>
      <button class="btn btn-primary" id="inv-print-btn">${I.printer} <span>طباعة</span></button>
      <button class="btn btn-secondary" id="inv-close-btn">إغلاق</button>
    `;

    openModal({
      title: `فاتورة ${inv.invoice_number}`,
      body,
      footer,
      wide: true,
      onMount: (root) => {
        root.querySelectorAll("[data-tab]").forEach((b) => {
          b.onclick = () => {
            ctx.tab = b.dataset.tab;
            renderInvoiceModalContent();
          };
        });
        root.querySelectorAll("[data-qrmode]").forEach((b) => {
          b.onclick = () => {
            ctx.qrMode = b.dataset.qrmode;
            renderInvoiceModalContent();
          };
        });
      },
    });

    document.getElementById("inv-close-btn").onclick = closeModal;
    document.getElementById("inv-print-btn").onclick = () => {
      document.body.classList.add("printing-modal");
      window.print();
      setTimeout(() => document.body.classList.remove("printing-modal"), 400);
    };
    document.getElementById("inv-dl-qr-btn").onclick = () => {
      const a = document.createElement("a");
      a.href = `/api/qr/png?data=${encodeURIComponent(qrMode === "tlv" ? inv.qr_tlv : inv.invoice_number)}`;
      a.download = `${inv.invoice_number}-qr.png`;
      a.click();
    };
    const refundBtn = document.getElementById("inv-refund-btn");
    if (refundBtn) {
      refundBtn.onclick = async () => {
        try {
          await api(`/api/invoices/${inv.id}/refund`, { method: "POST" });
          toast(`تم عمل مرتجع للفاتورة ${inv.invoice_number} وإعادة الكميات للمخزون`, "success");
          await refreshCoreData();
          await openInvoiceModal(inv.id, tab);
          if (state.currentView === "invoices") renderInvoices(document.getElementById("page-content"));
        } catch (err) {
          toast(err.message, "error");
        }
      };
    }
    const payBtn = document.getElementById("inv-add-payment-btn");
    if (payBtn) {
      payBtn.onclick = () => {
        openModal({
          title: `تسجيل دفعة للفاتورة ${inv.invoice_number}`,
          body: `
            <div class="form-group mb-12">
              <label class="form-label">المبلغ المتبقي حالياً: ${fmtMoney(remaining)}</label>
              <input type="number" id="pay-amt-in" class="form-input num" step="0.5" min="1" max="${remaining}" value="${remaining.toFixed(2)}" />
            </div>
            <div class="form-group">
              <label class="form-label">طريقة السداد</label>
              <select id="pay-method-in" class="form-select">
                <option value="cash">نقداً</option>
                <option value="card">بطاقة بنكية</option>
                <option value="transfer">تحويل بنكي</option>
              </select>
            </div>
          `,
          footer: `
            <button class="btn btn-primary" id="save-pay-btn">حفظ الدفعة</button>
            <button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إلغاء</button>
          `,
        });
        document.getElementById("save-pay-btn").onclick = async () => {
          try {
            await api(`/api/invoices/${inv.id}/pay`, {
              method: "POST",
              body: {
                amount: Number(document.getElementById("pay-amt-in").value),
                payment_method: document.getElementById("pay-method-in").value,
              },
            });
            toast("تم تسجيل الدفعة بنجاح", "success");
            await openInvoiceModal(inv.id, "a4");
          } catch (err) {
            toast(err.message, "error");
          }
        };
      };
    }
  }

  // ==================== 3) INVOICES HISTORY ====================

  async function renderInvoices(container) {
    const qs = new URLSearchParams();
    if (state.invFilterSearch) qs.set("search", state.invFilterSearch);
    if (state.invFilterStatus) qs.set("status", state.invFilterStatus);
    if (state.invFilterPay) qs.set("payment_method", state.invFilterPay);
    const invoices = await api(`/api/invoices?${qs.toString()}`);

    container.innerHTML = `
      <div class="toolbar">
        <div class="search-box">
          ${I.search}
          <input type="text" id="inv-search" value="${esc(state.invFilterSearch)}" placeholder="ابحث برقم الفاتورة أو اسم العميل..." />
        </div>
        <div class="flex gap-8 flex-wrap">
          <select class="form-select" id="inv-status-filter" style="width:150px;">
            <option value="">كل الحالات</option>
            <option value="paid" ${state.invFilterStatus === "paid" ? "selected" : ""}>مدفوعة</option>
            <option value="partial" ${state.invFilterStatus === "partial" ? "selected" : ""}>مدفوعة جزئياً</option>
            <option value="unpaid" ${state.invFilterStatus === "unpaid" ? "selected" : ""}>غير مدفوعة</option>
            <option value="refunded" ${state.invFilterStatus === "refunded" ? "selected" : ""}>مرتجعة</option>
          </select>
          <select class="form-select" id="inv-pay-filter" style="width:150px;">
            <option value="">كل طرق الدفع</option>
            <option value="cash" ${state.invFilterPay === "cash" ? "selected" : ""}>نقداً</option>
            <option value="card" ${state.invFilterPay === "card" ? "selected" : ""}>بطاقة بنكية</option>
            <option value="transfer" ${state.invFilterPay === "transfer" ? "selected" : ""}>تحويل بنكي</option>
            <option value="credit" ${state.invFilterPay === "credit" ? "selected" : ""}>آجل</option>
          </select>
          <a href="/api/reports/export.csv" class="btn btn-secondary">${I.download} <span>تصدير CSV</span></a>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>رقم الفاتورة</th>
                <th>التاريخ</th>
                <th>العميل</th>
                <th>الأصناف</th>
                <th>الضريبة</th>
                <th>الإجمالي</th>
                <th>المدفوع</th>
                <th>الدفع</th>
                <th>الحالة</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              ${
                invoices.length
                  ? invoices
                      .map((inv) => {
                        const st = STATUS_META[inv.status] || STATUS_META.paid;
                        return `
                          <tr>
                            <td><span class="code-chip">${esc(inv.invoice_number)}</span></td>
                            <td><span class="num" style="font-size:12px;">${esc(inv.created_at)}</span></td>
                            <td><strong>${esc(inv.customer_name)}</strong></td>
                            <td class="num">${inv.items_count}</td>
                            <td>${fmtMoney(inv.tax_amount)}</td>
                            <td><strong>${fmtMoney(inv.total)}</strong></td>
                            <td>${fmtMoney(inv.paid_amount)}</td>
                            <td>${PAYMENT_LABELS[inv.payment_method] || inv.payment_method}</td>
                            <td><span class="badge ${st.cls}">${st.label}</span></td>
                            <td>
                              <div class="flex gap-8" style="gap:5px;">
                                <button class="btn btn-soft btn-sm js-inv-view" data-id="${inv.id}">${I.eye} <span>عرض</span></button>
                                <button class="btn btn-secondary btn-sm js-inv-thermal" data-id="${inv.id}" title="إيصال حراري">${I.printer}</button>
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join("")
                  : `<tr><td colspan="10" class="empty-state">لا توجد فواتير مطابقة</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector("#inv-search").oninput = (e) => {
      state.invFilterSearch = e.target.value;
      clearTimeout(window._invT);
      window._invT = setTimeout(() => renderInvoices(container), 180);
    };
    container.querySelector("#inv-status-filter").onchange = (e) => {
      state.invFilterStatus = e.target.value;
      renderInvoices(container);
    };
    container.querySelector("#inv-pay-filter").onchange = (e) => {
      state.invFilterPay = e.target.value;
      renderInvoices(container);
    };
    container.querySelectorAll(".js-inv-view").forEach((b) => {
      b.onclick = () => openInvoiceModal(Number(b.dataset.id), "a4");
    });
    container.querySelectorAll(".js-inv-thermal").forEach((b) => {
      b.onclick = () => openInvoiceModal(Number(b.dataset.id), "thermal");
    });
  }

  // ==================== 4) PRODUCTS & INVENTORY ====================

  async function renderProducts(container) {
    const qs = new URLSearchParams();
    if (state.prodFilterSearch) qs.set("search", state.prodFilterSearch);
    if (state.prodFilterCat) qs.set("category_id", state.prodFilterCat);
    if (state.prodFilterLow) qs.set("low_stock", "true");
    const products = await api(`/api/products?${qs.toString()}`);

    container.innerHTML = `
      <div class="toolbar">
        <div class="search-box">
          ${I.search}
          <input type="text" id="prod-search" value="${esc(state.prodFilterSearch)}" placeholder="ابحث باسم المنتج أو SKU أو كود QR..." />
        </div>
        <div class="flex gap-8 flex-wrap">
          <select class="form-select" id="prod-cat-filter" style="width:170px;">
            <option value="">كل التصنيفات</option>
            ${state.categories
              .map((c) => `<option value="${c.id}" ${String(state.prodFilterCat) === String(c.id) ? "selected" : ""}>${esc(c.name)}</option>`)
              .join("")}
          </select>
          <button class="pill-btn ${state.prodFilterLow ? "active" : ""}" id="prod-low-toggle">نواقص فقط</button>
          <button class="btn btn-secondary" id="add-cat-btn">${I.tag} <span>تصنيف جديد</span></button>
          <button class="btn btn-primary" id="add-prod-btn">${I.plus} <span>منتج جديد</span></button>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>QR</th>
                <th>اسم المنتج</th>
                <th>التصنيف</th>
                <th>الكود / QR</th>
                <th>سعر التكلفة</th>
                <th>سعر البيع</th>
                <th>المخزون</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              ${
                products.length
                  ? products
                      .map((p) => {
                        const low = Number(p.stock_qty) <= Number(p.min_stock);
                        const out = Number(p.stock_qty) <= 0;
                        return `
                          <tr>
                            <td><img src="/api/products/${p.id}/qr.svg" style="width:38px;height:38px;border:1px solid var(--border-color);border-radius:6px;padding:2px;background:#fff;" alt="QR" /></td>
                            <td>
                              <strong>${esc(p.name)}</strong>
                              <div style="font-size:11.5px;color:var(--text-muted)">${esc(p.description || "")}</div>
                            </td>
                            <td><span class="badge badge-neutral">${esc(p.category_name || "بدون")}</span></td>
                            <td><span class="code-chip">${esc(p.qr_code)}</span></td>
                            <td>${fmtMoney(p.cost_price)}</td>
                            <td><strong style="color:var(--brand)">${fmtMoney(p.sale_price)}</strong></td>
                            <td><span class="badge ${out ? "badge-danger" : low ? "badge-warning" : "badge-success"}">${fmtNum(p.stock_qty)} ${esc(p.unit)}</span></td>
                            <td>
                              <div class="flex gap-8" style="gap:5px;">
                                <button class="btn btn-soft btn-sm js-prod-stock" data-id="${p.id}" title="تعديل المخزون">± مخزون</button>
                                <button class="btn btn-secondary btn-sm js-prod-edit" data-id="${p.id}" title="تعديل">${I.edit}</button>
                                <button class="btn btn-danger-soft btn-sm js-prod-del" data-id="${p.id}" title="حذف">${I.trash}</button>
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join("")
                  : `<tr><td colspan="8" class="empty-state">لا توجد منتجات مطابقة</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector("#prod-search").oninput = (e) => {
      state.prodFilterSearch = e.target.value;
      clearTimeout(window._pT);
      window._pT = setTimeout(() => renderProducts(container), 180);
    };
    container.querySelector("#prod-cat-filter").onchange = (e) => {
      state.prodFilterCat = e.target.value;
      renderProducts(container);
    };
    container.querySelector("#prod-low-toggle").onclick = () => {
      state.prodFilterLow = !state.prodFilterLow;
      renderProducts(container);
    };
    container.querySelector("#add-prod-btn").onclick = () => openProductFormModal(null);
    container.querySelector("#add-cat-btn").onclick = openCategoryModal;
    container.querySelectorAll(".js-prod-edit").forEach((b) => {
      b.onclick = () => openProductFormModal(products.find((x) => x.id === Number(b.dataset.id)));
    });
    container.querySelectorAll(".js-prod-stock").forEach((b) => {
      b.onclick = () => openStockAdjustModal(products.find((x) => x.id === Number(b.dataset.id)));
    });
    container.querySelectorAll(".js-prod-del").forEach((b) => {
      b.onclick = async () => {
        try {
          const r = await api(`/api/products/${b.dataset.id}`, { method: "DELETE" });
          toast(r.archived ? "تم أرشفة المنتج لوجود فواتير مرتبطة به" : "تم حذف المنتج بنجاح", "success");
          await refreshCoreData();
          renderProducts(container);
        } catch (err) {
          toast(err.message, "error");
        }
      };
    });
  }

  function openCategoryModal() {
    openModal({
      title: "إضافة تصنيف جديد",
      body: `
        <div class="form-group">
          <label class="form-label">اسم التصنيف</label>
          <input type="text" id="new-cat-name" class="form-input" placeholder="مثال: إكسسوارات الهواتف" />
        </div>
      `,
      footer: `
        <button class="btn btn-primary" id="save-cat-btn">إضافة</button>
        <button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إلغاء</button>
      `,
    });
    document.getElementById("save-cat-btn").onclick = async () => {
      try {
        await api("/api/categories", { method: "POST", body: { name: document.getElementById("new-cat-name").value } });
        toast("تمت إضافة التصنيف", "success");
        closeModal();
        await refreshCoreData();
        renderProducts(document.getElementById("page-content"));
      } catch (err) {
        toast(err.message, "error");
      }
    };
  }

  function openProductFormModal(prod) {
    const isEdit = !!prod;
    const autoSku = `QR-${1000 + state.products.length + Math.floor(Math.random() * 90 + 10)}`;
    openModal({
      title: isEdit ? `تعديل المنتج: ${prod.name}` : "إضافة منتج جديد",
      wide: true,
      body: `
        <div class="grid grid-2">
          <div class="form-group" style="grid-column:1/-1;">
            <label class="form-label">اسم المنتج *</label>
            <input type="text" id="pf-name" class="form-input" value="${esc(prod?.name || "")}" placeholder="مثال: طابعة باركود حرارية" />
          </div>
          <div class="form-group">
            <label class="form-label">كود الصنف (SKU) *</label>
            <input type="text" id="pf-sku" class="form-input num" value="${esc(prod?.sku || autoSku)}" />
          </div>
          <div class="form-group">
            <label class="form-label">رمز الـ QR (المسح بالجهاز) *</label>
            <input type="text" id="pf-qr" class="form-input num" value="${esc(prod?.qr_code || autoSku)}" />
          </div>
          <div class="form-group">
            <label class="form-label">التصنيف</label>
            <select id="pf-cat" class="form-select">
              <option value="">بدون تصنيف</option>
              ${state.categories.map((c) => `<option value="${c.id}" ${prod?.category_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">الوحدة</label>
            <input type="text" id="pf-unit" class="form-input" value="${esc(prod?.unit || "قطعة")}" />
          </div>
          <div class="form-group">
            <label class="form-label">سعر التكلفة</label>
            <input type="number" step="0.5" min="0" id="pf-cost" class="form-input num" value="${prod?.cost_price ?? 0}" />
          </div>
          <div class="form-group">
            <label class="form-label">سعر البيع *</label>
            <input type="number" step="0.5" min="0" id="pf-price" class="form-input num" value="${prod?.sale_price ?? 0}" />
          </div>
          <div class="form-group">
            <label class="form-label">الكمية الحالية بالمخزون</label>
            <input type="number" step="1" id="pf-qty" class="form-input num" value="${prod?.stock_qty ?? 10}" />
          </div>
          <div class="form-group">
            <label class="form-label">حد التنبيه للنواقص</label>
            <input type="number" step="1" min="0" id="pf-min" class="form-input num" value="${prod?.min_stock ?? 5}" />
          </div>
          <div class="form-group" style="grid-column:1/-1;">
            <label class="form-label">وصف مختصر</label>
            <input type="text" id="pf-desc" class="form-input" value="${esc(prod?.description || "")}" />
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-weight:700;cursor:pointer;">
            <input type="checkbox" id="pf-exempt" ${prod?.tax_exempt ? "checked" : ""} />
            <span>صنف معفى من ضريبة القيمة المضافة</span>
          </label>
        </div>
      `,
      footer: `
        <button class="btn btn-primary" id="pf-save-btn">${isEdit ? "حفظ التعديلات" : "إضافة المنتج وتوليد QR"}</button>
        <button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إلغاء</button>
      `,
    });

    document.getElementById("pf-save-btn").onclick = async () => {
      const payload = {
        name: document.getElementById("pf-name").value,
        sku: document.getElementById("pf-sku").value,
        qr_code: document.getElementById("pf-qr").value,
        category_id: document.getElementById("pf-cat").value ? Number(document.getElementById("pf-cat").value) : null,
        unit: document.getElementById("pf-unit").value || "قطعة",
        cost_price: Number(document.getElementById("pf-cost").value || 0),
        sale_price: Number(document.getElementById("pf-price").value || 0),
        stock_qty: Number(document.getElementById("pf-qty").value || 0),
        min_stock: Number(document.getElementById("pf-min").value || 5),
        description: document.getElementById("pf-desc").value,
        tax_exempt: document.getElementById("pf-exempt").checked,
        is_active: true,
      };
      try {
        if (isEdit) await api(`/api/products/${prod.id}`, { method: "PUT", body: payload });
        else await api("/api/products", { method: "POST", body: payload });
        toast(isEdit ? "تم تحديث المنتج بنجاح" : "تم إضافة المنتج وتوليد رمز QR", "success");
        closeModal();
        await refreshCoreData();
        renderProducts(document.getElementById("page-content"));
      } catch (err) {
        toast(err.message, "error");
      }
    };
  }

  function openStockAdjustModal(prod) {
    openModal({
      title: `تعديل مخزون: ${prod.name}`,
      body: `
        <div class="inv-info-box mb-12">
          الرصيد الحالي: <strong>${fmtNum(prod.stock_qty)} ${esc(prod.unit)}</strong>
        </div>
        <div class="form-group mb-12">
          <label class="form-label">الكمية المضافة أو المسحوبة (استخدم - للخصم)</label>
          <input type="number" id="sa-qty" class="form-input num" value="10" />
        </div>
        <div class="form-group mb-12">
          <label class="form-label">سبب التعديل</label>
          <select id="sa-reason" class="form-select">
            <option value="restock">توريد / شراء جديد</option>
            <option value="adjustment">جرد وتعديل يدوي</option>
            <option value="damage">تالف / عجز</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">ملاحظات</label>
          <input type="text" id="sa-notes" class="form-input" placeholder="مثال: فاتورة مورد رقم 44" />
        </div>
      `,
      footer: `
        <button class="btn btn-primary" id="sa-save-btn">تحديث الرصيد</button>
        <button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إلغاء</button>
      `,
    });
    document.getElementById("sa-save-btn").onclick = async () => {
      try {
        await api(`/api/products/${prod.id}/adjust-stock`, {
          method: "POST",
          body: {
            change_qty: Number(document.getElementById("sa-qty").value || 0),
            reason: document.getElementById("sa-reason").value,
            notes: document.getElementById("sa-notes").value,
          },
        });
        toast("تم تحديث المخزون وتسجيل الحركة في SQLite", "success");
        closeModal();
        await refreshCoreData();
        renderProducts(document.getElementById("page-content"));
      } catch (err) {
        toast(err.message, "error");
      }
    };
  }

  // ==================== 5) QR LABELS STUDIO ====================

  function renderLabels(container) {
    const cards = [];
    for (const p of state.products) {
      const cnt = Number(state.labelSelection[p.id] || 0);
      for (let i = 0; i < cnt; i++) cards.push(p);
    }

    container.innerHTML = `
      <div class="grid grid-dashboard-main" style="grid-template-columns: 340px minmax(0, 1fr);">
        <div class="card no-print">
          <div class="card-header">
            <h2 class="card-title">${I.tag} <span>اختيار الأصناف والعدد</span></h2>
          </div>
          <div class="card-body">
            <div class="form-group mb-12">
              <label class="form-label">مقاس الملصق</label>
              <select class="form-select" id="lbl-size">
                <option value="sm" ${state.labelSize === "sm" ? "selected" : ""}>صغير (40×25 مم)</option>
                <option value="md" ${state.labelSize === "md" ? "selected" : ""}>متوسط (50×30 مم)</option>
                <option value="lg" ${state.labelSize === "lg" ? "selected" : ""}>كبير (70×45 مم)</option>
              </select>
            </div>
            <div class="flex gap-12 mb-16">
              <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;cursor:pointer;">
                <input type="checkbox" id="lbl-store" ${state.labelShowStore ? "checked" : ""} /> اسم المتجر
              </label>
              <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;cursor:pointer;">
                <input type="checkbox" id="lbl-price" ${state.labelShowPrice ? "checked" : ""} /> السعر
              </label>
            </div>

            <div style="max-height:420px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
              ${state.products
                .map(
                  (p) => `
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;border:1px solid var(--border-color);border-radius:9px;">
                      <div style="min-width:0;">
                        <div style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</div>
                        <div style="font-size:11px;color:var(--text-muted)">${esc(p.qr_code)}</div>
                      </div>
                      <input type="number" min="0" max="50" class="form-input num js-lbl-cnt" data-id="${p.id}" value="${state.labelSelection[p.id] || 0}" style="width:62px;padding:4px 6px;height:32px;text-align:center;" />
                    </div>
                  `
                )
                .join("")}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header no-print">
            <h2 class="card-title">${I.qr} <span>معاينة ورقة ملصقات الـ QR (${cards.length} ملصق)</span></h2>
            <button class="btn btn-primary" id="lbl-print-btn" ${cards.length ? "" : "disabled"}>${I.printer} <span>طباعة الملصقات</span></button>
          </div>
          <div class="card-body">
            ${
              cards.length
                ? `
                  <div class="labels-sheet size-${state.labelSize}">
                    ${cards
                      .map(
                        (p) => `
                          <div class="qr-label-card">
                            ${state.labelShowStore ? `<div class="qr-label-store">${esc(state.settings.store_name || "")}</div>` : ""}
                            <div class="qr-label-name">${esc(p.name)}</div>
                            <img class="qr-label-img" src="/api/products/${p.id}/qr.svg" alt="${esc(p.qr_code)}" />
                            <div class="qr-label-code">${esc(p.qr_code)}</div>
                            ${state.labelShowPrice ? `<div class="qr-label-price">${fmtMoney(p.sale_price)}</div>` : ""}
                          </div>
                        `
                      )
                      .join("")}
                  </div>
                `
                : `<div class="empty-state">اختر منتجاً واحداً على الأقل لإنشاء ملصقات الـ QR</div>`
            }
          </div>
        </div>
      </div>
    `;

    container.querySelector("#lbl-size").onchange = (e) => {
      state.labelSize = e.target.value;
      renderLabels(container);
    };
    container.querySelector("#lbl-store").onchange = (e) => {
      state.labelShowStore = e.target.checked;
      renderLabels(container);
    };
    container.querySelector("#lbl-price").onchange = (e) => {
      state.labelShowPrice = e.target.checked;
      renderLabels(container);
    };
    container.querySelectorAll(".js-lbl-cnt").forEach((inp) => {
      inp.onchange = () => {
        state.labelSelection[inp.dataset.id] = Math.max(0, Number(inp.value || 0));
        renderLabels(container);
      };
    });
    const printBtn = container.querySelector("#lbl-print-btn");
    if (printBtn) {
      printBtn.onclick = () => window.print();
    }
  }

  // ==================== 6) CUSTOMERS ====================

  async function renderCustomers(container) {
    const qs = state.custFilterSearch ? `?search=${encodeURIComponent(state.custFilterSearch)}` : "";
    const customers = await api(`/api/customers${qs}`);

    container.innerHTML = `
      <div class="toolbar">
        <div class="search-box">
          ${I.search}
          <input type="text" id="cust-search" value="${esc(state.custFilterSearch)}" placeholder="ابحث بالاسم أو الهاتف أو الرقم الضريبي..." />
        </div>
        <button class="btn btn-primary" id="add-cust-btn">${I.plus} <span>عميل جديد</span></button>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>العميل</th>
                <th>الهاتف</th>
                <th>الرقم الضريبي</th>
                <th>عدد الفواتير</th>
                <th>إجمالي التعاملات</th>
                <th>المستحق (آجل)</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              ${
                customers.length
                  ? customers
                      .map(
                        (c) => `
                          <tr>
                            <td>
                              <strong>${esc(c.name)}</strong>
                              <div style="font-size:11.5px;color:var(--text-muted)">${esc(c.address || "")}</div>
                            </td>
                            <td class="num">${esc(c.phone || "—")}</td>
                            <td class="num">${esc(c.tax_number || "—")}</td>
                            <td class="num">${c.invoice_count}</td>
                            <td><strong>${fmtMoney(c.total_spent)}</strong></td>
                            <td>${c.balance_due > 0.01 ? `<span class="badge badge-warning">${fmtMoney(c.balance_due)}</span>` : `<span class="badge badge-success">خالص</span>`}</td>
                            <td>
                              <div class="flex gap-8" style="gap:5px;">
                                <button class="btn btn-soft btn-sm js-cust-view" data-id="${c.id}">سجل الفواتير</button>
                                <button class="btn btn-secondary btn-sm js-cust-edit" data-id="${c.id}">${I.edit}</button>
                              </div>
                            </td>
                          </tr>
                        `
                      )
                      .join("")
                  : `<tr><td colspan="7" class="empty-state">لا يوجد عملاء مطابقون</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector("#cust-search").oninput = (e) => {
      state.custFilterSearch = e.target.value;
      clearTimeout(window._cT);
      window._cT = setTimeout(() => renderCustomers(container), 180);
    };
    container.querySelector("#add-cust-btn").onclick = () => openCustomerFormModal(null, () => renderCustomers(container));
    container.querySelectorAll(".js-cust-edit").forEach((b) => {
      b.onclick = () =>
        openCustomerFormModal(
          customers.find((x) => x.id === Number(b.dataset.id)),
          () => renderCustomers(container)
        );
    });
    container.querySelectorAll(".js-cust-view").forEach((b) => {
      b.onclick = async () => {
        const d = await api(`/api/customers/${b.dataset.id}`);
        openModal({
          title: `سجل فواتير: ${d.name}`,
          wide: true,
          body: d.invoices.length
            ? `<table class="data-table"><thead><tr><th>رقم الفاتورة</th><th>التاريخ</th><th>الإجمالي</th><th>المدفوع</th><th>الحالة</th><th></th></tr></thead><tbody>${d.invoices
                .map((i) => {
                  const st = STATUS_META[i.status] || STATUS_META.paid;
                  return `<tr><td><span class="code-chip">${esc(i.invoice_number)}</span></td><td class="num">${esc(i.created_at)}</td><td>${fmtMoney(i.total)}</td><td>${fmtMoney(i.paid_amount)}</td><td><span class="badge ${st.cls}">${st.label}</span></td><td><button class="btn btn-soft btn-sm js-open-ci" data-id="${i.id}">فتح</button></td></tr>`;
                })
                .join("")}</tbody></table>`
            : `<div class="empty-state">لا توجد فواتير لهذا العميل بعد</div>`,
          footer: `<button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إغلاق</button>`,
          onMount: (root) => {
            root.querySelectorAll(".js-open-ci").forEach((x) => (x.onclick = () => openInvoiceModal(Number(x.dataset.id))));
          },
        });
      };
    });
  }

  function openCustomerFormModal(cust, onSaved) {
    const isEdit = !!cust;
    openModal({
      title: isEdit ? "تعديل بيانات العميل" : "إضافة عميل جديد",
      body: `
        <div class="grid grid-2">
          <div class="form-group" style="grid-column:1/-1;">
            <label class="form-label">الاسم / الشركة *</label>
            <input type="text" id="cf-name" class="form-input" value="${esc(cust?.name || "")}" />
          </div>
          <div class="form-group">
            <label class="form-label">رقم الهاتف</label>
            <input type="text" id="cf-phone" class="form-input num" value="${esc(cust?.phone || "")}" />
          </div>
          <div class="form-group">
            <label class="form-label">الرقم الضريبي</label>
            <input type="text" id="cf-tax" class="form-input num" value="${esc(cust?.tax_number || "")}" />
          </div>
          <div class="form-group" style="grid-column:1/-1;">
            <label class="form-label">العنوان</label>
            <input type="text" id="cf-addr" class="form-input" value="${esc(cust?.address || "")}" />
          </div>
          <div class="form-group" style="grid-column:1/-1;">
            <label class="form-label">ملاحظات</label>
            <textarea id="cf-notes" class="form-textarea">${esc(cust?.notes || "")}</textarea>
          </div>
        </div>
      `,
      footer: `
        <button class="btn btn-primary" id="cf-save-btn">${isEdit ? "حفظ التعديل" : "إضافة العميل"}</button>
        <button class="btn btn-secondary" onclick="document.getElementById('modal-close-btn').click()">إلغاء</button>
      `,
    });
    document.getElementById("cf-save-btn").onclick = async () => {
      const payload = {
        name: document.getElementById("cf-name").value,
        phone: document.getElementById("cf-phone").value,
        tax_number: document.getElementById("cf-tax").value,
        address: document.getElementById("cf-addr").value,
        notes: document.getElementById("cf-notes").value,
      };
      try {
        const res = isEdit
          ? await api(`/api/customers/${cust.id}`, { method: "PUT", body: payload })
          : await api("/api/customers", { method: "POST", body: payload });
        toast(isEdit ? "تم تحديث العميل" : "تمت إضافة العميل بنجاح", "success");
        await refreshCoreData();
        if (!isEdit && state.currentView === "pos") state.selectedCustomerId = res.id;
        closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        toast(err.message, "error");
      }
    };
  }

  // ==================== 7) REPORTS ====================

  async function renderReports(container) {
    const qs = new URLSearchParams();
    if (state.reportFrom) qs.set("date_from", state.reportFrom);
    if (state.reportTo) qs.set("date_to", state.reportTo);
    const data = await api(`/api/reports/summary?${qs.toString()}`);
    const t = data.totals;
    const csvUrl = `/api/reports/export.csv?${qs.toString()}`;

    container.innerHTML = `
      <div class="toolbar">
        <div class="flex gap-8 items-center flex-wrap">
          <label style="font-size:12.5px;font-weight:700;">من:</label>
          <input type="date" class="form-input" id="rep-from" value="${esc(state.reportFrom)}" style="width:165px;" />
          <label style="font-size:12.5px;font-weight:700;">إلى:</label>
          <input type="date" class="form-input" id="rep-to" value="${esc(state.reportTo)}" style="width:165px;" />
          <button class="btn btn-primary" id="rep-apply-btn">تحديث التقرير</button>
        </div>
        <a href="${csvUrl}" class="btn btn-secondary">${I.download} <span>تصدير Excel (CSV)</span></a>
      </div>

      <div class="grid grid-4">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">صافي المبيعات</span><div class="kpi-icon teal">${I.money}</div></div>
          <div class="kpi-value">${fmtMoney(t.net_sales)}</div>
          <div class="kpi-foot">${fmtNum(t.invoice_count)} فاتورة • ${fmtNum(t.units_sold)} وحدة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">مجمل الربح</span><div class="kpi-icon green">${I.trending}</div></div>
          <div class="kpi-value">${fmtMoney(t.gross_profit)}</div>
          <div class="kpi-foot">تكلفة البضاعة: ${fmtMoney(t.cogs)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">ضريبة القيمة المضافة</span><div class="kpi-icon blue">${I.invoice}</div></div>
          <div class="kpi-value">${fmtMoney(t.tax_collected)}</div>
          <div class="kpi-foot">الخصومات الممنوحة: ${fmtMoney(t.discounts)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">المستحقات الآجلة</span><div class="kpi-icon amber">${I.alert}</div></div>
          <div class="kpi-value">${fmtMoney(t.total_due)}</div>
          <div class="kpi-foot">المرتجعات: ${fmtNum(t.refunded_count)} (${fmtMoney(t.refunded_amount)})</div>
        </div>
      </div>

      <div class="card mt-16">
        <div class="card-header"><h2 class="card-title">${I.chart} <span>حركة المبيعات اليومية</span></h2></div>
        <div class="card-body"><div class="chart-container" id="rep-chart"></div></div>
      </div>

      <div class="card mt-16">
        <div class="card-header"><h2 class="card-title">${I.box} <span>المنتجات الأكثر مبيعاً وربحية</span></h2></div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>المنتج</th>
                <th>كود QR</th>
                <th>الكمية المباعة</th>
                <th>الإيرادات</th>
                <th>صافي الربح</th>
              </tr>
            </thead>
            <tbody>
              ${
                data.top_products.length
                  ? data.top_products
                      .map(
                        (p) => `
                          <tr>
                            <td><strong>${esc(p.product_name)}</strong></td>
                            <td><span class="code-chip">${esc(p.qr_code)}</span></td>
                            <td class="num">${p.qty_sold}</td>
                            <td><strong>${fmtMoney(p.revenue)}</strong></td>
                            <td><span class="badge badge-success">${fmtMoney(p.profit)}</span></td>
                          </tr>
                        `
                      )
                      .join("")
                  : `<tr><td colspan="5" class="empty-state">لا توجد مبيعات في هذه الفترة</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    window.Charts.renderBarChart(
      document.getElementById("rep-chart"),
      data.daily.map((d) => ({ ...d, label: d.day.slice(5) })),
      currency()
    );

    container.querySelector("#rep-apply-btn").onclick = () => {
      state.reportFrom = document.getElementById("rep-from").value;
      state.reportTo = document.getElementById("rep-to").value;
      renderReports(container);
    };
  }

  // ==================== 8) SETTINGS, SCANNER CALIBRATION & SQLITE BACKUP ====================

  async function renderSettings(container) {
    const s = state.settings;
    const h = state.health || {};

    container.innerHTML = `
      <div class="grid grid-dashboard-main" style="grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);">
        <div class="card">
          <div class="card-header"><h2 class="card-title">${I.settings} <span>بيانات المنشأة وإعدادات الفاتورة</span></h2></div>
          <div class="card-body">
            <div class="grid grid-2">
              <div class="form-group" style="grid-column:1/-1;">
                <label class="form-label">اسم الشركة / المتجر</label>
                <input type="text" class="form-input" id="set-store_name" value="${esc(s.store_name || "")}" />
              </div>
              <div class="form-group" style="grid-column:1/-1;">
                <label class="form-label">النشاط / الوصف أسفل الاسم</label>
                <input type="text" class="form-input" id="set-store_subtitle" value="${esc(s.store_subtitle || "")}" />
              </div>
              <div class="form-group">
                <label class="form-label">رقم الهاتف</label>
                <input type="text" class="form-input num" id="set-store_phone" value="${esc(s.store_phone || "")}" />
              </div>
              <div class="form-group">
                <label class="form-label">الرقم الضريبي</label>
                <input type="text" class="form-input num" id="set-tax_number" value="${esc(s.tax_number || "")}" />
              </div>
              <div class="form-group">
                <label class="form-label">السجل التجاري</label>
                <input type="text" class="form-input num" id="set-commercial_reg" value="${esc(s.commercial_reg || "")}" />
              </div>
              <div class="form-group">
                <label class="form-label">رمز العملة</label>
                <input type="text" class="form-input" id="set-currency_symbol" value="${esc(s.currency_symbol || "ج.م")}" />
              </div>
              <div class="form-group" style="grid-column:1/-1;">
                <label class="form-label">العنوان الكامل</label>
                <input type="text" class="form-input" id="set-store_address" value="${esc(s.store_address || "")}" />
              </div>
              <div class="form-group">
                <label class="form-label">نسبة ضريبة القيمة المضافة (%)</label>
                <input type="number" step="0.5" min="0" max="100" class="form-input num" id="set-tax_rate" value="${esc(s.tax_rate || "14")}" />
              </div>
              <div class="form-group">
                <label class="form-label">بادئة رقم الفاتورة</label>
                <input type="text" class="form-input num" id="set-invoice_prefix" value="${esc(s.invoice_prefix || "INV")}" />
              </div>
              <div class="form-group">
                <label class="form-label">صيغة رمز QR الفاتورة</label>
                <select class="form-select" id="set-qr_mode">
                  <option value="json" ${s.qr_mode === "json" ? "selected" : ""}>JSON منظم (مقروء + تحقق فوري)</option>
                  <option value="tlv" ${s.qr_mode === "tlv" ? "selected" : ""}>TLV Base64 (متوافق مع الفاتورة الإلكترونية)</option>
                  <option value="compact" ${s.qr_mode === "compact" ? "selected" : ""}>رقم الفاتورة فقط</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">حجم الطباعة الافتراضي</label>
                <select class="form-select" id="set-paper_size">
                  <option value="a4" ${s.paper_size === "a4" ? "selected" : ""}>ورق A4</option>
                  <option value="thermal" ${s.paper_size === "thermal" ? "selected" : ""}>إيصال حراري 80mm</option>
                </select>
              </div>
              <div class="form-group" style="grid-column:1/-1;">
                <label class="form-label">رسالة تذييل الفاتورة</label>
                <textarea class="form-textarea" id="set-invoice_footer">${esc(s.invoice_footer || "")}</textarea>
              </div>
            </div>
            <div class="mt-16 flex gap-8">
              <button class="btn btn-primary" id="save-settings-btn">${I.check} <span>حفظ الإعدادات</span></button>
            </div>
          </div>
        </div>

        <div class="flex" style="flex-direction:column;gap:16px;">
          <!-- Scanner Test Card -->
          <div class="card">
            <div class="card-header"><h2 class="card-title">${I.qr} <span>اختبار ومعايرة جهاز قراءة الـ QR</span></h2></div>
            <div class="card-body">
              <div class="scanner-test-box">
                <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;">
                  اضغط في أي مكان بالصفحة وامسح أي باركود أو QR بجهازك (USB أو Bluetooth)، أو اكتب هنا للتجربة:
                </div>
                <form id="scanner-test-form" class="flex gap-8">
                  <input type="text" class="form-input num" id="scanner-test-input" placeholder="بانتظار قراءة الجهاز..." />
                  <button type="submit" class="btn btn-soft">فحص</button>
                </form>
                <div id="scanner-test-output" class="mt-16"></div>
              </div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:10px;">
                <strong>ملاحظة:</strong> تأكد أن جهاز الـ QR مضبوط على وضع <code>USB HID / Keyboard Wedge</code> مع لاحقة <code>Enter (CR/LF)</code>.
              </div>
            </div>
          </div>

          <!-- SQLite Offline Backup Card -->
          <div class="card">
            <div class="card-header"><h2 class="card-title">${I.db} <span>قاعدة البيانات المحلية (SQLite)</span></h2></div>
            <div class="card-body">
              <div class="inv-info-box mb-12">
                <div><strong>الحالة:</strong> <span class="badge badge-success">تعمل بدون إنترنت (Offline)</span></div>
                <div><strong>الملف:</strong> <span class="num" style="font-size:11.5px;word-break:break-all;">${esc(h.db_path || "data/fawateery.db")}</span></div>
                <div><strong>الحجم:</strong> <span class="num">${h.db_size_kb || 0} KB</span> • <strong>الوضع:</strong> <span class="num">${esc(h.journal_mode || "WAL")}</span></div>
                <div><strong>السجلات:</strong> ${h.counts?.products || 0} منتج • ${h.counts?.invoices || 0} فاتورة • ${h.counts?.customers || 0} عميل</div>
              </div>
              <div class="flex gap-8 flex-wrap">
                <a href="/api/backup/download" class="btn btn-primary">${I.download} <span>تحميل نسخة احتياطية (.db)</span></a>
                <label class="btn btn-secondary" style="cursor:pointer;">
                  ${I.upload} <span>استعادة نسخة (.db)</span>
                  <input type="file" id="restore-db-input" accept=".db,.sqlite,.sqlite3" style="display:none;" />
                </label>
                <button class="btn btn-danger-soft" id="reset-demo-btn">${I.refund} <span>إعادة البيانات التجريبية</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    // Live scanner calibration listener
    const outEl = document.getElementById("scanner-test-output");
    const renderTestLog = () => {
      if (!state.scannerTestLog.length) {
        outEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted)">لم يتم إجراء أي مسح تجريبي بعد.</div>`;
        return;
      }
      outEl.innerHTML = state.scannerTestLog
        .slice(0, 4)
        .map(
          (l) => `
            <div style="background:#fff;border:1px solid var(--border-color);border-radius:8px;padding:8px 10px;margin-bottom:6px;font-size:12px;">
              <div class="flex justify-between">
                <span class="badge badge-success">${esc(l.source)}</span>
                <span class="num" style="color:var(--text-muted)">${l.duration} ms</span>
              </div>
              <div style="margin-top:4px;"><strong>النص الخام:</strong> <span class="code-chip">${esc(l.raw)}</span></div>
              ${l.raw !== l.normalized ? `<div><strong>بعد التصحيح:</strong> <span class="code-chip">${esc(l.normalized)}</span></div>` : ""}
            </div>
          `
        )
        .join("");
    };
    renderTestLog();

    window.QRScanner.setTestListener((ev) => {
      window.QRScanner.beep("ok");
      state.scannerTestLog.unshift(ev);
      renderTestLog();
      toast(`تم التقاط مسح: ${ev.normalized}`, "success");
    });

    container.querySelector("#scanner-test-form").onsubmit = (e) => {
      e.preventDefault();
      const inp = document.getElementById("scanner-test-input");
      if (!inp.value.trim()) return;
      const raw = inp.value;
      const normalized = window.QRScanner.normalize(raw);
      inp.value = "";
      window.QRScanner.beep("ok");
      state.scannerTestLog.unshift({ raw, normalized, duration: 0, source: "إدخال يدوي" });
      renderTestLog();
    };

    container.querySelector("#save-settings-btn").onclick = async () => {
      const keys = [
        "store_name", "store_subtitle", "store_phone", "tax_number",
        "commercial_reg", "currency_symbol", "store_address", "tax_rate",
        "invoice_prefix", "qr_mode", "paper_size", "invoice_footer",
      ];
      const values = {};
      keys.forEach((k) => {
        const el = document.getElementById(`set-${k}`);
        if (el) values[k] = el.value;
      });
      try {
        await api("/api/settings", { method: "PUT", body: { values } });
        toast("تم حفظ الإعدادات في SQLite بنجاح", "success");
        await refreshCoreData();
      } catch (err) {
        toast(err.message, "error");
      }
    };

    container.querySelector("#restore-db-input").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append("file", file);
      try {
        await api("/api/backup/restore", { method: "POST", body: fd });
        toast("تم استعادة قاعدة البيانات بنجاح", "success");
        await refreshCoreData();
        renderSettings(container);
      } catch (err) {
        toast(err.message, "error");
      }
    };

    container.querySelector("#reset-demo-btn").onclick = async () => {
      try {
        await api("/api/backup/reset-demo", { method: "POST" });
        state.cart = [];
        toast("تمت إعادة تهيئة البيانات التجريبية", "success");
        await refreshCoreData();
        renderSettings(container);
      } catch (err) {
        toast(err.message, "error");
      }
    };
  }

  // ==================== BOOTSTRAP ====================

  async function init() {
    hydrateStaticIcons();

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.onclick = () => navigate(btn.dataset.view);
    });
    document.getElementById("menu-toggle").onclick = () => {
      document.getElementById("sidebar").classList.toggle("open");
    };
    document.getElementById("modal-close-btn").onclick = closeModal;
    document.getElementById("modal-backdrop").onclick = (e) => {
      if (e.target.id === "modal-backdrop") closeModal();
    };
    document.getElementById("quick-new-invoice-btn").onclick = () => {
      navigate("pos");
      setTimeout(() => document.getElementById("pos-scan-input")?.focus(), 80);
    };
    document.getElementById("sound-toggle-btn").onclick = async () => {
      state.soundEnabled = !state.soundEnabled;
      updateSoundBtn();
      try {
        await api("/api/settings", {
          method: "PUT",
          body: { values: { sound_enabled: state.soundEnabled ? "1" : "0" } },
        });
      } catch (_) {}
    };

    document.getElementById("global-scan-form").onsubmit = async (e) => {
      e.preventDefault();
      const inp = document.getElementById("global-scan-input");
      const val = inp.value.trim();
      if (!val) return;
      inp.value = "";
      await handleUnifiedScan(val, { source: "Global Bar" });
    };

    window.QRScanner.init(handleUnifiedScan);

    await refreshCoreData();
    await navigate("dashboard");
  }

  init().catch((err) => {
    document.getElementById("page-content").innerHTML = `<div class="card"><div class="card-body"><div class="empty-state">تعذر الاتصال بالخادم المحلي: ${esc(err.message)}</div></div></div>`;
  });
})();
