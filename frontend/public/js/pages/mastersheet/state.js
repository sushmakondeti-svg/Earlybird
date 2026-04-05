(function () {
    function createBaseState(overrides) {
        const base = {
            page: 1,
            pageSize: 2000,
            gridData: null,
            role: null,
            gridParticularFilter: '',
            gridProductFilter: '',
            gridNameFilter: '',
            gridMobileFilter: '',
            gridAreaFilter: '',
            gridQtyFilter: '',
            gridTotalFilter: '',
            gridTentativeFilter: '',
            gridBilledFilter: '',
            gridUnbilledFilter: '',
            gridPrevFilter: '',
            gridPaidFilter: '',
            gridPendingFilter: '',
            gridDeliveryBoyFilter: '',
            gridMarketingBoyFilter: '',
            gridParticularSort: '',
            gridBillingSort: '',
            gridSortKey: '',
            gridSortDir: '',
            gridHeaderFilters: {},
            gridHideZeroBlankBilling: false,
            users: [],
            subCalCtx: null,
            detailCalCtx: null,
            detailBillingCtx: null,
            detailViewModel: null,
            detailEditMode: false,
            detailSubFilter: 'ALL',
            overrideCtx: null,
            pauseCtx: null,
            dayLogCtx: null,
            reqQuickSubId: null,
            hideDayColumns: false,
            gridReqSeq: 0,
            kpiReqSeq: 0,
            isMobile: false,
            notifOpen: false,
            notifItems: [],
            notifLastLoadAt: 0,
            notifPollTimer: null,
            liveSyncTimer: null,
            liveSyncStartTimer: null,
            liveSyncInFlight: false,
            liveSyncMs: 30000, // Every 30s — callPgSync blocks for 3-20s so 12s caused permanent queue buildup
            liveSyncKickTimer: null,
            mobileDayDate: '',
            mobileGridMode: 'ALL',
            openDetailCid: null,
            trackRows: []
        };
        return Object.assign(base, overrides || {});
    }

    function createLegacyState() {
        return createBaseState();
    }

    function createNeuralPreviewState() {
        return createBaseState({
            pageSize: 50,
            isMobile: false,
            notifOpen: false,
            notifItems: [],
            notifLastLoadAt: 0
        });
    }

    window.EarlyBirdMastersheetState = {
        createBaseState,
        createLegacyState,
        createNeuralPreviewState
    };
})();
