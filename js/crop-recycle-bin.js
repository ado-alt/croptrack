import { supabase } from './supabase.js';

import {
    getDashboardContext,
    applyFieldVisibilityScope
} from './dashboard-context.js';

import {
    filterRestorableCrops,
    buildCropRestorePayload
} from '../mjs/crop-production-tools.mjs';

const menu = document.getElementById('cropRecycleBin');
const countElement = document.getElementById('cropRecycleBinCount');
const listElement = document.getElementById('cropRecycleBinList');
const statusElement = document.getElementById('cropRecycleBinStatus');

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

// Creates the Recently Removed list.
function renderRemovedCrops() {
    if (!listElement) return;

    const fragment = document.createDocumentFragment();

    if (!removedCrops.length) {
        const empty = document.createElement('li');

        empty.className = 'crop-recycle-empty';
        empty.textContent = 'No recently removed crop records.';

        fragment.append(empty);

    } else {
        removedCrops.forEach((record) => {
            const item = document.createElement('li');

            item.className = 'crop-recycle-item';

            const main = document.createElement('div');

            main.className = 'crop-recycle-item-main';

            const name = document.createElement('span');

            name.className = 'crop-recycle-item-name';
            name.textContent = record.crop_type || 'Unnamed crop';

            const meta = document.createElement('span');

            meta.className = 'crop-recycle-item-meta';

            meta.textContent =
                `${record.field_name || 'Unknown field'} · ${formatRemovedDate(record.deleted_at)}`;

            const restore = document.createElement('button');

            restore.type = 'button';
            restore.className = 'crop-restore-button';
            restore.dataset.restoreCropId = String(record.id);
            restore.textContent = 'Restore';

            restore.setAttribute(
                'aria-label',
                `Restore ${record.crop_type || 'crop record'}`
            );

            main.append(name, meta);
            item.append(main, restore);

            fragment.append(item);
        });
    }

    listElement.replaceChildren(fragment);
    listElement.setAttribute('aria-busy', 'false');

    if (countElement) {
        countElement.textContent = String(removedCrops.length);
    }
}

// Loads only archived crop records belonging to the signed-in farmer.
async function loadRecentlyRemoved() {
    if (!menu || !dashboardContext?.isFarmer) return;

    if (isLoading) {
        reloadPending = true;
        return;
    }

    isLoading = true;

    listElement?.setAttribute('aria-busy', 'true');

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

if (menu && listElement) {

    // Reloads archived records when the dropdown opens.
    menu.addEventListener('toggle', () => {
        if (menu.open) {
            void loadRecentlyRemoved();
        }
    });

    // Handles Restore buttons inside Recently Removed.
    listElement.addEventListener('click', (event) => {
        const button = event.target?.closest?.(
            'button[data-restore-crop-id]'
        );

        if (!button || !listElement.contains(button)) {
            return;
        }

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
                menu.hidden = true;
                hideUndoToast();
                return;
            }

            menu.hidden = false;

            await loadRecentlyRemoved();

        } catch (error) {
            console.error(
                'CropTrack recycle bin initialization failed:',
                error
            );

            menu.hidden = true;
            hideUndoToast();
        }
    }

    void initializeRecycleBin();
}