import { supabase } from './supabase.js';
import { canExportReports } from '../mjs/reports-core.mjs';

const reportButtons = Array.from(
    document.querySelectorAll('[data-report-kind]')
);

// Keeps the existing Excel buttons and adds a matching CSV button for each report.
const csvReportButtons = [];

reportButtons.forEach((excelButton) => {
    const reportKind = excelButton.dataset.reportKind;
    const baseLabel = excelButton.textContent.trim();

    excelButton.dataset.reportFormat = 'xlsx';
    excelButton.textContent = `${baseLabel} (Excel)`;

    const csvButton = document.createElement('button');
    csvButton.type = 'button';
    csvButton.className = excelButton.className;
    csvButton.dataset.reportKind = reportKind;
    csvButton.dataset.reportFormat = 'csv';
    csvButton.textContent = `${baseLabel} (CSV)`;
    csvButton.setAttribute(
        'aria-label',
        `${baseLabel} as CSV`
    );

    excelButton.insertAdjacentElement('afterend', csvButton);
    csvReportButtons.push(csvButton);
});

reportButtons.push(...csvReportButtons);

const reportStatus = document.getElementById('reportStatus');
const reportSection = document.getElementById('reports');
const reportNavLink = document.getElementById('reportsNavLink');

const PAGE_SIZE = 1000;

// Defines the database fields, Excel headings, and column widths.
const REPORTS = {
    crops: {
        label: 'crop records',
        filename: 'crops',
        sheetName: 'Crop Records',

        columns: [
            'Field',
            'Crop type',
            'Planting date',
            'Harvest date',
            'Status',
        ],

        columnWidths: [16, 30, 20, 20, 16],

        table: 'crops',
        select: 'id, field_id, crop_type, planting_date, harvest_date, status, deleted_at',
        dateColumn: 'planting_date',
        deletedAtColumn: 'deleted_at',

        toRow: (record, fieldName) => [
            fieldName,
            record.crop_type,
            formatDate(record.planting_date),
            formatDate(record.harvest_date),
            record.status,
        ],
    },

    inputs: {
        label: 'farm input records',
        filename: 'farm-inputs',
        sheetName: 'Farm Inputs',

        columns: [
            'Field',
            'Input date',
            'Type',
            'Item',
            'Amount',
        ],

        columnWidths: [16, 20, 18, 32, 16],

        table: 'farm_inputs',
        select: 'id, field_id, input_date, type, item, amount, deleted_at',
        dateColumn: 'input_date',
        deletedAtColumn: 'deleted_at',

        toRow: (record, fieldName) => [
            fieldName,
            formatDate(record.input_date),
            record.type,
            record.item,
            record.amount,
        ],
    },

    readings: {
        label: 'sensor readings',
        filename: 'sensor-readings',
        sheetName: 'Sensor Readings',

        columns: [
            'Field',
            'Soil moisture (%)',
            'Temperature (°C)',
            'Humidity (% RH)',
            'Recorded at (Philippine time)',
        ],

        columnWidths: [16, 22, 22, 18, 36],

        table: 'sensor_readings',
        select: 'id, field_id, moisture, temperature, humidity, read_at',
        dateColumn: 'read_at',

        toRow: (record, fieldName) => [
            fieldName,
            record.moisture,
            record.temperature,
            record.humidity ?? 'Not recorded',
            formatManilaDateTime(record.read_at),
        ],
    },
};

// Displays export progress, success messages, and errors.
function setReportStatus(message, isError = false) {
    if (!reportStatus) return;

    reportStatus.textContent = message;

    reportStatus.classList.toggle(
        'report-status-error',
        isError
    );
}

// Checks the current Supabase session and Admin role.
async function getReportAccess() {
    const {
        data: authData,
        error: authError,
    } = await supabase.auth.getUser();

    if (authError) throw authError;

    const user = authData?.user;

    if (!user) {
        throw new Error(
            'Your session has expired. Please sign in again.'
        );
    }

    const {
        data: profile,
        error: profileError,
    } = await supabase
        .from('profiles')
        .select('id, role')
        .eq('id', user.id)
        .maybeSingle();

    if (profileError) throw profileError;

    if (!profile || !canExportReports(profile.role)) {
        throw new Error(
            'Only Admin accounts can export reports.'
        );
    }

    return profile;
}

