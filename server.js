// ===================================================================
// Force Motors Plant Dashboard – Production Server
// Enterprise-grade with security hardening & audit logging
// ===================================================================

'use strict';

const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ======================== CONFIGURATION ========================
const CONFIG = Object.freeze({
    PORT: parseInt(process.env.FML_PORT, 10) || 3000,
    JWT_SECRET: process.env.FML_JWT_SECRET || crypto.randomBytes(32).toString('hex'),
    JWT_EXPIRY: process.env.FML_JWT_EXPIRY || '8h',
    BCRYPT_ROUNDS: 12,
    NODE_ENV: process.env.NODE_ENV || 'development',

    // Rate limiting
    LOGIN_MAX_ATTEMPTS: 5,
    LOGIN_LOCKOUT_MINUTES: 15,
    LOGIN_WINDOW_MINUTES: 15,

    // Year range (Indian Financial Year: Apr–Mar)
    FY_START_YEAR: 2024,    // FY 2024-25
    FY_END_YEAR: 2045,      // FY 2045-46 (20 years from now)

    // Data paths
    DATA_DIR: path.join(__dirname, 'data'),
    BACKUP_DIR: path.join(__dirname, 'data', 'backups'),
});

// File path constants
const FILES = Object.freeze({
    USERS: path.join(CONFIG.DATA_DIR, 'users.json'),
    TNEB: path.join(CONFIG.DATA_DIR, 'tneb.json'),
    SOLAR: path.join(CONFIG.DATA_DIR, 'solar.json'),
    WATER: path.join(CONFIG.DATA_DIR, 'water.json'),
    PERCENTAGES: path.join(CONFIG.DATA_DIR, 'percentages.json'),
    AUDIT: path.join(CONFIG.DATA_DIR, 'audit.json'),
});

// ======================== LOGGING ========================
const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
const CURRENT_LOG_LEVEL = CONFIG.NODE_ENV === 'production' ? LOG_LEVELS.INFO : LOG_LEVELS.DEBUG;

function log(level, message, meta = {}) {
    if (LOG_LEVELS[level] > CURRENT_LOG_LEVEL) return;
    const entry = {
        timestamp: new Date().toISOString(),
        level,
        message,
        ...meta,
    };
    const prefix = { ERROR: '❌', WARN: '⚠️', INFO: 'ℹ️', DEBUG: '🔍' }[level] || '';
    console.log(`${prefix} [${entry.timestamp}] [${level}] ${message}`, Object.keys(meta).length ? JSON.stringify(meta) : '');
}

// ======================== SAFE FILE I/O ========================
function readJSON(filePath) {
    try {
        if (!fs.existsSync(filePath)) {
            log('WARN', `File not found, returning default`, { path: filePath });
            return filePath.endsWith('users.json') ? [] : {};
        }
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw.trim()) {
            log('WARN', `Empty file, returning default`, { path: filePath });
            return filePath.endsWith('users.json') ? [] : {};
        }
        return JSON.parse(raw);
    } catch (err) {
        log('ERROR', `Failed to read JSON file`, { path: filePath, error: err.message });
        // Attempt to read backup
        const backupPath = filePath + '.backup';
        if (fs.existsSync(backupPath)) {
            log('INFO', `Recovering from backup`, { path: backupPath });
            try {
                return JSON.parse(fs.readFileSync(backupPath, 'utf8'));
            } catch {
                log('ERROR', `Backup also corrupted`, { path: backupPath });
            }
        }
        return filePath.endsWith('users.json') ? [] : {};
    }
}

function writeJSON(filePath, data) {
    try {
        const content = JSON.stringify(data, null, 2);

        // Validate JSON is well-formed before writing
        JSON.parse(content);

        // Atomic write: write to temp file, then rename
        const tempPath = filePath + '.tmp.' + Date.now();
        fs.writeFileSync(tempPath, content, 'utf8');

        // Create backup of current file
        if (fs.existsSync(filePath)) {
            const backupPath = filePath + '.backup';
            fs.copyFileSync(filePath, backupPath);
        }

        // Atomic rename
        fs.renameSync(tempPath, filePath);
        return true;
    } catch (err) {
        log('ERROR', `Failed to write JSON file`, { path: filePath, error: err.message });
        // Clean up temp file if it exists
        const tempFiles = fs.readdirSync(path.dirname(filePath))
            .filter(f => f.startsWith(path.basename(filePath) + '.tmp.'));
        tempFiles.forEach(f => {
            try { fs.unlinkSync(path.join(path.dirname(filePath), f)); } catch { /* ignore */ }
        });
        return false;
    }
}

