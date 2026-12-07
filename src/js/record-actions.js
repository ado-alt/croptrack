import {
    buildArchivePayload,
    canManageOwnRecords
} from '../mjs/record-management-core.mjs';

const DIALOG_STYLE = [
    // Centers the dialog even if the site CSS resets margins to 0.
    'position:fixed',
    'inset:0',
    'margin:auto',
    'height:fit-content',
    'width:min(460px,calc(100% - 32px))',
    'max-height:min(85vh,760px)',
    'overflow:auto',
    'border:1px solid #ebe7da',
    'border-radius:16px',
    'padding:24px',
    'color:#16221b',
    'box-shadow:0 20px 60px #0003'
].join(';');

const FIELD_STYLE = [
    'display:grid',
    'gap:6px',
    'font-weight:600'
].join(';');

const CONTROL_STYLE = [
    'width:100%',
    'padding:10px 12px',
    'border:1px solid #d9ded8',
    'border-radius:9px',
    'font:inherit'
].join(';');

const HARVEST_LOCKED_STATUSES = [
    'awaiting_admin_verification',
    'confirmed'
];

export function createRecordActions({
    supabase,
    table,
    rowsElement,
    recordLabel,
    actionHeaderLabel = 'Actions',
    archiveActionLabel = 'Delete',
    actionHeaderKey,
    editTitle,
    fields,
    getContext,
    getRecords,
    buildPayload,
    reload,
    statusElement
}) {
    if (
        !supabase ||
        !table ||
        !rowsElement ||
        !recordLabel ||
        !actionHeaderKey ||
        !Array.isArray(fields) ||
        typeof getContext !== 'function' ||
        typeof getRecords !== 'function' ||
        typeof buildPayload !== 'function' ||
        typeof reload !== 'function'
    ) {
        throw new TypeError(
            'createRecordActions received an incomplete configuration.'
        );
    }

    let listenerAttached = false;
    let dialogSequence = 0;

    // Remembers each crop's last known harvest lock so rows don't flicker on reload.
    const lockCache = new Map();

    function setStatus(message) {
        if (statusElement) {
            statusElement.textContent = message;
        }
    }

    // Adds the Actions column once for an authorized farmer.
    function ensureActionHeader() {
        if (!canManageOwnRecords(getContext())) return;

        const headerRow = rowsElement
            .closest('table')
            ?.querySelector('thead tr');

        if (!headerRow) return;

        const alreadyExists = Array.from(
            headerRow.querySelectorAll('[data-record-action-header]')
        ).some(
            (element) =>
                element.dataset.recordActionHeader === actionHeaderKey
        );

        if (alreadyExists) return;

        const header = document.createElement('th');

        header.scope = 'col';
        header.dataset.recordActionHeader = actionHeaderKey;
        header.textContent = actionHeaderLabel;

        headerRow.appendChild(header);
    }

    // Creates a button without inserting database text as HTML.
    function createActionButton(label, action, record) {
        const button = document.createElement('button');

        button.type = 'button';
        button.className = 'btn ghost';
        button.textContent = label;

        button.dataset.recordAction = action;
        button.dataset.recordId = String(record.id);

        button.setAttribute(
            'aria-label',
            `${label} ${recordLabel}: ${getRecordDescription(record)}`
        );

        if (action === 'archive') {
            button.style.color = '#b54336';
            button.style.borderColor = '#e6b8b1';
        }

        return button;
    }

    // Gets a readable record description for confirmation messages.
    function getRecordDescription(record) {
        if (table === 'crops') {
            return String(record.crop_type || 'unnamed crop');
        }

        if (table === 'farm_inputs') {
            return String(record.item || 'unnamed input');
        }

        return String(record.id);
    }

    // Checks whether a crop has a pending or confirmed harvest report.
    async function getCropHarvestLock(record) {
        if (table !== 'crops') return null;

        const { data, error } = await supabase
            .from('crop_harvest_reports')
            .select('id, status')
            .eq('crop_id', record.id)
            .in('status', HARVEST_LOCKED_STATUSES)
            .order('submitted_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) throw error;

        if (!data) return null;

        if (data.status === 'confirmed') {
            return {
                label: 'Harvest Confirmed',
                message:
                    'This crop has a confirmed harvest report. Editing and removal are locked.'
            };
        }

        if (data.status === 'awaiting_admin_verification') {
            return {
                label: 'Awaiting Admin Verification',
                message:
                    'This crop has a harvest report awaiting Admin verification. Editing and removal are locked until Admin review.'
            };
        }

        return null;
    }

    // Displays a locked state instead of Edit and Remove buttons.
    function showCropHarvestLock(cell, lock) {
        const badge = document.createElement('span');

        badge.className = 'crop-harvest-action-locked';
        badge.textContent = lock.label;
        badge.title = lock.message;

        badge.style.cssText = [
            'display:inline-flex',
            'align-items:center',
            'padding:7px 10px',
            'border-radius:8px',
            'background:#fff3d6',
            'color:#916b20',
            'font-size:11px',
            'font-weight:700'
        ].join(';');

        cell.replaceChildren(badge);
    }

    // Displays a message when harvest status cannot be checked.
    function showHarvestCheckError(cell) {
        const badge = document.createElement('span');

        badge.className = 'crop-harvest-action-locked';
        badge.textContent = 'Unable to verify harvest status';

        badge.title =
            'Editing and removal are disabled because the harvest report status could not be checked.';

        badge.style.cssText = [
            'display:inline-flex',
            'align-items:center',
            'padding:7px 10px',
            'border-radius:8px',
            'background:#f0f1ed',
            'color:#626b64',
            'font-size:11px',
            'font-weight:700'
        ].join(';');

        cell.replaceChildren(badge);
    }

    // Creates action buttons immediately without waiting for the report query.
    function createActionCell(record) {
        if (!canManageOwnRecords(getContext())) return null;

        const cell = document.createElement('td');
        const group = document.createElement('div');

        group.style.cssText =
            'display:flex;flex-wrap:wrap;gap:6px;';

        const editButton = createActionButton(
            'Edit',
            'edit',
            record
        );

        const archiveButton = createActionButton(
            archiveActionLabel,
            'archive',
            record
        );

        group.append(editButton, archiveButton);
        cell.appendChild(group);

        // Report checking happens in the background, not before the first click.
        if (table === 'crops') {
            // Show the last known state immediately so the row does not flicker.
            const cachedLock = lockCache.get(record.id) || null;

            if (cachedLock) {
                showCropHarvestLock(cell, cachedLock);
            }

            void getCropHarvestLock(record)
                .then((lock) => {
                    lockCache.set(record.id, lock);

                    if (!cell.isConnected) return;

                    if (lock) {
                        showCropHarvestLock(cell, lock);
                    } else if (cachedLock) {
                        // The lock was removed, so bring the buttons back.
                        cell.replaceChildren(group);
                    }
                })
                .catch((error) => {
                    console.error(
                        'CropTrack harvest status check failed:',
                        error
                    );

                    if (cell.isConnected) {
                        showHarvestCheckError(cell);
                    }
                });
        }

        return cell;
    }

    // Builds one editable form control from the field configuration.
    function appendFieldControl(form, field, record) {
        const label = document.createElement('label');

        label.style.cssText = FIELD_STYLE;

        label.appendChild(
            document.createTextNode(field.label)
        );

        const control = field.type === 'select'
            ? document.createElement('select')
            : document.createElement('input');

        control.name = field.name;
        control.required = field.required !== false;
        control.style.cssText = CONTROL_STYLE;

        if (field.type === 'select') {
            for (const optionData of field.options || []) {
                const option = document.createElement('option');

                option.value = optionData.value;
                option.textContent = optionData.label;

                control.appendChild(option);
            }
        } else {
            control.type = field.type || 'text';

            if (field.min !== undefined) {
                control.min = field.min;
            }

            if (field.step !== undefined) {
                control.step = field.step;
            }

            if (field.maxLength) {
                control.maxLength = field.maxLength;
            }
        }

        const initialValue = field.value(record);

        control.value =
            initialValue === null || initialValue === undefined
                ? ''
                : String(initialValue);

        label.appendChild(control);
        form.appendChild(label);
    }

    // Opens the Edit dialog immediately.
    function openEditDialog(record) {
        // Only one edit dialog per table at a time.
        if (
            document.querySelector(
                `dialog[data-record-edit="${actionHeaderKey}"]`
            )
        ) {
            return;
        }

        const dialog = document.createElement('dialog');

        dialog.dataset.recordEdit = actionHeaderKey;

        const titleId =
            `${actionHeaderKey}-edit-title-${++dialogSequence}`;

        dialog.setAttribute('aria-labelledby', titleId);
        dialog.style.cssText = DIALOG_STYLE;

        const title = document.createElement('h2');

        title.id = titleId;
        title.textContent = editTitle || `Edit ${recordLabel}`;
        title.style.marginBottom = '16px';

        const form = document.createElement('form');

        // Validation is handled by the existing payload builder.
        form.noValidate = true;
        form.style.cssText = 'display:grid;gap:12px;';

        fields.forEach((field) => {
            appendFieldControl(form, field, record);
        });

        const message = document.createElement('p');

        message.setAttribute('role', 'alert');
        message.setAttribute('aria-live', 'polite');

        message.style.cssText =
            'min-height:1.4em;color:#b54336;font-size:13px;';

        const actionGroup = document.createElement('div');

        actionGroup.style.cssText =
            'display:flex;justify-content:flex-end;gap:8px;';

        const cancelButton = document.createElement('button');

        cancelButton.type = 'button';
        cancelButton.className = 'btn ghost';
        cancelButton.textContent = 'Cancel';

        cancelButton.addEventListener('click', () => {
            dialog.close();
        });

        const saveButton = document.createElement('button');

        saveButton.type = 'submit';
        saveButton.className = 'btn';
        saveButton.textContent = 'Save changes';

        actionGroup.append(cancelButton, saveButton);
        form.append(message, actionGroup);
        dialog.append(title, form);

        document.body.appendChild(dialog);

        dialog.addEventListener(
            'close',
            () => dialog.remove(),
            { once: true }
        );

        let saving = false;

        async function handleEditSubmit(event) {
            event.preventDefault();
            event.stopPropagation();

            if (saving) return;

            const context = getContext();

            if (!canManageOwnRecords(context)) {
                message.textContent =
                    'Only the signed-in farmer can edit this record.';

                return;
            }

            const formValues = Object.fromEntries(
                new FormData(form).entries()
            );

            let payload;

            try {
                payload = buildPayload(formValues);
            } catch (error) {
                message.textContent =
                    error.message || 'Please check the entered values.';

                return;
            }

            saving = true;
            saveButton.disabled = true;
            saveButton.textContent = 'Saving...';
            message.textContent = 'Saving your changes...';

            try {
                // Checks the harvest lock when the Farmer saves.
                if (table === 'crops') {
                    const lock = await getCropHarvestLock(record);

                    if (lock) {
                        message.textContent = lock.message;
                        return;
                    }
                }

                const { data, error } = await supabase
                    .from(table)
                    .update(payload)
                    .eq('id', record.id)
                    .eq('field_id', record.field_id)
                    .is('deleted_at', null)
                    .select('id')
                    .maybeSingle();

                if (error) throw error;

                if (!data) {
                    throw new Error(
                        'This record was not updated. It may have been archived or you may no longer have permission to edit it.'
                    );
                }

                dialog.close();

                setStatus(`· ${recordLabel} updated.`);

                // Refreshes dashboard data, not the entire browser page.
                await reload();

            } catch (error) {
                console.error(
                    `CropTrack ${table} edit failed:`,
                    error
                );

                message.textContent =
                    error?.message ||
                    `Unable to update this ${recordLabel}. Check your connection and permissions.`;

            } finally {
                saving = false;

                if (saveButton.isConnected) {
                    saveButton.disabled = false;
                    saveButton.textContent = 'Save changes';
                }
            }
        }

        form.addEventListener('submit', handleEditSubmit);

        dialog.showModal();
    }

    // Confirms and archives a record instead of physically deleting it.
    async function archiveRecord(record) {
        const context = getContext();

        if (!canManageOwnRecords(context)) {
            throw new Error(
                'Only the signed-in farmer can archive this record.'
            );
        }

        const description = getRecordDescription(record);

        const confirmationMessage = table === 'crops'
            ? `Remove crop “${description}”? You can restore it from Recently Removed.`
            : table === 'farm_inputs'
                ? `Remove farm input “${description}”? You can restore it from Recently Removed.`
                : `${archiveActionLabel} ${recordLabel} “${description}”? It will be archived, not permanently erased.`;

        // Confirmation appears immediately on the first click.
        const confirmed = window.confirm(confirmationMessage);

        if (!confirmed) return;

        if (table === 'crops') {
            const lock = await getCropHarvestLock(record);

            if (lock) {
                throw new Error(lock.message);
            }
        }

        const archivePayload = buildArchivePayload(context.userId);

        const { data, error } = await supabase
            .from(table)
            .update(archivePayload)
            .eq('id', record.id)
            .eq('field_id', record.field_id)
            .is('deleted_at', null)
            .select('id')
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            const {
                data: existingRecord,
                error: lookupError
            } = await supabase
                .from(table)
                .select('id, deleted_at')
                .eq('id', record.id)
                .eq('field_id', record.field_id)
                .maybeSingle();

            if (lookupError) throw lookupError;

            if (!existingRecord) {
                throw new Error(
                    'This record is no longer visible or you do not have permission to archive it.'
                );
            }

            if (existingRecord.deleted_at !== null) {
                throw new Error(
                    'This record has already been archived. Refresh the dashboard.'
                );
            }

            throw new Error(
                'The archive update did not affect this record. No changes were made.'
            );
        }

        setStatus(
            table === 'crops'
                ? '· Crop moved to Recently Removed.'
                : `· ${recordLabel} archived.`
        );

        await reload();

        if (table === 'crops') {
            window.dispatchEvent(
                new CustomEvent('croptrack:crop-archived', {
                    detail: { id: record.id }
                })
            );
        }

        if (table === 'farm_inputs') {
            window.dispatchEvent(
                new CustomEvent('croptrack:farm-input-archived', {
                    detail: { id: record.id }
                })
            );
        }
    }

    // Handles row actions immediately and prevents duplicate archive requests.
    async function handleRowClick(event) {
        const button = event.target?.closest?.(
            'button[data-record-action]'
        );

        if (!button || !rowsElement.contains(button)) return;

        event.preventDefault();
        event.stopPropagation();

        if (button.dataset.processing === 'true') return;

        const context = getContext();

        if (!canManageOwnRecords(context)) {
            window.alert(
                'Only farmer accounts can manage their own records.'
            );

            return;
        }

        const record = (getRecords() || []).find(
            (item) => String(item.id) === button.dataset.recordId
        );

        if (!record) {
            window.alert(
                'This record is no longer available. Refresh the dashboard.'
            );

            return;
        }

        if (button.dataset.recordAction === 'edit') {
            openEditDialog(record);
            return;
        }

        if (button.dataset.recordAction !== 'archive') return;

        button.dataset.processing = 'true';
        button.disabled = true;

        try {
            await archiveRecord(record);

        } catch (error) {
            console.error(
                `CropTrack ${table} archive failed:`,
                error
            );

            window.alert(
                error?.message ||
                `Unable to archive this ${recordLabel}.`
            );

        } finally {
            if (button.isConnected) {
                button.disabled = false;
                delete button.dataset.processing;
            }
        }
    }

    // Delegates clicks so refreshed table rows do not need individual listeners.
    function bind() {
        // The flag lives on the element, so it still works if this file
        // was loaded twice (for example with two different ?v= versions).
        if (
            listenerAttached ||
            rowsElement.dataset.recordActionsBound === 'true'
        ) {
            return;
        }

        rowsElement.addEventListener('click', (event) => {
            void handleRowClick(event);
        });

        listenerAttached = true;
        rowsElement.dataset.recordActionsBound = 'true';
    }

    return Object.freeze({
        ensureActionHeader,
        createActionCell,
        bind
    });
}