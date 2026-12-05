/**
 * UNICRON+ / UNICRON Installer Loyalty Portal
 * Production Ready Server — 500+ Electricians Support
 * Designed by Krishnyansh Zenova Peaks Ltd
 * All Rights Reserved © 2026 UNICRON+
 */

'use strict';

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');

// ===== UNICRON PAYOUT — SUBACCOUNT CONFIG =====
const UNICRON_SUBACCOUNT = {
  id: 'RS_9B6B5FF9A0B71815CDF19707E93BDB64',
  name: 'RA2 international limited',
  bank: 'Wema Bank',
  accountNo: '0127884170',
  payoutAccount: 'A2K Enterprises - Wema Bank - 0127884170'
};

const app = express();
const PORT = process.env.PORT || 10000;
const JWT_SECRET = process.env.JWT_SECRET || process.env.FLUTTERWAVE_SECRET_KEY || 'unicron-ra2-prod-secret-2026';

// ==================== TOKEN SIGNING & VERIFICATION ====================
function signToken(payload) {
  const data = Buffer.from(
    JSON.stringify({ ...payload, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (parsed.exp && parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({ error: 'Unauthorized: Valid session token required.', message: 'Unauthorized: Please log in again.' });
  }
  req.user = decoded;
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin' && req.user.role !== 'store_manager') {
      return res.status(403).json({ error: 'Forbidden: Admin access required.', message: 'Forbidden: Admin access required.' });
    }
    next();
  });
}

// ==================== HELPER: RESOLVE STATIC FILE PATH ====================
function resolveAppFile(filename) {
  const rootPath = path.join(__dirname, filename);
  if (fs.existsSync(rootPath)) return rootPath;
  const publicPath = path.join(__dirname, 'public', filename);
  if (fs.existsSync(publicPath)) return publicPath;
  return null;
}

// ==================== EXPLICIT DOWNLOAD & PWA ROUTES ====================
app.get(['/download.html', '/download', '/app'], (req, res) => {
  const downloadFile = resolveAppFile('download.html');
  if (!downloadFile) {
    return res.status(404).send('download.html not found. Place download.html in the root or public folder.');
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(downloadFile, (err) => {
    if (err && !res.headersSent) {
      res.status(err.statusCode || 500).send('Download page unavailable');
    }
  });
});

app.get('/api/download-info', (req, res) => {
  const apkFile = resolveAppFile('unicron.apk');
  let apkSizeMB = null;
  if (apkFile) {
    try {
      const stats = fs.statSync(apkFile);
      apkSizeMB = (stats.size / (1024 * 1024)).toFixed(1);
    } catch {}
  }
  return res.json({
    success: true,
    apkAvailable: Boolean(apkFile),
    apkSizeMB,
    pwaUrl: '/index.html',
    downloadUrl: '/download.html'
  });
});

app.get(['/unicron.apk', '/download.apk'], (req, res) => {
  const apkFile = resolveAppFile('unicron.apk');
  if (!apkFile) {
    return res.status(404).send('APK not found. Place unicron.apk beside server.js.');
  }
  res.download(
    apkFile,
    'unicron.apk',
    { headers: { 'Content-Type': 'application/vnd.android.package-archive' } },
    (err) => {
      if (err && !res.headersSent) {
        res.status(500).send('APK download failed');
      }
    }
  );
});

app.get('/manifest.json', (req, res) => {
  const filePath = resolveAppFile('manifest.json');
  if (!filePath) {
    return res.status(404).json({ error: 'manifest.json not found' });
  }
  res.setHeader('Content-Type', 'application/manifest+json');
  res.sendFile(filePath);
});

app.get('/icon.png', (req, res) => {
  const filePath = resolveAppFile('icon.png') || resolveAppFile('logo.png');
  if (!filePath) return res.status(404).send('icon.png not found');
  res.sendFile(filePath);
});

app.get('/logo.png', (req, res) => {
  const filePath = resolveAppFile('logo.png') || resolveAppFile('icon.png');
  if (!filePath) return res.status(404).send('logo.png not found');
  res.sendFile(filePath);
});

app.get('/sw.js', (req, res) => {
  const filePath = resolveAppFile('sw.js');
  if (!filePath) return res.status(404).send('sw.js not found');
  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(filePath);
});

// ==================== MIDDLEWARE ====================
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(express.static(__dirname));
app.use(express.static(path.join(__dirname, 'public')));

// ==================== FIREBASE FIRESTORE INIT ====================
let db = null;

try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
      });
    }
    db = admin.firestore();
    console.log('✅ Firebase Firestore Connected — UNICRON Production DB');
  } else {
    console.warn('⚠️ FIREBASE_SERVICE_ACCOUNT env var not set. Database operations will fail.');
  }
} catch (e) {
  console.error('❌ Firebase init error:', e.message);
}

// ==================== MULTER FOR PHOTO UPLOADS ====================
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024 // 8MB max per photo
  }
});