// ======================== AUDIT LOGGING ========================
function auditLog(action, user, details = {}) {
    try {
        const auditFile = FILES.AUDIT;
        let logs = [];
        if (fs.existsSync(auditFile)) {
            try {
                const raw = fs.readFileSync(auditFile, 'utf8');
                logs = raw.trim() ? JSON.parse(raw) : [];
            } catch {
                logs = [];
            }
        }

        logs.push({
            id: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            action,
            user: user ? { id: user.id, username: user.username, role: user.role } : { username: 'system' },
            details,
            ip: details._ip || 'unknown',
        });

        // Keep last 10,000 audit entries
        if (logs.length > 10000) {
            logs = logs.slice(-10000);
        }

        delete details._ip;
        fs.writeFileSync(auditFile, JSON.stringify(logs, null, 2), 'utf8');
    } catch (err) {
        log('ERROR', 'Audit log write failed', { error: err.message });
    }
}

// ======================== YEAR SCAFFOLDING ========================
const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];

function getFYKey(startYear) {
    const endStr = String(startYear + 1).slice(-2);
    return `${startYear}-${endStr}`;
}

function getSupportedYears() {
    const years = [];
    for (let y = CONFIG.FY_START_YEAR; y <= CONFIG.FY_END_YEAR; y++) {
        years.push(getFYKey(y));
    }
    return years;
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

function scaffoldTnebYear(yearKey) {
    const records = generateMonthRecords(yearKey).map(r => ({
        ...r, monthly_kwh: 0, remarks: '',
    }));
    return { year: yearKey, label: 'TNEB Power Consumption', unit: 'kWh', records, total_kwh: 0 };
}

function scaffoldSolarYear(yearKey) {
    const records = generateMonthRecords(yearKey).map(r => ({
        ...r, monthly_import: 0, monthly_export: 0, total_generation: 0, remarks: '',
    }));
    return { year: yearKey, label: 'Solar Power Generation', unit: 'kWh', records, total_import: 0, total_export: 0, total_generation: 0 };
}

function scaffoldWaterYear(yearKey) {
    const records = generateMonthRecords(yearKey).map(r => ({
        ...r, consumption_kl: 0, source: '', remarks: '',
    }));
    return { year: yearKey, label: 'Water Consumption', unit: 'KL', records, total_kl: 0 };
}

function scaffoldPercentagesYear(yearKey) {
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

/** Ensure a year exists in a data file. Returns the data object (potentially modified). */
function ensureYearExists(allData, yearKey, scaffoldFn) {
    if (!allData[yearKey]) {
        allData[yearKey] = scaffoldFn(yearKey);
        log('INFO', `Auto-scaffolded year ${yearKey}`);
    }
    return allData;
}

function isValidFY(yearKey) {
    return getSupportedYears().includes(yearKey);
}

// ======================== INPUT VALIDATION ========================
function sanitizeString(str, maxLength = 500) {
    if (typeof str !== 'string') return '';
    return str
        .replace(/[<>]/g, '') // Strip angle brackets (basic XSS prevention)
        .trim()
        .slice(0, maxLength);
}

function validateNumeric(value, fieldName, min = 0, max = 999999999) {
    const num = Number(value);
    if (isNaN(num)) {
        return { valid: false, error: `${fieldName} must be a number` };
    }
    if (num < min || num > max) {
        return { valid: false, error: `${fieldName} must be between ${min} and ${max}` };
    }
    return { valid: true, value: num };
}

function validateMonth(month, yearKey) {
    if (!month || typeof month !== 'string') {
        return { valid: false, error: 'Month is required' };
    }
    const months = generateMonthRecords(yearKey).map(r => r.month);
    if (!months.includes(month)) {
        return { valid: false, error: `Invalid month "${month}" for year ${yearKey}` };
    }
    return { valid: true };
}

// ======================== RATE LIMITING ========================
const loginAttempts = new Map(); // key: username, value: { attempts, lockedUntil }

function checkRateLimit(username) {
    const key = username.toLowerCase();
    const record = loginAttempts.get(key);
    const now = Date.now();

    if (!record) return { allowed: true };

    // Check lockout
    if (record.lockedUntil && now < record.lockedUntil) {
        const remainingMs = record.lockedUntil - now;
        const remainingMin = Math.ceil(remainingMs / 60000);
        return {
            allowed: false,
            error: `Account locked. Try again in ${remainingMin} minute(s).`,
            retryAfter: Math.ceil(remainingMs / 1000),
        };
    }

    // Reset if lockout expired
    if (record.lockedUntil && now >= record.lockedUntil) {
        loginAttempts.delete(key);
        return { allowed: true };
    }

    // Check window
    const windowMs = CONFIG.LOGIN_WINDOW_MINUTES * 60 * 1000;
    if (now - record.firstAttempt > windowMs) {
        loginAttempts.delete(key);
        return { allowed: true };
    }

    return { allowed: true };
}

function recordLoginAttempt(username, success) {
    const key = username.toLowerCase();
    const now = Date.now();

    if (success) {
        loginAttempts.delete(key);
        return;
    }

    const record = loginAttempts.get(key) || { attempts: 0, firstAttempt: now };
    record.attempts++;

    if (record.attempts >= CONFIG.LOGIN_MAX_ATTEMPTS) {
        record.lockedUntil = now + (CONFIG.LOGIN_LOCKOUT_MINUTES * 60 * 1000);
        log('WARN', `Account locked due to failed attempts`, { username, attempts: record.attempts });
    }

    loginAttempts.set(key, record);
}

// ======================== EXPRESS APP ========================
const app = express();

// Security headers
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Powered-By', 'FML-Plant-Dashboard');
    if (CONFIG.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
});

// CORS configuration
const corsOptions = {
    origin: CONFIG.NODE_ENV === 'production'
        ? (process.env.FML_ALLOWED_ORIGINS || 'http://localhost:3000').split(',')
        : true,
    methods: ['GET', 'POST', 'PUT'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
};
app.use(cors(corsOptions));

// Body parsing with size limits
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// Static files
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: CONFIG.NODE_ENV === 'production' ? '1d' : 0,
    etag: true,
}));

