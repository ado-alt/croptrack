
import { supabase } from './supabase.js';

import {
    getDashboardContext,
    applyFieldVisibilityScope
} from './dashboard-context.js';

import { createRecordActions } from './record-actions.js?v=farm-input-restore-20261130-1';

import {
    buildFarmInputEditPayload
} from '../mjs/record-management-core.mjs';

import {
    paginateItems
} from '../mjs/crop-production-tools.mjs';

// Farm input elements.
const inputRows = document.getElementById('inputRows');
const inputForm = document.getElementById('addInputForm');
const inputFieldSelect = inputForm?.elements.namedItem('field_id');
const inputButton = inputForm?.querySelector('button');
const refreshState = document.getElementById('sensor-refresh-state');

// Pagination elements.
const inputRowsPerPageSelect = document.getElementById('inputRowsPerPage');
const inputPaginationSummary = document.getElementById('inputPaginationSummary');
const inputPageNumbers = document.getElementById('inputPageNumbers');
const inputPreviousPageButton = document.getElementById('inputPreviousPage');
const inputNextPageButton = document.getElementById('inputNextPage');

// Recently Removed elements.
const inputRecycleBin = document.getElementById('inputRecycleBin');
const inputRecycleBinCount = document.getElementById('inputRecycleBinCount');
const inputRecycleBinList = document.getElementById('inputRecycleBinList');
const inputRecycleBinStatus = document.getElementById('inputRecycleBinStatus');

// Dashboard state.
let dashboardContext = null;
let visibleFields = [];
let visibleInputRecords = [];
let removedInputRecords = [];
let inputFieldNames = new Map();

let inputPageSize = Number(inputRowsPerPageSelect?.value) || 12;
let inputCurrentPage = 1;

let isLoadingRemovedInputs = false;
let reloadRemovedInputsPending = false;

// Displays messages inside the main table.
function showInputMessage(message) {
    if (!inputRows) return;

    const row = document.createElement('tr');
    const cell = document.createElement('td');

    cell.colSpan = dashboardContext?.isFarmer ? 6 : 5;
    cell.className = 'data-pending';
    cell.textContent = message;

    row.appendChild(cell);
    inputRows.replaceChildren(row);
}

// Formats input dates.
function formatInputDate(value) {
    if (!value) return '—';

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    return new Intl.DateTimeFormat('en-PH', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }).format(date);
}

// Formats the input type.
function formatInputType(value) {
    if (!value) return '—';

    return value.charAt(0).toUpperCase() + value.slice(1);
}

// Formats the archive timestamp.
function formatRemovedDate(value) {
    if (!value) return 'Removal date unavailable';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return 'Removal date unavailable';
    }

    return `Removed ${new Intl.DateTimeFormat('en-PH', {
        dateStyle: 'medium',
        timeStyle: 'short'
    }).format(date)}`;
}

// Displays a status message inside Recently Removed.
function setInputRecycleStatus(message) {
    if (inputRecycleBinStatus) {
        inputRecycleBinStatus.textContent = message;
    }
}

// Shared Edit/Archive manager.
const inputRecordActions = createRecordActions({
    supabase,
    table: 'farm_inputs',
    rowsElement: inputRows,
    recordLabel: 'farm input record',
    actionHeaderLabel: 'Actions',

    // Displays Remove instead of Delete.
    archiveActionLabel: 'Remove',

    actionHeaderKey: 'farm-input',
    editTitle: 'Edit farm input record',

    fields: [
        {
            name: 'inputDate',
            label: 'Input date',
            type: 'date',
            required: true,
            value: (record) => record.input_date
        },
        {
            name: 'type',
            label: 'Input type',
            type: 'select',
            required: true,
            options: [
                { value: 'seed', label: 'Seed' },
                { value: 'fertilizer', label: 'Fertilizer' },
                { value: 'pesticide', label: 'Pesticide' }
            ],
            value: (record) => record.type
        },
        {
            name: 'item',
            label: 'Item',
            type: 'text',
            maxLength: 100,
            required: true,
            value: (record) => record.item
        },
        {
            name: 'amount',
            label: 'Amount',
            type: 'text',
            maxLength: 40,
            required: true,
            value: (record) => record.amount
        }
    ],

    getContext: () => dashboardContext,
    getRecords: () => visibleInputRecords,
    buildPayload: buildFarmInputEditPayload,

    reload: () => loadInputRecords(),

    statusElement: refreshState
});

