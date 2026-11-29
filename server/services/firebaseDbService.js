/**
 * AURORA GROUP — FIREBASE REALTIME DATABASE SERVICE
 * 100% Free, Cloud-Hosted, Zero-Open-Ports Database for Aurora Group.
 * Handles Portfolio Projects, Team Profiles & Bios, CMS Site Content,
 * CRM Inquiries, and Discovery Briefs with automatic cloud sync.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { getFirestore } from 'firebase-admin/firestore';
import { cloudinaryService } from './cloudinaryService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATABASE_URL = 'https://aurora-group-ae765-default-rtdb.europe-west1.firebasedatabase.app';

class FirebaseDbService {
  constructor() {
    this.db = null;
    this.firestore = null;
    this.isConnected = false;
    this.app = null;
    this.lastError = null;
    this.firestoreCooldownUntil = 0;
    this.memCache = new Map();
    this.databaseUrl = DATABASE_URL;
    this.init();
  }

  async bumpVersion(key, freshData = undefined) {
    const version = Date.now();
    if (freshData !== undefined) {
      this.memCache.set(key, { data: freshData, version, checkedAt: version });
    } else {
      this.memCache.delete(key);
    }
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (this.db) {
      try {
        await this.db.ref(`_meta/versions/${key}`).set(version);
      } catch {}
    }
  }

  async getCachedOrFetch(key, loaderFn, localTtlMs = 4000) {
    const now = Date.now();
    const cached = this.memCache.get(key);
    if (cached && cached.data !== null && (now - cached.checkedAt) < localTtlMs) {
      return cached.data;
    }

    if (!this.isConnected) {
      await this.init();
    }

    let remoteVersion = 0;
    if (this.db) {
      try {
        const vSnap = await this.db.ref(`_meta/versions/${key}`).once('value');
        remoteVersion = Number(vSnap.val() || 0);
      } catch {}
    }

    if (cached && cached.data !== null && cached.version === remoteVersion) {
      cached.checkedAt = Date.now();
      return cached.data;
    }

    const fresh = await loaderFn();
    if (fresh !== null && fresh !== undefined) {
      this.memCache.set(key, { data: fresh, version: remoteVersion, checkedAt: Date.now() });
    }
    return fresh;
  }

  canUseFirestore() {
    return Boolean(this.firestore) && Date.now() >= this.firestoreCooldownUntil;
  }

  markFirestoreError(context, err) {
    const msg = err?.message || String(err);
    if (err?.code === 8 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota exceeded')) {
      this.firestoreCooldownUntil = Date.now() + 5 * 60 * 1000;
      console.warn(`[Firestore Quota Cooldown 5m - Falling back to RTDB] (${context}): ${msg}`);
    } else {
      console.warn(`[Firestore ${context} Warning]:`, msg);
    }
  }

  async init() {
    try {
      let serviceAccount = null;
      if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        try {
          serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
          if (serviceAccount && typeof serviceAccount.private_key === 'string') {
            serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
          }
          console.log('[Firebase DB] Loaded Service Account from FIREBASE_SERVICE_ACCOUNT_JSON env var.');
        } catch (e) {
          this.lastError = `Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON: ${e.message}`;
          console.warn('[Firebase DB]', this.lastError);
        }
      }

      if (!serviceAccount && process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
        serviceAccount = {
          project_id: process.env.FIREBASE_PROJECT_ID,
          client_email: process.env.FIREBASE_CLIENT_EMAIL,
          private_key: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
        };
        console.log('[Firebase DB] Loaded Service Account from FIREBASE_* env vars.');
      }

      if (!serviceAccount) {
        const keyPath = path.join(__dirname, '../serviceAccountKey.json');
        if (!fs.existsSync(keyPath)) {
          this.lastError = this.lastError || 'Missing FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) env var on server';
          console.warn('[Firebase DB] serviceAccountKey.json not found. Operating in local mode.');
          return;
        }
        serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
      }

      // Check for existing app or initialize dedicated DB app
      const appName = 'aurora-firebase-db';
      const existing = getApps().find(a => a.name === appName);
      if (existing) {
        this.app = existing;
      } else {
        this.app = initializeApp({
          credential: cert(serviceAccount),
          databaseURL: DATABASE_URL
        }, appName);
      }

      this.db = getDatabase(this.app);
      try {
        this.firestore = getFirestore(this.app);
      } catch (fsErr) {
        console.warn('[Firestore Init Warning]:', fsErr.message);
      }
      this.isConnected = true;
      this.lastError = null;
      console.log(`[Firebase DB] Connected to Firebase Realtime Database (${DATABASE_URL})`);
    } catch (err) {
      this.isConnected = false;
      this.lastError = err.message;
      console.warn('[Firebase DB Init Warning]:', err.message);
    }
  }

  getStatus() {
    return {
      connected: this.isConnected,
      provider: 'Firebase Realtime Database (100% Free Spark Tier)',
      region: 'europe-west1',
      databaseUrl: this.databaseUrl,
      dialect: 'Firebase Cloud Realtime Database (Zero Open Ports)',
      error: this.lastError,
      closed: false
    };
  }

  // ---------------------------------------------------------------------------
  // REAL-TIME SYNC METHODS
  // ---------------------------------------------------------------------------

  async fetchCollectionFromFirestore(collectionName) {
    if (!this.isConnected || !this.firestore) {
      await this.init();
    }
    if (!this.canUseFirestore()) return null;
    try {
      const snap = await this.firestore.collection(collectionName).get();
      if (snap.empty) return null;
      return snap.docs.map(d => d.data());
    } catch (e) {
      this.markFirestoreError(`Fetch ${collectionName}`, e);
      return null;
    }
  }

  async fetchBriefs() {
    return await this.getCachedOrFetch('briefs', async () => {
      const fsList = await this.fetchCollectionFromFirestore('briefs');
      if (fsList && fsList.length) {
        fsList.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return fsList;
      }
      if (!this.isConnected || !this.db) await this.init();
      if (!this.isConnected || !this.db) return null;
      try {
        const snap = await this.db.ref('briefs').once('value');
        const val = snap.val();
        if (!val) return null;
        const arr = Array.isArray(val) ? val.filter(Boolean) : Object.values(val);
        return arr.length ? arr : null;
      } catch (e) {
        console.warn('[Firebase DB Fetch Briefs Error]:', e.message);
        return null;
      }
    });
  }

  async syncCollectionToFirestore(collectionName, items, idFn, pruneDeleted = true) {
    if (!this.canUseFirestore() || !Array.isArray(items)) return false;
    try {
      const colRef = this.firestore.collection(collectionName);
      const valid = items.filter(Boolean);
      const keepIds = new Set();
      for (let i = 0; i < valid.length; i += 400) {
        const batch = this.firestore.batch();
        const chunk = valid.slice(i, i + 400);
        chunk.forEach((item, idx) => {
          const docId = String(idFn(item, i + idx) || `${collectionName}-${i + idx}`).replace(/[\/.#$\[\]]/g, '_');
          keepIds.add(docId);
          batch.set(colRef.doc(docId), JSON.parse(JSON.stringify(item)));
        });
        await batch.commit();
      }
      if (pruneDeleted) {
        const existingSnap = await colRef.select().get();
        const stale = existingSnap.docs.filter(d => !keepIds.has(d.id));
        for (let i = 0; i < stale.length; i += 400) {
          const batch = this.firestore.batch();
          stale.slice(i, i + 400).forEach(d => batch.delete(d.ref));
          await batch.commit();
        }
      }
      return true;
    } catch (e) {
      this.markFirestoreError(`Sync ${collectionName}`, e);
      return false;
    }
  }

  async syncBriefs(briefs) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      const map = {};
      (briefs || []).forEach(b => {
        if (b && b.token) map[b.token] = b;
      });
      await this.db.ref('briefs').set(map);
      await this.syncCollectionToFirestore('briefs', briefs || [], b => b.token, false);
      await this.bumpVersion('briefs', briefs || []);
    } catch (e) {
      console.warn('[Firebase DB Sync Briefs Error]:', e.message);
    }
  }

  async syncProjects(projects) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      const sanitized = Array.isArray(projects) ? projects : [];
      if (cloudinaryService.isConfigured()) {
        for (const p of sanitized) {
          if (!p || typeof p !== 'object') continue;
          if (typeof p.heroImage === 'string' && p.heroImage.startsWith('data:image/')) {
            const up = await cloudinaryService.uploadDataUrl(p.heroImage, { folder: 'aurora/projects' });
            p.heroImage = up.url;
          }
          if (Array.isArray(p.mediaGallery)) {
            for (let i = 0; i < p.mediaGallery.length; i++) {
              const m = p.mediaGallery[i];
              const src = m && (m.dataUrl || m.url);
              if (typeof src === 'string' && src.startsWith('data:image/')) {
                const up = await cloudinaryService.uploadDataUrl(src, { folder: 'aurora/projects' });
                p.mediaGallery[i] = { ...m, url: up.url, cloudinaryId: up.publicId };
                delete p.mediaGallery[i].dataUrl;
              }
            }
          }
        }
      }
      await this.db.ref('projects').set(sanitized);
      await this.syncCollectionToFirestore('projects', sanitized, p => p.id || p.slug);
      await this.bumpVersion('projects', sanitized);
    } catch (e) {
      console.warn('[Firebase DB Sync Projects Error]:', e.message);
    }
  }

  async fetchProjects() {
    return await this.getCachedOrFetch('projects', async () => {
      const fsList = await this.fetchCollectionFromFirestore('projects');
      if (fsList && fsList.length) {
        fsList.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return fsList;
      }
      if (!this.isConnected || !this.db) await this.init();
      if (!this.isConnected || !this.db) return null;
      try {
        const snap = await this.db.ref('projects').once('value');
        const val = snap.val();
        if (!val) return null;
        const arr = Array.isArray(val) ? val.filter(Boolean) : Object.values(val);
        return arr.length ? arr : null;
      } catch (e) {
        console.warn('[Firebase DB Fetch Projects Error]:', e.message);
        return null;
      }
    });
  }

  async syncProject(project) {
    if (!this.isConnected || !this.db || !project) return;
    try {
      await this.db.ref(`projects/${project.id || project.slug}`).set(project);
    } catch (e) {
      console.warn('[Firebase DB Sync Project Error]:', e.message);
    }
  }

  async syncUsers(users) {
    if (!this.isConnected || (!this.firestore && !this.db)) {
      await this.init();
    }
    if (!this.firestore && !this.db) return false;
    const FALLBACK_AVATAR = 'https://res.cloudinary.com/aurora-eg/image/upload/f_auto,q_auto,w_760/v1795891998/aurora/assets/Image_error_252d15.jpg';
    const safe = (users || []).filter(Boolean).map(u => {
      const { password, ...s } = u;
      if (!s.photo || s.photo === '/assets/Image_error.jpg') s.photo = FALLBACK_AVATAR;
      return JSON.parse(JSON.stringify(s));
    });
    let savedAny = false;
    if (this.db) {
      try {
        await this.db.ref('users').set(safe);
        savedAny = true;
      } catch (e) {
        console.warn('[Firebase RTDB Sync Users Warning]:', e.message);
      }
    }
    if (this.canUseFirestore()) {
      const fsOk = await this.syncCollectionToFirestore('users', safe, u => u.id || u.email, false);
      if (fsOk) savedAny = true;
    }
    if (savedAny) await this.bumpVersion('users', safe);
    return savedAny;
  }

  async upsertUser(user) {
    if (!user || (!user.id && !user.email)) return false;
    if (!this.isConnected || (!this.firestore && !this.db)) {
      await this.init();
    }
    if (!this.firestore && !this.db) return false;
    const FALLBACK_AVATAR = 'https://res.cloudinary.com/aurora-eg/image/upload/f_auto,q_auto,w_760/v1795891998/aurora/assets/Image_error_252d15.jpg';
    const { password, ...safe } = user;
    if (!safe.photo || safe.photo === '/assets/Image_error.jpg') safe.photo = FALLBACK_AVATAR;
    const cleanDoc = JSON.parse(JSON.stringify(safe));
    const docId = String(cleanDoc.id || cleanDoc.email).replace(/[\/.#$\[\]]/g, '_');

    let savedAny = false;
    if (this.db) {
      try {
        const existingUsers = await this.fetchUsersFromRtdb() || [];
        const cleanEmail = (cleanDoc.email || '').toLowerCase().trim();
        const idx = existingUsers.findIndex(u => u && (u.id === cleanDoc.id || (u.email || '').toLowerCase().trim() === cleanEmail));
        if (idx >= 0) {
          existingUsers[idx] = { ...existingUsers[idx], ...cleanDoc };
        } else {
          existingUsers.push(cleanDoc);
        }
        await this.db.ref('users').set(existingUsers);
        await this.db.ref(`users_by_id/${docId}`).set(cleanDoc);
        savedAny = true;
      } catch (e) {
        console.warn('[RTDB Upsert User Warning]:', e.message);
      }
    }
    if (this.canUseFirestore()) {
      try {
        await this.firestore.collection('users').doc(docId).set(cleanDoc, { merge: true });
        savedAny = true;
      } catch (e) {
        this.markFirestoreError('Upsert User', e);
      }
    }
    if (savedAny) await this.bumpVersion('users');
    return savedAny;
  }

  async deleteUserDoc(userId, email) {
    if (!this.isConnected || (!this.firestore && !this.db)) {
      await this.init();
    }
    if (!this.firestore && !this.db) return false;
    const cleanEmail = email ? String(email).toLowerCase().trim() : '';
    let deletedAny = false;

    if (this.db) {
      try {
        const existingUsers = await this.fetchUsersFromRtdb() || [];
        const filtered = existingUsers.filter(u => u && u.id !== userId && (u.email || '').toLowerCase().trim() !== cleanEmail);
        await this.db.ref('users').set(filtered);
        if (userId) {
          const docId = String(userId).replace(/[\/.#$\[\]]/g, '_');
          await this.db.ref(`users_by_id/${docId}`).remove();
        }
        deletedAny = true;
      } catch (e) {
        console.warn('[RTDB Delete User Warning]:', e.message);
      }
    }
    if (this.canUseFirestore()) {
      try {
        const col = this.firestore.collection('users');
        if (userId) {
          const docId = String(userId).replace(/[\/.#$\[\]]/g, '_');
          await col.doc(docId).delete();
        }
        if (cleanEmail) {
          const snap = await col.get();
          const matches = snap.docs.filter(d => (d.data()?.email || '').toLowerCase().trim() === cleanEmail);
          for (const d of matches) {
            await d.ref.delete();
          }
        }
        deletedAny = true;
      } catch (e) {
        this.markFirestoreError('Delete User', e);
      }
    }
    if (deletedAny) await this.bumpVersion('users');
    return deletedAny;
  }

  async fetchUsersFromRtdb() {
    if (!this.isConnected || !this.db) await this.init();
    if (!this.db) return null;
    try {
      const [usersSnap, byIdSnap] = await Promise.all([
        this.db.ref('users').once('value'),
        this.db.ref('users_by_id').once('value')
      ]);
      const byEmail = new Map();
      const rawUsers = usersSnap.val();
      const list = !rawUsers ? [] : (Array.isArray(rawUsers) ? rawUsers.filter(Boolean) : Object.values(rawUsers).filter(Boolean));
      list.forEach(u => {
        if (u && u.email) byEmail.set(u.email.toLowerCase().trim(), u);
      });
      const rawById = byIdSnap.val();
      if (rawById && typeof rawById === 'object') {
        Object.values(rawById).filter(Boolean).forEach(u => {
          if (u && u.email) {
            const k = u.email.toLowerCase().trim();
            byEmail.set(k, { ...(byEmail.get(k) || {}), ...u });
          }
        });
      }
      const merged = Array.from(byEmail.values());
      return merged.length ? merged : null;
    } catch (e) {
      console.warn('[RTDB Fetch Users Warning]:', e.message);
      return null;
    }
  }

  async syncUserProfile(user, allUsers = null) {
    if (!this.isConnected || !this.db) return;
    try {
      if (Array.isArray(allUsers)) {
        await this.syncUsers(allUsers);
        return;
      }
      if (!user) return;
      const { password, ...safe } = user;
      await this.db.ref(`users_by_id/${user.id || user.slug}`).set(safe);
    } catch (e) {
      console.warn('[Firebase DB Sync User Error]:', e.message);
    }
  }

  async resetAndReconnectSync(store) {
    try {
      await this.init();
      if (!this.isConnected || !this.db || !store) return { success: false };

      // Clear stale users and users_by_id nodes completely before pushing clean state
      await this.db.ref('users').remove();
      await this.db.ref('users_by_id').remove();

      await this.syncUsers(store.getUsers());
      await this.syncProjects(store.getProjects('all'));
      await this.syncServices(store.getServices());
      if (typeof store.getSiteContent === 'function') {
        await this.syncSiteContent(store.getSiteContent());
      }
      console.log('[Firebase DB] Full database sync reset and reconnected successfully.');
      return { success: true };
    } catch (e) {
      console.warn('[Firebase DB Reset & Reconnect Error]:', e.message);
      return { success: false, error: e.message };
    }
  }

  async syncServices(services) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      await this.db.ref('services').set(services);
      await this.syncCollectionToFirestore('services', services || [], s => s.id);
      await this.bumpVersion('services', services || []);
    } catch (e) {
      console.warn('[Firebase DB Sync Services Error]:', e.message);
    }
  }

  async fetchServices() {
    return await this.getCachedOrFetch('services', async () => {
      const fsList = await this.fetchCollectionFromFirestore('services');
      if (fsList && fsList.length) {
        fsList.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
        return fsList;
      }
      if (!this.isConnected || !this.db) await this.init();
      if (this.db) {
        try {
          const snap = await this.db.ref('services').once('value');
          const val = snap.val();
          if (val) {
            const arr = Array.isArray(val) ? val.filter(Boolean) : Object.values(val).filter(Boolean);
            arr.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
            if (arr.length) return arr;
          }
        } catch (e) {
          console.warn('[RTDB Fetch Services Warning]:', e.message);
        }
      }
      return null;
    });
  }

  async syncMarquee(marquee) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      await this.db.ref('marquee').set(marquee);
      if (this.canUseFirestore() && marquee) {
        await this.firestore.collection('site_content').doc('marquee').set(JSON.parse(JSON.stringify(marquee)));
      }
      await this.bumpVersion('marquee', marquee);
    } catch (e) {
      this.markFirestoreError('Sync Marquee', e);
    }
  }

  async fetchMarquee() {
    return await this.getCachedOrFetch('marquee', async () => {
      if (!this.isConnected) await this.init();
      if (this.canUseFirestore()) {
        try {
          const doc = await this.firestore.collection('site_content').doc('marquee').get();
          if (doc.exists) return doc.data();
        } catch (e) {
          this.markFirestoreError('Fetch Marquee', e);
        }
      }
      if (this.db) {
        try {
          const snap = await this.db.ref('marquee').once('value');
          if (snap.exists()) return snap.val();
        } catch (e) {
          console.warn('[RTDB Fetch Marquee Warning]:', e.message);
        }
      }
      return null;
    });
  }

  async syncSettings(settings) {
    if (!this.isConnected || !this.db) await this.init();
    if (!settings) return;
    const { firebasePrivateKey, googlePrivateKey, ...safe } = settings;
    const clean = JSON.parse(JSON.stringify(safe));
    if (this.db) {
      try {
        await this.db.ref('settings').set(clean);
      } catch (e) {
        console.warn('[RTDB Sync Settings Warning]:', e.message);
      }
    }
    if (this.canUseFirestore()) {
      try {
        await this.firestore.collection('site_content').doc('settings').set(clean);
      } catch (e) {
        this.markFirestoreError('Sync Settings', e);
      }
    }
    await this.bumpVersion('settings', clean);
  }

  async fetchSettings() {
    return await this.getCachedOrFetch('settings', async () => {
      if (!this.isConnected) await this.init();
      if (this.canUseFirestore()) {
        try {
          const doc = await this.firestore.collection('site_content').doc('settings').get();
          if (doc.exists) return doc.data();
        } catch (e) {
          this.markFirestoreError('Fetch Settings', e);
        }
      }
      if (this.db) {
        try {
          const snap = await this.db.ref('settings').once('value');
          if (snap.exists()) return snap.val();
        } catch (e) {
          console.warn('[RTDB Fetch Settings Warning]:', e.message);
        }
      }
      return null;
    });
  }

  async fetchUsers() {
    return await this.getCachedOrFetch('users', async () => {
      const fsUsers = await this.fetchCollectionFromFirestore('users');
      if (fsUsers && fsUsers.length) return fsUsers;
      return await this.fetchUsersFromRtdb();
    }, 2000);
  }

  async fetchIndustries() {
    return await this.getCachedOrFetch('industries', async () => {
      if (!this.isConnected) await this.init();
      if (this.canUseFirestore()) {
        try {
          const doc = await this.firestore.collection('industries').doc('tags').get();
          if (doc.exists && Array.isArray(doc.data()?.tags)) return doc.data().tags;
        } catch (e) {
          this.markFirestoreError('Fetch Industries', e);
        }
      }
      if (this.db) {
        try {
          const snap = await this.db.ref('industries').once('value');
          const val = snap.val();
          if (Array.isArray(val) && val.length) return val;
        } catch (e) {
          console.warn('[RTDB Fetch Industries Warning]:', e.message);
        }
      }
      return null;
    });
  }

  async fetchActivityLogs() {
    return await this.getCachedOrFetch('activity_logs', async () => {
      if (!this.isConnected) await this.init();
      if (this.canUseFirestore()) {
        try {
          const bundleDoc = await this.firestore.collection('site_content').doc('activity_logs_bundle').get();
          if (bundleDoc.exists && Array.isArray(bundleDoc.data()?.logs)) {
            return bundleDoc.data().logs;
          }
        } catch (e) {
          this.markFirestoreError('Fetch ActivityLogs Bundle', e);
        }
      }
      if (this.db) {
        try {
          const snap = await this.db.ref('activity_logs_list').once('value');
          const val = snap.val();
          if (val) {
            const arr = Array.isArray(val) ? val.filter(Boolean) : Object.values(val).filter(Boolean);
            arr.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
            if (arr.length) return arr;
          }
        } catch (e) {
          console.warn('[RTDB Fetch ActivityLogs Warning]:', e.message);
        }
      }
      return null;
    }, 5000);
  }

  async syncSiteContent(content) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      await this.db.ref('site_content').set(content);
      if (this.canUseFirestore() && content) {
        await this.firestore.collection('site_content').doc('main').set(JSON.parse(JSON.stringify(content)));
      }
      await this.bumpVersion('site_content', content);
    } catch (e) {
      this.markFirestoreError('Sync SiteContent', e);
    }
  }

  async fetchSiteContent() {
    return await this.getCachedOrFetch('site_content', async () => {
      if (!this.isConnected) await this.init();
      if (this.canUseFirestore()) {
        try {
          const doc = await this.firestore.collection('site_content').doc('main').get();
          if (doc.exists) return doc.data();
        } catch (e) {
          this.markFirestoreError('Fetch SiteContent', e);
        }
      }
      if (!this.isConnected || !this.db) return null;
      try {
        const snap = await this.db.ref('site_content').once('value');
        return snap.val() || null;
      } catch (e) {
        console.warn('[Firebase DB Fetch Content Error]:', e.message);
        return null;
      }
    });
  }

  async syncInquiry(inquiry) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db || !inquiry) return;
    try {
      await this.db.ref(`inquiries/${inquiry.id}`).set(inquiry);
    } catch (e) {
      console.warn('[Firebase DB Sync Inquiry Error]:', e.message);
    }
  }

  async syncInquiries(inquiries) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      const map = {};
      (inquiries || []).forEach(inq => {
        if (inq && inq.id) map[inq.id] = inq;
      });
      await this.db.ref('inquiries').set(map);
      await this.syncCollectionToFirestore('inquiries', inquiries || [], inq => inq.id, false);
      await this.bumpVersion('inquiries', inquiries || []);
    } catch (e) {
      console.warn('[Firebase DB Sync Inquiries Error]:', e.message);
    }
  }

  async fetchInquiries() {
    return await this.getCachedOrFetch('inquiries', async () => {
      const fsList = await this.fetchCollectionFromFirestore('inquiries');
      if (fsList && fsList.length) {
        fsList.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return fsList;
      }
      if (!this.isConnected || !this.db) await this.init();
      if (!this.isConnected || !this.db) return null;
      try {
        const snap = await this.db.ref('inquiries').once('value');
        const val = snap.val();
        if (!val) return null;
        const arr = Array.isArray(val) ? val.filter(Boolean) : Object.values(val);
        arr.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return arr.length ? arr : null;
      } catch (e) {
        console.warn('[Firebase DB Fetch Inquiries Error]:', e.message);
        return null;
      }
    });
  }

  async syncInvoices(invoices) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      const map = {};
      (invoices || []).forEach(inv => {
        if (inv && inv.id) map[inv.id] = inv;
      });
      await this.db.ref('invoices').set(map);
      await this.syncCollectionToFirestore('invoices', invoices || [], inv => inv.id);
      await this.bumpVersion('invoices', invoices || []);
    } catch (e) {
      console.warn('[Firebase DB Sync Invoices Error]:', e.message);
    }
  }

  async fetchInvoices() {
    return await this.getCachedOrFetch('invoices', async () => {
      const fsList = await this.fetchCollectionFromFirestore('invoices');
      if (fsList && fsList.length) {
        fsList.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return fsList;
      }
      if (!this.isConnected || !this.db) await this.init();
      if (!this.isConnected || !this.db) return null;
      try {
        const snap = await this.db.ref('invoices').once('value');
        const val = snap.val();
        if (!val) return null;
        const arr = Array.isArray(val) ? val.filter(Boolean) : Object.values(val);
        arr.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return arr.length ? arr : null;
      } catch (e) {
        console.warn('[Firebase DB Fetch Invoices Error]:', e.message);
        return null;
      }
    });
  }

  async syncBrief(brief) {
    if (!this.isConnected || !this.db || !brief) return;
    try {
      await this.db.ref(`briefs/${brief.token}`).set(brief);
    } catch (e) {
      console.warn('[Firebase DB Sync Brief Error]:', e.message);
    }
  }

  async syncIndustries(industries) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    try {
      const list = Array.isArray(industries) ? industries : [];
      await this.db.ref('industries').set(list);
      if (this.canUseFirestore()) {
        await this.firestore.collection('industries').doc('tags').set({ tags: list, updatedAt: new Date().toISOString() });
      }
      await this.bumpVersion('industries', list);
    } catch (e) {
      this.markFirestoreError('Sync Industries', e);
    }
  }

  async syncActivityLogs(logs) {
    if (!this.isConnected || !this.db) {
      await this.init();
    }
    if (!this.isConnected || !this.db) return;
    const list = Array.isArray(logs) ? JSON.parse(JSON.stringify(logs.slice(0, 200))) : [];
    try {
      await this.db.ref('activity_logs_list').set(list);
    } catch (e) {
      console.warn('[RTDB Sync Activity Logs Warning]:', e.message);
    }
    if (this.canUseFirestore()) {
      try {
        await this.firestore.collection('site_content').doc('activity_logs_bundle').set({
          logs: list,
          updatedAt: new Date().toISOString()
        });
      } catch (e) {
        this.markFirestoreError('Sync ActivityLogs Bundle', e);
      }
    }
    await this.bumpVersion('activity_logs', list);
  }

  async syncActivityLog(log) {
    if (!this.isConnected || !this.db || !log) return;
    try {
      await this.db.ref('activity_logs').push(log);
    } catch (e) {
      console.warn('[Firebase DB Sync Log Error]:', e.message);
    }
  }
}

export const firebaseDbService = new FirebaseDbService();
