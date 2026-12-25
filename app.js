/* IZECHANGE – site statique, JavaScript natif, sans dépendance. */
(function (root) {
  "use strict";

  /* ============ RÉGLAGES (modifiables ici) ============ */
  var CONFIG = {
    CACHE_MS: 5 * 60 * 1000,        // cache de 5 minutes
    FETCH_TIMEOUT_MS: 12000,
    OZ_GRAMS: 31.1034768,           // 1 once troy en grammes
    WHATSAPP_NUMBER: "",            // Prioritaire : le numéro saisi dans config.js. Vide partout = le visiteur choisit le contact.
    URLS: {
      rates: "https://open.er-api.com/v6/latest/USD",
      crypto: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,tether,binancecoin,ripple,dogecoin,cardano,tron&vs_currencies=usd,eur&include_24hr_change=true",
      metals: "https://xaus.com/api/v1/spot",
      // Le platine n'est pas dans /spot : on lit le dernier point du graphique platine du même service.
      platinum: "https://xaus.com/api/v1/chart?symbol=platinum&range=5d&interval=1d",
      markets1: "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=24h",
      markets2: "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=2&sparkline=false&price_change_percentage=24h"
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
    Object.keys(json.rates).forEach(function (k) {
      if (/^[A-Z]{3}$/.test(k) && isPos(json.rates[k])) out[k] = json.rates[k];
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

  // CoinGecko /coins/markets : tableau d'objets { id, symbol, name, current_price, price_change_percentage_24h, ... }
  function normalizeMarkets(json) {
    if (!Array.isArray(json)) throw new Error("réponse inattendue (marchés crypto)");
    var out = [];
    json.forEach(function (c) {
      if (c && typeof c.id === "string" && /^[\w.-]+$/.test(c.id) && isPos(c.current_price)) {
        out.push({ id: c.id, name: String(c.name || c.id), symbol: String(c.symbol || "").toUpperCase(), usd: c.current_price, change: isNum(c.price_change_percentage_24h) ? c.price_change_percentage_24h : null });
      }
    });
    if (!out.length) throw new Error("aucune crypto dans la réponse");
    return out;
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



  /* --- Séries historiques (bougies) : uniquement de vraies données OHLC, jamais fabriquées --- */
  var PEG = 655.957;   // 1 EUR = 655,957 XOF ou XAF (parité fixe)
  var FIAT_HIST = ["AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR"];
  var RANGES = {
    "24h": { cg: 1, xr: "1d", xi: "30m" },
    "7d": { cg: 7, xr: "5d", xi: "60m" },
    "1m": { cg: 30, xr: "1mo", xi: "1d" },
    "1y": { cg: 365, xr: "1y", xi: "1wk" },
    "sum": { xr: "5d", xi: "1d" }
  };
  var FIAT_DAYS = { "7d": 12, "1m": 35, "1y": 372 };
  var OILS = [{ id: "brent", sym: "BZ=F", key: "oil.brent" }, { id: "wti", sym: "CL=F", key: "oil.wti" }];

  function cleanCandles(list) {
    return list.filter(function (c) { return c && isNum(c.t) && isPos(c.o) && isPos(c.h) && isPos(c.l) && isPos(c.c); })
      .sort(function (a, b) { return a.t - b.t; });
  }
  // xaus /api/v1/chart : { label, currency, points:[{t (secondes), o, h, l, c, v}] }
  function normalizeXausChart(json) {
    if (!json || !Array.isArray(json.points)) throw new Error("format");
    if (json.currency && json.currency !== "USD") throw new Error("format");
    var cs = cleanCandles(json.points.map(function (p) { return p && { t: p.t * 1000, o: p.o, h: p.h, l: p.l, c: p.c }; }));
    if (!cs.length) throw new Error("format");
    return { candles: cs, meta: { label: json.label || null } };
  }
  // Yahoo /v8/finance/chart : chart.result[0].{ meta, timestamp[], indicators.quote[0].{open,high,low,close} }
  function normalizeYahoo(json) {
    var r = json && json.chart && json.chart.result && json.chart.result[0];
    if (!r || !Array.isArray(r.timestamp) || !r.indicators || !r.indicators.quote || !r.indicators.quote[0]) throw new Error("format");
    var q = r.indicators.quote[0], m = r.meta || {};
    if (m.currency && m.currency !== "USD") throw new Error("format");
    var cs = cleanCandles(r.timestamp.map(function (t, i) { return { t: t * 1000, o: q.open && q.open[i], h: q.high && q.high[i], l: q.low && q.low[i], c: q.close && q.close[i] }; }));
    if (!cs.length) throw new Error("format");
    var prev = isPos(m.chartPreviousClose) ? m.chartPreviousClose : (isPos(m.previousClose) ? m.previousClose : null);
    return { candles: cs, meta: { price: isPos(m.regularMarketPrice) ? m.regularMarketPrice : cs[cs.length - 1].c, prev: prev, time: isPos(m.regularMarketTime) ? m.regularMarketTime * 1000 : cs[cs.length - 1].t } };
  }
  // CoinGecko /coins/{id}/ohlc : [[t(ms), o, h, l, c], ...]
  function normalizeCgOhlc(json) {
    if (!Array.isArray(json)) throw new Error("format");
    var cs = cleanCandles(json.map(function (a) { return Array.isArray(a) && { t: a[0], o: a[1], h: a[2], l: a[3], c: a[4] }; }));
    if (!cs.length) throw new Error("format");
    return { candles: cs, meta: {} };
  }
  // Frankfurter v1 (Banque centrale européenne) : { rates: { "2026-12-01": { "EUR": 0.92 } } }
  function normalizeFrankfurter(json) {
    if (!json || !json.rates || typeof json.rates !== "object") throw new Error("format");
    var dates = Object.keys(json.rates).sort();
    if (dates.length < 2) throw new Error("format");
    return { dates: dates, rows: json.rates };
  }
  function usdPer(code, day) {
    if (code === "USD") return 1;
    if (code === "XOF" || code === "XAF") return isPos(day.EUR) ? day.EUR * PEG : null;
    return isPos(day[code]) ? day[code] : null;
  }
  function histCapable(code) { return code === "XOF" || code === "XAF" || FIAT_HIST.indexOf(code) >= 0; }
  function neededSymbols(codes) {
    var o = {};
    codes.forEach(function (c) { if (c === "XOF" || c === "XAF") o.EUR = 1; else if (c !== "USD") o[c] = 1; });
    return Object.keys(o).sort();
  }
  function crossSeries(table, X, Y) {
    var out = [];
    table.dates.forEach(function (d) {
      var a = usdPer(X, table.rows[d]), b = usdPer(Y, table.rows[d]);
      if (isPos(a) && isPos(b)) out.push({ d: d, v: b / a });
    });
    return out;
  }
  // Monnaies : un seul taux de référence par jour. Bougies de clôture à clôture (sans mèches), signalées comme telles.
  function fiatCandles(table, X, Y) {
    var sr = crossSeries(table, X, Y), cs = [];
    for (var i = 1; i < sr.length; i++) {
      var o = sr[i - 1].v, c = sr[i].v;
      cs.push({ t: Date.parse(sr[i].d + "T12:00:00Z"), o: o, h: Math.max(o, c), l: Math.min(o, c), c: c });
    }
    return cs;
  }
  function axisDecimals(lo, hi) {
    var step = (hi - lo) / 4;
    if (!isFinite(step) || step <= 0) return 2;
    return Math.max(0, Math.min(8, Math.ceil(-Math.log(step) / Math.LN10) + 1));
  }
  function statsOf(cs) {
    if (!cs.length) return null;
    var hi = -Infinity, lo = Infinity;
    cs.forEach(function (c) { if (c.h > hi) hi = c.h; if (c.l < lo) lo = c.l; });
    var first = cs[0], last = cs[cs.length - 1];
    return { open: first.o, close: last.c, high: hi, low: lo, change: (last.c / first.o - 1) * 100 };
  }
  function scaleCandles(cs, f) { return cs.map(function (c) { return { t: c.t, o: c.o * f, h: c.h * f, l: c.l * f, c: c.c * f }; }); }
  function buildRequest(spec, range, now) {
    var r = RANGES[range];
    if (!r) return null;
    if (spec.type === "crypto") {
      if (!r.cg) return null;
      return { key: "ser_k_" + spec.id + "_" + range, url: "https://api.coingecko.com/api/v3/coins/" + encodeURIComponent(spec.id) + "/ohlc?vs_currency=usd&days=" + r.cg, normalize: normalizeCgOhlc };
    }
    if (spec.type === "metal" || spec.type === "xoil") {
      var sym = spec.type === "xoil" ? "oil" : spec.id;
      return { key: "ser_x_" + sym + "_" + range, url: "https://xaus.com/api/v1/chart?symbol=" + sym + "&range=" + r.xr + "&interval=" + r.xi, normalize: normalizeXausChart };
    }
    if (spec.type === "oil") {
      var o = OILS.filter(function (x) { return x.id === spec.id; })[0];
      if (!o) return null;
      return { key: "ser_y_" + spec.id + "_" + range, url: "https://query1.finance.yahoo.com/v8/finance/chart/" + o.sym + "?range=" + r.xr + "&interval=" + r.xi, normalize: normalizeYahoo };
    }
    if (spec.type === "fiat") {
      var X = spec.id, Y = spec.target;
      if (!histCapable(X) || !histCapable(Y) || !FIAT_DAYS[range]) return null;
      var syms = neededSymbols([X, Y]);
      if (!syms.length) return null;
      var start = new Date((now || Date.now()) - FIAT_DAYS[range] * 86400000).toISOString().slice(0, 10);
      return { key: "ser_f_" + X + "_" + Y + "_" + range, url: "https://api.frankfurter.dev/v1/" + start + "..?base=USD&symbols=" + syms.join(","), normalize: normalizeFrankfurter };
    }
    return null;
  }

  // Frais facultatifs saisis par l'utilisateur (0 par défaut) : pourcentage + montant fixe, exprimés dans l'actif d'arrivée
  function applyFees(gross, pct, fixed) {
    var p = isNum(pct) && pct > 0 ? Math.min(pct, 100) : 0, f = isNum(fixed) && fixed > 0 ? fixed : 0;
    var fee = Math.min(gross, gross * p / 100 + f);
    return { gross: gross, fee: fee, net: gross - fee };
  }

  /* --- Convertisseur universel : monnaies, cryptos, métaux, énergie (pivot : dollar américain) --- */
  var METAL_ASSETS = [
    { id: "XAU_G", key: "gold.gold", unit: "g", icon: "🥇" }, { id: "XAU_OZ", key: "gold.gold", unit: "oz", icon: "🥇" },
    { id: "XAG_G", key: "gold.silver", unit: "g", icon: "🥈" }, { id: "XAG_OZ", key: "gold.silver", unit: "oz", icon: "🥈" },
    { id: "XPT_G", key: "gold.platinum", unit: "g", icon: "💠" }, { id: "XPT_OZ", key: "gold.platinum", unit: "oz", icon: "💠" }
  ];
  var CONT_ISO = {
    AF: "DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW SH",
    EU: "AL AD AT BY BE BA BG HR CY CZ DK EE FO FI FR DE GI GR GG VA HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH UA GB EU AX SJ",
    AS: "AF AM AZ BH BD BT BN KH CN GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE",
    AM: "AG AR AW BS BB BZ BM BO BR CA KY CL CO CR CU CW DM DO EC SV FK GL GD GT GY HT HN JM MX MS NI PA PY PE PR KN LC VC SX SR TT US UY VE VG VI TC GF AI BQ BL MF PM",
    OC: "AU CK FJ FM KI MH NR NC NZ NU NF PW PG PN WS SB TK TO TV VU WF PF GU MP"
  };
  var ISO_CONT = {};
  Object.keys(CONT_ISO).forEach(function (c) { CONT_ISO[c].split(" ").forEach(function (i) { ISO_CONT[i] = c; }); });
  var SPECIAL_ISO = { EUR: "EU", XOF: "", XAF: "", XCD: "", XCG: "", XPF: "", XDR: "", ANG: "CW" };
  var SPECIAL_CONT = { XOF: "AF", XAF: "AF", XCD: "AM", XCG: "AM", XPF: "OC" };
  var SPECIAL_FLAG = { XOF: "🌍", XAF: "🌍", XCD: "🌎", XCG: "🌎", XPF: "🌏", XDR: "🌐" };
  function iso2(code) { return Object.prototype.hasOwnProperty.call(SPECIAL_ISO, code) ? SPECIAL_ISO[code] : String(code).slice(0, 2); }
  function flagOf(code) {
    if (SPECIAL_FLAG[code]) return SPECIAL_FLAG[code];
    var i = iso2(code);
    if (!/^[A-Z]{2}$/.test(i)) return "🏳️";
    return String.fromCodePoint(0x1F1E6 + i.charCodeAt(0) - 65, 0x1F1E6 + i.charCodeAt(1) - 65);
  }
  function continentOf(code) { return SPECIAL_CONT[code] || ISO_CONT[iso2(code)] || null; }
  function label(code) { return (code === "XOF" || code === "XAF") ? "FCFA" : code; }
  function norm(s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }

  // Valeur en USD d'UNE unité de l'actif. id : "cur:EUR", "cry:bitcoin", "met:XAU_G"
  function usdValue(id, c) {
    var p = String(id).split(":"), kind = p[0], key = p[1];
    if (!c) return null;
    if (kind === "cur") return c.rates && isPos(c.rates[key]) ? 1 / c.rates[key] : null;
    if (kind === "cry") {
      var it = (c.crypto || []).filter(function (x) { return x.id === key && isPos(x.usd); })[0]
        || (c.markets || []).filter(function (x) { return x.id === key; })[0];
      return it && isPos(it.usd) ? it.usd : null;
    }
    if (kind === "met") {
      var m = c.metals, pt = c.platinum, v = null;
      if (key === "XAU_G") v = m && m.goldGram;
      else if (key === "XAU_OZ") v = m && m.goldOz;
      else if (key === "XAG_G") v = m && m.silverGram;
      else if (key === "XAG_OZ") v = m && m.silverOz;
      else if (key === "XPT_G") v = pt && pt.gramUsd;
      else if (key === "XPT_OZ") v = pt && pt.ozUsd;
      return isPos(v) ? v : null;
    }
    if (kind === "ene") { var ov = c.oil && c.oil[key]; return isPos(ov) ? ov : null; }
    return null;
  }
  function convertAsset(amount, fromId, toId, c) {
    if (!isNum(amount) || amount < 0) return null;
    var a = usdValue(fromId, c), b = usdValue(toId, c);
    if (!isPos(a) || !isPos(b)) return null;
    return amount * a / b;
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
    try { storage.setItem(cacheKey(name), JSON.stringify({ t: t, data: data })); }
    catch (e) {
      try {
        if (typeof storage.key === "function") {
          var old = [];
          for (var i = 0; i < storage.length; i++) { var k = storage.key(i); if (k && k.indexOf(cacheKey("ser_")) === 0) old.push(k); }
          old.forEach(function (k) { storage.removeItem(k); });
          storage.setItem(cacheKey(name), JSON.stringify({ t: t, data: data }));
        }
      } catch (e2) { /* stockage plein ou bloqué */ }
    }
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

  function errKeyOf(err) {
    if (err && err.name === "AbortError") return { key: "err.timeout" };
    var m = err && err.message ? /^HTTP (\d+)$/.exec(err.message) : null;
    if (m) return { key: "err.http", vars: { code: m[1] } };
    if (err instanceof TypeError) return { key: "err.network" };
    return { key: "err.format" };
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
      return { ok: false, error: describeError(err), errKey: errKeyOf(err) };
    }
  }

  /* --- Formats d'affichage (français) --- */
  var LOCALE = "fr-FR";
  function nf(min, max) { return new Intl.NumberFormat(LOCALE, { minimumFractionDigits: min, maximumFractionDigits: max }); }
  function displayCurrencyCode() {
    if (state.to && state.to.indexOf("cur:") === 0) return state.to.slice(4);
    return I && I.currency ? I.currency() : "XOF";
  }
  function displayCurrencyFlag() {
    var country = I && I.country ? I.country() : "";
    if (country) return flagOf(country);
    return flagOf(displayCurrencyCode());
  }
  function displayMoney(usdAmount) {
    var code = displayCurrencyCode(), rates = ratesData();
    if (!isNum(usdAmount) || !rates || !isPos(rates[code])) return null;
    return { value: usdAmount * rates[code], code: code, flag: displayCurrencyFlag() };
  }
  function fmtUsdPrice(v) { return v >= 1 ? nf(2, 2).format(v) : (v >= 0.01 ? nf(4, 4).format(v) : nf(6, 6).format(v)); }
  function fmtXof(v) { return v >= 1000 ? nf(0, 0).format(v) : nf(2, 2).format(v); }
  function fmtRate(v) { return v >= 1 ? nf(2, 2).format(v) : nf(4, 4).format(v); }
  function fmtAmount(v) { return nf(0, 2).format(v); }
  function fmtAdaptive(v) {
    var a = Math.abs(v);
    var d = a >= 1000 ? 0 : (a >= 1 ? 2 : (a >= 0.01 ? 4 : (a >= 0.0001 ? 6 : 8)));
    return nf(d, d).format(v);
  }
  function fmtPct(v) {
    var r = Math.round(v * 100) / 100;
    return (r > 0 ? "+" : "") + nf(2, 2).format(r) + " %";
  }
  function fmtDate(t) {
    return new Date(t).toLocaleString(LOCALE, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  var api = {
    CONFIG: CONFIG, OIL_EXAMPLE: OIL_EXAMPLE, CURRENCIES: CURRENCIES, CRYPTOS: CRYPTOS,
    parseAmount: parseAmount, convertToXof: convertToXof,
    normalizeRates: normalizeRates, normalizeCrypto: normalizeCrypto, normalizeMarkets: normalizeMarkets,
    normalizeMetals: normalizeMetals, normalizePlatinum: normalizePlatinum,
    changeClass: changeClass, readCache: readCache, writeCache: writeCache, isFresh: isFresh,
    loadSource: loadSource, fmtXof: fmtXof, fmtPct: fmtPct, fmtUsdPrice: fmtUsdPrice,
    METAL_ASSETS: METAL_ASSETS, usdValue: usdValue, convertAsset: convertAsset, fmtAdaptive: fmtAdaptive,
    iso2: iso2, flagOf: flagOf, continentOf: continentOf, label: label, norm: norm,
    normalizeXausChart: normalizeXausChart, normalizeYahoo: normalizeYahoo, normalizeCgOhlc: normalizeCgOhlc, normalizeFrankfurter: normalizeFrankfurter,
    usdPer: usdPer, histCapable: histCapable, neededSymbols: neededSymbols, crossSeries: crossSeries, fiatCandles: fiatCandles,
    axisDecimals: axisDecimals, statsOf: statsOf, scaleCandles: scaleCandles, buildRequest: buildRequest, applyFees: applyFees, OILS: OILS, RANGES: RANGES
  };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; }
  if (typeof document === "undefined") return;

  /* ============ INTERFACE (navigateur uniquement) ============ */
  var I = window.IZX;
  function T(k, v) { return I ? I.t(k, v) : k; }
  var state = { rates: null, crypto: null, metals: null, platinum: null, markets1: null, markets2: null, oil: {}, oilFb: null, from: "cur:USD", to: "cur:XOF", filter: "", cfilter: "" };
  var loading = false;
  var lastRefresh = 0;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function unavailable(text) { return el("span", "unavailable", text || T("st.unavailable")); }
  function badge(pct) {
    if (!isNum(pct)) return el("span", "change flat", "—");
    var c = changeClass(pct);
    return el("span", "change " + c, (c === "up" ? "▲ " : (c === "down" ? "▼ " : "")) + fmtPct(pct));
  }

  function makeStorage() {
    try {
      var s = window.localStorage;
      s.setItem("izx_test", "1"); s.removeItem("izx_test");
      return s;
    } catch (e) {
      var mem = {};
      return { getItem: function (k) { return k in mem ? mem[k] : null; }, setItem: function (k, v) { mem[k] = String(v); } };
    }
  }
  var storage = makeStorage();

  function applyLocale() { if (I) LOCALE = I.locale(); }

  /* --- noms de monnaies dans la langue choisie --- */
  var FR_NAMES = {};
  CURRENCIES.forEach(function (c) { FR_NAMES[c[0]] = c[1]; });
  var dnCache = {};
  function displayNames(type) {
    var k = (I ? I.get("lang") : "fr") + type;
    if (dnCache[k] !== undefined) return dnCache[k];
    var dn = null;
    try { dn = new Intl.DisplayNames([I ? I.get("lang") : "fr"], { type: type }); } catch (e) { dn = null; }
    dnCache[k] = dn; return dn;
  }
  function curName(code) {
    var d = displayNames("currency");
    try { var n = d && d.of(code); if (n && n !== code) return n; } catch (e) { /* repli */ }
    return FR_NAMES[code] || code;
  }
  function regionName(code) {
    var i = iso2(code); if (!/^[A-Z]{2}$/.test(i)) return "";
    var d = displayNames("region");
    try { return d ? (d.of(i) || "") : ""; } catch (e) { return ""; }
  }

  function tile(name, sub, href) {
    var c = href ? el("a", "card tile") : el("div", "card tile");
    if (href) c.href = href;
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
  function reasonText(res) { var k = res.errKey || { key: "err.format" }; return T(k.key, k.vars); }
  function stampText(res) {
    if (!res) return T("st.loading");
    if (!res.ok) return T("st.unavailable");
    return T("st.updated", { time: I ? I.fmtTime(res.t) : fmtDate(res.t) });
  }
  function failText(res, name) { return T("notice.fail", { name: name, reason: reasonText(res) }); }

  /* --- A. Monnaies (grille des 17 + convertisseur universel + liste complète) --- */
  function ratesData() { return state.rates && state.rates.ok ? state.rates.data : null; }

  function renderCurrencies() {
    var res = state.rates, grid = $("monnaies-grid");
    clear(grid);
    $("stamp-monnaies").textContent = stampText(res);
    if (!res) { setNotice("monnaies-notice", ""); return; }
    if (!res.ok) {
      setNotice("monnaies-notice", failText(res, "open.er-api.com"), true);
      CURRENCIES.forEach(function (c) { grid.appendChild(unavailableTile(c[0], curName(c[0]))); });
      return;
    }
    setNotice("monnaies-notice", "");
    var rates = res.data, target = displayCurrencyCode(), targetRate = rates[target];
    CURRENCIES.forEach(function (c) {
      var code = c[0];
      if (!isPos(rates[code]) || !isPos(targetRate)) { grid.appendChild(unavailableTile(code, curName(code))); return; }
      var t = tile(code, curName(code), "#c/" + code);
      var big = el("p", "big rate-main", "1 " + code + " = " + displayCurrencyFlag() + " " + fmtAdaptive(targetRate / rates[code]));
      big.appendChild(el("small", "", target));
      t.appendChild(big);
      t.appendChild(el("p", "line", code === "USD" ? T("cur.ref") : "1 USD = " + fmtRate(rates[code]) + " " + code));
      grid.appendChild(t);
    });
  }

  var CONV_KEY = "izx_conv";
  function loadConv() {
    try {
      var c = JSON.parse(storage.getItem(CONV_KEY) || "{}");
      if (c && /^(cur|cry|met|ene):[\w.-]+$/.test(c.from)) state.from = c.from;
      if (c && /^(cur|cry|met|ene):[\w.-]+$/.test(c.to)) state.to = c.to;
      if (!c || !/^(cur|cry|met|ene):[\w.-]+$/.test(c.to)) state.to = "cur:" + (I && I.currency ? I.currency() : "XOF");
    } catch (e) { state.to = "cur:" + (I && I.currency ? I.currency() : "XOF"); }
  }
  function saveConv() { try { storage.setItem(CONV_KEY, JSON.stringify({ from: state.from, to: state.to })); } catch (e) { /* ignoré */ } }

  function convCtx() {
    return {
      rates: ratesData(),
      crypto: state.crypto && state.crypto.ok ? state.crypto.data : null,
      markets: marketList(),
      metals: state.metals && state.metals.ok ? state.metals.data : null,
      platinum: state.platinum && state.platinum.ok ? state.platinum.data : null,
      oil: oilPrices()
    };
  }
  function marketList() {
    var out = [];
    ["markets1", "markets2"].forEach(function (k) { if (state[k] && state[k].ok) out = out.concat(state[k].data); });
    return out;
  }
  // Cryptos proposées : les 500 premières par capitalisation ; à défaut, les 9 de départ
  function cryptoAssets() {
    var m = marketList();
    if (m.length) return m;
    return CRYPTOS.map(function (c) { return { id: c.id, name: c.name, symbol: c.symbol }; });
  }
  function isPending(id) {
    var p = id.split(":");
    if (p[0] === "cur") return state.rates === null;
    if (p[0] === "cry") return state.crypto === null && state.markets1 === null && state.markets2 === null;
    if (p[0] === "ene") return state.oil.brent === undefined && state.oil.wti === undefined;
    return (p[1].indexOf("XPT") === 0 ? state.platinum : state.metals) === null;
  }
  function assetLabel(id) {
    var p = id.split(":"), k = p[0], key = p[1];
    if (k === "cur") return label(key);
    if (k === "cry") { var c = cryptoAssets().filter(function (x) { return x.id === key; })[0]; return c ? c.symbol : key; }
    if (k === "ene") return key === "XOIL" ? (oilFbLive() ? oilFbLive().label : "Oil") : T(key === "BRENT" ? "oil.brent" : "oil.wti");
    var m = METAL_ASSETS.filter(function (x) { return x.id === key; })[0];
    return m ? T(m.key) + " (" + m.unit + ")" : key;
  }
  function assetOption(id) {
    var p = id.split(":"), k = p[0], key = p[1];
    if (k === "cur") return flagOf(key) + " " + key + " – " + curName(key);
    if (k === "cry") { var c = cryptoAssets().filter(function (x) { return x.id === key; })[0]; return c ? c.name + " (" + c.symbol + ")" : key; }
    if (k === "ene") return "🛢️ " + assetLabel(id) + " – " + T("oil.barrel");
    var m = METAL_ASSETS.filter(function (x) { return x.id === key; })[0];
    return m ? m.icon + " " + T(m.key) + " – " + (m.unit === "g" ? T("gold.gram") : T("gold.ounce")) : key;
  }
  function currencyCodes() {
    var r = ratesData();
    var codes = r ? Object.keys(r) : CURRENCIES.map(function (c) { return c[0]; });
    var cont = I ? I.get("continent") : "AF";
    return codes.sort(function (a, b) {
      var ca = continentOf(a) === cont ? 0 : 1, cb = continentOf(b) === cont ? 0 : 1;
      return ca - cb || (a < b ? -1 : 1);
    });
  }
  function fillAssetSelect(sel, current) {
    clear(sel);
    function group(k) { var g = document.createElement("optgroup"); g.label = T(k); return g; }
    function opt(id) { var o = document.createElement("option"); o.value = id; o.textContent = assetOption(id); return o; }
    var gc = group("nav.currencies"), gk = group("cry.title"), gm = group("nav.metals"), ge = group("nav.oil");
    currencyCodes().forEach(function (c) { gc.appendChild(opt("cur:" + c)); });
    cryptoAssets().forEach(function (c) { gk.appendChild(opt("cry:" + c.id)); });
    METAL_ASSETS.forEach(function (m) { gm.appendChild(opt("met:" + m.id)); });
    ["BRENT", "WTI"].concat(oilFbLive() ? ["XOIL"] : []).forEach(function (k) { ge.appendChild(opt("ene:" + k)); });
    sel.appendChild(gc); sel.appendChild(gk); sel.appendChild(gm); sel.appendChild(ge);
    sel.value = current;
    if (sel.value !== current) sel.selectedIndex = 0;
  }
  function fillSelects() { fillAssetSelect($("conv-from"), state.from); fillAssetSelect($("conv-to"), state.to); }

  function readFees() {
    var p = parseAmount($("fee-pct").value), f = parseAmount($("fee-fixed").value);
    return { pct: p === null ? 0 : Math.min(p, 100), fixed: f === null ? 0 : f };
  }
  function renderConverter() {
    var big = $("conv-big"), sub = $("conv-sub"), rate = $("conv-rate"), bd = $("conv-breakdown");
    clear(big); sub.textContent = ""; rate.textContent = ""; clear(bd);
    $("fee-fixed-label").textContent = T("fee.fixed", { unit: assetLabel(state.to) });
    updateConvStars();
    var amount = parseAmount($("conv-amount").value);
    if (isPending(state.from) || isPending(state.to)) { big.appendChild(unavailable(T("st.loading"))); return; }
    if (amount === null) { big.appendChild(unavailable(T("conv.invalid"))); return; }
    var c = convCtx();
    var gross = convertAsset(amount, state.from, state.to, c);
    if (gross === null) { big.appendChild(unavailable()); return; }
    var fee = readFees(), o = applyFees(gross, fee.pct, fee.fixed);
    var resultNumber = el("span", "conv-count", fmtAdaptive(o.net));
    resultNumber.setAttribute("data-count-target", String(o.net));
    big.appendChild(resultNumber);
    big.appendChild(el("span", "unit", assetLabel(state.to)));
    sub.textContent = T("conv.line", { amount: nf(0, 8).format(amount), from: assetLabel(state.from), result: fmtAdaptive(gross), to: assetLabel(state.to) });
    var unit = convertAsset(1, state.from, state.to, c);
    if (unit !== null) rate.textContent = T("conv.rate", { from: assetLabel(state.from), rate: fmtAdaptive(unit), to: assetLabel(state.to) });
    [["fee.gross", o.gross, ""], ["fee.fees", o.fee, "fee-line"], ["fee.net", o.net, "net-line"]].forEach(function (x) {
      var line = el("div", "bd-line " + x[2]);
      line.appendChild(el("span", "", T(x[0])));
      line.appendChild(el("b", "", (x[0] === "fee.fees" && x[1] > 0 ? "− " : "") + fmtAdaptive(x[1]) + " " + assetLabel(state.to)));
      bd.appendChild(line);
    });
  }

  /* --- liste complète des monnaies avec recherche --- */
  var searchIndex = null, searchKey = "";
  function buildIndex(codes) {
    var k = (I ? I.get("lang") : "fr") + codes.length;
    if (searchIndex && searchKey === k) return searchIndex;
    var en = null;
    try { en = { c: new Intl.DisplayNames(["en"], { type: "currency" }), r: new Intl.DisplayNames(["en"], { type: "region" }) }; } catch (e) { en = null; }
    searchIndex = codes.map(function (c) {
      var parts = [c, curName(c), regionName(c)];
      try { if (en) { parts.push(en.c.of(c)); var i = iso2(c); if (/^[A-Z]{2}$/.test(i)) parts.push(en.r.of(i)); } } catch (e) { /* ignoré */ }
      return { code: c, hay: norm(parts.join(" ")) };
    });
    searchKey = k; return searchIndex;
  }
  function renderAllList() {
    var list = $("cur-list"), r = ratesData();
    clear(list);
    if (!r) { $("cur-count").textContent = ""; list.appendChild(unavailable(state.rates ? undefined : T("st.loading"))); return; }
    var tgt = state.to.indexOf("cur:") === 0 ? state.to.slice(4) : "XOF";
    if (!isPos(r[tgt])) tgt = "XOF";
    var codes = currencyCodes(), idx = buildIndex(codes);
    var q = norm(state.filter.trim());
    var shown = q ? idx.filter(function (e) { return e.hay.indexOf(q) >= 0; }).map(function (e) { return e.code; }) : codes;
    $("cur-count").textContent = T("cur.count", { n: shown.length });
    if (!shown.length) { list.appendChild(el("p", "empty", T("cur.none"))); return; }
    var frag = document.createDocumentFragment();
    shown.forEach(function (c) {
      var row = el("a", "row-link"); row.href = "#c/" + c;
      row.appendChild(el("span", "row-flag", flagOf(c)));
      var mid = el("span", "row-mid");
      mid.appendChild(el("b", "", c === "XOF" || c === "XAF" ? c + " · FCFA" : c));
      var rn = regionName(c);
      mid.appendChild(el("small", "", curName(c) + (rn ? " · " + rn : "")));
      row.appendChild(mid);
      row.appendChild(el("span", "row-price", "1 = " + fmtAdaptive(r[tgt] / r[c]) + " " + label(tgt)));
      frag.appendChild(wrapRow(row, "cur:" + c));
    });
    list.appendChild(frag);
  }

  /* --- B. Cryptos --- */
  function renderAllCryptos() {
    var list = $("cry-list"); clear(list);
    var m = marketList();
    if (!m.length) {
      $("cry-count").textContent = "";
      var failed = [state.markets1, state.markets2].filter(function (r) { return r && !r.ok; })[0];
      if (failed) list.appendChild(unavailable()); else list.appendChild(unavailable(T("st.loading")));
      return;
    }
    var r = ratesData();
    var tgt = state.to.indexOf("cur:") === 0 ? state.to.slice(4) : "XOF";
    if (!r || !isPos(r[tgt])) tgt = "USD";
    var f = tgt === "USD" ? 1 : r[tgt];
    var q = norm(state.cfilter.trim());
    var shown = q ? m.filter(function (c) { return norm(c.name + " " + c.symbol + " " + c.id).indexOf(q) >= 0; }) : m;
    $("cry-count").textContent = T("cry.count", { n: shown.length });
    if (!shown.length) { list.appendChild(el("p", "empty", T("cur.none"))); return; }
    var frag = document.createDocumentFragment();
    shown.forEach(function (c, i) {
      var row = el("a", "row-link"); row.href = "#k/" + c.id;
      row.appendChild(el("span", "row-flag rank", String(q ? "" : i + 1)));
      var mid = el("span", "row-mid");
      mid.appendChild(el("b", "", c.name));
      mid.appendChild(el("small", "", c.symbol));
      row.appendChild(mid);
      var right = el("span", "row-right");
      right.appendChild(el("span", "row-price", fmtAdaptive(c.usd * f) + " " + label(tgt)));
      if (c.change !== null) {
        var cls = changeClass(c.change);
        right.appendChild(el("span", "change " + cls, (cls === "up" ? "▲ " : (cls === "down" ? "▼ " : "")) + fmtPct(c.change)));
      }
      row.appendChild(right);
      frag.appendChild(wrapRow(row, "cry:" + c.id));
    });
    list.appendChild(frag);
  }

  function renderCrypto() {
    var res = state.crypto, grid = $("cryptos-grid");
    clear(grid);
    $("stamp-cryptos").textContent = stampText(res);
    if (!res) { setNotice("cryptos-notice", ""); return; }
    if (!res.ok) {
      setNotice("cryptos-notice", failText(res, "CoinGecko"), true);
      CRYPTOS.forEach(function (c) { grid.appendChild(unavailableTile(c.name, c.symbol)); });
      return;
    }
    setNotice("cryptos-notice", "");
    var rates = ratesData();
    res.data.forEach(function (c) {
      var t = tile(c.name, c.symbol, "#k/" + c.id);
      var big = el("p", "big");
      var local = c.usd === null ? null : displayMoney(c.usd);
      if (!local) big.appendChild(unavailable()); else { big.appendChild(document.createTextNode(local.flag + " " + fmtAdaptive(local.value))); big.appendChild(el("small", "", local.code)); }
      t.appendChild(big);
      var line = el("p", "line");
      if (c.usd === null) line.appendChild(unavailable()); else { line.appendChild(el("strong", "", fmtUsdPrice(c.usd))); line.appendChild(document.createTextNode(" USD")); }
      t.appendChild(line);
      if (c.change === null) {
        var u = el("p", "line"); u.appendChild(document.createTextNode(T("det.r24") + " : ")); u.appendChild(unavailable()); t.appendChild(u);
      } else {
        var cls = changeClass(c.change);
        var arrow = cls === "up" ? "▲ " : (cls === "down" ? "▼ " : "");
        t.appendChild(el("span", "change " + cls, arrow + fmtPct(c.change) + " (" + T("det.r24") + ")"));
      }
      grid.appendChild(t);
    });
  }

  /* --- C. Métaux --- */
  function metalTile(name, sub, usd, localRate, href) {
    var t = tile(name, sub, href), code = displayCurrencyCode();
    var big = el("p", "big");
    if (isPos(localRate)) { big.appendChild(document.createTextNode(displayCurrencyFlag() + " " + fmtAdaptive(usd * localRate))); big.appendChild(el("small", "", code)); }
    else { big.appendChild(unavailable()); }
    t.appendChild(big);
    var line = el("p", "line");
    line.appendChild(el("strong", "", nf(2, 2).format(usd)));
    line.appendChild(document.createTextNode(" USD"));
    t.appendChild(line);
    return t;
  }
  function metalName(key, unitKey) { return T(key) + " · " + T(unitKey); }

  function renderMetals() {
    var res = state.metals, plat = state.platinum, grid = $("metaux-grid");
    clear(grid);
    $("stamp-metaux").textContent = res ? stampText(res) : T("st.loading");
    if (!res) { setNotice("metaux-notice", ""); return; }

    var notes = [];
    var rates = ratesData(), displayCode = displayCurrencyCode();
    var xofRate = rates && isPos(rates[displayCode]) ? rates[displayCode] : (displayCode === "XOF" && res.ok ? res.data.xof : null);
    if (res.ok) {
      var m = res.data;
      if (m.stale) notes.push(T("metal.stale", { date: m.asOf ? fmtDate(Date.parse(m.asOf)) : "" }));
      grid.appendChild(metalTile(metalName("gold.gold", "gold.gram"), "XAU", m.goldGram, xofRate, "#m/xau"));
      grid.appendChild(metalTile(metalName("gold.gold", "gold.ounce"), "XAU · " + nf(0, 7).format(CONFIG.OZ_GRAMS) + " g", m.goldOz, xofRate, "#m/xau"));
      if (m.silverGram === null) grid.appendChild(unavailableTile(metalName("gold.silver", "gold.gram"), "XAG"));
      else grid.appendChild(metalTile(metalName("gold.silver", "gold.gram"), "XAG", m.silverGram, xofRate, "#m/silver"));
    } else {
      notes.push(failText(res, "xaus.com"));
      grid.appendChild(unavailableTile(metalName("gold.gold", "gold.gram"), "XAU"));
      grid.appendChild(unavailableTile(metalName("gold.gold", "gold.ounce"), "XAU"));
      grid.appendChild(unavailableTile(metalName("gold.silver", "gold.gram"), "XAG"));
      if (ratesData() && isPos(ratesData()[displayCode])) xofRate = ratesData()[displayCode];
    }
    if (!plat || !plat.ok) {
      grid.appendChild(unavailableTile(metalName("gold.platinum", "gold.ounce"), "XPT"));
      if (plat && !plat.ok) notes.push(failText(plat, "xaus.com (XPT)"));
    } else {
      var pt = metalTile(metalName("gold.platinum", "gold.ounce"), "XPT", plat.data.ozUsd, xofRate, "#m/platinum");
      pt.appendChild(el("p", "line", T("gold.gram") + " : " + nf(2, 2).format(plat.data.gramUsd) + " USD" + (isPos(xofRate) ? " (" + displayCurrencyFlag() + " " + fmtAdaptive(plat.data.gramUsd * xofRate) + " " + displayCode + ")" : "")));
      if (plat.data.asOf) pt.appendChild(el("p", "sub", T("metal.last", { date: fmtDate(Date.parse(plat.data.asOf)) })));
      grid.appendChild(pt);
    }
    setNotice("metaux-notice", notes.join(" "), !res.ok);
  }

  /* --- D. Pétrole (prix d'exemple, non actualisés) --- */
  function oilLive(id) {
    var r = state.oil[id];
    if (!r || !r.ok) return null;
    var m = r.data.meta;
    return { price: m.price, change: isPos(m.prev) ? (m.price / m.prev - 1) * 100 : null, time: m.time };
  }
  function oilFbLive() {
    var r = state.oilFb;
    if (!r || !r.ok) return null;
    var cs = r.data.candles, last = cs[cs.length - 1].c;
    return { price: last, change: cs.length >= 2 && isPos(cs[cs.length - 2].c) ? (last / cs[cs.length - 2].c - 1) * 100 : null, label: r.data.meta.label || "Oil" };
  }
  function oilPrices() {
    var a = oilLive("brent"), b = oilLive("wti"), f = oilFbLive();
    return { BRENT: a ? a.price : null, WTI: b ? b.price : null, XOIL: f ? f.price : null };
  }
  function oilTile(name, sub, live, href) {
    var t = tile(name, sub, href);
    var big = el("p", "big", nf(2, 2).format(live.price));
    big.appendChild(el("small", "", "USD"));
    t.appendChild(big);
    var code = displayCurrencyCode(), rates = ratesData(), x = rates ? rates[code] : null;
    if (isPos(x)) { var l = el("p", "line"); l.appendChild(el("strong", "", displayCurrencyFlag() + " " + fmtAdaptive(live.price * x))); l.appendChild(document.createTextNode(" " + code)); t.appendChild(l); }
    t.appendChild(badge(live.change));
    return t;
  }
  function renderOil() {
    var grid = $("petrole-grid");
    clear(grid);
    var fb = oilFbLive(), any = false, best = 0;
    OILS.forEach(function (o) {
      var live = oilLive(o.id);
      if (live) { any = true; var rr = state.oil[o.id]; if (rr.t > best) best = rr.t; grid.appendChild(oilTile(T(o.key), T("oil.barrel"), live, "#o/" + o.id)); }
      else if (!fb) grid.appendChild(unavailableTile(T(o.key), T("oil.barrel")));
    });
    if (!any && fb) {
      if (state.oilFb.t > best) best = state.oilFb.t;
      grid.appendChild(oilTile(fb.label, T("oil.fallback"), fb, "#o/xoil"));
    }
    var pending = OILS.some(function (o) { return state.oil[o.id] === undefined; });
    $("stamp-petrole").textContent = best ? T("st.updated", { time: I ? I.fmtTime(best) : fmtDate(best) }) : (pending ? T("st.loading") : T("st.unavailable"));
    var lines = [];
    if (!any && !fb) OILS.forEach(function (o) { var r = state.oil[o.id]; if (r && !r.ok) lines.push(failText(r, "Yahoo Finance (" + o.sym + ")")); });
    setNotice("petrole-notice", lines.join(" "), true);
  }

  function renderStamp() {
    var best = 0;
    ["rates", "crypto", "metals", "platinum"].forEach(function (k) {
      if (state[k] && state[k].ok && state[k].t > best) best = state[k].t;
    });
    Object.keys(state.oil).forEach(function (k) { if (state.oil[k] && state.oil[k].ok && state.oil[k].t > best) best = state.oil[k].t; });
    $("global-stamp").textContent = best ? T("stamp.last", { time: fmtDate(best) }) : (loading ? T("st.loading") : T("stamp.none"));
  }

  function renderAll() {
    renderCurrencies(); renderConverter(); renderAllList(); renderCrypto(); renderAllCryptos(); renderMetals(); renderOil(); renderFavs(); renderHistory(); renderStamp();
  }

  /* --- Chargement --- */
  function intervalMs() { var r = I ? I.get("refresh") : "5"; return r === "manual" ? 0 : parseInt(r, 10) * 60000; }
  function refreshAll(force) {
    if (loading) return Promise.resolve();
    loading = true;
    lastRefresh = Date.now();
    CONFIG.CACHE_MS = intervalMs() || 5 * 60 * 1000;
    var btn = $("refresh-btn");
    btn.disabled = true; btn.classList.add("loading");
    var deps = { storage: storage, fetchFn: function (u, o) { return window.fetch(u, o); } };
    var ratesFilled = false;
    function job(key, name, url, normalize) {
      return loadSource(name, url, normalize, force, deps).then(function (r) {
        state[key] = r;
        if (key === "rates" && r.ok && !ratesFilled) { ratesFilled = true; fillSelects(); }
        if ((key === "markets1" || key === "markets2") && r.ok) { fillSelects(); }
        renderAll();
      });
    }
    function oilJob(id) {
      var rq = buildRequest({ type: "oil", id: id }, "24h");
      return loadSource(rq.key, rq.url, rq.normalize, force, deps).then(function (r) { state.oil[id] = r; renderAll(); });
    }
    return Promise.all([
      job("rates", "ratesAll", CONFIG.URLS.rates, normalizeRates),
      job("crypto", "crypto", CONFIG.URLS.crypto, normalizeCrypto),
      job("metals", "metals", CONFIG.URLS.metals, normalizeMetals),
      job("platinum", "platinum", CONFIG.URLS.platinum, normalizePlatinum),
      job("markets1", "markets1", CONFIG.URLS.markets1, normalizeMarkets),
      job("markets2", "markets2", CONFIG.URLS.markets2, normalizeMarkets),
      oilJob("brent"), oilJob("wti")
    ]).then(function () {
      // Secours : seulement si Yahoo a échoué pour les deux contrats (même service xaus.com que les métaux)
      var yahooDown = OILS.every(function (o) { return state.oil[o.id] && !state.oil[o.id].ok; });
      if (!yahooDown) { state.oilFb = null; return null; }
      var rq = buildRequest({ type: "xoil" }, "sum");
      return loadSource(rq.key, rq.url, rq.normalize, force, deps).then(function (r) { state.oilFb = r; fillSelects(); });
    }).then(function () {
      return detail ? loadDetail(force) : null;
    }).then(function () {
      loading = false;
      btn.disabled = false; btn.classList.remove("loading");
      renderAll();
    });
  }
  function tick() {
    if (document.hidden) return;
    var ms = intervalMs();
    if (ms && Date.now() - lastRefresh >= ms) refreshAll(false);
  }


  /* --- Favoris (enregistrés dans le navigateur) --- */
  var FAV_KEY = "izx_fav", HIST_KEY = "izx_hist", MAX_HIST = 30;
  function loadList(key) { try { var a = JSON.parse(storage.getItem(key) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function saveList(key, a) { try { storage.setItem(key, JSON.stringify(a)); } catch (e) { /* ignoré */ } }
  var ASSET_RE = /^(cur|cry|met|ene):[\w.-]+$/;
  var favs = loadList(FAV_KEY).filter(function (x) { return typeof x === "string" && ASSET_RE.test(x); });
  function isFav(id) { return favs.indexOf(id) >= 0; }
  function toggleFav(id) {
    var i = favs.indexOf(id);
    if (i >= 0) favs.splice(i, 1); else favs.push(id);
    saveList(FAV_KEY, favs);
    renderFavs(); refreshStars(); updateConvStars();
  }
  function starBtn(id) {
    var b = el("button", "star"); b.type = "button"; b.setAttribute("data-fav", id);
    paintStar(b, id);
    b.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); toggleFav(id); });
    return b;
  }
  function paintStar(b, id) {
    var on = isFav(id);
    b.textContent = on ? "★" : "☆";
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.setAttribute("aria-label", T(on ? "fav.remove" : "fav.add"));
    b.title = T(on ? "fav.remove" : "fav.add");
    b.classList.toggle("on", on);
  }
  function refreshStars() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-fav]"), function (b) { paintStar(b, b.getAttribute("data-fav")); });
    if (detail && $("det-star")) paintStar($("det-star"), detailAsset(detail));
  }
  function updateConvStars() { paintStar($("star-from"), state.from); paintStar($("star-to"), state.to); }
  function wrapRow(link, id) {
    var row = el("div", "row");
    row.appendChild(link);
    row.appendChild(starBtn(id));
    return row;
  }
  function setConv(from, to) {
    if (from) state.from = from;
    if (to) state.to = to;
    fillSelects(); saveConv(); renderConverter(); renderAllList(); renderAllCryptos(); renderFavs();
  }
  function renderFavs() {
    var box = $("fav-list"); if (!box) return;
    clear(box);
    if (!favs.length) { box.appendChild(el("p", "empty", T("fav.empty"))); return; }
    var c = convCtx();
    favs.forEach(function (id) {
      var row = el("div", "row fav-row");
      var mid = el("span", "row-mid");
      mid.appendChild(el("b", "", assetOption(id)));
      var u = isPending(id) || isPending(state.to) ? null : convertAsset(1, id, state.to, c);
      mid.appendChild(el("small", "", u === null ? "—" : "1 = " + fmtAdaptive(u) + " " + assetLabel(state.to)));
      row.appendChild(mid);
      var b1 = el("button", "mini-btn", T("fav.asFrom")); b1.type = "button";
      b1.addEventListener("click", function () { setConv(id, null); });
      var b2 = el("button", "mini-btn", T("fav.asTo")); b2.type = "button";
      b2.addEventListener("click", function () { setConv(null, id); });
      row.appendChild(b1); row.appendChild(b2); row.appendChild(starBtn(id));
      box.appendChild(row);
    });
  }

  /* --- Historique des conversions (enregistré dans le navigateur) --- */
  var hist = loadList(HIST_KEY).filter(function (h) { return h && ASSET_RE.test(h.from) && ASSET_RE.test(h.to) && isNum(h.amount) && isNum(h.net); });
  var histTimer = null;
  function scheduleHistory() { clearTimeout(histTimer); histTimer = setTimeout(recordHistory, 2000); }
  function recordHistory() {
    var amount = parseAmount($("conv-amount").value);
    if (amount === null || amount <= 0 || isPending(state.from) || isPending(state.to)) return;
    var gross = convertAsset(amount, state.from, state.to, convCtx());
    if (gross === null) return;
    var fee = readFees(), o = applyFees(gross, fee.pct, fee.fixed);
    var e = { from: state.from, to: state.to, amount: amount, pct: fee.pct, fixed: fee.fixed, net: o.net, t: Date.now() };
    var l = hist[0];
    if (l && l.from === e.from && l.to === e.to && l.amount === e.amount && l.pct === e.pct && l.fixed === e.fixed) return;
    hist.unshift(e); hist = hist.slice(0, MAX_HIST);
    saveList(HIST_KEY, hist); renderHistory();
  }
  function renderHistory() {
    var box = $("hist-list"); if (!box) return;
    clear(box);
    $("hist-clear").hidden = !hist.length;
    if (!hist.length) { box.appendChild(el("p", "empty", T("hist.empty"))); return; }
    hist.forEach(function (h, i) {
      var row = el("div", "row hist-row");
      var mid = el("span", "row-mid");
      mid.appendChild(el("b", "", T("conv.line", { amount: nf(0, 8).format(h.amount), from: assetLabel(h.from), result: fmtAdaptive(h.net), to: assetLabel(h.to) })));
      var extra = (h.pct > 0 || h.fixed > 0) ? " · " + T("fee.fees") + " " + (h.pct > 0 ? nf(0, 2).format(h.pct) + " %" : "") + (h.pct > 0 && h.fixed > 0 ? " + " : "") + (h.fixed > 0 ? fmtAdaptive(h.fixed) : "") : "";
      mid.appendChild(el("small", "", (I ? I.fmtDate(h.t, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "") + extra));
      row.appendChild(mid);
      var redo = el("button", "mini-btn", T("hist.redo")); redo.type = "button";
      redo.addEventListener("click", function () {
        $("conv-amount").value = String(h.amount); $("fee-pct").value = String(h.pct || 0); $("fee-fixed").value = String(h.fixed || 0);
        setConv(h.from, h.to);
        $("conv-amount").scrollIntoView({ block: "center" });
      });
      var del = el("button", "mini-btn danger", T("hist.delete")); del.type = "button";
      del.addEventListener("click", function () { hist.splice(i, 1); saveList(HIST_KEY, hist); renderHistory(); });
      row.appendChild(redo); row.appendChild(del);
      box.appendChild(row);
    });
  }

  /* --- Pages détail : graphique en bougies (vraies données OHLC) --- */
  var detail = null, chart = null;
  var DETAIL_RANGES = ["24h", "7d", "1m", "1y"];
  var RANGE_KEYS = { "24h": "det.r24", "7d": "det.r7", "1m": "det.r1m", "1y": "det.r1y" };
  function parseDetail(hash) {
    var m = /^#([ckmo])\/([\w.-]+)$/.exec(hash || "");
    if (!m) return null;
    var type = { c: "fiat", k: "crypto", m: "metal", o: "oil" }[m[1]], id = m[2];
    if (type === "fiat") id = id.toUpperCase();
    if (type === "metal" && ["xau", "silver", "platinum"].indexOf(id) < 0) return null;
    if (type === "oil" && id === "xoil") type = "xoil";
    else if (type === "oil" && !OILS.some(function (o) { return o.id === id; })) return null;
    return { type: type, id: id };
  }
  function detailAsset(d) {
    if (d.type === "fiat") return "cur:" + d.id;
    if (d.type === "crypto") return "cry:" + d.id;
    if (d.type === "metal") return "met:" + { xau: "XAU", silver: "XAG", platinum: "XPT" }[d.id] + (d.unit === "oz" ? "_OZ" : "_G");
    return "ene:" + (d.type === "xoil" ? "XOIL" : d.id.toUpperCase());
  }
  function detailInfo(d) {
    if (d.type === "fiat") return { icon: flagOf(d.id), title: label(d.id), sub: curName(d.id) };
    if (d.type === "crypto") { var c = cryptoAssets().filter(function (x) { return x.id === d.id; })[0]; return { icon: "", title: c ? c.name : d.id, sub: c ? c.symbol : "" }; }
    if (d.type === "metal") { var m = METAL_ASSETS.filter(function (x) { return x.id.indexOf({ xau: "XAU", silver: "XAG", platinum: "XPT" }[d.id]) === 0; })[0]; return { icon: m.icon, title: T(m.key), sub: "" }; }
    if (d.type === "xoil") { var fb = oilFbLive(); return { icon: "🛢️", title: fb ? fb.label : "Oil", sub: T("oil.fallback") }; }
    var o = OILS.filter(function (x) { return x.id === d.id; })[0];
    return { icon: "🛢️", title: T(o.key), sub: T("oil.barrel") };
  }
  function parentTab(d) { return { fiat: "monnaies", crypto: "cryptos", metal: "metaux", oil: "petrole", xoil: "petrole" }[d.type]; }
  function detailTarget(d) {
    var t = state.to.indexOf("cur:") === 0 ? state.to.slice(4) : "XOF";
    var r = ratesData();
    if (!r || !isPos(r[t])) return d.type === "fiat" && d.id === "USD" ? "EUR" : "USD";
    if (d.type === "fiat" && t === d.id) return d.id === "USD" ? "EUR" : "USD";
    return t;
  }
  function detailDisplay(d) {
    var t = detailTarget(d), r = ratesData();
    if (d.type === "fiat") return { code: t, factor: 1 };
    return { code: t, factor: t === "USD" ? 1 : (r && isPos(r[t]) ? r[t] : 1) };
  }
  function sourceName(d) { return d.type === "crypto" ? "CoinGecko" : (d.type === "oil" ? "Yahoo Finance" : (d.type === "fiat" ? "Frankfurter" : "xaus.com")); }

  function chartOpts(candles) {
    var st = statsOf(candles), dec = st ? axisDecimals(st.low, st.high) : 2, loc = I ? I.locale() : "fr-FR", rg = detail ? detail.range : "24h";
    return {
      labels: { o: T("det.open"), h: T("det.high"), l: T("det.low"), c: T("det.close") },
      fmtPrice: function (v) { return nf(dec, dec).format(v); },
      fmtTick: function (ts) {
        try {
          if (rg === "24h") return new Date(ts).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
          if (rg === "1y") return new Date(ts).toLocaleDateString(loc, { month: "short", year: "2-digit" });
          return new Date(ts).toLocaleDateString(loc, { day: "numeric", month: "short" });
        } catch (e) { return ""; }
      },
      fmtFull: function (ts) {
        try { return new Date(ts).toLocaleString(loc, rg === "24h" || rg === "7d" ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", year: "numeric" }); } catch (e) { return ""; }
      }
    };
  }
  function markSeg(box, attr, value) {
    Array.prototype.forEach.call(box.children, function (b) { var on = b.getAttribute(attr) === value; b.classList.toggle("active", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
  }
  function buildDetailShell() {
    var d = detail, info = detailInfo(d);
    $("det-icon").textContent = info.icon; $("det-title").textContent = info.title; $("det-sub").textContent = info.sub;
    $("det-back").setAttribute("href", "#" + parentTab(d));
    var rb = $("det-ranges"); clear(rb);
    DETAIL_RANGES.forEach(function (rg) {
      if (d.type === "fiat" && rg === "24h") return;
      var b = el("button", "izx-opt", T(RANGE_KEYS[rg])); b.type = "button"; b.setAttribute("data-range", rg);
      b.addEventListener("click", function () { d.range = rg; markSeg(rb, "data-range", rg); loadDetail(true); });
      rb.appendChild(b);
    });
    markSeg(rb, "data-range", d.range);
    var ub = $("det-units"); clear(ub);
    if (d.type === "metal") {
      [["gram", "gold.gram"], ["oz", "gold.ounce"]].forEach(function (u) {
        var b = el("button", "izx-opt", T(u[1])); b.type = "button"; b.setAttribute("data-unit", u[0]);
        b.addEventListener("click", function () { d.unit = u[0] === "oz" ? "oz" : "gram"; markSeg(ub, "data-unit", u[0]); drawDetail(true); refreshStars(); });
        ub.appendChild(b);
      });
      markSeg(ub, "data-unit", d.unit); ub.hidden = false;
    } else ub.hidden = true;
    var box = $("det-chart"); clear(box); box.classList.remove("empty");
    if (chart) chart.destroy();
    chart = root.IZXChart.CandleChart(box, chartOpts([]));
    paintStar($("det-star"), detailAsset(d));
  }
  function openDetail(r) {
    closeDetail();
    detail = { type: r.type, id: r.id, range: r.type === "fiat" ? "1m" : "24h", unit: "gram", result: null, token: 0 };
    TABS.forEach(function (t) { if ($(t)) $(t).hidden = true; var b = $("tab-" + t); if (b) b.setAttribute("aria-selected", "false"); });
    document.body.classList.add("detail-open");
    $("detail").hidden = false;
    clear($("det-stats")); $("det-price").textContent = "…"; clear($("det-change")); $("det-note").textContent = ""; $("det-live").textContent = "";
    buildDetailShell();
    window.scrollTo(0, 0);
    loadDetail(false);
  }
  function closeDetail() {
    if (chart) { chart.destroy(); chart = null; }
    detail = null;
    document.body.classList.remove("detail-open");
    var s = $("detail"); if (s) s.hidden = true;
  }
  function rebuildDetail() {
    var d = detail; if (!d) return;
    var keep = { range: d.range, unit: d.unit, result: d.result };
    buildDetailShell(); d.range = keep.range; d.unit = keep.unit; d.result = keep.result;
    markSeg($("det-ranges"), "data-range", d.range); if (d.type === "metal") markSeg($("det-units"), "data-unit", d.unit === "oz" ? "oz" : "gram");
    drawDetail(false);
  }
  function loadDetail(force) {
    var d = detail; if (!d) return Promise.resolve();
    var spec = d.type === "fiat" ? { type: "fiat", id: d.id, target: detailTarget(d) } : { type: d.type, id: d.id };
    var rq = buildRequest(spec, d.range);
    if (!rq) { d.result = { ok: false, na: true, errKey: { key: "err.format" } }; drawDetail(false); return Promise.resolve(); }
    var token = ++d.token, rg = d.range;
    var deps = { storage: storage, fetchFn: function (u, o) { return window.fetch(u, o); } };
    return loadSource(rq.key, rq.url, rq.normalize, force, deps).then(function (res) {
      if (detail !== d || d.token !== token || d.range !== rg) return;
      d.result = res; drawDetail(res.ok && !res.fromCache);
    });
  }
  function detailCandles() {
    var d = detail, res = d.result;
    if (!res || !res.ok) return null;
    if (d.type === "fiat") return fiatCandles(res.data, d.id, detailTarget(d));
    var f = detailDisplay(d).factor;
    if (d.type === "metal" && d.unit !== "oz") f = f / CONFIG.OZ_GRAMS;
    return scaleCandles(res.data.candles, f);
  }
  function drawDetail(animate) {
    var d = detail; if (!d) return;
    var info = detailInfo(d); $("det-title").textContent = info.title; $("det-sub").textContent = info.sub;
    var disp = detailDisplay(d), code = label(disp.code), res = d.result;
    var candles = detailCandles();
    var st = candles && candles.length ? statsOf(candles) : null;
    var live = null;
    if (d.type === "fiat") {
      var r = ratesData();
      if (r && isPos(r[d.id]) && isPos(r[disp.code])) live = r[disp.code] / r[d.id];
      $("det-sub").textContent = info.sub + " · " + T("det.pair", { a: label(d.id), b: code });
    } else {
      var u = usdValue(detailAsset(d), convCtx());
      if (u !== null) live = u * disp.factor;
    }
    if (live === null && st) live = st.close;
    var pe = $("det-price"); clear(pe);
    if (live === null) pe.appendChild(unavailable());
    else { pe.appendChild(document.createTextNode(displayCurrencyFlag() + " " + fmtAdaptive(live))); pe.appendChild(el("span", "unit", code)); }
    var ce = $("det-change"); clear(ce);
    if (st) ce.appendChild(badge(st.change)); else ce.appendChild(badge(null));
    var notes = [];
    if (d.type !== "fiat" && disp.code !== "USD") notes.push(T("det.converted"));
    if (d.type === "fiat") notes.push(T("det.fiatnote"));
    var note = $("det-note"); note.className = "det-note";
    if (res && !res.ok) {
      note.className = "notice error";
      notes = [res.na ? T("det.histna") : failText(res, sourceName(d))];
    }
    note.textContent = notes.join(" ");
    var box = $("det-chart"), stats = $("det-stats"); clear(stats);
    if (!candles || !candles.length) {
      if (chart) chart.setData([], { animate: false });
      box.classList.add("empty"); box.setAttribute("data-empty", res && res.ok === false ? T("st.unavailable") : T("st.loading"));
      return;
    }
    box.classList.remove("empty");
    var rl = T(RANGE_KEYS[d.range]);
    [["det.price", live === null ? "—" : fmtAdaptive(live) + " " + code, null], ["det.change", null, st.change], ["det.high", fmtAdaptive(st.high), null], ["det.low", fmtAdaptive(st.low), null], ["det.open", fmtAdaptive(st.open), null], ["det.close", fmtAdaptive(st.close), null]].forEach(function (it) {
      var c = el("div", "stat");
      c.appendChild(el("p", "stat-l", T(it[0]) + (it[0] === "det.price" ? "" : " · " + rl)));
      if (it[1] === null) c.appendChild(badge(it[2])); else c.appendChild(el("p", "stat-v", it[1]));
      stats.appendChild(c);
    });
    chart.update(chartOpts(candles));
    chart.setData(candles, { animate: animate !== false });
    var when = res && res.t ? res.t : Date.now();
    $("det-live").textContent = T("stamp.last", { time: I ? I.fmtTime(when) : "" });
  }
  function route() {
    var d = parseDetail(location.hash);
    if (d) { openDetail(d); return; }
    closeDetail();
    showTab((location.hash || "#accueil").replace("#", ""), false);
  }

  /* --- Navigation --- */
  var TABS = ["accueil", "graphique", "monnaies", "cryptos", "metaux", "petrole", "historique"];
  function showTab(name, focus) {
    closeDetail();
    var valid = ["accueil", "graphique", "convertisseur", "monnaies", "cryptos", "metaux", "petrole", "historique"];
    if (valid.indexOf(name) < 0) name = "accueil";
    var actual = name === "convertisseur" ? "monnaies" : name;
    TABS.forEach(function (t) {
      var on = t === actual;
      if ($(t)) $(t).hidden = !on;
      var b = $("tab-" + t);
      if (b) { b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }
    });
    // Le Convertisseur et la liste des Monnaies partagent les mêmes données, mais restent deux vues distinctes.
    var currencySection = $("monnaies");
    if (currencySection) {
      var converterOnly = name === "convertisseur";
      Array.prototype.forEach.call(currencySection.children, function (child) {
        if (child.classList && (child.classList.contains("converter") || child.id === "fav-card" || child.id === "monnaies-notice")) child.hidden = !converterOnly;
        else if (child.classList && child.classList.contains("section-head")) {
          var h = child.querySelector("h2"); if (h) h.textContent = converterOnly ? "Convertisseur" : "Monnaies";
          child.hidden = converterOnly;
        } else if (child.id === "monnaies-grid") child.hidden = converterOnly;
        else if (child.classList && (child.classList.contains("list-card") || child.classList.contains("guide"))) child.hidden = converterOnly;
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-bottom-tab]"), function (nav) {
      var active = nav.getAttribute("data-bottom-tab") === name;
      nav.classList.toggle("active", active); nav.setAttribute("aria-current", active ? "page" : "false");
    });
    try { history.replaceState(null, "", "#" + name); } catch (e) { /* ignore */ }
  }

  function updateWhatsApp() {
    var num = String((window.SITE_CONFIG && window.SITE_CONFIG.WHATSAPP_NUMBER) || CONFIG.WHATSAPP_NUMBER || "").replace(/\D/g, "");
    var a = $("whatsapp-btn");
    a.href = "https://wa.me/" + num + "?text=" + encodeURIComponent(T("wa.msg"));
    a.setAttribute("aria-label", T("wa.label"));
  }

  function detectAutoCurrency() {
    if (!I || !I.get || I.get("country") !== "auto" || !window.fetch) return;
    window.fetch("https://ipapi.co/json/", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("geo unavailable");
      return r.json();
    }).then(function (data) {
      var country = String(data && data.country_code || "").toUpperCase();
      var currency = String(data && data.currency || "").toUpperCase();
      if (I.detectCurrency && country && currency && currencyCodes().indexOf(currency) >= 0) I.detectCurrency(country, currency);
    }).catch(function () { /* La devise déterminée par la langue du navigateur reste utilisée en secours. */ });
  }

  function init() {
    applyLocale();
    loadConv();
    fillSelects();
    $("conv-from").addEventListener("change", function (e) { state.from = e.target.value; saveConv(); renderConverter(); scheduleHistory(); });
    $("conv-to").addEventListener("change", function (e) { state.to = e.target.value; saveConv(); renderConverter(); renderAllList(); renderAllCryptos(); renderFavs(); scheduleHistory(); });
    $("conv-swap").addEventListener("click", function () {
      var f = state.from; state.from = state.to; state.to = f;
      $("conv-from").value = state.from; $("conv-to").value = state.to;
      saveConv(); renderConverter(); renderAllList(); renderAllCryptos(); renderFavs(); scheduleHistory();
    });
    $("cur-search").addEventListener("input", function (e) { state.filter = e.target.value; renderAllList(); });
    $("cry-search").addEventListener("input", function (e) { state.cfilter = e.target.value; renderAllCryptos(); });

    TABS.forEach(function (t, i) {
      var b = $("tab-" + t);
      if (!b) return;
      b.addEventListener("click", function () { showTab(t, false); });
      b.addEventListener("keydown", function (e) {
        var rtl = document.documentElement.getAttribute("dir") === "rtl";
        var next = (e.key === "ArrowRight") !== rtl ? 1 : -1;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); showTab(TABS[(i + next + TABS.length) % TABS.length], true); }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-bottom-tab], [data-nav-to]"), function (b) {
      b.addEventListener("click", function () {
        var target = b.getAttribute("data-bottom-tab") || b.getAttribute("data-nav-to");
        showTab(target, false); window.scrollTo(0, 0);
      });
    });
    route();
    window.addEventListener("hashchange", route);

    ["conv-amount", "fee-pct", "fee-fixed"].forEach(function (id) { $(id).addEventListener("input", function () { renderConverter(); scheduleHistory(); }); });
    $("star-from").addEventListener("click", function () { toggleFav(state.from); });
    $("star-to").addEventListener("click", function () { toggleFav(state.to); });
    $("hist-clear").addEventListener("click", function () { hist = []; saveList(HIST_KEY, hist); renderHistory(); });
    $("det-star").addEventListener("click", function () { if (detail) toggleFav(detailAsset(detail)); });

    $("refresh-btn").addEventListener("click", function () { refreshAll(true); });
    updateWhatsApp();

    if (I) I.on(function (key) {
      if (key === "lang") { applyLocale(); dnCache = {}; searchIndex = null; fillSelects(); updateWhatsApp(); renderAll(); if (detail) rebuildDetail(); }
      else if (key === "continent") { fillSelects(); renderAllList(); }
      else if (key === "country" || key === "country-auto") { var cc = I.currency ? I.currency() : "XOF"; setConv("cur:USD", "cur:" + cc); renderCrypto(); renderMetals(); renderOil(); if (detail) drawDetail(false); }
      else if (key === "refresh") { lastRefresh = Date.now(); CONFIG.CACHE_MS = intervalMs() || 5 * 60 * 1000; }
    });

    renderAll();
    refreshAll(false).then(detectAutoCurrency);
    setInterval(tick, 15000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) tick(); });
  }

  if (window.IZX && window.IZX.start) window.IZX.start();
  init();
})(typeof window !== "undefined" ? window : globalThis);
