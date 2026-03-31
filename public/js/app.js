// ===================================================================
// Force Motors Plant Dashboard – Shared Utilities (Production v2.0)
// ===================================================================

'use strict';

const API_BASE = '';
const TOKEN_KEY = 'fml_token';
const USER_KEY = 'fml_user';
const THEME_KEY = 'fml_theme';
const YEAR_KEY = 'fml_year';

// Dynamic 22-year range: FY 2024-25 → FY 2045-46
const FY_START_YEAR = 2024;
const FY_END_YEAR = 2045;
const SUPPORTED_YEARS = (() => {
    const years = [];
    for (let y = FY_START_YEAR; y <= FY_END_YEAR; y++) {
        years.push(`${y}-${String(y + 1).slice(-2)}`);
    }
    return years;
})();

// ======================== GLOBAL STATE ========================
function getCurrentFY() {
    const saved = localStorage.getItem(YEAR_KEY);
    if (saved && SUPPORTED_YEARS.includes(saved)) return saved;
    return '2025-26'; // Default to current FY
}

function setCurrentFY(year) {
    if (!SUPPORTED_YEARS.includes(year)) return;
    localStorage.setItem(YEAR_KEY, year);
    window.location.reload();
}

// ======================== THEME ========================
function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || 'dark';
    document.documentElement.setAttribute('data-theme', saved);
    updateThemeButton(saved);
}

function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);
    updateThemeButton(next);
}

function updateThemeButton(theme) {
    document.querySelectorAll('.theme-toggle').forEach(btn => {
        const icon = btn.querySelector('.theme-icon');
        const label = btn.querySelector('.theme-label');
        if (icon) icon.textContent = theme === 'dark' ? '☀️' : '🌙';
        if (label) label.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    });
}

// Apply theme immediately to avoid flash
(function () {
    const t = localStorage.getItem('fml_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', t);
})();

// ======================== AUTH ========================
function getToken() {
    return localStorage.getItem(TOKEN_KEY);
}

function getUser() {
    try {
        return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
    } catch {
        return null;
    }
}

function requireAuth(requiredRole) {
    const token = getToken();
    const user = getUser();
    if (!token || !user) {
        window.location.href = '/index.html';
        return false;
    }

    // Check token expiry (JWT payload is base64 encoded)
    try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        const now = Math.floor(Date.now() / 1000);
        if (payload.exp && payload.exp < now) {
            showToast('Session expired. Please sign in again.', 'warning');
            logout();
            return false;
        }
        // Warn if token expires within 30 minutes
        if (payload.exp && payload.exp - now < 1800) {
            showToast('Your session will expire soon. Please save your work.', 'warning');
        }
    } catch {
        // Token parsing failed — still allow, server will validate
    }

    if (requiredRole && user.role !== requiredRole) {
        window.location.href = user.role === 'viewer' ? '/dashboard.html' : '/entry.html';
        return false;
    }
    return true;
}

function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.location.href = '/index.html';
}

// ======================== XSS PROTECTION ========================
function escapeHTML(str) {
    if (typeof str !== 'string') return String(str ?? '');
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
}

// ======================== API HELPERS ========================
async function apiGet(endpoint) {
    try {
        const res = await fetch(API_BASE + endpoint, {
            headers: { 'Authorization': `Bearer ${getToken()}` }
        });

        if (res.status === 401) {
            showToast('Session expired. Please sign in again.', 'error');
            logout();
            return null;
        }

        if (res.status === 429) {
            const data = await res.json();
            showToast(data.error || 'Too many requests. Please wait.', 'warning');
            return null;
        }

        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `API error: ${res.status}`);
        }

        // Check token expiry warning header
        if (res.headers.get('X-Token-Expiry-Warning')) {
            showSessionExpiryWarning();
        }

        return res.json();
    } catch (err) {
        if (err.name === 'TypeError' && err.message.includes('fetch')) {
            showToast('Network error. Please check your connection.', 'error');
        }
        throw err;
    }
}

