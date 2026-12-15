/* IZECHANGE – éléments communs : informations de l'éditeur, consentement cookies, chargement des publicités. */
(function () {
  "use strict";
  var C = window.SITE_CONFIG || {};
  var KEY = "tdj_consent";

  function makeStorage() {
    try {
      var s = window.localStorage; s.setItem("tdj_t", "1"); s.removeItem("tdj_t"); return s;
    } catch (e) {
      var m = {};
      return { getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); } };
    }
  }
  var st = makeStorage();

  var adsense = /^ca-pub-\d{8,}$/.test(C.ADSENSE_CLIENT || "") && /^\d+$/.test(C.ADSENSE_SLOT || "");
  var admaven = /^https:\/\//.test(C.ADMAVEN_SCRIPT_URL || "");
  var adsEnabled = adsense || admaven;

  /* --- Informations de l'éditeur injectées dans les pages --- */
  function fillConfig() {
    var todo = "[à renseigner dans config.js]";
    Array.prototype.forEach.call(document.querySelectorAll("[data-cfg]"), function (n) {
      var v = C[n.getAttribute("data-cfg")];
      n.textContent = v ? v : todo;
      if (!v) n.classList.add("todo");
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-cfg-mail]"), function (n) {
      if (C.CONTACT_EMAIL) { n.setAttribute("href", "mailto:" + C.CONTACT_EMAIL); n.textContent = C.CONTACT_EMAIL; }
      else { n.removeAttribute("href"); n.textContent = todo; n.classList.add("todo"); }
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-cfg-wa]"), function (n) {
      var num = String(C.WHATSAPP_NUMBER || "").replace(/\D/g, "");
      if (num) { n.setAttribute("href", "https://wa.me/" + num); n.textContent = "Écrire sur WhatsApp"; }
      else { n.removeAttribute("href"); n.textContent = todo; n.classList.add("todo"); }
    });
  }

  /* --- Consentement --- */
  function getConsent() { var v = st.getItem(KEY); return (v === "granted" || v === "denied") ? v : null; }

  /* --- Publicités : chargées seulement après un choix, jamais sur les pages légales (pas de bloc .ad-slot) --- */
  var adsLoaded = false;
  function loadAds(consent) {
    if (!consent) return;
    // Les scripts Adsterra sont gérés dans index.html et respectent le même choix de consentement.
    if (typeof window.IZX_ADSTERRA_LOAD === "function") window.IZX_ADSTERRA_LOAD(consent);
    if (adsLoaded) return;
    var slots = document.querySelectorAll(".ad-slot");
    if (adsense && slots.length) {
      adsLoaded = true;
      window.adsbygoogle = window.adsbygoogle || [];
      if (consent === "denied") window.adsbygoogle.requestNonPersonalizedAds = 1;
      var s = document.createElement("script");
      s.async = true; s.crossOrigin = "anonymous";
      s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(C.ADSENSE_CLIENT);
      document.head.appendChild(s);
      Array.prototype.forEach.call(slots, function (slot) {
        var ins = document.createElement("ins");
        ins.className = "adsbygoogle";
        ins.style.display = "block";
        ins.setAttribute("data-ad-client", C.ADSENSE_CLIENT);
        ins.setAttribute("data-ad-slot", C.ADSENSE_SLOT);
        ins.setAttribute("data-ad-format", "auto");
        ins.setAttribute("data-full-width-responsive", "true");
        slot.appendChild(ins);
        slot.classList.add("filled");
        try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* ignoré */ }
      });
    }
    // AdMaven : uniquement si le visiteur a accepté
    if (admaven && consent === "granted" && slots.length && !document.getElementById("tdj-admaven")) {
      var a = document.createElement("script");
      a.id = "tdj-admaven"; a.async = true; a.src = C.ADMAVEN_SCRIPT_URL;
      document.head.appendChild(a);
    }
  }

  /* --- Bandeau --- */
  var banner = null;
  function closeBanner() { if (banner && banner.parentNode) banner.parentNode.removeChild(banner); banner = null; }
  function choose(value) {
    var previous = getConsent();
    st.setItem(KEY, value);
    closeBanner();
    if (adsLoaded && previous !== value) { window.location.reload(); return; }
    loadAds(value);
  }
  function T(k, v) { return window.IZX ? window.IZX.t(k, v) : k; }
  function buildBanner() {
    banner.innerHTML = "";
    var p = document.createElement("p");
    p.textContent = T("consent.text") + " ";
    var link = document.createElement("a");
    link.href = "confidentialite.html"; link.textContent = T("consent.more");
    p.appendChild(link);
    var row = document.createElement("div");
    row.className = "consent-actions";
    var no = document.createElement("button"); no.type = "button"; no.className = "btn ghost"; no.textContent = T("consent.refuse");
    var yes = document.createElement("button"); yes.type = "button"; yes.className = "btn"; yes.textContent = T("consent.accept");
    no.addEventListener("click", function () { choose("denied"); });
    yes.addEventListener("click", function () { choose("granted"); });
    row.appendChild(no); row.appendChild(yes);
    banner.appendChild(p); banner.appendChild(row);
  }
  function showBanner() {
    if (banner) return;
    banner = document.createElement("div");
    banner.className = "consent";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-label", "Cookies");
    buildBanner();
    document.body.appendChild(banner);
  }

  /* --- Formulaire de contact : ouvre l'application e-mail du visiteur (site statique, sans serveur) --- */
  function initContact() {
    var f = document.getElementById("contact-form");
    if (!f) return;
    var msg = document.getElementById("contact-status");
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = f.elements.name.value.trim(), email = f.elements.email.value.trim(), text = f.elements.message.value.trim();
      var ok = name && text && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      msg.className = ok ? "notice" : "notice error";
      if (!ok) { msg.textContent = T("contact.invalid"); return; }
      var to = C.CONTACT_EMAIL;
      if (!to) { msg.className = "notice error"; msg.textContent = "CONTACT_EMAIL : config.js"; return; }
      msg.textContent = T("contact.sent");
      var body = text + "\n\n" + name + " <" + email + ">";
      window.location.href = "mailto:" + to + "?subject=" + encodeURIComponent("IZECHANGE - " + name) + "&body=" + encodeURIComponent(body);
    });
  }

  function init() {
    fillConfig();
    var openers = document.querySelectorAll("[data-open-consent]");
    Array.prototype.forEach.call(openers, function (n) {
      if (!adsEnabled) { n.hidden = true; return; }
      n.addEventListener("click", function (e) { e.preventDefault(); showBanner(); });
    });
    initContact();
    if (window.IZX) window.IZX.on(function (k) { if (k === "lang" && banner) buildBanner(); });
    if (!adsEnabled) return;
    var c = getConsent();
    if (c) loadAds(c); else showBanner();
  }
  if (window.IZX && window.IZX.start) window.IZX.start();
  init();
})();
