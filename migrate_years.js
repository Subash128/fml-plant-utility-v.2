// ===================================================================
// FML Plant Dashboard – Year Expansion Migration
// Expands data files from 3 years to 22 years (FY 2024-25 → FY 2045-46)
// Safe to run multiple times (idempotent)
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups', 'pre-migration');

const FY_START = 2024;
const FY_END = 2045;
const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];

function getFYKey(startYear) {
    return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

function generateMonthRecords(yearKey) {
    const parts = yearKey.split('-');
    const startY = parts[0].slice(-2);
    const endY = parts[1];
    return FY_MONTHS.map((m, i) => ({
        sno: i + 1,
        month: `${m}-${i < 9 ? startY : endY}`,
    }));
}

// ======================== SCAFFOLD GENERATORS ========================

function scaffoldTneb(yearKey) {
    return {
        year: yearKey,
        label: 'TNEB Power Consumption',
        unit: 'kWh',
        records: generateMonthRecords(yearKey).map(r => ({ ...r, monthly_kwh: 0, remarks: '' })),
        total_kwh: 0,
    };
}

function scaffoldSolar(yearKey) {
    return {
        year: yearKey,
        label: 'Solar Power Generation',
        unit: 'kWh',
        records: generateMonthRecords(yearKey).map(r => ({
            ...r, monthly_import: 0, monthly_export: 0, total_generation: 0, remarks: '',
        })),
        total_import: 0,
        total_export: 0,
        total_generation: 0,
    };
}

function scaffoldWater(yearKey) {
    return {
        year: yearKey,
        label: 'Water Consumption',
        unit: 'KL',
        records: generateMonthRecords(yearKey).map(r => ({ ...r, consumption_kl: 0, source: '', remarks: '' })),
        total_kl: 0,
    };
}

function scaffoldPercentages(yearKey) {
    const emptyRecords = generateMonthRecords(yearKey).map(r => ({
        ...r, total_ab: 0, eb_pct: 0, solar_pct: 0,
    }));
    return {
        year: yearKey,
        consumption_basis: {
            label: 'TNEB Power and Solar Power percentage in terms of solar consumption',
            records: JSON.parse(JSON.stringify(emptyRecords)),
        },
        generation_basis: {
            label: 'EB Green Energy and Solar Power percentage in terms of total solar generation',
            records: JSON.parse(JSON.stringify(emptyRecords)),
        },
    };
}

// ======================== MIGRATION ========================

function backupFile(filePath) {
    if (!fs.existsSync(filePath)) return;
    if (!fs.existsSync(BACKUP_DIR)) {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }
    const backupPath = path.join(BACKUP_DIR, path.basename(filePath));
    fs.copyFileSync(filePath, backupPath);
    console.log(`  📦 Backup: ${path.basename(filePath)} → backups/pre-migration/`);
}

function migrateFile(filePath, scaffoldFn) {
    const fileName = path.basename(filePath);
    console.log(`\n📄 Processing ${fileName}...`);

    // Read existing data
    let data = {};
    if (fs.existsSync(filePath)) {
        data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }

    // Count existing years with data
    const existingYears = Object.keys(data);
    const yearsWithData = existingYears.filter(y => {
        const yearData = data[y];
        if (!yearData || !yearData.records) return false;
        return yearData.records.some(r => {
            return Object.values(r).some(v => typeof v === 'number' && v > 0);
        });
    });

    console.log(`  📊 Existing years: ${existingYears.length} (${yearsWithData.length} with data)`);

    // Generate all 22 years
    let newCount = 0;
    for (let y = FY_START; y <= FY_END; y++) {
        const key = getFYKey(y);
        if (!data[key]) {
            data[key] = scaffoldFn(key);
            newCount++;
        }
    }

    // Sort by year key
    const sorted = {};
    const allKeys = Object.keys(data).sort((a, b) => {
        const aYear = parseInt(a.split('-')[0]);
        const bYear = parseInt(b.split('-')[0]);
        return aYear - bYear;
    });
    allKeys.forEach(k => { sorted[k] = data[k]; });

    // Write back
    fs.writeFileSync(filePath, JSON.stringify(sorted, null, 2), 'utf8');
    console.log(`  ✅ Added ${newCount} new year(s). Total: ${allKeys.length} years.`);
    console.log(`  📅 Range: ${allKeys[0]} → ${allKeys[allKeys.length - 1]}`);
}

// ======================== RUN ========================

console.log('═══════════════════════════════════════════════════');
console.log('  FML Plant Dashboard – Year Expansion Migration');
console.log(`  Range: FY ${getFYKey(FY_START)} → FY ${getFYKey(FY_END)}`);
console.log('═══════════════════════════════════════════════════');

// Backup first
console.log('\n🔒 Creating backups...');
backupFile(path.join(DATA_DIR, 'tneb.json'));
backupFile(path.join(DATA_DIR, 'solar.json'));
backupFile(path.join(DATA_DIR, 'water.json'));
backupFile(path.join(DATA_DIR, 'percentages.json'));

// Migrate each file
migrateFile(path.join(DATA_DIR, 'tneb.json'), scaffoldTneb);
migrateFile(path.join(DATA_DIR, 'solar.json'), scaffoldSolar);
migrateFile(path.join(DATA_DIR, 'water.json'), scaffoldWater);
migrateFile(path.join(DATA_DIR, 'percentages.json'), scaffoldPercentages);

// Ensure audit.json exists
const auditPath = path.join(DATA_DIR, 'audit.json');
if (!fs.existsSync(auditPath)) {
    fs.writeFileSync(auditPath, '[]', 'utf8');
    console.log('\n📋 Created audit.json');
}

console.log('\n✅ Migration complete! All data preserved.');
console.log('═══════════════════════════════════════════════════\n');