// Request logging
app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        if (req.path.startsWith('/api/')) {
            log('INFO', `${req.method} ${req.path}`, {
                status: res.statusCode,
                duration: `${duration}ms`,
                ip: req.ip,
            });
        }
    });
    next();
});

// ======================== AUTH MIDDLEWARE ========================
function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    const token = authHeader.slice(7);
    if (!token || token === 'undefined' || token === 'null') {
        return res.status(401).json({ error: 'Invalid authentication token.' });
    }

    try {
        const decoded = jwt.verify(token, CONFIG.JWT_SECRET);

        // Check token age - warn if near expiry
        const now = Math.floor(Date.now() / 1000);
        const timeLeft = decoded.exp - now;
        if (timeLeft < 1800) { // Less than 30 minutes
            res.setHeader('X-Token-Expiry-Warning', 'Token expires soon');
        }

        req.user = decoded;
        next();
    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Session expired. Please sign in again.' });
        }
        return res.status(401).json({ error: 'Invalid authentication token.' });
    }
}

function requireRole(role) {
    return (req, res, next) => {
        if (req.user.role !== role) {
            log('WARN', `Unauthorized access attempt`, {
                user: req.user.username,
                requiredRole: role,
                actualRole: req.user.role,
                path: req.path,
            });
            return res.status(403).json({ error: `Insufficient permissions. ${role} access required.` });
        }
        next();
    };
}

// ======================== INIT ========================
async function initializeSystem() {
    // Ensure data directory exists
    if (!fs.existsSync(CONFIG.DATA_DIR)) {
        fs.mkdirSync(CONFIG.DATA_DIR, { recursive: true });
    }

    // Ensure backup directory exists
    if (!fs.existsSync(CONFIG.BACKUP_DIR)) {
        fs.mkdirSync(CONFIG.BACKUP_DIR, { recursive: true });
    }

    // Ensure audit file exists
    if (!fs.existsSync(FILES.AUDIT)) {
        fs.writeFileSync(FILES.AUDIT, '[]', 'utf8');
    }

    // Hash default passwords if needed
    const users = readJSON(FILES.USERS);
    let modified = false;
    for (const user of users) {
        if (!user.password.startsWith('$2a$') && !user.password.startsWith('$2b$')) {
            const defaultPasswords = { admin: 'admin123', dataentry: 'entry123' };
            const plainPassword = defaultPasswords[user.username] || 'password';
            user.password = await bcrypt.hash(plainPassword, CONFIG.BCRYPT_ROUNDS);
            modified = true;
            log('INFO', `Password hashed for user: ${user.username}`);
        }
    }
    if (modified) writeJSON(FILES.USERS, users);

    // Create daily backup
    createDailyBackup();

    log('INFO', 'System initialized successfully');
    auditLog('SYSTEM_START', null, { environment: CONFIG.NODE_ENV });
}

