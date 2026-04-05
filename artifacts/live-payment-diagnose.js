const API_KEY = 'AIzaSyD2SM7FQbklP8SP6XZ19Yc8g2a4lAvHgqs';
const ORIGIN = 'https://earlybird-df5af.web.app';
const REFERER = ORIGIN + '/';
const BASE = 'https://earlybird-api-687935982247.us-central1.run.app';
const CUSTOMER_ID = 'IMP26C0005';
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const marker = 'codexdiag-live-' + stamp;
const cleanupIds = [];

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const error = new Error(typeof data === 'string' ? data : JSON.stringify(data));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

(async () => {
  let headers = null;
  try {
    const auth = await requestJson('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, referer: REFERER },
      body: JSON.stringify({ email: 'admin@earlybird.com', password: 'EarlyBird@2026', returnSecureToken: true })
    });
    headers = { authorization: 'Bearer ' + auth.idToken, origin: ORIGIN, referer: REFERER, 'content-type': 'application/json' };

    const chatBody = { message: 'Payment update collected Rs 1 cash from ' + CUSTOMER_ID + ' ' + marker + ' 8985753679', selectedCustomerId: CUSTOMER_ID };
    const chatSubmit = await requestJson(BASE + '/api/ops-chat/submit', { method: 'POST', headers, body: JSON.stringify(chatBody) });
    cleanupIds.push(String(chatSubmit.requestId));

    const pending = await requestJson(BASE + '/api/requests/pending?status=PENDING&type=PAYMENT_UPDATE&limit=50', { headers });
    const rows = Array.isArray(pending) ? pending : (pending && Array.isArray(pending.requests) ? pending.requests : []);
    const matched = rows.find((row) => String(row.requestId) === String(chatSubmit.requestId)) || null;

    console.log(JSON.stringify({
      requestId: chatSubmit.requestId,
      pendingCount: rows.length,
      matched,
      firstFive: rows.slice(0, 5).map((row) => ({ requestId: row.requestId, customerId: row.customerId, note: row.note, type: row.type, status: row.status }))
    }, null, 2));
  } catch (error) {
    console.error('DIAG_ERROR=' + JSON.stringify({ message: error.message, status: error.status || null, data: error.data || null }, null, 2));
    process.exitCode = 1;
  } finally {
    if (headers) {
      for (const requestId of cleanupIds) {
        try {
          await requestJson(BASE + '/api/requests/' + encodeURIComponent(requestId) + '/reject', {
            method: 'PUT',
            headers,
            body: JSON.stringify({ reason: 'Codex live diag cleanup' })
          });
        } catch {}
      }
    }
  }
})();