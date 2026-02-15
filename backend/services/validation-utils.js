function normalizeStringList(value) {
    if (Array.isArray(value)) {
        return value
            .map((item) => String(item || '').trim())
            .filter(Boolean);
    }
    if (typeof value === 'string') {
        return value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean);
    }
    return [];
}

function normalizeCustomerPreferencesPatch(body = {}) {
    const patch = {};

    const familySizeProvided = body.familySize !== undefined || body.family_size !== undefined;
    if (familySizeProvided) {
        const raw = body.familySize !== undefined ? body.familySize : body.family_size;
        if (raw === null || raw === '') {
            patch.familySize = null;
        } else {
            const value = Math.round(Number(raw));
            if (!Number.isFinite(value) || value < 1 || value > 50) {
                const err = new Error('familySize must be an integer between 1 and 50');
                err.statusCode = 400;
                throw err;
            }
            patch.familySize = value;
        }
    }

    const dietProvided = body.dietType !== undefined || body.diet_type !== undefined;
    if (dietProvided) {
        const raw = body.dietType !== undefined ? body.dietType : body.diet_type;
        const normalized = String(raw || '').trim().toUpperCase();
        if (!normalized) {
            patch.dietType = null;
        } else {
            const allowed = new Set(['VEG', 'NON_VEG', 'EGGETARIAN', 'JAIN', 'VEGAN', 'OTHER']);
            patch.dietType = allowed.has(normalized) ? normalized : 'OTHER';
        }
    }

    const allergiesProvided = body.allergies !== undefined || body.allergyList !== undefined;
    if (allergiesProvided) {
        const raw = body.allergies !== undefined ? body.allergies : body.allergyList;
        patch.allergies = normalizeStringList(raw).slice(0, 50);
    }

    const tasteProvided = body.tasteNotes !== undefined || body.taste_notes !== undefined;
    if (tasteProvided) {
        const raw = body.tasteNotes !== undefined ? body.tasteNotes : body.taste_notes;
        patch.tasteNotes = String(raw || '').trim().slice(0, 500);
    }

    const shiftProvided = body.preferredShift !== undefined || body.preferred_shift !== undefined;
    if (shiftProvided) {
        const raw = body.preferredShift !== undefined ? body.preferredShift : body.preferred_shift;
        const normalized = String(raw || '').trim().toUpperCase();
        if (!normalized) {
            patch.preferredShift = null;
        } else {
            const allowed = new Set(['MORNING', 'EVENING', 'ANY']);
            if (!allowed.has(normalized)) {
                const err = new Error('preferredShift must be MORNING, EVENING, or ANY');
                err.statusCode = 400;
                throw err;
            }
            patch.preferredShift = normalized;
        }
    }

    const productsProvided = body.preferredProducts !== undefined || body.preferred_products !== undefined;
    if (productsProvided) {
        const raw = body.preferredProducts !== undefined ? body.preferredProducts : body.preferred_products;
        patch.preferredProducts = normalizeStringList(raw).slice(0, 100);
    }

    return patch;
}

module.exports = {
    normalizeStringList,
    normalizeCustomerPreferencesPatch
};
