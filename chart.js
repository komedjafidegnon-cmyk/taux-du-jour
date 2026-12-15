/* iZExchange – chart.js : graphique en bougies (canvas), animé, sans dépendance. */
(function (root) {
  "use strict";

  function lerp(a, b, p) { return a + (b - a) * p; }
  function ease(p) { return 1 - Math.pow(1 - p, 3); }

  function CandleChart(container, options) {
    var opts = options || {};
    var canvas = document.createElement("canvas");
    canvas.className = "cc-canvas";
    canvas.style.touchAction = "pan-y";
    canvas.setAttribute("role", "img");
    var tip = document.createElement("div");
    tip.className = "cc-tip";
    tip.hidden = true;
    container.appendChild(canvas);
    container.appendChild(tip);
    var ctx = canvas.getContext("2d");

    var reduce = false;
    try { reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { reduce = false; }

    var W = 0, H = 0, dpr = 1;
    var shown = [];      // valeurs affichées à l'écran (interpolées)
    var target = [];     // valeurs finales
    var origin = [];     // valeurs de départ de l'animation
    var animStart = 0, animDur = 0, animating = false;
    var hover = -1;
    var destroyed = false;
    var pulseRaf = 0;
    var labels = opts.labels || { o: "O", h: "H", l: "L", c: "C" };
    var fmtPrice = opts.fmtPrice || function (v) { return String(v); };
    var fmtTick = opts.fmtTick || function (t) { return String(t); };
    var fmtFull = opts.fmtFull || function (t) { return String(t); };

    function colors() {
      var cs = getComputedStyle(container);
      function v(n, d) { var x = cs.getPropertyValue(n).trim(); return x || d; }
      return { up: v("--up", "#0f9f5a"), down: v("--down", "#d92d3f"), ink: v("--ink", "#0e1a3a"), soft: v("--ink-soft", "#5a6785"), line: v("--line", "#dfe6f3"), surface: v("--surface", "#fff") };
    }

    function resize() {
      var r = container.getBoundingClientRect();
      var w = Math.max(200, Math.floor(r.width));
      var h = Math.max(200, Math.floor(r.height));
      dpr = Math.min(3, root.devicePixelRatio || 1);
      if (w === W && h === H && canvas.width === Math.floor(w * dpr)) return;
      W = w; H = h;
      canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr);
      canvas.style.width = W + "px"; canvas.style.height = H + "px";
      draw();
    }

    function layout(list) {
      ctx.font = "11px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      var lo = Infinity, hi = -Infinity, i;
      for (i = 0; i < list.length; i++) { if (list[i].l < lo) lo = list[i].l; if (list[i].h > hi) hi = list[i].h; }
      if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
      if (hi === lo) { var d = Math.abs(hi) * 0.01 || 1; hi += d; lo -= d; }
      var pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
      var maxLabel = 0;
      var ticks = [];
      for (i = 0; i < 5; i++) {
        var val = lo + (hi - lo) * (i / 4);
        var txt = fmtPrice(val);
        ticks.push({ v: val, s: txt });
        var w = ctx.measureText(txt).width; if (w > maxLabel) maxLabel = w;
      }
      var L = { lo: lo, hi: hi, ticks: ticks, padL: 8, padR: Math.ceil(maxLabel) + 14, padT: 10, padB: 24 };
      L.plotW = Math.max(10, W - L.padL - L.padR);
      L.plotH = Math.max(10, H - L.padT - L.padB);
      return L;
    }
    function yOf(L, v) { return L.padT + (L.hi - v) / (L.hi - L.lo) * L.plotH; }

    var lastLayout = null;
    function draw(now) {
      if (destroyed || !W) return;
      var c = colors();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      var n = shown.length;
      if (!n) return;
      var L = layout(shown); lastLayout = L;
      ctx.font = "11px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      ctx.textBaseline = "middle";
      var i;
      // grille et axe des prix (à droite)
      ctx.lineWidth = 1;
      for (i = 0; i < L.ticks.length; i++) {
        var y = Math.round(yOf(L, L.ticks[i].v)) + 0.5;
        ctx.strokeStyle = c.line; ctx.beginPath(); ctx.moveTo(L.padL, y); ctx.lineTo(W - L.padR, y); ctx.stroke();
        ctx.fillStyle = c.soft; ctx.textAlign = "left"; ctx.fillText(L.ticks[i].s, W - L.padR + 6, y);
      }
      // axe du temps
      ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      var labelsN = W < 420 ? 3 : 5;
      var slot = L.plotW / n;
      for (i = 0; i < labelsN; i++) {
        var idx = Math.round((n - 1) * (labelsN === 1 ? 0 : i / (labelsN - 1)));
        var x = L.padL + slot * (idx + 0.5);
        ctx.fillStyle = c.soft;
        var tx = Math.min(W - L.padR - 20, Math.max(L.padL + 20, x));
        ctx.fillText(fmtTick(shown[idx].t), tx, H - 6);
      }
      // bougies
      var bodyW = Math.max(1, Math.min(18, slot * 0.68));
      for (i = 0; i < n; i++) {
        var k = shown[i];
        var cx = Math.round(L.padL + slot * (i + 0.5)) + 0.5;
        var up = k.c >= k.o;
        var col = up ? c.up : c.down;
        var yh = yOf(L, k.h), yl = yOf(L, k.l), yo = yOf(L, k.o), yc = yOf(L, k.c);
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx, yh); ctx.lineTo(cx, yl); ctx.stroke();
        var top = Math.min(yo, yc), hgt = Math.max(1, Math.abs(yc - yo));
        ctx.fillRect(Math.round(cx - bodyW / 2), top, Math.max(1, Math.round(bodyW)), hgt);
      }
      // ligne du dernier prix
      var last = shown[n - 1];
      var lastUp = last.c >= last.o;
      var lc = lastUp ? c.up : c.down;
      var ly = yOf(L, last.c);
      ctx.strokeStyle = lc; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(L.padL, Math.round(ly) + 0.5); ctx.lineTo(W - L.padR, Math.round(ly) + 0.5); ctx.stroke(); ctx.setLineDash([]);
      var tag = fmtPrice(last.c);
      var tw = ctx.measureText(tag).width + 8;
      ctx.fillStyle = lc; ctx.fillRect(W - L.padR + 2, ly - 9, Math.min(tw, L.padR - 2), 18);
      ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(tag, W - L.padR + 5, ly);
      // point pulsant (en direct)
      var lx = L.padL + slot * (n - 0.5);
      var ph = reduce ? 0 : ((now || performance.now()) % 1600) / 1600;
      ctx.beginPath(); ctx.arc(lx, ly, 3.2, 0, Math.PI * 2); ctx.fillStyle = lc; ctx.fill();
      if (!reduce) { ctx.beginPath(); ctx.arc(lx, ly, 3.2 + ph * 9, 0, Math.PI * 2); ctx.strokeStyle = lc; ctx.globalAlpha = 1 - ph; ctx.lineWidth = 1.5; ctx.stroke(); ctx.globalAlpha = 1; }
      // réticule
      if (hover >= 0 && hover < n) {
        var hx = Math.round(L.padL + slot * (hover + 0.5)) + 0.5;
        ctx.strokeStyle = c.soft; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, L.padT); ctx.lineTo(hx, H - L.padB); ctx.stroke(); ctx.setLineDash([]);
      }
    }

    function frame(now) {
      if (destroyed) return;
      if (animating) {
        var p = animDur ? Math.min(1, (now - animStart) / animDur) : 1;
        var e = ease(p);
        shown = target.map(function (tg, i) {
          var f = origin[i];
          return { t: tg.t, o: lerp(f.o, tg.o, e), h: lerp(f.h, tg.h, e), l: lerp(f.l, tg.l, e), c: lerp(f.c, tg.c, e) };
        });
        if (p >= 1) { animating = false; shown = target.map(function (x) { return { t: x.t, o: x.o, h: x.h, l: x.l, c: x.c }; }); }
      }
      draw(now);
      if (!container.isConnected) { destroy(); return; }
      if (animating || (!reduce && !document.hidden && shown.length)) pulseRaf = root.requestAnimationFrame(frame);
      else pulseRaf = 0;
    }
    function kick() { if (!pulseRaf && !destroyed) pulseRaf = root.requestAnimationFrame(frame); }

    function setData(candles, o) {
      var animate = !(o && o.animate === false) && !reduce;
      var next = (candles || []).map(function (c) { return { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c }; });
      var prev = {};
      shown.forEach(function (s) { prev[s.t] = s; });
      origin = next.map(function (n) {
        var p = prev[n.t];
        return p ? { o: p.o, h: p.h, l: p.l, c: p.c } : { o: n.o, h: n.o, l: n.o, c: n.o };
      });
      target = next;
      hover = -1; tip.hidden = true;
      if (!animate) { shown = next.map(function (x) { return { t: x.t, o: x.o, h: x.h, l: x.l, c: x.c }; }); animating = false; draw(); kick(); return; }
      shown = origin.map(function (f, i) { return { t: next[i].t, o: f.o, h: f.h, l: f.l, c: f.c }; });
      animStart = performance.now(); animDur = 650; animating = true;
      kick();
    }

    function pick(ev) {
      if (!lastLayout || !shown.length) return -1;
      var r = canvas.getBoundingClientRect();
      var x = ev.clientX - r.left;
      var slot = lastLayout.plotW / shown.length;
      var i = Math.floor((x - lastLayout.padL) / slot);
      return i >= 0 && i < shown.length ? i : -1;
    }
    function showTip(i, ev) {
      var k = target[i] || shown[i];
      if (!k) { tip.hidden = true; return; }
      tip.innerHTML = "";
      var h = document.createElement("div"); h.className = "cc-tip-t"; h.textContent = fmtFull(k.t); tip.appendChild(h);
      [["o", k.o], ["h", k.h], ["l", k.l], ["c", k.c]].forEach(function (p) {
        var row = document.createElement("div");
        var a = document.createElement("span"); a.textContent = labels[p[0]] + " ";
        var b = document.createElement("b"); b.textContent = fmtPrice(p[1]);
        row.appendChild(a); row.appendChild(b); tip.appendChild(row);
      });
      tip.hidden = false;
      var r = container.getBoundingClientRect();
      var px = ev.clientX - r.left;
      var tw = tip.offsetWidth;
      var left = px + 14 + tw > r.width ? px - 14 - tw : px + 14;
      tip.style.left = Math.max(4, left) + "px";
      tip.style.top = "8px";
    }
    function onMove(ev) { var i = pick(ev); hover = i; if (i < 0) tip.hidden = true; else showTip(i, ev); if (!animating) draw(); }
    function onLeave() { hover = -1; tip.hidden = true; if (!animating) draw(); }
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerdown", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointercancel", onLeave);

    var ro = null;
    if (root.ResizeObserver) { ro = new root.ResizeObserver(function () { resize(); }); ro.observe(container); }
    else root.addEventListener("resize", resize);
    function onVis() { if (!document.hidden) kick(); }
    document.addEventListener("visibilitychange", onVis);
    resize();

    function destroy() {
      destroyed = true;
      if (pulseRaf) root.cancelAnimationFrame(pulseRaf);
      if (ro) ro.disconnect(); else root.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      if (tip.parentNode) tip.parentNode.removeChild(tip);
    }

    function update(o) {
      if (!o) return;
      if (o.fmtPrice) fmtPrice = o.fmtPrice;
      if (o.fmtTick) fmtTick = o.fmtTick;
      if (o.fmtFull) fmtFull = o.fmtFull;
      if (o.labels) labels = o.labels;
      if (!animating) draw();
    }
    function state() {
      var last = shown.length ? shown[shown.length - 1] : null;
      return { count: shown.length, lastClose: last ? last.c : null, animating: animating, targetLastClose: target.length ? target[target.length - 1].c : null };
    }
    return { setData: setData, destroy: destroy, update: update, state: state, redraw: function () { draw(); } };
  }

  var api = { CandleChart: CandleChart };
  root.IZXChart = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