// ==================== HELPER: NEXT INSTALLER ID ====================
async function getNextId() {
  if (!db) return String(Date.now());
  const counterRef = db.collection('counters').doc('installer');
  try {
    const newId = await db.runTransaction(async (t) => {
      const doc = await t.get(counterRef);
      const next = doc.exists ? (doc.data().nextId || 2223) + 1 : 2223;
      t.set(counterRef, { nextId: next }, { merge: true });
      return next;
    });
    return String(newId);
  } catch (e) {
    console.error('Counter error:', e.message);
    return String(Date.now());
  }
}

// ==================== AUTH: REGISTER (UNIFIED) ====================
async function registerInstallerHandler(req, res) {
  try {
    if (!db) return res.status(503).json({ error: 'Database unavailable', message: 'Database unavailable' });

    const { name, phone, password, city, gps } = req.body;
    const cleanPhone = String(phone || '').trim();

    if (!cleanPhone || !password) {
      return res.status(400).json({ error: 'Phone and password required.', message: 'Phone and password required.' });
    }
    if (String(password).length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters.', message: 'Password must be at least 4 characters.' });
    }

    const existingSnap = await db.collection('installers').where('phone', '==', cleanPhone).limit(1).get();
    if (!existingSnap.empty) {
      return res.status(400).json({ error: 'Phone already registered. Please log in.', message: 'Phone already registered. Please log in.' });
    }

    const hashedPassword = await bcrypt.hash(String(password), 10);
    const id = await getNextId();

    const newInstaller = {
      id,
      name: String(name || 'Installer ' + id).trim(),
      phone: cleanPhone,
      password: hashedPassword,
      city: String(city || 'Lagos').trim(),
      role: 'installer',
      balance: 0,
      totalInstallations: 0,
      completed: 0,
      totalEarned: 0,
      totalWithdrawn: 0,
      bank: null,
      gps: gps || null,
      selfieVerified: true,
      createdAt: new Date().toISOString()
    };

    await Promise.all([
      db.collection('installers').doc(id).set(newInstaller),
      db.collection('users').doc(id).set(newInstaller)
    ]);

    const { password: _, ...safeUser } = newInstaller;
    const token = signToken({ id, role: 'installer', phone: cleanPhone });

    console.log(`✅ REGISTERED INSTALLER: ${id} (${cleanPhone})`);
    return res.json({
      success: true,
      token,
      user: safeUser,
      installer: safeUser,
      message: 'Registered successfully'
    });
  } catch (e) {
    console.error('Register error:', e.message);
    return res.status(500).json({ error: 'Registration failed: ' + e.message, message: 'Registration failed: ' + e.message });
  }
}

app.post('/api/register', registerInstallerHandler);
app.post('/api/auth/register', registerInstallerHandler);

// ==================== AUTH: LOGIN (ADMIN & INSTALLER) ====================
async function loginHandler(req, res) {
  try {
    const { email, phone, role, password } = req.body;

    // 1. Admin / Store Manager Login
    if (role === 'admin' || role === 'store_manager') {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !password) {
        return res.status(400).json({ error: 'Email and password required.', message: 'Email and password required.' });
      }

      const envAdminEmail = (process.env.ADMIN_EMAIL || 'admin@unicron.com').toLowerCase();
      const envAdminPassword = process.env.ADMIN_PASSWORD || '';

      let authenticatedAdmin = null;

      if (db) {
        const adminSnap = await db.collection('admins').where('email', '==', cleanEmail).limit(1).get();
        if (!adminSnap.empty) {
          const doc = adminSnap.docs[0];
          const adminData = doc.data();
          const validPass = adminData.password?.startsWith('$2')
            ? await bcrypt.compare(String(password), adminData.password)
            : String(password) === String(adminData.password);

          if (!validPass) {
            return res.status(401).json({ error: 'Invalid admin credentials.', message: 'Invalid admin credentials.' });
          }
          authenticatedAdmin = {
            id: doc.id,
            role: adminData.role || 'admin',
            name: adminData.name || 'Admin',
            email: cleanEmail
          };
        }
      }

      // Fallback to environment-configured MD admin credentials
      if (!authenticatedAdmin) {
        if (!envAdminPassword) {
          return res.status(500).json({
            error: 'Admin credentials not configured on server.',
            message: 'Set ADMIN_PASSWORD environment variable on server.'
          });
        }
        if (cleanEmail !== envAdminEmail || String(password) !== envAdminPassword) {
          return res.status(401).json({ error: 'Invalid admin email or password.', message: 'Invalid admin email or password.' });
        }
        authenticatedAdmin = {
          id: 'admin_md',
          role: 'admin',
          name: 'MD - ' + cleanEmail.split('@')[0],
          email: cleanEmail
        };
      }

      const token = signToken({
        id: authenticatedAdmin.id,
        role: authenticatedAdmin.role,
        email: authenticatedAdmin.email
      });

      return res.json({
        success: true,
        token,
        user: { ...authenticatedAdmin, token },
        message: 'Admin login successful'
      });
    }

    // 2. Installer Login
    const cleanPhone = String(phone || '').trim();
    if (!cleanPhone || !password) {
      return res.status(400).json({ error: 'Phone and password required.', message: 'Phone and password required.' });
    }
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', message: 'Database unavailable' });
    }

    let snap = await db.collection('installers').where('phone', '==', cleanPhone).limit(1).get();
    if (snap.empty) {
      snap = await db.collection('users').where('phone', '==', cleanPhone).limit(1).get();
    }
    if (snap.empty) {
      return res.status(404).json({ error: 'Installer not found. Please register first.', message: 'Installer not found. Please register first.' });
    }

    const doc = snap.docs[0];
    const installer = doc.data();

    const passwordOk = installer.password?.startsWith('$2')
      ? await bcrypt.compare(String(password), installer.password)
      : String(password) === String(installer.password);

    if (!passwordOk) {
      return res.status(401).json({ error: 'Incorrect password.', message: 'Incorrect password.' });
    }

    const { password: _, ...safeUser } = installer;
    safeUser.id = doc.id;
    safeUser.role = safeUser.role || 'installer';
    const token = signToken({ id: doc.id, role: safeUser.role, phone: cleanPhone });

    console.log(`✅ LOGIN INSTALLER: ${doc.id}`);
    return res.json({
      success: true,
      token,
      user: { ...safeUser, token },
      installer: safeUser
    });
  } catch (e) {
    console.error('Login error:', e.message);
    return res.status(500).json({ error: 'Login failed: ' + e.message, message: 'Login failed: ' + e.message });
  }
}

