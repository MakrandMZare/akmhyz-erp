import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import { clampBudgetThreshold, toDepartmentSlug } from './budgetAlerts.ts';

export type AiToolType = 'image' | 'search' | 'maps' | 'transcribe' | 'voice' | 'video' | 'music';

export type DefaultLandingTab =
  | 'overview'
  | 'services'
  | 'inventory'
  | 'billing'
  | 'rbac'
  | 'logistics'
  | 'gmail'
  | 'ai'
  | 'audit'
  | 'deploy';

export type WorkspaceNoteModule =
  | 'overview'
  | 'services'
  | 'inventory'
  | 'billing'
  | 'rbac'
  | 'logistics'
  | 'gmail'
  | 'ai'
  | 'audit';

export type WorkspaceNotePriority = 'normal' | 'high' | 'urgent';
export type WorkspaceNoteStatus = 'open' | 'completed';

const ALLOWED_LANDING_TABS: readonly DefaultLandingTab[] = [
  'overview',
  'services',
  'inventory',
  'billing',
  'rbac',
  'logistics',
  'gmail',
  'ai',
  'audit',
  'deploy',
];

const ALLOWED_NOTE_MODULES: readonly WorkspaceNoteModule[] = [
  'overview',
  'services',
  'inventory',
  'billing',
  'rbac',
  'logistics',
  'gmail',
  'ai',
  'audit',
];

const ALLOWED_NOTE_PRIORITIES: readonly WorkspaceNotePriority[] = [
  'normal',
  'high',
  'urgent',
];

export interface UserWorkspaceDoc {
  uid: string;
  displayName: string;
  preferredRegion: string;
  defaultTab?: DefaultLandingTab;
  bestGameScore: number;
  gamesPlayed: number;
  updatedAt?: Timestamp | null;
}

