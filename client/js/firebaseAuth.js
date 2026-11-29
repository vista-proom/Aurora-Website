/**
 * AURORA GROUP — FIREBASE CLIENT AUTHENTICATION MODULE
 * Initializes Firebase Web SDK dynamically and provides Email/Password
 * and Google OAuth Single Sign-On (SSO).
 */

import * as api from './api.js';

let firebaseAuthInstance = null;
let googleProviderInstance = null;
let authModule = null;
let isInitialized = false;
let appCheckInitialized = false;
let currentConfig = null;

export async function initFirebaseClient(forceReload = false) {
  if (!forceReload && isInitialized && firebaseAuthInstance && authModule) {
    return { success: true, auth: firebaseAuthInstance, authModule, appCheckActive: appCheckInitialized };
  }

  try {
    const sRes = await api.fetchSettings();
    const settings = sRes?.data || {};

    // Check Firebase Web Config with built-in production project fallbacks
    const apiKey = settings.firebaseApiKey || window.AURORA_FIREBASE_API_KEY || 'AIzaSyBClzWRwScLw4HrhiC8_IbCdTtwcnpcEBs';
    const projectId = settings.firebaseProjectId || window.AURORA_FIREBASE_PROJECT_ID || 'aurora-group-ae765';
    const authDomain = settings.firebaseAuthDomain || `${projectId}.firebaseapp.com`;

    if (!apiKey || !projectId) {
      console.log('[Firebase Client] Firebase Web Config not yet configured in Super Admin settings.');
      return { success: false, reason: 'unconfigured' };
    }

    currentConfig = {
      apiKey,
      authDomain,
      projectId,
      storageBucket: settings.firebaseStorageBucket || `${projectId}.appspot.com`,
      messagingSenderId: settings.firebaseMessagingSenderId || '',
      appId: settings.firebaseAppId || window.AURORA_FIREBASE_APP_ID || ''
    };

    // Load Firebase Web Modular SDK from Google CDN
    const { initializeApp, getApps } = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js');
    authModule = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js');
    const { getAuth, GoogleAuthProvider } = authModule;

    const app = getApps().length === 0 ? initializeApp(currentConfig) : getApps()[0];

    // Optional Firebase App Check (Fraud Defense Enterprise or reCAPTCHA v3)
    const recaptchaSiteKey = settings.firebaseRecaptchaSiteKey || window.AURORA_RECAPTCHA_SITE_KEY;
    const recaptchaProvider = settings.firebaseRecaptchaProvider || 'enterprise';
    if (recaptchaSiteKey && !appCheckInitialized) {
      if (!currentConfig.appId) {
        console.warn('[Firebase App Check Warning]: firebaseAppId is required alongside firebaseRecaptchaSiteKey.');
      } else {
        try {
          const { initializeAppCheck, ReCaptchaV3Provider, ReCaptchaEnterpriseProvider } = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-check.js');
          const provider = recaptchaProvider === 'v3'
            ? new ReCaptchaV3Provider(recaptchaSiteKey)
            : new ReCaptchaEnterpriseProvider(recaptchaSiteKey);
          initializeAppCheck(app, {
            provider,
            isTokenAutoRefreshEnabled: true
          });
          appCheckInitialized = true;
        } catch (appCheckErr) {
          console.warn('[Firebase App Check Warning]:', appCheckErr.message);
        }
      }
    }

    firebaseAuthInstance = getAuth(app);
    googleProviderInstance = new GoogleAuthProvider();
    googleProviderInstance.addScope('email');
    googleProviderInstance.addScope('profile');
    googleProviderInstance.setCustomParameters({ prompt: 'select_account' });

    isInitialized = true;
    console.log('[Firebase Client] Firebase Web Auth SDK initialized successfully for project:', projectId);
    return { success: true, auth: firebaseAuthInstance, authModule, appCheckActive: appCheckInitialized };
  } catch (err) {
    console.warn('[Firebase Client Init Error]:', err.message);
    return { success: false, error: err.message };
  }
}

export function isFirebaseReady() {
  return isInitialized && Boolean(firebaseAuthInstance) && Boolean(authModule);
}

export function getFirebaseConfig() {
  return currentConfig;
}