function createDailyBackup() {
    const today = new Date().toISOString().slice(0, 10);
    const backupDir = path.join(CONFIG.BACKUP_DIR, today);

    if (fs.existsSync(backupDir)) return; // Already backed up today

    try {
        fs.mkdirSync(backupDir, { recursive: true });
        const dataFiles = ['tneb.json', 'solar.json', 'water.json', 'percentages.json', 'users.json'];
        for (const file of dataFiles) {
            const src = path.join(CONFIG.DATA_DIR, file);
            const dest = path.join(backupDir, file);
            if (fs.existsSync(src)) {
                fs.copyFileSync(src, dest);
            }
        }
        log('INFO', `Daily backup created`, { date: today });

        // Clean up backups older than 30 days
        cleanOldBackups(30);
    } catch (err) {
        log('ERROR', `Failed to create daily backup`, { error: err.message });
    }
}

function cleanOldBackups(maxAgeDays) {
    try {
        const dirs = fs.readdirSync(CONFIG.BACKUP_DIR).filter(d => {
            const fullPath = path.join(CONFIG.BACKUP_DIR, d);
            return fs.statSync(fullPath).isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d);
        });

        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - maxAgeDays);

        for (const dir of dirs) {
            const dirDate = new Date(dir);
            if (dirDate < cutoff) {
                fs.rmSync(path.join(CONFIG.BACKUP_DIR, dir), { recursive: true, force: true });
                log('INFO', `Cleaned old backup`, { date: dir });
            }
        }
    } catch (err) {
        log('WARN', `Failed to clean old backups`, { error: err.message });
    }
}

// ===================== AUTH ROUTES =====================

// Login
app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;

        // Basic validation
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password are required.' });
        }

        if (typeof username !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ error: 'Invalid input format.' });
        }

        const cleanUsername = username.trim().toLowerCase();

        if (cleanUsername.length < 2 || cleanUsername.length > 50) {
            return res.status(400).json({ error: 'Invalid credentials.' });
        }

        // Rate limit check
        const rateCheck = checkRateLimit(cleanUsername);
        if (!rateCheck.allowed) {
            if (rateCheck.retryAfter) {
                res.setHeader('Retry-After', rateCheck.retryAfter);
            }
            return res.status(429).json({ error: rateCheck.error });
        }

        const users = readJSON(FILES.USERS);
        const user = users.find(u => u.username.toLowerCase() === cleanUsername);

        if (!user) {
            recordLoginAttempt(cleanUsername, false);
            auditLog('LOGIN_FAILED', null, { username: cleanUsername, reason: 'user_not_found', _ip: req.ip });
            return res.status(401).json({ error: 'Invalid credentials.' });
        }

        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) {
            recordLoginAttempt(cleanUsername, false);
            auditLog('LOGIN_FAILED', user, { reason: 'wrong_password', _ip: req.ip });
            return res.status(401).json({ error: 'Invalid credentials.' });
        }

        // Successful login
        recordLoginAttempt(cleanUsername, true);

        const tokenPayload = {
            id: user.id,
            username: user.username,
            role: user.role,
            name: user.name,
            jti: crypto.randomUUID(), // Unique token ID
        };

        const token = jwt.sign(tokenPayload, CONFIG.JWT_SECRET, {
            expiresIn: CONFIG.JWT_EXPIRY,
            issuer: 'fml-plant-dashboard',
            audience: 'fml-plant-users',
        });

        auditLog('LOGIN_SUCCESS', user, { _ip: req.ip });
        log('INFO', `User logged in: ${user.username}`, { role: user.role });

        res.json({
            token,
            user: {
                id: user.id,
                username: user.username,
                role: user.role,
                name: user.name,
                department: user.department,
            },
        });
    } catch (err) {
        log('ERROR', 'Login error', { error: err.message });
        res.status(500).json({ error: 'Authentication service unavailable. Please try again.' });
    }
});

// Get current user
app.get('/api/me', authMiddleware, (req, res) => {
    res.json({ user: req.user });
});

// Change password
app.post('/api/change-password', authMiddleware, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'Current and new passwords are required.' });
        }

        if (typeof newPassword !== 'string' || newPassword.length < 6) {
            return res.status(400).json({ error: 'New password must be at least 6 characters.' });
        }

        if (newPassword.length > 100) {
            return res.status(400).json({ error: 'Password too long.' });
        }

        const users = readJSON(FILES.USERS);
        const user = users.find(u => u.id === req.user.id);

        if (!user) {
            return res.status(404).json({ error: 'User not found.' });
        }

        const validCurrent = await bcrypt.compare(currentPassword, user.password);
        if (!validCurrent) {
            auditLog('PASSWORD_CHANGE_FAILED', req.user, { reason: 'wrong_current_password', _ip: req.ip });
            return res.status(401).json({ error: 'Current password is incorrect.' });
        }

        user.password = await bcrypt.hash(newPassword, CONFIG.BCRYPT_ROUNDS);
        user.passwordChangedAt = new Date().toISOString();

        if (!writeJSON(FILES.USERS, users)) {
            return res.status(500).json({ error: 'Failed to save password change.' });
        }

        auditLog('PASSWORD_CHANGED', req.user, { _ip: req.ip });
        log('INFO', `Password changed for user: ${user.username}`);

        res.json({ success: true, message: 'Password changed successfully.' });
    } catch (err) {
        log('ERROR', 'Password change error', { error: err.message });
        res.status(500).json({ error: 'Failed to change password.' });
    }
});

