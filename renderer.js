// Escape values interpolated into HTML templates (text and attribute values)
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));

// Safe JS string literal for inline handlers: onclick="fn(${jsArg(id)})"
const jsArg = (value) => escapeHtml(JSON.stringify(String(value ?? '')));

// Rich text (LuxeEditor content) keeps its formatting but loses scripts, event handlers and unsafe URLs
const BLOCKED_RICH_TAGS = 'script, style, iframe, frame, object, embed, link, meta, base, form, webview';
const sanitizeHtml = (html) => {
    const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
    doc.body.querySelectorAll(BLOCKED_RICH_TAGS).forEach(el => el.remove());
    doc.body.querySelectorAll('*').forEach(el => {
        [...el.attributes].forEach(attr => {
            const name = attr.name.toLowerCase();
            const value = attr.value.trim().toLowerCase();
            const isUnsafeUrl = ['href', 'src', 'xlink:href', 'action', 'formaction'].includes(name)
                && !/^(https?:|mailto:|#|data:image\/(png|jpe?g|gif|webp|svg[^;]*);)/.test(value);
            if (name.startsWith('on') || name === 'srcdoc' || isUnsafeUrl) el.removeAttribute(attr.name);
        });
    });
    return doc.body.innerHTML;
};

// Older notes were saved with the whole editor (toolbar included) around the text; keep only the text
const unwrapEditorMarkup = (html) => {
    if (typeof html !== 'string' || !html.includes('luxe-editor-container')) return html;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const content = doc.querySelector('.luxe-editor-content');
    return content ? content.innerHTML : html;
};

const parseCustomDate = (dateStr) => {
    if (!dateStr) return null;
    dateStr = dateStr.toString().trim();
    // Try dd/MM/yyyy
    if (dateStr.includes('/')) {
        const parts = dateStr.split('/');
        if (parts.length === 3) {
            const day = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const year = parseInt(parts[2], 10);
            const d = new Date(year, month, day);
            if (d.getFullYear() === year && d.getMonth() === month && d.getDate() === day) return d;
        }
    }
    // Try YYYY-MM-DD
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? null : d;
};

let currentConfig = {
    directory: null,
    user: null,
    opportunities: [],
    notes: {},
    materials: {},
    responsibles: [], // Global list of responsibles
    crmUrlTemplate: '',
    currentFavoritesFilter: false,
    currentSearchQuery: '',
    accountCategories: ['Anchor Account', 'Key Account', 'Partner', 'Tactical Account'],
    accounts: {},
    favorites: [],
    dataStructure: [],
    accountUrlTemplate: '',
    collapsedAccounts: new Set(),
    calendarDate: new Date(), // State for the calendar view
    calendarView: 'month', // State for the calendar view (day, work-week, full-week, month)
    sidebarFilters: [
        { id: 'stages', label: 'by Stages', mode: 'selection', field: 'Stage' },
        { id: 'classification', label: 'By Classification', mode: 'selection', field: 'accountCategory' },
        {
            id: 'licensing', label: 'By Licensing Model', mode: 'logic', field: 'Annual Subscription', rules: [
                { label: 'Perpetual', matchType: 'AND', conditions: [{ operator: 'eq', value: '0', type: 'numeric' }] },
                { label: 'Subscription', matchType: 'AND', conditions: [{ operator: 'gt', value: '0', type: 'numeric' }] }
            ]
        }
    ],
    activeFilters: {}, // { filterId: value/ruleLabel }
    expandedFilters: new Set(), // Track open submenus (empty by default means all collapsed)
    expandedManagerFilterId: null, // Track which filter is expanded in the settings manager
    viewHistory: [], // Stack for navigation history
    resources: [],
    importChanges: {}, // Last values changed by a CSV import, per opportunity (import_changes.json)
    assessmentStructure: [], // Grouped discovery questions
    managerSettings: { team: [], docs: [] }, // Hidden manager section data
    currentSort: { column: null, direction: 'asc' }, // Sorting state
    currentPage: 1,
    itemsPerPage: 50
};

let activeOppId = null;
let pendingNewDir = null;

console.log("Renderer: Inicializando script...");

// DOM Elements
const elements = {
    directoryScreen: document.getElementById('directory-screen'),
    formScreen: document.getElementById('form-screen'),
    mainScreen: document.getElementById('main-screen'),
    migrationModal: document.getElementById('migration-modal'),
    materialsModal: document.getElementById('materials-modal'),
    notesModal: document.getElementById('notes-modal'),

    selectDirBtn: document.getElementById('select-dir-btn'),
    continueBtn: document.getElementById('continue-btn'),
    selectedPath: document.getElementById('selected-path'),
    userForm: document.getElementById('user-form'),
    backToDirBtn: document.getElementById('back-to-dir-btn'),
    csvInput: document.getElementById('csv-input'),
    oppListBody: document.getElementById('opp-list-body'),
    oppViewTitle: document.getElementById('opp-view-title'),
    oppSearchInput: document.getElementById('opp-search-input'),
    closeModalBtn: document.getElementById('close-modal-btn'),
    addNoteBtn: document.getElementById('add-note-btn'),
    newNoteInput: document.getElementById('new-note-input'),
    notesList: document.getElementById('notes-list'),

    activitiesModal: document.getElementById('activities-modal'),
    closeActivitiesModalBtn: document.getElementById('close-activities-modal-btn'),
    activitiesModalTitle: document.getElementById('activities-modal-title'),
    activitiesOppInfoPoc: document.getElementById('activities-opp-info-poc'),
    activitiesOppInfoRfp: document.getElementById('activities-opp-info-rfp'),
    activitiesOppInfoDemo: document.getElementById('activities-opp-info-demo'),

    pocsListBody: document.getElementById('pocs-list-body'),
    addPocRowBtn: document.getElementById('add-poc-row-btn'),

    rfpUrl: document.getElementById('rfp-url'),
    rfpActivitiesBody: document.getElementById('rfp-activities-body'),
    addRfpActivityBtn: document.getElementById('add-rfp-activity-btn'),

    demoDesc: document.getElementById('demo-desc'),
    demoUrl: document.getElementById('demo-url'),
    demoActivitiesBody: document.getElementById('demo-activities-body'),
    addDemoActivityBtn: document.getElementById('add-demo-activity-btn'),

    pocDetailModal: document.getElementById('poc-detail-modal'),
    pocDetailTitle: document.getElementById('poc-detail-title'),
    closePocDetailModalBtn: document.getElementById('close-poc-detail-modal-btn'),
    pocObjective: document.getElementById('poc-objective'),
    pocUseCase: document.getElementById('poc-use-case'),
    pocScopeContainer: document.getElementById('poc-scope-container'),
    pocResourcesContainer: document.getElementById('poc-resources-container'),
    pocTimelineBody: document.getElementById('poc-timeline-body'),
    addPocTimelineBtn: document.getElementById('add-poc-timeline-btn'),
    pocStakeholdersContainer: document.getElementById('poc-stakeholders-container'),
    pocSquadContainer: document.getElementById('poc-squad-container'),
    pocAssumptions: document.getElementById('poc-assumptions'),
    pocFinancials: document.getElementById('poc-financials'),
    pocUrlAcceptance: document.getElementById('poc-url-acceptance'),
    pocUrlContent: document.getElementById('poc-url-content'),

    yesMigrateBtn: document.getElementById('yes-migrate-btn'),
    noMigrateBtn: document.getElementById('no-migrate-btn'),
    successToast: document.getElementById('success-toast'),

    saveSettingsBtn: document.getElementById('save-settings-btn'),
    settingsPathDisplay: document.getElementById('settings-path-display'),
    stagesSubmenu: document.getElementById('stages-submenu'),
    allOppsBtn: document.getElementById('all-opps-btn'),
    favoritesNavBtn: document.getElementById('favorites-nav-btn'),
    changeDirBtn: document.getElementById('change-dir-btn'),
    crmUrlInput: document.getElementById('crm-url-template'),
    themeSelect: document.getElementById('theme-select'),
    languageSelect: document.getElementById('language-select'),
    historyWeek: document.getElementById('history-week'),
    historyMonth: document.getElementById('history-month'),
    historyYear: document.getElementById('history-year'),
    classificationSubmenu: document.getElementById('classification-submenu'),
    licensingSubmenu: document.getElementById('licensing-submenu'),
    oppSearchInput: document.getElementById('opp-search-input'),
    structureBody: document.getElementById('structure-body'),
    addStructureRowBtn: document.getElementById('add-structure-row-btn'),
    saveStructureBtn: document.getElementById('save-structure-btn'),
    resetStructureBtn: document.getElementById('reset-structure-btn'),

    // Attack Plan Elements
    attackPlanModal: document.getElementById('attack-plan-modal'),
    attackPlanModalTitle: document.getElementById('attack-plan-modal-title'),
    closeAttackPlanModalBtn: document.getElementById('close-attack-plan-modal-btn'),
    attackPlanLicensesContainer: document.getElementById('attack-plan-licenses-container'),
    addAttackLicenseBtn: document.getElementById('add-attack-license-btn'),
    attackPlanActivitiesBody: document.getElementById('attack-plan-activities-body'),
    addAttackActivityBtn: document.getElementById('add-attack-activity-btn'),
    attackPlanStrategy: document.getElementById('attack-plan-strategy'),
    attackPlanOwner: document.getElementById('attack-plan-owner'),
    resetAttackPlanBtn: document.getElementById('reset-attack-plan-btn'),
    attackPlanTimelineChart: document.getElementById('attack-plan-timeline-chart'),

    // CSV Mapping Elements
    csvMappingModal: document.getElementById('csv-mapping-modal'),
    csvMappingBody: document.getElementById('csv-mapping-body'),
    closeCsvMappingModalBtn: document.getElementById('close-csv-mapping-modal-btn'),
    confirmCsvMappingBtn: document.getElementById('confirm-csv-mapping-btn'),
    // Account Contacts Elements
    accountContactsModal: document.getElementById('account-contacts-modal'),
    accountContactsModalTitle: document.getElementById('account-contacts-modal-title'),
    closeAccountContactsModalBtn: document.getElementById('close-account-contacts-modal-btn'),
    accountContactsBody: document.getElementById('account-contacts-body'),
    addAccountContactBtn: document.getElementById('add-account-contact-btn'),
    addGeneralNoteBtn: document.getElementById('add-general-note-btn'),
    walkthroughPrepBody: document.getElementById('walkthrough-prep-body'),
    walkthroughFlowBody: document.getElementById('walkthrough-flow-body'),
    addWalkthroughPrepBtn: document.getElementById('add-walkthrough-prep-btn'),
    addWalkthroughFlowBtn: document.getElementById('add-walkthrough-flow-btn'),
    modalOppDetailsGrid: document.getElementById('modal-opp-details-grid'),
    // Global Views Elements
    globalContactsBody: document.getElementById('global-contacts-body'),
    globalContactsSearchInput: document.getElementById('contacts-search-input'),
    accountsWithPlanList: document.getElementById('accounts-with-plan-list'),
    helpBtn: document.getElementById('help-btn'),
    backBtn: document.getElementById('back-btn'),
    oppTableHead: document.getElementById('opp-table-head'),
    detailsModal: document.getElementById('details-modal'),
    detailsContent: document.getElementById('details-content'),
    detailsModalTitle: document.getElementById('details-modal-title'),
    closeDetailsBtn: document.getElementById('close-details-btn'),
    accountUrlInput: document.getElementById('account-url-template'),
    accountsGroupBySelect: document.getElementById('accounts-groupby-select'),
    appVersion: document.getElementById('app-version'),
    updateBadge: document.getElementById('update-badge'),
    updateModal: document.getElementById('update-modal'),
    installUpdateBtn: document.getElementById('install-update-btn'),
    confirmUpdateBtn: document.getElementById('confirm-update-btn'),
    cancelUpdateBtn: document.getElementById('cancel-update-btn'),
    closeUpdateModalBtn: document.getElementById('close-update-modal-btn'),
    updateMessage: document.getElementById('update-message'),
    calendarGrid: document.getElementById('calendar-grid'),
    currentMonthDisplay: document.getElementById('current-month-display'),
    prevMonthBtn: document.getElementById('prev-month-btn'),
    nextMonthBtn: document.getElementById('next-month-btn'),
    responsiblesList: document.getElementById('responsibles-list'),
    oppDescription: document.getElementById('opp-description'),
    meddMList: document.getElementById('medd-m-list'),
    meddEContact: document.getElementById('medd-e-contact'),
    meddERole: document.getElementById('medd-e-role'),
    meddEInfluence: document.getElementById('medd-e-influence'),
    meddESupport: document.getElementById('medd-e-support'),
    meddD1List: document.getElementById('medd-d1-list'),
    meddD2List: document.getElementById('medd-d2-list'),
    meddPList: document.getElementById('medd-p-list'),
    meddIList: document.getElementById('medd-i-list'),
    meddCContact: document.getElementById('medd-c-contact'),
    meddCRole: document.getElementById('medd-c-role'),
    meddCInfluence: document.getElementById('medd-c-influence'),
    meddCValidated: document.getElementById('medd-c-validated'),
    meddC2List: document.getElementById('medd-c2-list'),

    // Front Office Settings
    foApiUrlInput: document.getElementById('fo-api-url'),
    foApiTokenInput: document.getElementById('fo-api-token'),
    foApiTemplateInput: document.getElementById('fo-api-template'),
    foApiAssessmentTemplateInput: document.getElementById('fo-api-assessment-template'),
    foApiHolderInput: document.getElementById('fo-api-holder'),
    generateFoTicketBtn: document.getElementById('generate-poc-doc-btn'),
    viewFoTicketBtn: document.getElementById('view-fo-ticket-btn'),
    ticketViewModal: document.getElementById('ticket-view-modal'),
    ticketViewTitle: document.getElementById('ticket-view-title'),
    ticketViewUrl: document.getElementById('ticket-view-url'),
    ticketIframe: document.getElementById('ticket-iframe'),
    downloadDocxBtn: document.getElementById('download-docx-btn'),
    closeTicketViewBtn: document.getElementById('close-ticket-view-btn'),

    // Redesigned Header Info
    headerDisplayName: document.getElementById('header-display-name'),
    headerDisplayCompany: document.getElementById('header-display-company'),

    // Settings Tabs
    classificationManagerList: document.getElementById('classification-manager-list'),
    newClassificationInput: document.getElementById('new-classification-input'),
    addClassificationBtn: document.getElementById('add-classification-btn'),

    // Sidebar Filter Elements
    dynamicFiltersContainer: document.getElementById('dynamic-filters-container'),
    sidebarFiltersManagerList: document.getElementById('sidebar-filters-manager-list'),
    addSidebarFilterBtn: document.getElementById('add-sidebar-filter-btn'),

    // Resources Elements
    resourcesView: document.getElementById('resources-view'),
    addResourceBtn: document.getElementById('add-resource-btn'),
    resourcesBody: document.getElementById('resources-body'),
    resourcesSearchInput: document.getElementById('resources-search-input'),
    resourceModal: document.getElementById('resource-modal'),
    resourceModalTitle: document.getElementById('resource-modal-title'),
    closeResourceModalBtn: document.getElementById('close-resource-modal-btn'),
    resourceNameInput: document.getElementById('resource-name-input'),
    resourceContentInput: document.getElementById('resource-content-input'),
    saveResourceBtn: document.getElementById('save-resource-btn'),
    browserPathInput: document.getElementById('browser-path'),

    // Assessment Elements
    assessmentQuestList: document.getElementById('assessment-questions-list'),
    assessmentSearchInput: document.getElementById('assessment-search-input'),
    assessmentGeneralNotes: document.getElementById('assessment-general-notes'),
    generateAssessmentDocBtn: document.getElementById('generate-assessment-doc-btn'),
    viewAssessmentPdfBtn: document.getElementById('view-assessment-pdf-btn'),
    downloadAssessmentDocxBtn: document.getElementById('download-assessment-docx-btn'),
    activitiesOppInfoAssessment: document.getElementById('activities-opp-info-assessment'),
    activitiesOppInfoPoc: document.getElementById('activities-opp-info-poc'),
    activitiesOppInfoRfp: document.getElementById('activities-opp-info-rfp'),
    activitiesOppInfoDemo: document.getElementById('activities-opp-info-demo'),
    activitiesOppInfoHandover: document.getElementById('activities-opp-info-handover'),
    isReferenceCaseCheckbox: document.getElementById('is-reference-case-checkbox'),
    referenceKeywords: document.getElementById('reference-keywords'),
    generateHandoverDocBtn: document.getElementById('generate-handover-doc-btn'),
    exportDataBtn: document.getElementById('export-data-btn'),
    importDataBtn: document.getElementById('import-data-btn'),

    // Assessment Structure Management
    assessmentStructureList: document.getElementById('assessment-structure-list'),
    addAssessmentQuestionBtn: document.getElementById('add-assessment-question-btn'),

    // Manager Section Elements
    managerTrigger: document.getElementById('app-logo-trigger'),
    managerView: document.getElementById('manager-view'),
    managerTeamList: document.getElementById('manager-team-list'),
    newMemberName: document.getElementById('new-member-name'),
    addMemberBtn: document.getElementById('add-member-btn'),

    // Calculator Elements
    calcAmount: document.getElementById('calc-amount'),
    calcPercent: document.getElementById('calc-percent'),
    calcExchange: document.getElementById('calc-exchange'),
    calcResult: document.getElementById('calc-result'),
    hideAccountsCb: document.getElementById('hide-accounts-cb'),
    oppPagination: document.getElementById('opp-pagination'),
    oppPrevBtn: document.getElementById('opp-prev-btn'),
    oppNextBtn: document.getElementById('opp-next-btn'),
    oppPageInfo: document.getElementById('opp-page-info'),
    toggleSidebarBtn: document.getElementById('toggle-sidebar-btn'),
    mainLayout: document.querySelector('.main-layout'),

    // MEDDPICC Elements
    appLogo: document.querySelector('.app-logo')
};

// Account Plans Grouping Listener
elements.accountsGroupBySelect.onchange = () => {
    renderAccountsWithPlan();
};

if (elements.toggleSidebarBtn) {
    elements.toggleSidebarBtn.onclick = () => {
        elements.mainLayout.classList.toggle('collapsed');
        const icon = elements.toggleSidebarBtn.querySelector('.toggle-icon-arrow');
        if (elements.mainLayout.classList.contains('collapsed')) {
            elements.toggleSidebarBtn.title = getTranslation('title_show_sidebar');
            if (icon) icon.innerHTML = '&rsaquo;';
        } else {
            elements.toggleSidebarBtn.title = getTranslation('title_hide_sidebar');
            if (icon) icon.innerHTML = '&lsaquo;';
        }
    };
}

if (elements.appLogo) {
    elements.appLogo.onclick = (e) => {
        if (e.detail === 3) {
            console.log("Renderer: Triple click detectado en el logo. Accediendo a la sección de Manager.");
            showView('settings-view');
            showToast("Modo Manager Activado");
        }
    };
}

if (elements.hideAccountsCb) {
    elements.hideAccountsCb.onchange = () => {
        currentConfig.currentPage = 1; // Reset to page 1 when toggling view
        renderOpportunities();
        autoSaveSidebarFilters();
    };
}

if (elements.oppPrevBtn) {
    elements.oppPrevBtn.onclick = () => {
        if (currentConfig.currentPage > 1) {
            currentConfig.currentPage--;
            renderOpportunities();
        }
    };
}
if (elements.oppNextBtn) {
    elements.oppNextBtn.onclick = () => {
        const totalItems = currentConfig.opportunities.length; // Approximate check, real check is in render
        currentConfig.currentPage++;
        renderOpportunities();
    };
}

// Navigation
function showScreen(screenId) {
    console.log(`Renderer: Cambiando a pantalla ${screenId}`);
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(screenId).classList.add('active');
}

function showView(viewId, isBack = false, triggerBtn = null) {
    if (!viewId) return;

    const activeView = document.querySelector('.view.active');
    const currentViewId = activeView ? activeView.id : null;

    if (!isBack && currentViewId && currentViewId !== viewId) {
        currentConfig.viewHistory.push(currentViewId);
    }

    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));

    // Handle active state of navigation buttons
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    const targetView = document.getElementById(viewId);
    if (targetView) targetView.classList.add('active');

    if (viewId === 'resources-view') {
        renderResources();
    }

    if (triggerBtn) {
        triggerBtn.classList.add('active');
    }

    // Show/Hide back button based on history
    if (currentConfig.viewHistory.length > 0) {
        elements.backBtn.classList.remove('hidden');
    } else {
        elements.backBtn.classList.add('hidden');
    }
}

window.goBack = () => {
    if (currentConfig.viewHistory.length > 0) {
        const prevViewId = currentConfig.viewHistory.pop();
        showView(prevViewId, true);
    }
};

elements.backBtn.onclick = window.goBack;

if (elements.addGeneralNoteBtn) {
    elements.addGeneralNoteBtn.onclick = () => window.openGeneralNotes();
}

// Window Controls Logic

// Keyboard Shortcuts
window.goToAccount = (accountId) => {
    currentConfig.activeFilters = {};
    currentConfig.currentFavoritesFilter = false;
    currentConfig.currentSearchQuery = accountId.toLowerCase();
    elements.oppSearchInput.value = accountId;

    renderOpportunities();
    renderDynamicFilters();
    showView('opp-list-view');
};



document.addEventListener('keydown', (e) => {
    // Esc -> close the topmost open modal through its own close button (runs its cleanup)
    if (e.key === 'Escape') {
        const openModals = [...document.querySelectorAll('.modal:not(.hidden)')];
        const topModal = openModals[openModals.length - 1]; // later in the DOM = rendered on top
        const closeBtn = topModal && [...topModal.querySelectorAll('.close-btn, .close-modal-btn')]
            .find(btn => btn.closest('.modal') === topModal);
        if (closeBtn) {
            e.preventDefault();
            closeBtn.click();
        }
        return;
    }
    const typing = e.target.closest('input, textarea, select, [contenteditable="true"]');

    // Ctrl+S -> save pending autosaves now (the forms already save on their own)
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (Object.values(autosaves).some(a => a.isPending())) flushAutosaves();
        else setSaveStatus('saved'); // nothing pending: confirm everything is already saved
        return;
    }
    // Ctrl+Enter in the new-note editor -> add the note
    if (e.ctrlKey && e.key === 'Enter' && e.target.closest('#notes-modal .add-note')) {
        e.preventDefault();
        elements.addNoteBtn.click();
        return;
    }
    // ? -> keyboard shortcuts
    if (e.key === '?' && !typing) {
        e.preventDefault();
        document.getElementById('shortcuts-modal').classList.remove('hidden');
        return;
    }
    // Ctrl+F -> Search
    if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        elements.oppSearchInput.focus();
        elements.oppSearchInput.select();
    }
    // Ctrl+H -> History
    if (e.ctrlKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        showView('notes-history-view');
        renderGlobalNotesHistory();
    }
    // Ctrl+T -> To-Do
    if (e.ctrlKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        showView('todo-view');
    }
    if (e.key === 'F5') {
        location.reload();
    }
});

document.getElementById('close-shortcuts-modal-btn').onclick = () => {
    document.getElementById('shortcuts-modal').classList.add('hidden');
};

// Sidebar Groups Toggles
const setupSidebarToggle = (toggleId, submenuId) => {
    const toggle = document.getElementById(toggleId);
    const submenu = document.getElementById(submenuId);
    if (toggle && submenu) {
        toggle.onclick = () => {
            submenu.classList.toggle('collapsed');
            toggle.classList.toggle('collapsed');
        };
    }
};

setupSidebarToggle('toggle-opp-group', 'opp-group-submenu');
setupSidebarToggle('toggle-ms-group', 'ms-group-submenu');
setupSidebarToggle('toggle-mgmt-group', 'mgmt-group-submenu');
setupSidebarToggle('toggle-config-group', 'config-group-submenu');


// Sidebar Navigation
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-btn');
    if (!btn) return;

    const target = btn.getAttribute('data-target');

    // UI Visual State
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.nav-group-label').forEach(l => l.classList.remove('active'));
    btn.classList.add('active');

    if (target === 'opp-list-view') {
        currentConfig.activeFilters = {};
        currentConfig.currentFavoritesFilter = (btn.id === 'favorites-nav-btn');
        renderOpportunities();
        renderDynamicFilters();
    }
    if (target === 'followup-view') {
        renderFollowup();
    }
    if (target === 'pipeline-view') {
        renderPipeline();
    }
    if (target === 'notes-history-view') {
        renderGlobalNotesHistory();
    }
    if (target === 'activity-calendar-view') {
        renderActivityCalendar();
    }
    if (target === 'global-contacts-view') {
        renderGlobalContacts();
    }
    if (target === 'accounts-with-plan-view') {
        renderAccountsWithPlan();
    }
    if (target === 'settings-view') {
        const tab = btn.getAttribute('data-tab');
        if (tab) {
            switchSettingsTab(tab);
        }
        renderStructureEditor();
        renderSidebarFilterManager();
    }
    if (target === 'resources-view') {
        renderResources();
    }
    showView(target, false, btn);
});

// Search Logic
const renderOpportunitiesDebounced = debounce(renderOpportunities, 150);
elements.oppSearchInput.addEventListener('input', (e) => {
    currentConfig.currentSearchQuery = e.target.value.toLowerCase().trim();
    renderOpportunitiesDebounced();
});

// Calendar Navigation
document.querySelectorAll('.calendar-view-switcher .view-btn').forEach(btn => {
    btn.onclick = () => {
        document.querySelectorAll('.calendar-view-switcher .view-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentConfig.calendarView = btn.getAttribute('data-view');
        renderActivityCalendar();
    };
});

elements.prevMonthBtn.onclick = () => {
    const view = currentConfig.calendarView;
    if (view === 'month' || view === 'agenda') {
        currentConfig.calendarDate.setMonth(currentConfig.calendarDate.getMonth() - 1);
    } else if (view === 'full-week' || view === 'work-week') {
        currentConfig.calendarDate.setDate(currentConfig.calendarDate.getDate() - 7);
    } else if (view === 'day') {
        currentConfig.calendarDate.setDate(currentConfig.calendarDate.getDate() - 1);
    }
    renderActivityCalendar();
};

elements.nextMonthBtn.onclick = () => {
    const view = currentConfig.calendarView;
    if (view === 'month' || view === 'agenda') {
        currentConfig.calendarDate.setMonth(currentConfig.calendarDate.getMonth() + 1);
    } else if (view === 'full-week' || view === 'work-week') {
        currentConfig.calendarDate.setDate(currentConfig.calendarDate.getDate() + 7);
    } else if (view === 'day') {
        currentConfig.calendarDate.setDate(currentConfig.calendarDate.getDate() + 1);
    }
    renderActivityCalendar();
};

elements.helpBtn.onclick = () => {
    window.open('help.html', 'Manual de Ayuda', 'width=1000,height=800');
};


// Tab Switching for Activities Modal
elements.activitiesModal.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const targetTab = btn.getAttribute('data-tab');
        const modal = elements.activitiesModal;

        // Update buttons
        modal.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        // Update content
        modal.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        const activeContent = modal.querySelector(`#${targetTab}`);
        if (activeContent) activeContent.classList.add('active');

        // Initial render for the tab
        if (targetTab === 'tab-assessment') renderAssessmentTab(activeOppId);
        if (targetTab === 'tab-pocs') renderPocsList();
        if (targetTab === 'tab-rfp') renderRfpTab();
        if (targetTab === 'tab-demo') renderDemoTab();
        if (targetTab === 'tab-handover') renderHandoverTab(activeOppId);
    });
});

elements.closeActivitiesModalBtn.onclick = () => {
    flushAutosaves('rfp', 'demo', 'assessment', 'handover');
    elements.activitiesModal.classList.add('hidden');
};


function renderDynamicFilters() {
    elements.dynamicFiltersContainer.innerHTML = '';

    // Update Navigation Highlights
    const hasActiveFilters = Object.keys(currentConfig.activeFilters).length > 0;
    const isFavorites = currentConfig.currentFavoritesFilter;

    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    if (isFavorites) {
        elements.favoritesNavBtn.classList.add('active');
    } else if (!hasActiveFilters) {
        elements.allOppsBtn.classList.add('active');
    }

    currentConfig.sidebarFilters.forEach(filter => {
        if (filter.mode === 'selection') {
            let vals = [];
            let validOpps = currentConfig.opportunities;
            
            if (filter.field === 'accountCategory') {
                vals = currentConfig.accountCategories;
            } else {
                vals = [...new Set(validOpps.map(o => o[filter.field]).filter(Boolean))].sort();
            }

            if (filter.allowedValues && filter.allowedValues.length > 0) {
                vals = vals.filter(v => filter.allowedValues.includes(v));
            }
            automaticOptions = vals.map(v => ({ label: v, value: v, isLogic: false }));
        }

        // 2. Manual rules (Logic part) - Only show buttons if NOT in selection mode
        let manualOptions = [];
        if (filter.mode !== 'selection') {
            manualOptions = (filter.rules || []).map(r => ({ label: r.label, value: r.label, isLogic: true }));
        }

        options = [...manualOptions, ...automaticOptions];

        const activeVals = currentConfig.activeFilters[filter.id] || [];
        const isFullyActive = options.length > 0 && options.every(opt => activeVals.includes(opt.value));
        const isExpanded = currentConfig.expandedFilters.has(filter.id);

        const groupLabel = document.createElement('div');
        groupLabel.className = `nav-group-label ${isExpanded ? '' : 'collapsed'} ${isFullyActive ? 'active' : ''}`;
        groupLabel.id = `toggle-${filter.id}`;
        // Using common color for dynamic filters (Cyan/Blue)
        groupLabel.innerHTML = `<span><i class="fas fa-filter" style="margin-right: 0.5rem; color: #05b9f0;"></i> <span>${escapeHtml(filter.label)}</span></span><span class="toggle-icon">▾</span>`;

        const submenu = document.createElement('div');
        submenu.id = `submenu-${filter.id}`;
        submenu.className = `submenu ${isExpanded ? '' : 'collapsed'}`;

        groupLabel.onclick = () => {
            if (isExpanded) {
                currentConfig.expandedFilters.delete(filter.id);
            } else {
                currentConfig.expandedFilters.add(filter.id);
            }
            renderDynamicFilters();
            autoSaveSidebarFilters();
        };

        options.forEach(opt => {
            const btn = document.createElement('button');
            const isActive = activeVals.includes(opt.value);
            
            btn.className = `submenu-btn ${isActive ? 'active' : ''}`;
            btn.style.display = 'flex';
            btn.style.alignItems = 'center';
            btn.style.gap = '0.5rem';
            
            btn.innerHTML = `
                <div style="min-width: 16px; height: 16px; border: 1px solid var(--glass-border); border-radius: 4px; display: flex; align-items: center; justify-content: center; background: ${isActive ? 'var(--brand-orange)' : 'rgba(255,255,255,0.05)'}; transition: all 0.2s;">
                    ${isActive ? '<span style="color: white; font-size: 0.7rem;">✓</span>' : ''}
                </div>
                <span style="${opt.isLogic ? 'font-weight: 600; font-style: italic;' : ''}">${escapeHtml(opt.label)}</span>
            `;
            
            btn.onclick = () => {
                if (!currentConfig.activeFilters[filter.id]) {
                    currentConfig.activeFilters[filter.id] = [];
                }
                const arr = currentConfig.activeFilters[filter.id];
                const idx = arr.indexOf(opt.value);
                if (idx > -1) {
                    arr.splice(idx, 1);
                    // We keep the empty array to show an empty table as requested
                } else {
                    arr.push(opt.value);
                }
                currentConfig.currentFavoritesFilter = false;
                renderOpportunities();
                renderDynamicFilters();
                showView('opp-list-view', false, btn);
            };
            submenu.appendChild(btn);
        });

        elements.dynamicFiltersContainer.appendChild(groupLabel);
        elements.dynamicFiltersContainer.appendChild(submenu);
    });
}

// Settings Tab Logic
window.switchSettingsTab = (targetTab) => {
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
    const pane = document.getElementById(targetTab);
    if (pane) pane.classList.add('active');

    if (targetTab === 'settings-classifications') renderClassificationManager();
    if (targetTab === 'settings-assessment') renderAssessmentStructureEditor();
};

function renderClassificationManager() {
    elements.classificationManagerList.innerHTML = '';
    currentConfig.accountCategories.forEach(cat => {
        const div = document.createElement('div');
        div.className = 'category-item';
        div.innerHTML = `
            <span>${escapeHtml(cat)}</span>
            <button class="delete-cat-btn" onclick="deleteAccountCategory(${jsArg(cat)})">${getTranslation('btn_delete')}</button>
        `;
        elements.classificationManagerList.appendChild(div);
    });
}

elements.addClassificationBtn.onclick = () => {
    const val = elements.newClassificationInput.value.trim();
    if (val && !currentConfig.accountCategories.includes(val)) {
        currentConfig.accountCategories.push(val);
        elements.newClassificationInput.value = '';
        renderClassificationManager();
        showToast(getTranslation('toast_cat_added'));
    }
};

window.deleteAccountCategory = (cat) => {
    currentConfig.accountCategories = currentConfig.accountCategories.filter(c => c !== cat);
    renderClassificationManager();
    showToast(getTranslation('toast_cat_deleted'));
};

function evaluateRule(itemValue, rule) {
    let val = itemValue;
    let target = rule.value;

    if (rule.type === 'numeric') {
        // Handle values with commas as decimal separators (e.g. "1.234,56" or "50,25")
        const sanitize = (v) => {
            let s = String(v || '0').replace(/[^-0-9,.]/g, '');
            // If both comma and dot exist, assume comma is decimal if it's after the dot
            if (s.includes(',') && s.includes('.')) {
                if (s.indexOf(',') > s.indexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
                else s = s.replace(/,/g, '');
            } else if (s.includes(',')) {
                s = s.replace(',', '.');
            }
            return parseFloat(s) || 0;
        };
        val = sanitize(val);
        target = sanitize(target);
    }
    else if (rule.type === 'boolean') {
        val = (val === true || val === 'true' || val === 'Yes' || val === 1);
        target = (target === true || target === 'true' || target === 'Yes' || target === 1);
    } else if (rule.type === 'text') {
        val = String(val || '').toLowerCase();
        target = String(target || '').toLowerCase();
    }

    switch (rule.operator) {
        case 'eq':
            if (rule.type === 'numeric') return val === target;
            return String(val) === String(target);
        case 'neq':
            if (rule.type === 'numeric') return val !== target;
            return String(val) !== String(target);
        case 'gt': return val > target;
        case 'gte': return val >= target;
        case 'lt': return val < target;
        case 'lte': return val <= target;
        case 'contains': return String(val || '').toLowerCase().includes(String(target || '').toLowerCase());
        case 'not_contains': return !String(val || '').toLowerCase().includes(String(target || '').toLowerCase());
        default: return false;
    }
}

function evaluateRuleGroup(opp, group, defaultField) {
    if (!group.conditions || group.conditions.length === 0) return true;

    if (group.matchType === 'OR') {
        return group.conditions.some(cond => {
            const val = opp[cond.field || defaultField];
            return evaluateRule(val, cond);
        });
    } else {
        // AND
        return group.conditions.every(cond => {
            const val = opp[cond.field || defaultField];
            return evaluateRule(val, cond);
        });
    }
}

function renderSidebarFilterManager() {
    elements.sidebarFiltersManagerList.innerHTML = '';

    currentConfig.sidebarFilters.forEach((filter, fIdx) => {
        const isExpanded = currentConfig.expandedManagerFilterId === filter.id;
        const card = document.createElement('div');
        card.className = `filter-manager-card ${isExpanded ? 'expanded' : 'collapsed'}`;

        let fieldsHtml = currentConfig.dataStructure.map(s =>
            `<option value="${escapeHtml(s.header)}" ${filter.field === s.header ? 'selected' : ''}>${escapeHtml(s.header)}</option>`
        ).join('');
        fieldsHtml = `<option value="accountCategory" ${filter.field === 'accountCategory' ? 'selected' : ''}>${getTranslation('label_account_category')}</option>` + fieldsHtml;

        card.innerHTML = `
            <div class="filter-manager-header">
                <div style="display: flex; align-items: center; gap: 1rem;">
                    <span class="toggle-icon" style="transform: rotate(${isExpanded ? '0' : '-90'}deg)">▼</span>
                    <strong>${escapeHtml(filter.label || getTranslation('btn_new_group'))}</strong>
                    <span style="font-size: 0.8rem; opacity: 0.6;">(${filter.mode === 'logic' ? getTranslation('type_formula') : getTranslation('mode_selection')}: ${escapeHtml(filter.field)})</span>
                </div>
                <button class="delete-cat-btn" onclick="event.stopPropagation(); deleteSidebarFilter(${fIdx})">${getTranslation('btn_delete')}</button>
            </div>
            
            <div class="filter-manager-body" style="display: ${isExpanded ? 'block' : 'none'};">
                <div class="form-group">
                    <label>${getTranslation('label_sidebar_tag')}</label>
                    <input type="text" class="form-input" value="${escapeHtml(filter.label)}" 
                        onchange="updateFilterProp(${fIdx}, 'label', this.value)">
                </div>

                <div class="form-group" style="margin-top: 1rem;">
                    <label>${getTranslation('label_filter_mode')}</label>
                    <select class="form-input" onchange="updateFilterProp(${fIdx}, 'mode', this.value); renderSidebarFilterManager();">
                        <option value="selection" ${filter.mode === 'selection' ? 'selected' : ''}>${getTranslation('mode_selection')}</option>
                        <option value="logic" ${filter.mode === 'logic' ? 'selected' : ''}>${getTranslation('mode_logic')}</option>
                    </select>
                </div>
                
                <div class="form-group" style="margin-top: 1rem;">
                    <label>${getTranslation('label_base_variable')}</label>
                    <select class="form-input" onchange="updateFilterProp(${fIdx}, 'field', this.value); renderSidebarFilterManager();">
                        ${fieldsHtml}
                    </select>
                </div>

                ${filter.mode === 'selection' ? `
                    <div class="form-group" style="margin-top: 1rem;">
                        <label style="font-weight: bold; margin-bottom: 0.5rem; display: block;">${getTranslation('label_limit_values')}</label>
                        <div class="multi-select-list" style="max-height: 150px; overflow-y: auto; border: 1px solid var(--glass-border); padding: 10px; border-radius: 8px; background: rgba(0,0,0,0.3); display: flex; flex-direction: column; gap: 4px;">
                            ${(() => {
                                let availableVals = [];
                                if (filter.field === 'accountCategory') {
                                    availableVals = currentConfig.accountCategories;
                                } else {
                                    availableVals = [...new Set(currentConfig.opportunities.map(o => o[filter.field]).filter(Boolean))].sort();
                                }
                                const currentAllowed = filter.allowedValues || [];
                                return availableVals.length > 0 ? availableVals.map(v => `
                                    <label style="display: flex; align-items: center; gap: 8px; font-size: 0.75rem; cursor: pointer; color: var(--text-secondary);">
                                        <input type="checkbox" value="${escapeHtml(v)}" ${currentAllowed.includes(v) ? 'checked' : ''} 
                                            onchange="updateFilterAllowedValues(${fIdx}, this)" style="width: 14px; height: 14px; accent-color: var(--brand-orange);">
                                        <span>${escapeHtml(v)}</span>
                                    </label>
                                `).join('') : `<span style="font-size: 0.7rem; opacity: 0.5;">${getTranslation('label_no_values')}</span>`;
                            })()}
                        </div>
                        <p style="font-size: 0.7rem; opacity: 0.5; margin-top: 0.5rem;">${getTranslation('label_logic_filter_desc')}</p>
                    </div>
                ` : ''}

                ${filter.mode === 'logic' ? `
                    <div class="logic-rules-container" style="margin-top: 1.5rem; border-top: 1px solid var(--glass-border); padding-top: 1rem;">
                        <label style="font-weight: bold; margin-bottom: 0.5rem; display: block;">${getTranslation('label_manual_rules')}</label>
                        <div id="rules-list-${fIdx}"></div>
                        <button class="secondary-btn small" style="margin-top: 0.5rem;" onclick="addLogicRule(${fIdx})">${getTranslation('btn_add_logic_rule')}</button>
                    </div>
                ` : ''}
            </div>
            </div>
        `;

        const header = card.querySelector('.filter-manager-header');
        header.onclick = () => {
            currentConfig.expandedManagerFilterId = isExpanded ? null : filter.id;
            renderSidebarFilterManager();
        };

        elements.sidebarFiltersManagerList.appendChild(card);

        if (true) { // Now both modes can have rules
            const rulesList = document.getElementById(`rules-list-${fIdx}`);
            if (rulesList) {
                (filter.rules || []).forEach((rule, rIdx) => {
                const groupDiv = document.createElement('div');
                groupDiv.className = 'filter-rule-group-card';
                groupDiv.innerHTML = `
                    <div style="display: flex; gap: 0.5rem; align-items: center; margin-bottom: 0.5rem;">
                        <input type="text" class="form-input" placeholder="${getTranslation('placeholder_btn_label')}" value="${escapeHtml(rule.label)}" 
                            onchange="updateRuleGroupProp(${fIdx}, ${rIdx}, 'label', this.value)" style="font-weight: bold;">
                        <select class="form-input" onchange="updateRuleGroupProp(${fIdx}, ${rIdx}, 'matchType', this.value)" style="width: auto;">
                            <option value="AND" ${rule.matchType === 'AND' ? 'selected' : ''}>${getTranslation('opt_and') || 'Y (AND)'}</option>
                            <option value="OR" ${rule.matchType === 'OR' ? 'selected' : ''}>${getTranslation('opt_or') || 'O (OR)'}</option>
                        </select>
                        <button class="delete-cat-btn" onclick="deleteRuleGroup(${fIdx}, ${rIdx})">×</button>
                    </div>
                    <div class="conditions-container" id="conditions-${fIdx}-${rIdx}"></div>
                    <button class="secondary-btn small" onclick="addCondition(${fIdx}, ${rIdx})">${getTranslation('btn_add_condition') || '+ Condición'}</button>
                `;
                rulesList.appendChild(groupDiv);

                const conditionsContainer = document.getElementById(`conditions-${fIdx}-${rIdx}`);
                (rule.conditions || []).forEach((cond, cIdx) => {
                    const condDiv = document.createElement('div');
                    condDiv.className = 'filter-rule-item condition-item';

                    let colOptions = currentConfig.dataStructure.map(s =>
                        `<option value="${escapeHtml(s.header)}" ${cond.field === s.header ? 'selected' : ''}>${escapeHtml(s.header)}</option>`
                    ).join('');
                    colOptions = `<option value="" ${!cond.field ? 'selected' : ''}>[Default: ${escapeHtml(filter.field)}]</option>` + colOptions;

                    const isListOperator = cond.operator === 'in' || cond.operator === 'not_in';
                    const fieldForValues = cond.field || filter.field;
                    
                    let valueControlHtml = '';
                    if (isListOperator) {
                        let availableValues = [];
                        if (fieldForValues === 'accountCategory') {
                            availableValues = currentConfig.accountCategories;
                        } else {
                            availableValues = [...new Set(currentConfig.opportunities.map(o => o[fieldForValues]).filter(Boolean))].sort();
                        }
                        
                        const selectedValues = String(cond.value || '').split(',').map(s => s.trim()).filter(Boolean);
                        
                        valueControlHtml = `
                            <div class="multi-select-list" style="flex: 1; min-width: 150px; max-height: 120px; overflow-y: auto; border: 1px solid var(--glass-border); padding: 8px; border-radius: 8px; background: rgba(0,0,0,0.3); display: flex; flex-direction: column; gap: 4px;">
                                ${availableValues.length > 0 ? availableValues.map(v => `
                                    <label style="display: flex; align-items: center; gap: 8px; font-size: 0.75rem; cursor: pointer; color: var(--text-secondary); white-space: nowrap;">
                                        <input type="checkbox" value="${escapeHtml(v)}" ${selectedValues.includes(v) ? 'checked' : ''} 
                                            onchange="updateConditionListValue(${fIdx}, ${rIdx}, ${cIdx}, this)" style="width: 14px; height: 14px; accent-color: var(--brand-orange);">
                                        <span>${escapeHtml(v)}</span>
                                    </label>
                                `).join('') : `<span style="font-size: 0.7rem; opacity: 0.5;">${getTranslation('msg_no_values')}</span>`}
                            </div>
                        `;
                    } else {
                        valueControlHtml = `
                            <input type="text" class="form-input" placeholder="${getTranslation('placeholder_value')}" value="${escapeHtml(cond.value)}" 
                                onchange="updateConditionProp(${fIdx}, ${rIdx}, ${cIdx}, 'value', this.value)" style="flex: 1;">
                        `;
                    }

                    condDiv.innerHTML = `
                        <select class="form-input" onchange="updateConditionProp(${fIdx}, ${rIdx}, ${cIdx}, 'field', this.value); renderSidebarFilterManager();" style="width: auto; min-width: 120px;">
                            ${colOptions}
                        </select>
                        <select class="form-input" onchange="updateConditionProp(${fIdx}, ${rIdx}, ${cIdx}, 'type', this.value); renderSidebarFilterManager();" style="width: auto;">
                            <option value="text" ${cond.type === 'text' ? 'selected' : ''}>${getTranslation('opt_type_text')}</option>
                            <option value="numeric" ${cond.type === 'numeric' ? 'selected' : ''}>${getTranslation('opt_type_numeric')}</option>
                            <option value="boolean" ${cond.type === 'boolean' ? 'selected' : ''}>${getTranslation('opt_type_bool')}</option>
                        </select>
                        <select class="form-input" onchange="updateConditionProp(${fIdx}, ${rIdx}, ${cIdx}, 'operator', this.value); renderSidebarFilterManager();" style="width: auto;">
                            <option value="eq" ${cond.operator === 'eq' ? 'selected' : ''}>==</option>
                            <option value="neq" ${cond.operator === 'neq' ? 'selected' : ''}>!=</option>
                            <option value="gt" ${cond.operator === 'gt' ? 'selected' : ''}>></option>
                            <option value="gte" ${cond.operator === 'gte' ? 'selected' : ''}>>=</option>
                            <option value="lt" ${cond.operator === 'lt' ? 'selected' : ''}><</option>
                            <option value="lte" ${cond.operator === 'lte' ? 'selected' : ''}><=</option>
                            <option value="contains" ${cond.operator === 'contains' ? 'selected' : ''}>${getTranslation('opt_contains')}</option>
                            <option value="not_contains" ${cond.operator === 'not_contains' ? 'selected' : ''}>${getTranslation('opt_not_contains')}</option>
                        </select>
                        ${valueControlHtml}
                        <button class="delete-cat-btn" onclick="deleteCondition(${fIdx}, ${rIdx}, ${cIdx})">×</button>
                    `;
                    conditionsContainer.appendChild(condDiv);
                });
            });
        }
    }
});
}

window.updateFilterProp = (fIdx, prop, val) => {
    currentConfig.sidebarFilters[fIdx][prop] = val;
    if (prop === 'mode' && val === 'logic' && (!currentConfig.sidebarFilters[fIdx].rules || currentConfig.sidebarFilters[fIdx].rules.length === 0)) {
        currentConfig.sidebarFilters[fIdx].rules = [{ label: 'Nuevo Botón', matchType: 'AND', conditions: [{ operator: 'eq', value: '', type: 'text' }] }];
    }
    autoSaveSidebarFilters();
};

window.addSecondaryFilter = (fIdx) => {
    const filter = currentConfig.sidebarFilters[fIdx];
    if (!filter.secondaryFilters) filter.secondaryFilters = [];
    filter.secondaryFilters.push({ field: '', allowedValues: [] });
    renderSidebarFilterManager();
    renderDynamicFilters();
    autoSaveSidebarFilters();
};

window.deleteSecondaryFilter = (fIdx, sfIdx) => {
    currentConfig.sidebarFilters[fIdx].secondaryFilters.splice(sfIdx, 1);
    renderSidebarFilterManager();
    renderDynamicFilters();
    renderOpportunities();
    autoSaveSidebarFilters();
};

window.updateSecondaryFilterProp = (fIdx, sfIdx, prop, val) => {
    currentConfig.sidebarFilters[fIdx].secondaryFilters[sfIdx][prop] = val;
    if (prop === 'field') currentConfig.sidebarFilters[fIdx].secondaryFilters[sfIdx].allowedValues = [];
    renderDynamicFilters();
    renderOpportunities();
    autoSaveSidebarFilters();
};

window.updateFilterSecondaryAllowedValues = (fIdx, sfIdx, checkbox) => {
    const filter = currentConfig.sidebarFilters[fIdx];
    const sf = filter.secondaryFilters[sfIdx];
    if (!sf.allowedValues) sf.allowedValues = [];
    
    const val = String(checkbox.value);
    if (checkbox.checked) {
        if (!sf.allowedValues.some(v => String(v) === val)) {
            sf.allowedValues.push(val);
        }
    } else {
        sf.allowedValues = sf.allowedValues.filter(v => String(v) !== val);
    }
    renderSidebarFilterManager();
    renderDynamicFilters();
    renderOpportunities();
    autoSaveSidebarFilters();
};

window.updateRuleGroupProp = (fIdx, rIdx, prop, val) => {
    currentConfig.sidebarFilters[fIdx].rules[rIdx][prop] = val;
    autoSaveSidebarFilters();
};

window.updateConditionProp = (fIdx, rIdx, cIdx, prop, val) => {
    currentConfig.sidebarFilters[fIdx].rules[rIdx].conditions[cIdx][prop] = val;
    autoSaveSidebarFilters();
};

window.updateConditionListValue = (fIdx, rIdx, cIdx, checkbox) => {
    const cond = currentConfig.sidebarFilters[fIdx].rules[rIdx].conditions[cIdx];
    let vals = String(cond.value || '').split(',').map(s => s.trim()).filter(Boolean);
    
    if (checkbox.checked) {
        if (!vals.includes(checkbox.value)) vals.push(checkbox.value);
    } else {
        vals = vals.filter(v => v !== checkbox.value);
    }
    
    cond.value = vals.join(', ');
    autoSaveSidebarFilters();
};

window.updateFilterAllowedValues = (fIdx, checkbox) => {
    const filter = currentConfig.sidebarFilters[fIdx];
    if (!filter.allowedValues) filter.allowedValues = [];
    
    if (checkbox.checked) {
        if (!filter.allowedValues.includes(checkbox.value)) filter.allowedValues.push(checkbox.value);
    } else {
        filter.allowedValues = filter.allowedValues.filter(v => v !== checkbox.value);
    }
    autoSaveSidebarFilters();
};

window.deleteSidebarFilter = (fIdx) => {
    const filterId = currentConfig.sidebarFilters[fIdx].id;
    if (currentConfig.expandedManagerFilterId === filterId) {
        currentConfig.expandedManagerFilterId = null;
    }
    currentConfig.sidebarFilters.splice(fIdx, 1);
    renderSidebarFilterManager();
    autoSaveSidebarFilters();
};

window.deleteRuleGroup = (fIdx, rIdx) => {
    currentConfig.sidebarFilters[fIdx].rules.splice(rIdx, 1);
    renderSidebarFilterManager();
    autoSaveSidebarFilters();
};

window.addLogicRule = (fIdx) => {
    if (!currentConfig.sidebarFilters[fIdx].rules) currentConfig.sidebarFilters[fIdx].rules = [];
    currentConfig.sidebarFilters[fIdx].rules.push({ label: 'Nuevo Botón', matchType: 'AND', conditions: [{ operator: 'eq', value: '', type: 'text' }] });
    renderSidebarFilterManager();
    autoSaveSidebarFilters();
};

window.addCondition = (fIdx, rIdx) => {
    if (!currentConfig.sidebarFilters[fIdx].rules[rIdx].conditions) currentConfig.sidebarFilters[fIdx].rules[rIdx].conditions = [];
    currentConfig.sidebarFilters[fIdx].rules[rIdx].conditions.push({ operator: 'eq', value: '', type: 'text' });
    renderSidebarFilterManager();
    autoSaveSidebarFilters();
};

window.deleteCondition = (fIdx, rIdx, cIdx) => {
    currentConfig.sidebarFilters[fIdx].rules[rIdx].conditions.splice(cIdx, 1);
    renderSidebarFilterManager();
    autoSaveSidebarFilters();
};

elements.addSidebarFilterBtn.onclick = () => {
    const newId = 'filter-' + Date.now();
    currentConfig.sidebarFilters.push({ id: newId, label: 'Nuevo Grupo', mode: 'selection', field: 'Stage' });
    currentConfig.expandedManagerFilterId = newId; // Auto-expand the new filter
    renderSidebarFilterManager();
    autoSaveSidebarFilters();
};

async function autoSaveSidebarFilters() {
    // Save to global settings (as fallback)
    await window.electronAPI.saveSettings({
        sidebarFilters: currentConfig.sidebarFilters,
        hideAccountHeaders: elements.hideAccountsCb.checked
    });

    // Save to directory-specific filters.json for persistence within the project
    if (currentConfig.directory) {
        try {
            const filtersData = {
                sidebarFilters: currentConfig.sidebarFilters,
                expandedFilters: Array.from(currentConfig.expandedFilters || []),
                hideAccountHeaders: elements.hideAccountsCb.checked,
                currentSort: currentConfig.currentSort
            };
            await window.electronAPI.saveFile(currentConfig.directory, 'filters.json', filtersData);
        } catch (e) {
            console.error("Error saving directory-specific filters:", e);
        }
    }
}

// App Initialization
async function init() {
    // Version Display
    try {
        const version = await window.electronAPI.getAppVersion();
        if (elements.appVersion) elements.appVersion.textContent = `v${version}`;
    } catch (e) {
        console.error("Error fetching version:", e);
    }

    // Auto-update notifications
    if (window.electronAPI.onUpdateAvailable) {
        window.electronAPI.onUpdateAvailable((info) => {
            elements.updateBadge.classList.remove('hidden');
            elements.updateBadge.title = `Nueva versión v${info.version} disponible`;
            elements.updateBadge.onclick = () => {
                elements.updateMessage.textContent = getTranslation('msg_update_available_version', { version: info.version });
                elements.confirmUpdateBtn.classList.remove('hidden');
                elements.confirmUpdateBtn.textContent = getTranslation('btn_download');
                elements.confirmUpdateBtn.onclick = async () => {
                    try {
                        elements.confirmUpdateBtn.textContent = getTranslation('btn_starting');
                        elements.confirmUpdateBtn.disabled = true;
                        await window.electronAPI.downloadUpdate();
                    } catch (err) {
                        console.error("Renderer: downloadUpdate failed", err);
                        showToast(getTranslation('toast_download_start_failed', { error: err.message }), 'error');
                        elements.confirmUpdateBtn.disabled = false;
                        elements.confirmUpdateBtn.textContent = getTranslation('btn_retry');
                    }
                };
                elements.updateModal.classList.remove('hidden');
            };
        });
    }

    if (window.electronAPI.onUpdateProgress) {
        window.electronAPI.onUpdateProgress((progress) => {
            elements.updateMessage.textContent = `${getTranslation('msg_downloading') || 'Descargando'}: ${Math.round(progress.percent)}% (${(progress.bytesPerSecond / 1024 / 1024).toFixed(2)} MB/s)`;
            elements.confirmUpdateBtn.textContent = (getTranslation('msg_downloading') || "Descargando") + "...";
            elements.confirmUpdateBtn.disabled = true;
        });
    }

    if (window.electronAPI.onUpdateDownloaded) {
        window.electronAPI.onUpdateDownloaded(() => {
            elements.updateBadge.classList.add('downloaded');
            elements.updateBadge.title = "Actualización descargada y lista para instalar";

            const showInstallPrompt = () => {
                elements.updateMessage.textContent = getTranslation('msg_update_downloaded_restart');
                elements.confirmUpdateBtn.classList.remove('hidden');
                elements.confirmUpdateBtn.disabled = false;
                elements.confirmUpdateBtn.textContent = (getTranslation('btn_restart_install') || "Reiniciar e Instalar");
                elements.confirmUpdateBtn.onclick = () => {
                    window.electronAPI.installUpdate();
                };
                elements.updateModal.classList.remove('hidden');
            };

            elements.updateBadge.onclick = showInstallPrompt;

            // If the modal is currently showing the download progress, update it to the install prompt
            if (!elements.updateModal.classList.contains('hidden')) {
                showInstallPrompt();
            }
            showToast(getTranslation('toast_update_ready'));
        });
    }

    if (window.electronAPI.onUpdateError) {
        window.electronAPI.onUpdateError((err) => {
            console.error("Update error:", err);
            showToast(getTranslation('toast_update_error', { error: err }));
            elements.updateModal.classList.add('hidden');
            elements.confirmUpdateBtn.disabled = false;
            elements.confirmUpdateBtn.textContent = (getTranslation('btn_retry') || "Reintentar");
        });
    }

    elements.closeUpdateModalBtn.onclick = () => elements.updateModal.classList.add('hidden');
    elements.cancelUpdateBtn.onclick = () => elements.updateModal.classList.add('hidden');

    try {
        const settings = await window.electronAPI.getSettings();
        if (settings) {
            currentConfig.settings = settings;
            currentConfig.crmUrlTemplate = settings.crmUrlTemplate || '';
            currentConfig.accountUrlTemplate = settings.accountUrlTemplate || '';
            const theme = settings.theme || 'auto';
            if (elements.crmUrlInput) elements.crmUrlInput.value = currentConfig.crmUrlTemplate;
            if (elements.accountUrlInput) elements.accountUrlInput.value = currentConfig.accountUrlTemplate;
            if (elements.foApiUrlInput) elements.foApiUrlInput.value = settings.foApiUrl || '';
            if (elements.foApiTokenInput) elements.foApiTokenInput.value = settings.foApiToken || '';
            if (elements.foApiTemplateInput) elements.foApiTemplateInput.value = settings.foApiTemplate || '';
            if (elements.foApiAssessmentTemplateInput) elements.foApiAssessmentTemplateInput.value = settings.foApiAssessmentTemplate || '';
            if (elements.foApiHolderInput) elements.foApiHolderInput.value = settings.foApiHolder || '';
            if (elements.browserPathInput) elements.browserPathInput.value = settings.browserPath || '';
            elements.themeSelect.value = theme;
            applyTheme(theme);
            if (settings.language) {
                elements.languageSelect.value = settings.language;
            }
            applyLanguage(elements.languageSelect.value);

            currentConfig.responsibles = settings.responsibles || [];
            currentConfig.accountCategories = settings.accountCategories || ['Anchor Account', 'Key Account', 'Partner', 'Tactical Account'];
            if (settings.sidebarFilters) currentConfig.sidebarFilters = settings.sidebarFilters;
            if (settings.hideAccountHeaders && elements.hideAccountsCb) {
                elements.hideAccountsCb.checked = settings.hideAccountHeaders;
            }
            updateResponsiblesList();

            if (settings.lastDirectory) {
                currentConfig.directory = settings.lastDirectory;
                elements.settingsPathDisplay.textContent = currentConfig.directory;

                // Check if directory actually exists and has data
                const dirStatus = await window.electronAPI.checkDirectory(settings.lastDirectory);
                if (!dirStatus.exists || dirStatus.empty) {
                    console.warn("Renderer: Directorio no válido o vacío, redirigiendo a configuración.");
                    showScreen('directory-screen');
                    return;
                }

                const loaded = await loadAllData(settings.lastDirectory);
                if (loaded && currentConfig.user) {
                    updateHeaderInfo();
                    renderDynamicFilters();
                    // Initialize collapsed accounts (all collapsed by default)
                    currentConfig.collapsedAccounts = new Set();
                    currentConfig.opportunities.forEach(opp => {
                        const accId = opp['Account ID'];
                        if (accId) currentConfig.collapsedAccounts.add(accId);
                    });

                    renderOpportunities();
                    renderStructureEditor();
                    showScreen('main-screen');
                } else {
                    showScreen('form-screen');
                }
            } else {
                // No directory in settings, first boot
                showScreen('directory-screen');
            }
        } else {
            // No settings at all, first boot
            showScreen('directory-screen');
        }
    } catch (error) {
        console.error("Renderer Init Error:", error);
    }
}

async function loadAllData(dir) {
    try {
        const userData = await window.electronAPI.loadFile(dir, 'config.json');
        currentConfig.user = userData || {};

        // Sync templates from config.json if they exist
        if (userData) {
            if (userData.crmUrlTemplate) currentConfig.crmUrlTemplate = userData.crmUrlTemplate;
            if (userData.accountUrlTemplate) currentConfig.accountUrlTemplate = userData.accountUrlTemplate;
            if (elements.crmUrlInput) elements.crmUrlInput.value = currentConfig.crmUrlTemplate;
            if (elements.accountUrlInput) elements.accountUrlInput.value = currentConfig.accountUrlTemplate;

            // Sync API settings from config.json
            if (userData.foApiUrl && elements.foApiUrlInput) elements.foApiUrlInput.value = userData.foApiUrl;
            if (userData.foApiToken && elements.foApiTokenInput) elements.foApiTokenInput.value = userData.foApiToken;
            if (userData.foApiTemplate && elements.foApiTemplateInput) elements.foApiTemplateInput.value = userData.foApiTemplate;
            if (userData.foApiHolder && elements.foApiHolderInput) elements.foApiHolderInput.value = userData.foApiHolder;
        }

        const opps = await window.electronAPI.loadFile(dir, 'opportunities.json');
        currentConfig.opportunities = opps || [];

        const notes = await window.electronAPI.loadFile(dir, 'notes.json');
        currentConfig.notes = notes || {};
        Object.values(currentConfig.notes).forEach(list => (list || []).forEach(note => {
            note.text = unwrapEditorMarkup(note.text);
        }));

        const materials = await window.electronAPI.loadFile(dir, 'materials.json');
        currentConfig.materials = materials || {};

        const accounts = await window.electronAPI.loadFile(dir, 'accounts.json');
        currentConfig.accounts = accounts || {};

        const favorites = await window.electronAPI.loadFile(dir, 'favorites.json');
        currentConfig.favorites = favorites || [];

        currentConfig.importChanges = (await window.electronAPI.loadFile(dir, IMPORT_CHANGES_FILE)) || {};

        const resourcesData = await window.electronAPI.loadFile(dir, 'resources.json');
        currentConfig.resources = resourcesData || [];

        const structure = await window.electronAPI.loadFile(dir, 'structure.json');
        if (structure) {
            currentConfig.dataStructure = structure;
        } else {
            // Default structure with visibility
            currentConfig.dataStructure = [
                { header: "Account Name", dummy: "Ejemplo Cuenta", visible: true },
                { header: "Account ID", dummy: "ACC-456", visible: true },
                { header: "Opportunity Name", dummy: "Mi Gran Oportunidad", visible: true },
                { header: "Sales Organization", dummy: "LATAM", visible: false },
                { header: "Lead Solution Architect", dummy: "Juan Perez", visible: false },
                { header: "Opportunity ID", dummy: "OPP-123", visible: true },
                { header: "Amount Currency", dummy: "USD", visible: false },
                { header: "Amount", dummy: "50000", visible: true },
                { header: "Close Date", dummy: "2026-12-31", visible: false },
                { header: "Stage", dummy: "Qualified", visible: true },
                { header: "Created Date", dummy: "2026-02-05", visible: false },
                { header: "Sales Bookings Currency", dummy: "USD", visible: false },
                { header: "Sales Bookings", dummy: "50000", visible: false },
                { header: "Primary Contact", dummy: "Maria Gomez", visible: false },
                { header: "Industry", dummy: "Finance", visible: false }
            ];
        }

        const assessmentStruct = await window.electronAPI.loadFile(dir, 'assessment_structure.json');
        if (assessmentStruct) {
            // Ensure every question has a 'type', default to 'open' if missing (migration)
            currentConfig.assessmentStructure = assessmentStruct.map(q => ({
                ...q,
                type: q.type || 'open'
            }));
        } else {
            // Default Assessment Structure
            currentConfig.assessmentStructure = [
                { id: "2.1", stage: "2.1", area: "Diseño", question: "¿Cuenta actualmente con algún sistema de diseño documental?", type: "closed" },
                { id: "2.2", stage: "2.2", area: "Diseño", question: "¿Qué tipo de producción necesitan? (on demand, batch, ambas)", type: "open" },
                { id: "2.3", stage: "2.3", area: "Diseño", question: "¿Qué tipo de inputs tienen en su producción?", type: "open" },
                { id: "2.4", stage: "2.4", area: "Diseño", question: "¿Qué tipos de formatos necesitan generar (PDF, PCL, PS, otro)?", type: "open" },
                { id: "2.5", stage: "2.5", area: "Diseño", question: "¿Cuántas plantillas de comunicaciones tienen actualmente?", type: "quantity" },
                { id: "2.6", stage: "2.6", area: "Producción", question: "¿La información para la generación de comunicaciones se entregará a partir de sus core systems o Quadient tiene que ir a recuperarla?", type: "open" },
                { id: "2.7", stage: "2.7", area: "Producción", question: "Por favor describa el escenario básico de producción de comunicaciones", type: "open" },
                { id: "2.8", stage: "2.8", area: "Composición de documentos vía web", question: "¿Se necesita que usuarios de negocio creen o modifiquen plantillas desde una interfaz de usuario web?", type: "closed" },
                { id: "2.9", stage: "2.9", area: "Composición de documentos vía web", question: "¿Se necesita que usuarios de oficina puedan utilizar las plantillas para generación documental bajo demanda? (Por ejemplo, contratos o pólizas a partir de una plantilla)", type: "closed" },
                { id: "2.10", stage: "2.10", area: "Email", question: "¿Se espera realizar envíos de emails?", type: "closed" },
                { id: "2.11", stage: "2.11", area: "Email", question: "¿Estos emails llevan archivos adjuntos?", type: "closed" },
                { id: "2.12", stage: "2.12", area: "SMS", question: "¿Se espera realizar envíos de sms?", type: "closed" },
                { id: "2.13", stage: "2.13", area: "Whatsapp", question: "¿Se espera realizar push a whatsapp?", type: "closed" },
                { id: "2.14", stage: "2.14", area: "Aplicaciones móviles y Web (HTML5)", question: "¿Actualmente cuenta con una aplicación web o móvil? ¿Si sí, en qué está desarrollada?", type: "open" },
                { id: "2.15", stage: "2.15", area: "Aplicaciones móviles y Web (HTML5)", question: "¿Desean entregar contenido a su aplicación web o móvil? (¿por ejemplo, estado de cuenta interactivo, cotizadores, formularios de contratación?", type: "closed" },
                { id: "2.16", stage: "2.16", area: "Aplicaciones móviles y Web (HTML5)", question: "¿Desean realizar envíos de push notifications?", type: "closed" },
                { id: "2.17", stage: "2.17", area: "Orquestación", question: "¿Cuenta o tiene planeada la realización de una orquestación de envíos de comunicaciones? (por ejemplo, si un cliente no abre un correo electrónico enviarle un sms)", type: "closed" },
                { id: "2.18", stage: "2.18", area: "Orquestación", question: "¿Que canales planean manejar dentro de la orquestación de la jornada del cliente? (por ejemplo, email, sms, whatsapp, impreso)", type: "open" },
                { id: "2.19", stage: "2.19", area: "Customer Experience", question: "¿Existe la necesidad de mapear la experiencia del usuario en una interfaz web?", type: "closed" },
                { id: "2.20", stage: "2.20", area: "Customer Experience", question: "¿Cuenta con una herramienta de mapeo de la jornada de clientes?", type: "closed" },
                { id: "2.21", stage: "2.21", area: "Archiving", question: "¿Cuenta con alguna herramienta de archiving?", type: "closed" },
                { id: "2.22", stage: "2.22", area: "Archiving", question: "¿Necesita almacenar los archivos producidos por Quadient?", type: "closed" },
                { id: "2.23", stage: "2.23", area: "Archiving", question: "¿En qué formato necesita almacenarlos?", type: "open" },
                { id: "3.1", stage: "3.1", area: "Diseño", question: "¿Cuántos analistas/programadores trabajan concurrentemente con diseño documental?", type: "quantity" },
                { id: "3.2", stage: "3.2", area: "Diseño", question: "¿Necesitan manejo de espacios en blanco?", type: "closed" },
                { id: "3.3", stage: "3.3", area: "Diseño", question: "¿Cuántas plantillas de comunicaciones tienen actualmente?", type: "quantity" },
                { id: "3.4", stage: "3.4", area: "Diseño", question: "¿Qué cantidad de páginas (lado de una hoja) son producidas o se esperan producir por año?", type: "quantity" },
                { id: "3.5", stage: "3.5", area: "Diseño", question: "¿Hay que migrar estas viejas plantillas o se espera que convivan los dos sistemas?", type: "closed" },
                { id: "3.6", stage: "3.6", area: "Producción", question: "¿Cuál es el pico más alto de producción?", type: "quantity" },
                { id: "3.7", stage: "3.7", area: "Producción", question: "¿Cuáles son los SLA definido para la producción de comunicaciones?", type: "open" },
                { id: "3.8", stage: "3.8", area: "Composición de documentos vía Web", question: "¿Cuántos usuarios/departamentos van a colaborar (crear o modificar) con el contenido de las plantillas?", type: "quantity" },
                { id: "3.9", stage: "3.9", area: "Composición de documentos vía Web", question: "¿Se espera que cada departamento/línea de negocio pueda crear o modificar las plantillas y que no sean visibles para los demás departamentos?", type: "closed" },
                { id: "3.10", stage: "3.10", area: "Composición de documentos vía Web", question: "¿Hay un flujo de aprobación de las plantillas modificadas por los usuarios de negocio?", type: "closed" },
                { id: "3.11", stage: "3.11", area: "Email", question: "¿Estos archivos adjuntos son documentos genericos de la compañía o documentos generados personalizados para cada cliente?", type: "open" },
                { id: "3.12", stage: "3.12", area: "Email", question: "¿Qué cantidad de páginas tienen los archivos adjuntos?, si aplica)", type: "quantity" },
                { id: "3.13", stage: "3.13", area: "Email", question: "¿Qué cantidad de emails se esperan enviar al año?", type: "quantity" },
                { id: "3.14", stage: "3.14", area: "SMS", question: "¿Qué tipo de mensaje se va a enviar por sms, texto plano, liga a una pagina interactiva HTML5, otro?", type: "open" },
                { id: "3.15", stage: "3.15", area: "SMS", question: "¿Qué cantidad de SMS se esperan enviar al año?", type: "quantity" },
                { id: "3.16", stage: "3.16", area: "Whatsapp", question: "¿Qué tipo de mensaje se va a enviar por whatsapp, texto plano, liga a una pagina interactiva HTML5, otro?", type: "open" },
                { id: "3.17", stage: "3.17", area: "Whatsapp", question: "¿Qué cantidad de mensajes se esperan enviar al año?", type: "quantity" },
                { id: "3.18", stage: "3.18", area: "Aplicaciones móviles y Web (HTML5)", question: "¿Se espera enviar emails con una Landingpage en formato interactivo (HTML5)?", type: "closed" },
                { id: "3.19", stage: "3.19", area: "Aplicaciones móviles y Web (HTML5)", question: "¿Con cuántos usuarios activos cuenta la aplicación? ¿O cuántos se esperan tener?", type: "quantity" },
                { id: "3.20", stage: "3.20", area: "Orquestación", question: "¿Cuántos usuarios realizarían los flujos de orquestación?", type: "quantity" },
                { id: "3.21", stage: "3.21", area: "Customer Experience", question: "¿Cuántos mapas de jornada de cliente utilizan hoy?", type: "quantity" },
                { id: "3.22", stage: "3.22", area: "Customer Experience", question: "¿Cuántos usuarios participarían en la revisión y edición del mapa de la experiencia del usuario?", type: "quantity" },
                { id: "3.23", stage: "3.23", area: "Archiving", question: "¿Cuántos usuarios internos realizarían consultas al sistema de archivado?", type: "quantity" },
                { id: "3.24", stage: "3.24", area: "Archiving", question: "¿Cuántos usuarios externos realizarían consultas al sistema de archivado?", type: "quantity" },
                { id: "3.25", stage: "3.25", area: "Infraestructura", question: "¿Qué ambientes deberian ser partes de la solución? (QA, Testing, Development, HA, Disaster Recovery)", type: "open" },
                { id: "3.26", stage: "3.26", area: "Infraestructura", question: "¿En qué plataforma y/o sistema operativo prefiere que se ejecuten las aplicaciones?", type: "open" }
            ];
            await window.electronAPI.saveFile(dir, 'assessment_structure.json', currentConfig.assessmentStructure);
        }
        const filtersData = await window.electronAPI.loadFile(dir, 'filters.json');
        if (filtersData) {
            if (filtersData.sidebarFilters) currentConfig.sidebarFilters = filtersData.sidebarFilters;
            if (filtersData.expandedFilters) currentConfig.expandedFilters = new Set(filtersData.expandedFilters);
            if (elements.hideAccountsCb) {
                elements.hideAccountsCb.checked = !!filtersData.hideAccountHeaders;
            }
            if (filtersData.currentSort) currentConfig.currentSort = filtersData.currentSort;
            
            migrateSecondaryFilters();
        }

        await window.electronAPI.createDailyBackup(dir);
        await showDataWarnings();
        if (typeof loadCalendarData === 'function') await loadCalendarData(dir);
        refreshFollowupBadge();
        notifyUpcomingOncePerDay();
        return true;
    } catch (e) {
        console.warn("Renderer: Error cargando archivos:", e);
        await showDataWarnings();
        return true;
    }
}

// Damaged files found while loading (restored from backup or set aside) are reported once
async function showDataWarnings() {
    const warnings = await window.electronAPI.consumeDataWarnings();
    const keys = { 'restored': 'warn_data_restored', 'no-backup': 'warn_data_no_backup', 'settings-reset': 'warn_settings_reset' };
    warnings.forEach(w => {
        if (!keys[w.type]) return;
        showToast(getTranslation(keys[w.type], w), 'error', {
            actionLabel: getTranslation('btn_understood'), onAction: () => {}, duration: 30000
        });
    });
}

async function saveMaterials() {
    if (!currentConfig.directory) return;
    await window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

// Directory Selection
function migrateSecondaryFilters() {
    let changed = false;
    currentConfig.sidebarFilters.forEach(filter => {
        if (filter.mode === 'selection' && filter.secondaryField && filter.secondaryAllowedValues) {
            if (!filter.secondaryFilters) filter.secondaryFilters = [];
            const exists = filter.secondaryFilters.some(sf => sf.field === filter.secondaryField);
            if (!exists) {
                filter.secondaryFilters.push({
                    field: filter.secondaryField,
                    allowedValues: filter.secondaryAllowedValues
                });
            }
            delete filter.secondaryField;
            delete filter.secondaryAllowedValues;
            changed = true;
        }
    });
    if (changed) {
        autoSaveSidebarFilters();
    }
}
elements.selectDirBtn.addEventListener('click', async () => {
    const dir = await window.electronAPI.selectDirectory();
    if (dir) handleNewDirectory(dir);
});

elements.changeDirBtn.addEventListener('click', async () => {
    const dir = await window.electronAPI.selectDirectory();
    if (dir && dir !== currentConfig.directory) {
        pendingNewDir = dir;
        elements.migrationModal.classList.remove('hidden');
    }
});

async function handleNewDirectory(dir) {
    currentConfig.directory = dir;
    elements.settingsPathDisplay.textContent = dir;
    await window.electronAPI.saveSettings({
        lastDirectory: dir,
        crmUrlTemplate: currentConfig.crmUrlTemplate,
        accountUrlTemplate: currentConfig.accountUrlTemplate,
        theme: elements.themeSelect.value,
        language: elements.languageSelect.value
    });

    elements.selectedPath.textContent = dir;
    elements.selectedPath.style.display = 'block';
    elements.continueBtn.classList.remove('hidden');

    await loadAllData(dir);
    if (currentConfig.user) fillUserForm(currentConfig.user);
}

// Migration
elements.yesMigrateBtn.addEventListener('click', async () => {
    const result = await window.electronAPI.migrateFiles(currentConfig.directory, pendingNewDir);
    if (result.success) showToast(getTranslation('toast_files_migrated', { count: result.count }));
    finalizeDirChange();
});

elements.noMigrateBtn.addEventListener('click', finalizeDirChange);

async function finalizeDirChange() {
    currentConfig.directory = pendingNewDir;
    elements.settingsPathDisplay.textContent = pendingNewDir;
    await window.electronAPI.saveSettings({
        lastDirectory: pendingNewDir,
        crmUrlTemplate: currentConfig.crmUrlTemplate,
        accountUrlTemplate: currentConfig.accountUrlTemplate
    });
    elements.migrationModal.classList.add('hidden');

    const loaded = await loadAllData(pendingNewDir);
    if (loaded && currentConfig.user) {
        updateHeaderInfo();
        renderOpportunities();
        currentConfig.viewHistory = []; // Clear history on major context change
        showScreen('main-screen');
        showView('opp-list-view');
    } else {
        showScreen('form-screen');
    }
}


// --- HIDDEN MANAGER LOGIC ---
let managerClickCount = 0;
let managerClickTimer = null;

if (elements.managerTrigger) {
    elements.managerTrigger.addEventListener('click', () => {
        managerClickCount++;
        clearTimeout(managerClickTimer);
        managerClickTimer = setTimeout(() => { managerClickCount = 0; }, 500);

        if (managerClickCount === 3) {
            managerClickCount = 0;
            console.log("Manager: Entrando a vista de gestión");
            showView('manager-view');
            renderManagerView();
        }
    });
}

function renderManagerView() {
    elements.managerTeamList.innerHTML = '';

    (currentConfig.managerSettings.team || []).forEach((member, memberIdx) => {
        if (typeof member === 'string') {
            currentConfig.managerSettings.team[memberIdx] = { name: member, docs: [], isCollapsed: true };
            member = currentConfig.managerSettings.team[memberIdx];
        }

        const isCollapsed = member.isCollapsed !== false;

        const memberCard = document.createElement('div');
        memberCard.className = 'card settings-card';
        memberCard.style.padding = isCollapsed ? '0.6rem 1rem' : '1.25rem 1.5rem';
        memberCard.style.marginBottom = isCollapsed ? '0.5rem' : '1.5rem';
        memberCard.style.background = 'rgba(255,255,255,0.03)';
        memberCard.style.transition = 'all 0.2s ease';
        memberCard.style.height = 'auto';
        memberCard.style.minHeight = '0';

        let docsHtml = (member.docs || []).map((doc, docIdx) => `
            <div class="member-doc-item" style="margin-bottom: 0.8rem;">
                <div class="category-item" style="display: grid; grid-template-columns: 120px 1fr auto auto auto auto; gap: 0.5rem; align-items: center; margin-bottom: 0.2rem; background: rgba(255,255,255,0.05); padding: 4px 8px;">
                    <input type="text" class="form-input" value="${escapeHtml(doc.label)}" 
                        onchange="updateMemberDoc(${memberIdx}, ${docIdx}, 'label', this.value)" 
                        style="height: 28px; padding: 2px 6px; font-size: 0.8rem; font-weight: 700; background: transparent; border: 1px solid transparent;"
                        onfocus="this.style.background='rgba(255,255,255,0.1)'; this.style.borderColor='var(--glass-border)'"
                        onblur="this.style.background='transparent'; this.style.borderColor='transparent'">
                    
                    <span class="sub-text" style="font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.8;" title="${escapeHtml(doc.path)}">${escapeHtml(doc.path)}</span>
                    
                    <button class="secondary-btn small" onclick="changeMemberDocPath(${memberIdx}, ${docIdx})" title="${getTranslation('title_change_path')}">...</button>
                    <button class="secondary-btn small" onclick="exploreDir(${jsArg(doc.path)}, 'sub-list-${memberIdx}-${docIdx}')" title="${getTranslation('title_list_contents')}">📂</button>
                    <button class="secondary-btn small" onclick="openDocPath(${jsArg(doc.path)})">${getTranslation('btn_open')}</button>
                    <button class="delete-cat-btn" style="padding: 2px 8px;" onclick="removeMemberDoc(${memberIdx}, ${docIdx})">×</button>
                </div>
                <div id="sub-list-${memberIdx}-${docIdx}" class="sub-list-container" style="display: none; margin-left: 1.5rem; padding: 0.5rem; background: rgba(0,0,0,0.1); border-radius: 4px; border-left: 2px solid var(--brand-orange);">
                    <div class="loading-text" style="font-size: 0.8rem; color: var(--text-secondary);">${getTranslation('msg_loading_contents')}</div>
                </div>
            </div>
        `).join('');

        memberCard.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; cursor: pointer;" onclick="toggleMemberCollapse(${memberIdx})">
                <div style="display: flex; align-items: center; gap: 0.75rem; flex: 1;">
                    <span style="display: inline-block; transform: ${isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)'}; transition: transform 0.2s; font-size: 0.8rem; opacity: 0.6;">▼</span>
                    <input type="text" value="${escapeHtml(member.name)}" 
                        onclick="event.stopPropagation()" 
                        onchange="updateMemberName(${memberIdx}, this.value)"
                        title="${getTranslation('title_click_to_edit_name')}"
                        style="background: transparent; border: none; border-bottom: 1px solid transparent; color: var(--brand-orange); font-size: ${isCollapsed ? '1rem' : '1.15rem'}; font-weight: 700; padding: 2px 4px; width: 100%; transition: all 0.2s; outline: none;"
                        onfocus="this.style.borderBottomColor='var(--brand-orange)'; this.style.background='rgba(255,255,255,0.05)'"
                        onblur="this.style.borderBottomColor='transparent'; this.style.background='transparent'">
                </div>
                <button class="delete-cat-btn" style="padding: 2px 8px; font-size: 0.75rem; margin-left: 1rem;" onclick="event.stopPropagation(); removeTeamMember(${memberIdx})">${getTranslation('btn_delete')}</button>
            </div>
            
            <div id="member-content-${memberIdx}" style="display: ${isCollapsed ? 'none' : 'block'}; margin-top: 1.5rem; border-top: 1px solid var(--glass-border); padding-top: 1.5rem;">
                <div id="member-docs-${memberIdx}" style="margin-bottom: 1.5rem;">
                    ${docsHtml || `<p class="sub-text" style="text-align: center;">${getTranslation('msg_no_docs_assigned')}</p>`}
                </div>

                <div class="form-group" style="border-top: 1px solid var(--glass-border); padding-top: 1rem;">
                    <label style="font-size: 0.8rem; margin-bottom: 0.5rem; display: block;">${getTranslation('label_assign_doc')}</label>
                    <div style="display: grid; grid-template-columns: 1fr 2fr auto auto; gap: 0.5rem;">
                        <input type="text" id="new-doc-label-${memberIdx}" class="form-input" placeholder="${getTranslation('placeholder_doc_label')}">
                        <input type="text" id="new-doc-path-${memberIdx}" class="form-input" placeholder="${getTranslation('placeholder_doc_path')}" readonly>
                        <button class="secondary-btn small" onclick="selectMemberDocPath(${memberIdx})">...</button>
                        <button class="primary-btn small" onclick="addMemberDoc(${memberIdx})">${getTranslation('btn_add')}</button>
                    </div>
                </div>
            </div>
        `;
        elements.managerTeamList.appendChild(memberCard);
    });
}

window.toggleMemberCollapse = (idx) => {
    const member = currentConfig.managerSettings.team[idx];
    member.isCollapsed = !member.isCollapsed;
    renderManagerView();
};

window.updateMemberName = async (idx, newName) => {
    if (newName.trim()) {
        currentConfig.managerSettings.team[idx].name = newName.trim();
        await autoSaveManager();
        showToast(getTranslation('toast_name_updated'));
    }
};

window.updateMemberDoc = async (mIdx, dIdx, field, value) => {
    if (value.trim()) {
        currentConfig.managerSettings.team[mIdx].docs[dIdx][field] = value.trim();
        await autoSaveManager();
        if (field === 'label') showToast(getTranslation('toast_label_updated'));
    }
};

window.changeMemberDocPath = async (mIdx, dIdx) => {
    const result = await window.electronAPI.selectDirectory();
    if (result) {
        currentConfig.managerSettings.team[mIdx].docs[dIdx].path = result;
        renderManagerView();
        await autoSaveManager();
        showToast(getTranslation('toast_path_updated'));
    }
};

async function autoSaveManager() {
    await window.electronAPI.saveSettings({
        ...currentConfig,
        lastDirectory: currentConfig.directory,
        managerSettings: currentConfig.managerSettings,
        theme: elements.themeSelect.value,
        language: elements.languageSelect.value
    });
}

if (elements.addMemberBtn) {
    elements.addMemberBtn.onclick = async () => {
        const name = elements.newMemberName.value.trim();
        if (name) {
            if (!currentConfig.managerSettings.team) currentConfig.managerSettings.team = [];
            currentConfig.managerSettings.team.push({ name: name, docs: [], isCollapsed: false });
            elements.newMemberName.value = '';
            renderManagerView();
            await autoSaveManager();
            showToast(getTranslation('toast_member_added'));
        }
    };
}

window.removeTeamMember = async (idx) => {
    const team = currentConfig.managerSettings.team;
    const [member] = team.splice(idx, 1);
    renderManagerView();
    await autoSaveManager();
    showUndoToast(getTranslation('toast_member_deleted'), async () => {
        team.splice(idx, 0, member);
        renderManagerView();
        await autoSaveManager();
    });
};

window.selectMemberDocPath = async (memberIdx) => {
    const result = await window.electronAPI.selectDirectory();
    if (result) {
        document.getElementById(`new-doc-path-${memberIdx}`).value = result;
    }
};

window.addMemberDoc = async (memberIdx) => {
    const labelInput = document.getElementById(`new-doc-label-${memberIdx}`);
    const pathInput = document.getElementById(`new-doc-path-${memberIdx}`);
    const label = labelInput.value.trim();
    const path = pathInput.value.trim();

    if (label && path) {
        const member = currentConfig.managerSettings.team[memberIdx];
        if (!member.docs) member.docs = [];
        member.docs.push({ label, path });
        renderManagerView();
        await autoSaveManager();
        showToast(getTranslation('toast_doc_added'));
    } else {
        showToast(getTranslation('toast_fill_label_path'));
    }
};

window.removeMemberDoc = async (memberIdx, docIdx) => {
    currentConfig.managerSettings.team[memberIdx].docs.splice(docIdx, 1);
    renderManagerView();
    await autoSaveManager();
    showToast(getTranslation('toast_doc_deleted'));
};

window.exploreDir = async (basePath, containerId) => {
    const container = document.getElementById(containerId);
    if (container.style.display === 'block') {
        container.style.display = 'none';
        return;
    }

    container.style.display = 'block';
    const files = await window.electronAPI.listFiles(basePath);

    if (files.length === 0) {
        container.innerHTML = `<p class="sub-text" style="font-size: 0.8rem; margin: 0;">${getTranslation('msg_dir_empty')}</p>`;
        return;
    }

    // Sort: Directories first, then files
    files.sort((a, b) => {
        if (a.isDirectory === b.isDirectory) return a.name.localeCompare(b.name);
        return a.isDirectory ? -1 : 1;
    });

    container.innerHTML = files.map(f => {
        const fullPath = `${basePath}/${f.name}`;
        const icon = f.isDirectory ? '📁' : '📄';
        const color = f.isDirectory ? 'var(--brand-cyan)' : 'var(--text-secondary)';

        return `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.4rem 0; border-bottom: 1px solid rgba(255,255,255,0.05);">
                <span style="font-size: 0.85rem; color: ${color}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: default;">
                    ${icon} ${escapeHtml(f.name)}
                </span>
                <button class="text-btn" style="font-size: 0.75rem; color: var(--brand-orange); padding: 2px 8px;" 
                        onclick="openDocPath(${jsArg(fullPath)})">${getTranslation('btn_open')}</button>
            </div>
        `;
    }).join('');
};

// Calculator Logic
function updateCommission() {
    const amount = parseFloat(elements.calcAmount.value) || 0;
    const percent = parseFloat(elements.calcPercent.value) || 0;
    const exchange = parseFloat(elements.calcExchange.value) || 1;

    const result = (amount * (percent / 100)) * exchange;
    elements.calcResult.textContent = `$ ${result.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

if (elements.calcAmount) {
    elements.calcAmount.addEventListener('input', updateCommission);
    elements.calcPercent.addEventListener('input', updateCommission);
    elements.calcExchange.addEventListener('input', updateCommission);
}

window.openDocPath = async (path) => {
    const result = await window.electronAPI.openPath(path);
    if (!result.success) {
        showToast((getTranslation('err_open_path') || 'Error al abrir la ruta') + ': ' + (result.error || 'No encontrado'));
    }
};

// Settings Saving
elements.saveSettingsBtn.addEventListener('click', async () => {
    if (elements.crmUrlInput) currentConfig.crmUrlTemplate = elements.crmUrlInput.value.trim();
    if (elements.accountUrlInput) currentConfig.accountUrlTemplate = elements.accountUrlInput.value.trim();

    const theme = elements.themeSelect.value;
    const language = elements.languageSelect.value;
    applyTheme(theme);
    applyLanguage(language);

    const settingsData = {
        lastDirectory: currentConfig.directory,
        crmUrlTemplate: currentConfig.crmUrlTemplate,
        accountUrlTemplate: currentConfig.accountUrlTemplate,
        theme: theme,
        language: language,
        accountCategories: currentConfig.accountCategories,
        sidebarFilters: currentConfig.sidebarFilters,
        responsibles: currentConfig.responsibles,
        foApiUrl: elements.foApiUrlInput?.value?.trim() || '',
        foApiToken: elements.foApiTokenInput?.value?.trim() || '',
        foApiTemplate: elements.foApiTemplateInput?.value?.trim() || '',
        foApiAssessmentTemplate: elements.foApiAssessmentTemplateInput?.value?.trim() || '',
        foApiHolder: elements.foApiHolderInput?.value?.trim() || '',
        browserPath: elements.browserPathInput?.value?.trim() || '',
        managerSettings: currentConfig.managerSettings
    };

    await window.electronAPI.saveSettings(settingsData);
    await window.electronAPI.saveFile(currentConfig.directory, 'assessment_structure.json', currentConfig.assessmentStructure);

    // Also persist API settings in the workspace directory (config.json)
    if (currentConfig.directory && currentConfig.user) {
        currentConfig.user.foApiUrl = settingsData.foApiUrl;
        currentConfig.user.foApiToken = settingsData.foApiToken;
        currentConfig.user.foApiTemplate = settingsData.foApiTemplate;
        currentConfig.user.foApiHolder = settingsData.foApiHolder;
        currentConfig.user.crmUrlTemplate = currentConfig.crmUrlTemplate;
        currentConfig.user.accountUrlTemplate = currentConfig.accountUrlTemplate;
        await window.electronAPI.saveFile(currentConfig.directory, 'config.json', currentConfig.user);
    }

    renderOpportunities();
    showToast(getTranslation('toast_settings_saved'));
});

function applyTheme(theme) {
    if (theme === 'auto') {
        document.body.removeAttribute('data-theme');
    } else {
        document.body.setAttribute('data-theme', theme);
    }

    // Switch logo based on theme
    const logos = document.querySelectorAll('.theme-logo');
    const isLight = theme === 'light';
    logos.forEach(img => {
        img.src = isLight ? 'assets/logo-light.svg' : 'assets/logo.svg';
    });
}

// Sample CSV Download
function downloadSampleCSV() {
    const headers = currentConfig.dataStructure.map(s => s.header);
    const exampleValue = currentConfig.dataStructure.map(s => s.dummy);

    const csvContent = [
        headers.join(","),
        exampleValue.map(v => `"${v}"`).join(",")
    ].join("\n");

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "sample_opportunities.csv");
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(getTranslation('toast_download_template') || 'Descargando plantilla...');
}

const downloadSampleBtn = document.getElementById('download-sample-btn');
if (downloadSampleBtn) {
    downloadSampleBtn.addEventListener('click', downloadSampleCSV);
}

// Resources Logic
// Resources Logic
function renderResources() {
    if (!elements.resourcesBody) return;
    elements.resourcesBody.innerHTML = '';
    const query = elements.resourcesSearchInput ? elements.resourcesSearchInput.value.toLowerCase().trim() : '';

    if (!Array.isArray(currentConfig.resources)) {
        currentConfig.resources = [];
    }

    currentConfig.resources.forEach((res, index) => {
        const name = typeof res === 'object' ? (res.name || res.title || res.header || getTranslation('label_resource_default')) : String(res);
        const content = typeof res === 'object' ? (res.content || res.url || res.link || res.value || '') : String(res);

        if (query) {
            const nameMatch = name.toLowerCase().includes(query);
            const contentMatch = content.toLowerCase().includes(query);
            if (!nameMatch && !contentMatch) return;
        }

        const tr = document.createElement('tr');

        let displayContent = sanitizeHtml(content); // resource content comes from the rich text editor
        if (content.startsWith('http')) {
            displayContent = `<a href="#" class="dynamic-link" onclick="handleExternalLink(event, ${jsArg(content)})" style="word-break: break-all; overflow-wrap: anywhere; word-wrap: break-word;">${escapeHtml(content)}</a>`;
        } else if (content.includes('@')) {
            displayContent = `<a href="mailto:${escapeHtml(content)}" class="dynamic-link" style="word-break: break-all; overflow-wrap: anywhere; word-wrap: break-word;">${escapeHtml(content)}</a>`;
        }

        const editTitle = getTranslation('btn_edit') || 'Editar';
        const deleteTitle = getTranslation('btn_delete') || 'Eliminar';

        tr.innerHTML = `
            <td style="word-break: break-word; overflow-wrap: break-word;"><strong>${escapeHtml(name)}</strong></td>
            <td style="word-break: break-all; overflow-wrap: anywhere; word-wrap: break-word;">${displayContent}</td>
            <td style="text-align: right; white-space: nowrap; width: 170px;">
                <button type="button" class="secondary-btn small edit-res-btn" data-index="${index}" title="${editTitle}" style="margin-right: 0.4rem; padding: 0.3rem 0.6rem;">
                    <i class="fas fa-edit"></i> <span>${editTitle}</span>
                </button>
                <button type="button" class="secondary-btn small delete-res-btn" data-index="${index}" title="${deleteTitle}" style="color: var(--brand-magenta); border-color: var(--brand-magenta); padding: 0.3rem 0.6rem;">
                    <i class="fas fa-trash"></i> <span>${deleteTitle}</span>
                </button>
            </td>
        `;
        elements.resourcesBody.appendChild(tr);
    });

    if (!elements.resourcesBody.children.length) {
        elements.resourcesBody.innerHTML = `<tr><td colspan="100" class="empty-state">${getTranslation(query ? 'msg_no_matches' : 'msg_no_resources_yet')}</td></tr>`;
    }

    elements.resourcesBody.querySelectorAll('.edit-res-btn').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            openResourceModal(parseInt(btn.dataset.index));
        };
    });

    elements.resourcesBody.querySelectorAll('.delete-res-btn').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            deleteResource(parseInt(btn.dataset.index));
        };
    });
}

let editingResourceIndex = null;

function openResourceModal(index = null) {
    editingResourceIndex = (index !== null && index !== undefined && !isNaN(index)) ? index : null;
    if (editingResourceIndex !== null) {
        const res = currentConfig.resources[editingResourceIndex];
        if (res) {
            elements.resourceNameInput.value = res.name || '';
            elements.resourceContentInput.value = res.content || '';
            if (elements.resourceModalTitle) {
                elements.resourceModalTitle.textContent = getTranslation('modal_resource_edit_title') || 'Editar Recurso';
            }
        }
    } else {
        elements.resourceNameInput.value = '';
        elements.resourceContentInput.value = '';
        if (elements.resourceModalTitle) {
            elements.resourceModalTitle.textContent = getTranslation('modal_resource_title') || 'Nuevo Recurso';
        }
    }
    elements.resourceModal.classList.remove('hidden');
}

async function deleteResource(index) {
    const [resource] = currentConfig.resources.splice(index, 1);
    await window.electronAPI.saveFile(currentConfig.directory, 'resources.json', currentConfig.resources);
    renderResources();
    showUndoToast(getTranslation('toast_resource_deleted'), async () => {
        currentConfig.resources.splice(index, 0, resource);
        await window.electronAPI.saveFile(currentConfig.directory, 'resources.json', currentConfig.resources);
        renderResources();
    });
}

if (elements.addResourceBtn) {
    elements.addResourceBtn.onclick = () => openResourceModal();
}
if (elements.closeResourceModalBtn) {
    elements.closeResourceModalBtn.onclick = () => elements.resourceModal.classList.add('hidden');
}

if (elements.saveResourceBtn) {
    elements.saveResourceBtn.onclick = async () => {
        const name = elements.resourceNameInput.value.trim();
        const content = elements.resourceContentInput.value.trim();

        if (!name || !content) {
            showToast(getTranslation('msg_fill_required') || 'Nombre y contenido obligatorios');
            return;
        }

        const resData = { name, content };

        if (editingResourceIndex !== null) {
            currentConfig.resources[editingResourceIndex] = resData;
        } else {
            currentConfig.resources.push(resData);
        }

        await window.electronAPI.saveFile(currentConfig.directory, 'resources.json', currentConfig.resources);
        showToast(getTranslation('toast_settings_saved') || 'Recurso guardado correctamente');
        elements.resourceModal.classList.add('hidden');
        renderResources();
    };
}

if (elements.resourcesSearchInput) {
    elements.resourcesSearchInput.oninput = renderResources;
}


// Navigation Helpers
elements.continueBtn.onclick = () => showScreen('form-screen');
elements.backToDirBtn.onclick = () => showScreen('directory-screen');

function applyLanguage(langCode) {
    if (typeof translations === 'undefined') return;
    const langStrings = translations[langCode] || translations['es_MX'];
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        const prop = el.getAttribute('data-i18n-prop') || 'textContent';
        if (langStrings[key]) {
            // Properties like textContent/placeholder on inputs; plain attributes otherwise (e.g. placeholder on a contenteditable div)
            if (prop in el) el[prop] = langStrings[key];
            else el.setAttribute(prop, langStrings[key]);
        }
    });

    labelIconButtons(document, true);

    // Restore dynamic values if they exist
    if (currentConfig.user) {
        updateHeaderInfo();
    }
}

// Icon-only buttons (×, ▲, 🎯…) get a tooltip and an accessible name. Generic close/delete
// buttons are labelled here instead of in every template; buttons with a title reuse it.
const ICON_BUTTON_LABELS = [
    ['.close-btn, .close-modal-btn', 'btn_close'],
    ['.remove-item-btn, .delete-row-btn', 'btn_delete']
];

function labelIconButtons(root, relabel = false) {
    if (!root.querySelectorAll) return;
    ICON_BUTTON_LABELS.forEach(([selector, key]) => {
        const matches = [...root.querySelectorAll(selector)];
        if (root.matches && root.matches(selector)) matches.push(root);
        matches.forEach(btn => {
            if (btn.title && !(relabel && btn.dataset.autoLabel)) return;
            btn.title = getTranslation(key);
            btn.dataset.autoLabel = 'true';
        });
    });
    const titled = [...root.querySelectorAll('button[title]')];
    if (root.matches && root.matches('button[title]')) titled.push(root);
    titled.forEach(btn => {
        if (relabel || !btn.hasAttribute('aria-label')) btn.setAttribute('aria-label', btn.title);
    });
}

new MutationObserver(mutations => {
    mutations.forEach(m => m.addedNodes.forEach(node => {
        if (node.nodeType === Node.ELEMENT_NODE) labelIconButtons(node);
    }));
}).observe(document.body, { childList: true, subtree: true });
labelIconButtons(document);

// getTranslation('toast_x', { name: 'Acme' }) fills {name} placeholders.
// Missing keys fall back to Spanish (the most complete language) before showing the raw key.
function getTranslation(key, params) {
    if (typeof translations === 'undefined') return key;
    const lang = (elements && elements.languageSelect) ? elements.languageSelect.value : 'es_MX';
    const langStrings = translations[lang] || translations['es_MX'];
    const text = langStrings[key] || translations['es_MX'][key] || key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? params[name] : match));
}

elements.closeDetailsBtn.addEventListener('click', () => {
    flushAutosaves('oppDescription', 'meddpicc');
    elements.detailsModal.classList.add('hidden');
});

// User Form
elements.userForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const userData = {
        ...currentConfig.user,
        name: document.getElementById('name').value,
        email: document.getElementById('email').value,
        company: document.getElementById('company').value,
        crmUrlTemplate: elements.crmUrlInput?.value || '',
        accountUrlTemplate: elements.accountUrlInput?.value || '',
        updatedAt: new Date().toISOString()
    };
    await window.electronAPI.saveFile(currentConfig.directory, 'config.json', userData);
    currentConfig.user = userData;
    currentConfig.crmUrlTemplate = userData.crmUrlTemplate;
    currentConfig.accountUrlTemplate = userData.accountUrlTemplate;
    updateHeaderInfo();
    renderOpportunities();
    showScreen('main-screen');
});

function fillUserForm(data) {
    document.getElementById('name').value = data.name || '';
    document.getElementById('email').value = data.email || '';
    document.getElementById('company').value = data.company || '';
    if (elements.crmUrlInput) elements.crmUrlInput.value = data.crmUrlTemplate || '';
    if (elements.accountUrlInput) elements.accountUrlInput.value = data.accountUrlTemplate || '';
}

function updateHeaderInfo() {
    if (elements.headerDisplayName) elements.headerDisplayName.textContent = currentConfig.user.name;
    if (elements.headerDisplayCompany) elements.headerDisplayCompany.textContent = currentConfig.user.company;
}

// CRM Link Helper
function getOpportunityUrl(opp) {
    if (!currentConfig.crmUrlTemplate) return null;
    return applyTemplate(currentConfig.crmUrlTemplate, opp);
}

function getAccountUrl(opp) {
    if (!currentConfig.accountUrlTemplate) return null;
    return applyTemplate(currentConfig.accountUrlTemplate, opp);
}

function applyTemplate(template, opp) {
    let url = template;
    Object.keys(opp).forEach(key => {
        // Safe regex escape for the key and case-insensitive matching
        const safeKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\{${safeKey}\\}`, 'gi');
        url = url.replace(regex, opp[key]);
    });
    return url;
}

function applyFormula(template, opp) {
    let result = template;
    currentConfig.dataStructure.forEach(item => {
        const key = item.header;
        const val = opp[key] || '';
        const formatted = formatValue(val, item.type, opp);

        // Safe regex escape for the key and case-insensitive matching
        const safeKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\{${safeKey}\\}`, 'gi');
        result = result.replace(regex, () => formatted);
    });
    return result;
}

function createLinkIfPossible(text, opp, type = 'opportunity') {
    const url = type === 'account' ? getAccountUrl(opp) : getOpportunityUrl(opp);
    if (url) {
        return `<a href="#" class="dynamic-link" onclick="handleExternalLink(event, ${jsArg(url)})">${escapeHtml(text)}</a>`;
    }
    return escapeHtml(text);
}

window.handleExternalLink = (e, url) => {
    e.preventDefault();
    window.electronAPI.openExternalUrl(url);
};

// CSV Logic
// --- Mapeo y Validación de CSV ---
let pendingCsvResults = null;

let pendingCsvFileName = '';

elements.csvInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    pendingCsvFileName = file.name;

    // Copy for record keeping
    await window.electronAPI.copyFileToDir(window.electronAPI.getPathForFile(file), currentConfig.directory);

    const reader = new FileReader();
    reader.onload = async (e) => {
        const text = e.target.result;
        Papa.parse(text, {
            header: true,
            skipEmptyLines: true,
            complete: async (results) => {
                pendingCsvResults = results;
                const csvHeaders = results.meta.fields;
                const coreMandatoryFields = ['Account ID', 'Account Name', 'Amount', 'Close Date', 'Opportunity Owner', 'Opportunity ID', 'Stage'];
                const mandatoryFields = currentConfig.dataStructure.filter(s => coreMandatoryFields.includes(s.header));

                // Check if all mandatory fields match exactly
                const missingMandatory = mandatoryFields.filter(f => !csvHeaders.includes(f.header));

                if (missingMandatory.length > 0) {
                    showCsvMappingModal(csvHeaders, mandatoryFields);
                } else {
                    processCsvImport(results.data, null); // No mapping needed
                }
            }
        });
    };
    reader.readAsText(file, 'ISO-8859-1');
});

function showCsvMappingModal(csvHeaders, mandatoryFields) {
    elements.csvMappingBody.innerHTML = '';
    const coreMandatoryFields = ['Account ID', 'Account Name', 'Amount', 'Close Date', 'Opportunity Owner', 'Opportunity ID', 'Stage'];

    // Combine mandatory and other visible fields for mapping
    const fieldsToMap = currentConfig.dataStructure.filter(s => s.visible || coreMandatoryFields.includes(s.header));

    fieldsToMap.forEach(field => {
        const tr = document.createElement('tr');
        const isMandatory = coreMandatoryFields.includes(field.header);

        // Try to find a best match for default selection
        const bestMatch = csvHeaders.find(h => h.toLowerCase() === field.header.toLowerCase()) || '';

        tr.innerHTML = `
            <td style="font-weight: 500;">
                ${escapeHtml(field.header)}${isMandatory ? ' <span style="color: var(--brand-orange)">*</span>' : ''}
            </td>
            <td>
                <select class="form-input mapping-select" data-internal="${escapeHtml(field.header)}" data-mandatory="${isMandatory}">
                    <option value="">-- Ignorar este campo --</option>
                    ${csvHeaders.map(h => `<option value="${escapeHtml(h)}" ${h === bestMatch ? 'selected' : ''}>${escapeHtml(h)}</option>`).join('')}
                </select>
            </td>
        `;
        elements.csvMappingBody.appendChild(tr);
    });

    elements.csvMappingModal.classList.remove('hidden');
}

elements.confirmCsvMappingBtn.onclick = () => {
    const mappings = {};
    let allMandatoryMapped = true;

    const selects = elements.csvMappingBody.querySelectorAll('.mapping-select');
    selects.forEach(sel => {
        const internal = sel.dataset.internal;
        const csvCol = sel.value;
        const isMandatory = sel.dataset.mandatory === 'true';

        if (csvCol) {
            mappings[internal] = csvCol;
        } else if (isMandatory) {
            allMandatoryMapped = false;
        }
    });

    if (!allMandatoryMapped) {
        showToast(getTranslation('err_mapping_mandatory') || 'Error: Debes mapear todos los campos obligatorios (*)');
        return;
    }

    elements.csvMappingModal.classList.add('hidden');
    processCsvImport(pendingCsvResults.data, mappings);
};

elements.closeCsvMappingModalBtn.onclick = () => {
    elements.csvMappingModal.classList.add('hidden');
    pendingCsvResults = null;
    elements.csvInput.value = '';
};

async function processCsvImport(data, mappings) {
    const before = new Map(currentConfig.opportunities.map(o => [o['Opportunity ID'], { ...o }]));
    const importedIds = new Set();

    // Ensure we have a way to identify the key field
    const keyField = 'Opportunity ID'; // This is hardcoded as core

    data.forEach(row => {
        // Apply mapping if exists
        const mappedItem = {};
        if (mappings) {
            Object.keys(mappings).forEach(internalKey => {
                const val = row[mappings[internalKey]];
                // Date validation for "Close Date"
                if (internalKey === 'Close Date' && val) {
                    if (!parseCustomDate(val)) {
                        console.warn(`Invalid date format for Close Date: ${val}. Expected dd/MM/yyyy or YYYY-MM-DD.`);
                        // We keep the value but warn, or we could reject.
                        // Let's at least ensure sorting works by assigning a null if totally invalid.
                    }
                }
                mappedItem[internalKey] = val;
            });
        } else {
            Object.assign(mappedItem, row);
        }

        const oppId = mappedItem[keyField];
        if (!oppId) return;
        importedIds.add(oppId);

        const existingIndex = currentConfig.opportunities.findIndex(o => o[keyField] === oppId);
        if (existingIndex > -1) {
            const existing = currentConfig.opportunities[existingIndex];
            currentConfig.opportunities[existingIndex] = { ...existing, ...mappedItem };
        } else {
            currentConfig.opportunities.push(mappedItem);
        }
    });

    await window.electronAPI.saveFile(currentConfig.directory, 'opportunities.json', currentConfig.opportunities);
    updateStageSubmenu();
    renderOpportunities();
    showToast(getTranslation('toast_csv_imported'));
    elements.csvInput.value = '';

    const summary = buildImportSummary(before, importedIds, pendingCsvFileName);
    await window.electronAPI.saveFile(currentConfig.directory, IMPORT_SUMMARY_FILE, summary);
    await recordImportChanges(summary);
    renderOpportunities();
    renderImportSummary(summary);
}




// Data Structure Logic
function renderStructureEditor() {
    elements.structureBody.innerHTML = '';
    currentConfig.dataStructure.forEach((item, index) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <div style="display: flex; gap: 0.2rem; align-items: center;">
                    <button class="order-btn small" onclick="moveStructureItem(${index}, -1)" ${index === 0 ? 'disabled' : ''} title="${getTranslation('label_move_up')}">↑</button>
                    <button class="order-btn small" onclick="moveStructureItem(${index}, 1)" ${index === currentConfig.dataStructure.length - 1 ? 'disabled' : ''} title="${getTranslation('label_move_down')}">↓</button>
                    <input type="text" value="${escapeHtml(item.header)}" class="struct-header" data-index="${index}" style="margin-left: 0.5rem;">
                </div>
            </td>
            <td><input type="text" value="${escapeHtml(item.dummy)}" class="struct-dummy" data-index="${index}"></td>
            <td>
                <select class="struct-type" data-index="${index}" onchange="currentConfig.dataStructure[${index}].type = this.value; renderStructureEditor();">
                    <option value="string" ${item.type === 'string' ? 'selected' : ''}>${getTranslation('type_text')}</option>
                    <option value="number" ${item.type === 'number' ? 'selected' : ''}>${getTranslation('type_number')}</option>
                    <option value="currency" ${item.type === 'currency' ? 'selected' : ''}>${getTranslation('type_currency')}</option>
                    <option value="bool" ${item.type === 'bool' ? 'selected' : ''}>${getTranslation('type_boolean')}</option>
                    <option value="formula" ${item.type === 'formula' ? 'selected' : ''}>${getTranslation('type_formula')}</option>
                </select>
            </td>
            <td>
                ${item.type === 'formula' ?
                `<input type="text" value="${escapeHtml(item.formula)}" class="struct-formula" placeholder="{Var1} {Var2}" data-index="${index}" onchange="currentConfig.dataStructure[${index}].formula = this.value">` :
                ''}
                </div>
            </td>
            <td style="text-align: center;"><input type="checkbox" class="struct-visible" ${item.visible ? 'checked' : ''} data-index="${index}" onchange="currentConfig.dataStructure[${index}].visible = this.checked"></td>
            <td style="text-align: center;"><input type="checkbox" class="struct-groupby" ${item.groupBy ? 'checked' : ''} data-index="${index}" onchange="currentConfig.dataStructure[${index}].groupBy = this.checked"></td>
            <td style="text-align: right;"><button class="delete-row-btn" data-index="${index}">&times;</button></td>
        `;
        elements.structureBody.appendChild(tr);
    });

    // Add delete listeners
    elements.structureBody.querySelectorAll('.delete-row-btn').forEach(btn => {
        btn.onclick = () => {
            const index = parseInt(btn.dataset.index);
            currentConfig.dataStructure.splice(index, 1);
            renderStructureEditor();
        };
    });
}

window.moveStructureItem = async (index, direction) => {
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= currentConfig.dataStructure.length) return;

    // Swap items
    const item = currentConfig.dataStructure.splice(index, 1)[0];
    currentConfig.dataStructure.splice(newIndex, 0, item);

    renderStructureEditor();

    // Auto-save structure
    if (currentConfig.directory) {
        await window.electronAPI.saveFile(currentConfig.directory, 'structure.json', currentConfig.dataStructure);
        showToast(getTranslation('toast_order_saved'));
    }
};

elements.addStructureRowBtn.addEventListener('click', () => {
    currentConfig.dataStructure.push({ header: '', dummy: '', visible: true });
    renderStructureEditor();
});

elements.saveStructureBtn.addEventListener('click', async () => {
    const headers = document.querySelectorAll('.struct-header');
    const dummies = document.querySelectorAll('.struct-dummy');
    const types = document.querySelectorAll('.struct-type');
    const formulas = document.querySelectorAll('.struct-formula');
    const visibilities = document.querySelectorAll('.struct-visible');

    const newStructure = [];
    headers.forEach((h, i) => {
        if (h.value.trim()) {
            const rowIdx = h.getAttribute('data-index');
            // Find formula input for this index if it exists
            const formulaInput = Array.from(formulas).find(f => f.getAttribute('data-index') === rowIdx);

            newStructure.push({
                header: h.value.trim(),
                dummy: dummies[i].value.trim(),
                type: types[i].value,
                formula: formulaInput ? formulaInput.value.trim() : '',
                visible: visibilities[i].checked,
                groupBy: document.querySelectorAll('.struct-groupby')[i].checked
            });
        }
    });

    currentConfig.dataStructure = newStructure;
    await window.electronAPI.saveFile(currentConfig.directory, 'structure.json', newStructure);
    showToast(getTranslation('toast_structure_saved'));
    renderOpportunities();
});

const STANDARD_STRUCTURE = [
    { header: "Account Name", dummy: "Ejemplo Cuenta", visible: true, type: 'string' },
    { header: "Account ID", dummy: "ACC-456", visible: true, type: 'string' },
    { header: "Opportunity Name", dummy: "Mi Gran Oportunidad", visible: true, type: 'string' },
    { header: "Sales Organization", dummy: "LATAM", visible: false, type: 'string' },
    { header: "Lead Solution Architect", dummy: "Juan Perez", visible: false, type: 'string' },
    { header: "Opportunity ID", dummy: "OPP-123", visible: true, type: 'string' },
    { header: "Amount Currency", dummy: "USD", visible: false, type: 'string' },
    { header: "Amount", dummy: "50000", visible: true, type: 'currency' },
    { header: "Close Date", dummy: "2026-12-31", visible: false, type: 'string' },
    { header: "Stage", dummy: "Qualified", visible: true, type: 'string' },
    { header: "Created Date", dummy: "2026-02-05", visible: false, type: 'string' },
    { header: "Sales Bookings Currency", dummy: "USD", visible: false, type: 'string' },
    { header: "Sales Bookings", dummy: "50000", visible: false, type: 'currency' },
    { header: "Primary Contact", dummy: "Maria Gomez", visible: false, type: 'string' },
    { header: "Industry", dummy: "Finance", visible: false, type: 'string' }
];

function formatValue(value, type, opp) {
    if (value === null || value === undefined || value === '—') return '—';

    // Clean string values for number conversion
    const cleanValue = String(value).replace(/[$,]/g, '');
    const num = parseFloat(cleanValue);

    if (type === 'number' && !isNaN(num)) {
        return new Intl.NumberFormat('es-MX').format(num);
    }

    if (type === 'currency' && !isNaN(num)) {
        const formatted = new Intl.NumberFormat('es-MX', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }).format(num);

        const currency = opp['Amount Currency'] || opp['Sales Bookings Currency'] || 'USD';
        return `${formatted} ${currency}`;
    }

    if (type === 'bool') {
        const val = String(value).toLowerCase().trim();
        if (val === 'true' || val === '1' || val === 'sí' || val === 'si' || val === 's' || val === 'yes' || val === 'y') {
            return 'SÍ';
        }
        return 'NO';
    }

    if (type === 'formula') {
        // Find the full structure item to get the formula template
        const structItem = currentConfig.dataStructure.find(s => s.header === value || s.formula);
        // In formula mode, the "value" passed might be the header or empty, 
        // but we actually need the template from the config.
        // We resolve it in the rendering loops instead for better accuracy.
        return value;
    }

    return value;
}

elements.resetStructureBtn.addEventListener('click', async () => {
    if (confirm(getTranslation('confirm_reset_structure'))) {
        currentConfig.dataStructure = JSON.parse(JSON.stringify(STANDARD_STRUCTURE));
        renderStructureEditor();
        showToast(getTranslation('toast_structure_reset'));
    }
});

// --- Follow-up: upcoming deadlines and neglected opportunities ---
const CLOSED_STAGE_PATTERN = /closed|lost|disqualif|inactive|terminat|cerrad|perdid|ganad|won/i;
const UPCOMING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const isOpenOpportunity = (opp) => !CLOSED_STAGE_PATTERN.test(opp['Stage'] || '');
const startOfDay = (date) => { const d = new Date(date); d.setHours(0, 0, 0, 0); return d; };
const normalizeName = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Activity dates are typed as days ("2026-10-28") but some are stored as UTC midnight
// ("2026-10-28T00:00:00.000Z"), which in UTC-6 is the evening before. Both mean that local day.
function parseLocalDate(value) {
    if (!value) return null;
    const s = String(value);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T00:00:00(?:\.000)?Z$)/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
}

// Every activity with a deadline: RFP, Demo, PoC milestones and account attack plans
function collectDatedActivities() {
    const items = [];
    const oppName = (id) => currentConfig.opportunities.find(o => o['Opportunity ID'] === id)?.['Opportunity Name'] || id;

    for (const [oppId, mat] of Object.entries(currentConfig.materials || {})) {
        const add = (act, type, extra) => {
            const due = parseLocalDate(act.date);
            const start = parseLocalDate(act.startDate);
            if (due && act.activity) {
                items.push({ type, title: act.activity, due, start: start && start <= due ? start : due, oppId, name: oppName(oppId), ...extra });
            }
        };
        ((mat.rfp && mat.rfp.activities) || []).forEach((act, rowIndex) => add(act, 'rfp', { rowIndex }));
        ((mat.demo && mat.demo.activities) || []).forEach((act, rowIndex) => add(act, 'demo', { rowIndex }));
        (mat.pocs || []).forEach((poc, pocIndex) =>
            (poc.timeline || []).forEach((m, rowIndex) => add(m, 'poc', { pocIndex, rowIndex })));
    }

    for (const [accountId, account] of Object.entries(currentConfig.accounts || {})) {
        const plan = account && account.attackPlan;
        if (!plan || !plan.activities) continue;
        const accountName = currentConfig.opportunities.find(o => o['Account ID'] === accountId)?.['Account Name'] || accountId;
        plan.activities.forEach((act, rowIndex) => {
            const due = parseLocalDate(act.endDate || act.startDate);
            const start = parseLocalDate(act.startDate);
            if (due && act.name) {
                items.push({ type: 'plan', title: act.name, due, start: start && start <= due ? start : due, accountId, name: accountName, rowIndex });
            }
        });
    }
    return items;
}

function getUpcomingActivities() {
    const today = startOfDay(new Date());
    const limit = new Date(today.getTime() + UPCOMING_DAYS * DAY_MS);
    // Calendar meetings are added here (not in collectDatedActivities) so the .ics export doesn't send them back
    const meetings = typeof calendarUpcomingItems === 'function' && currentConfig.calendar
        ? calendarUpcomingItems(today, new Date(limit.getTime() + DAY_MS - 1)) : [];
    return [...collectDatedActivities().filter(a => a.due >= today && a.due <= limit), ...meetings]
        .sort((a, b) => (a.due - b.due) || ((a.start || a.due) - (b.start || b.due)));
}

function refreshFollowupBadge() {
    const badge = document.getElementById('followup-badge');
    if (!badge) return;
    const count = getUpcomingActivities().length;
    badge.textContent = count;
    badge.classList.toggle('hidden', count === 0);
    badge.title = getTranslation('followup_badge_title', { count });
}

// One desktop notification per day with what is due today / this week
async function notifyUpcomingOncePerDay() {
    const upcoming = getUpcomingActivities();
    if (upcoming.length === 0) return;
    const todayKey = new Date().toDateString();
    const settings = await window.electronAPI.getSettings();
    if (settings.lastReminderDay === todayKey) return;

    const today = startOfDay(new Date()).getTime();
    const dueToday = upcoming.filter(a => a.due.getTime() === today).length;
    window.electronAPI.notify({
        title: getTranslation('reminder_title'),
        body: getTranslation('reminder_body', { today: dueToday, week: upcoming.length })
    });
    await window.electronAPI.saveSettings({ lastReminderDay: todayKey });
}

function dueLabel(due) {
    const days = Math.round((startOfDay(due) - startOfDay(new Date())) / DAY_MS);
    if (days === 0) return getTranslation('label_today');
    if (days === 1) return getTranslation('label_tomorrow');
    return due.toLocaleDateString(getAppLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
}

const FOLLOWUP_TYPE_LABELS = { rfp: 'RFP', demo: 'Demo', poc: 'PoC', plan: '🎯', meeting: '📅' };

function renderUpcomingActivities() {
    const container = document.getElementById('followup-upcoming');
    const upcoming = getUpcomingActivities();
    container.innerHTML = '';
    if (upcoming.length === 0) {
        container.innerHTML = `<p class="empty-state">${getTranslation('followup_no_upcoming')}</p>`;
        return;
    }
    const today = startOfDay(new Date()).getTime();
    upcoming.forEach(item => {
        const row = document.createElement('div');
        row.className = `followup-item clickable${item.due.getTime() === today ? ' due-today' : ''}`;
        row.innerHTML = `
            <span class="followup-due">${escapeHtml(dueLabel(item.due))}${item.type === 'meeting' ? ` · ${escapeHtml(item.start.toLocaleTimeString(getAppLocale(), { hour: '2-digit', minute: '2-digit' }))}` : ''}</span>
            <span class="note-type-badge badge-${item.type === 'plan' ? 'note' : item.type}">${FOLLOWUP_TYPE_LABELS[item.type]}</span>
            <span class="followup-title">${escapeHtml(item.title)}</span>
            <span class="followup-name sub-text">${escapeHtml(item.name)}</span>
        `;
        row.onclick = () => (item.type === 'plan' ? openAttackPlan(item.accountId) : openHistoryItem(item));
        container.appendChild(row);
    });
}

// Latest date anything happened on each opportunity: notes, form edits and past activities
function getLastTouchByOpp() {
    const now = new Date();
    const last = {};
    const touch = (id, value) => {
        const d = parseLocalDate(value);
        if (d && d <= now && (!last[id] || d > last[id])) last[id] = d;
    };
    for (const [id, notes] of Object.entries(currentConfig.notes || {})) (notes || []).forEach(n => touch(id, n.date));
    for (const [id, mat] of Object.entries(currentConfig.materials || {})) {
        touch(id, mat.lastUpdated);
        [...((mat.rfp && mat.rfp.activities) || []), ...((mat.demo && mat.demo.activities) || [])]
            .forEach(a => { touch(id, a.startDate); touch(id, a.date); });
        (mat.pocs || []).forEach(p => (p.timeline || []).forEach(m => { touch(id, m.startDate); touch(id, m.date); }));
    }
    if (typeof calendarTouches === 'function' && currentConfig.calendar) calendarTouches(touch);
    return last;
}

const parseAmount = (value) => parseFloat(String(value || '').replace(/[^0-9.-]/g, '')) || 0;

function readFollowupPrefs() {
    try {
        return JSON.parse(localStorage.getItem('followupPrefs')) || {};
    } catch (e) {
        return {};
    }
}

function saveFollowupPrefs(prefs) {
    try {
        localStorage.setItem('followupPrefs', JSON.stringify(prefs));
    } catch (e) { /* storage unavailable: keep defaults */ }
}

function renderStaleOpportunities() {
    const body = document.getElementById('followup-stale-body');
    const days = Number(document.getElementById('stale-days-select').value) || 30;
    const includeUntouched = document.getElementById('stale-include-untouched').checked;
    const onlyMine = document.getElementById('stale-only-mine').checked;
    const me = normalizeName(currentConfig.user && currentConfig.user.name);
    const lastTouch = getLastTouchByOpp();
    const today = startOfDay(new Date());

    const seen = new Set();
    const rows = currentConfig.opportunities
        .filter(o => {
            const id = o['Opportunity ID'];
            if (!id || seen.has(id) || !isOpenOpportunity(o)) return false;
            seen.add(id);
            return !onlyMine || (me && normalizeName(o['Lead Solution Architect']) === me);
        })
        .map(o => {
            const last = lastTouch[o['Opportunity ID']];
            return { opp: o, last, idle: last ? Math.floor((today - startOfDay(last)) / DAY_MS) : null };
        })
        .filter(r => (r.last ? r.idle >= days : includeUntouched))
        .sort((a, b) => parseAmount(b.opp['Amount']) - parseAmount(a.opp['Amount']));

    if (rows.length === 0) {
        body.innerHTML = `<tr><td colspan="100" class="empty-state">${getTranslation('followup_no_stale')}</td></tr>`;
        return;
    }

    body.innerHTML = rows.map(({ opp, last, idle }) => {
        const id = opp['Opportunity ID'];
        const amount = parseAmount(opp['Amount']).toLocaleString(getAppLocale(), { maximumFractionDigits: 0 });
        const lastLabel = last
            ? getTranslation('followup_days_ago', { days: idle })
            : getTranslation('followup_never');
        return `
            <tr>
                <td>${escapeHtml(opp['Account Name'])}</td>
                <td>${escapeHtml(opp['Opportunity Name'])}</td>
                <td>${escapeHtml(opp['Stage'])}</td>
                <td style="white-space: nowrap;">${escapeHtml(amount)} ${escapeHtml(opp['Amount Currency'] || '')}</td>
                <td style="white-space: nowrap;">${escapeHtml(opp['Close Date'])}</td>
                <td class="${last ? '' : 'sub-text'}" style="white-space: nowrap;">${escapeHtml(lastLabel)}</td>
                <td style="white-space: nowrap;">
                    <button class="primary-btn small" onclick="openNotes(${jsArg(id)})">${getTranslation('btn_notes')}</button>
                    <button class="secondary-btn small" onclick="openActivities(${jsArg(id)})">${getTranslation('btn_activities')}</button>
                </td>
            </tr>`;
    }).join('');
}

function renderFollowup() {
    renderUpcomingActivities();
    renderStaleOpportunities();
    refreshFollowupBadge();
}

(() => {
    const prefs = readFollowupPrefs();
    const daysSelect = document.getElementById('stale-days-select');
    const untouched = document.getElementById('stale-include-untouched');
    const onlyMine = document.getElementById('stale-only-mine');
    if (prefs.days) daysSelect.value = String(prefs.days);
    if (typeof prefs.includeUntouched === 'boolean') untouched.checked = prefs.includeUntouched;
    if (typeof prefs.onlyMine === 'boolean') onlyMine.checked = prefs.onlyMine;
    [daysSelect, untouched, onlyMine].forEach(el => el.addEventListener('change', () => {
        saveFollowupPrefs({ days: Number(daysSelect.value), includeUntouched: untouched.checked, onlyMine: onlyMine.checked });
        renderStaleOpportunities();
    }));
})();

// --- Pipeline dashboard ---
// Amounts are never summed across currencies: the charts show one currency at a time.
const PIPELINE_CLOSE_WINDOW_DAYS = 90;
const stageOrder = (stage) => {
    const m = String(stage || '').match(/\d+/);
    return m ? Number(m[0]) : 99;
};
const formatCompact = (value) => new Intl.NumberFormat(getAppLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value);

let chartTooltip = null;
function attachChartTooltip(target, title, detail) {
    const show = (x, y) => {
        if (!chartTooltip) {
            chartTooltip = document.createElement('div');
            chartTooltip.className = 'chart-tooltip';
            document.body.appendChild(chartTooltip);
        }
        chartTooltip.textContent = '';
        const strong = document.createElement('strong');
        strong.textContent = detail;
        const label = document.createElement('div');
        label.textContent = title;
        chartTooltip.append(strong, label);
        chartTooltip.style.left = `${x + 12}px`;
        chartTooltip.style.top = `${y + 12}px`;
        chartTooltip.classList.add('visible');
    };
    const hide = () => chartTooltip && chartTooltip.classList.remove('visible');
    target.addEventListener('pointermove', e => show(e.clientX, e.clientY));
    target.addEventListener('pointerleave', hide);
    target.addEventListener('focus', () => {
        const r = target.getBoundingClientRect();
        show(r.left + r.width / 2, r.top);
    });
    target.addEventListener('blur', hide);
}

// One-series horizontal bars; every bar carries its value as a visible label (few rows),
// the whole row is the hover/focus target. rows: [{ label, value, display, detail }]
function renderHBarChart(container, rows, emptyMessage) {
    container.innerHTML = '';
    const max = Math.max(0, ...rows.map(r => r.value));
    if (!rows.length || max === 0) {
        container.innerHTML = `<p class="empty-state">${escapeHtml(emptyMessage)}</p>`;
        return;
    }
    rows.forEach(r => {
        const row = document.createElement('div');
        row.className = 'hbar-row';
        row.tabIndex = 0;
        row.setAttribute('aria-label', `${r.label}: ${r.detail}`);

        const label = document.createElement('span');
        label.className = 'hbar-label';
        label.textContent = r.label;
        label.title = r.label;

        const track = document.createElement('div');
        track.className = 'hbar-track';
        const bar = document.createElement('div');
        bar.className = 'hbar-bar';
        // Leave room after the longest bar for its value label
        bar.style.width = r.value > 0 ? `max(2px, ${(r.value / max) * 78}%)` : '0';
        const value = document.createElement('span');
        value.className = 'hbar-value';
        value.textContent = r.display;
        track.append(bar, value);

        row.append(label, track);
        attachChartTooltip(row, r.label, r.detail);
        container.appendChild(row);
    });
}

function renderKpis(container, tiles) {
    container.innerHTML = '';
    tiles.forEach(t => {
        const tile = document.createElement('div');
        tile.className = 'kpi-tile';
        const label = document.createElement('span');
        label.className = 'kpi-label';
        label.textContent = t.label;
        const value = document.createElement('span');
        value.className = 'kpi-value';
        value.textContent = t.value;
        tile.append(label, value);
        if (t.note) {
            const note = document.createElement('span');
            note.className = 'kpi-note';
            note.textContent = t.note;
            tile.appendChild(note);
        }
        container.appendChild(tile);
    });
}

function renderPipeline() {
    const select = document.getElementById('pipeline-currency-select');
    const onlyMine = document.getElementById('pipeline-only-mine').checked;
    const me = normalizeName(currentConfig.user && currentConfig.user.name);
    const today = startOfDay(new Date());

    const seen = new Set();
    const open = currentConfig.opportunities.filter(o => {
        const id = o['Opportunity ID'];
        if (!id || seen.has(id) || !isOpenOpportunity(o)) return false;
        seen.add(id);
        return !onlyMine || (me && normalizeName(o['Lead Solution Architect']) === me);
    });

    // Currency selector: currencies present in open opportunities, most frequent first
    const byCurrency = {};
    open.forEach(o => { const c = o['Amount Currency'] || ''; byCurrency[c] = (byCurrency[c] || 0) + 1; });
    const currencies = Object.keys(byCurrency).filter(Boolean).sort((a, b) => byCurrency[b] - byCurrency[a]);
    const previous = select.value;
    select.innerHTML = currencies.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${byCurrency[c]})</option>`).join('');
    if (currencies.includes(previous)) select.value = previous;
    const currency = select.value;
    const inCurrency = open.filter(o => (o['Amount Currency'] || '') === currency);
    const fmtAmount = (v) => `${formatCompact(v)} ${currency}`;

    const closeDate = (o) => parseCustomDate(o['Close Date']);
    const windowEnd = new Date(today.getTime() + PIPELINE_CLOSE_WINDOW_DAYS * DAY_MS);
    const closingSoon = open.filter(o => { const d = closeDate(o); return d && d >= today && d <= windowEnd; });
    const closingSoonAmount = closingSoon.filter(o => (o['Amount Currency'] || '') === currency)
        .reduce((sum, o) => sum + parseAmount(o['Amount']), 0);
    const pastClose = open.filter(o => { const d = closeDate(o); return d && d < today; });
    const withWork = open.filter(o => {
        const m = currentConfig.materials[o['Opportunity ID']] || {};
        return (m.pocs && m.pocs.length) || (m.rfp && m.rfp.activities && m.rfp.activities.length) || (m.demo && m.demo.activities && m.demo.activities.length);
    });

    renderKpis(document.getElementById('pipeline-kpis'), [
        { label: getTranslation('kpi_open_opps'), value: open.length.toLocaleString(getAppLocale()) },
        { label: getTranslation('kpi_open_pipeline', { currency }), value: currency ? fmtAmount(inCurrency.reduce((s, o) => s + parseAmount(o['Amount']), 0)) : '—' },
        { label: getTranslation('kpi_closing_soon'), value: closingSoon.length.toLocaleString(getAppLocale()), note: currency ? fmtAmount(closingSoonAmount) : '' },
        { label: getTranslation('kpi_past_close'), value: pastClose.length.toLocaleString(getAppLocale()), note: getTranslation('kpi_past_close_note') },
        { label: getTranslation('kpi_active_work'), value: withWork.length.toLocaleString(getAppLocale()), note: getTranslation('kpi_active_work_note') }
    ]);

    const others = Object.keys(byCurrency).filter(c => c !== currency)
        .map(c => `${c || getTranslation('label_no_currency')} ${byCurrency[c]}`).join(' · ');
    document.getElementById('pipeline-currency-note').textContent = others
        ? getTranslation('pipeline_currency_note', { currency, others })
        : '';

    // 1. Open amount by stage
    const stages = {};
    inCurrency.forEach(o => {
        const s = o['Stage'] || '—';
        stages[s] = stages[s] || { amount: 0, count: 0 };
        stages[s].amount += parseAmount(o['Amount']);
        stages[s].count++;
    });
    renderHBarChart(document.getElementById('chart-by-stage'),
        Object.entries(stages).sort((a, b) => stageOrder(a[0]) - stageOrder(b[0])).map(([stage, v]) => ({
            label: stage, value: v.amount, display: fmtAmount(v.amount),
            detail: getTranslation('chart_detail_amount', { amount: fmtAmount(v.amount), count: v.count })
        })),
        getTranslation('chart_empty'));

    // 2. Expected close per month (plus opportunities whose close date already passed)
    const months = [];
    const pastRow = { label: getTranslation('chart_past_close_row'), amount: 0, count: 0 };
    for (let i = 0; i < 6; i++) {
        const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
        months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString(getAppLocale(), { month: 'short', year: 'numeric' }), amount: 0, count: 0 });
    }
    inCurrency.forEach(o => {
        const d = closeDate(o);
        if (!d) return;
        const bucket = d < today ? pastRow : months.find(m => m.key === `${d.getFullYear()}-${d.getMonth()}`);
        if (bucket) { bucket.amount += parseAmount(o['Amount']); bucket.count++; }
    });
    renderHBarChart(document.getElementById('chart-by-close-month'),
        [...(pastRow.count ? [pastRow] : []), ...months].map(m => ({
            label: m.label, value: m.amount, display: fmtAmount(m.amount),
            detail: getTranslation('chart_detail_amount', { amount: fmtAmount(m.amount), count: m.count })
        })),
        getTranslation('chart_empty'));

    // 3. Activities due per week (Monday-based), next 8 weeks
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const weeks = Array.from({ length: 8 }, (_, i) => {
        const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i * 7);
        const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
        return { start, end, items: [] };
    });
    collectDatedActivities().forEach(a => {
        const w = weeks.find(wk => a.due >= wk.start && a.due <= wk.end);
        if (w) w.items.push(a);
    });
    const dayFmt = (d) => d.toLocaleDateString(getAppLocale(), { day: 'numeric', month: 'short' });
    renderHBarChart(document.getElementById('chart-activity-load'),
        weeks.map(w => {
            const byType = {};
            w.items.forEach(a => { byType[FOLLOWUP_TYPE_LABELS[a.type]] = (byType[FOLLOWUP_TYPE_LABELS[a.type]] || 0) + 1; });
            const breakdown = Object.entries(byType).map(([t, n]) => `${t} ${n}`).join(' · ');
            return {
                label: `${dayFmt(w.start)} – ${dayFmt(w.end)}`, value: w.items.length, display: String(w.items.length),
                detail: breakdown || getTranslation('chart_no_activities')
            };
        }),
        getTranslation('chart_no_activities_8w'));
}

document.getElementById('pipeline-currency-select').addEventListener('change', renderPipeline);
document.getElementById('pipeline-only-mine').addEventListener('change', renderPipeline);

// --- Calendar export (.ics) ---
// All-day events for every dated activity from 30 days ago on. UIDs are built from the
// activity's position, so re-importing the file updates events instead of duplicating them.
const ICS_LOOKBACK_DAYS = 30;
const icsEscape = (text) => String(text || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

// RFC 5545: lines longer than 75 octets continue on the next line after a space
function icsFold(line) {
    const encoder = new TextEncoder();
    let out = '';
    let current = '';
    let length = 0;
    for (const ch of line) {
        const size = encoder.encode(ch).length;
        if (length + size > 75) {
            out += `${current}\r\n `;
            current = '';
            length = 1;
        }
        current += ch;
        length += size;
    }
    return out + current;
}

function exportActivitiesIcs() {
    const since = new Date(startOfDay(new Date()).getTime() - ICS_LOOKBACK_DAYS * DAY_MS);
    const items = collectDatedActivities().filter(a => a.due >= since);
    if (items.length === 0) {
        showToast(getTranslation('toast_ics_empty'));
        return;
    }
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Presales Integrity Ledger//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    items.forEach(a => {
        const owner = a.oppId || a.accountId;
        const uid = [a.type, owner, a.pocIndex ?? '', a.rowIndex ?? ''].join('-').replace(/[^A-Za-z0-9-]/g, '');
        const end = new Date(a.due.getFullYear(), a.due.getMonth(), a.due.getDate() + 1);
        lines.push(
            'BEGIN:VEVENT',
            `UID:${uid}@presales-integrity-ledger`,
            `DTSTAMP:${stamp}`,
            `DTSTART;VALUE=DATE:${icsDate(a.start || a.due)}`,
            `DTEND;VALUE=DATE:${icsDate(end)}`,
            `SUMMARY:${icsEscape(`[${FOLLOWUP_TYPE_LABELS[a.type] === '🎯' ? getTranslation('label_plan_short') : FOLLOWUP_TYPE_LABELS[a.type]}] ${a.title}`)}`,
            `DESCRIPTION:${icsEscape(a.name)}`,
            'TRANSP:TRANSPARENT',
            'END:VEVENT'
        );
    });
    lines.push('END:VCALENDAR');

    const blob = new Blob([lines.map(icsFold).join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `presales-actividades-${icsDate(new Date())}.ics`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(getTranslation('toast_ics_exported', { count: items.length }), 'success');
}

document.getElementById('export-ics-btn').addEventListener('click', exportActivitiesIcs);

// --- Per-opportunity CSV changes ---
// Each opportunity keeps the changes from the last import that actually changed it; an import
// that brings it unchanged leaves the previous record in place.
const IMPORT_CHANGES_FILE = 'import_changes.json';
const IMPORT_FIELD_LABELS = { 'Stage': 'Stage', 'Amount': 'label_field_amount', 'Close Date': 'label_field_close_date' };

async function recordImportChanges(summary) {
    const changes = currentConfig.importChanges;
    const stamp = { importedAt: summary.importedAt, fileName: summary.fileName };
    const add = (id, change) => {
        if (!changes[id] || changes[id].importedAt !== summary.importedAt) changes[id] = { ...stamp, isNew: false, changes: [] };
        changes[id].changes.push(change);
    };
    summary.stageChanges.forEach(c => add(c.id, { field: 'Stage', from: c.from, to: c.to }));
    summary.amountChanges.forEach(c => add(c.id, { field: 'Amount', from: c.from, to: c.to }));
    summary.closeDateChanges.forEach(c => add(c.id, { field: 'Close Date', from: c.from, to: c.to }));
    summary.added.forEach(c => { changes[c.id] = { ...stamp, isNew: true, changes: [] }; });
    await window.electronAPI.saveFile(currentConfig.directory, IMPORT_CHANGES_FILE, changes);
}

function formatImportValue(field, value, opp) {
    if (field !== 'Amount') return value || '—';
    return `${parseAmount(value).toLocaleString(getAppLocale(), { maximumFractionDigits: 0 })} ${opp['Amount Currency'] || ''}`.trim();
}

function describeImportChange(entry, opp) {
    const date = new Date(entry.importedAt).toLocaleDateString(getAppLocale());
    if (entry.isNew) return getTranslation('import_change_new', { date });
    const parts = entry.changes.map(c =>
        `${getTranslation(IMPORT_FIELD_LABELS[c.field])}: ${formatImportValue(c.field, c.from, opp)} → ${formatImportValue(c.field, c.to, opp)}`);
    return `${getTranslation('import_change_title', { date })}\n${parts.join('\n')}`;
}

function renderImportChangePanel(oppId, opp) {
    const entry = currentConfig.importChanges[oppId];
    if (!entry) return;
    const panel = document.createElement('div');
    panel.className = 'csv-change-panel';
    const title = document.createElement('strong');
    title.textContent = entry.isNew
        ? getTranslation('import_change_new', { date: new Date(entry.importedAt).toLocaleDateString(getAppLocale()) })
        : getTranslation('import_change_title', { date: new Date(entry.importedAt).toLocaleDateString(getAppLocale()) });
    panel.appendChild(title);
    if (entry.fileName) {
        const file = document.createElement('span');
        file.className = 'sub-text';
        file.textContent = ` · ${entry.fileName}`;
        title.after(file);
    }
    entry.changes.forEach(c => {
        const line = document.createElement('div');
        const label = document.createElement('span');
        label.className = 'sub-text';
        label.textContent = `${getTranslation(IMPORT_FIELD_LABELS[c.field])}: `;
        line.append(label, `${formatImportValue(c.field, c.from, opp)} → ${formatImportValue(c.field, c.to, opp)}`);
        panel.appendChild(line);
    });
    elements.detailsContent.appendChild(panel);
}

// --- CSV import summary ---
const IMPORT_SUMMARY_FILE = 'last_import.json';
const IMPORT_SUMMARY_LIST_LIMIT = 50;

// Compares the opportunities before and after an import (both keyed by Opportunity ID)
function buildImportSummary(before, importedIds, fileName) {
    const after = new Map(currentConfig.opportunities.map(o => [o['Opportunity ID'], o]));
    const brief = (o) => ({ id: o['Opportunity ID'], name: o['Opportunity Name'] || o['Opportunity ID'], account: o['Account Name'] || '' });
    const summary = { importedAt: new Date().toISOString(), fileName, rows: importedIds.size, added: [], stageChanges: [], amountChanges: [], closeDateChanges: [], notInFile: [] };

    importedIds.forEach(id => {
        const now = after.get(id);
        const prev = before.get(id);
        if (!now) return;
        if (!prev) {
            summary.added.push({ ...brief(now), stage: now['Stage'] || '', amount: now['Amount'] || '', currency: now['Amount Currency'] || '' });
            return;
        }
        if ((prev['Stage'] || '') !== (now['Stage'] || '')) {
            summary.stageChanges.push({ ...brief(now), from: prev['Stage'] || '', to: now['Stage'] || '', closed: isOpenOpportunity(prev) && !isOpenOpportunity(now) });
        }
        if (parseAmount(prev['Amount']) !== parseAmount(now['Amount'])) {
            summary.amountChanges.push({ ...brief(now), from: prev['Amount'] || '0', to: now['Amount'] || '0', currency: now['Amount Currency'] || '' });
        }
        if ((prev['Close Date'] || '') !== (now['Close Date'] || '')) {
            summary.closeDateChanges.push({ ...brief(now), from: prev['Close Date'] || '—', to: now['Close Date'] || '—' });
        }
    });
    // Open opportunities the file didn't mention (the report may simply be filtered)
    before.forEach((o, id) => {
        if (!importedIds.has(id) && isOpenOpportunity(o)) summary.notInFile.push(brief(o));
    });
    return summary;
}

function renderImportSummary(summary) {
    const container = document.getElementById('import-summary-content');
    container.innerHTML = '';
    const header = document.createElement('p');
    header.className = 'sub-text';
    header.textContent = getTranslation('import_summary_header', {
        file: summary.fileName || 'CSV',
        date: new Date(summary.importedAt).toLocaleString(getAppLocale()),
        rows: summary.rows
    });
    container.appendChild(header);

    const amount = (v, c) => `${parseAmount(v).toLocaleString(getAppLocale(), { maximumFractionDigits: 0 })} ${c || ''}`.trim();
    const sections = [
        ['import_section_stage', summary.stageChanges, i => `${i.from} → ${i.to}`, i => i.closed],
        ['import_section_added', summary.added, i => `${i.stage} · ${amount(i.amount, i.currency)}`],
        ['import_section_amount', summary.amountChanges, i => `${amount(i.from, i.currency)} → ${amount(i.to, i.currency)}`],
        ['import_section_close', summary.closeDateChanges, i => `${i.from} → ${i.to}`],
        ['import_section_not_in_file', summary.notInFile, () => '']
    ];

    let anything = false;
    sections.forEach(([key, list, describe, highlight]) => {
        if (!list.length) return;
        anything = true;
        const section = document.createElement('section');
        section.className = 'import-section';
        const title = document.createElement('h4');
        title.textContent = getTranslation(key, { count: list.length });
        section.appendChild(title);
        if (key === 'import_section_not_in_file') {
            const hint = document.createElement('p');
            hint.className = 'sub-text';
            hint.textContent = getTranslation('import_not_in_file_hint');
            section.appendChild(hint);
        }
        list.slice(0, IMPORT_SUMMARY_LIST_LIMIT).forEach(item => {
            const row = document.createElement('div');
            row.className = `import-item clickable${highlight && highlight(item) ? ' closed' : ''}`;
            const name = document.createElement('span');
            name.className = 'import-item-name';
            name.textContent = item.account ? `${item.name} · ${item.account}` : item.name;
            const change = document.createElement('span');
            change.className = 'import-item-change';
            change.textContent = describe(item);
            row.append(name, change);
            row.onclick = () => {
                document.getElementById('import-summary-modal').classList.add('hidden');
                openDetails(item.id);
            };
            section.appendChild(row);
        });
        if (list.length > IMPORT_SUMMARY_LIST_LIMIT) {
            const more = document.createElement('p');
            more.className = 'sub-text';
            more.textContent = getTranslation('import_more', { count: list.length - IMPORT_SUMMARY_LIST_LIMIT });
            section.appendChild(more);
        }
        container.appendChild(section);
    });
    if (!anything) {
        const none = document.createElement('p');
        none.className = 'empty-state';
        none.textContent = getTranslation('import_no_changes');
        container.appendChild(none);
    }
    document.getElementById('import-summary-modal').classList.remove('hidden');
}

document.getElementById('close-import-summary-btn').onclick = () => {
    document.getElementById('import-summary-modal').classList.add('hidden');
};

document.getElementById('show-import-summary-btn').addEventListener('click', async () => {
    const summary = currentConfig.directory && await window.electronAPI.loadFile(currentConfig.directory, IMPORT_SUMMARY_FILE);
    if (summary) renderImportSummary(summary);
    else showToast(getTranslation('toast_no_import_summary'));
});

// --- Account map (Obsidian-style graph) ---
// Account -> opportunity status groups -> opportunities -> work items (PoC, RFP, Demo, notes),
// plus contacts and attack plan. Groups expand/collapse like a tree; dragged nodes stay pinned.
// Layout (pinned positions, expanded groups) is saved per account in accounts.json; display
// toggles are a per-viewer preference.
const MAP_STATUS = {
    // Validated with the dataviz palette checks (CVD separation on all pairs, every theme);
    // each status also carries a glyph and a label, never color alone.
    open: { color: '#2a78d6', glyph: '●', key: 'map_group_open' },
    won: { color: '#1baf7a', glyph: '✓', key: 'map_group_won' },
    lost: { color: '#eb6834', glyph: '✕', key: 'map_group_lost' },
    inactive: { color: '#8a8f98', glyph: '–', key: 'map_group_inactive' }
};
const MAP_STATUS_ORDER = ['open', 'won', 'lost', 'inactive'];
const MAP_WORK_GLYPHS = { poc: '🧪', rfp: '📄', demo: '📽️', notes: '📝', contact: '👤', plan: '🎯', contacts: '👥', meetings: '📅' };
const MAP_LINK_DISTANCE = { group: 150, opp: 95, poc: 48, rfp: 48, demo: 48, notes: 48, meetings: 48, plan: 130, contacts: 120, contact: 60 };
const SVG_NS = 'http://www.w3.org/2000/svg';

function oppStatus(stage) {
    const s = String(stage || '');
    if (!CLOSED_STAGE_PATTERN.test(s)) return 'open';
    if (/lost|perdid|competition/i.test(s)) return 'lost';
    if (/disqualif|inactive|terminat|no opportunity/i.test(s)) return 'inactive';
    return 'won';
}

const truncateLabel = (text, max = 28) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const plainText = (html) => new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent.trim();

function readMapPrefs() {
    try {
        return { showWork: true, showContacts: true, sizeByAmount: true, ...JSON.parse(localStorage.getItem('accountMapPrefs') || '{}') };
    } catch (e) {
        return { showWork: true, showContacts: true, sizeByAmount: true };
    }
}

function saveMapPrefs(prefs) {
    try {
        localStorage.setItem('accountMapPrefs', JSON.stringify(prefs));
    } catch (e) { /* storage unavailable: keep defaults */ }
}

const accountMap = {
    accountId: null,
    nodes: [],
    links: [],
    byId: new Map(),
    view: { x: 0, y: 0, k: 1 },
    alpha: 0,
    frame: null,
    selectedId: null,
    prefs: readMapPrefs()
};

function getMapLayout(accountId) {
    const account = currentConfig.accounts[accountId] || {};
    const layout = account.mapLayout || {};
    return { positions: layout.positions || {}, expanded: layout.expanded || {}, hidden: layout.hidden || {} };
}

const saveMapLayoutDebounced = debounce(async (accountId, layout) => {
    if (!currentConfig.accounts[accountId]) currentConfig.accounts[accountId] = {};
    currentConfig.accounts[accountId].mapLayout = layout;
    await window.electronAPI.saveFile(currentConfig.directory, 'accounts.json', currentConfig.accounts);
}, 600);

function persistMapLayout() {
    const positions = {};
    accountMap.nodes.forEach(n => { if (n.pinned) positions[n.id] = { x: Math.round(n.x), y: Math.round(n.y) }; });
    saveMapLayoutDebounced(accountMap.accountId, { positions, expanded: accountMap.expanded, hidden: accountMap.hidden });
}

function buildAccountGraph(accountId) {
    const prefs = accountMap.prefs;
    const expanded = accountMap.expanded;
    const account = currentConfig.accounts[accountId] || {};
    const seen = new Set();
    const opps = currentConfig.opportunities.filter(o => {
        const id = o['Opportunity ID'];
        if (o['Account ID'] !== accountId || !id || seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    const accountName = (opps[0] && opps[0]['Account Name']) || accountId;
    const maxAmount = Math.max(1, ...opps.map(o => parseAmount(o['Amount'])));

    const accountMeetings = typeof meetingsForAccount === 'function' && currentConfig.calendar ? meetingsForAccount(accountId) : [];

    const nodes = [];
    const links = [];
    const present = new Set();
    // A hidden bubble takes its whole branch with it (children are only added under a present parent)
    const add = (node, parentId) => {
        if (accountMap.hidden[node.id] || (parentId && !present.has(parentId))) return;
        present.add(node.id);
        nodes.push(node);
        if (parentId) links.push({ source: parentId, target: node.id, distance: MAP_LINK_DISTANCE[node.type] || 80 });
    };

    add({ id: 'acc', type: 'account', label: accountName, r: 26, glyph: '🏢' });

    MAP_STATUS_ORDER.forEach(status => {
        const group = opps.filter(o => oppStatus(o['Stage']) === status);
        if (!group.length) return;
        const groupId = `grp:${status}`;
        const isOpen = expanded[groupId] ?? (status === 'open');
        add({ id: groupId, type: 'group', status, label: `${getTranslation(MAP_STATUS[status].key)} (${group.length})`, r: 15, glyph: MAP_STATUS[status].glyph, expandable: true, isOpen, count: group.length }, 'acc');
        if (!isOpen) return;

        group.forEach(o => {
            const oppId = o['Opportunity ID'];
            const r = prefs.sizeByAmount ? 8 + 14 * Math.sqrt(parseAmount(o['Amount']) / maxAmount) : 10;
            add({ id: `opp:${oppId}`, type: 'opp', status, label: o['Opportunity Name'] || oppId, r, glyph: MAP_STATUS[status].glyph, opp: o }, groupId);
            if (!prefs.showWork) return;

            const mat = currentConfig.materials[oppId] || {};
            (mat.pocs || []).forEach((poc, i) => {
                const objective = plainText(poc.objective) || getTranslation('label_no_objective');
                add({ id: `poc:${oppId}:${i}`, type: 'poc', label: `PoC · ${objective}`, r: 7, glyph: MAP_WORK_GLYPHS.poc, oppId, pocIndex: i }, `opp:${oppId}`);
            });
            if (mat.rfp && ((mat.rfp.activities && mat.rfp.activities.length) || mat.rfp.url)) {
                add({ id: `rfp:${oppId}`, type: 'rfp', label: `RFP (${(mat.rfp.activities || []).length})`, r: 7, glyph: MAP_WORK_GLYPHS.rfp, oppId }, `opp:${oppId}`);
            }
            if (mat.demo && ((mat.demo.activities && mat.demo.activities.length) || mat.demo.description || mat.demo.url)) {
                add({ id: `demo:${oppId}`, type: 'demo', label: `Demo (${(mat.demo.activities || []).length})`, r: 7, glyph: MAP_WORK_GLYPHS.demo, oppId }, `opp:${oppId}`);
            }
            const notes = currentConfig.notes[oppId] || [];
            if (notes.length) {
                add({ id: `notes:${oppId}`, type: 'notes', label: `${getTranslation('btn_notes')} (${notes.length})`, r: 7, glyph: MAP_WORK_GLYPHS.notes, oppId }, `opp:${oppId}`);
            }
            const oppMeetings = accountMeetings.filter(m => m.oppId === oppId).length;
            if (oppMeetings) {
                add({ id: `meetings:${oppId}`, type: 'meetings', label: `${getTranslation('label_meetings')} (${oppMeetings})`, r: 7, glyph: MAP_WORK_GLYPHS.meetings, oppId }, `opp:${oppId}`);
            }
        });
    });

    if (prefs.showWork) {
        const accountNotes = currentConfig.notes[ACCOUNT_NOTES_PREFIX + accountId] || [];
        if (accountNotes.length) {
            add({ id: 'notes:acc', type: 'notes', label: `${getTranslation('title_account_notes')} (${accountNotes.length})`, r: 10, glyph: MAP_WORK_GLYPHS.notes, accountNotes: true }, 'acc');
        }
        // Meetings linked to the account only, or to an opportunity that isn't on the map
        const looseMeetings = accountMeetings.filter(m => !m.oppId || !present.has(`meetings:${m.oppId}`)).length;
        if (looseMeetings) {
            add({ id: 'meetings:acc', type: 'meetings', label: `${getTranslation('label_meetings')} (${looseMeetings})`, r: 10, glyph: MAP_WORK_GLYPHS.meetings }, 'acc');
        }
    }

    if (prefs.showContacts) {
        if (account.attackPlan) {
            add({ id: 'plan', type: 'plan', label: getTranslation('title_attack_plan'), r: 11, glyph: MAP_WORK_GLYPHS.plan }, 'acc');
        }
        const contacts = (account.contacts || []).filter(c => c && c.name);
        if (contacts.length) {
            const isOpen = expanded['grp:contacts'] ?? (contacts.length <= 8);
            add({ id: 'grp:contacts', type: 'contacts', label: `${getTranslation('title_account_contacts')} (${contacts.length})`, r: 12, glyph: MAP_WORK_GLYPHS.contacts, expandable: true, isOpen }, 'acc');
            if (isOpen) {
                contacts.forEach((c, i) => add({ id: `contact:${i}`, type: 'contact', label: c.name, r: 7, glyph: MAP_WORK_GLYPHS.contact, contact: c }, 'grp:contacts'));
            }
        }
    }
    return { nodes, links, accountName, opps };
}

// Keeps the current coordinates of nodes that survive a rebuild (e.g. after expanding a group)
function setAccountGraph(graph) {
    const previous = accountMap.byId;
    const saved = accountMap.layout.positions;
    const byId = new Map();
    graph.nodes.forEach(n => {
        const old = previous.get(n.id);
        const parentLink = graph.links.find(l => l.target === n.id);
        const parent = parentLink && (byId.get(parentLink.source) || previous.get(parentLink.source));
        if (old) {
            Object.assign(n, { x: old.x, y: old.y, vx: 0, vy: 0, pinned: old.pinned });
        } else if (saved[n.id]) {
            Object.assign(n, { x: saved[n.id].x, y: saved[n.id].y, vx: 0, vy: 0, pinned: true });
        } else {
            const angle = Math.random() * Math.PI * 2;
            const base = parent || { x: 0, y: 0 };
            Object.assign(n, { x: base.x + Math.cos(angle) * 40, y: base.y + Math.sin(angle) * 40, vx: 0, vy: 0, pinned: n.id === 'acc' });
            if (n.id === 'acc') { n.x = 0; n.y = 0; }
        }
        byId.set(n.id, n);
    });
    accountMap.nodes = graph.nodes;
    accountMap.links = graph.links.map(l => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }));
    accountMap.byId = byId;
    accountMap.neighbors = new Map(graph.nodes.map(n => [n.id, new Set([n.id])]));
    accountMap.links.forEach(l => {
        accountMap.neighbors.get(l.source.id).add(l.target.id);
        accountMap.neighbors.get(l.target.id).add(l.source.id);
    });
}

// Small force simulation: all-pairs repulsion, springs on links, weak pull to the center
function tickAccountMap() {
    const { nodes, links } = accountMap;
    const alpha = accountMap.alpha;
    for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i];
            const b = nodes[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let d2 = dx * dx + dy * dy;
            if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
            const minDist = a.r + b.r + 14;
            const force = (2200 * alpha) / Math.max(d2, minDist * minDist * 0.5);
            const d = Math.sqrt(d2);
            const fx = (dx / d) * force;
            const fy = (dy / d) * force;
            a.vx -= fx; a.vy -= fy;
            b.vx += fx; b.vy += fy;
        }
    }
    links.forEach(l => {
        const dx = l.target.x - l.source.x;
        const dy = l.target.y - l.source.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const k = ((d - l.distance) / d) * 0.12 * alpha;
        l.source.vx += dx * k; l.source.vy += dy * k;
        l.target.vx -= dx * k; l.target.vy -= dy * k;
    });
    nodes.forEach(n => {
        if (n.pinned || n.dragging) { n.vx = 0; n.vy = 0; return; }
        n.vx -= n.x * 0.004 * alpha;
        n.vy -= n.y * 0.004 * alpha;
        n.vx *= 0.6; n.vy *= 0.6;
        n.x += n.vx; n.y += n.vy;
    });
    // Collision: push apart any two circles (plus room for labels) that overlap
    for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i];
            const b = nodes[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
            const min = a.r + b.r + 10;
            if (d >= min) continue;
            const push = (min - d) / d / 2;
            const aFixed = a.pinned || a.dragging;
            const bFixed = b.pinned || b.dragging;
            if (aFixed && bFixed) continue;
            const ka = aFixed ? 0 : (bFixed ? 2 : 1);
            const kb = bFixed ? 0 : (aFixed ? 2 : 1);
            a.x -= dx * push * ka; a.y -= dy * push * ka;
            b.x += dx * push * kb; b.y += dy * push * kb;
        }
    }
}

function startAccountMapSimulation(alpha = 1) {
    accountMap.alpha = Math.max(accountMap.alpha, alpha);
    if (accountMap.frame) return;
    const step = () => {
        tickAccountMap();
        updateAccountMapPositions();
        accountMap.alpha *= 0.975;
        if (accountMap.alpha > 0.02) {
            accountMap.frame = requestAnimationFrame(step);
        } else {
            accountMap.frame = null;
        }
    };
    accountMap.frame = requestAnimationFrame(step);
}

function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
}

function renderAccountMapElements() {
    const svg = document.getElementById('account-map-svg');
    const linksLayer = svg.querySelector('.map-links');
    const nodesLayer = svg.querySelector('.map-nodes');
    linksLayer.textContent = '';
    nodesLayer.textContent = '';

    accountMap.links.forEach(l => {
        l.el = svgEl('line', { class: 'map-link' });
        linksLayer.appendChild(l.el);
    });

    accountMap.nodes.forEach(n => {
        const g = svgEl('g', { class: `map-node type-${n.type}${n.status ? ` status-${n.status}` : ''}`, tabindex: '0', role: 'button' });
        g.setAttribute('aria-label', n.label);
        const circle = svgEl('circle', { r: n.r, class: 'map-node-circle' });
        if (n.status) circle.style.fill = MAP_STATUS[n.status].color;
        const glyph = svgEl('text', { class: 'map-node-glyph', 'text-anchor': 'middle', dy: '0.35em' });
        glyph.textContent = n.expandable ? (n.isOpen ? '−' : '+') : n.glyph;
        if (n.type === 'opp' || n.type === 'account' || n.type === 'group') glyph.style.fontSize = `${Math.max(9, n.r * 0.9)}px`;
        const label = svgEl('text', { class: 'map-node-label', 'text-anchor': 'middle', y: n.r + 13 });
        label.textContent = truncateLabel(n.label, n.type === 'account' ? 40 : 28);
        const title = svgEl('title');
        title.textContent = n.opp
            ? `${n.label}\n${n.opp['Stage'] || ''} · ${parseAmount(n.opp['Amount']).toLocaleString(getAppLocale(), { maximumFractionDigits: 0 })} ${n.opp['Amount Currency'] || ''}`
            : n.label;
        g.append(title, circle, glyph, label);
        n.el = g;
        bindAccountMapNode(n);
        nodesLayer.appendChild(g);
    });

    applyAccountMapSearch();
    markAccountMapSelection();
    updateAccountMapPositions();
}

function updateAccountMapPositions() {
    accountMap.links.forEach(l => {
        l.el.setAttribute('x1', l.source.x);
        l.el.setAttribute('y1', l.source.y);
        l.el.setAttribute('x2', l.target.x);
        l.el.setAttribute('y2', l.target.y);
    });
    accountMap.nodes.forEach(n => n.el && n.el.setAttribute('transform', `translate(${n.x},${n.y})`));
}

function applyAccountMapView() {
    const { x, y, k } = accountMap.view;
    document.getElementById('account-map-viewport').setAttribute('transform', `translate(${x},${y}) scale(${k})`);
    // Like Obsidian, small labels appear only once you zoom in
    document.getElementById('account-map-svg').classList.toggle('zoomed-out', k < 0.75);
}

function fitAccountMap() {
    const svg = document.getElementById('account-map-svg');
    const { width, height } = svg.getBoundingClientRect();
    if (!accountMap.nodes.length || !width) return;
    const xs = accountMap.nodes.map(n => n.x);
    const ys = accountMap.nodes.map(n => n.y);
    const pad = 60;
    const minX = Math.min(...xs) - pad;
    const maxX = Math.max(...xs) + pad;
    const minY = Math.min(...ys) - pad;
    const maxY = Math.max(...ys) + pad;
    const k = Math.min(2, Math.max(0.2, Math.min(width / (maxX - minX), height / (maxY - minY))));
    accountMap.view = { k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k };
    applyAccountMapView();
}

function highlightAccountMapNeighbors(nodeId) {
    const svg = document.getElementById('account-map-svg');
    const neighbors = nodeId ? accountMap.neighbors.get(nodeId) : null;
    svg.classList.toggle('has-focus', !!neighbors);
    accountMap.nodes.forEach(n => n.el.classList.toggle('neighbor', !!neighbors && neighbors.has(n.id)));
    accountMap.links.forEach(l => l.el.classList.toggle('neighbor', !!neighbors && (l.source.id === nodeId || l.target.id === nodeId)));
}

function bindAccountMapNode(n) {
    n.el.addEventListener('pointerenter', () => highlightAccountMapNeighbors(n.id));
    n.el.addEventListener('pointerleave', () => !n.dragging && highlightAccountMapNeighbors(null));
    n.el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activateAccountMapNode(n); }
        if (e.key === 'Delete' && n.id !== 'acc') { e.preventDefault(); hideAccountMapNode(n); }
    });
    n.el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (n.id !== 'acc') showAccountMapMenu(n, e.clientX, e.clientY);
    });
    n.el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        n.el.setPointerCapture(e.pointerId);
        const start = { x: e.clientX, y: e.clientY };
        let moved = false;
        n.dragging = true;
        const onMove = (ev) => {
            if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
            moved = true;
            n.x += (ev.clientX - start.x) / accountMap.view.k;
            n.y += (ev.clientY - start.y) / accountMap.view.k;
            start.x = ev.clientX;
            start.y = ev.clientY;
            updateAccountMapPositions();
            startAccountMapSimulation(0.3);
        };
        const onUp = () => {
            n.el.removeEventListener('pointermove', onMove);
            n.el.removeEventListener('pointerup', onUp);
            n.dragging = false;
            if (moved) {
                n.pinned = true; // dragged nodes stay where they were dropped
                persistMapLayout();
            } else {
                activateAccountMapNode(n);
            }
        };
        n.el.addEventListener('pointermove', onMove);
        n.el.addEventListener('pointerup', onUp);
    });
}

function hideAccountMapNode(n) {
    closeAccountMapMenu();
    accountMap.hidden[n.id] = n.label;
    if (accountMap.selectedId === n.id) accountMap.selectedId = null;
    if (!accountMap.selectedId) renderAccountMapPanel(null); // refresh the "Hidden" list
    highlightAccountMapNeighbors(null);
    persistMapLayout();
    rebuildAccountMap(0.2);
    updateHiddenControls();
}

function showAccountMapNodes(ids) {
    ids.forEach(id => delete accountMap.hidden[id]);
    persistMapLayout();
    rebuildAccountMap(0.4);
    updateHiddenControls();
    if (!accountMap.selectedId) renderAccountMapPanel(null);
}

function updateHiddenControls() {
    const count = Object.keys(accountMap.hidden).length;
    const btn = document.getElementById('map-show-hidden-btn');
    btn.classList.toggle('hidden', count === 0);
    btn.textContent = getTranslation('btn_map_show_hidden', { count });
}

function closeAccountMapMenu() {
    const menu = document.getElementById('account-map-menu');
    if (menu) menu.remove();
}

function showAccountMapMenu(n, x, y) {
    closeAccountMapMenu();
    const menu = document.createElement('div');
    menu.id = 'account-map-menu';
    menu.className = 'map-context-menu';
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    const hide = document.createElement('button');
    hide.textContent = n.expandable || n.type === 'opp'
        ? getTranslation('map_hide_branch')
        : getTranslation('map_hide_bubble');
    hide.onclick = () => hideAccountMapNode(n);
    menu.appendChild(hide);
    document.body.appendChild(menu);
    setTimeout(() => document.addEventListener('pointerdown', (e) => {
        if (!menu.contains(e.target)) closeAccountMapMenu();
    }, { once: true }));
}

function rebuildAccountMap(alpha = 0.6) {
    setAccountGraph(buildAccountGraph(accountMap.accountId));
    renderAccountMapElements();
    renderAccountMapLegend();
    startAccountMapSimulation(alpha);
}

function activateAccountMapNode(n) {
    if (n.expandable) {
        accountMap.expanded[n.id] = !n.isOpen;
        persistMapLayout();
        rebuildAccountMap(0.6);
        return;
    }
    switch (n.type) {
        case 'poc':
            openHistoryItem({ type: 'poc', oppId: n.oppId, pocIndex: n.pocIndex, rowIndex: null });
            return;
        case 'rfp':
        case 'demo':
            openActivities(n.oppId, n.type === 'rfp' ? 'tab-rfp' : 'tab-demo');
            return;
        case 'meetings':
            openCalendarReview({ accountId: accountMap.accountId, tab: 'linked' });
            return;
        case 'notes':
            if (n.accountNotes) openAccountNotes(accountMap.accountId);
            else openNotes(n.oppId);
            return;
        case 'plan':
            openAttackPlan(accountMap.accountId);
            return;
        case 'contact':
            openAccountContacts(accountMap.accountId);
            return;
        default:
            accountMap.selectedId = n.id;
            markAccountMapSelection();
            renderAccountMapPanel(n);
    }
}

function markAccountMapSelection() {
    accountMap.nodes.forEach(n => n.el && n.el.classList.toggle('selected', n.id === accountMap.selectedId));
}

function mapPanelButton(labelKey, onClick, primary = false) {
    const btn = document.createElement('button');
    btn.className = `${primary ? 'primary-btn' : 'secondary-btn'} small`;
    btn.textContent = getTranslation(labelKey);
    btn.onclick = onClick;
    return btn;
}

function renderAccountMapPanel(n) {
    const panel = document.getElementById('account-map-panel');
    panel.textContent = '';
    const addRow = (labelText, value) => {
        if (!value) return;
        const row = document.createElement('div');
        row.className = 'map-panel-row';
        const label = document.createElement('span');
        label.className = 'sub-text';
        label.textContent = labelText;
        const val = document.createElement('span');
        val.textContent = value;
        row.append(label, val);
        panel.appendChild(row);
    };
    const title = document.createElement('h4');
    panel.appendChild(title);

    if (n && n.opp) {
        const o = n.opp;
        const oppId = o['Opportunity ID'];
        title.textContent = o['Opportunity Name'] || oppId;
        const badge = document.createElement('span');
        badge.className = 'map-status-pill';
        badge.style.setProperty('--status-color', MAP_STATUS[n.status].color);
        badge.textContent = `${MAP_STATUS[n.status].glyph} ${getTranslation(MAP_STATUS[n.status].key)}`;
        panel.appendChild(badge);
        addRow('Stage', o['Stage']);
        addRow(getTranslation('followup_col_amount'), `${parseAmount(o['Amount']).toLocaleString(getAppLocale(), { maximumFractionDigits: 0 })} ${o['Amount Currency'] || ''}`);
        addRow(getTranslation('followup_col_close'), o['Close Date']);
        addRow('Lead SA', o['Lead Solution Architect']);
        addRow('Owner', o['Opportunity Owner']);
        const change = currentConfig.importChanges[oppId];
        if (change) addRow('CSV', describeImportChange(change, o).split('\n').slice(1).join(' · ') || getTranslation('badge_new'));
        const actions = document.createElement('div');
        actions.className = 'map-panel-actions';
        actions.append(
            mapPanelButton('prefix_details', () => openDetails(oppId), true),
            mapPanelButton('btn_notes', () => openNotes(oppId)),
            mapPanelButton('btn_activities', () => openActivities(oppId)),
            mapPanelButton('map_hide_bubble', () => hideAccountMapNode(n))
        );
        panel.appendChild(actions);
        return;
    }

    // Account summary (default panel)
    const graph = accountMap.summary;
    title.textContent = graph.accountName;
    const account = currentConfig.accounts[accountMap.accountId] || {};
    addRow(getTranslation('map_label_category'), account.category);
    MAP_STATUS_ORDER.forEach(status => {
        const count = graph.opps.filter(o => oppStatus(o['Stage']) === status).length;
        if (count) addRow(`${MAP_STATUS[status].glyph} ${getTranslation(MAP_STATUS[status].key)}`, String(count));
    });
    const actions = document.createElement('div');
    actions.className = 'map-panel-actions';
    actions.append(
        mapPanelButton('title_attack_plan', () => openAttackPlan(accountMap.accountId)),
        mapPanelButton('title_account_contacts', () => openAccountContacts(accountMap.accountId))
    );
    panel.appendChild(actions);
    const hidden = Object.entries(accountMap.hidden);
    if (hidden.length) {
        const heading = document.createElement('h4');
        heading.className = 'map-hidden-title';
        heading.textContent = getTranslation('map_hidden_title', { count: hidden.length });
        panel.appendChild(heading);
        hidden.forEach(([id, label]) => {
            const row = document.createElement('div');
            row.className = 'map-hidden-row';
            const name = document.createElement('span');
            name.textContent = label;
            name.title = label;
            const show = document.createElement('button');
            show.className = 'text-btn';
            show.textContent = getTranslation('btn_map_show');
            show.onclick = () => showAccountMapNodes([id]);
            row.append(name, show);
            panel.appendChild(row);
        });
    }

    const hint = document.createElement('p');
    hint.className = 'sub-text';
    hint.textContent = getTranslation('map_panel_hint');
    panel.appendChild(hint);
}

function renderAccountMapLegend() {
    const legend = document.getElementById('account-map-legend');
    legend.textContent = '';
    MAP_STATUS_ORDER.forEach(status => {
        const count = accountMap.summary.opps.filter(o => oppStatus(o['Stage']) === status).length;
        if (!count) return;
        const item = document.createElement('span');
        item.className = 'map-legend-item';
        const swatch = document.createElement('span');
        swatch.className = 'map-legend-swatch';
        swatch.style.background = MAP_STATUS[status].color;
        swatch.textContent = MAP_STATUS[status].glyph;
        const text = document.createElement('span');
        text.textContent = `${getTranslation(MAP_STATUS[status].key)} ${count}`;
        item.append(swatch, text);
        legend.appendChild(item);
    });
}

// Search dims everything that doesn't match; a collapsed group lights up when it hides a match
function applyAccountMapSearch() {
    const query = normalizeName(document.getElementById('account-map-search').value);
    const svg = document.getElementById('account-map-svg');
    svg.classList.toggle('searching', !!query);
    if (!query) {
        accountMap.nodes.forEach(n => n.el && n.el.classList.remove('match'));
        return;
    }
    const hiddenMatches = new Set(accountMap.summary.opps
        .filter(o => normalizeName(o['Opportunity Name']).includes(query))
        .map(o => `grp:${oppStatus(o['Stage'])}`));
    accountMap.nodes.forEach(n => {
        const match = normalizeName(n.label).includes(query) || (n.expandable && !n.isOpen && hiddenMatches.has(n.id));
        n.el && n.el.classList.toggle('match', match);
    });
}

window.openAccountMap = (accountId) => {
    flushAutosaves();
    accountMap.accountId = accountId;
    accountMap.layout = getMapLayout(accountId);
    accountMap.expanded = { ...accountMap.layout.expanded };
    accountMap.hidden = { ...accountMap.layout.hidden };
    accountMap.byId = new Map();
    accountMap.selectedId = null;
    updateHiddenControls();
    accountMap.prefs = readMapPrefs();
    document.getElementById('map-show-work').checked = accountMap.prefs.showWork;
    document.getElementById('map-show-contacts').checked = accountMap.prefs.showContacts;
    document.getElementById('map-size-by-amount').checked = accountMap.prefs.sizeByAmount;
    document.getElementById('account-map-search').value = '';

    const graph = buildAccountGraph(accountId);
    accountMap.summary = graph;
    document.getElementById('account-map-title').textContent = getTranslation('title_account_map_for', { name: graph.accountName });
    document.getElementById('account-map-modal').classList.remove('hidden');

    setAccountGraph(graph);
    renderAccountMapElements();
    renderAccountMapLegend();
    renderAccountMapPanel(null);
    // Settle the layout off-screen first so the map opens already arranged
    accountMap.alpha = 1;
    for (let i = 0; i < 160; i++) { tickAccountMap(); accountMap.alpha *= 0.975; }
    updateAccountMapPositions();
    requestAnimationFrame(fitAccountMap);
};

(() => {
    const svg = document.getElementById('account-map-svg');

    // Pan by dragging the background
    svg.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.map-node')) return;
        svg.setPointerCapture(e.pointerId);
        const start = { x: e.clientX, y: e.clientY, vx: accountMap.view.x, vy: accountMap.view.y };
        svg.classList.add('panning');
        const onMove = (ev) => {
            accountMap.view.x = start.vx + ev.clientX - start.x;
            accountMap.view.y = start.vy + ev.clientY - start.y;
            applyAccountMapView();
        };
        const onUp = () => {
            svg.classList.remove('panning');
            svg.removeEventListener('pointermove', onMove);
            svg.removeEventListener('pointerup', onUp);
        };
        svg.addEventListener('pointermove', onMove);
        svg.addEventListener('pointerup', onUp);
    });

    // Zoom around the pointer
    svg.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = svg.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const { x, y, k } = accountMap.view;
        const nk = Math.min(3, Math.max(0.2, k * Math.exp(-e.deltaY * 0.0015)));
        accountMap.view = { k: nk, x: px - ((px - x) / k) * nk, y: py - ((py - y) / k) * nk };
        applyAccountMapView();
    }, { passive: false });

    document.getElementById('account-map-search').addEventListener('input', applyAccountMapSearch);
    document.getElementById('map-fit-btn').onclick = fitAccountMap;
    document.getElementById('map-show-hidden-btn').onclick = () => showAccountMapNodes(Object.keys(accountMap.hidden));
    document.getElementById('map-reset-btn').onclick = () => {
        accountMap.expanded = {};
        accountMap.layout = { positions: {}, expanded: {}, hidden: accountMap.hidden };
        accountMap.byId = new Map();
        accountMap.nodes = [];
        persistMapLayout();
        setAccountGraph(buildAccountGraph(accountMap.accountId));
        renderAccountMapElements();
        renderAccountMapLegend();
        accountMap.alpha = 1;
        for (let i = 0; i < 160; i++) { tickAccountMap(); accountMap.alpha *= 0.975; }
        updateAccountMapPositions();
        fitAccountMap();
    };
    [['map-show-work', 'showWork'], ['map-show-contacts', 'showContacts'], ['map-size-by-amount', 'sizeByAmount']].forEach(([id, key]) => {
        document.getElementById(id).addEventListener('change', (e) => {
            accountMap.prefs[key] = e.target.checked;
            saveMapPrefs(accountMap.prefs);
            rebuildAccountMap(0.5);
        });
    });
    // Coming back from notes/activities/details opened from the map: redraw with the new data
    new MutationObserver(mutations => {
        const mapModal = document.getElementById('account-map-modal');
        if (mapModal.classList.contains('hidden')) return;
        const closedOther = mutations.some(m => m.target !== mapModal && m.target.classList.contains('modal')
            && m.target.classList.contains('hidden') && !(m.oldValue || '').includes('hidden'));
        if (!closedOther) return;
        const selected = accountMap.byId.get(accountMap.selectedId);
        rebuildAccountMap(0.15);
        if (selected && selected.opp) renderAccountMapPanel(accountMap.byId.get(accountMap.selectedId) || null);
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });

    document.getElementById('close-account-map-btn').onclick = () => {
        closeAccountMapMenu();
        if (accountMap.frame) cancelAnimationFrame(accountMap.frame);
        accountMap.frame = null;
        document.getElementById('account-map-modal').classList.add('hidden');
    };
})();

// Open the note / activity behind a History card and highlight it
function openHistoryItem(item) {
    if (item.type === 'meeting') {
        openCalendarReview({ accountId: item.accountId, focusKey: item.meetingKey, tab: 'linked' });
        return;
    }
    const oppExists = item.oppId === 'global' || isAccountNotesKey(item.oppId) || currentConfig.opportunities.some(o => o['Opportunity ID'] === item.oppId);
    if (!oppExists) {
        showToast(getTranslation('err_history_opp_missing') || 'La oportunidad de este registro ya no existe');
        return;
    }

    if (item.type === 'note') {
        if (item.oppId === 'global') openGeneralNotes();
        else if (isAccountNotesKey(item.oppId)) openAccountNotes(item.oppId.slice(ACCOUNT_NOTES_PREFIX.length));
        else openNotes(item.oppId);
        highlightHistoryTarget(document.getElementById(`note-item-${item.noteIndex}`));
    } else if (item.type === 'poc') {
        openActivities(item.oppId, 'tab-pocs');
        editPoc(item.pocIndex);
        if (item.rowIndex !== null) highlightHistoryTarget(elements.pocTimelineBody.querySelectorAll('tr')[item.rowIndex]);
    } else {
        openActivities(item.oppId, item.type === 'rfp' ? 'tab-rfp' : 'tab-demo');
        const body = item.type === 'rfp' ? elements.rfpActivitiesBody : elements.demoActivitiesBody;
        highlightHistoryTarget(body.querySelectorAll('tr')[item.rowIndex]);
    }
}

function highlightHistoryTarget(el) {
    if (!el) return;
    // Wait for the modal to be laid out before scrolling to the target
    requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('history-target');
        setTimeout(() => el.classList.remove('history-target'), 2500);
    });
}

function renderGlobalNotesHistory() {
    elements.historyWeek.innerHTML = '';
    elements.historyMonth.innerHTML = '';
    elements.historyYear.innerHTML = '';

    const allItems = [];

    // Collect Notes
    for (const [id, notes] of Object.entries(currentConfig.notes)) {
        const isGlobal = id === 'global';
        const isAccount = isAccountNotesKey(id);
        const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === id);
        const accName = isAccount ? accountNameById(id.slice(ACCOUNT_NOTES_PREFIX.length)) : null;
        const name = isGlobal ? (getTranslation('btn_general_notes') || 'Notas Generales')
            : isAccount ? `${getTranslation('title_account_notes')}: ${accName}`
            : (opp ? opp['Opportunity Name'] : id);
        const account = isGlobal ? '-' : isAccount ? accName : (opp ? opp['Account Name'] : '-');

        notes.forEach((note, noteIndex) => {
            allItems.push({
                ...note,
                type: 'note',
                oppId: id,
                oppName: name,
                accountName: account,
                noteIndex
            });
        });
    }

    // Collect Activities (rowIndex = row of the activity in its editor, used to jump to it)
    const activitySummary = (act) => [
        act.activity,
        act.responsible ? `(Resp: ${act.responsible})` : '',
        act.comments
    ].filter(Boolean).join(' - ');

    for (const oppId in currentConfig.materials) {
        const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
        const name = opp ? opp['Opportunity Name'] : getTranslation('label_unknown_opp');
        const account = opp ? opp['Account Name'] : getTranslation('label_no_account');
        const stage = opp ? opp['Stage'] : '';
        const mat = currentConfig.materials[oppId];
        const base = { oppId, oppName: name, accountName: account, stage, isActivity: true };

        // PoC milestones (timeline); legacy PoCs only have "activities", which editPoc
        // migrates into the timeline after an initial "Inicio PoC" row
        if (mat.pocs) {
            mat.pocs.forEach((poc, pocIndex) => {
                if (poc.timeline && poc.timeline.length) {
                    poc.timeline.forEach((m, rowIndex) => {
                        if (!m.activity && !m.date) return;
                        allItems.push({ ...base, text: activitySummary(m), date: m.date, type: 'poc', pocIndex, rowIndex });
                    });
                } else if (poc.activities) {
                    const isMigrated = poc.description && !poc.objective;
                    poc.activities.forEach((act, actIndex) => {
                        allItems.push({ ...base, text: activitySummary(act), date: act.date, type: 'poc', pocIndex, rowIndex: isMigrated ? actIndex + 1 : null });
                    });
                }
            });
        }

        // RFP and Demo Activities
        [['rfp', mat.rfp], ['demo', mat.demo]].forEach(([type, section]) => {
            if (!section || !section.activities) return;
            section.activities.forEach((act, rowIndex) => {
                allItems.push({ ...base, text: activitySummary(act), date: act.date, type, rowIndex });
            });
        });
    }

    if (typeof calendarHistoryItems === 'function' && currentConfig.calendar) allItems.push(...calendarHistoryItems());

    // Sort descending
    allItems.sort((a, b) => new Date(b.date) - new Date(a.date));

    const now = new Date();
    const msWeek = 7 * 24 * 60 * 60 * 1000;
    const msMonth = 30 * 24 * 60 * 60 * 1000;
    const msYear = 365 * 24 * 60 * 60 * 1000;

    const getTypeLabel = (type) => {
        switch (type) {
            case 'note': return { label: 'Nota', class: 'badge-note' };
            case 'poc': return { label: 'PoC', class: 'badge-poc' };
            case 'rfp': return { label: 'RFP', class: 'badge-rfp' };
            case 'demo': return { label: 'Demo', class: 'badge-demo' };
            case 'meeting': return { label: getTranslation('label_meeting'), class: 'badge-meeting' };
            default: return { label: 'Item', class: 'badge-note' };
        }
    };

    allItems.forEach(item => {
        const itemDate = new Date(item.date);
        const diff = now - itemDate;
        const typeInfo = getTypeLabel(item.type);

        const card = document.createElement('div');
        card.className = 'history-card card clickable';
        card.title = getTranslation('tooltip_open_history_item') || 'Abrir';
        card.onclick = () => openHistoryItem(item);
        card.innerHTML = `
            <div class="history-card-header">
                <strong class="opp-link" ${item.oppId ? `onclick="event.stopPropagation(); openDetails(${jsArg(item.oppId)})"` : ''}>${escapeHtml(item.oppName)}</strong>
                <span class="sub-text">${escapeHtml(item.accountName)}</span>
            </div>
            <div class="history-card-body">
                <span class="note-type-badge ${typeInfo.class}">${typeInfo.label}</span>
                <div style="margin-top: 0.5rem; word-break: break-all;">${item.isActivity ? escapeHtml(item.text) : sanitizeHtml(item.text)}</div>
                <p class="sub-text" style="font-size: 0.8rem;">${escapeHtml(item.comments)}</p>
            </div>
            <div class="history-card-footer">
                <span class="note-stage-badge">${escapeHtml(item.stage)}</span>
                <span class="sub-text">${escapeHtml(formatToDDMMYYYY(item.date))}</span>
            </div>
        `;

        if (diff < msWeek) {
            elements.historyWeek.appendChild(card);
        } else if (diff < msMonth) {
            elements.historyMonth.appendChild(card);
        } else if (diff < msYear) {
            elements.historyYear.appendChild(card);
        }
    });

    if (!elements.historyWeek.children.length) elements.historyWeek.innerHTML = `<p class="sub-text" style="padding: 1rem;">${getTranslation('msg_no_activity_week')}</p>`;
    if (!elements.historyMonth.children.length) elements.historyMonth.innerHTML = `<p class="sub-text" style="padding: 1rem;">${getTranslation('msg_no_activity_month')}</p>`;
    if (!elements.historyYear.children.length) elements.historyYear.innerHTML = `<p class="sub-text" style="padding: 1rem;">${getTranslation('msg_no_activity_year')}</p>`;
}

function toggleSort(header) {
    if (currentConfig.currentSort.column === header) {
        currentConfig.currentSort.direction = currentConfig.currentSort.direction === 'asc' ? 'desc' : 'asc';
    } else {
        currentConfig.currentSort.column = header;
        currentConfig.currentSort.direction = 'asc';
    }
    renderOpportunities();
}

function renderOpportunities() {
    elements.oppListBody.innerHTML = '';
    elements.oppTableHead.innerHTML = '';

    const visibleCols = currentConfig.dataStructure.filter(s => s.visible);

    // 1. Render Table Head
    const headTr = document.createElement('tr');
    visibleCols.forEach((col, index) => {
        const th = document.createElement('th');
        th.className = 'sortable-header';
        
        // Add Sort Icon
        let sortIcon = '';
        if (currentConfig.currentSort.column === col.header) {
            sortIcon = currentConfig.currentSort.direction === 'asc' ? ' <i class="fas fa-sort-up"></i>' : ' <i class="fas fa-sort-down"></i>';
        } else {
            sortIcon = ' <i class="fas fa-sort" style="opacity: 0.3;"></i>';
        }
        
        th.innerHTML = `<span>${escapeHtml(col.header)}${sortIcon}</span>`;
        const isSorted = currentConfig.currentSort.field === col.header;
        th.innerHTML = `
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;">
                <span>${escapeHtml(col.header)}</span>
                <span class="sort-indicator" style="opacity: ${isSorted ? 1 : 0.2}; font-size: 0.7rem;">
                    ${isSorted ? (currentConfig.currentSort.direction === 'asc' ? '▲' : '▼') : '↕'}
                </span>
            </div>
        `;
        th.draggable = true;
        th.dataset.index = index;
        th.style.cursor = 'pointer';

        // Sort handler
        th.onclick = (e) => {
            // Don't sort if clicking a specific action or dragging
            if (e.target.closest('.order-btn')) return;
            
            if (currentConfig.currentSort.field === col.header) {
                currentConfig.currentSort.direction = currentConfig.currentSort.direction === 'asc' ? 'desc' : 'asc';
            } else {
                currentConfig.currentSort.field = col.header;
                currentConfig.currentSort.direction = 'asc';
            }
            renderOpportunities();
            autoSaveSidebarFilters();
        };

        // Drag events

        // Click event for sorting
        th.onclick = () => toggleSort(col.header);

        // Drag events
        th.ondragstart = (e) => {
            e.dataTransfer.setData('text/plain', index);
            th.classList.add('dragging');
        };
        th.ondragend = () => th.classList.remove('dragging');
        th.ondragover = (e) => {
            e.preventDefault();
            th.classList.add('drag-over');
        };
        th.ondragleave = () => th.classList.remove('drag-over');
        th.ondrop = async (e) => {
            e.preventDefault();
            th.classList.remove('drag-over');
            const fromIndex = parseInt(e.dataTransfer.getData('text/plain'));
            const toIndex = index;

            if (fromIndex !== toIndex) {
                // Reorder in currentConfig.dataStructure
                const visibleHeaders = visibleCols.map(c => c.header);
                const fromHeader = visibleHeaders[fromIndex];
                const toHeader = visibleHeaders[toIndex];

                const fullFromIdx = currentConfig.dataStructure.findIndex(s => s.header === fromHeader);
                const fullToIdx = currentConfig.dataStructure.findIndex(s => s.header === toHeader);

                const [moved] = currentConfig.dataStructure.splice(fullFromIdx, 1);
                currentConfig.dataStructure.splice(fullToIdx, 0, moved);

                await window.electronAPI.saveFile(currentConfig.directory, 'structure.json', currentConfig.dataStructure);
                renderOpportunities();
                showToast(getTranslation('toast_order_updated') || 'Orden de columnas actualizado');
            }
        };

        headTr.appendChild(th);
    });
    const actionsTh = document.createElement('th');
    actionsTh.textContent = getTranslation('col_actions') || 'Acciones';
    headTr.appendChild(actionsTh);
    elements.oppTableHead.appendChild(headTr);

    console.log("Renderer: Rendering Opportunities...", { 
        total: currentConfig.opportunities?.length, 
        activeFilters: currentConfig.activeFilters,
        isFavFilter: currentConfig.currentFavoritesFilter 
    });

    if (!currentConfig.opportunities || currentConfig.opportunities.length === 0) {
        console.warn("Renderer: No opportunities to render.");
        elements.oppListBody.innerHTML = `<tr><td colspan="100" style="text-align:center; padding: 2rem; opacity: 0.5;">${getTranslation('msg_no_opps_loaded')}</td></tr>`;
        return;
    }

    let filteredOpps = [...currentConfig.opportunities];

    if (elements.oppViewTitle) {
        elements.oppViewTitle.textContent = currentConfig.currentFavoritesFilter
            ? getTranslation('view_title_favorites')
            : getTranslation('view_title_opps');
    }

    // Phase 1: Dynamic Sidebar Filters
    if (currentConfig.currentFavoritesFilter) {
        filteredOpps = filteredOpps.filter(o => currentConfig.favorites.includes(o['Opportunity ID']));
    } else {
        // Apply all active dynamic filters
        Object.keys(currentConfig.activeFilters).forEach(filterId => {
            const filter = currentConfig.sidebarFilters.find(f => f.id === filterId);
            if (!filter) return;

            const activeVals = currentConfig.activeFilters[filterId];
            if (!activeVals) return;

            filteredOpps = filteredOpps.filter(o => {
                const manualRuleLabels = (filter.rules || []).map(r => r.label);
                const selectionActive = activeVals.filter(v => !manualRuleLabels.includes(v));
                const logicActive = activeVals.filter(v => manualRuleLabels.includes(v));

                // 1. Selection Part (OR within group)
                let matchSelection = selectionActive.length > 0 ? false : true; 
                // Wait, if no selection is active, should we show none?
                // The user requested: "if all the checkboxes are disabled, show the table empty"
                
                if (selectionActive.length > 0) {
                    let itemVal = '';
                    if (filter.field === 'accountCategory') {
                        const accId = o['Account ID'];
                        itemVal = currentConfig.accounts[accId] ? currentConfig.accounts[accId].category : '';
                    } else {
                        itemVal = o[filter.field];
                    }
                    matchSelection = selectionActive.some(v => String(v) === String(itemVal));
                } else {
                    // If the group is active (it's in activeFilters) but selection is empty, match nothing
                    matchSelection = false;
                }

                // 2. Logic Part / Base Filter
                let matchLogic = true;
                if (filter.mode === 'logic' && logicActive.length > 0) {
                    // Manual rules (OR)
                    matchLogic = logicActive.some(label => {
                        const ruleGroup = filter.rules.find(r => r.label === label);
                        if (!ruleGroup) return false;
                        return evaluateRuleGroup(o, ruleGroup, filter.field);
                    });
                }

                // 3. Combined Logic: AND between Selection and Manual Rules
                return matchSelection && matchLogic;
            });
        });
    }

    console.log(`Renderer: filteredOpps after dynamic filters: ${filteredOpps.length}`);

    // Phase 2: Search Filter
    if (currentConfig.currentSearchQuery) {
        filteredOpps = filteredOpps.filter(o => {
            const name = (o['Opportunity Name'] || '').toLowerCase();
            const account = (o['Account Name'] || '').toLowerCase();
            const id = (o['Opportunity ID'] || '').toLowerCase();
            const accId = (o['Account ID'] || '').toLowerCase();
            const q = currentConfig.currentSearchQuery;
            return name.includes(q) || account.includes(q) || id.includes(q) || accId.includes(q);
        });
    }

    console.log(`Renderer: filteredOpps after search filter: ${filteredOpps.length}`);

    // Phase 3: Global Sort
    if (currentConfig.currentSort && currentConfig.currentSort.column) {
        const colName = currentConfig.currentSort.column;
        const dir = currentConfig.currentSort.direction === 'asc' ? 1 : -1;
        const colConfig = currentConfig.dataStructure.find(s => s.header === colName);
        const type = colConfig ? colConfig.type : 'string';

        filteredOpps.sort((a, b) => {
            let valA = a[colName];
            let valB = b[colName];

            if (type === 'formula' && colConfig.formula) {
                valA = applyFormula(colConfig.formula, a);
                valB = applyFormula(colConfig.formula, b);
            }

            // Numeric/Currency Sort
            if (type === 'number' || type === 'currency') {
                const numA = parseFloat(String(valA || 0).replace(/[^-0-9,.]/g, '').replace(',', '.')) || 0;
                const numB = parseFloat(String(valB || 0).replace(/[^-0-9,.]/g, '').replace(',', '.')) || 0;
                return (numA - numB) * dir;
            }

            // Date Sort (Implicit detection or if header includes 'Date')
            if (colName.toLowerCase().includes('date')) {
                const dateA = parseCustomDate(valA) || new Date(0);
                const dateB = parseCustomDate(valB) || new Date(0);
                return (dateA - dateB) * dir;
            }

            // Default String Sort
            return String(valA || '').localeCompare(String(valB || ''), undefined, { numeric: true, sensitivity: 'base' }) * dir;
        });
    }




    function getSortValue(opp, field, type) {
        let val = opp[field];
        // Handle formula fields for sorting
        if (type === 'formula') {
            const colDef = currentConfig.dataStructure.find(s => s.header === field);
            if (colDef && colDef.formula) {
                val = applyFormula(colDef.formula, opp);
            }
        }
        
        if (val === null || val === undefined || val === '—') return type === 'number' || type === 'currency' ? -Infinity : '';
        
        if (type === 'number' || type === 'currency') {
            const clean = String(val).replace(/[$,]/g, '');
            const num = parseFloat(clean);
            return isNaN(num) ? -Infinity : num;
        }
        if (type === 'bool') {
            const v = String(val).toLowerCase().trim();
            return (v === 'true' || v === '1' || v === 'sí' || v === 'si' || v === 'yes' || v === 'y') ? 1 : 0;
        }
        
        // Handle dates (DD/MM/YYYY)
        if (type === 'date' || (typeof val === 'string' && val.includes('/') && val.split('/').length === 3)) {
            const parts = String(val).split('/');
            if (parts.length === 3) {
                const d = parseInt(parts[0], 10);
                const m = parseInt(parts[1], 10) - 1;
                const y = parseInt(parts[2], 10);
                const dateObj = new Date(y, m, d);
                return isNaN(dateObj.getTime()) ? -Infinity : dateObj.getTime();
            }
        }
        
        return String(val).toLowerCase();
    }

    // Phase 4: Pagination
    const totalItems = filteredOpps.length;
    const resultCount = document.getElementById('opp-result-count');
    if (resultCount) {
        resultCount.textContent = totalItems === currentConfig.opportunities.length
            ? `(${totalItems.toLocaleString(getAppLocale())})`
            : getTranslation('label_result_count', { shown: totalItems.toLocaleString(getAppLocale()), total: currentConfig.opportunities.length.toLocaleString(getAppLocale()) });
    }
    if (totalItems === 0) {
        elements.oppPagination.classList.add('hidden');
        elements.oppListBody.innerHTML = `<tr><td colspan="100" class="empty-state">${getTranslation('msg_no_opps_match')}</td></tr>`;
        return;
    }
    const itemsPerPage = currentConfig.itemsPerPage || 50;
    const totalPages = Math.ceil(totalItems / itemsPerPage);

    if (totalItems > itemsPerPage) {
        elements.oppPagination.classList.remove('hidden');
        if (currentConfig.currentPage > totalPages) currentConfig.currentPage = Math.max(1, totalPages);
        
        const startIdx = (currentConfig.currentPage - 1) * itemsPerPage;
        const paginatedOpps = filteredOpps.slice(startIdx, startIdx + itemsPerPage);
        
        elements.oppPageInfo.textContent = getTranslation('label_page_info', { page: currentConfig.currentPage, pages: totalPages, total: totalItems });
        elements.oppPrevBtn.disabled = currentConfig.currentPage === 1;
        elements.oppNextBtn.disabled = currentConfig.currentPage === totalPages;

        renderOpportunityGroups(paginatedOpps, visibleCols);
    } else {
        elements.oppPagination.classList.add('hidden');
        currentConfig.currentPage = 1;
        renderOpportunityGroups(filteredOpps, visibleCols);
    }
}

function renderOpportunityGroups(opps, visibleCols) {
    elements.oppListBody.innerHTML = '';
    
    // Group filtered opportunities by Account ID
    const groups = opps.reduce((acc, opp) => {
        const accountId = opp['Account ID'] || getTranslation('label_no_account_id');
        if (!acc[accountId]) acc[accountId] = [];
        acc[accountId].push(opp);
        return acc;
    }, {});

    Object.keys(groups).forEach(accountId => {
        const group = groups[accountId];
        const accountName = group[0]['Account Name'] || getTranslation('label_no_account_name');

        // Render Account Header Row
        const headerTr = document.createElement('tr');
        headerTr.className = `account-header ${currentConfig.collapsedAccounts.has(accountId) ? 'collapsed' : ''}`;

        const currentCategory = currentConfig.accounts[accountId]?.category || '';
        const options = ['', ...currentConfig.accountCategories];

        const hasAttackPlan = !!(currentConfig.accounts[accountId]?.attackPlan);
        const hasAccountNotes = !!(currentConfig.notes[ACCOUNT_NOTES_PREFIX + accountId] || []).length;
        const meetingCount = typeof meetingsForAccount === 'function' && currentConfig.calendar ? meetingsForAccount(accountId).length : 0;
        headerTr.innerHTML = `
            <td colspan="${visibleCols.length + 1}">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="display: flex; align-items: center;">
                        <span class="toggle-icon">▾</span>
                        🏢 ${escapeHtml(accountName)} <span class="sub-text" style="margin-left: 0.5rem;">(${escapeHtml(accountId)})</span>
                        <button class="attack-plan-btn ${hasAttackPlan ? 'active' : ''}" onclick="event.stopPropagation(); openAttackPlan(${jsArg(accountId)})" title="${getTranslation('title_attack_plan')}">🎯</button>
                        <button class="account-contacts-btn" onclick="event.stopPropagation(); openAccountContacts(${jsArg(accountId)})" title="${getTranslation('title_account_contacts')}">👥</button>
                        <button class="account-contacts-btn ${hasAccountNotes ? 'active' : ''}" onclick="event.stopPropagation(); openAccountNotes(${jsArg(accountId)})" title="${getTranslation('title_account_notes')}${hasAccountNotes ? ` (${currentConfig.notes[ACCOUNT_NOTES_PREFIX + accountId].length})` : ''}">📝</button>
                        ${meetingCount ? `<button class="account-contacts-btn active" onclick="event.stopPropagation(); openCalendarReview({ accountId: ${jsArg(accountId)} })" title="${getTranslation('title_calendar_meetings')} (${meetingCount})">📅</button>` : ''}
                        <button class="account-contacts-btn" onclick="event.stopPropagation(); openAccountMap(${jsArg(accountId)})" title="${getTranslation('title_account_map')}">🕸️</button>
                    </span>
                    <select class="account-category-select" data-account-id="${escapeHtml(accountId)}" onclick="event.stopPropagation()">
                        <option value="" disabled ${!currentCategory ? 'selected' : ''}>${getTranslation('placeholder_categorize_account')}</option>
                        ${options.filter(o => o).map(opt => `<option value="${escapeHtml(opt)}" ${currentCategory === opt ? 'selected' : ''}>${escapeHtml(opt)}</option>`).join('')}
                    </select>
                </div>
            </td>
        `;

        // Toggle Account Collapse
        headerTr.onclick = (e) => { if (e.target.closest("button") || e.target.closest("select")) return;
            if (currentConfig.collapsedAccounts.has(accountId)) {
                currentConfig.collapsedAccounts.delete(accountId);
            } else {
                currentConfig.collapsedAccounts.add(accountId);
            }
            renderOpportunities();
        };

        const select = headerTr.querySelector('select');
        select.onchange = async (e) => {
            const newCategory = e.target.value;
            // Merge: replacing the object used to wipe the account's attack plan and contacts
            currentConfig.accounts[accountId] = {
                ...(currentConfig.accounts[accountId] || {}),
                category: newCategory,
                lastUpdated: new Date().toISOString()
            };
            await window.electronAPI.saveFile(currentConfig.directory, 'accounts.json', currentConfig.accounts);
            showToast(getTranslation('toast_account_categorized', { account: accountId, category: newCategory }));
            renderOpportunities();
        };

        const showAccountHeaders = !elements.hideAccountsCb.checked;
        if (showAccountHeaders) {
            elements.oppListBody.appendChild(headerTr);
        }

        // Render each opportunity in the group if not collapsed (or if accounts are hidden)
        if (!currentConfig.collapsedAccounts.has(accountId) || !showAccountHeaders) {
            group.forEach(opp => {
                const tr = document.createElement('tr');
                tr.className = 'clickable';
                const oppId = opp['Opportunity ID'];

                const importChange = currentConfig.importChanges[oppId];
                if (importChange) {
                    tr.classList.add('csv-changed');
                    if (importChange.changes.some(c => c.field === 'Stage')) tr.classList.add('stage-changed');
                }

                // Open details on row click
                tr.onclick = () => openDetails(oppId);

                // Build columns dynamically
                let colsHtml = '';
                visibleCols.forEach(col => {
                    let cellValue = opp[col.header] || '';

                    // Formula Logic
                    if (col.type === 'formula' && col.formula) {
                        cellValue = applyFormula(col.formula, opp);
                    }

                    const formatted = formatValue(cellValue, col.type, opp);

                    // Specific logic for certain columns
                    if (col.header === 'Opportunity ID') {
                        colsHtml += `<td style="padding-left: 2rem;">• ${escapeHtml(formatted)}</td>`;
                    } else if (col.header === 'Opportunity Name') {
                        colsHtml += `<td>${escapeHtml(formatted || getTranslation('label_no_name'))}</td>`;
                    } else {
                        colsHtml += `<td>${escapeHtml(formatted)}</td>`;
                    }
                });

                tr.innerHTML = `
                ${colsHtml}
                <td>
                    <div style="display: flex; gap: 0.5rem; align-items: center;" onclick="event.stopPropagation()">
                        ${importChange ? `<span class="csv-change-badge${importChange.isNew ? ' is-new' : ''}" title="${escapeHtml(describeImportChange(importChange, opp))}">${importChange.isNew ? getTranslation('badge_new') : 'Δ'}</span>` : ''}
                        <button class="favorite-btn ${currentConfig.favorites.includes(oppId) ? 'active' : ''}" onclick="toggleFavorite(${jsArg(oppId)})" title="${getTranslation('title_mark_favorite')}">
                            ${currentConfig.favorites.includes(oppId) ? '★' : '☆'}
                        </button>
                        <button class="primary-btn small" onclick="openNotes(${jsArg(oppId)})" data-i18n="btn_notes">${getTranslation('btn_notes') || 'Notas'}</button>
                        <button class="secondary-btn small" onclick="openActivities(${jsArg(oppId)})" data-i18n="btn_activities">${getTranslation('btn_activities') || 'Actividades'}</button>
                    </div>
                </td>
            `;
                elements.oppListBody.appendChild(tr);
            });
        }
    });
}

// Opportunity Details
let tempMeddData = {};

function populateMeddContacts(accountId) {
    const account = currentConfig.accounts[accountId] || {};
    const contacts = account.contacts || [];

    const selects = [elements.meddEContact, elements.meddCContact];
    selects.forEach(sel => {
        const currentVal = sel.value;
        sel.innerHTML = `<option value="" data-i18n="placeholder_select_contact">${getTranslation('placeholder_select_contact')}</option>`;
        contacts.forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.name;
            opt.textContent = `${c.name} (${c.position || ''})`;
            sel.appendChild(opt);
        });
        sel.value = currentVal;
    });
}

function renderMeddItems(type) {
    const container = elements[`medd${type.toUpperCase()}List`];
    if (!container) return;
    container.innerHTML = '';

    const items = tempMeddData[type] || [];
    items.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'medd-item-row';

        if (type === 'm') {
            row.innerHTML = `
                <input type="text" class="medd-row-input" value="${escapeHtml(item.desc)}" placeholder="${getTranslation('label_description')}" onchange="updateMeddItem('m', ${idx}, 'desc', this.value)">
                <input type="text" class="medd-row-input" value="${escapeHtml(item.value)}" placeholder="${getTranslation('placeholder_target_value')}" onchange="updateMeddItem('m', ${idx}, 'value', this.value)">
            `;
        } else if (type === 'd1') {
            row.innerHTML = `
                <input type="text" class="medd-row-input" value="${escapeHtml(item.req)}" placeholder="${getTranslation('placeholder_requirement')}" onchange="updateMeddItem('d1', ${idx}, 'req', this.value)">
                <input type="number" min="1" max="5" class="medd-row-input" style="flex: 0 0 60px" value="${escapeHtml(item.priority || 1)}" onchange="updateMeddItem('d1', ${idx}, 'priority', this.value)">
                <select class="medd-row-select" onchange="updateMeddItem('d1', ${idx}, 'status', this.value)">
                    <option value="Cumple" ${item.status === 'Cumple' ? 'selected' : ''}>${getTranslation('opt_met')}</option>
                    <option value="Parcial" ${item.status === 'Parcial' ? 'selected' : ''}>${getTranslation('opt_partial')}</option>
                    <option value="No Cumple" ${item.status === 'No Cumple' ? 'selected' : ''}>${getTranslation('opt_not_met')}</option>
                </select>
            `;
        } else if (type === 'd2') {
            row.innerHTML = `
                <input type="text" class="medd-row-input" value="${escapeHtml(item.step)}" placeholder="${getTranslation('placeholder_step')}" onchange="updateMeddItem('d2', ${idx}, 'step', this.value)">
                <input type="date" class="medd-row-input" value="${escapeHtml(item.date)}" onchange="updateMeddItem('d2', ${idx}, 'date', this.value)">
                <select class="medd-row-select" onchange="updateMeddItem('d2', ${idx}, 'status', this.value)">
                    <option value="Planeado" ${item.status === 'Planeado' ? 'selected' : ''}>${getTranslation('opt_planned')}</option>
                    <option value="Completado" ${item.status === 'Completado' ? 'selected' : ''}>${getTranslation('opt_done')}</option>
                </select>
            `;
        } else if (type === 'p') {
            row.innerHTML = `
                <input type="text" class="medd-row-input" value="${escapeHtml(item.stage)}" placeholder="${getTranslation('placeholder_milestone_stage')}" onchange="updateMeddItem('p', ${idx}, 'stage', this.value)">
                <input type="text" class="medd-row-input" value="${escapeHtml(item.owner)}" placeholder="${getTranslation('placeholder_owner')}" onchange="updateMeddItem('p', ${idx}, 'owner', this.value)">
                <select class="medd-row-select" onchange="updateMeddItem('p', ${idx}, 'status', this.value)">
                    <option value="Pendiente" ${item.status === 'Pendiente' ? 'selected' : ''}>${getTranslation('opt_pending')}</option>
                    <option value="En Proceso" ${item.status === 'En Proceso' ? 'selected' : ''}>${getTranslation('opt_in_progress')}</option>
                    <option value="Firmado" ${item.status === 'Firmado' ? 'selected' : ''}>${getTranslation('opt_signed')}</option>
                </select>
            `;
        } else if (type === 'i') {
            row.innerHTML = `
                <input type="text" class="medd-row-input" value="${escapeHtml(item.pain)}" placeholder="${getTranslation('placeholder_pain')}" onchange="updateMeddItem('i', ${idx}, 'pain', this.value)">
                <input type="text" class="medd-row-input" value="${escapeHtml(item.impact)}" placeholder="${getTranslation('placeholder_impact')}" onchange="updateMeddItem('i', ${idx}, 'impact', this.value)">
                <select class="medd-row-select" onchange="updateMeddItem('i', ${idx}, 'urgency', this.value)">
                    <option value="Baja" ${item.urgency === 'Baja' ? 'selected' : ''}>${getTranslation('opt_low')}</option>
                    <option value="Medio" ${item.urgency === 'Medio' ? 'selected' : ''}>${getTranslation('opt_medium_f')}</option>
                    <option value="Alta" ${item.urgency === 'Alta' ? 'selected' : ''}>${getTranslation('opt_high')}</option>
                </select>
            `;
        } else if (type === 'c2') {
            row.innerHTML = `
                <input type="text" class="medd-row-input" value="${escapeHtml(item.competitor)}" placeholder="${getTranslation('placeholder_competitor')}" onchange="updateMeddItem('c2', ${idx}, 'competitor', this.value)">
                <input type="text" class="medd-row-input" value="${escapeHtml(item.advantage)}" placeholder="${getTranslation('placeholder_our_advantage')}" onchange="updateMeddItem('c2', ${idx}, 'advantage', this.value)">
                <input type="text" class="medd-row-input" value="${escapeHtml(item.weakness)}" placeholder="${getTranslation('placeholder_their_weakness')}" onchange="updateMeddItem('c2', ${idx}, 'weakness', this.value)">
            `;
        }

        const delBtn = document.createElement('button');
        delBtn.className = 'remove-item-btn';
        delBtn.innerHTML = '&times;';
        delBtn.onclick = () => removeMeddItem(type, idx);
        row.appendChild(delBtn);

        container.appendChild(row);
    });
}

window.updateMeddItem = (type, idx, field, val) => {
    tempMeddData[type][idx][field] = val;
};

window.removeMeddItem = (type, idx) => {
    tempMeddData[type].splice(idx, 1);
    renderMeddItems(type);
};

function loadMeddpicc(medd, accountId) {
    tempMeddData = JSON.parse(JSON.stringify(medd || {}));
    // Ensure all arrays exist
    ['m', 'd1', 'd2', 'p', 'i', 'c2'].forEach(t => {
        if (!tempMeddData[t]) tempMeddData[t] = [];
    });

    // Handle fixed forms (E and C)
    const e = tempMeddData.e || { contact: '', role: '', influence: 'Medio', support: 'Neutral' };
    const c = tempMeddData.c || { contact: '', role: '', influence: 'Medio', validated: false };

    populateMeddContacts(accountId);

    elements.meddEContact.value = e.contact || '';
    elements.meddERole.value = e.role || '';
    elements.meddEInfluence.value = e.influence || 'Medio';
    elements.meddESupport.value = e.support || 'Neutral';

    elements.meddCContact.value = c.contact || '';
    elements.meddCRole.value = c.role || '';
    elements.meddCInfluence.value = c.influence || 'Medio';
    elements.meddCValidated.checked = !!c.validated;

    // Render lists
    ['m', 'd1', 'd2', 'p', 'i', 'c2'].forEach(renderMeddItems);
}

// Opportunity Details
window.openDetails = (oppId) => { console.log("Abriendo Detalles de Oportunidad", oppId);
    flushAutosaves();
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (!opp) return;

    elements.detailsModalTitle.textContent = `${getTranslation('prefix_details') || 'Detalles'}: ${opp['Opportunity Name'] || oppId}`;
    elements.detailsContent.innerHTML = '';
    renderImportChangePanel(oppId, opp);

    // Sort keys alphabetically but prioritize Name/ID/Account
    const keys = Object.keys(opp).sort((a, b) => {
        const ua = a.toUpperCase();
        const ub = b.toUpperCase();
        if (ua === 'OPPORTUNITY NAME' || ua === 'OPPORTUNITY ID' || ua === 'ACCOUNT ID') return -1;
        if (ub === 'OPPORTUNITY NAME' || ub === 'OPPORTUNITY ID' || ub === 'ACCOUNT ID') return 1;
        return a.localeCompare(b);
    });

    keys.forEach(key => {
        const item = document.createElement('div');
        item.className = 'details-item';

        // Resolve type from dataStructure if available
        const configItem = currentConfig.dataStructure.find(s => s.header === key);
        const type = configItem ? configItem.type : 'string';

        let value = opp[key] || '—';
        let formattedValue = formatValue(value, type, opp);

        // Apply link logic in details modal (Case-insensitive matching)
        const upperKey = key.toUpperCase();
        if (upperKey === 'OPPORTUNITY ID' || upperKey === 'OPPORTUNITY NAME') {
            formattedValue = createLinkIfPossible(formattedValue, opp, 'opportunity');
        } else if (upperKey === 'ACCOUNT ID' || upperKey === 'ACCOUNT NAME') {
            formattedValue = createLinkIfPossible(formattedValue, opp, 'account');
        } else {
            formattedValue = escapeHtml(formattedValue);
        }

        item.innerHTML = `
            <span class="details-label">${escapeHtml(key)}</span>
            <span class="details-value">${formattedValue}</span>
        `;
        elements.detailsContent.appendChild(item);
    });

    // Load opportunity description and MEDDPICC from materials
    const materials = currentConfig.materials[oppId] || {};
    elements.oppDescription.value = materials.description || '';

    // Load MEDDPICC
    loadMeddpicc(materials.meddpicc, opp['Account ID']);

    // Initialize tabs (reset to General)
    const tabs = elements.detailsModal.querySelectorAll('.tab-btn');
    const contents = elements.detailsModal.querySelectorAll('.tab-content');
    tabs.forEach(t => t.classList.remove('active'));
    contents.forEach(c => c.classList.remove('active'));
    elements.detailsModal.querySelector('[data-tab="general"]').classList.add('active');
    elements.detailsModal.querySelector('#tab-general').classList.add('active');

    // Initialize MEDDPICC sub-tabs (reset to M)
    const subTabs = elements.detailsModal.querySelectorAll('.sub-tab-btn');
    const subPanes = elements.detailsModal.querySelectorAll('.sub-tab-pane');
    subTabs.forEach(t => t.classList.remove('active'));
    subPanes.forEach(p => p.classList.remove('active'));
    const defaultSubTab = elements.detailsModal.querySelector('[data-sub-tab="m"]');
    if (defaultSubTab) defaultSubTab.classList.add('active');
    const defaultSubPane = elements.detailsModal.querySelector('#sub-tab-m');
    if (defaultSubPane) defaultSubPane.classList.add('active');

    elements.detailsModal.classList.remove('hidden'); setTimeout(() => { const s = window.getComputedStyle(elements.detailsModal); let p = elements.detailsModal; let pChain = []; while(p){ pChain.push({id: p.id, tag: p.tagName, class: p.className, display: window.getComputedStyle(p).display}); p = p.parentElement; } console.log("MODAL CHAIN:", JSON.stringify(pChain)); }, 500);
};

// Handle Tab and Sub-Tab Switching globally and MEDDPICC Add Buttons
document.addEventListener('click', (e) => {
    // Main Tabs
    const tabBtn = e.target.closest('.tab-btn');
    if (tabBtn) {
        const tabContainer = tabBtn.closest('.modal-body');
        if (!tabContainer) return;

        const tabId = tabBtn.getAttribute('data-tab');
        const tabs = tabContainer.querySelectorAll('.tab-btn');
        const contents = tabContainer.querySelectorAll('.tab-content');

        tabs.forEach(t => t.classList.remove('active'));
        contents.forEach(c => c.classList.remove('active'));

        tabBtn.classList.add('active');
        const activeContent = tabContainer.querySelector(`#tab-${tabId}`);
        if (activeContent) activeContent.classList.add('active');
    }

    // MEDDPICC Sub-Tabs
    const subTabBtn = e.target.closest('.sub-tab-btn');
    if (subTabBtn) {
        const subTabContainer = subTabBtn.closest('#tab-meddpicc');
        if (!subTabContainer) return;

        const subTabId = subTabBtn.getAttribute('data-sub-tab');
        const subTabs = subTabContainer.querySelectorAll('.sub-tab-btn');
        const subPanes = subTabContainer.querySelectorAll('.sub-tab-pane');

        subTabs.forEach(t => t.classList.remove('active'));
        subPanes.forEach(p => p.classList.remove('active'));

        subTabBtn.classList.add('active');
        const activePane = subTabContainer.querySelector(`#sub-tab-${subTabId}`);
        if (activePane) activePane.classList.add('active');
    }

    // MEDDPICC Add Buttons
    const addBtn = e.target.closest('.add-medd-item-btn');
    if (addBtn) {
        const type = addBtn.getAttribute('data-type');
        if (!tempMeddData[type]) tempMeddData[type] = [];

        const newItem = {};
        if (type === 'm') { newItem.desc = ''; newItem.value = ''; }
        else if (type === 'd1') { newItem.req = ''; newItem.priority = 3; newItem.status = 'Parcial'; }
        else if (type === 'd2') { newItem.step = ''; newItem.date = ''; newItem.status = 'Planeado'; }
        else if (type === 'p') { newItem.stage = ''; newItem.owner = ''; newItem.status = 'Pendiente'; }
        else if (type === 'i') { newItem.pain = ''; newItem.impact = ''; newItem.urgency = 'Medio'; }
        else if (type === 'c2') { newItem.competitor = ''; newItem.advantage = ''; newItem.weakness = ''; }

        tempMeddData[type].push(newItem);
        renderMeddItems(type);
    }
});

// Save Opportunity Description
function persistOppDescription() {
    if (activeOppId) ensureMaterials(activeOppId).lastUpdated = new Date().toISOString(); // for Follow-up
    if (!activeOppId) return;

    if (!currentConfig.materials[activeOppId]) {
        currentConfig.materials[activeOppId] = {
            pocs: [],
            rfp: { url: '', activities: [] },
            demo: { desc: '', url: '', activities: [] }
        };
    }

    currentConfig.materials[activeOppId].description = elements.oppDescription.value.trim();

    return window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

// Save MEDDPICC
function persistMeddpicc() {
    if (activeOppId) ensureMaterials(activeOppId).lastUpdated = new Date().toISOString(); // for Follow-up
    if (!activeOppId) return;

    if (!currentConfig.materials[activeOppId]) {
        currentConfig.materials[activeOppId] = {
            pocs: [],
            rfp: { url: '', activities: [] },
            demo: { desc: '', url: '', activities: [] }
        };
    }

    // Collect fixed forms
    tempMeddData.e = {
        contact: elements.meddEContact.value,
        role: elements.meddERole.value,
        influence: elements.meddEInfluence.value,
        support: elements.meddESupport.value
    };
    tempMeddData.c = {
        contact: elements.meddCContact.value,
        role: elements.meddCRole.value,
        influence: elements.meddCInfluence.value,
        validated: elements.meddCValidated.checked
    };

    currentConfig.materials[activeOppId].meddpicc = tempMeddData;

    return window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

// Notes
window.openGeneralNotes = () => {
    activeOppId = 'global';
    document.getElementById('modal-opp-name').textContent = getTranslation('btn_general_notes') || 'Notas Generales';
    if (elements.modalOppDetailsGrid) elements.modalOppDetailsGrid.style.display = 'none';
    renderNotes();
    elements.notesModal.classList.remove('hidden');
};

// Account-level notes live in notes.json under "acc:<accountId>"
const ACCOUNT_NOTES_PREFIX = 'acc:';
const isAccountNotesKey = (id) => typeof id === 'string' && id.startsWith(ACCOUNT_NOTES_PREFIX);
const accountNameById = (accountId) => {
    const opp = currentConfig.opportunities.find(o => o['Account ID'] === accountId);
    return (opp && opp['Account Name']) || accountId;
};

window.openAccountNotes = (accountId) => {
    activeOppId = ACCOUNT_NOTES_PREFIX + accountId;
    document.getElementById('modal-opp-name').textContent =
        `${getTranslation('title_account_notes')}: ${accountNameById(accountId)}`;
    if (elements.modalOppDetailsGrid) elements.modalOppDetailsGrid.style.display = 'none';
    renderNotes();
    elements.notesModal.classList.remove('hidden');
};

window.openNotes = (oppId) => {
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (!opp) return;
    document.getElementById('modal-opp-name').textContent = opp['Opportunity Name'];
    document.getElementById('modal-opp-id').innerHTML = createLinkIfPossible(oppId, opp);
    document.getElementById('modal-opp-account').textContent = opp['Account Name'];
    if (elements.modalOppDetailsGrid) elements.modalOppDetailsGrid.style.display = 'grid';
    renderNotes();
    elements.notesModal.classList.remove('hidden');
};

window.renderAssessmentTab = (oppId) => {
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (!opp) return;

    if (elements.activitiesOppInfoAssessment) {
        elements.activitiesOppInfoAssessment.textContent = `${opp['Opportunity Name']} (${oppId})`;
    }

    // Load existing assessment data
    const materials = currentConfig.materials[oppId] || {};
    const assessmentData = materials.assessment || {};
    const generalNotes = materials.assessmentGeneralNotes || '';

    if (elements.assessmentGeneralNotes) {
        elements.assessmentGeneralNotes.value = generalNotes;
    }

    if (elements.assessmentSearchInput) {
        elements.assessmentSearchInput.value = '';
        elements.assessmentSearchInput.oninput = () => renderAssessmentQuestions(assessmentData);
    }

    renderAssessmentQuestions(assessmentData);
};

function renderAssessmentQuestions(data) {
    const query = elements.assessmentSearchInput ? elements.assessmentSearchInput.value.toLowerCase().trim() : '';
    elements.assessmentQuestList.innerHTML = '';

    // Group questions by area
    const grouped = currentConfig.assessmentStructure.reduce((acc, q) => {
        const area = q.area || 'General';
        if (!acc[area]) acc[area] = [];
        acc[area].push(q);
        return acc;
    }, {});

    Object.keys(grouped).forEach(area => {
        const filteredQuests = grouped[area].filter(q =>
            q.question.toLowerCase().includes(query) || area.toLowerCase().includes(query)
        );

        if (filteredQuests.length > 0) {
            const areaTitle = document.createElement('h4');
            areaTitle.className = 'assessment-area-title';
            areaTitle.textContent = area;
            elements.assessmentQuestList.appendChild(areaTitle);

            filteredQuests.forEach(q => {
                const item = document.createElement('div');
                item.className = 'assessment-item';

                let inputHtml = '';
                const savedValue = data[q.id] || {};

                if (q.type === 'closed') {
                    inputHtml = `
                        <div style="display: flex; gap: 1rem; align-items: flex-start;">
                            <label class="switch-container" style="flex-shrink: 0; margin-top: 5px;">
                                <input type="checkbox" class="assessment-val-cb" data-id="${escapeHtml(q.id)}" ${savedValue.val === true ? 'checked' : ''}>
                                <span class="slider"></span>
                            </label>
                            <textarea class="assessment-answer" data-id="${escapeHtml(q.id)}" placeholder="${getTranslation('placeholder_additional_notes')}">${escapeHtml(savedValue.notes)}</textarea>
                        </div>
                    `;
                } else if (q.type === 'quantity') {
                    inputHtml = `
                        <div style="display: flex; gap: 1rem; align-items: flex-start;">
                            <input type="number" class="assessment-val-num form-input" data-id="${escapeHtml(q.id)}" style="width: 120px;" placeholder="${getTranslation('placeholder_quantity')}" value="${escapeHtml(savedValue.val)}">
                            <textarea class="assessment-answer" data-id="${escapeHtml(q.id)}" placeholder="${getTranslation('placeholder_details')}">${escapeHtml(savedValue.notes)}</textarea>
                        </div>
                    `;
                } else {
                    // Default open
                    inputHtml = `
                        <textarea class="assessment-answer" data-id="${escapeHtml(q.id)}" placeholder="${getTranslation('placeholder_answer')}">${escapeHtml(typeof savedValue === 'string' ? savedValue : savedValue.notes)}</textarea>
                    `;
                }

                item.innerHTML = `
                    <label class="assessment-question">${escapeHtml(q.stage ? q.stage + ' - ' : '')}${escapeHtml(q.question)}</label>
                    ${inputHtml}
                `;
                elements.assessmentQuestList.appendChild(item);
            });
        }
    });
}


function updateAssessmentMaterialsFromUI() {
    if (!activeOppId) return;

    if (!currentConfig.materials[activeOppId]) {
        currentConfig.materials[activeOppId] = {
            pocs: [],
            rfp: { url: '', activities: [] },
            demo: { desc: '', url: '', activities: [] }
        };
    }

    // Start from saved answers: while the question filter is active only some questions are rendered
    const answers = { ...(currentConfig.materials[activeOppId].assessment || {}) };
    elements.assessmentQuestList.querySelectorAll('.assessment-item').forEach(item => {
        const ta = item.querySelector('.assessment-answer');
        if (!ta) return;
        const id = ta.getAttribute('data-id');

        const cb = item.querySelector('.assessment-val-cb');
        const num = item.querySelector('.assessment-val-num');

        if (cb) {
            answers[id] = { val: cb.checked, notes: ta.value.trim() };
        } else if (num) {
            answers[id] = { val: num.value, notes: ta.value.trim() };
        } else {
            answers[id] = { notes: ta.value.trim() };
        }
    });

    currentConfig.materials[activeOppId].assessment = answers;
    currentConfig.materials[activeOppId].assessmentGeneralNotes = elements.assessmentGeneralNotes ? elements.assessmentGeneralNotes.value : '';
}

function persistAssessment() {
    if (activeOppId) ensureMaterials(activeOppId).lastUpdated = new Date().toISOString(); // for Follow-up
    updateAssessmentMaterialsFromUI();
    return window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

// Assessment Document Generation
elements.generateAssessmentDocBtn.onclick = async () => {
    const settings = await window.electronAPI.getSettings();
    const baseUrl = settings.foApiUrl ? settings.foApiUrl.replace(/\/+$/, '') : '';
    const apiUrl = `${baseUrl}/production/v7/onDemandDocument`;
    const apiToken = settings.foApiToken;
    const templatePath = settings.foApiAssessmentTemplate;

    if (!baseUrl || !apiToken || !templatePath) {
        showToast(getTranslation('err_config_missing_assessment') || 'Error: Configura la Base URL, API KEY y Plantilla de Assessment en Ajustes', 'error');
        return;
    }

    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === activeOppId);
    if (!opp) return;

    // IMPORTANT: Update local data from UI before generating
    updateAssessmentMaterialsFromUI();

    // Auto-save the updated data
    await window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);

    // Helper for Document Generation (Specific for Assessment)
    const generateDoc = async (outputType) => {
        // Prepare Assessment Data
        const materials = currentConfig.materials[activeOppId] || {};
        const assessmentData = materials.assessment || {};
        const generalNotes = materials.assessmentGeneralNotes || '';

        // Group questions by area for the document
        const grouped = currentConfig.assessmentStructure.reduce((acc, q) => {
            const area = q.area || 'General';
            if (!acc[area]) acc[area] = [];

            const savedValue = assessmentData[q.id] || {};
            let displayVal = '';
            let notes = '';

            if (q.type === 'closed') {
                displayVal = savedValue.val === true ? 'SÍ' : 'NO';
                notes = savedValue.notes || '';
            } else if (q.type === 'quantity') {
                displayVal = savedValue.val || '';
                notes = savedValue.notes || '';
            } else {
                notes = typeof savedValue === 'string' ? savedValue : (savedValue.notes || '');
            }

            acc[area].push({
                stageId: q.stage || '',
                question: q.question,
                value: displayVal,
                notes: notes
            });
            return acc;
        }, {});

        const sections = Object.keys(grouped).map(area => ({
            area: area,
            questions: grouped[area]
        }));

        const payload = {
            Steps: [{
                name: "Print",
                generate: {
                    template: templatePath,
                    channel: "Print",
                    generateType: "ContentAuthor",
                    outputType: outputType,
                    outputPath: "response://",
                    inputPaths: [{ name: "DataInput", path: "request://" }]
                }
            }],
            data: {
                assessment: [{
                    opportunityName: opp['Opportunity Name'] || activeOppId,
                    accountName: opp['Account Name'] || '',
                    generalNotes: generalNotes,
                    sections: sections
                }]
            }
        };

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': apiToken.startsWith('Bearer ') ? apiToken : `Bearer ${apiToken}`
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Error ${response.status}: ${errorText}`);
        }
        return await response.blob();
    };

    try {
        elements.generateAssessmentDocBtn.disabled = true;
        elements.generateAssessmentDocBtn.textContent = getTranslation('btn_generating');

        // 1. PDF
        const pdfBlob = await generateDoc('PDF');
        const pdfUrl = URL.createObjectURL(pdfBlob);
        showToast(getTranslation('toast_assessment_doc_generated'));

        elements.viewAssessmentPdfBtn.classList.remove('hidden');
        elements.downloadAssessmentDocxBtn.classList.remove('hidden');

        elements.viewAssessmentPdfBtn.onclick = () => {
            elements.ticketIframe.src = pdfUrl;
            elements.ticketViewTitle.textContent = "Assessment PDF";
            elements.ticketViewUrl.textContent = `Assessment_${activeOppId}.pdf`;
            elements.ticketViewModal.classList.remove('hidden');
            elements.ticketIframe.classList.remove('hidden');
        };

        // 2. DOCX
        elements.downloadAssessmentDocxBtn.onclick = async () => {
            try {
                elements.downloadAssessmentDocxBtn.disabled = true;
                const docxBlob = await generateDoc('DOCX');
                const fileName = `Assessment_${activeOppId}_${new Date().getTime()}.docx`;
                const url = window.URL.createObjectURL(docxBlob);
                const a = document.createElement('a');
                a.style.display = 'none';
                a.href = url;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                URL.revokeObjectURL(url);
            } catch (err) {
                showToast(getTranslation('err_download_docx') || 'Error al descargar DOCX', 'error');
            } finally {
                elements.downloadAssessmentDocxBtn.disabled = false;
            }
        };

        elements.viewAssessmentPdfBtn.click();
    } catch (error) {
        showToast(getTranslation('toast_error', { error: error.message }), 'error');
    } finally {
        elements.generateAssessmentDocBtn.disabled = false;
        elements.generateAssessmentDocBtn.textContent = getTranslation('btn_generate_doc');
    }
};

// --- Assessment Structure Manager ---
function renderAssessmentStructureEditor() {
    if (!elements.assessmentStructureList) return;
    elements.assessmentStructureList.innerHTML = '';

    currentConfig.assessmentStructure.forEach((q, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><input type="text" class="activity-input" value="${escapeHtml(q.stage)}" onchange="updateAssessmentStructItem(${idx}, 'stage', this.value)"></td>
            <td><input type="text" class="activity-input" value="${escapeHtml(q.area)}" onchange="updateAssessmentStructItem(${idx}, 'area', this.value)"></td>
            <td><textarea class="activity-input" onchange="updateAssessmentStructItem(${idx}, 'question', this.value)">${escapeHtml(q.question)}</textarea></td>
            <td>
                <select class="activity-input" onchange="updateAssessmentStructItem(${idx}, 'type', this.value)">
                    <option value="open" ${q.type === 'open' ? 'selected' : ''}>${getTranslation('opt_type_open') || 'Abierta'}</option>
                    <option value="closed" ${q.type === 'closed' ? 'selected' : ''}>${getTranslation('opt_type_closed') || 'Cerrada (Si/No)'}</option>
                    <option value="quantity" ${q.type === 'quantity' ? 'selected' : ''}>${getTranslation('opt_type_quantity') || 'Cantidad'}</option>
                </select>
            </td>
            <td>
                <button class="remove-item-btn" onclick="removeAssessmentStructItem(${idx})">${getTranslation('btn_delete') || '×'}</button>
            </td>
        `;
        elements.assessmentStructureList.appendChild(tr);
    });
}

window.updateAssessmentStructItem = (idx, field, val) => {
    currentConfig.assessmentStructure[idx][field] = val;
    // If it's a new item or we changed ID/Stage, ensure we have an ID
    if (!currentConfig.assessmentStructure[idx].id) {
        currentConfig.assessmentStructure[idx].id = Date.now().toString() + Math.random().toString(36).substr(2, 5);
    }
};

window.removeAssessmentStructItem = (idx) => {
    currentConfig.assessmentStructure.splice(idx, 1);
    renderAssessmentStructureEditor();
};

elements.addAssessmentQuestionBtn.onclick = () => {
    currentConfig.assessmentStructure.push({ id: Date.now().toString(), stage: '', area: '', question: '', type: 'open' });
    renderAssessmentStructureEditor();
};


function renderNotes() {
    elements.notesList.innerHTML = '';
    const history = currentConfig.notes[activeOppId] || [];
    if (history.length === 0) {
        elements.notesList.innerHTML = `<p class="sub-text">${getTranslation('msg_no_notes') || 'No hay notas registradas.'}</p>`;
    } else {
        history.forEach((note, index) => {
            const div = document.createElement('div');
            div.className = 'note-item';
            div.id = `note-item-${index}`;
            const stageBadge = note.stage ? `<span class="note-stage-badge">${escapeHtml(note.stage)}</span>` : '';

            div.innerHTML = `
                <div class="note-meta">
                    <div>
                        <span class="note-date">${new Date(note.date).toLocaleString()}</span>
                        ${stageBadge}
                    </div>
                    <div class="note-actions">
                        ${isAccountNotesKey(activeOppId) ? `<button class="edit-note-btn" onclick="showMoveNoteToOpp(${index})">${getTranslation('btn_move_to_opp')}</button>` : ''}
                        <button class="edit-note-btn" onclick="editNote(${index})">${getTranslation('btn_edit') || 'Editar'}</button>
                        <button class="delete-note-btn" onclick="deleteNote(${index})">${getTranslation('btn_delete') || 'Borrar'}</button>
                    </div>
                </div>
                <div class="note-content" id="note-content-${index}">${sanitizeHtml(note.text)}</div>
            `;
            elements.notesList.appendChild(div);
        });
    }
    elements.notesList.scrollTop = elements.notesList.scrollHeight;
}

window.editNote = (index) => {
    const history = currentConfig.notes[activeOppId];
    if (!history || !history[index]) return;

    const noteItem = document.getElementById(`note-item-${index}`);
    const noteContent = document.getElementById(`note-content-${index}`);
    const originalText = history[index].text;

    noteContent.innerHTML = `
        <div class="note-edit-container">
            <textarea class="note-edit-textarea" id="edit-textarea-${index}">${escapeHtml(originalText)}</textarea>
            <div class="note-edit-actions" style="margin-top: 0.5rem;">
                <button class="secondary-btn small" onclick="renderNotes()">${getTranslation('btn_cancel')}</button>
                <button class="primary-btn small" onclick="saveEditedNote(${index})">${getTranslation('btn_save')}</button>
            </div>
        </div>
    `;
    new LuxeEditor(`edit-textarea-${index}`);

    // Hide actions while editing
    noteItem.querySelector('.note-actions').style.display = 'none';
};

window.saveEditedNote = async (index) => {
    const history = currentConfig.notes[activeOppId];
    if (!history || !history[index]) return;

    const textarea = document.getElementById(`edit-textarea-${index}`);
    const newText = textarea ? textarea.value.trim() : "";
    if (!newText) return;

    history[index].text = newText;
    history[index].updatedAt = new Date().toISOString();

    await window.electronAPI.saveFile(currentConfig.directory, 'notes.json', currentConfig.notes);
    showToast(getTranslation('toast_note_updated'));
    renderNotes();
};

// Move an account-level note to one of the account's opportunities
window.showMoveNoteToOpp = (index) => {
    const history = currentConfig.notes[activeOppId];
    if (!isAccountNotesKey(activeOppId) || !history || !history[index]) return;
    const accountId = activeOppId.slice(ACCOUNT_NOTES_PREFIX.length);
    const seen = new Set();
    const opps = currentConfig.opportunities.filter(o => {
        const id = o['Opportunity ID'];
        if (o['Account ID'] !== accountId || !id || seen.has(id)) return false;
        seen.add(id);
        return true;
    }).sort((a, b) => (isOpenOpportunity(b) - isOpenOpportunity(a)) ||
        String(a['Opportunity Name'] || '').localeCompare(String(b['Opportunity Name'] || '')));
    if (!opps.length) {
        showToast(getTranslation('msg_account_no_opps'), 'error');
        return;
    }
    const noteItem = document.getElementById(`note-item-${index}`);
    if (!noteItem || noteItem.querySelector('.note-move-row')) return;
    const option = (o) => `<option value="${escapeHtml(o['Opportunity ID'])}">${escapeHtml(o['Opportunity Name'] || o['Opportunity ID'])} · ${escapeHtml(o['Stage'] || '')}</option>`;
    const open = opps.filter(isOpenOpportunity), closed = opps.filter(o => !isOpenOpportunity(o));
    const row = document.createElement('div');
    row.className = 'note-move-row';
    row.innerHTML = `
        <select class="form-input note-move-select">
            ${open.length ? `<optgroup label="${escapeHtml(getTranslation('map_group_open'))}">${open.map(option).join('')}</optgroup>` : ''}
            ${closed.length ? `<optgroup label="${escapeHtml(getTranslation('label_closed_opps'))}">${closed.map(option).join('')}</optgroup>` : ''}
        </select>
        <button class="secondary-btn small" data-act="cancel">${getTranslation('btn_cancel')}</button>
        <button class="primary-btn small" data-act="move">${getTranslation('btn_move')}</button>
    `;
    row.querySelector('[data-act="cancel"]').onclick = () => row.remove();
    row.querySelector('[data-act="move"]').onclick = () => moveNoteToOpp(index, row.querySelector('select').value);
    noteItem.appendChild(row);
    row.querySelector('select').focus();
};

async function moveNoteToOpp(index, oppId) {
    const fromKey = activeOppId;
    const history = currentConfig.notes[fromKey];
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (!history || !history[index] || !opp) return;

    const [note] = history.splice(index, 1);
    if (history.length === 0) delete currentConfig.notes[fromKey];
    const moved = { ...note, stage: opp['Stage'] || note.stage, movedFromAccount: true };
    const target = currentConfig.notes[oppId] || (currentConfig.notes[oppId] = []);
    // Keep the opportunity's notes in chronological order
    let pos = target.findIndex(n => new Date(n.date) > new Date(moved.date));
    if (pos === -1) pos = target.length;
    target.splice(pos, 0, moved);

    await window.electronAPI.saveFile(currentConfig.directory, 'notes.json', currentConfig.notes);
    renderNotes();
    showUndoToast(getTranslation('toast_note_moved', { opp: opp['Opportunity Name'] || oppId }), async () => {
            const list = currentConfig.notes[oppId] || [];
            const i = list.indexOf(moved);
            if (i !== -1) list.splice(i, 1);
            if (!list.length) delete currentConfig.notes[oppId];
            if (!currentConfig.notes[fromKey]) currentConfig.notes[fromKey] = [];
            currentConfig.notes[fromKey].splice(index, 0, note);
            await window.electronAPI.saveFile(currentConfig.directory, 'notes.json', currentConfig.notes);
            if (activeOppId === fromKey || activeOppId === oppId) renderNotes();
    });
}

window.deleteNote = async (index) => {
    const history = currentConfig.notes[activeOppId];
    if (!history || !history[index]) return;

    const oppId = activeOppId;
    const [note] = history.splice(index, 1);
    if (history.length === 0) delete currentConfig.notes[oppId];

    await window.electronAPI.saveFile(currentConfig.directory, 'notes.json', currentConfig.notes);
    renderNotes();
    showUndoToast(getTranslation('toast_note_deleted'), async () => {
        if (!currentConfig.notes[oppId]) currentConfig.notes[oppId] = [];
        currentConfig.notes[oppId].splice(index, 0, note);
        await window.electronAPI.saveFile(currentConfig.directory, 'notes.json', currentConfig.notes);
        if (activeOppId === oppId) renderNotes();
    });
};

elements.addNoteBtn.addEventListener('click', async () => {
    const text = elements.newNoteInput.value.trim(); // kept in sync by the LuxeEditor
    const hasContent = newNoteEditor && (newNoteEditor.editor.textContent.trim() || newNoteEditor.editor.querySelector('img'));
    if (!text || !hasContent) return;

    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === activeOppId);
    const currentStage = (activeOppId === 'global' || isAccountNotesKey(activeOppId)) ? '-' : (opp ? opp['Stage'] : 'N/A');

    if (!currentConfig.notes[activeOppId]) currentConfig.notes[activeOppId] = [];
    currentConfig.notes[activeOppId].push({
        date: new Date().toISOString(),
        text,
        stage: currentStage
    });

    await window.electronAPI.saveFile(currentConfig.directory, 'notes.json', currentConfig.notes);
    elements.newNoteInput.value = '';
    newNoteEditor.editor.innerHTML = '';
    renderNotes();
});


elements.closeModalBtn.addEventListener('click', () => {
    elements.notesModal.classList.add('hidden');
    if (isAccountNotesKey(activeOppId)) renderOpportunities(); // update the 📝 indicator
});

// Consolidated Activities Modal
window.openActivities = (oppId, initialTab = 'tab-assessment') => {
    flushAutosaves();
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (!opp) return;

    elements.activitiesModalTitle.textContent = getTranslation('title_activities_for', { name: opp['Opportunity Name'] || oppId });

    // Set active tab
    elements.activitiesModal.querySelectorAll('.tab-btn').forEach(b => {
        if (b.getAttribute('data-tab') === initialTab) b.classList.add('active');
        else b.classList.remove('active');
    });
    elements.activitiesModal.querySelectorAll('.tab-content').forEach(c => {
        if (c.id === initialTab) c.classList.add('active');
        else c.classList.remove('active');
    });

    // Render based on initial tab
    if (initialTab === 'tab-assessment') renderAssessmentTab(oppId);
    else if (initialTab === 'tab-pocs') openPocs(oppId);
    else if (initialTab === 'tab-rfp') openRfp(oppId);
    else if (initialTab === 'tab-demo') openDemo(oppId);

    elements.activitiesModal.classList.remove('hidden');
};

// PoCs Logic
let activePocIndex = null;

window.openPocs = (oppId) => {
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (!opp) return;

    elements.activitiesOppInfoPoc.textContent = `${opp['Opportunity Name']} (${oppId})`;
    renderPocsList();
};

window.toggleFavorite = async (oppId) => {
    const index = currentConfig.favorites.indexOf(oppId);
    if (index > -1) {
        currentConfig.favorites.splice(index, 1);
        showToast(getTranslation('toast_favorite_removed'));
    } else {
        currentConfig.favorites.push(oppId);
        showToast(getTranslation('toast_favorite_added'));
    }
    await window.electronAPI.saveFile(currentConfig.directory, 'favorites.json', currentConfig.favorites);
    renderOpportunities();
};

function renderPocsList() {
    elements.pocsListBody.innerHTML = '';
    const mat = currentConfig.materials[activeOppId] || {};
    const pocs = mat.pocs || [];

    pocs.forEach((poc, index) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${sanitizeHtml(poc.objective || escapeHtml(getTranslation('label_no_objective')))}</td>
            <td>${escapeHtml(poc.timeline && poc.timeline[0] ? poc.timeline[0].date : '-')}</td>
            <td>${escapeHtml(poc.stakeholders && poc.stakeholders[0] ? poc.stakeholders[0].name : '-')}</td>
            <td style="text-align: right;">
                <button class="text-btn" onclick="editPoc(${index})" style="color: var(--brand-orange);">${getTranslation('btn_edit')}</button>
                <button class="text-btn" onclick="deletePoc(${index})" style="color: #ff4d4d; margin-left: 0.5rem;">${getTranslation('btn_delete')}</button>
            </td>
        `;
        elements.pocsListBody.appendChild(tr);
    });
}

window.editPoc = (index) => {
    flushAutosaves();
    activePocIndex = index;
    const mat = currentConfig.materials[activeOppId] || {};
    let poc = mat.pocs[index];

    // Migration logic for old PoC data format
    if (poc.description && !poc.objective) {
        poc = {
            ...poc,
            objective: poc.description,
            timeline: [
                { activity: 'Inicio PoC', date: poc.startDate || '', comments: '' },
                ...(poc.activities || []).map(a => ({ activity: a.activity, date: a.date ? a.date.split('T')[0] : '', comments: a.comments }))
            ],
            stakeholders: [{ name: poc.clientResponsible || '', role: 'Principal' }],
            scope: [],
            resources: [],
            squad: [],
            useCase: '',
            assumptions: '',
            financials: ''
        };
        // Update the reference so it stays migrated in session
        mat.pocs[index] = poc;
    }

    // Migration logic for scope format (string[] -> {title, description}[])
    if (poc.scope) {
        poc.scopes = poc.scope;
        delete poc.scope;
    }
    if (poc.scopes && poc.scopes.length > 0 && typeof poc.scopes[0] === 'string') {
        poc.scopes = poc.scopes.map(s => ({ title: s, description: '' }));
    }

    elements.pocDetailTitle.textContent = getTranslation('title_edit_poc') || "Editar Prueba de Concepto";
    elements.pocObjective.value = poc.objective || '';
    elements.pocUseCase.value = poc.useCase || '';
    elements.pocAssumptions.value = poc.assumptions || '';
    elements.pocFinancials.value = poc.financials || '';
    elements.pocUrlAcceptance.value = poc.acceptanceUrl || '';
    elements.pocUrlContent.value = poc.contentUrl || '';

    // Trigger previews
    initUrlField(elements.pocUrlAcceptance);
    initUrlField(elements.pocUrlContent);

    renderPocSimpleList(elements.pocScopeContainer, poc.scopes || poc.scope || [], 'scope');
    renderPocSimpleList(elements.pocResourcesContainer, poc.resources || [], 'resources');
    renderPocObjectList(elements.pocStakeholdersContainer, poc.stakeholders || [], 'stakeholders');
    renderPocObjectList(elements.pocSquadContainer, poc.squad || [], 'squad');
    renderPocTimeline(poc.timeline || []);

    elements.pocDetailModal.classList.remove('hidden');
};

window.deletePoc = async (index) => {
    const oppId = activeOppId;
    const pocs = currentConfig.materials[oppId].pocs;
    const [poc] = pocs.splice(index, 1);
    await window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
    renderPocsList();
    showUndoToast(getTranslation('toast_poc_deleted'), async () => {
        pocs.splice(index, 0, poc);
        await window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
        if (activeOppId === oppId) renderPocsList();
    });
};

elements.addPocRowBtn.onclick = () => {
    flushAutosaves();
    activePocIndex = null;
    elements.pocDetailTitle.textContent = getTranslation('title_new_poc') || "Nueva Prueba de Concepto";
    elements.pocObjective.value = '';
    elements.pocUseCase.value = '';
    elements.pocAssumptions.value = '';
    elements.pocFinancials.value = '';
    elements.pocUrlAcceptance.value = '';
    elements.pocUrlContent.value = '';

    // Reset previews
    document.getElementById('poc-url-acceptance').classList.remove('hidden');
    document.getElementById('poc-url-acceptance-preview').classList.add('hidden');
    document.getElementById('poc-url-content').classList.remove('hidden');
    document.getElementById('poc-url-content-preview').classList.add('hidden');

    renderPocScopeList(elements.pocScopeContainer, [], 'scope');
    renderPocSimpleList(elements.pocResourcesContainer, [], 'resources');
    renderPocObjectList(elements.pocStakeholdersContainer, [], 'stakeholders');
    renderPocObjectList(elements.pocSquadContainer, [], 'squad');
    renderPocTimeline([]);

    elements.pocDetailModal.classList.remove('hidden');
};

function persistPoc() {
    const scopes = Array.from(elements.pocScopeContainer.querySelectorAll('.scope-item-row')).map(row => ({
        title: row.querySelector('.scope-title-input').value,
        description: row.querySelector('.scope-desc-input').value
    })).filter(s => s.title);
    const resources = Array.from(elements.pocResourcesContainer.querySelectorAll('input')).map(i => i.value).filter(v => v);

    const stakeholders = Array.from(elements.pocStakeholdersContainer.querySelectorAll('.list-item-row')).map(row => ({
        name: row.querySelector('.name-input').value,
        role: row.querySelector('.role-input').value
    })).filter(s => s.name);

    const squad = Array.from(elements.pocSquadContainer.querySelectorAll('.list-item-row')).map(row => {
        const name = row.querySelector('.name-input').value;
        if (name) saveResponsible(name);
        return {
            name: name,
            role: row.querySelector('.role-input').value
        };
    }).filter(s => s.name);

    const timeline = Array.from(elements.pocTimelineBody.querySelectorAll('tr')).map(tr => ({
        activity: tr.querySelector('.act').value,
        startDate: tr.querySelector('.start-date').value,
        date: tr.querySelector('.date').value,
        comments: tr.querySelector('.comm').value
    })).filter(t => t.activity);

    const pocData = {
        objective: elements.pocObjective.value,
        useCase: elements.pocUseCase.value,
        scopes,
        resources,
        stakeholders,
        squad,
        timeline,
        assumptions: elements.pocAssumptions.value,
        financials: elements.pocFinancials.value,
        acceptanceUrl: elements.pocUrlAcceptance.value,
        contentUrl: elements.pocUrlContent.value
    };

    if (!currentConfig.materials[activeOppId]) currentConfig.materials[activeOppId] = {};
    if (!currentConfig.materials[activeOppId].pocs) currentConfig.materials[activeOppId].pocs = [];

    // Don't create a new PoC until something has actually been filled in
    const hasContent = Object.values(pocData).some(v => (Array.isArray(v) ? v.length : String(v || '').replace(/<[^>]*>/g, '').trim()));
    if (activePocIndex === null && !hasContent) return;

    currentConfig.materials[activeOppId].lastUpdated = new Date().toISOString(); // for Follow-up
    if (activePocIndex !== null) {
        currentConfig.materials[activeOppId].pocs[activePocIndex] = pocData;
    } else {
        currentConfig.materials[activeOppId].pocs.push(pocData);
        activePocIndex = currentConfig.materials[activeOppId].pocs.length - 1;
    }

    return window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

function renderPocSimpleList(container, items, type) {
    container.innerHTML = '';
    if (type === 'scope') {
        const renderItems = items.length > 0 ? items : [{ title: '', description: '' }];
        renderItems.forEach((item, index) => {
            const scopeItem = typeof item === 'string' ? { title: item, description: '' } : item;
            const row = document.createElement('div');
            row.className = 'scope-item-row';
            row.style.cssText = 'display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 0.6rem; background: rgba(255,255,255,0.04); border: 1px solid var(--glass-border); border-radius: 8px; padding: 0.6rem;';
            row.innerHTML = `
                <div style="display: flex; gap: 0.5rem; align-items: center;">
                    <input type="text" class="scope-title-input" value="${escapeHtml(scopeItem.title)}" placeholder="${getTranslation('placeholder_scope_title')}" style="flex: 1;">
                    <button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>
                </div>
                <textarea class="scope-desc-input" placeholder="${getTranslation('placeholder_scope_desc')}" rows="2" style="width: 100%; resize: vertical; font-size: 0.85rem;">${escapeHtml(scopeItem.description)}</textarea>
            `;
            container.appendChild(row);
        });
    } else {
        const renderItems = items.length > 0 ? items : [''];
        renderItems.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'list-item-row';
            row.innerHTML = `
                <input type="text" value="${escapeHtml(item)}" placeholder="${getTranslation('placeholder_add_item')}">
                <button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>
            `;
            container.appendChild(row);
        });
    }
}

function renderPocScopeList(container, items, type) {
    container.innerHTML = '';
    const renderItems = items.length > 0 ? items : [{ title: '', description: '' }];
    renderItems.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'list-item-row';
        row.innerHTML = `
            <div style="display: flex; flex-direction: column; width: 100%; gap: 0.5rem;">
                <input type="text" class="title-input" value="${escapeHtml(item.title)}" placeholder="${getTranslation('placeholder_scope_title')}">
                <textarea class="desc-input" placeholder="${getTranslation('placeholder_detailed_desc')}">${escapeHtml(item.description)}</textarea>
            </div>
            <button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>
        `;
        container.appendChild(row);
    });
}

function renderPocObjectList(container, items, type) {
    container.innerHTML = '';
    const renderItems = items.length > 0 ? items : [{ name: '', role: '' }];
    renderItems.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'list-item-row';
        const datalist = type === 'squad' ? 'list="responsibles-list"' : '';
        row.innerHTML = `
            <input type="text" class="name-input" value="${escapeHtml(item.name)}" placeholder="${getTranslation('placeholder_name')}" ${datalist}>
            <input type="text" class="role-input" value="${escapeHtml(item.role)}" placeholder="${getTranslation('placeholder_responsibility')}">
            <button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>
        `;
        container.appendChild(row);
    });
}

function renderPocTimeline(timeline) {
    elements.pocTimelineBody.innerHTML = '';
    const renderItems = timeline.length > 0 ? timeline : [{ activity: '', date: '', comments: '' }];
    renderItems.forEach((item, index) => {
        const tr = document.createElement('tr');
        const actDeadline = item.date || '';
        const actStart = item.startDate || actDeadline;
        
        tr.innerHTML = `
            <td><input type="text" class="activity-input act" value="${escapeHtml(item.activity)}" placeholder="${getTranslation('placeholder_milestone')}" data-index="${index}"></td>
            <td><input type="date" class="activity-input start-date" value="${escapeHtml(actStart)}" data-index="${index}"></td>
            <td><input type="date" class="activity-input date" value="${escapeHtml(actDeadline)}" data-index="${index}"></td>
            <td><input type="text" class="activity-input comm" value="${escapeHtml(item.comments)}" placeholder="..." data-index="${index}"></td>
            <td><button type="button" class="remove-item-btn" onclick="this.closest('tr').remove()">&times;</button></td>
        `;

        // Add event listeners to update state in real-time
        const inputs = tr.querySelectorAll('.activity-input');
        inputs.forEach(input => {
            input.oninput = () => {
                const idx = parseInt(input.getAttribute('data-index'));
                if (!timeline[idx]) timeline[idx] = { activity: '', date: '', comments: '' };
                if (input.classList.contains('act')) timeline[idx].activity = input.value;
                if (input.classList.contains('start-date')) timeline[idx].startDate = input.value;
                if (input.classList.contains('date')) timeline[idx].date = input.value;
                if (input.classList.contains('comm')) timeline[idx].comments = input.value;
            };
        });

        elements.pocTimelineBody.appendChild(tr);
    });
}

window.removePocListItem = (btn, type) => {
    btn.parentElement.remove();
};

document.querySelectorAll('.add-list-item').forEach(btn => {
    btn.onclick = () => {
        const type = btn.getAttribute('data-type');
        let container;
        if (type === 'scope') container = elements.pocScopeContainer;
        if (type === 'resources') container = elements.pocResourcesContainer;
        if (type === 'stakeholders') container = elements.pocStakeholdersContainer;
        if (type === 'squad') container = elements.pocSquadContainer;

        if (type === 'scope') {
            const row = document.createElement('div');
            row.className = 'scope-item-row';
            row.style.cssText = 'display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 0.6rem; background: rgba(255,255,255,0.04); border: 1px solid var(--glass-border); border-radius: 8px; padding: 0.6rem;';
            row.innerHTML = `
                <div style="display: flex; gap: 0.5rem; align-items: center;">
                    <input type="text" class="scope-title-input" placeholder="${getTranslation('placeholder_scope_title')}" style="flex: 1;">
                    <button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>
                </div>
                <textarea class="scope-desc-input" placeholder="${getTranslation('placeholder_scope_desc')}" rows="2" style="width: 100%; resize: vertical; font-size: 0.85rem;"></textarea>
            `;
            container.appendChild(row);
        } else if (type === 'resources') {
            const row = document.createElement('div');
            row.className = 'list-item-row';
            row.innerHTML = `
                <div style="display: flex; flex-direction: column; width: 100%; gap: 0.5rem;">
                    <input type="text" class="title-input" placeholder="${getTranslation('placeholder_scope_title')}">
                    <textarea class="desc-input" placeholder="${getTranslation('placeholder_detailed_desc')}"></textarea>
                </div>
                <button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>
            `;
            container.appendChild(row);
        } else if (type === 'resources') {
            const row = document.createElement('div');
            row.className = 'list-item-row';
            row.innerHTML = `<input type="text" placeholder="${getTranslation('placeholder_add_resource')}"><button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>`;
            container.appendChild(row);
        } else {
            const row = document.createElement('div');
            row.className = 'list-item-row';
            const datalist = type === 'squad' ? 'list="responsibles-list"' : '';
            row.innerHTML = `<input type="text" class="name-input" placeholder="${getTranslation('placeholder_name')}" ${datalist}><input type="text" class="role-input" placeholder="${getTranslation('placeholder_responsibility')}"><button type="button" class="remove-item-btn" onclick="removePocListItem(this, '${type}')">&times;</button>`;
            container.appendChild(row);
        }
    };
});

elements.addPocTimelineBtn.onclick = () => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td><input type="text" class="activity-input act" placeholder="${getTranslation('placeholder_milestone_short')}"></td>
        <td><input type="date" class="activity-input start-date"></td>
        <td><input type="date" class="activity-input date"></td>
        <td><input type="text" class="activity-input comm" placeholder="..."></td>
        <td><button type="button" class="remove-item-btn" onclick="this.closest('tr').remove()">&times;</button></td>
    `;
    elements.pocTimelineBody.appendChild(tr);
};

// Front Office Integration Logic
elements.generateFoTicketBtn.onclick = async () => {
    const settings = await window.electronAPI.getSettings();
    const baseUrl = settings.foApiUrl ? settings.foApiUrl.replace(/\/+$/, '') : '';
    // New endpoint for On Demand Document
    const apiUrl = `${baseUrl}/production/v7/onDemandDocument`;
    const apiToken = settings.foApiToken;

    const templatePath = settings.foApiTemplate;

    if (!baseUrl || !apiToken || !templatePath) {
        showToast(getTranslation('err_config_missing') || 'Error: Configura la Base URL, API KEY y Plantilla en Ajustes', 'error');
        return;
    }

    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === activeOppId);
    if (!opp) return;

    if (!elements.pocObjective.value) {
        showToast(getTranslation('err_objective_mandatory') || 'Error: El Objetivo de la PoC es obligatorio', 'error');
        return;
    }

    // Helper for Document Generation
    const generateDocument = async (outputType) => {
        const payload = {
            Steps: [{
                name: "Print",
                generate: {
                    template: templatePath,
                    channel: "Print",
                    generateType: "ContentAuthor",
                    outputType: outputType,
                    outputPath: "response://",
                    inputPaths: [{ name: "DataInput", path: "request://" }]
                }
            }],
            data: {
                PoC: [{
                    opportunityName: opp['Opportunity Name'] || activeOppId,
                    objective: elements.pocObjective.value,
                    useCase: elements.pocUseCase.value,
                    scopes: Array.from(elements.pocScopeContainer.querySelectorAll('.scope-item-row')).map(row => ({
                        title: row.querySelector('.scope-title-input').value,
                        description: row.querySelector('.scope-desc-input').value
                    })).filter(s => s.title),
                    resources: Array.from(elements.pocResourcesContainer.querySelectorAll('input')).map(i => i.value).filter(v => v),
                    stakeholders: Array.from(elements.pocStakeholdersContainer.querySelectorAll('.list-item-row')).map(row => ({
                        name: row.querySelector('.name-input').value,
                        role: row.querySelector('.role-input').value
                    })).filter(s => s.name),
                    squad: Array.from(elements.pocSquadContainer.querySelectorAll('.list-item-row')).map(row => ({
                        name: row.querySelector('.name-input').value,
                        role: row.querySelector('.role-input').value
                    })).filter(s => s.name),
                    timeline: Array.from(elements.pocTimelineBody.querySelectorAll('tr')).map(tr => ({
                        activity: tr.querySelector('.act').value,
                        date: tr.querySelector('.date').value,
                        comments: tr.querySelector('.comm').value
                    })).filter(t => t.activity),
                    assumptions: elements.pocAssumptions.value,
                    financials: elements.pocFinancials.value,
                    acceptanceUrl: elements.pocUrlAcceptance.value,
                    contentUrl: elements.pocUrlContent.value
                }]
            }
        };

        console.log(`Payload (${outputType}):`, JSON.stringify(payload, null, 2));

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': apiToken.startsWith('Bearer ') ? apiToken : `Bearer ${apiToken}`
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errorText = await response.text();
            let errorMsg = response.statusText;
            try {
                const errorJson = JSON.parse(errorText);
                errorMsg = errorJson.title || errorJson.message || errorMsg;
            } catch (e) { }
            throw new Error(errorMsg);
        }
        return await response.blob();
    };

    try {
        elements.generateFoTicketBtn.disabled = true;
        elements.generateFoTicketBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${getTranslation('toast_loading')}`;

        // 1. First, generate PDF for preview
        const pdfBlob = await generateDocument('PDF');
        showToast(getTranslation('toast_doc_generated'));

        const pdfUrl = URL.createObjectURL(pdfBlob);

        elements.viewFoTicketBtn.classList.remove('hidden');
        elements.downloadDocxBtn.classList.remove('hidden');

        elements.viewFoTicketBtn.onclick = () => {
            elements.ticketIframe.src = pdfUrl;
            elements.ticketViewTitle.textContent = getTranslation('title_pdf_preview');
            elements.ticketViewUrl.textContent = `PoC_${activeOppId}.pdf`;
            elements.ticketViewModal.classList.remove('hidden');
            elements.ticketIframe.classList.remove('hidden');
        };

        // 2. Logic for DOCX Download
        elements.downloadDocxBtn.onclick = async () => {
            try {
                elements.downloadDocxBtn.disabled = true;
                elements.downloadDocxBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generando DOCX...';

                const docxBlob = await generateDocument('DOCX');
                const fileName = `PoC_${activeOppId}_${new Date().getTime()}.docx`;

                const url = window.URL.createObjectURL(docxBlob);
                const a = document.createElement('a');
                a.style.display = 'none';
                a.href = url;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                window.URL.revokeObjectURL(url);
                showToast(getTranslation('toast_download_started') || 'Descarga iniciada');
            } catch (error) {
                showToast((getTranslation('err_generate_docx') || 'Error al generar DOCX') + ': ' + error.message, 'error');
            } finally {
                elements.downloadDocxBtn.disabled = false;
                elements.downloadDocxBtn.innerHTML = `<i class="fas fa-file-word"></i> ${getTranslation('btn_download') || 'Descargar'} DOCX`;
            }
        };

        // Automatic PDF Preview
        elements.viewFoTicketBtn.click();

    } catch (error) {
        console.error("FO API Error:", error);
        showToast(getTranslation('toast_error', { error: error.message }), 'error');
    } finally {
        elements.generateFoTicketBtn.disabled = false;
        elements.generateFoTicketBtn.innerHTML = `<i class="fas fa-sync"></i> ${getTranslation('btn_generate_document')}`;
    }
};

// Ticket View Modal Events & Message Passing
window.addEventListener("message", (event) => {
    if (!event.data) return;

    let eventData;
    try {
        eventData = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    } catch (e) {
        return; // Not our message
    }

    if (eventData.source === "InteractivePlusEditor") {
        if (eventData.type === "initialized") {
            // Register with the editor
            elements.ticketIframe.contentWindow.postMessage(JSON.stringify({
                source: "InteractivePlusEditor",
                type: "register"
            }), "*");
        }
        if (eventData.type === "closed") {
            elements.ticketViewModal.classList.add('hidden');
            elements.ticketIframe.src = 'about:blank';
            showToast(getTranslation('toast_ticket_closed', { id: eventData.ticketId || '' }));
        }
    }
});

elements.closeTicketViewBtn.onclick = () => {
    elements.ticketViewModal.classList.add('hidden');
    elements.ticketIframe.src = 'about:blank';
};

// RFPs/RFIs Logic
window.openRfp = (oppId) => {
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (opp) elements.activitiesOppInfoRfp.textContent = `${opp['Opportunity Name']} (${oppId})`;

    renderRfpTab();
};

function renderRfpTab() {
    const mat = currentConfig.materials[activeOppId] || {};
    const rfp = mat.rfp || { url: '', activities: [] };

    elements.rfpUrl.value = rfp.url || '';
    renderRfpActivities(rfp.activities || []);

    // Trigger preview
    initUrlField(elements.rfpUrl);
}

function renderRfpActivities(activities) {
    renderActivityInputs(activities, elements.rfpActivitiesBody, 'removeRfpActivity');
}

elements.addRfpActivityBtn.onclick = () => {
    const mat = ensureMaterials(activeOppId);
    if (!mat.rfp) mat.rfp = { url: '', activities: [] };
    if (!mat.rfp.activities) mat.rfp.activities = [];
    mat.rfp.activities.push({ activity: '', responsible: '', comments: '' });
    renderRfpActivities(mat.rfp.activities);
};

window.removeRfpActivity = (index) => {
    currentConfig.materials[activeOppId].rfp.activities.splice(index, 1);
    renderRfpActivities(currentConfig.materials[activeOppId].rfp.activities);
};

// Reads RFP/Demo activity rows. Empty rows are skipped; a row with content but no deadline gets
// today's date written into its input, so repeated autosaves don't keep moving it.
function collectActivityRows(container) {
    const activities = [];
    container.querySelectorAll('.activity-row-grid').forEach(grid => {
        const activity = grid.querySelector('.act').value;
        const resp = grid.querySelector('.resp').value;
        const comments = grid.querySelector('.comm').value;
        if (!activity && !resp && !comments) return;

        const dateInput = grid.querySelector('.date-input');
        if (!dateInput.value) dateInput.value = new Date().toISOString().split('T')[0];
        const startDate = grid.querySelector('.start-date-input').value || dateInput.value;

        saveResponsible(resp);
        activities.push({
            activity,
            responsible: resp,
            comments,
            date: new Date(dateInput.value).toISOString(),
            startDate: new Date(startDate).toISOString()
        });
    });
    return activities;
}

function ensureMaterials(oppId) {
    if (!currentConfig.materials[oppId]) currentConfig.materials[oppId] = {};
    return currentConfig.materials[oppId];
}

function persistRfp() {
    if (activeOppId) ensureMaterials(activeOppId).lastUpdated = new Date().toISOString(); // for Follow-up
    ensureMaterials(activeOppId).rfp = {
        url: elements.rfpUrl.value,
        activities: collectActivityRows(elements.rfpActivitiesBody)
    };
    return window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

// Demos Logic
window.openDemo = (oppId) => {
    activeOppId = oppId;
    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    if (opp) elements.activitiesOppInfoDemo.textContent = `${opp['Opportunity Name']} (${oppId})`;

    renderDemoTab();
};

function renderDemoTab() {
    const mat = currentConfig.materials[activeOppId] || {};
    const demo = mat.demo || { description: '', url: '', activities: [] };

    elements.demoDesc.value = demo.description || '';
    elements.demoUrl.value = demo.url || '';
    renderDemoActivities(demo.activities || []);

    // Trigger preview
    initUrlField(elements.demoUrl);

    // Render Walkthrough
    const walkthrough = mat.walkthrough || { prep: [], flow: [] };
    renderWalkthroughList(elements.walkthroughPrepBody, walkthrough.prep || [], 'prep');
    renderWalkthroughList(elements.walkthroughFlowBody, walkthrough.flow || [], 'flow');
}

function renderWalkthroughList(container, steps, type) {
    container.innerHTML = '';
    steps.forEach((step, index) => {
        const div = document.createElement('div');
        div.className = 'list-item-row';
        div.style.marginBottom = '0.5rem';
        div.innerHTML = `
            <input type="text" class="step-desc" placeholder="${getTranslation('placeholder_step_desc') || 'Descripción del paso...'}" value="${escapeHtml(step.desc)}" style="flex: 1;">
            <button class="delete-row-btn" onclick="removeWalkthroughStep('${type}', ${index})">&times;</button>
        `;
        
        const input = div.querySelector('.step-desc');
        input.oninput = () => {
            steps[index].desc = input.value;
        };
        
        container.appendChild(div);
    });
}

window.removeWalkthroughStep = (type, index) => {
    const mat = currentConfig.materials[activeOppId] || {};
    if (!mat.walkthrough) mat.walkthrough = { prep: [], flow: [] };
    mat.walkthrough[type].splice(index, 1);
    const container = type === 'prep' ? elements.walkthroughPrepBody : elements.walkthroughFlowBody;
    renderWalkthroughList(container, mat.walkthrough[type], type);
};

elements.addWalkthroughPrepBtn.onclick = () => {
    const mat = ensureMaterials(activeOppId);
    if (!mat.walkthrough) mat.walkthrough = { prep: [], flow: [] };
    mat.walkthrough.prep.push({ desc: '' });
    renderWalkthroughList(elements.walkthroughPrepBody, mat.walkthrough.prep, 'prep');
};

elements.addWalkthroughFlowBtn.onclick = () => {
    const mat = ensureMaterials(activeOppId);
    if (!mat.walkthrough) mat.walkthrough = { prep: [], flow: [] };
    mat.walkthrough.flow.push({ desc: '' });
    renderWalkthroughList(elements.walkthroughFlowBody, mat.walkthrough.flow, 'flow');
};

function renderDemoActivities(activities) {
    renderActivityInputs(activities, elements.demoActivitiesBody, 'removeDemoActivity');
}

elements.addDemoActivityBtn.onclick = () => {
    const mat = ensureMaterials(activeOppId);
    if (!mat.demo) mat.demo = { description: '', url: '', activities: [] };
    if (!mat.demo.activities) mat.demo.activities = [];
    mat.demo.activities.push({ activity: '', responsible: '', comments: '' });
    renderDemoActivities(mat.demo.activities);
};

window.removeDemoActivity = (index) => {
    currentConfig.materials[activeOppId].demo.activities.splice(index, 1);
    renderDemoActivities(currentConfig.materials[activeOppId].demo.activities);
};

function persistDemo() {
    if (activeOppId) ensureMaterials(activeOppId).lastUpdated = new Date().toISOString(); // for Follow-up
    const activities = collectActivityRows(elements.demoActivitiesBody);
    ensureMaterials(activeOppId);

    // Collect walkthrough
    const prep = Array.from(elements.walkthroughPrepBody.querySelectorAll('.step-desc')).map(i => ({ desc: i.value }));
    const flow = Array.from(elements.walkthroughFlowBody.querySelectorAll('.step-desc')).map(i => ({ desc: i.value }));

    currentConfig.materials[activeOppId].demo = {
        description: elements.demoDesc.value,
        url: elements.demoUrl.value,
        activities
    };
    currentConfig.materials[activeOppId].walkthrough = { prep, flow };

    return window.electronAPI.saveFile(currentConfig.directory, 'materials.json', currentConfig.materials);
}

// Helper for generic Activity Inputs
function renderActivityInputs(activities, container, removeFnName) {
    container.innerHTML = '';
    activities.forEach((act, index) => {
        const tr = document.createElement('tr');
        const actDeadline = act.date ? act.date.split('T')[0] : new Date().toISOString().split('T')[0];
        const actStart = act.startDate ? act.startDate.split('T')[0] : actDeadline;
        
        tr.innerHTML = `
            <td colspan="3">
                <div class="activity-row-grid">
                    <div class="activity-data-col">
                        <div style="display: flex; gap: 0.5rem; margin-bottom: 0.2rem;">
                            <div style="flex: 1;">
                                <div style="font-size: 0.7rem; color: var(--text-secondary); margin-bottom: 0.2rem;">${getTranslation('label_start_date')}:</div>
                                <input type="date" class="activity-input start-date-input" value="${escapeHtml(actStart)}" data-index="${index}" title="${getTranslation('label_start_date')}" style="width: 100%;">
                            </div>
                            <div style="flex: 1;">
                                <div style="font-size: 0.7rem; color: var(--text-secondary); margin-bottom: 0.2rem;">${getTranslation('label_deadline')}:</div>
                                <input type="date" class="activity-input date-input" value="${escapeHtml(actDeadline)}" data-index="${index}" title="${getTranslation('label_deadline')}" style="width: 100%;">
                            </div>
                        </div>
                        <input type="text" class="activity-input act" placeholder="${getTranslation('placeholder_activity')}" value="${escapeHtml(act.activity)}" data-index="${index}">
                        <input type="text" class="activity-input resp" placeholder="${getTranslation('placeholder_resp')}" list="responsibles-list" value="${escapeHtml(act.responsible)}" data-index="${index}">
                    </div>
                    <textarea class="activity-input comm" placeholder="${getTranslation('placeholder_comments')}" rows="3" data-index="${index}">${escapeHtml(act.comments)}</textarea>
                    <button class="delete-row-btn" style="margin-top: 0.5rem;" onclick="${removeFnName}(${index})">&times;</button>
                </div>
            </td>
        `;
        
        // Add event listeners to update state in real-time
        const inputs = tr.querySelectorAll('.activity-input');
        inputs.forEach(input => {
            input.oninput = () => {
                const idx = parseInt(input.getAttribute('data-index'));
                if (input.classList.contains('act')) activities[idx].activity = input.value;
                if (input.classList.contains('resp')) activities[idx].responsible = input.value;
                if (input.classList.contains('comm')) activities[idx].comments = input.value;
                if (input.classList.contains('start-date-input')) activities[idx].startDate = input.value ? new Date(input.value).toISOString() : null;
                if (input.classList.contains('date-input')) activities[idx].date = input.value ? new Date(input.value).toISOString() : null;
            };
        });

        container.appendChild(tr);
    });
}

// Deleted renderPocActivities as it's replaced by renderPocTimeline

elements.closePocDetailModalBtn.onclick = async () => {
    elements.pocDetailModal.classList.add('hidden');
    await flushAutosaves('poc');
    renderPocsList();
};


// Front Office Integration Logic
elements.generateFoTicketBtn.onclick = async () => {
    const settings = await window.electronAPI.getSettings();
    const baseUrl = settings.foApiUrl ? settings.foApiUrl.replace(/\/+$/, '') : '';
    // New endpoint for On Demand Document
    const apiUrl = `${baseUrl}/production/v7/onDemandDocument`;
    const apiToken = settings.foApiToken;

    const templatePath = settings.foApiTemplate;

    if (!baseUrl || !apiToken || !templatePath) {
        showToast(getTranslation('err_config_missing') || 'Error: Configura la Base URL, API KEY y Plantilla en Ajustes', 'error');
        return;
    }

    const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === activeOppId);
    if (!opp) return;

    if (!elements.pocObjective.value) {
        showToast(getTranslation('err_objective_mandatory') || 'Error: El Objetivo de la PoC es obligatorio', 'error');
        return;
    }

    // Helper for Document Generation
    const generateDocument = async (outputType) => {
        const payload = {
            Steps: [{
                name: "Print",
                generate: {
                    template: templatePath,
                    channel: "Print",
                    generateType: "ContentAuthor",
                    outputType: outputType,
                    outputPath: "response://",
                    inputPaths: [{ name: "DataInput", path: "request://" }]
                }
            }],
            data: {
                PoC: [{
                    opportunityName: opp['Opportunity Name'] || activeOppId,
                    objective: elements.pocObjective.value,
                    useCase: elements.pocUseCase.value,
                    scopes: Array.from(elements.pocScopeContainer.querySelectorAll('.scope-item-row')).map(row => ({
                        title: row.querySelector('.scope-title-input').value,
                        description: row.querySelector('.scope-desc-input').value
                    })).filter(s => s.title),
                    resources: Array.from(elements.pocResourcesContainer.querySelectorAll('input')).map(i => i.value).filter(v => v),
                    stakeholders: Array.from(elements.pocStakeholdersContainer.querySelectorAll('.list-item-row')).map(row => ({
                        name: row.querySelector('.name-input').value,
                        role: row.querySelector('.role-input').value
                    })).filter(s => s.name),
                    squad: Array.from(elements.pocSquadContainer.querySelectorAll('.list-item-row')).map(row => ({
                        name: row.querySelector('.name-input').value,
                        role: row.querySelector('.role-input').value
                    })).filter(s => s.name),
                    timeline: Array.from(elements.pocTimelineBody.querySelectorAll('tr')).map(tr => ({
                        activity: tr.querySelector('.act').value,
                        date: tr.querySelector('.date').value,
                        comments: tr.querySelector('.comm').value
                    })).filter(t => t.activity),
                    assumptions: elements.pocAssumptions.value,
                    financials: elements.pocFinancials.value,
                    acceptanceUrl: elements.pocUrlAcceptance.value,
                    contentUrl: elements.pocUrlContent.value
                }]
            }
        };

        console.log(`Payload (${outputType}):`, JSON.stringify(payload, null, 2));

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': apiToken.startsWith('Bearer ') ? apiToken : `Bearer ${apiToken}`
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errorText = await response.text();
            let errorMsg = response.statusText;
            try {
                const errorJson = JSON.parse(errorText);
                errorMsg = errorJson.title || errorJson.message || errorMsg;
            } catch (e) { }
            throw new Error(errorMsg);
        }
        return await response.blob();
    };

    try {
        elements.generateFoTicketBtn.disabled = true;
        elements.generateFoTicketBtn.textContent = getTranslation('btn_generating');

        // 1. First, generate PDF for preview
        const pdfBlob = await generateDocument('PDF');
        showToast(getTranslation('toast_doc_generated'));

        const pdfUrl = URL.createObjectURL(pdfBlob);

        elements.viewFoTicketBtn.classList.remove('hidden');
        elements.downloadDocxBtn.classList.remove('hidden');

        elements.viewFoTicketBtn.onclick = () => {
            elements.ticketIframe.src = pdfUrl;
            elements.ticketViewTitle.textContent = getTranslation('title_pdf_preview');
            elements.ticketViewUrl.textContent = `PoC_${activeOppId}.pdf`;
            elements.ticketViewModal.classList.remove('hidden');
            elements.ticketIframe.classList.remove('hidden');
        };

        // 2. Logic for DOCX Download
        elements.downloadDocxBtn.onclick = async () => {
            try {
                elements.downloadDocxBtn.disabled = true;
                elements.downloadDocxBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generando DOCX...';

                const docxBlob = await generateDocument('DOCX');
                const fileName = `PoC_${activeOppId}_${new Date().getTime()}.docx`;

                const url = window.URL.createObjectURL(docxBlob);
                const a = document.createElement('a');
                a.style.display = 'none';
                a.href = url;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                window.URL.revokeObjectURL(url);
                showToast(getTranslation('toast_download_started') || 'Descarga iniciada');
            } catch (error) {
                showToast((getTranslation('err_generate_docx') || 'Error al generar DOCX') + ': ' + error.message, 'error');
            } finally {
                elements.downloadDocxBtn.disabled = false;
                elements.downloadDocxBtn.innerHTML = `<i class="fas fa-file-word"></i> ${getTranslation('btn_download') || 'Descargar'} DOCX`;
            }
        };

        // Automatic PDF Preview
        elements.viewFoTicketBtn.click();

    } catch (error) {
        console.error("FO API Error:", error);
        showToast(getTranslation('toast_error', { error: error.message }), 'error');
    } finally {
        elements.generateFoTicketBtn.disabled = false;
        elements.generateFoTicketBtn.textContent = getTranslation('btn_generate_doc');
    }
};




async function renderActivityCalendar() {
    const view = currentConfig.calendarView;
    const date = currentConfig.calendarDate;
    const year = date.getFullYear();
    const month = date.getMonth();

    const lang = elements.languageSelect.value.replace('_', '-');
    
    // Generate localized names to avoid ReferenceErrors
    const monthNames = Array.from({length: 12}, (_, i) => {
        const name = new Intl.DateTimeFormat(lang, {month: 'long'}).format(new Date(2026, i, 1));
        return name.charAt(0).toUpperCase() + name.slice(1);
    });
    const dayNames = Array.from({length: 7}, (_, i) => {
        const name = new Intl.DateTimeFormat(lang, {weekday: 'long'}).format(new Date(2026, 3, 26 + i)); // 26 April 2026 is Sunday
        return name.charAt(0).toUpperCase() + name.slice(1);
    });


    elements.calendarGrid.innerHTML = '';
    const headerGrid = document.querySelector('.calendar-header-grid');
    headerGrid.innerHTML = '';

    if (view === 'month') {
        elements.currentMonthDisplay.textContent = `${monthNames[month]} ${year}`;
        elements.calendarGrid.className = 'calendar-grid month-view';
        headerGrid.className = 'calendar-header-grid month-view';

        const days = ['day_sun', 'day_mon', 'day_tue', 'day_wed', 'day_thu', 'day_fri', 'day_sat'];
        days.forEach(dKey => {
            const div = document.createElement('div');
            div.setAttribute('data-i18n', dKey);
            headerGrid.appendChild(div);
        });
        applyLanguage(elements.languageSelect.value); // Localize new headers

        const firstDay = new Date(year, month, 1).getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();

        for (let i = 0; i < firstDay; i++) {
            const empty = document.createElement('div');
            empty.className = 'calendar-day empty';
            elements.calendarGrid.appendChild(empty);
        }

        for (let d = 1; d <= daysInMonth; d++) {
            renderDayCell(year, month, d);
        }
    } else if (view === 'day') {
        elements.currentMonthDisplay.textContent = `${date.getDate()} ${monthNames[month]} ${year}`;
        elements.calendarGrid.className = 'calendar-grid day-view';
        headerGrid.className = 'calendar-header-grid day-view';

        const div = document.createElement('div');
        div.textContent = dayNames[date.getDay()];
        headerGrid.appendChild(div);

        renderDayCell(year, month, date.getDate());
    } else if (view === 'work-week' || view === 'full-week') {
        elements.calendarGrid.className = `calendar-grid week-view ${view}`;
        headerGrid.className = `calendar-header-grid week-view ${view}`;

        // Find Monday
        const currentDay = date.getDay();
        const diff = date.getDate() - currentDay + (currentDay === 0 ? -6 : 1);
        const monday = new Date(date);
        monday.setDate(diff);

        const daysToShow = view === 'work-week' ? 5 : 7;

        // Update title to show range
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + (daysToShow - 1));
        elements.currentMonthDisplay.textContent = `${monday.getDate()} ${monthNames[monday.getMonth()]} - ${sunday.getDate()} ${monthNames[sunday.getMonth()]} ${year}`;

        for (let i = 0; i < daysToShow; i++) {
            const current = new Date(monday);
            current.setDate(monday.getDate() + i);

            const div = document.createElement('div');
            div.textContent = dayNames[current.getDay()].substring(0, 3);
            headerGrid.appendChild(div);

            renderDayCell(current.getFullYear(), current.getMonth(), current.getDate());
        }
    } else if (view === 'agenda') {
        elements.currentMonthDisplay.textContent = `${monthNames[month]} ${year}`;
        elements.calendarGrid.className = 'calendar-grid agenda-view';
        headerGrid.innerHTML = ''; // Hide standard header grid

        const daysInMonth = new Date(year, month + 1, 0).getDate();
        for (let d = 1; d <= daysInMonth; d++) {
            renderDayAgenda(year, month, d);
        }
    }
}

function renderDayAgenda(year, month, day) {
    const lang = elements.languageSelect.value.replace("_", "-");
    const dayActivities = getActivityForDay(year, month, day);
    if (dayActivities.length === 0) return;

    const dayGroup = document.createElement('div');
    dayGroup.className = 'agenda-day-group';

    const dateObj = new Date(year, month, day);
    const dayNamesShort = Array.from({length: 7}, (_, i) => {
        const name = new Intl.DateTimeFormat(lang, {weekday: 'short'}).format(new Date(2026, 3, 26 + i));
        return name.toUpperCase();
    });
    const monthNamesShort = Array.from({length: 12}, (_, i) => {
        const name = new Intl.DateTimeFormat(lang, {month: 'short'}).format(new Date(2026, i, 1));
        return name.toUpperCase();
    });

    const dateHtml = `
        <div class="agenda-date-col">
            <span class="agenda-day-num">${day}</span>
            <span class="agenda-day-name">${monthNamesShort[month]}, ${dayNamesShort[dateObj.getDay()]}</span>
        </div>
    `;

    const activitiesHtml = dayActivities.map(act => `
        <div class="agenda-activity-row" onclick="openDetails(${jsArg(act.oppId)})">
            <div class="agenda-dot-col">
                <span class="agenda-dot dot-${escapeHtml(act.type)}"></span>
            </div>
            <span class="agenda-time">${getTranslation('label_all_day')}</span>
            <span class="agenda-title">${escapeHtml(act.activity)}</span>
            <span class="agenda-opp-name">${escapeHtml(act.oppName)}</span>
        </div>
    `).join('');

    dayGroup.innerHTML = `
        ${dateHtml}
        <div class="agenda-activities-list">
            ${activitiesHtml}
        </div>
    `;

    elements.calendarGrid.appendChild(dayGroup);
}

function renderDayCell(year, month, day) {
    const dayCell = document.createElement('div');
    dayCell.className = 'calendar-day';
    const today = new Date();
    if (day === today.getDate() && month === today.getMonth() && year === today.getFullYear()) {
        dayCell.classList.add('today');
    }

    dayCell.innerHTML = `<span class="day-number">${day}</span><div class="calendar-events"></div>`;
    const eventContainer = dayCell.querySelector('.calendar-events');

    const dayActivities = getActivityForDay(year, month, day);
    dayActivities.forEach(act => {
        const evBtn = document.createElement('div');
        evBtn.className = `calendar-event event-${act.type}`;
        evBtn.textContent = `${act.type.toUpperCase()}: ${act.activity}`;
        evBtn.title = `${act.oppName}\n${act.activity}\n${act.responsible}`;
        evBtn.onclick = (e) => {
            e.stopPropagation();
            openDetails(act.oppId);
        };
        eventContainer.appendChild(evBtn);
    });

    elements.calendarGrid.appendChild(dayCell);
}

function getActivityForDay(year, month, day) {
    const activities = [];
    const targetDate = new Date(year, month, day);
    targetDate.setHours(0, 0, 0, 0);
    const targetDateStr = targetDate.toISOString().split('T')[0];

    for (const oppId in currentConfig.materials) {
        const opp = currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
        const name = opp ? opp['Opportunity Name'] : 'Oportunidad Desconocida';
        const mat = currentConfig.materials[oppId];

        const checkMatch = (act, type) => {
            const deadline = parseLocalDate(act.date);
            if (!deadline) return;
            const start = parseLocalDate(act.startDate) || deadline;

            if (targetDate >= start && targetDate <= deadline) {
                activities.push({
                    ...act,
                    oppId,
                    oppName: name,
                    type
                });
            }
        };

        if (mat.pocs) {
            mat.pocs.forEach(poc => {
                if (poc.activities) {
                    poc.activities.forEach(act => checkMatch(act, 'poc'));
                }
                if (poc.timeline) {
                    poc.timeline.forEach(m => checkMatch(m, 'poc'));
                }
            });
        }
        if (mat.rfp && mat.rfp.activities) {
            mat.rfp.activities.forEach(act => checkMatch(act, 'rfp'));
        }
        if (mat.demo && mat.demo.activities) {
            mat.demo.activities.forEach(act => checkMatch(act, 'demo'));
        }
    }

    // Add Attack Plan Activities
    for (const [accountId, account] of Object.entries(currentConfig.accounts)) {
        if (account.attackPlan && account.attackPlan.activities) {
            const accName = currentConfig.opportunities.find(o => o['Account ID'] === accountId)?.['Account Name'] || accountId;
            account.attackPlan.activities.forEach(act => {
                const deadline = new Date(act.date);
                deadline.setHours(0, 0, 0, 0);
                const start = act.startDate ? new Date(act.startDate) : deadline;
                start.setHours(0, 0, 0, 0);

                if (targetDate >= start && targetDate <= deadline) {
                    activities.push({
                        activity: act.name,
                        responsible: 'Account Plan',
                        comments: act.comments,
                        type: 'attack',
                        oppName: accName,
                        oppId: accountId
                    });
                }
            });
        }
    }

    return activities;
}

// --- Account Attack Plan Management ---
let activeAccountId = null;
let currentAttackPlanData = { licenses: [], activities: [], strategy: '' };

window.openAttackPlan = (accountId) => { console.log("Abriendo Plan de Ataque", accountId);
    flushAutosaves();
    activeAccountId = accountId;
    const account = currentConfig.accounts[accountId] || {};
    const accountName = currentConfig.opportunities.find(o => o['Account ID'] === accountId)?.['Account Name'] || accountId;

    elements.attackPlanModalTitle.textContent = `${getTranslation('title_attack_plan') || 'Plan de Ataque'}: ${accountName}`;

    // Load existing data or initialize
    currentAttackPlanData = account.attackPlan ? JSON.parse(JSON.stringify(account.attackPlan)) : {
        licenses: [],
        activities: [],
        strategy: '',
        currentOwner: ''
    };

    // Default Owner logic
    if (elements.attackPlanOwner) {
        if (currentAttackPlanData.currentOwner) {
            elements.attackPlanOwner.value = currentAttackPlanData.currentOwner;
        } else {
            // Find most recent opportunity
            const accountOpps = currentConfig.opportunities
                .filter(o => o['Account ID'] === accountId)
                .sort((a, b) => {
                    const dateA = parseCustomDate(a['Close Date']) || new Date(0);
                    const dateB = parseCustomDate(b['Close Date']) || new Date(0);
                    return dateB - dateA;
                });

            if (accountOpps.length > 0) {
                elements.attackPlanOwner.value = accountOpps[0]['Opportunity Owner'] || '';
            } else {
                elements.attackPlanOwner.value = '';
            }
        }
    }

    elements.attackPlanStrategy.value = currentAttackPlanData.strategy || '';

    renderAttackPlanLicenses();
    renderAttackPlanResources();
    renderAttackPlanActivities();
    renderAttackTimelineChart();
    elements.attackPlanStrategy.value = currentAttackPlanData.strategy || '';

    applyLanguage(elements.languageSelect.value);
    elements.attackPlanModal.classList.remove('hidden');
};

function getAppLocale() {
    const lang = elements.languageSelect?.value || 'es_MX';
    const mapping = { 'es_MX': 'es-MX', 'pt_BR': 'pt-BR', 'en_US': 'en-US' };
    return mapping[lang] || 'es-MX';
}

function renderAttackPlanLicenses() {
    elements.attackPlanLicensesContainer.innerHTML = '';
    const locale = getAppLocale();
    const thousandStr = getTranslation('unit_thousand') || 'Mil';
    const millionStr = getTranslation('unit_million') || 'Millones';
    const licNamePlaceholder = getTranslation('placeholder_license_name') || 'Nombre de Licencia';
    const volPlaceholder = getTranslation('placeholder_volume') || 'Volumen';
    const conPlaceholder = getTranslation('placeholder_consumo') || 'Consumo';

    currentAttackPlanData.licenses.forEach((lic, idx) => {
        const n = parseFloat(lic.volume) || 0;
        const legend = (n > 0 && n < 1)
            ? `${(n * 1000).toLocaleString(locale, { maximumFractionDigits: 3 })} ${thousandStr}`
            : `${n.toLocaleString(locale, { maximumFractionDigits: 3 })} ${millionStr}`;

        const c = parseFloat(lic.consumo) || 0;
        const legendC = (c > 0 && c < 1)
            ? `${(c * 1000).toLocaleString(locale, { maximumFractionDigits: 3 })} ${thousandStr}`
            : `${c.toLocaleString(locale, { maximumFractionDigits: 3 })} ${millionStr}`;


        const div = document.createElement('div');
        div.className = 'list-item-row';
        div.innerHTML = `
            <input type="text" placeholder="${licNamePlaceholder}" value="${escapeHtml(lic.name)}" onchange="updateAttackLicense(${idx}, 'name', this.value)" style="flex: 2;">
            
            <div style="display: flex; flex-direction: column; gap: 2px; flex: 1.5;">
                <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <input type="number" step="any" placeholder="${volPlaceholder}" value="${escapeHtml(lic.volume)}" 
                        oninput="updateAttackLicense(${idx}, 'volume', this.value); const val = parseFloat(this.value) || 0; const loc = getAppLocale(); document.getElementById('vol-legend-${idx}').textContent = (val > 0 && val < 1) ? (val * 1000).toLocaleString(loc, { maximumFractionDigits: 3 }) + ' ${thousandStr}' : val.toLocaleString(loc, { maximumFractionDigits: 3 }) + ' ${millionStr}';" 
                        style="max-width: 100px; flex: 1;">
                    <span id="vol-legend-${idx}" class="sub-text" style="font-weight: 600; color: var(--text-primary); font-size: 0.75rem; white-space: nowrap;">${legend}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <input type="number" step="any" placeholder="${conPlaceholder}" value="${escapeHtml(lic.consumo)}" 
                        oninput="updateAttackLicense(${idx}, 'consumo', this.value); const val = parseFloat(this.value) || 0; const loc = getAppLocale(); document.getElementById('con-legend-${idx}').textContent = (val > 0 && val < 1) ? (val * 1000).toLocaleString(loc, { maximumFractionDigits: 3 }) + ' ${thousandStr}' : val.toLocaleString(loc, { maximumFractionDigits: 3 }) + ' ${millionStr}';" 
                        style="max-width: 100px; flex: 1;">
                    <span id="con-legend-${idx}" class="sub-text" style="font-weight: 600; color: var(--brand-orange); font-size: 0.75rem; white-space: nowrap;">${legendC}</span>
                </div>
            </div>

            <button class="remove-item-btn" onclick="removeAttackLicense(${idx})">&times;</button>
        `;
        elements.attackPlanLicensesContainer.appendChild(div);
    });
}

window.updateAttackLicense = (idx, field, val) => {
    currentAttackPlanData.licenses[idx][field] = val;
};

window.removeAttackLicense = (idx) => {
    currentAttackPlanData.licenses.splice(idx, 1);
    renderAttackPlanLicenses();
};

elements.addAttackLicenseBtn.onclick = () => {
    currentAttackPlanData.licenses.push({ name: '', volume: '', consumo: '' });
    renderAttackPlanLicenses();
};

// --- Attack plan resources (OneDrive / SharePoint links) ---
const RESOURCE_KIND_BY_CODE = { w: 'word', x: 'excel', p: 'powerpoint', b: 'pdf', f: 'folder', o: 'onenote', v: 'video', i: 'image', u: 'file' };
const RESOURCE_KIND_BY_EXT = {
    doc: 'word', docx: 'word', xls: 'excel', xlsx: 'excel', xlsm: 'excel', csv: 'excel', ppt: 'powerpoint', pptx: 'powerpoint',
    pdf: 'pdf', one: 'onenote', mp4: 'video', mov: 'video', png: 'image', jpg: 'image', jpeg: 'image', zip: 'file'
};
const RESOURCE_ICONS = {
    word: 'fa-file-word', excel: 'fa-file-excel', powerpoint: 'fa-file-powerpoint', pdf: 'fa-file-pdf', folder: 'fa-folder',
    onenote: 'fa-book', video: 'fa-file-video', image: 'fa-file-image', file: 'fa-file', link: 'fa-link'
};

const isHttpsUrl = (value) => {
    try { return new URL(value).protocol === 'https:'; } catch (e) { return false; }
};

// Best-effort name and kind from a OneDrive/SharePoint link, e.g. .../:x:/r/personal/.../Plan%20Q1.xlsx?d=...
function describeResourceUrl(value) {
    let url;
    try { url = new URL(value); } catch (e) { return { title: '', kind: 'link' }; }
    // SharePoint "/:x:/r/..." links carry the real path; "/:x:/g/<token>" and 1drv.ms "/x/s!<token>" only a type code
    const code = (url.pathname.match(/^\/:([a-z]):\//i) || (url.hostname === '1drv.ms' && url.pathname.match(/^\/([a-z])\//i)) || [])[1];
    const realPath = /^\/:[a-z]:\/r\//i.test(url.pathname) || !code;
    const params = url.searchParams;
    const fromParam = params.get('file') || params.get('id') || '';
    const segments = url.pathname.split('/').filter(Boolean);
    let name = '';
    for (const candidate of [fromParam.split('/').pop(), segments[segments.length - 1]]) {
        if (!candidate) continue;
        let decoded = candidate;
        try { decoded = decodeURIComponent(candidate); } catch (e) { /* keep raw */ }
        if (/\.[a-z0-9]{2,5}$/i.test(decoded) || (realPath && code && code.toLowerCase() === 'f')) { name = decoded; break; }
    }
    const ext = (name.match(/\.([a-z0-9]{2,5})$/i) || [])[1];
    const kind = (code && RESOURCE_KIND_BY_CODE[code.toLowerCase()]) || (ext && RESOURCE_KIND_BY_EXT[ext.toLowerCase()]) || 'link';
    return { title: name.replace(/\.[a-z0-9]{2,5}$/i, ''), kind };
}

function renderAttackPlanResources() {
    const container = document.getElementById('attack-plan-resources-container');
    if (!container) return;
    const resources = currentAttackPlanData.resources || (currentAttackPlanData.resources = []);
    if (!resources.length) {
        container.innerHTML = `<p class="sub-text attack-resources-empty">${getTranslation('msg_no_resources')}</p>`;
        return;
    }
    container.innerHTML = resources.map((res, idx) => {
        const kind = res.kind || describeResourceUrl(res.url).kind;
        const valid = isHttpsUrl(res.url);
        return `
        <div class="attack-resource-row" data-idx="${idx}">
            <i class="fas ${RESOURCE_ICONS[kind] || RESOURCE_ICONS.link} attack-resource-icon" aria-hidden="true"></i>
            <input type="text" class="activity-input attack-resource-title" value="${escapeHtml(res.title)}" placeholder="${escapeHtml(getTranslation('placeholder_resource_name'))}"
                onchange="updateAttackResource(${idx}, 'title', this.value)">
            <input type="url" class="activity-input attack-resource-url${res.url && !valid ? ' invalid' : ''}" value="${escapeHtml(res.url)}" placeholder="https://..." spellcheck="false"
                onchange="updateAttackResource(${idx}, 'url', this.value)">
            <button type="button" class="secondary-btn small" onclick="openAttackResource(${idx})" ${valid ? '' : 'disabled'}>${getTranslation('btn_open_link')}</button>
            <button type="button" class="order-btn" onclick="moveAttackResource(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="${getTranslation('btn_up')}">▲</button>
            <button type="button" class="order-btn" onclick="moveAttackResource(${idx}, 1)" ${idx === resources.length - 1 ? 'disabled' : ''} title="${getTranslation('btn_down')}">▼</button>
            <button type="button" class="remove-item-btn" onclick="removeAttackResource(${idx})" title="${getTranslation('btn_delete')}">&times;</button>
        </div>`;
    }).join('');
}

function addAttackResource(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!isHttpsUrl(url)) {
        showToast(getTranslation('err_resource_url'), 'error');
        return false;
    }
    const resources = currentAttackPlanData.resources || (currentAttackPlanData.resources = []);
    if (resources.some(r => r.url === url)) {
        showToast(getTranslation('msg_resource_exists'));
        return false;
    }
    const { title, kind } = describeResourceUrl(url);
    resources.push({ title, url, kind, addedAt: new Date().toISOString() });
    renderAttackPlanResources();
    // Focus the name so it can be fixed right away when the link didn't carry one
    const rows = document.querySelectorAll('#attack-plan-resources-container .attack-resource-title');
    const last = rows[rows.length - 1];
    if (last && !title) last.focus();
    return true;
}

window.updateAttackResource = (idx, field, value) => {
    const res = currentAttackPlanData.resources && currentAttackPlanData.resources[idx];
    if (!res) return;
    res[field] = value.trim();
    if (field === 'url') {
        const info = describeResourceUrl(res.url);
        res.kind = info.kind;
        if (!res.title) res.title = info.title;
        renderAttackPlanResources();
    }
};

window.openAttackResource = (idx) => {
    const res = currentAttackPlanData.resources && currentAttackPlanData.resources[idx];
    if (res && isHttpsUrl(res.url)) window.electronAPI.openExternalUrl(res.url);
};

window.moveAttackResource = (idx, direction) => {
    const list = currentAttackPlanData.resources || [];
    const target = idx + direction;
    if (target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    renderAttackPlanResources();
};

window.removeAttackResource = (idx) => {
    const list = currentAttackPlanData.resources || [];
    const [removed] = list.splice(idx, 1);
    renderAttackPlanResources();
    if (removed) {
        showUndoToast(getTranslation('toast_resource_removed'), () => {
            list.splice(idx, 0, removed);
            renderAttackPlanResources();
            return persistAttackPlan();
        });
    }
};

(() => {
    const input = document.getElementById('attack-resource-new-url');
    const btn = document.getElementById('add-attack-resource-btn');
    if (!input || !btn) return;
    const submit = () => { if (addAttackResource(input.value)) input.value = ''; };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    // Links dragged from the browser or the OneDrive web UI
    const section = input.closest('.poc-form-section');
    section.addEventListener('dragover', (e) => {
        if ([...e.dataTransfer.types].some(t => t === 'text/uri-list' || t === 'text/plain')) e.preventDefault();
    });
    section.addEventListener('drop', (e) => {
        const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
        const url = (text || '').split(/\r?\n/).find(l => l && !l.startsWith('#'));
        if (!url) return;
        e.preventDefault();
        if (addAttackResource(url)) persistAttackPlan();
    });
})();

// --- Módulo de Actividades (Attack Plan / Timeline) ---
function renderAttackPlanActivities() {
    elements.attackPlanActivitiesBody.innerHTML = '';
    currentAttackPlanData.activities.forEach((act, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><input type="text" class="activity-input" value="${escapeHtml(act.name)}" onchange="updateAttackActivity(${idx}, 'name', this.value)" placeholder="${getTranslation('placeholder_milestone_activity')}"></td>
            <td><input type="date" class="activity-input" value="${escapeHtml(act.startDate || act.date)}" onchange="updateAttackActivity(${idx}, 'startDate', this.value)"></td>
            <td><input type="date" class="activity-input" value="${escapeHtml(act.endDate)}" onchange="updateAttackActivity(${idx}, 'endDate', this.value)"></td>
            <td><textarea class="activity-input" onchange="updateAttackActivity(${idx}, 'comments', this.value)" placeholder="${getTranslation('placeholder_comments')}">${escapeHtml(act.comments)}</textarea></td>
            <td style="white-space: nowrap;">
                <button class="order-btn" onclick="moveAttackActivity(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="${getTranslation('btn_up')}">▲</button>
                <button class="order-btn" onclick="moveAttackActivity(${idx}, 1)" ${idx === currentAttackPlanData.activities.length - 1 ? 'disabled' : ''} title="${getTranslation('btn_down')}">▼</button>
                <button class="add-item-btn-inline" onclick="insertAttackActivity(${idx})" title="${getTranslation('title_insert_above')}">+</button>
                <button class="remove-item-btn" onclick="removeAttackActivity(${idx})" title="${getTranslation('btn_delete')}">&times;</button>
            </td>
        `;
        elements.attackPlanActivitiesBody.appendChild(tr);
    });
}

window.moveAttackActivity = (idx, direction) => {
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= currentAttackPlanData.activities.length) return;

    // Swap
    const temp = currentAttackPlanData.activities[idx];
    currentAttackPlanData.activities[idx] = currentAttackPlanData.activities[newIdx];
    currentAttackPlanData.activities[newIdx] = temp;

    renderAttackPlanActivities();
    renderAttackTimelineChart();
};

// Two views of the attack plan schedule: the milestone timeline and a Gantt chart
const TIMELINE_MODE_KEY = 'attackTimelineMode';
const getTimelineMode = () => {
    try { return localStorage.getItem(TIMELINE_MODE_KEY) === 'gantt' ? 'gantt' : 'timeline'; } catch (e) { return 'timeline'; }
};

document.querySelectorAll('[data-timeline-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
        try { localStorage.setItem(TIMELINE_MODE_KEY, btn.dataset.timelineMode); } catch (e) { /* keep default */ }
        renderAttackTimelineChart();
    });
});

function renderAttackTimelineChart() {
    if (!elements.attackPlanTimelineChart) return;
    const mode = getTimelineMode();
    document.querySelectorAll('[data-timeline-mode]').forEach(btn => {
        const active = btn.dataset.timelineMode === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active);
    });
    elements.attackPlanTimelineChart.classList.toggle('gantt-mode', mode === 'gantt');
    if (mode === 'gantt') {
        renderAttackGanttChart();
        return;
    }
    elements.attackPlanTimelineChart.innerHTML = '';

    const activities = currentAttackPlanData.activities.filter(a => a.startDate);
    if (activities.length === 0) {
        elements.attackPlanTimelineChart.innerHTML = `<p class="sub-text">${getTranslation('msg_define_start_date') || 'Define al menos una fecha de inicio para ver el timeline.'}</p>`;
        return;
    }

    // Add central axis
    const axis = document.createElement('div');
    axis.className = 'timeline-axis';
    elements.attackPlanTimelineChart.appendChild(axis);

    // Sort by start date
    activities.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));

    const minDate = new Date(Math.min(...activities.map(a => new Date(a.startDate))));
    const maxDate = new Date(Math.max(...activities.map(a => new Date(a.endDate || a.startDate))));

    // Add small buffer to dates for better visualization
    const buffer = (maxDate - minDate) * 0.1 || 86400000; // 10% buffer or 1 day
    const chartStart = new Date(minDate.getTime() - buffer);
    const chartEnd = new Date(maxDate.getTime() + buffer);
    const totalDuration = chartEnd - chartStart;

    activities.forEach((act, idx) => {
        const start = new Date(act.startDate);
        const position = ((start - chartStart) / totalDuration) * 100;

        const verticalLevels = ['milestone-top-far', 'milestone-bottom-near', 'milestone-top-near', 'milestone-bottom-far'];
        const milestoneClass = verticalLevels[idx % 4];

        const milestone = document.createElement('div');
        milestone.className = `timeline-milestone ${milestoneClass}`;
        milestone.style.left = `${Math.min(Math.max(position, 5), 95)}%`;

        const safeDate = (ds) => ds ? new Date(ds.replace(/-/g, '/')).toLocaleDateString() : '';
        const startDateStr = safeDate(act.startDate);
        const endDateStr = safeDate(act.endDate);

        const displayDate = (act.endDate && act.startDate !== act.endDate)
            ? `${startDateStr} - ${endDateStr}`
            : startDateStr;

        milestone.innerHTML = `
            <div class="milestone-content">
                <div class="milestone-date">${escapeHtml(displayDate)}</div>
                <h5>${escapeHtml(act.name || getTranslation('placeholder_milestone_short'))}</h5>
                <div class="milestone-desc">${escapeHtml(act.comments)}</div>
            </div>
            <div class="milestone-dot" title="${escapeHtml(`${act.name}: ${startDateStr}${endDateStr ? ' al ' + endDateStr : ''}`)}"></div>
        `;

        elements.attackPlanTimelineChart.appendChild(milestone);
    });
}

// Gantt: one row per activity in the plan's order (▲▼ in the table reorders it)
function renderAttackGanttChart() {
    const container = elements.attackPlanTimelineChart;
    container.innerHTML = '';
    const rows = currentAttackPlanData.activities
        .map((act, idx) => {
            const start = parseLocalDate(act.startDate || act.date);
            let end = parseLocalDate(act.endDate);
            if (!start) return null;
            const milestone = !end || end <= start;
            if (milestone) end = start;
            return { act, idx, start, end, milestone };
        })
        .filter(Boolean);
    if (!rows.length) {
        container.innerHTML = `<p class="sub-text">${getTranslation('msg_define_start_date') || 'Define al menos una fecha de inicio para ver el timeline.'}</p>`;
        return;
    }

    const minStart = new Date(Math.min(...rows.map(r => r.start)));
    const maxEnd = new Date(Math.max(...rows.map(r => r.end)));
    const spanDays = Math.max(1, Math.round((maxEnd - minStart) / DAY_MS) + 1);
    const pad = Math.max(1, Math.round(spanDays * 0.03));
    const chartStart = new Date(minStart.getFullYear(), minStart.getMonth(), minStart.getDate() - pad);
    const chartEnd = new Date(maxEnd.getFullYear(), maxEnd.getMonth(), maxEnd.getDate() + 1 + pad);
    const total = chartEnd - chartStart;
    const pct = (d) => ((d - chartStart) / total) * 100;
    const locale = getAppLocale();
    const fmtDay = (d) => d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });

    // Scale ticks: weeks for short plans, months, or quarters for long ones
    const ticks = [];
    const totalDays = total / DAY_MS;
    if (totalDays <= 60) {
        const t = new Date(chartStart);
        t.setDate(t.getDate() + ((8 - t.getDay()) % 7)); // next Monday
        for (; t < chartEnd; t.setDate(t.getDate() + 7)) ticks.push({ at: new Date(t), label: t.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) });
    } else {
        const step = totalDays > 550 ? 3 : 1;
        const t = new Date(chartStart.getFullYear(), chartStart.getMonth() + 1, 1);
        if (step === 3) t.setMonth(Math.ceil(t.getMonth() / 3) * 3);
        for (; t < chartEnd; t.setMonth(t.getMonth() + step)) {
            ticks.push({ at: new Date(t), label: t.toLocaleDateString(locale, step === 3 || t.getMonth() === 0 ? { month: 'short', year: 'numeric' } : { month: 'short' }) });
        }
    }

    const today = startOfDay(new Date());
    const showToday = today >= chartStart && today < chartEnd;
    const grid = ticks.map(t => `<span class="gantt-gridline" style="left:${pct(t.at)}%"></span>`).join('')
        + (showToday ? `<span class="gantt-today" style="left:${pct(today)}%"></span>` : '');

    const gantt = document.createElement('div');
    gantt.className = 'gantt';
    gantt.innerHTML = `
        <div class="gantt-row gantt-scale-row">
            <div class="gantt-label"></div>
            <div class="gantt-track gantt-scale">
                ${ticks.map(t => `<span class="gantt-tick" style="left:${pct(t.at)}%">${escapeHtml(t.label)}</span>`).join('')}
                ${showToday ? `<span class="gantt-today-label" style="left:${pct(today)}%">${escapeHtml(getTranslation('label_today'))}</span>` : ''}
            </div>
        </div>
        ${rows.map(r => {
            const left = pct(r.start);
            const width = Math.max(pct(new Date(r.end.getTime() + DAY_MS)) - left, 0.6);
            const name = r.act.name || getTranslation('placeholder_milestone_short');
            const mark = r.milestone
                ? `<span class="gantt-milestone" style="left:${pct(new Date(r.start.getTime() + DAY_MS / 2))}%"></span>`
                : `<span class="gantt-bar${r.end < today ? ' past' : ''}" style="left:${left}%;width:${width}%"></span>`;
            return `
            <div class="gantt-row" data-idx="${r.idx}" tabindex="0">
                <div class="gantt-label" title="${escapeHtml(name)}">${escapeHtml(name)}</div>
                <div class="gantt-track">${grid}${mark}</div>
            </div>`;
        }).join('')}
    `;
    container.appendChild(gantt);

    gantt.querySelectorAll('.gantt-row[data-idx]').forEach(rowEl => {
        const r = rows.find(x => String(x.idx) === rowEl.dataset.idx);
        const days = Math.round((r.end - r.start) / DAY_MS) + 1;
        const detail = r.milestone
            ? fmtDay(r.start)
            : `${fmtDay(r.start)} – ${fmtDay(r.end)} · ${getTranslation('label_days_count', { count: days })}`;
        const name = r.act.name || getTranslation('placeholder_milestone_short');
        attachChartTooltip(rowEl, r.act.comments ? `${name} — ${r.act.comments}` : name, detail);
        rowEl.setAttribute('aria-label', `${name}: ${detail}`);
        // Jump to the activity in the table above
        rowEl.addEventListener('click', () => {
            const tr = elements.attackPlanActivitiesBody.querySelectorAll('tr')[r.idx];
            if (!tr) return;
            tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const input = tr.querySelector('input');
            if (input) input.focus({ preventScroll: true });
            tr.classList.add('history-target');
            setTimeout(() => tr.classList.remove('history-target'), 2000);
        });
        rowEl.addEventListener('keydown', e => { if (e.key === 'Enter') rowEl.click(); });
    });
}

window.updateAttackActivity = (idx, field, val) => {
    currentAttackPlanData.activities[idx][field] = val;
    renderAttackTimelineChart();
};

window.removeAttackActivity = (idx) => {
    currentAttackPlanData.activities.splice(idx, 1);
    renderAttackPlanActivities();
    renderAttackTimelineChart();
};

window.insertAttackActivity = (idx) => {
    currentAttackPlanData.activities.splice(idx, 0, { name: '', startDate: '', endDate: '', comments: '' });
    renderAttackPlanActivities();
    renderAttackTimelineChart();
};

elements.addAttackActivityBtn.onclick = () => {
    currentAttackPlanData.activities.push({ name: '', startDate: '', endDate: '', comments: '' });
    renderAttackPlanActivities();
    renderAttackTimelineChart();
};

function persistAttackPlan() {
    if (!activeAccountId) return;

    if (!currentConfig.accounts[activeAccountId]) {
        currentConfig.accounts[activeAccountId] = { category: '', lastUpdated: new Date().toISOString() };
    }

    currentAttackPlanData.strategy = elements.attackPlanStrategy.value;
    currentAttackPlanData.currentOwner = elements.attackPlanOwner.value;
    currentConfig.accounts[activeAccountId].attackPlan = currentAttackPlanData;

    return window.electronAPI.saveFile(currentConfig.directory, 'accounts.json', currentConfig.accounts);
}

elements.resetAttackPlanBtn.onclick = async () => {
    if (!activeAccountId) return;

    if (confirm(getTranslation('confirm_delete_attack_plan'))) {
        if (autosaves.attackPlan) autosaves.attackPlan.cancel(); // a pending save would recreate the plan
        if (currentConfig.accounts[activeAccountId]) {
            delete currentConfig.accounts[activeAccountId].attackPlan;
            await window.electronAPI.saveFile(currentConfig.directory, 'accounts.json', currentConfig.accounts);
            showToast(getTranslation('toast_attack_plan_deleted'));
            elements.attackPlanModal.classList.add('hidden');
            renderOpportunities();
            // If we are in the attack plans view, refresh it
            if (document.getElementById('accounts-with-plan-view').classList.contains('active')) {
                renderAccountsWithPlan();
            }
        }
    }
};

elements.closeAttackPlanModalBtn.onclick = async () => {
    elements.attackPlanModal.classList.add('hidden');
    await flushAutosaves('attackPlan');
    renderAccountsWithPlan(); // plan may have changed its group
    renderOpportunities();
};

// --- Account Contacts Management ---
let currentContactsData = [];

window.openAccountContacts = (accountId) => { console.log("Abriendo Contactos", accountId);
    flushAutosaves();
    activeAccountId = accountId;
    const account = currentConfig.accounts[accountId] || {};
    const accountName = currentConfig.opportunities.find(o => o['Account ID'] === accountId)?.['Account Name'] || accountId;

    elements.accountContactsModalTitle.textContent = getTranslation('title_contacts_for', { name: accountName });

    // Load existing data or initialize
    currentContactsData = account.contacts ? JSON.parse(JSON.stringify(account.contacts)) : [];

    renderAccountContacts();
    elements.accountContactsModal.classList.remove('hidden');
};

function renderAccountContacts() {
    elements.accountContactsBody.innerHTML = '';
    currentContactsData.forEach((contact, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><input type="text" class="activity-input" value="${escapeHtml(contact.name)}" onchange="updateAccountContact(${idx}, 'name', this.value)" placeholder="${getTranslation('placeholder_name')}"></td>
            <td><input type="text" class="activity-input" value="${escapeHtml(contact.position)}" onchange="updateAccountContact(${idx}, 'position', this.value)" placeholder="${getTranslation('label_contact_pos')}"></td>
            <td><input type="email" class="activity-input" value="${escapeHtml(contact.email)}" onchange="updateAccountContact(${idx}, 'email', this.value)" placeholder="Email"></td>
            <td><input type="text" class="activity-input" value="${escapeHtml(contact.phone)}" onchange="updateAccountContact(${idx}, 'phone', this.value)" placeholder="${getTranslation('label_contact_phone')}"></td>
            <td>
                <select class="activity-input" onchange="updateAccountContact(${idx}, 'influence', this.value)">
                    <option value="Bajo" ${contact.influence === 'Bajo' ? 'selected' : ''}>${getTranslation('label_influence_low')}</option>
                    <option value="Medio" ${contact.influence === 'Medio' ? 'selected' : ''}>${getTranslation('label_influence_medium')}</option>
                    <option value="Alto" ${contact.influence === 'Alto' ? 'selected' : ''}>${getTranslation('label_influence_high')}</option>
                    <option value="Crítico" ${contact.influence === 'Crítico' ? 'selected' : ''}>${getTranslation('label_influence_critical')}</option>
                </select>
            </td>
            <td><textarea class="activity-input" onchange="updateAccountContact(${idx}, 'notes', this.value)" placeholder="${getTranslation('placeholder_notes')}">${escapeHtml(contact.notes)}</textarea></td>
            <td><button class="remove-item-btn" onclick="removeAccountContact(${idx})">&times;</button></td>
        `;
        elements.accountContactsBody.appendChild(tr);
    });
}

window.updateAccountContact = (idx, field, val) => {
    currentContactsData[idx][field] = val;
};

window.removeAccountContact = (idx) => {
    currentContactsData.splice(idx, 1);
    renderAccountContacts();
};

elements.addAccountContactBtn.onclick = () => {
    currentContactsData.push({ name: '', position: '', email: '', phone: '', influence: 'Medio', notes: '' });
    renderAccountContacts();
};

function persistAccountContacts() {
    if (!activeAccountId) return;

    if (!currentConfig.accounts[activeAccountId]) {
        currentConfig.accounts[activeAccountId] = { category: '', lastUpdated: new Date().toISOString() };
    }

    currentConfig.accounts[activeAccountId].contacts = currentContactsData;

    return window.electronAPI.saveFile(currentConfig.directory, 'accounts.json', currentConfig.accounts);
}

elements.closeAccountContactsModalBtn.onclick = () => {
    flushAutosaves('accountContacts');
    elements.accountContactsModal.classList.add('hidden');
};

function renderGlobalContacts() {
    elements.globalContactsBody.innerHTML = '';
    const query = elements.globalContactsSearchInput.value.toLowerCase().trim();

    let allContacts = [];
    for (const [accountId, account] of Object.entries(currentConfig.accounts)) {
        if (account.contacts && account.contacts.length > 0) {
            const accountName = currentConfig.opportunities.find(o => o['Account ID'] === accountId)?.['Account Name'] || accountId;
            account.contacts.forEach(contact => {
                allContacts.push({ ...contact, accountId, accountName });
            });
        }
    }

    // Filter
    if (query) {
        allContacts = allContacts.filter(c =>
            (c.name || '').toLowerCase().includes(query) ||
            (c.position || '').toLowerCase().includes(query) ||
            (c.email || '').toLowerCase().includes(query) ||
            (c.accountName || '').toLowerCase().includes(query)
        );
    }

    allContacts.forEach(contact => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${escapeHtml(contact.name)}</td>
            <td>${escapeHtml(contact.position)}</td>
            <td>${escapeHtml(contact.email)}</td>
            <td>${escapeHtml(contact.phone)}</td>
            <td><span class="badge badge-${escapeHtml((contact.influence || 'Medio').toLowerCase())}">${getTranslation('label_influence_' + (contact.influence || 'Medium').toLowerCase())}</span></td>
            <td><strong>${escapeHtml(contact.accountName)}</strong></td>
            <td>${escapeHtml(contact.notes)}</td>
        `;
        elements.globalContactsBody.appendChild(tr);
    });

    if (allContacts.length === 0) {
        elements.globalContactsBody.innerHTML = `<tr><td colspan="100" class="empty-state">${getTranslation(query ? 'msg_no_matches' : 'msg_no_contacts_yet')}</td></tr>`;
    }
}

elements.globalContactsSearchInput.addEventListener('input', renderGlobalContacts);

function renderAccountsWithPlan() {
    elements.accountsWithPlanList.innerHTML = '';

    const accountsWithPlan = Object.entries(currentConfig.accounts).filter(([id, acc]) => acc.attackPlan);

    if (accountsWithPlan.length === 0) {
        elements.accountsWithPlanList.innerHTML = `<p class="sub-text">${getTranslation('msg_no_attack_plans')}</p>`;
        return;
    }

    // Populate GroupBy Select if empty (vibrates with data structure)
    if (elements.accountsGroupBySelect.options.length <= 1) {
        const groupByFields = currentConfig.dataStructure.filter(s => s.groupBy);
        groupByFields.forEach(f => {
            const opt = document.createElement('option');
            opt.value = f.header;
            opt.textContent = f.header;
            elements.accountsGroupBySelect.appendChild(opt);
        });
    }

    const groupBy = elements.accountsGroupBySelect.value;

    if (groupBy === 'none') {
        elements.accountsWithPlanList.style.display = 'grid';
        elements.accountsWithPlanList.innerHTML = '';
        accountsWithPlan.forEach(([accountId, account]) => {
            const card = createAccountPlanCard(accountId, account);
            elements.accountsWithPlanList.appendChild(card);
        });
    } else {
        elements.accountsWithPlanList.style.display = 'block';
        elements.accountsWithPlanList.innerHTML = '';

        const groups = {};
        accountsWithPlan.forEach(([accountId, account]) => {
            const opp = currentConfig.opportunities.find(o => o['Account ID'] === accountId);
            let groupValue = getTranslation('label_unassigned');

            // Prioritize attackPlan.currentOwner if grouping by "Opportunity Owner" or similar
            const isOwnerField = groupBy.toLowerCase().includes('owner');

            if (isOwnerField && account.attackPlan.currentOwner) {
                groupValue = account.attackPlan.currentOwner;
            } else {
                // Find all opportunities for this account
                const accountOpps = currentConfig.opportunities.filter(o => o['Account ID'] === accountId);
                if (accountOpps.length > 0) {
                    // Sort by Close Date to get the "actual" owner/value of the latest record
                    accountOpps.sort((a, b) => {
                        const dateA = parseCustomDate(a['Close Date']) || new Date(0);
                        const dateB = parseCustomDate(b['Close Date']) || new Date(0);
                        return dateB - dateA;
                    });
                    groupValue = accountOpps[0][groupBy] || getTranslation('label_unassigned');
                }
            }

            if (!groups[groupValue]) groups[groupValue] = [];
            groups[groupValue].push({ accountId, account });
        });

        Object.entries(groups).sort().forEach(([groupName, items]) => {
            const groupSection = document.createElement('div');
            groupSection.style.marginBottom = '2.5rem';
            groupSection.innerHTML = `
                <h3 style="margin-bottom: 1rem; border-bottom: 1px solid var(--glass-border); padding-bottom: 0.5rem; color: var(--brand-orange);">
                    📂 ${escapeHtml(groupName)} <span class="sub-text">(${items.length})</span>
                </h3>
                <div class="opp-groups-container" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1.5rem;">
                </div>
            `;
            const container = groupSection.querySelector('.opp-groups-container');
            items.forEach(({ accountId, account }) => {
                container.appendChild(createAccountPlanCard(accountId, account));
            });
            elements.accountsWithPlanList.appendChild(groupSection);
        });
    }
}

function createAccountPlanCard(accountId, account) {
    const accountName = currentConfig.opportunities.find(o => o['Account ID'] === accountId)?.['Account Name'] || accountId;
    const lastAct = account.attackPlan.activities && account.attackPlan.activities.length > 0 ?
        account.attackPlan.activities[account.attackPlan.activities.length - 1] : null;

    const card = document.createElement('div');
    card.className = 'card settings-card';
    card.style.margin = '0';
    card.style.height = 'auto';
    card.style.padding = '1.5rem';
    card.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem;">
            <h3 style="margin: 0; cursor: pointer; color: var(--brand-orange);" onclick="goToAccount(${jsArg(accountId)})" title="${getTranslation('title_view_account_opps')}">
                🏢 ${escapeHtml(accountName)}
            </h3>
            <button class="primary-btn small" onclick="openAttackPlan(${jsArg(accountId)})">${getTranslation('btn_view_plan')}</button>
        </div>
        <div class="sub-text" style="margin-bottom: 0.5rem;">
            <strong>${getTranslation('label_responsible')}</strong> ${escapeHtml(account.attackPlan.currentOwner || getTranslation('label_not_defined'))}
        </div>
        <div class="sub-text" style="margin-bottom: 1rem;">
            <strong>${getTranslation('label_strategy')}</strong> ${escapeHtml(account.attackPlan.strategy ? account.attackPlan.strategy.substring(0, 100) + '...' : getTranslation('label_no_strategy'))}
        </div>
        ${lastAct ? `
            <div style="font-size: 0.8rem; border-top: 1px solid var(--glass-border); padding-top: 0.5rem;">
                <strong>${getTranslation('label_last_next_activity')}</strong> ${escapeHtml(lastAct.name)} (${escapeHtml(lastAct.startDate || lastAct.date || getTranslation('label_no_date'))})
            </div>
        ` : ''}
    `;
    return card;
}

initUrlField('poc-url-acceptance');
initUrlField('poc-url-content');
initUrlField('rfp-url');
initUrlField('demo-url');


// Handover logic
async function renderHandoverTab(oppId) {
    const mat = currentConfig.materials[oppId] || {};
    elements.isReferenceCaseCheckbox.checked = !!mat.isReferenceCase;
    elements.referenceKeywords.value = mat.referenceKeywords || '';

    // Saved by the 'handover' autosave registered on the tab
    elements.isReferenceCaseCheckbox.onchange = (e) => {
        ensureMaterials(oppId).isReferenceCase = e.target.checked;
    };
    elements.referenceKeywords.oninput = (e) => {
        ensureMaterials(oppId).referenceKeywords = e.target.value;
    };
}

elements.generateHandoverDocBtn.onclick = async () => {
    // Logic to consolidate everything into a PDF/DOCX handover
    showToast(getTranslation('toast_generating_handover'));
    // Real implementation would gather assessment + poC success + demo notes
};

// Data Portability
elements.exportDataBtn.onclick = async () => {
    const data = {
        config: { ...currentConfig, opportunities: [] }, // Export everything but the raw CSV data (which is loaded from file)
        notes: currentConfig.notes,
        materials: currentConfig.materials,
        favorites: currentConfig.favorites,
        accounts: currentConfig.accounts,
        exportedAt: new Date().toISOString()
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LatinTool_Backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
};

// Restores notes, materials, favorites and accounts from a file made with "Export data".
// The current data is copied to .backups first, so an import can always be undone by hand.
const IMPORTABLE_DATASETS = { notes: 'notes.json', materials: 'materials.json', favorites: 'favorites.json', accounts: 'accounts.json' };

elements.importDataBtn.onclick = async () => {
    if (!currentConfig.directory) return;
    const result = await window.electronAPI.selectBackupFile();
    if (!result) return;

    const data = result.data;
    const datasets = data && typeof data === 'object'
        ? Object.keys(IMPORTABLE_DATASETS).filter(k => data[k] && typeof data[k] === 'object')
        : [];
    if (result.error || datasets.length === 0) {
        showToast(getTranslation('err_import_invalid'), 'error');
        return;
    }

    const exportedAt = data.exportedAt ? new Date(data.exportedAt).toLocaleString(getAppLocale()) : '?';
    if (!confirm(getTranslation('confirm_import_data', { date: exportedAt }))) return;

    await flushAutosaves();
    const backup = await window.electronAPI.createDailyBackup(currentConfig.directory, 'before-import');
    if (!backup.created) {
        showToast(getTranslation('err_import_backup_failed'), 'error');
        return;
    }

    for (const key of datasets) {
        const res = await window.electronAPI.saveFile(currentConfig.directory, IMPORTABLE_DATASETS[key], data[key]);
        if (res && res.success === false) {
            showToast(getTranslation('err_import_write', { file: IMPORTABLE_DATASETS[key] }), 'error');
            return;
        }
    }
    // Reload so every view picks up the imported data
    location.reload();
};



// --- Autosave ---
// Forms save themselves: edits schedule a debounced save, closing the modal or opening another
// record flushes it. persist functions read the form synchronously before their first await,
// so a flush started right before re-rendering still captures the current values.
const AUTOSAVE_DELAY_MS = 800;
const autosaves = {};

function setSaveStatus(state) {
    let el = document.getElementById('save-status');
    if (!el) {
        el = document.createElement('div');
        el.id = 'save-status';
        document.body.appendChild(el);
    }
    const labels = {
        saving: getTranslation('status_saving'),
        saved: getTranslation('status_saved'),
        error: getTranslation('status_save_error')
    };
    el.textContent = labels[state];
    el.className = `save-status visible ${state}`;
    clearTimeout(el.hideTimer);
    if (state === 'saved') el.hideTimer = setTimeout(() => el.classList.remove('visible'), 2000);
}

function registerAutosave(name, container, persist) {
    if (!container) return;
    let timer = null;
    const run = async () => {
        clearTimeout(timer);
        timer = null;
        setSaveStatus('saving');
        try {
            const result = await persist();
            if (result && result.success === false) throw new Error(result.error);
            setSaveStatus('saved');
        } catch (err) {
            console.error(`Autosave "${name}" failed:`, err);
            setSaveStatus('error');
        }
    };
    const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(run, AUTOSAVE_DELAY_MS);
    };
    container.addEventListener('input', schedule);
    container.addEventListener('change', schedule);
    // Adding/removing rows happens through buttons; closing and destructive buttons are excluded
    container.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (btn && !btn.matches('.close-btn, .close-modal-btn, [data-no-autosave]')) schedule();
    });
    autosaves[name] = {
        isPending: () => timer !== null,
        flush: () => (timer ? run() : Promise.resolve()),
        cancel: () => { clearTimeout(timer); timer = null; }
    };
}

function flushAutosaves(...names) {
    const targets = names.length ? names : Object.keys(autosaves);
    return Promise.all(targets.map(n => autosaves[n] && autosaves[n].flush()));
}

window.addEventListener('beforeunload', () => { flushAutosaves(); });

// showToast(msg, 'error' | 'success' | 'info', { actionLabel, onAction, duration })
function showToast(message, type = 'info', { actionLabel, onAction, duration } = {}) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const text = document.createElement('span');
    text.textContent = message;
    toast.appendChild(text);

    const dismiss = () => {
        toast.classList.add('leaving');
        setTimeout(() => toast.remove(), 250);
    };

    if (actionLabel && onAction) {
        const btn = document.createElement('button');
        btn.className = 'toast-action';
        btn.textContent = actionLabel;
        btn.onclick = () => {
            dismiss();
            onAction();
        };
        toast.appendChild(btn);
    }

    container.appendChild(toast);
    setTimeout(dismiss, duration || (type === 'error' ? 6000 : 3000));
}

// Deletes right away and offers "Undo" instead of asking for confirmation first
function showUndoToast(message, onUndo) {
    showToast(message, 'info', { actionLabel: getTranslation('btn_undo'), onAction: onUndo, duration: 6000 });
}

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

window.formatDoc = (cmd, value = null) => {
    document.execCommand(cmd, false, value);
};

// --- AUTO-UPDATE LISTENERS ---
if (window.electronAPI && window.electronAPI.onUpdateAvailable) {
    window.electronAPI.onUpdateAvailable((info) => {
        console.log("Renderer: Update available", info);
        if (elements.updateBadge) elements.updateBadge.classList.remove('hidden');
        if (elements.updateMessage) {
            elements.updateMessage.textContent = getTranslation('msg_update_available_version', { version: info.version });
        }
        if (elements.confirmUpdateBtn) elements.confirmUpdateBtn.textContent = getTranslation('btn_download') || 'Descargar';
        if (elements.updateModal) elements.updateModal.classList.remove('hidden');
    });
}

if (window.electronAPI && window.electronAPI.onUpdateDownloaded) {
    window.electronAPI.onUpdateDownloaded((info) => {
        console.log("Renderer: Update downloaded", info);
        if (elements.updateBadge) {
            elements.updateBadge.textContent = 'READY';
            elements.updateBadge.style.background = 'var(--brand-cyan)';
            elements.updateBadge.classList.remove('hidden');
        }
        if (elements.updateMessage) {
            elements.updateMessage.textContent = getTranslation('msg_update_downloaded_version', { version: info.version });
        }
        if (elements.confirmUpdateBtn) elements.confirmUpdateBtn.classList.add('hidden');
        if (elements.installUpdateBtn) elements.installUpdateBtn.classList.remove('hidden');
        if (elements.updateModal) elements.updateModal.classList.remove('hidden');
    });
}

if (window.electronAPI && window.electronAPI.onUpdateProgress) {
    window.electronAPI.onUpdateProgress((progress) => {
        if (elements.updateMessage) {
            elements.updateMessage.textContent = `${getTranslation('msg_downloading') || 'Descargando'}: ${Math.round(progress.percent)}%`;
        }
    });
}

if (window.electronAPI && window.electronAPI.onUpdateError) {
    window.electronAPI.onUpdateError((err) => {
        console.error('Update error:', err);
        showToast(getTranslation('err_update') || 'Error en la actualización');
    });
}

// Update Buttons
if (elements.confirmUpdateBtn) {
    elements.confirmUpdateBtn.onclick = () => {
        window.electronAPI.downloadUpdate();
        showToast(getTranslation('toast_download_starting'));
        elements.confirmUpdateBtn.disabled = true;
    };
}

if (elements.installUpdateBtn) {
    elements.installUpdateBtn.onclick = () => {
        window.electronAPI.installUpdate();
    };
}

if (elements.cancelUpdateBtn) {
    elements.cancelUpdateBtn.onclick = () => {
        elements.updateModal.classList.add('hidden');
    };
}

if (elements.closeUpdateModalBtn) {
    elements.closeUpdateModalBtn.onclick = () => {
        elements.updateModal.classList.add('hidden');
    };
}


init();

// Initialize manager settings
async function initManagerSettings() {
    const settings = await window.electronAPI.getSettings();
    if (settings && settings.managerSettings) {
        currentConfig.managerSettings = settings.managerSettings;
    }
}
initManagerSettings();

/**
 * Initializes a URL field with a dynamic preview.
 * Hides the input and shows a clickable link when a valid URL is entered.
 * @param {string|HTMLElement} target - The ID of the input or the input element itself.
 */
function initUrlField(target) {
    const input = typeof target === 'string' ? document.getElementById(target) : target;
    if (!input) return;

    const wrapper = input.closest('.url-field-wrapper');
    if (!wrapper) return;

    const previewDiv = wrapper.querySelector('.url-preview');
    const urlLink = wrapper.querySelector('.url-link');
    const editBtn = wrapper.querySelector('.edit-url-btn');

    const updatePreview = () => {
        const val = input.value.trim();
        if (val && (val.startsWith('http') || val.startsWith('https') || val.startsWith('www'))) {
            input.classList.add('hidden');
            if (previewDiv) previewDiv.classList.remove('hidden');
            if (urlLink) {
                // Ensure link works even if it starts with www
                urlLink.href = val.startsWith('www') ? `https://${val}` : val;
            }
        } else {
            input.classList.remove('hidden');
            if (previewDiv) previewDiv.classList.add('hidden');
        }
    };

    // Initial check
    updatePreview();

    // Listen for changes
    input.addEventListener('change', updatePreview);
    input.addEventListener('blur', updatePreview);

    // Edit button logic
    if (editBtn) {
        editBtn.onclick = () => {
            input.classList.remove('hidden');
            if (previewDiv) previewDiv.classList.add('hidden');
            input.focus();
        };
    }
}

/**
 * Saves the current materials data to the directory.
 */
// --- Utility Functions ---

function updateResponsiblesList() {
    if (!elements.responsiblesList) return;
    elements.responsiblesList.innerHTML = '';
    (currentConfig.responsibles || []).forEach(name => {
        const opt = document.createElement('option');
        opt.value = name;
        elements.responsiblesList.appendChild(opt);
    });
}

window.saveResponsible = async (name) => {
    if (!name || (currentConfig.responsibles && currentConfig.responsibles.includes(name))) return;
    if (!currentConfig.responsibles) currentConfig.responsibles = [];
    currentConfig.responsibles.push(name);
    await window.electronAPI.saveFile(currentConfig.directory, 'responsibles.json', currentConfig.responsibles);
    updateResponsiblesList();
};

function formatToDDMMYYYY(dateInput) {
    if (!dateInput) return '—';
    const date = parseLocalDate(dateInput) || new Date(NaN);
    if (isNaN(date.getTime())) {
        return dateInput;
    }
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
}

function updateStageSubmenu() {
    if (typeof renderOpportunities === 'function') {
        renderOpportunities();
    }
}

async function updateNotificationBadge() {
    // Placeholder for notification logic
}

async function getAppVersion() {
    try {
        const version = await window.electronAPI.getAppVersion();
        if (elements.appVersion) {
            elements.appVersion.textContent = `v${version}`;
        }
        return version;
    } catch (e) {
        return '2.0.0';
    }
}

// Update Listeners
if (window.electronAPI.onUpdateAvailable) {
    window.electronAPI.onUpdateAvailable((info) => {
        if (elements.updateBadge) elements.updateBadge.classList.remove('hidden');
        showToast(getTranslation('update_available') || 'Nueva actualización disponible');
    });
}

if (window.electronAPI.onUpdateDownloaded) {
    window.electronAPI.onUpdateDownloaded((info) => {
        showToast(getTranslation('update_downloaded') || 'Actualización descargada. Se instalará al reiniciar.', 'success');
    });
}

// --- LuxeEditor Implementation ---

class LuxeEditor {
    constructor(targetId, options = {}) {
        this.target = document.getElementById(targetId);
        if (!this.target) return;

        this.options = options;
        this.container = document.createElement('div');
        this.container.className = 'luxe-editor-container';

        this.toolbar = this.createToolbar();
        this.editor = this.createEditor();

        this.container.appendChild(this.toolbar);
        this.container.appendChild(this.editor);

        // Replace textarea if it is one
        if (this.target.tagName === 'TEXTAREA') {
            this.editor.innerHTML = sanitizeHtml(this.target.value);
            this.editor.dataset.placeholder = this.target.getAttribute('placeholder') || '';
            this.target.style.display = 'none';
            this.target.parentNode.insertBefore(this.container, this.target.nextSibling);
            // Sync back to textarea on change
            this.editor.oninput = () => {
                this.target.value = this.editor.innerHTML;
                this.target.dispatchEvent(new Event('input'));
            };
        } else {
            this.target.appendChild(this.container);
        }

        this.setupEventListeners();
    }

    createToolbar() {
        const toolbar = document.createElement('div');
        toolbar.className = 'luxe-toolbar';

        const groups = [
            ['bold', 'italic', 'underline', 'heading'],
            ['increaseFontSize', 'decreaseFontSize'],
            ['justifyLeft', 'justifyCenter', 'justifyRight'],
            ['insertUnorderedList', 'insertOrderedList'],
            ['createLink', 'insertImage']
        ];

        const icons = {
            bold: '<b>B</b>', italic: '<i>I</i>', underline: '<u>U</u>', heading: '<b>H</b>',
            increaseFontSize: 'A+', decreaseFontSize: 'A-',
            justifyLeft: '⇐', justifyCenter: '⇔', justifyRight: '⇒',
            insertUnorderedList: '•', insertOrderedList: '1.',
            createLink: '🔗', insertImage: '🖼️'
        };

        groups.forEach(group => {
            const groupDiv = document.createElement('div');
            groupDiv.className = 'luxe-toolbar-group';
            group.forEach(cmd => {
                const btn = document.createElement('button');
                btn.className = 'luxe-tool-btn';
                btn.innerHTML = icons[cmd];
                btn.type = 'button';
                btn.title = getTranslation(`luxe_${cmd}`);
                btn.setAttribute('aria-label', btn.title);
                btn.onclick = (e) => {
                    e.preventDefault();
                    this.handleCommand(cmd);
                };
                groupDiv.appendChild(btn);
            });
            toolbar.appendChild(groupDiv);
        });

        return toolbar;
    }

    createEditor() {
        const editor = document.createElement('div');
        editor.className = 'luxe-editor-content';
        editor.contentEditable = true;
        return editor;
    }

    setupEventListeners() {
        this.editor.addEventListener('mouseup', () => this.updateToolbarState());
        this.editor.addEventListener('keyup', () => this.updateToolbarState());
        
        // Image handling: click to show alignment options
        this.editor.addEventListener('click', (e) => {
            if (e.target.tagName === 'IMG') {
                this.showImageOptions(e.target);
            }
        });
    }

    handleCommand(cmd) {
        if (cmd === 'createLink') {
            this.openLinkModal();
        } else if (cmd === 'insertImage') {
            this.openImageModal();
        } else if (cmd === 'heading') {
            // Toggle between a heading and a normal paragraph
            const isHeading = String(document.queryCommandValue('formatBlock')).toLowerCase() === 'h3';
            document.execCommand('formatBlock', false, isHeading ? 'p' : 'h3');
        } else if (cmd === 'increaseFontSize' || cmd === 'decreaseFontSize') {
            let currentSize = parseInt(document.queryCommandValue('fontSize')) || 3;
            if (cmd === 'increaseFontSize') {
                currentSize = Math.min(7, currentSize + 1);
            } else {
                currentSize = Math.max(1, currentSize - 1);
            }
            document.execCommand('fontSize', false, currentSize);
            this.updateToolbarState();
        } else {
            document.execCommand(cmd, false, null);
            this.updateToolbarState();
        }
        this.editor.focus();
    }

    updateToolbarState() {
        // Placeholder for future: can toggle 'active' class on buttons based on queryCommandState
    }

    openLinkModal() {
        const selection = window.getSelection();
        let selectedText = selection.toString();
        let existingUrl = '';
        let linkNode = null;

        if (selection.rangeCount > 0) {
            let node = selection.anchorNode;
            while (node && node !== this.editor) {
                if (node.tagName === 'A') {
                    linkNode = node;
                    existingUrl = node.href;
                    selectedText = node.innerText;
                    break;
                }
                node = node.parentNode;
            }
        }

        window.currentLuxeEditor = this;
        window.currentLuxeLinkNode = linkNode;

        document.getElementById('luxe-link-text').value = selectedText;
        document.getElementById('luxe-link-url').value = existingUrl;
        document.getElementById('luxe-remove-link-btn').classList.toggle('hidden', !linkNode);
        document.getElementById('luxe-link-modal').classList.remove('hidden');
    }

    openImageModal() {
        window.currentLuxeEditor = this;
        document.getElementById('luxe-image-modal').classList.remove('hidden');
    }

    // Small floating toolbar over the clicked image: align left/center/right or remove it
    showImageOptions(img) {
        this.hideImageOptions();
        const bar = document.createElement('div');
        bar.className = 'luxe-image-options';
        const actions = [
            ['left', '⇤', 'luxe_image_left'],
            ['center', '⇔', 'luxe_image_center'],
            ['right', '⇥', 'luxe_image_right'],
            ['remove', '🗑', 'luxe_image_remove']
        ];
        actions.forEach(([action, icon, labelKey]) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'luxe-tool-btn';
            btn.textContent = icon;
            btn.title = getTranslation(labelKey);
            btn.setAttribute('aria-label', btn.title);
            if (img.classList.contains(`align-${action}`)) btn.classList.add('active');
            btn.onmousedown = (e) => e.preventDefault(); // keep the editor selection
            btn.onclick = () => {
                if (action === 'remove') img.remove();
                else img.className = `align-${action}`;
                this.hideImageOptions();
                // Sync the hidden textarea and trigger autosave like a normal edit
                this.editor.dispatchEvent(new Event('input', { bubbles: true }));
            };
            bar.appendChild(btn);
        });

        // Position the bar above the image, inside the editor container
        const containerRect = this.container.getBoundingClientRect();
        const imgRect = img.getBoundingClientRect();
        bar.style.top = `${Math.max(0, imgRect.top - containerRect.top - 40)}px`;
        bar.style.left = `${Math.max(0, imgRect.left - containerRect.left)}px`;
        this.container.appendChild(bar);
        this.imageOptions = bar;

        // Close on the next click elsewhere or when typing
        setTimeout(() => {
            this.outsideClickHandler = (e) => {
                if (!bar.contains(e.target) && e.target !== img) this.hideImageOptions();
            };
            document.addEventListener('mousedown', this.outsideClickHandler);
            this.editor.addEventListener('keydown', () => this.hideImageOptions(), { once: true });
        });
    }

    hideImageOptions() {
        if (this.imageOptions) this.imageOptions.remove();
        this.imageOptions = null;
        if (this.outsideClickHandler) document.removeEventListener('mousedown', this.outsideClickHandler);
        this.outsideClickHandler = null;
    }
}

// --- Global Modal Handlers ---

window.closeLuxeLinkModal = () => document.getElementById('luxe-link-modal').classList.add('hidden');
window.closeLuxeImageModal = () => document.getElementById('luxe-image-modal').classList.add('hidden');

document.getElementById('luxe-save-link-btn').onclick = () => {
    const text = document.getElementById('luxe-link-text').value;
    const url = document.getElementById('luxe-link-url').value;
    const editor = window.currentLuxeEditor;

    if (editor && url) {
        editor.editor.focus();
        if (window.currentLuxeLinkNode) {
            window.currentLuxeLinkNode.href = url;
            window.currentLuxeLinkNode.innerText = text;
        } else {
            document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}" target="_blank">${escapeHtml(text || url)}</a>`);
        }
    }
    window.closeLuxeLinkModal();
};

document.getElementById('luxe-remove-link-btn').onclick = () => {
    if (window.currentLuxeLinkNode) {
        const text = window.currentLuxeLinkNode.innerText;
        window.currentLuxeLinkNode.replaceWith(text);
    }
    window.closeLuxeLinkModal();
};

document.querySelectorAll('.tab-mini-btn').forEach(btn => {
    btn.onclick = () => {
        const target = btn.getAttribute('data-tab');
        const modal = btn.closest('.modal');
        modal.querySelectorAll('.tab-mini-btn').forEach(b => b.classList.remove('active'));
        modal.querySelectorAll('.tab-mini-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(target).classList.add('active');
    };
});

document.getElementById('luxe-select-image-btn').onclick = async () => {
    const base64 = await window.electronAPI.selectImage();
    if (base64) {
        window.pendingLuxeImage = base64;
        document.getElementById('luxe-image-file-name').textContent = getTranslation('msg_image_selected');
    }
};

document.getElementById('luxe-insert-image-btn').onclick = () => {
    const urlInput = document.getElementById('luxe-image-url-input').value;
    const base64 = window.pendingLuxeImage;
    const editor = window.currentLuxeEditor;

    const src = base64 || urlInput;
    if (editor && src) {
        editor.editor.focus();
        document.execCommand('insertHTML', false, `<img src="${escapeHtml(src)}" class="align-center">`);
    }
    window.pendingLuxeImage = null;
    document.getElementById('luxe-image-file-name').textContent = '';
    document.getElementById('luxe-image-url-input').value = '';
    window.closeLuxeImageModal();
};



let newNoteEditor = null;

registerAutosave('rfp', document.getElementById('tab-rfp'), persistRfp);
registerAutosave('demo', document.getElementById('tab-demo'), persistDemo);
registerAutosave('assessment', document.getElementById('tab-assessment'), persistAssessment);
registerAutosave('handover', document.getElementById('tab-handover'), saveMaterials);
registerAutosave('oppDescription', document.getElementById('tab-general'), persistOppDescription);
registerAutosave('meddpicc', document.getElementById('tab-meddpicc'), persistMeddpicc);
registerAutosave('poc', elements.pocDetailModal, persistPoc);
registerAutosave('attackPlan', elements.attackPlanModal, persistAttackPlan);
registerAutosave('accountContacts', elements.accountContactsModal, persistAccountContacts);

function initLuxeEditors() {
    console.log("Renderer: Inicializando LuxeEditors...");
    newNoteEditor = new LuxeEditor('new-note-input');
    new LuxeEditor('opp-description');
    new LuxeEditor('poc-objective');
    new LuxeEditor('poc-use-case');
    new LuxeEditor('poc-assumptions');
    new LuxeEditor('poc-financials');
    new LuxeEditor('demo-desc');
    new LuxeEditor('resource-content-input');
}

// Ensure initLuxeEditors is called after the DOM is ready or at the end of init()
// For this app, we can call it right after the class definition we just added.
initLuxeEditors();


