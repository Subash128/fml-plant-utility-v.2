// ===================================================================
// Force Motors Plant Dashboard – Dashboard Logic (Production v2.0)
// ===================================================================

'use strict';

let dashboardData = null;
const chartInstances = {};

// ======================== INIT ========================
document.addEventListener('DOMContentLoaded', async () => {
    if (!requireAuth('viewer')) return;
    const user = getUser();
    initSidebar(user);
    initTabs();
    showLoading();
    try {
        dashboardData = await apiGet('/api/dashboard/summary?year=' + getCurrentFY());
        if (dashboardData) {
            renderKPIs();
            renderOverviewCharts();
            renderElectricitySection();
            renderSolarSection();
            renderWaterSection();
            renderComparisonSection();
            renderAllTables();
            updateSectionTitles();
        } else {
            showEmptyState();
        }
    } catch (err) {
        showToast('Failed to load dashboard data', 'error');
        console.error('Dashboard load error:', err);
    }
    hideLoading();
});

// ======================== DYNAMIC SECTION TITLES ========================
function updateSectionTitles() {
    const fy = getCurrentFY();
    const titleMap = {
        'electricity-title': `⚡ TNEB Electricity Consumption – FY ${fy}`,
        'solar-title': `☀️ Solar Power Generation – FY ${fy}`,
        'water-title': `💧 Water Consumption – FY ${fy}`,
        'comparison-title': `📈 EB vs Solar Power Analysis – FY ${fy}`,
        'tables-title': `📋 All Data Tables – FY ${fy}`,
    };
    Object.entries(titleMap).forEach(([id, text]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    });
}

// ======================== EMPTY STATE ========================
function showEmptyState() {
    const fy = getCurrentFY();
    const main = document.querySelector('main');
    if (main) {
        main.innerHTML = `
            <div class="page-header">
                <div>
                    <h1>🏭 Plant Utility Dashboard</h1>
                    <div class="page-meta">Engine Assembly Plant, Chennai</div>
                </div>
            </div>
            <div style="text-align:center; padding: 80px 20px; color: var(--text-tertiary);">
                <div style="font-size: 4rem; margin-bottom: 20px;">📭</div>
                <h2 style="color: var(--text-secondary); margin-bottom: 10px;">No Data Available</h2>
                <p>No records found for FY ${escapeHTML(fy)}. Data entry operators can add data through the entry portal.</p>
            </div>
        `;
        buildYearSelector();
    }
}

// ======================== SECTION NAV ========================
function showSection(sectionId) {
    document.querySelectorAll('main > section').forEach(s => s.style.display = 'none');
    const target = document.getElementById('sec-' + sectionId);
    if (target) target.style.display = 'block';

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelector(`.nav-item[data-section="${sectionId}"]`)?.classList.add('active');

    document.querySelector('.sidebar')?.classList.remove('open');
}

// ======================== KPIs ========================
function renderKPIs() {
    const k = dashboardData.kpis || {};
    animateValue(document.getElementById('kpi-tneb'), 0, k.total_tneb || 0);
    animateValue(document.getElementById('kpi-solar-gen'), 0, k.total_solar_gen || 0);
    animateValue(document.getElementById('kpi-solar-export'), 0, k.total_solar_export || 0);
    animateValue(document.getElementById('kpi-solar-import'), 0, k.total_solar_import || 0);
    animateValue(document.getElementById('kpi-water'), 0, k.total_water || 0);

    const greenEl = document.getElementById('kpi-green-pct');
    if (greenEl) greenEl.textContent = (k.solar_share_pct || 0) + '%';
}

