/* IZECHANGE motion system — Web Animations API native, sans dépendance payante. */
(function () {
  "use strict";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var gradient = "linear-gradient(135deg,#1237e8 0%,#087ed0 48%,#08c9b5 100%)";
  function animate(node, frames, options) {
    if (!node || reduce || !node.animate) return;
    try { node.animate(frames, options); } catch (_) {}
  }

  // Splash: logo scale/rotation, puis fondu après 2,5 secondes vers Accueil.
  if (document.body && document.body.dataset.noSplash !== "true" && !sessionStorage.getItem("izx-splash-seen")) {
    var splash = document.createElement("div");
    splash.className = "izx-splash";
    splash.innerHTML = '<div class="izx-splash-mark"><img src="logo.svg" alt="Logo IzeChange"><span>IzeChange</span><i aria-hidden="true">⇄</i></div>';
    document.body.appendChild(splash);
    var mark = splash.querySelector(".izx-splash-mark");
    animate(mark, [{ transform:"scale(.8)", opacity:.3 }, { transform:"scale(1)", opacity:1 }], { duration:650, easing:"cubic-bezier(.2,.8,.2,1)", fill:"both" });
    animate(splash.querySelector("i"), [{ transform:"rotate(0deg)" }, { transform:"rotate(360deg)" }], { duration:1100, iterations:2, easing:"linear" });
    document.body.classList.add("izx-splash-active");
    window.setTimeout(function () {
      sessionStorage.setItem("izx-splash-seen", "1");
      var home = document.querySelector('[data-bottom-tab="accueil"]');
      if (home && location.hash !== "#accueil") home.click();
      animate(splash, [{ opacity:1 }, { opacity:0 }], { duration:450, easing:"ease", fill:"forwards" });
      window.setTimeout(function () { splash.remove(); document.body.classList.remove("izx-splash-active"); }, 470);
    }, 2500);
  }

  // Navigation: chaque écran entrant glisse de droite vers la gauche.
  var lastPanel = document.querySelector("main[role] section:not([hidden])") || document.querySelector("main section:not([hidden])");
  document.addEventListener("click", function (event) {
    var control = event.target.closest("[data-bottom-tab], [data-nav-to]");
    if (!control) return;
    var key = control.getAttribute("data-bottom-tab") || control.getAttribute("data-nav-to");
    if (key === "convertisseur") key = "monnaies";
    var target = document.getElementById(key);
    if (!target) return;
    var outgoing = lastPanel;
    window.requestAnimationFrame(function () {
      var incoming = document.getElementById(key);
      if (outgoing && outgoing !== incoming) animate(outgoing, [{ transform:"translateX(0)", opacity:1 }, { transform:"translateX(-18px)", opacity:.75 }], { duration:300, easing:"ease-out" });
      animate(incoming, [{ transform:"translateX(34px)", opacity:.65 }, { transform:"translateX(0)", opacity:1 }], { duration:300, easing:"cubic-bezier(.2,.75,.25,1)" });
      lastPanel = incoming;
    });
  });

  // Inversion: rotation de 180 degrés de l'icône des flèches.
  var swap = document.getElementById("conv-swap");
  if (swap) swap.addEventListener("click", function () {
    var icon = swap.querySelector("span[aria-hidden='true']") || swap;
    animate(icon, [{ transform:"rotate(0deg)" }, { transform:"rotate(180deg)" }], { duration:300, easing:"ease-in-out" });
  });

  // Compteur du résultat de conversion (valeur animée de 0 au montant réel).
  var previousCount = "";
  var countObserver = new MutationObserver(function () {
    var node = document.querySelector("#conv-big .conv-count");
    if (!node || node === previousCount) return;
    previousCount = node;
    var target = Number(node.getAttribute("data-count-target"));
    if (!Number.isFinite(target)) return;
    if (reduce) return;
    var start = performance.now(), duration = 550;
    var locale = document.documentElement.lang || "fr-FR";
    var decimals = Math.min(8, (String(node.textContent).split(/[,.]/)[1] || "").length);
    function tick(now) {
      var t = Math.min(1, (now - start) / duration), eased = 1 - Math.pow(1 - t, 3);
      node.textContent = new Intl.NumberFormat(locale, { maximumFractionDigits:decimals }).format(target * eased);
      if (t < 1) requestAnimationFrame(tick);
      else node.textContent = new Intl.NumberFormat(locale, { maximumFractionDigits:decimals }).format(target);
    }
    requestAnimationFrame(tick);
  });
  var conv = document.getElementById("conv-big");
  if (conv) countObserver.observe(conv, { childList:true, subtree:true });

  // Les cartes apparaissent en douceur; comparaison des prix successifs => flash vert/rouge.
  var lastPrices = new Map();
  function decoratePrices() {
    document.querySelectorAll("#cryptos-grid .tile, #petrole-grid .tile").forEach(function (card) {
      var key = card.getAttribute("href") || card.textContent.trim().slice(0,60);
      var priceNode = card.querySelector(".big");
      if (!priceNode) return;
      var raw = priceNode.textContent.replace(/[^0-9,.-]/g, "").replace(/,/g, "");
      var value = Number(raw);
      if (!Number.isFinite(value)) return;
      if (lastPrices.has(key)) {
        var old = lastPrices.get(key);
        if (value > old) { card.classList.remove("price-flash-down"); card.classList.add("price-flash-up"); }
        else if (value < old) { card.classList.remove("price-flash-up"); card.classList.add("price-flash-down"); }
        if (value !== old) window.setTimeout(function(){ card.classList.remove("price-flash-up","price-flash-down"); }, 850);
      }
      lastPrices.set(key, value);
      animate(card, [{ opacity:.72, transform:"translateY(7px)" }, { opacity:1, transform:"translateY(0)" }], { duration:320, easing:"ease-out" });
    });
  }
  var priceObserver = new MutationObserver(decoratePrices);
  ["cryptos-grid","petrole-grid"].forEach(function(id){ var el=document.getElementById(id); if(el) priceObserver.observe(el,{childList:true,subtree:true}); });
  decoratePrices();

  // Page Pro: sélection verte, bouton animé et confettis après confirmation réelle.
  document.querySelectorAll(".pro-plan").forEach(function (plan) {
    plan.addEventListener("click", function () {
      document.querySelectorAll(".pro-plan").forEach(function (p) { p.classList.toggle("is-selected", !!p.querySelector("input:checked")); });
      if (plan.querySelector("input")) plan.querySelector("input").checked = true;
    });
    if (plan.querySelector("input:checked")) plan.classList.add("is-selected");
  });
  ["pay-chariow","pay-crypto"].forEach(function(id){ var b=document.getElementById(id); if(b) b.classList.add("pro-pulse"); });
  var status = document.getElementById("pro-status");
  if (status) {
    var done = false;
    new MutationObserver(function(){
      if (done || !/Pro IzeChange est activé/i.test(status.textContent)) return;
      done = true; confetti();
    }).observe(status,{childList:true,subtree:true,characterData:true});
  }
  function confetti(){
    if (reduce) return;
    var layer=document.createElement("div"); layer.className="izx-confetti"; document.body.appendChild(layer);
    for(var i=0;i<70;i++){
      var bit=document.createElement("i"); bit.style.left=(Math.random()*100)+"%"; bit.style.background=["#153be8","#08c9b5","#ffffff","#24c77a","#65d9ff"][i%5];
      bit.style.setProperty("--drift",((Math.random()-.5)*180)+"px"); bit.style.animationDelay=(Math.random()*.45)+"s"; bit.style.animationDuration=(1.7+Math.random()*1.2)+"s"; layer.appendChild(bit);
    }
    window.setTimeout(function(){layer.remove();},3400);
  }
})();
