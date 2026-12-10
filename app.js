/* TAUX DU JOUR – site statique, JavaScript natif, sans dépendance. */
(function (root) {
  "use strict";

  /* ============ RÉGLAGES (modifiables ici) ============ */
  var CONFIG = {
    CACHE_MS: 5 * 60 * 1000,        // cache de 5 minutes
    FETCH_TIMEOUT_MS: 12000,
    OZ_GRAMS: 31.1034768,           // 1 once troy en grammes
    WHATSAPP_NUMBER: "",            // ex. "22890000000" (indicatif + numéro, sans + ni espaces). Vide = le visiteur choisit le contact.
    WHATSAPP_MESSAGE: "Bonjour, je vous écris depuis TAUX DU JOUR.",
    URLS: {
      rates: "https://open.er-api.com/v6/latest/USD",
      crypto: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,tether,binancecoin,ripple,dogecoin,cardano,tron&vs_currencies=usd,eur&include_24hr_change=true",
      metals: "https://xaus.com/api/v1/spot",
      // Le platine n'est pas dans /spot : on lit le dernier point du graphique platine du même service.
      platinum: "https://xaus.com/api/v1/chart?symbol=platinum&range=5d&interval=1d"
    }
  };

  // Prix d'exemple, NON actualisés. Modifiez ces deux valeurs directement ici.
  var OIL_EXAMPLE = { brent: 75, wti: 71 };

  var CURRENCIES = [
    ["USD", "Dollar américain"], ["EUR", "Euro"], ["GBP", "Livre sterling"], ["CHF", "Franc suisse"],
    ["XOF", "Franc CFA (UEMOA)"], ["XAF", "Franc CFA (CEMAC)"], ["NGN", "Naira nigérian"], ["GHS", "Cedi ghanéen"],
    ["ZAR", "Rand sud-africain"], ["MAD", "Dirham marocain"], ["DZD", "Dinar algérien"], ["JPY", "Yen japonais"],
    ["CNY", "Yuan chinois"], ["INR", "Roupie indienne"], ["BRL", "Réal brésilien"], ["CAD", "Dollar canadien"],
    ["AUD", "Dollar australien"]
  ];

  var CRYPTOS = [
    { id: "bitcoin", name: "Bitcoin", symbol: "BTC" },
    { id: "ethereum", name: "Ethereum", symbol: "ETH" },
    { id: "solana", name: "Solana", symbol: "SOL" },
    { id: "tether", name: "Tether", symbol: "USDT" },
    { id: "binancecoin", name: "BNB", symbol: "BNB" },
    { id: "ripple", name: "XRP", symbol: "XRP" },
    { id: "dogecoin", name: "Dogecoin", symbol: "DOGE" },
    { id: "cardano", name: "Cardano", symbol: "ADA" },
    { id: "tron", name: "TRON", symbol: "TRX" }
  ];

  /* ============ OUTILS PURS (testés sous Node) ============ */
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function isPos(v) { return isNum(v) && v > 0; }

  function parseAmount(str) {
    var s = String(str == null ? "" : str).replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
    if (s === "" || !/^\d*\.?\d*$/.test(s) || s === ".") return null;
    var n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  // Montant dans la monnaie `from` -> FCFA XOF. Les taux sont exprimés pour 1 USD.
  function convertToXof(amount, from, rates) {
    if (!isNum(amount) || amount < 0 || !rates) return null;
    var r = rates[from], x = rates.XOF;
    if (!isPos(r) || !isPos(x)) return null;
    return amount / r * x;
  }

  function normalizeRates(json) {
    if (!json || json.result !== "success" || !json.rates || typeof json.rates !== "object") {
      throw new Error("réponse inattendue (taux de change)");
    }
    var out = {};
    CURRENCIES.forEach(function (c) {
      if (isPos(json.rates[c[0]])) out[c[0]] = json.rates[c[0]];
    });
    if (!isPos(out.XOF)) throw new Error("taux XOF absent");
    return out;
  }

  function normalizeCrypto(json) {
    if (!json || typeof json !== "object") throw new Error("réponse inattendue (cryptos)");
    var any = false;
    var list = CRYPTOS.map(function (c) {
      var d = json[c.id] || {};
      var change = isNum(d.usd_24h_change) ? d.usd_24h_change : (isNum(d.eur_24h_change) ? d.eur_24h_change : null);
      var item = {
        id: c.id, name: c.name, symbol: c.symbol,
        usd: isNum(d.usd) ? d.usd : null,
        eur: isNum(d.eur) ? d.eur : null,
        change: change
      };
      if (item.usd !== null || item.eur !== null) any = true;
      return item;
    });
    if (!any) throw new Error("aucune crypto dans la réponse");
    return list;
  }

  // Format réel de https://xaus.com/api/v1/spot : spot_usd_oz, per_gram_usd, silver_usd_oz, fx_rates.XOF, data_state, stale, price_as_of.
  function normalizeMetals(json) {
    if (!json || typeof json !== "object") throw new Error("réponse inattendue (métaux)");
    var ds = json.data_state || {};
    if (ds.status === "unavailable") throw new Error("source des métaux indisponible");
    var oz = json.spot_usd_oz;
    if (!isPos(oz) && json.xau && json.xau.currency === "USD" && json.xau.unit === "troy_oz") oz = json.xau.price;
    if (!isPos(oz)) throw new Error("cours de l'or absent");
    var gram = isPos(json.per_gram_usd) ? json.per_gram_usd : oz / CONFIG.OZ_GRAMS;
    var silverOz = isPos(json.silver_usd_oz) ? json.silver_usd_oz : null;
    return {
      goldOz: oz,
      goldGram: gram,
      silverOz: silverOz,
      silverGram: silverOz === null ? null : silverOz / CONFIG.OZ_GRAMS,
      xof: (json.fx_rates && isPos(json.fx_rates.XOF)) ? json.fx_rates.XOF : null,
      stale: json.stale === true || ds.status === "stale",
      asOf: json.price_as_of || ds.as_of || null
    };
  }

  // Format documenté de /api/v1/chart : { currency, points: [ {t, o, h, l, c, v}, ... ] }
  function normalizePlatinum(json) {
    if (!json || !Array.isArray(json.points)) throw new Error("réponse inattendue (platine)");
    if (json.currency && json.currency !== "USD") throw new Error("devise inattendue (platine)");
    for (var i = json.points.length - 1; i >= 0; i--) {
      var p = json.points[i];
      if (p && isPos(p.c)) {
        return { ozUsd: p.c, gramUsd: p.c / CONFIG.OZ_GRAMS, asOf: isNum(p.t) ? new Date(p.t * 1000).toISOString() : null };
      }
    }
    throw new Error("aucun cours du platine");
  }

  function changeClass(v) {
    if (!isNum(v)) return "flat";
    var r = Math.round(v * 100) / 100;
    return r > 0 ? "up" : (r < 0 ? "down" : "flat");
  }

  /* --- Cache localStorage de 5 minutes --- */
  function cacheKey(name) { return "tdj_v1_" + name; }
  function readCache(name, storage) {
    try {
      var raw = storage.getItem(cacheKey(name));
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && isNum(o.t) && o.data !== undefined) return o;
    } catch (e) { /* cache illisible : on l'ignore */ }
    return null;
  }
  function writeCache(name, data, t, storage) {
    try { storage.setItem(cacheKey(name), JSON.stringify({ t: t, data: data })); } catch (e) { /* stockage plein ou bloqué */ }
  }
  function isFresh(entry, now, ttl) {
    return !!entry && now - entry.t >= 0 && now - entry.t < ttl;
  }

  async function fetchJson(url, fetchFn) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, CONFIG.FETCH_TIMEOUT_MS) : null;
    try {
      var res = await fetchFn(url, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function describeError(err) {
    if (err && err.name === "AbortError") return "délai dépassé";
    if (err instanceof TypeError) return "réseau ou accès bloqué";
    return (err && err.message) ? err.message : "erreur inconnue";
  }

  // Ne rejette jamais : une API en panne ne bloque pas les autres.
  async function loadSource(name, url, normalize, force, deps) {
    var now = deps.now ? deps.now() : Date.now();
    var cached = readCache(name, deps.storage);
    if (!force && isFresh(cached, now, CONFIG.CACHE_MS)) {
      return { ok: true, data: cached.data, t: cached.t, fromCache: true };
    }
    try {
      var json = await fetchJson(url, deps.fetchFn);
      var data = normalize(json);
      writeCache(name, data, now, deps.storage);
      return { ok: true, data: data, t: now, fromCache: false };
    } catch (err) {
      return { ok: false, error: describeError(err) };
    }
  }

  /* --- Formats d'affichage (français) --- */
  function nf(min, max) { return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: min, maximumFractionDigits: max }); }
  function fmtUsdPrice(v) { return v >= 1 ? nf(2, 2).format(v) : (v >= 0.01 ? nf(4, 4).format(v) : nf(6, 6).format(v)); }
  function fmtXof(v) { return v >= 1000 ? nf(0, 0).format(v) : nf(2, 2).format(v); }
  function fmtRate(v) { return v >= 1 ? nf(2, 2).format(v) : nf(4, 4).format(v); }
  function fmtAmount(v) { return nf(0, 2).format(v); }
  function fmtPct(v) {
    var r = Math.round(v * 100) / 100;
    return (r > 0 ? "+" : "") + nf(2, 2).format(r) + " %";
  }
  function fmtDate(t) {
    return new Date(t).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  var api = {
    CONFIG: CONFIG, OIL_EXAMPLE: OIL_EXAMPLE, CURRENCIES: CURRENCIES, CRYPTOS: CRYPTOS,
    parseAmount: parseAmount, convertToXof: convertToXof,
    normalizeRates: normalizeRates, normalizeCrypto: normalizeCrypto,
    normalizeMetals: normalizeMetals, normalizePlatinum: normalizePlatinum,
    changeClass: changeClass, readCache: readCache, writeCache: writeCache, isFresh: isFresh,
    loadSource: loadSource, fmtXof: fmtXof, fmtPct: fmtPct, fmtUsdPrice: fmtUsdPrice
  };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; }
  if (typeof document === "undefined") return;

  /* ============ INTERFACE (navigateur uniquement) ============ */
  var state = { rates: null, crypto: null, metals: null, platinum: null };
  var loading = false;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function unavailable(text) { return el("span", "unavailable", text || "Indisponible"); }

  function makeStorage() {
    try {
      var s = window.localStorage;
      s.setItem("tdj_test", "1"); s.removeItem("tdj_test");
      return s;
    } catch (e) {
      var mem = {};
      return { getItem: function (k) { return k in mem ? mem[k] : null; }, setItem: function (k, v) { mem[k] = String(v); } };
    }
  }
  var storage = makeStorage();

  function tile(name, sub) {
    var c = el("div", "card tile");
    c.appendChild(el("p", "name", name));
    if (sub) c.appendChild(el("p", "sub", sub));
    return c;
  }
  function unavailableTile(name, sub) {
    var c = tile(name, sub);
    var b = el("p", "big");
    b.appendChild(unavailable());
    c.appendChild(b);
    return c;
  }
  function setNotice(id, text, isError) {
    var box = $(id);
    clear(box);
    if (text) box.appendChild(el("div", isError ? "notice error" : "notice", text));
  }
  function stampText(res) {
    if (!res) return "Chargement…";
    if (!res.ok) return "Indisponible";
    return "Mis à jour le " + fmtDate(res.t);
  }
  function failText(res) {
    return "Indisponible (" + res.error + "). Les autres sections ne sont pas touchées. Appuyez sur Actualiser pour réessayer.";
  }

  /* --- A. Monnaies --- */
  function renderCurrencies() {
    var res = state.rates, grid = $("monnaies-grid");
    clear(grid);
    $("stamp-monnaies").textContent = stampText(res);
    if (!res) { setNotice("monnaies-notice", ""); return; }
    if (!res.ok) {
      setNotice("monnaies-notice", failText(res), true);
      CURRENCIES.forEach(function (c) { grid.appendChild(unavailableTile(c[0], c[1])); });
      return;
    }
    setNotice("monnaies-notice", "");
    var rates = res.data;
    CURRENCIES.forEach(function (c) {
      var code = c[0];
      if (!isPos(rates[code])) { grid.appendChild(unavailableTile(code, c[1])); return; }
      var t = tile(code, c[1]);
      var big = el("p", "big rate-main", "1 " + code + " = " + fmtXof(rates.XOF / rates[code]));
      big.appendChild(el("small", "", "FCFA"));
      t.appendChild(big);
      t.appendChild(el("p", "line", code === "USD" ? "Monnaie de référence" : "1 USD = " + fmtRate(rates[code]) + " " + code));
      grid.appendChild(t);
    });
  }

  function renderConverter() {
    var big = $("conv-big"), sub = $("conv-sub");
    clear(big); sub.textContent = "";
    var res = state.rates;
    if (!res) { big.appendChild(unavailable("Chargement…")); return; }
    if (!res.ok) { big.appendChild(unavailable()); return; }
    var amount = parseAmount($("conv-amount").value);
    var from = $("conv-from").value;
    if (amount === null) { big.appendChild(unavailable("Saisissez un montant")); return; }
    var xof = convertToXof(amount, from, res.data);
    if (xof === null) { big.appendChild(unavailable()); return; }
    big.appendChild(document.createTextNode(fmtXof(xof)));
    big.appendChild(el("span", "", "FCFA"));
    var unit = convertToXof(1, from, res.data);
    sub.textContent = fmtAmount(amount) + " " + from + " = " + fmtXof(xof) + " XOF. Taux : 1 " + from + " = " + fmtXof(unit) + " FCFA.";
  }

  /* --- B. Cryptos --- */
  function renderCrypto() {
    var res = state.crypto, grid = $("cryptos-grid");
    clear(grid);
    $("stamp-cryptos").textContent = stampText(res);
    if (!res) { setNotice("cryptos-notice", ""); return; }
    if (!res.ok) {
      setNotice("cryptos-notice", failText(res), true);
      CRYPTOS.forEach(function (c) { grid.appendChild(unavailableTile(c.name, c.symbol)); });
      return;
    }
    setNotice("cryptos-notice", "");
    res.data.forEach(function (c) {
      var t = tile(c.name, c.symbol);
      var big = el("p", "big");
      if (c.usd === null) big.appendChild(unavailable()); else { big.appendChild(document.createTextNode(fmtUsdPrice(c.usd))); big.appendChild(el("small", "", "USD")); }
      t.appendChild(big);
      var line = el("p", "line");
      if (c.eur === null) line.appendChild(unavailable()); else { var s = el("strong", "", fmtUsdPrice(c.eur)); line.appendChild(s); line.appendChild(document.createTextNode(" EUR")); }
      t.appendChild(line);
      if (c.change === null) {
        var u = el("p", "line"); u.appendChild(document.createTextNode("24 h : ")); u.appendChild(unavailable()); t.appendChild(u);
      } else {
        var cls = changeClass(c.change);
        var arrow = cls === "up" ? "▲ " : (cls === "down" ? "▼ " : "");
        t.appendChild(el("span", "change " + cls, arrow + fmtPct(c.change) + " (24 h)"));
      }
      grid.appendChild(t);
    });
  }

  /* --- C. Métaux --- */
  function metalTile(name, sub, usd, xofRate) {
    var t = tile(name, sub);
    var big = el("p", "big");
    big.appendChild(document.createTextNode(nf(2, 2).format(usd)));
    big.appendChild(el("small", "", "USD"));
    t.appendChild(big);
    var line = el("p", "line");
    if (isPos(xofRate)) { line.appendChild(el("strong", "", fmtXof(usd * xofRate))); line.appendChild(document.createTextNode(" FCFA")); }
    else line.appendChild(unavailable("FCFA indisponible"));
    t.appendChild(line);
    return t;
  }

  function renderMetals() {
    var res = state.metals, plat = state.platinum, grid = $("metaux-grid");
    clear(grid);
    var stamps = res ? stampText(res) : "Chargement…";
    $("stamp-metaux").textContent = stamps;
    if (!res) { setNotice("metaux-notice", ""); return; }

    var notes = [];
    var xofRate = null;

    if (res.ok) {
      var m = res.data;
      xofRate = m.xof || (state.rates && state.rates.ok ? state.rates.data.XOF : null);
      if (m.stale) notes.push("Cours ancien : dernière cotation reçue" + (m.asOf ? " le " + fmtDate(Date.parse(m.asOf)) : "") + ".");
      grid.appendChild(metalTile("Or par gramme", "XAU", m.goldGram, xofRate));
      grid.appendChild(metalTile("Or par once troy", "XAU, 1 once = " + nf(0, 7).format(CONFIG.OZ_GRAMS) + " g", m.goldOz, xofRate));
      if (m.silverGram === null) grid.appendChild(unavailableTile("Argent par gramme", "XAG"));
      else grid.appendChild(metalTile("Argent par gramme", "XAG", m.silverGram, xofRate));
    } else {
      notes.push("Or et argent : " + failText(res));
      grid.appendChild(unavailableTile("Or par gramme", "XAU"));
      grid.appendChild(unavailableTile("Or par once troy", "XAU"));
      grid.appendChild(unavailableTile("Argent par gramme", "XAG"));
      if (state.rates && state.rates.ok) xofRate = state.rates.data.XOF;
    }

    // Platine
    if (!plat) {
      grid.appendChild(unavailableTile("Platine par once troy", "XPT"));
    } else if (!plat.ok) {
      grid.appendChild(unavailableTile("Platine par once troy", "XPT"));
      notes.push("Platine indisponible (" + plat.error + ").");
    } else {
      var pt = metalTile("Platine par once troy", "XPT", plat.data.ozUsd, xofRate);
      pt.appendChild(el("p", "line", "Par gramme : " + nf(2, 2).format(plat.data.gramUsd) + " USD" + (isPos(xofRate) ? " (" + fmtXof(plat.data.gramUsd * xofRate) + " FCFA)" : "")));
      if (plat.data.asOf) pt.appendChild(el("p", "sub", "Dernier cours reçu le " + fmtDate(Date.parse(plat.data.asOf))));
      grid.appendChild(pt);
    }
    var err = !res.ok;
    setNotice("metaux-notice", notes.join(" "), err);
  }

  /* --- D. Pétrole (prix d'exemple) --- */
  function renderOil() {
    var grid = $("petrole-grid");
    clear(grid);
    $("stamp-petrole").textContent = "Prix d'exemple";
    [["Brent", OIL_EXAMPLE.brent], ["WTI", OIL_EXAMPLE.wti]].forEach(function (o) {
      var t = tile(o[0], "Par baril");
      var big = el("p", "big", nf(0, 2).format(o[1]));
      big.appendChild(el("small", "", "USD / baril"));
      t.appendChild(big);
      t.appendChild(el("span", "sample-badge", "Prix d'exemple, non actualisé"));
      grid.appendChild(t);
    });
  }

  function renderStamp() {
    var best = 0;
    ["rates", "crypto", "metals", "platinum"].forEach(function (k) {
      if (state[k] && state[k].ok && state[k].t > best) best = state[k].t;
    });
    $("global-stamp").textContent = best ? "Dernière actualisation : " + fmtDate(best) : (loading ? "Chargement…" : "Aucune donnée disponible pour le moment");
  }

  function renderAll() {
    renderCurrencies(); renderConverter(); renderCrypto(); renderMetals(); renderOil(); renderStamp();
  }

  /* --- Chargement --- */
  function refreshAll(force) {
    if (loading) return Promise.resolve();
    loading = true;
    var btn = $("refresh-btn");
    btn.disabled = true; btn.classList.add("loading");
    var deps = { storage: storage, fetchFn: function (u, o) { return window.fetch(u, o); } };
    function job(key, name, url, normalize) {
      return loadSource(name, url, normalize, force, deps).then(function (r) { state[key] = r; renderAll(); });
    }
    return Promise.all([
      job("rates", "rates", CONFIG.URLS.rates, normalizeRates),
      job("crypto", "crypto", CONFIG.URLS.crypto, normalizeCrypto),
      job("metals", "metals", CONFIG.URLS.metals, normalizeMetals),
      job("platinum", "platinum", CONFIG.URLS.platinum, normalizePlatinum)
    ]).then(function () {
      loading = false;
      btn.disabled = false; btn.classList.remove("loading");
      renderAll();
    });
  }

  /* --- Navigation --- */
  var TABS = ["monnaies", "cryptos", "metaux", "petrole"];
  function showTab(name, focus) {
    if (TABS.indexOf(name) < 0) name = "monnaies";
    TABS.forEach(function (t) {
      var on = t === name;
      $(t).hidden = !on;
      var b = $("tab-" + t);
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    try { history.replaceState(null, "", "#" + name); } catch (e) { /* ignore */ }
  }

  function init() {
    var sel = $("conv-from");
    CURRENCIES.forEach(function (c) {
      var o = document.createElement("option");
      o.value = c[0]; o.textContent = c[0] + " – " + c[1];
      sel.appendChild(o);
    });
    sel.value = "EUR";
    $("conv-amount").addEventListener("input", renderConverter);
    sel.addEventListener("change", renderConverter);

    TABS.forEach(function (t, i) {
      var b = $("tab-" + t);
      b.addEventListener("click", function () { showTab(t, false); });
      b.addEventListener("keydown", function (e) {
        if (e.key === "ArrowRight") { e.preventDefault(); showTab(TABS[(i + 1) % TABS.length], true); }
        if (e.key === "ArrowLeft") { e.preventDefault(); showTab(TABS[(i + TABS.length - 1) % TABS.length], true); }
      });
    });
    showTab((location.hash || "").replace("#", ""), false);

    $("refresh-btn").addEventListener("click", function () { refreshAll(true); });

    var num = String(CONFIG.WHATSAPP_NUMBER || "").replace(/\D/g, "");
    $("whatsapp-btn").href = "https://wa.me/" + num + "?text=" + encodeURIComponent(CONFIG.WHATSAPP_MESSAGE);

    renderAll();
    refreshAll(false);
    setInterval(function () { if (!document.hidden) refreshAll(false); }, 60000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