// ======================== OVERVIEW CHARTS ========================
function renderOverviewCharts() {
    const d = dashboardData;
    if (!d || !d.tneb || !d.solar || !d.water || !d.percentages) return;

    const tnebRecords = (d.tneb.records || []).filter(r => (r.monthly_kwh || 0) > 0);
    const months = tnebRecords.map(r => r.month);
    const tnebVals = tnebRecords.map(r => r.monthly_kwh);

    const solarRecords = (d.solar.records || []).filter(r => (r.total_generation || 0) > 0);
    const solarGenVals = solarRecords.map(r => r.total_generation);

    const waterRecords = (d.water.records || []).filter(r => (r.consumption_kl || 0) > 0);
    const waterVals = waterRecords.map(r => r.consumption_kl);
    const waterMonths = waterRecords.map(r => r.month);

    const pctC = d.percentages.consumption_basis
        ? (d.percentages.consumption_basis.records || []).filter(r => (r.total_ab || 0) > 0)
        : [];

    // TNEB Bar
    createChart('chartTnebOverview', 'bar', {
        labels: months,
        datasets: [{
            label: 'TNEB kWh',
            data: tnebVals,
            backgroundColor: createGradient('chartTnebOverview', '#00d4aa', 0.7, 0.1),
            borderColor: '#00d4aa',
            borderWidth: 2,
            borderRadius: 6,
            borderSkipped: false
        }]
    });

    // Solar Line
    createChart('chartSolarOverview', 'line', {
        labels: solarRecords.map(r => r.month),
        datasets: [{
            label: 'Solar Generation kWh',
            data: solarGenVals,
            borderColor: '#3b82f6',
            backgroundColor: createGradient('chartSolarOverview', '#3b82f6', 0.3, 0.02),
            fill: true,
            tension: 0.4,
            pointBackgroundColor: '#3b82f6',
            pointBorderColor: '#fff',
            pointBorderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 7
        }]
    });

    // EB vs Solar % stacked bar
    createChart('chartPctOverview', 'bar', {
        labels: pctC.map(r => r.month),
        datasets: [
            {
                label: 'EB Green Energy %',
                data: pctC.map(r => r.eb_pct || 0),
                backgroundColor: '#f59e0b',
                borderRadius: 4,
                borderSkipped: false
            },
            {
                label: 'Solar %',
                data: pctC.map(r => r.solar_pct || 0),
                backgroundColor: '#00d4aa',
                borderRadius: 4,
                borderSkipped: false
            }
        ]
    }, { scales: { x: { stacked: true }, y: { stacked: true, max: 100 } } });

    // Water Bar
    createChart('chartWaterOverview', 'bar', {
        labels: waterMonths,
        datasets: [{
            label: 'Water (KL)',
            data: waterVals,
            backgroundColor: createGradient('chartWaterOverview', '#06b6d4', 0.7, 0.1),
            borderColor: '#06b6d4',
            borderWidth: 2,
            borderRadius: 6,
            borderSkipped: false
        }]
    });
}

// ======================== ELECTRICITY SECTION ========================
function renderElectricitySection() {
    const d = dashboardData.tneb;
    if (!d || !d.records) return;

    const active = d.records.filter(r => (r.monthly_kwh || 0) > 0);
    const avg = active.length ? Math.round((d.total_kwh || 0) / active.length) : 0;
    const peak = active.length > 0
        ? active.reduce((a, b) => (a.monthly_kwh || 0) > (b.monthly_kwh || 0) ? a : b)
        : { monthly_kwh: 0, month: '-' };

    animateValue(document.getElementById('kpi-tneb2'), 0, d.total_kwh || 0);
    animateValue(document.getElementById('kpi-tneb-avg'), 0, avg);

    const peakEl = document.getElementById('kpi-tneb-peak');
    const peakValEl = document.getElementById('kpi-tneb-peak-val');
    if (peakEl) peakEl.textContent = peak.month || '-';
    if (peakValEl) peakValEl.textContent = formatNumber(peak.monthly_kwh || 0) + ' kWh';

    createChart('chartTnebFull', 'bar', {
        labels: active.map(r => r.month),
        datasets: [{
            label: 'TNEB Consumption (kWh)',
            data: active.map(r => r.monthly_kwh),
            backgroundColor: active.map(r => {
                const max = Math.max(...active.map(a => a.monthly_kwh || 0));
                return (r.monthly_kwh || 0) === max ? '#ef4444' : '#00d4aa';
            }),
            borderWidth: 0,
            borderRadius: 8,
            borderSkipped: false
        }]
    });

    renderTable('tableTneb', d.records, ['sno', 'month', 'monthly_kwh', 'remarks'], { monthly_kwh: 'value', remarks: 'remarks' });
    const foot = document.getElementById('tableTnebFoot');
    if (foot) foot.innerHTML = `<tr><td colspan="2" style="text-align:right;font-weight:700;color:var(--accent-primary);">Total</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.total_kwh || 0)}</td><td></td></tr>`;
}

