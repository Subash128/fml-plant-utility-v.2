// ===================================================================
// Force Motors Plant Dashboard – Data Entry Logic (Production v2.0)
// ===================================================================

'use strict';

document.addEventListener('DOMContentLoaded', async () => {
    if (!requireAuth('entry')) return;
    const user = getUser();
    initSidebar(user);
    initTabs();
    populateMonthSelects();
    updateEntryTitles();
    await loadAllRecords();
});

// ======================== DYNAMIC TITLES ========================
function updateEntryTitles() {
    const fy = getCurrentFY();
    const titleMap = {
        'entry-header-meta': `Monthly Utility Data Entry • FY ${fy}`,
        'tneb-section-title': `⚡ TNEB Power Consumption Entry`,
        'solar-section-title': `☀️ Solar Power Generation Entry`,
        'water-section-title': `💧 Water Consumption Entry`,
        'records-section-title': `📋 All Records – FY ${fy}`,
    };
    Object.entries(titleMap).forEach(([id, text]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    });

    // Update badges
    document.querySelectorAll('.fy-badge').forEach(el => {
        el.textContent = `FY ${fy}`;
    });
}

// ======================== SECTION NAV ========================
function showEntrySection(sectionId) {
    document.querySelectorAll('main > section').forEach(s => s.style.display = 'none');
    const target = document.getElementById('sec-' + sectionId);
    if (target) target.style.display = 'block';

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelector(`.nav-item[data-section="${sectionId}"]`)?.classList.add('active');
    document.querySelector('.sidebar')?.classList.remove('open');
}

// ======================== MONTH SELECT ========================
function populateMonthSelects() {
    const selects = ['tneb-month', 'solar-month', 'water-month'];
    const months = getFYMonths();
    selects.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = '<option value="">Select Month</option>' +
            months.map(m => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`).join('');
    });
}

// ======================== LOAD ALL RECORDS ========================
async function loadAllRecords() {
    try {
        const yr = getCurrentFY();
        const [tneb, solar, water] = await Promise.all([
            apiGet('/api/data/tneb?year=' + yr),
            apiGet('/api/data/solar?year=' + yr),
            apiGet('/api/data/water?year=' + yr)
        ]);
        if (tneb && tneb.records) renderTnebRecords(tneb.records);
        if (solar && solar.records) renderSolarRecords(solar.records);
        if (water && water.records) renderWaterRecords(water.records);
    } catch (err) {
        showToast('Failed to load records', 'error');
        console.error('Load records error:', err);
    }
}

// ======================== CLIENT VALIDATION ========================
function validateEntryField(value, fieldName, min = 0) {
    const num = Number(value);
    if (isNaN(num)) {
        showToast(`${fieldName} must be a valid number`, 'error');
        return false;
    }
    if (num < min) {
        showToast(`${fieldName} cannot be negative`, 'error');
        return false;
    }
    if (num > 999999999) {
        showToast(`${fieldName} value is too large`, 'error');
        return false;
    }
    return true;
}

function confirmOverwrite(month, currentValue) {
    if (currentValue > 0) {
        return confirm(`⚠️ ${month} already has data (${formatNumber(currentValue)}). Do you want to overwrite it?`);
    }
    return true;
}

// ======================== TNEB ========================
async function submitTneb(e) {
    e.preventDefault();
    const btn = document.getElementById('tnebSubmitBtn');

    const month = document.getElementById('tneb-month').value;
    const kwhValue = document.getElementById('tneb-kwh').value;
    const remarks = document.getElementById('tneb-remarks').value;

    if (!month) {
        showToast('Please select a month', 'error');
        return;
    }
    if (!validateEntryField(kwhValue, 'Monthly kWh')) return;

    btn.disabled = true;
    btn.innerHTML = '<div class="spinner"></div> Saving...';

    try {
        const sno = getFYMonths().indexOf(month) + 1;
        const result = await apiPost('/api/data/tneb', {
            year: getCurrentFY(),
            sno,
            month,
            monthly_kwh: kwhValue,
            remarks: remarks
        });
        if (result?.success) {
            showToast(`TNEB data for ${month} saved successfully!`);
            document.getElementById('tnebForm').reset();
            if (result.data && result.data.records) {
                renderTnebRecords(result.data.records);
            }
        }
    } catch (err) {
        showToast(err.message || 'Failed to save TNEB data', 'error');
    }

    btn.disabled = false;
    btn.innerHTML = '💾 Save TNEB Data';
}

function renderTnebRecords(records) {
    if (!Array.isArray(records)) return;
    const tbody = document.getElementById('tnebRecords');
    const tbodyAll = document.getElementById('tnebRecordsAll');

    const html = records.map(r => `
        <tr>
            <td>${r.sno}</td>
            <td>${escapeHTML(r.month)}</td>
            <td class="value">${formatNumber(r.monthly_kwh || 0)}</td>
            <td class="remarks">${escapeHTML(r.remarks || '-')}</td>
            <td><button class="btn btn-secondary btn-sm" onclick="editTneb('${escapeHTML(r.month)}', ${r.monthly_kwh || 0}, '${escapeHTML((r.remarks || '').replace(/'/g, "\\'"))}')">✏️ Edit</button></td>
        </tr>
    `).join('');

    if (tbody) tbody.innerHTML = html;
    if (tbodyAll) tbodyAll.innerHTML = records.map(r => `
        <tr>
            <td>${r.sno}</td><td>${escapeHTML(r.month)}</td>
            <td class="value">${formatNumber(r.monthly_kwh || 0)}</td>
            <td class="remarks">${escapeHTML(r.remarks || '-')}</td>
        </tr>
    `).join('');
}

function editTneb(month, kwh, remarks) {
    document.getElementById('tneb-month').value = month;
    document.getElementById('tneb-kwh').value = kwh;
    document.getElementById('tneb-remarks').value = remarks;
    showEntrySection('tneb');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Editing ${month} – update values and save`, 'warning');
}

