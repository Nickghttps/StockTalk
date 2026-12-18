"use strict";
/* StockTalk — app (HTML/CSS/JS puro, sem framework).
   Textos em PT-BR organizados para i18n futuro; moeda BRL. */
(function () {

  /* ---------------- estado ---------------- */
  var state = {
    company: null,          // {id,name,email,plan,profile,limits,usage}
    providers: { google: false },
    view: "painel",
    dashboard: null,
    products: [],           // última lista carregada
    categories: [],
    search: "",
    category: "",
    authMode: "entrar",     // "entrar" | "criar"
    authError: "",
    contaAnchor: null,
    movement: null          // {product, type, quantity, reason}
  };

  var viewEl = document.getElementById("view");
  var topbar = document.getElementById("topbar");
  var bottomNav = document.getElementById("bottomNav");
  var quickActions = document.getElementById("quickActions");
  var optionsPanel = document.getElementById("optionsPanel");
  var optionsBtn = document.getElementById("optionsBtn");
  var modalRoot = document.getElementById("modalRoot");
  var toastEl = document.getElementById("toast");
  var toastTimer = null;

  /* ---------------- utilidades ---------------- */
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  var brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  function brl(v) { return brlFmt.format(Number(v) || 0); }
  function num(v) {
    var n = Number(v) || 0;
    return n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  }
  function fmtDate(v) {
    if (!v) return "—";
    var d = new Date(v);
    if (isNaN(d)) return String(v);
    return d.toLocaleDateString("pt-BR");
  }
  function fmtDateTime(v) {
    if (!v) return "—";
    var d = new Date(v);
    if (isNaN(d)) return String(v);
    var hoje = new Date(); var ontem = new Date(Date.now() - 864e5);
    var hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    if (d.toDateString() === hoje.toDateString()) return "hoje às " + hora;
    if (d.toDateString() === ontem.toDateString()) return "ontem às " + hora;
    return d.toLocaleDateString("pt-BR") + " às " + hora;
  }
  function daysUntil(v) {
    if (!v) return null;
    var d = new Date(v); if (isNaN(d)) return null;
    var today = new Date(); today.setHours(0, 0, 0, 0); d.setHours(0, 0, 0, 0);
    return Math.round((d - today) / 864e5);
  }
  function toast(msg, isError) {
    toastEl.textContent = msg;
    toastEl.className = "toast" + (isError ? " error" : "");
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3800);
  }
  function planLabel(plan) {
    var map = {
      free: "Teste grátis", teste: "Teste grátis", trial: "Teste grátis", gratuito: "Teste grátis",
      avulso: "Avulso", essencial: "Essencial", essential: "Essencial",
      profissional: "Profissional", professional: "Profissional", pro: "Profissional"
    };
    var key = String(plan || "").toLowerCase();
    return map[key] || (plan ? String(plan) : "Teste grátis");
  }
  function greeting() {
    var h = new Date().getHours();
    if (h < 12) return "Bom dia";
    if (h < 18) return "Boa tarde";
    return "Boa noite";
  }

  /* ---------------- API ---------------- */
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { /* resposta não-JSON */ }
        if (!res.ok) {
          var err = new Error((data && data.error) || ("Algo deu errado (erro " + res.status + "). Tente de novo."));
          err.status = res.status;
          throw err;
        }
        return data || {};
      });
    }, function () {
      var err = new Error("Sem conexão com o servidor. Confira sua internet e tente de novo.");
      err.status = 0;
      throw err;
    });
  }
  function handleApiError(err, fallbackMsg) {
    if (err && err.status === 401) {
      state.company = null;
      showAuth("Sua sessão acabou. Entre de novo para continuar.");
      return true;
    }
    toast((err && err.message) || fallbackMsg || "Algo deu errado. Tente de novo.", true);
    return false;
  }

  /* ---------------- navegação ---------------- */
  function setChrome(loggedIn) {
    topbar.hidden = !loggedIn;
    bottomNav.hidden = !loggedIn;
    quickActions.hidden = !loggedIn;
    document.body.classList.toggle("logged-out", !loggedIn);
    if (loggedIn && state.company) {
      var p = state.company.profile || {};
      document.getElementById("brandCompany").textContent = state.company.name || "";
      var logoEl = document.getElementById("brandLogo");
      if (p.logo) {
        logoEl.innerHTML = '<img alt="" src="' + esc(p.logo) + '">';
        var img = logoEl.querySelector("img");
        img.onerror = function () { logoEl.textContent = initials(state.company.name); };
      } else {
        logoEl.textContent = initials(state.company.name);
      }
      if (p.color && /^#[0-9a-fA-F]{6}$/.test(p.color)) {
        document.documentElement.style.setProperty("--brand", p.color);
        logoEl.style.background = p.color;
        logoEl.style.color = "#fff";
      } else {
        logoEl.style.background = "";
        logoEl.style.color = "";
      }
    }
    var btns = bottomNav.querySelectorAll("[data-nav]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("active", btns[i].getAttribute("data-nav") === state.view);
    }
  }
  function initials(name) {
    var parts = String(name || "G").trim().split(/\s+/);
    return ((parts[0] || "G")[0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }
  function closeOptions() {
    optionsPanel.classList.remove("open");
    optionsBtn.setAttribute("aria-expanded", "false");
  }
  function navigate(view, opts) {
    opts = opts || {};
    state.view = view;
    closeOptions();
    setChrome(!!state.company);
    window.scrollTo(0, 0);
    if (view === "painel") return renderPainel();
    if (view === "produtos") return renderProdutos();
    if (view === "acabando") return renderAcabando();
    if (view === "historico") return renderHistorico();
    if (view === "conta") return renderConta(opts.anchor);
    if (view === "movimentar") return renderMovimentar();
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest ? ev.target.closest("[data-nav]") : null;
    if (!t || !state.company) return;
    ev.preventDefault();
    navigate(t.getAttribute("data-nav"), { anchor: t.getAttribute("data-conta-anchor") });
  });
  optionsBtn.addEventListener("click", function () {
    var open = optionsPanel.classList.toggle("open");
    optionsBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.getElementById("brandHome").addEventListener("click", function (ev) {
    ev.preventDefault();
    if (state.company) navigate("painel");
  });
  document.getElementById("logoutBtn").addEventListener("click", function () {
    api("/api/auth/logout", { method: "POST", body: {} })
      .catch(function () { /* mesmo se falhar, volta para a tela de entrar */ })
      .then(function () {
        state.company = null; state.dashboard = null; state.products = [];
        closeOptions();
        showAuth("");
        toast("Você saiu. Até logo!");
      });
  });
  document.getElementById("quickEntrada").addEventListener("click", function () { openMovement(null, "entrada"); });
  document.getElementById("quickSaida").addEventListener("click", function () { openMovement(null, "saida"); });

  function loadingView(msg) {
    viewEl.innerHTML = '<p class="loading">' + esc(msg || "Carregando…") + "</p>";
  }
  function errorView(err, retryFn) {
    viewEl.innerHTML =
      '<div class="empty"><span class="ico" aria-hidden="true">😕</span>' +
      "<h2>Não consegui carregar</h2><p>" + esc(err && err.message || "Algo deu errado.") + "</p>" +
      '<div class="actions"><button type="button" class="btn" id="retryBtn">Tentar de novo</button></div></div>';
    document.getElementById("retryBtn").addEventListener("click", retryFn);
  }

  /* ---------------- modal ---------------- */
  function openModal(html) {
    modalRoot.innerHTML =
      '<div class="modal-backdrop" id="modalBackdrop"><div class="modal-wrap">' +
      '<div class="modal" role="dialog" aria-modal="true">' +
      '<button type="button" class="close" id="modalClose" aria-label="Fechar">✕</button>' +
      html + "</div></div></div>";
    document.getElementById("modalClose").addEventListener("click", closeModal);
    document.getElementById("modalBackdrop").addEventListener("click", function (ev) {
      if (ev.target.id === "modalBackdrop") closeModal();
    });
    var first = modalRoot.querySelector("input,select,textarea,button:not(.close)");
    if (first) first.focus();
  }
  function closeModal() { modalRoot.innerHTML = ""; }
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") { closeModal(); closeOptions(); }
  });
  function confirmModal(title, text, confirmLabel, onConfirm) {
    openModal("<h2>" + esc(title) + "</h2><p class='muted'>" + esc(text) + "</p>" +
      '<div class="action-row"><button type="button" class="btn ghost" id="confirmNo">Cancelar</button>' +
      '<button type="button" class="btn danger-solid" id="confirmYes">' + esc(confirmLabel) + "</button></div>");
    document.getElementById("confirmNo").addEventListener("click", closeModal);
    document.getElementById("confirmYes").addEventListener("click", function () {
      closeModal(); onConfirm();
    });
  }

  /* Logo: arquivo pequeno vira data URL; URL colada é usada como está. */
  function readLogoFile(file, cb) {
    if (!file) return cb(null);
    if (file.size > 400 * 1024) {
      toast("A logo está grande demais (máx. 400 KB). Escolha uma imagem menor ou cole o link dela.", true);
      return cb(undefined);
    }
    var reader = new FileReader();
    reader.onload = function () { cb(String(reader.result)); };
    reader.onerror = function () { toast("Não consegui ler essa imagem.", true); cb(undefined); };
    reader.readAsDataURL(file);
  }
  function logoFieldsHtml(prefix, profile) {
    profile = profile || {};
    return '<div class="field"><label for="' + prefix + 'LogoFile">Logo da empresa <span class="hint">(opcional, imagem pequena)</span></label>' +
      '<input type="file" id="' + prefix + 'LogoFile" accept="image/*"></div>' +
      '<div class="field"><label for="' + prefix + 'LogoUrl">…ou link da logo</label>' +
      '<input type="url" id="' + prefix + 'LogoUrl" placeholder="https://…" value="' +
      esc(profile.logo && profile.logo.indexOf("data:") !== 0 ? profile.logo : "") + '"></div>' +
      (profile.logo ? '<div class="field"><div class="logo-preview"><img alt="Logo atual" src="' + esc(profile.logo) + '"><span class="muted small">Logo atual — envie outra para trocar.</span></div></div>' : "");
  }
  function collectLogo(prefix, currentLogo, cb) {
    var fileInput = document.getElementById(prefix + "LogoFile");
    var urlInput = document.getElementById(prefix + "LogoUrl");
    var url = urlInput ? urlInput.value.trim() : "";
    if (fileInput && fileInput.files && fileInput.files[0]) {
      return readLogoFile(fileInput.files[0], function (dataUrl) {
        if (dataUrl === undefined) return cb(undefined);
        cb(dataUrl || url || currentLogo || "");
      });
    }
    cb(url || currentLogo || "");
  }
  function profileFieldsHtml(prefix, profile) {
    profile = profile || {};
    return '<div class="form-row">' +
      '<div class="field"><label for="' + prefix + 'Sector">Setor</label>' +
      '<input id="' + prefix + 'Sector" placeholder="Ex.: mercado, papelaria, oficina" value="' + esc(profile.sector || "") + '"></div>' +
      '<div class="field"><label for="' + prefix + 'Whatsapp">WhatsApp</label>' +
      '<input id="' + prefix + 'Whatsapp" inputmode="tel" placeholder="(00) 90000-0000" value="' + esc(profile.whatsapp || "") + '"></div></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="' + prefix + 'City">Cidade</label>' +
      '<input id="' + prefix + 'City" value="' + esc(profile.city || "") + '"></div>' +
      '<div class="field"><label for="' + prefix + 'State">UF</label>' +
      '<input id="' + prefix + 'State" maxlength="2" placeholder="MG" value="' + esc(profile.state || "") + '"></div></div>' +
      '<div class="field"><label for="' + prefix + 'Description">Descrição curta</label>' +
      '<input id="' + prefix + 'Description" placeholder="Ex.: mercado de bairro, entrega na região" value="' + esc(profile.description || "") + '"></div>' +
      '<div class="field"><label for="' + prefix + 'Color">Cor da sua marca</label>' +
      '<input type="color" id="' + prefix + 'Color" value="' + esc(/^#[0-9a-fA-F]{6}$/.test(profile.color || "") ? profile.color : "#f97316") + '"></div>';
  }
  function collectProfile(prefix, logo) {
    function val(id) { var el = document.getElementById(prefix + id); return el ? el.value.trim() : ""; }
    return {
      logo: logo || "",
      sector: val("Sector"), city: val("City"), state: val("State").toUpperCase(),
      whatsapp: val("Whatsapp"), description: val("Description"), color: val("Color") || "#f97316"
    };
  }

  function fmtLogin(u) {
    if (!u) return "";
    if (u.email) return u.email;
    var d = String(u.phone || "").replace(/\D/g, "");
    if (d.length === 13 && d.indexOf("55") === 0) {
      return "(" + d.slice(2, 4) + ") " + d.slice(4, 9) + "-" + d.slice(9);
    }
    if (d.length === 12 && d.indexOf("55") === 0) {
      return "(" + d.slice(2, 4) + ") " + d.slice(4, 8) + "-" + d.slice(8);
    }
    return u.phone || "";
  }

  /* ---------------- autenticação ---------------- */
  function showAuth(errorMsg) {
    state.company = null;
    setChrome(false);
    if (errorMsg) state.authError = errorMsg;
    renderAuth();
  }
  function renderAuth() {
    var criar = state.authMode === "criar";
    viewEl.innerHTML =
      '<div class="auth-wrap">' +
      '<div class="auth-brand"><div class="logo">Stock<span class="grad">Talk</span></div>' +
      "<p>O estoque que explica onde sua empresa perde dinheiro.</p></div>" +
      '<div class="card">' +
      '<div class="auth-tabs" role="tablist">' +
      '<button type="button" id="tabEntrar" class="' + (!criar ? "active" : "") + '">Entrar</button>' +
      '<button type="button" id="tabCriar" class="' + (criar ? "active" : "") + '">Criar conta grátis</button></div>' +
      (state.authError ? '<div class="form-error" role="alert">' + esc(state.authError) + "</div>" : "") +
      (state.providers.google
        ? '<a class="google-btn" href="/auth/google"><span class="g" aria-hidden="true">G</span> Continuar com Google</a><div class="or">ou com e-mail ou celular e senha</div>'
        : "") +
      '<form id="authForm" novalidate>' +
      (criar
        ? '<div class="field"><label for="authCompany">Nome da empresa</label>' +
          '<input id="authCompany" autocomplete="organization" placeholder="Ex.: Mercado da Esquina" required></div>'
        : "") +
      '<div class="field"><label for="authEmail">E-mail ou celular</label>' +
      '<input id="authEmail" type="text" autocomplete="username" placeholder="voce@empresa.com.br ou (32) 99999-9999" required>' +
      '<p class="muted small" style="margin-top:6px">Pode entrar com seu e-mail ou com o número do celular (com DDD) — você escolhe na hora de criar a conta.</p></div>' +
      '<div class="field"><label for="authPassword">Senha</label>' +
      '<input id="authPassword" type="password" autocomplete="' + (criar ? "new-password" : "current-password") + '" placeholder="Sua senha" required></div>' +
      (criar
        ? '<details class="optional"><summary>Perfil da empresa (opcional — dá para preencher depois)</summary><div class="optional-body">' +
          profileFieldsHtml("reg", {}) + logoFieldsHtml("reg", {}) + "</div></details>"
        : "") +
      '<button type="submit" class="btn block" id="authSubmit">' +
      (criar ? "Criar conta grátis (até 30 produtos)" : "Entrar") + "</button>" +
      "</form>" +
      '<p class="auth-switch">' +
      (criar ? 'Já tem conta? <button type="button" id="switchAuth">Entrar</button>'
             : 'Ainda não tem conta? <button type="button" id="switchAuth">Criar conta grátis</button>') +
      "</p>" +
      '<p class="muted small" style="text-align:center;margin-top:12px">Sem cartão de crédito. <a href="/">Conhecer o StockTalk</a></p>' +
      "</div></div>";

    function setMode(mode) { state.authMode = mode; state.authError = ""; renderAuth(); }
    document.getElementById("tabEntrar").addEventListener("click", function () { setMode("entrar"); });
    document.getElementById("tabCriar").addEventListener("click", function () { setMode("criar"); });
    document.getElementById("switchAuth").addEventListener("click", function () { setMode(criar ? "entrar" : "criar"); });

    document.getElementById("authForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var login = document.getElementById("authEmail").value.trim();
      var password = document.getElementById("authPassword").value;
      var btn = document.getElementById("authSubmit");
      if (!login || !password) { state.authError = "Preencha seu e-mail ou celular e a senha."; return renderAuth(); }
      btn.disabled = true; btn.textContent = criar ? "Criando sua conta…" : "Entrando…";

      function doAuth(profile) {
        var req = criar
          ? api("/api/auth/register", { method: "POST", body: {
              companyName: document.getElementById("authCompany").value.trim(),
              login: login, password: password, profile: profile || {}
            } })
          : api("/api/auth/login", { method: "POST", body: { login: login, password: password } });
        req.then(function () { return loadMe(); })
          .then(function () {
            state.authError = "";
            toast(criar ? "Conta criada! Vamos cadastrar seus produtos." : "Bem-vindo de volta!");
            navigate("painel");
          })
          .catch(function (err) {
            state.authError = (err && err.message) || "Não consegui entrar. Confira os dados e tente de novo.";
            renderAuth();
          });
      }
      if (criar) {
        var companyName = document.getElementById("authCompany").value.trim();
        if (!companyName) { state.authError = "Qual é o nome da sua empresa?"; return renderAuth(); }
        collectLogo("reg", "", function (logo) {
          if (logo === undefined) { btn.disabled = false; btn.textContent = "Criar conta grátis (até 30 produtos)"; return; }
          doAuth(collectProfile("reg", logo));
        });
      } else {
        doAuth(null);
      }
    });
  }
  function loadMe() {
    return api("/api/auth/me").then(function (data) {
      state.company = data.company || data;
      setChrome(true);
      return state.company;
    });
  }

  /* ---------------- painel ---------------- */
  function severityIcon(alert) {
    var kind = String(alert.kind || "").toLowerCase();
    if (kind.indexOf("venc") >= 0 || kind.indexOf("expir") >= 0) return "📅";
    if (kind.indexOf("parad") >= 0 || kind.indexOf("stale") >= 0) return "🐢";
    if (kind.indexOf("repet") >= 0 || kind.indexOf("duplic") >= 0) return "🔁";
    if (kind.indexOf("sem") >= 0 || kind.indexOf("out") >= 0 || kind.indexOf("zer") >= 0) return "🚫";
    if (kind.indexOf("vend") >= 0 || kind.indexOf("top") >= 0) return "🏆";
    return "⚠️";
  }
  function renderPainel() {
    loadingView("Montando seu painel…");
    api("/api/dashboard").then(function (data) {
      state.dashboard = data;
      var s = data.summary || {};
      var alerts = data.alerts || [];
      var top = data.topSellers || [];
      var name = state.company ? state.company.name : "";
      var html =
        '<h1 class="page-title">' + esc(greeting()) + (name ? ", " + esc(name) : "") + "</h1>" +
        '<p class="page-sub">Aqui está o resumo do seu estoque, sem complicação.</p>' +
        '<div class="action-row" style="margin:0 0 16px">' +
        '<a class="btn" href="/api/export.xlsx" download>📊 Exportar para Excel</a>' +
        '<span class="muted small">Planilha completa e explicada, com gráficos: resumo, produtos, movimentações e alertas.</span></div>';

      if (!s.totalProducts) {
        html += '<div class="empty"><span class="ico" aria-hidden="true">📦</span>' +
          "<h2>Seu estoque ainda está vazio por aqui</h2>" +
          "<p>Cadastre o primeiro produto (leva menos de 30 segundos) ou importe sua planilha em CSV. Aí os avisos começam a aparecer.</p>" +
          '<div class="actions"><button type="button" class="btn" id="emptyNew">Cadastrar produto</button>' +
          '<button type="button" class="btn ghost" id="emptyImport">Importar planilha (CSV)</button></div></div>';
        viewEl.innerHTML = html;
        document.getElementById("emptyNew").addEventListener("click", function () { openProductForm(null); });
        document.getElementById("emptyImport").addEventListener("click", function () { navigate("produtos"); setTimeout(openImport, 60); });
        return;
      }

      html +=
        '<div class="stock-hero"><div class="label">Seu estoque vale hoje (pelo custo)</div>' +
        '<div class="value">' + brl(s.stockValueCost) + "</div>" +
        '<div class="sub">Pelo preço de venda, são ' + brl(s.stockValueSale) + " em mercadoria na prateleira.</div></div>" +

        '<div class="summary-grid">' +
        summaryCard(s.totalProducts, "produtos cadastrados", "", "produtos") +
        summaryCard(num(s.totalUnits), "unidades em estoque", "", "produtos") +
        summaryCard(s.lowStockCount || 0, "tá acabando", s.lowStockCount ? "warn" : "ok", "acabando") +
        summaryCard(s.outOfStockCount || 0, "sem estoque", s.outOfStockCount ? "bad" : "ok", "acabando") +
        summaryCard(s.expiringCount || 0, "vencendo em breve", s.expiringCount ? "bad" : "ok", "produtos") +
        summaryCard(s.staleCount || 0, "parados (dinheiro preso)", s.staleCount ? "warn" : "ok", "produtos") +
        "</div>";

      html += '<div class="card"><h2>🔔 Avisos para você</h2>';
      if (!alerts.length) {
        html += '<p class="muted">Nada urgente por aqui. 🎉 Nenhum produto acabando, vencendo ou parado além do normal.</p>';
      } else {
        alerts.forEach(function (a, i) {
          html += '<div class="alert sev-' + esc(String(a.severity || "media").toLowerCase()) + '">' +
            '<span class="ico" aria-hidden="true">' + severityIcon(a) + '</span><div class="body">' +
            "<b>" + esc(a.title || "Aviso") + "</b>" +
            (a.message ? "<p>" + esc(a.message) + "</p>" : "") +
            (a.action && a.action.label
              ? '<button type="button" class="btn small" data-alert-action="' + i + '">' + esc(a.action.label) + "</button>"
              : "") +
            "</div></div>";
        });
      }
      html += "</div>";

      if (top.length) {
        html += '<div class="card"><h2>🏆 Mais vendidos (últimos 30 dias)</h2><ul class="top-list">';
        top.forEach(function (t) {
          html += "<li><span>" + esc(t.name) + '</span><span class="units">' + num(t.unitsSold30d) + " vendidos</span></li>";
        });
        html += "</ul></div>";
      }
      viewEl.innerHTML = html;

      var cards = viewEl.querySelectorAll("[data-go]");
      for (var i = 0; i < cards.length; i++) {
        cards[i].addEventListener("click", function () { navigate(this.getAttribute("data-go")); });
      }
      var actionBtns = viewEl.querySelectorAll("[data-alert-action]");
      for (var j = 0; j < actionBtns.length; j++) {
        actionBtns[j].addEventListener("click", function () {
          followAlertAction(alerts[Number(this.getAttribute("data-alert-action"))]);
        });
      }
    }).catch(function (err) {
      if (!handleApiError(err)) errorView(err, renderPainel);
    });
  }
  function summaryCard(n, label, cls, go) {
    return '<button type="button" class="summary-card ' + cls + '" data-go="' + go + '">' +
      '<div class="n">' + esc(n) + '</div><div class="t">' + esc(label) + "</div></button>";
  }
  function followAlertAction(alert) {
    if (!alert) return;
    var href = alert.action && alert.action.href ? String(alert.action.href) : "";
    var viewMatch = href.match(/[?&]view=([a-z]+)/i) || href.match(/^#\/?([a-z]+)/i);
    var known = { painel: 1, produtos: 1, acabando: 1, historico: 1, conta: 1, movimentar: 1 };
    if (alert.productId && (!viewMatch || viewMatch[1] === "produtos")) {
      return openProductDetail(alert.productId);
    }
    if (viewMatch && known[viewMatch[1].toLowerCase()]) {
      return navigate(viewMatch[1].toLowerCase());
    }
    if (alert.productId) return openProductDetail(alert.productId);
    navigate("produtos");
  }

  /* ---------------- produtos ---------------- */
  function productBadge(p) {
    var qty = Number(p.quantity) || 0;
    var days = daysUntil(p.expiresAt);
    if (qty <= 0) return '<span class="badge bad">Sem estoque</span>';
    if (days !== null && days < 0) return '<span class="badge bad">Vencido</span>';
    if (days !== null && days <= 15) return '<span class="badge bad">Vence em ' + days + (days === 1 ? " dia" : " dias") + "</span>";
    if (p.minStock != null && qty <= Number(p.minStock)) return '<span class="badge warn">Tá acabando</span>';
    return '<span class="badge ok">OK</span>';
  }
  function renderProdutos() {
    viewEl.innerHTML =
      '<h1 class="page-title">Produtos</h1>' +
      '<p class="page-sub">Busque pelo nome e veja o saldo na hora. Toque num produto para ver detalhes e movimentar.</p>' +
      '<div class="toolbar">' +
      '<div class="search-field"><label class="small muted" for="searchInput">Buscar produto</label>' +
      '<input id="searchInput" type="search" placeholder="Ex.: coca, capinha, detergente…" value="' + esc(state.search) + '"></div>' +
      '<div><label class="small muted" for="categorySelect">Categoria</label>' +
      '<select id="categorySelect"><option value="">Todas</option></select></div>' +
      '<div><label class="small muted" aria-hidden="true">&nbsp;</label><br>' +
      '<button type="button" class="btn" id="newProductBtn">＋ Novo produto</button></div>' +
      "</div>" +
      '<div class="action-row" style="margin:0 0 16px">' +
      '<button type="button" class="btn ghost" id="importBtn">Importar CSV</button>' +
      '<a class="btn" href="/api/export.xlsx" download>📊 Exportar para Excel</a>' +
      '<a class="btn ghost" href="/api/products/export.csv" download>Exportar CSV</a></div>' +
      '<div id="productList"><p class="loading">Carregando produtos…</p></div>';

    var searchInput = document.getElementById("searchInput");
    var debounce = null;
    searchInput.addEventListener("input", function () {
      clearTimeout(debounce);
      debounce = setTimeout(function () {
        state.search = searchInput.value.trim();
        loadProducts();
      }, 300);
    });
    document.getElementById("categorySelect").addEventListener("change", function () {
      state.category = this.value;
      loadProducts();
    });
    document.getElementById("newProductBtn").addEventListener("click", function () { openProductForm(null); });
    document.getElementById("importBtn").addEventListener("click", openImport);
    loadProducts(true);
  }
  function loadProducts(firstLoad) {
    var listEl = document.getElementById("productList");
    if (!listEl) return;
    var params = [];
    if (state.search) params.push("search=" + encodeURIComponent(state.search));
    if (state.category) params.push("category=" + encodeURIComponent(state.category));
    api("/api/products" + (params.length ? "?" + params.join("&") : "")).then(function (data) {
      var products = data.products || data || [];
      state.products = products;
      if (firstLoad && !state.search && !state.category) {
        var cats = {};
        products.forEach(function (p) { if (p.category) cats[p.category] = 1; });
        state.categories = Object.keys(cats).sort();
        var sel = document.getElementById("categorySelect");
        if (sel) {
          sel.innerHTML = '<option value="">Todas</option>' + state.categories.map(function (c) {
            return '<option value="' + esc(c) + '"' + (c === state.category ? " selected" : "") + ">" + esc(c) + "</option>";
          }).join("");
        }
      }
      if (!products.length) {
        var searching = state.search || state.category;
        listEl.innerHTML = '<div class="empty"><span class="ico" aria-hidden="true">' + (searching ? "🔎" : "📦") + "</span>" +
          "<h2>" + (searching ? "Nenhum produto encontrado" : "Nenhum produto cadastrado ainda") + "</h2>" +
          "<p>" + (searching
            ? "Confira a busca ou limpe o filtro de categoria."
            : "Cadastre o primeiro produto em menos de 30 segundos, ou importe sua planilha em CSV de uma vez.") + "</p>" +
          '<div class="actions">' +
          (searching
            ? '<button type="button" class="btn ghost" id="clearFilters">Limpar busca e filtro</button>'
            : '<button type="button" class="btn" id="emptyNew2">Cadastrar produto</button>' +
              '<button type="button" class="btn ghost" id="emptyImport2">Importar CSV</button>') +
          "</div></div>";
        var clear = document.getElementById("clearFilters");
        if (clear) clear.addEventListener("click", function () {
          state.search = ""; state.category = ""; renderProdutos();
        });
        var en = document.getElementById("emptyNew2");
        if (en) en.addEventListener("click", function () { openProductForm(null); });
        var ei = document.getElementById("emptyImport2");
        if (ei) ei.addEventListener("click", openImport);
        return;
      }
      listEl.innerHTML = '<div class="product-list">' + products.map(function (p) {
        var meta = [p.category, p.sku ? "cód. " + p.sku : "", p.salePrice != null ? brl(p.salePrice) : ""]
          .filter(Boolean).join(" · ");
        return '<button type="button" class="product-card" data-product-id="' + esc(p.id) + '">' +
          '<span class="product-main"><span class="product-name">' + esc(p.name) + "</span>" +
          (meta ? '<span class="product-meta" style="display:block">' + esc(meta) + "</span>" : "") +
          productBadge(p) + "</span>" +
          '<span class="product-qty"><span class="n">' + num(p.quantity) + '</span> <span class="u">' + esc(p.unit || "un") + "</span></span>" +
          "</button>";
      }).join("") + "</div>";
      var cards = listEl.querySelectorAll("[data-product-id]");
      for (var i = 0; i < cards.length; i++) {
        cards[i].addEventListener("click", function () { openProductDetail(this.getAttribute("data-product-id")); });
      }
    }).catch(function (err) {
      if (!handleApiError(err)) {
        listEl.innerHTML = '<div class="empty"><span class="ico" aria-hidden="true">😕</span><h2>Não consegui carregar os produtos</h2><p>' +
          esc(err.message) + '</p><div class="actions"><button type="button" class="btn" id="retryProducts">Tentar de novo</button></div></div>';
        document.getElementById("retryProducts").addEventListener("click", function () { loadProducts(firstLoad); });
      }
    });
  }
  function findProduct(id) {
    for (var i = 0; i < state.products.length; i++) {
      if (String(state.products[i].id) === String(id)) return state.products[i];
    }
    if (state.dashboard && state.dashboard.lowStock) {
      for (var j = 0; j < state.dashboard.lowStock.length; j++) {
        if (String(state.dashboard.lowStock[j].id) === String(id)) return state.dashboard.lowStock[j];
      }
    }
    return null;
  }
  function openProductDetail(id) {
    var p = findProduct(id);
    function show(product) {
      var days = daysUntil(product.expiresAt);
      openModal(
        "<h2>" + esc(product.name) + "</h2>" +
        '<p class="muted small">' + esc([product.category, product.sku ? "código " + product.sku : ""].filter(Boolean).join(" · ") || "Sem categoria") + "</p>" +
        productBadge(product) +
        '<div class="detail-grid">' +
        detailItem("Saldo atual", num(product.quantity) + " " + (product.unit || "un")) +
        detailItem("Preço de custo", product.costPrice != null ? brl(product.costPrice) : "—") +
        detailItem("Preço de venda", product.salePrice != null ? brl(product.salePrice) : "—") +
        detailItem("Estoque mínimo", product.minStock != null ? num(product.minStock) + " " + (product.unit || "un") : "—") +
        detailItem("Validade", product.expiresAt ? fmtDate(product.expiresAt) + (days !== null ? (days < 0 ? " (vencido)" : " (em " + days + " dias)") : "") : "—") +
        detailItem("Última movimentação", product.lastMovementAt ? fmtDateTime(product.lastMovementAt) : "—") +
        "</div>" +
        '<div class="action-row">' +
        '<button type="button" class="btn big-action entrada" id="detailEntrada">＋ Entrou</button>' +
        '<button type="button" class="btn big-action saida" id="detailSaida">－ Saiu</button></div>' +
        '<div class="action-row">' +
        '<button type="button" class="btn ghost" id="detailEdit">Editar</button>' +
        '<button type="button" class="btn danger" id="detailDelete">Excluir</button></div>' +
        '<h3 style="margin:20px 0 10px">Histórico deste produto</h3><div id="detailHistory"><p class="muted">Carregando…</p></div>'
      );
      document.getElementById("detailEntrada").addEventListener("click", function () { closeModal(); openMovement(product, "entrada"); });
      document.getElementById("detailSaida").addEventListener("click", function () { closeModal(); openMovement(product, "saida"); });
      document.getElementById("detailEdit").addEventListener("click", function () { openProductForm(product); });
      document.getElementById("detailDelete").addEventListener("click", function () {
        confirmModal("Excluir “" + product.name + "”?",
          "O produto sai da lista. O histórico de movimentações continua registrado. Essa ação não tem volta.",
          "Excluir produto", function () {
            api("/api/products/" + encodeURIComponent(product.id), { method: "DELETE" })
              .then(function () {
                toast("Produto excluído.");
                refreshAfterChange();
              })
              .catch(function (err) { handleApiError(err); });
          });
      });
      api("/api/movements?productId=" + encodeURIComponent(product.id) + "&limit=20")
        .then(function (data) {
          var el = document.getElementById("detailHistory");
          if (el) el.innerHTML = movementsHtml(data.movements || [], true);
        })
        .catch(function () {
          var el = document.getElementById("detailHistory");
          if (el) el.innerHTML = '<p class="muted">Não consegui carregar o histórico agora.</p>';
        });
    }
    if (p) return show(p);
    api("/api/products").then(function (data) {
      state.products = data.products || [];
      var found = findProduct(id);
      if (found) show(found);
      else toast("Produto não encontrado. Ele pode ter sido excluído.", true);
    }).catch(function (err) { handleApiError(err); });
  }
  function detailItem(t, v) {
    return '<div class="item"><div class="t">' + esc(t) + '</div><div class="v">' + esc(v) + "</div></div>";
  }
  function openProductForm(product) {
    var editing = !!product;
    var p = product || {};
    var units = ["un", "kg", "g", "L", "ml", "cx", "pct", "par", "m"];
    if (p.unit && units.indexOf(p.unit) < 0) units.push(p.unit);
    openModal(
      "<h2>" + (editing ? "Editar produto" : "Novo produto") + "</h2>" +
      '<p class="muted small" style="margin-bottom:14px">' +
      (editing ? "Ajuste os dados e salve." : "Só o nome é obrigatório — o resto você pode completar depois.") + "</p>" +
      '<form id="productForm" novalidate><div id="productFormError"></div>' +
      '<div class="field"><label for="pfName">Nome do produto</label>' +
      '<input id="pfName" placeholder="Ex.: Coca-Cola 2L" value="' + esc(p.name || "") + '" required></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="pfCategory">Categoria</label>' +
      '<input id="pfCategory" list="categoryList" placeholder="Ex.: bebidas" value="' + esc(p.category || "") + '">' +
      '<datalist id="categoryList">' + state.categories.map(function (c) { return '<option value="' + esc(c) + '">'; }).join("") + "</datalist></div>" +
      '<div class="field"><label for="pfSku">Código (SKU) <span class="hint">opcional</span></label>' +
      '<input id="pfSku" value="' + esc(p.sku || "") + '"></div></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="pfCost">Preço de custo (R$)</label>' +
      '<input id="pfCost" inputmode="decimal" placeholder="0,00" value="' + esc(p.costPrice != null ? String(p.costPrice).replace(".", ",") : "") + '"></div>' +
      '<div class="field"><label for="pfSale">Preço de venda (R$)</label>' +
      '<input id="pfSale" inputmode="decimal" placeholder="0,00" value="' + esc(p.salePrice != null ? String(p.salePrice).replace(".", ",") : "") + '"></div></div>' +
      '<div class="form-row">' +
      (editing
        ? '<div class="field"><label>Saldo atual</label><input value="' + esc(num(p.quantity) + " " + (p.unit || "un")) + '" disabled>' +
          '<span class="hint">Para mudar o saldo, use Entrou/Saiu ou Ajuste.</span></div>'
        : '<div class="field"><label for="pfQty">Quantidade inicial</label>' +
          '<input id="pfQty" inputmode="decimal" placeholder="0" value="0"></div>') +
      '<div class="field"><label for="pfUnit">Unidade</label><select id="pfUnit">' +
      units.map(function (u) { return '<option value="' + esc(u) + '"' + (u === (p.unit || "un") ? " selected" : "") + ">" + esc(u) + "</option>"; }).join("") +
      "</select></div></div>" +
      '<div class="form-row">' +
      '<div class="field"><label for="pfMin">Estoque mínimo <span class="hint">(avisa quando chegar aqui)</span></label>' +
      '<input id="pfMin" inputmode="decimal" placeholder="Ex.: 6" value="' + esc(p.minStock != null ? p.minStock : "") + '"></div>' +
      '<div class="field"><label for="pfExpires">Validade <span class="hint">opcional</span></label>' +
      '<input id="pfExpires" type="date" value="' + esc(p.expiresAt ? String(p.expiresAt).slice(0, 10) : "") + '"></div></div>' +
      '<button type="submit" class="btn block" id="pfSubmit">' + (editing ? "Salvar alterações" : "Cadastrar produto") + "</button>" +
      "</form>"
    );
    document.getElementById("productForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var name = document.getElementById("pfName").value.trim();
      var errEl = document.getElementById("productFormError");
      if (!name) { errEl.innerHTML = '<div class="form-error">Dê um nome ao produto.</div>'; return; }
      function parseNum(id) {
        var raw = document.getElementById(id).value.trim();
        var v = raw.indexOf(",") >= 0 ? raw.replace(/\./g, "").replace(",", ".") : raw;
        if (v === "") return null;
        var n = Number(v);
        return isNaN(n) ? null : n;
      }
      var body = {
        name: name,
        category: document.getElementById("pfCategory").value.trim(),
        sku: document.getElementById("pfSku").value.trim(),
        unit: document.getElementById("pfUnit").value,
        costPrice: parseNum("pfCost"),
        salePrice: parseNum("pfSale"),
        minStock: parseNum("pfMin"),
        expiresAt: document.getElementById("pfExpires").value || null
      };
      if (!editing) body.quantity = parseNum("pfQty") || 0;
      var btn = document.getElementById("pfSubmit");
      btn.disabled = true; btn.textContent = "Salvando…";
      var req = editing
        ? api("/api/products/" + encodeURIComponent(p.id), { method: "PUT", body: body })
        : api("/api/products", { method: "POST", body: body });
      req.then(function () {
        closeModal();
        toast(editing ? "Produto atualizado." : "Produto cadastrado! 🎉");
        refreshAfterChange();
      }).catch(function (err) {
        btn.disabled = false; btn.textContent = editing ? "Salvar alterações" : "Cadastrar produto";
        if (err.status === 401) return handleApiError(err);
        errEl.innerHTML = '<div class="form-error">' + esc(err.message) + "</div>";
      });
    });
  }
  function openImport() {
    openModal(
      "<h2>Importar produtos (CSV)</h2>" +
      '<p class="muted small" style="margin-bottom:14px">Cole o conteúdo da planilha ou escolha o arquivo .csv. ' +
      "A primeira linha deve ter os nomes das colunas — por exemplo: " +
      "<code>nome;categoria;custo;venda;quantidade;estoque_minimo;validade</code>. " +
      "Produtos com erro são pulados e a gente te mostra quais foram.</p>" +
      '<div id="importError"></div>' +
      '<div class="field"><label for="importFile">Arquivo .csv</label>' +
      '<input type="file" id="importFile" accept=".csv,text/csv,text/plain"></div>' +
      '<div class="field"><label for="importText">…ou cole o texto aqui</label>' +
      '<textarea id="importText" placeholder="nome;categoria;custo;venda;quantidade;estoque_minimo&#10;Coca-Cola 2L;bebidas;6,50;10,00;24;6"></textarea></div>' +
      '<button type="button" class="btn block" id="importSubmit">Importar produtos</button>' +
      '<div id="importResult" class="import-result"></div>'
    );
    document.getElementById("importFile").addEventListener("change", function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { document.getElementById("importText").value = String(reader.result); };
      reader.onerror = function () { toast("Não consegui ler esse arquivo.", true); };
      reader.readAsText(file);
    });
    document.getElementById("importSubmit").addEventListener("click", function () {
      var csv = document.getElementById("importText").value.trim();
      var errEl = document.getElementById("importError");
      if (!csv) { errEl.innerHTML = '<div class="form-error">Cole o texto ou escolha o arquivo .csv primeiro.</div>'; return; }
      var btn = this;
      btn.disabled = true; btn.textContent = "Importando…";
      api("/api/products/import", { method: "POST", body: { csv: csv } })
        .then(function (data) {
          btn.disabled = false; btn.textContent = "Importar produtos";
          var errors = data.errors || [];
          var html = '<div class="form-ok">' + (data.created || 0) + " produto(s) importado(s)" +
            (data.skipped ? ", " + data.skipped + " pulado(s)" : "") + ".</div>";
          if (errors.length) {
            html += "<p class='muted small'>Linhas com problema:</p><ul>" +
              errors.slice(0, 30).map(function (e) {
                return "<li>" + esc(typeof e === "string" ? e : (e.message || JSON.stringify(e))) + "</li>";
              }).join("") + "</ul>";
          }
          document.getElementById("importResult").innerHTML = html;
          if (data.created) { toast(data.created + " produto(s) importado(s)! 🎉"); refreshAfterChange(true); }
        })
        .catch(function (err) {
          btn.disabled = false; btn.textContent = "Importar produtos";
          if (err.status === 401) return handleApiError(err);
          errEl.innerHTML = '<div class="form-error">' + esc(err.message) + "</div>";
        });
    });
  }
  function refreshAfterChange(keepModal) {
    if (!keepModal) closeModal();
    state.dashboard = null;
    loadMe().catch(function () { /* uso/limites atualizam na próxima carga */ });
    if (state.view === "produtos") loadProducts(true);
    else navigate(state.view === "movimentar" ? "painel" : state.view);
  }

  /* ---------------- movimentar ---------------- */
  var REASONS = [
    { value: "compra", label: "Compra" },
    { value: "venda", label: "Venda" },
    { value: "perda", label: "Perda / quebra" },
    { value: "ajuste", label: "Ajuste de contagem" },
    { value: "outro", label: "Outro" }
  ];
  function defaultReason(type) {
    return type === "entrada" ? "compra" : type === "saida" ? "venda" : "ajuste";
  }
  function openMovement(product, type, quantity) {
    state.movement = {
      product: product || null,
      type: type || "entrada",
      quantity: quantity != null ? quantity : 1,
      reason: defaultReason(type || "entrada")
    };
    navigate("movimentar");
  }
  function renderMovimentar() {
    var m = state.movement || { product: null, type: "entrada", quantity: 1, reason: "compra" };
    state.movement = m;
    var titles = { entrada: "Entrou no estoque", saida: "Saiu do estoque", ajuste: "Ajustar saldo" };
    viewEl.innerHTML =
      '<h1 class="page-title">' + titles[m.type] + "</h1>" +
      '<p class="page-sub">Escolha o produto, a quantidade e o motivo. Três toques e acabou.</p>' +
      '<div class="type-toggle" role="group" aria-label="Tipo de movimentação">' +
      ["entrada", "saida", "ajuste"].map(function (t) {
        var label = t === "entrada" ? "＋ Entrou" : t === "saida" ? "－ Saiu" : "⚖️ Ajuste";
        return '<button type="button" data-mtype="' + t + '" class="' + (m.type === t ? "active-" + t : "") + '">' + label + "</button>";
      }).join("") + "</div>" +
      '<div id="movementError"></div>' +
      '<div id="selectedProduct"></div>' +
      '<div class="field"><label for="movementSearch">' + (m.product ? "Trocar de produto" : "Qual produto?") + "</label>" +
      '<input id="movementSearch" type="search" placeholder="Digite parte do nome…" autocomplete="off">' +
      '<div id="pickList" class="pick-list"></div></div>' +
      '<div class="field"><label for="movementQty">' +
      (m.type === "ajuste" ? 'Novo saldo contado <span class="hint">(quantos você contou na prateleira)</span>' : "Quantidade") + "</label>" +
      '<div class="qty-row"><button type="button" class="qty-btn" id="qtyMinus" aria-label="Diminuir quantidade">−</button>' +
      '<input id="movementQty" inputmode="decimal" value="' + esc(m.quantity) + '">' +
      '<button type="button" class="qty-btn" id="qtyPlus" aria-label="Aumentar quantidade">＋</button></div></div>' +
      '<div class="field"><label>Motivo</label><div class="chip-row" id="reasonChips">' +
      REASONS.map(function (r) {
        return '<button type="button" class="chip' + (m.reason === r.value ? " active" : "") + '" data-reason="' + r.value + '">' + r.label + "</button>";
      }).join("") + "</div></div>" +
      '<div class="field"><label for="movementNote">Observação <span class="hint">opcional</span></label>' +
      '<input id="movementNote" placeholder="Ex.: fornecedor X, nota 123"></div>' +
      '<button type="button" class="btn block" id="movementSubmit" style="padding:16px;font-size:1.08rem">Confirmar</button>' +
      '<button type="button" class="btn ghost block" id="movementCancel" style="margin-top:10px">Cancelar</button>';

    function renderSelected() {
      var el = document.getElementById("selectedProduct");
      if (!m.product) { el.innerHTML = ""; return; }
      el.innerHTML = '<div class="selected-product"><div class="row"><div><b>' + esc(m.product.name) + "</b>" +
        '<div class="muted small">Saldo atual: ' + num(m.product.quantity) + " " + esc(m.product.unit || "un") + "</div></div>" +
        productBadge(m.product) + "</div></div>";
    }
    renderSelected();

    var typeBtns = viewEl.querySelectorAll("[data-mtype]");
    for (var i = 0; i < typeBtns.length; i++) {
      typeBtns[i].addEventListener("click", function () {
        m.type = this.getAttribute("data-mtype");
        m.reason = defaultReason(m.type);
        if (m.type === "ajuste" && m.product) m.quantity = Number(m.product.quantity) || 0;
        else if (Number(m.quantity) < 0) m.quantity = Math.abs(Number(m.quantity)) || 1;
        renderMovimentar();
      });
    }
    var chips = viewEl.querySelectorAll("[data-reason]");
    for (var j = 0; j < chips.length; j++) {
      chips[j].addEventListener("click", function () {
        m.reason = this.getAttribute("data-reason");
        for (var k = 0; k < chips.length; k++) chips[k].classList.toggle("active", chips[k] === this);
      });
    }
    var qtyInput = document.getElementById("movementQty");
    function stepQty(delta) {
      var cur = Number(String(qtyInput.value).replace(",", ".")) || 0;
      var next = cur + delta;
      if (next < 0) next = 0;
      qtyInput.value = next;
      m.quantity = next;
    }
    document.getElementById("qtyMinus").addEventListener("click", function () { stepQty(-1); });
    document.getElementById("qtyPlus").addEventListener("click", function () { stepQty(1); });
    qtyInput.addEventListener("input", function () { m.quantity = qtyInput.value; });

    var searchInput = document.getElementById("movementSearch");
    var pickList = document.getElementById("pickList");
    var debounce = null;
    function searchProducts(q) {
      api("/api/products" + (q ? "?search=" + encodeURIComponent(q) : ""))
        .then(function (data) {
          var products = (data.products || []).slice(0, 30);
          if (!products.length) {
            pickList.innerHTML = '<p class="muted small">' +
              (q ? "Nenhum produto com esse nome. Confira a escrita ou cadastre em Produtos."
                 : "Nenhum produto cadastrado ainda. Cadastre o primeiro em Produtos.") + "</p>";
            return;
          }
          pickList.innerHTML = products.map(function (p) {
            return '<button type="button" class="pick-item' + (m.product && String(m.product.id) === String(p.id) ? " selected" : "") +
              '" data-pick="' + esc(p.id) + '"><span>' + esc(p.name) + '</span><span class="q">' +
              num(p.quantity) + " " + esc(p.unit || "un") + "</span></button>";
          }).join("");
          var items = pickList.querySelectorAll("[data-pick]");
          for (var x = 0; x < items.length; x++) {
            items[x].addEventListener("click", function () {
              var id = this.getAttribute("data-pick");
              for (var y = 0; y < products.length; y++) {
                if (String(products[y].id) === String(id)) m.product = products[y];
              }
              renderSelected();
              pickList.innerHTML = "";
              searchInput.value = "";
              if (m.type === "ajuste" && m.product) {
                m.quantity = Number(m.product.quantity) || 0;
                document.getElementById("movementQty").value = m.quantity;
              }
              document.getElementById("movementQty").focus();
            });
          }
        })
        .catch(function (err) {
          if (err.status === 401) return handleApiError(err);
          pickList.innerHTML = '<p class="muted small">Não consegui buscar agora: ' + esc(err.message) + "</p>";
        });
    }
    searchInput.addEventListener("input", function () {
      clearTimeout(debounce);
      debounce = setTimeout(function () { searchProducts(searchInput.value.trim()); }, 300);
    });
    searchInput.addEventListener("focus", function () {
      if (!pickList.innerHTML) searchProducts(searchInput.value.trim());
    });
    if (!m.product) searchProducts("");

    document.getElementById("movementCancel").addEventListener("click", function () { navigate("painel"); });
    document.getElementById("movementSubmit").addEventListener("click", function () {
      var errEl = document.getElementById("movementError");
      var qty = Number(String(qtyInput.value).replace(",", "."));
      if (!m.product) {
        errEl.innerHTML = '<div class="form-error">Escolha o produto primeiro — toque num item da lista.</div>';
        searchInput.focus(); return;
      }
      if (isNaN(qty) || qty < 0 || (m.type !== "ajuste" && qty === 0)) {
        errEl.innerHTML = '<div class="form-error">' +
          (m.type === "ajuste" ? "Informe o novo saldo contado (zero ou mais)." : "Informe a quantidade (maior que zero).") + "</div>";
        qtyInput.focus(); return;
      }
      var btn = this;
      btn.disabled = true; btn.textContent = "Registrando…";
      api("/api/movements", { method: "POST", body: {
        productId: m.product.id, type: m.type, quantity: qty,
        reason: m.reason, note: document.getElementById("movementNote").value.trim() || undefined
      } }).then(function () {
        var msg = m.type === "ajuste"
          ? "Saldo de “" + m.product.name + "” ajustado para " + num(qty) + " " + (m.product.unit || "un") + ". ✅"
          : "Pronto! " + num(qty) + " " + (m.product.unit || "un") + " de “" + m.product.name + "” " +
            (m.type === "entrada" ? "entraram" : "saíram") + ". ✅";
        toast(msg);
        state.movement = null;
        state.dashboard = null;
        navigate("painel");
      }).catch(function (err) {
        btn.disabled = false; btn.textContent = "Confirmar";
        if (err.status === 401) return handleApiError(err);
        errEl.innerHTML = '<div class="form-error">' + esc(err.message) + "</div>";
      });
    });
  }

  /* ---------------- tá acabando ---------------- */
  function renderAcabando() {
    loadingView("Vendo o que tá acabando…");
    api("/api/dashboard").then(function (data) {
      state.dashboard = data;
      var low = data.lowStock || [];
      var html = '<h1 class="page-title">Tá acabando ⚠️</h1>' +
        '<p class="page-sub">Produtos no estoque mínimo ou abaixo dele, com a quantidade sugerida para repor.</p>';
      if (!low.length) {
        html += '<div class="empty"><span class="ico" aria-hidden="true">🎉</span>' +
          "<h2>Nada acabando por aqui</h2>" +
          "<p>Todos os produtos estão acima do estoque mínimo. Quando algum chegar no limite, ele aparece nesta lista.</p>" +
          '<div class="actions"><button type="button" class="btn ghost" id="lowGoProducts">Ver produtos</button></div></div>';
        viewEl.innerHTML = html;
        document.getElementById("lowGoProducts").addEventListener("click", function () { navigate("produtos"); });
        return;
      }
      html += '<div class="action-row" style="margin:0 0 16px">' +
        '<button type="button" class="btn" id="copyLowList">📋 Copiar lista para o fornecedor</button></div>';
      html += low.map(function (p, i) {
        return '<div class="low-item"><div class="main-info"><b>' + esc(p.name) + "</b> " + productBadge(p) +
          '<div class="muted small">Você tem ' + num(p.quantity) + " " + esc(p.unit || "un") +
          (p.minStock != null ? " (mínimo: " + num(p.minStock) + ")" : "") + "</div>" +
          (p.suggestedPurchase != null
            ? '<div class="suggest">Sugestão: comprar ' + num(p.suggestedPurchase) + " " + esc(p.unit || "un") + "</div>"
            : "") +
          '</div><button type="button" class="btn small" data-low-entrada="' + i + '">Registrar entrada</button></div>';
      }).join("");
      viewEl.innerHTML = html;

      document.getElementById("copyLowList").addEventListener("click", function () {
        var companyName = state.company ? state.company.name : "";
        var lines = ["Olá! Preciso repor estes itens" + (companyName ? " (" + companyName + ")" : "") + ":"];
        low.forEach(function (p) {
          lines.push("- " + p.name + ": " +
            (p.suggestedPurchase != null ? num(p.suggestedPurchase) + " " + (p.unit || "un") : "repor") +
            " (tenho " + num(p.quantity) + " " + (p.unit || "un") + ")");
        });
        copyText(lines.join("\n"));
      });
      var btns = viewEl.querySelectorAll("[data-low-entrada]");
      for (var i = 0; i < btns.length; i++) {
        btns[i].addEventListener("click", function () {
          var p = low[Number(this.getAttribute("data-low-entrada"))];
          openMovement(p, "entrada", p.suggestedPurchase != null ? p.suggestedPurchase : 1);
        });
      }
    }).catch(function (err) {
      if (!handleApiError(err)) errorView(err, renderAcabando);
    });
  }
  function copyText(text) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast("Lista copiada! É só colar no WhatsApp do fornecedor. 📋"); }
      catch (e) { toast("Não consegui copiar automaticamente.", true); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast("Lista copiada! É só colar no WhatsApp do fornecedor. 📋");
      }, fallback);
    } else fallback();
  }

  /* ---------------- histórico ---------------- */
  function movementLabel(mv) {
    var type = String(mv.type || "").toLowerCase();
    var reasonMap = { compra: "Compra", venda: "Venda", perda: "Perda / quebra", ajuste: "Ajuste de contagem", outro: "Outro" };
    var typeLabel = type === "entrada" ? "Entrou" : type === "saida" ? "Saiu" : "Ajuste";
    var reason = reasonMap[String(mv.reason || "").toLowerCase()] || mv.reason || "";
    return reason && reason.toLowerCase() !== typeLabel.toLowerCase() ? typeLabel + " · " + reason : typeLabel;
  }
  function movementsHtml(movements, compact) {
    if (!movements.length) {
      return '<div class="empty"><span class="ico" aria-hidden="true">🕘</span><h2>Nenhuma movimentação ainda</h2>' +
        "<p>Quando você registrar uma entrada ou saída, ela aparece aqui — com quem mexeu e quando.</p></div>";
    }
    return '<div class="mov-list">' + movements.map(function (mv) {
      var delta = mv.delta != null ? Number(mv.delta)
        : (String(mv.type).toLowerCase() === "saida" ? -Math.abs(Number(mv.quantity) || 0) : Number(mv.quantity) || 0);
      var cls = delta > 0 ? "pos" : delta < 0 ? "neg" : "zero";
      var sign = delta > 0 ? "+" : "";
      var meta = [movementLabel(mv),
        mv.balanceAfter != null ? "saldo depois: " + num(mv.balanceAfter) : "",
        mv.userName ? "por " + mv.userName : "",
        fmtDateTime(mv.createdAt)].filter(Boolean).join(" · ");
      return '<div class="mov"><div class="body">' +
        (compact ? "" : '<div class="name">' + esc(mv.productName || "Produto") + "</div>") +
        '<div class="meta">' + esc(meta) + (mv.note ? " — " + esc(mv.note) : "") + "</div></div>" +
        '<div class="delta ' + cls + '">' + sign + num(delta) + "</div></div>";
    }).join("") + "</div>";
  }
  function renderHistorico() {
    loadingView("Carregando o histórico…");
    api("/api/movements?limit=50").then(function (data) {
      viewEl.innerHTML = '<h1 class="page-title">Histórico</h1>' +
        '<p class="page-sub">As últimas movimentações da sua empresa: o que entrou, o que saiu, quem mexeu e quando.</p>' +
        movementsHtml(data.movements || [], false);
    }).catch(function (err) {
      if (!handleApiError(err)) errorView(err, renderHistorico);
    });
  }

  /* ---------------- conta ---------------- */
  function usageBar(label, used, limit) {
    used = Number(used) || 0; limit = Number(limit) || 0;
    var pct = limit > 0 ? Math.min(100, Math.round(used / limit * 100)) : 0;
    var full = limit > 0 && used >= limit;
    return '<div class="usage"><div class="row"><span>' + esc(label) + "</span><b>" +
      used + " de " + (limit || "—") + (full ? " (limite atingido)" : "") + '</b></div>' +
      '<div class="bar"><div class="fill' + (full ? " full" : "") + '" style="width:' + pct + '%"></div></div></div>';
  }
  function renderConta(anchor) {
    loadingView("Carregando sua conta…");
    loadMe().then(function (company) {
      var p = company.profile || {};
      var limits = company.limits || {};
      var usage = company.usage || {};
      viewEl.innerHTML =
        '<h1 class="page-title">Conta</h1>' +
        '<p class="page-sub">Perfil da empresa, plano, usuários e seus dados.</p>' +

        '<div class="card" id="conta-plano"><h2>Seu plano</h2>' +
        '<div class="plan-name">' + esc(planLabel(company.plan)) + "</div>" +
        '<p class="muted small" style="margin-bottom:14px">' + esc(fmtLogin(company)) + "</p>" +
        usageBar("Produtos", usage.products, limits.products) +
        usageBar("Usuários", usage.users, limits.users) +
        '<p class="muted small">Precisa de mais espaço? Veja os planos na <a href="/#planos">página inicial</a> — ' +
        "Essencial R$ 49/mês (300 produtos, 2 usuários) e Profissional R$ 99/mês (2.000 produtos, 5 usuários), " +
        "pagando via Pix, sem cartão.</p></div>" +

        '<div class="card" id="conta-perfil"><h2>Perfil da empresa</h2>' +
        '<form id="profileForm" novalidate><div id="profileMsg"></div>' +
        '<div class="field"><label for="profileName">Nome da empresa</label>' +
        '<input id="profileName" value="' + esc(company.name || "") + '"></div>' +
        profileFieldsHtml("prof", p) + logoFieldsHtml("prof", p) +
        '<button type="submit" class="btn block" id="profileSubmit">Salvar perfil</button></form></div>' +

        '<div class="card" id="conta-usuarios"><h2>Usuários</h2><div id="usersArea"><p class="muted">Carregando…</p></div></div>' +

        '<div class="card"><h2>Seus dados</h2>' +
        '<p class="muted" style="margin-bottom:14px">Baixe todo o seu estoque numa planilha Excel bem explicada, com gráficos, ou só a lista de produtos em CSV. Seus dados são seus.</p>' +
        '<a class="btn block" href="/api/export.xlsx" download>📊 Exportar para Excel</a>' +
        '<a class="btn ghost block" href="/api/products/export.csv" download style="margin-top:10px">Exportar produtos (CSV)</a>' +
        '<button type="button" class="btn ghost block danger-text" id="contaLogout" style="margin-top:10px">Sair da conta</button></div>';

      document.getElementById("contaLogout").addEventListener("click", function () {
        document.getElementById("logoutBtn").click();
      });
      document.getElementById("profileForm").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var name = document.getElementById("profileName").value.trim();
        var msg = document.getElementById("profileMsg");
        var btn = document.getElementById("profileSubmit");
        if (!name) { msg.innerHTML = '<div class="form-error">O nome da empresa não pode ficar vazio.</div>'; return; }
        btn.disabled = true; btn.textContent = "Salvando…";
        collectLogo("prof", p.logo || "", function (logo) {
          if (logo === undefined) { btn.disabled = false; btn.textContent = "Salvar perfil"; return; }
          api("/api/auth/profile", { method: "PUT", body: { name: name, profile: collectProfile("prof", logo) } })
            .then(function () { return loadMe(); })
            .then(function () {
              toast("Perfil salvo! ✅");
              renderConta("perfil");
            })
            .catch(function (err) {
              btn.disabled = false; btn.textContent = "Salvar perfil";
              if (err.status === 401) return handleApiError(err);
              msg.innerHTML = '<div class="form-error">' + esc(err.message) + "</div>";
            });
        });
      });

      renderUsers(company);
      if (anchor) {
        var target = document.getElementById("conta-" + anchor);
        if (target) setTimeout(function () { target.scrollIntoView({ behavior: "smooth", block: "start" }); }, 80);
      }
    }).catch(function (err) {
      if (!handleApiError(err)) errorView(err, function () { renderConta(anchor); });
    });
  }
  function renderUsers(company) {
    var area = document.getElementById("usersArea");
    if (!area) return;
    var limits = company.limits || {};
    var usage = company.usage || {};
    var atLimit = limits.users != null && Number(usage.users) >= Number(limits.users);
    api("/api/users").then(function (data) {
      var users = data.users || data || [];
      var html = "";
      if (users.length) {
        html += users.map(function (u) {
          return '<div class="user-item"><div><b>' + esc(u.name || fmtLogin(u) || "Usuário") + "</b>" +
            (fmtLogin(u) && u.name ? '<div class="muted small">' + esc(fmtLogin(u)) + "</div>" : "") + "</div>" +
            '<button type="button" class="btn small danger" data-remove-user="' + esc(u.id) + '" data-user-name="' + esc(u.name || fmtLogin(u) || "") + '">Remover</button></div>';
        }).join("");
      } else {
        html += '<p class="muted">Só você por aqui por enquanto.</p>';
      }
      html += '<div style="margin-top:16px">';
      if (atLimit) {
        html += '<div class="form-error" style="background:rgba(250,204,21,.12);border-color:var(--yellow);color:#fef08a">' +
          "Você já usa " + esc(usage.users) + " de " + esc(limits.users) + " usuário(s) do plano " + esc(planLabel(company.plan)) +
          ". Para adicionar mais gente, é só subir de plano — veja na <a href=\"/#planos\">página inicial</a>.</div>";
      } else {
        html += '<form id="addUserForm" novalidate><div id="addUserMsg"></div>' +
          '<div class="form-row">' +
          '<div class="field"><label for="newUserName">Nome</label><input id="newUserName" placeholder="Nome da pessoa"></div>' +
          '<div class="field"><label for="newUserEmail">E-mail ou celular</label><input id="newUserEmail" type="text" autocomplete="off" placeholder="pessoa@empresa.com.br ou (32) 99999-9999"></div></div>' +
          '<div class="field"><label for="newUserPassword">Senha inicial</label>' +
          '<input id="newUserPassword" type="password" autocomplete="new-password" placeholder="Senha para a pessoa entrar"></div>' +
          '<button type="submit" class="btn block" id="addUserSubmit">Adicionar usuário</button></form>';
      }
      html += "</div>";
      area.innerHTML = html;

      var removeBtns = area.querySelectorAll("[data-remove-user]");
      for (var i = 0; i < removeBtns.length; i++) {
        removeBtns[i].addEventListener("click", function () {
          var id = this.getAttribute("data-remove-user");
          var name = this.getAttribute("data-user-name");
          confirmModal("Remover " + name + "?",
            "Essa pessoa não vai mais conseguir entrar na conta da empresa.",
            "Remover usuário", function () {
              api("/api/users/" + encodeURIComponent(id), { method: "DELETE" })
                .then(function () { toast("Usuário removido."); renderConta("usuarios"); })
                .catch(function (err) { handleApiError(err); });
            });
        });
      }
      var form = document.getElementById("addUserForm");
      if (form) form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var name = document.getElementById("newUserName").value.trim();
        var login = document.getElementById("newUserEmail").value.trim();
        var password = document.getElementById("newUserPassword").value;
        var msg = document.getElementById("addUserMsg");
        if (!name || !login || !password) {
          msg.innerHTML = '<div class="form-error">Preencha nome, e-mail ou celular e senha da pessoa.</div>';
          return;
        }
        var btn = document.getElementById("addUserSubmit");
        btn.disabled = true; btn.textContent = "Adicionando…";
        api("/api/users", { method: "POST", body: { name: name, login: login, password: password } })
          .then(function () { toast("Usuário adicionado! ✅"); renderConta("usuarios"); })
          .catch(function (err) {
            btn.disabled = false; btn.textContent = "Adicionar usuário";
            if (err.status === 401) return handleApiError(err);
            msg.innerHTML = '<div class="form-error">' + esc(err.message) + "</div>";
          });
      });
    }).catch(function (err) {
      if (err.status === 401) return handleApiError(err);
      area.innerHTML = '<p class="muted">Não consegui carregar os usuários: ' + esc(err.message) + "</p>";
    });
  }

  /* ---------------- início ---------------- */
  function init() {
    var params = new URLSearchParams(window.location.search);
    var authError = params.get("auth_error");
    if (authError) {
      state.authError = authError;
      history.replaceState(null, "", window.location.pathname);
    }
    api("/api/auth/providers")
      .then(function (data) { state.providers = { google: !!(data && data.google) }; })
      .catch(function () { state.providers = { google: false }; })
      .then(function () { return loadMe(); })
      .then(function () {
        if (authError) toast(authError, true);
        navigate("painel");
      })
      .catch(function () {
        /* 401 ou API ainda fora do ar: tela de entrar, sem quebrar */
        showAuth(state.authError || "");
      });
  }
  init();
})();