// ======================== SOLAR SECTION ========================
function renderSolarSection() {
    const d = dashboardData.solar;
    if (!d || !d.records) return;

    const active = d.records.filter(r => (r.total_generation || 0) > 0);
    const exportRatio = (d.total_generation || 0) > 0 ? Math.round(((d.total_export || 0) / d.total_generation) * 100) : 0;

    animateValue(document.getElementById('kpi-solar-gen2'), 0, d.total_generation || 0);
    animateValue(document.getElementById('kpi-solar-imp2'), 0, d.total_import || 0);
    animateValue(document.getElementById('kpi-solar-exp2'), 0, d.total_export || 0);

    const ratioEl = document.getElementById('kpi-solar-ratio');
    if (ratioEl) ratioEl.textContent = exportRatio + '%';

    createChart('chartSolarImpExp', 'bar', {
        labels: active.map(r => r.month),
        datasets: [
            {
                label: 'Import (In-Plant) kWh',
                data: active.map(r => r.monthly_import || 0),
                backgroundColor: '#06b6d4',
                borderRadius: 4,
                borderSkipped: false
            },
            {
                label: 'Export to TNEB kWh',
                data: active.map(r => r.monthly_export || 0),
                backgroundColor: '#8b5cf6',
                borderRadius: 4,
                borderSkipped: false
            }
        ]
    });

    createChart('chartSolarGenTrend', 'line', {
        labels: active.map(r => r.month),
        datasets: [{
            label: 'Total Generation kWh',
            data: active.map(r => r.total_generation || 0),
            borderColor: '#f59e0b',
            backgroundColor: createGradient('chartSolarGenTrend', '#f59e0b', 0.3, 0.02),
            fill: true,
            tension: 0.4,
            pointBackgroundColor: '#f59e0b',
            pointBorderColor: '#fff',
            pointBorderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 7
        }]
    });

    renderTable('tableSolar', d.records, ['sno', 'month', 'monthly_import', 'monthly_export', 'total_generation', 'remarks'], { monthly_import: 'value', monthly_export: 'value', total_generation: 'value', remarks: 'remarks' });
    const foot = document.getElementById('tableSolarFoot');
    if (foot) foot.innerHTML = `<tr><td colspan="2" style="text-align:right;font-weight:700;color:var(--accent-primary);">Total</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.total_import || 0)}</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.total_export || 0)}</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.total_generation || 0)}</td><td></td></tr>`;
}

// ======================== WATER SECTION ========================
function renderWaterSection() {
    const d = dashboardData.water;
    if (!d || !d.records) return;

    const active = d.records.filter(r => (r.consumption_kl || 0) > 0);
    const avg = active.length ? Math.round((d.total_kl || 0) / active.length) : 0;
    const peak = active.length > 0
        ? active.reduce((a, b) => (a.consumption_kl || 0) > (b.consumption_kl || 0) ? a : b)
        : { consumption_kl: 0, month: '-' };

    animateValue(document.getElementById('kpi-water2'), 0, d.total_kl || 0);
    animateValue(document.getElementById('kpi-water-avg'), 0, avg);

    const peakEl = document.getElementById('kpi-water-peak');
    const peakValEl = document.getElementById('kpi-water-peak-val');
    if (peakEl) peakEl.textContent = peak.month || '-';
    if (peakValEl) peakValEl.textContent = formatNumber(peak.consumption_kl || 0) + ' KL';

    createChart('chartWaterFull', 'bar', {
        labels: active.map(r => r.month),
        datasets: [{
            label: 'Water Consumption (KL)',
            data: active.map(r => r.consumption_kl || 0),
            backgroundColor: createGradient('chartWaterFull', '#06b6d4', 0.7, 0.1),
            borderColor: '#06b6d4',
            borderWidth: 2,
            borderRadius: 8,
            borderSkipped: false
        }]
    });

    renderTable('tableWater', d.records, ['sno', 'month', 'consumption_kl', 'source', 'remarks'], { consumption_kl: 'value', remarks: 'remarks' });
    const foot = document.getElementById('tableWaterFoot');
    if (foot) foot.innerHTML = `<tr><td colspan="2" style="text-align:right;font-weight:700;color:var(--accent-primary);">Total</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.total_kl || 0)}</td><td></td><td></td></tr>`;
}