// Creates an active Farm Input table row.
function createInputRow(input, fieldName) {
    const row = document.createElement('tr');

    const values = [
        formatInputDate(input.input_date),
        fieldName || 'Unknown field',
        formatInputType(input.type),
        input.item || '—',
        input.amount || '—'
    ];

    values.forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
    });

    const actionCell = inputRecordActions.createActionCell(input);

    if (actionCell) {
        row.appendChild(actionCell);
    }

    return row;
}

// Populates the field dropdown.
function configureInputForm(fields) {
    if (!inputForm || !inputFieldSelect) return;

    inputFieldSelect.replaceChildren();

    const placeholder = document.createElement('option');

    placeholder.value = '';
    placeholder.textContent = fields.length
        ? 'Select field'
        : 'No available fields';

    inputFieldSelect.appendChild(placeholder);

    fields.forEach((field) => {
        const option = document.createElement('option');

        option.value = String(field.id);
        option.textContent = field.name;

        inputFieldSelect.appendChild(option);
    });

    // Only farmers can add records.
    const canAddInputs =
        dashboardContext?.isFarmer === true &&
        fields.length > 0;

    inputForm.hidden = !dashboardContext?.isFarmer;

    inputForm.querySelectorAll('input, select, button').forEach((element) => {
        element.disabled = !canAddInputs;
    });

    if (inputButton) {
        inputButton.type = 'submit';
        inputButton.textContent = 'Add input';
    }
}

// Builds page numbers for Farm Inputs.
function getInputPageButtons(totalPages, currentPage) {
    if (totalPages <= 7) {
        return Array.from(
            { length: totalPages },
            (_, index) => index + 1
        );
    }

    if (currentPage <= 4) {
        return [1, 2, 3, 4, 5, '…', totalPages];
    }

    if (currentPage >= totalPages - 3) {
        return [
            1,
            '…',
            totalPages - 4,
            totalPages - 3,
            totalPages - 2,
            totalPages - 1,
            totalPages
        ];
    }

    return [
        1,
        '…',
        currentPage - 1,
        currentPage,
        currentPage + 1,
        '…',
        totalPages
    ];
}

// Updates the pagination controls.
function renderInputPagination(page) {
    if (inputPaginationSummary) {
        inputPaginationSummary.textContent =
            `Showing ${page.startRecord}–${page.endRecord} of ${page.totalRecords} records`;
    }

    if (inputPreviousPageButton) {
        inputPreviousPageButton.disabled =
            page.currentPage <= 1;
    }

    if (inputNextPageButton) {
        inputNextPageButton.disabled =
            page.totalPages === 0 ||
            page.currentPage >= page.totalPages;
    }

    if (!inputPageNumbers) return;

    inputPageNumbers.replaceChildren();

    getInputPageButtons(
        page.totalPages,
        page.currentPage
    ).forEach((pageNumber) => {
        if (pageNumber === '…') {
            const ellipsis = document.createElement('span');

            ellipsis.className = 'crop-page-ellipsis';
            ellipsis.textContent = '…';

            inputPageNumbers.appendChild(ellipsis);
            return;
        }

        const button = document.createElement('button');

        button.type = 'button';
        button.className = 'crop-page-button crop-page-number';
        button.textContent = String(pageNumber);

        button.setAttribute(
            'aria-label',
            `Page ${pageNumber}`
        );

        if (pageNumber === page.currentPage) {
            button.classList.add('is-active');
            button.setAttribute('aria-current', 'page');
        }

        button.addEventListener('click', () => {
            inputCurrentPage = pageNumber;
            renderInputRecordsPage();
        });

        inputPageNumbers.appendChild(button);
    });
}

