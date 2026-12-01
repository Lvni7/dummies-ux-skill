const $ = (s) => document.querySelector(s);
const store = (() => { try { return localStorage; } catch { return null; } })();

// P5 : menu mobile
$('#menu').addEventListener('click', () => $('#nav').classList.toggle('open'));

// P4 : bandeau cookies, mémorisé
if (store?.getItem('cookies') === '1') $('#cookies').hidden = true;
$('#accept').addEventListener('click', () => { $('#cookies').hidden = true; try { store?.setItem('cookies', '1'); } catch {} });

// P8 : bandeau promo 2 s après load, accueil seulement
if (document.body.classList.contains('home')) {
  addEventListener('load', () => setTimeout(() => {
    const p = document.createElement('div');
    p.className = 'promo';
    p.textContent = 'Offre de printemps : contrôle gratuit de vos pneus ce mois-ci !';
    $('main').prepend(p);
  }, 2000));
}

// P10 : le téléphone doit faire exactement 10 chiffres, sans espace
$('#contact')?.addEventListener('submit', (e) => {
  const ok = /^\d{10}$/.test($('#phone').value);
  $('#phone-err').textContent = ok ? '' : 'Erreur 0x3F';
  if (!ok) e.preventDefault();
});