// ======================== SOLAR ========================
async function submitSolar(e) {
    e.preventDefault();
    const btn = document.getElementById('solarSubmitBtn');

    const month = document.getElementById('solar-month').value;
    const importVal = document.getElementById('solar-import').value;
    const exportVal = document.getElementById('solar-export').value;
    const remarks = document.getElementById('solar-remarks').value;

    if (!month) {
        showToast('Please select a month', 'error');
        return;
    }
    if (!validateEntryField(importVal, 'Monthly Import')) return;
    if (!validateEntryField(exportVal, 'Monthly Export')) return;

    btn.disabled = true;
    btn.innerHTML = '<div class="spinner"></div> Saving...';

    try {
        const sno = getFYMonths().indexOf(month) + 1;
        const result = await apiPost('/api/data/solar', {
            year: getCurrentFY(),
            sno,
            month,
            monthly_import: importVal,
            monthly_export: exportVal,
            remarks: remarks
        });
        if (result?.success) {
            showToast(`Solar data for ${month} saved successfully!`);
            document.getElementById('solarForm').reset();
            if (result.data && result.data.records) {
                renderSolarRecords(result.data.records);
            }
        }
    } catch (err) {
        showToast(err.message || 'Failed to save solar data', 'error');
    }

    btn.disabled = false;
    btn.innerHTML = '💾 Save Solar Data';
}

