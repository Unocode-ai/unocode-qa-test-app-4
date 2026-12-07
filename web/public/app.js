const $ = (id) => document.getElementById(id);
const money = (n) => `$${Number(n).toFixed(2)}`;
const STATUS_LABEL = { created: 'Created', picked_up: 'Picked up', in_transit: 'In transit', delivered: 'Delivered', cancelled: 'Cancelled' };
let token = sessionStorage.getItem('token');

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
  });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') showSignin();
  if (!res.ok) throw Object.assign(new Error(body.error ?? 'request_failed'), { status: res.status });
  return body;
}

function showSignin() {
  token = null;
  sessionStorage.removeItem('token');
  $('signin-view').hidden = false;
  $('app-view').hidden = true;
  $('signout').hidden = true;
}

function showApp() {
  $('signin-view').hidden = true;
  $('app-view').hidden = false;
  $('signout').hidden = false;
  load();
  loadSummary();
}

// the counts per status above the list
async function loadSummary() {
  const { total, byStatus } = await api('/shipments/stats').catch(() => ({ total: 0, byStatus: {} }));
  const item = (label, key, n) => `<li><span>${label}</span> <b data-status="${key}">${n ?? 0}</b></li>`;
  $('summary').innerHTML = item('Total', 'total', total) + Object.entries(STATUS_LABEL).map(([k, label]) => item(label, k, byStatus[k])).join('');
}

async function load() {
  const status = $('status-filter').value;
  const { shipments } = await api(`/shipments?page=1&limit=50${status ? `&status=${status}` : ''}`).catch(() => ({ shipments: [] }));
  $('rows').innerHTML = '';
  $('empty').hidden = shipments.length > 0;
  for (const s of shipments) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${s.reference}</td><td>${s.recipient}</td><td>${s.zone}</td><td>${s.weightKg} kg</td><td>${money(s.price)}</td><td><span class="badge">${STATUS_LABEL[s.status]}</span></td>`;
    const td = document.createElement('td');
    if (s.status === 'created') {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Cancel';
      b.setAttribute('aria-label', `Cancel ${s.reference}`);
      b.addEventListener('click', async () => {
        try {
          await api(`/shipments/${s.id}/cancel`, { method: 'POST' });
          $('list-message').textContent = `${s.reference} cancelled`;
          load();
        } catch (err) {
          $('list-message').textContent = `Could not cancel ${s.reference}: ${err.message}`;
        }
      });
      td.append(b);
    }
    tr.append(td);
    $('rows').append(tr);
  }
}

$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: $('email').value, password: $('password').value }) });
    token = r.token;
    sessionStorage.setItem('token', token);
    $('signin-error').hidden = true;
    showApp();
  } catch {
    $('signin-error').textContent = 'Email or password is incorrect';
    $('signin-error').hidden = false;
  }
});

$('book-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { shipment } = await api('/shipments', {
      method: 'POST',
      body: JSON.stringify({ reference: $('reference').value, recipient: $('recipient').value, zone: $('zone').value, weightKg: Number($('weight').value), express: $('express').checked }),
    });
    $('book-message').textContent = `Booked ${shipment.reference} for ${money(shipment.price)}`;
    e.target.reset();
    load();
  } catch (err) {
    $('book-message').textContent = `Could not book: ${err.message}`;
  }
});

// a banner on every deployment that isn't production
api('/meta')
  .then(({ environment }) => {
    if (environment && environment !== 'production') {
      const b = $('env-banner');
      b.textContent = `${environment[0].toUpperCase()}${environment.slice(1)} environment`;
      b.hidden = false;
    }
  })
  .catch(() => {});

$('status-filter').addEventListener('change', load);
$('signout').addEventListener('click', showSignin);
if (token) showApp();