// ======================== COMPARISON SECTION ========================
function renderComparisonSection() {
    const pct = dashboardData.percentages;
    if (!pct || !pct.consumption_basis || !pct.generation_basis) return;

    const consRec = (pct.consumption_basis.records || []).filter(r => (r.total_ab || 0) > 0);
    const genRec = (pct.generation_basis.records || []).filter(r => (r.total_ab || 0) > 0);

    createChart('chartPctConsumption', 'bar', {
        labels: consRec.map(r => r.month),
        datasets: [
            { label: 'EB Green Energy %', data: consRec.map(r => r.eb_pct || 0), backgroundColor: '#f59e0b', borderRadius: 4, borderSkipped: false },
            { label: 'Solar %', data: consRec.map(r => r.solar_pct || 0), backgroundColor: '#00d4aa', borderRadius: 4, borderSkipped: false }
        ]
    }, { scales: { x: { stacked: true }, y: { stacked: true, max: 100 } } });

    createChart('chartPctGeneration', 'bar', {
        labels: genRec.map(r => r.month),
        datasets: [
            { label: 'EB %', data: genRec.map(r => r.eb_pct || 0), backgroundColor: '#3b82f6', borderRadius: 4, borderSkipped: false },
            { label: 'Solar %', data: genRec.map(r => r.solar_pct || 0), backgroundColor: '#f59e0b', borderRadius: 4, borderSkipped: false }
        ]
    }, { scales: { x: { stacked: true }, y: { stacked: true, max: 100 } } });

    createChart('chartTotalAB', 'line', {
        labels: consRec.map(r => r.month),
        datasets: [
            {
                label: 'Consumption Basis (A+B)',
                data: consRec.map(r => r.total_ab || 0),
                borderColor: '#00d4aa',
                backgroundColor: 'transparent',
                tension: 0.4,
                pointRadius: 4,
                pointHoverRadius: 7,
                pointBackgroundColor: '#00d4aa',
                pointBorderColor: '#fff',
                pointBorderWidth: 2
            },
            {
                label: 'Generation Basis (A+B)',
                data: genRec.map(r => r.total_ab || 0),
                borderColor: '#8b5cf6',
                backgroundColor: 'transparent',
                tension: 0.4,
                pointRadius: 4,
                pointHoverRadius: 7,
                pointBackgroundColor: '#8b5cf6',
                pointBorderColor: '#fff',
                pointBorderWidth: 2
            }
        ]
    });

    // Pie chart
    const avgEB = consRec.length > 0 ? Math.round(consRec.reduce((s, r) => s + (r.eb_pct || 0), 0) / consRec.length) : 0;
    const avgSolar = consRec.length > 0 ? 100 - avgEB : 0;

    createChart('chartPieMix', 'doughnut', {
        labels: ['EB Green Energy', 'Solar Power'],
        datasets: [{
            data: [avgEB, avgSolar],
            backgroundColor: ['#f59e0b', '#00d4aa'],
            borderColor: '#0c1120',
            borderWidth: 3,
            hoverOffset: 10
        }]
    }, {
        cutout: '65%',
        scales: {},
        plugins: { legend: { position: 'bottom' } }
    });

    renderTable('tablePctConsumption', consRec, ['sno', 'month', 'total_ab', 'eb_pct', 'solar_pct'], { total_ab: 'value', eb_pct: 'value', solar_pct: 'value' });
    renderTable('tablePctGeneration', genRec, ['sno', 'month', 'total_ab', 'eb_pct', 'solar_pct'], { total_ab: 'value', eb_pct: 'value', solar_pct: 'value' });
}

// ======================== ALL TABLES SECTION ========================
function renderAllTables() {
    const d = dashboardData;
    if (!d) return;

    if (d.tneb && d.tneb.records) {
        renderTable('tableTnebAll', d.tneb.records, ['sno', 'month', 'monthly_kwh', 'remarks'], { monthly_kwh: 'value', remarks: 'remarks' });
        const foot = document.getElementById('tableTnebAllFoot');
        if (foot) foot.innerHTML = `<tr><td colspan="2" style="text-align:right;font-weight:700;color:var(--accent-primary);">Total</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.tneb.total_kwh || 0)}</td><td></td></tr>`;
    }

    if (d.solar && d.solar.records) {
        renderTable('tableSolarAll', d.solar.records, ['sno', 'month', 'monthly_import', 'monthly_export', 'total_generation', 'remarks'], { monthly_import: 'value', monthly_export: 'value', total_generation: 'value', remarks: 'remarks' });
        const foot = document.getElementById('tableSolarAllFoot');
        if (foot) foot.innerHTML = `<tr><td colspan="2" style="text-align:right;font-weight:700;color:var(--accent-primary);">Total</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.solar.total_import || 0)}</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.solar.total_export || 0)}</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.solar.total_generation || 0)}</td><td></td></tr>`;
    }

    if (d.water && d.water.records) {
        renderTable('tableWaterAll', d.water.records, ['sno', 'month', 'consumption_kl', 'source', 'remarks'], { consumption_kl: 'value', remarks: 'remarks' });
        const foot = document.getElementById('tableWaterAllFoot');
        if (foot) foot.innerHTML = `<tr><td colspan="2" style="text-align:right;font-weight:700;color:var(--accent-primary);">Total</td><td class="value" style="color:var(--accent-primary)">${formatNumber(d.water.total_kl || 0)}</td><td></td><td></td></tr>`;
    }

    if (d.percentages) {
        const consRec = d.percentages.consumption_basis ? (d.percentages.consumption_basis.records || []).filter(r => (r.total_ab || 0) > 0) : [];
        const genRec = d.percentages.generation_basis ? (d.percentages.generation_basis.records || []).filter(r => (r.total_ab || 0) > 0) : [];
        renderTable('tablePctConsAll', consRec, ['sno', 'month', 'total_ab', 'eb_pct', 'solar_pct'], { total_ab: 'value', eb_pct: 'value', solar_pct: 'value' });
        renderTable('tablePctGenAll', genRec, ['sno', 'month', 'total_ab', 'eb_pct', 'solar_pct'], { total_ab: 'value', eb_pct: 'value', solar_pct: 'value' });
    }
}