async function apiPost(endpoint, body) {
    try {
        const res = await fetch(API_BASE + endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${getToken()}`
            },
            body: JSON.stringify(body)
        });

        if (res.status === 401) {
            showToast('Session expired. Please sign in again.', 'error');
            logout();
            return null;
        }

        if (res.status === 429) {
            const data = await res.json();
            showToast(data.error || 'Too many requests. Please wait.', 'warning');
            return null;
        }

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Request failed');
        return data;
    } catch (err) {
        if (err.name === 'TypeError' && err.message.includes('fetch')) {
            showToast('Network error. Please check your connection.', 'error');
        }
        throw err;
    }
}

// ======================== SESSION EXPIRY WARNING ========================
let sessionWarningShown = false;

function showSessionExpiryWarning() {
    if (sessionWarningShown) return;
    sessionWarningShown = true;

    showToast('⏰ Your session will expire soon. Save your work and re-login.', 'warning');

    // Reset after 5 minutes
    setTimeout(() => { sessionWarningShown = false; }, 300000);
}

// ======================== TOAST ========================
function showToast(message, type = 'success') {
    let container = document.querySelector('.toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${icons[type] || ''}</span><span>${escapeHTML(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(50px)';
        toast.style.transition = '300ms ease';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// ======================== ANIMATED COUNTER ========================
function animateValue(element, start, end, duration = 1500) {
    if (!element) return;
    if (start === end) { element.textContent = formatNumber(end); return; }
    const range = end - start;
    const startTime = performance.now();

    function update(currentTime) {
        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = Math.round(start + range * eased);
        element.textContent = formatNumber(current);
        if (progress < 1) requestAnimationFrame(update);
    }
    requestAnimationFrame(update);
}

// ======================== FORMATTING ========================
function formatNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '0';
    return Number(num).toLocaleString('en-IN');
}

function formatNumberCompact(num) {
    if (num >= 100000) return (num / 100000).toFixed(2) + ' L';
    if (num >= 1000) return (num / 1000).toFixed(1) + ' K';
    return num.toString();
}

// ======================== MONTHS ========================
const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];

function getFYMonths(yearStr) {
    yearStr = yearStr || getCurrentFY();
    if (!yearStr || !yearStr.includes('-')) return [];

    const parts = yearStr.split('-');
    const startY = parts[0].slice(-2);
    const endY = parts[1];

    return FY_MONTHS.map((m, i) => `${m}-${i < 9 ? startY : endY}`);
}

// ======================== YEAR SELECTOR UI ========================
function buildYearSelector() {
    const pageHeader = document.querySelector('.page-header');
    if (!pageHeader) return;

    const container = document.createElement('div');
    container.className = 'year-selector-container';
    container.style.display = 'flex';
    container.style.alignItems = 'center';

    const label = document.createElement('span');
    label.textContent = 'Financial Year:';
    label.style.fontSize = '0.75rem';
    label.style.fontWeight = '700';
    label.style.color = 'var(--text-tertiary)';
    label.style.textTransform = 'uppercase';
    label.style.letterSpacing = '1px';

    const select = document.createElement('select');
    select.className = 'form-control';
    select.id = 'fyYearSelector';
    select.style.padding = '8px 32px 8px 12px';
    select.style.width = 'auto';
    select.style.display = 'inline-block';
    select.style.marginLeft = '12px';
    select.style.fontSize = '0.85rem';

    const currentFY = getCurrentFY();

    SUPPORTED_YEARS.forEach(yr => {
        const opt = document.createElement('option');
        opt.value = yr;
        opt.textContent = `FY ${yr}`;
        if (yr === currentFY) opt.selected = true;
        select.appendChild(opt);
    });

    // Debounced year change
    let changeTimeout = null;
    select.addEventListener('change', (e) => {
        if (changeTimeout) clearTimeout(changeTimeout);
        changeTimeout = setTimeout(() => setCurrentFY(e.target.value), 300);
    });

    // Add print button
    const printBtn = document.createElement('button');
    printBtn.className = 'btn btn-secondary btn-sm';
    printBtn.innerHTML = '🖨️ Print';
    printBtn.style.marginLeft = '12px';
    printBtn.style.padding = '8px 16px';
    printBtn.onclick = () => window.print();

    container.appendChild(label);
    container.appendChild(select);
    if(window.location.pathname.includes('dashboard')) {
        container.appendChild(printBtn);
    }
    pageHeader.appendChild(container);
}

// ======================== DYNAMIC FY LABELS ========================
function updateFYLabels() {
    const fy = getCurrentFY();
    document.querySelectorAll('[data-fy-label]').forEach(el => {
        el.textContent = el.getAttribute('data-fy-label').replace('{FY}', fy);
    });
    document.querySelectorAll('.fy-dynamic').forEach(el => {
        el.textContent = el.textContent.replace(/FY \d{4}-\d{2}/, `FY ${fy}`);
    });
}

// ======================== SIDEBAR SETUP ========================
function initSidebar(user) {
    initTheme();
    buildYearSelector();
    updateFYLabels();

    const userNameEl = document.getElementById('userName');
    const userRoleEl = document.getElementById('userRole');
    const userAvatarEl = document.getElementById('userAvatar');
    if (userNameEl) userNameEl.textContent = user.name || user.username;
    if (userRoleEl) userRoleEl.textContent = user.role === 'viewer' ? 'Management' : 'Data Entry';
    if (userAvatarEl) userAvatarEl.textContent = (user.name || user.username).substring(0, 2).toUpperCase();

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', logout);

    // Mobile menu
    const mobileBtn = document.querySelector('.mobile-menu-btn');
    const sidebar = document.querySelector('.sidebar');
    if (mobileBtn && sidebar) {
        mobileBtn.addEventListener('click', () => sidebar.classList.toggle('open'));
        document.addEventListener('click', (e) => {
            if (!sidebar.contains(e.target) && !mobileBtn.contains(e.target)) {
                sidebar.classList.remove('open');
            }
        });
    }

    // Start clock
    const clockEl = document.getElementById('clockWidget');
    if (clockEl) {
        setInterval(() => {
            const now = new Date();
            clockEl.textContent = now.toLocaleTimeString('en-IN', { hour12: true });
        }, 1000);
        clockEl.textContent = new Date().toLocaleTimeString('en-IN', { hour12: true });
    }
}

// ======================== TAB SYSTEM ========================
function initTabs() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const tabGroup = btn.closest('.tabs');
            const parentSection = tabGroup.parentElement;

            tabGroup.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const target = btn.dataset.tab;
            parentSection.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            const targetEl = document.getElementById(target);
            if (targetEl) targetEl.classList.add('active');
        });
    });
}

// ======================== CSV EXPORT ========================
function exportToCSV(data, filename) {
    if (!data || !data.length) {
        showToast('No data to export', 'warning');
        return;
    }
    const headers = Object.keys(data[0]);
    const csv = [
        headers.join(','),
        ...data.map(row => headers.map(h => {
            let val = row[h] ?? '';
            if (typeof val === 'string' && (val.includes(',') || val.includes('"') || val.includes('\n'))) {
                val = `"${val.replace(/"/g, '""')}"`;
            }
            return val;
        }).join(','))
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }); // BOM for Excel
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

