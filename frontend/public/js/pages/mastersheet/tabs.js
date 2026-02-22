(function () {
    function wireTabs(selector, onOpen) {
        const nodes = Array.from(document.querySelectorAll(selector || '.tab[data-tab]'));
        nodes.forEach((node) => {
            if (node.dataset.tabBound === '1') return;
            node.dataset.tabBound = '1';
            node.addEventListener('click', function () {
                const tabId = node.dataset.tab;
                if (typeof onOpen === 'function') {
                    onOpen(tabId, node);
                }
            });
        });
    }

    window.EarlyBirdMastersheetTabs = {
        wireTabs
    };
})();