export interface AiWorkspaceEntryDoc {
  id: string;
  ownerUid: string;
  toolType: AiToolType;
  title: string;
  prompt: string;
  resultSummary: string;
  groundingUrls: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkspaceNoteDoc {
  id: string;
  ownerUid: string;
  module: WorkspaceNoteModule;
  title: string;
  content: string;
  priority: WorkspaceNotePriority;
  status: WorkspaceNoteStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

function clampString(value: string, maxLen: number, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeGroundingUrls(urls: string[]): string[] {
  return urls
    .map((u) => u.trim())
    .filter((u) => u.length >= 1 && u.length <= 500)
    .slice(0, 10);
}

function sanitizeLandingTab(tab: string | undefined): DefaultLandingTab {
  if (tab && (ALLOWED_LANDING_TABS as readonly string[]).includes(tab)) {
    return tab as DefaultLandingTab;
  }
  return 'overview';
}

function sanitizeNoteModule(mod: string): WorkspaceNoteModule {
  if ((ALLOWED_NOTE_MODULES as readonly string[]).includes(mod)) {
    return mod as WorkspaceNoteModule;
  }
  return 'overview';
}

function sanitizeNotePriority(priority: string): WorkspaceNotePriority {
  if ((ALLOWED_NOTE_PRIORITIES as readonly string[]).includes(priority)) {
    return priority as WorkspaceNotePriority;
  }
  return 'normal';
}

export async function ensureUserWorkspace(
  uid: string,
  displayName: string,
  preferredRegion = 'Maharashtra · West Zone',
): Promise<UserWorkspaceDoc> {
  const path = `users/${uid}`;
  const docRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return snap.data() as UserWorkspaceDoc;
    }
    const payload = {
      uid,
      displayName: clampString(displayName, 120, 'JanBazar Partner'),
      preferredRegion: clampString(preferredRegion, 120, 'Maharashtra · West Zone'),
      defaultTab: 'overview' as DefaultLandingTab,
      bestGameScore: 0,
      gamesPlayed: 0,
      updatedAt: serverTimestamp(),
    };
    await setDoc(docRef, payload);
    return {
      uid,
      displayName: payload.displayName,
      preferredRegion: payload.preferredRegion,
      defaultTab: payload.defaultTab,
      bestGameScore: 0,
      gamesPlayed: 0,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserWorkspace(
  uid: string,
  onData: (workspace: UserWorkspaceDoc | null) => void,
  onError?: (err: Error) => void,
) {
  const path = `users/${uid}`;
  const docRef = doc(db, 'users', uid);
  return onSnapshot(
    docRef,
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as UserWorkspaceDoc);
      } else {
        onData(null);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export async function updateUserWorkspacePreferences(
  uid: string,
  input: {
    displayName: string;
    preferredRegion: string;
    defaultTab: DefaultLandingTab;
  },
): Promise<void> {
  const safeName = clampString(input.displayName, 120, 'JanBazar Partner');
  const safeRegion = clampString(input.preferredRegion, 120, 'Maharashtra · West Zone');
  const safeTab = sanitizeLandingTab(input.defaultTab);
  await ensureUserWorkspace(uid, safeName, safeRegion);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: safeName,
      preferredRegion: safeRegion,
      defaultTab: safeTab,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeAiWorkspaceEntries(
  uid: string,
  onData: (entries: AiWorkspaceEntryDoc[]) => void,
  onError?: (err: Error) => void,
) {
  const path = `users/${uid}/aiWorkspace`;
  const q = query(
    collection(db, 'users', uid, 'aiWorkspace'),
    where('ownerUid', '==', uid),
    limit(25),
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows: AiWorkspaceEntryDoc[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AiWorkspaceEntryDoc, 'id'>),
      }));
      rows.sort((a, b) => {
        const aMs = a.updatedAt?.toMillis?.() ?? 0;
        const bMs = b.updatedAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export async function saveAiWorkspaceEntry(
  uid: string,
  displayName: string,
  input: {
    toolType: AiToolType;
    title: string;
    prompt: string;
    resultSummary: string;
    groundingUrls?: string[];
  },
): Promise<string> {
  await ensureUserWorkspace(uid, displayName);
  const entryId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `users/${uid}/aiWorkspace/${entryId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'aiWorkspace', entryId), {
      ownerUid: uid,
      toolType: input.toolType,
      title: clampString(input.title, 160, 'AI Workspace Result'),
      prompt: clampString(input.prompt, 2000, 'Gemini prompt'),
      resultSummary: clampString(input.resultSummary, 4000, 'Completed result'),
      groundingUrls: sanitizeGroundingUrls(input.groundingUrls || []),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAiWorkspaceEntry(uid: string, entryId: string): Promise<void> {
  const path = `users/${uid}/aiWorkspace/${entryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'aiWorkspace', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateUserRegionPreference(
  uid: string,
  displayName: string,
  preferredRegion: string,
): Promise<void> {
  await ensureUserWorkspace(uid, displayName, preferredRegion);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampString(displayName, 120, 'JanBazar Partner'),
      preferredRegion: clampString(preferredRegion, 120, 'Maharashtra · West Zone'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface DepartmentBudgetThresholdDoc {
  ownerUid: string;
  department: string;
  thresholdInr: number;
  updatedAt?: Timestamp | null;
}

export function subscribeDepartmentBudgets(
  uid: string,
  onData: (thresholds: Record<string, number>) => void,
  onError?: (err: Error) => void,
) {
  const path = `users/${uid}/departmentBudgets`;
  const q = query(
    collection(db, 'users', uid, 'departmentBudgets'),
    where('ownerUid', '==', uid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const next: Record<string, number> = {};
      for (const d of snap.docs) {
        const data = d.data() as DepartmentBudgetThresholdDoc;
        if (data.department && typeof data.thresholdInr === 'number') {
          next[data.department] = clampBudgetThreshold(data.thresholdInr);
        }
      }
      onData(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export async function saveDepartmentBudgetThreshold(
  uid: string,
  displayName: string,
  department: string,
  thresholdInr: number,
): Promise<void> {
  await ensureUserWorkspace(uid, displayName);
  const deptSlug = toDepartmentSlug(department);
  const safeThreshold = clampBudgetThreshold(thresholdInr);
  const path = `users/${uid}/departmentBudgets/${deptSlug}`;
  try {
    await setDoc(doc(db, 'users', uid, 'departmentBudgets', deptSlug), {
      ownerUid: uid,
      department: clampString(department, 120, 'General Operations'),
      thresholdInr: safeThreshold,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeWorkspaceNotes(
  uid: string,
  onData: (notes: WorkspaceNoteDoc[]) => void,
  onError?: (err: Error) => void,
) {
  const path = `users/${uid}/workspaceNotes`;
  const q = query(
    collection(db, 'users', uid, 'workspaceNotes'),
    where('ownerUid', '==', uid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows: WorkspaceNoteDoc[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<WorkspaceNoteDoc, 'id'>),
      }));
      rows.sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === 'open' ? -1 : 1;
        }
        const aMs = a.updatedAt?.toMillis?.() ?? 0;
        const bMs = b.updatedAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export async function createWorkspaceNote(
  uid: string,
  displayName: string,
  input: {
    module: WorkspaceNoteModule;
    title: string;
    content: string;
    priority: WorkspaceNotePriority;
  },
): Promise<string> {
  await ensureUserWorkspace(uid, displayName);
  const noteId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `users/${uid}/workspaceNotes/${noteId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'workspaceNotes', noteId), {
      ownerUid: uid,
      module: sanitizeNoteModule(input.module),
      title: clampString(input.title, 140, 'Operational Follow-Up'),
      content: clampString(input.content, 1000, 'Action item logged from JanBazar ERP.'),
      priority: sanitizeNotePriority(input.priority),
      status: 'open' as WorkspaceNoteStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return noteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWorkspaceNote(
  uid: string,
  noteId: string,
  input: {
    module: WorkspaceNoteModule;
    title: string;
    content: string;
    priority: WorkspaceNotePriority;
  },
): Promise<void> {
  const path = `users/${uid}/workspaceNotes/${noteId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'workspaceNotes', noteId), {
      module: sanitizeNoteModule(input.module),
      title: clampString(input.title, 140, 'Operational Follow-Up'),
      content: clampString(input.content, 1000, 'Action item updated in JanBazar ERP.'),
      priority: sanitizeNotePriority(input.priority),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resolveWorkspaceNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/workspaceNotes/${noteId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'workspaceNotes', noteId), {
      status: 'completed' as WorkspaceNoteStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWorkspaceNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/workspaceNotes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'workspaceNotes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function recordGameRunScore(
  uid: string,
  displayName: string,
  score: number,
): Promise<number> {
  const current = await ensureUserWorkspace(uid, displayName);
  const safeScore = Math.max(0, Math.floor(score));
  const nextBest = Math.max(current.bestGameScore || 0, safeScore);
  const nextPlayed = (current.gamesPlayed || 0) + 1;
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      bestGameScore: nextBest,
      gamesPlayed: nextPlayed,
      updatedAt: serverTimestamp(),
    });
    return nextBest;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