// Renders the current Farm Inputs page.
function renderInputRecordsPage(
    emptyMessage = 'No farm input records found.'
) {
    if (!inputRows) return;

    const page = paginateItems(
        visibleInputRecords,
        inputPageSize,
        inputCurrentPage
    );

    inputCurrentPage = page.currentPage;

    if (page.totalRecords === 0) {
        showInputMessage(emptyMessage);
    } else {
        inputRows.replaceChildren(
            ...page.items.map((input) =>
                createInputRow(
                    input,
                    inputFieldNames.get(String(input.field_id))
                )
            )
        );
    }

    renderInputPagination(page);
}

// Renders the Recently Removed list.
function renderRemovedInputRecords() {
    if (!inputRecycleBinList) return;

    const fragment = document.createDocumentFragment();

    if (removedInputRecords.length === 0) {
        const empty = document.createElement('li');

        empty.className = 'crop-recycle-empty';
        empty.textContent = 'No recently removed farm input records.';

        fragment.appendChild(empty);

    } else {
        removedInputRecords.forEach((record) => {
            const item = document.createElement('li');

            item.className = 'crop-recycle-item';

            const main = document.createElement('div');

            main.className = 'crop-recycle-item-main';

            const name = document.createElement('span');

            name.className = 'crop-recycle-item-name';
            name.textContent = record.item || 'Unnamed farm input';

            const meta = document.createElement('span');

            meta.className = 'crop-recycle-item-meta';

            meta.textContent =
                `${formatInputType(record.type)} · ${record.amount || '—'} · ${record.field_name || 'Unknown field'} · ${formatRemovedDate(record.deleted_at)}`;

            const restore = document.createElement('button');

            restore.type = 'button';
            restore.className = 'crop-restore-button';
            restore.dataset.restoreFarmInputId = String(record.id);
            restore.textContent = 'Restore';

            restore.setAttribute(
                'aria-label',
                `Restore farm input ${record.item || ''}`
            );

            main.append(name, meta);
            item.append(main, restore);

            fragment.appendChild(item);
        });
    }

    inputRecycleBinList.replaceChildren(fragment);

    inputRecycleBinList.setAttribute(
        'aria-busy',
        'false'
    );

    if (inputRecycleBinCount) {
        inputRecycleBinCount.textContent =
            String(removedInputRecords.length);
    }
}

// Loads only records archived by the signed-in farmer.
async function loadRecentlyRemovedInputs() {
    if (
        !inputRecycleBin ||
        !inputRecycleBinList ||
        !dashboardContext?.isFarmer
    ) {
        return;
    }

    if (isLoadingRemovedInputs) {
        reloadRemovedInputsPending = true;
        return;
    }

    isLoadingRemovedInputs = true;

    inputRecycleBinList.setAttribute('aria-busy', 'true');

    try {
        if (!visibleFields.length) {
            removedInputRecords = [];

            renderRemovedInputRecords();

            setInputRecycleStatus('No assigned fields were found.');

            return;
        }

        const fieldIds = visibleFields.map(
            (field) => field.id
        );

        const {
            data,
            error
        } = await supabase
            .from('farm_inputs')
            .select(`
                id,
                field_id,
                input_date,
                type,
                item,
                amount,
                deleted_at,
                deleted_by
            `)
            .in('field_id', fieldIds)
            .not('deleted_at', 'is', null)
            .eq('deleted_by', dashboardContext.userId)
            .order('deleted_at', { ascending: false })
            .limit(100);

        if (error) throw error;

        // Additional frontend ownership check.
        removedInputRecords = (data || [])
            .filter((record) => (
                record &&
                Boolean(record.deleted_at) &&
                record.deleted_by === dashboardContext.userId
            ))
            .map((record) => ({
                ...record,
                field_name:
                    inputFieldNames.get(String(record.field_id)) ||
                    'Unknown field'
            }));

        renderRemovedInputRecords();

        setInputRecycleStatus(
            removedInputRecords.length
                ? ''
                : 'Removed farm input records will appear here.'
        );

    } catch (error) {
        console.error(
            'CropTrack Recently Removed farm inputs failed:',
            error
        );

        removedInputRecords = [];

        renderRemovedInputRecords();

        setInputRecycleStatus(
            'Unable to load removed farm inputs. Check your connection and permissions.'
        );

    } finally {
        isLoadingRemovedInputs = false;

        if (reloadRemovedInputsPending) {
            reloadRemovedInputsPending = false;
            void loadRecentlyRemovedInputs();
        }
    }
}