// ======================== CHART DEFAULTS ========================
function getChartDefaults() {
    return {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: {
                labels: {
                    color: '#94a3b8',
                    font: { family: 'Inter', size: 11, weight: 500 },
                    padding: 16,
                    usePointStyle: true,
                    pointStyleWidth: 10,
                }
            },
            tooltip: {
                backgroundColor: 'rgba(17, 24, 39, 0.95)',
                titleColor: '#f1f5f9',
                bodyColor: '#94a3b8',
                borderColor: 'rgba(148, 163, 184, 0.15)',
                borderWidth: 1,
                cornerRadius: 8,
                padding: 12,
                titleFont: { family: 'Inter', size: 12, weight: 600 },
                bodyFont: { family: 'JetBrains Mono', size: 11 },
                displayColors: true,
                callbacks: {
                    label: function (context) {
                        let value = context.parsed.y ?? context.parsed;
                        if (typeof value === 'number') value = value.toLocaleString('en-IN');
                        return ` ${context.dataset.label}: ${value}`;
                    }
                }
            }
        },
        scales: {
            x: {
                grid: { color: 'rgba(148, 163, 184, 0.06)', drawBorder: false },
                ticks: {
                    color: '#64748b',
                    font: { family: 'Inter', size: 11 }
                }
            },
            y: {
                grid: { color: 'rgba(148, 163, 184, 0.06)', drawBorder: false },
                ticks: {
                    color: '#64748b',
                    font: { family: 'JetBrains Mono', size: 10 },
                    callback: function (v) { return v.toLocaleString('en-IN'); }
                }
            }
        }
    };
}