// ======================== HELPERS ========================
function createChart(canvasId, type, data, extraOptions = {}) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return null;

    if (chartInstances[canvasId]) {
        chartInstances[canvasId].destroy();
        delete chartInstances[canvasId];
    }

    const defaults = getChartDefaults();
    const options = deepMerge(defaults, extraOptions);

    if (type === 'pie' || type === 'doughnut') {
        delete options.scales;
    }

    try {
        chartInstances[canvasId] = new Chart(canvas.getContext('2d'), { type, data, options });
        return chartInstances[canvasId];
    } catch (err) {
        console.error(`Failed to create chart: ${canvasId}`, err);
        return null;
    }
}

function createGradient(canvasId, color, startAlpha, endAlpha) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return color;
    try {
        const ctx = canvas.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, 0, canvas.parentElement?.offsetHeight || 300);
        gradient.addColorStop(0, hexToRgba(color, startAlpha));
        gradient.addColorStop(1, hexToRgba(color, endAlpha));
        return gradient;
    } catch {
        return color;
    }
}

function hexToRgba(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
}

function deepMerge(target, source) {
    const output = { ...target };
    for (const key of Object.keys(source)) {
        if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
            output[key] = deepMerge(output[key] || {}, source[key]);
        } else {
            output[key] = source[key];
        }
    }
    return output;
}

function renderTable(tbodyId, records, columns, classMap = {}) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody || !Array.isArray(records)) return;

    tbody.innerHTML = records.map(r => {
        return '<tr>' + columns.map(col => {
            let val = r[col] ?? '';
            const cls = classMap[col] || '';
            if (cls === 'value' && typeof val === 'number') val = formatNumber(val);
            // XSS protection
            if (typeof val === 'string') val = escapeHTML(val);
            return `<td class="${cls}">${val}</td>`;
        }).join('') + '</tr>';
    }).join('');
}

// ======================== CSV EXPORTS ========================
function exportTnebCSV() {
    if (!dashboardData || !dashboardData.tneb) return;
    exportToCSV(dashboardData.tneb.records.map(r => ({
        'S.No': r.sno, 'Month': r.month, 'Monthly kWh': r.monthly_kwh, 'Remarks': r.remarks || ''
    })), `TNEB_Consumption_${getCurrentFY()}.csv`);
    showToast('TNEB data exported successfully');
}

function exportSolarCSV() {
    if (!dashboardData || !dashboardData.solar) return;
    exportToCSV(dashboardData.solar.records.map(r => ({
        'S.No': r.sno, 'Month': r.month, 'Import kWh': r.monthly_import, 'Export kWh': r.monthly_export, 'Total Gen kWh': r.total_generation, 'Remarks': r.remarks || ''
    })), `Solar_Generation_${getCurrentFY()}.csv`);
    showToast('Solar data exported successfully');
}

function exportWaterCSV() {
    if (!dashboardData || !dashboardData.water) return;
    exportToCSV(dashboardData.water.records.map(r => ({
        'S.No': r.sno, 'Month': r.month, 'Consumption KL': r.consumption_kl, 'Source': r.source || '', 'Remarks': r.remarks || ''
    })), `Water_Consumption_${getCurrentFY()}.csv`);
    showToast('Water data exported successfully');
}

function exportPctCSV(type) {
    if (!dashboardData || !dashboardData.percentages) return;
    const src = type === 'generation' ? dashboardData.percentages.generation_basis : dashboardData.percentages.consumption_basis;
    if (!src || !src.records) return;

    exportToCSV(src.records.filter(r => (r.total_ab || 0) > 0).map(r => ({
        'S.No': r.sno, 'Month': r.month, 'Total A+B': r.total_ab, 'EB %': r.eb_pct, 'Solar %': r.solar_pct
    })), `EB_Solar_Pct_${type}_${getCurrentFY()}.csv`);
    showToast('Percentage data exported successfully');
}