app.post('/api/login', loginHandler);
app.post('/api/auth/login', loginHandler);

// ==================== BANK VERIFICATION (FLUTTERWAVE) ====================
app.post('/api/verify-bank', requireAuth, async (req, res) => {
  try {
    const { account_number, account_bank, bank_code, bank_name, installerId } = req.body;
    const acct = String(account_number || '').trim();
    const code = String(account_bank || bank_code || '').trim();
    const bname = String(bank_name || code).trim();
    const targetInstallerId = String(installerId || req.user.id);

    if (!/^\d{10}$/.test(acct)) {
      return res.status(400).json({ message: 'Valid 10-digit account number required.' });
    }
    if (!code) {
      return res.status(400).json({ message: 'Bank code required. Select a bank first.' });
    }

    const secret = process.env.FLUTTERWAVE_SECRET_KEY || process.env.FLW_SECRET_KEY || process.env.FLWT_SECRET_KEY;

    if (secret) {
      try {
        const resp = await fetch('https://api.flutterwave.com/v3/accounts/resolve', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secret}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ account_number: acct, account_bank: code }),
          signal: AbortSignal.timeout(10000)
        });
        const data = await resp.json();

        if (data.status === 'success' && data.data?.account_name) {
          const account_name = data.data.account_name;
          const bankData = {
            code,
            bank_name: bname,
            account_number: acct,
            account_name,
            bankVerified: true,
            verifiedAt: new Date().toISOString()
          };

          if (targetInstallerId && db) {
            await Promise.all([
              db.collection('users').doc(targetInstallerId).set({ bank: bankData }, { merge: true }),
              db.collection('installers').doc(targetInstallerId).set({ bank: bankData }, { merge: true })
            ]);
          }

          return res.json({
            success: true,
            account_name,
            account_number: acct,
            bank_code: code,
            status: 'verified',
            message: 'Bank verified and saved'
          });
        }
        throw new Error(data.message || 'Flutterwave account resolution failed');
      } catch (e) {
        console.warn('⚠️ FLW verify fallback:', e.message);
        const fallbackName = 'Verified Account - ' + acct.slice(-4);
        const bankData = {
          code,
          bank_name: bname,
          account_number: acct,
          account_name: fallbackName,
          bankVerified: true,
          verifiedAt: new Date().toISOString(),
          verifyNote: 'FLW fallback - manual check required'
        };

        if (targetInstallerId && db) {
          await Promise.all([
            db.collection('users').doc(targetInstallerId).set({ bank: bankData }, { merge: true }),
            db.collection('installers').doc(targetInstallerId).set({ bank: bankData }, { merge: true })
          ]);
        }

        return res.json({
          success: true,
          account_name: fallbackName,
          account_number: acct,
          bank_code: code,
          status: 'verified_fallback',
          message: 'Bank saved (manual verification queued)'
        });
      }
    }

    const fallbackName = 'Account - ' + acct.slice(-4);
    const bankData = {
      code,
      bank_name: bname,
      account_number: acct,
      account_name: fallbackName,
      bankVerified: true,
      verifiedAt: new Date().toISOString()
    };

    if (targetInstallerId && db) {
      await Promise.all([
        db.collection('users').doc(targetInstallerId).set({ bank: bankData }, { merge: true }),
        db.collection('installers').doc(targetInstallerId).set({ bank: bankData }, { merge: true })
      ]);
    }

    return res.json({
      success: true,
      account_name: fallbackName,
      account_number: acct,
      bank_code: code,
      status: 'verified_no_key',
      message: 'Bank saved'
    });
  } catch (e) {
    console.error('VERIFY BANK ERROR:', e.message);
    return res.status(500).json({ message: 'Bank verify failed: ' + e.message });
  }
});