// ======================== LOADING ========================
function showLoading() {
    const overlay = document.createElement('div');
    overlay.className = 'loading-overlay';
    overlay.id = 'loadingOverlay';
    overlay.innerHTML = '<div class="spinner"></div><span>Loading data...</span>';
    document.body.appendChild(overlay);
}

function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) overlay.remove();
}

// ======================== PASSWORD CHANGE MODAL ========================
function showPasswordChangeModal() {
    // Remove existing modal
    const existing = document.getElementById('passwordChangeModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'passwordChangeModal';
    modal.className = 'modal-overlay';
    modal.innerHTML = `
        <div class="modal-box">
            <h3 style="margin-bottom: 20px; color: var(--text-primary);">🔐 Change Password</h3>
            <div class="form-group">
                <label for="currentPwd">Current Password</label>
                <input type="password" id="currentPwd" class="form-control" placeholder="Enter current password" required>
            </div>
            <div class="form-group">
                <label for="newPwd">New Password</label>
                <input type="password" id="newPwd" class="form-control" placeholder="Min 6 characters" required minlength="6">
            </div>
            <div class="form-group">
                <label for="confirmPwd">Confirm New Password</label>
                <input type="password" id="confirmPwd" class="form-control" placeholder="Re-enter new password" required>
            </div>
            <div class="form-actions" style="gap: 10px;">
                <button class="btn btn-primary" onclick="submitPasswordChange()">🔒 Change Password</button>
                <button class="btn btn-secondary" onclick="document.getElementById('passwordChangeModal').remove()">Cancel</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
}

async function submitPasswordChange() {
    const currentPwd = document.getElementById('currentPwd').value;
    const newPwd = document.getElementById('newPwd').value;
    const confirmPwd = document.getElementById('confirmPwd').value;

    if (!currentPwd || !newPwd || !confirmPwd) {
        showToast('All fields are required', 'error');
        return;
    }

    if (newPwd.length < 6) {
        showToast('New password must be at least 6 characters', 'error');
        return;
    }

    if (newPwd !== confirmPwd) {
        showToast('New passwords do not match', 'error');
        return;
    }

    try {
        const result = await apiPost('/api/change-password', {
            currentPassword: currentPwd,
            newPassword: newPwd,
        });

        if (result && result.success) {
            showToast('Password changed successfully!', 'success');
            document.getElementById('passwordChangeModal').remove();
        }
    } catch (err) {
        showToast(err.message || 'Failed to change password', 'error');
    }
}

// ======================== GLOBAL ERROR HANDLER ========================
window.addEventListener('unhandledrejection', (event) => {
    console.error('Unhandled promise rejection:', event.reason);
    // Don't show toast for network errors during navigation
    if (event.reason && event.reason.message && !event.reason.message.includes('fetch')) {
        showToast('An unexpected error occurred', 'error');
    }
});

// ======================== DATE HELPERS ========================
function getCurrentFYMonth() {
    const now = new Date();
    const m = now.getMonth();
    const y = now.getFullYear();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const suffix = y.toString().slice(-2);
    return `${months[m]}-${suffix}`;
}
