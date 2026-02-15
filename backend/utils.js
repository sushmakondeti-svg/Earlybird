/**
 * Utility functions for EarlyBird
 */

function normalizeForMatch(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function tokenizeForMatch(value) {
    const normalized = normalizeForMatch(value);
    if (!normalized) return [];
    return normalized.split(' ').filter(Boolean);
}

/**
 * Levenshtein distance algorithm.
 * Used for fuzzy matching names/areas to prevent duplicates.
 */
function levenshtein(s1, s2) {
    s1 = normalizeForMatch(s1);
    s2 = normalizeForMatch(s2);
    if (!s1 && !s2) return 0;
    if (!s1) return s2.length;
    if (!s2) return s1.length;
    if (s1 === s2) return 0;

    const costs = [];
    for (let i = 0; i <= s1.length; i++) {
        let lastValue = i;
        for (let j = 0; j <= s2.length; j++) {
            if (i === 0) {
                costs[j] = j;
            } else if (j > 0) {
                let newValue = costs[j - 1];
                if (s1.charAt(i - 1) !== s2.charAt(j - 1)) {
                    newValue = Math.min(Math.min(newValue, lastValue), costs[j]) + 1;
                }
                costs[j - 1] = lastValue;
                lastValue = newValue;
            }
        }
        if (i > 0) costs[s2.length] = lastValue;
    }
    return costs[s2.length];
}

function fuzzyScore(name1, name2) {
    const a = normalizeForMatch(name1);
    const b = normalizeForMatch(name2);
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.includes(b) || b.includes(a)) {
        const base = Math.min(a.length, b.length) / Math.max(a.length, b.length);
        return Math.max(0.8, base);
    }

    const distance = levenshtein(a, b);
    const maxLen = Math.max(a.length, b.length);
    const editSimilarity = maxLen > 0 ? (1 - (distance / maxLen)) : 0;

    const aTokens = new Set(tokenizeForMatch(a));
    const bTokens = new Set(tokenizeForMatch(b));
    let overlap = 0;
    aTokens.forEach((token) => {
        if (bTokens.has(token)) overlap += 1;
    });
    const union = new Set([...aTokens, ...bTokens]).size || 1;
    const tokenSimilarity = overlap / union;

    return Math.max(0, Math.min(1, (editSimilarity * 0.7) + (tokenSimilarity * 0.3)));
}

function findBestFuzzyMatches(input, candidates, options = {}) {
    const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 0.72;
    const limit = Number.isFinite(Number(options.limit)) ? Math.max(1, Math.floor(Number(options.limit))) : 3;
    const target = normalizeForMatch(input);
    if (!target) return [];
    const scored = (candidates || [])
        .map((candidate) => ({
            candidate,
            similarity: fuzzyScore(target, candidate)
        }))
        .filter((row) => row.similarity >= threshold)
        .sort((a, b) => b.similarity - a.similarity);
    return scored.slice(0, limit);
}

/**
 * Check if two names are fuzzy duplicates.
 * threshold keeps backward compatibility with max distance ratio behavior.
 */
function isFuzzyMatch(name1, name2, threshold = 0.3) {
    const a = normalizeForMatch(name1);
    const b = normalizeForMatch(name2);
    if (!a || !b) return false;
    if (a === b) return true;

    const d = levenshtein(a, b);
    const maxLen = Math.max(a.length, b.length) || 1;
    const ratioPass = d <= Math.max(2, Math.floor(maxLen * threshold));
    if (ratioPass) return true;

    return fuzzyScore(a, b) >= 0.82;
}

module.exports = {
    normalizeForMatch,
    tokenizeForMatch,
    levenshtein,
    fuzzyScore,
    findBestFuzzyMatches,
    isFuzzyMatch
};