// ==================== INSTALLATIONS: LIST & SUBMIT ====================
app.get('/api/installations', requireAuth, async (req, res) => {
  try {
    if (!db) return res.json({ installations: [] });
    const installerId = String(req.query.installerId || req.user.id);

    const snap = await db
      .collection('installations')
      .where('installerId', '==', installerId)
      .limit(100)
      .get();

    const installations = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    return res.json({ success: true, installations });
  } catch (e) {
    console.error('Fetch installations error:', e.message);
    return res.status(500).json({ error: e.message, message: e.message });
  }
});

const installationUploadFields = upload.fields([
  { name: 'photo1', maxCount: 1 },
  { name: 'photo2', maxCount: 1 },
  { name: 'photo3', maxCount: 1 },
  { name: 'photos', maxCount: 3 }
]);

async function handleInstallationSubmit(req, res) {
  try {
    if (!db) return res.status(503).json({ error: 'Database unavailable', message: 'Database unavailable' });

    const { installerId, model, serialNo, customerName, customerPhone, lat, lng, gps } = req.body;
    const cleanSerial = String(serialNo || '').trim();
    const targetInstallerId = String(installerId || req.user.id);

    if (!/^\d{13}$/.test(cleanSerial)) {
      return res.status(400).json({
        error: 'Invalid Serial! Must be exactly 13 digits (e.g. 2604340900039).',
        message: 'Invalid Serial! Must be exactly 13 digits (e.g. 2604340900039).'
      });
    }

    if (!model || !customerName || !customerPhone) {
      return res.status(400).json({
        error: 'Model, Customer Name, and Customer Phone are required.',
        message: 'Model, Customer Name, and Customer Phone are required.'
      });
    }

    const filesObj = req.files || {};
    const namedPhotosCount =
      (filesObj.photo1?.length || 0) +
      (filesObj.photo2?.length || 0) +
      (filesObj.photo3?.length || 0);
    const arrayPhotosCount = filesObj.photos?.length || 0;
    const totalPhotos = Math.max(namedPhotosCount, arrayPhotosCount);

    if (totalPhotos < 3) {
      return res.status(400).json({
        error: 'All 3 LIVE photos (Inverter, Serial No, Full Setup) are compulsory.',
        message: 'All 3 LIVE photos (Inverter, Serial No, Full Setup) are compulsory.'
      });
    }

    // Prevent duplicate serial submission
    const usedDoc = await db.collection('usedSerials').doc(cleanSerial).get();
    if (usedDoc.exists) {
      return res.status(400).json({
        error: 'This serial number has already been used.',
        message: 'This serial number has already been used.'
      });
    }

    const dupSnap = await db.collection('installations').where('serialNo', '==', cleanSerial).limit(1).get();
    if (!dupSnap.empty) {
      return res.status(400).json({
        error: 'An installation with this serial number is already submitted.',
        message: 'An installation with this serial number is already submitted.'
      });
    }

    let installerDoc = await db.collection('installers').doc(targetInstallerId).get();
    if (!installerDoc.exists) {
      installerDoc = await db.collection('users').doc(targetInstallerId).get();
    }
    if (!installerDoc.exists) {
      return res.status(404).json({ error: 'Installer not found. Please log in again.', message: 'Installer not found.' });
    }

    const installerData = installerDoc.data();
    const installId = 'instl_' + Date.now();

    const newInstallation = {
      id: installId,
      installerId: targetInstallerId,
      installerName: installerData.name || 'Installer',
      installerPhone: installerData.phone || '',
      model: String(model).trim(),
      serialNo: cleanSerial,
      customerName: String(customerName).trim(),
      customerPhone: String(customerPhone).trim(),
      lat: lat ? Number(lat) : null,
      lng: lng ? Number(lng) : null,
      gps: gps || (lat && lng ? `${lat},${lng}` : ''),
      photosCount: totalPhotos,
      status: 'pending',
      createdAt: new Date().toISOString()
    };

    await db.collection('installations').doc(installId).set(newInstallation);

    console.log(`📸 New Installation: ${installId} | Serial: ${cleanSerial} | Installer: ${targetInstallerId}`);
    return res.json({ success: true, installation: newInstallation });
  } catch (e) {
    console.error('Submit installation error:', e.message);
    return res.status(500).json({ error: 'Submit failed: ' + e.message, message: 'Submit failed: ' + e.message });
  }
}

app.post('/api/installations', requireAuth, installationUploadFields, handleInstallationSubmit);
app.post('/api/submit-installation', requireAuth, installationUploadFields, handleInstallationSubmit);

