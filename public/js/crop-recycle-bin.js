import { supabase } from './supabase.js';

import {
    getDashboardContext,
    applyFieldVisibilityScope
} from './dashboard-context.js';

import {
    filterRestorableCrops,
    buildCropRestorePayload
} from '../mjs/crop-production-tools.mjs';

const openRecyclePageButton =
    document.getElementById('openCropRecyclePage');
const recyclePage = document.getElementById('cropRecyclePage');
const backToCropProduction =
    document.getElementById('backToCropProduction');
const removedRows = document.getElementById('cropRemovedRows');
const recycleSearch = document.getElementById('cropRecycleSearch');
const recycleSort = document.getElementById('cropRecycleSort');
const recycleRowsPerPage =
    document.getElementById('cropRecycleRowsPerPage');
const recyclePageCount =
    document.getElementById('cropRecyclePageCount');
const recycleTotal = document.getElementById('cropRecycleTotal');
const statusElement = document.getElementById('cropRecyclePageStatus');
const paginationSummary =
    document.getElementById('cropRecyclePaginationSummary');
const previousPageButton =
    document.getElementById('cropRecyclePrevious');
const nextPageButton =
    document.getElementById('cropRecycleNext');
const pageNumbers = document.getElementById('cropRecyclePageNumbers');

const toast = document.getElementById('cropUndoToast');
const toastMessage = document.getElementById('cropUndoMessage');
const undoButton = document.getElementById('cropUndoButton');
const dismissButton = document.getElementById('cropUndoDismiss');

const UNDO_TOAST_DURATION = 5000;

let dashboardContext = null;
let removedCrops = [];
let isLoading = false;
let reloadPending = false;
let pendingUndoId = null;
let undoToastTimer = null;
let currentPage = 1;
let pageSize = Number(recycleRowsPerPage?.value) || 12;

function setStatus(message) {
    if (statusElement) {
        statusElement.textContent = message;
    }
}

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

function formatCropDate(value) {
    if (!value) return '—';

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    if (Number.isNaN(date.getTime())) return '—';

    return new Intl.DateTimeFormat('en-PH', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }).format(date);
}

// Cancels any previous Undo countdown.
function clearUndoToastTimer() {
    if (undoToastTimer !== null) {
        window.clearTimeout(undoToastTimer);
        undoToastTimer = null;
    }
}

// Starts the automatic Undo notification dismissal.
function startUndoToastTimer() {
    clearUndoToastTimer();

    if (!toast || toast.hidden) return;

    undoToastTimer = window.setTimeout(() => {
        undoToastTimer = null;
        hideUndoToast();
    }, UNDO_TOAST_DURATION);
}

// Hides the notification and clears its pending Undo action.
function hideUndoToast() {
    clearUndoToastTimer();

    if (toast) {
        toast.hidden = true;
    }

    if (undoButton) {
        undoButton.disabled = false;
        undoButton.textContent = 'Undo';
    }

    pendingUndoId = null;
}

function getRecyclePageButtons(totalPages, selectedPage) {
    if (totalPages <= 7) {
        return Array.from(
            { length: totalPages },
            (_, index) => index + 1
        );
    }

    if (selectedPage <= 4) {
        return [1, 2, 3, 4, 5, '…', totalPages];
    }

    if (selectedPage >= totalPages - 3) {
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
        selectedPage - 1,
        selectedPage,
        selectedPage + 1,
        '…',
        totalPages
    ];
}

