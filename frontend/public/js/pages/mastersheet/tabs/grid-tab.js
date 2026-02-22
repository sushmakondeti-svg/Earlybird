(function () {
    function setRowCounter(text) {
        const node = document.getElementById('rowCounter');
        if (!node) return;
        node.textContent = String(text || '');
    }

    window.EarlyBirdMastersheetGridTab = {
        setRowCounter
    };
})();
