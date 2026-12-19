(function () {
  "use strict";
  var button = document.getElementById("install-app-btn");
  if (!button) return;
  var deferredPrompt = null;
  var installed = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (installed) {
    button.textContent = "Application installée";
    button.disabled = true;
    return;
  }
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
    button.textContent = "Installer";
  });
  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    button.textContent = "Application installée";
    button.disabled = true;
  });
  button.addEventListener("click", async function () {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch (e) { /* choix annulé */ }
      deferredPrompt = null;
      return;
    }
    var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    var message = isIOS
      ? "Pour installer IZECHANGE : touchez Partager dans Safari, puis « Sur l’écran d’accueil »."
      : "Pour installer IZECHANGE : ouvrez le menu ⋮ de votre navigateur, puis choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».";
    window.alert(message);
  });
  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("/service-worker.js").catch(function () { /* PWA non disponible sur cet hébergement */ }); });
  }
})();