// Restores the original Farm Input record.
async function restoreFarmInput(record, button = null) {
    if (
        !dashboardContext?.isFarmer ||
        !record?.deleted_at ||
        record.deleted_by !== dashboardContext.userId
    ) {
        setInputRecycleStatus(
            'This farm input cannot be restored by the current account.'
        );

        return;
    }

    if (button) {
        button.disabled = true;
        button.textContent = 'Restoring…';
    }

    try {
        const {
            data,
            error
        } = await supabase
            .from('farm_inputs')
            .update({
                deleted_at: null,
                deleted_by: null
            }, { count: 'exact' })
            .eq('id', record.id)
            .eq('field_id', record.field_id)
            .eq('deleted_by', dashboardContext.userId)
            .not('deleted_at', 'is', null)
            .select('id')
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            throw new Error(
                'This record is no longer in Recently Removed or cannot be restored by this account.'
            );
        }

        // Reloads the active table and Recently Removed list.
        await loadInputRecords();

        setInputRecycleStatus(
            `${record.item || 'Farm input'} restored successfully.`
        );

    } catch (error) {
        console.error(
            'CropTrack farm input restore failed:',
            error
        );

        setInputRecycleStatus(
            error?.message || 'Unable to restore this farm input.'
        );

    } finally {
        if (button?.isConnected) {
            button.disabled = false;
            button.textContent = 'Restore';
        }
    }
}

// Loads fields and active farm-input records.
async function loadInputRecords() {
    if (!inputRows) return;

    try {
        dashboardContext = await getDashboardContext();

        if (!dashboardContext) return;

        const fieldsQuery = applyFieldVisibilityScope(
            supabase
                .from('fields')
                .select('id, name'),
            dashboardContext
        );

        const {
            data: fields,
            error: fieldsError
        } = await fieldsQuery.order('id');

        if (fieldsError) throw fieldsError;

        visibleFields = fields || [];

        inputFieldNames = new Map(
            visibleFields.map((field) => [
                String(field.id),
                field.name
            ])
        );

        configureInputForm(visibleFields);

        inputRecordActions.ensureActionHeader();

        // Only Farmers receive the Recently Removed controls.
        if (inputRecycleBin) {
            inputRecycleBin.hidden =
                !dashboardContext.isFarmer;
        }

        if (!visibleFields.length) {
            visibleInputRecords = [];

            renderInputRecordsPage(
                'No fields are available for farm input records.'
            );

            await loadRecentlyRemovedInputs();

            return;
        }

        const fieldIds = visibleFields.map(
            (field) => field.id
        );

        // Active records only.
        const {
            data: inputs,
            error: inputsError
        } = await supabase
            .from('farm_inputs')
            .select('id, field_id, input_date, type, item, amount')
            .in('field_id', fieldIds)
            .is('deleted_at', null)
            .order('input_date', { ascending: false });

        if (inputsError) throw inputsError;

        visibleInputRecords = inputs || [];

        renderInputRecordsPage();

        // Refresh the archive list after active records load.
        await loadRecentlyRemovedInputs();

        if (refreshState) {
            refreshState.textContent =
                '· Farm input records synchronized with Supabase.';
        }

    } catch (error) {
        console.error(
            'CropTrack farm input loading failed:',
            error
        );

        visibleInputRecords = [];

        renderInputRecordsPage(
            'Unable to load farm input records. Please refresh the dashboard.'
        );
    }
}