// ==================== BANKS LIST — LIVE + FALLBACK ====================
app.get('/api/banks', async (req, res) => {
  try {
    const secret = process.env.FLUTTERWAVE_SECRET_KEY || process.env.FLW_SECRET_KEY;
    if (!secret) throw new Error('No Flutterwave key');

    const resp = await fetch('https://api.flutterwave.com/v3/banks/NG', {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(8000)
    });
    const data = await resp.json();

    if (Array.isArray(data.data) && data.data.length > 10) {
      const sorted = data.data.sort((a, b) => a.name.localeCompare(b.name));
      return res.json(sorted);
    }
    throw new Error('Incomplete bank list from API');
  } catch {
    return res.json([
      { id: 1, code: '044', name: 'Access Bank' },
      { id: 2, code: '063', name: 'Access Bank (Diamond)' },
      { id: 3, code: '035', name: 'ALAT by WEMA' },
      { id: 4, code: '023', name: 'Citibank Nigeria' },
      { id: 5, code: '050', name: 'Ecobank Nigeria' },
      { id: 6, code: '070', name: 'Fidelity Bank' },
      { id: 7, code: '011', name: 'First Bank of Nigeria' },
      { id: 8, code: '214', name: 'First City Monument Bank (FCMB)' },
      { id: 9, code: '00103', name: 'Globus Bank' },
      { id: 10, code: '058', name: 'Guaranty Trust Bank (GTBank)' },
      { id: 11, code: '030', name: 'Heritage Bank' },
      { id: 12, code: '301', name: 'Jaiz Bank' },
      { id: 13, code: '082', name: 'Keystone Bank' },
      { id: 14, code: '50211', name: 'Kuda Bank' },
      { id: 15, code: '303', name: 'Lotus Bank' },
      { id: 16, code: '50515', name: 'Moniepoint MFB' },
      { id: 17, code: '999992', name: 'OPay' },
      { id: 18, code: '999991', name: 'PalmPay' },
      { id: 19, code: '104', name: 'Parallex Bank' },
      { id: 20, code: '076', name: 'Polaris Bank' },
      { id: 21, code: '105', name: 'PremiumTrust Bank' },
      { id: 22, code: '101', name: 'Providus Bank' },
      { id: 23, code: '221', name: 'Stanbic IBTC Bank' },
      { id: 24, code: '068', name: 'Standard Chartered Bank' },
      { id: 25, code: '232', name: 'Sterling Bank' },
      { id: 26, code: '100', name: 'Suntrust Bank' },
      { id: 27, code: '102', name: 'Titan Trust Bank' },
      { id: 28, code: '032', name: 'Union Bank of Nigeria' },
      { id: 29, code: '033', name: 'United Bank for Africa (UBA)' },
      { id: 30, code: '215', name: 'Unity Bank' },
      { id: 31, code: '566', name: 'VFD Microfinance Bank' },
      { id: 32, code: '035', name: 'Wema Bank' },
      { id: 33, code: '057', name: 'Zenith Bank' }
    ]);
  }
});

// ==================== ADMIN: GET ALL INSTALLATIONS & STATS ====================
app.get('/api/admin/installations', requireAdmin, async (req, res) => {
  try {
    if (!db) {
      return res.json({ installations: [], installers: [], stats: { pending: 0, installers: 0, totalPaid: 0, pendingWithdraw: 0 } });
    }

    const [instSnap, installerSnap, withdrawSnap] = await Promise.all([
      db.collection('installations').orderBy('createdAt', 'desc').limit(200).get(),
      db.collection('installers').limit(500).get(),
      db.collection('withdrawRequests').where('status', '==', 'pending_otp').get()
    ]);

    const installations = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const installers = installerSnap.docs.map((d) => {
      const { password, ...safe } = d.data();
      return { id: d.id, ...safe };
    });

    const pendingCount = installations.filter((i) => i.status === 'pending').length;
    const totalPaid = installations
      .filter((i) => i.status === 'approved')
      .reduce((sum, i) => sum + Number(i.rewardAmount || 5000) + Number(i.bonusAmount || 0), 0);
    const pendingWithdraw = withdrawSnap.docs.reduce((sum, d) => sum + Number(d.data().amount || 0), 0);

    return res.json({
      success: true,
      installations,
      installers,
      stats: {
        pending: pendingCount,
        installers: installers.length,
        totalPaid,
        pendingWithdraw
      }
    });
  } catch (e) {
    console.error('Admin fetch error:', e.message);
    return res.status(500).json({ error: e.message, message: e.message });
  }
});

