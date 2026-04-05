const fs = require('fs');
const file = 'backend/routes/ops-chat-routes.js';
let text = fs.readFileSync(file, 'utf8');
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
const helperSection = fs.readFileSync('tmp_replace_helpers.txt', 'utf8') + '\n    async function buildPreview(req, message, selectedCustomerId) {';
replaceSection('    function listPreviewActions(preview) {', '    async function buildPreview(req, message, selectedCustomerId) {', helperSection);
replaceOnce('        additionalActions.forEach((action) => {\n', '        const primaryClarificationReasons = Array.from(new Set(needsClarification));\n        additionalActions.forEach((action) => {\n');
replaceOnce('            onboarding,\n            needsClarification: needsClarification.length > 0,\n', '            onboarding,\n            primaryClarificationReasons,\n            needsClarification: needsClarification.length > 0,\n');
replaceOnce('        preview.handoff = buildHandoff(preview);\n        preview.directAction = buildDirectAction(preview, req);\n', '        preview.handoff = buildHandoff(preview);\n        preview.effectTargets = getActionEffectTargets(preview);\n        preview.actionPlan = buildActionPlan(preview, req);\n        preview.directAction = buildDirectAction(preview, req);\n');
const queueSection = fs.readFileSync('tmp_replace_queued_details.txt', 'utf8') + '\n' + fs.readFileSync('tmp_replace_queue_helpers.txt', 'utf8') + '\n    async function executeSingleAction(req, action, executionKey) {';
replaceSection('    function buildQueuedActionDetails(action, preview, linkedRequestId) {', '    async function executeSingleAction(req, action, executionKey) {', queueSection);
const executeInsertSection = fs.readFileSync('tmp_replace_execute_response.txt', 'utf8') + '\n' + fs.readFileSync('tmp_replace_insert_pending.txt', 'utf8') + '\n    async function loadOpsChatInbox(req, filters = {}) {';
replaceSection('    function buildExecuteResponse(preview, results) {', '    async function loadOpsChatInbox(req, filters = {}) {', executeInsertSection);
replaceSection("    app.post('/api/ops-chat/execute', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {", "    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {", fs.readFileSync('tmp_replace_execute_endpoint.txt', 'utf8') + '\n    app.post(\'/api/ops-chat/submit\', requireRoles([\'ADMIN\', \'MARKETING\', \'DELIVERY\', \'DELIVERY_BOY\']), async (req, res) => {');
replaceSection("    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {", '    module.exports = {', fs.readFileSync('tmp_replace_submit_endpoint.txt', 'utf8') + '\n    module.exports = {');
fs.writeFileSync(file, text);
console.log('Patched ops-chat backend for partial action planning/execution.');
