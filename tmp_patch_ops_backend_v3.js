const fs = require('fs');
const file = 'backend/routes/ops-chat-routes.js';
let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
function read(path) { return fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n'); }
function replaceSection(startMarker, endMarker, replacement) {
  const start = text.indexOf(startMarker);
  if (start === -1) throw new Error('Start marker not found: ' + startMarker);
  const end = text.indexOf(endMarker, start);
  if (end === -1) throw new Error('End marker not found: ' + endMarker);
  text = text.slice(0, start) + replacement + text.slice(end);
}
function replaceOnce(from, to) {
  if (!text.includes(from)) throw new Error('Missing snippet: ' + from);
  text = text.replace(from, to);
}
const helperSection = read('tmp_replace_helpers.txt') + '\n    async function buildPreview(req, message, selectedCustomerId) {';
replaceSection('    function listPreviewActions(preview) {', '    async function buildPreview(req, message, selectedCustomerId) {', helperSection);
replaceOnce('        additionalActions.forEach((action) => {\n', '        const primaryClarificationReasons = Array.from(new Set(needsClarification));\n        additionalActions.forEach((action) => {\n');
replaceOnce('            onboarding,\n            needsClarification: needsClarification.length > 0,\n', '            onboarding,\n            primaryClarificationReasons,\n            needsClarification: needsClarification.length > 0,\n');
replaceOnce('        preview.handoff = buildHandoff(preview);\n        preview.directAction = buildDirectAction(preview, req);\n', '        preview.handoff = buildHandoff(preview);\n        preview.effectTargets = getActionEffectTargets(preview);\n        preview.actionPlan = buildActionPlan(preview, req);\n        preview.directAction = buildDirectAction(preview, req);\n');
const queueSection = read('tmp_replace_queued_details.txt') + '\n' + read('tmp_replace_queue_helpers.txt') + '\n    async function executeSingleAction(req, action, executionKey) {';
replaceSection('    function buildQueuedActionDetails(action, preview, linkedRequestId) {', '    async function executeSingleAction(req, action, executionKey) {', queueSection);
const executeInsertSection = read('tmp_replace_execute_response.txt') + '\n' + read('tmp_replace_insert_pending.txt') + '\n    async function loadOpsChatInbox(req, filters = {}) {';
replaceSection('    function buildExecuteResponse(preview, results) {', '    async function loadOpsChatInbox(req, filters = {}) {', executeInsertSection);
replaceSection("    app.post('/api/ops-chat/execute', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {", "    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {", read('tmp_replace_execute_endpoint.txt') + "\n    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {");
replaceSection("    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {", 'module.exports = { registerOpsChatRoutes };', read('tmp_replace_submit_endpoint.txt') + '\nmodule.exports = { registerOpsChatRoutes };');
fs.writeFileSync(file, text.replace(/\n/g, '\r\n'));
console.log('Patched ops-chat backend for partial action planning/execution.');