// Creates the Recently Removed table.
function renderRemovedCrops() {
    if (!removedRows) return;

    const search = recycleSearch?.value.trim().toLowerCase() || '';
    const sort = recycleSort?.value || 'newest';
    const records = removedCrops.filter((record) => [
        record.crop_type,
        record.field_name,
        record.planting_date,
        record.harvest_date,
        record.status
    ].join(' ').toLowerCase().includes(search));

    records.sort((a, b) => {
        if (sort === 'newest' || sort === 'oldest') {
            const aTime = new Date(a.deleted_at).getTime();
            const bTime = new Date(b.deleted_at).getTime();

            return sort === 'newest'
                ? bTime - aTime
                : aTime - bTime;
        }

        const field = sort === 'crop'
            ? 'crop_type'
            : sort === 'field'
                ? 'field_name'
                : 'status';

        return String(a[field] || '').localeCompare(
            String(b[field] || ''),
            undefined,
            { sensitivity: 'base', numeric: true }
        );
    });

    if (!Number.isInteger(pageSize) || pageSize < 1) {
        pageSize = 12;
    }

    const total = records.length;
    const totalPages = Math.ceil(total / pageSize);

    currentPage = Math.min(
        Math.max(1, currentPage),
        Math.max(1, totalPages)
    );

    const start = (currentPage - 1) * pageSize;
    const visibleRecords = records.slice(start, start + pageSize);
    const fragment = document.createDocumentFragment();

    if (!visibleRecords.length) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');

        cell.colSpan = 7;
        cell.className = 'data-pending';
        cell.textContent = search
            ? 'No matching removed crop records found.'
            : 'No recently removed crop records.';

        row.appendChild(cell);
        fragment.appendChild(row);
    } else {
        visibleRecords.forEach((record) => {
            const row = document.createElement('tr');
            const values = [
                record.crop_type || 'Unnamed crop',
                record.field_name || 'Unknown field',
                formatCropDate(record.planting_date),
                formatCropDate(record.harvest_date),
                record.status
                    ? record.status.charAt(0).toUpperCase() +
                        record.status.slice(1)
                    : '—',
                formatRemovedDate(record.deleted_at)
            ];

            values.forEach((value) => {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.appendChild(cell);
            });

            const actionCell = document.createElement('td');
            const restore = document.createElement('button');

            restore.type = 'button';
            restore.className = 'input-restore-action';
            restore.dataset.restoreCropId = String(record.id);
            restore.textContent = 'Restore';
            restore.setAttribute(
                'aria-label',
                `Restore ${record.crop_type || 'crop record'}`
            );

            actionCell.appendChild(restore);
            row.appendChild(actionCell);
            fragment.appendChild(row);
        });
    }

    removedRows.replaceChildren(fragment);
    removedRows.setAttribute('aria-busy', 'false');

    if (recycleTotal) {
        recycleTotal.textContent = String(removedCrops.length);
    }

    if (recyclePageCount) {
        recyclePageCount.textContent = String(removedCrops.length);
    }

    if (paginationSummary) {
        const first = total ? start + 1 : 0;
        const last = Math.min(start + pageSize, total);

        paginationSummary.textContent =
            `Showing ${first}–${last} of ${total} records`;
    }

    if (previousPageButton) {
        previousPageButton.disabled = currentPage <= 1;
    }

    if (nextPageButton) {
        nextPageButton.disabled =
            totalPages === 0 || currentPage >= totalPages;
    }

    if (pageNumbers) {
        pageNumbers.replaceChildren();

        getRecyclePageButtons(totalPages, currentPage).forEach((page) => {
            if (page === '…') {
                const ellipsis = document.createElement('span');

                ellipsis.className = 'crop-page-ellipsis';
                ellipsis.textContent = '…';
                pageNumbers.appendChild(ellipsis);
                return;
            }

            const button = document.createElement('button');

            button.type = 'button';
            button.className = 'crop-page-button crop-page-number';
            button.textContent = String(page);
            button.setAttribute('aria-label', `Page ${page}`);

            if (page === currentPage) {
                button.classList.add('is-active');
                button.setAttribute('aria-current', 'page');
            }

            button.addEventListener('click', () => {
                currentPage = page;
                renderRemovedCrops();
            });

            pageNumbers.appendChild(button);
        });
    }
}