// Get supported years
app.get('/api/supported-years', authMiddleware, (req, res) => {
    res.json({ years: getSupportedYears() });
});

// ===================== DATA HELPER =====================

function getYearData(data, year) {
    if (data[year]) return data[year];
    // Fallback: try first available year
    const keys = Object.keys(data).filter(k => k !== 'undefined');
    return keys.length > 0 ? data[keys[0]] : null;
}

function getYearOrScaffold(filePath, year, scaffoldFn) {
    const allData = readJSON(filePath);
    if (!allData[year]) {
        ensureYearExists(allData, year, scaffoldFn);
        writeJSON(filePath, allData);
    }
    return { allData, yearData: allData[year] };
}

// ===================== TNEB ROUTES =====================

app.get('/api/data/tneb', authMiddleware, (req, res) => {
    try {
        const year = sanitizeString(req.query.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { yearData } = getYearOrScaffold(FILES.TNEB, year, scaffoldTnebYear);
        res.json(yearData);
    } catch (err) {
        log('ERROR', 'Failed to fetch TNEB data', { error: err.message });
        res.status(500).json({ error: 'Failed to load TNEB data.' });
    }
});

app.post('/api/data/tneb', authMiddleware, requireRole('entry'), async (req, res) => {
    try {
        const year = sanitizeString(req.body.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { month, remarks } = req.body;

        // Validate month
        const monthCheck = validateMonth(month, year);
        if (!monthCheck.valid) return res.status(400).json({ error: monthCheck.error });

        // Validate kWh
        const kwhCheck = validateNumeric(req.body.monthly_kwh, 'Monthly kWh');
        if (!kwhCheck.valid) return res.status(400).json({ error: kwhCheck.error });

        const allData = readJSON(FILES.TNEB);
        ensureYearExists(allData, year, scaffoldTnebYear);
        const data = allData[year];

        const sno = data.records.findIndex(r => r.month === month);
        if (sno < 0) return res.status(400).json({ error: `Month ${month} not found in year ${year}` });

        const oldValue = data.records[sno].monthly_kwh;
        data.records[sno].monthly_kwh = kwhCheck.value;
        data.records[sno].remarks = sanitizeString(remarks || '');

        // Recalculate total
        data.total_kwh = data.records.reduce((sum, r) => sum + (r.monthly_kwh || 0), 0);

        if (!writeJSON(FILES.TNEB, allData)) {
            return res.status(500).json({ error: 'Failed to save data.' });
        }

        // Update percentages
        await updatePercentagesForMonth(year, data.records[sno].sno, month);

        auditLog('DATA_UPDATE', req.user, {
            type: 'tneb', year, month,
            oldValue, newValue: kwhCheck.value,
            _ip: req.ip,
        });

        res.json({ success: true, data });
    } catch (err) {
        log('ERROR', 'Failed to save TNEB data', { error: err.message });
        res.status(500).json({ error: 'Failed to save data.' });
    }
});

// ===================== SOLAR ROUTES =====================

app.get('/api/data/solar', authMiddleware, (req, res) => {
    try {
        const year = sanitizeString(req.query.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { yearData } = getYearOrScaffold(FILES.SOLAR, year, scaffoldSolarYear);
        res.json(yearData);
    } catch (err) {
        log('ERROR', 'Failed to fetch solar data', { error: err.message });
        res.status(500).json({ error: 'Failed to load solar data.' });
    }
});

app.post('/api/data/solar', authMiddleware, requireRole('entry'), async (req, res) => {
    try {
        const year = sanitizeString(req.body.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { month, remarks } = req.body;

        const monthCheck = validateMonth(month, year);
        if (!monthCheck.valid) return res.status(400).json({ error: monthCheck.error });

        const importCheck = validateNumeric(req.body.monthly_import, 'Monthly Import');
        if (!importCheck.valid) return res.status(400).json({ error: importCheck.error });

        const exportCheck = validateNumeric(req.body.monthly_export, 'Monthly Export');
        if (!exportCheck.valid) return res.status(400).json({ error: exportCheck.error });

        const allData = readJSON(FILES.SOLAR);
        ensureYearExists(allData, year, scaffoldSolarYear);
        const data = allData[year];

        const sno = data.records.findIndex(r => r.month === month);
        if (sno < 0) return res.status(400).json({ error: `Month ${month} not found in year ${year}` });

        const oldImport = data.records[sno].monthly_import;
        const oldExport = data.records[sno].monthly_export;
        const totalGen = importCheck.value + exportCheck.value;

        data.records[sno].monthly_import = importCheck.value;
        data.records[sno].monthly_export = exportCheck.value;
        data.records[sno].total_generation = totalGen;
        data.records[sno].remarks = sanitizeString(remarks || '');

        // Recalculate totals
        data.total_import = data.records.reduce((sum, r) => sum + (r.monthly_import || 0), 0);
        data.total_export = data.records.reduce((sum, r) => sum + (r.monthly_export || 0), 0);
        data.total_generation = data.records.reduce((sum, r) => sum + (r.total_generation || 0), 0);

        if (!writeJSON(FILES.SOLAR, allData)) {
            return res.status(500).json({ error: 'Failed to save data.' });
        }

        await updatePercentagesForMonth(year, data.records[sno].sno, month);

        auditLog('DATA_UPDATE', req.user, {
            type: 'solar', year, month,
            oldImport, oldExport,
            newImport: importCheck.value, newExport: exportCheck.value,
            _ip: req.ip,
        });

        res.json({ success: true, data });
    } catch (err) {
        log('ERROR', 'Failed to save solar data', { error: err.message });
        res.status(500).json({ error: 'Failed to save data.' });
    }
});

// ===================== WATER ROUTES =====================

app.get('/api/data/water', authMiddleware, (req, res) => {
    try {
        const year = sanitizeString(req.query.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { yearData } = getYearOrScaffold(FILES.WATER, year, scaffoldWaterYear);
        res.json(yearData);
    } catch (err) {
        log('ERROR', 'Failed to fetch water data', { error: err.message });
        res.status(500).json({ error: 'Failed to load water data.' });
    }
});

app.post('/api/data/water', authMiddleware, requireRole('entry'), (req, res) => {
    try {
        const year = sanitizeString(req.body.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { month, source, remarks } = req.body;

        const monthCheck = validateMonth(month, year);
        if (!monthCheck.valid) return res.status(400).json({ error: monthCheck.error });

        const klCheck = validateNumeric(req.body.consumption_kl, 'Consumption KL');
        if (!klCheck.valid) return res.status(400).json({ error: klCheck.error });

        const allData = readJSON(FILES.WATER);
        ensureYearExists(allData, year, scaffoldWaterYear);
        const data = allData[year];

        const sno = data.records.findIndex(r => r.month === month);
        if (sno < 0) return res.status(400).json({ error: `Month ${month} not found in year ${year}` });

        const oldValue = data.records[sno].consumption_kl;
        data.records[sno].consumption_kl = klCheck.value;
        data.records[sno].source = sanitizeString(source || '');
        data.records[sno].remarks = sanitizeString(remarks || '');

        // Recalculate total
        data.total_kl = data.records.reduce((sum, r) => sum + (r.consumption_kl || 0), 0);

        if (!writeJSON(FILES.WATER, allData)) {
            return res.status(500).json({ error: 'Failed to save data.' });
        }

        auditLog('DATA_UPDATE', req.user, {
            type: 'water', year, month,
            oldValue, newValue: klCheck.value,
            _ip: req.ip,
        });

        res.json({ success: true, data });
    } catch (err) {
        log('ERROR', 'Failed to save water data', { error: err.message });
        res.status(500).json({ error: 'Failed to save data.' });
    }
});

// ===================== PERCENTAGES ROUTES =====================

app.get('/api/data/percentages', authMiddleware, (req, res) => {
    try {
        const year = sanitizeString(req.query.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { yearData } = getYearOrScaffold(FILES.PERCENTAGES, year, scaffoldPercentagesYear);
        res.json(yearData);
    } catch (err) {
        log('ERROR', 'Failed to fetch percentages data', { error: err.message });
        res.status(500).json({ error: 'Failed to load percentage data.' });
    }
});

app.post('/api/data/percentages', authMiddleware, requireRole('entry'), (req, res) => {
    try {
        const year = sanitizeString(req.body.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        const { type, month } = req.body;

        if (!['generation', 'consumption'].includes(type)) {
            return res.status(400).json({ error: 'Type must be "generation" or "consumption".' });
        }

        const monthCheck = validateMonth(month, year);
        if (!monthCheck.valid) return res.status(400).json({ error: monthCheck.error });

        const totalCheck = validateNumeric(req.body.total_ab, 'Total A+B');
        if (!totalCheck.valid) return res.status(400).json({ error: totalCheck.error });

        const ebCheck = validateNumeric(req.body.eb_pct, 'EB %', 0, 100);
        if (!ebCheck.valid) return res.status(400).json({ error: ebCheck.error });

        const solarCheck = validateNumeric(req.body.solar_pct, 'Solar %', 0, 100);
        if (!solarCheck.valid) return res.status(400).json({ error: solarCheck.error });

        const allData = readJSON(FILES.PERCENTAGES);
        ensureYearExists(allData, year, scaffoldPercentagesYear);
        const data = allData[year];

        const target = type === 'generation' ? data.generation_basis : data.consumption_basis;
        const idx = target.records.findIndex(r => r.month === month);

        if (idx >= 0) {
            target.records[idx] = {
                ...target.records[idx],
                total_ab: totalCheck.value,
                eb_pct: ebCheck.value,
                solar_pct: solarCheck.value,
            };
        }

        if (!writeJSON(FILES.PERCENTAGES, allData)) {
            return res.status(500).json({ error: 'Failed to save data.' });
        }

        auditLog('DATA_UPDATE', req.user, {
            type: `percentages_${type}`, year, month,
            _ip: req.ip,
        });

        res.json({ success: true, data });
    } catch (err) {
        log('ERROR', 'Failed to save percentages data', { error: err.message });
        res.status(500).json({ error: 'Failed to save data.' });
    }
});

// ===================== PERCENTAGE CALCULATION =====================

async function updatePercentagesForMonth(year, sno, month) {
    try {
        const tnebAll = readJSON(FILES.TNEB);
        const solarAll = readJSON(FILES.SOLAR);
        const pctAll = readJSON(FILES.PERCENTAGES);

        if (!tnebAll[year] || !solarAll[year]) return;

        ensureYearExists(pctAll, year, scaffoldPercentagesYear);

        const tnebRec = tnebAll[year].records.find(r => r.month === month) || { monthly_kwh: 0 };
        const solarRec = solarAll[year].records.find(r => r.month === month) || { monthly_import: 0, monthly_export: 0, total_generation: 0 };
        const pctYear = pctAll[year];

        // Consumption Basis: TNEB + Solar Import
        const totalConsumption = (tnebRec.monthly_kwh || 0) + (solarRec.monthly_import || 0);
        const consEbPct = totalConsumption > 0 ? Math.round((tnebRec.monthly_kwh / totalConsumption) * 100) : 0;
        const consSolarPct = totalConsumption > 0 ? 100 - consEbPct : 0;

        const cIdx = pctYear.consumption_basis.records.findIndex(r => r.month === month);
        if (cIdx >= 0) {
            pctYear.consumption_basis.records[cIdx] = {
                sno, month,
                total_ab: totalConsumption,
                eb_pct: consEbPct,
                solar_pct: consSolarPct,
            };
        }

        // Generation Basis: TNEB + Total Solar Generation
        const totalGenBasis = (tnebRec.monthly_kwh || 0) + (solarRec.total_generation || 0);
        const genEbPct = totalGenBasis > 0 ? Math.round((tnebRec.monthly_kwh / totalGenBasis) * 100) : 0;
        const genSolarPct = totalGenBasis > 0 ? 100 - genEbPct : 0;

        const gIdx = pctYear.generation_basis.records.findIndex(r => r.month === month);
        if (gIdx >= 0) {
            pctYear.generation_basis.records[gIdx] = {
                sno, month,
                total_ab: totalGenBasis,
                eb_pct: genEbPct,
                solar_pct: genSolarPct,
            };
        }

        writeJSON(FILES.PERCENTAGES, pctAll);
    } catch (err) {
        log('ERROR', 'Failed to update percentages', { error: err.message, year, month });
    }
}

// ===================== DASHBOARD SUMMARY =====================

app.get('/api/dashboard/summary', authMiddleware, (req, res) => {
    try {
        const year = sanitizeString(req.query.year) || '2025-26';
        if (!isValidFY(year)) return res.status(400).json({ error: `Invalid financial year: ${year}` });

        // Auto-scaffold if missing
        const { yearData: tneb } = getYearOrScaffold(FILES.TNEB, year, scaffoldTnebYear);
        const { yearData: solar } = getYearOrScaffold(FILES.SOLAR, year, scaffoldSolarYear);
        const { yearData: water } = getYearOrScaffold(FILES.WATER, year, scaffoldWaterYear);
        const { yearData: pct } = getYearOrScaffold(FILES.PERCENTAGES, year, scaffoldPercentagesYear);

        if (!tneb || !solar || !water || !pct) {
            return res.status(500).json({ error: 'Failed to load dashboard data.' });
        }

        const activeRecords = (tneb.records || []).filter(r => (r.monthly_kwh || 0) > 0);
        const avgTneb = activeRecords.length ? Math.round((tneb.total_kwh || 0) / activeRecords.length) : 0;

        const activeSolar = (solar.records || []).filter(r => (r.total_generation || 0) > 0);
        const avgSolar = activeSolar.length ? Math.round((solar.total_generation || 0) / activeSolar.length) : 0;

        const totalConsumption = (tneb.total_kwh || 0) + (solar.total_import || 0);
        const solarSharePct = totalConsumption > 0 ? Math.round(((solar.total_import || 0) / totalConsumption) * 100) : 0;

        res.json({
            tneb,
            solar,
            water,
            percentages: pct,
            kpis: {
                total_tneb: tneb.total_kwh || 0,
                avg_tneb: avgTneb,
                total_solar_gen: solar.total_generation || 0,
                avg_solar_gen: avgSolar,
                total_solar_export: solar.total_export || 0,
                total_solar_import: solar.total_import || 0,
                total_water: water.total_kl || 0,
                solar_share_pct: solarSharePct,
                eb_share_pct: 100 - solarSharePct,
                total_consumption: totalConsumption,
            },
        });
    } catch (err) {
        log('ERROR', 'Failed to load dashboard summary', { error: err.message });
        res.status(500).json({ error: 'Failed to load dashboard data.' });
    }
});

// ===================== USER MANAGEMENT (Admin only) =====================

app.get('/api/users', authMiddleware, requireRole('viewer'), (req, res) => {
    try {
        const users = readJSON(FILES.USERS).map(u => ({
            id: u.id,
            username: u.username,
            role: u.role,
            name: u.name,
            department: u.department,
            passwordChangedAt: u.passwordChangedAt || null,
        }));
        res.json({ users });
    } catch (err) {
        res.status(500).json({ error: 'Failed to load users.' });
    }
});

// ===================== AUDIT LOG (Admin only) =====================

app.get('/api/audit', authMiddleware, requireRole('viewer'), (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 100, 500);
        const logs = readJSON(FILES.AUDIT);
        const recent = Array.isArray(logs) ? logs.slice(-limit).reverse() : [];
        res.json({ logs: recent, total: Array.isArray(logs) ? logs.length : 0 });
    } catch (err) {
        res.status(500).json({ error: 'Failed to load audit log.' });
    }
});

// ===================== HEALTH CHECK =====================

app.get('/api/health', (req, res) => {
    const dataFilesExist = Object.values(FILES).every(f => f === FILES.AUDIT || fs.existsSync(f));
    res.json({
        status: dataFilesExist ? 'healthy' : 'degraded',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        version: '2.0.0',
    });
});

// ===================== SPA FALLBACK =====================

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 404 handler for API routes
app.use('/api/*', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler
app.use((err, req, res, _next) => {
    log('ERROR', 'Unhandled error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'An unexpected error occurred.' });
});

// ===================== START SERVER =====================

let server;

initializeSystem().then(() => {
    server = app.listen(CONFIG.PORT, () => {
        console.log('\n🏭 Force Motors Plant Dashboard v2.0');
        console.log(`   Environment: ${CONFIG.NODE_ENV}`);
        console.log(`   Server:      http://localhost:${CONFIG.PORT}`);
        console.log(`   Year range:  FY ${getFYKey(CONFIG.FY_START_YEAR)} → FY ${getFYKey(CONFIG.FY_END_YEAR)}`);
        console.log(`   Security:    Rate limiting, audit logging, atomic writes`);
        if (CONFIG.NODE_ENV === 'development') {
            console.log(`   Admin:       admin / admin123`);
            console.log(`   Data Entry:  dataentry / entry123`);
        }
        console.log('');
    });
}).catch(err => {
    log('ERROR', 'Failed to start server', { error: err.message });
    process.exit(1);
});

// ===================== GRACEFUL SHUTDOWN =====================

function gracefulShutdown(signal) {
    log('INFO', `Received ${signal}. Shutting down gracefully...`);
    auditLog('SYSTEM_SHUTDOWN', null, { signal });

    if (server) {
        server.close(() => {
            log('INFO', 'Server closed');
            process.exit(0);
        });

        // Force close after 10 seconds
        setTimeout(() => {
            log('WARN', 'Forcing shutdown after timeout');
            process.exit(1);
        }, 10000);
    } else {
        process.exit(0);
    }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('uncaughtException', (err) => {
    log('ERROR', 'Uncaught exception', { error: err.message, stack: err.stack });
    auditLog('SYSTEM_ERROR', null, { error: err.message });
    gracefulShutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
    log('ERROR', 'Unhandled promise rejection', { reason: String(reason) });
});