export function getCurrentFirebaseUser() {
  return firebaseAuthInstance ? firebaseAuthInstance.currentUser : null;
}

/**
 * Sign in using Firebase Email & Password
 */
export async function firebaseSignIn(email, password) {
  if (!isInitialized || !firebaseAuthInstance || !authModule) {
    const initRes = await initFirebaseClient();
    if (!initRes.success || !firebaseAuthInstance || !authModule) {
      throw new Error('Firebase Auth is not yet configured. Please configure it in Super Admin Settings.');
    }
  }

  const { signInWithEmailAndPassword } = authModule;
  const userCredential = await signInWithEmailAndPassword(firebaseAuthInstance, email, password);
  const idToken = await userCredential.user.getIdToken(true);

  return {
    user: userCredential.user,
    idToken
  };
}

/**
 * Sign in using Google OAuth In-Tab Redirect (No Popup Window)
 */
export async function firebaseGoogleSignIn() {
  if (!isInitialized || !firebaseAuthInstance || !authModule) {
    const initRes = await initFirebaseClient();
    if (!initRes.success || !firebaseAuthInstance || !authModule) {
      throw new Error('Firebase Auth is not yet configured. Please configure it in Super Admin Settings.');
    }
  }

  const authDomain = currentConfig?.authDomain || (currentConfig?.projectId ? `${currentConfig.projectId}.firebaseapp.com` : 'aurora-group-ae765.firebaseapp.com');
  const returnTo = `${window.location.origin}/login`;
  const relayUrl = `https://${authDomain}/auth-relay.html?start=1&returnTo=${encodeURIComponent(returnTo)}`;

  // Forward in the current tab without opening any secondary popup window
  window.location.href = relayUrl;
  return null;
}

/**
 * Listen for Firebase Auth state changes (automatic trigger upon Google login)
 */
export async function setupAuthStateListener(onUserAuthenticated) {
  if (!isInitialized || !firebaseAuthInstance || !authModule) {
    const initRes = await initFirebaseClient();
    if (!initRes.success || !firebaseAuthInstance || !authModule) return;
  }

  try {
    const { onAuthStateChanged } = authModule;
    onAuthStateChanged(firebaseAuthInstance, async (user) => {
      if (user && user.email) {
        console.log('[Firebase Auth State Change] Logged in account detected:', user.email);
        try {
          const idToken = await user.getIdToken();
          if (typeof onUserAuthenticated === 'function') {
            await onUserAuthenticated(user, idToken);
          }
        } catch (e) {
          console.warn('[Firebase Auth State Change] Token fetch error:', e.message);
        }
      }
    });
  } catch (err) {
    console.warn('[Firebase Auth setupAuthStateListener Warning]:', err.message);
  }
}

/**
 * Checks for a Google Redirect Sign-In result on page load
 */
export async function checkRedirectAuth() {
  if (!isInitialized || !firebaseAuthInstance || !authModule) {
    const initRes = await initFirebaseClient();
    if (!initRes.success || !firebaseAuthInstance || !authModule) return null;
  }

  try {
    const { getRedirectResult } = authModule;
    const result = await getRedirectResult(firebaseAuthInstance);
    if (result && result.user) {
      const idToken = await result.user.getIdToken(true);
      return { user: result.user, idToken };
    }
  } catch (e) {
    console.warn('[Firebase Auth] Redirect result error:', e.message);
  }
  return null;
}

/**
 * Sign out of Firebase session
 */
export async function firebaseSignOut() {
  if (firebaseAuthInstance && authModule) {
    try {
      const { signOut } = authModule;
      await signOut(firebaseAuthInstance);
    } catch (e) {
      // Non-fatal
    }
  }
}

/**
 * Dispatch Firebase Password Reset Email
 */
export async function firebaseSendPasswordResetEmail(email) {
  if (!isInitialized || !firebaseAuthInstance || !authModule) {
    const initRes = await initFirebaseClient();
    if (!initRes.success || !firebaseAuthInstance || !authModule) {
      throw new Error('Firebase Auth is not yet configured.');
    }
  }
  const { sendPasswordResetEmail } = authModule;
  return await sendPasswordResetEmail(firebaseAuthInstance, email);
}