// Loads only archived crop records belonging to the signed-in farmer.
async function loadRecentlyRemoved() {
    if (
        !recyclePage ||
        !removedRows ||
        !dashboardContext?.isFarmer
    ) return;

    if (isLoading) {
        reloadPending = true;
        return;
    }

    isLoading = true;

    removedRows.setAttribute('aria-busy', 'true');

    try {
        const fieldsQuery = applyFieldVisibilityScope(
            supabase.from('fields').select('id, name'),
            dashboardContext
        );

        const {
            data: fields,
            error: fieldsError
        } = await fieldsQuery.order('id');

        if (fieldsError) throw fieldsError;

        const visibleFields = fields || [];

        if (!visibleFields.length) {
            removedCrops = [];

            renderRemovedCrops();

            setStatus('No assigned fields were found.');

            return;
        }

        const fieldIds = visibleFields.map(
            (field) => field.id
        );

        const fieldNames = new Map(
            visibleFields.map((field) => [
                String(field.id),
                field.name
            ])
        );

        const {
            data,
            error
        } = await supabase
            .from('crops')
            .select(`
                id,
                field_id,
                crop_type,
                planting_date,
                harvest_date,
                status,
                deleted_at,
                deleted_by
            `)
            .in('field_id', fieldIds)
            .not('deleted_at', 'is', null)
            .eq('deleted_by', dashboardContext.userId)
            .order('deleted_at', { ascending: false })
            .limit(100);

        if (error) throw error;

        removedCrops = filterRestorableCrops(
            data,
            dashboardContext.userId
        ).map((record) => ({
            ...record,
            field_name:
                fieldNames.get(String(record.field_id)) || 'Unknown field'
        }));

        renderRemovedCrops();

        setStatus(
            removedCrops.length
                ? ''
                : 'Removed crop records will appear here.'
        );

    } catch (error) {
        console.error(
            'CropTrack Recently Removed load failed:',
            error
        );

        removedCrops = [];

        renderRemovedCrops();

        setStatus(
            'Unable to load removed crops. Check your connection and permissions.'
        );

    } finally {
        isLoading = false;

        if (reloadPending) {
            reloadPending = false;
            void loadRecentlyRemoved();
        }
    }
}

// Restores the original crop record without creating a duplicate.
async function restoreCrop(
    record,
    {
        fromUndo = false,
        button = null
    } = {}
) {
    if (
        !dashboardContext?.isFarmer ||
        filterRestorableCrops(
            [record],
            dashboardContext.userId
        ).length !== 1
    ) {
        setStatus(
            'This crop cannot be restored by the current account.'
        );

        return;
    }

    // Prevents the notification from disappearing while Undo is processing.
    if (fromUndo) {
        clearUndoToastTimer();
    }

    if (button) {
        button.disabled = true;
        button.textContent = 'Restoring…';
    }

    if (undoButton && fromUndo) {
        undoButton.disabled = true;
        undoButton.textContent = 'Restoring…';
    }

    try {
        const {
            data,
            error
        } = await supabase
            .from('crops')
            .update(
                buildCropRestorePayload(),
                { count: 'exact' }
            )
            .eq('id', record.id)
            .eq('field_id', record.field_id)
            .eq('deleted_by', dashboardContext.userId)
            .not('deleted_at', 'is', null)
            .select('id')
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            throw new Error(
                'This crop is no longer in Recently Removed or cannot be restored by this account.'
            );
        }

        // Refreshes the active Crop Production table.
        window.dispatchEvent(
            new CustomEvent('croptrack:crop-restored', {
                detail: {
                    id: record.id
                }
            })
        );

        if (
            fromUndo ||
            String(pendingUndoId) === String(record.id)
        ) {
            hideUndoToast();
        }

        await loadRecentlyRemoved();

        setStatus(
            `${record.crop_type || 'Crop'} restored to Crop Production.`
        );

    } catch (error) {
        console.error(
            'CropTrack crop restore failed:',
            error
        );

        setStatus(
            error?.message || 'Unable to restore this crop.'
        );

        // Gives the farmer another chance if the Undo request fails.
        if (fromUndo && toast && !toast.hidden) {
            undoButton.disabled = false;
            undoButton.textContent = 'Undo';

            startUndoToastTimer();
        }

    } finally {
        if (button?.isConnected) {
            button.disabled = false;
            button.textContent = 'Restore';
        }

        if (undoButton && fromUndo && toast && !toast.hidden) {
            undoButton.disabled = false;
            undoButton.textContent = 'Undo';
        }
    }
}