// Retrieves records in pages so exports include more than 1,000 rows.
async function fetchAllRows(createQuery) {
    const records = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
        const {
            data,
            error,
        } = await createQuery().range(
            offset,
            offset + PAGE_SIZE - 1
        );

        if (error) throw error;

        const page = data || [];

        records.push(...page);

        if (page.length < PAGE_SIZE) break;
    }

    return records;
}

// Retrieves fields visible to the authenticated Admin under RLS.
async function loadPermittedFields() {
    return fetchAllRows(() => {
        return supabase
            .from('fields')
            .select('id, name')
            .order('id', { ascending: true });
    });
}

// Removes soft-deleted rows before they reach an exported file.
function keepActiveRecords(report, records) {
    if (!report.deletedAtColumn) {
        return records;
    }

    return records.filter((record) => {
        if (!Object.prototype.hasOwnProperty.call(record, report.deletedAtColumn)) {
            throw new Error(
                `The ${report.table} report did not return ${report.deletedAtColumn}. Refresh the page and try again.`
            );
        }

        return record[report.deletedAtColumn] === null;
    });
}

// Retrieves report records belonging to the selected fields.
async function loadReportRecords(report, fieldIds) {
    const records = await fetchAllRows(() => {
        let query = supabase
            .from(report.table)
            .select(report.select)
            .in('field_id', fieldIds);

        // Filters soft-deleted rows in Supabase before pagination.
        if (report.deletedAtColumn) {
            query = query.is(report.deletedAtColumn, null);
        }

        return query.order('id', { ascending: true });
    });

    // Applies a second active-record check before export.
    return keepActiveRecords(report, records);
}

// Sorts records from newest to oldest.
function sortNewestFirst(records, dateColumn) {
    return [...records].sort((first, second) => {
        const dateComparison = String(
            second[dateColumn] || ''
        ).localeCompare(
            String(first[dateColumn] || '')
        );

        if (dateComparison !== 0) {
            return dateComparison;
        }

        return String(second.id).localeCompare(
            String(first.id),
            undefined,
            { numeric: true }
        );
    });
}

// Converts database dates into a readable format.
function formatDate(value) {
    if (!value) return '';

    const date = new Date(`${value}T00:00:00Z`);

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    return new Intl.DateTimeFormat('en-PH', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    }).format(date);
}

// Converts sensor timestamps into Philippine time.
function formatManilaDateTime(value) {
    if (!value) return '';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    return new Intl.DateTimeFormat('en-PH', {
        timeZone: 'Asia/Manila',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
    }).format(date);
}

// Protects text that could be interpreted as a spreadsheet formula.
function safeExcelValue(value) {
    if (value === null || value === undefined) {
        return '';
    }

    if (typeof value !== 'string') {
        return value;
    }

    const startsWithFormula =
        /^[\u0000-\u0020]*[=+\-@]/.test(value);

    return startsWithFormula ? `'${value}` : value;
}

// Creates an Excel worksheet with readable column widths.
function createWorksheet(report, rows) {
    const worksheetData = [
        report.columns,
        ...rows.map((row) =>
            row.map(safeExcelValue)
        ),
    ];

    const worksheet = window.XLSX.utils.aoa_to_sheet(
        worksheetData
    );

    worksheet['!cols'] = report.columnWidths.map((width) => ({
        wch: width,
        wpx: Math.round(width * 7 + 5),
    }));

    worksheet['!autofilter'] = {
        ref: worksheet['!ref'],
    };

    worksheet['!rows'] = [
        { hpt: 26 },
    ];

    return worksheet;
}

// Creates and downloads the Excel workbook.
function downloadExcel(report, rows) {
    const XLSX = window.XLSX;

    if (!XLSX || !XLSX.utils) {
        throw new Error(
            'Excel export library is unavailable. Refresh the dashboard and try again.'
        );
    }

    const worksheet = createWorksheet(report, rows);
    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
        workbook,
        worksheet,
        report.sheetName
    );

    workbook.Props = {
        Title: `CropTrack ${report.label}`,
        Subject: 'CropTrack farm records',
        Author: 'CropTrack',
    };

    const filename =
        `croptrack-${report.filename}-${getManilaDateKey()}.xlsx`;

    XLSX.writeFile(workbook, filename, {
        bookType: 'xlsx',
        compression: true,
    });
}