function renderSolarRecords(records) {
    if (!Array.isArray(records)) return;
    const tbody = document.getElementById('solarRecords');
    const tbodyAll = document.getElementById('solarRecordsAll');

    const html = records.map(r => `
        <tr>
            <td>${r.sno}</td>
            <td>${escapeHTML(r.month)}</td>
            <td class="value">${formatNumber(r.monthly_import || 0)}</td>
            <td class="value">${formatNumber(r.monthly_export || 0)}</td>
            <td class="value">${formatNumber(r.total_generation || 0)}</td>
            <td class="remarks">${escapeHTML(r.remarks || '-')}</td>
            <td><button class="btn btn-secondary btn-sm" onclick="editSolar('${escapeHTML(r.month)}', ${r.monthly_import || 0}, ${r.monthly_export || 0}, '${escapeHTML((r.remarks || '').replace(/'/g, "\\'"))}')">✏️ Edit</button></td>
        </tr>
    `).join('');

    if (tbody) tbody.innerHTML = html;
    if (tbodyAll) tbodyAll.innerHTML = records.map(r => `
        <tr>
            <td>${r.sno}</td><td>${escapeHTML(r.month)}</td>
            <td class="value">${formatNumber(r.monthly_import || 0)}</td>
            <td class="value">${formatNumber(r.monthly_export || 0)}</td>
            <td class="value">${formatNumber(r.total_generation || 0)}</td>
            <td class="remarks">${escapeHTML(r.remarks || '-')}</td>
        </tr>
    `).join('');
}

function editSolar(month, imp, exp, remarks) {
    document.getElementById('solar-month').value = month;
    document.getElementById('solar-import').value = imp;
    document.getElementById('solar-export').value = exp;
    document.getElementById('solar-remarks').value = remarks;
    showEntrySection('solar');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Editing ${month} – update values and save`, 'warning');
}

// ======================== WATER ========================
async function submitWater(e) {
    e.preventDefault();
    const btn = document.getElementById('waterSubmitBtn');

    const month = document.getElementById('water-month').value;
    const klValue = document.getElementById('water-kl').value;
    const source = document.getElementById('water-source').value;
    const remarks = document.getElementById('water-remarks').value;

    if (!month) {
        showToast('Please select a month', 'error');
        return;
    }
    if (!validateEntryField(klValue, 'Consumption KL')) return;

    btn.disabled = true;
    btn.innerHTML = '<div class="spinner"></div> Saving...';

    try {
        const sno = getFYMonths().indexOf(month) + 1;
        const result = await apiPost('/api/data/water', {
            year: getCurrentFY(),
            sno,
            month,
            consumption_kl: klValue,
            source: source,
            remarks: remarks
        });
        if (result?.success) {
            showToast(`Water data for ${month} saved successfully!`);
            document.getElementById('waterForm').reset();
            if (result.data && result.data.records) {
                renderWaterRecords(result.data.records);
            }
        }
    } catch (err) {
        showToast(err.message || 'Failed to save water data', 'error');
    }

    btn.disabled = false;
    btn.innerHTML = '💾 Save Water Data';
}

function renderWaterRecords(records) {
    if (!Array.isArray(records)) return;
    const tbody = document.getElementById('waterRecords');
    const tbodyAll = document.getElementById('waterRecordsAll');

    const html = records.map(r => `
        <tr>
            <td>${r.sno}</td>
            <td>${escapeHTML(r.month)}</td>
            <td class="value">${formatNumber(r.consumption_kl || 0)}</td>
            <td>${escapeHTML(r.source || '-')}</td>
            <td class="remarks">${escapeHTML(r.remarks || '-')}</td>
            <td><button class="btn btn-secondary btn-sm" onclick="editWater('${escapeHTML(r.month)}', ${r.consumption_kl || 0}, '${escapeHTML(r.source || '')}', '${escapeHTML((r.remarks || '').replace(/'/g, "\\'"))}')">✏️ Edit</button></td>
        </tr>
    `).join('');

    if (tbody) tbody.innerHTML = html;
    if (tbodyAll) tbodyAll.innerHTML = records.map(r => `
        <tr>
            <td>${r.sno}</td><td>${escapeHTML(r.month)}</td>
            <td class="value">${formatNumber(r.consumption_kl || 0)}</td>
            <td>${escapeHTML(r.source || '-')}</td>
            <td class="remarks">${escapeHTML(r.remarks || '-')}</td>
        </tr>
    `).join('');
}

function editWater(month, kl, source, remarks) {
    document.getElementById('water-month').value = month;
    document.getElementById('water-kl').value = kl;
    document.getElementById('water-source').value = source;
    document.getElementById('water-remarks').value = remarks;
    showEntrySection('water');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Editing ${month} – update values and save`, 'warning');
}