// Displays the Undo notification after a crop has been archived.
async function handleCropArchived(event) {
    clearUndoToastTimer();

    const id = String(event.detail?.id ?? '');

    if (!id || !toast || !toastMessage || !undoButton) {
        return;
    }

    await loadRecentlyRemoved();

    const record = removedCrops.find(
        (item) => String(item.id) === id
    );

    if (!record) {
        hideUndoToast();
        return;
    }

    pendingUndoId = id;

    toastMessage.textContent =
        `${record.crop_type || 'Crop record'} moved to Recently Removed.`;

    undoButton.hidden = false;
    undoButton.disabled = false;
    undoButton.textContent = 'Undo';

    toast.hidden = false;

    // Starts the five-second countdown once the notification is visible.
    startUndoToastTimer();
}

if (openRecyclePageButton && removedRows) {

    // Opens Recently Removed and refreshes the archive.
   openRecyclePageButton.addEventListener('click', async () => {
    if (!dashboardContext?.isFarmer || !recyclePage) return;

    const cropsSection = document.getElementById('crops');
    const productionGroup = document.getElementById('productionPageGroup');

    if (!cropsSection || !productionGroup) return;

    cropsSection.hidden = true;
    recyclePage.hidden = false;
    productionGroup.hidden = false;

    currentPage = 1;

    await loadRecentlyRemoved();

    window.scrollTo({
        top: 0,
        behavior: 'smooth'
    });
});

    // Returns to Crop Production.
    backToCropProduction?.addEventListener('click', () => {
        const cropsSection = document.getElementById('crops');

        if (!cropsSection || !recyclePage) return;

        recyclePage.hidden = true;
        cropsSection.hidden = false;

        window.scrollTo({
            top: 0,
            behavior: 'smooth'
        });
    });

    recycleSearch?.addEventListener('input', () => {
        currentPage = 1;
        renderRemovedCrops();
    });

    recycleSort?.addEventListener('change', () => {
        currentPage = 1;
        renderRemovedCrops();
    });

    recycleRowsPerPage?.addEventListener('change', () => {
        pageSize = Number(recycleRowsPerPage.value) || 12;
        currentPage = 1;
        renderRemovedCrops();
    });

    previousPageButton?.addEventListener('click', () => {
        if (currentPage <= 1) return;

        currentPage -= 1;
        renderRemovedCrops();
    });

    nextPageButton?.addEventListener('click', () => {
        const search = recycleSearch?.value.trim().toLowerCase() || '';
        const total = removedCrops.filter((record) => [
            record.crop_type,
            record.field_name,
            record.planting_date,
            record.harvest_date,
            record.status
        ].join(' ').toLowerCase().includes(search)).length;
        const totalPages = Math.ceil(total / pageSize);

        if (currentPage >= totalPages) return;

        currentPage += 1;
        renderRemovedCrops();
    });

    // Handles Restore buttons inside Recently Removed.
    removedRows.addEventListener('click', (event) => {
        const target = event.target;

        if (!(target instanceof Element)) return;

        const button = target.closest(
            'button[data-restore-crop-id]'
        );

        if (!button || !removedRows.contains(button)) return;

        const record = removedCrops.find(
            (item) =>
                String(item.id) === button.dataset.restoreCropId
        );

        if (record) {
            void restoreCrop(record, { button });
        }
    });

    // Handles the temporary Undo action.
    undoButton?.addEventListener('click', () => {
        const record = removedCrops.find(
            (item) =>
                String(item.id) === String(pendingUndoId)
        );

        if (record) {
            void restoreCrop(record, { fromUndo: true });
        }
    });

    // Allows immediate manual dismissal.
    dismissButton?.addEventListener(
        'click',
        hideUndoToast
    );

    // Listens for successful crop removal.
    window.addEventListener(
        'croptrack:crop-archived',
        (event) => {
            void handleCropArchived(event);
        }
    );

    // Initializes the recycle bin for farmer accounts.
    async function initializeRecycleBin() {
        try {
            dashboardContext = await getDashboardContext();

            if (!dashboardContext?.isFarmer) {
                openRecyclePageButton.hidden = true;
                hideUndoToast();
                return;
            }

            openRecyclePageButton.hidden = false;

            await loadRecentlyRemoved();

        } catch (error) {
            console.error(
                'CropTrack recycle bin initialization failed:',
                error
            );

            openRecyclePageButton.hidden = true;
            hideUndoToast();
        }
    }

    void initializeRecycleBin();
}