const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, 'data');

function generateEmptyRecords(yearFormat) { // e.g. "2024-25"
    const startY = yearFormat.split('-')[0].slice(-2);
    const endY = yearFormat.split('-')[1];
    const months = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
    return months.map((m, i) => ({
        sno: i + 1,
        month: `${m}-${i < 9 ? startY : endY}`
    }));
}

['tneb.json', 'solar.json', 'water.json'].forEach(file => {
    const filePath = path.join(dataDir, file);
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (data['2025-26']) return; // already migrated

    const migrateYear = (yr) => {
        let empty = JSON.parse(JSON.stringify(data));
        empty.year = yr;
        empty.records = generateEmptyRecords(yr).map(r => {
            if (file === 'tneb.json') return { ...r, monthly_kwh: 0, remarks: "" };
            if (file === 'solar.json') return { ...r, monthly_import: 0, monthly_export: 0, total_generation: 0, remarks: "" };
            if (file === 'water.json') return { ...r, consumption_kl: 0, source: "", remarks: "" };
            return r;
        });
        if (file === 'tneb.json') empty.total_kwh = 0;
        if (file === 'solar.json') { empty.total_import = 0; empty.total_export = 0; empty.total_generation = 0; }
        if (file === 'water.json') empty.total_kl = 0;
        return empty;
    };

    const newFormat = {
        "2024-25": migrateYear("2024-25"),
        "2025-26": data,
        "2026-27": migrateYear("2026-27")
    };
    fs.writeFileSync(filePath, JSON.stringify(newFormat, null, 2));
});

// Percentages
const pctPath = path.join(dataDir, 'percentages.json');
const pctData = JSON.parse(fs.readFileSync(pctPath, 'utf8'));
if (!pctData['2025-26']) {
    const migratePct = (yr) => {
        let empty = JSON.parse(JSON.stringify(pctData));
        empty.year = yr;
        const emptyRecs = generateEmptyRecords(yr).map(r => ({ ...r, total_ab: 0, eb_pct: 0, solar_pct: 0 }));
        empty.generation_basis.records = JSON.parse(JSON.stringify(emptyRecs));
        empty.consumption_basis.records = JSON.parse(JSON.stringify(emptyRecs));
        return empty;
    };
    const newPctFormat = {
        "2024-25": migratePct("2024-25"),
        "2025-26": pctData,
        "2026-27": migratePct("2026-27")
    };
    fs.writeFileSync(pctPath, JSON.stringify(newPctFormat, null, 2));
}

console.log('Migration complete');