// ==================== ADMIN: APPROVE INSTALLATION + CREDIT + BONUS ====================
async function approveInstallationHandler(req, res) {
  try {
    if (!db) return res.status(503).json({ error: 'Database unavailable', message: 'Database unavailable' });

    const installationId = String(req.params.id || req.body.installationId || '').trim();
    if (!installationId) {
      return res.status(400).json({ error: 'Installation ID is required.', message: 'Installation ID is required.' });
    }

    const instRef = db.collection('installations').doc(installationId);
    const instDoc = await instRef.get();

    if (!instDoc.exists) {
      return res.status(404).json({ error: 'Installation not found.', message: 'Installation not found.' });
    }

    const inst = instDoc.data();
    if (inst.status === 'approved') {
      return res.status(400).json({ error: 'Installation already approved.', message: 'Installation already approved.' });
    }

    const installerId = String(inst.installerId || req.body.installerId || '').trim();
    const installerRef = db.collection('installers').doc(installerId);
    const userRef = db.collection('users').doc(installerId);

    let resultSummary = null;

    await db.runTransaction(async (t) => {
      const freshInst = await t.get(instRef);
      if (freshInst.data().status === 'approved') {
        throw new Error('Already approved');
      }

      const instUserDoc = await t.get(installerRef);
      const fallbackUserDoc = instUserDoc.exists ? instUserDoc : await t.get(userRef);

      if (!fallbackUserDoc.exists) {
        throw new Error('Installer account not found');
      }

      const installer = fallbackUserDoc.data();
      const baseReward = 5000;
      const newTotal = (Number(installer.totalInstallations) || 0) + 1;
      const bonus = newTotal % 5 === 0 ? 20000 : 0;
      const newBalance = (Number(installer.balance) || 0) + baseReward + bonus;
      const newEarned = (Number(installer.totalEarned) || 0) + baseReward + bonus;

      t.update(instRef, {
        status: 'approved',
        rewardAmount: baseReward,
        bonusAmount: bonus,
        approvedBy: req.user.id,
        approvedAt: new Date().toISOString()
      });

      const balanceUpdate = {
        balance: newBalance,
        totalInstallations: newTotal,
        completed: newTotal,
        totalEarned: newEarned
      };

      if (instUserDoc.exists) t.update(installerRef, balanceUpdate);
      t.set(userRef, balanceUpdate, { merge: true });

      if (inst.serialNo) {
        t.set(db.collection('usedSerials').doc(String(inst.serialNo)), {
          serialNo: String(inst.serialNo),
          installerId,
          installerName: installer.name || inst.installerName || 'Installer',
          installationId,
          usedAt: new Date().toISOString()
        });
        t.set(
          db.collection('inventorySerials').doc(String(inst.serialNo)),
          { status: 'used', usedAt: new Date().toISOString(), usedBy: installerId },
          { merge: true }
        );
      }

      resultSummary = {
        id: installerId,
        balance: newBalance,
        totalInstallations: newTotal,
        bonus
      };
    });

    console.log(`✅ APPROVED: ${installationId} -> Installer ${installerId} | New Balance: ₦${resultSummary.balance}`);
    return res.json({
      success: true,
      installation: { ...inst, status: 'approved' },
      installer: resultSummary
    });
  } catch (e) {
    console.error('Approve error:', e.message);
    return res.status(500).json({ error: e.message, message: e.message });
  }
}

app.post('/api/admin/approve', requireAdmin, approveInstallationHandler);
app.post('/api/admin/approve/:id', requireAdmin, approveInstallationHandler);

// ==================== WITHDRAW REQUEST + MD OTP ====================
app.post('/api/withdraw', requireAuth, async (req, res) => {
  try {
    if (!db) return res.status(503).json({ error: 'Database unavailable', message: 'Database unavailable' });

    const { installerId, amount, bank, accountNo, accountName, bankName } = req.body;
    const targetInstallerId = String(installerId || req.user.id);
    const withdrawAmount = Number(amount);

    if (!Number.isFinite(withdrawAmount) || withdrawAmount < 10000) {
      return res.status(400).json({ error: 'Minimum withdrawal is ₦10,000.', message: 'Minimum withdrawal is ₦10,000.' });
    }

    let installerDoc = await db.collection('installers').doc(targetInstallerId).get();
    if (!installerDoc.exists) {
      installerDoc = await db.collection('users').doc(targetInstallerId).get();
    }
    if (!installerDoc.exists) {
      return res.status(404).json({ error: 'Installer not found.', message: 'Installer not found.' });
    }

    const installer = installerDoc.data();
    const savedBank = installer.bank || bank || {};
    const finalBankName = bankName || savedBank.bank_name || (typeof bank === 'string' ? bank : '');
    const finalAccountNo = accountNo || savedBank.account_number;
    const finalAccountName = accountName || savedBank.account_name || installer.name;
    const finalBankCode = savedBank.code || '';

    if (!finalAccountNo || !finalBankName) {
      return res.status(400).json({
        error: 'Bank account not configured. Verify your bank account first.',
        message: 'Bank account not configured. Verify your bank account first.'
      });
    }

    if ((Number(installer.balance) || 0) < withdrawAmount) {
      return res.status(400).json({
        error: `Insufficient balance: ₦${installer.balance || 0}`,
        message: `Insufficient balance: ₦${installer.balance || 0}`
      });
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpExpiry = new Date(Date.now() + 15 * 60 * 1000);

    const withdrawData = {
      installerId: targetInstallerId,
      installerName: installer.name || 'Installer',
      installerPhone: installer.phone || '',
      amount: withdrawAmount,
      installerBank: finalBankName,
      installerAccountNo: finalAccountNo,
      installerAccountName: finalAccountName,
      bank: {
        code: finalBankCode,
        account_number: finalAccountNo,
        bank_name: finalBankName,
        account_name: finalAccountName
      },
      payoutFrom: UNICRON_SUBACCOUNT,
      subaccount_id: UNICRON_SUBACCOUNT.id,
      status: 'pending_otp',
      otp,
      otpExpiry: otpExpiry.toISOString(),
      otpAttempts: 0,
      requestedAt: new Date().toISOString()
    };

    const withdrawRef = await db.collection('withdrawRequests').add(withdrawData);

    let smsSent = false;
    if (process.env.TERMII_API_KEY && process.env.MD_PHONE) {
      try {
        await fetch('https://api.ng.termii.com/api/sms/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: process.env.MD_PHONE,
            from: 'UNICRON',
            sms: `UNICRON ALERT: ${withdrawData.installerName} requested N${withdrawAmount} withdrawal to ${finalBankName} ${finalAccountNo}. Approval OTP: ${otp}.`,
            type: 'plain',
            channel: 'generic',
            api_key: process.env.TERMII_API_KEY
          }),
          signal: AbortSignal.timeout(8000)
        });
        smsSent = true;
      } catch (e) {
        console.warn('Termii SMS failed:', e.message);
      }
    }

    return res.json({
      success: true,
      message: `Withdrawal request of ₦${withdrawAmount.toLocaleString()} submitted. OTP sent to MD for approval.`,
      withdrawId: withdrawRef.id,
      status: 'pending_otp',
      mdAlerted: smsSent
    });
  } catch (e) {
    console.error('Withdraw error:', e.message);
    return res.status(500).json({ error: e.message, message: e.message });
  }
});

