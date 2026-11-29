// Extrait de artist_dashboard.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
if(!btAuth.isLogged()){window.location.href='login.html';}
var user=btAuth.getUser()||{};
if(user.role==='fan'){window.location.href='user_dashboard.html';}
document.getElementById('navbar').innerHTML=btNavbar();
document.getElementById('dash-footer').innerHTML=btFooter();
function fillUser(){
document.getElementById('sb-avatar').textContent=btInitials(user.name);
document.getElementById('sb-name').textContent=user.name||'Artiste';
document.getElementById('sb-role').textContent=(user.org_name||user.name||'')+(user.org_type?' · '+user.org_type:' · '+user.role);
document.getElementById('welcome-msg').textContent='Bonjour, '+(user.name||'').split(' ')[0]+' 👋';
}
fillUser();
btAuth.ready().then(function(u){ if(u){ user=u; fillUser(); } });   // mode cookie : profil réhydraté

function showSection(id){
  ['dash','events','create','subscribers'].forEach(function(s){
    var el=document.getElementById('sec-'+s);
    if(el)el.classList.add('hidden');
  });
  var t=document.getElementById('sec-'+id);
  if(t)t.classList.remove('hidden');
  document.querySelectorAll('.sb-link').forEach(function(l){l.classList.remove('active');});
}

// Pricing mode selon catégorie
var tierCats=['Concert','Spectacle','Sport','Fête / Soirée'];
var lastEventId = null;

function updatePricingMode(){
  var cat=document.getElementById('ce-cat').value;
  var hasTiers=tierCats.includes(cat);
  var div=document.getElementById('price-tiers');
  if(hasTiers){
    div.innerHTML='<div class="bg-yellow-50 border border-yellow-200 rounded-xl p-3 mb-4"><p class="text-xs font-bold text-yellow-800">💡 '+cat+' : définissez 1 à 3 niveaux de prix</p></div>' +
      '<div class="grid grid-cols-3 gap-3 mb-4">' +
        '<div class="form-fld"><label class="form-lbl">🟢 Accès *</label><input class="form-inp" id="p-access" type="number" placeholder="FCFA" min="0"></div>' +
        '<div class="form-fld"><label class="form-lbl">🟡 Medium</label><input class="form-inp" id="p-medium" type="number" placeholder="FCFA optionnel" min="0"></div>' +
        '<div class="form-fld"><label class="form-lbl">🔴 VIP</label><input class="form-inp" id="p-vip" type="number" placeholder="FCFA optionnel" min="0"></div>' +
      '</div>';
  } else {
    div.innerHTML='<div class="form-fld"><label class="form-lbl">Prix (FCFA) *</label><input class="form-inp" id="p-single" type="number" placeholder="ex: 5000 — 0 pour gratuit" min="0"></div>';
  }
}

function previewImg(){
  var url=document.getElementById('ce-img').value.trim();
  var prev=document.getElementById('img-preview');
  var ph=document.getElementById('img-placeholder');
  if(url){prev.classList.remove('hidden');ph.classList.add('hidden');document.getElementById('img-prev-tag').src=url;}
  else{prev.classList.add('hidden');ph.classList.remove('hidden');}
}

async function submitEvent(){
  var title=document.getElementById('ce-title').value.trim();
  var loc=document.getElementById('ce-loc').value.trim();
  var date=document.getElementById('ce-date').value;
  var time=document.getElementById('ce-time').value||'20:00';
  var seats=document.getElementById('ce-seats').value;
  var cat=document.getElementById('ce-cat').value;
  var hasTiers=tierCats.includes(cat);
  var price=0;
  if(hasTiers){
    var a=document.getElementById('p-access');
    if(!a||!a.value){btToast('Renseignez le prix Accès','error');return;}
    price=parseFloat(a.value)||0;
  } else {
    var s=document.getElementById('p-single');
    price=parseFloat(s&&s.value)||0;
  }
  if(!title||!loc||!date||!seats){btToast('Remplissez tous les champs obligatoires','error');return;}
  var btn=document.getElementById('ce-btn');
  btn.classList.add('bt-loading');btn.textContent='Publication...';

  var tierDesc='';
  if(hasTiers){
    var m=document.getElementById('p-medium');var v=document.getElementById('p-vip');
    tierDesc='\n\n🎟️ TARIFS:\n• Accès : '+price+' FCFA'+(m&&m.value?'\n• Medium : '+m.value+' FCFA':'')+(v&&v.value?'\n• VIP : '+v.value+' FCFA':'');
  }
  try{
    var d=await btApi.post('/events',{
      title:title,description:document.getElementById('ce-desc').value.trim()+tierDesc,
      location:loc,category:cat,event_date:new Date(date+'T'+time).toISOString(),
      price:price,total_seats:parseInt(seats),
      cover_image_url:document.getElementById('ce-img').value.trim()
    });
    lastEventId=d.event_id;
    btToast('🎉 Événement publié !');
    document.getElementById('share-section').classList.remove('hidden');
    btn.classList.remove('bt-loading');btn.textContent='🚀 Publier l\'événement';
    loadStats();
  }catch(e){btToast(e.message,'error');btn.classList.remove('bt-loading');btn.textContent='🚀 Publier l\'événement';}
}

function shareWhatsApp(){
  var title=document.getElementById('ce-title').value.trim();
  var loc=document.getElementById('ce-loc').value.trim();
  var msg='🎟️ *'+title+'*\n📍 '+loc+'\n\n👉 https://banguitickets.app/events/'+(lastEventId||'');
  navigator.clipboard.writeText(msg).then(function(){btToast('Message copié ! Collez dans WhatsApp 📱');});
}

function copyLink(){
  navigator.clipboard.writeText('https://banguitickets.app/events/'+(lastEventId||'')).then(function(){btToast('Lien copié !');});
}

async function loadStats(){
  try{
    var s=await btApi.get('/organizer/stats');
    document.getElementById('s-sold').textContent=s.total_sold||0;
    document.getElementById('s-events').textContent=s.total_events||0;
    var rev=s.total_revenue||0;
    document.getElementById('s-rev').textContent=rev>=1000?Math.round(rev/1000)+'.000 FCFA':rev+' FCFA';
    if(s.events&&s.events.length){
      var html=s.events.slice(0,5).map(function(e){
        return '<div class="bg-white rounded-xl p-4 flex items-center gap-3 shadow-sm border border-gray-100">' +
          '<div class="flex-1 min-w-0"><p class="font-bold text-sm truncate">'+e.title+'</p><p class="text-xs text-gray-500">'+btDate(e.event_date)+'</p></div>' +
          '<div class="text-right flex-shrink-0"><p class="font-bold text-sm text-primary">'+(e.seats_sold||0)+'/'+e.total_seats+' vendus</p>' +
          '<p class="text-xs text-gray-500">'+btPrice(e.revenue)+'</p></div></div>';
      }).join('');
      document.getElementById('ev-list').innerHTML=html;
      document.getElementById('evfull-list').innerHTML=html;
    }
    document.getElementById('sub-count').textContent='— abonné(e)s';
  }catch(e){console.log('Stats:',e.message);}
}

// Init
updatePricingMode();
loadStats();

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  copyLink: () => copyLink, previewImg: () => previewImg, shareWhatsApp: () => shareWhatsApp, showSection: () => showSection, submitEvent: () => submitEvent, updatePricingMode: () => updatePricingMode,
});
