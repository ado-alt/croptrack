// Checks whether the current user's role can access report exports.
export function canExportReports(role) {
    return role === 'admin';
}

// Makes a CSV cell safe by escaping quotes and protecting
// text that could otherwise be interpreted as a spreadsheet formula.
function escapeCsvCell(value) {
    if (value === null || value === undefined) {
        return '""';
    }

    let text = String(value);

    // Protect text values that begin with spreadsheet formula characters.
    // This helps prevent CSV formula injection when files are opened.
    const isTextValue = typeof value === 'string';
    const startsWithFormula = /^[\u0000-\u0020]*[=+\-@]/.test(text);

    if (isTextValue && startsWithFormula) {
        text = `'${text}`;
    }

    // Escape existing quotation marks by doubling them.
    // Wrap every value in quotes so commas and line breaks remain valid.
    return `"${text.replace(/"/g, '""')}"`;
}

// Converts the report headers and records into CSV text.
export function buildCsv(headers, rows) {
    const allRows = [headers, ...rows];

    const csvContent = allRows
        .map(row => row.map(escapeCsvCell).join(','))
        .join('\r\n');

    // Add a final line break for better compatibility with spreadsheet apps.
    return `${csvContent}\r\n`;
}