// Escapes CSV values and protects against spreadsheet formula injection.
function escapeCsvValue(value) {
    const safeValue = safeExcelValue(value);

    if (safeValue === '') {
        return '';
    }

    const text = String(safeValue);

    if (/[",\r\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
    }

    return text;
}

// Builds CSV content with CRLF row endings.
function createCsvContent(report, rows) {
    return [report.columns, ...rows]
        .map((row) => row.map(escapeCsvValue).join(','))
        .join('\r\n') + '\r\n';
}

// Creates and downloads a UTF-8 CSV file.
function downloadCsv(report, rows) {
    const csvContent = createCsvContent(report, rows);

    const blob = new Blob(
        ['\uFEFF', csvContent],
        { type: 'text/csv;charset=utf-8;' }
    );

    const downloadUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = downloadUrl;
    link.download =
        `croptrack-${report.filename}-${getManilaDateKey()}.csv`;
    link.hidden = true;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    window.setTimeout(() => {
        window.URL.revokeObjectURL(downloadUrl);
    }, 0);
}

// Gets the current date using the Philippines time zone.
function getManilaDateKey() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());

    const values = Object.fromEntries(
        parts.map((part) => [
            part.type,
            part.value,
        ])
    );

    return `${values.year}-${values.month}-${values.day}`;
}

// Retrieves the selected report and generates the requested file.
async function exportReport(kind, format = 'xlsx') {
    const report = REPORTS[kind];

    if (!report) {
        setReportStatus(
            'That report type is not available.',
            true
        );

        return;
    }

    if (!['xlsx', 'csv'].includes(format)) {
        setReportStatus(
            'That export format is not supported.',
            true
        );

        return;
    }

    const originalLabels = reportButtons.map(
        (button) => button.textContent
    );

    reportButtons.forEach((button) => {
        button.disabled = true;
    });

    const activeButton = reportButtons.find(
        (button) =>
            button.dataset.reportKind === kind &&
            button.dataset.reportFormat === format
    );

    if (activeButton) {
        activeButton.textContent =
            format === 'csv' ? 'Preparing CSV…' : 'Preparing Excel…';
    }

    setReportStatus(
        `Loading ${report.label} from Supabase…`
    );

    try {
        await getReportAccess();

        const fields = await loadPermittedFields();

        if (fields.length === 0) {
            setReportStatus(
                'No fields are available to include in this report.'
            );

            return;
        }

        const fieldNames = new Map(
            fields.map((field) => [
                field.id,
                field.name,
            ])
        );

        const fieldIds = fields.map(
            (field) => field.id
        );

        const records = await loadReportRecords(
            report,
            fieldIds
        );

        if (records.length === 0) {
            setReportStatus(
                `No ${report.label} were found. No file was downloaded.`
            );

            return;
        }

        const rows = sortNewestFirst(
            records,
            report.dateColumn
        ).map((record) => {
            const fieldName =
                fieldNames.get(record.field_id) ||
                `Field ${record.field_id}`;

            return report.toRow(
                record,
                fieldName
            );
        });

        // Selects the actual file format based on the clicked button.
        if (format === 'csv') {
            downloadCsv(report, rows);
        } else {
            downloadExcel(report, rows);
        }

        const formatLabel = format === 'csv' ? 'CSV' : 'Excel';

        setReportStatus(
            `Export complete: ${records.length.toLocaleString('en-PH')} ${report.label} exported to ${formatLabel}.`
        );

    } catch (error) {
        console.error(
            `CropTrack ${kind} (${format}) report export failed:`,
            error
        );

        setReportStatus(
            error?.message ||
                `Unable to export ${report.label}. Please try again.`,
            true
        );

    } finally {
        reportButtons.forEach((button, index) => {
            button.disabled = false;
            button.textContent = originalLabels[index];
        });
    }
}

// Shows the Reports section only after confirming Admin access.
async function initializeReports() {
    try {
        await getReportAccess();

        if (reportSection) {
            reportSection.hidden = false;
        }

        if (reportNavLink) {
            reportNavLink.hidden = false;
        }

        setReportStatus(
            'Select a report to start the export.'
        );

    } catch (error) {
        if (reportSection) {
            reportSection.hidden = true;
        }

        if (reportNavLink) {
            reportNavLink.hidden = true;
        }

        if (
            error?.message !==
            'Only Admin accounts can export reports.'
        ) {
            console.warn(
                'CropTrack Reports access is unavailable:',
                error
            );
        }
    }
}

// Connects each report button to its matching export.
reportButtons.forEach((button) => {
    button.addEventListener('click', () => {
        void exportReport(
            button.dataset.reportKind,
            button.dataset.reportFormat || 'xlsx'
        );
    });
});

// Checks report access when the dashboard loads.
void initializeReports();