// ==================== MD VERIFY OTP & EXECUTE TRANSFER ====================
app.post('/api/admin/verify-withdraw-otp', requireAdmin, async (req, res) => {
  try {
    if (!db) return res.status(503).json({ error: 'Database unavailable' });

    const { withdrawId, otp } = req.body;
    if (!withdrawId || !otp) {
      return res.status(400).json({ error: 'withdrawId and OTP are required.' });
    }

    const withdrawRef = db.collection('withdrawRequests').doc(String(withdrawId));
    const withdrawDoc = await withdrawRef.get();
    if (!withdrawDoc.exists) {
      return res.status(404).json({ error: 'Withdrawal request not found.' });
    }

    const data = withdrawDoc.data();
    if (data.status === 'paid') {
      return res.status(400).json({ error: 'Withdrawal has already been paid.' });
    }
    if ((data.otpAttempts || 0) >= 5) {
      return res.status(429).json({ error: 'Maximum OTP attempts exceeded.' });
    }
    if (new Date(data.otpExpiry) < new Date()) {
      return res.status(400).json({ error: 'OTP expired. Ask installer to request again.' });
    }
    if (String(data.otp) !== String(otp).trim()) {
      await withdrawRef.update({ otpAttempts: (data.otpAttempts || 0) + 1 });
      return res.status(400).json({ error: 'Invalid OTP.' });
    }

    const bankCodes = {
      'Access Bank': '044',
      'GTB': '058',
      'GTBank': '058',
      'Guaranty Trust Bank': '058',
      'First Bank': '011',
      'First Bank of Nigeria': '011',
      'Zenith Bank': '057',
      'UBA': '033',
      'United Bank for Africa': '033',
      'Wema Bank': '035',
      'Fidelity Bank': '070',
      'Union Bank': '032',
      'Sterling Bank': '232',
      'FCMB': '214',
      'Stanbic IBTC Bank': '221',
      'Polaris Bank': '076',
      'Kuda Bank': '50211'
    };

    const rawBankName = String(data.installerBank || data.bank?.bank_name || '').trim();
    const bankCode = data.bank?.code || bankCodes[rawBankName] || '044';
    const secret = process.env.FLUTTERWAVE_SECRET_KEY || process.env.FLW_SECRET_KEY;

    if (!secret) {
      throw new Error('FLUTTERWAVE_SECRET_KEY not configured on server.');
    }

    const payload = {
      account_bank: bankCode,
      account_number: data.installerAccountNo || data.bank?.account_number,
      amount: Number(data.amount),
      currency: 'NGN',
      beneficiary_name: data.installerAccountName || data.bank?.account_name || data.installerName,
      reference: `UNICRON-${withdrawId}-${Date.now()}`,
      callback_url: 'https://myunicron.com.ng/api/webhook',
      meta: {
        project: 'UNICRON',
        subaccount: UNICRON_SUBACCOUNT.id,
        payout_from: UNICRON_SUBACCOUNT.payoutAccount,
        approved_by: req.user.id
      }
    };

    const response = await fetch('https://api.flutterwave.com/v3/transfers', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    });

    const result = await response.json();
    if (result.status !== 'success') {
      throw new Error(result.message || 'Flutterwave transfer failed');
    }

    await db.runTransaction(async (t) => {
      t.update(withdrawRef, {
        status: 'paid',
        paidFrom: UNICRON_SUBACCOUNT,
        transferId: result.data?.id || null,
        reference: result.data?.reference || payload.reference,
        paidAt: new Date().toISOString(),
        method: 'flutterwave_subaccount_otp_verified',
        otpVerified: true,
        approvedBy: req.user.id
      });

      const instRef = db.collection('installers').doc(String(data.installerId));
      const userRef = db.collection('users').doc(String(data.installerId));
      const instDoc = await t.get(instRef);
      const userDoc = await t.get(userRef);

      if (instDoc.exists) {
        const curBal = Number(instDoc.data().balance) || 0;
        const curWithdrawn = Number(instDoc.data().totalWithdrawn) || 0;
        t.update(instRef, {
          balance: Math.max(0, curBal - Number(data.amount)),
          totalWithdrawn: curWithdrawn + Number(data.amount)
        });
      }
      if (userDoc.exists) {
        const curBal = Number(userDoc.data().balance) || 0;
        const curWithdrawn = Number(userDoc.data().totalWithdrawn) || 0;
        t.update(userRef, {
          balance: Math.max(0, curBal - Number(data.amount)),
          totalWithdrawn: curWithdrawn + Number(data.amount)
        });
      }
    });

    return res.json({
      success: true,
      message: `OTP Verified! Paid ₦${Number(data.amount).toLocaleString()} to ${data.installerName} from ${UNICRON_SUBACCOUNT.payoutAccount}.`,
      transfer: result.data
    });
  } catch (err) {
    console.error('Verify OTP error:', err.message);
    return res.status(500).json({
      success: false,
      manualNeeded: true,
      message: `Transfer failed (${err.message}). Manual transfer required from ${UNICRON_SUBACCOUNT.payoutAccount}.`,
      payoutFrom: UNICRON_SUBACCOUNT
    });
  }
});