// Handles Add Input form submission.
async function handleInputSubmit(event) {
    event.preventDefault();

    if (!dashboardContext?.isFarmer) {
        alert('Admin accounts can view farm inputs but cannot add records.');
        return;
    }

    if (!inputForm || !inputButton) return;

    if (inputForm.dataset.saving === 'true') return;

    inputForm.dataset.saving = 'true';

    const formData = new FormData(inputForm);

    const fieldId = Number(formData.get('field_id'));
    const inputDate = String(formData.get('input_date') || '');
    const inputType = String(formData.get('type') || '');
    const item = String(formData.get('item') || '').trim();
    const amount = String(formData.get('amount') || '').trim();

    const selectedFieldIsVisible = visibleFields.some(
        (field) => field.id === fieldId
    );

    if (!selectedFieldIsVisible) {
        alert('Please select one of your available fields.');
        delete inputForm.dataset.saving;
        return;
    }

    let inputPayload;

    try {
        inputPayload = buildFarmInputEditPayload({
            inputDate,
            type: inputType,
            item,
            amount
        });
    } catch (error) {
        alert(error.message);
        delete inputForm.dataset.saving;
        return;
    }

    inputButton.disabled = true;
    inputButton.textContent = 'Saving...';

    try {
        const { error } = await supabase
            .from('farm_inputs')
            .insert({
                field_id: fieldId,
                ...inputPayload
            });

        if (error) throw error;

        inputForm.reset();

        inputCurrentPage = 1;

        if (refreshState) {
            refreshState.textContent =
                '· Farm input record successfully saved.';
        }

        await loadInputRecords();

    } catch (error) {
        console.error(
            'CropTrack farm input creation failed:',
            error
        );

        alert(
            'Unable to save the farm input record. Check your connection and permissions.'
        );

    } finally {
        delete inputForm.dataset.saving;

        const canAddInputs =
            dashboardContext?.isFarmer === true &&
            visibleFields.length > 0;

        inputButton.disabled = !canAddInputs;
        inputButton.textContent = 'Add input';
    }
}

// Pagination: rows per page.
if (inputRowsPerPageSelect) {
    inputPageSize = Number(inputRowsPerPageSelect.value) || 12;

    inputRowsPerPageSelect.addEventListener('change', () => {
        inputPageSize = Number(inputRowsPerPageSelect.value) || 12;
        inputCurrentPage = 1;
        renderInputRecordsPage();
    });
}

// Previous page.
inputPreviousPageButton?.addEventListener('click', () => {
    if (inputCurrentPage <= 1) return;

    inputCurrentPage -= 1;
    renderInputRecordsPage();
});

// Next page.
inputNextPageButton?.addEventListener('click', () => {
    const totalPages = Math.ceil(
        visibleInputRecords.length / inputPageSize
    );

    if (inputCurrentPage >= totalPages) return;

    inputCurrentPage += 1;
    renderInputRecordsPage();
});

// Opens Recently Removed and refreshes its records.
inputRecycleBin?.addEventListener('toggle', () => {
    if (inputRecycleBin.open) {
        void loadRecentlyRemovedInputs();
    }
});

// Handles Restore buttons.
inputRecycleBinList?.addEventListener('click', (event) => {
    const button = event.target?.closest?.(
        'button[data-restore-farm-input-id]'
    );

    if (!button || !inputRecycleBinList.contains(button)) return;

    const record = removedInputRecords.find(
        (item) =>
            String(item.id) === button.dataset.restoreFarmInputId
    );

    if (record) {
        void restoreFarmInput(record, button);
    }
});

// Reloads Recently Removed after a record is archived.
window.addEventListener('croptrack:farm-input-archived', () => {
    void loadRecentlyRemovedInputs();
});

// Shared delegated Edit/Remove listener.
inputRecordActions.bind();

// Add Input form listener.
if (inputForm) {
    inputForm.addEventListener('submit', handleInputSubmit);
}

// Initialize the Farm Inputs module.
void loadInputRecords();
