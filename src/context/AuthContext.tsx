import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { ensureUserWorkspace } from '../lib/firestoreWorkspace.ts';
import { ensureErpUserProfile } from '../lib/firestoreErp.ts';
import type { UserRecord } from '../types/erp.ts';

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;

interface AuthContextValue {
  firebaseUser: User | null;
  erpProfile: UserRecord | null;
  idToken: string | null;
  googleAccessToken: string | null;
  loading: boolean;
  isAuthReady: boolean;
  signingIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshToken: () => Promise<string | null>;
  clearGoogleAccessToken: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function formatAuthError(err: unknown): string {
  if (!(err instanceof Error)) return 'Google Sign-In failed. Please try again.';
  const msg = err.message;
  if (msg.includes('auth/popup-closed-by-user')) {
    return 'Google Sign-In popup was closed before completing sign-in.';
  }
  if (msg.includes('auth/popup-blocked')) {
    return 'Popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (msg.includes('auth/cancelled-popup-request')) {
    return 'Sign-in request was cancelled. Please try again.';
  }
  if (msg.includes('auth/network-request-failed')) {
    return 'Network error while contacting Google Sign-In. Check your connection and retry.';
  }
  return msg;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [erpProfile, setErpProfile] = useState<UserRecord | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(
    cachedGoogleAccessToken,
  );
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setFirebaseUser(user);
      if (user) {
        try {
          const token = await user.getIdToken();
          if (!active) return;
          setIdToken(token);
          const [, profile] = await Promise.all([
            ensureUserWorkspace(
              user.uid,
              user.displayName || user.email?.split('@')[0] || 'JanBazar Partner',
            ).catch((fsErr) => {
              console.error('Firestore workspace sync warning:', fsErr);
            }),
            ensureErpUserProfile(
              user.uid,
              user.email || 'partner@janbazar.in',
              user.displayName || undefined,
            ).catch((fsErr) => {
              console.error('Firestore ERP profile sync warning:', fsErr);
              return null;
            }),
          ]);
          if (active) {
            setErpProfile(profile);
          }
        } catch (err) {
          console.error('Error syncing authenticated user:', err);
        }
      } else {
        cachedGoogleAccessToken = null;
        setGoogleAccessToken(null);
        setIdToken(null);
        setErpProfile(null);
      }
      if (active) {
        setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedGoogleAccessToken = credential.accessToken;
        setGoogleAccessToken(credential.accessToken);
      }
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const signOut = async () => {
    setAuthError(null);
    cachedGoogleAccessToken = null;
    setGoogleAccessToken(null);
    await firebaseSignOut(auth);
    setIdToken(null);
    setErpProfile(null);
  };

  const refreshToken = async () => {
    if (!auth.currentUser) return null;
    const token = await auth.currentUser.getIdToken(true);
    setIdToken(token);
    return token;
  };

  const clearGoogleAccessToken = () => {
    cachedGoogleAccessToken = null;
    setGoogleAccessToken(null);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        erpProfile,
        idToken,
        googleAccessToken,
        loading,
        isAuthReady: !loading,
        signingIn,
        authError,
        signInWithGoogle,
        signOut,
        refreshToken,
        clearGoogleAccessToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
