'use strict';

function registerOpsChatRoutes({
    app,
    db,
    requireRoles,
    getScopedAreaIds,
    billingService,
    outboxService,
    subscriptionService,
    defaultTenantId = 'CITY_DEFAULT',
    internalActionService
}) {
    if (!app || !db || !internalActionService) {
        throw new Error('registerOpsChatRoutes requires app/db/internalActionService');
    }

    function compactText(value) {
        return String(value || '').replace(/\s+/g, ' ').trim();
    }

    function escapeLike(value) {
        return String(value || '').replace(/[\\%_]/g, '\\$&');
    }

    function escapeRegex(value) {
        return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function toDigits(value) {
        return String(value || '').replace(/\D+/g, '');
    }

    function extractLikelyMobileDigits(value) {
        const raw = String(value || '');
        const explicit = raw.match(/\b\d{10}\b/);
        if (explicit) return explicit[0];
        const digits = toDigits(raw);
        if (digits.length === 10) return digits;
        return '';
    }

    function toIsoDate(date) {
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')
        ].join('-');
    }

    function parseIsoDate(value) {
        const raw = compactText(value);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
        const [year, month, day] = raw.split('-').map(Number);
        const parsed = new Date(year, month - 1, day);
        if (Number.isNaN(parsed.getTime())) return null;
        if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
        return parsed;
    }

    function addDays(date, delta) {
        const base = date instanceof Date
            ? new Date(date.getFullYear(), date.getMonth(), date.getDate())
            : parseIsoDate(date);
        if (!base) return null;
        base.setDate(base.getDate() + Number(delta || 0));
        return base;
    }

    function normalizeDateInput(raw, now) {
        const text = compactText(raw).toLowerCase();
        if (!text) return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
        const slash = text.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
        if (slash) {
            const day = Number(slash[1]);
            const month = Number(slash[2]);
            const year = slash[3] ? Number(String(slash[3]).length === 2 ? ('20' + slash[3]) : slash[3]) : now.getFullYear();
            const candidate = new Date(year, month - 1, day);
            if (candidate.getFullYear() === year && candidate.getMonth() === month - 1 && candidate.getDate() === day) {
                return toIsoDate(candidate);
            }
        }
        return '';
    }

    function normalizeSearchText(value) {
        return String(value || '')
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .replace(/[\s-]+/g, ' ')
            .trim();
    }

    function buildTokenSet(value) {
        return new Set(normalizeSearchText(value).split(' ').filter(Boolean));
    }

    const CHAT_STOP_WORDS = new Set([
        'a', 'an', 'and', 'also', 'for', 'from', 'to', 'of', 'the', 'is', 'was', 'were', 'in', 'on', 'at', 'via',
        'payment', 'paid', 'collection', 'collected', 'amount', 'amt', 'rs', 'inr', 'rupees', 'rupee',
        'cash', 'upi', 'bank', 'phonepe', 'paytm', 'gpay', 'google', 'pay', 'neft', 'rtgs', 'imps',
        'order', 'ordered', 'booking', 'booked', 'book', 'send', 'sent',
        'need', 'needs', 'needed', 'want', 'wants', 'please', 'customer', 'service',
        'start', 'starting', 'resume', 'restart', 'continue',
        'stop', 'stopped', 'pause', 'paused', 'hold', 'skip', 'no',
        'add', 'added', 'extra', 'more', 'increase', 'less', 'reduce', 'minus', 'qty', 'quantity', 'change',
        'today', 'tomorrow', 'yesterday', 'month', 'dated', 'date', 'litre', 'litres', 'liter', 'liters', 'ltr', 'lt', 'l',
        'kg', 'kgs', 'packet', 'packets', 'pack', 'packs', 'pkt', 'pkts',
        'day', 'days', 'daily', 'delivery', 'deliver', 'milk'
    ]);

    function buildCompactTokens(value) {
        return normalizeSearchText(value)
            .split(' ')
            .filter((token) => token && token.length >= 2 && !CHAT_STOP_WORDS.has(token));
    }

    function scoreTokenOverlap(queryTokens, targetValue) {
        const target = buildTokenSet(targetValue);
        if (!Array.isArray(queryTokens) || !queryTokens.length || !target.size) return 0;
        let overlap = 0;
        queryTokens.forEach((token) => {
            if (target.has(token)) {
                overlap += 1;
                return;
            }
            for (const targetToken of target) {
                if (targetToken.startsWith(token) || token.startsWith(targetToken)) {
                    overlap += 0.6;
                    break;
                }
            }
        });
        return overlap;
    }

    function pushMatchReason(reasons, label) {
        if (!label || !Array.isArray(reasons)) return;
        if (!reasons.includes(label)) reasons.push(label);
    }

    function parseDurationDays(message) {
        const text = compactText(message).toLowerCase();
        if (!text) return 0;
        if (/\b(couple|few)\s*(days?)?\b/.test(text)) return 2;
        const dayMatch = text.match(/\b(\d+)\s*(?:day|days)\b/);
        if (dayMatch) return Number(dayMatch[1]) || 0;
        const weekMatch = text.match(/\b(\d+)\s*weeks?\b/);
        if (weekMatch) return (Number(weekMatch[1]) || 0) * 7;
        if (/\bweek\b/.test(text)) return 7;
        if (/\bmonth\b/.test(text)) return 30;
        return 0;
    }

    function parseQuantity(message) {
        const text = compactText(message).toLowerCase();
        if (!text) return null;
        const plusHalf = text.match(/\b(\d+)\s*(?:and|&)\s*half\b/);
        if (plusHalf) return Number(plusHalf[1]) + 0.5;
        if (/\bhalf\b/.test(text)) return 0.5;
        const fraction = text.match(/\b(\d+)\s*\/\s*(\d+)\b/);
        if (fraction) {
            const left = Number(fraction[1]);
            const right = Number(fraction[2]);
            if (right > 0) return Number((left / right).toFixed(2));
        }
        const unit = text.match(/\b(\d+(?:\.\d+)?)\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)\b/i);
        if (unit) return Number(unit[1]);
        const labelled = text.match(/\b(?:qty|quantity|qnty)\s*[:\-]?\s*(\d+(?:\.\d+)?)\b/i);
        if (labelled) return Number(labelled[1]);
        if (!/\b(milk|trial|sample|qty|quantity|daily|litre|litres|liter|liters|ltr|lt|packet|packets|pack|packs|pkt|pkts|order|ordered|book|send|need|extra|more|add|reduce|less)\b/.test(text)) {
            return null;
        }
        const bareMatches = Array.from(text.matchAll(/\b(\d+(?:\.\d+)?)\b/g));
        for (const match of bareMatches) {
            const token = String(match[1] || '');
            if (token.length >= 8) continue;
            const value = Number(token);
            if (!Number.isFinite(value) || value <= 0 || value > 20) continue;
            return value;
        }
        return null;
    }

    function normalizePaymentMethod(value) {
        const text = compactText(value).toUpperCase();
        if (!text) return 'CASH';
        if (text.includes('UPI') || text.includes('PHONEPE') || text.includes('PAYTM') || text.includes('GPAY') || text.includes('GOOGLE PAY')) return 'UPI';
        if (text.includes('BANK') || text.includes('NEFT') || text.includes('RTGS') || text.includes('IMPS')) return 'BANK';
        if (text.includes('CASH') || text.includes('COD')) return 'CASH';
        return text;
    }

    function parsePaymentAmount(message) {
        const text = compactText(message);
        if (!text) return null;
        const patterns = [
            /\b(?:amount|amt|rs|inr|rupees?)\s*[:\-]?\s*(\d+(?:\.\d+)?)\b/i,
            /\b(?:payment|paid|received|collected)\s*(?:of\s*)?(?:rs\.?\s*|inr\s*|rupees?\s*)?(\d+(?:\.\d+)?)\b/i,
            /\b(\d+(?:\.\d+)?)\s*(?:rs|inr|rupees?)\b/i
        ];
        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match) {
                const amount = Number(match[1]);
                if (Number.isFinite(amount) && amount > 0) return amount;
            }
        }
        return null;
    }

    function parsePaymentMethod(message) {
        const text = compactText(message);
        if (!text) return 'CASH';
        const match = text.match(/\b(upi|phonepe|paytm|gpay|google pay|cash|bank|neft|rtgs|imps|cod)\b/i);
        return normalizePaymentMethod(match ? match[1] : 'CASH');
    }

    function parsePaymentMonth(message, now) {
        const text = compactText(message).toLowerCase();
        if (!text) return '';
        const isoMonth = text.match(/\b(20\d{2}-\d{2})\b/);
        if (isoMonth) return isoMonth[1];
        const monthMatch = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/);
        if (monthMatch) {
            const monthMap = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
            const key = monthMatch[1].slice(0, 3);
            return `${monthMatch[2]}-${monthMap[key] || String(now.getMonth() + 1).padStart(2, '0')}`;
        }
        return '';
    }

    function parsePaymentDate(message, now) {
        const text = compactText(message);
        if (!text) return toIsoDate(now);
        const anchored = text.match(/\b(?:on|date|dated|paid on|received on|collected on)\s+([^,.;]+)/i);
        if (anchored) {
            return parseExplicitDateToken(anchored[1], now, { allowOrdinal: true }) || parseRelativeDate(anchored[1], now) || findStandaloneExplicitDate(anchored[1], now) || toIsoDate(now);
        }
        return findStandaloneExplicitDate(text, now) || parseRelativeDate(text, now) || toIsoDate(now);
    }

    function parseRelativeDate(message, now) {
        const text = compactText(message).toLowerCase();
        if (!text) return '';
        const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (/\bday after tomorrow\b/.test(text)) return toIsoDate(addDays(base, 2));
        if (/\btomorrow\b/.test(text)) return toIsoDate(addDays(base, 1));
        if (/\btoday\b/.test(text) || /\bimmediate\b/.test(text)) return toIsoDate(base);
        return '';
    }

    function parseExplicitDateToken(token, now, options = {}) {
        const text = compactText(token || '').toLowerCase();
        if (!text) return '';
        const explicit = normalizeDateInput(text, now);
        if (explicit) return explicit;
        const embeddedExplicit = findStandaloneExplicitDate(text, now);
        if (embeddedExplicit) return embeddedExplicit;
        if (options && options.allowOrdinal) {
            const ordinal = text.match(/\b([0-3]?\d)(?:st|nd|rd|th)?\b/);
            if (ordinal) {
                const day = Number(ordinal[1]);
                if (day >= 1 && day <= 31) {
                    const candidate = new Date(now.getFullYear(), now.getMonth(), day);
                    if (candidate.getDate() === day) return toIsoDate(candidate);
                }
            }
        }
        return '';
    }

    function findStandaloneExplicitDate(text, now) {
        const raw = compactText(text || '');
        if (!raw) return '';
        const isoMatch = raw.match(/\b20\d{2}-\d{2}-\d{2}\b/);
        if (isoMatch) return normalizeDateInput(isoMatch[0], now);
        const slashMatch = raw.match(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/);
        if (slashMatch) return normalizeDateInput(slashMatch[0], now);
        return '';
    }

    function extractOptionalStartDate(message, now) {
        const text = compactText(message);
        if (!text) return '';
        const anchored = text.match(/\b(?:from|starting|start(?:ing)?(?: on)?|resume(?: on)?|pause(?: from| on)?|stop(?: from| on)?|on)\s+([^,.;]+)/i);
        if (anchored) {
            return parseExplicitDateToken(anchored[1], now, { allowOrdinal: true })
                || parseRelativeDate(anchored[1], now)
                || findStandaloneExplicitDate(anchored[1], now);
        }
        return parseRelativeDate(text, now) || findStandaloneExplicitDate(text, now);
    }

    function extractStartDate(message, now) {
        return extractOptionalStartDate(message, now) || toIsoDate(now);
    }

    function extractEndDate(message, now) {
        const text = compactText(message);
        const anchored = text.match(/\b(?:to|till|until|upto|up to|end(?:ing)?(?: on)?)\s+([^,.;]+)/i);
        if (!anchored) return '';
        return parseExplicitDateToken(anchored[1], now, { allowOrdinal: true })
            || parseRelativeDate(anchored[1], now)
            || findStandaloneExplicitDate(anchored[1], now);
    }

    const CUSTOMER_UPDATE_FIELD_LABEL_PATTERN = '(?:mobile(?:\\s+number)?|phone(?:\\s+number)?|contact(?:\\s+number)?|new\\s+number|address|sub\\s*area|landmark|area|location|email|name)';

    function trimFieldTail(value) {
        const text = compactText(value);
        if (!text) return '';
        const nextField = text.match(new RegExp(`\\s+(?:and\\s+)?${CUSTOMER_UPDATE_FIELD_LABEL_PATTERN}\\b`, 'i'));
        if (!nextField) return text;
        return compactText(text.slice(0, nextField.index));
    }

    function normalizeFieldValue(value) {
        return compactText(value)
            .replace(/^(?:to|as|is|=|:|-|->)\\s*/i, '')
            .replace(/^(?:changed?|updated?|corrected?|modified?|new)\\s*/i, '')
            .trim();
    }

    function extractLabeledValue(message, labels) {
        const text = compactText(message);
        if (!text) return '';
        const labelPattern = Array.isArray(labels) ? labels.join('|') : String(labels || '');
        if (!labelPattern) return '';
        const keyedPattern = new RegExp(`\\b(?:${labelPattern})\\b\\s*(?:for|of)\\s+.+?\\s+(?:to|as|is|=|:|-|->)\\s*(.+)$`, 'i');
        const keyedMatch = text.match(keyedPattern);
        if (keyedMatch) return normalizeFieldValue(trimFieldTail(keyedMatch[1]));
        const directPattern = new RegExp(`\\b(?:${labelPattern})\\b\\s*(?:change(?:d)?|update(?:d)?|correct(?:ed)?|modify(?:ied)?|new)?\\s*(?:to|as|is|=|:|-|->)?\\s*(.+)$`, 'i');
        const directMatch = text.match(directPattern);
        if (!directMatch) return '';
        return normalizeFieldValue(trimFieldTail(directMatch[1]));
    }

    function extractEmailValue(message) {
        const labelled = extractLabeledValue(message, ['email']);
        const labelledMatch = labelled.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i);
        if (labelledMatch) return String(labelledMatch[0] || '').toLowerCase();
        const anyMatch = compactText(message).match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i);
        return anyMatch ? String(anyMatch[0] || '').toLowerCase() : '';
    }

    function extractCustomerUpdateMobile(message) {
        const text = compactText(message);
        if (!text) return '';
        const directMatch = text.match(/\b(?:mobile(?:\s+number)?|phone(?:\s+number)?|contact(?:\s+number)?|new\s+number)\b\s*(?:change(?:d)?|update(?:d)?|correct(?:ed)?|new)?\s*(?:to|as|is|=|:|-|->)?\s*(\d{10})\b/i);
        if (directMatch) return directMatch[1];
        const reverseMatch = text.match(/\b(\d{10})\b\s*(?:is\s+)?(?:the\s+)?(?:new\s+)?(?:mobile(?:\s+number)?|phone(?:\s+number)?|contact(?:\s+number)?|number)\b/i);
        return reverseMatch ? reverseMatch[1] : '';
    }

    function extractLocationCoordinates(message) {
        const text = String(message || '');
        const match = text.match(/([-+]?\d{1,2}\.\d{3,})\s*,\s*([-+]?\d{1,3}\.\d{3,})/);
        if (!match) return null;
        const lat = Number(match[1]);
        const lng = Number(match[2]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
        return { lat, lng };
    }

    function extractCustomerUpdateTargetText(message) {
        const text = compactText(message);
        if (!text) return '';
        const beforeFieldMatch = text.match(new RegExp(`^(.*?)\\b${CUSTOMER_UPDATE_FIELD_LABEL_PATTERN}\\b`, 'i'));
        if (beforeFieldMatch) {
            const candidate = compactText(beforeFieldMatch[1]).replace(/\b(?:change|update|correct|modify|set|customer|details?|profile|info|for|of|the)\b/gi, ' ');
            const normalized = compactText(candidate);
            if (normalized) return normalized;
        }
        const actionFirstMatch = text.match(new RegExp(`\\b(?:change|update|correct|modify|set)\\s+(.+?)\\s+${CUSTOMER_UPDATE_FIELD_LABEL_PATTERN}\\b`, 'i'));
        if (actionFirstMatch) return compactText(actionFirstMatch[1]);
        const fieldOfMatch = text.match(new RegExp(`\\b${CUSTOMER_UPDATE_FIELD_LABEL_PATTERN}\\b\\s*(?:for|of)\\s+(.+?)\\s+(?:to|as|is|=|:|-|->)`, 'i'));
        if (fieldOfMatch) return compactText(fieldOfMatch[1]);
        return '';
    }

    function hasStrictQuantityIntent(text) {
        if (!text) return false;
        if (/\b(qty|quantity|qnty)\b/.test(text)) return parseQuantity(text) !== null;
        if (/\b(add|increase|extra|more|reduce|less|minus)\b/.test(text)) return parseQuantity(text) !== null;
        if (/\b(need|needs|required|require)\b/.test(text)) {
            if (/\b(\d+(?:\.\d+)?)\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)\b/i.test(text)) return true;
            if (/\bhalf\b/.test(text) || /\b\d+\s*\/\s*\d+\b/.test(text)) return true;
        }
        return false;
    }

    function hasStrictShiftIntent(text) {
        if (!text) return false;
        return /\b(morning|evening)\b/.test(text)
            && /\bshift\b/.test(text)
            && /\b(change|switch|move|set|convert|to)\b/.test(text);
    }

    function hasStrictResumeIntent(text) {
        if (!text) return false;
        if (/\b(resume|restart|continue)\b/.test(text)) return true;
        return /\bstart\b/.test(text)
            && /\b(today|tomorrow|from|on|again|service|subscription|delivery)\b/.test(text)
            && !/\b(customer|trial|new|onboard|register)\b/.test(text);
    }

    function hasStrictPauseIntent(text) {
        if (!text) return false;
        return /\b(pause|hold|no milk|no delivery|skip)\b/.test(text);
    }

    function hasStrictProductReplaceIntent(text) {
        if (!text) return false;
        if (/\breplace\b/.test(text) && /\bwith\b/.test(text)) return true;
        return /\b(switch|change)\b/.test(text)
            && /\b(with|to)\b/.test(text)
            && /\b(product|subscription|service)\b/.test(text);
    }

    function hasImplicitDatedQuantityShorthand(text) {
        if (!text) return false;
        if (parseQuantity(text) === null) return false;
        if (!/\b(today|tomorrow|day after tomorrow|20\d{2}-\d{2}-\d{2})\b/.test(text)) return false;
        return !/\b(paid|payment|order|ordered|book|booking|send|change|update|correct|modify|set|trial|sample|new customer|onboard|register customer|pause|hold|skip|resume|restart|continue|stop|delete|remove|restore|reactivate|replace|shift|schedule|qty|quantity|need|needs|required|require|add|increase|extra|more|reduce|less|minus)\b/.test(text);
    }
    const ACTION_RULES = [
        {
            id: 'payment_update',
            intent: 'PAYMENT_UPDATE',
            label: 'Record Payment',
            confidence: 0.97,
            keywords: ['paid', 'payment', 'collected', 'cash', 'upi'],
            summary: 'Use when a message says money was paid or collected.',
            directExecution: 'ADMIN and MARKETING can record the payment immediately.',
            handoffAction: 'payment',
            test: (text) => (/\b(payment|paid|collection|collected)\b/.test(text))
                && ((/\b(amount|amt|rs|inr|rupees?|upi|cash|bank|phonepe|paytm|gpay|google pay|neft|rtgs|imps)\b/.test(text))
                    || /\b\d+(?:\.\d+)?\b/.test(text))
        },
        {
            id: 'order_update',
            intent: 'ORDER_UPDATE',
            label: 'Update One-Time Order',
            confidence: 0.94,
            keywords: ['cancel order', 'change order', 'confirm order', 'deliver order'],
            summary: 'Use when a one-time order should be changed, cancelled, or moved to another status.',
            directExecution: 'ADMIN and MARKETING can update the one-time order immediately.',
            handoffAction: 'customer-detail',
            test: (text) => /\border\b/.test(text) && /\b(cancel|cancelled|canceled|edit|change|update|modify|confirm|confirmed|packed|dispatch|dispatched|deliver|delivered|pending|status)\b/.test(text)
        },
        {
            id: 'order_create',
            intent: 'ORDER_CREATE',
            label: 'Create Order',
            confidence: 0.93,
            keywords: ['order', 'ordered', 'book', 'send'],
            summary: 'Use when the customer is placing a product order.',
            directExecution: 'ADMIN and MARKETING can create the order immediately.',
            handoffAction: 'customer-detail',
            test: (text) => /\b(order|ordered|booking|booked|book|send)\b/.test(text)
        },
        {
            id: 'customer_update',
            intent: 'CUSTOMER_UPDATE',
            label: 'Update Customer Details',
            confidence: 0.91,
            keywords: ['mobile change', 'address change', 'area change', 'location update'],
            summary: 'Use when customer address, mobile, area, landmark, or profile info should change.',
            directExecution: 'ADMIN and MARKETING can update the customer profile immediately.',
            handoffAction: 'customer-detail-edit',
            test: (text) => /\b(change|update|correct|modify|set)\b/.test(text)
                && /\b(mobile(?: number)?|phone(?: number)?|contact(?: number)?|address|sub\s*area|landmark|area|location|email|name)\b/.test(text)
        },
        {
            id: 'trial_onboard',
            intent: 'TRIAL_ONBOARD',
            label: 'Create Trial Customer',
            confidence: 0.95,
            keywords: ['trial', 'sample', 'add customer'],
            summary: 'Use when a new customer trial or sample should start.',
            directExecution: 'Open add-customer flow and then add subscription.',
            handoffAction: 'new-customer',
            test: (text) => /\b(trial|trail|taril|sample)\b/.test(text) && /\b(add|new|customer|start|onboard)\b/.test(text)
        },
        {
            id: 'onboard_customer',
            intent: 'ONBOARD_CUSTOMER',
            label: 'Onboard Customer',
            confidence: 0.93,
            keywords: ['new customer', 'onboard', 'register customer'],
            summary: 'Use when a new regular customer should be created.',
            directExecution: 'Open add-customer flow and then add subscription.',
            handoffAction: 'new-customer',
            test: (text) => /\b(add customer|new customer|onboard|register customer)\b/.test(text)
        },
        {
            id: 'add_product',
            intent: 'ADD_PRODUCT',
            label: 'Add Product / Subscription',
            confidence: 0.9,
            keywords: ['add product', 'new product'],
            summary: 'Use when an existing customer wants another product subscription.',
            directExecution: 'Open add-subscription for the matched customer.',
            handoffAction: 'add-subscription',
            test: (text) => /\b(add product|new product)\b/.test(text)
        },
        {
            id: 'delete_subscription',
            intent: 'DELETE_SUBSCRIPTION',
            label: 'Delete Subscription',
            confidence: 0.91,
            keywords: ['delete subscription', 'remove product', 'cancel product'],
            summary: 'Use when an old subscription should be deleted or removed.',
            directExecution: 'ADMIN and MARKETING can delete the matched subscription immediately.',
            handoffAction: 'calendar',
            test: (text) => /\b(delete|remove)\b/.test(text) && /\b(subscription|product|service)\b/.test(text)
        },
        {
            id: 'restore_subscription',
            intent: 'RESTORE_SUBSCRIPTION',
            label: 'Restore Subscription',
            confidence: 0.9,
            keywords: ['restore subscription', 'reactivate product'],
            summary: 'Use when a deleted subscription should be restored.',
            directExecution: 'ADMIN and MARKETING can restore the matched deleted subscription immediately.',
            handoffAction: 'calendar',
            test: (text) => /\b(restore|reactivate|re-enable|reopen)\b/.test(text) && /\b(subscription|product|service)\b/.test(text)
        },
        {
            id: 'product_replace',
            intent: 'PRODUCT_REPLACE',
            label: 'Replace Product',
            confidence: 0.9,
            keywords: ['replace product', 'switch to'],
            summary: 'Use when one existing subscription product should be replaced with another.',
            directExecution: 'ADMIN and MARKETING can replace the product on the matched subscription immediately.',
            handoffAction: 'calendar',
            test: (text) => hasStrictProductReplaceIntent(text)
        },
        {
            id: 'shift_change',
            intent: 'SHIFT_CHANGE',
            label: 'Change Shift',
            confidence: 0.89,
            keywords: ['morning shift', 'evening shift'],
            summary: 'Use when a subscription should move between morning and evening shift.',
            directExecution: 'ADMIN and MARKETING can change the shift immediately.',
            handoffAction: 'calendar',
            test: (text) => hasStrictShiftIntent(text)
        },
        {
            id: 'mode_change',
            intent: 'MODE_CHANGE',
            label: 'Change Subscription Mode',
            confidence: 0.9,
            keywords: ['regular', 'irregular', 'day by day', 'weekdays'],
            summary: 'Use when a subscription should move between regular, irregular, weekdays, or day-by-day schedule types.',
            directExecution: 'ADMIN and MARKETING can change the schedule mode immediately.',
            handoffAction: 'calendar',
            test: (text) => /\b(regular|irregular|day by day|day-by-day|weekdays?|daily|one time|one-time|custom)\b/.test(text)
                && /\b(change|switch|convert|make|set)\b/.test(text)
        },
        {
            id: 'day_by_day',
            intent: 'DAY_BY_DAY',
            label: 'Day By Day Schedule',
            confidence: 0.92,
            keywords: ['day by day', 'alternate day', 'schedule'],
            summary: 'Use when message gives a day-wise quantity schedule.',
            directExecution: 'Open the subscription calendar for review.',
            handoffAction: 'calendar',
            test: (text) => /\b(day by day|day-by-day|alternate day|schedule)\b/.test(text) && parseDayByDaySchedule(text, toIsoDate(new Date())).length > 0
        },
        {
            id: 'start',
            intent: 'START',
            label: 'Resume Subscription',
            confidence: 0.9,
            keywords: ['resume', 'start', 'continue', 'restart'],
            summary: 'Use when paused service should start again.',
            directExecution: 'Open customer calendar/detail to resume service.',
            handoffAction: 'calendar',
            test: (text) => hasStrictResumeIntent(text)
        },
        {
            id: 'stop',
            intent: 'STOP',
            label: 'Stop Subscription',
            confidence: 0.95,
            keywords: ['stop permanently', 'cancel service', 'disconnect'],
            summary: 'Use when a customer wants service to stop permanently.',
            directExecution: 'Open customer calendar/detail to stop service.',
            handoffAction: 'calendar',
            test: (text) => /\b(stop permanently|permanent stop|cancel service|disconnect)\b/.test(text)
        },
        {
            id: 'skip_day',
            intent: 'SKIP_DAY',
            label: 'Skip One Day',
            confidence: 0.9,
            keywords: ['skip tomorrow', 'no milk tomorrow'],
            summary: 'Use when only one delivery day should be skipped.',
            directExecution: 'ADMIN and MARKETING can add a one-day skip immediately.',
            handoffAction: 'calendar',
            test: (text) => /\b(skip|no milk|no delivery)\b/.test(text)
                && (/\btoday\b|\btomorrow\b|\bday after tomorrow\b|\b20\d{2}-\d{2}-\d{2}\b|\b1 day\b|\bsingle day\b/.test(text))
        },
        {
            id: 'pause',
            intent: 'PAUSE',
            label: 'Pause Subscription',
            confidence: 0.9,
            keywords: ['pause', 'hold', 'no milk', 'skip'],
            summary: 'Use when service is paused for one or more days.',
            directExecution: 'Open customer calendar/detail to pause service.',
            handoffAction: 'calendar',
            test: (text) => hasStrictPauseIntent(text)
        },
        {
            id: 'qty_change',
            intent: 'QTY_CHANGE',
            label: 'Quantity Change',
            confidence: 0.86,
            keywords: ['extra', 'more', 'less', 'reduce', 'increase', 'qty'],
            summary: 'Use when a customer wants more or less quantity.',
            directExecution: 'Open customer calendar/detail to change quantity.',
            handoffAction: 'calendar',
            test: (text) => hasStrictQuantityIntent(text)
        }
    ];
    function getActionRule(ruleIdOrIntent) {
        const key = String(ruleIdOrIntent || '').trim().toUpperCase();
        return ACTION_RULES.find((rule) => rule.id.toUpperCase() === key || rule.intent === key) || null;
    }

    function getActionRulesCatalog() {
        return ACTION_RULES.map((rule) => ({
            id: rule.id,
            intent: rule.intent,
            label: rule.label,
            confidence: rule.confidence,
            keywords: rule.keywords.slice(),
            summary: rule.summary,
            directExecution: rule.directExecution,
            handoffAction: rule.handoffAction
        }));
    }

    function detectIntent(message) {
        const text = compactText(message).toLowerCase();
        if (!text) return { intent: 'UNKNOWN', confidence: 0, ruleId: 'unknown', label: 'Unknown Action', mode: 'SET' };
        for (const rule of ACTION_RULES) {
            if (!rule.test(text)) continue;
            const mode = rule.intent === 'QTY_CHANGE'
                ? (/\b(reduce|less|minus)\b/.test(text) ? 'REDUCE' : (/\b(add|increase|extra|more)\b/.test(text) ? 'INCREASE' : 'SET'))
                : 'SET';
            return {
                intent: rule.intent,
                confidence: Number(rule.confidence || 0),
                ruleId: rule.id,
                label: rule.label,
                mode
            };
        }
        return { intent: 'UNKNOWN', confidence: 0.2, ruleId: 'unknown', label: 'Unknown Action', mode: 'SET' };
    }

    function detectAdditionalSignals(message, primaryIntent) {
        const text = compactText(message).toLowerCase();
        if (!text) return { payment: false, qty: false, qtyMode: 'SET' };
        const hasPayment = /\b(payment|paid|collection|collected)\b/.test(text)
            && (/\b(amount|amt|rs|inr|rupees?|upi|cash|bank|phonepe|paytm|gpay|google pay|neft|rtgs|imps)\b/.test(text) || /\b\d+(?:\.\d+)?\b/.test(text));
        let qtyMode = 'SET';
        let hasQty = false;
        if (/\b(reduce|less|minus)\b/.test(text)) {
            hasQty = true;
            qtyMode = 'REDUCE';
        } else if (/\b(add|increase|extra|more)\b/.test(text)) {
            hasQty = true;
            qtyMode = 'INCREASE';
        } else if (/\b(qty|quantity|change|need)\b/.test(text) && parseQuantity(text) !== null) {
            hasQty = true;
            qtyMode = 'SET';
        }
        return {
            payment: hasPayment && primaryIntent !== 'PAYMENT_UPDATE',
            qty: hasQty && primaryIntent !== 'QTY_CHANGE',
            qtyMode
        };
    }

    function extractCustomerTargetFromForPhrase(message) {
        const text = compactText(message);
        if (!text) return '';
        const match = text.match(/\bfor\s+(.+?)(?=\s+\d+(?:\.\d+)?\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)\b|\s+\b(?:today|tomorrow|day after tomorrow|from|on|starting|start)\b|$)/i);
        if (!match) return '';
        return compactText(String(match[1] || '').replace(/\bcustomer\b/gi, ' '));
    }

    function extractTargetPhrase(message, intent) {
        const text = compactText(message);
        if (!text) return '';
        if (intent === 'QTY_CHANGE') {
            const forTarget = extractCustomerTargetFromForPhrase(text);
            if (forTarget) return forTarget;
        }
        const intentPattern = intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD'
            ? /\b(?:add customer|new customer|onboard|register customer|trial customer|trial)\b/i
            : (intent === 'QTY_CHANGE'
                ? /\b(?:need|needs|required|require|order(?:ed|ing)?|book(?:ed|ing)?|send|stop permanently|permanent stop|cancel service|disconnect|stop|pause|hold|no milk|skip|resume|start|continue|restart|add product|new product|add|increase|extra|more|reduce|less|minus|qty|quantity|change)\b/i
                : /\b(?:order(?:ed|ing)?|book(?:ed|ing)?|send|stop permanently|permanent stop|cancel service|disconnect|stop|pause|hold|no milk|skip|resume|start|continue|restart|add product|new product|add|increase|extra|more|reduce|less|minus|qty|quantity|change)\b/i);
        const parts = text.split(intentPattern);
        if (intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD') {
            return compactText(parts.slice(1).join(' ') || text);
        }
        return compactText(parts[0] || text);
    }

    function parseDayByDaySchedule(message, startDate) {
        const text = compactText(message);
        const matches = text.match(/\b\d+(?:\.\d+)?\b/g) || [];
        if (!/\b(day by day|day-by-day|alternate day|schedule)\b/i.test(text) || matches.length < 2) return [];
        const base = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || '')) ? parseIsoDate(startDate) : new Date();
        return matches.slice(0, 14).map((value, index) => ({
            date: toIsoDate(addDays(base, index)),
            qty: Number(value)
        })).filter((row) => row.date && Number.isFinite(row.qty));
    }

    async function loadScopedCustomers(req) {
        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').trim().toLowerCase();
        const scopedAreaIds = getScopedAreaIds(req);
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) return [];
        const conditions = [];
        const values = [];
        if (Array.isArray(scopedAreaIds)) {
            conditions.push(`c.area_id IN (${scopedAreaIds.join(',')})`);
        }
        if ((role === 'DELIVERY' || role === 'DELIVERY_BOY') && actorEmail) {
            conditions.push("lower(COALESCE(du.email, '')) = ?");
            values.push(actorEmail);
        }
        if (role === 'MARKETING' && actorEmail) {
            conditions.push("lower(COALESCE(c.marketing_by, '')) = ?");
            values.push(actorEmail);
        }
        const whereClause = conditions.length ? ('WHERE ' + conditions.join(' AND ')) : '';
        const rows = await db.allAsync(`
            SELECT
                c.id as "customerPk",
                c.customer_id as "customerId",
                c.name,
                c.mobile,
                c.address,
                COALESCE(a.area_id, '') as "areaId",
                COALESCE(a.name, a.area_id, '') as "areaName",
                COALESCE(c.sub_area, '') as "subArea",
                lower(COALESCE(c.marketing_by, '')) as "marketingBy",
                lower(COALESCE(du.email, '')) as "deliveryUserId",
                COUNT(s.id) as "subscriptionCount"
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            LEFT JOIN subscriptions s ON s.customer_id = c.id AND upper(COALESCE(s.status, 'ACTIVE')) NOT IN ('DELETED','INACTIVE')
            ${whereClause}
            GROUP BY c.id, c.customer_id, c.name, c.mobile, c.address, a.area_id, a.name, c.sub_area, c.marketing_by, du.email
            ORDER BY c.name ASC, c.customer_id ASC
        `, values);
        return Array.isArray(rows) ? rows : [];
    }


    async function loadExactScopedCustomer(req, customerId) {
        const requestedCustomerId = String(customerId || '').trim();
        if (!requestedCustomerId) return null;
        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').trim().toLowerCase();
        const scopedAreaIds = getScopedAreaIds(req);
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) return null;
        const conditions = ['c.customer_id = ?'];
        const values = [requestedCustomerId];
        if (Array.isArray(scopedAreaIds)) {
            conditions.push(`c.area_id IN (${scopedAreaIds.join(',')})`);
        }
        if ((role === 'DELIVERY' || role === 'DELIVERY_BOY') && actorEmail) {
            conditions.push("lower(COALESCE(du.email, '')) = ?");
            values.push(actorEmail);
        }
        if (role === 'MARKETING' && actorEmail) {
            conditions.push("lower(COALESCE(c.marketing_by, '')) = ?");
            values.push(actorEmail);
        }
        const row = await db.getAsync(`
            SELECT
                c.id as "customerPk",
                c.customer_id as "customerId",
                c.name,
                c.mobile,
                c.address,
                COALESCE(a.area_id, '') as "areaId",
                COALESCE(a.name, a.area_id, '') as "areaName",
                COALESCE(c.sub_area, '') as "subArea",
                lower(COALESCE(c.marketing_by, '')) as "marketingBy",
                lower(COALESCE(du.email, '')) as "deliveryUserId",
                (SELECT COUNT(s.id) FROM subscriptions s WHERE s.customer_id = c.id AND upper(COALESCE(s.status, 'ACTIVE')) NOT IN ('DELETED','INACTIVE')) as "subscriptionCount"
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE ${conditions.join(' AND ')}
            LIMIT 1
        `, values);
        if (!row) return null;
        return {
            customerPk: row.customerPk,
            customerId: row.customerId,
            name: row.name,
            mobile: row.mobile,
            address: row.address,
            areaId: row.areaId,
            areaName: row.areaName,
            subArea: row.subArea,
            marketingBy: row.marketingBy,
            deliveryUserId: row.deliveryUserId,
            subscriptionCount: row.subscriptionCount,
            score: 999,
            matchReasons: ['customerId exact']
        };
    }
    async function loadScopedSubscriptions(req, customerId, options = {}) {
        const selectedCustomerId = String(customerId || '').trim();
        if (!selectedCustomerId) return [];
        const scopedAreaIds = getScopedAreaIds(req);
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) return [];
        const includeDeleted = Boolean(options && options.includeDeleted);
        const values = [selectedCustomerId];
        let sql = `
            SELECT
                s.id as "subPk",
                s.sub_id as "subId",
                c.customer_id as "customerId",
                p.product_id as "productId",
                COALESCE(p.name, p.product_id, '') as "productName",
                COALESCE(s.default_qty, 0) as "defaultQty",
                upper(COALESCE(s.schedule_type, 'DAILY')) as "scheduleType",
                upper(COALESCE(s.status, 'ACTIVE')) as "status",
                COALESCE(s.shift, 'MORNING') as shift,
                COALESCE(CAST(s.start_date AS TEXT), '') as "startDate"
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE c.customer_id = ?
        `;
        if (!includeDeleted) {
            sql += " AND upper(COALESCE(s.status, 'ACTIVE')) NOT IN ('DELETED', 'INACTIVE')";
        }
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length) {
            sql += ' AND c.area_id IN (' + scopedAreaIds.join(',') + ')';
        }
        sql += " ORDER BY CASE upper(COALESCE(s.status, 'ACTIVE')) WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'STOPPED' THEN 2 WHEN 'DELETED' THEN 3 ELSE 4 END, s.id ASC";
        const rows = await db.allAsync(sql, values);
        return Array.isArray(rows) ? rows.map((row) => ({
            subPk: Number(row.subPk || 0),
            subId: row.subId,
            customerId: row.customerId,
            productId: row.productId || '',
            productName: row.productName || '',
            defaultQty: Number(row.defaultQty || 0),
            scheduleType: row.scheduleType || 'DAILY',
            status: row.status || 'ACTIVE',
            shift: row.shift || 'MORNING',
            startDate: row.startDate || ''
        })) : [];
    }

    async function loadScopedOrders(req, customerId, orderId = '') {
        const scopedAreaIds = getScopedAreaIds(req);
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) return [];
        const conditions = [];
        const values = [];
        if (customerId) {
            conditions.push('c.customer_id = ?');
            values.push(String(customerId));
        }
        if (orderId) {
            conditions.push('po.order_id = ?');
            values.push(String(orderId));
        }
        if (!conditions.length) return [];
        let sql = `
            SELECT
                po.order_id as "orderId",
                upper(COALESCE(po.status, 'PENDING')) as status,
                po.payload_json as "payloadJson",
                po.created_at as "createdAt",
                c.customer_id as "customerId",
                c.name as "customerName"
            FROM portal_orders po
            JOIN customers c ON po.customer_id = c.id
            WHERE (${conditions.join(' OR ')})
        `;
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length) {
            sql += ' AND c.area_id IN (' + scopedAreaIds.join(',') + ')';
        }
        sql += ' ORDER BY datetime(po.created_at) DESC, po.id DESC LIMIT 15';
        const rows = await db.allAsync(sql, values);
        return Array.isArray(rows) ? rows.map((row) => {
            let payload = {};
            try { payload = row.payloadJson ? JSON.parse(row.payloadJson) : {}; } catch (_error) { payload = {}; }
            return {
                orderId: String(row.orderId || ''),
                status: String(row.status || 'PENDING').toUpperCase(),
                payload,
                createdAt: row.createdAt || '',
                customerId: String(row.customerId || payload.customerId || ''),
                customerName: String(row.customerName || ''),
                items: Array.isArray(payload.items) ? payload.items : []
            };
        }) : [];
    }

    async function loadExactScopedOrder(req, orderId) {
        const rows = await loadScopedOrders(req, '', orderId);
        return rows.find((row) => String(row.orderId || '').toUpperCase() === String(orderId || '').toUpperCase()) || null;
    }

    function resolveOrderSelection(orderId, orders) {
        const rows = Array.isArray(orders) ? orders.filter((row) => row && row.orderId) : [];
        const normalizedOrderId = compactText(orderId).toUpperCase();
        if (!rows.length) return { selected: null, candidates: [], reason: 'No one-time order found for the customer.', ambiguous: false };
        if (normalizedOrderId) {
            const exact = rows.find((row) => String(row.orderId || '').toUpperCase() === normalizedOrderId) || null;
            if (exact) return { selected: exact, candidates: rows, reason: '', ambiguous: false };
            return { selected: null, candidates: rows, reason: 'Specified order ID was not found in scope.', ambiguous: false };
        }
        const activeish = rows.filter((row) => !['CANCELLED', 'DELIVERED'].includes(String(row.status || '').toUpperCase()));
        if (activeish.length >= 1) return { selected: activeish[0], candidates: rows, reason: '', ambiguous: false };
        if (rows.length === 1) return { selected: rows[0], candidates: rows, reason: '', ambiguous: false };
        return { selected: rows[0], candidates: rows, reason: '', ambiguous: false };
    }
    function resolveSubscriptionSelection(intent, subscriptions, productMatch) {
        const rows = Array.isArray(subscriptions) ? subscriptions.filter((row) => row && row.subId) : [];
        if (!rows.length) {
            return { selected: null, candidates: [], reason: 'No subscription found for the matched customer.', ambiguous: false };
        }
        const normalizedIntent = String(intent || '').toUpperCase();
        const productId = compactText(productMatch && productMatch.productId).toUpperCase();
        if (productId) {
            const matching = rows.filter((row) => compactText(row.productId).toUpperCase() === productId);
            if (matching.length === 1) return { selected: matching[0], candidates: matching, reason: '', ambiguous: false };
            if (matching.length > 1) return { selected: null, candidates: matching, reason: 'Multiple subscriptions matched the same product. Choose the correct customer module view.', ambiguous: true };
            if (!['ADD_PRODUCT', 'RESTORE_SUBSCRIPTION'].includes(normalizedIntent)) {
                return { selected: null, candidates: rows, reason: 'No matching subscription was found for the product in the message.', ambiguous: false };
            }
        }
        if (normalizedIntent === 'RESTORE_SUBSCRIPTION') {
            const deleted = rows.filter((row) => ['DELETED', 'INACTIVE'].includes(String(row.status || '').toUpperCase()));
            if (deleted.length === 1) return { selected: deleted[0], candidates: deleted, reason: '', ambiguous: false };
            if (deleted.length > 1) return { selected: null, candidates: deleted, reason: 'Multiple deleted subscriptions found. Mention the product name to restore the right one.', ambiguous: true };
        }
        if (normalizedIntent === 'START') {
            const paused = rows.filter((row) => String(row.status || '').toUpperCase() === 'PAUSED');
            if (paused.length === 1) return { selected: paused[0], candidates: paused, reason: '', ambiguous: false };
        }
        const activeish = rows.filter((row) => !['STOPPED', 'DELETED', 'INACTIVE'].includes(String(row.status || '').toUpperCase()));
        if (activeish.length === 1) return { selected: activeish[0], candidates: activeish, reason: '', ambiguous: false };
        if (rows.length === 1) return { selected: rows[0], candidates: rows, reason: '', ambiguous: false };
        return {
            selected: null,
            candidates: rows,
            reason: 'Multiple subscriptions found. Mention the product name to identify the correct subscription.',
            ambiguous: true
        };
    }

    function extractImplicitSubscriptionHint(rawText, selectedCustomer) {
        let text = compactText(rawText);
        if (!text) return "";
        const removable = [
            selectedCustomer && selectedCustomer.customerId,
            selectedCustomer && selectedCustomer.name,
            selectedCustomer && selectedCustomer.mobile,
            selectedCustomer && selectedCustomer.areaId,
            selectedCustomer && selectedCustomer.areaName,
            selectedCustomer && selectedCustomer.subArea
        ].map((value) => compactText(value)).filter(Boolean);
        removable.forEach((value) => {
            text = text.replace(new RegExp(escapeRegex(value), "ig"), " ");
        });
        text = text
            .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, " ")
            .replace(/\b(today|tomorrow|day after tomorrow|from|on|starting|start|for|the|customer|delivery|deliver|service|subscription|please|urgent|immediate|daily)\b/gi, " ")
            .replace(/\b\d+(?:\.\d+)?\b/g, " ")
            .replace(/\b(l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)\b/gi, " ");
        return compactText(text);
    }

    function resolveImplicitQuantityShorthandSelection(rawText, selectedCustomer, subscriptions, productMatch) {
        const rows = (Array.isArray(subscriptions) ? subscriptions : [])
            .filter((row) => row && row.subId)
            .filter((row) => !["STOPPED", "DELETED", "INACTIVE"].includes(String(row.status || "").toUpperCase()));
        if (!rows.length) {
            return {
                selected: null,
                candidates: [],
                reason: 'No matching active subscription was found for the customer. Use "order" for a one-time order or "add product" for a new subscription.',
                ambiguous: false
            };
        }
        if (productMatch && productMatch.productId) return resolveSubscriptionSelection("QTY_CHANGE", rows, productMatch);
        const hint = extractImplicitSubscriptionHint(rawText, selectedCustomer);
        if (!hint) {
            if (rows.length === 1) return { selected: rows[0], candidates: rows, reason: "", ambiguous: false };
            return {
                selected: null,
                candidates: rows,
                reason: "Multiple active subscriptions found. Mention the product name, for example cow milk or buffalo milk.",
                ambiguous: true
            };
        }
        const scored = rows.map((row) => ({
            row,
            score: Math.max(
                scoreProductMatch(hint, row.productName || ""),
                scoreProductMatch(hint, row.productId || "")
            )
        })).filter((row) => row.score >= 40).sort((a, b) => b.score - a.score || String(a.row.productName || "").localeCompare(String(b.row.productName || "")));
        if (scored.length === 1) return { selected: scored[0].row, candidates: rows, reason: "", ambiguous: false };
        if (scored.length > 1) {
            const lead = Number(scored[0] && scored[0].score || 0);
            const second = Number(scored[1] && scored[1].score || 0);
            if (lead >= second + 15) return { selected: scored[0].row, candidates: rows, reason: "", ambiguous: false };
            return {
                selected: null,
                candidates: scored.map((item) => item.row),
                reason: "Multiple active subscriptions match this product. Mention the exact product name, for example cow milk or buffalo milk.",
                ambiguous: true
            };
        }
        return {
            selected: null,
            candidates: rows,
            reason: 'No matching active subscription was found for the product in the message. Use "order" for a one-time order or "add product" for a new subscription.',
            ambiguous: false
        };
    }
    function enumerateDateRange(startDate, endDate) {
        const startObj = parseIsoDate(startDate);
        const endObj = parseIsoDate(endDate || startDate);
        if (!startObj || !endObj || startObj > endObj) return [];
        const dates = [];
        for (let day = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate()); day <= endObj; day = addDays(day, 1)) {
            dates.push(toIsoDate(day));
        }
        return dates;
    }

    function buildCustomerCandidate(row, searchText, mobileDigits) {
        const normalizedSearch = normalizeSearchText(searchText);
        const tokens = buildCompactTokens(searchText);
        const compactSearch = normalizedSearch.replace(/\s+/g, '');
        const customerId = compactText(row.customerId).toLowerCase();
        const compactCustomerId = normalizeSearchText(row.customerId).replace(/\s+/g, '');
        const name = compactText(row.name).toLowerCase();
        const subArea = compactText(row.subArea).toLowerCase();
        const areaName = compactText(row.areaName).toLowerCase();
        const areaId = compactText(row.areaId).toLowerCase();
        const address = compactText(row.address).toLowerCase();
        const rowDigits = toDigits(row.mobile);
        let score = 0;
        const reasons = [];

        if (mobileDigits) {
            if (rowDigits && rowDigits === mobileDigits) {
                score += 170;
                pushMatchReason(reasons, 'mobile exact');
            } else if (rowDigits && rowDigits.endsWith(mobileDigits)) {
                score += 130;
                pushMatchReason(reasons, 'mobile suffix');
            }
        }

        if (compactSearch) {
            if (compactCustomerId && compactCustomerId === compactSearch) {
                score += 190;
                pushMatchReason(reasons, 'customerId exact');
            } else if (compactCustomerId && compactSearch.length >= 2 && compactCustomerId.includes(compactSearch)) {
                score += 110;
                pushMatchReason(reasons, 'customerId match');
            }
            if (name && normalizedSearch && name === normalizedSearch) {
                score += 130;
                pushMatchReason(reasons, 'name exact');
            } else if (name && normalizedSearch && name.startsWith(normalizedSearch)) {
                score += 105;
                pushMatchReason(reasons, 'name prefix');
            } else if (name && normalizedSearch && name.includes(normalizedSearch)) {
                score += 80;
                pushMatchReason(reasons, 'name contains');
            }
            if (subArea && normalizedSearch && subArea === normalizedSearch) {
                score += 95;
                pushMatchReason(reasons, 'sub-area exact');
            }
            if (areaName && normalizedSearch && areaName === normalizedSearch) {
                score += 80;
                pushMatchReason(reasons, 'area exact');
            }
            if (address && normalizedSearch && address.includes(normalizedSearch)) {
                score += 70;
                pushMatchReason(reasons, 'address match');
            }
        }

        tokens.forEach((token) => {
            const compactToken = normalizeSearchText(token).replace(/\s+/g, '');
            if (!compactToken) return;
            if (compactCustomerId && compactCustomerId === compactToken) {
                score += 170;
                pushMatchReason(reasons, 'customerId exact');
                return;
            }
            if (compactCustomerId && compactCustomerId.includes(compactToken)) {
                score += 60;
                pushMatchReason(reasons, 'customerId token');
            }
            if (name === token) {
                score += 120;
                pushMatchReason(reasons, 'name exact');
            } else if (name.startsWith(token)) {
                score += 70;
                pushMatchReason(reasons, 'name prefix');
            } else if (name.includes(token)) {
                score += 42;
                pushMatchReason(reasons, 'name token');
            }
            if (subArea === token) {
                score += 58;
                pushMatchReason(reasons, 'sub-area exact');
            } else if (subArea.includes(token)) {
                score += 32;
                pushMatchReason(reasons, 'sub-area token');
            }
            if (areaName === token || areaId === token) {
                score += 44;
                pushMatchReason(reasons, 'area exact');
            } else if (areaName.includes(token) || areaId.includes(token) || address.includes(token)) {
                score += 20;
                pushMatchReason(reasons, 'area/address token');
            }
        });

        const nameOverlap = scoreTokenOverlap(tokens, name);
        const areaOverlap = scoreTokenOverlap(tokens, `${subArea} ${areaName} ${areaId} ${address}`);
        if (nameOverlap > 0) {
            score += Math.round(nameOverlap * 18);
            pushMatchReason(reasons, 'name overlap');
        }
        if (areaOverlap > 0) {
            score += Math.round(areaOverlap * 10);
            pushMatchReason(reasons, 'location overlap');
        }
        if (Number(row.subscriptionCount || 0) > 0) score += 5;

        return {
            customerPk: row.customerPk,
            customerId: row.customerId,
            name: row.name,
            mobile: row.mobile,
            areaId: row.areaId,
            areaName: row.areaName,
            subArea: row.subArea,
            marketingBy: row.marketingBy,
            deliveryUserId: row.deliveryUserId,
            score,
            matchReasons: reasons.slice(0, 4)
        };
    }

    async function loadAreasAndProducts() {
        const [areas, products] = await Promise.all([
            db.allAsync(`SELECT area_id as "areaId", COALESCE(name, area_id, '') as "areaName" FROM areas ORDER BY name ASC, area_id ASC`),
            db.allAsync(`SELECT product_id as "productId", COALESCE(name, product_id, '') as "productName", COALESCE(unit, '') as unit, COALESCE(price, 0) as price FROM products ORDER BY name ASC, product_id ASC`)
        ]);
        return {
            areas: Array.isArray(areas) ? areas : [],
            products: Array.isArray(products) ? products : []
        };
    }

    function extractKnownEntity(text, rows, keys) {
        const lower = compactText(text).toLowerCase();
        return rows.find((row) => keys.some((key) => compactText(row[key]).toLowerCase() && lower.includes(compactText(row[key]).toLowerCase()))) || null;
    }

    function buildCustomerUpdateFieldSummary(customerUpdate) {
        const fields = customerUpdate && Array.isArray(customerUpdate.fields) ? customerUpdate.fields : [];
        return fields.length ? fields.join(', ') : 'details';
    }

    function parseCustomerUpdate(message, areas) {
        const rawText = compactText(message);
        const update = { fields: [] };
        if (!rawText) return update;
        const mobile = extractCustomerUpdateMobile(rawText);
        if (mobile) {
            update.mobile = mobile;
            update.fields.push('mobile');
        }
        const email = extractEmailValue(rawText);
        if (email) {
            update.email = email;
            update.fields.push('email');
        }
        const name = extractLabeledValue(rawText, ['name']);
        if (name) {
            update.name = name;
            update.fields.push('name');
        }
        const address = extractLabeledValue(rawText, ['address']);
        if (address) {
            update.address = address;
            update.fields.push('address');
        }
        const subArea = extractLabeledValue(rawText, ['sub\\s*area', 'landmark']);
        if (subArea) {
            update.subArea = subArea;
            update.fields.push('subArea');
        }
        const locationValue = extractLabeledValue(rawText, ['location']);
        if (locationValue) {
            if (!update.subArea) update.subArea = locationValue;
            if (!update.address) update.address = locationValue;
            update.fields.push('location');
        }
        const areaText = extractLabeledValue(rawText, ['area']);
        const areaMatch = areaText ? extractKnownEntity(areaText, Array.isArray(areas) ? areas : [], ['areaId', 'areaName']) : null;
        if (areaMatch) {
            update.areaId = areaMatch.areaId;
            update.areaName = areaMatch.areaName;
            update.fields.push('area');
        }
        const coords = extractLocationCoordinates(rawText);
        if (coords) {
            update.lat = coords.lat;
            update.lng = coords.lng;
            update.fields.push('coordinates');
        }
        update.fields = Array.from(new Set(update.fields));
        return update;
    }

    function sanitizeProductHint(value) {
        return compactText(String(value || '')
            .replace(/\b\d{10}\b/g, ' ')
            .replace(/\b(?:trial|sample|new|customer|onboard|register|address|area|sub\s*area|landmark|location|mobile|phone|contact|number|email|from|on|today|tomorrow|starting|start|morning|evening|qty|quantity|need|needs|want|wants|required|require|take|takes|taking|daily|regular|service|subscription)\b/gi, ' ')
            .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, ' ')
            .replace(/\b\d+(?:\.\d+)?\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)?\b/gi, ' '));
    }

    function extractProductHint(message) {
        const text = compactText(message);
        if (!text) return '';
        const patterns = [
            /\b(?:need|needs|want|wants|required|require|take|takes|taking|order(?:ed|ing)?|book(?:ed|ing)?|send|add product|new product)\s+(.+?)(?=\s+\d+(?:\.\d+)?\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)?\b|\s+\b(?:today|tomorrow|from|on|starting|start|morning|evening)\b|$)/i,
            /\b(?:new customer|trial customer|customer|address|area|sub\s*area|landmark|location)\b[\s\S]*?\b([a-z][a-z0-9\s-]+?)\s+\d+(?:\.\d+)?\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)\b/i,
            /\b([a-z][a-z0-9\s-]+?)\s+\d+(?:\.\d+)?\s*(?:l|lt|ltr|litre|litres|liter|liters|kg|kgs|packet|packets|pack|packs|pkt|pkts)\b/i
        ];
        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (!match) continue;
            const hint = sanitizeProductHint(match[1]);
            if (hint) return hint;
        }
        return '';
    }

    function scoreResolvedProductList(message, products) {
        const rows = Array.isArray(products) ? products : [];
        const hint = extractProductHint(message);
        if (!hint || !rows.length) return [];
        return rows.map((product) => {
            const score = Math.max(
                scoreProductMatch(hint, product.productName || product.name || ''),
                scoreProductMatch(hint, product.productId || '')
            );
            return {
                productId: product.productId,
                productName: product.productName || product.name || product.productId,
                unit: product.unit || '',
                price: Number(product.price || 0),
                score
            };
        }).filter((row) => row.score > 0)
            .sort((a, b) => b.score - a.score || String(a.productName || '').localeCompare(String(b.productName || '')));
    }

    function resolveBestProductMatch(message, products, options = {}) {
        const rows = Array.isArray(products) ? products : [];
        if (!rows.length) return null;
        const exact = extractKnownEntity(message, rows, ['productId', 'productName']);
        if (exact) return exact;
        const scored = scoreResolvedProductList(message, rows);
        const best = scored[0] || null;
        const second = scored[1] || null;
        const minScore = Number(options.minScore || 60);
        const minGap = Number(options.minGap || 15);
        if (!best || best.score < minScore) return null;
        if (second && second.score >= minScore && best.score < second.score + minGap) return null;
        return {
            productId: best.productId,
            productName: best.productName,
            unit: best.unit,
            price: best.price
        };
    }

    function extractOnboardingName(rawText, targetText) {
        const source = compactText(targetText || rawText);
        if (!source) return '';
        const leading = source.match(/^(.+?)(?=\s+\d{10}\b|\s+\b(?:address|area|sub\s*area|landmark|location|mobile|phone|contact|email|from|on|today|tomorrow|starting|start|need|needs|want|wants|required|require|take|takes|taking|qty|quantity|morning|evening)\b|$)/i);
        const candidate = compactText(String(leading ? leading[1] : source)
            .replace(/\b(?:trial|sample|new|customer|onboard|register)\b/gi, ' ')
            .replace(/\b\d{10}\b/g, ' '));
        return candidate.split(/\s+/).slice(0, 4).join(' ');
    }

    function buildOnboardingDetails(rawText, targetText, mobileDigits, areaMatch, productMatch, quantity, startDate, intent, now) {
        const locationValue = extractLabeledValue(rawText, ['location']);
        const coords = extractLocationCoordinates(rawText);
        return {
            name: extractOnboardingName(rawText, targetText),
            mobile: mobileDigits ? mobileDigits.slice(-10) : '',
            areaId: areaMatch ? areaMatch.areaId : '',
            areaName: areaMatch ? areaMatch.areaName : '',
            productId: productMatch ? productMatch.productId : '',
            productName: productMatch ? productMatch.productName : '',
            shift: /\bevening\b/i.test(rawText) ? 'EVENING' : 'MORNING',
            qty: quantity,
            startDate: startDate || toIsoDate(now),
            scheduleType: intent === 'TRIAL_ONBOARD' ? 'DAILY' : (/\bday by day|day-by-day\b/i.test(rawText) ? 'DAY_BY_DAY' : 'DAILY'),
            customerType: intent === 'TRIAL_ONBOARD' ? 'TRIAL' : 'REGULAR',
            address: extractLabeledValue(rawText, ['address']) || (!areaMatch && locationValue ? locationValue : ''),
            subArea: extractLabeledValue(rawText, ['sub\\s*area', 'landmark']) || (areaMatch && locationValue ? locationValue : ''),
            email: extractEmailValue(rawText),
            lat: coords ? coords.lat : null,
            lng: coords ? coords.lng : null
        };
    }

    function extractPaymentTargetText(message) {
        const raw = compactText(message);
        if (!raw) return '';
        const splitMatch = raw.match(/\b(?:and|also|plus|then)\b\s+(.+)$/i);
        const splitTail = splitMatch ? compactText(splitMatch[1]) : '';
        const baseText = splitTail && /\b(?:need|add|increase|extra|more|reduce|less|minus|qty|quantity|change|tomorrow|today|from|starting|start)\b/i.test(splitTail)
            ? raw.slice(0, splitMatch.index)
            : raw;
        const cleaned = compactText(baseText)
            .replace(/\b(?:payment|paid|received|collection|collected|amount|amt|rs|inr|rupees?|cash|upi|bank|phonepe|paytm|gpay|google pay|neft|rtgs|imps|via|month|dated|date|from)\b/gi, ' ')
            .replace(/\b20\d{2}-\d{2}(?:-\d{2})?\b/g, ' ')
            .replace(/\b\d+(?:\.\d+)?\b/g, ' ');
        return compactText(cleaned);
    }

    function buildAdditionalActions(rawText, primaryIntent, selectedCustomer, now) {
        const extraSignals = detectAdditionalSignals(rawText, primaryIntent);
        const actions = [];
        if (primaryIntent === 'PAYMENT_UPDATE' && extraSignals.qty) {
            const quantity = parseQuantity(rawText);
            if (quantity !== null) {
                const startDate = extractStartDate(rawText, now);
                const endDate = extractEndDate(rawText, now) || startDate;
                actions.push({
                    intent: 'QTY_CHANGE',
                    quantity,
                    quantityMode: extraSignals.qtyMode || 'SET',
                    startDate,
                    endDate,
                    targetText: selectedCustomer ? compactText(selectedCustomer.name) : extractPaymentTargetText(rawText),
                    summary: selectedCustomer
                        ? ('Qty change for ' + selectedCustomer.name + ': ' + String(quantity) + (startDate ? (' from ' + startDate) : ''))
                        : ('Quantity change: ' + String(quantity))
                });
            }
        }
        return actions;
    }

    function scoreProductMatch(query, productName) {
        const q = normalizeSearchText(query);
        const p = normalizeSearchText(productName);
        if (!q || !p) return 0;
        if (q === p) return 100;
        if (p.includes(q)) return 90;
        if (q.includes(p)) return 80;
        const qTokens = buildCompactTokens(q);
        const pTokens = buildCompactTokens(p);
        if (!qTokens.length || !pTokens.length) return 0;
        let overlap = 0;
        qTokens.forEach((token) => {
            if (pTokens.includes(token)) {
                overlap += 1;
                return;
            }
            for (const pToken of pTokens) {
                if (pToken.startsWith(token) || token.startsWith(pToken)) {
                    overlap += 0.6;
                    break;
                }
            }
        });
        const base = Math.round((overlap / Math.max(qTokens.length, pTokens.length)) * 100);
        return Math.max(0, Math.min(95, base));
    }

    function extractOrderText(message) {
        const raw = compactText(message);
        if (!raw) return '';
        const match = raw.match(/\b(order(?:ed|ing)?|book(?:ed|ing)?|send)\b/i);
        if (!match) return raw;
        return compactText(raw.slice(match.index + match[0].length));
    }

    function extractOrderSegments(orderText) {
        const cleaned = compactText(orderText)
            .replace(/\b(?:today|tomorrow|urgent|immediate|please|for|customer|delivery|deliver|need|required|require|from|on|starting|start)\b/gi, ' ')
            .replace(/\s+(?:and|plus)\s+/gi, ', ');
        const directSegments = cleaned.split(/[,;]+/).map((part) => compactText(part)).filter(Boolean);
        if (directSegments.length > 1) return directSegments;
        const pattern = /(\d+(?:\.\d+)?)\s*([a-z][a-z\s-]+?)(?=(?:\s+\d+(?:\.\d+)?\s+[a-z]|$))/gi;
        const found = [];
        let match;
        while ((match = pattern.exec(cleaned))) {
            found.push(compactText(match[1] + ' ' + match[2]));
        }
        return found.length ? found : (cleaned ? [cleaned] : []);
    }

    function parseOrderItems(message, products) {
        const productRows = Array.isArray(products) ? products : [];
        const bodyText = extractOrderText(message);
        const segments = extractOrderSegments(bodyText);
        return segments.map((segment) => {
            let qty = 1;
            let label = compactText(segment);
            const leadingQty = label.match(/^(\d+(?:\.\d+)?)\s+(.+)$/i);
            const trailingQty = !leadingQty ? label.match(/^(.+?)\s+(\d+(?:\.\d+)?)$/i) : null;
            if (leadingQty) {
                qty = Number(leadingQty[1]) || 1;
                label = compactText(leadingQty[2]);
            } else if (trailingQty) {
                qty = Number(trailingQty[2]) || 1;
                label = compactText(trailingQty[1]);
            }
            label = compactText(label.replace(/\b(?:packet|packets|pack|packs|pkt|pkts|litre|litres|liter|liters|ltr|lt|kg|kgs|gms?|grams?)\b/gi, ' '));
            let best = null;
            productRows.forEach((product) => {
                const score = Math.max(
                    scoreProductMatch(label, product.productName || product.name || ''),
                    scoreProductMatch(label, product.productId || '')
                );
                if (!best || score > best.score) {
                    best = {
                        productId: product.productId,
                        productName: product.productName || product.name,
                        unit: product.unit || '',
                        rate: Number(product.price || 0),
                        score
                    };
                }
            });
            return {
                sourceText: label,
                qty,
                productId: best && best.score >= 40 ? best.productId : null,
                productName: best && best.score >= 40 ? best.productName : null,
                unit: best && best.score >= 40 ? best.unit : '',
                rate: best && best.score >= 40 ? best.rate : 0,
                confidence: best ? best.score : 0
            };
        }).filter((item) => item && item.sourceText && !/^ORD\d[0-9A-Z]*$/i.test(String(item.sourceText || '')));
    }

    function findMatchedProducts(text, products) {
        const lower = compactText(text).toLowerCase();
        if (!lower) return [];
        const matches = [];
        const seen = new Set();
        (Array.isArray(products) ? products : []).forEach((product) => {
            const keys = [product && product.productName, product && product.productId]
                .map((value) => compactText(value).toLowerCase())
                .filter(Boolean);
            let bestIndex = -1;
            keys.forEach((key) => {
                const idx = lower.indexOf(key);
                if (idx >= 0 && (bestIndex < 0 || idx < bestIndex)) bestIndex = idx;
            });
            const productId = compactText(product && product.productId).toUpperCase();
            if (bestIndex < 0 || !productId || seen.has(productId)) return;
            seen.add(productId);
            matches.push({
                productId: compactText(product.productId),
                productName: compactText(product.productName || product.name || product.productId),
                unit: compactText(product.unit),
                price: Number(product.price || 0),
                matchIndex: bestIndex
            });
        });
        return matches.sort((a, b) => a.matchIndex - b.matchIndex || String(a.productName || '').localeCompare(String(b.productName || '')));
    }

    function parseShiftValue(message) {
        const text = compactText(message).toLowerCase();
        if (!text) return '';
        const explicit = text.match(/\b(?:shift(?:\s+change)?|move|switch|set|change|convert)\s+(?:to\s+)?(morning|evening)\b/);
        if (explicit) return String(explicit[1] || '').toUpperCase();
        if (/\bevening\b/.test(text) && !/\bmorning\b/.test(text)) return 'EVENING';
        if (/\bmorning\b/.test(text) && !/\bevening\b/.test(text)) return 'MORNING';
        return '';
    }

    function parseScheduleMode(message) {
        const text = compactText(message).toLowerCase();
        if (!text) return null;
        if (/\b(day by day|day-by-day)\b/.test(text)) return { scheduleType: 'DAY_BY_DAY', modeLabel: 'DAY_BY_DAY' };
        if (/\bone[ -]?time\b/.test(text)) return { scheduleType: 'ONE_TIME', modeLabel: 'ONE_TIME' };
        if (/\bweekdays?\b/.test(text)) return { scheduleType: 'WEEKDAYS', modeLabel: 'WEEKDAYS' };
        if (/\b(irregular|custom)\b/.test(text)) return { scheduleType: 'CUSTOM', modeLabel: 'IRREGULAR' };
        if (/\b(regular|daily)\b/.test(text)) return { scheduleType: 'DAILY', modeLabel: 'REGULAR' };
        return null;
    }

    function extractOrderId(message) {
        const match = compactText(message).match(/\bORD\d[0-9A-Z]*\b/i);
        return match ? String(match[0] || '').toUpperCase() : '';
    }

    function parseOrderStatus(message) {
        const text = compactText(message).toLowerCase();
        if (!text) return '';
        if (/\b(cancel|cancelled|canceled|drop|delete)\b/.test(text)) return 'CANCELLED';
        if (/\b(delivered|complete|completed)\b/.test(text)) return 'DELIVERED';
        if (/\b(pack|packed|dispatch|dispatched)\b/.test(text)) return 'PACKED';
        if (/\b(confirm|confirmed|accept|accepted)\b/.test(text)) return 'CONFIRMED';
        if (/\bpending\b/.test(text)) return 'PENDING';
        return '';
    }

    function parseProductReplacement(message, products, selectedSubscription) {
        const productRows = Array.isArray(products) ? products : [];
        const lower = compactText(message).toLowerCase();
        const matched = findMatchedProducts(message, productRows);
        let currentProduct = null;
        let replacementProduct = null;
        const replaceMatch = lower.match(/\b(?:replace|switch|change)\b(.+?)\b(?:with|to)\b(.+)$/i);
        if (replaceMatch) {
            currentProduct = extractKnownEntity(replaceMatch[1], productRows, ['productId', 'productName']);
            replacementProduct = extractKnownEntity(replaceMatch[2], productRows, ['productId', 'productName']);
        }
        if (!currentProduct && selectedSubscription && selectedSubscription.productId) {
            currentProduct = {
                productId: selectedSubscription.productId,
                productName: selectedSubscription.productName || selectedSubscription.productId
            };
        }
        if (!currentProduct && matched.length >= 2) currentProduct = matched[0];
        if (!replacementProduct && matched.length >= 1) replacementProduct = matched[matched.length - 1];
        if (currentProduct && replacementProduct && String(currentProduct.productId || '').toUpperCase() === String(replacementProduct.productId || '').toUpperCase()) {
            replacementProduct = matched.find((row) => String(row.productId || '').toUpperCase() !== String(currentProduct.productId || '').toUpperCase()) || null;
        }
        return {
            currentProduct: currentProduct ? {
                productId: currentProduct.productId,
                productName: currentProduct.productName || currentProduct.productId
            } : null,
            replacementProduct: replacementProduct ? {
                productId: replacementProduct.productId,
                productName: replacementProduct.productName || replacementProduct.productId
            } : null
        };
    }

    function needsSubscriptionMatchForIntent(intent) {
        return ['QTY_CHANGE', 'PAUSE', 'STOP', 'START', 'DAY_BY_DAY', 'SKIP_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(String(intent || '').toUpperCase());
    }
    function buildHandoff(preview) {
        const customerId = String(preview && preview.selectedCustomerId || '').trim();
        const customerName = preview && preview.selectedCustomer ? String(preview.selectedCustomer.name || '').trim() : '';
        if (!preview || !preview.intent) return null;
        switch (String(preview.intent).toUpperCase()) {
        case 'PAYMENT_UPDATE':
            if (!customerId) return null;
            return {
                page: 'mastersheet',
                action: 'payment',
                customerId,
                customerName,
                month: preview.payment ? preview.payment.month : '',
                amount: preview.payment ? Number(preview.payment.amount || 0) : 0
            };
        case 'QTY_CHANGE':
        case 'PAUSE':
        case 'STOP':
        case 'START':
        case 'DAY_BY_DAY':
        case 'SKIP_DAY':
        case 'DELETE_SUBSCRIPTION':
        case 'RESTORE_SUBSCRIPTION':
        case 'SHIFT_CHANGE':
        case 'PRODUCT_REPLACE':
        case 'MODE_CHANGE':
            if (!customerId) return null;
            return {
                page: 'mastersheet',
                action: 'calendar',
                customerId,
                customerName
            };
        case 'ADD_PRODUCT':
            if (!customerId) return null;
            return {
                page: 'mastersheet',
                action: 'add-subscription',
                customerId,
                customerName
            };
        case 'ONBOARD_CUSTOMER':
        case 'TRIAL_ONBOARD':
            return {
                page: 'mastersheet',
                action: 'new-customer',
                customerId: '',
                customerName: preview.onboarding ? preview.onboarding.name : '',
                onboarding: preview.onboarding || null
            };
        case 'ORDER_CREATE':
        case 'ORDER_UPDATE':
            if (!customerId) return null;
            return {
                page: 'mastersheet',
                action: 'customer-detail',
                customerId,
                customerName
            };
        case 'CUSTOMER_UPDATE':
            if (!customerId) return null;
            return {
                page: 'mastersheet',
                action: 'customer-detail-edit',
                customerId,
                customerName,
                customerUpdate: preview.customerUpdate || null
            };
        default:
            return null;
        }
    }
    function normalizeActionRulePreview(actionRule) {
        return actionRule ? {
            id: actionRule.id,
            intent: actionRule.intent,
            label: actionRule.label,
            keywords: actionRule.keywords.slice(),
            summary: actionRule.summary,
            directExecution: actionRule.directExecution,
            handoffAction: actionRule.handoffAction
        } : null;
    }

    function buildActionSummary(action) {
        const intent = String(action && action.intent || '').toUpperCase();
        const customerName = action && action.selectedCustomer ? String(action.selectedCustomer.name || '').trim() : '';
        const quantityLabel = action && action.quantity !== null && action.quantity !== undefined && action.quantity !== ''
            ? String(action.quantity)
            : '?';
        const paymentAmountLabel = Number(action && action.payment && action.payment.amount || 0) > 0
            ? String(Number(Number(action.payment.amount).toFixed(2)))
            : '?';
        const orderItems = Array.isArray(action && action.orderItems) ? action.orderItems : [];
        const orderSummary = orderItems.length
            ? orderItems.map((item) => (item.productName || item.sourceText || '-') + ' x ' + String(item.qty || 0)).join(', ')
            : 'Order request';
        const customerUpdateSummary = buildCustomerUpdateFieldSummary(action && action.customerUpdate);
        const shiftLabel = String(action && action.shift || '').toUpperCase();
        const scheduleTypeLabel = String(action && action.scheduleType || '').toUpperCase();
        const replacementProductLabel = action && action.replacementProduct && (action.replacementProduct.productName || action.replacementProduct.productId)
            ? (action.replacementProduct.productName || action.replacementProduct.productId)
            : 'product';
        const selectedOrderId = action && action.selectedOrder ? String(action.selectedOrder.orderId || '').trim() : String(action && action.orderId || '').trim();
        const orderStatus = String(action && action.orderStatus || '').toUpperCase();
        switch (intent) {
        case 'PAYMENT_UPDATE':
            return customerName
                ? ('Payment update for ' + customerName + ': Rs ' + paymentAmountLabel + ' via ' + (action && action.payment && action.payment.method ? action.payment.method : 'CASH'))
                : 'Payment update';
        case 'ORDER_CREATE':
            return customerName ? ('Order for ' + customerName + ': ' + orderSummary) : 'Create order';
        case 'ORDER_UPDATE':
            return customerName
                ? ('Update order ' + (selectedOrderId || 'for ' + customerName) + (orderStatus ? (' -> ' + orderStatus) : '') + (orderItems.length ? (': ' + orderSummary) : ''))
                : 'Update one-time order';
        case 'CUSTOMER_UPDATE':
            return customerName ? ('Update ' + customerName + ': ' + customerUpdateSummary) : 'Update customer details';
        case 'PAUSE':
            return customerName
                ? ('Pause ' + customerName + (action && action.startDate ? (' from ' + action.startDate) : '') + (action && action.endDate ? (' to ' + action.endDate) : ''))
                : 'Pause customer delivery';
        case 'SKIP_DAY':
            return customerName ? ('Skip one day for ' + customerName + (action && action.startDate ? (' on ' + action.startDate) : '')) : 'Skip one delivery day';
        case 'STOP':
            return customerName ? ('Stop ' + customerName + (action && action.startDate ? (' from ' + action.startDate) : '')) : 'Stop customer delivery';
        case 'START':
            return customerName ? ('Resume ' + customerName + (action && action.startDate ? (' on ' + action.startDate) : '')) : 'Resume customer delivery';
        case 'QTY_CHANGE':
            return customerName
                ? ('Qty change for ' + customerName + ': ' + quantityLabel + (action && action.startDate ? (' from ' + action.startDate) : ''))
                : 'Quantity change';
        case 'SHIFT_CHANGE':
            return customerName ? ('Shift change for ' + customerName + ': ' + (shiftLabel || '?')) : 'Shift change';
        case 'PRODUCT_REPLACE':
            return customerName ? ('Replace product for ' + customerName + ' with ' + replacementProductLabel) : 'Replace product';
        case 'MODE_CHANGE':
            return customerName ? ('Change schedule mode for ' + customerName + ' to ' + (scheduleTypeLabel || '?')) : 'Change schedule mode';
        case 'DELETE_SUBSCRIPTION':
            return customerName ? ('Delete subscription for ' + customerName) : 'Delete subscription';
        case 'RESTORE_SUBSCRIPTION':
            return customerName ? ('Restore subscription for ' + customerName) : 'Restore subscription';
        case 'ADD_PRODUCT':
            return customerName
                ? ('Add ' + (action && action.product && action.product.productName ? action.product.productName : 'product') + ' for ' + customerName)
                : 'Add product request';
        case 'DAY_BY_DAY':
            return customerName ? ('Day-by-day schedule for ' + customerName) : 'Day-by-day schedule request';
        case 'ONBOARD_CUSTOMER':
            return 'Onboard new customer';
        case 'TRIAL_ONBOARD':
            return 'Create trial customer';
        default:
            return 'Pending chat action';
        }
    }

    function resolveActionDates(intent, rawText, now, durationDays) {
        const normalizedIntent = String(intent || '').toUpperCase();
        let startDate = '';
        let endDate = '';
        if (normalizedIntent === 'PAYMENT_UPDATE') {
            const paymentDate = parsePaymentDate(rawText, now);
            return { startDate: paymentDate, endDate: paymentDate };
        }
        if (normalizedIntent === 'QTY_CHANGE') {
            startDate = extractOptionalStartDate(rawText, now);
            endDate = extractEndDate(rawText, now) || '';
            if (!endDate && durationDays > 0 && startDate) {
                endDate = toIsoDate(addDays(startDate, Math.max(durationDays - 1, 0)));
            }
            return { startDate, endDate };
        }
        if (['PAUSE', 'START', 'STOP', 'DAY_BY_DAY', 'ADD_PRODUCT', 'ONBOARD_CUSTOMER', 'TRIAL_ONBOARD', 'SKIP_DAY', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(normalizedIntent)) {
            startDate = extractStartDate(rawText, now);
            endDate = extractEndDate(rawText, now) || '';
            if (normalizedIntent === 'PAUSE') {
                if (!endDate && durationDays > 0 && startDate) {
                    endDate = toIsoDate(addDays(startDate, Math.max(durationDays - 1, 0)));
                }
                if (!endDate && startDate) endDate = startDate;
            }
            if (normalizedIntent === 'SKIP_DAY') {
                if (!endDate && startDate) endDate = startDate;
            }
        }
        return { startDate, endDate };
    }

    function splitActionSegments(rawText) {
        const text = compactText(rawText);
        if (!text) return [];
        const parts = text.split(/\s+(?:and then|then|also|plus|and)\s+/i).map((part) => compactText(part)).filter(Boolean);
        return parts.length ? parts : [text];
    }

    function supportsAdditionalAction(intent) {
        return ['PAYMENT_UPDATE', 'ORDER_UPDATE', 'QTY_CHANGE', 'PAUSE', 'SKIP_DAY', 'START', 'STOP', 'ADD_PRODUCT', 'DAY_BY_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(String(intent || '').toUpperCase());
    }

    function buildAdditionalActionFromSegment(segmentText, primaryIntent, selectedCustomer, now, entities, subscriptionCandidates, fallbackSubscription, orderCandidates, fallbackOrder) {
        const intentMeta = detectIntent(segmentText);
        let intent = String(intentMeta.intent || '').toUpperCase();
        const implicitDatedQuantityCandidate = intent === 'UNKNOWN' && hasImplicitDatedQuantityShorthand(rawText);
        if (!supportsAdditionalAction(intent) || intent === String(primaryIntent || '').toUpperCase()) return null;
        const durationDays = intent === 'PAYMENT_UPDATE' ? 0 : parseDurationDays(segmentText);
        const dates = resolveActionDates(intent, segmentText, now, durationDays);
        const quantity = ['PAYMENT_UPDATE', 'ORDER_UPDATE'].includes(intent) ? null : parseQuantity(segmentText);
        const products = Array.isArray(entities && entities.products) ? entities.products : [];
        const productMatch = ['ADD_PRODUCT', 'QTY_CHANGE', 'PAUSE', 'START', 'STOP', 'DAY_BY_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'MODE_CHANGE', 'SKIP_DAY'].includes(intent)
            ? extractKnownEntity(segmentText, products, ['productId', 'productName'])
            : null;
        const productReplacement = intent === 'PRODUCT_REPLACE'
            ? parseProductReplacement(segmentText, products, fallbackSubscription)
            : { currentProduct: null, replacementProduct: null };
        const scheduleEntries = (intent === 'DAY_BY_DAY' || intent === 'MODE_CHANGE')
            ? parseDayByDaySchedule(segmentText, dates.startDate || toIsoDate(now))
            : [];
        const selectedCustomerId = selectedCustomer ? String(selectedCustomer.customerId || '').trim() : '';
        let needsSubscriptionMatch = needsSubscriptionMatchForIntent(intent);
        const selectionProduct = intent === 'PRODUCT_REPLACE'
            ? productReplacement.currentProduct
            : productMatch;
        const selection = needsSubscriptionMatch
            ? resolveSubscriptionSelection(intent, subscriptionCandidates, selectionProduct)
            : { selected: null, candidates: Array.isArray(subscriptionCandidates) ? subscriptionCandidates : [], reason: '', ambiguous: false };
        let selectedSubscription = selection.selected || null;
        if (!selectedSubscription && !selectionProduct && fallbackSubscription) {
            selectedSubscription = fallbackSubscription;
        }
        const payment = intent === 'PAYMENT_UPDATE'
            ? {
                amount: parsePaymentAmount(segmentText),
                method: parsePaymentMethod(segmentText),
                paymentDate: parsePaymentDate(segmentText, now),
                month: parsePaymentMonth(segmentText, now) || (parsePaymentDate(segmentText, now) ? parsePaymentDate(segmentText, now).slice(0, 7) : ''),
                notes: segmentText
            }
            : null;
        const orderId = intent === 'ORDER_UPDATE' ? extractOrderId(segmentText) : '';
        const orderStatus = intent === 'ORDER_UPDATE' ? parseOrderStatus(segmentText) : '';
        const orderParsingText = (intent === 'ORDER_UPDATE' && orderId) ? segmentText.replace(new RegExp('\\b' + escapeRegex(orderId) + '\\b', 'ig'), ' ') : segmentText;
        const orderItems = ['ORDER_CREATE', 'ORDER_UPDATE'].includes(intent) ? parseOrderItems(orderParsingText, products) : [];
        const orderSelection = intent === 'ORDER_UPDATE'
            ? resolveOrderSelection(orderId, Array.isArray(orderCandidates) ? orderCandidates : (fallbackOrder ? [fallbackOrder] : []))
            : { selected: null, candidates: [], reason: '', ambiguous: false };
        const action = {
            ok: true,
            intent,
            confidence: Number(intentMeta.confidence || 0),
            rawText: segmentText,
            targetText: selectedCustomer ? compactText(selectedCustomer.name) : segmentText,
            quantity,
            quantityMode: intentMeta.mode || 'SET',
            durationDays,
            startDate: dates.startDate,
            endDate: dates.endDate,
            scheduleEntries,
            payment,
            product: (intent === 'PRODUCT_REPLACE' ? productReplacement.currentProduct : productMatch) ? {
                productId: intent === 'PRODUCT_REPLACE' ? productReplacement.currentProduct.productId : productMatch.productId,
                productName: intent === 'PRODUCT_REPLACE' ? productReplacement.currentProduct.productName : productMatch.productName
            } : null,
            replacementProduct: productReplacement.replacementProduct,
            shift: intent === 'SHIFT_CHANGE' ? parseShiftValue(segmentText) : '',
            scheduleType: intent === 'MODE_CHANGE' ? String((parseScheduleMode(segmentText) || {}).scheduleType || '') : '',
            orderId,
            orderStatus,
            orderItems,
            selectedOrder: orderSelection.selected || fallbackOrder || null,
            selectedCustomer: selectedCustomer || null,
            selectedCustomerId,
            selectedSubscription,
            subscriptionCandidates: Array.isArray(subscriptionCandidates) ? subscriptionCandidates : [],
            actionRule: normalizeActionRulePreview(getActionRule(intentMeta.ruleId || intent)),
            needsClarification: false,
            clarificationReasons: []
        };
        const clarificationReasons = [];
        if (!selectedCustomerId) {
            clarificationReasons.push('Customer must be matched before applying additional ' + intent + '.');
        }
        if (intent === 'PAYMENT_UPDATE' && !(Number(payment && payment.amount || 0) > 0)) {
            clarificationReasons.push('Payment amount not detected for additional payment update.');
        }
        if (intent === 'QTY_CHANGE' && quantity === null) {
            clarificationReasons.push('Quantity not detected for additional qty change.');
        }
        if ((intent === 'DAY_BY_DAY' || (intent === 'MODE_CHANGE' && String(action.scheduleType || '').toUpperCase() === 'DAY_BY_DAY')) && !scheduleEntries.length) {
            clarificationReasons.push('Day-by-day quantities not detected for additional schedule change.');
        }
        if (intent === 'ADD_PRODUCT' && !(productMatch && productMatch.productId)) {
            clarificationReasons.push('Product not detected for additional subscription add.');
        }
        if (intent === 'SHIFT_CHANGE' && !action.shift) {
            clarificationReasons.push('Morning or evening shift not detected.');
        }
        if (intent === 'PRODUCT_REPLACE' && !(action.replacementProduct && action.replacementProduct.productId)) {
            clarificationReasons.push('Replacement product not detected.');
        }
        if (intent === 'MODE_CHANGE' && !action.scheduleType) {
            clarificationReasons.push('Target schedule mode not detected.');
        }
        if (intent === 'ORDER_UPDATE') {
            if (!action.selectedOrder && !orderId) clarificationReasons.push('One-time order could not be matched. Mention order ID or pick the customer.');
            if (!orderStatus && !orderItems.length) clarificationReasons.push('Order update details are incomplete. Include status or updated order items.');
        }
        if (needsSubscriptionMatch && !selectedSubscription) {
            clarificationReasons.push(selection.reason || 'Subscription could not be matched for additional action.');
        }
        action.summary = buildActionSummary(action);
        action.needsClarification = clarificationReasons.length > 0;
        action.clarificationReasons = clarificationReasons;
        return action;
    }

    function buildAdditionalActionsFromMessage(rawText, primaryIntent, selectedCustomer, now, entities, subscriptionCandidates, fallbackSubscription, orderCandidates, fallbackOrder) {
        const segments = splitActionSegments(rawText);
        if (segments.length <= 1) return [];
        const primaryIndex = Math.max(0, segments.findIndex((segment) => String(detectIntent(segment).intent || '').toUpperCase() === String(primaryIntent || '').toUpperCase()));
        const actions = [];
        segments.forEach((segment, index) => {
            if (index === primaryIndex) return;
            const action = buildAdditionalActionFromSegment(segment, primaryIntent, selectedCustomer, now, entities, subscriptionCandidates, fallbackSubscription, orderCandidates, fallbackOrder);
            if (action) actions.push(action);
        });
        return actions;
    }
    function listPreviewActions(preview) {
        const extras = Array.isArray(preview && preview.additionalActions) ? preview.additionalActions.filter(Boolean) : [];
        return preview ? [preview].concat(extras) : extras;
    }

    function getActionEffectTargets(action) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (intent === 'PAYMENT_UPDATE') return ['Billing', 'Customer Balance', 'Payment History'];
        if (intent === 'ORDER_CREATE' || intent === 'ORDER_UPDATE') return ['Orders'];
        if (intent === 'CUSTOMER_UPDATE') return ['Customer Profile', 'Mastersheet Identity'];
        if (intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD') return ['Customers', 'Subscriptions'];
        if (intent === 'ADD_PRODUCT') return ['Subscriptions', 'Calendar'];
        if (intent === 'QTY_CHANGE') return action && action.startDate ? ['Calendar Override', 'Day Grid'] : ['Subscription Base Qty', 'Mastersheet Qty'];
        if (intent === 'PAUSE') return ['Calendar Override', 'Subscription Status'];
        if (intent === 'SKIP_DAY') return ['Calendar Override', 'Day Grid'];
        if (intent === 'START' || intent === 'STOP') return ['Subscription Status', 'Calendar'];
        if (intent === 'DAY_BY_DAY' || intent === 'MODE_CHANGE') return ['Subscription Schedule', 'Calendar'];
        if (intent === 'SHIFT_CHANGE' || intent === 'PRODUCT_REPLACE') return ['Subscription Details', 'Delivery Planning'];
        if (intent === 'DELETE_SUBSCRIPTION' || intent === 'RESTORE_SUBSCRIPTION') return ['Subscriptions', 'Calendar'];
        return [];
    }

    function canQueueAction(action) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (intent === 'PAYMENT_UPDATE') {
            return Boolean(action && action.selectedCustomerId && Number(action.payment && action.payment.amount || 0) > 0);
        }
        if (intent === 'ORDER_CREATE') {
            return Boolean(action && action.selectedCustomerId && Array.isArray(action.orderItems) && action.orderItems.some((item) => item.productId));
        }
        if (intent === 'ORDER_UPDATE') {
            return Boolean(action && action.selectedCustomerId && (action.selectedOrder || action.orderId) && (String(action.orderStatus || '').trim() || (Array.isArray(action.orderItems) && action.orderItems.some((item) => item.productId))));
        }
        if (intent === 'CUSTOMER_UPDATE') {
            return Boolean(action && action.selectedCustomerId && action.customerUpdate && Array.isArray(action.customerUpdate.fields) && action.customerUpdate.fields.length);
        }
        if (intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD') {
            return Boolean(action && action.onboarding && action.onboarding.name && action.onboarding.mobile && action.onboarding.areaId && action.onboarding.productId && Number(action.onboarding.qty || 0) > 0);
        }
        if (intent === 'ADD_PRODUCT') {
            return Boolean(action && action.selectedCustomerId && action.product && action.product.productId);
        }
        if (['PAUSE', 'START', 'STOP', 'QTY_CHANGE', 'DAY_BY_DAY', 'SKIP_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION'].includes(intent)) {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId);
        }
        if (intent === 'SHIFT_CHANGE') {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId && action.shift);
        }
        if (intent === 'PRODUCT_REPLACE') {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId && action.replacementProduct && action.replacementProduct.productId);
        }
        if (intent === 'MODE_CHANGE') {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId && action.scheduleType);
        }
        return false;
    }

    function canDirectExecuteAction(action) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (intent === 'PAYMENT_UPDATE' && !billingService) return false;
        return canQueueAction(action);
    }

    function buildActionPlan(preview, req) {
        const role = String(req && req.user && req.user.role || '').toUpperCase();
        const allowDirect = ['ADMIN', 'MARKETING'].includes(role);
        const actions = listPreviewActions(preview);
        const items = actions.map((action, index) => {
            const isPrimary = index === 0;
            const blockedReasons = Array.from(new Set((isPrimary
                ? (Array.isArray(preview && preview.primaryClarificationReasons) ? preview.primaryClarificationReasons : [])
                : (Array.isArray(action && action.clarificationReasons) ? action.clarificationReasons : [])
            ).filter(Boolean)));
            const effectTargets = getActionEffectTargets(action);
            const ready = blockedReasons.length === 0;
            const canQueue = ready && canQueueAction(action);
            const canDirectExecute = allowDirect && ready && canDirectExecuteAction(action);
            return {
                index,
                isPrimary,
                intent: String(action && action.intent || '').toUpperCase(),
                summary: String(action && action.summary || '').trim(),
                effectTargets,
                blockedReasons,
                ready,
                canQueue,
                canDirectExecute
            };
        });
        return {
            totalCount: items.length,
            readyCount: items.filter((item) => item.ready).length,
            queueableCount: items.filter((item) => item.canQueue).length,
            executableCount: items.filter((item) => item.canDirectExecute).length,
            blockedCount: items.filter((item) => !item.canQueue).length,
            effectTargets: Array.from(new Set(items.flatMap((item) => Array.isArray(item.effectTargets) ? item.effectTargets : []).filter(Boolean))),
            items
        };
    }

    function buildDirectAction(preview, req) {
        const role = String(req.user?.role || '').toUpperCase();
        if (!['ADMIN', 'MARKETING'].includes(role) || !preview) return null;
        const actionPlan = preview.actionPlan || buildActionPlan(preview, req);
        if (!actionPlan.executableCount) return null;
        if (actionPlan.totalCount > 1 || actionPlan.blockedCount > 0) {
            const partialLabel = actionPlan.blockedCount > 0
                ? ('Execute Ready Actions (' + String(actionPlan.executableCount) + '/' + String(actionPlan.totalCount) + ')')
                : ('Execute ' + String(actionPlan.executableCount) + ' Actions Now');
            return {
                kind: 'MULTI_ACTION',
                label: partialLabel,
                available: true,
                partial: actionPlan.blockedCount > 0,
                executableCount: actionPlan.executableCount,
                blockedCount: actionPlan.blockedCount
            };
        }
        const labelMap = {
            PAYMENT_UPDATE: 'Record Payment Now',
            ORDER_CREATE: 'Create Order Now',
            ORDER_UPDATE: 'Update Order Now',
            CUSTOMER_UPDATE: 'Update Profile Now',
            ONBOARD_CUSTOMER: 'Create Customer Now',
            TRIAL_ONBOARD: 'Create Trial Now',
            ADD_PRODUCT: 'Add Subscription Now',
            PAUSE: 'Pause Subscription Now',
            SKIP_DAY: 'Skip Delivery Now',
            START: 'Resume Subscription Now',
            STOP: 'Stop Subscription Now',
            QTY_CHANGE: 'Apply Qty Change Now',
            DAY_BY_DAY: 'Apply Schedule Now',
            DELETE_SUBSCRIPTION: 'Delete Subscription Now',
            RESTORE_SUBSCRIPTION: 'Restore Subscription Now',
            SHIFT_CHANGE: 'Change Shift Now',
            PRODUCT_REPLACE: 'Replace Product Now',
            MODE_CHANGE: 'Change Mode Now'
        };
        const intent = String(preview.intent || '').toUpperCase();
        return { kind: intent, label: labelMap[intent] || 'Apply Now', available: true, partial: false };
    }

    async function buildPreview(req, message, selectedCustomerId) {
        const rawText = compactText(message);
        const now = new Date();
        let intentMeta = detectIntent(rawText);
        let intent = String(intentMeta.intent || '').toUpperCase();
        const implicitDatedQuantityCandidate = intent === 'UNKNOWN' && hasImplicitDatedQuantityShorthand(rawText);
        const isPaymentIntent = intent === 'PAYMENT_UPDATE';
        const isCustomerUpdate = intent === 'CUSTOMER_UPDATE';
        const isOnboardingIntent = intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD';
        const explicitOrderId = intent === 'ORDER_UPDATE' ? extractOrderId(rawText) : '';
        const quantity = (isPaymentIntent || isCustomerUpdate || intent === 'ORDER_UPDATE') ? null : parseQuantity(rawText);
        const durationDays = (isPaymentIntent || isCustomerUpdate) ? 0 : parseDurationDays(rawText);
        const primaryDates = (!isPaymentIntent && !isCustomerUpdate)
            ? resolveActionDates(intent, rawText, now, durationDays)
            : { startDate: '', endDate: '' };
        let startDate = primaryDates.startDate;
        let endDate = primaryDates.endDate;
        const paymentDate = isPaymentIntent ? parsePaymentDate(rawText, now) : '';
        const paymentMonth = isPaymentIntent
            ? (parsePaymentMonth(rawText, now) || (paymentDate ? paymentDate.slice(0, 7) : ''))
            : '';
        const paymentAmount = isPaymentIntent ? parsePaymentAmount(rawText) : null;
        const paymentMethod = isPaymentIntent ? parsePaymentMethod(rawText) : 'CASH';
        if (isPaymentIntent && paymentDate) {
            startDate = paymentDate;
            endDate = paymentDate;
        }
        const payment = isPaymentIntent
            ? {
                amount: paymentAmount,
                method: paymentMethod,
                paymentDate: paymentDate || toIsoDate(now),
                month: paymentMonth,
                notes: rawText
            }
            : null;
        const targetText = isPaymentIntent
            ? (extractPaymentTargetText(rawText) || rawText)
            : (isCustomerUpdate ? (extractCustomerUpdateTargetText(rawText) || rawText) : extractTargetPhrase(rawText, intent));
        const mobileDigits = isCustomerUpdate ? extractLikelyMobileDigits(targetText) : extractLikelyMobileDigits(rawText);
        const needsClarification = [];
        const customers = await loadScopedCustomers(req);
        const requestedCustomerId = String(selectedCustomerId || '').trim();
        let matches = [];
        let exactSelectedCustomer = null;

        if (!['ONBOARD_CUSTOMER', 'TRIAL_ONBOARD', 'UNKNOWN'].includes(intent) || implicitDatedQuantityCandidate) {
            matches = customers
                .map((row) => buildCustomerCandidate(row, targetText || rawText, mobileDigits))
                .filter((row) => row.score > 0)
                .sort((a, b) => b.score - a.score || String(a.name || '').localeCompare(String(b.name || '')))
                .slice(0, 15);
            if (requestedCustomerId) {
                const directMatch = await loadExactScopedCustomer(req, requestedCustomerId)
                    || customers.find((row) => String(row.customerId) === requestedCustomerId)
                    || null;
                if (directMatch) {
                    exactSelectedCustomer = buildCustomerCandidate(directMatch, requestedCustomerId, mobileDigits);
                    exactSelectedCustomer.score = Math.max(999, Number(exactSelectedCustomer.score || 0));
                    pushMatchReason(exactSelectedCustomer.matchReasons, 'customerId exact');
                    matches = [exactSelectedCustomer].concat(matches.filter((row) => row.customerId !== exactSelectedCustomer.customerId)).slice(0, 15);
                }
            }
            if (!matches.length && explicitOrderId) {
                const orderCustomer = await loadExactScopedOrder(req, explicitOrderId);
                if (orderCustomer && orderCustomer.customerId) {
                    const directCustomer = await loadExactScopedCustomer(req, orderCustomer.customerId);
                    if (directCustomer) {
                        exactSelectedCustomer = buildCustomerCandidate(directCustomer, orderCustomer.customerId, mobileDigits);
                        exactSelectedCustomer.score = Math.max(999, Number(exactSelectedCustomer.score || 0));
                        pushMatchReason(exactSelectedCustomer.matchReasons, 'orderId match');
                        matches = [exactSelectedCustomer];
                    }
                }
            }
            if (!matches.length) needsClarification.push('No customer match found. Try customer name, customer ID, area, or mobile.');
        }

        let selectedCustomer = exactSelectedCustomer;
        if (!selectedCustomer && requestedCustomerId) {
            selectedCustomer = matches.find((row) => String(row.customerId) === requestedCustomerId) || null;
        }
        if (!selectedCustomer && matches.length === 1 && matches[0].score >= (implicitDatedQuantityCandidate ? 40 : 55)) {
            selectedCustomer = matches[0];
        }
        if (!selectedCustomer && matches.length > 1) {
            const dominantMatch = matches[0] || null;
            const dominantScore = Number(dominantMatch && dominantMatch.score || 0);
            const secondScore = Number(matches[1] && matches[1].score || 0);
            const requiredDominantScore = implicitDatedQuantityCandidate ? 40 : 125;
            const requiredGap = implicitDatedQuantityCandidate ? 18 : 35;
            if (dominantMatch && dominantScore >= requiredDominantScore && dominantScore >= secondScore + requiredGap) {
                selectedCustomer = dominantMatch;
            } else {
                needsClarification.push('Multiple customer matches found. Select the correct customer.');
            }
        }

        const entities = await loadAreasAndProducts();
        const products = Array.isArray(entities && entities.products) ? entities.products : [];
        const customerUpdate = isCustomerUpdate ? parseCustomerUpdate(rawText, entities.areas) : null;
        const areaMatch = isPaymentIntent
            ? null
            : ((customerUpdate && customerUpdate.areaId)
                ? { areaId: customerUpdate.areaId, areaName: customerUpdate.areaName || customerUpdate.areaId }
                : extractKnownEntity(rawText, entities.areas, ['areaId', 'areaName']));
        let productMatch = isPaymentIntent ? null : extractKnownEntity(rawText, products, ['productId', 'productName']);
        if (isOnboardingIntent && !productMatch) {
            productMatch = resolveBestProductMatch(rawText, products, { minScore: 58, minGap: 12 });
        }
        let replacementInfo = { currentProduct: null, replacementProduct: null };
        const modeInfo = intent === 'MODE_CHANGE' ? parseScheduleMode(rawText) : null;
        const shiftValue = intent === 'SHIFT_CHANGE' ? parseShiftValue(rawText) : '';
        const orderParsingText = (intent === 'ORDER_UPDATE' && explicitOrderId) ? rawText.replace(new RegExp('\\b' + escapeRegex(explicitOrderId) + '\\b', 'ig'), ' ') : rawText;
        const orderItems = ['ORDER_CREATE', 'ORDER_UPDATE'].includes(intent) ? parseOrderItems(orderParsingText, products) : [];
        const orderStatus = intent === 'ORDER_UPDATE' ? parseOrderStatus(rawText) : '';
        const scheduleEntries = (isPaymentIntent || isCustomerUpdate)
            ? []
            : ((intent === 'DAY_BY_DAY' || (intent === 'MODE_CHANGE' && modeInfo && modeInfo.scheduleType === 'DAY_BY_DAY'))
                ? parseDayByDaySchedule(rawText, startDate || toIsoDate(now))
                : []);
        const onboarding = isOnboardingIntent
            ? buildOnboardingDetails(rawText, targetText, mobileDigits, areaMatch, productMatch, quantity, startDate, intent, now)
            : null;
        let needsSubscriptionMatch = needsSubscriptionMatchForIntent(intent);
        const includeDeletedSubscriptions = intent === 'RESTORE_SUBSCRIPTION';
        const implicitDatedQuantityShorthand = implicitDatedQuantityCandidate
            && Boolean(selectedCustomer && quantity !== null);
        const mayNeedSubscriptionContext = selectedCustomer && (needsSubscriptionMatch || implicitDatedQuantityShorthand || intent === 'ADD_PRODUCT' || /\b(add product|new product|pause|hold|skip|resume|start|continue|restart|stop|extra|more|less|reduce|increase|qty|quantity|day by day|day-by-day|schedule|shift|replace|restore|delete|remove|regular|irregular|weekdays|one time|one-time|custom)\b/i.test(rawText));
        const subscriptionCandidates = mayNeedSubscriptionContext
            ? await loadScopedSubscriptions(req, selectedCustomer.customerId, { includeDeleted: includeDeletedSubscriptions })
            : [];
        if (intent === 'PRODUCT_REPLACE') {
            replacementInfo = parseProductReplacement(rawText, products, null);
        }
        const selectionProduct = intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct : productMatch;
        const subscriptionSelection = needsSubscriptionMatch
            ? resolveSubscriptionSelection(intent, subscriptionCandidates, selectionProduct)
            : { selected: null, candidates: subscriptionCandidates, reason: '', ambiguous: false };
        let selectedSubscription = subscriptionSelection.selected;
        let implicitSubscriptionResolution = null;
        if (intent === 'UNKNOWN' && implicitDatedQuantityShorthand && selectedCustomer && quantity !== null) {
            implicitSubscriptionResolution = resolveImplicitQuantityShorthandSelection(rawText, selectedCustomer, subscriptionCandidates, productMatch);
            if (implicitSubscriptionResolution.selected) {
                intentMeta = {
                    intent: 'QTY_CHANGE',
                    confidence: 0.86,
                    ruleId: 'qty_change',
                    label: 'Quantity Change',
                    mode: 'SET'
                };
                intent = 'QTY_CHANGE';
                needsSubscriptionMatch = true;
                selectedSubscription = implicitSubscriptionResolution.selected;
                if (!productMatch && selectedSubscription.productId) {
                    productMatch = { productId: selectedSubscription.productId, productName: selectedSubscription.productName || selectedSubscription.productId };
                }
                const inferredDates = resolveActionDates('QTY_CHANGE', rawText, now, durationDays);
                startDate = inferredDates.startDate || startDate;
                endDate = inferredDates.endDate || endDate;
            }
        }
        if (!selectedSubscription && !selectionProduct && subscriptionCandidates.length === 1) {
            selectedSubscription = subscriptionCandidates[0];
        }
        if (intent === 'PRODUCT_REPLACE') {
            replacementInfo = parseProductReplacement(rawText, products, selectedSubscription || null);
            if (!productMatch && replacementInfo.currentProduct) {
                productMatch = { productId: replacementInfo.currentProduct.productId, productName: replacementInfo.currentProduct.productName };
            }
        }

        let orderCandidates = [];
        let orderSelection = { selected: null, candidates: [], reason: '', ambiguous: false };
        let selectedOrder = null;
        if (intent === 'ORDER_UPDATE') {
            let directOrder = explicitOrderId ? await loadExactScopedOrder(req, explicitOrderId) : null;
            if (directOrder && !selectedCustomer && directOrder.customerId) {
                const directCustomer = await loadExactScopedCustomer(req, directOrder.customerId);
                if (directCustomer) {
                    selectedCustomer = directCustomer;
                    if (!matches.find((row) => String(row.customerId) === String(directCustomer.customerId))) {
                        const directCandidate = buildCustomerCandidate(directCustomer, directCustomer.customerId, mobileDigits);
                        directCandidate.score = Math.max(999, Number(directCandidate.score || 0));
                        pushMatchReason(directCandidate.matchReasons, 'orderId match');
                        matches = [directCandidate].concat(matches).slice(0, 15);
                    }
                }
            }
            if (selectedCustomer && selectedCustomer.customerId) {
                orderCandidates = await loadScopedOrders(req, selectedCustomer.customerId, explicitOrderId);
            } else if (directOrder) {
                orderCandidates = [directOrder];
            }
            if (directOrder && !orderCandidates.find((row) => String(row.orderId || '').toUpperCase() === String(directOrder.orderId || '').toUpperCase())) {
                orderCandidates = [directOrder].concat(orderCandidates);
            }
            orderSelection = resolveOrderSelection(explicitOrderId, orderCandidates);
            selectedOrder = orderSelection.selected || directOrder || null;
            if (selectedOrder && selectedCustomer && explicitOrderId) {
                for (let index = needsClarification.length - 1; index >= 0; index -= 1) {
                    if (/^Multiple customer matches found./.test(String(needsClarification[index] || ''))) needsClarification.splice(index, 1);
                }
            }
        }

        const additionalActions = buildAdditionalActionsFromMessage(rawText, intent, selectedCustomer, now, entities, subscriptionCandidates, selectedSubscription, orderCandidates, selectedOrder);

        if (intent === 'QTY_CHANGE' && quantity === null) {
            needsClarification.push('Quantity not detected.');
        }
        if (intent === 'DAY_BY_DAY' && !scheduleEntries.length) {
            needsClarification.push('Day-by-day quantities not detected.');
        }
        if (isPaymentIntent && !(Number(payment && payment.amount || 0) > 0)) {
            needsClarification.push('Payment amount not detected.');
        }
        if (intent === 'ORDER_CREATE') {
            if (!selectedCustomer) {
                needsClarification.push('Order customer must be matched before creating order.');
            }
            if (!orderItems.length) {
                needsClarification.push('Order items not detected.');
            }
            if (orderItems.some((item) => !item.productId)) {
                needsClarification.push('One or more order items do not match a product.');
            }
        }
        if (intent === 'ORDER_UPDATE') {
            if (!selectedCustomer && !selectedOrder) {
                needsClarification.push('One-time order customer must be matched before updating the order.');
            }
            if (!selectedOrder) {
                needsClarification.push(orderSelection.reason || 'One-time order could not be matched. Mention order ID or pick the customer.');
            }
            if (!orderStatus && !orderItems.length) {
                needsClarification.push('Order update details are incomplete. Include status or updated order items.');
            }
            if (orderItems.some((item) => !item.productId)) {
                needsClarification.push('One or more updated order items do not match a product.');
            }
        }
        if (isCustomerUpdate) {
            if (!selectedCustomer) {
                needsClarification.push('Customer must be matched before updating details.');
            }
            if (!(customerUpdate && Array.isArray(customerUpdate.fields) && customerUpdate.fields.length)) {
                needsClarification.push('Customer update details are incomplete. Include mobile, address, area, sub-area, email, or location.');
            }
        }
        if (isOnboardingIntent) {
            const onboardingMissing = [];
            if (!onboarding || !onboarding.name) onboardingMissing.push('name');
            if (!onboarding || !onboarding.mobile) onboardingMissing.push('mobile');
            if (!onboarding || !onboarding.areaId) onboardingMissing.push('area');
            if (!onboarding || !onboarding.productId) onboardingMissing.push('product');
            if (!onboarding || !Number.isFinite(Number(onboarding.qty || 0)) || Number(onboarding.qty || 0) <= 0) onboardingMissing.push('qty');
            if (onboardingMissing.length) {
                let detail = 'Onboarding details are incomplete. Missing: ' + onboardingMissing.join(', ') + '.';
                if (onboardingMissing.includes('product')) {
                    const suggestions = scoreResolvedProductList(rawText, products)
                        .slice(0, 3)
                        .filter((row) => Number(row.score || 0) >= 45)
                        .map((row) => String(row.productName || row.productId || '').trim())
                        .filter(Boolean);
                    if (suggestions.length) {
                        detail += ' Use exact product name or ID, for example ' + suggestions.join(', ') + '.';
                    }
                }
                needsClarification.push(detail);
            }
        }
        if (intent === 'ADD_PRODUCT') {
            if (!selectedCustomer) {
                needsClarification.push('Customer must be matched before adding a subscription.');
            }
            if (!(productMatch && productMatch.productId)) {
                needsClarification.push('Product must be matched before adding a subscription.');
            }
        }
        if (intent === 'SKIP_DAY' && !startDate) {
            needsClarification.push('Skip date not detected. Mention today, tomorrow, or the exact date.');
        }
        if (intent === 'SHIFT_CHANGE' && !shiftValue) {
            needsClarification.push('Shift not detected. Mention morning or evening.');
        }
        if (intent === 'PRODUCT_REPLACE' && !(replacementInfo.replacementProduct && replacementInfo.replacementProduct.productId)) {
            needsClarification.push('Replacement product not detected.');
        }
        if (intent === 'MODE_CHANGE') {
            if (!(modeInfo && modeInfo.scheduleType)) {
                needsClarification.push('Target schedule mode not detected. Mention regular, irregular, weekdays, day-by-day, or one-time.');
            }
            if (modeInfo && modeInfo.scheduleType === 'DAY_BY_DAY' && !scheduleEntries.length) {
                needsClarification.push('Day-by-day mode change requires day-wise quantities.');
            }
        }
        if (needsSubscriptionMatch) {
            if (!selectedCustomer) {
                needsClarification.push('Customer must be matched before changing subscription details.');
            } else if (!selectedSubscription) {
                needsClarification.push(subscriptionSelection.reason || 'Subscription could not be matched.');
            }
        }
        const primaryClarificationReasons = Array.from(new Set(needsClarification));
        additionalActions.forEach((action) => {
            const reasons = Array.isArray(action && action.clarificationReasons) ? action.clarificationReasons : [];
            reasons.forEach((reason) => {
                needsClarification.push((action.summary || action.intent || 'Additional action') + ': ' + reason);
            });
        });
        if (intent === 'UNKNOWN') {
            if (implicitDatedQuantityShorthand && selectedCustomer && quantity !== null) {
                needsClarification.push((implicitSubscriptionResolution && implicitSubscriptionResolution.reason) || 'Could not understand the request.');
            } else {
                needsClarification.push('Could not understand the request.');
            }
        }

        const preview = {
            ok: true,
            intent,
            confidence: Number(intentMeta.confidence || 0),
            rawText,
            targetText,
            quantity,
            quantityMode: intentMeta.mode || 'SET',
            durationDays,
            startDate,
            endDate,
            scheduleEntries,
            payment,
            customerUpdate,
            shift: shiftValue,
            scheduleType: modeInfo ? modeInfo.scheduleType : '',
            selectedSubscription,
            subscriptionCandidates,
            orderId: explicitOrderId,
            orderStatus,
            selectedOrder,
            orderCandidates,
            orderItems,
            additionalActions,
            product: (intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct : productMatch) ? {
                productId: intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct.productId : productMatch.productId,
                productName: intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct.productName : productMatch.productName
            } : null,
            replacementProduct: replacementInfo.replacementProduct || null,
            area: areaMatch ? { areaId: areaMatch.areaId, areaName: areaMatch.areaName } : null,
            customerCandidates: matches,
            selectedCustomer,
            selectedCustomerId: selectedCustomer ? selectedCustomer.customerId : requestedCustomerId,
            onboarding,
            primaryClarificationReasons,
            needsClarification: needsClarification.length > 0,
            clarificationReasons: Array.from(new Set(needsClarification)),
            summary: buildActionSummary({
                intent,
                payment,
                selectedCustomer,
                startDate,
                endDate,
                quantity,
                shift: shiftValue,
                scheduleType: modeInfo ? modeInfo.scheduleType : '',
                selectedOrder,
                orderId: explicitOrderId,
                orderStatus,
                product: (intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct : productMatch) ? {
                    productId: intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct.productId : productMatch.productId,
                    productName: intent === 'PRODUCT_REPLACE' ? replacementInfo.currentProduct.productName : productMatch.productName
                } : null,
                replacementProduct: replacementInfo.replacementProduct || null,
                orderItems,
                customerUpdate,
                onboarding
            }),
            actionRule: normalizeActionRulePreview(getActionRule(intentMeta.ruleId || intent))
        };
        preview.handoff = buildHandoff(preview);
        preview.effectTargets = getActionEffectTargets(preview);
        preview.actionPlan = buildActionPlan(preview, req);
        preview.directAction = buildDirectAction(preview, req);
        return preview;
    }
    async function resolveScopedCustomerPk(req, customerId) {
        const selectedCustomerId = String(customerId || '').trim();
        if (!selectedCustomerId) return null;
        const scopedAreaIds = getScopedAreaIds(req);
        const values = [selectedCustomerId];
        let sql = 'SELECT c.id FROM customers c WHERE c.customer_id = ?';
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length) {
            sql += ` AND c.area_id IN (${scopedAreaIds.join(',')})`;
        }
        const row = await db.getAsync(sql + ' LIMIT 1', values);
        return row ? Number(row.id) : null;
    }

    function normalizeCustomerUpdatePatch(update) {
        const source = update && typeof update === 'object' ? update : {};
        const payload = {};
        const fields = [];
        const pushText = (key, value, label) => {
            const textValue = compactText(value);
            if (!textValue) return;
            payload[key] = textValue;
            fields.push(label);
        };
        pushText('name', source.name, 'name');
        const mobile = toDigits(source.mobile).slice(-10);
        if (mobile.length === 10) {
            payload.mobile = mobile;
            fields.push('mobile');
        }
        pushText('address', source.address, 'address');
        pushText('subArea', source.subArea, 'subArea');
        pushText('areaId', source.areaId, 'area');
        const email = String(source.email || '').trim().toLowerCase();
        if (email) {
            payload.email = email;
            fields.push('email');
        }
        let hasLocation = false;
        if (source.lat !== undefined && source.lat !== null && source.lat !== '') {
            const lat = Number(source.lat);
            if (Number.isFinite(lat)) {
                payload.lat = lat;
                hasLocation = true;
            }
        }
        if (source.lng !== undefined && source.lng !== null && source.lng !== '') {
            const lng = Number(source.lng);
            if (Number.isFinite(lng)) {
                payload.lng = lng;
                hasLocation = true;
            }
        }
        if (hasLocation) fields.push('location');
        return { payload, fields: Array.from(new Set(fields)) };
    }

    async function applyDirectCustomerUpdate(req, preview) {
        const customerPk = await resolveScopedCustomerPk(req, preview.selectedCustomerId);
        if (!customerPk) {
            const err = new Error('Customer not found in scope');
            err.statusCode = 404;
            throw err;
        }
        const updated = await internalActionService.applyCustomerUpdate({
            customerPk,
            patch: preview.customerUpdate || {}
        });
        return {
            customerId: updated && updated.customer ? updated.customer.customerId : preview.selectedCustomerId,
            updatedFields: updated ? updated.updatedFields : [],
            customer: updated ? updated.customer : null
        };
    }

    async function applyDirectOnboarding(req, preview) {
        try {
            return await internalActionService.applyOnboarding({
                scopedDb: req.db,
                onboarding: preview && preview.onboarding && typeof preview.onboarding === 'object' ? preview.onboarding : {},
                actorEmail: req.user?.email || ''
            });
        } catch (error) {
            error.statusCode = error.statusCode || 503;
            throw error;
        }
    }

    async function applyDirectAddProduct(req, preview) {
        if (!req.db || typeof req.db.addSubscription !== 'function') {
            const err = new Error('Subscription service unavailable');
            err.statusCode = 503;
            throw err;
        }
        const qty = Number(preview.quantity || 0);
        return Promise.resolve(req.db.addSubscription({
            customerId: preview.selectedCustomerId,
            productId: preview.product ? preview.product.productId : '',
            defaultQty: Number.isFinite(qty) && qty > 0 ? qty : 1,
            shift: /\bevening\b/i.test(String(preview.rawText || '')) ? 'EVENING' : 'MORNING',
            startDate: preview.startDate || toIsoDate(new Date()),
            scheduleType: preview.scheduleEntries && preview.scheduleEntries.length ? 'DAY_BY_DAY' : 'DAILY',
            schedule: preview.scheduleEntries && preview.scheduleEntries.length
                ? preview.scheduleEntries.reduce((acc, row) => {
                    if (row && row.date) acc[row.date] = Number(row.qty || 0);
                    return acc;
                }, {})
                : null
        }));
    }

    async function applyDirectSubscriptionAction(req, preview) {
        const customerPk = preview && preview.selectedCustomerId
            ? await resolveScopedCustomerPk(req, preview.selectedCustomerId)
            : null;
        try {
            return await internalActionService.applySubscriptionAction({
                scopedDb: req.db,
                action: {
                    intent: preview.intent,
                    customerPk,
                    customerId: preview.selectedCustomerId,
                    selectedSubscriptionPk: preview && preview.selectedSubscription ? preview.selectedSubscription.subPk : null,
                    selectedSubscriptionId: preview && preview.selectedSubscription ? preview.selectedSubscription.subId : '',
                    productId: preview && preview.product ? preview.product.productId : '',
                    replacementProductId: preview && preview.replacementProduct ? preview.replacementProduct.productId : '',
                    quantity: preview.quantity,
                    quantityMode: preview.quantityMode || 'SET',
                    startDate: preview.startDate || '',
                    endDate: preview.endDate || '',
                    scheduleEntries: Array.isArray(preview.scheduleEntries) ? preview.scheduleEntries : [],
                    shift: preview.shift || '',
                    scheduleType: preview.scheduleType || '',
                    rawText: preview.rawText,
                    summary: preview.summary,
                    subscription: preview.selectedSubscription || null
                },
                actorEmail: req.user?.email || 'system'
            });
        } catch (error) {
            error.statusCode = error.statusCode || 400;
            throw error;
        }
    }

    async function createDirectOrder(req, preview) {
        const customerPk = await resolveScopedCustomerPk(req, preview.selectedCustomerId);
        if (!customerPk) {
            const err = new Error('Customer not found in scope');
            err.statusCode = 404;
            throw err;
        }
        return internalActionService.createOrder({
            customerPk,
            customerId: preview.selectedCustomerId,
            items: Array.isArray(preview.orderItems) ? preview.orderItems : [],
            status: 'PENDING',
            source: 'OPS_CHAT',
            rawText: preview.rawText,
            summary: preview.summary,
            actorEmail: req.user?.email || null,
            actorRole: req.user?.role || null,
            correlationId: req.correlationId || null,
            tenantId: req.tenantId || defaultTenantId
        });
    }

    async function updateDirectOrder(req, preview) {
        const customerPk = preview && preview.selectedCustomerId
            ? await resolveScopedCustomerPk(req, preview.selectedCustomerId)
            : null;
        return internalActionService.updateOrder({
            orderId: preview && preview.selectedOrder ? preview.selectedOrder.orderId : (preview.orderId || ''),
            customerPk,
            customerId: preview.selectedCustomerId || '',
            items: Array.isArray(preview.orderItems) && preview.orderItems.length ? preview.orderItems : undefined,
            status: preview.orderStatus || '',
            source: 'OPS_CHAT',
            rawText: preview.rawText,
            summary: preview.summary,
            actorEmail: req.user?.email || null,
            actorRole: req.user?.role || null,
            correlationId: req.correlationId || null,
            tenantId: req.tenantId || defaultTenantId
        });
    }

    function isQueuedChangeRequestIntent(intent) {
        return ['PAUSE', 'START', 'STOP', 'SKIP_DAY', 'QTY_CHANGE', 'DAY_BY_DAY', 'ADD_PRODUCT', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(String(intent || '').toUpperCase());
    }

    function buildQueuedActionDetails(action, preview, linkedRequestId) {
        const details = {
            source: 'OPS_CHAT',
            rawText: preview.rawText,
            summary: action.summary,
            targetText: action.targetText || preview.targetText,
            customerId: String(action.selectedCustomerId || preview.selectedCustomerId || '').trim(),
            quantity: action.quantity,
            quantityMode: action.quantityMode || 'SET',
            startDate: action.startDate || '',
            endDate: action.endDate || '',
            durationDays: action.durationDays || 0,
            scheduleType: action.scheduleType || '',
            shift: action.shift || '',
            scheduleEntries: action.scheduleEntries || [],
            orderId: action.orderId || (action.selectedOrder ? action.selectedOrder.orderId : ''),
            orderStatus: action.orderStatus || '',
            orderItems: action.orderItems || [],
            product: action.product || null,
            replacementProduct: action.replacementProduct || null,
            selectedCustomer: preview.selectedCustomer || null,
            selectedOrder: action.selectedOrder || preview.selectedOrder || null,
            selectedSubscription: action.selectedSubscription || preview.selectedSubscription || null,
            linkedRequestId,
            handoff: preview.handoff || null,
            actionRule: action.actionRule || null,
            effectTargets: getActionEffectTargets(action)
        };
        if (action.payment) {
            details.payment = {
                customerId: String(action.selectedCustomerId || '').trim(),
                amount: Number(action.payment.amount || 0) || 0,
                method: normalizePaymentMethod(action.payment.method || 'CASH'),
                paymentDate: String(action.payment.paymentDate || ''),
                month: String(action.payment.month || ''),
                notes: String(action.payment.notes || action.rawText || preview.rawText || '').trim()
            };
        }
        if (action.customerUpdate) {
            details.customerUpdate = action.customerUpdate || null;
        }
        if (action.onboarding) {
            details.onboarding = action.onboarding || null;
        }
        return details;
    }

    async function queueActionRequest(req, preview, action, requestId, linkedRequestId) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (!intent) return null;
        const selectedCustomerId = String(action.selectedCustomerId || preview.selectedCustomerId || '').trim();
        const customerPk = await resolveScopedCustomerPk(req, selectedCustomerId);
        const detailsPayload = buildQueuedActionDetails(action, preview, linkedRequestId || '');
        const metaPayload = JSON.stringify({
            source: 'OPS_CHAT',
            requestedBy: req.user?.email || 'system',
            requestedRole: req.user?.role || 'UNKNOWN',
            correlationId: req.correlationId || null,
            customerId: selectedCustomerId || null,
            customerName: preview.selectedCustomer ? preview.selectedCustomer.name : '',
            areaId: preview.selectedCustomer ? preview.selectedCustomer.areaId : (preview.area ? preview.area.areaId : ''),
            deliveryUserId: preview.selectedCustomer ? preview.selectedCustomer.deliveryUserId : '',
            marketingBy: preview.selectedCustomer ? preview.selectedCustomer.marketingBy : '',
            productId: action.product ? action.product.productId : (action.onboarding ? action.onboarding.productId : ''),
            linkedRequestId: linkedRequestId || ''
        });
        if (isQueuedChangeRequestIntent(intent)) {
            await db.runAsync(
                "INSERT INTO change_requests (request_id, customer_id, type, effective_date, details, status, created_by, note, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                [
                    requestId,
                    customerPk,
                    intent,
                    action.startDate || null,
                    JSON.stringify(detailsPayload),
                    req.user?.email || 'system',
                    action.summary,
                    metaPayload
                ]
            );
        } else {
            await db.runAsync(
                "INSERT INTO requests (request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                [
                    requestId,
                    customerPk,
                    intent,
                    JSON.stringify(detailsPayload),
                    req.user?.email || 'system',
                    action.summary,
                    metaPayload
                ]
            );
        }
        return requestId;
    }

    async function queueAdditionalActionRequest(req, preview, action, requestSeed, actionIndex, customerPk, selectedCustomerId, requestId) {
        const queuedActionId = 'CHAT' + requestSeed + 'A' + String(actionIndex + 1);
        return queueActionRequest(req, preview, action, queuedActionId, requestId);
    }

    async function executeSingleAction(req, action, executionKey) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (intent === 'PAYMENT_UPDATE') {
            if (!billingService || typeof billingService.recordPaymentAndAllocate !== 'function') {
                const err = new Error('Billing service unavailable');
                err.statusCode = 503;
                throw err;
            }
            const payment = action.payment || {};
            const idempotencyKey = compactText(executionKey || ('OPSCHATPAY ' + action.selectedCustomerId + ' ' + (payment.paymentDate || '') + ' ' + (payment.amount || 0) + ' ' + (payment.method || 'CASH') + ' ' + (action.rawText || '')));
            const result = await billingService.recordPaymentAndAllocate({
                scopedDb: req.db,
                customerId: action.selectedCustomerId,
                amount: Number(payment.amount || 0),
                mode: payment.method || 'CASH',
                reference: (payment.notes || action.rawText || '') + ' (via ops chat direct)',
                month: payment.month || null,
                paymentDate: payment.paymentDate || null,
                idempotencyKey,
                createdBy: req.user?.email || 'system',
                tenantId: req.tenantId || defaultTenantId
            });
            return {
                intent,
                customerId: action.selectedCustomerId,
                paymentId: result && result.paymentId ? ('PAY' + result.paymentId) : null,
                month: result && result.month ? result.month : (payment.month || ''),
                result
            };
        }
        if (intent === 'ORDER_CREATE') {
            const created = await createDirectOrder(req, action);
            return { intent, customerId: action.selectedCustomerId, orderId: created.orderId, status: created.status };
        }
        if (intent === 'ORDER_UPDATE') {
            const updatedOrder = await updateDirectOrder(req, action);
            return { intent, customerId: updatedOrder.customerId, orderId: updatedOrder.orderId, status: updatedOrder.status, result: updatedOrder };
        }
        if (intent === 'CUSTOMER_UPDATE') {
            const updated = await applyDirectCustomerUpdate(req, action);
            return { intent, customerId: updated.customerId, updatedFields: updated.updatedFields, customer: updated.customer };
        }
        if (intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD') {
            const created = await applyDirectOnboarding(req, action);
            return { intent, customerId: created.customerId, subId: created.subId, customer: created.customer };
        }
        if (intent === 'ADD_PRODUCT') {
            const createdSub = await applyDirectAddProduct(req, action);
            return { intent, customerId: action.selectedCustomerId, subId: createdSub && createdSub.subId ? createdSub.subId : null };
        }
        if (['PAUSE', 'START', 'STOP', 'SKIP_DAY', 'QTY_CHANGE', 'DAY_BY_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(intent)) {
            const result = await applyDirectSubscriptionAction(req, action);
            return { intent, customerId: action.selectedCustomerId, subId: result.subId, result };
        }
        const err = new Error('Direct execution is not supported for ' + intent);
        err.statusCode = 400;
        throw err;
    }

    function buildExecuteResponse(preview, results, actionPlan, skippedActions) {
        const primary = Array.isArray(results) && results.find((row) => row && row.isPrimary) || (Array.isArray(results) && results.length ? results[0] : {});
        const mode = String(primary && primary.intent || preview && preview.intent || '').toUpperCase();
        const response = {
            success: true,
            mode,
            results,
            preview,
            partial: Boolean(Array.isArray(skippedActions) && skippedActions.length),
            executedCount: Array.isArray(results) ? results.length : 0,
            skippedCount: Array.isArray(skippedActions) ? skippedActions.length : 0,
            skippedActions: Array.isArray(skippedActions) ? skippedActions : [],
            actionPlan: actionPlan || null
        };
        if (mode === 'PAYMENT_UPDATE') {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.paymentId = primary.paymentId || null;
            response.month = primary.month || '';
            return response;
        }
        if (mode === 'ORDER_CREATE' || mode === 'ORDER_UPDATE') {
            response.orderId = primary.orderId || null;
            response.status = primary.status || null;
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.result = primary.result || null;
            return response;
        }
        if (mode === 'CUSTOMER_UPDATE') {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.updatedFields = primary.updatedFields || [];
            response.customer = primary.customer || null;
            return response;
        }
        if (mode === 'ONBOARD_CUSTOMER' || mode === 'TRIAL_ONBOARD') {
            response.customerId = primary.customerId || null;
            response.subId = primary.subId || null;
            response.customer = primary.customer || null;
            return response;
        }
        if (mode === 'ADD_PRODUCT') {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.subId = primary.subId || null;
            return response;
        }
        if (['PAUSE', 'START', 'STOP', 'SKIP_DAY', 'QTY_CHANGE', 'DAY_BY_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(mode)) {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.subId = primary.subId || null;
            response.result = primary.result || null;
            return response;
        }
        return response;
    }

    async function insertPendingRequest(req, preview) {
        const actionPlan = preview.actionPlan || buildActionPlan(preview, req);
        const actions = listPreviewActions(preview);
        const queueableItems = actionPlan.items.filter((item) => item && item.canQueue);
        const skippedActions = actionPlan.items
            .filter((item) => !item || !item.canQueue)
            .map((item) => ({
                index: item.index,
                isPrimary: item.isPrimary,
                intent: item.intent,
                summary: item.summary,
                effectTargets: item.effectTargets,
                blockedReasons: item.blockedReasons || []
            }));
        if (!queueableItems.length) {
            const err = new Error('More details are required before this action can be queued.');
            err.statusCode = 400;
            err.preview = preview;
            throw err;
        }
        const requestSeed = Date.now();
        const requestIds = [];
        let primaryRequestId = '';
        for (let index = 0; index < queueableItems.length; index += 1) {
            const planItem = queueableItems[index];
            const action = actions[planItem.index];
            const requestId = index === 0 ? ('CHAT' + requestSeed) : ('CHAT' + requestSeed + 'A' + String(index));
            const queuedId = await queueActionRequest(req, preview, action, requestId, primaryRequestId || '');
            if (!primaryRequestId) primaryRequestId = queuedId;
            requestIds.push(queuedId);
        }
        return {
            requestId: primaryRequestId,
            requestIds,
            partial: skippedActions.length > 0,
            queuedCount: requestIds.length,
            skippedCount: skippedActions.length,
            skippedActions,
            actionPlan
        };
    }

    async function loadOpsChatInbox(req, filters = {}) {
        const requestedRole = compactText(filters.requestedRole || '').toUpperCase();
        const statusFilter = compactText(filters.status || '').toUpperCase();
        const search = compactText(filters.search || '').toLowerCase();
        const limit = Math.max(1, Math.min(200, Number(filters.limit || 50)));
        const scopedAreaIds = getScopedAreaIds(req);
        if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
            return [];
        }
        const areaFilter = Array.isArray(scopedAreaIds) ? (' AND c.area_id IN (' + scopedAreaIds.join(',') + ')') : '';
        const rows = await db.allAsync(
                        `SELECT 'REQUEST' as sourceTable, r.request_id as "requestId", r.type, r.status, r.details, r.meta_json as "metaJson", r.created_by as "createdBy", r.created_at as "createdAt", c.customer_id as "customerId", c.name as "customerName" FROM requests r LEFT JOIN customers c ON r.customer_id = c.id WHERE 1 = 1` + areaFilter +
            ' UNION ALL ' +
            `SELECT 'CHANGE_REQUEST' as sourceTable, cr.request_id as "requestId", cr.type, cr.status, cr.details, cr.meta_json as "metaJson", cr.created_by as "createdBy", cr.created_at as "createdAt", c.customer_id as "customerId", c.name as "customerName" FROM change_requests cr LEFT JOIN customers c ON cr.customer_id = c.id WHERE 1 = 1` + areaFilter,
            []
        );

        const grouped = new Map();
        rows.forEach((row) => {
            let meta = {};
            let details = {};
            try { meta = row.metaJson ? JSON.parse(row.metaJson) : {}; } catch (_error) { meta = {}; }
            try { details = row.details ? JSON.parse(row.details) : {}; } catch (_error) { details = {}; }
            const source = String(meta.source || details.source || '').toUpperCase();
            if (source !== 'OPS_CHAT') return;
            const rowRequestedRole = compactText(meta.requestedRole || '').toUpperCase();
            if (requestedRole && requestedRole !== 'ALL' && rowRequestedRole !== requestedRole) return;
            const rowStatus = compactText(row.status || '').toUpperCase() || 'PENDING';
            const rootRequestId = compactText(meta.linkedRequestId || details.linkedRequestId || row.requestId || '');
            if (!rootRequestId) return;
            const rawText = compactText(details.rawText || '');
            const haystack = [
                rootRequestId,
                row.requestId,
                row.type,
                rowStatus,
                rawText,
                details.summary,
                row.customerId,
                row.customerName,
                meta.customerId,
                meta.customerName,
                meta.requestedBy,
                rowRequestedRole
            ].join(' ').toLowerCase();
            if (search && !haystack.includes(search)) return;
            if (!grouped.has(rootRequestId)) {
                grouped.set(rootRequestId, {
                    messageId: rootRequestId,
                    rawText,
                    summary: compactText(details.summary || row.type || 'Ops chat message'),
                    requestedBy: compactText(meta.requestedBy || row.createdBy || ''),
                    requestedRole: rowRequestedRole || 'UNKNOWN',
                    customerId: compactText(row.customerId || meta.customerId || ''),
                    customerName: compactText(row.customerName || meta.customerName || ''),
                    createdAt: row.createdAt,
                    requestIds: [],
                    requestTypes: [],
                    statuses: []
                });
            }
            const group = grouped.get(rootRequestId);
            if (!group.rawText && rawText) group.rawText = rawText;
            if (!group.summary && details.summary) group.summary = compactText(details.summary);
            if (!group.customerId && (row.customerId || meta.customerId)) group.customerId = compactText(row.customerId || meta.customerId || '');
            if (!group.customerName && (row.customerName || meta.customerName)) group.customerName = compactText(row.customerName || meta.customerName || '');
            if (!group.requestedBy && (meta.requestedBy || row.createdBy)) group.requestedBy = compactText(meta.requestedBy || row.createdBy || '');
            if (!group.createdAt || String(row.createdAt || '') > String(group.createdAt || '')) group.createdAt = row.createdAt;
            if (!group.requestIds.includes(row.requestId)) group.requestIds.push(row.requestId);
            if (!group.requestTypes.includes(row.type)) group.requestTypes.push(row.type);
            if (!group.statuses.includes(rowStatus)) group.statuses.push(rowStatus);
        });

        let items = Array.from(grouped.values()).map((group) => {
            const statuses = Array.isArray(group.statuses) ? group.statuses : [];
            let status = statuses[0] || 'PENDING';
            if (statuses.length > 1) {
                status = statuses.includes('PENDING') ? 'PENDING' : 'MIXED';
            }
            return {
                ...group,
                status,
                requestCount: group.requestIds.length
            };
        });

        if (statusFilter && statusFilter !== 'ALL') {
            items = items.filter((item) => item.status === statusFilter || (Array.isArray(item.statuses) && item.statuses.includes(statusFilter)));
        }

        items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.messageId || '').localeCompare(String(a.messageId || '')));
        return items.slice(0, limit);
    }

    app.get('/api/ops-chat/rules', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (_req, res) => {
        res.json({ items: getActionRulesCatalog() });
    });

    app.get('/api/ops-chat/inbox', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const items = await loadOpsChatInbox(req, req.query || {});
            res.json({ items, total: items.length });
        } catch (error) {
            res.status(500).json({ error: error.message || 'Unable to load ops chat inbox' });
        }
    });

    app.post('/api/ops-chat/preview', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const preview = await buildPreview(req, req.body?.message, req.body?.selectedCustomerId);
            res.json(preview);
        } catch (error) {
            res.status(500).json({ error: error.message || 'Unable to preview chat action' });
        }
    });

    app.post('/api/ops-chat/execute', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const preview = await buildPreview(req, req.body?.message, req.body?.selectedCustomerId);
            const actionPlan = preview.actionPlan || buildActionPlan(preview, req);
            const actions = listPreviewActions(preview);
            const executableItems = actionPlan.items.filter((item) => item && item.canDirectExecute);
            const skippedActions = actionPlan.items
                .filter((item) => !item || !item.canDirectExecute)
                .map((item) => ({
                    index: item.index,
                    isPrimary: item.isPrimary,
                    intent: item.intent,
                    summary: item.summary,
                    effectTargets: item.effectTargets,
                    blockedReasons: item.blockedReasons || []
                }));
            if (!executableItems.length) {
                return res.status(400).json({ error: 'More details are required before direct execution.', preview });
            }
            const results = [];
            const baseExecutionKey = compactText(req.body?.executionKey || ('OPSCHATEXEC ' + Date.now() + ' ' + preview.selectedCustomerId + ' ' + preview.rawText));
            for (let index = 0; index < executableItems.length; index += 1) {
                const planItem = executableItems[index];
                const action = actions[planItem.index];
                const result = await executeSingleAction(req, action, baseExecutionKey + ':' + String(planItem.index + 1));
                results.push({
                    ...result,
                    actionIndex: planItem.index,
                    isPrimary: planItem.isPrimary,
                    summary: planItem.summary,
                    effectTargets: planItem.effectTargets
                });
            }
            return res.json(buildExecuteResponse(preview, results, actionPlan, skippedActions));
        } catch (error) {
            res.status(error.statusCode || 500).json({ error: error.message || 'Unable to execute ops chat action' });
        }
    });

    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const preview = await buildPreview(req, req.body?.message, req.body?.selectedCustomerId);
            const queued = await insertPendingRequest(req, preview);
            res.json({
                success: true,
                requestId: queued.requestId,
                requestIds: queued.requestIds,
                partial: Boolean(queued.partial),
                queuedCount: Number(queued.queuedCount || (queued.requestIds || []).length || 0),
                skippedCount: Number(queued.skippedCount || 0),
                skippedActions: queued.skippedActions || [],
                actionPlan: queued.actionPlan || preview.actionPlan || null,
                preview
            });
        } catch (error) {
            res.status(error.statusCode || 500).json({ error: error.message || 'Unable to queue ops chat action', preview: error.preview || null });
        }
    });

}

module.exports = { registerOpsChatRoutes };








































