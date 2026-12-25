(() => {
  "use strict";
  const form=document.getElementById('pro-form');
  const statusBox=document.getElementById('pro-status');
  const payBox=document.getElementById('pro-paybox');
  let activeOrder=null, poller=null;
  const $=id=>document.getElementById(id);
  function say(message,error=false){statusBox.hidden=false;statusBox.textContent=message;statusBox.classList.toggle('error',error);}
  function details(){
    if(!form.reportValidity()) return null;
    const data=new FormData(form);
    return {plan:document.querySelector('input[name="plan"]:checked').value,email:String(data.get('email')).trim().toLowerCase(),firstName:String(data.get('firstName')).trim(),lastName:String(data.get('lastName')).trim(),phone:String(data.get('phone')).replace(/\D/g,''),countryCode:String(data.get('countryCode')).toUpperCase()};
  }
  async function post(url,payload){
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const data=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(data.error||'Impossible de créer le paiement. Réessayez plus tard.');
    return data;
  }
  function watch(orderId){
    activeOrder=orderId; if(poller)clearInterval(poller);
    const check=async()=>{try{const r=await fetch('/api/pro/order-status?id='+encodeURIComponent(orderId),{cache:'no-store'});const d=await r.json();if(d.status==='completed'){clearInterval(poller);poller=null;payBox.classList.remove('show');say('Ton Pro IzeChange est activé. Vérifie ta boîte e-mail.');}else if(d.status==='test_completed'){clearInterval(poller);poller=null;say('Test crypto confirmé. Aucun abonnement réel n’a été activé. Passe en mode réel après validation.');}else if(d.status==='failed'||d.status==='expired'){clearInterval(poller);poller=null;say('Le paiement a échoué ou a expiré. Tu peux recommencer.',true);}}catch(_){}};
    check(); poller=setInterval(check,5000);
  }
  $('pay-chariow').addEventListener('click',async()=>{
    const d=details();if(!d)return;
    try{say('Création du paiement Chariow…');const r=await post('/api/chariow/create-payment',d);if(!r.checkout_url)throw new Error('Lien de paiement absent dans la réponse Chariow.');watch(r.order_id);window.location.href=r.checkout_url;}
    catch(e){say(e.message,true);}
  });
  $('pay-crypto').addEventListener('click',async()=>{
    const d=details();if(!d)return;
    d.network=$('pro-network').value;
    try{
      say('Création de la demande de paiement USDT…');
      const r=await post('/api/crypto/create-payment',d);
      if(!r.pay_address)throw new Error('Adresse de paiement non fournie par le prestataire.');
      $('pro-amount').textContent='Montant exact : '+r.pay_amount+' '+r.pay_currency.toUpperCase()+' ('+(r.network_label||'réseau sélectionné')+').';
      $('pro-address').textContent=r.pay_address;
      $('pro-qr').hidden=true;
      if(window.QRCode){const holder=document.createElement('div');new QRCode(holder,{text:r.pay_address,width:200,height:200});const canvas=holder.querySelector('canvas');const img=holder.querySelector('img');$('pro-qr').src=canvas?canvas.toDataURL():img?img.src:'';$('pro-qr').hidden=!$('pro-qr').src;}
      payBox.classList.add('show');say('Demande créée. Effectue le paiement exact sur le réseau choisi. La confirmation sera automatique.');watch(r.order_id);
    }catch(e){say(e.message,true);}
  });
  $('copy-address').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('pro-address').textContent);say('Adresse copiée.');}catch(_){say('Copie impossible : sélectionne et copie l’adresse.',true);}});
})();
