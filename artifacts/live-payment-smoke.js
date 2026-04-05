const API_KEY = 'AIzaSyD2SM7FQbklP8SP6XZ19Yc8g2a4lAvHgqs';
const ORIGIN = 'https://earlybird-df5af.web.app';
const REFERER = ORIGIN + '/';
const BASE = 'https://earlybird-api-687935982247.us-central1.run.app';
const CUSTOMER_ID = 'IMP26C0005';
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const chatMarker = 'codexsmokechat-live-' + stamp;
const reportMarker = 'codexsmokereport-live-' + stamp;
const cleanupIds = [];
const cleanupResults = [];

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
    const auth = await requestJson(
      'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, referer: REFERER },
        body: JSON.stringify({ email: 'admin@earlybird.com', password: 'EarlyBird@2026', returnSecureToken: true })
      }
    );
    if (!auth.idToken) throw new Error('Admin login did not return idToken');

    headers = {
      authorization: 'Bearer ' + auth.idToken,
      origin: ORIGIN,
      referer: REFERER,
      'content-type': 'application/json'
    };

    const health = await requestJson(BASE + '/api/health');
    const customers = await requestJson(BASE + '/api/customers?search=' + encodeURIComponent(CUSTOMER_ID) + '&limit=5', { headers });
    const customerRow = Array.isArray(customers) ? customers[0] : (customers && Array.isArray(customers.rows) ? customers.rows[0] : (customers && Array.isArray(customers.items) ? customers.items[0] : null));
    if (!customerRow) throw new Error('Customer ' + CUSTOMER_ID + ' not found in live search');

    const chatBody = { message: 'Payment update collected Rs 1 cash from ' + CUSTOMER_ID + ' ' + chatMarker + ' 8985753679', selectedCustomerId: CUSTOMER_ID };
    const chatPreview = await requestJson(BASE + '/api/ops-chat/preview', { method: 'POST', headers, body: JSON.stringify(chatBody) });
    if (chatPreview.intent !== 'PAYMENT_UPDATE') throw new Error('Unexpected chat intent: ' + chatPreview.intent);
    if (chatPreview.needsClarification) throw new Error('Chat preview still needs clarification: ' + (chatPreview.clarificationReasons || []).join('; '));
    if (!chatPreview.selectedCustomer || chatPreview.selectedCustomer.customerId !== CUSTOMER_ID) {
      throw new Error('Chat preview selected wrong customer: ' + JSON.stringify(chatPreview.selectedCustomer || null));
    }

    const chatSubmit = await requestJson(BASE + '/api/ops-chat/submit', { method: 'POST', headers, body: JSON.stringify(chatBody) });
    if (!chatSubmit.requestId) throw new Error('Chat submit did not return requestId');
    cleanupIds.push(String(chatSubmit.requestId));

    const pendingChat = await requestJson(
      BASE + '/api/requests/pending?status=PENDING&type=PAYMENT_UPDATE&customerId=' + encodeURIComponent(CUSTOMER_ID),
      { headers }
    );
    const pendingChatRows = Array.isArray(pendingChat) ? pendingChat : [];
    const chatQueueRow = pendingChatRows.find((row) => String(row.requestId) === String(chatSubmit.requestId));
    if (!chatQueueRow) throw new Error('Chat request ' + chatSubmit.requestId + ' not found in pending confirmations');

    const reportBody = {
      customerId: CUSTOMER_ID,
      type: 'PAYMENT_UPDATE',
      note: reportMarker,
      details: {
        payment: { amount: 1, method: 'CASH', paymentDate: new Date().toISOString().slice(0, 10), notes: reportMarker },
        customerId: CUSTOMER_ID,
        source: 'GRID_LIVE_SMOKE'
      },
      meta: { customerId: CUSTOMER_ID, source: 'CODEX_LIVE_SMOKE' }
    };
    const reportRequest = await requestJson(BASE + '/api/delivery/raise-request', { method: 'POST', headers, body: JSON.stringify(reportBody) });
    if (!reportRequest.requestId) throw new Error('Report payment request did not return requestId');
    cleanupIds.push(String(reportRequest.requestId));

    const pendingReport = await requestJson(
      BASE + '/api/requests/pending?status=PENDING&type=PAYMENT_UPDATE&customerId=' + encodeURIComponent(CUSTOMER_ID),
      { headers }
    );
    const pendingReportRows = Array.isArray(pendingReport) ? pendingReport : [];
    const reportQueueRow = pendingReportRows.find((row) => String(row.requestId) === String(reportRequest.requestId));
    if (!reportQueueRow) throw new Error('Report payment request ' + reportRequest.requestId + ' not found in pending confirmations');

    console.log(JSON.stringify({
      health,
      customerId: CUSTOMER_ID,
      customerName: customerRow.name,
      chatPreviewIntent: chatPreview.intent,
      chatPreviewNeedsClarification: !!chatPreview.needsClarification,
      chatPreviewSelectedCustomerId: chatPreview.selectedCustomer.customerId,
      chatRequestId: chatSubmit.requestId,
      chatQueueCustomerId: chatQueueRow.customerId,
      reportRequestId: reportRequest.requestId,
      reportQueueCustomerId: reportQueueRow.customerId
    }, null, 2));
  } catch (error) {
    console.error('SMOKE_ERROR=' + JSON.stringify({ message: error.message, status: error.status || null, data: error.data || null }, null, 2));
    process.exitCode = 1;
  } finally {
    if (headers) {
      for (const requestId of cleanupIds) {
        try {
          const reject = await requestJson(BASE + '/api/requests/' + encodeURIComponent(requestId) + '/reject', {
            method: 'PUT',
            headers,
            body: JSON.stringify({ reason: 'Codex live smoke cleanup' })
          });
          cleanupResults.push({ requestId, rejected: !!(reject && reject.success) });
        } catch (error) {
          cleanupResults.push({ requestId, rejected: false, error: error.message });
        }
      }
    }
    if (cleanupResults.length) {
      console.log('CLEANUP=' + JSON.stringify(cleanupResults));
    }
  }
})();