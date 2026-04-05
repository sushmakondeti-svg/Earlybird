(function () {
    function isAdmin(role) {
        return String(role || '').trim().toUpperCase() === 'ADMIN';
    }

    function isMarketing(role) {
        return String(role || '').trim().toUpperCase() === 'MARKETING';
    }

    function isDelivery(role) {
        const normalized = String(role || '').trim().toUpperCase();
        return normalized === 'DELIVERY' || normalized === 'DELIVERY_BOY';
    }

    window.EarlyBirdMastersheetRole = {
        isAdmin,
        isMarketing,
        isDelivery
    };
})();