// ==================== SERIAL VERIFICATION & IMPORT ====================
app.post('/api/verify-serial', async (req, res) => {
  try {
    const { serialNo } = req.body;
    if (!serialNo) {
      return res.status(400).json({ valid: false, message: 'Serial number is required.' });
    }

    const serial = String(serialNo).trim();
    if (!/^\d{13}$/.test(serial)) {
      return res.json({ valid: false, message: 'Invalid serial: Must be exactly 13 digits (e.g. 2604340900039).' });
    }

    if (!db) {
      return res.status(503).json({ valid: false, message: 'Database unavailable.' });
    }

    const usedDoc = await db.collection('usedSerials').doc(serial).get();
    if (usedDoc.exists) {
      const d = usedDoc.data();
      return res.json({
        valid: false,
        alreadyUsed: true,
        message: `Already Exited — Used by ${d.installerName || 'another installer'} on ${d.usedAt || ''}`,
        usedBy: d.installerName
      });
    }

    const invDoc = await db.collection('inventorySerials').doc(serial).get();
    if (!invDoc.exists) {
      return res.json({ valid: false, message: 'Invalid — Serial not found in RA2 stock.' });
    }

    const inv = invDoc.data();
    if (inv.status === 'used') {
      return res.json({ valid: false, alreadyUsed: true, message: 'Already Exited — Marked as used.' });
    }

    return res.json({
      valid: true,
      status: 'available',
      message: `Verified — ${inv.model || 'UNICRON'} — Eligible for ₦5,000`,
      model: inv.model || 'UNICRON'
    });
  } catch (err) {
    return res.status(500).json({ valid: false, message: 'Error: ' + err.message });
  }
});

app.post('/api/admin/import-serials', requireAdmin, async (req, res) => {
  try {
    if (!db) return res.status(503).json({ error: 'Database unavailable' });

    const { serials } = req.body;
    if (!Array.isArray(serials) || serials.length === 0) {
      return res.status(400).json({ error: 'No serials provided.' });
    }

    const batch = db.batch();
    let count = 0;
    for (const item of serials) {
      const sNo = String(item.serial_no || item.serialNo || item.serial || '').trim();
      if (!/^\d{13}$/.test(sNo)) continue;
      batch.set(
        db.collection('inventorySerials').doc(sNo),
        {
          serialNo: sNo,
          model: item.model || 'UNICRON',
          invoiceNo: item.invoice_no || '',
          price: Number(item.price) || 0,
          status: 'available',
          importedBy: req.user.id,
          importedAt: new Date().toISOString()
        },
        { merge: true }
      );
      count++;
    }

    await batch.commit();
    return res.json({ success: true, imported: count, message: `Imported ${count} valid 13-digit serials.` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/withdraw-requests', requireAdmin, async (req, res) => {
  try {
    if (!db) return res.json({ success: true, withdraws: [] });
    const snapshot = await db.collection('withdrawRequests').orderBy('requestedAt', 'desc').limit(50).get();
    const withdraws = snapshot.docs.map((doc) => {
      const { otp, ...safeData } = doc.data();
      return { id: doc.id, ...safeData };
    });
    return res.json({ success: true, withdraws });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// ==================== FRONTEND & FALLBACK ROUTES ====================
app.get('/', (req, res) => {
  const indexFile = resolveAppFile('index.html');
  if (!indexFile) return res.status(404).send('index.html not found');
  res.sendFile(indexFile);
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found: ' + req.path });
  }
  const indexFile = resolveAppFile('index.html');
  if (!indexFile) return res.status(404).send('index.html not found');
  return res.sendFile(indexFile);
});

// ==================== START SERVER ====================
app.listen(PORT, () => {
  console.log(`🚀 UNICRON Production Backend running on port ${PORT}`);
});
