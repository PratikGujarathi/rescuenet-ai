import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { ensureUserProfile, type UserProfile } from '../lib/userService';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  profileLoading: boolean;
  signingIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  isCoordinator: boolean;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setProfileLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      return;
    }

    let cancelled = false;
    let unsubProfile: (() => void) | null = null;

    const initProfile = async () => {
      setProfileLoading(true);
      setAuthError(null);
      try {
        const ensured = await ensureUserProfile(user);
        if (cancelled) {
          return;
        }
        setProfile(ensured);
        setProfileLoading(false);

        const path = `users/${user.uid}`;
        unsubProfile = onSnapshot(
          doc(db, 'users', user.uid),
          (snap) => {
            if (!cancelled && snap.exists()) {
              setProfile(snap.data() as UserProfile);
            }
          },
          (error) => {
            if (!cancelled) {
              setAuthError('auth.profileLoadError');
              handleFirestoreError(error, OperationType.GET, path);
            }
          }
        );
      } catch {
        if (!cancelled) {
          setAuthError('auth.profileLoadError');
          setProfileLoading(false);
        }
      }
    };

    void initProfile();

    return () => {
      cancelled = true;
      if (unsubProfile) {
        unsubProfile();
      }
    };
  }, [authReady, user]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      return true;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return false;
      }
      if (code === 'auth/popup-blocked') {
        setAuthError('auth.popupBlocked');
      } else {
        setAuthError('auth.signInError');
      }
      return false;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async (): Promise<void> => {
    setAuthError(null);
    try {
      await signOut(auth);
      setProfile(null);
    } catch {
      setAuthError('auth.signOutError');
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const value = useMemo<AuthContextValue>(() => {
    const role = profile?.role;
    return {
      user,
      profile,
      authReady,
      profileLoading,
      signingIn,
      authError,
      clearAuthError,
      signInWithGoogle,
      signOutUser,
      isCoordinator: role === 'coordinator' || role === 'admin',
      isAdmin: role === 'admin',
    };
  }, [
    user,
    profile,
    authReady,
    profileLoading,
    signingIn,
    authError,
    clearAuthError,
    signInWithGoogle,
    signOutUser,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
